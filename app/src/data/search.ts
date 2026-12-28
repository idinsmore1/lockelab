import { formatTrainerDisplayName } from "./dex.ts";
import { titleCaseSlug } from "./format.ts";
import type { GameBundle } from "../types/bundle.ts";

export type SearchCategory = "trainer" | "pokemon" | "location" | "move" | "type" | "item" | "ability";

export interface SearchResultItem {
  kind: SearchCategory; slug: string; title: string; subtitle: string; score: number; badge?: string;
}
export interface SearchResultGroup { category: SearchCategory; label: string; items: SearchResultItem[]; }

interface IndexedText {
  text: string;
  hasSpaces: boolean;
  words: readonly string[];
  noSpaces: string;
}

export interface SearchDocument {
  kind: SearchCategory; slug: string; title: string; subtitle: string;
  primaryNorm: string; secondaryNorms: string[]; combinedNorm: string;
  primaryField: IndexedText; secondaryFields: IndexedText[]; combinedField: IndexedText;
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

function buildIndexedText(text: string): IndexedText {
  const hasSpaces = text.includes(" ");
  if (!hasSpaces) {
    return { text, hasSpaces: false, words: text ? [text] : [], noSpaces: text };
  }
  const words = text.split(" ");
  return { text, hasSpaces: true, words, noSpaces: words.join("") };
}

function truncateText(value: string, maxLength: number): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLength) return cleaned;
  const sliced = cleaned.slice(0, maxLength - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace >= Math.floor(maxLength * 0.5) ? sliced.slice(0, lastSpace) : sliced).trimEnd()}…`;
}

let dlCap = 64;
let dlPrev2 = new Int16Array(dlCap);
let dlPrev1 = new Int16Array(dlCap);
let dlCurr = new Int16Array(dlCap);

function ensureDlCapacity(needed: number): void {
  if (needed <= dlCap) return;
  while (dlCap < needed) dlCap *= 2;
  dlPrev2 = new Int16Array(dlCap);
  dlPrev1 = new Int16Array(dlCap);
  dlCurr = new Int16Array(dlCap);
}

function damerauLevenshtein(a: string, b: string, maxDist: number): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (m === 0) return n;
  if (n === 0) return m;

  ensureDlCapacity(n + 1);
  let prev2 = dlPrev2;
  let prev1 = dlPrev1;
  let curr = dlCurr;

  for (let j = 0; j <= n; j += 1) prev1[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    let rowMin = i;
    const ai = a.charCodeAt(i - 1);
    const aiPrev = i > 1 ? a.charCodeAt(i - 2) : -1;
    for (let j = 1; j <= n; j += 1) {
      const bj = b.charCodeAt(j - 1);
      const subCost = ai === bj ? 0 : 1;
      let best = prev1[j] + 1;
      const ins = curr[j - 1] + 1;
      if (ins < best) best = ins;
      const sub = prev1[j - 1] + subCost;
      if (sub < best) best = sub;
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && aiPrev === bj) {
        const trans = prev2[j - 2] + 1;
        if (trans < best) best = trans;
      }
      curr[j] = best;
      if (best < rowMin) rowMin = best;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev2;
    prev2 = prev1;
    prev1 = curr;
    curr = tmp;
  }
  return prev1[n];
}

function subsequenceScore(needle: string, haystack: string): number {
  const nLen = needle.length;
  const hLen = haystack.length;
  if (!nLen || nLen > hLen) return 0;
  let ni = 0;
  let firstIdx = -1;
  let lastIdx = -1;
  for (let hi = 0; hi < hLen && ni < nLen; hi += 1) {
    if (haystack.charCodeAt(hi) === needle.charCodeAt(ni)) {
      if (firstIdx === -1) firstIdx = hi;
      lastIdx = hi;
      ni += 1;
    }
  }
  return ni < nLen
    ? 0
    : 0.42 + (firstIdx === 0 ? 0.14 : 0) + (nLen / (lastIdx - firstIdx + 1)) * 0.14 + (nLen / hLen) * 0.08;
}

const DIGITS_ONLY_RE = /^\d+$/;

function scoreTokenAgainstWord(token: string, word: string, currentBest: number, isNumericToken: boolean): number {
  if (token === word) return 1.0;
  if (word.startsWith(token)) return 0.9 - Math.min(0.12, (word.length - token.length) * 0.015);
  if (token.length <= 2) return 0;
  if (word.includes(token)) return 0.78 - Math.min(0.12, (word.length - token.length) * 0.015);
  if (isNumericToken) return 0;
  const sub = subsequenceScore(token, word);
  const maxEdits = token.length <= 5 ? 1 : 2;
  const lenDiff = Math.abs(word.length - token.length);
  if (lenDiff > maxEdits) return sub;
  const maxPossibleEdit = 0.72 - Math.min(0.1, lenDiff * 0.02);
  if (maxPossibleEdit <= sub || maxPossibleEdit <= currentBest) return sub;
  const dist = damerauLevenshtein(token, word, maxEdits);
  const editScore = dist <= maxEdits
    ? (dist === 1 ? 0.72 : 0.56) - Math.min(0.1, lenDiff * 0.02)
    : 0;
  return editScore > sub ? editScore : sub;
}

function scoreIndexed(
  q: string,
  qTokens: readonly string[],
  qTokenNumeric: readonly boolean[],
  spacedQ: string,
  field: IndexedText,
): number {
  const t = field.text;
  if (!q || !t) return 0;
  if (q === t) return 1000;
  if (t.startsWith(q)) return 850 - Math.min(80, t.length - q.length);

  const hasSpaces = field.hasSpaces;
  const wordStartMatch = (): number => {
    if (!hasSpaces || !t.includes(spacedQ)) return 0;
    const words = field.words;
    for (let i = 1; i < words.length; i += 1) {
      if (words[i].startsWith(q)) return 700 - Math.min(80, i * 10 + (words[i].length - q.length));
    }
    return 0;
  };
  if (q.length <= 2) return wordStartMatch();

  const checkCollapsed = q.length >= 4 && qTokens.length === 1 && hasSpaces;
  const noSpaces = field.noSpaces;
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

  const tWords = field.words;
  let sum = 0;
  let prevIdx = -1;
  let inOrder = true;
  for (let ti = 0; ti < qTokens.length; ti += 1) {
    const token = qTokens[ti];
    const isNum = qTokenNumeric[ti];
    let best = 0;
    let bestIdx = -1;
    for (let wi = 0; wi < tWords.length; wi += 1) {
      const s = scoreTokenAgainstWord(token, tWords[wi], best, isNum);
      if (s > best) {
        best = s;
        bestIdx = wi;
        if (best === 1.0) break;
      }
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
  if (!q) return 0;
  const qTokens = q.split(" ");
  const qTokenNumeric = qTokens.map((tok) => DIGITS_ONLY_RE.test(tok));
  return scoreIndexed(q, qTokens, qTokenNumeric, ` ${q}`, buildIndexedText(normalizeText(target)));
}

function makeDocument(
  params: Omit<SearchDocument, "primaryNorm" | "secondaryNorms" | "combinedNorm" | "primaryField" | "secondaryFields" | "combinedField" | "bonusScore"> & {
    primary: string; secondary: string[]; bonusScore?: number;
  },
): SearchDocument {
  const primaryNorm = normalizeText(params.primary);
  const seenSec = new Set<string>();
  const secondaryNorms: string[] = [];
  for (let i = 0; i < params.secondary.length; i += 1) {
    const raw = params.secondary[i];
    if (!raw || !raw.trim()) continue;
    const norm = normalizeText(raw);
    if (!norm || norm === primaryNorm || seenSec.has(norm)) continue;
    seenSec.add(norm);
    secondaryNorms.push(norm);
  }
  const combinedNorm = primaryNorm
    ? (secondaryNorms.length > 0 ? `${primaryNorm} ${secondaryNorms.join(" ")}` : primaryNorm)
    : secondaryNorms.join(" ");
  return {
    kind: params.kind, slug: params.slug, title: params.title, subtitle: params.subtitle,
    primaryNorm, secondaryNorms, combinedNorm,
    primaryField: buildIndexedText(primaryNorm),
    secondaryFields: secondaryNorms.map(buildIndexedText),
    combinedField: buildIndexedText(combinedNorm),
    bonusScore: params.bonusScore ?? 0, badge: params.badge,
    isBoss: params.isBoss, bossOrder: params.bossOrder, storyOrder: params.storyOrder,
  };
}

const omnisearchIndexCache = new WeakMap<GameBundle, OmnisearchIndex>();

export function buildOmnisearchIndex(bundle: GameBundle): OmnisearchIndex {
  const cached = omnisearchIndexCache.get(bundle);
  if (cached) return cached;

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
  const index: OmnisearchIndex = { documents, trainersBySlug, bosses, storyLocations };
  omnisearchIndexCache.set(bundle, index);
  return index;
}

function toResultItem(doc: SearchDocument, score: number, nextBossId?: string | null): SearchResultItem {
  const isNext = doc.kind === "trainer" && Boolean(nextBossId) && doc.slug === nextBossId;
  return { kind: doc.kind, slug: doc.slug, title: doc.title, subtitle: isNext ? `${doc.subtitle}, next boss` : doc.subtitle, score, badge: doc.badge };
}

function buildDefaultGroups(
  index: OmnisearchIndex,
  maxPerCategory: number,
  nextBossId?: string | null,
  category?: SearchCategory | null,
): SearchResultGroup[] {
  if (maxPerCategory <= 0) return [];
  const groups: SearchResultGroup[] = [];
  const push = (cat: SearchCategory, docs: SearchDocument[], base: number) => {
    if (docs.length > 0) {
      groups.push({
        category: cat,
        label: CATEGORY_LABELS[cat],
        items: docs.map((d, i) => toResultItem(d, base - i, nextBossId)),
      });
    }
  };

  const pickTrainers = (limit: number): SearchDocument[] => {
    const picks: SearchDocument[] = [];
    const seen = new Set<string>();
    const add = (doc: SearchDocument | undefined) => {
      if (!doc || seen.has(doc.slug) || picks.length >= limit) return;
      seen.add(doc.slug);
      picks.push(doc);
    };
    if (nextBossId) add(index.trainersBySlug.get(nextBossId));
    for (const boss of index.bosses) {
      if (picks.length >= limit) break;
      add(boss);
    }
    if (picks.length < limit && (picks.length === 0 || category === "trainer")) {
      for (const doc of index.documents) {
        if (picks.length >= limit) break;
        if (doc.kind === "trainer") add(doc);
      }
    }
    return picks;
  };

  const pickLocations = (limit: number): SearchDocument[] => {
    if (!category) {
      return index.storyLocations.length
        ? index.storyLocations.slice(0, limit)
        : index.documents.filter((d) => d.kind === "location").slice(0, limit);
    }
    const picks: SearchDocument[] = [];
    const seen = new Set<string>();
    for (const loc of index.storyLocations) {
      if (picks.length >= limit) break;
      seen.add(loc.slug);
      picks.push(loc);
    }
    for (const doc of index.documents) {
      if (picks.length >= limit) break;
      if (doc.kind === "location" && !seen.has(doc.slug)) {
        seen.add(doc.slug);
        picks.push(doc);
      }
    }
    return picks;
  };

  if (category) {
    if (category === "trainer") {
      push("trainer", pickTrainers(maxPerCategory), 1000);
    } else if (category === "location") {
      push("location", pickLocations(maxPerCategory), 900);
    } else {
      push(
        category,
        index.documents.filter((d) => d.kind === category).slice(0, maxPerCategory),
        800,
      );
    }
    return groups;
  }

  const cap = Math.min(maxPerCategory, 5);
  push("trainer", pickTrainers(cap), 1000);
  push("location", pickLocations(cap), 900);
  if (groups.length === 0) push("pokemon", index.documents.filter((d) => d.kind === "pokemon").slice(0, cap), 800);
  return groups;
}

export function searchOmnisearch(
  index: OmnisearchIndex | null,
  query: string,
  options?: { nextBossId?: string | null; maxPerCategory?: number; category?: SearchCategory | null },
): SearchResultGroup[] {
  if (!index) return [];
  const maxPerCategory = options?.maxPerCategory ?? 6;
  const nextBossId = options?.nextBossId;
  const category = options?.category ?? null;
  const q = normalizeText(query);
  if (!q) return buildDefaultGroups(index, maxPerCategory, nextBossId, category);
  if (maxPerCategory <= 0) return [];

  const qTokens = q.split(" ");
  const qTokenNumeric = qTokens.map((tok) => DIGITS_ONLY_RE.test(tok));
  const spacedQ = ` ${q}`;
  const isMultiToken = qTokens.length > 1;
  const grouped = new Map<SearchCategory, SearchResultItem[]>();

  const docs = index.documents;
  for (let di = 0; di < docs.length; di += 1) {
    const doc = docs[di];
    if (category && doc.kind !== category) continue;
    const primaryScore = scoreIndexed(q, qTokens, qTokenNumeric, spacedQ, doc.primaryField);
    let bestSec = 0;
    if (primaryScore < 720) {
      const secFields = doc.secondaryFields;
      for (let si = 0; si < secFields.length; si += 1) {
        const s = scoreIndexed(q, qTokens, qTokenNumeric, spacedQ, secFields[si]);
        if (s > bestSec) {
          bestSec = s;
          if (bestSec === 1000) break;
        }
      }
    }
    const secWeighted = bestSec * 0.72;
    let baseScore = primaryScore >= secWeighted ? primaryScore : secWeighted;
    if (isMultiToken && baseScore < 650) {
      const combWeighted = scoreIndexed(q, qTokens, qTokenNumeric, spacedQ, doc.combinedField) * 0.65;
      if (combWeighted > baseScore) baseScore = combWeighted;
    }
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
