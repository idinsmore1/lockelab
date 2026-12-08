/**
 * Shared checksum, PRNG decryption, and block-shuffle utilities for Gen 3–5 saves.
 */

import type { StatSpread } from "../../types/bundle";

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
 * Build a stable save-file identity string for an individual Pokémon.
 */
export function makeSaveIdentity(gen: 3 | 4 | 5, pid: number, otid: number): string {
  return `g${gen}:${(pid >>> 0).toString(16).padStart(8, "0")}:${otid >>> 0}`;
}
