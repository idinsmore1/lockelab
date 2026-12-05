import { titleCaseSlug } from "./format";
import type { DerivedDexIndex } from "./dex";
import type { EvolutionStep, GameBundle, PokemonEntry } from "../types/bundle";

export interface EvolutionConditionBadge {
  /** Primary short text above the arrow, e.g. "Lv. 16", "Holding Metal Coat", "Water Stone". */
  label: string;
  /** Optional secondary detail line, e.g. "Trade", "Lv. up · Night", "Male". */
  sublabel: string | null;
  /** Resolved item slug for sprite rendering, e.g. "metal-coat", "water-stone", "up-grade". */
  itemSlug: string | null;
  /** Display name of the item (for alt/title text and clickable Item tab). */
  itemName: string | null;
  /** True if `itemSlug` exists in `bundle.items` and can open an Item tab. */
  itemInBundle: boolean;
  /** Internal tag used to filter out out-of-region location-based duplicates when an in-game location exists. */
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

function normalizeLookupKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function toItemSlugFallback(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function resolvePokemonSlug(
  bundle: GameBundle,
  speciesOrSlug: string,
): string | null {
  if (speciesOrSlug in bundle.pokemon) {
    return speciesOrSlug;
  }
  let fallback: string | null = null;
  for (const [slug, entry] of Object.entries(bundle.pokemon)) {
    if (entry.species_slug === speciesOrSlug) {
      if (entry.is_default_form) {
        return slug;
      }
      if (!fallback) {
        fallback = slug;
      }
    }
  }
  return fallback;
}

/**
 * Resolve an item slug and display name from either a bundle item slug (`"water-stone"`)
 * or a display name extracted from `condition_text` (`"Metal Coat"`, `"King’s Rock"`, `"Upgrade"`).
 */
export function resolveEvolutionItem(
  bundle: GameBundle,
  rawSlugOrName: string,
): { slug: string; name: string; inBundle: boolean } {
  const trimmed = rawSlugOrName.trim();
  if (trimmed in bundle.items) {
    return {
      slug: trimmed,
      name: bundle.items[trimmed].name,
      inBundle: true,
    };
  }

  const targetNorm = normalizeLookupKey(trimmed);
  for (const [slug, item] of Object.entries(bundle.items)) {
    if (normalizeLookupKey(item.name) === targetNorm || normalizeLookupKey(slug) === targetNorm) {
      return {
        slug,
        name: item.name,
        inBundle: true,
      };
    }
  }

  return {
    slug: toItemSlugFallback(trimmed),
    name: trimmed.includes("-") ? toTitleCase(trimmed) : trimmed,
    inBundle: false,
  };
}

function formatExtraConditionPart(part: string): string {
  const trimmed = part.trim();
  const timeMatch = /^time:\s*(.+)$/i.exec(trimmed);
  if (timeMatch) {
    return toTitleCase(timeMatch[1]);
  }
  const genderMatch = /^gender:\s*(.+)$/i.exec(trimmed);
  if (genderMatch) {
    const g = genderMatch[1].trim().toLowerCase();
    if (g === "male") return "Male";
    if (g === "female") return "Female";
    return toTitleCase(g);
  }
  if (/^happiness\s*>=\s*\d+$/i.test(trimmed)) {
    return "Friendship";
  }
  const beautyMatch = /^beauty\s*>=\s*(\d+)$/i.exec(trimmed);
  if (beautyMatch) {
    return `Beauty ≥ ${beautyMatch[1]}`;
  }
  const knowsMatch = /^knows\s+(.+)$/i.exec(trimmed);
  if (knowsMatch) {
    return `Knows ${knowsMatch[1].trim()}`;
  }
  const atMatch = /^at\s+(.+)$/i.exec(trimmed);
  if (atMatch) {
    return `At ${atMatch[1].trim()}`;
  }
  return trimmed;
}

/**
 * Parse a single `EvolutionStep` into a structured visual badge with optional item sprite info.
 */
export function parseEvolutionCondition(
  bundle: GameBundle,
  step: EvolutionStep,
): EvolutionConditionBadge {
  const rawParts = (step.condition_text ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  let heldItemRaw: string | null = null;
  let locationName: string | null = null;
  const remainingParts: string[] = [];

  for (const part of rawParts) {
    const holdMatch = /^holding\s+(.+)$/i.exec(part);
    if (holdMatch && !heldItemRaw) {
      heldItemRaw = holdMatch[1].trim();
      continue;
    }
    const atMatch = /^at\s+(.+)$/i.exec(part);
    if (atMatch) {
      locationName = atMatch[1].trim();
    }
    remainingParts.push(formatExtraConditionPart(part));
  }

  const resolvedItem = step.item
    ? resolveEvolutionItem(bundle, step.item)
    : heldItemRaw
      ? resolveEvolutionItem(bundle, heldItemRaw)
      : null;

  if (step.trigger === "trade") {
    if (resolvedItem) {
      const subParts = ["Trade", ...remainingParts];
      return {
        label: `Holding ${resolvedItem.name}`,
        sublabel: subParts.join(" · "),
        itemSlug: resolvedItem.slug,
        itemName: resolvedItem.name,
        itemInBundle: resolvedItem.inBundle,
      };
    }
    return {
      label: "Trade",
      sublabel: remainingParts.length > 0 ? remainingParts.join(" · ") : null,
      itemSlug: null,
      itemName: null,
      itemInBundle: false,
    };
  }

  if (step.trigger === "use-item") {
    if (resolvedItem) {
      return {
        label: resolvedItem.name,
        sublabel: remainingParts.length > 0 ? remainingParts.join(" · ") : null,
        itemSlug: resolvedItem.slug,
        itemName: resolvedItem.name,
        itemInBundle: resolvedItem.inBundle,
      };
    }
    return {
      label: "Use item",
      sublabel: remainingParts.length > 0 ? remainingParts.join(" · ") : null,
      itemSlug: null,
      itemName: null,
      itemInBundle: false,
    };
  }

  if (step.trigger === "shed") {
    return {
      label: step.min_level !== null ? `Lv. ${step.min_level}` : "Level up",
      sublabel: "Empty party slot",
      itemSlug: null,
      itemName: null,
      itemInBundle: false,
    };
  }

  if (step.trigger === "level-up") {
    if (resolvedItem) {
      const subParts = [
        step.min_level !== null ? `Lv. ${step.min_level}` : "Lv. up",
        ...remainingParts,
      ];
      return {
        label: `Holding ${resolvedItem.name}`,
        sublabel: subParts.join(" · "),
        itemSlug: resolvedItem.slug,
        itemName: resolvedItem.name,
        itemInBundle: resolvedItem.inBundle,
      };
    }
    if (step.min_level !== null) {
      return {
        label: `Lv. ${step.min_level}`,
        sublabel: remainingParts.length > 0 ? remainingParts.join(" · ") : null,
        itemSlug: null,
        itemName: null,
        itemInBundle: false,
        locationName,
      };
    }
    if (remainingParts.length > 0) {
      const [first, ...rest] = remainingParts;
      return {
        label: first,
        sublabel: rest.length > 0 ? rest.join(" · ") : null,
        itemSlug: null,
        itemName: null,
        itemInBundle: false,
        locationName,
      };
    }
    return {
      label: "Level up",
      sublabel: null,
      itemSlug: null,
      itemName: null,
      itemInBundle: false,
    };
  }

  return {
    label: toTitleCase(step.trigger),
    sublabel: remainingParts.length > 0 ? remainingParts.join(" · ") : null,
    itemSlug: resolvedItem?.slug ?? null,
    itemName: resolvedItem?.name ?? null,
    itemInBundle: resolvedItem?.inBundle ?? false,
  };
}

function deduplicateEdgeConditions(
  bundle: GameBundle,
  rawConditions: EvolutionConditionBadge[],
): EvolutionConditionBadge[] {
  // Build normalized set of location names present in this game bundle so we can
  // drop out-of-region location duplicates (e.g. Pinwheel Forest / Twist Mountain in Platinum)
  // when an in-game location condition (e.g. Eterna Forest / Route 217) is present.
  const bundleLocationNames = new Set(
    Object.values(bundle.locations).map((loc) => normalizeLookupKey(loc.name)),
  );

  const locationBadges = rawConditions.filter((c) => Boolean(c.locationName));
  const hasInGameLocation = locationBadges.some(
    (c) => c.locationName && bundleLocationNames.has(normalizeLookupKey(c.locationName)),
  );

  const filtered = rawConditions.filter((c) => {
    if (c.locationName && hasInGameLocation) {
      return bundleLocationNames.has(normalizeLookupKey(c.locationName));
    }
    // Drop generic bare "Level up" if there are more specific conditions for the same target
    if (
      c.label === "Level up" &&
      !c.sublabel &&
      !c.itemSlug &&
      rawConditions.length > 1
    ) {
      return false;
    }
    return true;
  });

  // Deduplicate exact label+sublabel+itemSlug combos and redundant Beauty thresholds
  const seen = new Set<string>();
  let seenBeauty = false;
  const deduped: EvolutionConditionBadge[] = [];

  for (const cond of filtered) {
    if (cond.label.startsWith("Beauty ")) {
      if (seenBeauty) continue;
      seenBeauty = true;
    }
    const key = `${cond.label}|${cond.sublabel ?? ""}|${cond.itemSlug ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(cond);
  }

  return deduped.length > 0 ? deduped : rawConditions.slice(0, 1);
}

/**
 * Build the complete evolution tree for `pokemonSlug`'s family, rooted at the base
 * species and marking `pokemonSlug` (or its default form) as `isCurrent`.
 */
export function buildEvolutionTree(
  bundle: GameBundle,
  dexIndex: DerivedDexIndex,
  pokemonSlug: string,
): EvolutionTreeNode | null {
  const currentEntry = bundle.pokemon[pokemonSlug];
  if (!currentEntry) {
    return null;
  }

  const rootSlug = dexIndex.familyRootByPokemon[pokemonSlug] ?? pokemonSlug;
  if (!(rootSlug in bundle.pokemon)) {
    return null;
  }

  const currentSpeciesSlug = currentEntry.species_slug;
  const visited = new Set<string>();

  function buildNode(slug: string): EvolutionTreeNode | null {
    if (visited.has(slug)) {
      return null;
    }
    const entry = bundle.pokemon[slug];
    if (!entry) {
      return null;
    }
    visited.add(slug);

    const groupedByTarget = new Map<string, EvolutionConditionBadge[]>();
    for (const step of entry.evolutions) {
      const targetSlug = resolvePokemonSlug(bundle, step.to_species);
      if (!targetSlug || targetSlug === slug) continue;
      const badge = parseEvolutionCondition(bundle, step);
      const list = groupedByTarget.get(targetSlug);
      if (list) {
        list.push(badge);
      } else {
        groupedByTarget.set(targetSlug, [badge]);
      }
    }

    const edges: EvolutionTreeEdge[] = [];
    for (const [targetSlug, rawConditions] of groupedByTarget.entries()) {
      const targetNode = buildNode(targetSlug);
      if (!targetNode) continue;
      edges.push({
        conditions: deduplicateEdgeConditions(bundle, rawConditions),
        target: targetNode,
      });
    }

    return {
      slug,
      pokemon: entry,
      isCurrent:
        slug === pokemonSlug || entry.species_slug === currentSpeciesSlug,
      edges,
    };
  }

  return buildNode(rootSlug);
}

/**
 * Return the direct next evolution options for `pokemonSlug` in this game bundle,
 * with deduplicated human-readable evolution condition badges.
 */
export function getNextEvolutions(
  bundle: GameBundle,
  pokemonSlug: string,
): NextEvolutionOption[] {
  const entry = bundle.pokemon[pokemonSlug];
  if (!entry || entry.evolutions.length === 0) {
    return [];
  }

  const groupedByTarget = new Map<string, EvolutionConditionBadge[]>();
  for (const step of entry.evolutions) {
    const targetSlug = resolvePokemonSlug(bundle, step.to_species);
    if (!targetSlug || targetSlug === pokemonSlug) continue;
    const badge = parseEvolutionCondition(bundle, step);
    const list = groupedByTarget.get(targetSlug);
    if (list) {
      list.push(badge);
    } else {
      groupedByTarget.set(targetSlug, [badge]);
    }
  }

  const options: NextEvolutionOption[] = [];
  for (const [targetSlug, rawConditions] of groupedByTarget.entries()) {
    const targetPokemon = bundle.pokemon[targetSlug];
    if (!targetPokemon) continue;
    options.push({
      slug: targetSlug,
      pokemon: targetPokemon,
      conditions: deduplicateEdgeConditions(bundle, rawConditions),
    });
  }

  return options;
}

/**
 * Count the total number of Pokémon nodes in an evolution tree.
 */
export function countEvolutionNodes(node: EvolutionTreeNode | null): number {
  if (!node) return 0;
  let total = 1;
  for (const edge of node.edges) {
    total += countEvolutionNodes(edge.target);
  }
  return total;
}
