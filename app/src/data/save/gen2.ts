import {
  countSetBits,
  statExpToEv,
  unpackGen12Dv16,
} from "./crypto";
import { decodeGen12String } from "./tables/text";
import {
  SaveParseError,
  type ParsedSaveBox,
  type ParsedSaveFile,
  type ParsedSavePokemon,
} from "./types";

interface Gen2Layout {
  variant: "gs" | "crystal";
  region: "int" | "jpn";
  trainerOffset: number;
  johtoBadgesOffset: number;
  currentBoxIndexOffset: number;
  boxNamesOffset: number;
  partyOffset: number;
  currentBoxOffset: number;
  checksumEnd: number;
  checksumPos1: number;
  checksumPos2: number;
  boxCount: number;
  boxSlotCount: number;
  splitAtIndex: number;
  stringLen: number;
}

const GEN2_LAYOUTS: readonly Gen2Layout[] = [
  {
    variant: "crystal",
    region: "int",
    trainerOffset: 0x2009,
    johtoBadgesOffset: 0x23e5,
    currentBoxIndexOffset: 0x2700,
    boxNamesOffset: 0x2703,
    partyOffset: 0x2865,
    currentBoxOffset: 0x2d10,
    checksumEnd: 0x2b82,
    checksumPos1: 0x2d0d,
    checksumPos2: 0x1f0d,
    boxCount: 14,
    boxSlotCount: 20,
    splitAtIndex: 7,
    stringLen: 11,
  },
  {
    variant: "gs",
    region: "int",
    trainerOffset: 0x2009,
    johtoBadgesOffset: 0x23e4,
    currentBoxIndexOffset: 0x2724,
    boxNamesOffset: 0x2727,
    partyOffset: 0x288a,
    currentBoxOffset: 0x2d6c,
    checksumEnd: 0x2d68,
    checksumPos1: 0x2d69,
    checksumPos2: 0x7e6d,
    boxCount: 14,
    boxSlotCount: 20,
    splitAtIndex: 7,
    stringLen: 11,
  },
  {
    variant: "crystal",
    region: "jpn",
    trainerOffset: 0x2009,
    johtoBadgesOffset: 0x23c7,
    currentBoxIndexOffset: 0x26e2,
    boxNamesOffset: 0x26e5,
    partyOffset: 0x281a,
    currentBoxOffset: 0x2d10,
    checksumEnd: 0x2ae2,
    checksumPos1: 0x2d0d,
    checksumPos2: 0x7f0d,
    boxCount: 9,
    boxSlotCount: 30,
    splitAtIndex: 6,
    stringLen: 6,
  },
  {
    variant: "gs",
    region: "jpn",
    trainerOffset: 0x2009,
    johtoBadgesOffset: 0x23c5,
    currentBoxIndexOffset: 0x2705,
    boxNamesOffset: 0x2708,
    partyOffset: 0x283e,
    currentBoxOffset: 0x2d10,
    checksumEnd: 0x2c8b,
    checksumPos1: 0x2d0d,
    checksumPos2: 0x7f0d,
    boxCount: 9,
    boxSlotCount: 30,
    splitAtIndex: 6,
    stringLen: 6,
  },
];

function computeGen2Checksum(bytes: Uint8Array, start: number, endInclusive: number): number {
  let sum = 0;
  for (let i = start; i <= endInclusive; i += 1) {
    sum = (sum + bytes[i]) & 0xffff;
  }
  return sum;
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

export function detectGen2Layout(bytes: Uint8Array): Gen2Layout | null {
  if (bytes.length < 0x8000) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  for (const layout of GEN2_LAYOUTS) {
    if (!isNonBlankRange(bytes, layout.trainerOffset, 0x100)) continue;
    const expected = computeGen2Checksum(bytes, layout.trainerOffset, layout.checksumEnd);
    const stored1 = view.getUint16(layout.checksumPos1, true);
    const stored2 =
      layout.checksumPos2 + 2 <= bytes.length ? view.getUint16(layout.checksumPos2, true) : -1;
    if (stored1 !== expected && stored2 !== expected) continue;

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

function parseGen2List(
  bytes: Uint8Array,
  view: DataView,
  listOffset: number,
  capacity: number,
  isParty: boolean,
  stringLen: number,
  identityCounts: Map<string, number>,
  boxIndex?: number,
): ParsedSavePokemon[] {
  const structSize = isParty ? 48 : 32;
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
    const listSpecies = bytes[speciesListStart + i];
    const isEgg = listSpecies === 0xfd;
    const entryOff = entriesStart + i * structSize;
    const speciesNationalId = bytes[entryOff];
    if (speciesNationalId < 1 || speciesNationalId > 251) {
      continue;
    }

    const heldItemId = bytes[entryOff + 0x01];
    const moveIds: number[] = [];
    for (let m = 0; m < 4; m += 1) {
      const moveId = bytes[entryOff + 0x02 + m];
      if (moveId > 0 && moveId <= 251) moveIds.push(moveId);
    }

    const otid = view.getUint16(entryOff + 0x06, false);
    const exp =
      (bytes[entryOff + 0x08] << 16) | (bytes[entryOff + 0x09] << 8) | bytes[entryOff + 0x0a];

    const spcEv = statExpToEv(view.getUint16(entryOff + 0x13, false));
    const evs = {
      hp: statExpToEv(view.getUint16(entryOff + 0x0b, false)),
      attack: statExpToEv(view.getUint16(entryOff + 0x0d, false)),
      defense: statExpToEv(view.getUint16(entryOff + 0x0f, false)),
      speed: statExpToEv(view.getUint16(entryOff + 0x11, false)),
      sp_atk: spcEv,
      sp_def: spcEv,
    };

    const dv16 = view.getUint16(entryOff + 0x15, false);
    const ivs = unpackGen12Dv16(dv16);

    const caughtData = view.getUint16(entryOff + 0x1d, false);
    const metLocationId = caughtData !== 0 ? caughtData & 0x7f : 0;

    const rawLevel = bytes[entryOff + 0x1f];
    const level = rawLevel >= 1 && rawLevel <= 100 ? rawLevel : null;

    const otSlice = bytes.subarray(otNamesStart + i * stringLen, otNamesStart + (i + 1) * stringLen);
    const nickSlice = bytes.subarray(
      nicknamesStart + i * stringLen,
      nicknamesStart + (i + 1) * stringLen,
    );
    const nickname = decodeGen12String(nickSlice);

    const baseId = `g2:${otid}:${dv16.toString(16).padStart(4, "0")}:${hashOtBytes(otSlice)}`;
    const seen = (identityCounts.get(baseId) ?? 0) + 1;
    identityCounts.set(baseId, seen);
    const saveIdentity = seen === 1 ? baseId : `${baseId}:${seen}`;

    if (isEgg) continue;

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
      heldItemId,
      moveIds,
      ivs,
      evs,
      metLocationId,
      isEgg: false,
      isParty,
      ...(isParty ? { partySlot: i } : { boxIndex, boxSlot: i }),
    });
  }

  return mons;
}

/**
 * Parse a 32 KB (or 64 KB JPN) Gen 2 (Gold, Silver, Crystal) battery save buffer.
 */
export function parseGen2Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const layout = detectGen2Layout(bytes);
  if (!layout) {
    throw new SaveParseError(
      "Could not validate Gen 2 save checksum. Make sure this is a valid Gold, Silver, or Crystal .sav file.",
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trainerId = view.getUint16(layout.trainerOffset, false);
  const trainerName = decodeGen12String(
    bytes.subarray(layout.trainerOffset + 2, layout.trainerOffset + 2 + layout.stringLen),
  );
  // Johto badges (low byte) + Kanto badges (high byte) = up to 16 badges
  const badges16 = view.getUint16(layout.johtoBadgesOffset, true);
  const badgeCount = countSetBits(badges16);

  const identityCounts = new Map<string, number>();
  const party = parseGen2List(
    bytes,
    view,
    layout.partyOffset,
    6,
    true,
    layout.stringLen,
    identityCounts,
  );

  const boxListSize = ((layout.stringLen * 2 + 32 + 1) * layout.boxSlotCount) + 2;
  const boxStride = boxListSize + 2;
  const currentBox = bytes[layout.currentBoxIndexOffset] & 0x0f;

  const boxes: ParsedSavePokemon[] = [];
  const boxMeta: ParsedSaveBox[] = [];
  for (let boxIdx = 0; boxIdx < layout.boxCount; boxIdx += 1) {
    const nameOff = layout.boxNamesOffset + boxIdx * 9;
    const decodedName = decodeGen12String(bytes.subarray(nameOff, nameOff + 9));
    boxMeta.push({ index: boxIdx, name: decodedName || `Box ${boxIdx + 1}` });

    const bankOffset =
      boxIdx < layout.splitAtIndex
        ? 0x4000 + boxIdx * boxStride
        : 0x6000 + (boxIdx - layout.splitAtIndex) * boxStride;

    // Prefer bank storage; if invalid count and this is the active box, fall back to CurrentBox cache
    const useOffset =
      bytes[bankOffset] > layout.boxSlotCount && boxIdx === currentBox
        ? layout.currentBoxOffset
        : bankOffset;

    boxes.push(
      ...parseGen2List(
        bytes,
        view,
        useOffset,
        layout.boxSlotCount,
        false,
        layout.stringLen,
        identityCounts,
        boxIdx,
      ),
    );
  }

  return {
    generation: 2,
    gameHint: layout.variant === "crystal" ? "crystal" : "gold",
    gameHintLabel: layout.variant === "crystal" ? "Gen 2 · Crystal" : "Gen 2 · Gold / Silver",
    locationTable: "gen2",
    trainerName,
    trainerId,
    badgeCount,
    party,
    boxes,
    boxMeta,
    fileName,
  };
}
