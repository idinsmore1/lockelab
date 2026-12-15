import { countSetBits, crc16Ccitt, crc16Invert, readBoxMeta, readPartyAndBoxes, readPk6789Mon } from "./crypto";
import { decodeGen5String } from "./tables/text";
import { parseGenderByte, SaveParseError, type Gen67Variant, type ParsedSaveFile } from "./types";

export type { Gen67Variant };

export interface Gen67IdLimits {
  maxSpeciesId: number;
  maxItemId: number;
  maxMoveId: number;
  maxAbilityId: number;
}

/**
 * Per-game maximum internal IDs for the four 3DS save layouts.
 * Source: PKHeX (`PKHeX.Core/Saves/SAV6.cs`, `SAV6XY.cs`, `SAV6AO.cs`, `SAV7SM.cs`, `SAV7USUM.cs`
 * backed by `PKHeX.Core/Legality/Legal.cs`):
 * - `xy`:
 *   - maxSpeciesId 721: `SAV6.MaxSpeciesID` -> `Legal.MaxSpeciesID_6`
 *   - maxItemId 717:    `SAV6XY.MaxItemID` -> `Legal.MaxItemID_6_XY`
 *   - maxMoveId 617:    `SAV6XY.MaxMoveID` -> `Legal.MaxMoveID_6_XY`
 *   - maxAbilityId 188: `SAV6XY.MaxAbilityID` -> `Legal.MaxAbilityID_6_XY`
 * - `oras`:
 *   - maxSpeciesId 721: `SAV6.MaxSpeciesID` -> `Legal.MaxSpeciesID_6`
 *   - maxItemId 775:    `SAV6AO.MaxItemID` -> `Legal.MaxItemID_6_AO`
 *   - maxMoveId 621:    `SAV6AO.MaxMoveID` -> `Legal.MaxMoveID_6_AO`
 *   - maxAbilityId 191: `SAV6AO.MaxAbilityID` -> `Legal.MaxAbilityID_6_AO`
 * - `sm`:
 *   - maxSpeciesId 802: `SAV7SM.MaxSpeciesID` -> `Legal.MaxSpeciesID_7`
 *   - maxItemId 920:    `SAV7SM.MaxItemID` -> `Legal.MaxItemID_7`
 *   - maxMoveId 719:    `SAV7SM.MaxMoveID` -> `Legal.MaxMoveID_7`
 *   - maxAbilityId 232: `SAV7SM.MaxAbilityID` -> `Legal.MaxAbilityID_7`
 * - `usum`:
 *   - maxSpeciesId 807: `SAV7USUM.MaxSpeciesID` -> `Legal.MaxSpeciesID_7_USUM`
 *   - maxItemId 959:    `SAV7USUM.MaxItemID` -> `Legal.MaxItemID_7_USUM`
 *   - maxMoveId 728:    `SAV7USUM.MaxMoveID` -> `Legal.MaxMoveID_7_USUM`
 *   - maxAbilityId 233: `SAV7USUM.MaxAbilityID` -> `Legal.MaxAbilityID_7_USUM`
 */
export const GEN67_ID_LIMITS: Readonly<Record<Gen67Variant, Gen67IdLimits>> = {
  xy: { maxSpeciesId: 721, maxItemId: 717, maxMoveId: 617, maxAbilityId: 188 },
  oras: { maxSpeciesId: 721, maxItemId: 775, maxMoveId: 621, maxAbilityId: 191 },
  sm: { maxSpeciesId: 802, maxItemId: 920, maxMoveId: 719, maxAbilityId: 232 },
  usum: { maxSpeciesId: 807, maxItemId: 959, maxMoveId: 728, maxAbilityId: 233 },
};

export const PK67_STORED_SIZE = 0xe8;
export const PK67_PARTY_SIZE = 0x104;
const BOX_NAME_STRIDE = 0x22;

export const GEN6_XY_SIZE = 0x65600;
export const GEN6_ORAS_SIZE = 0x76000;
export const GEN7_SM_SIZE = 0x6be00;
export const GEN7_USUM_SIZE = 0x6cc00;

export interface Gen67BlockSpec { id: number; offset: number; length: number }

export interface Gen67Layout {
  generation: 6 | 7;
  variant: Gen67Variant;
  fileSize: number;
  maxSpeciesId: number;
  boxCount: number;
  statusOtOffset: number;
  myStatus: Gen67BlockSpec;
  party: Gen67BlockSpec;
  misc: Gen67BlockSpec;
  boxLayout: Gen67BlockSpec;
  boxData: Gen67BlockSpec;
  /**
   * MyItem (bag) block. Gen 6: block 1 @ 0x400 (XY len 0xB88, ORAS len 0xB90) — block 0 is Puff.
   * Gen 7: block 0 @ 0x0 (length taken from the verified BEEF descriptor).
   * Source: PKHeX SaveBlockAccessor6XY / 6AO / 7SM / 7USUM.
   */
  items: Gen67BlockSpec;
}

export const GEN67_LAYOUTS: readonly Gen67Layout[] = [
  { generation: 6, variant: "xy", fileSize: GEN6_XY_SIZE, maxSpeciesId: GEN67_ID_LIMITS.xy.maxSpeciesId, boxCount: 31, statusOtOffset: 0x48, misc: { id: 11, offset: 0x04200, length: 0x00140 }, boxLayout: { id: 12, offset: 0x04400, length: 0x00440 }, myStatus: { id: 17, offset: 0x14000, length: 0x00170 }, party: { id: 18, offset: 0x14200, length: 0x0061c }, boxData: { id: 53, offset: 0x22600, length: 0x34ad0 }, items: { id: 1, offset: 0x00400, length: 0x00b88 } },
  { generation: 6, variant: "oras", fileSize: GEN6_ORAS_SIZE, maxSpeciesId: GEN67_ID_LIMITS.oras.maxSpeciesId, boxCount: 31, statusOtOffset: 0x48, misc: { id: 11, offset: 0x04200, length: 0x00130 }, boxLayout: { id: 12, offset: 0x04400, length: 0x00440 }, myStatus: { id: 17, offset: 0x14000, length: 0x00170 }, party: { id: 18, offset: 0x14200, length: 0x0061c }, boxData: { id: 56, offset: 0x33000, length: 0x34ad0 }, items: { id: 1, offset: 0x00400, length: 0x00b90 } },
  { generation: 7, variant: "sm", fileSize: GEN7_SM_SIZE, maxSpeciesId: GEN67_ID_LIMITS.sm.maxSpeciesId, boxCount: 32, statusOtOffset: 0x38, myStatus: { id: 3, offset: 0x01200, length: 0x000c0 }, party: { id: 4, offset: 0x01400, length: 0x0061c }, misc: { id: 9, offset: 0x04000, length: 0x00200 }, boxLayout: { id: 13, offset: 0x04800, length: 0x005e6 }, boxData: { id: 14, offset: 0x04e00, length: 0x36600 }, items: { id: 0, offset: 0x00000, length: 0x00de0 } },
  { generation: 7, variant: "usum", fileSize: GEN7_USUM_SIZE, maxSpeciesId: GEN67_ID_LIMITS.usum.maxSpeciesId, boxCount: 32, statusOtOffset: 0x38, myStatus: { id: 3, offset: 0x01400, length: 0x000c0 }, party: { id: 4, offset: 0x01600, length: 0x0061c }, misc: { id: 9, offset: 0x04400, length: 0x001fc }, boxLayout: { id: 13, offset: 0x04c00, length: 0x005e6 }, boxData: { id: 14, offset: 0x05200, length: 0x36600 }, items: { id: 0, offset: 0x00000, length: 0x00e28 } },
];

const GAME_HINTS: Record<Gen67Layout["variant"], { fallback: [string, string]; byByte: Record<number, [string, string]> }> = {
  xy: { fallback: ["x", "Gen 6 · X / Y"], byByte: { 24: ["x", "Gen 6 · X"], 25: ["y", "Gen 6 · Y"] } },
  oras: { fallback: ["omega-ruby", "Gen 6 · Omega Ruby / Alpha Sapphire"], byByte: { 27: ["omega-ruby", "Gen 6 · Omega Ruby"], 26: ["alpha-sapphire", "Gen 6 · Alpha Sapphire"] } },
  sm: { fallback: ["sun", "Gen 7 · Sun / Moon"], byByte: { 30: ["sun", "Gen 7 · Sun"], 31: ["moon", "Gen 7 · Moon"] } },
  usum: { fallback: ["ultra-sun", "Gen 7 · Ultra Sun / Ultra Moon"], byByte: { 32: ["ultra-sun", "Gen 7 · Ultra Sun"], 33: ["ultra-moon", "Gen 7 · Ultra Moon"] } },
};

export function gen67BlockDescriptorOffset(layout: Gen67Layout, blockId: number): number {
  return layout.fileSize - 0x200 + 0x14 + blockId * 8;
}

export function computeGen67BlockCrc(bytes: Uint8Array, layout: Gen67Layout, block: Gen67BlockSpec): number {
  return layout.generation === 6
    ? crc16Ccitt(bytes, block.offset, block.length)
    : crc16Invert(bytes, block.offset, block.length);
}

export function validateGen67BlockChecksum(bytes: Uint8Array, view: DataView, layout: Gen67Layout, block: Gen67BlockSpec): boolean {
  const crcOff = gen67BlockDescriptorOffset(layout, block.id) + 6;
  if (crcOff + 2 > bytes.length || block.offset + block.length > bytes.length) return false;
  return view.getUint16(crcOff, true) === computeGen67BlockCrc(bytes, layout, block);
}

export function detectGen67Layout(bytes: Uint8Array): Gen67Layout | null {
  const layout = GEN67_LAYOUTS.find((l) => l.fileSize === bytes.length);
  if (!layout) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return validateGen67BlockChecksum(bytes, view, layout, layout.party) && validateGen67BlockChecksum(bytes, view, layout, layout.myStatus) ? layout : null;
}

export function parseGen67Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const layout = detectGen67Layout(bytes);
  if (!layout) {
    throw new SaveParseError("Could not validate Gen 6/7 save block checksums. Make sure this is a decrypted 3DS 'main' save file from Citra, Azahar, or Checkpoint.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const statusOff = layout.myStatus.offset;
  const [gameHint, gameHintLabel] = GAME_HINTS[layout.variant].byByte[view.getUint8(statusOff + 0x04)] ?? GAME_HINTS[layout.variant].fallback;

  let badgeCount = 0;
  let badgeNumbers: number[] | undefined;
  if (layout.generation === 6) {
    badgeCount = countSetBits(view.getUint8(layout.misc.offset + 0x0c));
  } else {
    const stamps = (view.getUint32(layout.misc.offset + 0x08, true) >>> 4) & 0x7fff;
    badgeNumbers = [1, 2, 3, 4].filter((n) => ((stamps >>> n) & 1) === 1);
    badgeCount = badgeNumbers.length;
  }

  const partyOff = layout.party.offset;
  const partyCount = Math.min(6, view.getUint8(partyOff + 6 * PK67_PARTY_SIZE));
  const { party, boxes } = readPartyAndBoxes(
    partyCount,
    (i) => readPk6789Mon(bytes, partyOff + i * PK67_PARTY_SIZE, layout.generation, layout.maxSpeciesId, true, { partySlot: i }),
    layout.boxCount,
    (b, s) => readPk6789Mon(bytes, layout.boxData.offset + (b * 30 + s) * PK67_STORED_SIZE, layout.generation, layout.maxSpeciesId, false, { boxIndex: b, boxSlot: s }),
  );

  return {
    generation: layout.generation,
    gen67Variant: layout.variant,
    gameHint,
    gameHintLabel,
    locationTable: layout.generation === 6 ? "gen6" : "gen7",
    trainerName: decodeGen5String(view, statusOff + layout.statusOtOffset, 12),
    trainerId: view.getUint16(statusOff, true),
    secretId: view.getUint16(statusOff + 0x02, true),
    trainerGender: parseGenderByte(view.getUint8(statusOff + 0x05)),
    badgeCount,
    badgeNumbers,
    saveCounter: null,
    playtimeSeconds: null,
    pcBoxesComplete: validateGen67BlockChecksum(bytes, view, layout, layout.boxData),
    party,
    boxes,
    boxMeta: readBoxMeta(layout.boxCount, (i) => decodeGen5String(view, layout.boxLayout.offset + i * BOX_NAME_STRIDE, 16)),
    fileName,
  };
}
