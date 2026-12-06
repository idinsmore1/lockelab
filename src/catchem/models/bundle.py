"""Pydantic v2 models for the compiled GameBundle JSON output."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

MoveCategory = Literal["physical", "special", "status"]
BattleFormat = Literal["singles", "doubles", "multi"]
BossCategory = Literal["gym", "elite_four", "champion", "rival", "evil_team", "story"]


class BaseStats(BaseModel):
    """Base stats for a Pokémon form."""

    model_config = ConfigDict(extra="forbid")

    hp: int = Field(ge=1)
    attack: int = Field(ge=1)
    defense: int = Field(ge=1)
    sp_atk: int = Field(ge=1)
    sp_def: int = Field(ge=1)
    speed: int = Field(ge=1)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def bst(self) -> int:
        """Base Stat Total."""
        return self.hp + self.attack + self.defense + self.sp_atk + self.sp_def + self.speed


class StatSpread(BaseModel):
    """IV or EV spread for a trainer's Pokémon (Kingler Calc / Showdown compatible)."""

    model_config = ConfigDict(extra="forbid")

    hp: int = Field(default=0, ge=0, le=255)
    attack: int = Field(default=0, ge=0, le=255)
    defense: int = Field(default=0, ge=0, le=255)
    sp_atk: int = Field(default=0, ge=0, le=255)
    sp_def: int = Field(default=0, ge=0, le=255)
    speed: int = Field(default=0, ge=0, le=255)


class GameMeta(BaseModel):
    """Metadata describing the compiled game bundle."""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    extends: str | None = None
    generation: int = Field(ge=1, le=9)
    version: str
    version_group: str
    region: str
    pokedex: str | None = None
    sprite_url_template: str
    sprite_fallback_url_template: str
    default_rules: list[str] = Field(default_factory=list)


class EvolutionStep(BaseModel):
    """Single evolution edge from a Pokémon species to an evolved species."""

    model_config = ConfigDict(extra="forbid")

    to_species: str
    trigger: str
    min_level: int | None = None
    item: str | None = None
    condition_text: str | None = None


class LevelUpMove(BaseModel):
    """A move learned by leveling up."""

    model_config = ConfigDict(extra="forbid")

    level: int = Field(ge=0)
    move: str


class Learnset(BaseModel):
    """Game-specific learnset for a Pokémon form."""

    model_config = ConfigDict(extra="forbid")

    level_up: list[LevelUpMove] = Field(default_factory=list)
    machine: list[str] = Field(default_factory=list)
    tutor: list[str] = Field(default_factory=list)
    egg: list[str] = Field(default_factory=list)


class PokemonEntry(BaseModel):
    """Game-specific Pokémon form entry with first-class alternate form metadata."""

    model_config = ConfigDict(extra="forbid")

    id: int = Field(ge=1, description="PokeAPI pokemon.id (unique per form, used for sprites)")
    species_id: int = Field(ge=1, description="National Pokédex species ID")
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


class MoveEntry(BaseModel):
    """Game-specific move entry (rewound to target version group & ROM hack patches)."""

    model_config = ConfigDict(extra="forbid")

    name: str
    type: str
    category: MoveCategory
    power: int | None = None
    accuracy: int | None = None
    pp: int = Field(ge=1)
    priority: int = 0
    short_effect: str = ""


class AbilityEntry(BaseModel):
    """Ability definition."""

    model_config = ConfigDict(extra="forbid")

    name: str
    short_effect: str = ""


class TypeDamageRelations(BaseModel):
    """Offensive type effectiveness multipliers for the target generation."""

    model_config = ConfigDict(extra="forbid")

    double_damage_to: list[str] = Field(default_factory=list)
    half_damage_to: list[str] = Field(default_factory=list)
    no_damage_to: list[str] = Field(default_factory=list)


class TypeEntry(BaseModel):
    """Elemental type definition for the target generation."""

    model_config = ConfigDict(extra="forbid")

    name: str
    damage_relations: TypeDamageRelations


class ItemEntry(BaseModel):
    """Selective item definition (held items, berries, TMs/HMs, evolution items)."""

    model_config = ConfigDict(extra="forbid")

    name: str
    category: str
    short_effect: str = ""


class NatureEntry(BaseModel):
    """Pokémon nature definition."""

    model_config = ConfigDict(extra="forbid")

    name: str
    increased_stat: str | None = None
    decreased_stat: str | None = None


class NearbyLocation(BaseModel):
    """Directional link to an adjacent route or city."""

    model_config = ConfigDict(extra="forbid")

    location_id: str
    direction: str | None = None


class EncounterEntry(BaseModel):
    """Wild encounter slot for a location and method."""

    model_config = ConfigDict(extra="forbid")

    pokemon_id: str
    min_level: int = Field(ge=1)
    max_level: int = Field(ge=1)
    rate: int = Field(ge=0, le=100)
    conditions: list[str] = Field(default_factory=list)


class LocationAreaEntry(BaseModel):
    """Named sub-area of a location (e.g. South/North, 1F/B1F) with its own encounter tables."""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    encounters: dict[str, list[EncounterEntry]] = Field(default_factory=dict)


class LocationEntry(BaseModel):
    """Route, city, or dungeon location with encounters, adjacency, and trainers."""

    model_config = ConfigDict(extra="forbid")

    name: str
    story_order: int | None = None
    is_encounter_area: bool = True
    nearby: list[NearbyLocation] = Field(default_factory=list)
    encounters: dict[str, list[EncounterEntry]] = Field(default_factory=dict)
    areas: list[LocationAreaEntry] = Field(default_factory=list)
    trainer_ids: list[str] = Field(default_factory=list)


class TrainerPokemon(BaseModel):
    """Single Pokémon on a trainer's team (Kingler Calc / Showdown compatible)."""

    model_config = ConfigDict(extra="forbid")

    pokemon_id: str
    level: int = Field(ge=1, le=100)
    ability: str | None = None
    held_item: str | None = None
    moves: list[str] = Field(default_factory=list)
    nature: str | None = None
    ivs: StatSpread | None = None
    evs: StatSpread | None = None


class TrainerEntry(BaseModel):
    """Trainer or boss battle definition."""

    model_config = ConfigDict(extra="forbid")

    name: str
    trainer_class: str = ""
    location_id: str | None = None
    battle_format: BattleFormat = "singles"
    is_boss: bool = False
    boss_category: BossCategory | None = None
    boss_order: int | None = None
    story_order: int | None = None
    badge_number: int | None = None
    level_cap: int | None = None
    specialty_type: str | None = None
    notes: str | None = None
    party: list[TrainerPokemon] = Field(default_factory=list)


class GameBundle(BaseModel):
    """Complete, self-contained JSON bundle for a single Pokémon game or ROM hack."""

    model_config = ConfigDict(extra="forbid")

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


class GameCatalogEntry(BaseModel):
    """Summary entry for dist/games/index.json."""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    extends: str | None = None
    generation: int
    region: str
    bundle_file: str


class GameCatalog(BaseModel):
    """Index of all compiled game bundles."""

    model_config = ConfigDict(extra="forbid")

    schema_version: str = "1.0.0"
    games: list[GameCatalogEntry] = Field(default_factory=list)
