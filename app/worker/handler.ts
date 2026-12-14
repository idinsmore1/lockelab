import { deleteAccount } from "./account";
import { runCleanupBatch } from "./cleanup";
import { checkSameOriginCsrf, enforceNoStore, errorResponse, jsonResponse } from "./http";
import {
  deleteRun,
  getActiveRunForBackup,
  getRun,
  listRuns,
  purgeRun,
  putRun,
  restoreRun,
} from "./runs";
import {
  type Env,
  isFlagEnabled,
  type UsageResponse,
  type WorkerDeps,
} from "./types";
import { validateRunId } from "./validate";

function methodNotAllowed(allow: string): Response {
  return enforceNoStore(
    new Response(JSON.stringify({ error: "Method not allowed.", code: "METHOD_NOT_ALLOWED" }), {
      status: 405,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Allow: allow,
      },
    }),
  );
}

function rateLimited(): Response {
  return jsonResponse(429, { error: "Too many requests. Try again in a minute.", code: "RATE_LIMITED" },
    { "Retry-After": "60" });
}

// A limiter outage must not take sync down with it.
async function overLimit(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  if (!limiter) return false;
  try {
    return !(await limiter.limit({ key })).success;
  } catch {
    return false;
  }
}

// One IPv6 customer usually holds a whole /64, so count that network as one client.
export function rateLimitIpKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  // An IPv4 client written as IPv6 must not share one bucket with every other IPv4 client.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  const [head, tail] = ip.toLowerCase().split("%")[0].split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(":") : [];
    // A dotted IPv4 tail stands for two groups.
    const size = rest.length + (rest.at(-1)?.includes(".") ? 1 : 0);
    groups.push(...Array<string>(Math.max(0, 8 - groups.length - size)).fill("0"), ...rest);
  }
  return groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

async function handleApiRequest(request: Request, env: Env, deps: WorkerDeps): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();
  const now = deps.now ? deps.now() : Date.now();
  const isAuthRoute = pathname === "/api/auth" || pathname.startsWith("/api/auth/");

  // Local development and tests can omit the bindings. Fail open in that case.
  // Shared networks need a much looser limit than individual accounts.
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip && await overLimit(env.API_IP_LIMIT, rateLimitIpKey(ip))) return rateLimited();

  // Enforce same-origin CSRF on ALL /api/* requests (including /api/auth/* and /api/runs/*).
  const csrfRejection = checkSameOriginCsrf(request, isAuthRoute);
  if (csrfRejection) return csrfRejection;

  // Master cloud kill-switch (production stays disabled until Phase 10 passes).
  if (!isFlagEnabled(env.CLOUD_ENABLED)) {
    return errorResponse(503, "Cloud sync is currently disabled.", "CLOUD_DISABLED");
  }

  // Auth routes are delegated to ./auth and always wrapped with no-store headers.
  if (isAuthRoute) {
    const authResponse = await deps.handleAuth(request, env);
    return enforceNoStore(authResponse);
  }

  if (!env.DB) {
    return errorResponse(503, "Database binding is unavailable.", "DB_UNAVAILABLE");
  }

  if (
    pathname === "/api/account/delete" &&
    method === "POST" &&
    env.AUTH_ENABLED !== undefined &&
    !isFlagEnabled(env.AUTH_ENABLED)
  ) {
    return errorResponse(503, "Authentication is currently disabled.", "AUTH_DISABLED");
  }

  // All remaining /api/* routes require a valid authenticated session.
  const ownerId = await deps.authenticate(request, env);
  if (!ownerId) {
    return errorResponse(401, "Authentication required.", "UNAUTHORIZED");
  }

  // If the client pins the expected account ID (multi-tab session switch protection),
  // reject mismatches with 401 before reading or mutating any account data.
  const pinnedAccount = request.headers.get("X-LockeLab-Account");
  if (pinnedAccount !== null && pinnedAccount !== ownerId) {
    return errorResponse(401, "Authenticated account does not match request account.", "ACCOUNT_MISMATCH");
  }

  // POST /api/account/delete -> { ok: true }
  if (pathname === "/api/account/delete") {
    if (method !== "POST") return methodNotAllowed("POST");
    if (!isFlagEnabled(env.WRITES_ENABLED)) {
      return errorResponse(503, "Cloud writes are temporarily paused.", "WRITES_DISABLED");
    }
    if (!env.BACKUPS) {
      return errorResponse(503, "Backup storage binding is unavailable.", "BACKUPS_UNAVAILABLE");
    }
    if (pinnedAccount === null) {
      return errorResponse(400, "X-LockeLab-Account header is required.", "ACCOUNT_HEADER_REQUIRED");
    }
    const freshOwnerId = deps.authenticateFresh
      ? await deps.authenticateFresh(request, env)
      : null;
    if (!freshOwnerId) {
      return errorResponse(403, "Recent sign-in required to delete your account.", "REAUTH_REQUIRED");
    }
    if (freshOwnerId !== ownerId) {
      return errorResponse(401, "Authenticated account does not match request account.", "ACCOUNT_MISMATCH");
    }
    return deleteAccount(request, env, ownerId, {
      now,
      batchSize: deps.accountDeleteBatchSize,
      maxRounds: deps.accountDeleteMaxRounds,
      deleteAccountBackupsBatch: deps.deleteAccountBackupsBatch,
    });
  }

  // GET /api/usage -> { bytes }
  if (pathname === "/api/usage") {
    if (method !== "GET") return methodNotAllowed("GET");
    if (!isFlagEnabled(env.BACKUPS_ENABLED)) {
      return errorResponse(503, "Emulator backups are currently disabled.", "BACKUPS_DISABLED");
    }
    if (!env.BACKUPS) {
      return errorResponse(503, "Backup storage binding is unavailable.", "BACKUPS_UNAVAILABLE");
    }
    const bytes = await deps.backupUsage(env, ownerId);
    const body: UsageResponse = { bytes };
    return jsonResponse(200, body);
  }

  // GET /api/runs -> { runs: [{ id, revision, deletedAt, acceptedHash }] }
  if (pathname === "/api/runs") {
    if (method !== "GET") return methodNotAllowed("GET");
    return listRuns(env, ownerId, now, request.headers.get("If-None-Match"));
  }

  // /api/runs/:id and sub-routes (/restore, /purge, /backup)
  if (pathname.startsWith("/api/runs/")) {
    if (method !== "GET" && method !== "HEAD" && await overLimit(env.ACCOUNT_WRITE_LIMIT, ownerId)) {
      return rateLimited();
    }
    const suffix = pathname.slice("/api/runs/".length);
    const segments = suffix.split("/");
    if (segments.length === 0 || segments.length > 2 || segments.some((s) => s.length === 0)) {
      return errorResponse(404, "API route not found.", "NOT_FOUND");
    }

    let decodedRunId: string;
    try {
      decodedRunId = decodeURIComponent(segments[0]);
    } catch {
      return errorResponse(400, "Invalid run ID encoding.", "INVALID_RUN_ID");
    }

    const runId = validateRunId(decodedRunId);
    if (!runId) {
      return errorResponse(400, "Invalid run ID.", "INVALID_RUN_ID");
    }

    if (segments.length === 1) {
      if (method === "GET") return getRun(env, ownerId, runId, now);
      if (method === "PUT") {
        if (!isFlagEnabled(env.WRITES_ENABLED)) {
          return errorResponse(503, "Cloud writes are temporarily paused.", "WRITES_DISABLED");
        }
        return putRun(request, env, ownerId, runId, now);
      }
      if (method === "DELETE") {
        if (!isFlagEnabled(env.WRITES_ENABLED)) {
          return errorResponse(503, "Cloud writes are temporarily paused.", "WRITES_DISABLED");
        }
        return deleteRun(request, env, ownerId, runId, now);
      }
      return methodNotAllowed("GET, PUT, DELETE");
    }

    const action = segments[1];
    if (action === "restore") {
      if (method !== "POST") return methodNotAllowed("POST");
      if (!isFlagEnabled(env.WRITES_ENABLED)) {
        return errorResponse(503, "Cloud writes are temporarily paused.", "WRITES_DISABLED");
      }
      return restoreRun(request, env, ownerId, runId, now);
    }

    if (action === "purge") {
      if (method !== "POST") return methodNotAllowed("POST");
      if (!isFlagEnabled(env.WRITES_ENABLED)) {
        return errorResponse(503, "Cloud writes are temporarily paused.", "WRITES_DISABLED");
      }
      return purgeRun(request, env, ownerId, runId, now, deps.deleteBackup);
    }

    if (action === "backup") {
      if (!isFlagEnabled(env.BACKUPS_ENABLED)) {
        return errorResponse(503, "Emulator backups are currently disabled.", "BACKUPS_DISABLED");
      }
      if (!env.BACKUPS) {
        return errorResponse(503, "Backup storage binding is unavailable.", "BACKUPS_UNAVAILABLE");
      }
      if (method !== "GET" && method !== "HEAD" && !isFlagEnabled(env.WRITES_ENABLED)) {
        return errorResponse(503, "Cloud writes are temporarily paused.", "WRITES_DISABLED");
      }

      // Gate backup access against missing, soft-deleted, expired, purging, or foreign runs.
      const gate = await getActiveRunForBackup(env, ownerId, runId);
      if (!gate.active) {
        return errorResponse(404, "Run not found.", "RUN_NOT_FOUND");
      }

      if (method === "PUT" && (!gate.acceptedHash || request.headers.get("X-Backup-Sha256") !== gate.acceptedHash)) {
        return errorResponse(409, "Sync the current save before backing it up.", "SAVE_CHANGED");
      }
      const backupResponse = await deps.handleBackup(
        request,
        env,
        ownerId,
        runId,
        gate.acceptedHash,
      );
      if (method === "PUT" && backupResponse.ok) {
        // Cross-database writes cannot share a transaction. Recheck after upload.
        // An ordinary soft delete must retain the file for the recovery window.
        const after = await env.DB.prepare(
          "SELECT purging_at, accepted_hash FROM runs WHERE owner_id = ? AND run_id = ?",
        ).bind(ownerId, runId).first<{purging_at:number|null; accepted_hash:string|null}>();
        if (!after || after.purging_at !== null) {
          await deps.deleteBackup(env, ownerId, runId);
          return errorResponse(409, "Run removed during backup.", "RUN_REMOVED");
        }
        if (after.accepted_hash !== gate.acceptedHash) {
          return errorResponse(409, "Save changed during upload.", "SAVE_CHANGED");
        }
      }
      return enforceNoStore(backupResponse);
    }
  }

  // Never fall through to static SPA HTML for unknown /api/* paths.
  return errorResponse(404, "API route not found.", "NOT_FOUND");
}

export function createWorker(deps: WorkerDeps): ExportedHandler<Env> {
  return {
    async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
      let url: URL;
      try {
        url = new URL(request.url);
      } catch {
        return errorResponse(400, "Invalid request URL.", "INVALID_URL");
      }
      if (isFlagEnabled(env.RESTRICT_TO_APP_ORIGIN) && url.origin !== env.APP_ORIGIN) {
        return errorResponse(403, "Use the configured application origin.", "ORIGIN_RESTRICTED");
      }
      const { pathname } = url;

      if (pathname === "/api" || pathname.startsWith("/api/")) {
        try {
          const response = await handleApiRequest(request, env, deps);
          return enforceNoStore(response);
        } catch {
          return errorResponse(500, "Internal server error.", "INTERNAL_ERROR");
        }
      }

      if (!env.ASSETS) {
        return new Response("Not Found", { status: 404 });
      }
      return env.ASSETS.fetch(request);
    },

    async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
      if (!env.DB || !isFlagEnabled(env.CLOUD_ENABLED)) return;
      ctx.waitUntil(
        runCleanupBatch(env, deps.deleteBackup, {
          now: deps.now ? deps.now() : Date.now(),
          batchSize: deps.cleanupBatchSize,
          accountDeleteBatchSize: deps.accountDeleteBatchSize,
          deleteAccountBackupsBatch: deps.deleteAccountBackupsBatch,
        }).then(() => undefined),
      );
    },
  };
}
