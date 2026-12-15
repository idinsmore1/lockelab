export function defineLazy<T extends object, K extends keyof T>(
  obj: T,
  key: K,
  compute: () => T[K],
): void {
  Object.defineProperty(obj, key, {
    enumerable: true,
    configurable: true,
    get() {
      const value = compute();
      Object.defineProperty(this, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      return value;
    },
  });
}

export function formatPlaytime(seconds: number, style: "colon" | "hm" = "colon"): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (style === "hm") {
    return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  }
  return `${hours}:${String(mins).padStart(2, "0")}`;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function titleCaseSlug(slug: string, separator: string | RegExp = /[-_]+/): string {
  return slug
    .split(separator)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function formatGrowthRate(rate: string): string {
  return titleCaseSlug(rate);
}

export function normalizeSlug(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`\u2018\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function normalizeAlnum(raw: string): string {
  return normalizeSlug(raw).replace(/-/g, "");
}

export function stripLeadingTrainerClass(text: string, trainerClass: string): string {
  const trimmedText = text.trim();
  const cls = trainerClass.trim();
  if (!cls || !trimmedText) return trimmedText;
  const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exact = trimmedText.replace(new RegExp(`^${escaped}(?:\\s+|$)`, "i"), "").trim();
  if (exact !== trimmedText) return exact;
  // Handle diacritic differences such as "Pokémon Trainer Red" vs "Pokemon Trainer".
  const normClass = normalizeSlug(cls);
  if (!normClass) return trimmedText;
  const classParts = normClass.split("-").length;
  const words = trimmedText.split(/\s+/);
  if (words.length > classParts && normalizeSlug(words.slice(0, classParts).join(" ")) === normClass) {
    return words.slice(classParts).join(" ").trim();
  }
  return trimmedText;
}

interface BundleSlugLookupCache {
  bySlug: Map<string, string>;
  byAlnum: Map<string, string>;
}

const bundleSlugLookupCache = new WeakMap<object, BundleSlugLookupCache>();

function getSlugLookupCache<T extends { name: string }>(record: Record<string, T>): BundleSlugLookupCache {
  let cache = bundleSlugLookupCache.get(record);
  if (cache) return cache;
  const bySlug = new Map<string, string>();
  const byAlnum = new Map<string, string>();
  for (const slug in record) {
    if (!Object.prototype.hasOwnProperty.call(record, slug)) continue;
    const entry = record[slug];
    const normSlug = normalizeSlug(slug);
    if (normSlug && !bySlug.has(normSlug)) bySlug.set(normSlug, slug);
    const normName = normalizeSlug(entry.name);
    if (normName && !bySlug.has(normName)) bySlug.set(normName, slug);
    const alnumSlug = normSlug.replace(/-/g, "");
    if (alnumSlug && !byAlnum.has(alnumSlug)) byAlnum.set(alnumSlug, slug);
    const alnumName = normName.replace(/-/g, "");
    if (alnumName && !byAlnum.has(alnumName)) byAlnum.set(alnumName, slug);
  }
  cache = { bySlug, byAlnum };
  bundleSlugLookupCache.set(record, cache);
  return cache;
}

export function resolveBundleSlug<T extends { name: string }>(
  raw: string,
  record: Record<string, T>,
): string | null {
  const targetSlug = normalizeSlug(raw);
  if (!targetSlug) return null;
  if (Object.prototype.hasOwnProperty.call(record, targetSlug)) return targetSlug;

  const cache = getSlugLookupCache(record);
  const direct = cache.bySlug.get(targetSlug);
  if (direct !== undefined) return direct;

  return cache.byAlnum.get(targetSlug.replace(/-/g, "")) ?? null;
}
