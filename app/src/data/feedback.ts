import { encodeTabHash } from "../state/tabStore";
import type { TabDescriptor, TabKind } from "../types/run";

export const GITHUB_REPO_URL = "https://github.com/idinsmore1/lockelab";
export const GITHUB_ISSUES_NEW_URL = `${GITHUB_REPO_URL}/issues/new`;
export const KOFI_URL = "https://ko-fi.com/idinsmore1";
export const DEFAULT_FEEDBACK_FORM_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSe2F-C_0oGbU-teo2Fd8kfe2Kdz_maXW6cuj2vufyo2cJ2zKg/viewform";

export interface FeedbackFormConfig {
  formUrl: string;
  titleEntryId?: string;
  contextEntryId?: string;
}

export const DEFAULT_FEEDBACK_FORM_CONFIG: FeedbackFormConfig = {
  formUrl: (import.meta.env.VITE_FEEDBACK_FORM_URL as string | undefined)?.trim() || DEFAULT_FEEDBACK_FORM_URL,
  // The reporter writes the Summary. Only App Context is prefilled.
  contextEntryId: (import.meta.env.VITE_FEEDBACK_FORM_CONTEXT_ENTRY as string | undefined)?.trim() || "entry.1629817642",
};

export interface FeedbackContext {
  gameId: string;
  gameName: string;
  workspaceMode: "tracker" | "calc" | "editor";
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
  run: "Encounters", bosses: "Bosses", roster: "Roster", hallOfFame: "Hall of Fame", new: "New tab",
  pokemon: "Pokémon", location: "Location", trainer: "Trainer",
  move: "Move", type: "Type", item: "Item", ability: "Ability",
};

function buildFeedbackParts(ctx: FeedbackContext) {
  const modeLabel =
    ctx.workspaceMode === "calc"
      ? "Damage Calculator"
      : ctx.workspaceMode === "editor"
        ? "Save Editor"
        : "Run Tracker";
  const tabKindLabel = TAB_KIND_LABELS[ctx.activeTab.kind];
  const isRun = ctx.activeTab.kind === "run";
  const titleContext =
    ctx.workspaceMode === "calc"
      ? "Damage Calc"
      : ctx.workspaceMode === "editor"
        ? "Save Editor"
        : isRun
          ? ctx.gameName
          : ctx.activeTab.label;
  const title = `${titleContext}: `;

  // The tab store syncs history after render, so location.hash can still belong to the previous run.
  const resolvedUrl = ctx.url ?? (typeof window !== "undefined"
    ? new URL(encodeTabHash(ctx.gameId, ctx.activeTab), window.location.href).href
    : undefined);
  const resolvedViewport =
    ctx.viewport ?? (typeof window !== "undefined" ? `${window.innerWidth}×${window.innerHeight}` : undefined);
  const resolvedUserAgent = ctx.userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : undefined);

  const pairs: Array<[string, string]> = [
    ["Game", `${ctx.gameName} (${ctx.gameId})`],
    ["Mode", modeLabel],
    ["Active Tab", isRun ? "Encounters" : `${tabKindLabel} — ${ctx.activeTab.label} (${ctx.activeTab.kind}/${ctx.activeTab.slug})`],
    ["Run Progress", `${ctx.badgesEarned}/${ctx.totalBadges} badges · ${ctx.partyCount} in party · ${ctx.caughtCount} caught`],
  ];
  if (resolvedUrl) pairs.push(["URL", resolvedUrl]);
  if (resolvedViewport) pairs.push(["Viewport", resolvedViewport]);
  if (resolvedUserAgent) pairs.push(["User Agent", resolvedUserAgent]);

  const mdPairs: Array<[string, string]> = [
    ["Game", `${ctx.gameName} (\`${ctx.gameId}\`)`],
    ["Mode", modeLabel],
    ["Active Tab", isRun ? "Encounters" : `${tabKindLabel} — ${ctx.activeTab.label} (\`${ctx.activeTab.kind}/${ctx.activeTab.slug}\`)`],
    pairs[3],
    ...(resolvedUrl ? [["URL", `\`${resolvedUrl}\``] as [string, string]] : []),
    ...(resolvedViewport ? [["Viewport", resolvedViewport] as [string, string]] : []),
    ...(resolvedUserAgent ? [["User Agent", `\`${resolvedUserAgent}\``] as [string, string]] : []),
  ];

  return {
    title,
    contextLines: mdPairs.map(([k, v]) => `- **${k}**: ${v}`),
    plainContext: pairs.map(([k, v]) => `${k}: ${v}`).join("\n"),
  };
}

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
  return `${GITHUB_ISSUES_NEW_URL}?${new URLSearchParams({ labels: "feedback", title, body }).toString()}`;
}

export function buildFeedbackFormUrl(ctx: FeedbackContext, config: FeedbackFormConfig): string {
  const { title, plainContext } = buildFeedbackParts(ctx);
  const params = new URLSearchParams();
  if (config.titleEntryId || config.contextEntryId) params.set("usp", "pp_url");
  if (config.titleEntryId) params.set(config.titleEntryId, title);
  if (config.contextEntryId) params.set(config.contextEntryId, plainContext);
  const query = params.toString();
  if (!query) return config.formUrl;
  return `${config.formUrl}${config.formUrl.includes("?") ? "&" : "?"}${query}`;
}

export function buildFeedbackUrl(
  ctx: FeedbackContext,
  config: FeedbackFormConfig = DEFAULT_FEEDBACK_FORM_CONFIG,
): string {
  return config.formUrl.trim() ? buildFeedbackFormUrl(ctx, config) : buildFeedbackIssueUrl(ctx);
}
