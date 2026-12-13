import { MAX_RUN_BODY_BYTES } from "./types";

const RUN_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SHA256_RE = /^[0-9a-fA-F]{64}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const MAX_JSON_DEPTH = 16;
const MAX_JSON_NODES = 20_000;
const MAX_REQUEST_ID_LENGTH = 128;
const MAX_RUN_NAME_LENGTH = 200;
const MAX_GAME_ID_LENGTH = 100;
const MAX_CREATED_AT_LENGTH = 64;
const MAX_RULES_COUNT = 100;
const MAX_RULE_LENGTH = 100;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isSafeKey(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !UNSAFE_KEYS.has(value);
}

export function validateRunId(raw: string): string | null {
  if (!RUN_ID_RE.test(raw)) return null;
  if (raw === "." || raw === ".." || !isSafeKey(raw)) return null;
  return raw;
}

export function validateRequestId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > MAX_REQUEST_ID_LENGTH) return null;
  if (raw.trim().length === 0 || CONTROL_CHAR_RE.test(raw)) return null;
  return raw;
}

export function validateRevision(raw: unknown, allowZero: boolean): number | null {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw)) return null;
  if (allowZero ? raw < 0 : raw < 1) return null;
  return raw;
}

export function normalizeSha256(raw: unknown): string | null {
  if (typeof raw !== "string" || !SHA256_RE.test(raw)) return null;
  return raw.toLowerCase();
}

/**
 * Walks an untrusted JSON value to bound nesting depth and node count, and to reject
 * prototype-pollution keys (`__proto__`, `constructor`, `prototype`) anywhere in the tree.
 */
function checkSafeJsonTree(root: unknown): string | null {
  const stack: Array<{ value: unknown; depth: number }> = [{ value: root, depth: 0 }];
  let nodes = 0;

  while (stack.length > 0) {
    const current = stack.pop()!;
    nodes += 1;
    if (nodes > MAX_JSON_NODES) {
      return "Run payload exceeds maximum complexity.";
    }
    if (current.depth > MAX_JSON_DEPTH) {
      return "Run payload exceeds maximum nesting depth.";
    }

    const { value, depth } = current;
    if (value === null || typeof value === "string" || typeof value === "boolean") continue;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) return "Run payload contains a non-finite number.";
      continue;
    }

    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        stack.push({ value: value[i], depth: depth + 1 });
      }
      continue;
    }

    if (isPlainObject(value)) {
      for (const key of Object.keys(value)) {
        if (UNSAFE_KEYS.has(key)) {
          return `Disallowed property key '${key}' in run payload.`;
        }
        stack.push({ value: value[key], depth: depth + 1 });
      }
      continue;
    }

    return "Run payload contains an unsupported value type.";
  }

  return null;
}

export type ValidatedRunResult =
  | { ok: true; runJson: string; runBytes: Uint8Array<ArrayBuffer>; acceptedHash: string | null }
  | { ok: false; error: string };

/**
 * Validates tracker run JSON while preserving forward-compatible Phase 2/7 fields
 * (locks, confirmedMatches, lastSave metadata, release status, etc.).
 * Extracts and validates the SHA-256 hex digest from `run.lastSave?.hash`.
 */
export function validateRunPayload(raw: unknown, expectedRunId: string): ValidatedRunResult {
  if (!isPlainObject(raw)) {
    return { ok: false, error: "Field 'run' must be a JSON object." };
  }

  const treeError = checkSafeJsonTree(raw);
  if (treeError) return { ok: false, error: treeError };

  if (typeof raw.id !== "string" || raw.id !== expectedRunId) {
    return { ok: false, error: "Field 'run.id' must match the route run ID." };
  }

  if (typeof raw.name !== "string" || raw.name.trim().length === 0 || raw.name.length > MAX_RUN_NAME_LENGTH) {
    return { ok: false, error: "Field 'run.name' must be a non-empty string." };
  }

  if (
    typeof raw.gameId !== "string" ||
    raw.gameId.trim().length === 0 ||
    raw.gameId.length > MAX_GAME_ID_LENGTH ||
    !isSafeKey(raw.gameId)
  ) {
    return { ok: false, error: "Field 'run.gameId' must be a non-empty string." };
  }

  if (
    typeof raw.createdAt !== "string" ||
    raw.createdAt.trim().length === 0 ||
    raw.createdAt.length > MAX_CREATED_AT_LENGTH
  ) {
    return { ok: false, error: "Field 'run.createdAt' must be a non-empty string." };
  }

  if (
    !Array.isArray(raw.rules) ||
    raw.rules.length > MAX_RULES_COUNT ||
    !raw.rules.every((r) => typeof r === "string" && r.length <= MAX_RULE_LENGTH)
  ) {
    return { ok: false, error: "Field 'run.rules' must be an array of strings." };
  }

  if (!isPlainObject(raw.encounters)) {
    return { ok: false, error: "Field 'run.encounters' must be an object." };
  }
  for (const [key, entry] of Object.entries(raw.encounters)) {
    if (!isSafeKey(key) || !isPlainObject(entry)) {
      return { ok: false, error: `Invalid encounter record '${key}'.` };
    }
  }

  if (!isPlainObject(raw.beatenTrainers)) {
    return { ok: false, error: "Field 'run.beatenTrainers' must be an object." };
  }
  for (const [key, entry] of Object.entries(raw.beatenTrainers)) {
    if (!isSafeKey(key) || !isPlainObject(entry)) {
      return { ok: false, error: `Invalid trainer progress '${key}'.` };
    }
  }

  let acceptedHash: string | null = null;
  if (raw.lastSave !== undefined && raw.lastSave !== null) {
    if (!isPlainObject(raw.lastSave)) {
      return { ok: false, error: "Field 'run.lastSave' must be an object when present." };
    }
    if (raw.lastSave.hash !== undefined && raw.lastSave.hash !== null) {
      const normalized = normalizeSha256(raw.lastSave.hash);
      if (!normalized) {
        return { ok: false, error: "Field 'run.lastSave.hash' must be a 64-character hex SHA-256 digest." };
      }
      acceptedHash = normalized;
    }
  }

  const runJson = JSON.stringify(raw);
  const runBytes = new TextEncoder().encode(runJson);
  if (runBytes.length > MAX_RUN_BODY_BYTES) {
    return { ok: false, error: `Serialized run exceeds ${MAX_RUN_BODY_BYTES} byte limit.` };
  }

  return { ok: true, runJson, runBytes, acceptedHash };
}

export type ValidatedPutBody =
  | { ok: true; revision: number; requestId: string; runJson: string; runBytes: Uint8Array<ArrayBuffer>; acceptedHash: string | null }
  | { ok: false; error: string };

export function validatePutBody(body: unknown, expectedRunId: string): ValidatedPutBody {
  if (!isPlainObject(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const revision = validateRevision(body.revision, true);
  if (revision === null) {
    return { ok: false, error: "Field 'revision' must be a non-negative integer." };
  }
  const requestId = validateRequestId(body.requestId);
  if (requestId === null) {
    return { ok: false, error: "Field 'requestId' must be a non-empty string." };
  }
  const runResult = validateRunPayload(body.run, expectedRunId);
  if (!runResult.ok) return runResult;

  return {
    ok: true,
    revision,
    requestId,
    runJson: runResult.runJson,
    runBytes: runResult.runBytes,
    acceptedHash: runResult.acceptedHash,
  };
}

export type ValidatedControlBody =
  | { ok: true; revision: number; requestId: string }
  | { ok: false; error: string };

export function validateControlBody(body: unknown): ValidatedControlBody {
  if (!isPlainObject(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const revision = validateRevision(body.revision, false);
  if (revision === null) {
    return { ok: false, error: "Field 'revision' must be a positive integer." };
  }
  const requestId = validateRequestId(body.requestId);
  if (requestId === null) {
    return { ok: false, error: "Field 'requestId' must be a non-empty string." };
  }
  return { ok: true, revision, requestId };
}

export type ValidatedAccountDeleteBody =
  | { ok: true }
  | { ok: false; error: string };

export function validateAccountDeleteBody(body: unknown): ValidatedAccountDeleteBody {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be JSON {"confirm":"DELETE"}.' };
  }
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== "confirm" || body.confirm !== "DELETE") {
    return { ok: false, error: 'Request body must be JSON {"confirm":"DELETE"}.' };
  }
  return { ok: true };
}
