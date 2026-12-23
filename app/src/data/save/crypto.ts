import type { StatSpread } from "../../types/bundle";
import { decodeGen4String, decodeGen5String } from "./tables/text";
import type { ParsedSaveBox, ParsedSavePokemon, SupportedSaveGeneration } from "./types";

export const BLOCK_SHUFFLE_ORDERS: readonly (readonly [number, number, number, number])[] =
  "0123|0132|0213|0231|0312|0321|1023|1032|1203|1230|1302|1320|2013|2031|2103|2130|2301|2310|3012|3021|3102|3120|3201|3210"
    .split("|")
    .map((s) => [+s[0], +s[1], +s[2], +s[3]] as const);

export function unshuffleBlocks(shift: number, baseOffset: number, blockSize: number): [number, number, number, number] {
  const order = BLOCK_SHUFFLE_ORDERS[shift];
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let p = 0; p < 4; p += 1) out[order[p]] = baseOffset + p * blockSize;
  return out;
}

export function crc16Ccitt(bytes: Uint8Array, offset: number, length: number): number {
  let crc = 0xffff;
  for (let i = offset, end = Math.min(bytes.length, offset + length); i < end; i += 1) {
    crc ^= bytes[i] << 8;
    for (let b = 0; b < 8; b += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export function crc16Invert(bytes: Uint8Array, offset: number, length: number): number {
  let crc = 0xffff;
  for (let i = offset, end = Math.min(bytes.length, offset + length); i < end; i += 1) {
    crc ^= bytes[i];
    for (let b = 0; b < 8; b += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return (~crc) & 0xffff;
}

export function cryptGen45Words(view: DataView, byteOffset: number, byteLength: number, initialSeed: number): void {
  let seed = initialSeed >>> 0;
  for (let pos = byteOffset; pos < byteOffset + byteLength; pos += 2) {
    seed = (Math.imul(seed, 0x41c64e6d) + 0x6073) >>> 0;
    view.setUint16(pos, view.getUint16(pos, true) ^ (seed >>> 16), true);
  }
}

export function sumUint16Words(view: DataView, byteOffset: number, byteLength: number): number {
  let sum = 0;
  for (let pos = byteOffset; pos < byteOffset + byteLength; pos += 2) sum = (sum + view.getUint16(pos, true)) & 0xffff;
  return sum;
}

export function unpackIvWord(ivWord: number): { ivs: StatSpread; isEgg: boolean; abilityBit: 0 | 1 } {
  return {
    ivs: {
      hp: ivWord & 0x1f, attack: (ivWord >>> 5) & 0x1f, defense: (ivWord >>> 10) & 0x1f,
      speed: (ivWord >>> 15) & 0x1f, sp_atk: (ivWord >>> 20) & 0x1f, sp_def: (ivWord >>> 25) & 0x1f,
    },
    isEgg: ((ivWord >>> 30) & 1) === 1,
    abilityBit: ((ivWord >>> 31) & 1) as 0 | 1,
  };
}

export function readMoves4(view: DataView, offset: number): number[] {
  const moves: number[] = [];
  for (let m = 0; m < 4; m += 1) {
    const id = view.getUint16(offset + m * 2, true);
    if (id > 0) moves.push(id);
  }
  return moves;
}

export const readEvs6 = (view: DataView, o: number): StatSpread => ({
  hp: view.getUint8(o), attack: view.getUint8(o + 1), defense: view.getUint8(o + 2),
  speed: view.getUint8(o + 3), sp_atk: view.getUint8(o + 4), sp_def: view.getUint8(o + 5),
});

export const dvToIv = (dv: number): number => Math.max(0, Math.min(15, dv | 0)) * 2;
export const statExpToEv = (statExp: number): number =>
  !Number.isFinite(statExp) || statExp <= 0 ? 0 : Math.min(252, Math.floor((Math.sqrt(statExp - 1) + 1) / 4) * 4);

export function unpackGen12Dv16(dv16: number): StatSpread {
  const atk = (dv16 >>> 12) & 0xf, def = (dv16 >>> 8) & 0xf, spe = (dv16 >>> 4) & 0xf, spc = dv16 & 0xf;
  const hp = ((atk & 1) << 3) | ((def & 1) << 2) | ((spe & 1) << 1) | (spc & 1);
  return { hp: dvToIv(hp), attack: dvToIv(atk), defense: dvToIv(def), sp_atk: dvToIv(spc), sp_def: dvToIv(spc), speed: dvToIv(spe) };
}

export function countSetBits(value: number): number {
  let v = value >>> 0, count = 0;
  while (v !== 0) { count += v & 1; v >>>= 1; }
  return count;
}

/**
 * Maps GSC/HGSS Kanto badge RAM bits (traditional Kanto order: Boulder, Cascade, Thunder, Rainbow,
 * Soul, Marsh, Volcano, Earth) to the `badge_number` (9–16) used in `gold`/`silver`/`crystal`/
 * `heartgold`/`soulsilver` `bosses.toml`.
 */
export const KANTO_BADGE_BIT_TO_NUMBER: readonly number[] = [14, 11, 9, 12, 13, 10, 15, 16];

export function extractSetBadgeNumbers(
  mask: number,
  count = 8,
  bitToBadgeNumber?: readonly number[],
): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (((mask >>> i) & 1) === 1) out.push(bitToBadgeNumber ? bitToBadgeNumber[i] : i + 1);
  }
  return out;
}

export const clampLevel = (raw: number | null): number | null => (raw !== null && raw >= 1 && raw <= 100 ? raw : null);
export const parsePlaytimeHms = (
  hours: number,
  minutes: number,
  seconds: number,
  maxHours = 65535,
): number | null =>
  hours <= maxHours && minutes < 60 && seconds < 60 ? hours * 3600 + minutes * 60 + seconds : null;
export const makeSaveIdentity = (gen: SupportedSaveGeneration, pidOrEc: number, otid: number): string =>
  `g${gen}:${(pidOrEc >>> 0).toString(16).padStart(8, "0")}:${otid >>> 0}`;

export function isNonBlankRange(bytes: Uint8Array, start: number, length: number): boolean {
  let nz = false, nff = false;
  for (let i = start, end = Math.min(bytes.length, start + length); i < end; i += 1) {
    if (bytes[i] !== 0x00) nz = true;
    if (bytes[i] !== 0xff) nff = true;
    if (nz && nff) return true;
  }
  return false;
}

export function hashOtBytes(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length && bytes[i] !== 0x50 && bytes[i] !== 0x00; i += 1) {
    h = Math.imul(h ^ bytes[i], 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function readBoxMeta(boxCount: number, readName: (idx: number) => string): ParsedSaveBox[] {
  return Array.from({ length: boxCount }, (_, index) => ({ index, name: readName(index) || `Box ${index + 1}` }));
}

export function readPartyAndBoxes(
  partyCount: number,
  readParty: (slot: number) => ParsedSavePokemon | null,
  boxCount: number,
  readBoxSlot: (boxIndex: number, boxSlot: number) => ParsedSavePokemon | null,
): { party: ParsedSavePokemon[]; boxes: ParsedSavePokemon[] } {
  const party: ParsedSavePokemon[] = [], boxes: ParsedSavePokemon[] = [];
  for (let i = 0; i < partyCount; i += 1) { const m = readParty(i); if (m && !m.isEgg) party.push(m); }
  for (let b = 0; b < boxCount; b += 1) {
    for (let s = 0; s < 30; s += 1) { const m = readBoxSlot(b, s); if (m && !m.isEgg) boxes.push(m); }
  }
  return { party, boxes };
}

export function decryptPk6789(bytes: Uint8Array, offset: number, size: number, storedSize: number, blockSize: number) {
  if (offset + size > bytes.length) return null;
  const ec =
    (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  const sanity = bytes[offset + 4] | (bytes[offset + 5] << 8);
  const storedCrc = bytes[offset + 6] | (bytes[offset + 7] << 8);
  if ((ec === 0 && storedCrc === 0) || sanity !== 0) return null;

  const view = new DataView(bytes.slice(offset, offset + size).buffer);
  const payloadLen = storedSize - 0x08;
  cryptGen45Words(view, 0x08, payloadLen, ec);
  if (sumUint16Words(view, 0x08, payloadLen) !== storedCrc) return null;
  if (size > storedSize) cryptGen45Words(view, storedSize, size - storedSize, ec);
  return { view, ec, blockOffsets: unshuffleBlocks(((ec >>> 13) & 0x1f) % 24, 0x08, blockSize) };
}

type SlotInfo = { partySlot?: number; boxIndex?: number; boxSlot?: number };

export function decryptPk45(bytes: Uint8Array, offset: number, size = 136) {
  if (offset + size > bytes.length) return null;
  const pid =
    (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  const storedCrc = bytes[offset + 6] | (bytes[offset + 7] << 8);
  if (pid === 0 && storedCrc === 0) return null;

  const view = new DataView(bytes.slice(offset, offset + size).buffer);
  cryptGen45Words(view, 0x08, 0x80, storedCrc);
  if (sumUint16Words(view, 0x08, 0x80) !== storedCrc) return null;
  if (size > 136) cryptGen45Words(view, 0x88, size - 0x88, pid);

  return { view, blockOffsets: unshuffleBlocks(((pid >>> 13) & 0x1f) % 24, 0x08, 32) };
}

// The party tail has a separate cipher and never needs to change for an OT rename.
export function encryptStoredPokemon(view: DataView, gen: 4 | 5 | 6 | 7): void {
  const length = gen <= 5 ? 0x80 : 0xe0;
  const checksum = sumUint16Words(view, 8, length);
  view.setUint16(6, checksum, true);
  cryptGen45Words(view, 8, length, gen <= 5 ? checksum : view.getUint32(0, true));
}

export function readPk45Mon(bytes: Uint8Array, offset: number, gen: 4 | 5, isParty: boolean, slotInfo: SlotInfo): ParsedSavePokemon | null {
  const size = isParty ? (gen === 4 ? 236 : 220) : 136;
  const dec = decryptPk45(bytes, offset, size);
  if (!dec) return null;
  const { view, blockOffsets: [aOff, bOff, cOff, dOff] } = dec;
  const pid = view.getUint32(0, true);
  const speciesNationalId = view.getUint16(aOff, true);
  if (speciesNationalId <= 0 || speciesNationalId > (gen === 4 ? 493 : 649)) return null;

  const abilityId = view.getUint8(aOff + 0x0d), otid = view.getUint32(aOff + 0x04, true);
  const { ivs, isEgg } = unpackIvWord(view.getUint32(bOff + 0x10, true));
  const rawNat = gen === 5 ? view.getUint8(bOff + 0x19) : 255;
  return {
    saveIdentity: makeSaveIdentity(gen, pid, otid), speciesNationalId,
    formIndex: (view.getUint8(bOff + 0x18) >>> 3) & 0x1f,
    nickname: gen === 4 ? decodeGen4String(view, cOff, 11) : decodeGen5String(view, cOff, 11),
    level: clampLevel(isParty ? view.getUint8(0x8c) : null), exp: view.getUint32(aOff + 0x08, true),
    abilityId: abilityId > 0 ? abilityId : null, abilitySlot: null, natureIndex: rawNat < 25 ? rawNat : pid % 25,
    heldItemId: view.getUint16(aOff + 0x02, true), moveIds: readMoves4(view, bOff), ivs, evs: readEvs6(view, aOff + 0x10),
    // Met location: Pt/HGSS extended field at 0x46 (block B +0x1E), else the DP/BW field at 0x80 (block D +0x18).
    metLocationId: gen === 4 ? view.getUint16(bOff + 0x1e, true) || view.getUint16(dOff + 0x18, true) : view.getUint16(dOff + 0x18, true),
    isEgg, isParty, ...slotInfo,
  };
}

export function readPk6789Mon(
  bytes: Uint8Array, offset: number, generation: 6 | 7 | 8 | 9, maxSpeciesId: number,
  isParty: boolean, slotInfo: SlotInfo, speciesRemap?: Readonly<Record<number, number>>,
): ParsedSavePokemon | null {
  const isPk67 = generation <= 7, storedSize = isPk67 ? 0xe8 : 0x148;
  const size = isPk67 ? (isParty ? 0x104 : 0xe8) : Math.min(0x158, bytes.length - offset);
  if (!isPk67 && size < storedSize) return null;

  const dec = decryptPk6789(bytes, offset, size, storedSize, isPk67 ? 56 : 80);
  if (!dec) return null;
  const { view, ec, blockOffsets: [aOff, bOff, , dOff] } = dec;
  const rawSpecies = view.getUint16(aOff, true);
  if (rawSpecies === 0) return null;
  const speciesNationalId = speciesRemap?.[rawSpecies] ?? rawSpecies;
  if (speciesNationalId < 1 || speciesNationalId > maxSpeciesId) return null;

  const otid = view.getUint32(aOff + 0x04, true);
  const abilityId = isPk67 ? view.getUint8(aOff + 0x0c) : view.getUint16(aOff + 0x0c, true);
  const pid = view.getUint32(aOff + (isPk67 ? 0x10 : 0x14), true);
  const natA = view.getUint8(aOff + (isPk67 ? 0x14 : 0x18)), natB = isPk67 ? 255 : view.getUint8(aOff + 0x19);
  const natureIndex = natB < 25 ? natB : natA < 25 ? natA : pid % 25;

  const { ivs, isEgg } = unpackIvWord(view.getUint32(bOff + 0x34, true));
  if (generation >= 7) {
    const ht = view.getUint8(dOff + 0x2e);
    if (ht & 0x01) ivs.hp = 31;
    if (ht & 0x02) ivs.attack = 31;
    if (ht & 0x04) ivs.defense = 31;
    if (ht & 0x08) ivs.sp_atk = 31;
    if (ht & 0x10) ivs.sp_def = 31;
    if (ht & 0x20) ivs.speed = 31;
  }
  const rawLevel = isPk67 ? (isParty ? view.getUint8(0xec) : null) : size >= 0x158 ? view.getUint8(0x148) : null;

  return {
    saveIdentity: makeSaveIdentity(generation, ec, otid), speciesNationalId,
    formIndex: isPk67 ? (view.getUint8(aOff + 0x15) >>> 3) & 0x1f : view.getUint8(aOff + 0x1c),
    nickname: decodeGen5String(view, bOff, 12), level: clampLevel(rawLevel), exp: view.getUint32(aOff + 0x08, true),
    abilityId: abilityId > 0 ? abilityId : null, abilitySlot: null, natureIndex,
    heldItemId: view.getUint16(aOff + 0x02, true), moveIds: readMoves4(view, bOff + 0x1a),
    ivs, evs: readEvs6(view, aOff + (isPk67 ? 0x16 : 0x1e)), metLocationId: view.getUint16(dOff + 0x2a, true),
    isEgg, isParty, ...slotInfo,
  };
}
