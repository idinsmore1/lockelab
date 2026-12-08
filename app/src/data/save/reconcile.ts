import { titleCaseSlug } from "../format";
import type { GameBundle, PokemonEntry } from "../../types/bundle";
import {
  BUNDLE_STARTER_LOCATION_ID,
  STARTER_LOCATION_ID,
  type CustomLocation,
  type EncounterRecord,
  type PokemonStatus,
  type RunState,
} from "../../types/run";
import { GEN3_MET_LOCATION_TO_SLUG } from "./tables/gen3Locations";
import {
  ABILITY_ID_TO_SLUG,
  GEN2_ITEM_ID_TO_SLUG,
  GEN2_LOCATION_ID_TO_SLUG,
  GEN3_ITEM_ID_TO_SLUG,
  GEN4_ITEM_ID_TO_SLUG,
  GEN4_LOCATION_ID_TO_SLUG,
  GEN5_ITEM_ID_TO_SLUG,
  GEN5_LOCATION_ID_TO_SLUG,
  GEN6_LOCATION_ID_TO_SLUG,
  GEN6_PLUS_ITEM_ID_TO_SLUG,
  GEN7_LOCATION_ID_TO_SLUG,
  GEN8_BDSP_LOCATION_ID_TO_SLUG,
  GEN8_SWSH_LOCATION_ID_TO_SLUG,
  GEN9_LOCATION_ID_TO_SLUG,
  MOVE_ID_TO_SLUG,
} from "./tables/idTables";
import { levelFromExp, NATURE_INDEX_TO_SLUG } from "./tables/text";
import type {
  ParsedSaveFile,
  ParsedSavePokemon,
  SaveLocationTable,
  SupportedSaveGeneration,
} from "./types";

export interface SaveSyncOptions {
  /** Mark Gym Leaders with badge_number <= parsed.badgeCount as beaten. Defaults to true. */
  syncBadges: boolean;
  /** Optional 0-based PC box index whose Pokémon are automatically marked as `dead`. */
  graveBoxIndex: number | null;
  /** Whether to include PC box Pokémon in addition to the active party. Defaults to true. */
  includeBoxes: boolean;
}

export interface SaveSyncDiffItem {
  /** Unique key for this diff item (equal to `saveIdentity`). */
  id: string;
  kind: "added" | "updated" | "unchanged";
  source: ParsedSavePokemon;
  /** Resolved LockeLab encounter record ready to save. */
  record: EncounterRecord;
  /** Existing record before sync (when matched). */
  previousRecord: EncounterRecord | null;
  /** Human-readable list of changes (e.g. "Lv. 14 → Lv. 18", "Chimchar → Monferno"). */
  changes: string[];
  /** True if a custom location will be added for this catch. */
  needsCustomLocation: boolean;
  customLocationName: string | null;
}

export interface SaveSyncBadgeItem {
  trainerId: string;
  name: string;
  badgeNumber: number;
}

export interface SaveSyncPlan {
  parsed: ParsedSaveFile;
  items: SaveSyncDiffItem[];
  badgesToMark: SaveSyncBadgeItem[];
  partyOrder: string[];
  addedCount: number;
  updatedCount: number;
  unchangedCount: number;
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

/**
 * Build a map from every starter Pokémon slug (including all evolved stages)
 * to its base starter slug for the active game bundle.
 */
function buildStarterLineMap(bundle: GameBundle): Map<string, string> {
  const baseStarters = new Set<string>();
  const starterLoc = bundle.locations[BUNDLE_STARTER_LOCATION_ID];
  if (starterLoc) {
    for (const entries of Object.values(starterLoc.encounters)) {
      for (const enc of entries) {
        if (enc.pokemon_id) baseStarters.add(enc.pokemon_id);
      }
    }
  }
  if (baseStarters.size === 0) {
    for (const slug of GEN_FALLBACK_STARTERS[bundle.meta.generation] ?? []) {
      if (bundle.pokemon[slug]) baseStarters.add(slug);
    }
  }

  const lineMap = new Map<string, string>();
  for (const baseSlug of baseStarters) {
    const queue = [baseSlug];
    while (queue.length > 0) {
      const slug = queue.shift()!;
      if (lineMap.has(slug)) continue;
      lineMap.set(slug, baseSlug);
      const entry = bundle.pokemon[slug];
      if (!entry) continue;
      for (const evo of entry.evolutions) {
        if (evo.to_species && !lineMap.has(evo.to_species)) {
          queue.push(evo.to_species);
        }
      }
    }
  }
  return lineMap;
}

function buildSpeciesLookup(bundle: GameBundle): Map<number, { slug: string; entry: PokemonEntry }> {
  const map = new Map<number, { slug: string; entry: PokemonEntry }>();
  for (const [slug, entry] of Object.entries(bundle.pokemon)) {
    const existing = map.get(entry.species_id);
    if (!existing || entry.is_default_form) {
      map.set(entry.species_id, { slug, entry });
    }
  }
  return map;
}

function buildLocationLookup(bundle: GameBundle): Map<string, string> {
  const map = new Map<string, string>();
  const stripRegion = (slug: string): string =>
    slug.replace(/^(kanto|johto|hoenn|sinnoh|unova|kalos|alola|galar|paldea)-/, "");

  for (const locationId of Object.keys(bundle.locations)) {
    map.set(locationId, locationId);
    const stripped = stripRegion(locationId);
    if (!map.has(stripped)) {
      map.set(stripped, locationId);
    }
  }
  return map;
}

function inferLocationTable(parsed: ParsedSaveFile): SaveLocationTable {
  if (parsed.locationTable) return parsed.locationTable;
  switch (parsed.generation) {
    case 1:
      return "none";
    case 2:
      return "gen2";
    case 3:
      return "gen3";
    case 4:
      return "gen4";
    case 5:
      return "gen5";
    case 6:
      return "gen6";
    case 7:
      return "gen7";
    case 8:
      return parsed.gameHint === "brilliant-diamond" || parsed.gameHint === "shining-pearl"
        ? "gen8bdsp"
        : "gen8swsh";
    case 9:
      return "gen9";
  }
}

function resolveRawMetLocationSlug(
  parsed: ParsedSaveFile,
  metLocationId: number,
): string | null {
  if (metLocationId <= 0) return null;
  switch (inferLocationTable(parsed)) {
    case "none":
      return null;
    case "gen2":
      return GEN2_LOCATION_ID_TO_SLUG[metLocationId] ?? null;
    case "gen3":
      return GEN3_MET_LOCATION_TO_SLUG[metLocationId] ?? null;
    case "gen4":
      return GEN4_LOCATION_ID_TO_SLUG[metLocationId] ?? null;
    case "gen5":
      return GEN5_LOCATION_ID_TO_SLUG[metLocationId] ?? null;
    case "gen6":
      return GEN6_LOCATION_ID_TO_SLUG[metLocationId] ?? null;
    case "gen7":
      return GEN7_LOCATION_ID_TO_SLUG[metLocationId] ?? null;
    case "gen8swsh":
      return GEN8_SWSH_LOCATION_ID_TO_SLUG[metLocationId] ?? null;
    case "gen8bdsp":
      return GEN8_BDSP_LOCATION_ID_TO_SLUG[metLocationId] ?? null;
    case "gen9":
      return GEN9_LOCATION_ID_TO_SLUG[metLocationId] ?? null;
  }
}

function resolveItemSlug(
  generation: SupportedSaveGeneration,
  heldItemId: number,
  bundle: GameBundle,
): string | null {
  if (heldItemId <= 0 || generation === 1) return null;
  let slug: string | undefined;
  if (generation === 2) {
    slug = GEN2_ITEM_ID_TO_SLUG[heldItemId];
  } else if (generation === 3) {
    slug = GEN3_ITEM_ID_TO_SLUG[heldItemId];
  } else if (generation === 4) {
    slug = GEN4_ITEM_ID_TO_SLUG[heldItemId];
  } else if (generation === 5) {
    slug = GEN5_ITEM_ID_TO_SLUG[heldItemId];
  } else {
    slug = GEN6_PLUS_ITEM_ID_TO_SLUG[heldItemId] ?? GEN5_ITEM_ID_TO_SLUG[heldItemId];
  }
  if (!slug) return null;
  return bundle.items[slug] ? slug : slug;
}

function resolveAbilitySlug(
  generation: SupportedSaveGeneration,
  mon: ParsedSavePokemon,
  pokemonEntry: PokemonEntry,
  bundle: GameBundle,
): string | null {
  if (generation <= 2 || bundle.meta.generation <= 2) {
    return null;
  }
  if (mon.abilityId !== null) {
    const slug = ABILITY_ID_TO_SLUG[mon.abilityId];
    if (slug && bundle.abilities[slug]) {
      return slug;
    }
    if (slug) return slug;
  }
  if (mon.abilitySlot !== null) {
    return pokemonEntry.abilities[mon.abilitySlot] ?? pokemonEntry.abilities[0] ?? null;
  }
  return pokemonEntry.abilities[0] ?? null;
}

function normalizeNickname(nickname: string, displayName: string): string {
  const trimmed = nickname.trim();
  if (!trimmed) return "";
  // Gen 3–4 default un-nicknamed Pokémon are ALL CAPS (e.g. "CHIMCHAR")
  if (trimmed.toLowerCase() === displayName.toLowerCase()) {
    return "";
  }
  return trimmed;
}

function describeChanges(prev: EncounterRecord, next: EncounterRecord, bundle: GameBundle): string[] {
  const changes: string[] = [];
  if (prev.pokemonSlug !== next.pokemonSlug) {
    const fromName = prev.pokemonSlug ? (bundle.pokemon[prev.pokemonSlug]?.display_name ?? prev.pokemonSlug) : "?";
    const toName = next.pokemonSlug ? (bundle.pokemon[next.pokemonSlug]?.display_name ?? next.pokemonSlug) : "?";
    changes.push(`${fromName} → ${toName}`);
  }
  if (prev.level !== next.level && next.level !== null) {
    changes.push(`Lv. ${prev.level ?? "?"} → Lv. ${next.level}`);
  }
  if (prev.status !== next.status) {
    changes.push(`${prev.status} → ${next.status}`);
  }
  if ((prev.heldItem ?? null) !== (next.heldItem ?? null)) {
    changes.push(next.heldItem ? `Item: ${titleCaseSlug(next.heldItem)}` : "Item removed");
  }
  const prevMoves = (prev.moves ?? []).join(",");
  const nextMoves = (next.moves ?? []).join(",");
  if (prevMoves !== nextMoves) {
    changes.push("Moves updated");
  }
  if (
    prev.ability !== next.ability ||
    prev.nature !== next.nature ||
    JSON.stringify(prev.evs) !== JSON.stringify(next.evs) ||
    JSON.stringify(prev.ivs) !== JSON.stringify(next.ivs)
  ) {
    changes.push("Stats/build updated");
  }
  return changes;
}

/**
 * Reconcile a parsed save file against an existing `RunState` and `GameBundle`
 * without mutating either input. Preserves Nuzlocke deaths, notes, and missed/skipped routes.
 */
export function buildSaveSyncPlan(
  parsed: ParsedSaveFile,
  bundle: GameBundle,
  run: RunState,
  options: SaveSyncOptions = { syncBadges: true, graveBoxIndex: null, includeBoxes: true },
): SaveSyncPlan {
  const speciesLookup = buildSpeciesLookup(bundle);
  const locationLookup = buildLocationLookup(bundle);
  const starterLineMap = buildStarterLineMap(bundle);

  const allMons: ParsedSavePokemon[] = options.includeBoxes
    ? [...parsed.party, ...parsed.boxes]
    : [...parsed.party];

  const claimedLocationIds = new Set<string>();
  const existingEntries = Object.entries(run.encounters);

  // Track which existing encounters are already matched
  const matchedExistingByIdentity = new Map<string, EncounterRecord>();
  for (const [, rec] of existingEntries) {
    if (rec.saveIdentity) {
      matchedExistingByIdentity.set(rec.saveIdentity, rec);
    }
  }

  const items: SaveSyncDiffItem[] = [];
  const partyOrder: string[] = [];
  const nowIso = new Date().toISOString();
  let customCounter = 1;

  for (const mon of allMons) {
    const speciesHit = speciesLookup.get(mon.speciesNationalId);
    if (!speciesHit) continue;

    const { slug: pokemonSlug, entry: pokemonEntry } = speciesHit;
    const level = mon.level ?? levelFromExp(mon.exp, pokemonEntry.growth_rate);
    const nickname = normalizeNickname(mon.nickname, pokemonEntry.display_name);
    const nature =
      mon.natureIndex !== null ? (NATURE_INDEX_TO_SLUG[mon.natureIndex] ?? null) : null;
    const ability = resolveAbilitySlug(parsed.generation, mon, pokemonEntry, bundle);
    const heldItem = resolveItemSlug(parsed.generation, mon.heldItemId, bundle);
    const moves = mon.moveIds
      .map((id) => MOVE_ID_TO_SLUG[id])
      .filter((slug): slug is string => Boolean(slug));

    // Resolve met location slug
    const rawMetSlug = resolveRawMetLocationSlug(parsed, mon.metLocationId);
    const stripRegion = (s: string): string =>
      s.replace(/^(kanto|johto|hoenn|sinnoh|unova|kalos|alola|galar|paldea)-/, "");
    const resolvedBundleLocationId = rawMetSlug
      ? (locationLookup.get(rawMetSlug) ?? locationLookup.get(stripRegion(rawMetSlug)) ?? null)
      : null;

    // Match existing EncounterRecord (1: saveIdentity, 2: existing manual starter in same evo line, 3: locationId, 4: nickname/species)
    const starterBase = starterLineMap.get(pokemonSlug) ?? null;
    const isStarterSlotClaimed =
      claimedLocationIds.has(STARTER_LOCATION_ID) ||
      claimedLocationIds.has(BUNDLE_STARTER_LOCATION_ID);
    const existingStarterRecord =
      run.encounters[STARTER_LOCATION_ID] ?? run.encounters[BUNDLE_STARTER_LOCATION_ID] ?? null;

    let matched: EncounterRecord | null = null;
    const byId = matchedExistingByIdentity.get(mon.saveIdentity);
    if (byId && !claimedLocationIds.has(byId.locationId)) {
      matched = byId;
    }

    if (
      !matched &&
      starterBase !== null &&
      existingStarterRecord &&
      existingStarterRecord.outcome === "caught" &&
      !existingStarterRecord.saveIdentity &&
      !claimedLocationIds.has(existingStarterRecord.locationId) &&
      existingStarterRecord.pokemonSlug !== null &&
      starterLineMap.get(existingStarterRecord.pokemonSlug) === starterBase
    ) {
      matched = existingStarterRecord;
    }

    if (!matched && resolvedBundleLocationId && starterBase === null) {
      const atLoc = run.encounters[resolvedBundleLocationId];
      if (atLoc && atLoc.outcome === "caught" && !claimedLocationIds.has(atLoc.locationId)) {
        matched = atLoc;
      }
    }

    if (!matched) {
      for (const [, rec] of existingEntries) {
        if (rec.outcome !== "caught" || claimedLocationIds.has(rec.locationId)) continue;
        const nicknameMatch =
          nickname.length > 0 && rec.nickname.trim().toLowerCase() === nickname.toLowerCase();
        const speciesMatch = rec.pokemonSlug === pokemonSlug && !rec.saveIdentity;
        if (nicknameMatch || speciesMatch) {
          matched = rec;
          break;
        }
      }
    }

    // Determine target locationId
    let targetLocationId: string;
    let needsCustomLocation = false;
    let customLocationName: string | null = null;

    if (matched) {
      targetLocationId = matched.locationId;
    } else if (
      starterBase !== null &&
      !isStarterSlotClaimed &&
      !existingStarterRecord
    ) {
      targetLocationId = STARTER_LOCATION_ID;
    } else if (
      resolvedBundleLocationId &&
      !claimedLocationIds.has(resolvedBundleLocationId) &&
      !run.encounters[resolvedBundleLocationId]
    ) {
      targetLocationId = resolvedBundleLocationId;
    } else if (
      mon.isParty &&
      mon.partySlot === 0 &&
      !isStarterSlotClaimed &&
      !existingStarterRecord
    ) {
      targetLocationId = STARTER_LOCATION_ID;
    } else {
      const baseName = rawMetSlug
        ? titleCaseSlug(rawMetSlug)
        : mon.isParty
          ? `Party Slot ${(mon.partySlot ?? 0) + 1}`
          : `Box ${(mon.boxIndex ?? 0) + 1}`;
      let candidateId = `save-import-${pokemonSlug}-${customCounter}`;
      while (claimedLocationIds.has(candidateId) || run.encounters[candidateId]) {
        customCounter += 1;
        candidateId = `save-import-${pokemonSlug}-${customCounter}`;
      }
      customCounter += 1;
      targetLocationId = candidateId;
      needsCustomLocation = true;
      customLocationName = `${baseName} (${pokemonEntry.display_name})`;
    }

    claimedLocationIds.add(targetLocationId);

    // Determine Nuzlocke-safe status
    let nextStatus: PokemonStatus;
    if (
      options.graveBoxIndex !== null &&
      !mon.isParty &&
      mon.boxIndex === options.graveBoxIndex
    ) {
      nextStatus = "dead";
    } else if (matched?.status === "dead") {
      // Preserve manual Nuzlocke death status unless user manually revives
      nextStatus = "dead";
    } else {
      nextStatus = mon.isParty ? "party" : "box";
    }

    const nextRecord: EncounterRecord = {
      locationId: targetLocationId,
      outcome: "caught",
      pokemonSlug,
      nickname: nickname || matched?.nickname || "",
      level,
      status: nextStatus,
      deathNote: matched?.deathNote ?? "",
      caughtAt: matched?.caughtAt ?? nowIso,
      ability,
      nature,
      heldItem,
      moves,
      ivs: mon.ivs,
      evs: mon.evs,
      saveIdentity: mon.saveIdentity,
    };

    if (nextStatus === "party" && partyOrder.length < 6) {
      partyOrder.push(targetLocationId);
    }

    if (!matched) {
      items.push({
        id: mon.saveIdentity,
        kind: "added",
        source: mon,
        record: nextRecord,
        previousRecord: null,
        changes: [`Lv. ${level}${mon.isParty ? " · Party" : ""}`],
        needsCustomLocation,
        customLocationName,
      });
    } else {
      const changes = describeChanges(matched, nextRecord, bundle);
      items.push({
        id: mon.saveIdentity,
        kind: changes.length > 0 || matched.saveIdentity !== nextRecord.saveIdentity ? "updated" : "unchanged",
        source: mon,
        record: nextRecord,
        previousRecord: matched,
        changes,
        needsCustomLocation: false,
        customLocationName: null,
      });
    }
  }

  // Collect Gym Leaders / Grand Trials to mark beaten from badge count or explicit badge numbers
  const badgesToMark: SaveSyncBadgeItem[] = [];
  const explicitBadges = parsed.badgeNumbers ? new Set(parsed.badgeNumbers) : null;
  if (options.syncBadges && (parsed.badgeCount > 0 || (explicitBadges && explicitBadges.size > 0))) {
    const gymBosses = Object.entries(bundle.trainers)
      .filter(
        ([, trainer]) =>
          trainer.badge_number !== null &&
          trainer.badge_number >= 1 &&
          (explicitBadges
            ? explicitBadges.has(trainer.badge_number)
            : trainer.badge_number <= parsed.badgeCount),
      )
      .sort(([, a], [, b]) => (a.badge_number ?? 99) - (b.badge_number ?? 99));

    for (const [trainerId, trainer] of gymBosses) {
      if (!run.beatenTrainers[trainerId]?.beaten) {
        badgesToMark.push({
          trainerId,
          name: trainer.name,
          badgeNumber: trainer.badge_number!,
        });
      }
    }
  }

  const addedCount = items.filter((item) => item.kind === "added").length;
  const updatedCount = items.filter((item) => item.kind === "updated").length;
  const unchangedCount = items.filter((item) => item.kind === "unchanged").length;

  return {
    parsed,
    items,
    badgesToMark,
    partyOrder,
    addedCount,
    updatedCount,
    unchangedCount,
  };
}

/**
 * Apply a reviewed `SaveSyncPlan` to produce the next immutable `RunState`.
 */
export function applySaveSyncPlan(
  run: RunState,
  plan: SaveSyncPlan,
  locationOverrides?: Record<string, string>,
): RunState {
  const nextEncounters: Record<string, EncounterRecord> = { ...run.encounters };
  const nextCustomLocations: CustomLocation[] = [...(run.customLocations ?? [])];
  const existingCustomIds = new Set(nextCustomLocations.map((loc) => loc.id));
  const nextPartyOrder: string[] = [];

  for (const item of plan.items) {
    const overrideLocId = locationOverrides?.[item.id];
    const finalLocationId = overrideLocId || item.record.locationId;
    const record: EncounterRecord = {
      ...item.record,
      locationId: finalLocationId,
    };

    nextEncounters[finalLocationId] = record;

    if (record.status === "party" && nextPartyOrder.length < 6) {
      nextPartyOrder.push(finalLocationId);
    }

    if (
      !overrideLocId &&
      item.needsCustomLocation &&
      item.customLocationName &&
      !existingCustomIds.has(finalLocationId)
    ) {
      existingCustomIds.add(finalLocationId);
      nextCustomLocations.push({
        id: finalLocationId,
        name: item.customLocationName,
      });
    }
  }

  // Demote any previously-party Pokémon not in the save's active party to box (unless dead)
  const activePartySet = new Set(nextPartyOrder);
  if (nextPartyOrder.length > 0) {
    for (const [locId, rec] of Object.entries(nextEncounters)) {
      if (rec.outcome === "caught" && rec.status === "party" && !activePartySet.has(locId)) {
        nextEncounters[locId] = { ...rec, status: "box" };
      }
    }
  }

  const nextBeatenTrainers = { ...run.beatenTrainers };
  const nowIso = new Date().toISOString();
  for (const badge of plan.badgesToMark) {
    const prev = nextBeatenTrainers[badge.trainerId];
    nextBeatenTrainers[badge.trainerId] = {
      ...prev,
      beaten: true,
      beatenAt: prev?.beatenAt ?? nowIso,
    };
  }

  return {
    ...run,
    encounters: nextEncounters,
    beatenTrainers: nextBeatenTrainers,
    customLocations: nextCustomLocations.length > 0 ? nextCustomLocations : run.customLocations,
    partyOrder: nextPartyOrder.length > 0 ? nextPartyOrder : run.partyOrder,
  };
}
