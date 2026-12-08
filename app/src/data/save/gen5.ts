import {
  BLOCK_SHUFFLE_ORDERS,
  countSetBits,
  crc16Ccitt,
  cryptGen45Words,
  makeSaveIdentity,
  sumUint16Words,
  unpackIvWord,
} from "./crypto";
import { decodeGen5String } from "./tables/text";
import { SaveParseError, type ParsedSaveBox, type ParsedSaveFile, type ParsedSavePokemon } from "./types";

const GEN5_PARTY_BLOCK = 0x18e00;
const GEN5_PARTY_SIZE = 0x534;
const GEN5_TRAINER_BLOCK = 0x19400;
const GEN5_BOX_NAMES_BLOCK = 0x00000;
const GEN5_BOX_START = 0x00400;
const GEN5_BOX_STRIDE = 0x1000;
const GEN5_BOX_COUNT = 24;

// Info/checksum footer blocks that distinguish BW vs B2W2
const BW_INFO_OFFSET = 0x23f00;
const BW_INFO_LEN = 0x8c;
const B2W2_INFO_OFFSET = 0x25f00;
const B2W2_INFO_LEN = 0x94;

const BW_BADGES_OFFSET = 0x21d04;
const B2W2_BADGES_OFFSET = 0x21e04;

export function detectGen5Variant(bytes: Uint8Array): "bw" | "b2w2" | null {
  if (bytes.length < 0x80000) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Validate party block CRC-16-CCITT (CRC sits at partyOffset + partySize + 2 in Gen 5 blocks)
  const partyCrcStored = view.getUint16(GEN5_PARTY_BLOCK + GEN5_PARTY_SIZE + 2, true);
  const partyCrcComputed = crc16Ccitt(bytes, GEN5_PARTY_BLOCK, GEN5_PARTY_SIZE);
  const partyValid = partyCrcStored === partyCrcComputed;

  const b2w2CrcStored = view.getUint16(B2W2_INFO_OFFSET + B2W2_INFO_LEN + 2, true);
  const b2w2CrcComputed = crc16Ccitt(bytes, B2W2_INFO_OFFSET, B2W2_INFO_LEN);
  if (b2w2CrcStored === b2w2CrcComputed && partyValid) {
    return "b2w2";
  }

  const bwCrcStored = view.getUint16(BW_INFO_OFFSET + BW_INFO_LEN + 2, true);
  const bwCrcComputed = crc16Ccitt(bytes, BW_INFO_OFFSET, BW_INFO_LEN);
  if (bwCrcStored === bwCrcComputed && partyValid) {
    return "bw";
  }

  // Fallback if party block alone validates cleanly (e.g. partial/trimmed emulator saves)
  if (partyValid) {
    return "bw";
  }
  return null;
}

function parseGen5Pokemon(
  bytes: Uint8Array,
  offset: number,
  isParty: boolean,
  slotInfo: { partySlot?: number; boxIndex?: number; boxSlot?: number },
): ParsedSavePokemon | null {
  const size = isParty ? 220 : 136;
  if (offset + size > bytes.length) return null;

  const copy = bytes.slice(offset, offset + size);
  const view = new DataView(copy.buffer);
  const pid = view.getUint32(0x00, true);
  const storedChecksum = view.getUint16(0x06, true);
  if (pid === 0 && storedChecksum === 0) return null;

  cryptGen45Words(view, 0x08, 0x80, storedChecksum);
  if (sumUint16Words(view, 0x08, 0x80) !== storedChecksum) {
    return null;
  }

  if (isParty) {
    cryptGen45Words(view, 0x88, size - 0x88, pid);
  }

  const shift = ((pid >>> 13) & 0x1f) % 24;
  const order = BLOCK_SHUFFLE_ORDERS[shift];
  const blockOffsets = [0, 0, 0, 0];
  for (let phys = 0; phys < 4; phys += 1) {
    blockOffsets[order[phys]] = 0x08 + phys * 32;
  }

  const aOff = blockOffsets[0];
  const bOff = blockOffsets[1];
  const cOff = blockOffsets[2];
  const dOff = blockOffsets[3];

  const speciesNationalId = view.getUint16(aOff + 0x00, true);
  if (speciesNationalId <= 0 || speciesNationalId > 649) return null;

  const heldItemId = view.getUint16(aOff + 0x02, true);
  const otid = view.getUint32(aOff + 0x04, true);
  const exp = view.getUint32(aOff + 0x08, true);
  const abilityId = view.getUint8(aOff + 0x0d);

  const evs = {
    hp: view.getUint8(aOff + 0x10),
    attack: view.getUint8(aOff + 0x11),
    defense: view.getUint8(aOff + 0x12),
    speed: view.getUint8(aOff + 0x13),
    sp_atk: view.getUint8(aOff + 0x14),
    sp_def: view.getUint8(aOff + 0x15),
  };

  const moveIds: number[] = [];
  for (let m = 0; m < 4; m += 1) {
    const moveId = view.getUint16(bOff + m * 2, true);
    if (moveId > 0) moveIds.push(moveId);
  }

  const ivWord = view.getUint32(bOff + 0x10, true);
  const { ivs, isEgg } = unpackIvWord(ivWord);
  const formIndex = (view.getUint8(bOff + 0x18) >>> 3) & 0x1f;
  const rawNature = view.getUint8(bOff + 0x19);
  const natureIndex = rawNature < 25 ? rawNature : pid % 25;

  const nickname = decodeGen5String(view, cOff, 11);
  const metLocationId = view.getUint16(dOff + 0x10, true);
  const rawLevel = isParty ? view.getUint8(0x8c) : null;

  return {
    saveIdentity: makeSaveIdentity(5, pid, otid),
    speciesNationalId,
    formIndex,
    nickname,
    level: rawLevel !== null && rawLevel >= 1 && rawLevel <= 100 ? rawLevel : null,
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

/**
 * Parse a 512 KB Gen 5 (Black, White, Black 2, White 2) save buffer.
 */
export function parseGen5Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const variant = detectGen5Variant(bytes);
  if (!variant) {
    throw new SaveParseError(
      "Could not validate Gen 5 save checksums. Make sure this is a valid Black, White, Black 2, or White 2 .sav/.dsv file.",
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trainerName = decodeGen5String(view, GEN5_TRAINER_BLOCK + 0x04, 8);
  const trainerId = view.getUint16(GEN5_TRAINER_BLOCK + 0x14, true);

  const badgeByte = view.getUint8(variant === "b2w2" ? B2W2_BADGES_OFFSET : BW_BADGES_OFFSET);
  const badgeCount = countSetBits(badgeByte);

  const partyCount = Math.min(6, view.getUint32(GEN5_PARTY_BLOCK + 0x04, true));
  const party: ParsedSavePokemon[] = [];
  for (let i = 0; i < partyCount; i += 1) {
    const mon = parseGen5Pokemon(bytes, GEN5_PARTY_BLOCK + 0x08 + i * 220, true, {
      partySlot: i,
    });
    if (mon && !mon.isEgg) {
      party.push(mon);
    }
  }

  const boxes: ParsedSavePokemon[] = [];
  for (let boxIdx = 0; boxIdx < GEN5_BOX_COUNT; boxIdx += 1) {
    const boxStart = GEN5_BOX_START + boxIdx * GEN5_BOX_STRIDE;
    for (let slotIdx = 0; slotIdx < 30; slotIdx += 1) {
      const mon = parseGen5Pokemon(bytes, boxStart + slotIdx * 136, false, {
        boxIndex: boxIdx,
        boxSlot: slotIdx,
      });
      if (mon && !mon.isEgg) {
        boxes.push(mon);
      }
    }
  }

  const boxMeta: ParsedSaveBox[] = [];
  for (let boxIdx = 0; boxIdx < GEN5_BOX_COUNT; boxIdx += 1) {
    const nameOffset = GEN5_BOX_NAMES_BLOCK + 0x04 + boxIdx * 40;
    const decoded = decodeGen5String(view, nameOffset, 20);
    boxMeta.push({ index: boxIdx, name: decoded || `Box ${boxIdx + 1}` });
  }

  return {
    generation: 5,
    gameHint: variant === "b2w2" ? "black-2" : "black",
    gameHintLabel: variant === "b2w2" ? "Gen 5 · Black 2 / White 2" : "Gen 5 · Black / White",
    trainerName,
    trainerId,
    badgeCount,
    party,
    boxes,
    boxMeta,
    fileName,
  };
}
