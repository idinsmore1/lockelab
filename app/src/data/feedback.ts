import type { TabDescriptor, TabKind } from "../types/run";

export const GITHUB_REPO_URL = "https://github.com/idinsmore1/catchem";

export const GITHUB_ISSUES_NEW_URL = `${GITHUB_REPO_URL}/issues/new`;

export interface FeedbackContext {
  gameId: string;
  gameName: string;
  workspaceMode: "tracker" | "calc";
  activeTab: TabDescriptor;
  badgesEarned: number;
  totalBadges: number;
  partyCount: number;
  caughtCount: number;
  url?: string;
  viewport?: string;
  userAgent?: string;
}

const TAB_KIND_LABELS: Record<TabKind, string> = {
  run: "Run",
  roster: "Roster",
  new: "New tab",
  pokemon: "Pokémon",
  location: "Location",
  trainer: "Trainer",
  move: "Move",
  type: "Type",
  item: "Item",
  ability: "Ability",
};

/**
 * Build a pre-filled GitHub New Issue URL containing structured beta-testing
 * context (active game, mode, tab, URL, run progress, viewport, and user agent).
 */
export function buildFeedbackIssueUrl(ctx: FeedbackContext): string {
  const modeLabel =
    ctx.workspaceMode === "calc" ? "Damage Calculator" : "Run Tracker";
  const tabKindLabel = TAB_KIND_LABELS[ctx.activeTab.kind];
  const tabSummary =
    ctx.activeTab.kind === "run"
      ? "Run"
      : `${tabKindLabel} — ${ctx.activeTab.label} (\`${ctx.activeTab.kind}/${ctx.activeTab.slug}\`)`;

  const titleContext =
    ctx.workspaceMode === "calc"
      ? "Damage Calc"
      : ctx.activeTab.kind === "run"
        ? ctx.gameName
        : ctx.activeTab.label;

  const title = `[Beta] ${titleContext}: `;

  const resolvedUrl =
    ctx.url ??
    (typeof window !== "undefined" ? window.location.href : undefined);
  const resolvedViewport =
    ctx.viewport ??
    (typeof window !== "undefined"
      ? `${window.innerWidth}×${window.innerHeight}`
      : undefined);
  const resolvedUserAgent =
    ctx.userAgent ??
    (typeof navigator !== "undefined" ? navigator.userAgent : undefined);

  const contextLines: string[] = [
    `- **Game**: ${ctx.gameName} (\`${ctx.gameId}\`)`,
    `- **Mode**: ${modeLabel}`,
    `- **Active Tab**: ${tabSummary}`,
    `- **Run Progress**: ${ctx.badgesEarned}/${ctx.totalBadges} badges · ${ctx.partyCount} in party · ${ctx.caughtCount} caught`,
  ];

  if (resolvedUrl) {
    contextLines.push(`- **URL**: \`${resolvedUrl}\``);
  }
  if (resolvedViewport) {
    contextLines.push(`- **Viewport**: ${resolvedViewport}`);
  }
  if (resolvedUserAgent) {
    contextLines.push(`- **User Agent**: \`${resolvedUserAgent}\``);
  }

  const body = [
    "### What happened or what would you like to see?",
    "<!-- Describe the bug, data issue, or suggestion here -->",
    "",
    "",
    "### Steps to reproduce (if a bug)",
    "1. ",
    "2. ",
    "",
    "---",
    "<details>",
    "<summary>App Context (auto-filled)</summary>",
    "",
    ...contextLines,
    "",
    "</details>",
  ].join("\n");

  const params = new URLSearchParams({
    labels: "beta-feedback",
    title,
    body,
  });

  return `${GITHUB_ISSUES_NEW_URL}?${params.toString()}`;
}
