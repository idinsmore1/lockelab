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
    version: "1.3.0",
    date: "Dec 2026",
    subtitle:
      "LockeLab unifies on the Lab interface, splits routes into walkthrough-ordered trainer sections across all 32 games, and streamlines the Damage Calc, Bosses, Roster, and Save Editor.",
    highlights: [
      {
        id: "unified-lab-ui",
        badge: "improved",
        title: "Unified Lab Interface",
        shortTitle: "Unified Lab UI",
        summary:
          "Lab is now the single, default interface across LockeLab. Removing the legacy Original style keeps every view faster, cleaner, and consistent—while preserving all of your saved color themes, accents, and preferences.",
        mobileSummary:
          "Lab is now the single interface across LockeLab while keeping all your saved themes, accents, and preferences.",
        action: { id: "open-settings", label: "Open Appearance Settings" },
      },
      {
        id: "ordered-trainer-sections",
        badge: "new",
        title: "Ordered Trainer Sections Across All 32 Games",
        shortTitle: "Trainer Sections",
        summary:
          "Multi-part routes and dungeons are now split into walkthrough-ordered sections on Location pages and inside the Damage Calculator, with Bosses filtered by your starter and deduplicated opponent search.",
        mobileSummary:
          "Multi-part routes split into walkthrough-ordered trainer sections across Location pages and the Damage Calc.",
        action: { id: "open-search", label: "Search Routes" },
      },
      {
        id: "calc-ledger-and-multihit",
        badge: "new",
        title: "Calc Roll Ledger Layouts & Multi-Hit Selector",
        shortTitle: "Calc Upgrades",
        summary:
          "Choose between Compact Drawer and desktop Split Distribution roll ledger layouts, pick hit counts inline for variable multi-hit moves (including Loaded Dice, Triple Axel/Kick, and Population Bomb), and edit player HP by value or percentage.",
        mobileSummary:
          "Inline hit-count selector for variable multi-hit moves, linked HP/% inputs, and streamlined Matchup Ledger controls.",
        action: { id: "open-calc", label: "Open Calc" },
      },
      {
        id: "bosses-roster-save-editor-polish",
        badge: "improved",
        title: "Bosses Split Rail, BST Tiers & Save Editor Edge Level",
        shortTitle: "Workspace Polish",
        summary:
          "Resize the Bosses split-pane rail with stepped density modes and dual-type party pips, scan 6 color-coded Roster BST tiers at a glance, and use the new Edge Level button in the Save Editor to cap your current or edited level.",
        mobileSummary:
          "Dual-type Bosses pips, 6-tier color-coded Roster BST badges, and the new Edge Level button in the Save Editor.",
        action: { id: "open-editor", label: "Open Save Editor" },
      },
    ],
    fixes: [
      "Fixed Gen 4 Showdown trainer sprite fallbacks for class and variant slugs",
      "Showed the full linked save filename without truncation and moved Re-sync save into SaveMonitorBar beside Check Now",
      "Themed the Battle Prep sticky note to match the active theme tokens and simplified the Settings drawer theme cards",
    ],
  },
  {
    version: "1.2.0",
    date: "Dec 2026",
    subtitle:
      "Opt-in Lab UI Style Beta: tactile Field Notebook visuals, refined Color Themes & Accents, and revamped workspaces—while Original stays untouched.",
    highlights: [
      {
        id: "lab-ui-style-beta",
        badge: "beta",
        title: "Opt-in Lab UI Style (Beta)",
        shortTitle: "Lab UI Style Beta",
        summary:
          "Try LockeLab’s new tactile Field Notebook look from Appearance & Settings—featuring unified tonal light chrome, a 4-plane surface hierarchy, and crisp typography. Original remains the default and stays completely untouched whenever you want to switch back.",
        mobileSummary:
          "Try the new Lab UI Style in Appearance & Settings with unified light chrome and tactile surfaces. Original stays untouched.",
        action: { id: "open-settings", label: "Open Appearance Settings" },
      },
      {
        id: "lab-themes-and-accents",
        badge: "improved",
        title: "Refined 12 Color Themes & Mode-Aware Accents",
        shortTitle: "Themes & Accents",
        summary:
          "All 4 light and 8 dark Color Themes are retuned for Lab with WCAG AA contrast across every Accent override, paired with live style-aware previews and instant in-place switching.",
        mobileSummary:
          "All 12 Color Themes and 6 Accents are retuned for Lab with live previews and instant switching.",
        action: { id: "open-settings", label: "Preview Themes" },
      },
      {
        id: "lab-flagship-workspaces",
        badge: "improved",
        title: "Revamped Flagship Workspaces & Mobile Capsule Dock",
        shortTitle: "Revamped Workspaces",
        summary:
          "Run Tracker, Bosses, Roster, Damage Calc, Pokédex, and Save Editor gain Lab’s Split Desk, 3-Column Specimen Desk, and Surgical Workbench layouts alongside a streamlined mobile capsule omni dock.",
        mobileSummary:
          "Tracker, Bosses, Roster, Calc, Pokédex, Save Editor, and the mobile omni dock get Lab’s new layouts.",
        action: { id: "open-calc", label: "Open Calc" },
      },
    ],
    fixes: [
      "Verified dual-style persistence and pre-paint theme-color bootstrap so switching between Original and Lab never flashes",
      "Polished cross-theme contrast, dark-mode hover states, and modal/overlay inheritance across all 12 themes in Lab",
      "Added Edge Cap and +50 quick-inject controls in the Lab Save Editor Workbench while preserving read-only safeguards",
    ],
  },
  {
    version: "1.1.0",
    date: "Dec 2026",
    subtitle: "LockeLab 1.1: Battle prep sticky notes, redesigned location & mobile encounter tables, and viewport-locked tracker views.",
    highlights: [
      {
        id: "battle-prep-sticky-note",
        badge: "new",
        title: "Battle Prep Sticky Note",
        shortTitle: "Prep Notes",
        summary:
          "Jot down trainer-specific game plans in a draggable, resizable sticky note from the TopBar chip or pin calcs directly from the Damage Calc. Notes save per trainer and sync across devices.",
        mobileSummary:
          "Draggable prep note saved per trainer and synced across devices, with Pin to Prep directly from the Damage Calc.",
        action: { id: "open-calc", label: "Open Calc" },
      },
      {
        id: "location-page-redesign",
        badge: "improved",
        title: "Redesigned Location Pages",
        shortTitle: "Location Pages",
        summary:
          "Replaced the boxed encounter card with an inline status strip, added a collapsible Trainer Gauntlet strip with direct Calc all access, and flattened the wild Pokémon ledger with a 4-column mobile time-split table.",
        mobileSummary:
          "Inline encounter status strip, collapsible Trainer Gauntlet with Calc all, and a 4-column mobile encounter table.",
        action: { id: "open-search", label: "Search Routes" },
      },
      {
        id: "viewport-locked-mobile-polish",
        badge: "mobile",
        title: "Viewport-Locked Views & Mobile Polish",
        shortTitle: "Mobile Polish",
        summary:
          "Encounters, Bosses, and Roster now lock to viewport height with internal scrolling. Roster defaults to Box, adds a compact 6-across mobile party strip, and eliminates drag-and-drop scrollbar jitter.",
        mobileSummary:
          "Viewport-locked tracker tabs, compact 6-across mobile party strip, and smoother full-bleed mobile layouts.",
      },
    ],
    fixes: [
      "Added hover tooltips for player and opponent ability and held item inputs in the Damage Calc",
      "Added a 3-column Bosses grid for 5–6 Pokémon teams and fixed the Ace ring-inset display",
      "Improved mobile heading semantics on the Roster Active Party strip",
    ],
  },
  {
    version: "1.0.0",
    date: "Dec 2026",
    subtitle: "LockeLab 1.0: Radical Red v4.1 save import, Cloud Sync out of beta, unified run backups, and complete Gen 1–7 encounter data.",
    highlights: [
      {
        id: "radical-red-save-import",
        badge: "new",
        title: "Pokémon Radical Red v4.1 Save Import",
        shortTitle: "Radical Red Saves",
        summary:
          "Auto-detects Radical Red v4.1 CFRU saves and imports your party and all 25 PC boxes—including Gen 1–9 species, Seviian forms, abilities, packed moves, and held items—while keeping the Save Editor safely read-only.",
        mobileSummary:
          "Auto-detects Radical Red v4.1 saves across party and all 25 PC boxes with full species, forms, moves, and items.",
        action: { id: "open-editor", label: "Open Save Editor" },
      },
      {
        id: "cloud-sync-general-availability",
        badge: "improved",
        title: "Cloud Sync Out of Beta & Unified Backups",
        shortTitle: "Cloud Sync 1.0",
        summary:
          "Opt-in Cloud Sync and compressed emulator save backups graduate out of beta, and every JSON export across End Run, Hall of Fame, Settings, and Cloud Account now uses one restorable format.",
        mobileSummary:
          "Cloud Sync graduates out of beta, and every JSON export now uses one restorable run backup format.",
        action: { id: "open-settings", label: "Open Settings" },
      },
      {
        id: "calc-primal-weather-and-data",
        badge: "improved",
        title: "Complete Gen 1–7 Gifts, Double Bosses & Primal Weather",
        shortTitle: "Data & Calc 1.0",
        summary:
          "Added Harsh Sunshine, Heavy Rain, and Strong Winds to the Damage Calc, marked Radical Red double-battle bosses, restored Run & Bun opponent learnsets, and backfilled Gen 1–7 gift and NPC trade encounters.",
        mobileSummary:
          "Added Primal/Strong Winds weather in Calc, Radical Red doubles, Run & Bun learnsets, and Gen 1–7 gifts & trades.",
        action: { id: "open-calc", label: "Open Calc" },
      },
    ],
    fixes: [
      "Warmed game bundles into Cache Storage on your first visit and requested persistent browser storage so LockeLab works offline immediately after a single session",
      "Guarded fixed-damage and OHKO moves under custom ROM hack abilities and Frostbite, and added Renegade Platinum ability overrides and FRLG Sevii Islands met-locations",
      "Improved dark-mode badge contrast across all 8 dark themes, clamped narrow mobile popovers, and prevented iOS Safari auto-zoom on compact inputs",
    ],
  },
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
