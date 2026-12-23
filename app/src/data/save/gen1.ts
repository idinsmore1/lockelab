import {
  clampLevel,
  extractSetBadgeNumbers,
  hashOtBytes,
  isNonBlankRange,
  parsePlaytimeHms,
  readBoxMeta,
  statExpToEv,
  unpackGen12Dv16,
} from "./crypto";
import { GEN1_SPECIES_TO_NATIONAL_ID } from "./tables/idTables";
import { decodeGen12String } from "./tables/text";
import { SaveParseError, type ParsedSaveFile, type ParsedSavePokemon } from "./types";

interface Gen1Layout {
  region: "int" | "jpn";
  otOffset: number;
  badgesOffset: number;
  tidOffset: number;
  pikaFriendshipOffset: number;
  currentBoxIndexOffset: number;
  starterOffset: number;
  playTimeOffset: number | null;
  partyOffset: number;
  currentBoxOffset: number;
  checksumOffset: number;
  boxCount: number;
  boxSlotCount: number;
  stringLen: number;
}

const GEN1_LAYOUTS: readonly Gen1Layout[] = [
  { region: "int", otOffset: 0x2598, badgesOffset: 0x2602, tidOffset: 0x2605, pikaFriendshipOffset: 0x271c, currentBoxIndexOffset: 0x284c, starterOffset: 0x29c3, playTimeOffset: 0x2ced, partyOffset: 0x2f2c, currentBoxOffset: 0x30c0, checksumOffset: 0x3523, boxCount: 12, boxSlotCount: 20, stringLen: 11 },
  { region: "jpn", otOffset: 0x2598, badgesOffset: 0x25f8, tidOffset: 0x25fb, pikaFriendshipOffset: 0x2712, currentBoxIndexOffset: 0x2842, starterOffset: 0x29b9, playTimeOffset: null, partyOffset: 0x2ed5, currentBoxOffset: 0x302d, checksumOffset: 0x3594, boxCount: 8, boxSlotCount: 30, stringLen: 6 },
];

export function detectGen1Layout(bytes: Uint8Array): Gen1Layout | null {
  if (bytes.length < 0x8000) return null;
  for (const layout of GEN1_LAYOUTS) {
    if (!isNonBlankRange(bytes, layout.otOffset, 0x100)) continue;
    let sum = 0;
    for (let i = layout.otOffset; i < layout.checksumOffset; i += 1) sum = (sum + bytes[i]) & 0xff;
    if (bytes[layout.checksumOffset] === ((~sum) & 0xff) && bytes[layout.partyOffset] <= 6) return layout;
  }
  return null;
}

export function parseGen12List(
  bytes: Uint8Array,
  view: DataView,
  listOffset: number,
  capacity: number,
  isParty: boolean,
  stringLen: number,
  gen: 1 | 2,
  identityCounts: Map<string, number>,
  boxIndex?: number,
): ParsedSavePokemon[] {
  const isGen1 = gen === 1;
  const structSize = isParty ? (isGen1 ? 44 : 48) : (isGen1 ? 33 : 32);
  if (listOffset + (stringLen * 2 + structSize + 1) * capacity + 2 > bytes.length) return [];
  const rawCount = bytes[listOffset];
  if (rawCount === 0 || rawCount > capacity) return [];

  const speciesListStart = listOffset + 1;
  const entriesStart = listOffset + 2 + capacity;
  const otNamesStart = entriesStart + capacity * structSize;
  const nicknamesStart = otNamesStart + capacity * stringLen;
  const maxSpecies = isGen1 ? 151 : 251;
  const maxMove = isGen1 ? 165 : 251;
  const mons: ParsedSavePokemon[] = [];

  for (let i = 0; i < rawCount; i += 1) {
    const entryOff = entriesStart + i * structSize;
    const isEgg = !isGen1 && bytes[speciesListStart + i] === 0xfd;
    const speciesNationalId = isGen1
      ? GEN1_SPECIES_TO_NATIONAL_ID[bytes[entryOff] || bytes[speciesListStart + i]]
      : bytes[entryOff];
    if (!speciesNationalId || speciesNationalId < 1 || speciesNationalId > maxSpecies) continue;

    const moveIds: number[] = [];
    const moveOff = entryOff + (isGen1 ? 0x08 : 0x02);
    for (let m = 0; m < 4; m += 1) {
      const id = bytes[moveOff + m];
      if (id > 0 && id <= maxMove) moveIds.push(id);
    }

    const otid = view.getUint16(entryOff + (isGen1 ? 0x0c : 0x06), false);
    const expOff = entryOff + (isGen1 ? 0x0e : 0x08);
    const exp = (bytes[expOff] << 16) | (bytes[expOff + 1] << 8) | bytes[expOff + 2];
    const evOff = entryOff + (isGen1 ? 0x11 : 0x0b);
    const spcEv = statExpToEv(view.getUint16(evOff + 8, false));
    const dv16 = view.getUint16(entryOff + (isGen1 ? 0x1b : 0x15), false);
    const rawLevel = isGen1 ? (isParty ? bytes[entryOff + 0x21] : bytes[entryOff + 0x03]) : bytes[entryOff + 0x1f];

    const otSlice = bytes.subarray(otNamesStart + i * stringLen, otNamesStart + (i + 1) * stringLen);
    const nickname = decodeGen12String(bytes.subarray(nicknamesStart + i * stringLen, nicknamesStart + (i + 1) * stringLen));
    const baseId = `g${gen}:${otid}:${dv16.toString(16).padStart(4, "0")}:${hashOtBytes(otSlice)}`;
    const seen = (identityCounts.get(baseId) ?? 0) + 1;
    identityCounts.set(baseId, seen);
    if (isEgg) continue;

    mons.push({
      saveIdentity: seen === 1 ? baseId : `${baseId}:${seen}`, speciesNationalId, formIndex: 0, nickname,
      level: clampLevel(rawLevel), exp, abilityId: null, abilitySlot: null, natureIndex: null,
      heldItemId: isGen1 ? 0 : bytes[entryOff + 0x01], moveIds, ivs: unpackGen12Dv16(dv16),
      evs: {
        hp: statExpToEv(view.getUint16(evOff, false)), attack: statExpToEv(view.getUint16(evOff + 2, false)),
        defense: statExpToEv(view.getUint16(evOff + 4, false)), speed: statExpToEv(view.getUint16(evOff + 6, false)),
        sp_atk: spcEv, sp_def: spcEv,
      },
      metLocationId: isGen1 ? 0 : view.getUint16(entryOff + 0x1d, false) & 0x7f,
      isEgg: false, isParty, ...(isParty ? { partySlot: i } : { boxIndex, boxSlot: i }),
    });
  }
  return mons;
}

export function parseGen1Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const layout = detectGen1Layout(bytes);
  if (!layout) {
    throw new SaveParseError("Could not validate Gen 1 save checksum. Make sure this is a valid Red, Blue, or Yellow .sav file.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const starter = bytes[layout.starterOffset];
  const isYellow = starter === 0x54 || (starter === 0 && bytes[layout.pikaFriendshipOffset] !== 0);
  const identityCounts = new Map<string, number>();
  const party = parseGen12List(bytes, view, layout.partyOffset, 6, true, layout.stringLen, 1, identityCounts);
  const currentBoxRaw = bytes[layout.currentBoxIndexOffset], currentBox = currentBoxRaw & 0x7f;
  const boxesInitialized = (currentBoxRaw & 0x80) !== 0;
  const boxListSize = (layout.stringLen * 2 + 34) * layout.boxSlotCount + 2, halfBoxes = layout.boxCount / 2;

  const boxes: ParsedSavePokemon[] = [];
  let pcBoxesComplete = true;
  for (let b = 0; b < layout.boxCount; b += 1) {
    const offset = b === currentBox ? layout.currentBoxOffset
      : boxesInitialized ? (b < halfBoxes ? 0x4000 + b * boxListSize : 0x6000 + (b - halfBoxes) * boxListSize) : null;
    if (offset !== null) {
      const rawCount = offset < bytes.length ? bytes[offset] : 0xff;
      if (rawCount !== 0xff && rawCount > layout.boxSlotCount) pcBoxesComplete = false;
      boxes.push(...parseGen12List(bytes, view, offset, layout.boxSlotCount, false, layout.stringLen, 1, identityCounts, b));
    }
  }

  let playtimeSeconds: number | null = null;
  if (layout.playTimeOffset !== null && layout.playTimeOffset + 4 <= bytes.length) {
    const hours = bytes[layout.playTimeOffset];
    const minutes = bytes[layout.playTimeOffset + 2];
    const seconds = bytes[layout.playTimeOffset + 3];
    playtimeSeconds = parsePlaytimeHms(hours, minutes, seconds);
  }

  const badgeNumbers = extractSetBadgeNumbers(bytes[layout.badgesOffset]);
  return {
    generation: 1, gameHint: isYellow ? "yellow" : "red",
    gameHintLabel: isYellow ? "Gen 1 · Yellow" : "Gen 1 · Red / Blue",
    locationTable: "none",
    trainerName: decodeGen12String(bytes.subarray(layout.otOffset, layout.otOffset + layout.stringLen)),
    trainerId: view.getUint16(layout.tidOffset, false),
    secretId: null,
    badgeCount: badgeNumbers.length,
    badgeNumbers,
    saveCounter: null,
    playtimeSeconds,
    pcBoxesComplete,
    party, boxes, boxMeta: readBoxMeta(layout.boxCount, (i) => `Box ${i + 1}`), fileName,
  };
}
