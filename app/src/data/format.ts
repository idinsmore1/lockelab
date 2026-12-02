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
