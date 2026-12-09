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

export function resolveBundleSlug<T extends { name: string }>(
  raw: string,
  record: Record<string, T>,
): string | null {
  const targetSlug = normalizeSlug(raw);
  if (!targetSlug) return null;
  if (Object.prototype.hasOwnProperty.call(record, targetSlug)) return targetSlug;

  const entries = Object.entries(record);
  const direct = entries.find(
    ([slug, e]) => normalizeSlug(slug) === targetSlug || normalizeSlug(e.name) === targetSlug,
  );
  if (direct) return direct[0];

  const targetAlnum = normalizeAlnum(raw);
  return (
    entries.find(
      ([slug, e]) => normalizeAlnum(slug) === targetAlnum || normalizeAlnum(e.name) === targetAlnum,
    )?.[0] ?? null
  );
}
