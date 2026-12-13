import { decompressGzipBounded, toUint8Array } from "./binary";
import { MAX_RUN_BODY_BYTES } from "./types";

// Migration 0005 reads this fixed-width header without inflating the payload.
const HEADER_BYTES = 10;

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
