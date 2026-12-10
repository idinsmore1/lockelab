import { getGameStarterSlugs, getTrainerStarterVariant } from "../dex";
import { titleCaseSlug } from "../format";
import {
  getExcludedRivalCounterparts,
  isTrainerExcludedByRivalCounterpart,
} from "../../state/runQueries";
import type { GameBundle, PokemonEntry, StatSpread } from "../../types/bundle";
import {
  BUNDLE_STARTER_LOCATION_ID, isStarterLocationId, STARTER_LOCATION_ID,
  type CustomLocation, type EncounterRecord, type PokemonStatus, type RunState,
} from "../../types/run";
import { isRomHackWriteGuarded } from "./editorHelpers";
import { GEN3_MET_LOCATION_TO_SLUG } from "./tables/gen3Locations";
import * as idTables from "./tables/idTables";
import { levelFromExp, NATURE_INDEX_TO_SLUG } from "./tables/text";
import type { ParsedSaveFile, ParsedSavePokemon, SaveLocationTable, SupportedSaveGeneration } from "./types";

export interface SaveSyncOptions { syncBadges: boolean; graveBoxIndex: number | null; includeBoxes: boolean }
export interface SaveSyncBadgeItem { trainerId: string; name: string; badgeNumber: number }
export interface SaveSyncBossItem { trainerId: string; name: string }
export interface SaveSyncDiffItem {
  id: string;
  kind: "added" | "updated" | "unchanged";
  source: ParsedSavePokemon;
  record: EncounterRecord;
  previousRecord: EncounterRecord | null;
  changes: string[];
  needsCustomLocation: boolean;
  customLocationName: string | null;
}
export interface SaveSyncPlan {
  parsed: ParsedSaveFile;
  items: SaveSyncDiffItem[];
  badgesToMark: SaveSyncBadgeItem[];
  storyBossesToMark: SaveSyncBossItem[];
  partyOrder: string[];
  /** Non-blocking warnings to show before syncing (e.g. save from a different game of the same generation). */
  warnings: string[];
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

const ITEM_TABLES: Partial<Record<SupportedSaveGeneration, Readonly<Record<number, string>>>> = {
  2: idTables.GEN2_ITEM_ID_TO_SLUG,
  3: idTables.GEN3_ITEM_ID_TO_SLUG,
  4: idTables.GEN4_ITEM_ID_TO_SLUG,
  5: idTables.GEN5_ITEM_ID_TO_SLUG,
};

const stripRegion = (s: string) => s.replace(/^(kanto|johto|hoenn|sinnoh|unova|kalos|alola|galar|paldea)-/, "");

function buildStarterLineMap(bundle: GameBundle): Map<string, string> {
  const baseStarters = new Set<string>();
  for (const entries of Object.values(bundle.locations[BUNDLE_STARTER_LOCATION_ID]?.encounters ?? {})) {
    for (const enc of entries) if (enc.pokemon_id) baseStarters.add(enc.pokemon_id);
  }
  if (baseStarters.size === 0) {
    for (const slug of GEN_FALLBACK_STARTERS[bundle.meta.generation] ?? []) if (bundle.pokemon[slug]) baseStarters.add(slug);
  }
  const lineMap = new Map<string, string>();
  for (const baseSlug of baseStarters) {
    const queue = [baseSlug];
    while (queue.length > 0) {
      const slug = queue.shift()!;
      if (lineMap.has(slug)) continue;
      lineMap.set(slug, baseSlug);
      for (const evo of bundle.pokemon[slug]?.evolutions ?? []) {
        if (evo.to_species && !lineMap.has(evo.to_species)) queue.push(evo.to_species);
      }
    }
  }
  return lineMap;
}

function resolveRawMetLocationSlug(parsed: ParsedSaveFile, metLocationId: number): string | null {
  if (metLocationId <= 0) return null;
  const key: SaveLocationTable = parsed.locationTable ?? (
    parsed.generation === 1 ? "none"
      : parsed.generation === 8 ? (parsed.gameHint === "brilliant-diamond" || parsed.gameHint === "shining-pearl" ? "gen8bdsp" : "gen8swsh")
        : (`gen${parsed.generation}` as SaveLocationTable)
  );
  return LOCATION_TABLES[key]?.[metLocationId] ?? null;
}

const sameSpread = (a?: StatSpread | null, b?: StatSpread | null): boolean =>
  a === b || (Boolean(a && b) && a!.hp === b!.hp && a!.attack === b!.attack && a!.defense === b!.defense && a!.sp_atk === b!.sp_atk && a!.sp_def === b!.sp_def && a!.speed === b!.speed);

function describeChanges(prev: EncounterRecord, next: EncounterRecord, bundle: GameBundle): string[] {
  const changes: string[] = [];
  if (prev.pokemonSlug !== next.pokemonSlug) {
    const name = (s: string | null) => (s ? (bundle.pokemon[s]?.display_name ?? s) : "?");
    changes.push(`${name(prev.pokemonSlug)} → ${name(next.pokemonSlug)}`);
  }
  if (prev.level !== next.level && next.level !== null) changes.push(`Lv. ${prev.level ?? "?"} → Lv. ${next.level}`);
  if (prev.status !== next.status) changes.push(`${prev.status} → ${next.status}`);
  if ((prev.heldItem ?? null) !== (next.heldItem ?? null)) changes.push(next.heldItem ? `Item: ${titleCaseSlug(next.heldItem)}` : "Item removed");
  if ((prev.moves ?? []).join(",") !== (next.moves ?? []).join(",")) changes.push("Moves updated");
  if (prev.ability !== next.ability || prev.nature !== next.nature || !sameSpread(prev.evs, next.evs) || !sameSpread(prev.ivs, next.ivs)) {
    changes.push("Stats/build updated");
  }
  return changes;
}

/** Bundle `meta.version` (base game, also set on ROM hacks) → save-layout family. */
const VERSION_TO_SAVE_FAMILY: Readonly<Record<string, string>> = {
  gold: "gs", silver: "gs", crystal: "crystal",
  ruby: "rs", sapphire: "rs", emerald: "emerald", firered: "frlg", leafgreen: "frlg",
  diamond: "dp", pearl: "dp", platinum: "pt", heartgold: "hgss", soulsilver: "hgss",
  black: "bw", white: "bw", "black-2": "b2w2", "white-2": "b2w2",
  x: "xy", y: "xy", "omega-ruby": "oras", "alpha-sapphire": "oras",
  sun: "sm", moon: "sm", "ultra-sun": "usum", "ultra-moon": "usum",
  sword: "swsh", shield: "swsh", "brilliant-diamond": "bdsp", "shining-pearl": "bdsp",
  scarlet: "sv", violet: "sv",
};

const SAVE_FAMILY_LABEL: Readonly<Record<string, string>> = {
  gs: "Gold / Silver", crystal: "Crystal", rs: "Ruby / Sapphire", emerald: "Emerald", frlg: "FireRed / LeafGreen",
  dp: "Diamond / Pearl", pt: "Platinum", hgss: "HeartGold / SoulSilver", bw: "Black / White", b2w2: "Black 2 / White 2",
  xy: "X / Y", oras: "Omega Ruby / Alpha Sapphire", sm: "Sun / Moon", usum: "Ultra Sun / Ultra Moon",
  swsh: "Sword / Shield", bdsp: "Brilliant Diamond / Shining Pearl", sv: "Scarlet / Violet",
};

/**
 * Save families a parsed save may belong to, from the parser's layout-verified game hint.
 * Gen 1 Red/Blue vs Yellow is a heuristic (starter byte), so Gen 1 is never compared. For Gen 3, the
 * parser treats any section-0 0xAC code other than 0 (RS) / 1 (FRLG) as Emerald, but PKHeX notes RS
 * saves with Battle Tower data also have a non-zero code there, so an "Emerald" result may be RS.
 */
function getPossibleSaveFamilies(parsed: ParsedSaveFile): readonly string[] | null {
  if (parsed.generation === 1) return null;
  if (parsed.generation === 3 && parsed.gameHint === "emerald") return ["emerald", "rs"];
  const family = VERSION_TO_SAVE_FAMILY[parsed.gameHint];
  return family ? [family] : null;
}

/**
 * Warn when a save comes from a different game of the same generation than the run (e.g. a Diamond
 * save in a Platinum run, FireRed in an Emerald run). ROM hacks compare against their base game
 * (`meta.version`); hacks with custom save layouts (or Gen 3 cross-gen hacks) are skipped, because
 * their saves cannot be identified reliably. Cross-generation mismatches are reported separately.
 */
export function getSaveGameMismatchWarning(parsed: ParsedSaveFile, bundle: GameBundle): string | null {
  const meta = bundle.meta;
  if (parsed.generation !== meta.generation) return null;
  // Reuse the editor's ROM-hack save guard (custom CFRU / expansion layouts, Gen 3 cross-gen hacks).
  // It also flags Gen 8+ as read-only, which is unrelated to identification, so only consult it below Gen 8.
  if (parsed.generation < 8 && isRomHackWriteGuarded(parsed.generation, {
    activeGameId: meta.id, baseGeneration: meta.generation, mechanicsGeneration: meta.mechanics_generation ?? null,
  })) return null;
  const runFamily = VERSION_TO_SAVE_FAMILY[meta.version];
  const saveFamilies = getPossibleSaveFamilies(parsed);
  if (!runFamily || !saveFamilies || saveFamilies.includes(runFamily)) return null;
  const hackNote = meta.extends ? ` (a ${SAVE_FAMILY_LABEL[runFamily]} ROM hack)` : "";
  return `This save looks like ${parsed.gameHintLabel.replace(/^Gen \d+ · /, "")}, but your active run is ${meta.name}${hackNote}, which uses ${SAVE_FAMILY_LABEL[runFamily]} saves. Locations, trainers and badges may not line up — make sure you picked the right save file before syncing.`;
}

export function buildSaveSyncPlan(
  parsed: ParsedSaveFile,
  bundle: GameBundle,
  run: RunState,
  options: SaveSyncOptions = { syncBadges: true, graveBoxIndex: null, includeBoxes: true },
): SaveSyncPlan {
  const speciesLookup = new Map<number, { slug: string; entry: PokemonEntry }>();
  for (const [slug, entry] of Object.entries(bundle.pokemon)) {
    const existing = speciesLookup.get(entry.species_id);
    if (!existing || entry.is_default_form) speciesLookup.set(entry.species_id, { slug, entry });
  }
  const locationLookup = new Map<string, string>();
  for (const id of Object.keys(bundle.locations)) {
    locationLookup.set(id, id);
    const stripped = stripRegion(id);
    if (!locationLookup.has(stripped)) locationLookup.set(stripped, id);
  }
  const starterLineMap = buildStarterLineMap(bundle);
  const allMons = options.includeBoxes ? [...parsed.party, ...parsed.boxes] : [...parsed.party];

  const claimed = new Set<string>();
  const existingEntries = Object.entries(run.encounters);
  const byIdentity = new Map<string, EncounterRecord>();
  for (const [, rec] of existingEntries) if (rec.saveIdentity) byIdentity.set(rec.saveIdentity, rec);

  const items: SaveSyncDiffItem[] = [];
  const partyOrder: string[] = [];
  const nowIso = new Date().toISOString();
  let customCounter = 1;

  for (const mon of allMons) {
    const speciesHit = speciesLookup.get(mon.speciesNationalId);
    if (!speciesHit) continue;

    const { slug: pokemonSlug, entry: pokemonEntry } = speciesHit;
    const level = mon.level ?? levelFromExp(mon.exp, pokemonEntry.growth_rate);
    const trimmedNick = mon.nickname.trim();
    const nickname = !trimmedNick || trimmedNick.toLowerCase() === pokemonEntry.display_name.toLowerCase() ? "" : trimmedNick;
    const rawMetSlug = resolveRawMetLocationSlug(parsed, mon.metLocationId);
    const resolvedLocId = rawMetSlug ? (locationLookup.get(rawMetSlug) ?? locationLookup.get(stripRegion(rawMetSlug)) ?? null) : null;

    const starterBase = starterLineMap.get(pokemonSlug) ?? null;
    const isStarterClaimed = claimed.has(STARTER_LOCATION_ID) || claimed.has(BUNDLE_STARTER_LOCATION_ID);
    const existingStarter = run.encounters[STARTER_LOCATION_ID] ?? run.encounters[BUNDLE_STARTER_LOCATION_ID] ?? null;

    let matched: EncounterRecord | null = null;
    const idHit = byIdentity.get(mon.saveIdentity);
    if (idHit && !claimed.has(idHit.locationId)) matched = idHit;
    if (!matched && starterBase && existingStarter?.outcome === "caught" && !existingStarter.saveIdentity && !claimed.has(existingStarter.locationId) && existingStarter.pokemonSlug && starterLineMap.get(existingStarter.pokemonSlug) === starterBase) {
      matched = existingStarter;
    }
    if (!matched && resolvedLocId && !starterBase) {
      const atLoc = run.encounters[resolvedLocId];
      // Records already bound to a save identity belong to that specific Pokémon (matched above via byIdentity).
      if (atLoc?.outcome === "caught" && !atLoc.saveIdentity && !claimed.has(atLoc.locationId)) matched = atLoc;
    }
    if (!matched) {
      const lowerNick = nickname.toLowerCase();
      for (const [, rec] of existingEntries) {
        if (rec.outcome === "caught" && !rec.saveIdentity && !claimed.has(rec.locationId) && ((nickname.length > 0 && rec.nickname.trim().toLowerCase() === lowerNick) || rec.pokemonSlug === pokemonSlug)) {
          matched = rec;
          break;
        }
      }
    }

    let targetLocationId: string;
    let needsCustomLocation = false;
    let customLocationName: string | null = null;

    if (matched) targetLocationId = matched.locationId;
    else if (starterBase !== null && !isStarterClaimed && !existingStarter) targetLocationId = STARTER_LOCATION_ID;
    else if (resolvedLocId && !claimed.has(resolvedLocId) && !run.encounters[resolvedLocId]) targetLocationId = resolvedLocId;
    else if (mon.isParty && mon.partySlot === 0 && !isStarterClaimed && !existingStarter) targetLocationId = STARTER_LOCATION_ID;
    else {
      const baseName = rawMetSlug ? titleCaseSlug(rawMetSlug) : mon.isParty ? `Party Slot ${(mon.partySlot ?? 0) + 1}` : `Box ${(mon.boxIndex ?? 0) + 1}`;
      while (claimed.has(`save-import-${pokemonSlug}-${customCounter}`) || run.encounters[`save-import-${pokemonSlug}-${customCounter}`]) customCounter += 1;
      targetLocationId = `save-import-${pokemonSlug}-${customCounter++}`;
      needsCustomLocation = true;
      customLocationName = `${baseName} (${pokemonEntry.display_name})`;
    }
    claimed.add(targetLocationId);

    const nextStatus: PokemonStatus =
      options.graveBoxIndex !== null && !mon.isParty && mon.boxIndex === options.graveBoxIndex ? "dead"
        : matched?.status === "dead" ? "dead" : mon.isParty ? "party" : "box";

    const ability = parsed.generation <= 2 || (bundle.meta.mechanics_generation ?? bundle.meta.generation) <= 2 ? null
      : (mon.abilityId !== null ? idTables.ABILITY_ID_TO_SLUG[mon.abilityId] : undefined)
        ?? (mon.abilitySlot !== null ? pokemonEntry.abilities[mon.abilitySlot] : undefined)
        ?? pokemonEntry.abilities[0] ?? null;

    const heldItem = mon.heldItemId <= 0 || parsed.generation === 1 ? null
      : (parsed.generation <= 5 ? ITEM_TABLES[parsed.generation]?.[mon.heldItemId] : (idTables.GEN6_PLUS_ITEM_ID_TO_SLUG[mon.heldItemId] ?? idTables.GEN5_ITEM_ID_TO_SLUG[mon.heldItemId])) ?? null;

    const nextRecord: EncounterRecord = {
      locationId: targetLocationId, outcome: "caught", pokemonSlug, nickname: nickname || matched?.nickname || "", level, status: nextStatus,
      deathNote: matched?.deathNote ?? "", caughtAt: matched?.caughtAt ?? nowIso, ability,
      nature: mon.natureIndex !== null ? (NATURE_INDEX_TO_SLUG[mon.natureIndex] ?? null) : null,
      heldItem, moves: mon.moveIds.map((id) => idTables.MOVE_ID_TO_SLUG[id]).filter((s): s is string => Boolean(s)),
      ivs: mon.ivs, evs: mon.evs, saveIdentity: mon.saveIdentity,
    };

    if (nextStatus === "party" && partyOrder.length < 6) partyOrder.push(targetLocationId);
    const changes = matched ? describeChanges(matched, nextRecord, bundle) : [`Lv. ${level}${mon.isParty ? " · Party" : ""}`];
    items.push({
      id: mon.saveIdentity,
      kind: !matched ? "added" : (changes.length > 0 || matched.saveIdentity !== nextRecord.saveIdentity ? "updated" : "unchanged"),
      source: mon, record: nextRecord, previousRecord: matched, changes, needsCustomLocation, customLocationName,
    });
  }

  const badgesToMark: SaveSyncBadgeItem[] = [];
  const storyBossesToMark: SaveSyncBossItem[] = [];
  const explicit = parsed.badgeNumbers ? new Set(parsed.badgeNumbers) : null;
  if (options.syncBadges && (parsed.badgeCount > 0 || (explicit && explicit.size > 0))) {
    const defeatedGyms = Object.entries(bundle.trainers)
      .filter(([, t]) => t.badge_number !== null && t.badge_number >= 1 && (explicit ? explicit.has(t.badge_number) : t.badge_number <= parsed.badgeCount))
      .sort(([, a], [, b]) => (a.badge_number ?? 99) - (b.badge_number ?? 99));

    for (const [trainerId, t] of defeatedGyms) {
      if (!run.beatenTrainers[trainerId]?.beaten) badgesToMark.push({ trainerId, name: t.name, badgeNumber: t.badge_number! });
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
  return {
    parsed, items, badgesToMark, storyBossesToMark, partyOrder,
    warnings: gameMismatch ? [gameMismatch] : [],
    addedCount: items.filter((i) => i.kind === "added").length,
    updatedCount: items.filter((i) => i.kind === "updated").length,
    unchangedCount: items.filter((i) => i.kind === "unchanged").length,
  };
}

export function applySaveSyncPlan(run: RunState, plan: SaveSyncPlan, locationOverrides?: Record<string, string>): RunState {
  const nextEncounters: Record<string, EncounterRecord> = { ...run.encounters };
  const nextCustomLocations: CustomLocation[] = [...(run.customLocations ?? [])];
  const existingCustomIds = new Set(nextCustomLocations.map((loc) => loc.id));
  const nextPartyOrder: string[] = [];

  for (const item of plan.items) {
    const requestedOverride = locationOverrides?.[item.id];
    // A location override must never overwrite a caught encounter that belongs to a different synced
    // Pokémon. Merging into a manually logged (identity-less) record is allowed, but keeps its death.
    const overrideTarget = requestedOverride ? nextEncounters[requestedOverride] : undefined;
    const targetIsCaught = overrideTarget?.outcome === "caught";
    const overrideLocId = requestedOverride && !(targetIsCaught && overrideTarget.saveIdentity && overrideTarget.saveIdentity !== item.record.saveIdentity)
      ? requestedOverride
      : undefined;
    const finalLocationId = overrideLocId || item.record.locationId;
    const mergedInto = overrideLocId && targetIsCaught ? overrideTarget : undefined;
    const record: EncounterRecord = mergedInto
      ? {
          ...item.record, locationId: finalLocationId, caughtAt: mergedInto.caughtAt, deathNote: mergedInto.deathNote,
          nickname: item.record.nickname || mergedInto.nickname,
          ...(mergedInto.status === "dead" ? { status: "dead" as const } : {}),
        }
      : { ...item.record, locationId: finalLocationId };
    nextEncounters[finalLocationId] = record;

    if (record.status === "party" && nextPartyOrder.length < 6) nextPartyOrder.push(finalLocationId);
    if (!overrideLocId && item.needsCustomLocation && item.customLocationName && !existingCustomIds.has(finalLocationId)) {
      existingCustomIds.add(finalLocationId);
      nextCustomLocations.push({ id: finalLocationId, name: item.customLocationName });
    }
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
  const nowIso = new Date().toISOString();
  for (const badge of plan.badgesToMark) {
    const prev = nextBeatenTrainers[badge.trainerId];
    nextBeatenTrainers[badge.trainerId] = { ...prev, beaten: true, beatenAt: prev?.beatenAt ?? nowIso };
  }
  for (const boss of plan.storyBossesToMark) {
    const prev = nextBeatenTrainers[boss.trainerId];
    nextBeatenTrainers[boss.trainerId] = { ...prev, beaten: true, beatenAt: prev?.beatenAt ?? nowIso };
  }

  const nextPlayerGender = plan.parsed.trainerGender ?? run.playerGender;
  return {
    ...run,
    encounters: nextEncounters,
    beatenTrainers: nextBeatenTrainers,
    ...(nextPlayerGender !== undefined ? { playerGender: nextPlayerGender } : {}),
    customLocations: nextCustomLocations.length > 0 ? nextCustomLocations : run.customLocations,
    partyOrder: nextPartyOrder.length > 0 ? nextPartyOrder : run.partyOrder,
  };
}
