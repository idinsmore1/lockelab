export type MoveCategory = "physical" | "special" | "status";
export type BattleFormat = "singles" | "doubles" | "multi";
export type BossCategory = "gym" | "elite_four" | "champion" | "rival" | "evil_team" | "story";

export interface StatSpread {
  hp: number; attack: number; defense: number; sp_atk: number; sp_def: number; speed: number;
}
export interface BaseStats extends StatSpread { bst: number; }
export interface GameMeta {
  id: string; name: string; extends: string | null; generation: number;
  mechanics_generation?: number | null;
  version: string; version_group: string; region: string; pokedex: string | null;
  sprite_url_template: string; sprite_fallback_url_template: string; default_rules: string[];
}
export interface EvolutionStep {
  to_species: string; trigger: string; min_level: number | null; item: string | null; condition_text: string | null;
}
export interface LevelUpMove { level: number; move: string; }
export interface Learnset { level_up: LevelUpMove[]; machine: string[]; tutor: string[]; egg: string[]; }
export interface PokemonEntry {
  id: number; species_id: number; species_slug: string; regional_dex: number | null;
  name: string; display_name: string; form_name: string | null; aliases: string[];
  is_default_form: boolean; is_mega: boolean; is_battle_only: boolean; other_forms: string[];
  types: string[]; abilities: string[]; base_stats: BaseStats; ev_yield: Record<string, number>;
  capture_rate: number; growth_rate: string; evolutions: EvolutionStep[]; learnset: Learnset;
}
export interface MoveEntry {
  name: string; type: string; category: MoveCategory; power: number | null;
  accuracy: number | null; pp: number; priority: number; short_effect: string;
}
export interface AbilityEntry { name: string; short_effect: string; }
export interface TypeDamageRelations {
  double_damage_to: string[]; half_damage_to: string[]; no_damage_to: string[];
}
export interface TypeEntry { name: string; damage_relations: TypeDamageRelations; }
export interface ItemEntry { name: string; category: string; short_effect: string; }
export interface NatureEntry { name: string; increased_stat: string | null; decreased_stat: string | null; }
export interface NearbyLocation { location_id: string; direction: string | null; }
export interface EncounterEntry {
  pokemon_id: string; min_level: number; max_level: number; rate: number; conditions: string[];
}
export interface LocationAreaEntry { id: string; name: string; encounters: Record<string, EncounterEntry[]>; }
export interface TrainerSectionEntry {
  id: string; name: string; story_order: number | null; trainer_ids: string[];
}
export interface LocationEntry {
  name: string; story_order: number | null; is_encounter_area: boolean;
  nearby: NearbyLocation[]; encounters: Record<string, EncounterEntry[]>;
  areas?: LocationAreaEntry[]; trainer_ids: string[];
  trainer_sections?: TrainerSectionEntry[];
}
export interface TrainerPokemon {
  pokemon_id: string; level: number; ability: string | null; held_item: string | null;
  moves: string[]; nature: string | null; ivs: StatSpread | null; evs: StatSpread | null;
}
export interface TrainerEntry {
  name: string; trainer_class: string; location_id: string | null; battle_format: BattleFormat;
  is_boss: boolean; boss_category?: BossCategory | null; boss_order: number | null;
  story_order?: number | null; badge_number: number | null; level_cap: number | null;
  specialty_type: string | null; notes: string | null; party: TrainerPokemon[];
}
export interface GameBundle {
  schema_version: string; meta: GameMeta;
  pokemon: Record<string, PokemonEntry>; moves: Record<string, MoveEntry>;
  abilities: Record<string, AbilityEntry>; types: Record<string, TypeEntry>;
  items: Record<string, ItemEntry>; natures: Record<string, NatureEntry>;
  locations: Record<string, LocationEntry>; trainers: Record<string, TrainerEntry>;
}
export interface GameCatalogEntry {
  id: string; name: string; extends: string | null; generation: number;
  mechanics_generation?: number | null; region: string; bundle_file: string;
}
export interface GameCatalog { schema_version: string; games: GameCatalogEntry[]; }

export type StatTuple6 = [number, number, number, number, number, number];
export type V2EncTuple = [string, number, number, number, ...string[]];
export interface GameBundleV2 {
  v: 2; meta: GameMeta; mIds: string[];
  pokemon: Record<string, {
    i: number; sp: number; ss?: string; rd?: number; n: string; dn?: string; fn?: string;
    al?: string[]; df?: 0; mg?: 1; bo?: 1; of?: string[]; t: string[]; ab?: string[];
    bs: StatTuple6; ev?: Record<string, number>; cr: number; gr: string;
    evo?: Array<[string, string, (number | null)?, (string | null)?, (string | null)?]>;
    lu?: number[]; tm?: number[]; tu?: number[]; eg?: number[];
  }>;
  moves: Record<string, [string, string, 0 | 1 | 2, number, (number | null)?, (number | null)?, number?, string?]>;
  abilities: Record<string, string | [string, string]>;
  types: Record<string, [string, string[], string[], string[]]>;
  items: Record<string, [string, string, string?]>;
  natures: Record<string, [string, (string | null)?, (string | null)?]>;
  locations: Record<string, {
    n: string; so?: number; ea?: 0; nb?: Array<string | [string, string]>;
    enc?: Record<string, V2EncTuple[]>; ar?: Array<[string, string, Record<string, V2EncTuple[]>]>;
    tr?: string[]; ts?: Array<[string, string, string[], (number | null)?]>;
  }>;
  trainers: Record<string, {
    n: string; tc?: string; loc?: string; bf?: "doubles" | "multi"; b?: 1;
    bc?: BossCategory; bo?: number; so?: number; bn?: number; lc?: number; st?: string; nt?: string;
    p?: Array<{ p: string; l: number; ab?: string; it?: string; mv?: number[]; na?: string; iv?: StatTuple6; ev?: StatTuple6 }>;
  }>;
}
