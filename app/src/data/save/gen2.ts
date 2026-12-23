import {
  extractSetBadgeNumbers,
  isNonBlankRange,
  KANTO_BADGE_BIT_TO_NUMBER,
  parsePlaytimeHms,
  readBoxMeta,
} from "./crypto";
import { parseGen12List } from "./gen1";
import { decodeGen12String } from "./tables/text";
import { parseGenderByte, SaveParseError, type ParsedSaveFile, type ParsedSavePokemon } from "./types";

interface Gen2Layout {
  variant: "gs" | "crystal";
  region: "int" | "jpn";
  trainerOffset: number;
  playTimeOffset: number | null;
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
  { variant: "crystal", region: "int", trainerOffset: 0x2009, playTimeOffset: 0x2052, johtoBadgesOffset: 0x23e5, currentBoxIndexOffset: 0x2700, boxNamesOffset: 0x2703, partyOffset: 0x2865, currentBoxOffset: 0x2d10, checksumEnd: 0x2b82, checksumPos1: 0x2d0d, checksumPos2: 0x1f0d, boxCount: 14, boxSlotCount: 20, splitAtIndex: 7, stringLen: 11 },
  { variant: "gs", region: "int", trainerOffset: 0x2009, playTimeOffset: 0x2053, johtoBadgesOffset: 0x23e4, currentBoxIndexOffset: 0x2724, boxNamesOffset: 0x2727, partyOffset: 0x288a, currentBoxOffset: 0x2d6c, checksumEnd: 0x2d68, checksumPos1: 0x2d69, checksumPos2: 0x7e6d, boxCount: 14, boxSlotCount: 20, splitAtIndex: 7, stringLen: 11 },
  { variant: "crystal", region: "jpn", trainerOffset: 0x2009, playTimeOffset: null, johtoBadgesOffset: 0x23c7, currentBoxIndexOffset: 0x26e2, boxNamesOffset: 0x26e5, partyOffset: 0x281a, currentBoxOffset: 0x2d10, checksumEnd: 0x2ae2, checksumPos1: 0x2d0d, checksumPos2: 0x7f0d, boxCount: 9, boxSlotCount: 30, splitAtIndex: 6, stringLen: 6 },
  { variant: "gs", region: "jpn", trainerOffset: 0x2009, playTimeOffset: null, johtoBadgesOffset: 0x23c5, currentBoxIndexOffset: 0x2705, boxNamesOffset: 0x2708, partyOffset: 0x283e, currentBoxOffset: 0x2d10, checksumEnd: 0x2c8b, checksumPos1: 0x2d0d, checksumPos2: 0x7f0d, boxCount: 9, boxSlotCount: 30, splitAtIndex: 6, stringLen: 6 },
];

export function detectGen2Layout(bytes: Uint8Array): Gen2Layout | null {
  if (bytes.length < 0x8000) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const layout of GEN2_LAYOUTS) {
    if (!isNonBlankRange(bytes, layout.trainerOffset, 0x100)) continue;
    let sum = 0;
    for (let i = layout.trainerOffset; i <= layout.checksumEnd; i += 1) sum = (sum + bytes[i]) & 0xffff;
    const stored1 = view.getUint16(layout.checksumPos1, true);
    const stored2 = layout.checksumPos2 + 2 <= bytes.length ? view.getUint16(layout.checksumPos2, true) : -1;
    if ((stored1 === sum || stored2 === sum) && bytes[layout.partyOffset] <= 6) return layout;
  }
  return null;
}

export function parseGen2Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const layout = detectGen2Layout(bytes);
  if (!layout) {
    throw new SaveParseError("Could not validate Gen 2 save checksum. Make sure this is a valid Gold, Silver, or Crystal .sav file.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const identityCounts = new Map<string, number>();
  const party = parseGen12List(bytes, view, layout.partyOffset, 6, true, layout.stringLen, 2, identityCounts);
  const boxStride = (layout.stringLen * 2 + 33) * layout.boxSlotCount + 4;
  const currentBox = bytes[layout.currentBoxIndexOffset] & 0x0f;

  const boxes: ParsedSavePokemon[] = [];
  for (let b = 0; b < layout.boxCount; b += 1) {
    const bankOffset = b < layout.splitAtIndex ? 0x4000 + b * boxStride : 0x6000 + (b - layout.splitAtIndex) * boxStride;
    const useOffset = bytes[bankOffset] > layout.boxSlotCount && b === currentBox ? layout.currentBoxOffset : bankOffset;
    boxes.push(...parseGen12List(bytes, view, useOffset, layout.boxSlotCount, false, layout.stringLen, 2, identityCounts, b));
  }

  let playtimeSeconds: number | null = null;
  if (layout.playTimeOffset !== null && layout.playTimeOffset + 4 <= bytes.length) {
    const hours = view.getUint16(layout.playTimeOffset, false);
    const minutes = bytes[layout.playTimeOffset + 2];
    const seconds = bytes[layout.playTimeOffset + 3];
    playtimeSeconds = parsePlaytimeHms(hours, minutes, seconds, 999);
  }

  const isCrystal = layout.variant === "crystal";
  const badgeWord = view.getUint16(layout.johtoBadgesOffset, true);
  const badgeNumbers = [
    ...extractSetBadgeNumbers(badgeWord & 0xff),
    ...extractSetBadgeNumbers((badgeWord >>> 8) & 0xff, 8, KANTO_BADGE_BIT_TO_NUMBER),
  ].sort((a, b) => a - b);
  return {
    generation: 2,
    gameHint: isCrystal ? "crystal" : "gold",
    gameHintLabel: isCrystal ? "Gen 2 · Crystal" : "Gen 2 · Gold / Silver",
    locationTable: "gen2",
    trainerName: decodeGen12String(bytes.subarray(layout.trainerOffset + 2, layout.trainerOffset + 2 + layout.stringLen)),
    trainerId: view.getUint16(layout.trainerOffset, false),
    secretId: null,
    ...(isCrystal && layout.region === "int" && 0x3e3d < bytes.length
      ? { trainerGender: parseGenderByte(bytes[0x3e3d]) }
      : {}),
    badgeCount: badgeNumbers.length,
    badgeNumbers,
    saveCounter: null,
    playtimeSeconds,
    pcBoxesComplete: true,
    party,
    boxes,
    boxMeta: readBoxMeta(layout.boxCount, (i) => {
      const off = layout.boxNamesOffset + i * 9;
      return decodeGen12String(bytes.subarray(off, off + 9));
    }),
    fileName,
  };
}
