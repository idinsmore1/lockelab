import { normalizeAlnum, normalizeSlug, resolveBundleSlug, titleCaseSlug } from "./format";
import type { DerivedDexIndex } from "./dex";
import type { EvolutionStep, GameBundle, PokemonEntry } from "../types/bundle";

export interface EvolutionConditionBadge {
  label: string;
  sublabel: string | null;
  itemSlug: string | null;
  itemName: string | null;
  itemInBundle: boolean;
  locationName?: string | null;
}

export interface EvolutionTreeEdge {
  conditions: EvolutionConditionBadge[];
  target: EvolutionTreeNode;
}

export interface EvolutionTreeNode {
  slug: string;
  pokemon: PokemonEntry;
  isCurrent: boolean;
  edges: EvolutionTreeEdge[];
}

export interface NextEvolutionOption {
  slug: string;
  pokemon: PokemonEntry;
  conditions: EvolutionConditionBadge[];
}

const toTitleCase = (slug: string): string => titleCaseSlug(slug, /[-_\s]+/);

const defaultPokemonBySpeciesCache = new WeakMap<GameBundle, Map<string, string>>();

function getDefaultPokemonBySpecies(bundle: GameBundle): Map<string, string> {
  let map = defaultPokemonBySpeciesCache.get(bundle);
  if (map) return map;
  map = new Map<string, string>();
  for (const slug in bundle.pokemon) {
    const entry = bundle.pokemon[slug];
    if (!map.has(entry.species_slug) || entry.is_default_form) {
      map.set(entry.species_slug, slug);
    }
  }
  defaultPokemonBySpeciesCache.set(bundle, map);
  return map;
}

function resolvePokemonSlug(bundle: GameBundle, speciesOrSlug: string): string | null {
  if (speciesOrSlug in bundle.pokemon) return speciesOrSlug;
  return getDefaultPokemonBySpecies(bundle).get(speciesOrSlug) ?? null;
}

export function resolveEvolutionItem(
  bundle: GameBundle,
  rawSlugOrName: string,
): { slug: string; name: string; inBundle: boolean } {
  const trimmed = rawSlugOrName.trim();
  if (trimmed in bundle.items) {
    return { slug: trimmed, name: bundle.items[trimmed].name, inBundle: true };
  }
  const resolvedSlug = resolveBundleSlug(trimmed, bundle.items);
  if (resolvedSlug) {
    return { slug: resolvedSlug, name: bundle.items[resolvedSlug].name, inBundle: true };
  }
  return {
    slug: normalizeSlug(trimmed),
    name: trimmed.includes("-") ? toTitleCase(trimmed) : trimmed,
    inBundle: false,
  };
}

const EXTRA_RULES: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/^time:\s*(.+)$/i, (m) => toTitleCase(m[1])],
  [/^gender:\s*(.+)$/i, (m) => toTitleCase(m[1].trim().toLowerCase())],
  [/^happiness\s*>=\s*\d+$/i, () => "Friendship"],
  [/^beauty\s*>=\s*(\d+)$/i, (m) => `Beauty ≥ ${m[1]}`],
  [/^knows\s+(.+)$/i, (m) => `Knows ${m[1].trim()}`],
  [/^at\s+(.+)$/i, (m) => `At ${m[1].trim()}`],
];

function makeBadge(
  label: string,
  subParts: string[],
  item: { slug: string; name: string; inBundle: boolean } | null = null,
  locationName?: string | null,
): EvolutionConditionBadge {
  return {
    label,
    sublabel: subParts.length > 0 ? subParts.join(" · ") : null,
    itemSlug: item?.slug ?? null,
    itemName: item?.name ?? null,
    itemInBundle: item?.inBundle ?? false,
    ...(locationName !== undefined ? { locationName } : {}),
  };
}

export function parseEvolutionCondition(bundle: GameBundle, step: EvolutionStep): EvolutionConditionBadge {
  let heldItemRaw: string | null = null;
  let locationName: string | null = null;
  const parts: string[] = [];

  for (const part of (step.condition_text ?? "").split(",").map((p) => p.trim()).filter(Boolean)) {
    const holdMatch = /^holding\s+(.+)$/i.exec(part);
    if (holdMatch && !heldItemRaw) {
      heldItemRaw = holdMatch[1].trim();
      continue;
    }
    const atMatch = /^at\s+(.+)$/i.exec(part);
    if (atMatch) locationName = atMatch[1].trim();
    const rule = EXTRA_RULES.find(([re]) => re.test(part));
    parts.push(rule ? rule[1](rule[0].exec(part)!) : part);
  }

  const rawItem = step.item ?? heldItemRaw;
  const item = rawItem ? resolveEvolutionItem(bundle, rawItem) : null;

  switch (step.trigger) {
    case "trade":
      return item ? makeBadge(`Holding ${item.name}`, ["Trade", ...parts], item) : makeBadge("Trade", parts);
    case "use-item":
      return makeBadge(item ? item.name : "Use item", parts, item);
    case "shed":
      return makeBadge(step.min_level !== null ? `Lv. ${step.min_level}` : "Level up", ["Empty party slot"]);
    case "level-up": {
      if (item) {
        return makeBadge(`Holding ${item.name}`, [step.min_level !== null ? `Lv. ${step.min_level}` : "Lv. up", ...parts], item);
      }
      if (step.min_level !== null) return makeBadge(`Lv. ${step.min_level}`, parts, null, locationName);
      if (parts.length > 0) return makeBadge(parts[0], parts.slice(1), null, locationName);
      return makeBadge("Level up", []);
    }
    default:
      return makeBadge(toTitleCase(step.trigger), parts, item);
  }
}

const normalizedLocationNamesCache = new WeakMap<GameBundle, Set<string>>();

function getNormalizedLocationNames(bundle: GameBundle): Set<string> {
  let names = normalizedLocationNamesCache.get(bundle);
  if (names) return names;
  names = new Set<string>();
  for (const locId in bundle.locations) {
    names.add(normalizeAlnum(bundle.locations[locId].name));
  }
  normalizedLocationNamesCache.set(bundle, names);
  return names;
}

function deduplicateEdgeConditions(bundle: GameBundle, raw: EvolutionConditionBadge[]): EvolutionConditionBadge[] {
  const locNames = getNormalizedLocationNames(bundle);
  const hasInGameLoc = raw.some((c) => c.locationName && locNames.has(normalizeAlnum(c.locationName)));

  const seen = new Set<string>();
  let seenBeauty = false;
  const deduped: EvolutionConditionBadge[] = [];

  for (const c of raw) {
    if (c.locationName && hasInGameLoc && !locNames.has(normalizeAlnum(c.locationName))) continue;
    if (c.label === "Level up" && !c.sublabel && !c.itemSlug && raw.length > 1) continue;
    if (c.label.startsWith("Beauty ")) {
      if (seenBeauty) continue;
      seenBeauty = true;
    }
    const key = `${c.label}|${c.sublabel ?? ""}|${c.itemSlug ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(c);
    }
  }
  return deduped.length > 0 ? deduped : raw.slice(0, 1);
}

function groupEvolutionEdges(bundle: GameBundle, slug: string, entry: PokemonEntry) {
  const grouped = new Map<string, EvolutionConditionBadge[]>();
  for (const step of entry.evolutions) {
    const target = resolvePokemonSlug(bundle, step.to_species);
    if (!target || target === slug) continue;
    const badge = parseEvolutionCondition(bundle, step);
    let list = grouped.get(target);
    if (!list) grouped.set(target, (list = []));
    list.push(badge);
  }
  return grouped;
}

export function buildEvolutionTree(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  pokemonSlug: string,
): EvolutionTreeNode | null {
  const current = bundle.pokemon[pokemonSlug];
  const rootSlug = current ? (dexIndex.familyRootByPokemon[pokemonSlug] ?? pokemonSlug) : null;
  if (!current || !rootSlug || !(rootSlug in bundle.pokemon)) return null;

  const visited = new Set<string>();
  const buildNode = (slug: string): EvolutionTreeNode | null => {
    if (visited.has(slug)) return null;
    const entry = bundle.pokemon[slug];
    if (!entry) return null;
    visited.add(slug);

    const edges: EvolutionTreeEdge[] = [];
    const edgeTargets = new Set<string>();
    const addEdges = (from: string, fromEntry: PokemonEntry) => {
      for (const [targetSlug, rawConds] of groupEvolutionEdges(bundle, from, fromEntry).entries()) {
        if (edgeTargets.has(targetSlug)) continue;
        const target = buildNode(targetSlug);
        if (target) {
          edgeTargets.add(targetSlug);
          edges.push({ conditions: deduplicateEdgeConditions(bundle, rawConds), target });
        }
      }
    };
    addEdges(slug, entry);
    // Regional/alternate forms may carry evolutions the default form lacks (e.g. Galarian Meowth -> Perrserker).
    for (const formSlug of dexIndex.familyMembersByRoot[rootSlug] ?? []) {
      const form = bundle.pokemon[formSlug];
      if (formSlug !== slug && form && form.species_slug === entry.species_slug) addEdges(formSlug, form);
    }
    return {
      slug,
      pokemon: entry,
      isCurrent: slug === pokemonSlug || entry.species_slug === current.species_slug,
      edges,
    };
  };
  return buildNode(rootSlug);
}

export function getNextEvolutions(bundle: GameBundle, pokemonSlug: string): NextEvolutionOption[] {
  const entry = bundle.pokemon[pokemonSlug];
  if (!entry || entry.evolutions.length === 0) return [];
  const options: NextEvolutionOption[] = [];
  for (const [targetSlug, rawConds] of groupEvolutionEdges(bundle, pokemonSlug, entry).entries()) {
    const pokemon = bundle.pokemon[targetSlug];
    if (pokemon) options.push({ slug: targetSlug, pokemon, conditions: deduplicateEdgeConditions(bundle, rawConds) });
  }
  return options;
}

export function countEvolutionNodes(node: EvolutionTreeNode | null): number {
  if (!node) return 0;
  return node.edges.reduce((sum, e) => sum + countEvolutionNodes(e.target), 1);
}
