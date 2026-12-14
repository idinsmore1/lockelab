export interface Env {
  DB: D1Database;
  BACKUPS: D1Database;
  ASSETS: Fetcher;
  API_IP_LIMIT?: RateLimit;
  ACCOUNT_WRITE_LIMIT?: RateLimit;

  // Feature flags ("true" enables the feature; any other value keeps it disabled).
  CLOUD_ENABLED?: string;
  WRITES_ENABLED?: string;
  BACKUPS_ENABLED?: string;

  // Optional auth / environment configuration (used by ./auth and deployment config).
  APP_ORIGIN?: string;
  RESTRICT_TO_APP_ORIGIN?: string;
  AUTH_ENABLED?: string;
  AUTH_ALLOWED_ORIGINS?: string;
  SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
}

export interface AuthModule {
  handleAuth(request: Request, env: Env): Promise<Response>;
  authenticate(request: Request, env: Env): Promise<string | null>;
  authenticateFresh?(request: Request, env: Env): Promise<string | null>;
}

export interface AccountBackupCleanupResult {
  deletedBackups: number;
  deletedRevisions: number;
  hasMore: boolean;
}

export interface BackupModule {
  handleBackup(
    request: Request,
    env: Env,
    ownerId: string,
    runId: string,
    acceptedHash: string | null,
  ): Promise<Response>;
  deleteBackup(env: Env, ownerId: string, runId: string): Promise<void>;
  deleteAccountBackupsBatch?(
    env: Env,
    ownerId: string,
    batchSize?: number,
  ): Promise<AccountBackupCleanupResult>;
  backupUsage(env: Env, ownerId: string): Promise<number>;
}

export interface WorkerDeps extends AuthModule, BackupModule {
  now?: () => number;
  cleanupBatchSize?: number;
  accountDeleteBatchSize?: number;
  accountDeleteMaxRounds?: number;
}

export interface RunSummary {
  id: string;
  revision: number;
  deletedAt: number | null;
  acceptedHash: string | null;
}

export interface RunListResponse {
  runs: RunSummary[];
}

export interface RunDetailResponse {
  run: Record<string, unknown>;
  revision: number;
}

export interface RunWriteResponse {
  revision: number;
}

export interface UsageResponse {
  bytes: number;
}

export interface AccountDeleteResponse {
  ok: true;
}

export interface ApiErrorBody {
  error: string;
  code?: string;
  revision?: number;
  deletedAt?: number | null;
}

export const RECOVERY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const REQUEST_ID_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const ACCOUNT_DELETION_TOMBSTONE_TTL_MS = 60 * 60 * 1000; // 1 hour
export const MAX_RUN_BODY_BYTES = 512 * 1024; // 512 KiB
export const MAX_CONTROL_BODY_BYTES = 8 * 1024; // 8 KiB
export const MAX_RUNS_PER_ACCOUNT = 200;
export const MAX_CLEANUP_BATCH_SIZE = 8;
export const DEFAULT_ACCOUNT_DELETE_BATCH_SIZE = 50;
export const DEFAULT_ACCOUNT_DELETE_MAX_ROUNDS = 10;

export function isFlagEnabled(flag: string | undefined): boolean {
  return flag === "true";
}
