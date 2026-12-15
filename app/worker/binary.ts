const STREAM_CHUNK_BYTES = 4096;
const textEncoder = new TextEncoder();

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function sha256Hex(input: Uint8Array | string): Promise<string> {
  const bytes = typeof input === "string" ? textEncoder.encode(input) : input;
  const digest = await crypto.subtle.digest("SHA-256", toArrayBuffer(bytes));
  return toHex(new Uint8Array(digest));
}

export class DecompressionBoundsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecompressionBoundsError";
  }
}

export function toUint8Array(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) {
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value)) {
    const out = new Uint8Array(value.length);
    for (let i = 0; i < value.length; i += 1) {
      out[i] = Number(value[i]) & 0xff;
    }
    return out;
  }
  return null;
}

export async function readBoundedBody(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: "empty" | "too_large" }> {
  if (!body) return { ok: false, reason: "empty" };
  const reader = body.getReader();
  // Keep allocation bounded even for a stream of single-byte chunks.
  const buffer = new Uint8Array(maxBytes);
  let total = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      if (value.byteLength > maxBytes - total) {
        await reader.cancel().catch(() => {});
        return {ok: false, reason: "too_large"};
      }
      buffer.set(value, total);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) return {ok: false, reason: "empty"};
  return {ok: true, bytes: buffer.subarray(0, total)};
}

export async function decompressGzipBounded(compressed: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  // Feed small pieces to bound the amount a single inflate call can enqueue.
  let offset = 0;
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (offset >= compressed.length) return controller.close();
      controller.enqueue(compressed.slice(offset, offset + STREAM_CHUNK_BYTES));
      offset += STREAM_CHUNK_BYTES;
    },
  });
  const result = await readBoundedBody(input.pipeThrough(new DecompressionStream("gzip")), maxBytes);
  if (!result.ok) throw new DecompressionBoundsError("Invalid expanded size");
  return result.bytes;
}
