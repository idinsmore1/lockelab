import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { preloadWorkspaces } from "./preloadWorkspaces";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal("window", { setTimeout, clearTimeout });
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([{saveData:true}, {effectiveType:"slow-2g"}, {effectiveType:"2g"}, {effectiveType:"3g"}, {downlink:1}])(
  "avoids speculative downloads with %o", async connection => {
    vi.stubGlobal("navigator", { onLine:true, connection });
    const load = vi.fn();
    preloadWorkspaces([load]);
    await vi.runAllTimersAsync();
    expect(load).not.toHaveBeenCalled();
  },
);

it("waits for idle and rechecks the network before loading", async () => {
  const request = vi.fn(() => 1);
  Object.assign(window, { requestIdleCallback: request });
  const load = vi.fn();
  preloadWorkspaces([load]);
  await vi.runAllTimersAsync();
  expect(load).not.toHaveBeenCalled();
  vi.stubGlobal("navigator", { onLine:false });
  const callback = vi.mocked(window.requestIdleCallback).mock.calls[0][0];
  callback({didTimeout:false, timeRemaining:() => 20});
  expect(load).not.toHaveBeenCalled();
});

it("defers hidden work, handles failed imports and falls back without idle callbacks", async () => {
  Object.assign(document, { hidden:true });
  const first = vi.fn().mockRejectedValue(new Error("offline"));
  const second = vi.fn().mockResolvedValue({});
  preloadWorkspaces([first, second]);
  await vi.runAllTimersAsync();
  expect(first).not.toHaveBeenCalled();
  Object.assign(document, { hidden:false });
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.runAllTimersAsync();
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();
});

it("does not start the second import while the first is pending or after unmount", async () => {
  let finish!: () => void;
  const first = new Promise<void>(resolve => { finish = resolve; });
  const second = vi.fn();
  const cancel = preloadWorkspaces([() => first, second]);
  await vi.runAllTimersAsync();
  expect(second).not.toHaveBeenCalled();
  cancel();
  finish();
  await vi.runAllTimersAsync();
  expect(second).not.toHaveBeenCalled();
});
