import type { TabDescriptor, TabKind } from "../types/run";

export const GITHUB_REPO_URL = "https://github.com/idinsmore1/lockelab";

export const GITHUB_ISSUES_NEW_URL = `${GITHUB_REPO_URL}/issues/new`;

export interface FeedbackFormConfig {
  /** Public Google Form `viewform` URL (e.g. `https://docs.google.com/forms/d/e/.../viewform`). */
  formUrl: string;
  /** Optional Google Form `entry.<id>` key to pre-fill the issue title / summary field. */
  titleEntryId?: string;
  /** Optional Google Form `entry.<id>` key to pre-fill the auto-captured App Context field. */
  contextEntryId?: string;
}

export const DEFAULT_FEEDBACK_FORM_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSeOatZuqyW8CJlADQTaQZpUB4S23A50nWXtJhtB1I_VWd9zOQ/viewform";

/**
 * Google Form feedback configuration.
 * Defaults to the LockeLab beta feedback Google Form; override via
 * `VITE_FEEDBACK_FORM_URL`, `VITE_FEEDBACK_FORM_TITLE_ENTRY`, and
 * `VITE_FEEDBACK_FORM_CONTEXT_ENTRY` if needed.
 */
export const DEFAULT_FEEDBACK_FORM_CONFIG: FeedbackFormConfig = {
  formUrl:
    (import.meta.env.VITE_FEEDBACK_FORM_URL as string | undefined)?.trim() ||
    DEFAULT_FEEDBACK_FORM_URL,
  titleEntryId:
    (import.meta.env.VITE_FEEDBACK_FORM_TITLE_ENTRY as string | undefined)?.trim() ||
    "entry.845717421",
  contextEntryId:
    (import.meta.env.VITE_FEEDBACK_FORM_CONTEXT_ENTRY as string | undefined)?.trim() ||
    "entry.721225993",
};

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
  hallOfFame: "Hall of Fame",
  new: "New tab",
  pokemon: "Pokémon",
  location: "Location",
  trainer: "Trainer",
  move: "Move",
  type: "Type",
  item: "Item",
  ability: "Ability",
};

function buildFeedbackParts(ctx: FeedbackContext): {
  title: string;
  contextLines: string[];
  plainContext: string;
} {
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

  const plainLines: string[] = [
    `Game: ${ctx.gameName} (${ctx.gameId})`,
    `Mode: ${modeLabel}`,
    `Active Tab: ${ctx.activeTab.kind === "run" ? "Run" : `${tabKindLabel} — ${ctx.activeTab.label} (${ctx.activeTab.kind}/${ctx.activeTab.slug})`}`,
    `Run Progress: ${ctx.badgesEarned}/${ctx.totalBadges} badges · ${ctx.partyCount} in party · ${ctx.caughtCount} caught`,
  ];

  if (resolvedUrl) {
    contextLines.push(`- **URL**: \`${resolvedUrl}\``);
    plainLines.push(`URL: ${resolvedUrl}`);
  }
  if (resolvedViewport) {
    contextLines.push(`- **Viewport**: ${resolvedViewport}`);
    plainLines.push(`Viewport: ${resolvedViewport}`);
  }
  if (resolvedUserAgent) {
    contextLines.push(`- **User Agent**: \`${resolvedUserAgent}\``);
    plainLines.push(`User Agent: ${resolvedUserAgent}`);
  }

  return { title, contextLines, plainContext: plainLines.join("\n") };
}

/**
 * Build a pre-filled GitHub New Issue URL containing structured beta-testing
 * context (active game, mode, tab, URL, run progress, viewport, and user agent).
 */
export function buildFeedbackIssueUrl(ctx: FeedbackContext): string {
  const { title, contextLines } = buildFeedbackParts(ctx);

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

/**
 * Build a pre-filled Google Form URL containing structured app context (when entry IDs
 * are configured), so users can submit issues without needing a GitHub account.
 */
export function buildFeedbackFormUrl(
  ctx: FeedbackContext,
  config: FeedbackFormConfig,
): string {
  const { title, plainContext } = buildFeedbackParts(ctx);
  const params = new URLSearchParams();
  if (config.titleEntryId || config.contextEntryId) {
    params.set("usp", "pp_url");
  }
  if (config.titleEntryId) {
    params.set(config.titleEntryId, title);
  }
  if (config.contextEntryId) {
    params.set(config.contextEntryId, plainContext);
  }
  const query = params.toString();
  if (!query) {
    return config.formUrl;
  }
  const separator = config.formUrl.includes("?") ? "&" : "?";
  return `${config.formUrl}${separator}${query}`;
}

/**
 * Resolve the primary Feedback URL: uses the configured Google Form when present,
 * otherwise falls back to a pre-filled GitHub New Issue URL.
 */
export function buildFeedbackUrl(
  ctx: FeedbackContext,
  config: FeedbackFormConfig = DEFAULT_FEEDBACK_FORM_CONFIG,
): string {
  if (config.formUrl.trim()) {
    return buildFeedbackFormUrl(ctx, config);
  }
  return buildFeedbackIssueUrl(ctx);
}
