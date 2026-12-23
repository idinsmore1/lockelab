import { describe, expect, it } from "vitest";
import { createNewRun, parseImportedRunsJson } from "../state/runStore";
import { buildRawStorageSnapshot, describeError, listAppStorageKeys, rawStorageSnapshotFilename } from "./errorRecovery";

function fakeStorage(entries: Record<string, string>): Pick<Storage, "length" | "key" | "getItem"> {
  const keys = Object.keys(entries);
  return {
    length: keys.length,
    key: (i: number) => keys[i] ?? null,
    getItem: (k: string) => (k in entries ? entries[k] : null),
  };
}

describe("errorRecovery", () => {
  const storage = fakeStorage({
    "lockelab:runs:v1": "{not valid json",
    "other-site:thing": "x",
    "lockelab:tabs:v1:run-1": '{"tabs":[]}',
    "catchem:settings:v1": "{}",
  });

  it("lists only app-owned keys (current and legacy prefixes), sorted", () => {
    expect(listAppStorageKeys(storage)).toEqual(["catchem:settings:v1", "lockelab:runs:v1", "lockelab:tabs:v1:run-1"]);
  });

  it("emits canonical lockelab-runs-v1 format with rawStorage preserved verbatim", () => {
    const snap = buildRawStorageSnapshot(storage, new Date("2026-01-02T03:04:05.000Z"));
    expect(snap.format).toBe("lockelab-runs-v1");
    expect(snap.exportedAt).toBe("2026-01-02T03:04:05.000Z");
    expect(snap.runs).toEqual([]);
    expect(snap.rawStorage).toEqual({
      "catchem:settings:v1": "{}",
      "lockelab:runs:v1": "{not valid json",
      "lockelab:tabs:v1:run-1": '{"tabs":[]}',
    });
    expect(snap.rawStorage["other-site:thing"]).toBeUndefined();
  });

  it("extracts readable runs so emergency downloads re-import directly via Import JSON", () => {
    const validRun = createNewRun("platinum", "Recovered Platinum", ["level-caps"]);
    const mixedStorage = fakeStorage({
      "lockelab:runs:v1": JSON.stringify({
        version: 1,
        activeRunId: validRun.id,
        runs: [validRun, { broken: true }],
      }),
    });
    const snap = buildRawStorageSnapshot(mixedStorage, new Date("2026-01-02T03:04:05.000Z"));
    expect(snap.format).toBe("lockelab-runs-v1");
    expect(snap.runs).toHaveLength(1);
    expect(snap.activeRunId).toBe(validRun.id);

    const imported = parseImportedRunsJson(JSON.stringify(snap));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.runs).toHaveLength(1);
    expect(imported.runs[0].id).toBe(validRun.id);
    expect(imported.runs[0].name).toBe("Recovered Platinum");
  });

  it("builds a filesystem-safe filename", () => {
    expect(rawStorageSnapshotFilename(new Date("2026-01-02T03:04:05.000Z"))).toBe("lockelab-saved-data-backup-2026-01-02-03-04-05.json");
  });

  it("describes errors in plain words and flags chunk load failures", () => {
    const render = describeError(new TypeError("Cannot read properties of undefined (reading 'types')"));
    expect(render.isChunkLoadError).toBe(false);
    expect(render.detail).toBe("TypeError: Cannot read properties of undefined (reading 'types')");
    expect(render.summary).toMatch(/saved runs have not been changed/);

    const chunk = describeError(new TypeError("Failed to fetch dynamically imported module: https://x/assets/RosterView-abc.js"));
    expect(chunk.isChunkLoadError).toBe(true);
    expect(chunk.summary).toMatch(/Reloading/);

    expect(describeError("boom").detail).toBe("boom");
    expect(describeError({ code: 1 }).detail).toBe('{"code":1}');
    expect(describeError(undefined).detail).toBe("undefined");
  });
});
