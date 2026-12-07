import { formatTrainerDisplayName } from "./dex.ts";
import { titleCaseSlug } from "./format.ts";
import type { GameBundle } from "../types/bundle.ts";

export type SearchCategory =
  | "trainer"
  | "pokemon"
  | "location"
  | "move"
  | "type"
  | "item"
  | "ability";

export interface SearchResultItem {
  kind: SearchCategory;
  slug: string;
  title: string;
  subtitle: string;
  score: number;
  badge?: string;
}

export interface SearchResultGroup {
  category: SearchCategory;
  label: string;
  items: SearchResultItem[];
}

interface NormalizedField {
  normalized: string;
  words: string[];
  noSpaces: string;
}

export interface SearchDocument {
  kind: SearchCategory;
  slug: string;
  title: string;
  subtitle: string;
  primary: string;
  secondary: string[];
  primaryField: NormalizedField;
  secondaryFields: NormalizedField[];
  combinedField: NormalizedField;
  bonusScore: number;
  badge?: string;
  isBoss?: boolean;
  bossOrder?: number | null;
  storyOrder?: number | null;
}

export interface OmnisearchIndex {
  documents: SearchDocument[];
  trainersBySlug: Map<string, SearchDocument>;
  bosses: SearchDocument[];
  storyLocations: SearchDocument[];
}

const CATEGORY_LABELS: Record<SearchCategory, string> = {
  trainer: "Trainers",
  pokemon: "Pokémon",
  location: "Locations",
  move: "Moves",
  type: "Types",
  item: "Items",
  ability: "Abilities",
};

const CATEGORY_ORDER: Record<SearchCategory, number> = {
  trainer: 0,
  pokemon: 1,
  location: 2,
  move: 3,
  type: 4,
  item: 5,
  ability: 6,
};

/**
 * Normalize a string for fuzzy search: lowercase and collapse hyphens,
 * underscores, and punctuation to single spaces.
 */
function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildNormalizedField(value: string): NormalizedField {
  const normalized = normalizeText(value);
  return {
    normalized,
    words: normalized ? normalized.split(" ") : [],
    noSpaces: normalized ? normalized.replace(/\s+/g, "") : "",
  };
}

function capitalizeWords(value: string): string {
  return titleCaseSlug(value.trim(), /[-_\s]+/);
}

function truncateText(value: string, maxLength: number): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  const sliced = cleaned.slice(0, maxLength - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(maxLength * 0.5) ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}…`;
}

/**
 * Restricted Damerau-Levenshtein (optimal string alignment) distance.
 * Returns `maxDist + 1` early if length difference alone exceeds `maxDist`.
 */
function damerauLevenshtein(a: string, b: string, maxDist: number): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) {
    return maxDist + 1;
  }
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  );
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = best;
    }
  }

  return dp[m][n];
}

function subsequenceScore(needle: string, haystack: string): number {
  if (needle.length === 0 || needle.length > haystack.length) {
    return 0;
  }
  let ni = 0;
  let firstIdx = -1;
  let lastIdx = -1;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi += 1) {
    if (haystack[hi] === needle[ni]) {
      if (firstIdx === -1) firstIdx = hi;
      lastIdx = hi;
      ni += 1;
    }
  }
  if (ni < needle.length) {
    return 0;
  }
  const span = lastIdx - firstIdx + 1;
  const compactness = needle.length / span;
  const coverage = needle.length / haystack.length;
  const startsAtWordStart = firstIdx === 0 ? 0.14 : 0;
  return 0.42 + startsAtWordStart + compactness * 0.14 + coverage * 0.08;
}

function maxEditsForToken(length: number): number {
  if (length <= 2) return 0;
  if (length <= 5) return 1;
  return 2;
}

function scoreTokenAgainstWord(token: string, word: string): number {
  if (token === word) {
    return 1.0;
  }
  if (word.startsWith(token)) {
    return 0.9 - Math.min(0.12, (word.length - token.length) * 0.015);
  }
  if (token.length <= 2) {
    return 0;
  }
  if (word.includes(token)) {
    return 0.78 - Math.min(0.12, (word.length - token.length) * 0.015);
  }
  // Avoid noisy edit-distance/subsequence matches on purely numeric tokens (e.g. "#010" vs "100" or "10%")
  if (/^\d+$/.test(token)) {
    return 0;
  }

  let best = 0;
  const maxEdits = maxEditsForToken(token.length);
  if (maxEdits > 0) {
    const dist = damerauLevenshtein(token, word, maxEdits);
    if (dist <= maxEdits) {
      const base = dist === 1 ? 0.72 : 0.56;
      best = Math.max(
        best,
        base - Math.min(0.1, Math.abs(word.length - token.length) * 0.02)
      );
    }
  }

  const sub = subsequenceScore(token, word);
  if (sub > best) {
    best = sub;
  }

  return best;
}

function scoreNormalized(
  queryField: NormalizedField,
  targetField: NormalizedField
): number {
  const q = queryField.normalized;
  const t = targetField.normalized;
  if (!q || !t) {
    return 0;
  }

  // Exact match
  if (q === t) {
    return 1000;
  }

  // Short 1-2 char queries require exact, prefix, or word-start match to avoid noise
  if (q.length <= 2) {
    if (t.startsWith(q)) {
      return 850 - Math.min(80, t.length - q.length);
    }
    for (let i = 0; i < targetField.words.length; i += 1) {
      const word = targetField.words[i];
      if (word.startsWith(q)) {
        return 700 - Math.min(80, i * 10 + (word.length - q.length));
      }
    }
    return 0;
  }

  // Prefix match
  if (t.startsWith(q)) {
    return 850 - Math.min(80, t.length - q.length);
  }

  // Collapsed-space exact / prefix match (e.g. "mrmime" -> "Mr. Mime")
  if (q.length >= 4 && queryField.words.length === 1) {
    if (targetField.noSpaces === q) {
      return 830;
    }
    if (targetField.noSpaces.startsWith(q)) {
      return 790 - Math.min(60, targetField.noSpaces.length - q.length);
    }
  }

  // Word-start match
  for (let i = 0; i < targetField.words.length; i += 1) {
    const word = targetField.words[i];
    if (word.startsWith(q)) {
      return 700 - Math.min(80, i * 10 + (word.length - q.length));
    }
  }

  // Substring match
  const subIdx = t.indexOf(q);
  if (subIdx !== -1) {
    return 550 - Math.min(70, subIdx * 2 + Math.floor((t.length - q.length) / 2));
  }

  if (q.length >= 4 && queryField.words.length === 1) {
    const noSpaceIdx = targetField.noSpaces.indexOf(q);
    if (noSpaceIdx !== -1) {
      return (
        500 -
        Math.min(
          60,
          noSpaceIdx * 2 + Math.floor((targetField.noSpaces.length - q.length) / 2)
        )
      );
    }
  }

  // Multi-token & fuzzy word matching: every query token must match a target word
  const qTokens = queryField.words;
  const tWords = targetField.words;
  if (qTokens.length === 0 || tWords.length === 0) {
    return 0;
  }

  let tokenScoreSum = 0;
  let prevWordIndex = -1;
  let inOrder = true;

  for (const token of qTokens) {
    let bestWordScore = 0;
    let bestWordIdx = -1;
    for (let wi = 0; wi < tWords.length; wi += 1) {
      const s = scoreTokenAgainstWord(token, tWords[wi]);
      if (s > bestWordScore) {
        bestWordScore = s;
        bestWordIdx = wi;
      }
    }
    if (bestWordScore <= 0) {
      return 0;
    }
    if (bestWordIdx < prevWordIndex) {
      inOrder = false;
    }
    prevWordIndex = bestWordIdx;
    tokenScoreSum += bestWordScore;
  }

  const avgTokenScore = tokenScoreSum / qTokens.length;
  const orderBonus = qTokens.length > 1 && inOrder ? 15 : 0;
  return Math.round(avgTokenScore * 450 + orderBonus);
}

/**
 * Score a query string against a target string using normalized exact, prefix,
 * word-start, substring, subsequence, and bounded Damerau-Levenshtein matching.
 * Returns 0 when there is no match.
 */
export function fuzzyScore(query: string, target: string): number {
  const queryField = buildNormalizedField(query);
  const targetField = buildNormalizedField(target);
  return scoreNormalized(queryField, targetField);
}

function makeDocument(params: {
  kind: SearchCategory;
  slug: string;
  title: string;
  subtitle: string;
  primary: string;
  secondary: string[];
  bonusScore?: number;
  badge?: string;
  isBoss?: boolean;
  bossOrder?: number | null;
  storyOrder?: number | null;
}): SearchDocument {
  const cleanedSecondary = params.secondary.filter((s) => s.trim().length > 0);
  const combined = [params.primary, ...cleanedSecondary].join(" ");
  return {
    kind: params.kind,
    slug: params.slug,
    title: params.title,
    subtitle: params.subtitle,
    primary: params.primary,
    secondary: cleanedSecondary,
    primaryField: buildNormalizedField(params.primary),
    secondaryFields: cleanedSecondary.map(buildNormalizedField),
    combinedField: buildNormalizedField(combined),
    bonusScore: params.bonusScore ?? 0,
    badge: params.badge,
    isBoss: params.isBoss,
    bossOrder: params.bossOrder,
    storyOrder: params.storyOrder,
  };
}

/**
 * Build an in-memory Omnisearch index for all 7 entity categories in a GameBundle.
 */
export function buildOmnisearchIndex(bundle: GameBundle): OmnisearchIndex {
  const documents: SearchDocument[] = [];
  const trainersBySlug = new Map<string, SearchDocument>();
  const bosses: SearchDocument[] = [];
  const storyLocations: SearchDocument[] = [];

  // 1. Trainers
  for (const [slug, trainer] of Object.entries(bundle.trainers)) {
    const locationName = trainer.location_id
      ? bundle.locations[trainer.location_id]?.name ?? ""
      : "";

    let subtitle: string;
    if (trainer.specialty_type) {
      subtitle = `${capitalizeWords(trainer.specialty_type)}-type team`;
    } else if (trainer.trainer_class && locationName) {
      subtitle = `${capitalizeWords(trainer.trainer_class)} · ${locationName}`;
    } else if (trainer.trainer_class) {
      subtitle = capitalizeWords(trainer.trainer_class);
    } else if (locationName) {
      subtitle = locationName;
    } else {
      subtitle = "Trainer";
    }

    const badge = trainer.is_boss
      ? trainer.badge_number != null
        ? `Gym ${trainer.badge_number}`
        : "Boss"
      : undefined;

    const displayName = formatTrainerDisplayName(trainer);
    const doc = makeDocument({
      kind: "trainer",
      slug,
      title: displayName,
      subtitle,
      primary: displayName,
      secondary: [
        trainer.name,
        trainer.trainer_class,
        trainer.specialty_type ?? "",
        trainer.notes ?? "",
        locationName,
      ],
      bonusScore: trainer.is_boss ? 60 : 0,
      badge,
      isBoss: trainer.is_boss,
      bossOrder: trainer.boss_order,
    });

    documents.push(doc);
    trainersBySlug.set(slug, doc);
    if (trainer.is_boss) {
      bosses.push(doc);
    }
  }

  // 2. Pokémon
  for (const [slug, p] of Object.entries(bundle.pokemon)) {
    const typesLabel = p.types.map(capitalizeWords).join(" / ");
    const dexLabel =
      p.regional_dex != null
        ? `#${String(p.regional_dex).padStart(3, "0")}`
        : `National #${String(p.species_id).padStart(3, "0")}`;
    const subtitle = typesLabel ? `${typesLabel} · ${dexLabel}` : dexLabel;

    const regionalTokens =
      p.regional_dex != null
        ? [`#${p.regional_dex}`, `#${String(p.regional_dex).padStart(3, "0")}`]
        : [];
    const nationalTokens = [
      `#${p.species_id}`,
      `#${String(p.species_id).padStart(3, "0")}`,
    ];

    const doc = makeDocument({
      kind: "pokemon",
      slug,
      title: p.display_name,
      subtitle,
      primary: p.display_name,
      secondary: [
        p.name,
        p.species_slug,
        p.form_name ?? "",
        ...p.aliases,
        ...p.types,
        ...regionalTokens,
        ...nationalTokens,
      ],
      badge: p.is_mega
        ? "Mega"
        : p.form_name
          ? capitalizeWords(p.form_name)
          : undefined,
    });
    documents.push(doc);
  }

  // 3. Locations
  for (const [slug, loc] of Object.entries(bundle.locations)) {
    const hasWildEncounters =
      loc.is_encounter_area ||
      Object.values(loc.encounters).some((entries) => entries.length > 0) ||
      (loc.areas ?? []).some((area) =>
        Object.values(area.encounters).some((entries) => entries.length > 0),
      );
    const trainerCount = loc.trainer_ids.length;
    const parts: string[] = [];
    if (hasWildEncounters) {
      parts.push("Wild encounters");
    }
    if (trainerCount > 0) {
      parts.push(`${trainerCount} ${trainerCount === 1 ? "trainer" : "trainers"}`);
    }
    const subtitle = parts.length > 0 ? parts.join(" · ") : "Location";

    const doc = makeDocument({
      kind: "location",
      slug,
      title: loc.name,
      subtitle,
      primary: loc.name,
      secondary: [slug],
      storyOrder: loc.story_order,
    });
    documents.push(doc);
    if (loc.story_order != null) {
      storyLocations.push(doc);
    }
  }

  // 4. Moves
  for (const [slug, move] of Object.entries(bundle.moves)) {
    const parts = [capitalizeWords(move.type), capitalizeWords(move.category)];
    if (move.power != null && move.power > 0) {
      parts.push(`${move.power} power`);
    }
    const subtitle = parts.join(", ");

    documents.push(
      makeDocument({
        kind: "move",
        slug,
        title: move.name,
        subtitle,
        primary: move.name,
        secondary: [move.type, move.category, slug],
      })
    );
  }

  // 5. Types
  for (const [slug, typeEntry] of Object.entries(bundle.types)) {
    const typeLabel = capitalizeWords(typeEntry.name);
    documents.push(
      makeDocument({
        kind: "type",
        slug,
        title: typeLabel,
        subtitle: `Matchups and every ${typeLabel}-type in this game`,
        primary: typeEntry.name,
        secondary: [slug],
      })
    );
  }

  // 6. Items
  for (const [slug, item] of Object.entries(bundle.items)) {
    const categoryLabel = item.category ? capitalizeWords(item.category) : "";
    const effectLabel = item.short_effect ? truncateText(item.short_effect, 60) : "";
    const subtitle =
      categoryLabel && effectLabel
        ? `${categoryLabel} · ${effectLabel}`
        : categoryLabel || effectLabel || "Item";

    documents.push(
      makeDocument({
        kind: "item",
        slug,
        title: item.name,
        subtitle,
        primary: item.name,
        secondary: [item.category, item.short_effect],
      })
    );
  }

  // 7. Abilities
  for (const [slug, ability] of Object.entries(bundle.abilities)) {
    const subtitle = ability.short_effect
      ? truncateText(ability.short_effect, 72)
      : "Ability";

    documents.push(
      makeDocument({
        kind: "ability",
        slug,
        title: ability.name,
        subtitle,
        primary: ability.name,
        secondary: [ability.short_effect],
      })
    );
  }

  bosses.sort((a, b) => {
    const ao = a.bossOrder ?? Number.MAX_SAFE_INTEGER;
    const bo = b.bossOrder ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return a.title.localeCompare(b.title);
  });

  storyLocations.sort((a, b) => {
    const ao = a.storyOrder ?? Number.MAX_SAFE_INTEGER;
    const bo = b.storyOrder ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return a.title.localeCompare(b.title);
  });

  return {
    documents,
    trainersBySlug,
    bosses,
    storyLocations,
  };
}

function toResultItem(
  doc: SearchDocument,
  score: number,
  nextBossId?: string | null
): SearchResultItem {
  const isNextBoss =
    doc.kind === "trainer" && Boolean(nextBossId) && doc.slug === nextBossId;
  return {
    kind: doc.kind,
    slug: doc.slug,
    title: doc.title,
    subtitle: isNextBoss ? `${doc.subtitle}, next boss` : doc.subtitle,
    score,
    badge: doc.badge,
  };
}

function buildDefaultGroups(
  index: OmnisearchIndex,
  maxPerCategory: number,
  nextBossId?: string | null
): SearchResultGroup[] {
  const groups: SearchResultGroup[] = [];
  const cap = Math.min(maxPerCategory, 5);
  if (cap <= 0) {
    return groups;
  }

  // Boss trainers quick-jump (putting nextBossId first if present)
  const trainerPicks: SearchDocument[] = [];
  const seenTrainers = new Set<string>();
  if (nextBossId) {
    const nextBossDoc = index.trainersBySlug.get(nextBossId);
    if (nextBossDoc) {
      trainerPicks.push(nextBossDoc);
      seenTrainers.add(nextBossDoc.slug);
    }
  }
  for (const boss of index.bosses) {
    if (trainerPicks.length >= cap) break;
    if (!seenTrainers.has(boss.slug)) {
      trainerPicks.push(boss);
      seenTrainers.add(boss.slug);
    }
  }
  if (trainerPicks.length === 0) {
    for (const doc of index.documents) {
      if (doc.kind === "trainer") {
        trainerPicks.push(doc);
        if (trainerPicks.length >= cap) break;
      }
    }
  }
  if (trainerPicks.length > 0) {
    groups.push({
      category: "trainer",
      label: CATEGORY_LABELS.trainer,
      items: trainerPicks.map((doc, idx) =>
        toResultItem(doc, 1000 - idx, nextBossId)
      ),
    });
  }

  // First few story locations
  const locationPicks: SearchDocument[] = index.storyLocations.slice(0, cap);
  if (locationPicks.length === 0) {
    for (const doc of index.documents) {
      if (doc.kind === "location") {
        locationPicks.push(doc);
        if (locationPicks.length >= cap) break;
      }
    }
  }
  if (locationPicks.length > 0) {
    groups.push({
      category: "location",
      label: CATEGORY_LABELS.location,
      items: locationPicks.map((doc, idx) =>
        toResultItem(doc, 900 - idx, nextBossId)
      ),
    });
  }

  // Fallback for minimal test bundles without trainers or locations
  if (groups.length === 0) {
    const pokemonPicks = index.documents
      .filter((doc) => doc.kind === "pokemon")
      .slice(0, cap);
    if (pokemonPicks.length > 0) {
      groups.push({
        category: "pokemon",
        label: CATEGORY_LABELS.pokemon,
        items: pokemonPicks.map((doc, idx) =>
          toResultItem(doc, 800 - idx, nextBossId)
        ),
      });
    }
  }

  return groups;
}

/**
 * Search the Omnisearch index and return non-empty groups ordered by top score.
 */
export function searchOmnisearch(
  index: OmnisearchIndex,
  query: string,
  options?: { nextBossId?: string | null; maxPerCategory?: number }
): SearchResultGroup[] {
  const maxPerCategory = options?.maxPerCategory ?? 6;
  const nextBossId = options?.nextBossId;

  if (!query.trim()) {
    return buildDefaultGroups(index, maxPerCategory, nextBossId);
  }

  if (maxPerCategory <= 0) {
    return [];
  }

  const queryField = buildNormalizedField(query);
  if (!queryField.normalized) {
    return buildDefaultGroups(index, maxPerCategory, nextBossId);
  }

  const isMultiToken = queryField.words.length > 1;
  const grouped = new Map<SearchCategory, SearchResultItem[]>();

  for (const doc of index.documents) {
    const primaryScore = scoreNormalized(queryField, doc.primaryField);

    let bestSecondaryScore = 0;
    for (const secField of doc.secondaryFields) {
      const s = scoreNormalized(queryField, secField);
      if (s > bestSecondaryScore) {
        bestSecondaryScore = s;
      }
    }

    const combinedScore = isMultiToken
      ? scoreNormalized(queryField, doc.combinedField) * 0.65
      : 0;

    const baseScore = Math.max(
      primaryScore,
      bestSecondaryScore * 0.72,
      combinedScore
    );

    if (baseScore <= 0) {
      continue;
    }

    const finalScore = baseScore + doc.bonusScore;
    const item = toResultItem(doc, finalScore, nextBossId);

    const bucket = grouped.get(doc.kind);
    if (bucket) {
      bucket.push(item);
    } else {
      grouped.set(doc.kind, [item]);
    }
  }

  const resultGroups: SearchResultGroup[] = [];
  for (const [category, items] of grouped.entries()) {
    items.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      const titleCmp = a.title.localeCompare(b.title);
      if (titleCmp !== 0) {
        return titleCmp;
      }
      return a.slug.localeCompare(b.slug);
    });

    const sliced = items.slice(0, maxPerCategory);
    if (sliced.length > 0) {
      resultGroups.push({
        category,
        label: CATEGORY_LABELS[category],
        items: sliced,
      });
    }
  }

  resultGroups.sort((a, b) => {
    const topA = a.items[0]?.score ?? 0;
    const topB = b.items[0]?.score ?? 0;
    if (topB !== topA) {
      return topB - topA;
    }
    return CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category];
  });

  return resultGroups;
}
