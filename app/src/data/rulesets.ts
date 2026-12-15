import { KNOWN_RULES } from "../types/run";

export type RulesetPresetId = "classic" | "hardcore" | "hardcore-plus" | "casual";
export type TypeRestrictionMode = "none" | "monolocke" | "apocalocke";

export interface RulesetPreset {
  id: RulesetPresetId;
  label: string;
  shortDescription: string;
  rules: readonly string[];
}

export interface RunTypeRestriction {
  mode: TypeRestrictionMode;
  types: string[];
  allowFutureEvos: boolean;
}

export interface ApocalockeDisasterPreset {
  id: string;
  label: string;
  types: readonly string[];
}

export const EGG_HATCH_RULE_ID = "egg-hatch-clause";
export const MONOLOCKE_RULE_ID = "monolocke";
export const APOCALOCKE_RULE_ID = "apocalocke";
export const TYPE_ALLOW_EVOS_RULE_ID = "type-allow-evos";
export const TYPE_RULE_PREFIX = "type:";

export const POKEMON_TYPE_IDS = [
  "normal",
  "fire",
  "water",
  "electric",
  "grass",
  "ice",
  "fighting",
  "poison",
  "ground",
  "flying",
  "psychic",
  "bug",
  "rock",
  "ghost",
  "dragon",
  "dark",
  "steel",
  "fairy",
] as const;

export type PokemonTypeId = (typeof POKEMON_TYPE_IDS)[number];

const POKEMON_TYPE_SET = new Set<string>(POKEMON_TYPE_IDS);

export const RULESET_PRESETS: readonly RulesetPreset[] = [
  {
    id: "classic",
    label: "Classic",
    shortDescription: "Standard Nuzlocke",
    rules: ["first-encounter", "dupes-clause", "nicknames"],
  },
  {
    id: "hardcore",
    label: "Hardcore",
    shortDescription: "Level caps · Set · No items",
    rules: ["first-encounter", "dupes-clause", "level-caps", "nicknames", "set-mode", "no-items-in-battle"],
  },
  {
    id: "hardcore-plus",
    label: "Hardcore+",
    shortDescription: "All caps · Set · No items",
    rules: [
      "first-encounter",
      "dupes-clause",
      "level-caps",
      "rival-level-caps",
      "final-e4-level-cap",
      "nicknames",
      "set-mode",
      "no-items-in-battle",
    ],
  },
  {
    id: "casual",
    label: "Casual",
    shortDescription: "Tracker only",
    rules: [],
  },
] as const;

export const APOCALOCKE_DISASTERS: readonly ApocalockeDisasterPreset[] = [
  { id: "nuclear", label: "☢️ Nuclear", types: ["poison", "fire", "psychic", "rock", "dark"] },
  { id: "flood", label: "🌊 Flood", types: ["water", "electric", "flying", "grass", "dragon"] },
  { id: "ice-age", label: "❄️ Ice Age", types: ["ice", "steel", "fighting", "rock", "psychic"] },
  { id: "drought", label: "🏜️ Drought", types: ["ground", "fire", "grass", "rock", "poison"] },
] as const;

export function formatPokemonTypeName(typeId: string): string {
  const normalized = typeId.trim().toLowerCase();
  return normalized ? normalized.charAt(0).toUpperCase() + normalized.slice(1) : "";
}

export function isTypeRestrictionToken(ruleId: string): boolean {
  return (
    ruleId === MONOLOCKE_RULE_ID ||
    ruleId === APOCALOCKE_RULE_ID ||
    ruleId === TYPE_ALLOW_EVOS_RULE_ID ||
    ruleId.startsWith(TYPE_RULE_PREFIX)
  );
}

export function parseRunTypeRestriction(rules: readonly string[]): RunTypeRestriction {
  const mode: TypeRestrictionMode = rules.includes(MONOLOCKE_RULE_ID)
    ? "monolocke"
    : rules.includes(APOCALOCKE_RULE_ID)
      ? "apocalocke"
      : "none";

  const seen = new Set<string>();
  const types: string[] = [];
  for (const r of rules) {
    if (!r.startsWith(TYPE_RULE_PREFIX)) continue;
    const slug = r.slice(TYPE_RULE_PREFIX.length).trim().toLowerCase();
    if (!POKEMON_TYPE_SET.has(slug) || seen.has(slug)) continue;
    seen.add(slug);
    types.push(slug);
  }

  return {
    mode,
    types: mode === "monolocke" ? types.slice(0, 1) : types,
    allowFutureEvos: rules.includes(TYPE_ALLOW_EVOS_RULE_ID),
  };
}

export function applyTypeRestrictionToRules(rules: readonly string[], restriction: RunTypeRestriction): string[] {
  const base = rules.filter((r) => !isTypeRestrictionToken(r));
  if (restriction.mode === "none") return base;

  const validTypes: string[] = [];
  const seen = new Set<string>();
  for (const raw of restriction.types) {
    const slug = raw.trim().toLowerCase();
    if (!POKEMON_TYPE_SET.has(slug) || seen.has(slug)) continue;
    seen.add(slug);
    validTypes.push(slug);
    if (restriction.mode === "monolocke") break;
  }

  const next = [...base, restriction.mode === "monolocke" ? MONOLOCKE_RULE_ID : APOCALOCKE_RULE_ID];
  for (const t of validTypes) next.push(`${TYPE_RULE_PREFIX}${t}`);
  if (restriction.allowFutureEvos) next.push(TYPE_ALLOW_EVOS_RULE_ID);
  return next;
}

/**
 * Detects which built-in preset matches the run's core rules.
 * `egg-hatch-clause` and type-restriction tokens are orthogonal flags, so toggling them
 * preserves Classic / Hardcore / Hardcore+ / Casual classification instead of falling back to Custom.
 */
export function detectRulesetPreset(rules: readonly string[]): RulesetPresetId | "custom" {
  const coreRules = new Set(
    rules.filter((r) => r !== EGG_HATCH_RULE_ID && !isTypeRestrictionToken(r)),
  );
  for (const preset of RULESET_PRESETS) {
    if (preset.rules.length === coreRules.size && preset.rules.every((r) => coreRules.has(r))) {
      return preset.id;
    }
  }
  return "custom";
}

export function applyRulesetPreset(rules: readonly string[], presetId: RulesetPresetId): string[] {
  const preset = RULESET_PRESETS.find((p) => p.id === presetId);
  if (!preset) return [...rules];

  const preservedSuffix = rules.filter((r) => r === EGG_HATCH_RULE_ID || isTypeRestrictionToken(r));
  const next = [...preset.rules];
  for (const token of preservedSuffix) {
    if (!next.includes(token)) next.push(token);
  }
  return next;
}

export function getPresetLabel(presetId: RulesetPresetId | "custom"): string {
  if (presetId === "custom") return "Custom";
  return RULESET_PRESETS.find((p) => p.id === presetId)?.label ?? "Custom";
}

export function countCoreRules(rules: readonly string[]): number {
  return rules.filter((r) => !isTypeRestrictionToken(r)).length;
}

export function getRunRulesetSummary(rules: readonly string[]): string {
  const presetId = detectRulesetPreset(rules);
  const restriction = parseRunTypeRestriction(rules);
  const baseLabel = getPresetLabel(presetId);

  if (restriction.mode === "monolocke") {
    const typeName = restriction.types[0] ? `${formatPokemonTypeName(restriction.types[0])} ` : "";
    return `${baseLabel} · ${typeName}Monolocke`;
  }
  if (restriction.mode === "apocalocke") {
    const suffix = restriction.types.length > 0 ? ` (${restriction.types.length} types)` : "";
    return `${baseLabel} · Apocalocke${suffix}`;
  }

  const coreCount = countCoreRules(rules);
  if (coreCount === 0) return "Casual";
  if (presetId === "custom") {
    return `Custom · ${coreCount} ${coreCount === 1 ? "rule" : "rules"}`;
  }
  return `${baseLabel} · ${coreCount} ${coreCount === 1 ? "rule" : "rules"}`;
}

export function formatRuleToken(ruleId: string): { label: string; description?: string } | null {
  if (ruleId in KNOWN_RULES) return KNOWN_RULES[ruleId];
  if (ruleId === MONOLOCKE_RULE_ID) {
    return { label: "Monolocke", description: "Only catch and use Pokémon of a single chosen type." };
  }
  if (ruleId === APOCALOCKE_RULE_ID) {
    return { label: "Apocalocke", description: "Only catch and use Pokémon of the chosen surviving types." };
  }
  if (ruleId === TYPE_ALLOW_EVOS_RULE_ID) {
    return {
      label: "Allow future evolutions",
      description: "Pre-evolutions that gain an allowed type upon evolving are eligible.",
    };
  }
  if (ruleId.startsWith(TYPE_RULE_PREFIX)) {
    const typeName = formatPokemonTypeName(ruleId.slice(TYPE_RULE_PREFIX.length));
    return { label: `${typeName} type` };
  }
  return null;
}

export function pickRandomTypes(count: number): string[] {
  const pool = [...POKEMON_TYPE_IDS];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.max(1, Math.min(count, pool.length)));
}
