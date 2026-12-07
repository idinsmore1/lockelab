"""Pydantic v2 models for inheritable TOML game definitions and patches."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

from lockelab.models.bundle import (
    BattleFormat,
    BossCategory,
    EncounterEntry,
    EvolutionStep,
    LevelUpMove,
    LocationAreaEntry,
    MoveCategory,
    NearbyLocation,
    TrainerPokemon,
)


class PokeApiBindingToml(BaseModel):
    """Binds a base game TOML to a PokeAPI version, version_group, generation, and pokedex."""

    model_config = ConfigDict(extra="forbid")

    version: str
    version_group: str
    generation: int = Field(ge=1, le=9)
    region: str
    pokedex: str | None = None
    include_extra_forms: list[str] = Field(
        default_factory=list,
        description="Optional extra form slugs (e.g. 'rattata-alola') to pull from PokeAPI",
    )


class SpriteConfigToml(BaseModel):
    """Sprite URL templates for generation-matched Pokémon sprites."""

    model_config = ConfigDict(extra="forbid")

    url_template: str
    fallback_url_template: str = (
        "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/{id}.png"
    )


class GameManifestToml(BaseModel):
    """Validated manifest from game.toml (after resolving inheritance)."""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    extends: str | None = None
    pokeapi: PokeApiBindingToml
    sprites: SpriteConfigToml
    default_rules: list[str] = Field(
        default_factory=lambda: ["first-encounter", "dupes-clause", "level-caps", "nicknames"]
    )


class BaseStatsPatch(BaseModel):
    """Partial base stat overrides for a Pokémon form."""

    model_config = ConfigDict(extra="forbid")

    hp: int | None = Field(default=None, ge=1)
    attack: int | None = Field(default=None, ge=1)
    defense: int | None = Field(default=None, ge=1)
    sp_atk: int | None = Field(default=None, ge=1)
    sp_def: int | None = Field(default=None, ge=1)
    speed: int | None = Field(default=None, ge=1)


class LearnsetPatch(BaseModel):
    """Supports either full replacement or incremental add/remove patches on a learnset."""

    model_config = ConfigDict(extra="forbid")

    level_up: list[LevelUpMove] | None = None
    level_up_add: list[LevelUpMove] = Field(default_factory=list)
    level_up_remove: list[str] = Field(default_factory=list)
    machine: list[str] | None = None
    machine_add: list[str] = Field(default_factory=list)
    machine_remove: list[str] = Field(default_factory=list)
    tutor: list[str] | None = None
    tutor_add: list[str] = Field(default_factory=list)
    tutor_remove: list[str] = Field(default_factory=list)
    egg: list[str] | None = None
    egg_add: list[str] = Field(default_factory=list)
    egg_remove: list[str] = Field(default_factory=list)


class PokemonPatchToml(BaseModel):
    """Partial patch applied to an extracted PokeAPI Pokémon entry."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    display_name: str | None = None
    form_name: str | None = None
    aliases: list[str] | None = None
    types: list[str] | None = None
    abilities: list[str] | None = None
    base_stats: BaseStatsPatch | None = None
    capture_rate: int | None = Field(default=None, ge=0, le=255)
    growth_rate: str | None = None
    evolutions: list[EvolutionStep] | None = None
    learnset: LearnsetPatch | None = None


class MovePatchToml(BaseModel):
    """Partial patch applied to an extracted PokeAPI move entry."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    type: str | None = None
    category: MoveCategory | None = None
    power: int | None = None
    accuracy: int | None = None
    pp: int | None = Field(default=None, ge=1)
    priority: int | None = None
    short_effect: str | None = None


class LocationPatchToml(BaseModel):
    """Route/location definition or override (story order, adjacency, encounter overrides)."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    story_order: int | None = None
    is_encounter_area: bool | None = None
    nearby: list[NearbyLocation] | None = None
    encounters: dict[str, list[EncounterEntry]] | None = None
    areas: list[LocationAreaEntry] | None = None
    trainer_ids: list[str] | None = None


class TrainerPatchToml(BaseModel):
    """Trainer definition or override in trainers.toml."""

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


class GameTomlConfig(BaseModel):
    """Fully resolved and validated TOML configuration for a game (post-inheritance)."""

    model_config = ConfigDict(extra="forbid")

    game: GameManifestToml
    pokemon: dict[str, PokemonPatchToml] = Field(default_factory=dict)
    moves: dict[str, MovePatchToml] = Field(default_factory=dict)
    locations: dict[str, LocationPatchToml] = Field(default_factory=dict)
    trainers: dict[str, TrainerPatchToml] = Field(default_factory=dict)
