import { loadJson, saveJson } from "../../state/storage";
import { detectGraveBoxIndex, type ParsedSaveFile } from "./types";

export const SAVE_MONITOR_PREFS_STORAGE_KEY = "lockelab:save-monitor-prefs:v1";
const MAX_MONITOR_PREF_ENTRIES = 64;

export type SaveMonitorStatus =
  | "unsupported"
  | "off"
  | "paused_no_file"
  | "paused_reconnect"
  | "paused_permission"
  | "paused_draft"
  | "paused_review"
  | "watching"
  | "reading"
  | "other_tab"
  | "error";

export interface SaveMonitorPref {
  enabled: boolean;
  disabledByUser?: boolean;
  lastLinkedFileName: string | null;
  pausedAfterActiveDownload?: boolean;
  /** User-selected grave box index for this run (`null` = explicitly None, `undefined` = auto-detect). */
  graveBoxIndex?: number | null;
  updatedAt: number;
}

type PersistedMonitorPrefs = Record<string, SaveMonitorPref>;

function loadAllMonitorPrefs(): PersistedMonitorPrefs {
  return loadJson<PersistedMonitorPrefs>(SAVE_MONITOR_PREFS_STORAGE_KEY, (raw) => {
    if (!raw) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out: PersistedMonitorPrefs = {};
      for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
        if (!val || typeof val !== "object") continue;
        const v = val as Record<string, unknown>;
        if (typeof v.enabled !== "boolean") continue;
        out[key] = {
          enabled: v.enabled,
          // Old records did not distinguish a disabled switch from the default.
          disabledByUser:
            v.disabledByUser === true ||
            (v.disabledByUser === undefined && !v.enabled && Boolean(v.lastLinkedFileName)),
          lastLinkedFileName: typeof v.lastLinkedFileName === "string" ? v.lastLinkedFileName : null,
          pausedAfterActiveDownload: v.pausedAfterActiveDownload === true,
          ...(v.graveBoxIndex === null ||
          (typeof v.graveBoxIndex === "number" && Number.isInteger(v.graveBoxIndex) && v.graveBoxIndex >= 0)
            ? { graveBoxIndex: v.graveBoxIndex }
            : {}),
          updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : 0,
        };
      }
      return out;
    } catch {
      return {};
    }
  });
}

function persistAllMonitorPrefs(prefs: PersistedMonitorPrefs, keepRunId?: string): void {
  const entries = Object.entries(prefs);
  if (entries.length > MAX_MONITOR_PREF_ENTRIES) {
    entries.sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    const excess = entries.length - MAX_MONITOR_PREF_ENTRIES;
    let removed = 0;
    for (const [key] of entries) {
      if (removed >= excess) break;
      if (key === keepRunId) continue;
      delete prefs[key];
      removed += 1;
    }
  }
  saveJson(SAVE_MONITOR_PREFS_STORAGE_KEY, prefs);
}

export function loadMonitorPref(runId: string): SaveMonitorPref {
  const all = loadAllMonitorPrefs();
  return (
    all[runId] ?? {
      enabled: false,
      lastLinkedFileName: null,
      pausedAfterActiveDownload: false,
      updatedAt: 0,
    }
  );
}

export function saveMonitorPref(runId: string, patch: Partial<Omit<SaveMonitorPref, "updatedAt">>): SaveMonitorPref {
  const all = loadAllMonitorPrefs();
  const prev = all[runId] ?? {
    enabled: false,
    lastLinkedFileName: null,
    pausedAfterActiveDownload: false,
    updatedAt: 0,
  };
  const next: SaveMonitorPref = {
    enabled: patch.enabled ?? prev.enabled,
    disabledByUser: patch.enabled === undefined ? prev.disabledByUser === true : !patch.enabled,
    lastLinkedFileName:
      patch.lastLinkedFileName !== undefined ? patch.lastLinkedFileName : prev.lastLinkedFileName,
    pausedAfterActiveDownload:
      patch.pausedAfterActiveDownload !== undefined
        ? patch.pausedAfterActiveDownload
        : prev.pausedAfterActiveDownload,
    ...(patch.graveBoxIndex !== undefined
      ? { graveBoxIndex: patch.graveBoxIndex }
      : prev.graveBoxIndex !== undefined
        ? { graveBoxIndex: prev.graveBoxIndex }
        : {}),
    updatedAt: Date.now(),
  };
  all[runId] = next;
  persistAllMonitorPrefs(all, runId);
  return next;
}

/** Called only after a readable handle is committed, never on file selection. */
export function rememberLinkedSave(runId: string, fileName: string, supported: boolean): SaveMonitorPref {
  const prev = loadMonitorPref(runId);
  const start = supported && !prev.disabledByUser && !prev.pausedAfterActiveDownload;
  return saveMonitorPref(runId, { lastLinkedFileName: fileName, ...(start ? { enabled: true } : {}) });
}

export function deleteMonitorPref(runId: string): void {
  const all = loadAllMonitorPrefs();
  if (!(runId in all)) return;
  delete all[runId];
  persistAllMonitorPrefs(all);
}

/** Resolves the grave box index for a run, preferring the saved user choice before name auto-detection. */
export function resolveGraveBoxIndex(runId: string, parsed: Pick<ParsedSaveFile, "boxMeta">): number | null {
  const saved = loadMonitorPref(runId).graveBoxIndex;
  if (saved === null) return null;
  if (typeof saved === "number" && parsed.boxMeta.some((b) => b.index === saved)) return saved;
  return detectGraveBoxIndex(parsed);
}
