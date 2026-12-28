// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildOmnisearchIndex } from "../data/search";
import { loadTestBundle } from "../data/testBundle";
import { SETTINGS_STORAGE_KEY, SettingsProvider, type UiStyle } from "../state/settingsStore";
import { OmnisearchModal } from "./OmnisearchModal";

const platinumIndex = buildOmnisearchIndex(loadTestBundle("platinum"));

describe("OmnisearchModal Original vs Lab Command Palette", () => {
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

  function renderModal(uiStyle: UiStyle, isOpen = true) {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, uiStyle }));
    const onSelect = vi.fn();
    const onClose = vi.fn();
    act(() => {
      root.render(
        <SettingsProvider>
          <OmnisearchModal
            isOpen={isOpen}
            gameName="Platinum"
            omnisearchIndex={platinumIndex}
            nextBossId="leader-roark"
            onSelect={onSelect}
            onClose={onClose}
          />
        </SettingsProvider>,
      );
    });
    return { onSelect, onClose };
  }

  it("keeps Original OmnisearchModal untouched without quick-scope chips", () => {
    renderModal("original");
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('[role="group"][aria-label="Filter search category"]')).toBeNull();
    expect(dialog.textContent).toContain("Enter opens the highlighted result in a new tab.");
  });

  it("renders Lab unified .ce-floating Command Palette over .ce-scrim with real working quick-scope filters and keyboard navigation", () => {
    const { onSelect, onClose } = renderModal("lab");

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.className).toContain("ce-scrim");
    expect(dialog.querySelector(".ce-floating")).not.toBeNull();

    // Zero rounded-full text pills inside the Command Palette
    for (const el of Array.from(dialog.querySelectorAll("button, span, kbd"))) {
      if ((el.textContent || "").trim().length > 0) {
        expect(el.className).not.toContain("rounded-full");
      }
    }

    const scopeGroup = dialog.querySelector<HTMLElement>('[role="group"][aria-label="Filter search category"]')!;
    expect(scopeGroup).not.toBeNull();
    const scopeButtons = Array.from(scopeGroup.querySelectorAll("button"));
    expect(scopeButtons.map((b) => b.textContent?.trim())).toEqual([
      "All",
      "Pokémon",
      "Trainers",
      "Routes",
      "Moves",
    ]);
    expect(scopeButtons[0].getAttribute("aria-pressed")).toBe("true");

    // Clicking "Moves" with empty query genuinely filters to Moves (not hardcoded query text!)
    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    expect(input.className).toContain("ce-input");
    const movesBtn = scopeButtons.find((b) => b.textContent?.trim() === "Moves")!;
    act(() => {
      movesBtn.click();
    });
    expect(input.value).toBe("");
    expect(movesBtn.getAttribute("aria-pressed")).toBe("true");
    const groupHeadingsAfterMoves = Array.from(
      dialog.querySelectorAll('[role="group"] > [role="presentation"]'),
    ).map((el) => el.textContent?.trim());
    expect(groupHeadingsAfterMoves).toEqual(["Moves"]);

    // Typing "rock" while scoped to Moves returns only move matches
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, "rock");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const options = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    expect(options.length).toBeGreaterThan(0);
    expect(
      Array.from(dialog.querySelectorAll('[role="group"] > [role="presentation"]')).map((el) =>
        el.textContent?.trim(),
      ),
    ).toEqual(["Moves"]);

    // Keyboard navigation: ArrowDown moves active option from 0 to 1, Enter selects option 1
    expect(options[0].getAttribute("aria-selected")).toBe("true");
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(options[1].getAttribute("aria-selected")).toBe("true");

    const secondTitle = options[1].querySelector("span > span")?.textContent?.trim();
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toBe("move");
    expect(onSelect.mock.calls[0][2]).toBe(secondTitle);

    // Escape closes modal
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledWith("escape");
  });
});
