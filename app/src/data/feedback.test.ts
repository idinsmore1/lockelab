import { describe, expect, it, vi } from "vitest";
import {
  buildFeedbackFormUrl,
  buildFeedbackIssueUrl,
  buildFeedbackUrl,
  GITHUB_ISSUES_NEW_URL,
} from "./feedback";
import { ENCOUNTERS_TAB } from "../types/run";

describe("buildFeedbackUrl", () => {
  it("uses the new run's route before browser history has caught up", () => {
    vi.stubGlobal("window", {
      location: { href: "https://lockelab.example/app/?mode=tracker#/platinum/run" },
    });
    try {
      const url = new URL(buildFeedbackUrl({
        gameId: "red",
        gameName: "Pokémon Red",
        workspaceMode: "tracker",
        activeTab: ENCOUNTERS_TAB,
        badgesEarned: 0,
        totalBadges: 8,
        partyCount: 0,
        caughtCount: 0,
        viewport: "1280×800",
      }));
      expect(url.searchParams.get("entry.1629817642")?.split("\n")).toContain(
        "URL: https://lockelab.example/app/?mode=tracker#/red/run",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens the LockeLab form with only App Context filled, leaving Summary and Details blank", () => {
    const url = new URL(buildFeedbackUrl({
      gameId: "platinum",
      gameName: "Pokémon Platinum",
      workspaceMode: "calc",
      activeTab: ENCOUNTERS_TAB,
      badgesEarned: 2,
      totalBadges: 8,
      partyCount: 4,
      caughtCount: 7,
    }));
    expect(url.origin + url.pathname).toBe(
      "https://docs.google.com/forms/d/e/1FAIpQLSe2F-C_0oGbU-teo2Fd8kfe2Kdz_maXW6cuj2vufyo2cJ2zKg/viewform",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      usp: "pp_url",
      "entry.1629817642": expect.stringContaining("Game: Pokémon Platinum (platinum)\nMode: Damage Calculator"),
    });
  });
});

describe("buildFeedbackIssueUrl", () => {
  it("builds a GitHub new issue URL with pre-filled Pokémon tab context", () => {
    const url = buildFeedbackIssueUrl({
      gameId: "platinum",
      gameName: "Pokémon Platinum",
      workspaceMode: "tracker",
      activeTab: {
        id: "pokemon:blissey",
        kind: "pokemon",
        slug: "blissey",
        label: "Blissey",
      },
      badgesEarned: 2,
      totalBadges: 8,
      partyCount: 4,
      caughtCount: 7,
      url: "https://lockelab.example.dev/#/platinum/pokemon/blissey",
      viewport: "1440×900",
      userAgent: "TestBrowser/1.0",
    });

    expect(url.startsWith(`${GITHUB_ISSUES_NEW_URL}?`)).toBe(true);
    const parsed = new URL(url);
    expect(parsed.searchParams.get("labels")).toBe("beta-feedback");
    expect(parsed.searchParams.get("title")).toBe("[Beta] Blissey: ");

    const body = parsed.searchParams.get("body") ?? "";
    expect(body).toContain("Pokémon Platinum (`platinum`)");
    expect(body).toContain("Pokémon — Blissey (`pokemon/blissey`)");
    expect(body).toContain("2/8 badges · 4 in party · 7 caught");
    expect(body).toContain("https://lockelab.example.dev/#/platinum/pokemon/blissey");
    expect(body).toContain("1440×900");
    expect(body).toContain("TestBrowser/1.0");
  });

  it("uses Damage Calc in the title when in calc mode", () => {
    const url = buildFeedbackIssueUrl({
      gameId: "platinum",
      gameName: "Pokémon Platinum",
      workspaceMode: "calc",
      activeTab: ENCOUNTERS_TAB,
      badgesEarned: 0,
      totalBadges: 8,
      partyCount: 1,
      caughtCount: 1,
    });

    const parsed = new URL(url);
    expect(parsed.searchParams.get("title")).toBe("[Beta] Damage Calc: ");
    expect(parsed.searchParams.get("body")).toContain("**Mode**: Damage Calculator");
  });

  it("builds a pre-filled Google Form URL when configured and falls back to GitHub otherwise", () => {
    const ctx = {
      gameId: "platinum",
      gameName: "Pokémon Platinum",
      workspaceMode: "tracker" as const,
      activeTab: ENCOUNTERS_TAB,
      badgesEarned: 3,
      totalBadges: 8,
      partyCount: 6,
      caughtCount: 12,
      url: "https://lockelab.example.dev/#/platinum/run",
      viewport: "1280×800",
    };

    const formUrl = buildFeedbackFormUrl(ctx, {
      formUrl: "https://docs.google.com/forms/d/e/EXAMPLE_FORM/viewform",
      titleEntryId: "entry.111111",
      contextEntryId: "entry.222222",
    });
    const parsed = new URL(formUrl);
    expect(parsed.origin + parsed.pathname).toBe(
      "https://docs.google.com/forms/d/e/EXAMPLE_FORM/viewform",
    );
    expect(parsed.searchParams.get("usp")).toBe("pp_url");
    expect(parsed.searchParams.get("entry.111111")).toBe("[Beta] Pokémon Platinum: ");
    expect(parsed.searchParams.get("entry.222222")).toContain("Game: Pokémon Platinum (platinum)");
    expect(parsed.searchParams.get("entry.222222")).toContain("3/8 badges · 6 in party · 12 caught");

    // Plain form URL without entry IDs
    expect(
      buildFeedbackUrl(ctx, {
        formUrl: "https://docs.google.com/forms/d/e/EXAMPLE_FORM/viewform",
      }),
    ).toBe("https://docs.google.com/forms/d/e/EXAMPLE_FORM/viewform");

    // Empty formUrl falls back to GitHub Issues
    expect(buildFeedbackUrl(ctx, { formUrl: "" }).startsWith(`${GITHUB_ISSUES_NEW_URL}?`)).toBe(
      true,
    );
  });
});
