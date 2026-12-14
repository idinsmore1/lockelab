export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const isFiniteNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

export const isOptStr = (v: unknown): v is string | undefined =>
  v === undefined || typeof v === "string";

export const isOptNullStr = (v: unknown): v is string | null | undefined =>
  v === undefined || v === null || typeof v === "string";

export const isStrArr = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/**
 * True when `v` is a string that cannot resolve to an inherited `Object.prototype` member
 * (e.g. "constructor", "__proto__", "toString") when used to index a plain-object lookup map
 * such as `bundle.pokemon[slug]` or `run.encounters[id]`.
 */
export const isSafeKey = (v: unknown): v is string =>
  typeof v === "string" && !(v in Object.prototype);
