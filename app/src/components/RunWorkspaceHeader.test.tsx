// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDerivedDexIndex, formatTrainerDisplayName, getActiveLevelCapInfo, getBadgesEarned, getNextBoss, getTotalBadges } from "../data/dex";
import { loadTestBundle } from "../data/testBundle";
import { createNewRun } from "../state/runStore";
import { SETTINGS_STORAGE_KEY, SettingsProvider, type UiStyle } from "../state/settingsStore";
import { RunWorkspaceHeader, type RunWorkspaceHeaderProps } from "./RunWorkspaceHeader";

const platinumBundle = loadTestBundle("platinum");
const platinumIndex = buildDerivedDexIndex(platinumBundle);

describe("RunWorkspaceHeader Original vs Lab", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("localStorage", new Storage());
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  function renderHeader(
    uiStyle: UiStyle,
    overrides: Partial<RunWorkspaceHeaderProps> = {},
    rules: string[] = ["level-caps", "dupes-clause", "species-clause"],
  ) {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
    const run = createNewRun(platinumBundle.meta.id, "Platinum Test", rules);
    const nextBoss = getNextBoss(platinumIndex, run.beatenTrainers, { bundle: platinumBundle, run });
    const levelCapInfo = getActiveLevelCapInfo(platinumBundle, platinumIndex, run);
    const props: RunWorkspaceHeaderProps = {
      tabKind: "run",
      gameMeta: platinumBundle.meta,
      dexIndex: platinumIndex,
      run,
      badgesEarned: getBadgesEarned(platinumIndex, run.beatenTrainers),
      totalBadges: getTotalBadges(platinumIndex),
      nextBoss,
      levelCapInfo,
      isCompact: false,
      onOpenNextBoss: vi.fn(),
      onUpdateRules: vi.fn(),
      ...overrides,
    };
    act(() => {
      root.render(
        <SettingsProvider>
          <RunWorkspaceHeader {...props} />
        </SettingsProvider>,
      );
    });
    return props;
  }

  it("keeps Original RunWorkspaceHeader with Cap XX badge and Next: label", () => {
    const props = renderHeader("original");
    expect(props.levelCapInfo).not.toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("Encounters");
    const nextBtn = container.querySelector<HTMLButtonElement>('button[title*="Jump to"]');
    expect(nextBtn).not.toBeNull();
    expect(nextBtn?.className).toContain("bg-white");
    expect(nextBtn?.className).not.toContain("ce-sheet");
    expect(nextBtn?.textContent).toContain("Next:");
    expect(nextBtn?.textContent).toContain(`Cap ${props.levelCapInfo!.cap}`);
    expect(container.textContent).toContain("encounters open");
  });

  it("renders Lab open-canvas header with bookmark-spine Up Next button and Lv. XX cap when level-caps enabled", () => {
    const props = renderHeader("lab");
    expect(props.levelCapInfo).not.toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("Encounters");

    const nextBtn = container.querySelector<HTMLButtonElement>('button[title*="Jump to"]')!;
    expect(nextBtn).not.toBeNull();
    expect(nextBtn.className).toContain("ce-sheet");
    expect(nextBtn.className).not.toContain("bg-white");
    expect(nextBtn.textContent).toContain("Up Next");
    expect(nextBtn.textContent).toContain(`Lv. ${props.levelCapInfo!.cap}`);
    expect(nextBtn.textContent).not.toContain("Cap ");
    const spriteImg = nextBtn.querySelector<HTMLImageElement>('img[alt*="portrait"]');
    expect(spriteImg).not.toBeNull();

    // Clicking Up Next dispatches the boss trainer id and display name
    act(() => {
      nextBtn.click();
    });
    expect(props.onOpenNextBoss).toHaveBeenCalledWith(
      props.levelCapInfo!.trainerId,
      formatTrainerDisplayName(props.levelCapInfo!.trainer),
    );
  });

  it("omits level cap text in Lab Up Next button when level-caps is disabled in run rules", () => {
    const props = renderHeader("lab", {}, ["dupes-clause"]);
    expect(props.levelCapInfo).toBeNull();
    expect(props.nextBoss).not.toBeNull();

    const nextBtn = container.querySelector<HTMLButtonElement>('button[title*="Jump to"]')!;
    expect(nextBtn).not.toBeNull();
    expect(nextBtn.textContent).toContain("Up Next");
    expect(nextBtn.textContent).toContain(formatTrainerDisplayName(props.nextBoss!.trainer));
    expect(nextBtn.textContent).not.toMatch(/Lv\.\s*\d+/);
    expect(nextBtn.textContent).not.toMatch(/Cap\s*\d+/);
  });

  it("renders Lab tabular-nums summary counts for Bosses and Roster tabs", () => {
    renderHeader("lab", { tabKind: "bosses", badgesEarned: 2, totalBadges: 8 });
    expect(container.querySelector("h1")?.textContent).toBe("Bosses");
    expect(container.textContent).toContain("2/8 badges");

    renderHeader("lab", { tabKind: "roster" });
    expect(container.querySelector("h1")?.textContent).toBe("Roster");
    expect(container.textContent).toContain("party");
    expect(container.textContent).toContain("box");
    expect(container.textContent).toContain("dead");
  });
});
