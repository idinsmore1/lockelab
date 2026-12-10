import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { consumeSuppressedOverlayPop, suppressTabPop } from "./useOverlayHistory";

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("overlay history pop suppression", () => {
  const g = globalThis as unknown as { window?: unknown };
  let hadWindow = false;
  let target: EventTarget;

  beforeEach(() => {
    hadWindow = "window" in g;
    target = new EventTarget();
    g.window = Object.assign(target, { setTimeout: globalThis.setTimeout.bind(globalThis) });
  });

  afterEach(() => {
    consumeSuppressedOverlayPop();
    if (!hadWindow) delete g.window;
  });

  it("is consumable during the current popstate dispatch", () => {
    suppressTabPop(false);
    expect(consumeSuppressedOverlayPop()).toBe(true);
    expect(consumeSuppressedOverlayPop()).toBe(false);
  });

  it("clears itself after the dispatch when no tab listener consumed it", async () => {
    suppressTabPop(false);
    await tick();
    expect(consumeSuppressedOverlayPop()).toBe(false);
  });

  it("stays armed until the popstate triggered by history.back() is dispatched, then clears", async () => {
    let seenByLaterListener: boolean | null = null;
    suppressTabPop(true);
    await tick();
    // history.back() has not produced its popstate yet: flag must survive.
    target.addEventListener("popstate", () => { seenByLaterListener = consumeSuppressedOverlayPop(); }, { once: true });
    target.dispatchEvent(new Event("popstate"));
    expect(seenByLaterListener).toBe(true);

    suppressTabPop(true);
    target.dispatchEvent(new Event("popstate")); // nobody consumes (no TabProvider mounted)
    await tick();
    expect(consumeSuppressedOverlayPop()).toBe(false);
  });
});
