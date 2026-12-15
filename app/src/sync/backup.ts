import { parseSaveBuffer } from "../data/save/detect";
import { SaveParseError } from "../data/save/types";

export const ACCOUNT_BACKUP_LIMIT_BYTES = 2 * 1024 * 1024; // 2 MiB (2,097,152 bytes)
export const GLOBAL_BACKUP_LIMIT_BYTES = 400_000_000; // 400 MB global D1 budget
export const MAX_BACKUP_RAW_BYTES = 512 * 1024 + 4096; // 512 KiB Gen 1–7 save + 4 KiB emulator metadata
export const MAX_BACKUP_STORED_BYTES = MAX_BACKUP_RAW_BYTES;

export type BackupEncoding = "gzip" | "identity";
export type BackupSupportedGeneration = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface BackupUsageInfo {
  usedBytes: number;
  limitBytes: number;
}

export interface BackupInfo {
  runId: string;
  revision: number;
  fileName: string;
  format: string;
  encoding: BackupEncoding;
  originalBytes: number;
  storedBytes: number;
  sha256: string;
  uploadedAt: number;
  isCurrent: boolean;
  acceptedHash: string | null;
  usage: BackupUsageInfo;
}

export interface PreparedBackupPayload {
  fileName: string;
  format: string;
  generation: BackupSupportedGeneration;
  gameHint: string;
  encoding: BackupEncoding;
  originalBytes: number;
  storedBytes: number;
  sha256: string;
  payload: Uint8Array;
}

export interface UploadBackupResult {
  backup: BackupInfo;
  usage: BackupUsageInfo;
  compressionRatio: number;
}

export interface DownloadedBackup {
  info: BackupInfo;
  bytes: Uint8Array;
}

export interface RemoveBackupResult {
  deleted: boolean;
  revision: number;
  usage: BackupUsageInfo;
}

export interface VerifiedBackupMetadata {
  generation: BackupSupportedGeneration;
  gameHint: string;
  sha256: string;
}

export interface BackupRequestOptions {
  signal?: AbortSignal;
  headers?: HeadersInit;
  fetch?: typeof fetch;
  baseUrl?: string;
  /** Pre-verified save metadata from acceptance so upload skips re-parsing and re-hashing. */
  verified?: VerifiedBackupMetadata;
}

export type BackupErrorCode =
  | "invalid_save"
  | "unsupported_generation"
  | "file_too_large"
  | "account_quota_exceeded"
  | "global_quota_exceeded"
  | "stale_revision"
  | "not_found"
  | "unauthorized"
  | "forbidden"
  | "corrupted_data"
  | "decompression_unsupported"
  | "network_error"
  | "server_error"
  | "invalid_request";

export interface BackupTransferErrorOptions {
  status?: number;
  retryable?: boolean;
  currentRevision?: number | null;
  retainedBackup?: BackupInfo | null;
  usage?: BackupUsageInfo;
  cause?: unknown;
}

export class BackupTransferError extends Error {
  readonly code: BackupErrorCode;
  readonly status?: number;
  readonly retryable: boolean;
  readonly currentRevision?: number | null;
  readonly retainedBackup?: BackupInfo | null;
  readonly usage?: BackupUsageInfo;

  constructor(
    code: BackupErrorCode,
    message: string,
    options: BackupTransferErrorOptions = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "BackupTransferError";
    this.code = code;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
    this.currentRevision = options.currentRevision;
    this.retainedBackup = options.retainedBackup;
    this.usage = options.usage;
  }
}

class DecompressionBoundsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecompressionBoundsError";
  }
}

const SHA256_RE = /^[0-9a-f]{64}$/i;
const NON_NEG_INT_RE = /^(0|[1-9][0-9]{0,15})$/;
const POS_INT_RE = /^[1-9][0-9]{0,9}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const MAX_ID_LENGTH = 128;
const MAX_FILENAME_LENGTH = 255;
const STREAM_CHUNK_BYTES = 16 * 1024;

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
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

function validateRunId(id: string): string {
  const trimmed = id.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_ID_LENGTH ||
    CONTROL_CHAR_RE.test(trimmed)
  ) {
    throw new BackupTransferError("invalid_request", "Invalid run identifier.");
  }
  return trimmed;
}

function validateFileName(name: string): string {
  const trimmed = name.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_FILENAME_LENGTH ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    CONTROL_CHAR_RE.test(trimmed)
  ) {
    throw new BackupTransferError("invalid_request", "Invalid save file name.");
  }
  return trimmed;
}

function validateRevision(revision: number): number {
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new BackupTransferError(
      "invalid_request",
      "Backup revision must be a non-negative safe integer.",
    );
  }
  return revision;
}

function buildBackupUrl(runId: string, baseUrl?: string): string {
  const prefix = baseUrl ? baseUrl.replace(/\/+$/, "") : "";
  return `${prefix}/api/runs/${encodeURIComponent(runId)}/backup`;
}

function mergeRequestHeaders(
  extraHeaders: HeadersInit | undefined,
  requiredHeaders: Record<string, string>,
): Headers {
  const headers = new Headers(extraHeaders);
  for (const [key, value] of Object.entries(requiredHeaders)) {
    headers.set(key, value);
  }
  return headers;
}

function getFetchImpl(options?: BackupRequestOptions): typeof fetch {
  const fn = options?.fetch ?? globalThis.fetch;
  if (typeof fn !== "function") {
    throw new BackupTransferError(
      "network_error",
      "Fetch API is unavailable in this environment.",
      { retryable: false },
    );
  }
  return fn;
}

async function performFetch(
  url: string,
  init: RequestInit,
  options?: BackupRequestOptions,
): Promise<Response> {
  const fetchFn = getFetchImpl(options);
  try {
    return await fetchFn(url, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      signal: options?.signal,
    });
  } catch (err) {
    if (options?.signal?.aborted) {
      throw err;
    }
    throw new BackupTransferError(
      "network_error",
      "Could not reach the backup server. Check your connection and try again.",
      { retryable: true, cause: err },
    );
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", toArrayBuffer(bytes));
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export async function compressGzip(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== "function") {
    return null;
  }
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();

  let writeError: unknown = null;
  const writeTask = (async () => {
    try {
      for (let offset = 0; offset < bytes.byteLength; offset += STREAM_CHUNK_BYTES) {
        const end = Math.min(offset + STREAM_CHUNK_BYTES, bytes.byteLength);
        await writer.write(new Uint8Array(bytes.subarray(offset, end)));
      }
      await writer.close();
    } catch (err) {
      writeError = err;
    }
  })();

  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      chunks.push(value);
    }
  } catch {
    await writer.abort().catch(() => {});
    await writeTask;
    return null;
  } finally {
    await writeTask;
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  if (writeError || total === 0) {
    return null;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function decompressGzipBounded(
  compressed: Uint8Array,
  maxBytes: number,
): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "function") {
    throw new BackupTransferError(
      "decompression_unsupported",
      "This browser cannot decompress gzip backups (DecompressionStream unavailable).",
      { retryable: false },
    );
  }

  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  let writeError: unknown = null;
  let exceeded = false;

  const writeTask = (async () => {
    try {
      for (let offset = 0; offset < compressed.byteLength; offset += STREAM_CHUNK_BYTES) {
        if (exceeded) break;
        const end = Math.min(offset + STREAM_CHUNK_BYTES, compressed.byteLength);
        await writer.write(new Uint8Array(compressed.subarray(offset, end)));
      }
      if (!exceeded) {
        await writer.close();
      }
    } catch (err) {
      writeError = err;
    }
  })();

  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        exceeded = true;
        await reader.cancel("Decompressed output exceeded allowed size").catch(() => {});
        await writer.abort("Decompressed output exceeded allowed size").catch(() => {});
        break;
      }
      chunks.push(value);
    }
  } finally {
    await writeTask;
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  if (exceeded) {
    throw new DecompressionBoundsError(
      `Decompressed backup exceeded maximum allowed size (${maxBytes} bytes).`,
    );
  }
  if (writeError) {
    throw writeError;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function hasDesmumeFooter(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 0x80000 + 122) return false;
  const tail = new TextDecoder("ascii").decode(bytes.subarray(bytes.byteLength - 16));
  return tail === "|-DESMUME SAVE-|";
}

function detectBackupContainer(bytes: Uint8Array, generation: BackupSupportedGeneration): string {
  if (hasDesmumeFooter(bytes)) return "dsv";
  if (bytes.byteLength === 0x20010) return "sav-footer";
  if (
    bytes.byteLength === 0x802c ||
    bytes.byteLength === 0x8030 ||
    bytes.byteLength === 0x1002c ||
    bytes.byteLength === 0x10030
  ) {
    return "rtc";
  }
  if (generation === 6 || generation === 7) return "main";
  return "sav";
}

function validateBackupBytes(bytes: Uint8Array, validName: string): void {
  if (bytes.byteLength === 0) {
    throw new BackupTransferError(
      "invalid_save",
      `"${validName}" is empty (0 bytes) and cannot be backed up.`,
    );
  }
  if (bytes.byteLength > MAX_BACKUP_RAW_BYTES) {
    throw new BackupTransferError(
      "file_too_large",
      `"${validName}" (${bytes.byteLength.toLocaleString()} bytes) exceeds the maximum backup save size (${MAX_BACKUP_RAW_BYTES.toLocaleString()} bytes).`,
    );
  }
}

export function detectBackupSaveFormat(
  bytes: Uint8Array,
  fileName: string,
): { generation: BackupSupportedGeneration; format: string; gameHint: string } {
  const validName = validateFileName(fileName);
  validateBackupBytes(bytes, validName);

  let parsed;
  try {
    parsed = parseSaveBuffer(toArrayBuffer(bytes), validName);
  } catch (err) {
    if (err instanceof SaveParseError) {
      throw new BackupTransferError("invalid_save", err.message, { cause: err });
    }
    throw new BackupTransferError(
      "invalid_save",
      `Could not validate "${validName}" as a supported Pokémon save file.`,
      { cause: err },
    );
  }

  if (parsed.generation > 7) {
    throw new BackupTransferError(
      "unsupported_generation",
      `Cloud backups currently support Gen 1–7 saves only (detected Gen ${parsed.generation}).`,
    );
  }

  const generation = parsed.generation as BackupSupportedGeneration;
  return {
    generation,
    format: `gen${generation}-${detectBackupContainer(bytes, generation)}`,
    gameHint: parsed.gameHint,
  };
}

function isUsableVerifiedMetadata(
  verified: VerifiedBackupMetadata | undefined,
): verified is VerifiedBackupMetadata {
  return Boolean(
    verified &&
    Number.isInteger(verified.generation) &&
    verified.generation >= 1 &&
    verified.generation <= 7 &&
    typeof verified.gameHint === "string" &&
    verified.gameHint.length > 0 &&
    typeof verified.sha256 === "string" &&
    SHA256_RE.test(verified.sha256),
  );
}

export async function prepareBackupPayload(
  bytes: Uint8Array,
  fileName: string,
  verified?: VerifiedBackupMetadata,
): Promise<PreparedBackupPayload> {
  const validName = validateFileName(fileName);
  let generation: BackupSupportedGeneration;
  let format: string;
  let gameHint: string;
  let sha256: string;

  if (isUsableVerifiedMetadata(verified)) {
    validateBackupBytes(bytes, validName);
    generation = verified.generation;
    format = `gen${generation}-${detectBackupContainer(bytes, generation)}`;
    gameHint = verified.gameHint;
    sha256 = verified.sha256.toLowerCase();
  } else {
    ({ generation, format, gameHint } = detectBackupSaveFormat(bytes, validName));
    sha256 = await sha256Hex(bytes);
  }

  const compressed = await compressGzip(bytes);
  let encoding: BackupEncoding = "identity";
  let payload: Uint8Array = bytes;

  if (
    compressed !== null &&
    compressed.byteLength > 0 &&
    compressed.byteLength < bytes.byteLength &&
    compressed.byteLength <= MAX_BACKUP_STORED_BYTES
  ) {
    encoding = "gzip";
    payload = compressed;
  }

  return {
    fileName: validName,
    format,
    generation,
    gameHint,
    encoding,
    originalBytes: bytes.byteLength,
    storedBytes: payload.byteLength,
    sha256,
    payload,
  };
}

function parseHeaderNonNegInt(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!NON_NEG_INT_RE.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parseHeaderPosInt(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!POS_INT_RE.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseUsageFromHeaders(headers: Headers): BackupUsageInfo {
  const usedBytes = parseHeaderNonNegInt(headers, "X-Backup-Usage-Bytes") ?? 0;
  const limitBytes =
    parseHeaderPosInt(headers, "X-Backup-Limit-Bytes") ?? ACCOUNT_BACKUP_LIMIT_BYTES;
  return { usedBytes, limitBytes };
}

function parseBackupHeaders(headers: Headers, runId: string): BackupInfo {
  const revision = parseHeaderNonNegInt(headers, "X-Backup-Revision");
  const rawFileName = headers.get("X-Backup-Filename");
  const format = headers.get("X-Backup-Format")?.trim() ?? "";
  const encodingRaw = headers.get("X-Backup-Encoding")?.trim().toLowerCase() ?? "";
  const originalBytes = parseHeaderPosInt(headers, "X-Backup-Original-Bytes");
  const storedBytes = parseHeaderPosInt(headers, "X-Backup-Stored-Bytes");
  const sha256Raw = headers.get("X-Backup-Sha256")?.trim() ?? "";
  const uploadedAt = parseHeaderNonNegInt(headers, "X-Backup-Uploaded-At");
  const currentRaw = headers.get("X-Backup-Current")?.trim().toLowerCase();
  const acceptedHashRaw = headers.get("X-Backup-Accepted-Hash")?.trim() ?? null;

  let fileName = "";
  if (rawFileName !== null) {
    try {
      fileName = decodeURIComponent(rawFileName);
    } catch {
      fileName = "";
    }
  }

  if (
    revision === null ||
    fileName.length === 0 ||
    format.length === 0 ||
    (encodingRaw !== "gzip" && encodingRaw !== "identity") ||
    originalBytes === null ||
    originalBytes > MAX_BACKUP_RAW_BYTES ||
    storedBytes === null ||
    storedBytes > MAX_BACKUP_STORED_BYTES ||
    !SHA256_RE.test(sha256Raw) ||
    uploadedAt === null
  ) {
    throw new BackupTransferError(
      "corrupted_data",
      "Backup response headers are missing or invalid.",
    );
  }

  const sha256 = sha256Raw.toLowerCase();
  const acceptedHash =
    acceptedHashRaw && SHA256_RE.test(acceptedHashRaw)
      ? acceptedHashRaw.toLowerCase()
      : null;

  return {
    runId,
    revision,
    fileName,
    format,
    encoding: encodingRaw,
    originalBytes,
    storedBytes,
    sha256,
    uploadedAt,
    isCurrent: currentRaw === "true",
    acceptedHash,
    usage: parseUsageFromHeaders(headers),
  };
}

function parseBackupFromJson(raw: unknown, usage: BackupUsageInfo): BackupInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.runId !== "string" ||
    typeof obj.revision !== "number" ||
    typeof obj.fileName !== "string" ||
    typeof obj.format !== "string" ||
    (obj.encoding !== "gzip" && obj.encoding !== "identity") ||
    typeof obj.originalBytes !== "number" ||
    typeof obj.storedBytes !== "number" ||
    typeof obj.sha256 !== "string" ||
    !SHA256_RE.test(obj.sha256) ||
    typeof obj.uploadedAt !== "number" ||
    typeof obj.isCurrent !== "boolean"
  ) {
    return null;
  }
  const acceptedHash =
    typeof obj.acceptedHash === "string" && SHA256_RE.test(obj.acceptedHash)
      ? obj.acceptedHash.toLowerCase()
      : null;
  return {
    runId: obj.runId,
    revision: obj.revision,
    fileName: obj.fileName,
    format: obj.format,
    encoding: obj.encoding,
    originalBytes: obj.originalBytes,
    storedBytes: obj.storedBytes,
    sha256: obj.sha256.toLowerCase(),
    uploadedAt: obj.uploadedAt,
    isCurrent: obj.isCurrent,
    acceptedHash,
    usage,
  };
}

function parseUsageFromJson(raw: unknown, headers: Headers): BackupUsageInfo | undefined {
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.usedBytes === "number" && typeof obj.limitBytes === "number") {
      return { usedBytes: obj.usedBytes, limitBytes: obj.limitBytes };
    }
  }
  if (headers.has("X-Backup-Usage-Bytes")) {
    return parseUsageFromHeaders(headers);
  }
  return undefined;
}

async function parseErrorResponse(response: Response): Promise<BackupTransferError> {
  const status = response.status;
  let body: Record<string, unknown> | null = null;
  const contentType = response.headers.get("Content-Type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      const parsed: unknown = await response.json();
      if (parsed && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      body = null;
    }
  }

  const serverError = typeof body?.error === "string" ? body.error : null;
  const message =
    typeof body?.message === "string" && body.message.length > 0
      ? body.message
      : `Backup request failed with HTTP ${status}.`;
  const usage = parseUsageFromJson(body?.usage, response.headers);
  const retainedBackup =
    body && "backup" in body
      ? parseBackupFromJson(
          body.backup,
          usage ?? { usedBytes: 0, limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES },
        )
      : undefined;
  const currentRevision =
    typeof body?.currentRevision === "number"
      ? body.currentRevision
      : body?.currentRevision === null
        ? null
        : undefined;

  if (status === 401) {
    return new BackupTransferError("unauthorized", message, {
      status,
      retryable: false,
      usage,
    });
  }
  if (status === 403) {
    return new BackupTransferError("forbidden", message, {
      status,
      retryable: false,
      usage,
    });
  }
  if (status === 404) {
    return new BackupTransferError("not_found", message, {
      status,
      retryable: false,
      usage,
    });
  }
  if (status === 409 || serverError === "stale_revision") {
    return new BackupTransferError("stale_revision", message, {
      status,
      retryable: false,
      currentRevision,
      retainedBackup,
      usage,
    });
  }
  if (serverError === "account_quota_exceeded") {
    return new BackupTransferError("account_quota_exceeded", message, {
      status,
      retryable: false,
      retainedBackup,
      usage,
    });
  }
  if (serverError === "global_quota_exceeded") {
    return new BackupTransferError("global_quota_exceeded", message, {
      status,
      retryable: false,
      retainedBackup,
      usage,
    });
  }
  if (status === 413 || serverError === "file_too_large") {
    return new BackupTransferError("file_too_large", message, {
      status,
      retryable: false,
      usage,
    });
  }
  if (
    serverError === "corrupted_payload" ||
    serverError === "digest_mismatch" ||
    serverError === "size_mismatch" ||
    serverError === "corrupted_storage"
  ) {
    return new BackupTransferError("corrupted_data", message, {
      status,
      retryable: false,
      usage,
    });
  }
  if (status === 400) {
    return new BackupTransferError("invalid_request", message, {
      status,
      retryable: false,
      usage,
    });
  }
  if (status === 429 || status >= 500) {
    return new BackupTransferError("server_error", message, {
      status,
      retryable: true,
      usage,
    });
  }

  return new BackupTransferError("server_error", message, {
    status,
    retryable: false,
    usage,
  });
}

async function readBoundedResponseStream(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  if (!response.body) {
    const buf = await response.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      throw new BackupTransferError(
        "corrupted_data",
        `Backup download exceeded expected size (${maxBytes} bytes).`,
      );
    }
    return new Uint8Array(buf);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("Backup download exceeded expected size").catch(() => {});
        throw new BackupTransferError(
          "corrupted_data",
          `Backup download exceeded expected size (${maxBytes} bytes).`,
        );
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function backupInfo(
  id: string,
  options?: BackupRequestOptions,
): Promise<BackupInfo | null> {
  const runId = validateRunId(id);
  const url = buildBackupUrl(runId, options?.baseUrl);
  const response = await performFetch(
    url,
    {
      method: "HEAD",
      headers: options?.headers,
    },
    options,
  );

  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseBackupHeaders(response.headers, runId);
}

export async function uploadBackup(
  id: string,
  bytes: Uint8Array,
  name: string,
  revision: number,
  options?: BackupRequestOptions,
): Promise<UploadBackupResult> {
  const runId = validateRunId(id);
  const validRevision = validateRevision(revision);
  const prepared = await prepareBackupPayload(bytes, name, options?.verified);

  const url = buildBackupUrl(runId, options?.baseUrl);
  const headers = mergeRequestHeaders(options?.headers, {
    "Content-Type": "application/octet-stream",
    "X-Backup-Revision": String(validRevision),
    "X-Backup-Filename": encodeURIComponent(prepared.fileName),
    "X-Backup-Format": prepared.format,
    "X-Backup-Encoding": prepared.encoding,
    "X-Backup-Original-Bytes": String(prepared.originalBytes),
    "X-Backup-Sha256": prepared.sha256,
  });

  const response = await performFetch(
    url,
    {
      method: "PUT",
      headers,
      body: toArrayBuffer(prepared.payload),
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch (err) {
    throw new BackupTransferError(
      "corrupted_data",
      "Backup upload returned malformed JSON.",
      { status: response.status, cause: err },
    );
  }

  const obj = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  const usage =
    parseUsageFromJson(obj?.usage, response.headers) ??
    parseUsageFromHeaders(response.headers);
  const backup = parseBackupFromJson(obj?.backup, usage);

  if (!backup) {
    throw new BackupTransferError(
      "corrupted_data",
      "Backup upload response is missing backup metadata.",
      { status: response.status },
    );
  }

  return {
    backup,
    usage,
    compressionRatio: backup.storedBytes / backup.originalBytes,
  };
}

export async function downloadBackup(
  id: string,
  options?: BackupRequestOptions,
): Promise<DownloadedBackup> {
  const runId = validateRunId(id);
  const url = buildBackupUrl(runId, options?.baseUrl);
  const response = await performFetch(
    url,
    {
      method: "GET",
      headers: options?.headers,
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const info = parseBackupHeaders(response.headers, runId);
  const storedCap = Math.min(info.storedBytes, MAX_BACKUP_STORED_BYTES);
  const storedPayload = await readBoundedResponseStream(response, storedCap);

  if (storedPayload.byteLength !== info.storedBytes) {
    throw new BackupTransferError(
      "corrupted_data",
      `Downloaded backup length (${storedPayload.byteLength} bytes) did not match expected ${info.storedBytes} bytes.`,
    );
  }

  let restored: Uint8Array;
  if (info.encoding === "gzip") {
    const rawCap = Math.min(info.originalBytes, MAX_BACKUP_RAW_BYTES);
    try {
      restored = await decompressGzipBounded(storedPayload, rawCap);
    } catch (err) {
      if (err instanceof BackupTransferError) {
        throw err;
      }
      if (err instanceof DecompressionBoundsError) {
        throw new BackupTransferError(
          "corrupted_data",
          "Backup decompressed beyond its allowed size.",
          { cause: err },
        );
      }
      throw new BackupTransferError(
        "corrupted_data",
        "Backup could not be decompressed cleanly.",
        { cause: err },
      );
    }
  } else {
    restored = storedPayload;
  }

  if (restored.byteLength !== info.originalBytes) {
    throw new BackupTransferError(
      "corrupted_data",
      `Restored backup length (${restored.byteLength} bytes) did not match expected ${info.originalBytes} bytes.`,
    );
  }

  const actualSha = await sha256Hex(restored);
  if (actualSha !== info.sha256) {
    throw new BackupTransferError(
      "corrupted_data",
      "Backup integrity check failed: SHA-256 digest mismatch.",
    );
  }

  return { info, bytes: restored };
}

export async function removeBackup(
  id: string,
  revision: number,
  options?: BackupRequestOptions,
): Promise<RemoveBackupResult> {
  const runId = validateRunId(id);
  const validRevision = validateRevision(revision);
  const url = buildBackupUrl(runId, options?.baseUrl);
  const headers = mergeRequestHeaders(options?.headers, {
    "X-Backup-Revision": String(validRevision),
  });

  const response = await performFetch(
    url,
    {
      method: "DELETE",
      headers,
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch (err) {
    throw new BackupTransferError(
      "corrupted_data",
      "Backup delete returned malformed JSON.",
      { status: response.status, cause: err },
    );
  }

  const obj = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  const usage =
    parseUsageFromJson(obj?.usage, response.headers) ??
    parseUsageFromHeaders(response.headers);

  if (!obj || typeof obj.deleted !== "boolean" || typeof obj.revision !== "number") {
    throw new BackupTransferError(
      "corrupted_data",
      "Backup delete response is missing required fields.",
      { status: response.status },
    );
  }

  return {
    deleted: obj.deleted,
    revision: obj.revision,
    usage,
  };
}
