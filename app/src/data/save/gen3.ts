import {
  BLOCK_SHUFFLE_ORDERS,
  makeSaveIdentity,
  sumUint16Words,
  unpackIvWord,
} from "./crypto";
import { GEN3_SPECIES_TO_NATIONAL_ID } from "./tables/idTables";
import { decodeGen3String } from "./tables/text";
import { SaveParseError, type ParsedSaveBox, type ParsedSaveFile, type ParsedSavePokemon } from "./types";

const SECTION_SIZE = 0x1000;
const SECTIONS_PER_SLOT = 14;
const SLOT_SIZE = SECTION_SIZE * SECTIONS_PER_SLOT; // 0xE000
const GEN3_SIGNATURE = 0x08012025;

// Exact data length hashed per section ID (0..13) in Gen 3 saves.
const SECTION_DATA_LENGTHS: readonly number[] = [
  3884, 3968, 3968, 3968, 3848, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 2000,
];

type Gen3Variant = "rs" | "emerald" | "frlg";

function computeGen3SectionChecksum(view: DataView, offset: number, length: number): number {
  let sum = 0;
  for (let i = 0; i < length; i += 4) {
    sum = (sum + view.getUint32(offset + i, true)) >>> 0;
  }
  return ((sum & 0xffff) + (sum >>> 16)) & 0xffff;
}

interface Gen3Slot {
  saveIndex: number;
  sections: Map<number, number>; // sectionId -> byteOffset in buffer
}

function readGen3Slot(view: DataView, slotOffset: number): Gen3Slot | null {
  if (slotOffset + SLOT_SIZE > view.byteLength) return null;
  const sections = new Map<number, number>();
  let saveIndex = 0;

  for (let i = 0; i < SECTIONS_PER_SLOT; i += 1) {
    const secOffset = slotOffset + i * SECTION_SIZE;
    const sectionId = view.getUint16(secOffset + 0xff4, true);
    const storedChecksum = view.getUint16(secOffset + 0xff6, true);
    const signature = view.getUint32(secOffset + 0xff8, true);
    const secSaveIndex = view.getUint32(secOffset + 0xffc, true);

    if (signature !== GEN3_SIGNATURE || sectionId >= SECTIONS_PER_SLOT) {
      return null;
    }
    const expectedChecksum = computeGen3SectionChecksum(
      view,
      secOffset,
      SECTION_DATA_LENGTHS[sectionId],
    );
    if (storedChecksum !== expectedChecksum) {
      return null;
    }
    sections.set(sectionId, secOffset);
    saveIndex = Math.max(saveIndex, secSaveIndex);
  }

  return sections.size === SECTIONS_PER_SLOT ? { saveIndex, sections } : null;
}

function detectGen3Variant(view: DataView, sec0Offset: number): Gen3Variant {
  const gameCode = view.getUint32(sec0Offset + 0x00ac, true);
  if (gameCode === 0) return "rs";
  if (gameCode === 1) return "frlg";
  return "emerald";
}

function readFlagCount(
  bytes: Uint8Array,
  sec2Offset: number,
  flagsStartOffset: number,
  firstFlagId: number,
  count: number,
): number {
  let badges = 0;
  for (let i = 0; i < count; i += 1) {
    const flag = firstFlagId + i;
    const byteIdx = sec2Offset + flagsStartOffset + (flag >> 3);
    if (byteIdx < bytes.length && ((bytes[byteIdx] >> (flag & 7)) & 1) === 1) {
      badges += 1;
    }
  }
  return badges;
}

function parseGen3Pokemon(
  bytes: Uint8Array,
  offset: number,
  isParty: boolean,
  slotInfo: { partySlot?: number; boxIndex?: number; boxSlot?: number },
): ParsedSavePokemon | null {
  const structSize = isParty ? 100 : 80;
  if (offset + structSize > bytes.length) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, structSize);
  const pid = view.getUint32(0x00, true);
  const otid = view.getUint32(0x04, true);
  if (pid === 0 && otid === 0) return null;

  const storedChecksum = view.getUint16(0x1c, true);
  const key = (pid ^ otid) >>> 0;

  // Decrypt 48-byte substructure payload (0x20..0x50)
  const decrypted = new Uint8Array(48);
  const decView = new DataView(decrypted.buffer);
  for (let i = 0; i < 48; i += 4) {
    decView.setUint32(i, (view.getUint32(0x20 + i, true) ^ key) >>> 0, true);
  }

  if (sumUint16Words(decView, 0, 48) !== storedChecksum) {
    return null;
  }

  // Locate G(0), A(1), E(2), M(3) substructures via pid % 24
  const order = BLOCK_SHUFFLE_ORDERS[pid % 24];
  const blockOffsets = [0, 0, 0, 0];
  for (let phys = 0; phys < 4; phys += 1) {
    blockOffsets[order[phys]] = phys * 12;
  }

  const gOff = blockOffsets[0];
  const aOff = blockOffsets[1];
  const eOff = blockOffsets[2];
  const mOff = blockOffsets[3];

  const internalSpecies = decView.getUint16(gOff + 0, true);
  if (internalSpecies === 0) return null;
  const speciesNationalId = GEN3_SPECIES_TO_NATIONAL_ID[internalSpecies] ?? internalSpecies;
  if (speciesNationalId <= 0 || speciesNationalId > 386) return null;

  const heldItemId = decView.getUint16(gOff + 2, true);
  const exp = decView.getUint32(gOff + 4, true);

  const moveIds: number[] = [];
  for (let m = 0; m < 4; m += 1) {
    const moveId = decView.getUint16(aOff + m * 2, true);
    if (moveId > 0) moveIds.push(moveId);
  }

  const evs = {
    hp: decView.getUint8(eOff + 0),
    attack: decView.getUint8(eOff + 1),
    defense: decView.getUint8(eOff + 2),
    speed: decView.getUint8(eOff + 3),
    sp_atk: decView.getUint8(eOff + 4),
    sp_def: decView.getUint8(eOff + 5),
  };

  const metLocationId = decView.getUint8(mOff + 1);
  const ivWord = decView.getUint32(mOff + 4, true);
  const { ivs, isEgg, abilityBit } = unpackIvWord(ivWord);

  const nickname = decodeGen3String(bytes.subarray(offset + 0x08, offset + 0x12));
  const level = isParty ? view.getUint8(0x54) : null;

  return {
    saveIdentity: makeSaveIdentity(3, pid, otid),
    speciesNationalId,
    formIndex: 0,
    nickname,
    level: level !== null && level >= 1 && level <= 100 ? level : null,
    exp,
    abilityId: null,
    abilitySlot: abilityBit,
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
 * Parse a 128 KB Gen 3 (Ruby, Sapphire, Emerald, FireRed, LeafGreen) save buffer.
 */
export function parseGen3Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const slotA = readGen3Slot(view, 0x00000);
  const slotB = readGen3Slot(view, SLOT_SIZE);

  let activeSlot: Gen3Slot | null = null;
  if (slotA && slotB) {
    activeSlot = slotB.saveIndex > slotA.saveIndex ? slotB : slotA;
  } else {
    activeSlot = slotA ?? slotB;
  }

  if (!activeSlot) {
    throw new SaveParseError(
      "Could not validate Gen 3 save sections. Make sure this is an in-game .sav file (not an emulator save state).",
    );
  }

  const sec0 = activeSlot.sections.get(0)!;
  const sec1 = activeSlot.sections.get(1)!;
  const sec2 = activeSlot.sections.get(2)!;

  const variant = detectGen3Variant(view, sec0);
  const trainerName = decodeGen3String(bytes.subarray(sec0, sec0 + 8));
  const trainerId = view.getUint16(sec0 + 0x000a, true);

  const partyCountOffset = variant === "frlg" ? 0x0034 : 0x0234;
  const partyDataOffset = variant === "frlg" ? 0x0038 : 0x0238;
  const partyCount = Math.min(6, view.getUint32(sec1 + partyCountOffset, true));

  const party: ParsedSavePokemon[] = [];
  for (let i = 0; i < partyCount; i += 1) {
    const mon = parseGen3Pokemon(bytes, sec1 + partyDataOffset + i * 100, true, {
      partySlot: i,
    });
    if (mon && !mon.isEgg) {
      party.push(mon);
    }
  }

  // Concatenate PC storage sections 5..13
  const pcTotalSize = 8 * 3968 + 2000;
  const pcBuffer = new Uint8Array(pcTotalSize);
  let writePos = 0;
  for (let s = 5; s <= 13; s += 1) {
    const len = SECTION_DATA_LENGTHS[s];
    const secOff = activeSlot.sections.get(s)!;
    pcBuffer.set(bytes.subarray(secOff, secOff + len), writePos);
    writePos += len;
  }

  const boxes: ParsedSavePokemon[] = [];
  for (let boxIdx = 0; boxIdx < 14; boxIdx += 1) {
    for (let slotIdx = 0; slotIdx < 30; slotIdx += 1) {
      const monOffset = 4 + (boxIdx * 30 + slotIdx) * 80;
      const mon = parseGen3Pokemon(pcBuffer, monOffset, false, {
        boxIndex: boxIdx,
        boxSlot: slotIdx,
      });
      if (mon && !mon.isEgg) {
        boxes.push(mon);
      }
    }
  }

  const boxMeta: ParsedSaveBox[] = [];
  const boxNamesStart = 4 + 14 * 30 * 80; // 0x8344
  for (let boxIdx = 0; boxIdx < 14; boxIdx += 1) {
    const nameOffset = boxNamesStart + boxIdx * 9;
    const decoded = decodeGen3String(pcBuffer.subarray(nameOffset, nameOffset + 9));
    boxMeta.push({ index: boxIdx, name: decoded || `Box ${boxIdx + 1}` });
  }

  const badgeCount =
    variant === "frlg"
      ? readFlagCount(bytes, sec2, 0x0ee0, 0x820, 8)
      : variant === "emerald"
        ? readFlagCount(bytes, sec2, 0x1270, 0x867, 8)
        : readFlagCount(bytes, sec2, 0x1220, 0x807, 8);

  const gameHint = variant === "frlg" ? "firered" : variant === "emerald" ? "emerald" : "ruby";
  const gameHintLabel =
    variant === "frlg"
      ? "Gen 3 · FireRed / LeafGreen"
      : variant === "emerald"
        ? "Gen 3 · Emerald"
        : "Gen 3 · Ruby / Sapphire";

  return {
    generation: 3,
    gameHint,
    gameHintLabel,
    trainerName,
    trainerId,
    badgeCount,
    party,
    boxes,
    boxMeta,
    fileName,
  };
}
