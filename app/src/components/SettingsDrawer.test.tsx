// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCENTS,
  LAB_THEME_PREVIEWS,
  SETTINGS_STORAGE_KEY,
  SettingsProvider,
  THEME_MAP,
} from "../state/settingsStore";
import { SettingsDrawer } from "./SettingsDrawer";

describe("SettingsDrawer dual-style 2-card UI Style picker & previews", () => {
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

  it("renders the 2-card UI Style picker with rectangular Beta badge, switches styles live in place, updates mode-aware previews, and resets cleanly", () => {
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

    const styleGroup = dialog.querySelector('[role="group"][aria-label="UI Style"]');
    expect(styleGroup).not.toBeNull();
    const styleButtons = Array.from(styleGroup!.querySelectorAll("button"));
    expect(styleButtons).toHaveLength(2);

    const labCard = styleButtons.find((b) => b.textContent?.includes("Lab"))!;
    const origCard = styleButtons.find((b) => b.textContent?.includes("Original"))!;
    expect(labCard).toBeDefined();
    expect(origCard).toBeDefined();
    expect(origCard.getAttribute("aria-pressed")).toBe("true");
    expect(labCard.getAttribute("aria-pressed")).toBe("false");

    // GLOSSARY.md compliance: Original card copy avoids calling Original "Classic"
    expect(origCard.textContent).not.toContain("Classic");

    // Lab card carries a rectangular Beta badge (never rounded-full)
    const betaBadge = Array.from(labCard.querySelectorAll("span")).find(
      (s) => s.textContent?.trim() === "Beta",
    );
    expect(betaBadge).toBeDefined();
    expect(betaBadge!.className).toContain("rounded-md");
    expect(betaBadge!.className).not.toContain("rounded-full");

    // Original shows Classic Slate's dark navy header description & swatch
    expect(dialog.textContent).toContain(THEME_MAP.classic.description);
    expect(metaThemeColor.getAttribute("content")).toBe("#161e2e");

    // Switch live in place to Lab (drawer stays open, no reload)
    act(() => {
      labCard.click();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.documentElement.getAttribute("data-ui-style")).toBe("lab");
    expect(labCard.getAttribute("aria-pressed")).toBe("true");
    expect(origCard.getAttribute("aria-pressed")).toBe("false");
    expect(metaThemeColor.getAttribute("content")).toBe("#f6f8fb");

    // Light-theme description and swatches reflect Lab unified tonal light chrome
    expect(dialog.textContent).toContain(LAB_THEME_PREVIEWS.classic.description);
    expect(dialog.textContent).not.toContain(THEME_MAP.classic.description);

    // Accent swatches reflect mode-aware Lab palette (light solid fill vs dark luminous accent)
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

    // Reset clears uiStyle back to unset alongside Color Theme, Accent, and Density
    expect(document.documentElement.getAttribute("data-ui-style")).toBe("original");
    expect(origCard.getAttribute("aria-pressed")).toBe("true");
    expect(labCard.getAttribute("aria-pressed")).toBe("false");
    expect(metaThemeColor.getAttribute("content")).toBe("#161e2e");
    const persisted = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!) as Record<string, unknown>;
    expect("uiStyle" in persisted).toBe(false);
    expect(persisted.theme).toBe("classic");
  });
});
