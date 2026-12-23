export type WhatsNewBadge = "new" | "improved" | "mobile" | "beta";

export type WhatsNewActionId =
  | "open-editor"
  | "open-calc"
  | "open-settings"
  | "open-search";

export interface WhatsNewAction {
  id: WhatsNewActionId;
  label: string;
}

export interface WhatsNewHighlight {
  id: string;
  badge: WhatsNewBadge;
  title: string;
  shortTitle: string;
  summary: string;
  mobileSummary?: string;
  action?: WhatsNewAction;
}

export interface WhatsNewRelease {
  version: string;
  date: string;
  subtitle: string;
  highlights: readonly WhatsNewHighlight[];
  fixes: readonly string[];
}

export const WHATS_NEW_SEEN_STORAGE_KEY = "lockelab:whats-new-seen:v1";

/**
 * Release notes ordered newest-first.
 * Bump `WHATS_NEW_RELEASES[0].version` whenever you ship an update that should
 * present the "What's New in LockeLab" dialog to returning users.
 */
export const WHATS_NEW_RELEASES: readonly WhatsNewRelease[] = [
  {
    version: "0.11.0",
    date: "Dec 2026",
    subtitle: "Unified Roster stat breakdowns, live Calc auto-sync, and faster navigation between Pokédex, Roster, and Calc.",
    highlights: [
      {
        id: "roster-stat-matrix",
        badge: "new",
        title: "Unified Roster Stat Matrix",
        shortTitle: "Roster Stat Matrix",
        summary:
          "View Base stats, IVs, EVs, and calculated actual stats side-by-side in the Pokémon Inspector, with move tooltips and one-click Calc jump straight to that Pokémon.",
        mobileSummary:
          "See Base stats, IVs, EVs, and actual stats together in the Inspector, plus one-tap Calc jump.",
      },
      {
        id: "calc-auto-sync-unified-picker",
        badge: "improved",
        title: "Auto-Synced Calc & Unified Team Picker",
        shortTitle: "Calc Auto-Sync",
        summary:
          "Your Damage Calc and Save Editor now stay automatically in sync as emulator saves update, and Party & Box share one scrollable selector with unified search.",
        mobileSummary:
          "Calc and Save Editor stay auto-synced with your save, with one unified Party & Box picker.",
        action: { id: "open-calc", label: "Open Calc" },
      },
      {
        id: "pokedex-roster-navigation",
        badge: "improved",
        title: "Faster Pokédex-to-Roster Navigation",
        shortTitle: "Pokédex & Roster",
        summary:
          "Jump straight from any Pokédex page or Encounter modal into your caught Pokémon in the Roster, and see pre-evolution catch locations with clickable \"via\" badges.",
        mobileSummary:
          "Jump from Pokédex or Encounter modals straight to your Roster, with pre-evolution catch spots.",
        action: { id: "open-search", label: "Open Search" },
      },
      {
        id: "ui-polish-set-editor",
        badge: "improved",
        title: "Refined UI & Collapsible Set Editor",
        shortTitle: "Cleaner UI",
        summary:
          "Unified buttons and badges to crisp rectangular blocks across the app, made Stats/IVs/EVs collapsible in the Set Editor, and added hover tooltips on the Ability selector.",
        mobileSummary:
          "Crisp rectangular buttons and badges app-wide, collapsible Set Editor stats, and ability tooltips.",
      },
    ],
    fixes: [
      "Fixed ROM hack time-of-day encounter probabilities (e.g., Renegade Platinum & Radical Red) highlighting every row as boosted instead of comparing against each game's own baseline",
      "Improved save import encounter reconciliation using evolution-tree location pools, fixing Gen 3 Littleroot Town / starter double-counting and legacy fallback entries",
      "Preserved custom Damage Calc drafts for unchanged Pokémon and Save Editor selections during live save auto-sync",
    ],
  },
  {
    version: "0.10.0",
    date: "Dec 2026",
    subtitle: "Full Pokémon Run & Bun save import, accurate level caps, and in-app release notes.",
    highlights: [
      {
        id: "run-and-bun-save-import",
        badge: "improved",
        title: "Pokémon Run & Bun Save Import",
        shortTitle: "Run & Bun Saves",
        summary:
          "Auto-detects Run & Bun saves and imports Gen 4–8 species, regional forms, shifted IVs, Hidden Abilities, minted natures, moves, and items—while keeping the Save Editor safely read-only.",
        mobileSummary:
          "Auto-detects Run & Bun saves with full species, forms, IVs, Hidden Abilities, and minted natures.",
        action: { id: "open-editor", label: "Open Save Editor" },
      },
      {
        id: "run-and-bun-level-caps",
        badge: "improved",
        title: "Run & Bun In-Game Level Caps & Trainers",
        shortTitle: "Run & Bun Caps",
        summary:
          "Boss milestones now follow Run & Bun's self-imposed in-game level caps, and missing optional and default-moveset trainers have been added for complete route prep.",
        mobileSummary:
          "Boss caps now match Run & Bun's in-game level caps, with the full trainer roster added.",
        action: { id: "open-calc", label: "Open Calc" },
      },
      {
        id: "whats-new-modal",
        badge: "new",
        title: "What's New Release Notes",
        shortTitle: "What's New",
        summary:
          "Review highlights and bug fixes right after LockeLab updates, or reopen the release notes anytime from Settings.",
        mobileSummary:
          "See highlights and fixes after each update, or reopen release notes anytime in Settings.",
        action: { id: "open-settings", label: "Open Settings" },
      },
    ],
    fixes: [
      "Fixed Run & Bun saves misidentifying as Ruby/Sapphire with unreadable slots or dropping Pokémon with high Sp. Def IVs as Eggs",
      "Added missing Emerald and Run & Bun Hoenn met-location mappings for accurate encounter reconciliation",
    ],
  },
  {
    version: "0.9.1",
    date: "Dec 2026",
    subtitle: "Smarter boss prep, safer save editing, and faster one-handed mobile play.",
    highlights: [
      {
        id: "save-patch-preview",
        badge: "new",
        title: "Verified Save Patch Preview",
        shortTitle: "Save Patch Preview",
        summary:
          "Inspect exact party, box, bag, and badge changes before writing back to your linked emulator save.",
        mobileSummary:
          "Review exact party, box, and bag diffs before writing changes back to your save.",
        action: { id: "open-editor", label: "Open Save Editor" },
      },
      {
        id: "trainer-gauntlet-calc",
        badge: "improved",
        title: "Route & League Trainer Queues",
        shortTitle: "Trainer Queues",
        summary:
          "Launch a route's trainers or the Elite Four gauntlet straight into the Damage Calc and step through opponents without leaving.",
        mobileSummary:
          "Step through an entire route or Elite Four gauntlet right inside the Damage Calc.",
        action: { id: "open-calc", label: "Open Calc" },
      },
      {
        id: "mobile-swipe-deck",
        badge: "mobile",
        title: "Swipeable Workspace Deck",
        shortTitle: "Swipe Workspace",
        summary:
          "Swipe between Encounters, Bosses, Roster, and Calc on mobile, or jump across tabs from the bottom Omni-Pill dock.",
        mobileSummary:
          "Swipe between Encounters, Bosses, Roster, and Calc or jump from the bottom dock.",
      },
      {
        id: "omnisearch-polish",
        badge: "improved",
        title: "Faster Game-Specific Omnisearch",
        shortTitle: "Instant Omnisearch",
        summary:
          "Search every Pokémon, trainer, route, move, ability, and item in your active game with instant keyboard navigation.",
        mobileSummary:
          "Instantly look up Pokémon, trainers, routes, moves, and items for your active game.",
        action: { id: "open-search", label: "Open Search" },
      },
    ],
    fixes: [
      "Improved Gen 1–7 save checksum verification and read-only safety checks for custom ROM hacks",
      "Dupe and New encounter badges now stay in sync immediately after evolving caught Pokémon",
      "Refined bottom-sheet swipe-to-dismiss and iOS safe-area spacing across mobile overlays",
      "Improved PWA update reliability when returning to a backgrounded mobile session",
    ],
  },
];

export const LATEST_WHATS_NEW: WhatsNewRelease = WHATS_NEW_RELEASES[0]!;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    return typeof globalThis !== "undefined" && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function getLastSeenWhatsNewVersion(storage?: StorageLike | null): string | null {
  try {
    const target = resolveStorage(storage);
    const value = target?.getItem(WHATS_NEW_SEEN_STORAGE_KEY)?.trim() ?? "";
    return value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

export function markWhatsNewSeen(
  version: string = LATEST_WHATS_NEW.version,
  storage?: StorageLike | null,
): void {
  try {
    resolveStorage(storage)?.setItem(WHATS_NEW_SEEN_STORAGE_KEY, version);
  } catch {
    /* ignore private mode / quota errors */
  }
}

export interface AutoShowWhatsNewOptions {
  /** Whether the user already has at least one run (i.e., returning user, not first-run onboarding). */
  hasExistingRuns: boolean;
  latestVersion?: string;
  storage?: StorageLike | null;
}

/**
 * Returns true when a returning user hasn't yet seen the current release notes.
 * Brand-new users with no runs are not interrupted during first-run setup.
 */
export function shouldAutoShowWhatsNew({
  hasExistingRuns,
  latestVersion = LATEST_WHATS_NEW.version,
  storage,
}: AutoShowWhatsNewOptions): boolean {
  if (!hasExistingRuns) return false;
  return getLastSeenWhatsNewVersion(storage) !== latestVersion;
}
