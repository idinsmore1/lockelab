/**
 * Shared checksum, PRNG decryption, and block-shuffle utilities for Gen 1–9 saves.
 */

import type { StatSpread } from "../../types/bundle";
import type { SupportedSaveGeneration } from "./types";

/**
 * 24-permutation block order table used by Gen 3 (GAEM) and Gen 4–5 (ABCD).
 * Each entry maps logical block index [0, 1, 2, 3] to its physical position in the encrypted payload.
 */
export const BLOCK_SHUFFLE_ORDERS: readonly (readonly [number, number, number, number])[] = [
  [0, 1, 2, 3],
  [0, 1, 3, 2],
  [0, 2, 1, 3],
  [0, 2, 3, 1],
  [0, 3, 1, 2],
  [0, 3, 2, 1],
  [1, 0, 2, 3],
  [1, 0, 3, 2],
  [1, 2, 0, 3],
  [1, 2, 3, 0],
  [1, 3, 0, 2],
  [1, 3, 2, 0],
  [2, 0, 1, 3],
  [2, 0, 3, 1],
  [2, 1, 0, 3],
  [2, 1, 3, 0],
  [2, 3, 0, 1],
  [2, 3, 1, 0],
  [3, 0, 1, 2],
  [3, 0, 2, 1],
  [3, 1, 0, 2],
  [3, 1, 2, 0],
  [3, 2, 0, 1],
  [3, 2, 1, 0],
];

/**
 * Standard CRC-16-CCITT (poly 0x1021, init 0xFFFF) used by Gen 4 and Gen 5 save blocks.
 */
export function crc16Ccitt(bytes: Uint8Array, offset: number, length: number): number {
  let crc = 0xffff;
  const end = Math.min(bytes.length, offset + length);
  for (let i = offset; i < end; i += 1) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

/**
 * Decrypt (or encrypt — XOR is symmetric) a Gen 4/5 16-bit word range in-place
 * using the standard Pokémon LCRNG seeded with `initialSeed`.
 */
export function cryptGen45Words(
  view: DataView,
  byteOffset: number,
  byteLength: number,
  initialSeed: number,
): void {
  let seed = initialSeed >>> 0;
  for (let pos = byteOffset; pos < byteOffset + byteLength; pos += 2) {
    seed = (Math.imul(seed, 0x41c64e6d) + 0x6073) >>> 0;
    const word = view.getUint16(pos, true);
    view.setUint16(pos, word ^ (seed >>> 16), true);
  }
}

/**
 * Compute the 16-bit word sum over a byte range (used for Pokémon struct checksums in Gen 3–5).
 */
export function sumUint16Words(view: DataView, byteOffset: number, byteLength: number): number {
  let sum = 0;
  for (let pos = byteOffset; pos < byteOffset + byteLength; pos += 2) {
    sum = (sum + view.getUint16(pos, true)) & 0xffff;
  }
  return sum;
}

/**
 * Unpack the standard Gen 3–5 32-bit IV bitfield into a `StatSpread`, plus `isEgg` and `abilityBit`.
 */
export function unpackIvWord(ivWord: number): {
  ivs: StatSpread;
  isEgg: boolean;
  abilityBit: 0 | 1;
} {
  return {
    ivs: {
      hp: ivWord & 0x1f,
      attack: (ivWord >>> 5) & 0x1f,
      defense: (ivWord >>> 10) & 0x1f,
      speed: (ivWord >>> 15) & 0x1f,
      sp_atk: (ivWord >>> 20) & 0x1f,
      sp_def: (ivWord >>> 25) & 0x1f,
    },
    isEgg: ((ivWord >>> 30) & 1) === 1,
    abilityBit: (((ivWord >>> 31) & 1) === 1 ? 1 : 0) as 0 | 1,
  };
}

/**
 * Reflected CRC-16 (poly 0xA001, init 0xFFFF, final bitwise NOT) used by Gen 7 (SM/USUM) save blocks.
 */
export function crc16Invert(bytes: Uint8Array, offset: number, length: number): number {
  let crc = 0xffff;
  const end = Math.min(bytes.length, offset + length);
  for (let i = offset; i < end; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
  }
  return (~crc) & 0xffff;
}

/**
 * Convert a Gen 1–2 DV (0..15) into the 0..31 IV scale expected by `@smogon/calc` (`Stats.DVToIV`).
 */
export function dvToIv(dv: number): number {
  return Math.max(0, Math.min(15, dv | 0)) * 2;
}

/**
 * Convert a Gen 1–2 Stat EXP value (0..65535) into the 0..252 EV scale expected by `@smogon/calc`.
 */
export function statExpToEv(statExp: number): number {
  if (!Number.isFinite(statExp) || statExp <= 0) return 0;
  return Math.min(252, Math.floor((Math.sqrt(statExp - 1) + 1) / 4) * 4);
}

/**
 * Unpack a Gen 1–2 16-bit big-endian DV word into a 0..31 `StatSpread` (for `@smogon/calc`).
 */
export function unpackGen12Dv16(dv16: number): StatSpread {
  const atk = (dv16 >>> 12) & 0xf;
  const def = (dv16 >>> 8) & 0xf;
  const spe = (dv16 >>> 4) & 0xf;
  const spc = dv16 & 0xf;
  const hp = ((atk & 1) << 3) | ((def & 1) << 2) | ((spe & 1) << 1) | (spc & 1);
  return {
    hp: dvToIv(hp),
    attack: dvToIv(atk),
    defense: dvToIv(def),
    sp_atk: dvToIv(spc),
    sp_def: dvToIv(spc),
    speed: dvToIv(spe),
  };
}

/**
 * Count the number of set bits in a byte bitmask (used for badge bitmasks).
 */
export function countSetBits(value: number): number {
  let v = value >>> 0;
  let count = 0;
  while (v !== 0) {
    count += v & 1;
    v >>>= 1;
  }
  return count;
}

/**
 * Build a stable save-file identity string for an individual Pokémon (Gen 3–9).
 */
export function makeSaveIdentity(
  gen: SupportedSaveGeneration,
  pidOrEc: number,
  otid: number,
): string {
  return `g${gen}:${(pidOrEc >>> 0).toString(16).padStart(8, "0")}:${otid >>> 0}`;
}

/**
 * Decrypt and locate logical blocks (A=0, B=1, C=2, D=3) for a Gen 6–9 PKX struct
 * (PK6/PK7: stored=0xE8, block=56; PK8/PB8/PK9: stored=0x148, block=80).
 * Returns the decrypted DataView and logical block offsets, or null if empty/invalid.
 */
export function decryptPk6789(
  bytes: Uint8Array,
  offset: number,
  size: number,
  storedSize: number,
  blockSize: number,
): { view: DataView; ec: number; blockOffsets: [number, number, number, number] } | null {
  if (offset + size > bytes.length) return null;

  const copy = bytes.slice(offset, offset + size);
  const view = new DataView(copy.buffer);
  const ec = view.getUint32(0x00, true);
  const sanity = view.getUint16(0x04, true);
  const storedChecksum = view.getUint16(0x06, true);
  if ((ec === 0 && storedChecksum === 0) || sanity !== 0) return null;

  const payloadLen = storedSize - 0x08;
  cryptGen45Words(view, 0x08, payloadLen, ec);
  if (sumUint16Words(view, 0x08, payloadLen) !== storedChecksum) {
    return null;
  }

  if (size > storedSize) {
    cryptGen45Words(view, storedSize, size - storedSize, ec);
  }

  const shift = ((ec >>> 13) & 0x1f) % 24;
  const order = BLOCK_SHUFFLE_ORDERS[shift];
  const blockOffsets: [number, number, number, number] = [0, 0, 0, 0];
  for (let phys = 0; phys < 4; phys += 1) {
    blockOffsets[order[phys]] = 0x08 + phys * blockSize;
  }

  return { view, ec, blockOffsets };
}
