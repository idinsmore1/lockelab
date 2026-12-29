"""Pydantic v2 models for inheritable TOML game definitions and patches."""

from __future__ import annotations

from pydantic import Field

from lockelab.models import bundle as b

_FB_SPRITE = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/{id}.png"
_DEF_RULES = ("first-encounter", "dupes-clause", "level-caps", "nicknames")

class PokeApiBindingToml(b._Strict):
    version: str
    version_group: str
    generation: int = Field(ge=1, le=9)
    region: str
    pokedex: str | None = None
    include_extra_forms: list[str] = Field(default_factory=list)
    type_chart_generation: int | None = Field(default=None, ge=1, le=9)
    include_mega_stones: bool = False
    include_all_forms: bool = False

class SpriteConfigToml(b._Strict):
    url_template: str
    fallback_url_template: str = _FB_SPRITE

class GameManifestToml(b._Strict):
    id: str
    name: str
    extends: str | None = None
    mechanics_generation: int | None = Field(default=None, ge=1, le=9)
    pokeapi: PokeApiBindingToml
    sprites: SpriteConfigToml
    default_rules: list[str] = Field(default_factory=lambda: list(_DEF_RULES))

class BaseStatsPatch(b._Strict):
    hp: int | None = Field(default=None, ge=1)
    attack: int | None = Field(default=None, ge=1)
    defense: int | None = Field(default=None, ge=1)
    sp_atk: int | None = Field(default=None, ge=1)
    sp_def: int | None = Field(default=None, ge=1)
    speed: int | None = Field(default=None, ge=1)

class LearnsetPatch(b._Strict):
    level_up: list[b.LevelUpMove] | None = None
    level_up_add: list[b.LevelUpMove] = Field(default_factory=list)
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

class PokemonPatchToml(b._Strict):
    id: int | None = Field(default=None, ge=1)
    species_id: int | None = Field(default=None, ge=1)
    species_slug: str | None = None
    regional_dex: int | None = None
    name: str | None = None
    display_name: str | None = None
    form_name: str | None = None
    aliases: list[str] | None = None
    is_default_form: bool | None = None
    is_mega: bool | None = None
    is_battle_only: bool | None = None
    other_forms: list[str] | None = None
    types: list[str] | None = None
    abilities: list[str] | None = None
    base_stats: BaseStatsPatch | None = None
    ev_yield: dict[str, int] | None = None
    capture_rate: int | None = Field(default=None, ge=0, le=255)
    growth_rate: str | None = None
    evolutions: list[b.EvolutionStep] | None = None
    learnset: LearnsetPatch | None = None

class MovePatchToml(b._Strict):
    name: str | None = None
    type: str | None = None
    category: b.MoveCategory | None = None
    power: int | None = None
    accuracy: int | None = None
    pp: int | None = Field(default=None, ge=1)
    priority: int | None = None
    short_effect: str | None = None

class AbilityPatchToml(b._Strict):
    name: str | None = None
    short_effect: str | None = None

class ItemPatchToml(b._Strict):
    name: str | None = None
    category: str | None = None
    short_effect: str | None = None

class TypePatchToml(b._Strict):
    name: str | None = None
    damage_relations: b.TypeDamageRelations | None = None

class LocationPatchToml(b._Strict):
    name: str | None = None
    story_order: float | int | None = None
    is_encounter_area: bool | None = None
    nearby: list[b.NearbyLocation] | None = None
    encounters: dict[str, list[b.EncounterEntry]] | None = None
    encounters_add: dict[str, list[b.EncounterEntry]] | None = None
    areas: list[b.LocationAreaEntry] | None = None
    trainer_ids: list[str] | None = None
    trainer_sections: list[b.TrainerSectionEntry] | None = None

class TrainerPatchToml(b.TrainerEntry):
    pass

class GameTomlConfig(b._Strict):
    game: GameManifestToml
    pokemon: dict[str, PokemonPatchToml] = Field(default_factory=dict)
    moves: dict[str, MovePatchToml] = Field(default_factory=dict)
    abilities: dict[str, AbilityPatchToml] = Field(default_factory=dict)
    items: dict[str, ItemPatchToml] = Field(default_factory=dict)
    types: dict[str, TypePatchToml] = Field(default_factory=dict)
    locations: dict[str, LocationPatchToml] = Field(default_factory=dict)
    deleted_locations: list[str] = Field(default_factory=list)
    trainers: dict[str, TrainerPatchToml] = Field(default_factory=dict)
