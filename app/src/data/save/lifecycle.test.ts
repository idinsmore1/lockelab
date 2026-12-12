import { describe, expect, it, vi } from "vitest";
import { createSaveLifecycleStore } from "./lifecycle";

describe("SaveLifecycleStore", () => {
  it("keeps one accepted save per run with monotonic revisions and defensive copies", () => {
    const store = createSaveLifecycleStore();
    const rawA = new Uint8Array([1, 2, 3, 4]);

    const rec1 = store.acceptSave({
      runId: "run-1",
      fileName: "emerald.sav",
      bytes: rawA,
      sha256: "hash-a",
      source: "manual-import",
      hasPersistentLink: true,
    });
    // Mutating caller buffer after acceptance must not corrupt stored bytes.
    rawA[0] = 99;
    expect(store.getAcceptedSave("run-1")?.bytes[0]).toBe(1);
    expect(rec1.revision).toBe(1);
    expect(store.getTotalStoredBytes()).toBe(4);

    // Second acceptance replaces previous bytes and increments revision without leaking memory.
    const rec2 = store.acceptSave({
      runId: "run-1",
      fileName: "emerald.sav",
      bytes: new Uint8Array([10, 20, 30, 40, 50, 60]),
      sha256: "hash-b",
      source: "manual-import",
      hasPersistentLink: false,
    });
    expect(rec2.revision).toBe(2);
    expect(store.getAcceptedSave("run-1")?.sha256).toBe("hash-b");
    expect(store.getAcceptedSave("run-1")?.hasPersistentLink).toBe(false);
    expect(store.getTotalStoredBytes()).toBe(6);
    expect(store.getStoredRunCount()).toBe(1);
  });

  it("enforces bounded memory (maxEntries and maxTotalBytes) without evicting the active run", () => {
    const store = createSaveLifecycleStore({
      maxEntries: 2,
      maxTotalBytes: 100,
    });
    store.setActiveRunId("run-active");

    store.acceptSave({
      runId: "run-active",
      fileName: "active.sav",
      bytes: new Uint8Array(60),
      sha256: "hash-active",
      source: "manual-import",
      hasPersistentLink: true,
    });
    store.acceptSave({
      runId: "run-old",
      fileName: "old.sav",
      bytes: new Uint8Array(30),
      sha256: "hash-old",
      source: "manual-import",
      hasPersistentLink: false,
    });
    expect(store.getStoredRunCount()).toBe(2);
    expect(store.getTotalStoredBytes()).toBe(90);

    // Accepting a 3rd run exceeds maxEntries (2) and maxTotalBytes (100): evicts run-old, keeps run-active!
    store.acceptSave({
      runId: "run-new",
      fileName: "new.sav",
      bytes: new Uint8Array(35),
      sha256: "hash-new",
      source: "manual-import",
      hasPersistentLink: false,
    });
    expect(store.getAcceptedSave("run-active")).not.toBeNull();
    expect(store.getAcceptedSave("run-old")).toBeNull();
    expect(store.getAcceptedSave("run-new")).not.toBeNull();
    expect(store.getTotalStoredBytes()).toBe(95);

    // Lightweight metadata summary & revision survive byte eviction.
    expect(store.getRevision("run-old")).toBe(1);
    expect(store.getAcceptedSummary("run-old")?.sha256).toBe("hash-old");
  });

  it("bounds editor-handled and dismissed candidate hash sets per run", () => {
    const store = createSaveLifecycleStore({
      maxHandledHashesPerRun: 3,
      maxDismissedHashesPerRun: 2,
    });

    store.markEditorHandled("run-1", "h1");
    store.markEditorHandled("run-1", "h2");
    store.markEditorHandled("run-1", "h3");
    store.markEditorHandled("run-1", "h4");

    expect(store.isEditorHandled("run-1", "h1")).toBe(false);
    expect(store.isEditorHandled("run-1", "h2")).toBe(true);
    expect(store.isEditorHandled("run-1", "h4")).toBe(true);

    store.markDismissedCandidate("run-1", "d1");
    store.markDismissedCandidate("run-1", "d2");
    store.markDismissedCandidate("run-1", "d3");

    expect(store.isDismissedCandidate("run-1", "d1")).toBe(false);
    expect(store.isDismissedCandidate("run-1", "d2")).toBe(true);
    expect(store.isDismissedCandidate("run-1", "d3")).toBe(true);

    // Accepting a new save clears dismissed candidates.
    store.acceptSave({
      runId: "run-1",
      fileName: "a.sav",
      bytes: new Uint8Array([1]),
      sha256: "h-new",
      source: "manual-import",
      hasPersistentLink: true,
    });
    expect(store.isDismissedCandidate("run-1", "d3")).toBe(false);
  });

  it("notifies run subscribers and cleans up fully on deleteRun", () => {
    const store = createSaveLifecycleStore();
    const runListener = vi.fn();
    const unsub = store.subscribe("run-1", runListener);

    store.acceptSave({
      runId: "run-1",
      fileName: "a.sav",
      bytes: new Uint8Array(16),
      sha256: "hash-1",
      source: "manual-import",
      hasPersistentLink: true,
      markEditorHandled: true,
    });
    expect(runListener).toHaveBeenCalledTimes(1);
    expect(store.isEditorHandled("run-1", "hash-1")).toBe(true);

    store.deleteRun("run-1");
    expect(runListener).toHaveBeenCalledTimes(2);
    expect(store.getAcceptedSave("run-1")).toBeNull();
    expect(store.getRevision("run-1")).toBe(0);
    expect(store.isEditorHandled("run-1", "hash-1")).toBe(false);
    expect(store.getTotalStoredBytes()).toBe(0);

    unsub();
    store.acceptSave({
      runId: "run-1",
      fileName: "b.sav",
      bytes: new Uint8Array(8),
      sha256: "hash-2",
      source: "manual-import",
      hasPersistentLink: false,
    });
    expect(runListener).toHaveBeenCalledTimes(2);
  });
});
