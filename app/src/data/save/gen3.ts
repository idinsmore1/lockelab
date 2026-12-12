import {
  clampLevel,
  makeSaveIdentity,
  readBoxMeta,
  readEvs6,
  readMoves4,
  readPartyAndBoxes,
  sumUint16Words,
  unpackIvWord,
  unshuffleBlocks,
} from "./crypto";
import { GEN3_SPECIES_TO_NATIONAL_ID } from "./tables/idTables";
import { decodeGen3String } from "./tables/text";
import { parseGenderByte, SaveParseError, type ParsedSaveFile, type ParsedSavePokemon } from "./types";

const SECTION_SIZE = 0x1000;
const SECTIONS_PER_SLOT = 14;
const SLOT_SIZE = SECTION_SIZE * SECTIONS_PER_SLOT;
const SECTION_DATA_LENGTHS = [3884, 3968, 3968, 3968, 3848, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 2000];
const LARGE_BLOCK_SECTOR_USED = 0xf80;

/**
 * SaveBlock1 ("large block") is split across section IDs 1–4, 0xF80 bytes each. Offsets such as the
 * event-flag array (0x1270 on Emerald) are relative to that assembled block, so they must be mapped
 * to (section, offset-within-section) — the sections are physically rotated within the slot.
 */
export function gen3LargeBlockByteOffset(sections: ReadonlyMap<number, number>, largeOffset: number): number | null {
  const sectionId = 1 + Math.floor(largeOffset / LARGE_BLOCK_SECTOR_USED);
  const secOff = sectionId <= 4 ? sections.get(sectionId) : undefined;
  return secOff === undefined ? null : secOff + (largeOffset % LARGE_BLOCK_SECTOR_USED);
}

const VARIANT_CONFIG = {
  rs: { partyCount: 0x0234, partyData: 0x0238, flags: 0x1220, badgeFlag: 0x807, gameHint: "ruby", label: "Gen 3 · Ruby / Sapphire" },
  emerald: { partyCount: 0x0234, partyData: 0x0238, flags: 0x1270, badgeFlag: 0x867, gameHint: "emerald", label: "Gen 3 · Emerald" },
  frlg: { partyCount: 0x0034, partyData: 0x0038, flags: 0x0ee0, badgeFlag: 0x820, gameHint: "firered", label: "Gen 3 · FireRed / LeafGreen" },
} as const;

function readGen3Slot(view: DataView, slotOffset: number): { saveIndex: number; sections: Map<number, number> } | null {
  if (slotOffset + SLOT_SIZE > view.byteLength) return null;
  const sections = new Map<number, number>();
  let saveIndex = 0;

  for (let i = 0; i < SECTIONS_PER_SLOT; i += 1) {
    const secOff = slotOffset + i * SECTION_SIZE;
    const id = view.getUint16(secOff + 0xff4, true);
    const stored = view.getUint16(secOff + 0xff6, true);
    if (view.getUint32(secOff + 0xff8, true) !== 0x08012025 || id >= SECTIONS_PER_SLOT) return null;
    let sum = 0;
    for (let j = 0; j < SECTION_DATA_LENGTHS[id]; j += 4) sum = (sum + view.getUint32(secOff + j, true)) >>> 0;
    if (stored !== (((sum & 0xffff) + (sum >>> 16)) & 0xffff)) return null;
    sections.set(id, secOff);
    saveIndex = Math.max(saveIndex, view.getUint32(secOff + 0xffc, true));
  }
  return sections.size === SECTIONS_PER_SLOT ? { saveIndex, sections } : null;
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

  const key = (pid ^ otid) >>> 0;
  const decView = new DataView(new ArrayBuffer(48));
  for (let i = 0; i < 48; i += 4) decView.setUint32(i, (view.getUint32(0x20 + i, true) ^ key) >>> 0, true);
  if (sumUint16Words(decView, 0, 48) !== view.getUint16(0x1c, true)) return null;

  const [gOff, aOff, eOff, mOff] = unshuffleBlocks(pid % 24, 0, 12);
  const internalSpecies = decView.getUint16(gOff, true);
  if (internalSpecies === 0) return null;
  const speciesNationalId = GEN3_SPECIES_TO_NATIONAL_ID[internalSpecies] ?? internalSpecies;
  if (speciesNationalId <= 0 || speciesNationalId > 386) return null;

  const { ivs, isEgg, abilityBit } = unpackIvWord(decView.getUint32(mOff + 4, true));
  return {
    saveIdentity: makeSaveIdentity(3, pid, otid),
    speciesNationalId,
    formIndex: 0,
    nickname: decodeGen3String(bytes.subarray(offset + 0x08, offset + 0x12)),
    level: clampLevel(isParty ? view.getUint8(0x54) : null),
    exp: decView.getUint32(gOff + 4, true),
    abilityId: null,
    abilitySlot: abilityBit,
    natureIndex: pid % 25,
    heldItemId: decView.getUint16(gOff + 2, true),
    moveIds: readMoves4(decView, aOff),
    ivs,
    evs: readEvs6(decView, eOff),
    metLocationId: decView.getUint8(mOff + 1),
    isEgg,
    isParty,
    ...slotInfo,
  };
}

export type Gen3Variant = "rs" | "frlg" | "emerald";

/**
 * Which Gen 3 game wrote this save, from section 0 (same rule as PKHeX `SaveUtil.GetVersionG3SAV`).
 * Offset 0xAC is the fixed value 1 in FireRed/LeafGreen, the encryption key in Emerald, and Battle
 * Tower data in Ruby/Sapphire (0 until the player uses the Battle Tower). A non-zero value is
 * therefore only Emerald if the section holds data past 0x890, where the Ruby/Sapphire block ends.
 */
export function detectGen3Variant(bytes: Uint8Array, sec0: number): Gen3Variant {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const gameCode = view.getUint32(sec0 + 0x00ac, true);
  if (gameCode === 1) return "frlg";
  if (gameCode === 0) return "rs";
  for (let i = sec0 + 0x890; i < sec0 + 0xf2c; i += 1) {
    if (bytes[i] !== 0) return "emerald";
  }
  return "rs";
}

export function parseGen3Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const slotA = readGen3Slot(view, 0);
  const slotB = readGen3Slot(view, SLOT_SIZE);
  const activeSlot = slotA && slotB ? (slotB.saveIndex > slotA.saveIndex ? slotB : slotA) : (slotA ?? slotB);
  if (!activeSlot) {
    throw new SaveParseError("Could not validate Gen 3 save sections. Make sure this is an in-game .sav file (not an emulator save state).");
  }

  const sec0 = activeSlot.sections.get(0)!;
  const sec1 = activeSlot.sections.get(1)!;
  const cfg = VARIANT_CONFIG[detectGen3Variant(bytes, sec0)];

  const pcBuffer = new Uint8Array(8 * 3968 + 2000);
  for (let s = 5, writePos = 0; s <= 13; s += 1) {
    const len = SECTION_DATA_LENGTHS[s];
    const secOff = activeSlot.sections.get(s)!;
    pcBuffer.set(bytes.subarray(secOff, secOff + len), writePos);
    writePos += len;
  }

  const partyCount = Math.min(6, view.getUint32(sec1 + cfg.partyCount, true));
  const { party, boxes } = readPartyAndBoxes(
    partyCount,
    (i) => parseGen3Pokemon(bytes, sec1 + cfg.partyData + i * 100, true, { partySlot: i }),
    14,
    (b, s) => parseGen3Pokemon(pcBuffer, 4 + (b * 30 + s) * 80, false, { boxIndex: b, boxSlot: s }),
  );

  let badgeCount = 0;
  for (let i = 0; i < 8; i += 1) {
    const flag = cfg.badgeFlag + i;
    const byteIdx = gen3LargeBlockByteOffset(activeSlot.sections, cfg.flags + (flag >> 3));
    if (byteIdx !== null && ((bytes[byteIdx] >> (flag & 7)) & 1) === 1) badgeCount += 1;
  }

  const ptHours = view.getUint16(sec0 + 0x000e, true);
  const ptMinutes = view.getUint8(sec0 + 0x0010);
  const ptSeconds = view.getUint8(sec0 + 0x0011);
  const playtimeSeconds = ptMinutes < 60 && ptSeconds < 60 ? ptHours * 3600 + ptMinutes * 60 + ptSeconds : null;

  return {
    generation: 3, gameHint: cfg.gameHint, gameHintLabel: cfg.label,
    trainerName: decodeGen3String(bytes.subarray(sec0, sec0 + 8)),
    trainerId: view.getUint16(sec0 + 0x000a, true),
    secretId: view.getUint16(sec0 + 0x000c, true),
    trainerGender: parseGenderByte(view.getUint8(sec0 + 0x0008)),
    badgeCount,
    saveCounter: activeSlot.saveIndex,
    playtimeSeconds,
    pcBoxesComplete: true,
    party, boxes,
    boxMeta: readBoxMeta(14, (i) => decodeGen3String(pcBuffer.subarray(0x8344 + i * 9, 0x8344 + i * 9 + 9))),
    fileName,
  };
}
