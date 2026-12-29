"""Pydantic v2 models for the compiled GameBundle JSON output."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

MoveCategory = Literal["physical", "special", "status"]
BattleFormat = Literal["singles", "doubles", "multi"]
BossCategory = Literal["gym", "elite_four", "champion", "rival", "evil_team", "story"]

class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")

class BaseStats(_Strict):
    hp: int = Field(ge=1)
    attack: int = Field(ge=1)
    defense: int = Field(ge=1)
    sp_atk: int = Field(ge=1)
    sp_def: int = Field(ge=1)
    speed: int = Field(ge=1)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def bst(self) -> int:
        return self.hp + self.attack + self.defense + self.sp_atk + self.sp_def + self.speed

class StatSpread(_Strict):
    hp: int = Field(default=0, ge=0, le=255)
    attack: int = Field(default=0, ge=0, le=255)
    defense: int = Field(default=0, ge=0, le=255)
    sp_atk: int = Field(default=0, ge=0, le=255)
    sp_def: int = Field(default=0, ge=0, le=255)
    speed: int = Field(default=0, ge=0, le=255)

class GameMeta(_Strict):
    id: str
    name: str
    extends: str | None = None
    generation: int = Field(ge=1, le=9)
    mechanics_generation: int | None = Field(default=None, ge=1, le=9)
    version: str
    version_group: str
    region: str
    pokedex: str | None = None
    sprite_url_template: str
    sprite_fallback_url_template: str
    default_rules: list[str] = Field(default_factory=list)

class EvolutionStep(_Strict):
    to_species: str
    trigger: str
    min_level: int | None = None
    item: str | None = None
    condition_text: str | None = None

class LevelUpMove(_Strict):
    level: int = Field(ge=0)
    move: str

class Learnset(_Strict):
    level_up: list[LevelUpMove] = Field(default_factory=list)
    machine: list[str] = Field(default_factory=list)
    tutor: list[str] = Field(default_factory=list)
    egg: list[str] = Field(default_factory=list)

class PokemonEntry(_Strict):
    id: int = Field(ge=1)
    species_id: int = Field(ge=1)
    species_slug: str
    regional_dex: int | None = None
    name: str
    display_name: str
    form_name: str | None = None
    aliases: list[str] = Field(default_factory=list)
    is_default_form: bool = True
    is_mega: bool = False
    is_battle_only: bool = False
    other_forms: list[str] = Field(default_factory=list)
    types: list[str] = Field(min_length=1, max_length=2)
    abilities: list[str] = Field(default_factory=list)
    base_stats: BaseStats
    ev_yield: dict[str, int] = Field(default_factory=dict)
    capture_rate: int = Field(ge=0, le=255)
    growth_rate: str
    evolutions: list[EvolutionStep] = Field(default_factory=list)
    learnset: Learnset = Field(default_factory=Learnset)

class MoveEntry(_Strict):
    name: str
    type: str
    category: MoveCategory
    power: int | None = None
    accuracy: int | None = None
    pp: int = Field(ge=1)
    priority: int = 0
    short_effect: str = ""

class AbilityEntry(_Strict):
    name: str
    short_effect: str = ""

class TypeDamageRelations(_Strict):
    double_damage_to: list[str] = Field(default_factory=list)
    half_damage_to: list[str] = Field(default_factory=list)
    no_damage_to: list[str] = Field(default_factory=list)

class TypeEntry(_Strict):
    name: str
    damage_relations: TypeDamageRelations

class ItemEntry(_Strict):
    name: str
    category: str
    short_effect: str = ""

class NatureEntry(_Strict):
    name: str
    increased_stat: str | None = None
    decreased_stat: str | None = None

class NearbyLocation(_Strict):
    location_id: str
    direction: str | None = None

class EncounterEntry(_Strict):
    pokemon_id: str
    min_level: int = Field(ge=0)
    max_level: int = Field(ge=0)
    rate: int = Field(ge=0, le=100)
    conditions: list[str] = Field(default_factory=list)

class LocationAreaEntry(_Strict):
    id: str
    name: str
    encounters: dict[str, list[EncounterEntry]] = Field(default_factory=dict)

class TrainerSectionEntry(_Strict):
    id: str
    name: str
    story_order: float | int | None = None
    trainer_ids: list[str] = Field(default_factory=list)

class LocationEntry(_Strict):
    name: str
    story_order: float | int | None = None
    is_encounter_area: bool = True
    nearby: list[NearbyLocation] = Field(default_factory=list)
    encounters: dict[str, list[EncounterEntry]] = Field(default_factory=dict)
    areas: list[LocationAreaEntry] = Field(default_factory=list)
    trainer_ids: list[str] = Field(default_factory=list)
    trainer_sections: list[TrainerSectionEntry] = Field(default_factory=list)

class TrainerPokemon(_Strict):
    pokemon_id: str
    level: int = Field(ge=1, le=100)
    ability: str | None = None
    held_item: str | None = None
    moves: list[str] = Field(default_factory=list)
    nature: str | None = None
    ivs: StatSpread | None = None
    evs: StatSpread | None = None

class TrainerEntry(_Strict):
    name: str
    trainer_class: str = ""
    location_id: str | None = None
    battle_format: BattleFormat = "singles"
    is_boss: bool = False
    boss_category: BossCategory | None = None
    boss_order: int | None = None
    story_order: float | int | None = None
    badge_number: int | None = None
    level_cap: int | None = None
    specialty_type: str | None = None
    notes: str | None = None
    party: list[TrainerPokemon] = Field(default_factory=list)

class GameBundle(_Strict):
    schema_version: str = "1.0.0"
    meta: GameMeta
    pokemon: dict[str, PokemonEntry]
    moves: dict[str, MoveEntry]
    abilities: dict[str, AbilityEntry]
    types: dict[str, TypeEntry]
    items: dict[str, ItemEntry]
    natures: dict[str, NatureEntry]
    locations: dict[str, LocationEntry]
    trainers: dict[str, TrainerEntry]

class GameCatalogEntry(_Strict):
    id: str
    name: str
    extends: str | None = None
    generation: int
    mechanics_generation: int | None = None
    region: str
    bundle_file: str

class GameCatalog(_Strict):
    schema_version: str = "1.0.0"
    games: list[GameCatalogEntry] = Field(default_factory=list)
