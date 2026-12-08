import {
  BLOCK_SHUFFLE_ORDERS,
  countSetBits,
  crc16Ccitt,
  cryptGen45Words,
  makeSaveIdentity,
  sumUint16Words,
  unpackIvWord,
} from "./crypto";
import { decodeGen4String } from "./tables/text";
import { SaveParseError, type ParsedSaveBox, type ParsedSaveFile, type ParsedSavePokemon } from "./types";

const GEN4_SLOT_B_OFFSET = 0x40000;

interface Gen4Layout {
  variant: "dp" | "platinum" | "hgss";
  gameHint: string;
  gameHintLabel: string;
  generalSize: number;
  footerSize: number; // 20 for DP/Pt, 16 for HGSS
  storageOffset: number;
  storageSize: number;
  trainerNameOffset: number;
  trainerIdOffset: number;
  badgesOffset: number;
  kantoBadgesOffset: number | null;
  partyCountOffset: number;
  partyDataOffset: number;
  boxDataOffset: number;
  boxStride: number; // 30*136 for DP/Pt, 0x1000 for HGSS
  boxNamesOffset: number;
}

const GEN4_LAYOUTS: readonly Gen4Layout[] = [
  {
    variant: "platinum",
    gameHint: "platinum",
    gameHintLabel: "Gen 4 · Platinum",
    generalSize: 0xcf2c,
    footerSize: 20,
    storageOffset: 0xcf2c,
    storageSize: 0x121e4,
    trainerNameOffset: 0x0068,
    trainerIdOffset: 0x0078,
    badgesOffset: 0x0082,
    kantoBadgesOffset: null,
    partyCountOffset: 0x009c,
    partyDataOffset: 0x00a0,
    boxDataOffset: 0x0004,
    boxStride: 30 * 136,
    boxNamesOffset: 0x11ee4,
  },
  {
    variant: "hgss",
    gameHint: "heartgold",
    gameHintLabel: "Gen 4 · HeartGold / SoulSilver",
    generalSize: 0xf628,
    footerSize: 16,
    storageOffset: 0xf700,
    storageSize: 0x12310,
    trainerNameOffset: 0x0064,
    trainerIdOffset: 0x0074,
    badgesOffset: 0x007e,
    kantoBadgesOffset: 0x0086,
    partyCountOffset: 0x0094,
    partyDataOffset: 0x0098,
    boxDataOffset: 0x0000,
    boxStride: 0x1000,
    boxNamesOffset: 0x12008,
  },
  {
    variant: "dp",
    gameHint: "diamond",
    gameHintLabel: "Gen 4 · Diamond / Pearl",
    generalSize: 0xc100,
    footerSize: 20,
    storageOffset: 0xc100,
    storageSize: 0x121e0,
    trainerNameOffset: 0x0064,
    trainerIdOffset: 0x0074,
    badgesOffset: 0x007e,
    kantoBadgesOffset: null,
    partyCountOffset: 0x0094,
    partyDataOffset: 0x0098,
    boxDataOffset: 0x0004,
    boxStride: 30 * 136,
    boxNamesOffset: 0x11ee4,
  },
];

interface ValidBlock {
  offset: number;
  saveCount: number;
}

function validateGen4Block(
  bytes: Uint8Array,
  view: DataView,
  blockOffset: number,
  blockSize: number,
  footerSize: number,
): ValidBlock | null {
  if (blockOffset + blockSize > bytes.length) return null;
  const dataLen = blockSize - footerSize;
  const storedCrc = view.getUint16(blockOffset + blockSize - 2, true);
  const computedCrc = crc16Ccitt(bytes, blockOffset, dataLen);
  if (storedCrc !== computedCrc) return null;

  // Save counter sits at footer + 0 for DP/Pt/HGSS (u32)
  const footerStart = blockOffset + dataLen;
  const saveCount =
    footerSize === 20
      ? view.getUint32(footerStart + 4, true)
      : view.getUint32(footerStart + 0, true);
  return { offset: blockOffset, saveCount };
}

function pickActiveGen4Block(
  bytes: Uint8Array,
  view: DataView,
  relativeOffset: number,
  blockSize: number,
  footerSize: number,
): ValidBlock | null {
  const slotA = validateGen4Block(bytes, view, relativeOffset, blockSize, footerSize);
  const slotB = validateGen4Block(
    bytes,
    view,
    GEN4_SLOT_B_OFFSET + relativeOffset,
    blockSize,
    footerSize,
  );
  if (slotA && slotB) {
    return slotB.saveCount > slotA.saveCount ? slotB : slotA;
  }
  return slotA ?? slotB;
}

export function detectGen4Layout(bytes: Uint8Array): {
  layout: Gen4Layout;
  generalOffset: number;
  storageOffset: number;
} | null {
  if (bytes.length < 0x80000) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  for (const layout of GEN4_LAYOUTS) {
    const general = pickActiveGen4Block(bytes, view, 0, layout.generalSize, layout.footerSize);
    if (!general) continue;
    const storage = pickActiveGen4Block(
      bytes,
      view,
      layout.storageOffset,
      layout.storageSize,
      layout.footerSize,
    );
    if (storage) {
      return {
        layout,
        generalOffset: general.offset,
        storageOffset: storage.offset,
      };
    }
  }
  return null;
}

function parseGen4Pokemon(
  bytes: Uint8Array,
  offset: number,
  isParty: boolean,
  slotInfo: { partySlot?: number; boxIndex?: number; boxSlot?: number },
): ParsedSavePokemon | null {
  const size = isParty ? 236 : 136;
  if (offset + size > bytes.length) return null;

  const copy = bytes.slice(offset, offset + size);
  const view = new DataView(copy.buffer);
  const pid = view.getUint32(0x00, true);
  const storedChecksum = view.getUint16(0x06, true);
  if (pid === 0 && storedChecksum === 0) return null;

  // Decrypt 128-byte core payload (0x08..0x88) with checksum seed
  cryptGen45Words(view, 0x08, 0x80, storedChecksum);
  if (sumUint16Words(view, 0x08, 0x80) !== storedChecksum) {
    return null;
  }

  // Decrypt party tail (0x88..0xEC) with PID seed
  if (isParty) {
    cryptGen45Words(view, 0x88, size - 0x88, pid);
  }

  // Unshuffle 4 x 32-byte blocks (A=0, B=1, C=2, D=3)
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
  if (speciesNationalId <= 0 || speciesNationalId > 493) return null;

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
  const platHgssMetLoc = view.getUint16(bOff + 0x1e, true);
  const dpMetLoc = view.getUint16(dOff + 0x10, true);
  const metLocationId = platHgssMetLoc > 0 ? platHgssMetLoc : dpMetLoc;

  const nickname = decodeGen4String(view, cOff, 11);
  const rawLevel = isParty ? view.getUint8(0x8c) : null;

  return {
    saveIdentity: makeSaveIdentity(4, pid, otid),
    speciesNationalId,
    formIndex,
    nickname,
    level: rawLevel !== null && rawLevel >= 1 && rawLevel <= 100 ? rawLevel : null,
    exp,
    abilityId: abilityId > 0 ? abilityId : null,
    abilitySlot: null,
    natureIndex: pid % 25,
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
 * Parse a 512 KB Gen 4 (Diamond, Pearl, Platinum, HeartGold, SoulSilver) save buffer.
 */
export function parseGen4Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const detected = detectGen4Layout(bytes);
  if (!detected) {
    throw new SaveParseError(
      "Could not validate Gen 4 save checksums. Make sure this is a valid DP, Platinum, or HGSS .sav/.dsv file.",
    );
  }

  const { layout, generalOffset, storageOffset } = detected;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const trainerName = decodeGen4String(view, generalOffset + layout.trainerNameOffset, 8);
  const trainerId = view.getUint16(generalOffset + layout.trainerIdOffset, true);
  const primaryBadges = countSetBits(view.getUint8(generalOffset + layout.badgesOffset));
  const kantoBadges =
    layout.kantoBadgesOffset !== null
      ? countSetBits(view.getUint8(generalOffset + layout.kantoBadgesOffset))
      : 0;

  const partyCount = Math.min(6, view.getUint32(generalOffset + layout.partyCountOffset, true));
  const party: ParsedSavePokemon[] = [];
  for (let i = 0; i < partyCount; i += 1) {
    const mon = parseGen4Pokemon(
      bytes,
      generalOffset + layout.partyDataOffset + i * 236,
      true,
      { partySlot: i },
    );
    if (mon && !mon.isEgg) {
      party.push(mon);
    }
  }

  const boxes: ParsedSavePokemon[] = [];
  for (let boxIdx = 0; boxIdx < 18; boxIdx += 1) {
    const boxStart = storageOffset + layout.boxDataOffset + boxIdx * layout.boxStride;
    for (let slotIdx = 0; slotIdx < 30; slotIdx += 1) {
      const mon = parseGen4Pokemon(bytes, boxStart + slotIdx * 136, false, {
        boxIndex: boxIdx,
        boxSlot: slotIdx,
      });
      if (mon && !mon.isEgg) {
        boxes.push(mon);
      }
    }
  }

  const boxMeta: ParsedSaveBox[] = [];
  for (let boxIdx = 0; boxIdx < 18; boxIdx += 1) {
    const nameOffset = storageOffset + layout.boxNamesOffset + boxIdx * 40;
    const decoded = decodeGen4String(view, nameOffset, 20);
    boxMeta.push({ index: boxIdx, name: decoded || `Box ${boxIdx + 1}` });
  }

  return {
    generation: 4,
    gameHint: layout.gameHint,
    gameHintLabel: layout.gameHintLabel,
    trainerName,
    trainerId,
    badgeCount: primaryBadges + kantoBadges,
    party,
    boxes,
    boxMeta,
    fileName,
  };
}
