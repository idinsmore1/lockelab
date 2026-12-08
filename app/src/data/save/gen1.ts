import {
  countSetBits,
  statExpToEv,
  unpackGen12Dv16,
} from "./crypto";
import { GEN1_SPECIES_TO_NATIONAL_ID } from "./tables/idTables";
import { decodeGen12String } from "./tables/text";
import {
  SaveParseError,
  type ParsedSaveBox,
  type ParsedSaveFile,
  type ParsedSavePokemon,
} from "./types";

interface Gen1Layout {
  region: "int" | "jpn";
  otOffset: number;
  badgesOffset: number;
  tidOffset: number;
  pikaFriendshipOffset: number;
  currentBoxIndexOffset: number;
  starterOffset: number;
  partyOffset: number;
  currentBoxOffset: number;
  checksumOffset: number;
  boxCount: number;
  boxSlotCount: number;
  stringLen: number;
}

const GEN1_LAYOUTS: readonly Gen1Layout[] = [
  {
    region: "int",
    otOffset: 0x2598,
    badgesOffset: 0x2602,
    tidOffset: 0x2605,
    pikaFriendshipOffset: 0x271c,
    currentBoxIndexOffset: 0x284c,
    starterOffset: 0x29c3,
    partyOffset: 0x2f2c,
    currentBoxOffset: 0x30c0,
    checksumOffset: 0x3523,
    boxCount: 12,
    boxSlotCount: 20,
    stringLen: 11,
  },
  {
    region: "jpn",
    otOffset: 0x2598,
    badgesOffset: 0x25f8,
    tidOffset: 0x25fb,
    pikaFriendshipOffset: 0x2712,
    currentBoxIndexOffset: 0x2842,
    starterOffset: 0x29b9,
    partyOffset: 0x2ed5,
    currentBoxOffset: 0x302d,
    checksumOffset: 0x3594,
    boxCount: 8,
    boxSlotCount: 30,
    stringLen: 6,
  },
];

function computeGen1Checksum(bytes: Uint8Array, start: number, end: number): number {
  let sum = 0;
  for (let i = start; i < end; i += 1) {
    sum = (sum + bytes[i]) & 0xff;
  }
  return (~sum) & 0xff;
}

function isNonBlankRange(bytes: Uint8Array, start: number, length: number): boolean {
  let hasNonZero = false;
  let hasNonFF = false;
  const end = Math.min(bytes.length, start + length);
  for (let i = start; i < end; i += 1) {
    if (bytes[i] !== 0x00) hasNonZero = true;
    if (bytes[i] !== 0xff) hasNonFF = true;
    if (hasNonZero && hasNonFF) return true;
  }
  return false;
}

export function detectGen1Layout(bytes: Uint8Array): Gen1Layout | null {
  if (bytes.length < 0x8000) return null;

  for (const layout of GEN1_LAYOUTS) {
    if (!isNonBlankRange(bytes, layout.otOffset, 0x100)) continue;
    const expected = computeGen1Checksum(bytes, layout.otOffset, layout.checksumOffset);
    if (bytes[layout.checksumOffset] !== expected) continue;

    const partyCount = bytes[layout.partyOffset];
    if (partyCount > 6) continue;
    return layout;
  }
  return null;
}

function hashOtBytes(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b === 0x50 || b === 0x00) break;
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function parseGen1List(
  bytes: Uint8Array,
  view: DataView,
  listOffset: number,
  capacity: number,
  isParty: boolean,
  stringLen: number,
  identityCounts: Map<string, number>,
  boxIndex?: number,
): ParsedSavePokemon[] {
  const structSize = isParty ? 44 : 33;
  const totalListSize = ((stringLen * 2 + structSize + 1) * capacity) + 2;
  if (listOffset + totalListSize > bytes.length) return [];

  const rawCount = bytes[listOffset];
  if (rawCount === 0 || rawCount > capacity) return [];

  const speciesListStart = listOffset + 1;
  const entriesStart = listOffset + 2 + capacity;
  const otNamesStart = entriesStart + capacity * structSize;
  const nicknamesStart = otNamesStart + capacity * stringLen;

  const mons: ParsedSavePokemon[] = [];
  for (let i = 0; i < rawCount; i += 1) {
    const entryOff = entriesStart + i * structSize;
    const speciesInternal = bytes[entryOff] || bytes[speciesListStart + i];
    const speciesNationalId = GEN1_SPECIES_TO_NATIONAL_ID[speciesInternal];
    if (!speciesNationalId || speciesNationalId < 1 || speciesNationalId > 151) {
      continue;
    }

    const moveIds: number[] = [];
    for (let m = 0; m < 4; m += 1) {
      const moveId = bytes[entryOff + 0x08 + m];
      if (moveId > 0 && moveId <= 165) moveIds.push(moveId);
    }

    const otid = view.getUint16(entryOff + 0x0c, false);
    const exp =
      (bytes[entryOff + 0x0e] << 16) | (bytes[entryOff + 0x0f] << 8) | bytes[entryOff + 0x10];

    const spcEv = statExpToEv(view.getUint16(entryOff + 0x19, false));
    const evs = {
      hp: statExpToEv(view.getUint16(entryOff + 0x11, false)),
      attack: statExpToEv(view.getUint16(entryOff + 0x13, false)),
      defense: statExpToEv(view.getUint16(entryOff + 0x15, false)),
      speed: statExpToEv(view.getUint16(entryOff + 0x17, false)),
      sp_atk: spcEv,
      sp_def: spcEv,
    };

    const dv16 = view.getUint16(entryOff + 0x1b, false);
    const ivs = unpackGen12Dv16(dv16);
    const rawLevel = isParty ? bytes[entryOff + 0x21] : bytes[entryOff + 0x03];
    const level = rawLevel >= 1 && rawLevel <= 100 ? rawLevel : null;

    const otSlice = bytes.subarray(otNamesStart + i * stringLen, otNamesStart + (i + 1) * stringLen);
    const nickSlice = bytes.subarray(
      nicknamesStart + i * stringLen,
      nicknamesStart + (i + 1) * stringLen,
    );
    const nickname = decodeGen12String(nickSlice);

    const baseId = `g1:${otid}:${dv16.toString(16).padStart(4, "0")}:${hashOtBytes(otSlice)}`;
    const seen = (identityCounts.get(baseId) ?? 0) + 1;
    identityCounts.set(baseId, seen);
    const saveIdentity = seen === 1 ? baseId : `${baseId}:${seen}`;

    mons.push({
      saveIdentity,
      speciesNationalId,
      formIndex: 0,
      nickname,
      level,
      exp,
      abilityId: null,
      abilitySlot: null,
      natureIndex: null,
      heldItemId: 0,
      moveIds,
      ivs,
      evs,
      metLocationId: 0,
      isEgg: false,
      isParty,
      ...(isParty ? { partySlot: i } : { boxIndex, boxSlot: i }),
    });
  }

  return mons;
}

/**
 * Parse a 32 KB Gen 1 (Red, Blue, Yellow) battery save buffer.
 */
export function parseGen1Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const layout = detectGen1Layout(bytes);
  if (!layout) {
    throw new SaveParseError(
      "Could not validate Gen 1 save checksum. Make sure this is a valid Red, Blue, or Yellow .sav file.",
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trainerName = decodeGen12String(bytes.subarray(layout.otOffset, layout.otOffset + layout.stringLen));
  const trainerId = view.getUint16(layout.tidOffset, false);
  const badgeCount = countSetBits(bytes[layout.badgesOffset]);

  const starter = bytes[layout.starterOffset];
  const isYellow =
    starter === 0x54 || (starter === 0 && bytes[layout.pikaFriendshipOffset] !== 0);

  const identityCounts = new Map<string, number>();
  const party = parseGen1List(
    bytes,
    view,
    layout.partyOffset,
    6,
    true,
    layout.stringLen,
    identityCounts,
  );

  const currentBoxRaw = bytes[layout.currentBoxIndexOffset];
  const currentBox = currentBoxRaw & 0x7f;
  const boxesInitialized = (currentBoxRaw & 0x80) !== 0;
  const boxListSize = ((layout.stringLen * 2 + 33 + 1) * layout.boxSlotCount) + 2;
  const halfBoxes = layout.boxCount / 2;

  const boxes: ParsedSavePokemon[] = [];
  const boxMeta: ParsedSaveBox[] = [];
  for (let boxIdx = 0; boxIdx < layout.boxCount; boxIdx += 1) {
    boxMeta.push({ index: boxIdx, name: `Box ${boxIdx + 1}` });
    let offset: number | null = null;
    if (boxIdx === currentBox) {
      offset = layout.currentBoxOffset;
    } else if (boxesInitialized) {
      offset =
        boxIdx < halfBoxes
          ? 0x4000 + boxIdx * boxListSize
          : 0x6000 + (boxIdx - halfBoxes) * boxListSize;
    }
    if (offset !== null) {
      boxes.push(
        ...parseGen1List(
          bytes,
          view,
          offset,
          layout.boxSlotCount,
          false,
          layout.stringLen,
          identityCounts,
          boxIdx,
        ),
      );
    }
  }

  return {
    generation: 1,
    gameHint: isYellow ? "yellow" : "red",
    gameHintLabel: isYellow ? "Gen 1 · Yellow" : "Gen 1 · Red / Blue",
    locationTable: "none",
    trainerName,
    trainerId,
    badgeCount,
    party,
    boxes,
    boxMeta,
    fileName,
  };
}
