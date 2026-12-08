/**
 * SwishCrypto (SCBlock) decryption & block scanner for Nintendo Switch Pokémon saves
 * (Gen 8 Sword/Shield and Gen 9 Scarlet/Violet).
 */

import { countSetBits } from "./crypto";

export const SWISH_HASH_SIZE = 0x20;

export const SCTypeCode = {
  None: 0,
  Bool1: 1, // false
  Bool2: 2, // true
  Bool3: 3, // array boolean subtype
  Object: 4,
  Array: 5,
  Byte: 8,
  UInt16: 9,
  UInt32: 10,
  UInt64: 11,
  SByte: 12,
  Int16: 13,
  Int32: 14,
  Int64: 15,
  Single: 16,
  Double: 17,
} as const;

export const SWISH_STATIC_XORPAD: readonly number[] = [
  0xa0, 0x92, 0xd1, 0x06, 0x07, 0xdb, 0x32, 0xa1, 0xae, 0x01, 0xf5, 0xc5, 0x1e, 0x84, 0x4f, 0xe3,
  0x53, 0xca, 0x37, 0xf4, 0xa7, 0xb0, 0x4d, 0xa0, 0x18, 0xb7, 0xc2, 0x97, 0xda, 0x5f, 0x53, 0x2b,
  0x75, 0xfa, 0x48, 0x16, 0xf8, 0xd4, 0x8a, 0x6f, 0x61, 0x05, 0xf4, 0xe2, 0xfd, 0x04, 0xb5, 0xa3,
  0x0f, 0xfc, 0x44, 0x92, 0xcb, 0x32, 0xe6, 0x1b, 0xb9, 0xb1, 0x2e, 0x01, 0xb0, 0x56, 0x53, 0x36,
  0xd2, 0xd1, 0x50, 0x3d, 0xde, 0x5b, 0x2e, 0x0e, 0x52, 0xfd, 0xdf, 0x2f, 0x7b, 0xca, 0x63, 0x50,
  0xa4, 0x67, 0x5d, 0x23, 0x17, 0xc0, 0x52, 0xe1, 0xa6, 0x30, 0x7c, 0x2b, 0xb6, 0x70, 0x36, 0x5b,
  0x2a, 0x27, 0x69, 0x33, 0xf5, 0x63, 0x7b, 0x36, 0x3f, 0x26, 0x9b, 0xa3, 0xed, 0x7a, 0x53, 0x00,
  0xa4, 0x48, 0xb3, 0x50, 0x9e, 0x14, 0xa0, 0x52, 0xde, 0x7e, 0x10, 0x2b, 0x1b, 0x77, 0x6e,
];

export class SCXorShift32 {
  private counter = 0;
  private state: number;

  constructor(seed: number) {
    let s = seed >>> 0;
    const pop = countSetBits(s);
    for (let i = 0; i < pop; i += 1) {
      s = SCXorShift32.advance(s);
    }
    this.state = s;
  }

  private static advance(state: number): number {
    let s = state >>> 0;
    s = (s ^ (s << 2)) >>> 0;
    s = (s ^ (s >>> 15)) >>> 0;
    s = (s ^ (s << 13)) >>> 0;
    return s;
  }

  next(): number {
    const c = this.counter;
    const result = (this.state >>> (c << 3)) & 0xff;
    if (c === 3) {
      this.state = SCXorShift32.advance(this.state);
      this.counter = 0;
    } else {
      this.counter = c + 1;
    }
    return result;
  }

  next32(): number {
    return (this.next() | (this.next() << 8) | (this.next() << 16) | (this.next() << 24)) | 0;
  }
}

export interface DecodedSCBlock {
  key: number;
  type: number;
  subType: number;
  data: Uint8Array;
}

function getPrimitiveTypeSize(type: number): number | null {
  switch (type) {
    case SCTypeCode.Bool3:
    case SCTypeCode.Byte:
    case SCTypeCode.SByte:
      return 1;
    case SCTypeCode.UInt16:
    case SCTypeCode.Int16:
      return 2;
    case SCTypeCode.UInt32:
    case SCTypeCode.Int32:
    case SCTypeCode.Single:
      return 4;
    case SCTypeCode.UInt64:
    case SCTypeCode.Int64:
    case SCTypeCode.Double:
      return 8;
    default:
      return null;
  }
}

/**
 * XOR a SwishCrypto payload buffer in-place with the repeating 127-byte static XOR pad.
 */
export function cryptSwishStaticXorpad(payload: Uint8Array): void {
  const padLen = SWISH_STATIC_XORPAD.length; // 0x7F
  for (let i = 0, p = 0; i < payload.length; i += 1) {
    payload[i] ^= SWISH_STATIC_XORPAD[p];
    p += 1;
    if (p === padLen) p = 0;
  }
}

/**
 * Decrypt a SwishCrypto container (Switch `main` save) and extract requested blocks.
 * Strictly validates all block framing to EOF; returns `null` if the buffer is not a valid SCBlock stream.
 */
export function readSwishCryptoBlocks(
  bytes: Uint8Array,
  wantedKeys: ReadonlySet<number>,
): Map<number, DecodedSCBlock> | null {
  if (bytes.length <= SWISH_HASH_SIZE + 5) return null;

  const payloadLen = bytes.length - SWISH_HASH_SIZE;
  const payload = bytes.slice(0, payloadLen);
  cryptSwishStaticXorpad(payload);

  const view = new DataView(payload.buffer);
  const blocks = new Map<number, DecodedSCBlock>();
  let offset = 0;
  let blockCount = 0;

  while (offset < payloadLen) {
    if (offset + 5 > payloadLen) return null;
    const key = view.getUint32(offset, true);
    offset += 4;

    const xk = new SCXorShift32(key);
    const type = payload[offset++] ^ xk.next();
    const keep = wantedKeys.has(key);

    if (type === SCTypeCode.Bool1 || type === SCTypeCode.Bool2 || type === SCTypeCode.Bool3) {
      if (keep) {
        blocks.set(key, { key, type, subType: 0, data: new Uint8Array(0) });
      }
      blockCount += 1;
      continue;
    }

    if (type === SCTypeCode.Object) {
      if (offset + 4 > payloadLen) return null;
      const numBytes = (view.getInt32(offset, true) ^ xk.next32()) | 0;
      offset += 4;
      if (numBytes < 0 || offset + numBytes > payloadLen) return null;

      if (keep) {
        const arr = payload.slice(offset, offset + numBytes);
        for (let i = 0; i < arr.length; i += 1) {
          arr[i] ^= xk.next();
        }
        blocks.set(key, { key, type, subType: 0, data: arr });
      }
      offset += numBytes;
      blockCount += 1;
      continue;
    }

    if (type === SCTypeCode.Array) {
      if (offset + 5 > payloadLen) return null;
      const numEntries = (view.getInt32(offset, true) ^ xk.next32()) | 0;
      offset += 4;
      const subType = payload[offset++] ^ xk.next();
      const elemSize = getPrimitiveTypeSize(subType);
      if (elemSize === null || numEntries < 0) return null;

      const numBytes = numEntries * elemSize;
      if (offset + numBytes > payloadLen) return null;

      if (keep) {
        const arr = payload.slice(offset, offset + numBytes);
        for (let i = 0; i < arr.length; i += 1) {
          arr[i] ^= xk.next();
        }
        blocks.set(key, { key, type, subType, data: arr });
      }
      offset += numBytes;
      blockCount += 1;
      continue;
    }

    const primSize = getPrimitiveTypeSize(type);
    if (primSize === null || offset + primSize > payloadLen) {
      return null;
    }

    if (keep) {
      const arr = payload.slice(offset, offset + primSize);
      for (let i = 0; i < arr.length; i += 1) {
        arr[i] ^= xk.next();
      }
      blocks.set(key, { key, type, subType: 0, data: arr });
    }
    offset += primSize;
    blockCount += 1;
  }

  return offset === payloadLen && blockCount > 0 ? blocks : null;
}
