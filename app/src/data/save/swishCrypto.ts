import { countSetBits } from "./crypto";

export const SWISH_HASH_SIZE = 0x20;

export const SCTypeCode = {
  None: 0, Bool1: 1, Bool2: 2, Bool3: 3, Object: 4, Array: 5, Byte: 8,
  UInt16: 9, UInt32: 10, UInt64: 11, SByte: 12, Int16: 13, Int32: 14, Int64: 15, Single: 16, Double: 17,
} as const;

const XORPAD_HEX =
  "a092d10607db32a1ae01f5c51e844fe353ca37f4a7b04da018b7c297da5f532b" +
  "75fa4816f8d48a6f6105f4e2fd04b5a30ffc4492cb32e61bb9b12e01b0565336" +
  "d2d1503dde5b2e0e52fddf2f7bca6350a4675d2317c052e1a6307c2bb670365b" +
  "2a276933f5637b363f269ba3ed7a5300a448b3509e14a052de7e102b1b776e";

export const SWISH_STATIC_XORPAD: readonly number[] = Array.from(
  { length: XORPAD_HEX.length / 2 },
  (_, i) => parseInt(XORPAD_HEX.slice(i * 2, i * 2 + 2), 16),
);

export class SCXorShift32 {
  private counter = 0;
  private state: number;

  constructor(seed: number) {
    let s = seed >>> 0;
    for (let i = countSetBits(s); i > 0; i -= 1) s = SCXorShift32.advance(s);
    this.state = s;
  }

  private static advance(s: number): number {
    s = (s ^ (s << 2)) >>> 0;
    s = (s ^ (s >>> 15)) >>> 0;
    return (s ^ (s << 13)) >>> 0;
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

const PRIM_SIZES: Readonly<Record<number, number>> = {
  3: 1, 8: 1, 12: 1, 9: 2, 13: 2, 10: 4, 14: 4, 16: 4, 11: 8, 15: 8, 17: 8,
};

export function cryptSwishStaticXorpad(payload: Uint8Array): void {
  const padLen = SWISH_STATIC_XORPAD.length;
  for (let i = 0, p = 0; i < payload.length; i += 1) {
    payload[i] ^= SWISH_STATIC_XORPAD[p];
    if (++p === padLen) p = 0;
  }
}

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

  const readXored = (len: number, xk: SCXorShift32, keep: boolean): Uint8Array => {
    if (!keep) return new Uint8Array(0);
    const arr = payload.slice(offset, offset + len);
    for (let i = 0; i < arr.length; i += 1) arr[i] ^= xk.next();
    return arr;
  };

  while (offset < payloadLen) {
    if (offset + 5 > payloadLen) return null;
    const key = view.getUint32(offset, true);
    offset += 4;
    const xk = new SCXorShift32(key);
    const type = payload[offset++] ^ xk.next();
    const keep = wantedKeys.has(key);

    if (type <= SCTypeCode.Bool3 && type >= SCTypeCode.Bool1) {
      if (keep) blocks.set(key, { key, type, subType: 0, data: new Uint8Array(0) });
    } else if (type === SCTypeCode.Object) {
      if (offset + 4 > payloadLen) return null;
      const numBytes = (view.getInt32(offset, true) ^ xk.next32()) | 0;
      offset += 4;
      if (numBytes < 0 || offset + numBytes > payloadLen) return null;
      if (keep) blocks.set(key, { key, type, subType: 0, data: readXored(numBytes, xk, true) });
      offset += numBytes;
    } else if (type === SCTypeCode.Array) {
      if (offset + 5 > payloadLen) return null;
      const numEntries = (view.getInt32(offset, true) ^ xk.next32()) | 0;
      offset += 4;
      const subType = payload[offset++] ^ xk.next();
      const elemSize = PRIM_SIZES[subType];
      if (!elemSize || numEntries < 0) return null;
      const numBytes = numEntries * elemSize;
      if (offset + numBytes > payloadLen) return null;
      if (keep) blocks.set(key, { key, type, subType, data: readXored(numBytes, xk, true) });
      offset += numBytes;
    } else {
      const primSize = PRIM_SIZES[type];
      if (!primSize || offset + primSize > payloadLen) return null;
      if (keep) blocks.set(key, { key, type, subType: 0, data: readXored(primSize, xk, true) });
      offset += primSize;
    }
    blockCount += 1;
  }

  return offset === payloadLen && blockCount > 0 ? blocks : null;
}
