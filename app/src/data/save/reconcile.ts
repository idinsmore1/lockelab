import { buildDerivedDexIndex, getGameStarterSlugs, getTrainerStarterVariant, type DerivedDexIndex } from "../dex";
import { titleCaseSlug } from "../format";
import {
  getExcludedRivalCounterparts,
  isTrainerExcludedByRivalCounterpart,
} from "../../state/runQueries";
import {
  createNewRun,
  generateEncounterId,
  makeLegacyEncounterId,
  normalizeFieldLocks,
} from "../../state/runStore";
import type { GameBundle, PokemonEntry, StatSpread } from "../../types/bundle";
import {
  BUNDLE_STARTER_LOCATION_ID,
  isStarterLocationId,
  STARTER_LOCATION_ID,
  type AcceptedSaveFingerprint,
  type ConfirmedSaveMatch,
  type CustomLocation,
  type EncounterRecord,
  type LockableEncounterField,
  type PokemonStatus,
  type RunState,
} from "../../types/run";
import { getAbilityIdToSlugMap, getItemIdToSlugMap, getMoveIdToSlugMap, isRomHackWriteGuarded } from "./editorHelpers";
import { GEN3_MET_LOCATION_TO_SLUG } from "./tables/gen3Locations";
import * as idTables from "./tables/idTables";
import { isLegacyGen4Decoding, levelFromExp, NATURE_INDEX_TO_SLUG } from "./tables/text";
import type {
  AmbiguousMatchCandidate,
  AmbiguousSaveMatch,
  MissingPokemonResolution,
  MissingSavePokemon,
  ParsedSaveFile,
  ParsedSavePokemon,
  SaveFileFingerprintInput,
  SaveLocationTable,
  SaveProgressAssessment,
  SaveProgressComparison,
  SaveProgressSignalStatus,
  SaveSyncDecisions,
  SaveSyncSource,
  SupportedSaveGeneration,
} from "./types";

/**
 * Documents which save progress and identity signals can be read for each generation.
 * Never infers progress from file modification timestamps alone.
 */
export interface GenerationSaveSignalSpec {
  generation: SupportedSaveGeneration;
  gameHint: "layout" | "heuristic";
  trainerId: boolean;
  secretId: boolean;
  trainerName: boolean;
  saveCounter: boolean;
  playtime: "always" | "int-only" | "unavailable";
  badges: boolean;
  pcBoxesComplete: "checksum" | "block-presence" | "bank-check";
  identityCollisionRisk: "high-no-pid" | "low-pid-or-ec";
  notes: string;
}

export const SAVE_PROGRESS_SIGNALS_BY_GEN: Readonly<Record<SupportedSaveGeneration, GenerationSaveSignalSpec>> = {
  1: {
    generation: 1,
    gameHint: "heuristic",
    trainerId: true,
    secretId: false,
    trainerName: true,
    saveCounter: false,
    playtime: "int-only",
    badges: true,
    pcBoxesComplete: "bank-check",
    identityCollisionRisk: "high-no-pid",
    notes: "Playtime read at 0x2CED (INT). No PID/save counter; Pokémon sharing OTID+DVs+OT hash trigger collision review.",
  },
  2: {
    generation: 2,
    gameHint: "layout",
    trainerId: true,
    secretId: false,
    trainerName: true,
    saveCounter: false,
    playtime: "int-only",
    badges: true,
    pcBoxesComplete: "bank-check",
    identityCollisionRisk: "high-no-pid",
    notes: "Playtime read at 0x2052 (Crystal INT) / 0x2053 (G/S INT). No PID/save counter; Pokémon sharing OTID+DVs+OT hash trigger collision review.",
  },
  3: {
    generation: 3,
    gameHint: "layout",
    trainerId: true,
    secretId: true,
    trainerName: true,
    saveCounter: true,
    playtime: "always",
    badges: true,
    pcBoxesComplete: "checksum",
    identityCollisionRisk: "low-pid-or-ec",
    notes: "Active slot saveIndex (u32), playtime (sec0+0x0E), TID/SID, and all 14 section checksums verified.",
  },
  4: {
    generation: 4,
    gameHint: "layout",
    trainerId: true,
    secretId: true,
    trainerName: true,
    saveCounter: true,
    playtime: "always",
    badges: true,
    pcBoxesComplete: "checksum",
    identityCollisionRisk: "low-pid-or-ec",
    notes: "General block saveCount (u32), playtime (trainerIdOffset+0x12), TID/SID, and General+Storage CRC-16 verified.",
  },
  5: {
    generation: 5,
    gameHint: "layout",
    trainerId: true,
    secretId: true,
    trainerName: true,
    saveCounter: false,
    playtime: "always",
    badges: true,
    pcBoxesComplete: "bank-check",
    identityCollisionRisk: "low-pid-or-ec",
    notes: "Playtime read at 0x19400+0x24, TID/SID verified. No monotonic save counter; rollback also checks badges & levels.",
  },
  6: {
    generation: 6,
    gameHint: "layout",
    trainerId: true,
    secretId: true,
    trainerName: true,
    saveCounter: false,
    playtime: "unavailable",
    badges: true,
    pcBoxesComplete: "checksum",
    identityCollisionRisk: "low-pid-or-ec",
    notes: "TID/SID, badges, and boxData BEEF CRC-16 verified. Rollback inferred via badges, Pokémon count, levels, and EXP.",
  },
  7: {
    generation: 7,
    gameHint: "layout",
    trainerId: true,
    secretId: true,
    trainerName: true,
    saveCounter: false,
    playtime: "unavailable",
    badges: true,
    pcBoxesComplete: "checksum",
    identityCollisionRisk: "low-pid-or-ec",
    notes: "TID/SID, Grand Trial stamps, and boxData BEEF CRC-16 verified. Rollback inferred via badges, Pokémon count, levels, and EXP.",
  },
  8: {
    generation: 8,
    gameHint: "layout",
    trainerId: true,
    secretId: false,
    trainerName: true,
    saveCounter: false,
    playtime: "unavailable",
    badges: true,
    pcBoxesComplete: "block-presence",
    identityCollisionRisk: "low-pid-or-ec",
    notes: "SwSh checks presence of PC box block (SWSH_K_BOX); BDSP reads full SaveData.bin.",
  },
  9: {
    generation: 9,
    gameHint: "layout",
    trainerId: true,
    secretId: false,
    trainerName: true,
    saveCounter: false,
    playtime: "unavailable",
    badges: true,
    pcBoxesComplete: "block-presence",
    identityCollisionRisk: "low-pid-or-ec",
    notes: "SV checks presence of PC box block (SWSH_K_BOX) and non-linear gym clear flags.",
  },
};

export interface SaveSyncOptions {
  syncBadges: boolean;
  graveBoxIndex: number | null;
  includeBoxes: boolean;
  /** Optional fingerprint (SHA-256 + byte length) of the incoming save file for duplicate/rollback checks. */
  fingerprint?: SaveFileFingerprintInput;
  /** Origin of this sync review (`"manual"`, `"auto"`, or `"editor"`). */
  source?: SaveSyncSource;
}

export interface SaveSyncBadgeItem { trainerId: string; name: string; badgeNumber: number }
export interface SaveSyncBossItem { trainerId: string; name: string }

export type SaveMatchConfidence = "identity" | "confirmed" | "starter" | "location" | "ambiguous" | "new";

export interface SaveSyncDiffItem {
  id: string;
  kind: "added" | "updated" | "unchanged";
  source: ParsedSavePokemon;
  record: EncounterRecord;
  previousRecord: EncounterRecord | null;
  changes: string[];
  needsCustomLocation: boolean;
  customLocationName: string | null;
  matchConfidence: SaveMatchConfidence;
  lockedFieldsPreserved: LockableEncounterField[];
  relocatedFromLocationId?: string;
}

export interface SaveSyncPlan {
  parsed: ParsedSaveFile;
  items: SaveSyncDiffItem[];
  badgesToMark: SaveSyncBadgeItem[];
  badgesToUnmark: SaveSyncBadgeItem[];
  storyBossesToMark: SaveSyncBossItem[];
  partyOrder: string[];
  /** Non-blocking warnings to show before syncing (e.g. save from a different game of the same generation). */
  warnings: string[];
  addedCount: number;
  updatedCount: number;
  unchangedCount: number;
  /** Phase 2 progress, duplicate, trainer, game, and rollback assessment. */
  assessment: SaveProgressAssessment;
  /** Pokémon whose match to an existing tracker entry requires player confirmation. */
  ambiguousMatches: AmbiguousSaveMatch[];
  /** Previously matched alive Pokémon absent from a complete save read. */
  missingPokemon: MissingSavePokemon[];
  /** True only when PC boxes were included and completely readable in this save. */
  pcBoxesComplete: boolean;
  /** True when the player should review this import before applying it automatically. */
  requiresReview: boolean;
  /** Total number of manually locked field updates skipped across all items. */
  lockedFieldsPreservedCount: number;
  /** Options used to build this plan (carried forward for separate-run creation & decision application). */
  options: SaveSyncOptions;
}

export interface ApplySaveSyncResult {
  action: "applied" | "kept-current" | "created-separate-run";
  updatedRun: RunState;
  separateRun?: RunState;
  summaryLabel: string;
}

const GEN_FALLBACK_STARTERS: Readonly<Record<number, readonly string[]>> = {
  1: ["bulbasaur", "charmander", "squirtle", "pikachu"],
  2: ["chikorita", "cyndaquil", "totodile"],
  3: ["treecko", "torchic", "mudkip", "bulbasaur", "charmander", "squirtle"],
  4: ["turtwig", "chimchar", "piplup", "chikorita", "cyndaquil", "totodile"],
  5: ["snivy", "tepig", "oshawott"],
  6: ["chespin", "fennekin", "froakie", "treecko", "torchic", "mudkip"],
  7: ["rowlet", "litten", "popplio"],
  8: ["grookey", "scorbunny", "sobble", "turtwig", "chimchar", "piplup"],
  9: ["sprigatito", "fuecoco", "quaxly"],
};

const LOCATION_TABLES: Record<SaveLocationTable, Readonly<Record<number, string>> | null> = {
  none: null,
  gen2: idTables.GEN2_LOCATION_ID_TO_SLUG,
  gen3: GEN3_MET_LOCATION_TO_SLUG,
  gen4: idTables.GEN4_LOCATION_ID_TO_SLUG,
  gen5: idTables.GEN5_LOCATION_ID_TO_SLUG,
  gen6: idTables.GEN6_LOCATION_ID_TO_SLUG,
  gen7: idTables.GEN7_LOCATION_ID_TO_SLUG,
  gen8swsh: idTables.GEN8_SWSH_LOCATION_ID_TO_SLUG,
  gen8bdsp: idTables.GEN8_BDSP_LOCATION_ID_TO_SLUG,
  gen9: idTables.GEN9_LOCATION_ID_TO_SLUG,
};

const stripRegion = (s: string) => s.replace(/^(kanto|johto|hoenn|sinnoh|unova|kalos|alola|galar|paldea)-/, "");

/**
 * Extracts the base identity without Gen 1–2 duplicate-occurrence suffixes (`:2`, `:3`, ...).
 * For Gen 3–9 (`g3:pid:otid`, etc.) the full identity is already the base identity.
 */
export function getBaseSaveIdentity(saveIdentity: string): string {
  if (saveIdentity.startsWith("g1:") || saveIdentity.startsWith("g2:")) {
    const parts = saveIdentity.split(":");
    return parts.slice(0, 4).join(":");
  }
  return saveIdentity;
}

export function formatPlaytimeSeconds(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function buildStarterLineMap(bundle: GameBundle): Map<string, string> {
  const defaultBySpecies: Record<string, string> = {};
  for (const [slug, p] of Object.entries(bundle.pokemon)) {
    if (!defaultBySpecies[p.species_slug] || p.is_default_form) defaultBySpecies[p.species_slug] = slug;
  }
  const baseStarters = new Set<string>();
  for (const entries of Object.values(bundle.locations[BUNDLE_STARTER_LOCATION_ID]?.encounters ?? {})) {
    for (const enc of entries) if (enc.pokemon_id) baseStarters.add(enc.pokemon_id);
  }
  if (baseStarters.size === 0) {
    for (const slug of GEN_FALLBACK_STARTERS[bundle.meta.generation] ?? []) if (bundle.pokemon[slug]) baseStarters.add(slug);
  }
  const lineMap = new Map<string, string>();
  const speciesToBase = new Map<string, string>();
  for (const baseSlug of baseStarters) {
    const queue = [baseSlug];
    while (queue.length > 0) {
      const slug = queue.shift()!;
      if (lineMap.has(slug)) continue;
      lineMap.set(slug, baseSlug);
      const entry = bundle.pokemon[slug];
      if (!entry) continue;
      if (!speciesToBase.has(entry.species_slug)) speciesToBase.set(entry.species_slug, baseSlug);
      for (const evo of entry.evolutions ?? []) {
        const target = evo.to_species in bundle.pokemon ? evo.to_species : defaultBySpecies[evo.to_species];
        if (target && !lineMap.has(target)) queue.push(target);
      }
    }
  }
  for (const [slug, entry] of Object.entries(bundle.pokemon)) {
    if (!lineMap.has(slug)) {
      const base = speciesToBase.get(entry.species_slug);
      if (base) lineMap.set(slug, base);
    }
  }
  return lineMap;
}

function buildSpeciesLookup(bundle: GameBundle): Map<number, { slug: string; entry: PokemonEntry }> {
  const speciesLookup = new Map<number, { slug: string; entry: PokemonEntry }>();
  for (const [slug, entry] of Object.entries(bundle.pokemon)) {
    const existing = speciesLookup.get(entry.species_id);
    if (!existing || entry.is_default_form) speciesLookup.set(entry.species_id, { slug, entry });
  }
  return speciesLookup;
}

function resolveSavePokemonSpecies(
  mon: ParsedSavePokemon,
  bundle: GameBundle,
  speciesLookup: ReadonlyMap<number, { slug: string; entry: PokemonEntry }>,
): { slug: string; entry: PokemonEntry } | null {
  if (mon.speciesSlug) {
    const formEntry = bundle.pokemon[mon.speciesSlug];
    if (formEntry) return { slug: mon.speciesSlug, entry: formEntry };
  }
  return speciesLookup.get(mon.speciesNationalId) ?? null;
}

const LOCATION_ALIASES: ReadonlyArray<readonly [string, string]> = [
  ["team-aqua-hideout", "aqua-hideout"],
  ["team-magma-hideout", "magma-hideout"],
  ["altering-cave", "hoenn-altering-cave"],
];

interface BundleReconcileCache {
  speciesLookup: Map<number, { slug: string; entry: PokemonEntry }>;
  locationLookup: Map<string, string>;
  starterLineMap: Map<string, string>;
  dexIndex: DerivedDexIndex;
}

const bundleReconcileCache = new WeakMap<GameBundle, BundleReconcileCache>();

function getBundleReconcileCache(bundle: GameBundle): BundleReconcileCache {
  let cached = bundleReconcileCache.get(bundle);
  if (!cached) {
    const locationLookup = new Map<string, string>();
    for (const id of Object.keys(bundle.locations)) {
      locationLookup.set(id, id);
      const stripped = stripRegion(id);
      if (!locationLookup.has(stripped)) locationLookup.set(stripped, id);
    }
    for (const [a, b] of LOCATION_ALIASES) {
      if (locationLookup.has(a) && !locationLookup.has(b)) locationLookup.set(b, locationLookup.get(a)!);
      else if (locationLookup.has(b) && !locationLookup.has(a)) locationLookup.set(a, locationLookup.get(b)!);
    }
    cached = {
      speciesLookup: buildSpeciesLookup(bundle),
      locationLookup,
      starterLineMap: buildStarterLineMap(bundle),
      dexIndex: buildDerivedDexIndex(bundle),
    };
    bundleReconcileCache.set(bundle, cached);
  }
  return cached;
}

function resolveRawMetLocationSlug(parsed: ParsedSaveFile, metLocationId: number): string | null {
  if (metLocationId < 0) return null;
  if (metLocationId === 0 && parsed.generation === 3 && parsed.gameHint === "firered") return null;
  const key: SaveLocationTable = parsed.locationTable ?? (
    parsed.generation === 1 ? "none"
      : parsed.generation === 8 ? (parsed.gameHint === "brilliant-diamond" || parsed.gameHint === "shining-pearl" ? "gen8bdsp" : "gen8swsh")
        : (`gen${parsed.generation}` as SaveLocationTable)
  );
  return LOCATION_TABLES[key]?.[metLocationId] ?? null;
}

const sameSpread = (a?: StatSpread | null, b?: StatSpread | null): boolean =>
  a === b || (Boolean(a && b) && a!.hp === b!.hp && a!.attack === b!.attack && a!.defense === b!.defense && a!.sp_atk === b!.sp_atk && a!.sp_def === b!.sp_def && a!.speed === b!.speed);

const sameStrArr = (a?: string[], b?: string[]): boolean =>
  (a ?? []).filter(Boolean).join(",") === (b ?? []).filter(Boolean).join(",");

function describeChanges(prev: EncounterRecord, next: EncounterRecord, bundle: GameBundle): string[] {
  const changes: string[] = [];
  if (prev.pokemonSlug !== next.pokemonSlug) {
    const name = (s: string | null) => (s ? (bundle.pokemon[s]?.display_name ?? s) : "?");
    changes.push(`${name(prev.pokemonSlug)} → ${name(next.pokemonSlug)}`);
  }
  if (prev.level !== next.level && next.level !== null) changes.push(`Lv. ${prev.level ?? "?"} → Lv. ${next.level}`);
  if (prev.status !== next.status) changes.push(`${prev.status} → ${next.status}`);
  if ((prev.heldItem ?? null) !== (next.heldItem ?? null)) changes.push(next.heldItem ? `Item: ${titleCaseSlug(next.heldItem)}` : "Item removed");
  if (!sameStrArr(prev.moves, next.moves)) changes.push("Moves updated");
  if (prev.ability !== next.ability || prev.nature !== next.nature || !sameSpread(prev.evs, next.evs) || !sameSpread(prev.ivs, next.ivs)) {
    changes.push("Stats/build updated");
  }
  return changes;
}

/** Bundle `meta.version` (base game, also set on ROM hacks) → save-layout family. */
const VERSION_TO_SAVE_FAMILY: Readonly<Record<string, string>> = {
  gold: "gs", silver: "gs", crystal: "crystal",
  ruby: "rs", sapphire: "rs", emerald: "emerald", firered: "frlg", leafgreen: "frlg",
  "run-and-bun": "run-and-bun",
  "radical-red": "radical-red",
  "radical-red-hardcore": "radical-red",
  diamond: "dp", pearl: "dp", platinum: "pt", heartgold: "hgss", soulsilver: "hgss",
  black: "bw", white: "bw", "black-2": "b2w2", "white-2": "b2w2",
  x: "xy", y: "xy", "omega-ruby": "oras", "alpha-sapphire": "oras",
  sun: "sm", moon: "sm", "ultra-sun": "usum", "ultra-moon": "usum",
  sword: "swsh", shield: "swsh", "brilliant-diamond": "bdsp", "shining-pearl": "bdsp",
  scarlet: "sv", violet: "sv",
};

const SAVE_FAMILY_LABEL: Readonly<Record<string, string>> = {
  gs: "Gold / Silver", crystal: "Crystal", rs: "Ruby / Sapphire", emerald: "Emerald", frlg: "FireRed / LeafGreen",
  "run-and-bun": "Pokémon Run & Bun",
  "radical-red": "Pokémon Radical Red",
  dp: "Diamond / Pearl", pt: "Platinum", hgss: "HeartGold / SoulSilver", bw: "Black / White", b2w2: "Black 2 / White 2",
  xy: "X / Y", oras: "Omega Ruby / Alpha Sapphire", sm: "Sun / Moon", usum: "Ultra Sun / Ultra Moon",
  swsh: "Sword / Shield", bdsp: "Brilliant Diamond / Shining Pearl", sv: "Scarlet / Violet",
};

function getPossibleSaveFamilies(parsed: ParsedSaveFile): readonly string[] | null {
  if (parsed.generation === 1) return null;
  if (parsed.generation === 3 && parsed.gameHint === "emerald") return ["emerald", "rs"];
  const family = VERSION_TO_SAVE_FAMILY[parsed.gameHint];
  return family ? [family] : null;
}

export function getSaveGameMismatchWarning(parsed: ParsedSaveFile, bundle: GameBundle): string | null {
  const meta = bundle.meta;
  if (parsed.generation !== meta.generation) return null;
  if (parsed.gameHint === "run-and-bun") {
    if (meta.id === "run-and-bun") return null;
    const runFamily = VERSION_TO_SAVE_FAMILY[meta.version];
    const hackNote = meta.extends && runFamily ? ` (a ${SAVE_FAMILY_LABEL[runFamily]} ROM hack)` : "";
    const familyNote = runFamily ? `, which uses ${SAVE_FAMILY_LABEL[runFamily]} saves` : "";
    return `This save looks like Pokémon Run & Bun, but your active run is ${meta.name}${hackNote}${familyNote}. Locations, trainers and badges may not line up — make sure you picked the right save file before syncing.`;
  }
  if (parsed.gameHint === "radical-red") {
    if (meta.id === "radical-red" || meta.id === "radical-red-hardcore") return null;
    const runFamily = VERSION_TO_SAVE_FAMILY[meta.version];
    const hackNote = meta.extends && runFamily ? ` (a ${SAVE_FAMILY_LABEL[runFamily]} ROM hack)` : "";
    const familyNote = runFamily ? `, which uses ${SAVE_FAMILY_LABEL[runFamily]} saves` : "";
    return `This save looks like Pokémon Radical Red, but your active run is ${meta.name}${hackNote}${familyNote}. Locations, trainers and badges may not line up — make sure you picked the right save file before syncing.`;
  }
  if (parsed.generation < 8 && isRomHackWriteGuarded(parsed.generation, {
    activeGameId: meta.id, baseGeneration: meta.generation, mechanicsGeneration: meta.mechanics_generation ?? null,
  })) return null;
  const runFamily = VERSION_TO_SAVE_FAMILY[meta.version];
  const saveFamilies = getPossibleSaveFamilies(parsed);
  if (!runFamily || !saveFamilies || saveFamilies.includes(runFamily)) return null;
  const hackNote = meta.extends ? ` (a ${SAVE_FAMILY_LABEL[runFamily]} ROM hack)` : "";
  return `This save looks like ${parsed.gameHintLabel.replace(/^Gen \d+ · /, "")}, but your active run is ${meta.name}${hackNote}, which uses ${SAVE_FAMILY_LABEL[runFamily]} saves. Locations, trainers and badges may not line up — make sure you picked the right save file before syncing.`;
}

export interface SaveIdentityMismatchAssessment {
  isGameMismatch: boolean;
  isTrainerMismatch: boolean;
  hasMismatch: boolean;
  gameMismatchWarning: string | null;
  reasons: string[];
  comparisons: SaveProgressComparison[];
}

/**
 * Shared game, generation, and trainer identity check used by both Link Save and the Save Editor.
 */
export function assessSaveIdentityMismatch(
  parsed: ParsedSaveFile,
  bundle: GameBundle,
  lastSave: AcceptedSaveFingerprint | undefined,
  options?: {
    source?: SaveSyncSource;
    gameMismatchWarning?: string | null;
    /** Editor-only: treat a last accepted save from a different generation as a game mismatch. */
    checkLastSaveGenerationMismatch?: boolean;
  },
): SaveIdentityMismatchAssessment {
  const source = options?.source ?? "manual";
  const gameMismatchWarning =
    options?.gameMismatchWarning !== undefined
      ? options.gameMismatchWarning
      : getSaveGameMismatchWarning(parsed, bundle);
  const comparisons: SaveProgressComparison[] = [];
  const reasons: string[] = [];

  // 1. Game / Generation comparison
  const genMismatch = parsed.generation !== bundle.meta.generation;
  const lastGenMismatch = Boolean(
    options?.checkLastSaveGenerationMismatch &&
      lastSave &&
      lastSave.generation !== parsed.generation,
  );
  let lastGameHintMismatch = false;
  if (lastSave && parsed.generation !== 1 && lastSave.generation === parsed.generation && lastSave.gameHint !== parsed.gameHint) {
    const prevFam = VERSION_TO_SAVE_FAMILY[lastSave.gameHint];
    const nextFam = VERSION_TO_SAVE_FAMILY[parsed.gameHint];
    const isRsEmeraldAmbig =
      parsed.generation === 3 &&
      ((prevFam === "rs" && nextFam === "emerald") ||
        (prevFam === "emerald" && nextFam === "rs") ||
        (bundle.meta.id === "run-and-bun" &&
          nextFam === "run-and-bun" &&
          (prevFam === "rs" || prevFam === "emerald")) ||
        ((bundle.meta.id === "radical-red" || bundle.meta.id === "radical-red-hardcore") &&
          nextFam === "radical-red" &&
          prevFam === "frlg"));
    if (prevFam && nextFam && prevFam !== nextFam && !isRsEmeraldAmbig) {
      lastGameHintMismatch = true;
    }
  }
  const isGameMismatch = Boolean(genMismatch || gameMismatchWarning || lastGenMismatch || lastGameHintMismatch);
  comparisons.push({
    signal: "game",
    label: "Game",
    previous: lastSave?.gameHintLabel ?? `${bundle.meta.name} (Gen ${bundle.meta.generation})`,
    incoming: parsed.gameHintLabel,
    status: isGameMismatch ? "mismatch" : "same",
    ...(genMismatch
      ? { detail: `Save is Gen ${parsed.generation}, active run is Gen ${bundle.meta.generation}.` }
      : gameMismatchWarning
        ? { detail: gameMismatchWarning }
        : lastGenMismatch || lastGameHintMismatch
          ? { detail: `Last accepted save was ${lastSave!.gameHintLabel}, incoming save is ${parsed.gameHintLabel}.` }
          : {}),
  });
  if (genMismatch) {
    reasons.push(`Save is Gen ${parsed.generation} (${parsed.gameHintLabel}), but active run is ${bundle.meta.name} (Gen ${bundle.meta.generation}).`);
  } else if (gameMismatchWarning) {
    reasons.push(gameMismatchWarning);
  } else if (lastGenMismatch || lastGameHintMismatch) {
    reasons.push(`Save game changed from ${lastSave!.gameHintLabel} to ${parsed.gameHintLabel}.`);
  }

  // 2. Trainer comparison
  let isTrainerMismatch = false;
  const formatTrainer = (name: string, tid: number, sid?: number | null) =>
    `${name || "Unknown"} (ID ${String(tid).padStart(5, "0")}${sid != null ? ` / SID ${String(sid).padStart(5, "0")}` : ""})`;
  if (lastSave && Number.isInteger(lastSave.trainerId)) {
    const tidDiff = lastSave.trainerId !== parsed.trainerId;
    const sidDiff = lastSave.secretId != null && parsed.secretId != null && lastSave.secretId !== parsed.secretId;
    const nameDiff = source !== "editor" && isTrainerNameMismatch(lastSave.trainerName, parsed.trainerName, parsed.generation);
    isTrainerMismatch = tidDiff || sidDiff || nameDiff;
    comparisons.push({
      signal: "trainer",
      label: "Trainer",
      previous: formatTrainer(lastSave.trainerName, lastSave.trainerId, lastSave.secretId),
      incoming: formatTrainer(parsed.trainerName, parsed.trainerId, parsed.secretId),
      status: isTrainerMismatch ? "mismatch" : "same",
      ...(isTrainerMismatch ? { detail: "Trainer ID or name does not match the last accepted save." } : {}),
    });
    if (isTrainerMismatch) {
      reasons.push(
        `Different trainer detected: incoming save is ${formatTrainer(parsed.trainerName, parsed.trainerId, parsed.secretId)}, previous was ${formatTrainer(lastSave.trainerName, lastSave.trainerId, lastSave.secretId)}.`,
      );
    }
  } else {
    comparisons.push({
      signal: "trainer",
      label: "Trainer",
      previous: null,
      incoming: formatTrainer(parsed.trainerName, parsed.trainerId, parsed.secretId),
      status: "unavailable",
    });
  }

  return {
    isGameMismatch,
    isTrainerMismatch,
    hasMismatch: isGameMismatch || isTrainerMismatch,
    gameMismatchWarning,
    reasons,
    comparisons,
  };
}

function computeSaveStatsSummary(
  parsed: ParsedSaveFile,
  bundle: GameBundle,
  includeBoxes: boolean,
): { totalPokemonCount: number | null; maxLevel: number | null; totalExp: number | null; pcBoxesComplete: boolean } {
  const pcBoxesComplete = includeBoxes && parsed.pcBoxesComplete !== false;
  const mons = includeBoxes ? [...parsed.party, ...parsed.boxes] : [...parsed.party];
  const { speciesLookup } = getBundleReconcileCache(bundle);
  let maxLevel: number | null = null;
  let totalExp = 0;
  let hasExp = false;
  for (const mon of mons) {
    const hit = resolveSavePokemonSpecies(mon, bundle, speciesLookup);
    const lv = mon.level ?? (hit ? levelFromExp(mon.exp, hit.entry.growth_rate) : null);
    if (lv !== null && (maxLevel === null || lv > maxLevel)) maxLevel = lv;
    if (Number.isFinite(mon.exp) && mon.exp > 0) {
      totalExp += mon.exp;
      hasExp = true;
    }
  }
  return {
    totalPokemonCount: pcBoxesComplete ? mons.length : null,
    maxLevel,
    totalExp: pcBoxesComplete && hasExp ? totalExp : null,
    pcBoxesComplete,
  };
}

/** Builds a persisted `AcceptedSaveFingerprint` to save in `run.lastSave`. */
export function buildAcceptedSaveFingerprint(
  parsed: ParsedSaveFile,
  fingerprint: SaveFileFingerprintInput,
  bundle: GameBundle,
  options: Pick<SaveSyncOptions, "includeBoxes"> = { includeBoxes: true },
  acceptedAt = new Date().toISOString(),
): AcceptedSaveFingerprint {
  const stats = computeSaveStatsSummary(parsed, bundle, options.includeBoxes);
  return {
    hash: fingerprint.hash,
    fileName: fingerprint.fileName ?? parsed.fileName,
    byteLength: fingerprint.byteLength,
    acceptedAt,
    generation: parsed.generation,
    gameHint: parsed.gameHint,
    gameHintLabel: parsed.gameHintLabel,
    trainerName: parsed.trainerName,
    trainerId: parsed.trainerId,
    secretId: parsed.secretId ?? null,
    saveCounter: parsed.saveCounter ?? null,
    playtimeSeconds: parsed.playtimeSeconds ?? null,
    badgeCount: parsed.badgeCount,
    totalPokemonCount: stats.totalPokemonCount,
    maxLevel: stats.maxLevel,
    totalExp: stats.totalExp,
    pcBoxesComplete: stats.pcBoxesComplete,
  };
}

/**
 * Returns true when a stored trainer name and an incoming parsed trainer name
 * are both non-empty and disagree, allowing pre-fix Gen 4 legacy decodings to
 * match the corrected Gen 4 name.
 */
export function isTrainerNameMismatch(
  storedName: unknown,
  incomingName: string,
  incomingGeneration: SupportedSaveGeneration,
): boolean {
  const prev = typeof storedName === "string" ? storedName.trim() : "";
  const next = incomingName.trim();
  if (!prev || !next) return false;
  if (prev.toLowerCase() === next.toLowerCase()) return false;
  if (incomingGeneration === 4 && isLegacyGen4Decoding(prev, next)) return false;
  return true;
}

function isLegacyGen4DefaultNickname(
  generation: SupportedSaveGeneration,
  incomingNick: string,
  rawIncomingNick: string,
  existingNick: string | undefined,
): boolean {
  if (generation !== 4 || incomingNick) return false;
  const rawTrimmed = rawIncomingNick.trim();
  const existingTrimmed = existingNick?.trim() ?? "";
  if (!rawTrimmed || !existingTrimmed) return false;
  if (existingTrimmed.toLowerCase() === rawTrimmed.toLowerCase()) return false;
  return isLegacyGen4Decoding(existingTrimmed, rawTrimmed);
}

function isDefaultSpeciesNickname(
  nick: string | undefined,
  pokemonEntry: PokemonEntry | undefined,
  matchedPokemonSlug: string | null | undefined,
  bundle: GameBundle | undefined,
): boolean {
  const lower = nick?.trim().toLowerCase() ?? "";
  if (!lower) return false;
  if (pokemonEntry && (lower === pokemonEntry.display_name.toLowerCase() || lower === pokemonEntry.name.toLowerCase())) {
    return true;
  }
  if (matchedPokemonSlug && bundle) {
    const prevEntry = bundle.pokemon[matchedPokemonSlug];
    if (prevEntry && (lower === prevEntry.display_name.toLowerCase() || lower === prevEntry.name.toLowerCase())) {
      return true;
    }
  }
  return false;
}

/** Reconciles one incoming `ParsedSavePokemon` against an optional existing `EncounterRecord`, honoring field locks. */
function buildReconciledRecord(params: {
  parsed: ParsedSaveFile;
  bundle: GameBundle;
  mon: ParsedSavePokemon;
  pokemonSlug: string;
  pokemonEntry: PokemonEntry;
  targetLocationId: string;
  matched: EncounterRecord | null;
  options: SaveSyncOptions;
  nowIso: string;
}): { record: EncounterRecord; lockedFieldsPreserved: LockableEncounterField[]; rawIncomingLevel: number } {
  const { parsed, bundle, mon, pokemonSlug, pokemonEntry, targetLocationId, matched, options, nowIso } = params;
  const incomingLevel = mon.level ?? levelFromExp(mon.exp, pokemonEntry.growth_rate);
  const trimmedNick = mon.nickname.trim();
  const incomingNick =
    !trimmedNick ||
    trimmedNick.toLowerCase() === pokemonEntry.display_name.toLowerCase() ||
    trimmedNick.toLowerCase() === pokemonEntry.name.toLowerCase()
      ? ""
      : trimmedNick;

  const abilityIdToSlug = getAbilityIdToSlugMap(parsed.generation, parsed.gameHint);
  const incomingAbility = parsed.generation <= 2 || (bundle.meta.mechanics_generation ?? bundle.meta.generation) <= 2 ? null
    : (mon.abilityId !== null ? abilityIdToSlug[mon.abilityId] : undefined)
      ?? (mon.abilitySlot !== null ? pokemonEntry.abilities[mon.abilitySlot] : undefined)
      ?? pokemonEntry.abilities[0] ?? null;

  const incomingHeldItem =
    mon.heldItemId <= 0 || parsed.generation === 1
      ? null
      : (getItemIdToSlugMap(parsed.generation, parsed.gameHint, bundle.meta.id)[mon.heldItemId] ?? null);

  const incomingNature = mon.natureIndex !== null ? (NATURE_INDEX_TO_SLUG[mon.natureIndex] ?? null) : null;
  const moveIdToSlug = getMoveIdToSlugMap(parsed.generation, bundle.meta.id, parsed.gameHint);
  const incomingMoves = mon.moveIds.map((id) => moveIdToSlug[id]).filter((s): s is string => Boolean(s));

  const nextStatus: PokemonStatus =
    options.graveBoxIndex !== null && !mon.isParty && mon.boxIndex === options.graveBoxIndex ? "dead"
      : matched?.status === "dead" ? "dead" : mon.isParty ? "party" : "box";

  const locks = matched?.lockedFields;
  const lockedFieldsPreserved: LockableEncounterField[] = [];

  const finalPokemonSlug = matched && locks?.pokemonSlug
    ? (matched.pokemonSlug !== pokemonSlug && lockedFieldsPreserved.push("pokemonSlug"), matched.pokemonSlug)
    : pokemonSlug;

  const clearLegacyNick =
    isLegacyGen4DefaultNickname(parsed.generation, incomingNick, mon.nickname, matched?.nickname) ||
    (!incomingNick && isDefaultSpeciesNickname(matched?.nickname, pokemonEntry, matched?.pokemonSlug, bundle));
  const mergedNick = incomingNick || (clearLegacyNick ? "" : matched?.nickname) || "";
  const finalNickname = matched && locks?.nickname
    ? (matched.nickname.trim() !== mergedNick.trim() && lockedFieldsPreserved.push("nickname"), matched.nickname)
    : mergedNick;

  const finalLevel = matched && locks?.level
    ? (matched.level !== incomingLevel && lockedFieldsPreserved.push("level"), matched.level)
    : incomingLevel;

  const finalAbility = matched && locks?.ability
    ? ((matched.ability ?? null) !== incomingAbility && lockedFieldsPreserved.push("ability"), matched.ability ?? null)
    : incomingAbility;

  const finalNature = matched && locks?.nature
    ? ((matched.nature ?? null) !== incomingNature && lockedFieldsPreserved.push("nature"), matched.nature ?? null)
    : incomingNature;

  const finalHeldItem = matched && locks?.heldItem
    ? ((matched.heldItem ?? null) !== incomingHeldItem && lockedFieldsPreserved.push("heldItem"), matched.heldItem ?? null)
    : incomingHeldItem;

  const finalMoves = matched && locks?.moves
    ? (!sameStrArr(matched.moves, incomingMoves) && lockedFieldsPreserved.push("moves"), [...(matched.moves ?? [])])
    : incomingMoves;

  const finalIvs = matched && locks?.ivs
    ? (!sameSpread(matched.ivs, mon.ivs) && lockedFieldsPreserved.push("ivs"), matched.ivs ? { ...matched.ivs } : { ...mon.ivs })
    : { ...mon.ivs };

  const finalEvs = matched && locks?.evs
    ? (!sameSpread(matched.evs, mon.evs) && lockedFieldsPreserved.push("evs"), matched.evs ? { ...matched.evs } : { ...mon.evs })
    : { ...mon.evs };

  const cleanLocks = normalizeFieldLocks(matched?.lockedFields);
  const record: EncounterRecord = {
    ...(matched?.encounterId ? { encounterId: matched.encounterId } : {}),
    locationId: targetLocationId,
    outcome: "caught",
    pokemonSlug: finalPokemonSlug,
    nickname: finalNickname,
    level: finalLevel,
    status: nextStatus,
    deathNote: matched?.deathNote ?? "",
    caughtAt: matched?.caughtAt ?? nowIso,
    ability: finalAbility,
    nature: finalNature,
    heldItem: finalHeldItem,
    moves: finalMoves,
    ivs: finalIvs,
    evs: finalEvs,
    saveIdentity: mon.saveIdentity,
    ...(cleanLocks ? { lockedFields: cleanLocks } : {}),
  };

  return { record, lockedFieldsPreserved, rawIncomingLevel: incomingLevel };
}

function assessSaveProgress(params: {
  parsed: ParsedSaveFile;
  bundle: GameBundle;
  run: RunState;
  options: SaveSyncOptions;
  gameMismatchWarning: string | null;
  levelRegressions: Array<{ name: string; prevLevel: number; incomingLevel: number }>;
}): SaveProgressAssessment {
  const { parsed, bundle, run, options, gameMismatchWarning, levelRegressions } = params;
  const last = run.lastSave;
  const source = options.source ?? "manual";
  const incomingStats = computeSaveStatsSummary(parsed, bundle, options.includeBoxes);

  const comparisons: SaveProgressComparison[] = [];
  const reasons: string[] = [];

  const isDuplicateFile = Boolean(options.fingerprint?.hash && last?.hash && options.fingerprint.hash === last.hash);
  if (isDuplicateFile) {
    reasons.push("This save file is identical to the last accepted save for this run.");
  }

  // 1–2. Game / Generation & Trainer comparison (shared with Save Editor)
  const identity = assessSaveIdentityMismatch(parsed, bundle, last, {
    source,
    gameMismatchWarning,
  });
  comparisons.push(...identity.comparisons);
  reasons.push(...identity.reasons);
  const { isGameMismatch, isTrainerMismatch } = identity;

  let hasNewerSignal = false;
  let hasOlderSignal = false;
  let isPossibleRollback = false;

  const recordNumericComparison = (
    signal: SaveProgressComparison["signal"],
    label: string,
    prevVal: number | null | undefined,
    nextVal: number | null | undefined,
    fmt: (v: number) => string,
    olderReason: (p: number, n: number) => string,
    triggersRollback = true,
  ) => {
    if (prevVal == null || nextVal == null) {
      comparisons.push({
        signal,
        label,
        previous: prevVal != null ? fmt(prevVal) : null,
        incoming: nextVal != null ? fmt(nextVal) : null,
        status: "unavailable",
      });
      return;
    }
    let status: SaveProgressSignalStatus = "same";
    if (nextVal > prevVal) {
      status = "newer";
      hasNewerSignal = true;
    } else if (nextVal < prevVal) {
      status = "older";
      hasOlderSignal = true;
      if (triggersRollback) {
        isPossibleRollback = true;
        reasons.push(olderReason(prevVal, nextVal));
      }
    }
    comparisons.push({
      signal,
      label,
      previous: fmt(prevVal),
      incoming: fmt(nextVal),
      status,
    });
  };

  // 3. Save counter (Gen 3 saveIndex, Gen 4 saveCount)
  recordNumericComparison(
    "saveCounter",
    "Save counter",
    last?.saveCounter,
    parsed.saveCounter,
    (v) => `#${v.toLocaleString()}`,
    (p, n) => `Save counter went backward (#${p.toLocaleString()} → #${n.toLocaleString()}).`,
    source !== "editor",
  );

  // 4. In-game playtime (never inferred from OS file mtime)
  recordNumericComparison(
    "playtime",
    "Playtime",
    last?.playtimeSeconds,
    parsed.playtimeSeconds,
    (v) => formatPlaytimeSeconds(v) ?? String(v),
    (p, n) => `In-game playtime went backward (${formatPlaytimeSeconds(p)} → ${formatPlaytimeSeconds(n)}).`,
    source !== "editor",
  );

  // 5. Badges (compare against max of last accepted save badges and current beaten gym count in tracker)
  const beatenGymCount = Object.entries(bundle.trainers).filter(
    ([id, t]) => t.badge_number !== null && t.badge_number >= 1 && run.beatenTrainers[id]?.beaten,
  ).length;
  const baselineBadges = last ? Math.max(last.badgeCount, beatenGymCount) : (beatenGymCount > 0 ? beatenGymCount : null);
  recordNumericComparison(
    "badges",
    "Badges",
    baselineBadges,
    parsed.badgeCount,
    (v) => `${v}`,
    (p, n) => `Badge count decreased (${p} → ${n}).`,
    source !== "editor",
  );

  // 6. Pokémon count (only when both saves have complete PC box reads)
  const prevMonCount = last?.pcBoxesComplete ? last.totalPokemonCount : null;
  const nextMonCount = incomingStats.pcBoxesComplete ? incomingStats.totalPokemonCount : null;
  if (prevMonCount != null && nextMonCount != null) {
    const status: SaveProgressSignalStatus = nextMonCount > prevMonCount ? "newer" : nextMonCount < prevMonCount ? "older" : "same";
    if (status === "newer") hasNewerSignal = true;
    if (status === "older") {
      hasOlderSignal = true;
      // Only treat fewer Pokémon as rollback evidence when we don't have a strictly newer save counter/playtime,
      // or mark conflicting if save counter/playtime did advance.
      if (source !== "editor" && !hasNewerSignal) {
        isPossibleRollback = true;
        reasons.push(`Total Pokémon in save decreased (${prevMonCount} → ${nextMonCount}).`);
      }
    }
    comparisons.push({
      signal: "pokemonCount",
      label: "Pokémon in save",
      previous: String(prevMonCount),
      incoming: String(nextMonCount),
      status,
    });
  }

  // 7. Max Pokémon level & total EXP (valuable rollback signals on Gens 5-9 without save counter)
  recordNumericComparison(
    "maxLevel",
    "Highest level",
    last?.maxLevel,
    incomingStats.maxLevel,
    (v) => `Lv. ${v}`,
    (p, n) => `Highest Pokémon level dropped (Lv. ${p} → Lv. ${n}).`,
    source !== "editor",
  );

  if (last?.pcBoxesComplete && incomingStats.pcBoxesComplete) {
    recordNumericComparison(
      "totalExp",
      "Total EXP",
      last.totalExp,
      incomingStats.totalExp,
      (v) => v.toLocaleString(),
      (p, n) => `Total team & box EXP dropped (${p.toLocaleString()} → ${n.toLocaleString()}).`,
      source !== "editor",
    );
  }

  // 8. Per-Pokémon level regression on matched records (works even before lastSave existed)
  if (source !== "editor" && levelRegressions.length > 0) {
    isPossibleRollback = true;
    hasOlderSignal = true;
    for (const reg of levelRegressions.slice(0, 3)) {
      reasons.push(`${reg.name} dropped from Lv. ${reg.prevLevel} to Lv. ${reg.incomingLevel}.`);
    }
    if (levelRegressions.length > 3) {
      reasons.push(`And ${levelRegressions.length - 3} more Pokémon lost levels.`);
    }
  }

  const hasConflictingSignals = source !== "editor" && hasNewerSignal && hasOlderSignal;
  if (hasConflictingSignals) {
    isPossibleRollback = true;
    reasons.push("Progress signals disagree — some indicators advanced while others went backward.");
  }

  const severity =
    isTrainerMismatch || isPossibleRollback || hasConflictingSignals || isGameMismatch
      ? "conflict"
      : isDuplicateFile
        ? "info"
        : "none";

  return {
    isDuplicateFile,
    isTrainerMismatch,
    isGameMismatch,
    isPossibleRollback,
    hasConflictingSignals,
    severity,
    reasons,
    comparisons,
  };
}

export function buildSaveSyncPlan(
  parsed: ParsedSaveFile,
  bundle: GameBundle,
  run: RunState,
  options: SaveSyncOptions = { syncBadges: true, graveBoxIndex: null, includeBoxes: true },
): SaveSyncPlan {
  const { speciesLookup, locationLookup, starterLineMap, dexIndex } = getBundleReconcileCache(bundle);
  const sameEvoFamily = (a: string | null | undefined, b: string | null | undefined): boolean => {
    if (!a || !b) return false;
    if (a === b) return true;
    const ra = dexIndex.familyRootByPokemon[a];
    const rb = dexIndex.familyRootByPokemon[b];
    return Boolean(ra && rb && ra === rb);
  };

  const pcBoxesComplete = options.includeBoxes && parsed.pcBoxesComplete !== false;
  const allMons = options.includeBoxes ? [...parsed.party, ...parsed.boxes] : [...parsed.party];

  // Count base saveIdentity occurrences in incoming save & existing run to detect Gen 1–2 (and clone) collisions.
  const incomingBaseIdCounts = new Map<string, number>();
  for (const mon of allMons) {
    const base = getBaseSaveIdentity(mon.saveIdentity);
    incomingBaseIdCounts.set(base, (incomingBaseIdCounts.get(base) ?? 0) + 1);
  }

  const existingEntries = Object.entries(run.encounters);
  const byIdentity = new Map<string, EncounterRecord>();
  const existingBaseIdToRecords = new Map<string, EncounterRecord[]>();
  const byEncounterId = new Map<string, EncounterRecord>();
  const effectiveEncounterIdOf = (rec: EncounterRecord): string => rec.encounterId ?? makeLegacyEncounterId(rec.locationId);

  for (const [, rec] of existingEntries) {
    byEncounterId.set(effectiveEncounterIdOf(rec), rec);
    if (rec.saveIdentity) {
      byIdentity.set(rec.saveIdentity, rec);
      const base = getBaseSaveIdentity(rec.saveIdentity);
      const list = existingBaseIdToRecords.get(base) ?? [];
      list.push(rec);
      existingBaseIdToRecords.set(base, list);
    }
  }

  const confirmedMatches = run.confirmedSaveMatches ?? {};
  const confirmedByBaseId = new Map<string, ConfirmedSaveMatch[]>();
  for (const match of Object.values(confirmedMatches)) {
    const base = getBaseSaveIdentity(match.saveIdentity);
    const list = confirmedByBaseId.get(base) ?? [];
    list.push(match);
    confirmedByBaseId.set(base, list);
  }

  const existingStarterForPrecount = run.encounters[STARTER_LOCATION_ID] ?? run.encounters[BUNDLE_STARTER_LOCATION_ID] ?? null;

  // Pre-count how many unmatched incoming mons map to the same starter line or resolved met location.
  const starterLineIncomingCounts = new Map<string, number>();
  const resolvedLocIncomingCounts = new Map<string, number>();
  const resolvedMonMeta = allMons.map((mon) => {
    const speciesHit = resolveSavePokemonSpecies(mon, bundle, speciesLookup);
    if (!speciesHit) return null;
    const { slug: pokemonSlug, entry: pokemonEntry } = speciesHit;
    const rawMetSlug = resolveRawMetLocationSlug(parsed, mon.metLocationId);
    const resolvedLocId = rawMetSlug ? (locationLookup.get(rawMetSlug) ?? locationLookup.get(stripRegion(rawMetSlug)) ?? null) : null;
    const starterBase = starterLineMap.get(pokemonSlug) ?? null;
    const baseId = getBaseSaveIdentity(mon.saveIdentity);
    const hasExactOrBaseIdHit = Boolean(byIdentity.get(mon.saveIdentity) || confirmedMatches[mon.saveIdentity] || (existingBaseIdToRecords.get(baseId)?.length ?? 0) > 0);
    const obtainableLocIds = new Set<string>(
      (dexIndex.pokemonObtainableLocations[pokemonSlug] ?? [])
        .map((loc) => loc.locationId)
        .filter((id) => id !== BUNDLE_STARTER_LOCATION_ID && Boolean(bundle.locations[id]?.is_encounter_area)),
    );
    const willClaimStarterSlot = Boolean(
      starterBase &&
        (!existingStarterForPrecount ||
          (existingStarterForPrecount.outcome === "caught" &&
            !existingStarterForPrecount.saveIdentity &&
            existingStarterForPrecount.pokemonSlug &&
            starterLineMap.get(existingStarterForPrecount.pokemonSlug) === starterBase)),
    );
    if (!hasExactOrBaseIdHit) {
      if (starterBase) starterLineIncomingCounts.set(starterBase, (starterLineIncomingCounts.get(starterBase) ?? 0) + 1);
      if (resolvedLocId && !willClaimStarterSlot) {
        resolvedLocIncomingCounts.set(resolvedLocId, (resolvedLocIncomingCounts.get(resolvedLocId) ?? 0) + 1);
      }
    }
    return { mon, pokemonSlug, pokemonEntry, rawMetSlug, resolvedLocId, starterBase, baseId, obtainableLocIds, hasExactOrBaseIdHit };
  });

  // Shared resolvedLocId priority: within each group of unmatched incoming Pokémon mapping to the
  // same resolvedLocId, process Pokémon obtainable at that location before those that aren't.
  const orderedMonMeta = [...resolvedMonMeta];
  const unmatchedIndicesByLoc = new Map<string, number[]>();
  for (let i = 0; i < orderedMonMeta.length; i += 1) {
    const meta = orderedMonMeta[i];
    if (!meta || meta.hasExactOrBaseIdHit || !meta.resolvedLocId) continue;
    const list = unmatchedIndicesByLoc.get(meta.resolvedLocId) ?? [];
    list.push(i);
    unmatchedIndicesByLoc.set(meta.resolvedLocId, list);
  }
  for (const [locId, indices] of unmatchedIndicesByLoc.entries()) {
    if (indices.length < 2) continue;
    const matching = indices.filter((idx) => orderedMonMeta[idx]!.obtainableLocIds.has(locId));
    if (matching.length === 0 || matching.length === indices.length) continue;
    const nonMatching = indices.filter((idx) => !orderedMonMeta[idx]!.obtainableLocIds.has(locId));
    const reordered = [...matching, ...nonMatching].map((idx) => orderedMonMeta[idx]);
    for (let k = 0; k < indices.length; k += 1) {
      orderedMonMeta[indices[k]!] = reordered[k]!;
    }
  }

  const claimed = new Set<string>();
  const resolveCanonicalLocation = (
    resolvedLocId: string | null,
    obtainableLocIds: ReadonlySet<string>,
  ): string | null => {
    const isOpen = (id: string) => !claimed.has(id) && !run.encounters[id];
    const findUniqueNearby = (locId: string): string | null => {
      const matches: string[] = [];
      for (const nb of bundle.locations[locId]?.nearby ?? []) {
        const nbId = nb.location_id;
        if (
          nbId !== locId &&
          nbId !== BUNDLE_STARTER_LOCATION_ID &&
          bundle.locations[nbId]?.is_encounter_area &&
          obtainableLocIds.has(nbId) &&
          isOpen(nbId) &&
          !matches.includes(nbId)
        ) {
          matches.push(nbId);
        }
      }
      return matches.length === 1 ? matches[0]! : null;
    };

    if (resolvedLocId) {
      if (isOpen(resolvedLocId)) {
        if (obtainableLocIds.has(resolvedLocId)) return resolvedLocId;
        return findUniqueNearby(resolvedLocId) ?? resolvedLocId;
      }
      return findUniqueNearby(resolvedLocId);
    }

    if (obtainableLocIds.size === 1) {
      const [onlyLoc] = obtainableLocIds;
      if (onlyLoc && isOpen(onlyLoc)) return onlyLoc;
    }
    return null;
  };
  const identitylessCaughtEntries = existingEntries.filter(
    ([, rec]) => rec.outcome === "caught" && !rec.saveIdentity,
  );
  const items: SaveSyncDiffItem[] = [];
  const boxedDeaths: string[] = [];
  const ambiguousMatches: AmbiguousSaveMatch[] = [];
  const partyOrder: string[] = [];
  const levelRegressions: Array<{ name: string; prevLevel: number; incomingLevel: number }> = [];
  const nowIso = new Date().toISOString();
  let customCounter = 1;
  let lockedFieldsPreservedCount = 0;

  for (const meta of orderedMonMeta) {
    if (!meta) continue;
    const { mon, pokemonSlug, pokemonEntry, rawMetSlug, resolvedLocId, starterBase, baseId, obtainableLocIds } = meta;
    const level = mon.level ?? levelFromExp(mon.exp, pokemonEntry.growth_rate);
    const trimmedNick = mon.nickname.trim();
    const nickname =
      !trimmedNick ||
      trimmedNick.toLowerCase() === pokemonEntry.display_name.toLowerCase() ||
      trimmedNick.toLowerCase() === pokemonEntry.name.toLowerCase()
        ? ""
        : trimmedNick;
    const lowerNick = nickname.toLowerCase();

    const isStarterClaimed = claimed.has(STARTER_LOCATION_ID) || claimed.has(BUNDLE_STARTER_LOCATION_ID);
    const existingStarter = run.encounters[STARTER_LOCATION_ID] ?? run.encounters[BUNDLE_STARTER_LOCATION_ID] ?? null;

    const incomingBaseCount = incomingBaseIdCounts.get(baseId) ?? 1;
    const existingBaseRecords = (existingBaseIdToRecords.get(baseId) ?? []).filter((r) => !claimed.has(r.locationId));
    const confirmedBaseList = (confirmedByBaseId.get(baseId) ?? []).filter((m) => {
      const rec = byEncounterId.get(m.encounterId);
      return Boolean(rec && rec.outcome === "caught" && !claimed.has(rec.locationId));
    });
    const isIdentityCollision = incomingBaseCount > 1 || existingBaseRecords.length > 1 || confirmedBaseList.length > 1;

    let matched: EncounterRecord | null = null;
    let matchConfidence: SaveMatchConfidence = "new";
    let ambiguityReason: string | null = null;
    const candidatesByLoc = new Map<string, AmbiguousMatchCandidate>();

    const addCandidate = (rec: EncounterRecord, reason: string, score: number) => {
      if (rec.outcome !== "caught" || claimed.has(rec.locationId)) return;
      const existingCand = candidatesByLoc.get(rec.locationId);
      if (!existingCand || score > existingCand.score) {
        candidatesByLoc.set(rec.locationId, {
          encounterId: effectiveEncounterIdOf(rec),
          locationId: rec.locationId,
          pokemonSlug: rec.pokemonSlug,
          nickname: rec.nickname,
          level: rec.level,
          status: rec.status,
          reason,
          score,
        });
      }
    };

    if (isIdentityCollision) {
      // Identity collision (e.g. Gen 1–2 identical OTID+DVs+OT hash): never silently auto-match; ask player!
      for (const rec of existingBaseRecords) {
        const speciesMatch = sameEvoFamily(rec.pokemonSlug, pokemonSlug);
        const nickMatch = Boolean(lowerNick && rec.nickname.trim().toLowerCase() === lowerNick);
        const score = 80 + (speciesMatch ? 15 : 0) + (nickMatch ? 10 : 0);
        addCandidate(
          rec,
          speciesMatch
            ? "Same Gen 1–2 save identity (collision) · same species line"
            : "Same save identity (collision)",
          score,
        );
      }
      for (const cm of confirmedBaseList) {
        const rec = byEncounterId.get(cm.encounterId);
        if (rec) {
          addCandidate(rec, "Previously confirmed match (identity now ambiguous)", 85);
        }
      }
      for (const [, rec] of identitylessCaughtEntries) {
        if (claimed.has(rec.locationId)) continue;
        if (sameEvoFamily(rec.pokemonSlug, pokemonSlug)) addCandidate(rec, "Same evolutionary line", 55);
        else if (lowerNick && rec.nickname.trim().toLowerCase() === lowerNick) addCandidate(rec, "Same nickname", 50);
      }
      if (candidatesByLoc.size > 0) {
        ambiguityReason =
          parsed.generation <= 2
            ? "Multiple Pokémon share the same Gen 1–2 trainer/DV identity — choose which tracker entry this Pokémon belongs to."
            : "Multiple Pokémon share the same save identity — choose which tracker entry this Pokémon belongs to.";
      }
    } else {
      // Tier 1: Confirmed match memory
      const exactConfirmed = confirmedMatches[mon.saveIdentity] ?? confirmedBaseList[0] ?? null;
      if (exactConfirmed) {
        const target = byEncounterId.get(exactConfirmed.encounterId);
        if (target && target.outcome === "caught" && !claimed.has(target.locationId)) {
          const driftedGen12 =
            parsed.generation <= 2 &&
            Boolean(exactConfirmed.pokemonSlug) &&
            !sameEvoFamily(exactConfirmed.pokemonSlug, pokemonSlug) &&
            !sameEvoFamily(target.pokemonSlug, pokemonSlug);
          if (driftedGen12) {
            addCandidate(target, "Previously confirmed Gen 1–2 identity (different species now)", 70);
            ambiguityReason = "This Gen 1–2 save identity was previously matched to a different species — confirm whether it is the same Pokémon or a new catch.";
          } else {
            matched = target;
            matchConfidence = "confirmed";
          }
        }
      }

      // Tier 2: Unique existing saveIdentity
      if (!matched && !ambiguityReason) {
        const idHit = byIdentity.get(mon.saveIdentity) ?? (existingBaseRecords.length === 1 ? existingBaseRecords[0] : undefined);
        if (idHit && idHit.outcome === "caught" && !claimed.has(idHit.locationId)) {
          const driftedGen12 =
            parsed.generation <= 2 &&
            Boolean(idHit.pokemonSlug) &&
            !sameEvoFamily(idHit.pokemonSlug, pokemonSlug);
          if (driftedGen12) {
            addCandidate(idHit, "Same Gen 1–2 identity (different species)", 70);
            ambiguityReason = "This Gen 1–2 save identity matches an entry with a different species — confirm whether to link them or create a new entry.";
          } else {
            matched = idHit;
            matchConfidence = "identity";
          }
        }
      }

      // Tier 3: Unambiguous starter line
      if (!matched && !ambiguityReason && starterBase && existingStarter?.outcome === "caught" && !existingStarter.saveIdentity && !claimed.has(existingStarter.locationId) && existingStarter.pokemonSlug && starterLineMap.get(existingStarter.pokemonSlug) === starterBase) {
        if ((starterLineIncomingCounts.get(starterBase) ?? 1) === 1) {
          matched = existingStarter;
          matchConfidence = "starter";
        } else {
          addCandidate(existingStarter, "Starter line (multiple starters in save)", 75);
          ambiguityReason = "Multiple Pokémon from your starter line are in this save — choose which one is your starter.";
        }
      }

      // Tier 4: Compatible encounter location (when unique & compatible)
      if (!matched && !ambiguityReason && resolvedLocId && !starterBase) {
        const atLoc = run.encounters[resolvedLocId];
        if (atLoc?.outcome === "caught" && !atLoc.saveIdentity && !claimed.has(atLoc.locationId)) {
          const locCount = resolvedLocIncomingCounts.get(resolvedLocId) ?? 1;
          const speciesCompat = atLoc.pokemonSlug === null || sameEvoFamily(atLoc.pokemonSlug, pokemonSlug);
          const nickCompat = Boolean(lowerNick && atLoc.nickname.trim().toLowerCase() === lowerNick);
          // Also check if other unclaimed identity-less entries share the same species or nickname!
          const otherPlausible = identitylessCaughtEntries.filter(
            ([locId, rec]) =>
              locId !== atLoc.locationId &&
              !claimed.has(locId) &&
              (sameEvoFamily(rec.pokemonSlug, pokemonSlug) ||
                (lowerNick.length > 0 && rec.nickname.trim().toLowerCase() === lowerNick)),
          );
          if (locCount === 1 && (speciesCompat || nickCompat) && otherPlausible.length === 0) {
            matched = atLoc;
            matchConfidence = "location";
          } else {
            addCandidate(atLoc, speciesCompat ? "Same encounter location & species line" : "Same encounter location (different species)", speciesCompat ? 85 : 65);
            for (const [, other] of otherPlausible) {
              const reasonsList: string[] = [];
              if (sameEvoFamily(other.pokemonSlug, pokemonSlug)) reasonsList.push("same species line");
              if (lowerNick.length > 0 && other.nickname.trim().toLowerCase() === lowerNick) reasonsList.push("same nickname");
              addCandidate(other, `Matches ${reasonsList.join(" & ")}`, 70);
            }
            ambiguityReason = otherPlausible.length > 0
              ? "Multiple tracker entries could match this Pokémon — choose the right one or create a new entry."
              : locCount > 1
                ? "Multiple Pokémon in this save were met at the same location — choose which tracker entry fits."
                : "An encounter is already logged at this location with a different species — confirm whether to merge or create a new entry.";
          }
        }
      }

      // Tier 5: Species-only or nickname-only plausible matches -> always ask player!
      if (!matched) {
        for (const [, rec] of identitylessCaughtEntries) {
          if (claimed.has(rec.locationId)) continue;
          const speciesExact = rec.pokemonSlug === pokemonSlug;
          const familyHit = !speciesExact && sameEvoFamily(rec.pokemonSlug, pokemonSlug);
          const nickHit = lowerNick.length > 0 && rec.nickname.trim().toLowerCase() === lowerNick;
          if (speciesExact || familyHit || nickHit) {
            const parts: string[] = [];
            let score = 40;
            if (nickHit) { parts.push("same nickname"); score += 25; }
            if (speciesExact) { parts.push("same species"); score += 20; }
            else if (familyHit) { parts.push("same evolutionary line"); score += 15; }
            addCandidate(rec, `Matches ${parts.join(" & ")}`, score);
          }
        }
        if (candidatesByLoc.size > 0 && !ambiguityReason) {
          ambiguityReason =
            candidatesByLoc.size > 1
              ? "Several existing tracker entries could match this Pokémon — choose one or create a new entry."
              : "Only species or nickname matched an existing tracker entry — confirm whether this is the same Pokémon or a new catch.";
        }
      }
    }

    const candidates = Array.from(candidatesByLoc.values()).sort((a, b) => b.score - a.score || a.locationId.localeCompare(b.locationId));
    const isAmbiguous = !matched && candidates.length > 0;
    if (isAmbiguous) {
      matchConfidence = "ambiguous";
    }

    let targetLocationId: string;
    let relocatedFromLocationId: string | undefined;
    let needsCustomLocation = false;
    let customLocationName: string | null = null;

    if (matched) {
      targetLocationId = matched.locationId;
      if (matched.locationId.startsWith("save-import-")) {
        const canTakeStarter = starterBase !== null && !isStarterClaimed && !existingStarter;
        const canonicalLoc = canTakeStarter
          ? STARTER_LOCATION_ID
          : resolveCanonicalLocation(resolvedLocId, obtainableLocIds);
        if (
          canonicalLoc &&
          canonicalLoc !== matched.locationId &&
          !claimed.has(canonicalLoc) &&
          !run.encounters[canonicalLoc] &&
          (canonicalLoc === STARTER_LOCATION_ID || canonicalLoc in bundle.locations)
        ) {
          targetLocationId = canonicalLoc;
          relocatedFromLocationId = matched.locationId;
        }
      }
    } else if (starterBase !== null && !isStarterClaimed && !existingStarter) {
      targetLocationId = STARTER_LOCATION_ID;
    } else {
      const canonicalLoc = resolveCanonicalLocation(resolvedLocId, obtainableLocIds);
      if (canonicalLoc) {
        targetLocationId = canonicalLoc;
      } else if (mon.isParty && mon.partySlot === 0 && !isStarterClaimed && !existingStarter) {
        targetLocationId = STARTER_LOCATION_ID;
      } else {
        const baseName = rawMetSlug ? titleCaseSlug(rawMetSlug) : mon.isParty ? `Party Slot ${(mon.partySlot ?? 0) + 1}` : `Box ${(mon.boxIndex ?? 0) + 1}`;
        while (claimed.has(`save-import-${pokemonSlug}-${customCounter}`) || run.encounters[`save-import-${pokemonSlug}-${customCounter}`]) customCounter += 1;
        targetLocationId = `save-import-${pokemonSlug}-${customCounter++}`;
        needsCustomLocation = true;
        customLocationName = `${baseName} (${pokemonEntry.display_name})`;
      }
    }
    claimed.add(targetLocationId);
    if (relocatedFromLocationId) claimed.add(relocatedFromLocationId);

    const { record: nextRecord, lockedFieldsPreserved, rawIncomingLevel } = buildReconciledRecord({
      parsed,
      bundle,
      mon,
      pokemonSlug,
      pokemonEntry,
      targetLocationId,
      matched,
      options,
      nowIso,
    });
    if (relocatedFromLocationId && matched && !nextRecord.encounterId) {
      nextRecord.encounterId = matched.encounterId ?? makeLegacyEncounterId(matched.locationId);
    }
    lockedFieldsPreservedCount += lockedFieldsPreserved.length;

    if (
      matched &&
      !matched.lockedFields?.level &&
      matched.level !== null &&
      rawIncomingLevel < matched.level
    ) {
      levelRegressions.push({
        name: matched.nickname.trim() || pokemonEntry.display_name,
        prevLevel: matched.level,
        incomingLevel: rawIncomingLevel,
      });
    }

    // Runs remember party vs. box, but not which PC box. A rename or decoder
    // change can look like a deposit, so review deaths of already boxed Pokémon.
    if (matched?.status === "box" && nextRecord.status === "dead") {
      boxedDeaths.push(nextRecord.nickname || pokemonEntry.display_name);
    }
    if (nextRecord.status === "party" && partyOrder.length < 6) partyOrder.push(targetLocationId);
    const changes = matched ? describeChanges(matched, nextRecord, bundle) : [`Lv. ${level}${mon.isParty ? " · Party" : ""}`];
    if (relocatedFromLocationId && matched) {
      const oldLocName =
        run.customLocations?.find((l) => l.id === relocatedFromLocationId)?.name ??
        titleCaseSlug(relocatedFromLocationId);
      const newLocName =
        targetLocationId === STARTER_LOCATION_ID
          ? "Starter"
          : (bundle.locations[targetLocationId]?.name ?? titleCaseSlug(targetLocationId));
      changes.unshift(`Location: ${oldLocName} → ${newLocName}`);
    }

    const diffItem: SaveSyncDiffItem = {
      id: mon.saveIdentity,
      kind: !matched ? "added" : (changes.length > 0 || matched.saveIdentity !== nextRecord.saveIdentity ? "updated" : "unchanged"),
      source: mon,
      record: nextRecord,
      previousRecord: matched,
      changes,
      needsCustomLocation,
      customLocationName,
      matchConfidence,
      lockedFieldsPreserved,
      ...(relocatedFromLocationId ? { relocatedFromLocationId } : {}),
    };
    items.push(diffItem);

    if (isAmbiguous) {
      const top = candidates[0]!;
      const suggestedTarget =
        candidates.length === 1 && top.score >= 70
          ? top.locationId
          : isIdentityCollision && candidates.length >= 2 && top.score >= (candidates[1]!.score + 10)
            ? top.locationId
            : "new";
      ambiguousMatches.push({
        saveItemId: diffItem.id,
        saveIdentity: mon.saveIdentity,
        source: mon,
        pokemonSlug,
        displayName: pokemonEntry.display_name,
        nickname,
        level,
        reason: ambiguityReason ?? "Confirm whether this Pokémon matches an existing tracker entry.",
        isIdentityCollision,
        candidates,
        suggestedTarget,
      });
    }
  }

  // Missing Pokémon detection: ONLY on complete PC box reads, skip dead / released / never-matched!
  const confirmedEncounterIds = new Set(Object.values(confirmedMatches).map((m) => m.encounterId));
  const missingPokemon: MissingSavePokemon[] = [];
  if (pcBoxesComplete) {
    for (const [locId, rec] of existingEntries) {
      if (rec.outcome !== "caught") continue;
      if (rec.status === "dead" || rec.status === "released") continue;
      const encId = effectiveEncounterIdOf(rec);
      const wasPreviouslyMatched = Boolean(rec.saveIdentity) || confirmedEncounterIds.has(encId);
      if (!wasPreviouslyMatched) continue;
      if (claimed.has(locId)) continue;
      missingPokemon.push({
        encounterId: encId,
        locationId: locId,
        record: rec,
        defaultResolution: "keep",
      });
    }
  }

  const badgesToMark: SaveSyncBadgeItem[] = [];
  const badgesToUnmark: SaveSyncBadgeItem[] = [];
  const storyBossesToMark: SaveSyncBossItem[] = [];
  const explicit = parsed.badgeNumbers ? new Set(parsed.badgeNumbers) : null;
  if (options.syncBadges) {
    const defeatedGyms =
      parsed.badgeCount > 0 || (explicit && explicit.size > 0)
        ? Object.entries(bundle.trainers)
            .filter(([, t]) => t.badge_number !== null && t.badge_number >= 1 && (explicit ? explicit.has(t.badge_number) : t.badge_number <= parsed.badgeCount))
            .sort(([, a], [, b]) => (a.badge_number ?? 99) - (b.badge_number ?? 99))
        : [];
    const defeatedGymIds = new Set(defeatedGyms.map(([id]) => id));

    for (const [trainerId, t] of defeatedGyms) {
      if (!run.beatenTrainers[trainerId]?.beaten) badgesToMark.push({ trainerId, name: t.name, badgeNumber: t.badge_number! });
    }

    for (const [trainerId, t] of Object.entries(bundle.trainers)
      .filter(([id, tr]) => tr.badge_number !== null && tr.badge_number >= 1 && run.beatenTrainers[id]?.beaten && !defeatedGymIds.has(id))
      .sort(([, a], [, b]) => (a.badge_number ?? 99) - (b.badge_number ?? 99))) {
      badgesToUnmark.push({ trainerId, name: t.name, badgeNumber: t.badge_number! });
    }

    const getBossProgressOrder = (t: { story_order?: number | null; boss_order?: number | null }): number | null =>
      t.story_order ?? (t.boss_order != null ? t.boss_order * 10 : null);

    let furthestGymOrder: number | null = null;
    for (const [, t] of defeatedGyms) {
      const order = getBossProgressOrder(t);
      if (order !== null && (furthestGymOrder === null || order > furthestGymOrder)) {
        furthestGymOrder = order;
      }
    }

    if (furthestGymOrder !== null) {
      const effectiveGender = parsed.trainerGender ?? run.playerGender;
      const rivalContext = { beatenTrainers: run.beatenTrainers, playerGender: effectiveGender };
      const excludedRivals = getExcludedRivalCounterparts(bundle, rivalContext);

      let syncedStarterSlug: string | null = null;
      for (const item of items) {
        if (isStarterLocationId(item.record.locationId) && item.record.pokemonSlug) {
          syncedStarterSlug = starterLineMap.get(item.record.pokemonSlug) ?? item.record.pokemonSlug;
          break;
        }
      }
      if (!syncedStarterSlug) {
        const existingStarter =
          run.encounters[BUNDLE_STARTER_LOCATION_ID] ?? run.encounters[STARTER_LOCATION_ID];
        if (existingStarter?.outcome === "caught" && existingStarter.pokemonSlug) {
          syncedStarterSlug =
            starterLineMap.get(existingStarter.pokemonSlug) ?? existingStarter.pokemonSlug;
        }
      }
      const multiGenStarterMatch = getGameStarterSlugs(bundle).length > 3;
      const starterPrimaryType = syncedStarterSlug
        ? bundle.pokemon[syncedStarterSlug]?.types[0]?.toLowerCase()
        : undefined;

      Object.entries(bundle.trainers)
        .filter(([trainerId, t]) => {
          if (t.badge_number !== null || run.beatenTrainers[trainerId]?.beaten) return false;
          const isStoryOrBoss =
            t.is_boss || t.boss_category === "rival" || t.boss_category === "evil_team" || t.boss_category === "story";
          if (!isStoryOrBoss) return false;
          if (t.boss_category === "elite_four" || t.boss_category === "champion" || /elite four|champion/i.test(t.trainer_class)) {
            return false;
          }
          if (isTrainerExcludedByRivalCounterpart(bundle, trainerId, rivalContext, excludedRivals)) {
            return false;
          }
          if (syncedStarterSlug) {
            const variant = getTrainerStarterVariant(trainerId, t, bundle);
            if (variant !== null && variant !== syncedStarterSlug) {
              const variantType = bundle.pokemon[variant]?.types[0]?.toLowerCase();
              const matchesByType =
                multiGenStarterMatch &&
                Boolean(variantType && starterPrimaryType && variantType === starterPrimaryType);
              if (!matchesByType) return false;
            }
          }
          const order = getBossProgressOrder(t);
          return order !== null && order <= furthestGymOrder!;
        })
        .sort(([, a], [, b]) => (getBossProgressOrder(a) ?? 9999) - (getBossProgressOrder(b) ?? 9999) || a.name.localeCompare(b.name))
        .forEach(([trainerId, t]) => {
          storyBossesToMark.push({ trainerId, name: t.name });
        });
    }
  }

  const gameMismatch = getSaveGameMismatchWarning(parsed, bundle);
  const assessment = assessSaveProgress({
    parsed,
    bundle,
    run,
    options,
    gameMismatchWarning: gameMismatch,
    levelRegressions,
  });

  const warnings = gameMismatch ? [gameMismatch] : [];
  if (boxedDeaths.length > 0) {
    const box = parsed.boxMeta.find(b => b.index === options.graveBoxIndex);
    warnings.push(
      `The grave box “${box?.name ?? "Unknown"}” would mark previously boxed Pokémon as dead (${boxedDeaths.join(", ")}). Review these deaths or select Grave Box: None to keep them alive.`,
    );
  }

  const requiresReview =
    boxedDeaths.length > 0 ||
    assessment.isPossibleRollback ||
    assessment.isTrainerMismatch ||
    assessment.isGameMismatch ||
    assessment.hasConflictingSignals ||
    ambiguousMatches.length > 0 ||
    missingPokemon.length > 0;

  return {
    parsed,
    items,
    badgesToMark,
    badgesToUnmark,
    storyBossesToMark,
    partyOrder,
    warnings,
    addedCount: items.filter((i) => i.kind === "added").length,
    updatedCount: items.filter((i) => i.kind === "updated").length,
    unchangedCount: items.filter((i) => i.kind === "unchanged").length,
    assessment,
    ambiguousMatches,
    missingPokemon,
    pcBoxesComplete,
    requiresReview,
    lockedFieldsPreservedCount,
    options,
  };
}

function isDecisionsArg(arg: Record<string, string> | SaveSyncDecisions | undefined): arg is SaveSyncDecisions {
  if (!arg) return false;
  return (
    "rollbackAction" in arg ||
    "matchChoices" in arg ||
    "locationOverrides" in arg ||
    "missingChoices" in arg ||
    "fingerprint" in arg ||
    "separateRunName" in arg
  );
}

/** True when the plan has any tracker-visible changes or unresolved review items. */
export function planHasTrackerChanges(plan: SaveSyncPlan): boolean {
  return (
    plan.addedCount > 0 ||
    plan.updatedCount > 0 ||
    plan.badgesToMark.length > 0 ||
    plan.storyBossesToMark.length > 0 ||
    plan.ambiguousMatches.length > 0 ||
    plan.missingPokemon.length > 0
  );
}

/** True when the plan has a rollback, trainer mismatch, game mismatch, or conflicting progress signals. */
export function needsRollbackChoice(plan: SaveSyncPlan): boolean {
  const { assessment } = plan;
  return (
    assessment.isPossibleRollback ||
    assessment.isTrainerMismatch ||
    assessment.isGameMismatch ||
    assessment.hasConflictingSignals
  );
}

/** Builds safe default decisions for a staged `SaveSyncPlan`. */
export function createInitialSaveSyncDecisions(
  plan: SaveSyncPlan,
  runName: string,
  fingerprint?: SaveFileFingerprintInput,
): SaveSyncDecisions {
  const matchChoices: Record<string, string | "new"> = {};
  const missingChoices: Record<string, MissingPokemonResolution> = {};
  const rollbackRequired = needsRollbackChoice(plan);
  const separateRunSuffix = plan.parsed.trainerName.trim() || plan.parsed.fileName;

  return {
    rollbackAction: rollbackRequired ? "keep-current" : "accept-save",
    separateRunName: `${runName} (${separateRunSuffix})`,
    matchChoices,
    locationOverrides: {},
    missingChoices,
    fingerprint: fingerprint ?? plan.options.fingerprint,
  };
}

/** Validates staged review decisions before applying (e.g. prevents two ambiguous mons from claiming one entry). */
export function validateSaveSyncDecisions(
  plan: SaveSyncPlan,
  decisions: SaveSyncDecisions,
): { valid: boolean; error: string | null } {
  if (decisions.rollbackAction === "keep-current") {
    return { valid: true, error: null };
  }
  if (decisions.rollbackAction === "create-separate-run") {
    if (!decisions.separateRunName?.trim()) {
      return { valid: false, error: "Enter a name for the new separate run." };
    }
    return { valid: true, error: null };
  }

  const chosenTargets = new Map<string, string>();
  for (const amb of plan.ambiguousMatches) {
    const choice = decisions.matchChoices?.[amb.saveItemId];
    if (!choice) return { valid: false, error: "Choose a match or create a new encounter for every uncertain Pokémon." };
    if (choice !== "new") {
      if (chosenTargets.has(choice)) {
        return {
          valid: false,
          error: "Two imported Pokémon cannot be matched to the same existing tracker entry. Pick distinct entries or create a new one.",
        };
      }
      chosenTargets.set(choice, amb.saveItemId);
    }
  }
  const locations = new Set<string>();
  for (const item of plan.items) {
    const match = decisions.matchChoices?.[item.id];
    const location = match && match !== "new" ? match : decisions.locationOverrides?.[item.id] || item.record.locationId;
    if (locations.has(location)) return { valid: false, error: "Choose a different location for each imported Pokémon." };
    locations.add(location);
  }
  for (const missing of plan.missingPokemon) {
    if (!chosenTargets.has(missing.locationId) && !decisions.missingChoices?.[missing.locationId])
      return { valid: false, error: "Choose what happened to each missing Pokémon." };
  }
  return { valid: true, error: null };
}

/** Formats a concise summary label for undo toasts and sync logs. */
export function formatSaveSyncSummaryLabel(
  plan: SaveSyncPlan,
  missingResolutions?: Record<string, MissingPokemonResolution>,
  rollbackAction?: SaveSyncDecisions["rollbackAction"],
): string {
  const totalSynced = plan.addedCount + plan.updatedCount;
  const progressParts: string[] = [];
  if (plan.badgesToMark.length > 0) progressParts.push(`${plan.badgesToMark.length} badge(s)`);
  if (rollbackAction === "accept-save" && plan.badgesToUnmark.length > 0) {
    progressParts.push(`${plan.badgesToUnmark.length} badge(s) unmarked`);
  }
  if (plan.storyBossesToMark.length > 0) progressParts.push(`${plan.storyBossesToMark.length} prior boss(es)`);
  if (missingResolutions) {
    const markedDead = Object.values(missingResolutions).filter((v) => v === "dead").length;
    const markedReleased = Object.values(missingResolutions).filter((v) => v === "released").length;
    if (markedDead > 0) progressParts.push(`${markedDead} marked dead`);
    if (markedReleased > 0) progressParts.push(`${markedReleased} released`);
  }
  const progressSuffix = progressParts.length > 0 ? ` + ${progressParts.join(", ")}` : "";
  if (totalSynced > 0) return `Synced ${totalSynced} Pokémon${progressSuffix} from ${plan.parsed.fileName}`;
  if (progressParts.length > 0) return `Synced ${progressParts.join(" & ")} from ${plan.parsed.fileName}`;
  return `Synced ${plan.parsed.fileName}`;
}

/**
 * Applies a staged `SaveSyncPlan` together with all Phase 2 review decisions:
 * rollback handling (`keep-current` / `accept-save` / `create-separate-run`),
 * ambiguous match choices (remembered in `confirmedSaveMatches`),
 * missing Pokémon resolutions (`dead` / `released` / `keep`),
 * location overrides, field locks, and accepted save fingerprint (`run.lastSave`).
 */
export function applySaveSyncDecisions(
  run: RunState,
  plan: SaveSyncPlan,
  decisions: SaveSyncDecisions = {},
  bundle?: GameBundle,
): ApplySaveSyncResult {
  if (decisions.rollbackAction === "keep-current") {
    return { action: "kept-current", updatedRun: run, summaryLabel: "" };
  }

  const fingerprint = decisions.fingerprint ?? plan.options.fingerprint;

  if (decisions.rollbackAction === "create-separate-run") {
    const fallbackName = `${run.name} (${plan.parsed.trainerName || plan.parsed.fileName})`;
    const freshRun = createNewRun(run.gameId, decisions.separateRunName?.trim() || fallbackName, run.rules);
    if (bundle) {
      const freshPlan = buildSaveSyncPlan(plan.parsed, bundle, freshRun, {
        ...plan.options,
        fingerprint,
      });
      const separateRun = applySaveSyncPlan(freshRun, freshPlan, { fingerprint }, bundle);
      return {
        action: "created-separate-run",
        updatedRun: run,
        separateRun,
        summaryLabel: `Created "${separateRun.name}" from ${plan.parsed.fileName}`,
      };
    }
    const separateRun = applySaveSyncPlan(freshRun, plan, {
      locationOverrides: decisions.locationOverrides,
      fingerprint,
    });
    return {
      action: "created-separate-run",
      updatedRun: run,
      separateRun,
      summaryLabel: `Created "${separateRun.name}" from ${plan.parsed.fileName}`,
    };
  }

  const updatedRun = applySaveSyncPlan(run, plan, decisions, bundle);
  return {
    action: "applied",
    updatedRun,
    summaryLabel: formatSaveSyncSummaryLabel(plan, decisions.missingChoices, decisions.rollbackAction),
  };
}

export function applySaveSyncPlan(
  run: RunState,
  plan: SaveSyncPlan,
  overridesOrDecisions?: Record<string, string> | SaveSyncDecisions,
  bundle?: GameBundle,
): RunState {
  const decisions: SaveSyncDecisions = isDecisionsArg(overridesOrDecisions)
    ? overridesOrDecisions
    : { locationOverrides: overridesOrDecisions };

  if (decisions.rollbackAction === "keep-current") {
    return run;
  }

  const locationOverrides = decisions.locationOverrides;
  const matchChoices = decisions.matchChoices ?? {};
  const missingChoices = decisions.missingChoices ?? {};
  const fingerprint = decisions.fingerprint ?? plan.options.fingerprint;

  const nextEncounters: Record<string, EncounterRecord> = { ...run.encounters };
  const nextCustomLocations: CustomLocation[] = [...(run.customLocations ?? [])];
  const existingCustomIds = new Set(nextCustomLocations.map((loc) => loc.id));
  const nextConfirmedMatches: Record<string, ConfirmedSaveMatch> = { ...(run.confirmedSaveMatches ?? {}) };
  const nextPartyOrder: string[] = [];
  const matchedLocations = new Set<string>();
  const nowIso = new Date().toISOString();
  const speciesLookup = bundle ? getBundleReconcileCache(bundle).speciesLookup : null;

  const ambiguousById = new Map(plan.ambiguousMatches.map((m) => [m.saveItemId, m]));

  for (const item of plan.items) {
    const ambiguous = ambiguousById.get(item.id);
    const chosenMatch = ambiguous ? matchChoices[item.id] : undefined;

    if (ambiguous && chosenMatch && chosenMatch !== "new" && nextEncounters[chosenMatch]?.outcome === "caught" && !matchedLocations.has(chosenMatch)) {
      const targetRec = nextEncounters[chosenMatch]!;
      const stableEncounterId = targetRec.encounterId ?? makeLegacyEncounterId(chosenMatch);
      const targetWithId: EncounterRecord = { ...targetRec, encounterId: stableEncounterId };

      let reconciled: EncounterRecord;
      if (bundle && speciesLookup) {
        const hit = resolveSavePokemonSpecies(item.source, bundle, speciesLookup);
        if (hit) {
          reconciled = buildReconciledRecord({
            parsed: plan.parsed,
            bundle,
            mon: item.source,
            pokemonSlug: hit.slug,
            pokemonEntry: hit.entry,
            targetLocationId: chosenMatch,
            matched: targetWithId,
            options: plan.options,
            nowIso,
          }).record;
        } else {
          reconciled = mergeRespectingLocks(
            targetWithId,
            item.record,
            chosenMatch,
            isLegacyGen4DefaultNickname(plan.parsed.generation, item.record.nickname, item.source.nickname, targetWithId.nickname),
          );
        }
      } else {
        reconciled = mergeRespectingLocks(
          targetWithId,
          item.record,
          chosenMatch,
          isLegacyGen4DefaultNickname(plan.parsed.generation, item.record.nickname, item.source.nickname, targetWithId.nickname),
        );
      }

      nextEncounters[chosenMatch] = reconciled;
      matchedLocations.add(chosenMatch);
      nextConfirmedMatches[item.source.saveIdentity] = {
        saveIdentity: item.source.saveIdentity,
        encounterId: stableEncounterId,
        ...(reconciled.pokemonSlug ? { pokemonSlug: reconciled.pokemonSlug } : {}),
        confirmedAt: nowIso,
      };
      if (reconciled.status === "party" && nextPartyOrder.length < 6) nextPartyOrder.push(chosenMatch);
      continue;
    }

    const requestedOverride = locationOverrides?.[item.id];
    // A location override must never overwrite a caught encounter that belongs to a different synced
    // Pokémon. Merging into a manually logged (identity-less) record is allowed, but keeps its death & locks.
    const overrideTarget = requestedOverride ? nextEncounters[requestedOverride] : undefined;
    const targetIsCaught = overrideTarget?.outcome === "caught";
    const overrideLocId = requestedOverride && !(targetIsCaught && overrideTarget.saveIdentity && overrideTarget.saveIdentity !== item.record.saveIdentity)
      ? requestedOverride
      : undefined;
    const finalLocationId = overrideLocId || item.record.locationId;
    if (item.relocatedFromLocationId && finalLocationId !== item.relocatedFromLocationId) {
      delete nextEncounters[item.relocatedFromLocationId];
      const removeIdx = nextCustomLocations.findIndex((loc) => loc.id === item.relocatedFromLocationId);
      if (removeIdx !== -1 && !nextEncounters[item.relocatedFromLocationId]) {
        nextCustomLocations.splice(removeIdx, 1);
        existingCustomIds.delete(item.relocatedFromLocationId);
      }
    }
    const mergedInto = overrideLocId && targetIsCaught ? overrideTarget : undefined;
    const record: EncounterRecord = mergedInto
      ? mergeRespectingLocks(
          { ...mergedInto, encounterId: mergedInto.encounterId ?? makeLegacyEncounterId(finalLocationId) },
          item.record,
          finalLocationId,
          isLegacyGen4DefaultNickname(plan.parsed.generation, item.record.nickname, item.source.nickname, mergedInto.nickname) ||
            (!item.record.nickname &&
              isDefaultSpeciesNickname(
                mergedInto.nickname,
                item.record.pokemonSlug && bundle ? bundle.pokemon[item.record.pokemonSlug] : undefined,
                mergedInto.pokemonSlug,
                bundle,
              )),
        )
      : {
          ...item.record,
          locationId: finalLocationId,
          encounterId: item.record.encounterId ?? item.previousRecord?.encounterId ?? generateEncounterId(),
        };
    nextEncounters[finalLocationId] = record;
    matchedLocations.add(finalLocationId);

    // Keep confirmed match metadata fresh when a previously confirmed Pokémon evolves or moves.
    if (item.matchConfidence === "confirmed" && record.encounterId && nextConfirmedMatches[item.source.saveIdentity]) {
      nextConfirmedMatches[item.source.saveIdentity] = {
        ...nextConfirmedMatches[item.source.saveIdentity]!,
        encounterId: record.encounterId,
        ...(record.pokemonSlug ? { pokemonSlug: record.pokemonSlug } : {}),
      };
    }

    if (record.status === "party" && nextPartyOrder.length < 6) nextPartyOrder.push(finalLocationId);
    if (!overrideLocId && item.needsCustomLocation && item.customLocationName && !existingCustomIds.has(finalLocationId)) {
      existingCustomIds.add(finalLocationId);
      nextCustomLocations.push({ id: finalLocationId, name: item.customLocationName });
    }
  }

  // Apply missing Pokémon resolutions for complete PC reads (skip any location claimed via matchChoices).
  for (const missing of plan.missingPokemon) {
    if (matchedLocations.has(missing.locationId)) continue;
    const rec = nextEncounters[missing.locationId];
    if (!rec || rec.outcome !== "caught") continue;
    const resolution: MissingPokemonResolution = missingChoices[missing.locationId] ?? missing.defaultResolution;
    if (resolution === "dead") {
      nextEncounters[missing.locationId] = { ...rec, status: "dead" };
    } else if (resolution === "released") {
      nextEncounters[missing.locationId] = { ...rec, status: "released" };
    }
    // "keep" preserves the record in the tracker (party normalization below moves stale party mons to box if needed).
  }

  if (nextPartyOrder.length > 0) {
    const activePartySet = new Set(nextPartyOrder);
    for (const [locId, rec] of Object.entries(nextEncounters)) {
      if (rec.outcome === "caught" && rec.status === "party" && !activePartySet.has(locId)) {
        nextEncounters[locId] = { ...rec, status: "box" };
      }
    }
  }

  const nextBeatenTrainers = { ...run.beatenTrainers };
  for (const badge of plan.badgesToMark) {
    const prev = nextBeatenTrainers[badge.trainerId];
    nextBeatenTrainers[badge.trainerId] = { ...prev, beaten: true, beatenAt: prev?.beatenAt ?? nowIso };
  }
  if (decisions.rollbackAction === "accept-save") {
    for (const badge of plan.badgesToUnmark) {
      const prev = nextBeatenTrainers[badge.trainerId];
      if (prev?.beaten) {
        nextBeatenTrainers[badge.trainerId] = { ...prev, beaten: false };
      }
    }
  }
  for (const boss of plan.storyBossesToMark) {
    const prev = nextBeatenTrainers[boss.trainerId];
    nextBeatenTrainers[boss.trainerId] = { ...prev, beaten: true, beatenAt: prev?.beatenAt ?? nowIso };
  }

  const nextPlayerGender = plan.parsed.trainerGender ?? run.playerGender;
  let nextLastSave = run.lastSave;
  if (fingerprint) {
    nextLastSave = bundle
      ? buildAcceptedSaveFingerprint(plan.parsed, fingerprint, bundle, plan.options, nowIso)
      : {
          hash: fingerprint.hash,
          fileName: fingerprint.fileName ?? plan.parsed.fileName,
          byteLength: fingerprint.byteLength,
          acceptedAt: nowIso,
          generation: plan.parsed.generation,
          gameHint: plan.parsed.gameHint,
          gameHintLabel: plan.parsed.gameHintLabel,
          trainerName: plan.parsed.trainerName,
          trainerId: plan.parsed.trainerId,
          secretId: plan.parsed.secretId ?? null,
          saveCounter: plan.parsed.saveCounter ?? null,
          playtimeSeconds: plan.parsed.playtimeSeconds ?? null,
          badgeCount: plan.parsed.badgeCount,
          totalPokemonCount: plan.pcBoxesComplete ? plan.parsed.party.length + plan.parsed.boxes.length : null,
          maxLevel: plan.items.reduce<number | null>((acc, i) => (i.record.level != null && (acc === null || i.record.level > acc) ? i.record.level : acc), null),
          totalExp: null,
          pcBoxesComplete: plan.pcBoxesComplete,
        };
  }

  const hasConfirmed = Object.keys(nextConfirmedMatches).length > 0;
  return {
    ...run,
    encounters: nextEncounters,
    beatenTrainers: nextBeatenTrainers,
    ...(nextPlayerGender !== undefined ? { playerGender: nextPlayerGender } : {}),
    ...(run.customLocations !== undefined || nextCustomLocations.length > 0 ? { customLocations: nextCustomLocations } : {}),
    partyOrder: nextPartyOrder.length > 0 ? nextPartyOrder : run.partyOrder,
    ...(hasConfirmed ? { confirmedSaveMatches: nextConfirmedMatches } : {}),
    ...(nextLastSave !== undefined ? { lastSave: nextLastSave } : {}),
  };
}

function mergeRespectingLocks(
  existing: EncounterRecord,
  incoming: EncounterRecord,
  finalLocationId: string,
  clearLegacyNickname = false,
): EncounterRecord {
  const locks = existing.lockedFields;
  const cleanLocks = normalizeFieldLocks(locks);
  return {
    ...incoming,
    encounterId: existing.encounterId ?? makeLegacyEncounterId(finalLocationId),
    locationId: finalLocationId,
    caughtAt: existing.caughtAt,
    deathNote: existing.deathNote,
    pokemonSlug: locks?.pokemonSlug ? existing.pokemonSlug : incoming.pokemonSlug,
    nickname: locks?.nickname ? existing.nickname : (incoming.nickname || (clearLegacyNickname ? "" : existing.nickname)),
    level: locks?.level ? existing.level : incoming.level,
    ability: locks?.ability ? existing.ability : incoming.ability,
    nature: locks?.nature ? existing.nature : incoming.nature,
    heldItem: locks?.heldItem ? existing.heldItem : incoming.heldItem,
    moves: locks?.moves ? [...(existing.moves ?? [])] : incoming.moves,
    ivs: locks?.ivs ? (existing.ivs ? { ...existing.ivs } : incoming.ivs) : incoming.ivs,
    evs: locks?.evs ? (existing.evs ? { ...existing.evs } : incoming.evs) : incoming.evs,
    ...(existing.status === "dead" ? { status: "dead" as const } : {}),
    ...(cleanLocks ? { lockedFields: cleanLocks } : {}),
  };
}
