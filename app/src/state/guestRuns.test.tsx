// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../App";
import {
  createNewRun, loadPersistedRuns, RUNS_RECOVERY_KEY_PREFIX, RUNS_STORAGE_KEY, RunProvider, runStoreReducer,
  useRunStore, type RunStoreInternalState, type RunStoreValue,
} from "./runStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("../hooks/useGameBundle", () => ({ useGameBundle: () => ({ catalog: { games: [] } }) }));
vi.mock("../components/PwaUpdateToast", () => ({ PwaUpdateToast: () => null }));

const good = createNewRun("platinum", "Good", []);
const future = { ...createNewRun("platinum", "Future", []), schemaVersion: 3, extra: [null, { nested: true }] };
const badLock = {
  ...createNewRun("platinum", "Unknown lock", []),
  encounters: { lake: {
    locationId: "lake", outcome: "caught", nickname: "", pokemonSlug: "starly", level: 5,
    status: "box", deathNote: "", caughtAt: "2026-01-01", lockedFields: { unknown: true },
  } },
};

let root: Root;
let store: RunStoreValue;
function Probe() {
  store = useRunStore();
  return null;
}

beforeEach(() => {
  vi.stubGlobal("localStorage", new Storage());
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function seed(runs: unknown[], activeRunId = good.id) {
  const raw = JSON.stringify({ version: 1, activeRunId, runs });
  localStorage.setItem(RUNS_STORAGE_KEY, raw);
  return raw;
}
const saved = () => JSON.parse(localStorage.getItem(RUNS_STORAGE_KEY)!);
function mountStore() {
  act(() => root.render(<RunProvider><Probe /></RunProvider>));
}
function adopt(raw: string) {
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: RUNS_STORAGE_KEY, newValue: raw })); });
}

it("merges edits before the other tab's storage event arrives", () => {
  const b = createNewRun("emerald", "B", []);
  seed([good, b]);
  mountStore();
  const changed = { ...good, name: "Other tab" };
  seed([changed, future, b]);
  act(() => store.renameRun(b.id, "Here"));
  expect(saved().runs).toEqual([changed, future, { ...b, name: "Here" }]);
  expect(store.runs).toEqual([changed, { ...b, name: "Here" }]);
});

it("keeps both versions of a guest run renamed in two tabs", () => {
  seed([good]);
  mountStore();
  const changed = { ...good, name: "Other tab" };
  seed([changed]);
  act(() => store.renameRun(good.id, "Here"));
  expect(saved().runs).toEqual([changed, expect.objectContaining({
    id: expect.not.stringMatching(good.id), name: expect.stringContaining("Here"),
  })]);
  expect(store.runs).toEqual(saved().runs);
});

it("retains an edit racing a deletion without resurrecting the deleted ID", () => {
  seed([good]);
  mountStore();
  seed([]);
  act(() => store.renameRun(good.id, "Here"));
  expect(saved().runs[0].id).not.toBe(good.id);
  expect(saved().runs[0].name).toContain("Here");
});

it("keeps all three entries on mount, edit, cross-tab adoption and the next edit", () => {
  refuseRecovery();
  seed([future, good, badLock]);
  mountStore();
  expect(store.runs).toEqual([good]);
  expect(store.saveFailed).toBe(false);
  expect(saved()).toEqual({ version: 1, activeRunId: good.id, runs: [future, good, badLock] });
  act(() => store.renameRun(good.id, "Edited"));
  expect(saved().runs).toEqual([future, { ...good, name: "Edited" }, badLock]);

  const other = { ...good, name: "Other tab" };
  const raw = seed([badLock, other, future]);
  adopt(raw);
  expect(store.activeRun).toEqual(other);
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBe(raw);
  act(() => store.setRules(["dupes-clause"]));
  expect(saved().runs).toEqual([badLock, { ...other, rules: ["dupes-clause"] }, future]);
});

it("appends, selects, deletes and undoes readable runs without moving unreadable neighbors", () => {
  const b = createNewRun("emerald", "B", []);
  seed([good, future, b, badLock]);
  mountStore();
  act(() => { store.createRun("yellow", "C", []); });
  const c = store.activeRun!;
  expect(c.name).toBe("C");
  expect(saved().runs).toEqual([good, future, b, badLock, c]);
  act(() => store.selectRun(good.id));
  expect(saved().activeRunId).toBe(good.id);
  act(() => store.deleteRun(good.id));
  expect(saved()).toEqual({ version: 1, activeRunId: b.id, runs: [future, b, badLock, c] });
  act(() => store.undo());
  expect(saved()).toEqual({ version: 1, activeRunId: good.id, runs: [good, future, b, badLock, c] });
});

it("ignores a removal confirmed for a different tab snapshot", () => {
  seed([good, future]);
  mountStore();
  const confirmed = store.state.unreadable!;
  adopt(seed([badLock, good]));
  act(() => store.removeUnreadable(confirmed));
  act(() => store.renameRun(good.id, "Next"));
  expect(saved().runs).toEqual([badLock, { ...good, name: "Next" }]);
});

it("does not bring removed entries back on undo or on a stale account sync", () => {
  const b = createNewRun("emerald", "B", []);
  seed([good, future, b, badLock]);
  let state: RunStoreInternalState = { persisted: loadPersistedRuns(), undoSnapshot: null };
  const before = state.persisted;
  expect(before.unreadable).toHaveLength(2);
  state = runStoreReducer(state, { type: "DELETE_RUN", runId: b.id });
  expect(state.undoSnapshot).not.toBeNull();
  state = runStoreReducer(state, { type: "REMOVE_UNREADABLE", confirmed: state.persisted.unreadable! });
  state = runStoreReducer(state, { type: "UNDO" });
  expect(state.persisted.unreadable).toBeUndefined();
  // Account sync hands back a snapshot taken before the removal: only its runs and selection apply.
  state = runStoreReducer(state, { type: "ACCOUNT_SYNC", persisted: before });
  expect(state.persisted.unreadable).toBeUndefined();
  expect(state.persisted.runs).toEqual([good, b]);
});

function refuseRecovery() {
  const write = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key.startsWith(RUNS_RECOVERY_KEY_PREFIX)) throw new DOMException("Full", "QuotaExceededError");
    write.call(this, key, value);
  });
}

it.each(["{broken", '{"version":2,"runs":[1]}', ""])("protects %j on refused recovery even after a later edit", (raw) => {
  refuseRecovery();
  localStorage.setItem(RUNS_STORAGE_KEY, raw);
  mountStore();
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBe(raw);
  expect(store.saveFailed).toBe(true);
  act(() => { store.createRun("yellow", "Unsaved", []); });
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBe(raw);
  expect(store.saveFailed).toBe(true);
});

it("blocks writes after failed recovery in a storage event until a readable list arrives", () => {
  refuseRecovery();
  seed([good]);
  mountStore();
  localStorage.setItem(RUNS_STORAGE_KEY, "broken");
  adopt("broken");
  expect(store.saveFailed).toBe(true);
  act(() => { store.createRun("yellow", "Unsaved", []); });
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBe("broken");
  adopt(seed([future, good]));
  expect(store.saveFailed).toBe(false);
  act(() => store.renameRun(good.id, "Recovered"));
  expect(saved().runs).toEqual([future, { ...good, name: "Recovered" }]);
});

it("keeps every run when another tab stores a list this version cannot read", () => {
  const b = createNewRun("emerald", "B", []);
  seed([good, b]);
  mountStore();
  // A newer app version in another tab. Its storage event has not arrived here yet.
  const newer = JSON.stringify({ version: 2, lists: [] });
  localStorage.setItem(RUNS_STORAGE_KEY, newer);
  act(() => store.renameRun(good.id, "Here"));
  expect(saved().runs).toEqual([{ ...good, name: "Here" }, b]);
  expect(store.runs.map(run => run.name)).toEqual(["Here", "B"]);
  expect(store.saveFailed).toBe(false);
  const copies = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    .filter(key => key.startsWith(RUNS_RECOVERY_KEY_PREFIX));
  expect(copies.map(key => localStorage.getItem(key))).toEqual([newer]);
});

it("does not write over an unreadable list it could not copy, even before the storage event", () => {
  refuseRecovery();
  seed([good]);
  mountStore();
  localStorage.setItem(RUNS_STORAGE_KEY, "broken");
  act(() => store.renameRun(good.id, "Unsaved"));
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBe("broken");
  expect(store.saveFailed).toBe(true);
  act(() => { store.createRun("yellow", "Also unsaved", []); });
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBe("broken");
});

it("keeps one recovery copy of an unreadable list across reloads so older copies survive", () => {
  let now = 5000;
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
  localStorage.setItem(`${RUNS_RECOVERY_KEY_PREFIX}1000`, "older and different");
  localStorage.setItem(RUNS_STORAGE_KEY, "{broken");
  for (let reload = 0; reload < 4; reload += 1) {
    const page = createRoot(document.createElement("div"));
    act(() => page.render(<RunProvider><Probe /></RunProvider>));
    expect(store.saveFailed).toBe(false);
    act(() => page.unmount());
  }
  const copies = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    .filter(key => key.startsWith(RUNS_RECOVERY_KEY_PREFIX));
  expect(copies).toHaveLength(2);
  expect(localStorage.getItem(`${RUNS_RECOVERY_KEY_PREFIX}1000`)).toBe("older and different");
  expect(copies.map(key => localStorage.getItem(key))).toContain("{broken");
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBe("{broken");
});

it("keeps the save-failure warning when another tab's list is adopted, until a write succeeds", () => {
  let full = false;
  const write = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (full) throw new DOMException("Full", "QuotaExceededError");
    write.call(this, key, value);
  });
  seed([good]);
  mountStore();
  full = true;
  act(() => store.renameRun(good.id, "Lost edit"));
  expect(store.saveFailed).toBe(true);
  expect(saved().runs).toEqual([good]);
  full = false;
  adopt(seed([{ ...good, name: "Other tab" }]));
  expect(store.activeRun!.name).toBe("Other tab");
  expect(store.saveFailed).toBe(true);
  act(() => store.renameRun(good.id, "Saved"));
  expect(store.saveFailed).toBe(false);
  expect(saved().runs).toEqual([{ ...good, name: "Saved" }]);
});

function button(text: string) {
  const control = Array.from(document.querySelectorAll("button")).find(b => b.textContent === text);
  expect(control).toBeDefined();
  expect(control!.tabIndex).toBe(0);
  control!.focus();
  expect(document.activeElement).toBe(control);
  return control!;
}

it("shows count and names and downloads only raw entries through focusable controls", async () => {
  seed([future, good, badLock, null]);
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await act(async () => root.render(<App />));
  const notice = document.querySelector('[role="alert"]');
  expect(notice?.textContent).toContain("3 runs");
  expect(notice?.textContent).toContain("Future");
  expect(notice?.textContent).toContain("Unknown lock");
  expect(notice?.textContent).toContain("untouched");
  expect(notice?.textContent).toContain("reloading");
  act(() => button("Download JSON").click());
  expect((click.mock.instances[0] as HTMLAnchorElement).download).toMatch(/^lockelab-unreadable-runs-\d{4}-\d{2}-\d{2}\.json$/);
  expect(JSON.parse(await (url.mock.calls[0][0] as Blob).text())).toEqual([future, badLock, null]);
  act(() => button("Dismiss").click());
  expect(notice?.isConnected).toBe(false);
  expect(saved().runs).toEqual([future, good, badLock, null]);
});

it("names the exact set in confirmation and removes only those entries on acceptance", async () => {
  seed([future, good, badLock]);
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal("confirm", confirm);
  await act(async () => root.render(<App />));
  act(() => button("Remove").click());
  expect(confirm.mock.calls[0][0]).toMatch(/2 runs.*Future.*Unknown lock/s);
  expect(confirm.mock.calls[0][0]).not.toContain(good.name);
  expect(saved().runs).toEqual([future, good, badLock]);
  act(() => button("Remove").click());
  expect(saved()).toEqual({ version: 1, activeRunId: good.id, runs: [good] });
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it("keeps the notice in the keyboard focus trap when no run is readable", async () => {
  seed([future]);
  await act(async () => { root.render(<App />); await import("../components/NewRunModal"); });
  expect(button("Dismiss").closest('[role="dialog"]')?.textContent).toContain("1 run");
  // happy-dom doesn't load the Tailwind "hidden" utility on the file picker.
  document.querySelector<HTMLInputElement>('input[type="file"]')!.style.display = "none";
  button("Credits");
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
  expect(document.activeElement?.textContent).toBe("Download JSON");
});

it("surfaces the save-failure banner if the whole list cannot be backed up", async () => {
  refuseRecovery();
  localStorage.setItem(RUNS_STORAGE_KEY, "broken");
  await act(async () => { root.render(<App />); await import("../components/NewRunModal"); });
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("not being saved");
  expect(localStorage.getItem(RUNS_STORAGE_KEY)).toBe("broken");
});

it("skips re-parsing localStorage on single-tab guest edits via lastKnownDiskRawRef and falls back on external writes", () => {
  seed([good]);
  mountStore();
  const parseSpy = vi.spyOn(JSON, "parse");
  act(() => store.renameRun(good.id, "Edit 1"));
  act(() => store.renameRun(good.id, "Edit 2"));
  // Single-tab edits match lastKnownDiskRawRef and skip loadPersistedRuns() JSON.parse.
  expect(parseSpy).not.toHaveBeenCalled();
  expect(saved().runs[0].name).toBe("Edit 2");

  // External write invalidates lastKnownDiskRawRef and triggers fallback parse + mergeGuests.
  const other = { ...good, id: "other-tab-run", name: "Other Tab" };
  seed([{ ...good, name: "Edit 2" }, other]);
  parseSpy.mockClear();
  act(() => store.renameRun(good.id, "Edit 3"));
  expect(parseSpy).toHaveBeenCalledTimes(1);
  expect(saved().runs.map((r: { name: string }) => r.name)).toEqual(["Edit 3", "Other Tab"]);
});
