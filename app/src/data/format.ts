/**
 * Title-cases a slug ("super-rod" -> "Super Rod"). `separator` controls which
 * characters split words; the default splits on hyphens and underscores.
 */
export function titleCaseSlug(
  slug: string,
  separator: string | RegExp = /[-_]+/,
): string {
  return slug
    .split(separator)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * Format a Pokémon growth-rate slug into a human-readable label.
 */
export function formatGrowthRate(rate: string): string {
  return titleCaseSlug(rate);
}

/**
 * Normalize an arbitrary name or slug into a lowercase hyphenated slug.
 */
export function normalizeSlug(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`\u2018\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Normalize an arbitrary name or slug into lowercase alphanumeric characters only.
 */
export function normalizeAlnum(raw: string): string {
  return normalizeSlug(raw).replace(/-/g, "");
}

/**
 * Resolve a raw name or slug against a bundle record keyed by slug, matching
 * exact/normalized slug first and falling back to alphanumeric comparison.
 */
export function resolveBundleSlug<T extends { name: string }>(
  raw: string,
  record: Record<string, T>,
): string | null {
  const targetSlug = normalizeSlug(raw);
  if (!targetSlug) {
    return null;
  }
  if (Object.prototype.hasOwnProperty.call(record, targetSlug)) {
    return targetSlug;
  }

  for (const [slug, entry] of Object.entries(record)) {
    if (normalizeSlug(slug) === targetSlug || normalizeSlug(entry.name) === targetSlug) {
      return slug;
    }
  }

  const targetAlnum = normalizeAlnum(raw);
  for (const [slug, entry] of Object.entries(record)) {
    if (normalizeAlnum(slug) === targetAlnum || normalizeAlnum(entry.name) === targetAlnum) {
      return slug;
    }
  }

  return null;
}
