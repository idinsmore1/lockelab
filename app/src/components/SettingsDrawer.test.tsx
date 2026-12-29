// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCENTS,
  SETTINGS_STORAGE_KEY,
  SettingsProvider,
  THEME_MAP,
} from "../state/settingsStore";
import { SettingsDrawer } from "./SettingsDrawer";

describe("SettingsDrawer appearance & previews (unified UI style)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let metaThemeColor: HTMLMetaElement;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("localStorage", new Storage());
    container = document.createElement("div");
    document.body.appendChild(container);
    metaThemeColor = document.createElement("meta");
    metaThemeColor.setAttribute("name", "theme-color");
    document.head.appendChild(metaThemeColor);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    metaThemeColor.remove();
    vi.unstubAllGlobals();
  });

  it("does not show a UI Style picker, renders mode-aware theme/accent previews, and resets cleanly", () => {
    const onClose = vi.fn();
    act(() => {
      root.render(
        <SettingsProvider>
          <SettingsDrawer isOpen onClose={onClose} />
        </SettingsProvider>,
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();

    // UI Style picker has been removed
    expect(dialog.querySelector('[role="group"][aria-label="UI Style"]')).toBeNull();
    expect(document.documentElement.getAttribute("data-ui-style")).toBe("lab");

    // Theme cards show centered names without redundant tags/descriptions; Classic Slate sets light theme-color
    expect(dialog.textContent).toContain(THEME_MAP.classic.name);
    expect(dialog.textContent).not.toContain(THEME_MAP.classic.description);
    expect(dialog.textContent).not.toContain(THEME_MAP.midnight.tag);
    expect(metaThemeColor.getAttribute("content")).toBe("#f6f8fb");

    // Damage Calculator Roll Ledger setting switches between Compact Drawer and Split Distribution
    const rollLedgerGroup = dialog.querySelector('[role="group"][aria-label="Roll Ledger Layout"]');
    expect(rollLedgerGroup).not.toBeNull();
    const splitDistBtn = Array.from(rollLedgerGroup!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Split Distribution"),
    )!;
    expect(splitDistBtn.getAttribute("aria-pressed")).toBe("false");
    act(() => {
      splitDistBtn.click();
    });
    expect(splitDistBtn.getAttribute("aria-pressed")).toBe("true");

    // Accent swatches reflect mode-aware palette (light solid fill vs dark luminous accent)
    const crimsonAccent = ACCENTS.find((a) => a.id === "crimson")!;
    const getCrimsonDot = () =>
      Array.from(dialog.querySelectorAll("button"))
        .find((b) => b.textContent?.trim() === "Crimson")!
        .querySelector("span") as HTMLElement;
    expect(getCrimsonDot().style.background.toLowerCase()).toContain(
      crimsonAccent.labLightSwatch.toLowerCase(),
    );

    // Switch to a dark theme (Midnight Navy) -> Accent swatches become luminous dark-mode tokens
    const midnightBtn = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Midnight Navy"),
    )!;
    act(() => {
      midnightBtn.click();
    });
    expect(metaThemeColor.getAttribute("content")).toBe("#0d1425");
    expect(getCrimsonDot().style.background.toLowerCase()).toContain(
      crimsonAccent.labDarkSwatch.toLowerCase(),
    );

    // Switch to Silph Warm Paper, then click Reset to Default
    const warmBtn = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Silph Warm Paper"),
    )!;
    act(() => {
      warmBtn.click();
    });
    expect(metaThemeColor.getAttribute("content")).toBe("#f5efe4");

    const resetBtn = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Reset to Default"),
    )!;
    act(() => {
      resetBtn.click();
    });

    expect(document.documentElement.getAttribute("data-ui-style")).toBe("lab");
    expect(metaThemeColor.getAttribute("content")).toBe("#f6f8fb");
    const persisted = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!) as Record<string, unknown>;
    expect("uiStyle" in persisted).toBe(false);
    expect(persisted.theme).toBe("classic");
    expect(persisted.calcRollLedgerStyle).toBe("distribution");
  });
});
