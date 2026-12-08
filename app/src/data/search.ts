import { formatTrainerDisplayName } from "./dex.ts";
import { titleCaseSlug } from "./format.ts";
import type { GameBundle } from "../types/bundle.ts";

export type SearchCategory = "trainer" | "pokemon" | "location" | "move" | "type" | "item" | "ability";

export interface SearchResultItem {
  kind: SearchCategory; slug: string; title: string; subtitle: string; score: number; badge?: string;
}
export interface SearchResultGroup { category: SearchCategory; label: string; items: SearchResultItem[]; }
export interface SearchDocument {
  kind: SearchCategory; slug: string; title: string; subtitle: string;
  primaryNorm: string; secondaryNorms: string[]; combinedNorm: string;
  bonusScore: number; badge?: string; isBoss?: boolean; bossOrder?: number | null; storyOrder?: number | null;
}
export interface OmnisearchIndex {
  documents: SearchDocument[]; trainersBySlug: Map<string, SearchDocument>;
  bosses: SearchDocument[]; storyLocations: SearchDocument[];
}

const CATEGORY_LABELS: Record<SearchCategory, string> = {
  trainer: "Trainers", pokemon: "Pokémon", location: "Locations",
  move: "Moves", type: "Types", item: "Items", ability: "Abilities",
};
const CATEGORY_ORDER: Record<SearchCategory, number> = {
  trainer: 0, pokemon: 1, location: 2, move: 3, type: 4, item: 5, ability: 6,
};

const normalizeText = (v: string): string =>
  v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
const capitalizeWords = (v: string): string => titleCaseSlug(v.trim(), /[-_\s]+/);

function truncateText(value: string, maxLength: number): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLength) return cleaned;
  const sliced = cleaned.slice(0, maxLength - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace >= Math.floor(maxLength * 0.5) ? sliced.slice(0, lastSpace) : sliced).trimEnd()}…`;
}

function damerauLevenshtein(a: string, b: string, maxDist: number): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      let best = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, dp[i - 2][j - 2] + 1);
      dp[i][j] = best;
    }
  }
  return dp[m][n];
}

function subsequenceScore(needle: string, haystack: string): number {
  if (!needle.length || needle.length > haystack.length) return 0;
  let ni = 0, firstIdx = -1, lastIdx = -1;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi += 1) {
    if (haystack[hi] === needle[ni]) {
      if (firstIdx === -1) firstIdx = hi;
      lastIdx = hi;
      ni += 1;
    }
  }
  return ni < needle.length
    ? 0
    : 0.42 + (firstIdx === 0 ? 0.14 : 0) + (needle.length / (lastIdx - firstIdx + 1)) * 0.14 + (needle.length / haystack.length) * 0.08;
}

function scoreTokenAgainstWord(token: string, word: string): number {
  if (token === word) return 1.0;
  if (word.startsWith(token)) return 0.9 - Math.min(0.12, (word.length - token.length) * 0.015);
  if (token.length <= 2) return 0;
  if (word.includes(token)) return 0.78 - Math.min(0.12, (word.length - token.length) * 0.015);
  if (/^\d+$/.test(token)) return 0;
  const maxEdits = token.length <= 5 ? 1 : 2;
  const dist = damerauLevenshtein(token, word, maxEdits);
  const editScore = dist <= maxEdits
    ? (dist === 1 ? 0.72 : 0.56) - Math.min(0.1, Math.abs(word.length - token.length) * 0.02)
    : 0;
  return Math.max(editScore, subsequenceScore(token, word));
}

function scoreNormalized(q: string, qTokens: string[], t: string): number {
  if (!q || !t) return 0;
  if (q === t) return 1000;
  if (t.startsWith(q)) return 850 - Math.min(80, t.length - q.length);

  const hasSpaces = t.includes(" ");
  const wordStartMatch = (): number => {
    if (!hasSpaces || !t.includes(` ${q}`)) return 0;
    const words = t.split(" ");
    for (let i = 1; i < words.length; i += 1) {
      if (words[i].startsWith(q)) return 700 - Math.min(80, i * 10 + (words[i].length - q.length));
    }
    return 0;
  };
  if (q.length <= 2) return wordStartMatch();

  const checkCollapsed = q.length >= 4 && qTokens.length === 1 && hasSpaces;
  const noSpaces = checkCollapsed ? t.replace(/ /g, "") : "";
  if (checkCollapsed) {
    if (noSpaces === q) return 830;
    if (noSpaces.startsWith(q)) return 790 - Math.min(60, noSpaces.length - q.length);
  }
  const wsScore = wordStartMatch();
  if (wsScore > 0) return wsScore;

  const subIdx = t.indexOf(q);
  if (subIdx !== -1) return 550 - Math.min(70, subIdx * 2 + Math.floor((t.length - q.length) / 2));
  if (checkCollapsed) {
    const nsIdx = noSpaces.indexOf(q);
    if (nsIdx !== -1) return 500 - Math.min(60, nsIdx * 2 + Math.floor((noSpaces.length - q.length) / 2));
  }
  if (qTokens.length === 0) return 0;

  const tWords = hasSpaces ? t.split(" ") : [t];
  let sum = 0, prevIdx = -1, inOrder = true;
  for (const token of qTokens) {
    let best = 0, bestIdx = -1;
    for (let wi = 0; wi < tWords.length; wi += 1) {
      const s = scoreTokenAgainstWord(token, tWords[wi]);
      if (s > best) { best = s; bestIdx = wi; }
    }
    if (best <= 0) return 0;
    if (bestIdx < prevIdx) inOrder = false;
    prevIdx = bestIdx;
    sum += best;
  }
  return Math.round((sum / qTokens.length) * 450 + (qTokens.length > 1 && inOrder ? 15 : 0));
}

export function fuzzyScore(query: string, target: string): number {
  const q = normalizeText(query);
  return q ? scoreNormalized(q, q.split(" "), normalizeText(target)) : 0;
}

function makeDocument(
  params: Omit<SearchDocument, "primaryNorm" | "secondaryNorms" | "combinedNorm" | "bonusScore"> & {
    primary: string; secondary: string[]; bonusScore?: number;
  },
): SearchDocument {
  const primaryNorm = normalizeText(params.primary);
  const secondaryNorms = params.secondary.map((s) => (s.trim() ? normalizeText(s) : "")).filter(Boolean);
  return {
    kind: params.kind, slug: params.slug, title: params.title, subtitle: params.subtitle,
    primaryNorm, secondaryNorms, combinedNorm: [primaryNorm, ...secondaryNorms].filter(Boolean).join(" "),
    bonusScore: params.bonusScore ?? 0, badge: params.badge,
    isBoss: params.isBoss, bossOrder: params.bossOrder, storyOrder: params.storyOrder,
  };
}

export function buildOmnisearchIndex(bundle: GameBundle): OmnisearchIndex {
  const documents: SearchDocument[] = [];
  const trainersBySlug = new Map<string, SearchDocument>();
  const bosses: SearchDocument[] = [];
  const storyLocations: SearchDocument[] = [];

  for (const [slug, t] of Object.entries(bundle.trainers)) {
    const locName = t.location_id ? bundle.locations[t.location_id]?.name ?? "" : "";
    const cls = t.trainer_class ? capitalizeWords(t.trainer_class) : "";
    const displayName = formatTrainerDisplayName(t);
    const doc = makeDocument({
      kind: "trainer", slug, title: displayName, primary: displayName,
      subtitle: t.specialty_type ? `${capitalizeWords(t.specialty_type)}-type team` : [cls, locName].filter(Boolean).join(" · ") || "Trainer",
      secondary: [t.name, t.trainer_class, t.specialty_type ?? "", t.notes ?? "", locName],
      bonusScore: t.is_boss ? 60 : 0,
      badge: t.is_boss ? (t.badge_number != null ? `Gym ${t.badge_number}` : "Boss") : undefined,
      isBoss: t.is_boss, bossOrder: t.boss_order,
    });
    documents.push(doc); trainersBySlug.set(slug, doc);
    if (t.is_boss) bosses.push(doc);
  }

  for (const [slug, p] of Object.entries(bundle.pokemon)) {
    const typesLabel = p.types.map(capitalizeWords).join(" / ");
    const dexLabel = p.regional_dex != null ? `#${String(p.regional_dex).padStart(3, "0")}` : `National #${String(p.species_id).padStart(3, "0")}`;
    const numTokens = (n: number) => [`#${n}`, `#${String(n).padStart(3, "0")}`];
    documents.push(makeDocument({
      kind: "pokemon", slug, title: p.display_name, primary: p.display_name,
      subtitle: typesLabel ? `${typesLabel} · ${dexLabel}` : dexLabel,
      secondary: [
        p.name, p.species_slug, p.form_name ?? "", ...p.aliases, ...p.types,
        ...(p.regional_dex != null ? numTokens(p.regional_dex) : []), ...numTokens(p.species_id),
      ],
      badge: p.is_mega ? "Mega" : p.form_name ? capitalizeWords(p.form_name) : undefined,
    }));
  }

  for (const [slug, loc] of Object.entries(bundle.locations)) {
    const hasEnc = loc.is_encounter_area || Object.values(loc.encounters).some((e) => e.length > 0) ||
      (loc.areas ?? []).some((a) => Object.values(a.encounters).some((e) => e.length > 0));
    const nTr = loc.trainer_ids.length;
    const doc = makeDocument({
      kind: "location", slug, title: loc.name, primary: loc.name, secondary: [slug], storyOrder: loc.story_order,
      subtitle: [...(hasEnc ? ["Wild encounters"] : []), ...(nTr > 0 ? [`${nTr} ${nTr === 1 ? "trainer" : "trainers"}`] : [])].join(" · ") || "Location",
    });
    documents.push(doc);
    if (loc.story_order != null) storyLocations.push(doc);
  }

  for (const [slug, m] of Object.entries(bundle.moves)) {
    documents.push(makeDocument({
      kind: "move", slug, title: m.name, primary: m.name, secondary: [m.type, m.category, slug],
      subtitle: [capitalizeWords(m.type), capitalizeWords(m.category), ...(m.power && m.power > 0 ? [`${m.power} power`] : [])].join(", "),
    }));
  }
  for (const [slug, t] of Object.entries(bundle.types)) {
    const label = capitalizeWords(t.name);
    documents.push(makeDocument({
      kind: "type", slug, title: label, primary: t.name, secondary: [slug],
      subtitle: `Matchups and every ${label}-type in this game`,
    }));
  }
  for (const [slug, item] of Object.entries(bundle.items)) {
    documents.push(makeDocument({
      kind: "item", slug, title: item.name, primary: item.name, secondary: [item.category, item.short_effect],
      subtitle: [item.category ? capitalizeWords(item.category) : "", item.short_effect ? truncateText(item.short_effect, 60) : ""].filter(Boolean).join(" · ") || "Item",
    }));
  }
  for (const [slug, ab] of Object.entries(bundle.abilities)) {
    documents.push(makeDocument({
      kind: "ability", slug, title: ab.name, primary: ab.name, secondary: [ab.short_effect],
      subtitle: ab.short_effect ? truncateText(ab.short_effect, 72) : "Ability",
    }));
  }

  bosses.sort((a, b) => (a.bossOrder ?? Number.MAX_SAFE_INTEGER) - (b.bossOrder ?? Number.MAX_SAFE_INTEGER) || a.title.localeCompare(b.title));
  storyLocations.sort((a, b) => (a.storyOrder ?? Number.MAX_SAFE_INTEGER) - (b.storyOrder ?? Number.MAX_SAFE_INTEGER) || a.title.localeCompare(b.title));
  return { documents, trainersBySlug, bosses, storyLocations };
}

function toResultItem(doc: SearchDocument, score: number, nextBossId?: string | null): SearchResultItem {
  const isNext = doc.kind === "trainer" && Boolean(nextBossId) && doc.slug === nextBossId;
  return { kind: doc.kind, slug: doc.slug, title: doc.title, subtitle: isNext ? `${doc.subtitle}, next boss` : doc.subtitle, score, badge: doc.badge };
}

function buildDefaultGroups(index: OmnisearchIndex, maxPerCategory: number, nextBossId?: string | null): SearchResultGroup[] {
  const cap = Math.min(maxPerCategory, 5);
  if (cap <= 0) return [];
  const groups: SearchResultGroup[] = [];
  const push = (category: SearchCategory, docs: SearchDocument[], base: number) => {
    if (docs.length > 0) groups.push({ category, label: CATEGORY_LABELS[category], items: docs.map((d, i) => toResultItem(d, base - i, nextBossId)) });
  };

  const trainerPicks: SearchDocument[] = [];
  const nextDoc = nextBossId ? index.trainersBySlug.get(nextBossId) : undefined;
  if (nextDoc) trainerPicks.push(nextDoc);
  for (const boss of index.bosses) {
    if (trainerPicks.length >= cap) break;
    if (boss.slug !== nextBossId) trainerPicks.push(boss);
  }
  if (trainerPicks.length === 0) trainerPicks.push(...index.documents.filter((d) => d.kind === "trainer").slice(0, cap));
  push("trainer", trainerPicks, 1000);

  const locPicks = index.storyLocations.length ? index.storyLocations.slice(0, cap) : index.documents.filter((d) => d.kind === "location").slice(0, cap);
  push("location", locPicks, 900);
  if (groups.length === 0) push("pokemon", index.documents.filter((d) => d.kind === "pokemon").slice(0, cap), 800);
  return groups;
}

export function searchOmnisearch(
  index: OmnisearchIndex | null,
  query: string,
  options?: { nextBossId?: string | null; maxPerCategory?: number },
): SearchResultGroup[] {
  if (!index) return [];
  const maxPerCategory = options?.maxPerCategory ?? 6;
  const nextBossId = options?.nextBossId;
  const q = normalizeText(query);
  if (!q) return buildDefaultGroups(index, maxPerCategory, nextBossId);
  if (maxPerCategory <= 0) return [];

  const qTokens = q.split(" ");
  const isMultiToken = qTokens.length > 1;
  const grouped = new Map<SearchCategory, SearchResultItem[]>();

  for (const doc of index.documents) {
    const primaryScore = scoreNormalized(q, qTokens, doc.primaryNorm);
    let bestSec = 0;
    for (const sec of doc.secondaryNorms) {
      const s = scoreNormalized(q, qTokens, sec);
      if (s > bestSec) bestSec = s;
    }
    const baseScore = Math.max(primaryScore, bestSec * 0.72, isMultiToken ? scoreNormalized(q, qTokens, doc.combinedNorm) * 0.65 : 0);
    if (baseScore <= 0) continue;

    let bucket = grouped.get(doc.kind);
    if (!bucket) grouped.set(doc.kind, (bucket = []));
    bucket.push(toResultItem(doc, baseScore + doc.bonusScore, nextBossId));
  }

  const resultGroups: SearchResultGroup[] = [];
  for (const [category, items] of grouped.entries()) {
    items.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title) || a.slug.localeCompare(b.slug));
    const sliced = items.slice(0, maxPerCategory);
    if (sliced.length > 0) resultGroups.push({ category, label: CATEGORY_LABELS[category], items: sliced });
  }
  return resultGroups.sort((a, b) => (b.items[0]?.score ?? 0) - (a.items[0]?.score ?? 0) || CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category]);
}
