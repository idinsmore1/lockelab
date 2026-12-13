import type { AccountBackupCleanupResult, Env } from "./types";

export const ACCOUNT_BACKUP_LIMIT_BYTES = 2 * 1024 * 1024; // 2 MiB (2,097,152 bytes)
export const GLOBAL_BACKUP_LIMIT_BYTES = 400_000_000; // 400 MB budget inside D1 Free 500 MB DB
export const MAX_BACKUP_RAW_BYTES = 512 * 1024 + 4096; // 512 KiB Gen 1–7 max + 4 KiB emulator metadata
export const MAX_BACKUP_STORED_BYTES = MAX_BACKUP_RAW_BYTES;

export type BackupEncoding = "gzip" | "identity";

export interface BackupMetadata {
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
}

export interface BackupUsage {
  usedBytes: number;
  limitBytes: number;
}

interface BackupMetaRow {
  revision: number;
  file_name: string;
  format: string;
  encoding: BackupEncoding;
  original_bytes: number;
  stored_bytes: number;
  sha256: string;
  uploaded_at: number;
}

interface BackupFullRow extends BackupMetaRow {
  data: unknown;
}

interface UsageRow {
  used_bytes: number;
}

interface RevisionRow {
  last_revision: number;
}

const SHA256_RE = /^[0-9a-f]{64}$/i;
const NON_NEG_INT_RE = /^(0|[1-9][0-9]{0,15})$/;
const POS_INT_RE = /^[1-9][0-9]{0,9}$/;
const FORMAT_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const MAX_ID_LENGTH = 128;
const MAX_FILENAME_LENGTH = 255;
const GZIP_MIN_BYTES = 18;
const STREAM_CHUNK_BYTES = 4096;

class DecompressionBoundsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecompressionBoundsError";
  }
}

function baseSecurityHeaders(): Headers {
  const headers = new Headers();
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return headers;
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  extraHeaders?: Headers,
): Response {
  const headers = extraHeaders ? new Headers(extraHeaders) : baseSecurityHeaders();
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  if (!headers.has("X-Content-Type-Options")) headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

function normalizeSha256(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return SHA256_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

function isValidId(value: string): boolean {
  return value.length > 0 && value.length <= MAX_ID_LENGTH && !CONTROL_CHAR_RE.test(value);
}

function parseNonNegativeInt(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!NON_NEG_INT_RE.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parsePositiveInt(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!POS_INT_RE.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseEncodedFileName(raw: string | null): string | null {
  if (raw === null) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const trimmed = decoded.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_FILENAME_LENGTH ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    CONTROL_CHAR_RE.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function asciiFallbackFileName(fileName: string): string {
  const cleaned = fileName
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\;]/g, "_")
    .trim();
  return cleaned.length > 0 ? cleaned : "backup.sav";
}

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

function toUint8Array(value: unknown): Uint8Array | null {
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

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", toArrayBuffer(bytes));
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i].toString(16).padStart(2, "0");
  }
  return hex;
}

async function readBoundedBody(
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

async function decompressGzipBounded(compressed: Uint8Array, maxBytes: number): Promise<Uint8Array> {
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

function rowToMetadata(
  row: BackupMetaRow,
  runId: string,
  acceptedHash: string | null,
): BackupMetadata {
  const sha256 = row.sha256.toLowerCase();
  return {
    runId,
    revision: Number(row.revision),
    fileName: row.file_name,
    format: row.format,
    encoding: row.encoding,
    originalBytes: Number(row.original_bytes),
    storedBytes: Number(row.stored_bytes),
    sha256,
    uploadedAt: Number(row.uploaded_at),
    isCurrent: acceptedHash !== null && sha256 === acceptedHash,
    acceptedHash,
  };
}

function buildBackupHeaders(
  meta: BackupMetadata,
  usage: BackupUsage,
  includeBinaryDisposition: boolean,
): Headers {
  const headers = baseSecurityHeaders();
  headers.set("X-Backup-Revision", String(meta.revision));
  headers.set("X-Backup-Filename", encodeURIComponent(meta.fileName));
  headers.set("X-Backup-Format", meta.format);
  headers.set("X-Backup-Encoding", meta.encoding);
  headers.set("X-Backup-Original-Bytes", String(meta.originalBytes));
  headers.set("X-Backup-Stored-Bytes", String(meta.storedBytes));
  headers.set("X-Backup-Sha256", meta.sha256);
  headers.set("X-Backup-Uploaded-At", String(meta.uploadedAt));
  headers.set("X-Backup-Current", meta.isCurrent ? "true" : "false");
  if (meta.acceptedHash !== null) {
    headers.set("X-Backup-Accepted-Hash", meta.acceptedHash);
  }
  headers.set("X-Backup-Usage-Bytes", String(usage.usedBytes));
  headers.set("X-Backup-Limit-Bytes", String(usage.limitBytes));
  headers.set("ETag", `"${meta.sha256}"`);

  if (includeBinaryDisposition) {
    headers.set("Content-Type", "application/octet-stream");
    headers.set("Content-Length", String(meta.storedBytes));
    const fallback = asciiFallbackFileName(meta.fileName);
    headers.set(
      "Content-Disposition",
      `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(meta.fileName)}`,
    );
  }
  return headers;
}

function extractFirstRow<T>(result: { results?: unknown[] } | undefined): T | null {
  if (!result || !Array.isArray(result.results) || result.results.length === 0) {
    return null;
  }
  return (result.results[0] as T) ?? null;
}

async function readCurrentState(
  env: Env,
  ownerId: string,
  runId: string,
  acceptedHash: string | null,
): Promise<{
  backup: BackupMetadata | null;
  lastRevision: number | null;
  usage: BackupUsage;
}> {
  const results = await env.BACKUPS.batch([
    env.BACKUPS.prepare(
      `SELECT revision, file_name, format, encoding, original_bytes, stored_bytes, sha256, uploaded_at
       FROM run_backups
       WHERE owner_id = ? AND run_id = ?`,
    ).bind(ownerId, runId),
    env.BACKUPS.prepare(
      `SELECT last_revision FROM backup_revisions WHERE owner_id = ? AND run_id = ?`,
    ).bind(ownerId, runId),
    env.BACKUPS.prepare(
      `SELECT used_bytes FROM backup_account_usage WHERE owner_id = ?`,
    ).bind(ownerId),
  ]);

  const metaRow = extractFirstRow<BackupMetaRow>(results[0]);
  const revRow = extractFirstRow<RevisionRow>(results[1]);
  const usageRow = extractFirstRow<UsageRow>(results[2]);

  const backup = metaRow ? rowToMetadata(metaRow, runId, acceptedHash) : null;
  const lastRevision =
    revRow !== null
      ? Number(revRow.last_revision)
      : backup !== null
        ? backup.revision
        : null;
  const usage: BackupUsage = {
    usedBytes: Number(usageRow?.used_bytes ?? 0),
    limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES,
  };

  return { backup, lastRevision, usage };
}

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    const causeMsg =
      "cause" in err && err.cause instanceof Error ? ` ${err.cause.message}` : "";
    return `${err.message}${causeMsg}`;
  }
  return String(err);
}

async function handleHead(
  env: Env,
  ownerId: string,
  runId: string,
  acceptedHash: string | null,
): Promise<Response> {
  const results = await env.BACKUPS.batch([
    env.BACKUPS.prepare(
      `SELECT revision, file_name, format, encoding, original_bytes, stored_bytes, sha256, uploaded_at
       FROM run_backups
       WHERE owner_id = ? AND run_id = ?`,
    ).bind(ownerId, runId),
    env.BACKUPS.prepare(
      `SELECT used_bytes FROM backup_account_usage WHERE owner_id = ?`,
    ).bind(ownerId),
  ]);

  const metaRow = extractFirstRow<BackupMetaRow>(results[0]);
  const usageRow = extractFirstRow<UsageRow>(results[1]);
  const usage: BackupUsage = {
    usedBytes: Number(usageRow?.used_bytes ?? 0),
    limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES,
  };

  if (!metaRow) {
    const headers = baseSecurityHeaders();
    const watermark = await env.BACKUPS.prepare(
      "SELECT last_revision FROM backup_revisions WHERE owner_id = ? AND run_id = ?",
    ).bind(ownerId, runId).first<{last_revision:number}>();
    headers.set("X-Backup-Revision", String(watermark?.last_revision ?? 0));
    headers.set("X-Backup-Usage-Bytes", String(usage.usedBytes));
    headers.set("X-Backup-Limit-Bytes", String(usage.limitBytes));
    return new Response(null, { status: 404, headers });
  }

  const meta = rowToMetadata(metaRow, runId, acceptedHash);
  const headers = buildBackupHeaders(meta, usage, true);
  return new Response(null, { status: 200, headers });
}

async function handleGet(
  env: Env,
  ownerId: string,
  runId: string,
  acceptedHash: string | null,
): Promise<Response> {
  const results = await env.BACKUPS.batch([
    env.BACKUPS.prepare(
      `SELECT revision, file_name, format, encoding, original_bytes, stored_bytes, sha256, uploaded_at, data
       FROM run_backups
       WHERE owner_id = ? AND run_id = ?`,
    ).bind(ownerId, runId),
    env.BACKUPS.prepare(
      `SELECT used_bytes FROM backup_account_usage WHERE owner_id = ?`,
    ).bind(ownerId),
  ]);

  const row = extractFirstRow<BackupFullRow>(results[0]);
  const usageRow = extractFirstRow<UsageRow>(results[1]);
  const usage: BackupUsage = {
    usedBytes: Number(usageRow?.used_bytes ?? 0),
    limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES,
  };

  if (!row) {
    const headers = baseSecurityHeaders();
    headers.set("X-Backup-Usage-Bytes", String(usage.usedBytes));
    headers.set("X-Backup-Limit-Bytes", String(usage.limitBytes));
    return jsonResponse(
      404,
      {
        error: "not_found",
        message: "No backup exists for this run.",
        usage,
      },
      headers,
    );
  }

  const blob = toUint8Array(row.data);
  if (!blob || blob.byteLength !== Number(row.stored_bytes)) {
    return jsonResponse(500, {
      error: "corrupted_storage",
      message: "Stored backup bytes could not be read consistently.",
    });
  }

  const meta = rowToMetadata(row, runId, acceptedHash);
  const headers = buildBackupHeaders(meta, usage, true);
  return new Response(toArrayBuffer(blob), { status: 200, headers });
}

async function handlePut(
  request: Request,
  env: Env,
  ownerId: string,
  runId: string,
  acceptedHash: string | null,
): Promise<Response> {
  const revision = parseNonNegativeInt(request.headers.get("X-Backup-Revision"));
  if (revision === null) {
    return jsonResponse(400, {
      error: "invalid_request",
      message: "Missing or invalid X-Backup-Revision header.",
    });
  }

  const fileName = parseEncodedFileName(request.headers.get("X-Backup-Filename"));
  if (fileName === null) {
    return jsonResponse(400, {
      error: "invalid_request",
      message: "Missing or invalid X-Backup-Filename header.",
    });
  }

  const formatRaw = request.headers.get("X-Backup-Format")?.trim() ?? "";
  if (!FORMAT_RE.test(formatRaw)) {
    return jsonResponse(400, {
      error: "invalid_request",
      message: "Missing or invalid X-Backup-Format header.",
    });
  }
  const format = formatRaw.toLowerCase();

  const encodingRaw = request.headers.get("X-Backup-Encoding")?.trim().toLowerCase() ?? "";
  if (encodingRaw !== "gzip" && encodingRaw !== "identity") {
    return jsonResponse(400, {
      error: "invalid_request",
      message: "X-Backup-Encoding must be 'gzip' or 'identity'.",
    });
  }
  const encoding: BackupEncoding = encodingRaw;

  const originalBytes = parsePositiveInt(request.headers.get("X-Backup-Original-Bytes"));
  if (originalBytes === null) {
    return jsonResponse(400, {
      error: "invalid_request",
      message: "Missing or invalid X-Backup-Original-Bytes header.",
    });
  }
  if (originalBytes > MAX_BACKUP_RAW_BYTES) {
    return jsonResponse(413, {
      error: "file_too_large",
      message: `Backup exceeds the maximum supported save size (${MAX_BACKUP_RAW_BYTES} bytes).`,
      maxBytes: MAX_BACKUP_RAW_BYTES,
    });
  }

  const sha256 = normalizeSha256(request.headers.get("X-Backup-Sha256"));
  if (sha256 === null) {
    return jsonResponse(400, {
      error: "invalid_request",
      message: "Missing or invalid X-Backup-Sha256 header.",
    });
  }

  // Reject oversize bodies before streaming if Content-Length is provided.
  const contentLengthRaw = request.headers.get("Content-Length");
  if (contentLengthRaw !== null) {
    const contentLength = parseNonNegativeInt(contentLengthRaw);
    if (contentLength === null || contentLength === 0) {
      return jsonResponse(400, {
        error: "invalid_request",
        message: "Invalid or empty Content-Length header.",
      });
    }
    if (contentLength > MAX_BACKUP_STORED_BYTES) {
      return jsonResponse(413, {
        error: "file_too_large",
        message: `Uploaded backup payload exceeds maximum allowed size (${MAX_BACKUP_STORED_BYTES} bytes).`,
        maxBytes: MAX_BACKUP_STORED_BYTES,
      });
    }
    if (encoding === "identity" && contentLength !== originalBytes) {
      return jsonResponse(400, {
        error: "size_mismatch",
        message: "Identity-encoded backup Content-Length does not match X-Backup-Original-Bytes.",
      });
    }
  }

  const bodyResult = await readBoundedBody(request.body, MAX_BACKUP_STORED_BYTES);
  if (!bodyResult.ok) {
    if (bodyResult.reason === "too_large") {
      return jsonResponse(413, {
        error: "file_too_large",
        message: `Uploaded backup payload exceeds maximum allowed size (${MAX_BACKUP_STORED_BYTES} bytes).`,
        maxBytes: MAX_BACKUP_STORED_BYTES,
      });
    }
    return jsonResponse(400, {
      error: "invalid_request",
      message: "Backup request body is empty.",
    });
  }

  const storedPayload = bodyResult.bytes;
  const storedBytes = storedPayload.byteLength;

  if (encoding === "identity") {
    if (storedBytes !== originalBytes) {
      return jsonResponse(400, {
        error: "size_mismatch",
        message: "Uncompressed backup length does not match X-Backup-Original-Bytes.",
      });
    }
    const computed = await sha256Hex(storedPayload);
    if (computed !== sha256) {
      return jsonResponse(400, {
        error: "digest_mismatch",
        message: "Backup SHA-256 digest does not match uploaded bytes.",
      });
    }
  } else {
    if (
      storedBytes < GZIP_MIN_BYTES ||
      storedPayload[0] !== 0x1f ||
      storedPayload[1] !== 0x8b
    ) {
      return jsonResponse(400, {
        error: "corrupted_payload",
        message: "Gzip-encoded backup payload does not have a valid gzip header.",
      });
    }
    let decompressed: Uint8Array;
    try {
      decompressed = await decompressGzipBounded(storedPayload, originalBytes);
    } catch (err) {
      if (err instanceof DecompressionBoundsError) {
        return jsonResponse(400, {
          error: "size_mismatch",
          message: "Decompressed backup exceeded declared X-Backup-Original-Bytes.",
        });
      }
      return jsonResponse(400, {
        error: "corrupted_payload",
        message: "Gzip-encoded backup payload could not be decompressed.",
      });
    }
    if (decompressed.byteLength !== originalBytes) {
      return jsonResponse(400, {
        error: "size_mismatch",
        message: "Decompressed backup length does not match X-Backup-Original-Bytes.",
      });
    }
    const computed = await sha256Hex(decompressed);
    if (computed !== sha256) {
      return jsonResponse(400, {
        error: "digest_mismatch",
        message: "Decompressed backup SHA-256 digest does not match X-Backup-Sha256.",
      });
    }
  }

  const uploadedAt = Date.now();

  try {
    const results = await env.BACKUPS.batch([
      env.BACKUPS.prepare(
        `INSERT INTO run_backups (
           owner_id, run_id, revision, file_name, format, encoding,
           original_bytes, stored_bytes, sha256, uploaded_at, data
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_id, run_id) DO UPDATE SET
           revision = excluded.revision,
           file_name = excluded.file_name,
           format = excluded.format,
           encoding = excluded.encoding,
           original_bytes = excluded.original_bytes,
           stored_bytes = excluded.stored_bytes,
           sha256 = excluded.sha256,
           uploaded_at = excluded.uploaded_at,
           data = excluded.data`,
      ).bind(
        ownerId,
        runId,
        revision,
        fileName,
        format,
        encoding,
        originalBytes,
        storedBytes,
        sha256,
        uploadedAt,
        storedPayload,
      ),
      env.BACKUPS.prepare(
        `INSERT INTO backup_revisions (owner_id, run_id, last_revision, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(owner_id, run_id) DO UPDATE SET
           last_revision = excluded.last_revision,
           updated_at = excluded.updated_at`,
      ).bind(ownerId, runId, revision, uploadedAt),
      env.BACKUPS.prepare(
        `SELECT used_bytes FROM backup_account_usage WHERE owner_id = ?`,
      ).bind(ownerId),
    ]);

    const usageRow = extractFirstRow<UsageRow>(results[2]);
    const usage: BackupUsage = {
      usedBytes: Number(usageRow?.used_bytes ?? storedBytes),
      limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES,
    };
    const backup: BackupMetadata = {
      runId,
      revision,
      fileName,
      format,
      encoding,
      originalBytes,
      storedBytes,
      sha256,
      uploadedAt,
      isCurrent: acceptedHash !== null && sha256 === acceptedHash,
      acceptedHash,
    };

    const headers = buildBackupHeaders(backup, usage, false);
    return jsonResponse(200, { backup, usage }, headers);
  } catch (err) {
    const msg = extractErrorMessage(err);

    if (msg.includes("STALE_REVISION")) {
      const state = await readCurrentState(env, ownerId, runId, acceptedHash);
      if (
        state.backup !== null &&
        state.backup.revision === revision &&
        state.backup.sha256 === sha256 &&
        state.backup.originalBytes === originalBytes &&
        state.backup.fileName === fileName &&
        state.backup.format === format
      ) {
        const headers = buildBackupHeaders(state.backup, state.usage, false);
        return jsonResponse(200, { backup: state.backup, usage: state.usage }, headers);
      }

      const headers = baseSecurityHeaders();
      headers.set("X-Backup-Usage-Bytes", String(state.usage.usedBytes));
      headers.set("X-Backup-Limit-Bytes", String(state.usage.limitBytes));
      return jsonResponse(
        409,
        {
          error: "stale_revision",
          message: "A newer or equal backup revision has already been processed.",
          currentRevision: state.lastRevision,
          backup: state.backup,
          usage: state.usage,
        },
        headers,
      );
    }

    if (msg.includes("ACCOUNT_QUOTA_EXCEEDED")) {
      const state = await readCurrentState(env, ownerId, runId, acceptedHash);
      const headers = baseSecurityHeaders();
      headers.set("X-Backup-Usage-Bytes", String(state.usage.usedBytes));
      headers.set("X-Backup-Limit-Bytes", String(state.usage.limitBytes));
      return jsonResponse(
        507,
        {
          error: "account_quota_exceeded",
          message: "This backup would exceed your 2 MiB account backup allowance. Your previous backup was kept.",
          backup: state.backup,
          usage: state.usage,
        },
        headers,
      );
    }

    if (msg.includes("GLOBAL_QUOTA_EXCEEDED")) {
      const state = await readCurrentState(env, ownerId, runId, acceptedHash);
      const headers = baseSecurityHeaders();
      headers.set("X-Backup-Usage-Bytes", String(state.usage.usedBytes));
      headers.set("X-Backup-Limit-Bytes", String(state.usage.limitBytes));
      return jsonResponse(
        507,
        {
          error: "global_quota_exceeded",
          message: "Backup storage capacity is currently full. Your previous backup was kept and tracker sync continues.",
          backup: state.backup,
          usage: state.usage,
        },
        headers,
      );
    }

    return jsonResponse(500, {
      error: "server_error",
      message: "Failed to store backup.",
    });
  }
}

async function handleDelete(
  request: Request,
  env: Env,
  ownerId: string,
  runId: string,
  acceptedHash: string | null,
): Promise<Response> {
  const headerRev = request.headers.get("X-Backup-Revision");
  const queryRev = new URL(request.url).searchParams.get("revision");

  if (headerRev !== null && queryRev !== null && headerRev.trim() !== queryRev.trim()) {
    return jsonResponse(400, {
      error: "invalid_request",
      message: "Conflicting revision values in header and query parameter.",
    });
  }

  const revision = parseNonNegativeInt(headerRev ?? queryRev);
  if (revision === null) {
    return jsonResponse(400, {
      error: "invalid_request",
      message: "Missing or invalid backup revision for delete.",
    });
  }

  try {
    // DELETE targets the specific revision the player saw. Keep the watermark
    // written by PUT. Missing and repeated deletes create no new rows.
    const results = await env.BACKUPS.batch([
      env.BACKUPS.prepare(
        "DELETE FROM run_backups WHERE owner_id = ? AND run_id = ? AND revision = ?",
      ).bind(ownerId, runId, revision),
      env.BACKUPS.prepare(
        "SELECT last_revision FROM backup_revisions WHERE owner_id = ? AND run_id = ?",
      ).bind(ownerId, runId),
      env.BACKUPS.prepare(
        "SELECT used_bytes FROM backup_account_usage WHERE owner_id = ?",
      ).bind(ownerId),
    ]);
    const deleted = Number(results[0]?.meta?.changes ?? 0) > 0;
    const watermark = extractFirstRow<{last_revision:number}>(results[1]);
    if (!deleted && watermark && watermark.last_revision !== revision) {
      return jsonResponse(409, { error: "stale_revision", currentRevision: watermark.last_revision });
    }
    const usageRow = extractFirstRow<UsageRow>(results[2]);
    const usage: BackupUsage = {
      usedBytes: Number(usageRow?.used_bytes ?? 0),
      limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES,
    };

    const headers = baseSecurityHeaders();
    headers.set("X-Backup-Usage-Bytes", String(usage.usedBytes));
    headers.set("X-Backup-Limit-Bytes", String(usage.limitBytes));
    return jsonResponse(200, { deleted, revision, usage }, headers);
  } catch (err) {
    const msg = extractErrorMessage(err);
    if (msg.includes("STALE_REVISION")) {
      const state = await readCurrentState(env, ownerId, runId, acceptedHash);
      const headers = baseSecurityHeaders();
      headers.set("X-Backup-Usage-Bytes", String(state.usage.usedBytes));
      headers.set("X-Backup-Limit-Bytes", String(state.usage.limitBytes));
      return jsonResponse(
        409,
        {
          error: "stale_revision",
          message: "Cannot delete a backup using a stale revision.",
          currentRevision: state.lastRevision,
          backup: state.backup,
          usage: state.usage,
        },
        headers,
      );
    }

    return jsonResponse(500, {
      error: "server_error",
      message: "Failed to remove backup.",
    });
  }
}

export async function handleBackup(
  request: Request,
  env: Env,
  ownerId: string,
  runId: string,
  acceptedHash: string | null,
): Promise<Response> {
  if (!isValidId(ownerId) || !isValidId(runId)) {
    return jsonResponse(400, {
      error: "invalid_request",
      message: "Invalid owner or run identifier.",
    });
  }

  const normalizedAcceptedHash = normalizeSha256(acceptedHash);

  switch (request.method.toUpperCase()) {
    case "HEAD":
      return handleHead(env, ownerId, runId, normalizedAcceptedHash);
    case "GET":
      return handleGet(env, ownerId, runId, normalizedAcceptedHash);
    case "PUT":
      return handlePut(request, env, ownerId, runId, normalizedAcceptedHash);
    case "DELETE":
      return handleDelete(request, env, ownerId, runId, normalizedAcceptedHash);
    default: {
      const headers = baseSecurityHeaders();
      headers.set("Allow", "GET, HEAD, PUT, DELETE");
      return jsonResponse(
        405,
        {
          error: "method_not_allowed",
          message: "Method not allowed for backup endpoint.",
        },
        headers,
      );
    }
  }
}

export async function deleteBackup(
  env: Env,
  ownerId: string,
  runId: string,
): Promise<void> {
  if (!isValidId(ownerId) || !isValidId(runId)) return;
  await env.BACKUPS.batch([
    env.BACKUPS.prepare(
      `DELETE FROM run_backups WHERE owner_id = ? AND run_id = ?`,
    ).bind(ownerId, runId),
    env.BACKUPS.prepare(
      `DELETE FROM backup_revisions WHERE owner_id = ? AND run_id = ?`,
    ).bind(ownerId, runId),
  ]);
}

export async function deleteAccountBackupsBatch(
  env: Env,
  ownerId: string,
  batchSize = 50,
): Promise<AccountBackupCleanupResult> {
  if (!isValidId(ownerId)) {
    return { deletedBackups: 0, deletedRevisions: 0, hasMore: false };
  }
  const limit = Math.max(1, Math.min(Math.floor(batchSize), 100));
  const results = await env.BACKUPS.batch([
    env.BACKUPS.prepare(
      `DELETE FROM run_backups
       WHERE rowid IN (
         SELECT rowid FROM run_backups
         WHERE owner_id = ?
         LIMIT ?
       )`,
    ).bind(ownerId, limit),
    env.BACKUPS.prepare(
      `DELETE FROM backup_revisions
       WHERE rowid IN (
         SELECT rowid FROM backup_revisions
         WHERE owner_id = ?
         LIMIT ?
       )`,
    ).bind(ownerId, limit),
    env.BACKUPS.prepare(
      `DELETE FROM backup_account_usage
       WHERE owner_id = ? AND used_bytes = 0`,
    ).bind(ownerId),
    env.BACKUPS.prepare(
      `SELECT
         EXISTS(SELECT 1 FROM run_backups WHERE owner_id = ?) AS has_backups,
         EXISTS(SELECT 1 FROM backup_revisions WHERE owner_id = ?) AS has_revisions`,
    ).bind(ownerId, ownerId),
  ]);

  const deletedBackups = Number(results[0]?.meta?.changes ?? 0);
  const deletedRevisions = Number(results[1]?.meta?.changes ?? 0);
  const remaining = extractFirstRow<{ has_backups: number; has_revisions: number }>(results[3]);
  const hasMore = Boolean(remaining?.has_backups) || Boolean(remaining?.has_revisions);

  return { deletedBackups, deletedRevisions, hasMore };
}

export async function backupUsage(env: Env, ownerId: string): Promise<number> {
  if (!isValidId(ownerId)) return 0;
  const row = await env.BACKUPS.prepare(
    `SELECT used_bytes FROM backup_account_usage WHERE owner_id = ?`,
  )
    .bind(ownerId)
    .first<UsageRow>();
  return Number(row?.used_bytes ?? 0);
}
