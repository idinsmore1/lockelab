import {
  countSetBits,
  decryptPk6789,
  makeSaveIdentity,
  unpackIvWord,
} from "./crypto";
import {
  readSwishCryptoBlocks,
  SCTypeCode,
  type DecodedSCBlock,
} from "./swishCrypto";
import { GEN9_INTERNAL_SPECIES_TO_NATIONAL_ID } from "./tables/idTables";
import { decodeGen5String } from "./tables/text";
import {
  SaveParseError,
  type ParsedSaveBox,
  type ParsedSaveFile,
  type ParsedSavePokemon,
} from "./types";

const PK89_STORED_SIZE = 0x148; // 328
const PK89_PARTY_SIZE = 0x158; // 344 (also box slot size in SwSh, BDSP, SV)
const PK89_BLOCK_SIZE = 80;
const BOX_NAME_STRIDE = 0x22; // 17 UTF-16LE chars

// BDSP SaveData.bin exact file sizes (v1.0, v1.1, v1.2, v1.3)
export const BDSP_SAVE_SIZES = new Set<number>([0xe9828, 0xedc20, 0xeed8c, 0xef0a4]);

const BDSP_PARTY_OFFSET = 0x14098;
const BDSP_BOX_LAYOUT_OFFSET = 0x148aa;
const BDSP_BOX_DATA_OFFSET = 0x14ef4;
const BDSP_BOX_COUNT = 40;
const BDSP_MY_STATUS_OFFSET = 0x79bb4;

// SwSh SCBlock keys
const SWSH_K_BOX = 0x0d66012c;
const SWSH_K_PARTY = 0x2985fe5d;
const SWSH_K_BOX_LAYOUT = 0x19722c89;
const SWSH_K_MY_STATUS = 0xf25c070e;
const SWSH_K_MISC = 0x1b882b09;

// SV SCBlock keys
const SV_K_BOX = 0x0d66012c;
const SV_K_PARTY = 0x3aa1a9ad;
const SV_K_BOX_LAYOUT = 0x19722c89;
const SV_K_MY_STATUS = 0xe3e89bd1;

// Ordered to match LockeLab's scarlet/violet badge_number 1..8
const SV_GYM_CLEAR_KEYS: readonly { badgeNumber: number; key: number }[] = [
  { badgeNumber: 1, key: 0x8485ac3a }, // Bug (Katy)
  { badgeNumber: 2, key: 0x26216312 }, // Grass (Brassius)
  { badgeNumber: 3, key: 0x815f4601 }, // Electric (Iono)
  { badgeNumber: 4, key: 0x16452421 }, // Water (Kofu)
  { badgeNumber: 5, key: 0x9457390d }, // Normal (Larry)
  { badgeNumber: 6, key: 0x1c5c88a5 }, // Ghost (Ryme)
  { badgeNumber: 7, key: 0xd0249a05 }, // Psychic (Tulip)
  { badgeNumber: 8, key: 0x0a9299bc }, // Ice (Grusha)
];

const SWISH_WANTED_KEYS = new Set<number>([
  SWSH_K_BOX,
  SWSH_K_PARTY,
  SWSH_K_BOX_LAYOUT,
  SWSH_K_MY_STATUS,
  SWSH_K_MISC,
  SV_K_PARTY,
  SV_K_MY_STATUS,
  ...SV_GYM_CLEAR_KEYS.map((g) => g.key),
]);

function parsePk89(
  bytes: Uint8Array,
  offset: number,
  generation: 8 | 9,
  maxSpeciesId: number,
  isParty: boolean,
  slotInfo: { partySlot?: number; boxIndex?: number; boxSlot?: number },
): ParsedSavePokemon | null {
  // SwSh, BDSP, and SV store full 344-byte structs in both party and PC boxes
  const size = Math.min(PK89_PARTY_SIZE, bytes.length - offset);
  if (size < PK89_STORED_SIZE) return null;

  const dec = decryptPk6789(bytes, offset, size, PK89_STORED_SIZE, PK89_BLOCK_SIZE);
  if (!dec) return null;

  const { view, ec, blockOffsets } = dec;
  const [aOff, bOff, , dOff] = blockOffsets;

  const rawSpecies = view.getUint16(aOff + 0x00, true);
  if (rawSpecies === 0) return null;
  const speciesNationalId =
    generation === 9
      ? (GEN9_INTERNAL_SPECIES_TO_NATIONAL_ID[rawSpecies] ?? rawSpecies)
      : rawSpecies;
  if (speciesNationalId < 1 || speciesNationalId > maxSpeciesId) return null;

  const heldItemId = view.getUint16(aOff + 0x02, true);
  const otid = view.getUint32(aOff + 0x04, true);
  const exp = view.getUint32(aOff + 0x08, true);
  const abilityId = view.getUint16(aOff + 0x0c, true);
  const pid = view.getUint32(aOff + 0x14, true);

  const origNature = view.getUint8(aOff + 0x18);
  const mintedNature = view.getUint8(aOff + 0x19);
  const natureIndex =
    mintedNature < 25 ? mintedNature : origNature < 25 ? origNature : pid % 25;

  const formIndex = view.getUint8(aOff + 0x1c);

  const evs = {
    hp: view.getUint8(aOff + 0x1e),
    attack: view.getUint8(aOff + 0x1f),
    defense: view.getUint8(aOff + 0x20),
    speed: view.getUint8(aOff + 0x21),
    sp_atk: view.getUint8(aOff + 0x22),
    sp_def: view.getUint8(aOff + 0x23),
  };

  const nickname = decodeGen5String(view, bOff + 0x00, 12);
  const moveIds: number[] = [];
  for (let m = 0; m < 4; m += 1) {
    const moveId = view.getUint16(bOff + 0x1a + m * 2, true);
    if (moveId > 0) moveIds.push(moveId);
  }

  const ivWord = view.getUint32(bOff + 0x34, true);
  const { ivs, isEgg } = unpackIvWord(ivWord);

  // Hyper Training flags at 0x126 (dOff + 0x2E) override effective battle IVs to 31
  const ht = view.getUint8(dOff + 0x2e);
  if ((ht & 0x01) !== 0) ivs.hp = 31;
  if ((ht & 0x02) !== 0) ivs.attack = 31;
  if ((ht & 0x04) !== 0) ivs.defense = 31;
  if ((ht & 0x08) !== 0) ivs.sp_atk = 31;
  if ((ht & 0x10) !== 0) ivs.sp_def = 31;
  if ((ht & 0x20) !== 0) ivs.speed = 31;

  const metLocationId = view.getUint16(dOff + 0x2a, true);
  const rawLevel = size >= PK89_PARTY_SIZE ? view.getUint8(0x148) : 0;
  const level = rawLevel >= 1 && rawLevel <= 100 ? rawLevel : null;

  return {
    saveIdentity: makeSaveIdentity(generation, ec, otid),
    speciesNationalId,
    formIndex,
    nickname,
    level,
    exp,
    abilityId: abilityId > 0 ? abilityId : null,
    abilitySlot: null,
    natureIndex,
    heldItemId,
    moveIds,
    ivs,
    evs,
    metLocationId,
    isEgg,
    isParty,
    ...slotInfo,
  };
}

export function isBdspSaveBuffer(bytes: Uint8Array): boolean {
  if (!BDSP_SAVE_SIZES.has(bytes.length)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const revision = view.getUint32(0x00, true);
  const partyCount = bytes[BDSP_PARTY_OFFSET + 6 * PK89_PARTY_SIZE];
  const romCode = bytes[BDSP_MY_STATUS_OFFSET + 0x2b];
  return revision >= 0x20 && revision <= 0x40 && partyCount <= 6 && (romCode === 0 || romCode === 1);
}

/**
 * Parse a decrypted Switch Gen 8 Brilliant Diamond / Shining Pearl (`SaveData.bin`) buffer.
 */
export function parseBdspSave(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  if (!isBdspSaveBuffer(bytes)) {
    throw new SaveParseError(
      "Could not validate BDSP SaveData.bin layout. Make sure this is a decrypted Switch Brilliant Diamond / Shining Pearl save file.",
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trainerName = decodeGen5String(view, BDSP_MY_STATUS_OFFSET, 12);
  const trainerId = view.getUint16(BDSP_MY_STATUS_OFFSET + 0x1c, true);
  const badgeCount = Math.min(8, bytes[BDSP_MY_STATUS_OFFSET + 0x29]);
  const romCode = bytes[BDSP_MY_STATUS_OFFSET + 0x2b];
  const isShiningPearl = romCode === 1;

  const partyCount = Math.min(6, bytes[BDSP_PARTY_OFFSET + 6 * PK89_PARTY_SIZE]);
  const party: ParsedSavePokemon[] = [];
  for (let i = 0; i < partyCount; i += 1) {
    const mon = parsePk89(bytes, BDSP_PARTY_OFFSET + i * PK89_PARTY_SIZE, 8, 493, true, {
      partySlot: i,
    });
    if (mon && !mon.isEgg) {
      party.push(mon);
    }
  }

  const boxes: ParsedSavePokemon[] = [];
  for (let boxIdx = 0; boxIdx < BDSP_BOX_COUNT; boxIdx += 1) {
    const boxStart = BDSP_BOX_DATA_OFFSET + boxIdx * 30 * PK89_PARTY_SIZE;
    for (let slotIdx = 0; slotIdx < 30; slotIdx += 1) {
      const mon = parsePk89(bytes, boxStart + slotIdx * PK89_PARTY_SIZE, 8, 493, false, {
        boxIndex: boxIdx,
        boxSlot: slotIdx,
      });
      if (mon && !mon.isEgg) {
        boxes.push(mon);
      }
    }
  }

  const boxMeta: ParsedSaveBox[] = [];
  for (let boxIdx = 0; boxIdx < BDSP_BOX_COUNT; boxIdx += 1) {
    const decoded = decodeGen5String(view, BDSP_BOX_LAYOUT_OFFSET + boxIdx * BOX_NAME_STRIDE, 16);
    boxMeta.push({ index: boxIdx, name: decoded || `Box ${boxIdx + 1}` });
  }

  return {
    generation: 8,
    gameHint: isShiningPearl ? "shining-pearl" : "brilliant-diamond",
    gameHintLabel: isShiningPearl ? "Gen 8 · Shining Pearl" : "Gen 8 · Brilliant Diamond",
    locationTable: "gen8bdsp",
    trainerName,
    trainerId,
    badgeCount,
    party,
    boxes,
    boxMeta,
    fileName,
  };
}

function parseSwishBoxMeta(boxLayoutBlock: DecodedSCBlock | undefined, boxCount: number): ParsedSaveBox[] {
  const boxMeta: ParsedSaveBox[] = [];
  const layoutView = boxLayoutBlock
    ? new DataView(boxLayoutBlock.data.buffer, boxLayoutBlock.data.byteOffset, boxLayoutBlock.data.byteLength)
    : null;

  for (let boxIdx = 0; boxIdx < boxCount; boxIdx += 1) {
    const offset = boxIdx * BOX_NAME_STRIDE;
    const decoded =
      layoutView && offset + BOX_NAME_STRIDE <= layoutView.byteLength
        ? decodeGen5String(layoutView, offset, 16)
        : "";
    boxMeta.push({ index: boxIdx, name: decoded || `Box ${boxIdx + 1}` });
  }
  return boxMeta;
}

function parseSwishPartyAndBoxes(
  partyData: Uint8Array,
  boxData: Uint8Array | undefined,
  generation: 8 | 9,
  maxSpeciesId: number,
  boxCount: number,
): { party: ParsedSavePokemon[]; boxes: ParsedSavePokemon[] } {
  const partyCountOffset = 6 * PK89_PARTY_SIZE;
  const partyCount =
    partyCountOffset < partyData.length ? Math.min(6, partyData[partyCountOffset]) : 6;

  const party: ParsedSavePokemon[] = [];
  for (let i = 0; i < partyCount; i += 1) {
    const mon = parsePk89(partyData, i * PK89_PARTY_SIZE, generation, maxSpeciesId, true, {
      partySlot: i,
    });
    if (mon && !mon.isEgg) {
      party.push(mon);
    }
  }

  const boxes: ParsedSavePokemon[] = [];
  if (boxData) {
    for (let boxIdx = 0; boxIdx < boxCount; boxIdx += 1) {
      const boxStart = boxIdx * 30 * PK89_PARTY_SIZE;
      if (boxStart >= boxData.length) break;
      for (let slotIdx = 0; slotIdx < 30; slotIdx += 1) {
        const slotOff = boxStart + slotIdx * PK89_PARTY_SIZE;
        if (slotOff + PK89_STORED_SIZE > boxData.length) break;
        const mon = parsePk89(boxData, slotOff, generation, maxSpeciesId, false, {
          boxIndex: boxIdx,
          boxSlot: slotIdx,
        });
        if (mon && !mon.isEgg) {
          boxes.push(mon);
        }
      }
    }
  }

  return { party, boxes };
}

/**
 * Attempt to detect and parse a decrypted Switch SwishCrypto save (Gen 8 SwSh or Gen 9 SV).
 * Returns `null` if the buffer is not a recognized SwishCrypto save.
 */
export function tryParseSwishCryptoSave(
  bytes: Uint8Array,
  fileName: string,
): ParsedSaveFile | null {
  const blocks = readSwishCryptoBlocks(bytes, SWISH_WANTED_KEYS);
  if (!blocks) return null;

  // Gen 8 Sword / Shield
  const swshStatus = blocks.get(SWSH_K_MY_STATUS);
  const swshParty = blocks.get(SWSH_K_PARTY);
  if (swshStatus && swshParty && swshStatus.data.length >= 0xca) {
    const statusView = new DataView(
      swshStatus.data.buffer,
      swshStatus.data.byteOffset,
      swshStatus.data.byteLength,
    );
    const trainerId = statusView.getUint16(0xa0, true);
    const gameByte = statusView.getUint8(0xa4);
    const trainerName = decodeGen5String(statusView, 0xb0, 12);

    const miscBlock = blocks.get(SWSH_K_MISC);
    const badgeCount = miscBlock && miscBlock.data.length > 0 ? countSetBits(miscBlock.data[0]) : 0;

    const { party, boxes } = parseSwishPartyAndBoxes(
      swshParty.data,
      blocks.get(SWSH_K_BOX)?.data,
      8,
      898,
      32,
    );
    const boxMeta = parseSwishBoxMeta(blocks.get(SWSH_K_BOX_LAYOUT), 32);

    const isShield = gameByte === 45;
    const isSword = gameByte === 44;
    return {
      generation: 8,
      gameHint: isShield ? "shield" : "sword",
      gameHintLabel: isShield
        ? "Gen 8 · Shield"
        : isSword
          ? "Gen 8 · Sword"
          : "Gen 8 · Sword / Shield",
      locationTable: "gen8swsh",
      trainerName,
      trainerId,
      badgeCount,
      party,
      boxes,
      boxMeta,
      fileName,
    };
  }

  // Gen 9 Scarlet / Violet
  const svStatus = blocks.get(SV_K_MY_STATUS);
  const svParty = blocks.get(SV_K_PARTY);
  if (svStatus && svParty && svStatus.data.length >= 0x2a) {
    const statusView = new DataView(
      svStatus.data.buffer,
      svStatus.data.byteOffset,
      svStatus.data.byteLength,
    );
    const trainerId = statusView.getUint16(0x00, true);
    const gameByte = statusView.getUint8(0x04);
    const trainerName = decodeGen5String(statusView, 0x10, 12);

    const badgeNumbers: number[] = [];
    for (const gym of SV_GYM_CLEAR_KEYS) {
      const blk = blocks.get(gym.key);
      if (blk && blk.type === SCTypeCode.Bool2) {
        badgeNumbers.push(gym.badgeNumber);
      }
    }

    const { party, boxes } = parseSwishPartyAndBoxes(
      svParty.data,
      blocks.get(SV_K_BOX)?.data,
      9,
      1025,
      32,
    );
    const boxMeta = parseSwishBoxMeta(blocks.get(SV_K_BOX_LAYOUT), 32);

    const isViolet = gameByte === 51;
    const isScarlet = gameByte === 50;
    return {
      generation: 9,
      gameHint: isViolet ? "violet" : "scarlet",
      gameHintLabel: isViolet
        ? "Gen 9 · Violet"
        : isScarlet
          ? "Gen 9 · Scarlet"
          : "Gen 9 · Scarlet / Violet",
      locationTable: "gen9",
      trainerName,
      trainerId,
      badgeCount: badgeNumbers.length,
      badgeNumbers,
      party,
      boxes,
      boxMeta,
      fileName,
    };
  }

  return null;
}
