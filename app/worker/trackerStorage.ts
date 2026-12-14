import { decompressGzipBounded, toUint8Array } from "./binary";
import { MAX_RUN_BODY_BYTES } from "./types";

// Migration 0005 reads this fixed-width header without inflating the payload.
const HEADER_BYTES = 10;

// Avoid starting a compression stream for short runs. D1 keeps bound
// ArrayBuffers as BLOBs even in this legacy TEXT-affinity column.
export async function storeTrackerJson(json: string, bytes: Uint8Array<ArrayBuffer>): Promise<string | ArrayBuffer> {
  if (bytes.length < 1024) return json;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  const gzip = await new Response(stream).arrayBuffer();
  if (gzip.byteLength + HEADER_BYTES >= bytes.length) return json;
  const packed = new Uint8Array(HEADER_BYTES + gzip.byteLength);
  packed.set(new TextEncoder().encode("gz1:" + String(bytes.length).padStart(6, "0")));
  packed.set(new Uint8Array(gzip), HEADER_BYTES);
  return packed.buffer;
}

export async function readTrackerJson(value: unknown): Promise<string> {
  if (typeof value === "string") return value;
  const bytes = toUint8Array(value);
  if (!bytes || bytes.length > MAX_RUN_BODY_BYTES) throw new Error("Invalid tracker data");
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const header = decoder.decode(bytes.subarray(0, HEADER_BYTES));
  if (!/^gz1:[0-9]{6}$/.test(header)) throw new Error("Invalid tracker header");
  const size = Number(header.slice(4));
  if (size < 2 || size > MAX_RUN_BODY_BYTES) throw new Error("Invalid tracker size");
  const raw = await decompressGzipBounded(bytes.subarray(HEADER_BYTES), size);
  if (raw.length !== size) throw new Error("Tracker size mismatch");
  return decoder.decode(raw);
}
