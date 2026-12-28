// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getLastSeenWhatsNewVersion,
  LATEST_WHATS_NEW,
  markWhatsNewSeen,
  shouldAutoShowWhatsNew,
  WHATS_NEW_SEEN_STORAGE_KEY,
  type WhatsNewRelease,
} from "../data/whatsNew";
import { WhatsNewModal } from "./WhatsNewModal";

function createMemoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

const SAMPLE_RELEASE: WhatsNewRelease = {
  version: "0.10.0",
  date: "Dec 2026",
  subtitle: "Faster prep and safer saves.",
  highlights: [
    {
      id: "save-preview",
      badge: "new",
      title: "Verified Save Patch Preview",
      shortTitle: "Save Patch Preview",
      summary: "Review diffs before writing back.",
      mobileSummary: "Review diffs on mobile.",
      action: { id: "open-editor", label: "Open Save Editor" },
    },
    {
      id: "calc-queue",
      badge: "improved",
      title: "Route & League Trainer Queues",
      shortTitle: "Trainer Queues",
      summary: "Step through opponents in the calc.",
      action: { id: "open-calc", label: "Open Calc" },
    },
  ],
  fixes: [
    "Fixed Gen 4 save checksum check",
    "Fixed mobile sheet safe-area spacing",
  ],
};

describe("whatsNew storage helpers", () => {
  it("does not auto-show for brand-new users with no runs", () => {
    const storage = createMemoryStorage();
    expect(
      shouldAutoShowWhatsNew({
        hasExistingRuns: false,
        latestVersion: "0.9.1",
        storage,
      }),
    ).toBe(false);
  });

  it("auto-shows for returning users when version is unseen or updated", () => {
    const storage = createMemoryStorage();
    expect(
      shouldAutoShowWhatsNew({
        hasExistingRuns: true,
        latestVersion: "0.9.1",
        storage,
      }),
    ).toBe(true);

    markWhatsNewSeen("0.9.1", storage);
    expect(getLastSeenWhatsNewVersion(storage)).toBe("0.9.1");
    expect(storage.getItem(WHATS_NEW_SEEN_STORAGE_KEY)).toBe("0.9.1");
    expect(
      shouldAutoShowWhatsNew({
        hasExistingRuns: true,
        latestVersion: "0.9.1",
        storage,
      }),
    ).toBe(false);

    // Next release triggers the popup again
    expect(
      shouldAutoShowWhatsNew({
        hasExistingRuns: true,
        latestVersion: "0.10.0",
        storage,
      }),
    ).toBe(true);
  });

  it("fails safely when storage throws (e.g. private browsing)", () => {
    const brokenStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(getLastSeenWhatsNewVersion(brokenStorage)).toBeNull();
    expect(() => markWhatsNewSeen("0.9.1", brokenStorage)).not.toThrow();
  });

  it("exports a valid latest release entry announcing the opt-in Lab UI Style Beta", () => {
    expect(LATEST_WHATS_NEW.version.length).toBeGreaterThan(0);
    expect(LATEST_WHATS_NEW.highlights.length).toBeGreaterThan(0);
    const labHighlight = LATEST_WHATS_NEW.highlights.find(
      (h) => h.id === "lab-ui-style-beta",
    );
    expect(labHighlight).toBeDefined();
    expect(labHighlight?.badge).toBe("beta");
    expect(labHighlight?.action?.id).toBe("open-settings");
    expect(labHighlight?.summary).toContain("Original");
  });
});

describe("WhatsNewModal", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders release version, highlights, and dismisses via Continue to Run", () => {
    const onClose = vi.fn();
    act(() => {
      root.render(
        <WhatsNewModal isOpen release={SAMPLE_RELEASE} onClose={onClose} />,
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("What’s New in LockeLab");
    expect(dialog?.textContent).toContain("v0.10.0");
    expect(dialog?.textContent).toContain("Verified Save Patch Preview");
    expect(dialog?.textContent).toContain("Route & League Trainer Queues");
    expect(dialog?.querySelector("kbd")).toBeNull();

    const continueBtn = Array.from(document.body.querySelectorAll("button")).find(
      (btn) => btn.textContent?.includes("Continue to Run"),
    );
    expect(continueBtn).toBeDefined();
    act(() => {
      continueBtn!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("toggles the bug fixes accordion and mobile highlight rows", () => {
    act(() => {
      root.render(
        <WhatsNewModal isOpen release={SAMPLE_RELEASE} onClose={() => {}} />,
      );
    });

    // Bug fixes start collapsed
    expect(document.body.textContent).not.toContain("Fixed Gen 4 save checksum check");
    const fixesBtn = Array.from(document.body.querySelectorAll("button")).find(
      (btn) => btn.textContent?.includes("Bug fixes"),
    );
    expect(fixesBtn).toBeDefined();
    expect(fixesBtn?.getAttribute("aria-expanded")).toBe("false");

    act(() => {
      fixesBtn!.click();
    });
    expect(fixesBtn?.getAttribute("aria-expanded")).toBe("true");
    expect(document.body.textContent).toContain("Fixed Gen 4 save checksum check");

    // Mobile accordion: first row starts expanded, second row expands on click
    const secondMobileRow = Array.from(document.body.querySelectorAll("button")).find(
      (btn) => btn.textContent?.includes("Trainer Queues") && btn.hasAttribute("aria-expanded"),
    );
    expect(secondMobileRow).toBeDefined();
    expect(secondMobileRow?.getAttribute("aria-expanded")).toBe("false");

    act(() => {
      secondMobileRow!.click();
    });
    expect(secondMobileRow?.getAttribute("aria-expanded")).toBe("true");
  });

  it("closes the modal and invokes onAction when clicking a Try button", () => {
    const onClose = vi.fn();
    const onAction = vi.fn();
    act(() => {
      root.render(
        <WhatsNewModal
          isOpen
          release={SAMPLE_RELEASE}
          onClose={onClose}
          onAction={onAction}
        />,
      );
    });

    const tryBtn = Array.from(document.body.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Try",
    );
    expect(tryBtn).toBeDefined();
    act(() => {
      tryBtn!.click();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith("open-editor");
  });
});
