import { describe, expect, it } from "vitest";
import type { FileSystemFileHandleLike } from "../../hooks/useSaveFileHandle";
import { loadTestBundle } from "../testBundle";
import type { RunState } from "../../types/run";
import { parseSaveBuffer } from "./detect";
import { applySaveEdits, inspectSaveBufferForEditor, syncEditedSaveToRun } from "./editor";
import { buildSaveWriteContext, encodeGen12String } from "./editorHelpers";
import { bytesEqual, computeSha256Hex, toExactArrayBuffer } from "./hash";
import { createSaveLifecycleStore } from "./lifecycle";
import { evaluateAutoSyncReview, readStableSaveFile } from "./monitor";
import { applySaveSyncPlan, buildSaveSyncPlan } from "./reconcile";
import { createSaveTabCoordinator } from "./tabCoordinator";

const yellowBundle = loadTestBundle("yellow");

function buildYellowSave(opts: {
  pikachuLevel: number;
  potionCount: number;
  moneyHundreds: number;
  badges?: number;
  trainerName?: string;
}): Uint8Array {
  const bytes = new Uint8Array(0x802c);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < 0x2c; i += 1) bytes[0x8000 + i] = (0xa0 + i) & 0xff;

  bytes.set(encodeGen12String(opts.trainerName ?? "ASH", 11), 0x2598);
  bytes[0x25c9] = 1;
  bytes[0x25ca] = 0x14; // Potion
  bytes[0x25cb] = opts.potionCount;
  bytes[0x25cc] = 0xff;

  // Money BCD (e.g. 30 -> 3000 -> 0x00 0x30 0x00)
  const d1 = Math.floor(opts.moneyHundreds / 10) % 10;
  const d0 = opts.moneyHundreds % 10;
  bytes[0x25f3] = 0x00;
  bytes[0x25f4] = (d1 << 4) | d0;
  bytes[0x25f5] = 0x00;

  bytes[0x2602] = opts.badges ?? 0b00000011; // 2 badges default
  view.setUint16(0x2605, 13579, false);
  bytes[0x284c] = 0x80;
  bytes[0x29c3] = 0x54;

  const pOff = 0x2f2c;
  bytes[pOff] = 1;
  bytes[pOff + 1] = 0x54;
  bytes[pOff + 2] = 0xff;
  const entryOff = pOff + 8;
  bytes[entryOff + 0x00] = 0x54;
  view.setUint16(entryOff + 0x01, 42, false);
  bytes[entryOff + 0x03] = opts.pikachuLevel;
  bytes[entryOff + 0x08] = 84;
  bytes[entryOff + 0x09] = 98;
  view.setUint16(entryOff + 0x0c, 13579, false);
  const exp = opts.pikachuLevel * opts.pikachuLevel * opts.pikachuLevel;
  bytes[entryOff + 0x0e] = (exp >> 16) & 0xff;
  bytes[entryOff + 0x0f] = (exp >> 8) & 0xff;
  bytes[entryOff + 0x10] = exp & 0xff;
  view.setUint16(entryOff + 0x1b, 0x9888, false);
  bytes[entryOff + 0x1d] = 30;
  bytes[entryOff + 0x21] = opts.pikachuLevel;
  view.setUint16(entryOff + 0x22, 42, false);
  const otStart = entryOff + 6 * 44;
  const nickStart = otStart + 6 * 11;
  bytes.set(encodeGen12String(opts.trainerName ?? "ASH", 11), otStart);
  bytes.set(encodeGen12String("Sparky", 11), nickStart);

  let sum = 0;
  for (let i = 0x2598; i < 0x3523; i += 1) sum = (sum + bytes[i]!) & 0xff;
  bytes[0x3523] = (~sum) & 0xff;
  return bytes;
}

function makeRun(): RunState {
  return {
    id: "run-yellow-e2e",
    name: "Yellow Nuzlocke",
    gameId: "yellow",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: [],
    encounters: {},
    beatenTrainers: {},
  };
}

describe("Phase 1 & 3 save lifecycle integration", () => {
  it("keeps tracker and editor in agreement across second import, same filename, bag-only change, and invalid import", async () => {
    const store = createSaveLifecycleStore();
    const ctx = buildSaveWriteContext(yellowBundle);
    let run = makeRun();

    // 1. Accept Save A (Lv 18, 5 Potions, 3000 money)
    const bytesA = buildYellowSave({ pikachuLevel: 18, potionCount: 5, moneyHundreds: 30 });
    const parsedA = parseSaveBuffer(toExactArrayBuffer(bytesA), "yellow.sav");
    const hashA = await computeSha256Hex(bytesA);
    const planA = buildSaveSyncPlan(parsedA, yellowBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    run = applySaveSyncPlan(run, planA);
    const recA = store.acceptSave({
      runId: run.id,
      fileName: "yellow.sav",
      bytes: bytesA,
      sha256: hashA,
      source: "manual-import",
      hasPersistentLink: true,
      parsed: parsedA,
    });
    expect(recA.revision).toBe(1);

    const editorSnapA = inspectSaveBufferForEditor(recA.bytes, recA.fileName, ctx);
    expect(editorSnapA.pokemon[0]?.level).toBe(18);
    expect(editorSnapA.trainer.money).toBe(3000);
    expect(editorSnapA.bag.pockets[0]?.items.find((i) => i.count === 5)).toBeTruthy();

    // 2. Second import B with SAME filename (Lv 24, 9 Potions, 7500 money)
    const bytesB = buildYellowSave({ pikachuLevel: 24, potionCount: 9, moneyHundreds: 75 });
    const parsedB = parseSaveBuffer(toExactArrayBuffer(bytesB), "yellow.sav");
    const hashB = await computeSha256Hex(bytesB);
    const planB = buildSaveSyncPlan(parsedB, yellowBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    run = applySaveSyncPlan(run, planB);
    const recB = store.acceptSave({
      runId: run.id,
      fileName: "yellow.sav",
      bytes: bytesB,
      sha256: hashB,
      source: "manual-import",
      hasPersistentLink: true,
      parsed: parsedB,
    });
    expect(recB.revision).toBe(2);

    // Editor subscribes to rev 2 and reflects B's exact party, bag, money, and bytes
    const editorSnapB = inspectSaveBufferForEditor(recB.bytes, recB.fileName, ctx);
    expect(editorSnapB.pokemon[0]?.level).toBe(24);
    expect(editorSnapB.trainer.money).toBe(7500);
    expect(editorSnapB.bag.pockets[0]?.items.find((i) => i.count === 9)).toBeTruthy();
    expect(bytesEqual(editorSnapB.rawBytes, bytesB)).toBe(true);

    // 3. Inventory-only change C (same Lv 24, 15 Potions, 9900 money) -> tracker diff is empty, hash differs!
    const bytesC = buildYellowSave({ pikachuLevel: 24, potionCount: 15, moneyHundreds: 99 });
    const parsedC = parseSaveBuffer(toExactArrayBuffer(bytesC), "yellow.sav");
    const hashC = await computeSha256Hex(bytesC);
    const planC = buildSaveSyncPlan(parsedC, yellowBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(planC.addedCount).toBe(0);
    expect(planC.updatedCount).toBe(0);
    expect(hashC).not.toBe(hashB);

    const evalC = evaluateAutoSyncReview(
      parsedC,
      planC,
      yellowBundle,
      run,
      2,
      store.getAcceptedSummary(run.id),
    );
    expect(evalC.requiresReview).toBe(false);
    expect(evalC.hasTrackerChanges).toBe(false);

    const recC = store.acceptSave({
      runId: run.id,
      fileName: "yellow.sav",
      bytes: bytesC,
      sha256: hashC,
      source: "auto-sync",
      hasPersistentLink: false,
      parsed: parsedC,
    });
    expect(recC.revision).toBe(3);
    const editorSnapC = inspectSaveBufferForEditor(recC.bytes, recC.fileName, ctx);
    expect(editorSnapC.trainer.money).toBe(9900);
    expect(editorSnapC.bag.pockets[0]?.items.find((i) => i.count === 15)).toBeTruthy();

    // 4. Invalid import fails before acceptSave, leaving rev 3 & bytes C intact
    expect(() => parseSaveBuffer(new Uint8Array([1, 2, 3]).buffer, "corrupt.sav")).toThrow();
    expect(store.getAcceptedSave(run.id)?.revision).toBe(3);
    expect(store.getAcceptedSave(run.id)?.sha256).toBe(hashC);
  });

  it("marks editor-written bytes as handled so auto-sync never re-applies them or bypasses tracker opt-out", async () => {
    const store = createSaveLifecycleStore();
    const ctx = buildSaveWriteContext(yellowBundle);
    let run = makeRun();

    const baseBytes = buildYellowSave({ pikachuLevel: 18, potionCount: 5, moneyHundreds: 30 });
    const parsedBase = parseSaveBuffer(toExactArrayBuffer(baseBytes), "yellow.sav");
    const hashBase = await computeSha256Hex(baseBytes);
    run = applySaveSyncPlan(
      run,
      buildSaveSyncPlan(parsedBase, yellowBundle, run, {
        syncBadges: true,
        includeBoxes: true,
        graveBoxIndex: null,
      }),
    );
    store.acceptSave({
      runId: run.id,
      fileName: "yellow.sav",
      bytes: baseBytes,
      sha256: hashBase,
      source: "manual-import",
      hasPersistentLink: true,
      parsed: parsedBase,
    });

    // Editor modifies Pikachu level to 25 and writes to linked file with tracker sync OPTED OUT.
    const snap = inspectSaveBufferForEditor(baseBytes, "yellow.sav", ctx);
    const writeRes = applySaveEdits(
      snap,
      { pokemonEdits: { [snap.pokemon[0]!.slotKey]: { level: 25 } } },
      ctx,
    );
    const writtenHash = await computeSha256Hex(writeRes.bytes);

    // "Download a copy" leaves store at rev 1 with baseBytes.
    expect(store.getRevision(run.id)).toBe(1);
    expect(store.getAcceptedSave(run.id)?.sha256).toBe(hashBase);

    // "Write to Linked File" with opt-out marks writtenHash as editor-handled without touching tracker.
    store.acceptSave({
      runId: run.id,
      fileName: "yellow.sav",
      bytes: writeRes.bytes,
      sha256: writtenHash,
      source: "editor-write",
      hasPersistentLink: true,
      parsed: writeRes.reparsed,
      markEditorHandled: true,
    });
    expect(store.isEditorHandled(run.id, writtenHash)).toBe(true);

    // Auto-monitor reading the linked file sees editor-handled bytes and skips them!
    const diskHandle: FileSystemFileHandleLike = {
      kind: "file",
      name: "yellow.sav",
      queryPermission: async () => "granted",
      getFile: async () => new File([writeRes.bytes.slice()], "yellow.sav"),
    };
    const monitorRead = await readStableSaveFile({
      handle: diskHandle,
      lastAcceptedSha256: hashBase, // even if comparing against previous tracker hash
      isEditorHandled: (h) => store.isEditorHandled(run.id, h),
      sleep: async () => {},
    });
    expect(monitorRead).toEqual({ kind: "editor-handled", sha256: writtenHash });

    // Confirm syncEditedSaveToRun still works cleanly when sync IS opted in.
    const { updatedRun } = syncEditedSaveToRun(run, writeRes, yellowBundle);
    const syncedMon = Object.values(updatedRun.encounters).find((e) => e.pokemonSlug === "pikachu");
    expect(syncedMon?.level).toBe(25);
  });

  it("coordinates multi-step bag-only emulator write across two tabs into one accepted revision", async () => {
    const storeA = createSaveLifecycleStore();
    const storeB = createSaveLifecycleStore();
    const sharedMap = new Map<string, string>();
    const storage: Storage = {
      get length() {
        return sharedMap.size;
      },
      clear: () => sharedMap.clear(),
      getItem: (k) => sharedMap.get(k) ?? null,
      key: (i) => Array.from(sharedMap.keys())[i] ?? null,
      removeItem: (k) => sharedMap.delete(k),
      setItem: (k, v) => {
        sharedMap.set(k, v);
      },
    };
    const peers = new Set<{ onmessage: ((ev: { data: unknown }) => void) | null }>();
    const channelFactory = () => {
      const ch = {
        onmessage: null as ((ev: { data: unknown }) => void) | null,
        postMessage(data: unknown) {
          for (const p of peers) {
            if (p !== ch && p.onmessage) p.onmessage({ data });
          }
        },
        close() {
          peers.delete(ch);
        },
      };
      peers.add(ch);
      return ch;
    };

    const coordA = createSaveTabCoordinator({
      tabId: "tab-A",
      storage,
      channelFactory,
      addWindowStorageListener: () => () => {},
    });
    const coordB = createSaveTabCoordinator({
      tabId: "tab-B",
      storage,
      channelFactory,
      addWindowStorageListener: () => () => {},
    });

    const runId = "run-two-tabs";
    coordB.subscribe((ev) => {
      if (ev.type === "accepted" && ev.runId === runId) {
        storeB.recordExternalAcceptance(ev.runId, ev.sha256, ev.revision, ev.fileName);
      }
    });

    const initialBytes = buildYellowSave({ pikachuLevel: 18, potionCount: 5, moneyHundreds: 30 });
    const initialHash = await computeSha256Hex(initialBytes);
    storeA.acceptSave({
      runId,
      fileName: "yellow.sav",
      bytes: initialBytes,
      sha256: initialHash,
      source: "manual-import",
      hasPersistentLink: true,
    });
    storeB.acceptSave({
      runId,
      fileName: "yellow.sav",
      bytes: initialBytes,
      sha256: initialHash,
      source: "manual-import",
      hasPersistentLink: true,
    });

    // Emulator writes bag-only change in two steps (truncated chunk -> complete save).
    const bagUpdatedBytes = buildYellowSave({ pikachuLevel: 18, potionCount: 20, moneyHundreds: 30 });
    const seq = [bagUpdatedBytes.subarray(0, 4096), bagUpdatedBytes, bagUpdatedBytes];
    let reads = 0;
    const handle: FileSystemFileHandleLike = {
      kind: "file",
      name: "yellow.sav",
      queryPermission: async () => "granted",
      getFile: async () => {
        const buf = seq[Math.min(reads, seq.length - 1)]!;
        reads += 1;
        return new File([buf.slice()], "yellow.sav");
      },
    };

    const readRes = await readStableSaveFile({
      handle,
      lastAcceptedSha256: initialHash,
      settleMs: 5,
      maxAttempts: 4,
      sleep: async () => {},
    });
    expect(readRes.kind).toBe("ready");
    if (readRes.kind !== "ready") return;

    const claimA = coordA.tryClaimCandidate(runId, readRes.sha256, "applying");
    expect(claimA.acquired).toBe(true);
    const recA = storeA.acceptSave({
      runId,
      fileName: readRes.fileName,
      bytes: readRes.bytes,
      sha256: readRes.sha256,
      source: "auto-sync",
      hasPersistentLink: true,
      parsed: readRes.parsed,
    });
    coordA.notifyAccepted(runId, readRes.sha256, recA.revision, readRes.fileName);

    // Tab B now sees the hash as already accepted and does NOT double-apply!
    const claimB = coordB.tryClaimCandidate(runId, readRes.sha256, "applying");
    expect(claimB.acquired).toBe(false);
    expect(claimB.alreadyAccepted).toBe(true);
    expect(storeB.getAcceptedSummary(runId)?.sha256).toBe(readRes.sha256);
    expect(storeB.getRevision(runId)).toBe(recA.revision);

    coordA.dispose();
    coordB.dispose();
  });
});
