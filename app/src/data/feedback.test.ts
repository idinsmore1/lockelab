import { describe, expect, it } from "vitest";
import { buildFeedbackIssueUrl, GITHUB_ISSUES_NEW_URL } from "./feedback";
import { RUN_TAB } from "../types/run";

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
      url: "https://catchem.example.dev/#/platinum/pokemon/blissey",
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
    expect(body).toContain("https://catchem.example.dev/#/platinum/pokemon/blissey");
    expect(body).toContain("1440×900");
    expect(body).toContain("TestBrowser/1.0");
  });

  it("uses Damage Calc in the title when in calc mode", () => {
    const url = buildFeedbackIssueUrl({
      gameId: "platinum",
      gameName: "Pokémon Platinum",
      workspaceMode: "calc",
      activeTab: RUN_TAB,
      badgesEarned: 0,
      totalBadges: 8,
      partyCount: 1,
      caughtCount: 1,
    });

    const parsed = new URL(url);
    expect(parsed.searchParams.get("title")).toBe("[Beta] Damage Calc: ");
    expect(parsed.searchParams.get("body")).toContain("**Mode**: Damage Calculator");
  });
});
