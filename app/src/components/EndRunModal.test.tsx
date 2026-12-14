// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EndRunModal } from "./EndRunModal";
import { buildDerivedDexIndex } from "../data/dex";
import { MINI_BUNDLE } from "../data/fixtures/miniBundle";
import { createNewRun } from "../state/runStore";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

function mount(element: React.ReactElement): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
  return container;
}

function findButton(text: RegExp): HTMLButtonElement {
  const buttons = Array.from(document.body.querySelectorAll("button"));
  const match = buttons.find((b) => text.test(b.textContent ?? ""));
  if (!match) throw new Error(`Button matching ${text} not found`);
  return match;
}

describe("EndRunModal", () => {
  const dexIndex = buildDerivedDexIndex(MINI_BUNDLE);

  function makeRun() {
    const run = createNewRun(MINI_BUNDLE.meta.id, "Kanto, run 1", ["level-caps", "set-mode"], 1);
    run.encounters.starter = {
      locationId: "starter",
      outcome: "caught",
      pokemonSlug: "charmander",
      nickname: "Zuko",
      level: 42,
      status: "party",
      deathNote: "",
      caughtAt: "2026-12-01T10:00:00.000Z",
    };
    return run;
  }

  it("pre-fills whiteout details, supports instant export, and submits End & Start Attempt #2", async () => {
    const onExportDraft = vi.fn();
    const onConfirmEnd = vi.fn();
    const onClose = vi.fn();

    mount(
      <EndRunModal
        bundle={MINI_BUNDLE}
        dexIndex={dexIndex}
        run={makeRun()}
        initialOutcome="whiteout"
        initialTrainerId="elite-four-lance"
        linkedSaveFileName="kanto.sav"
        onExportDraft={onExportDraft}
        onConfirmEnd={onConfirmEnd}
        onClose={onClose}
      />,
    );

    expect(document.body.textContent).toContain("Kanto, run 1");
    expect(document.body.textContent).toContain("Stop watching local save file");

    // Instant export button in modal footer
    act(() => findButton(/Export Run \(\.json\)/i).click());
    expect(onExportDraft).toHaveBeenCalledTimes(1);
    expect(onExportDraft.mock.calls[0][0]).toMatchObject({
      outcome: "whiteout",
      causeType: "trainer",
      trainerId: "elite-four-lance",
    });

    // End & Start Attempt #2
    await act(async () => {
      findButton(/End & Start Attempt #2/i).click();
    });
    expect(onConfirmEnd).toHaveBeenCalledTimes(1);
    const [record, attempt, cleanupOpts, nextAction] = onConfirmEnd.mock.calls[0];
    expect(record.outcome).toBe("whiteout");
    expect(record.team[0].faintedInFinalBattle).toBe(true);
    expect(attempt).toBe(1);
    expect(cleanupOpts.unlinkLocalSave).toBe(true);
    expect(nextAction).toBe("next-attempt");
  });

  it("switches to Abandoned outcome cleanly and marks party survived by default", async () => {
    const onConfirmEnd = vi.fn();

    mount(
      <EndRunModal
        bundle={MINI_BUNDLE}
        dexIndex={dexIndex}
        run={makeRun()}
        onExportDraft={vi.fn()}
        onConfirmEnd={onConfirmEnd}
        onClose={vi.fn()}
      />,
    );

    act(() => findButton(/Abandoned \/ Retired/i).click());
    act(() => findButton(/Restarting fresh seed/i).click());
    await act(async () => {
      findButton(/End Run & View Summary/i).click();
    });

    expect(onConfirmEnd).toHaveBeenCalledTimes(1);
    const [record, , , nextAction] = onConfirmEnd.mock.calls[0];
    expect(record.outcome).toBe("abandoned");
    expect(record.causeType).toBe("abandoned");
    expect(record.reason).toBe("Restarting fresh seed");
    expect(record.team[0].faintedInFinalBattle).toBe(false);
    expect(nextAction).toBe("summary");
  });
});
