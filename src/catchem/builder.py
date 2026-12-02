"""Bundle compiler and cross-reference integrity validator for catchem."""

from __future__ import annotations

import json
from pathlib import Path

from catchem.models.bundle import (
    BaseStats,
    GameBundle,
    GameCatalog,
    GameCatalogEntry,
    GameMeta,
    Learnset,
    LevelUpMove,
    LocationEntry,
    MoveEntry,
    PokemonEntry,
    TrainerEntry,
)
from catchem.models.toml_schema import (
    LearnsetPatch,
    LocationPatchToml,
    MovePatchToml,
    PokemonPatchToml,
)
from catchem.pokeapi.extractor import extract_game_data
from catchem.pokeapi.loader import humanize_slug
from catchem.toml_loader.merger import load_game_toml


class BundleValidationError(Exception):
    """Raised when cross-reference integrity checks fail on a compiled GameBundle."""

    def __init__(self, errors: list[str]) -> None:
        self.errors = errors
        bullet_list = "\n".join(f"  - {err}" for err in errors)
        super().__init__(
            f"Bundle integrity validation failed with {len(errors)} error(s):\n{bullet_list}"
        )


def _apply_learnset_patch(base: Learnset, patch: LearnsetPatch) -> Learnset:
    """Apply full-replacement or incremental add/remove patches to a Learnset."""
    if patch.level_up is not None:
        level_up = list(patch.level_up)
    else:
        removed_lu = set(patch.level_up_remove)
        level_up = [entry for entry in base.level_up if entry.move not in removed_lu]
        existing_pairs = {(entry.level, entry.move) for entry in level_up}
        for added in patch.level_up_add:
            pair = (added.level, added.move)
            if pair not in existing_pairs:
                level_up.append(added)
                existing_pairs.add(pair)
        level_up.sort(key=lambda entry: (entry.level, entry.move))

    def _patch_str_list(
        original: list[str],
        replacement: list[str] | None,
        additions: list[str],
        removals: list[str],
    ) -> list[str]:
        if replacement is not None:
            return sorted(set(replacement))
        removed = set(removals)
        items = {m for m in original if m not in removed}
        items.update(additions)
        return sorted(items)

    return Learnset(
        level_up=[LevelUpMove(level=e.level, move=e.move) for e in level_up],
        machine=_patch_str_list(
            base.machine, patch.machine, patch.machine_add, patch.machine_remove
        ),
        tutor=_patch_str_list(base.tutor, patch.tutor, patch.tutor_add, patch.tutor_remove),
        egg=_patch_str_list(base.egg, patch.egg, patch.egg_add, patch.egg_remove),
    )


def _apply_pokemon_patch(slug: str, base: PokemonEntry, patch: PokemonPatchToml) -> PokemonEntry:
    """Apply partial TOML overrides to an extracted PokemonEntry."""
    data = base.model_dump()
    # Remove computed field before rebuilding BaseStats/PokemonEntry
    if "base_stats" in data and isinstance(data["base_stats"], dict):
        data["base_stats"].pop("bst", None)

    for field in (
        "name",
        "display_name",
        "form_name",
        "aliases",
        "types",
        "abilities",
        "capture_rate",
        "growth_rate",
        "evolutions",
    ):
        val = getattr(patch, field)
        if val is not None:
            data[field] = val

    if patch.base_stats is not None:
        stats_data = dict(data["base_stats"])
        for stat_key in ("hp", "attack", "defense", "sp_atk", "sp_def", "speed"):
            override_val = getattr(patch.base_stats, stat_key)
            if override_val is not None:
                stats_data[stat_key] = override_val
        data["base_stats"] = BaseStats(**stats_data)
    else:
        data["base_stats"] = BaseStats(**data["base_stats"])

    if patch.learnset is not None:
        data["learnset"] = _apply_learnset_patch(base.learnset, patch.learnset)
    else:
        data["learnset"] = base.learnset

    try:
        return PokemonEntry.model_validate(data)
    except Exception as exc:
        raise ValueError(f"Invalid Pokémon patch for '{slug}': {exc}") from exc


def _apply_move_patch(slug: str, base: MoveEntry, patch: MovePatchToml) -> MoveEntry:
    """Apply partial TOML overrides to an extracted MoveEntry."""
    data = base.model_dump()
    for field in (
        "name",
        "type",
        "category",
        "power",
        "accuracy",
        "pp",
        "priority",
        "short_effect",
    ):
        val = getattr(patch, field)
        if val is not None:
            data[field] = val
    try:
        return MoveEntry.model_validate(data)
    except Exception as exc:
        raise ValueError(f"Invalid move patch for '{slug}': {exc}") from exc


def _apply_location_patch(
    slug: str, base: LocationEntry | None, patch: LocationPatchToml
) -> LocationEntry:
    """Apply TOML route/location overrides or create a new location (e.g. Starter/City)."""
    if base is None:
        return LocationEntry(
            name=patch.name or humanize_slug(slug),
            story_order=patch.story_order,
            is_encounter_area=(
                patch.is_encounter_area if patch.is_encounter_area is not None else True
            ),
            nearby=list(patch.nearby) if patch.nearby is not None else [],
            encounters=dict(patch.encounters) if patch.encounters is not None else {},
            areas=list(patch.areas) if patch.areas is not None else [],
            trainer_ids=list(patch.trainer_ids) if patch.trainer_ids is not None else [],
        )

    data = base.model_dump()
    for field in (
        "name",
        "story_order",
        "is_encounter_area",
        "nearby",
        "encounters",
        "areas",
        "trainer_ids",
    ):
        val = getattr(patch, field)
        if val is not None:
            data[field] = val
    if patch.encounters is not None and patch.areas is None:
        data["areas"] = []
    elif patch.areas is not None and patch.encounters is None:
        data["encounters"] = {}
    return LocationEntry.model_validate(data)


def validate_bundle_integrity(bundle: GameBundle) -> None:
    """Verify all cross-references inside a compiled GameBundle."""
    errors: list[str] = []

    valid_types = set(bundle.types.keys())
    valid_abilities = set(bundle.abilities.keys())
    valid_moves = set(bundle.moves.keys())
    valid_pokemon = set(bundle.pokemon.keys())
    valid_items = set(bundle.items.keys())
    valid_natures = set(bundle.natures.keys())
    valid_locations = set(bundle.locations.keys())
    valid_trainers = set(bundle.trainers.keys())

    # Moves
    for move_id, move in bundle.moves.items():
        if move.type != "unknown" and move.type not in valid_types:
            errors.append(f"Move '{move_id}' references unknown type '{move.type}'")

    # Pokémon
    for poke_id, mon in bundle.pokemon.items():
        for t in mon.types:
            if t not in valid_types:
                errors.append(f"Pokemon '{poke_id}' references unknown type '{t}'")
        for ab in mon.abilities:
            if ab not in valid_abilities:
                errors.append(f"Pokemon '{poke_id}' references unknown ability '{ab}'")
        for form_slug in mon.other_forms:
            if form_slug not in valid_pokemon:
                errors.append(f"Pokemon '{poke_id}' references unknown other_form '{form_slug}'")
        for evo in mon.evolutions:
            if evo.to_species not in valid_pokemon:
                errors.append(
                    f"Pokemon '{poke_id}' evolution references unknown species '{evo.to_species}'"
                )
        for lu in mon.learnset.level_up:
            if lu.move not in valid_moves:
                errors.append(
                    f"Pokemon '{poke_id}' level-up learnset references unknown move '{lu.move}'"
                )
        for method_name, move_list in (
            ("machine", mon.learnset.machine),
            ("tutor", mon.learnset.tutor),
            ("egg", mon.learnset.egg),
        ):
            for m in move_list:
                if m not in valid_moves:
                    errors.append(
                        f"Pokemon '{poke_id}' {method_name} learnset references unknown move '{m}'"
                    )

    # Locations
    for loc_id, loc in bundle.locations.items():
        for nb in loc.nearby:
            if nb.location_id not in valid_locations:
                errors.append(
                    f"Location '{loc_id}' nearby references unknown location '{nb.location_id}'"
                )
        for method, entries in loc.encounters.items():
            for enc in entries:
                if enc.pokemon_id not in valid_pokemon:
                    errors.append(
                        f"Location '{loc_id}' encounter ({method}) references unknown "
                        f"pokemon '{enc.pokemon_id}'"
                    )
        for area in loc.areas:
            for method, entries in area.encounters.items():
                for enc in entries:
                    if enc.pokemon_id not in valid_pokemon:
                        errors.append(
                            f"Location '{loc_id}' area '{area.id}' encounter ({method}) "
                            f"references unknown pokemon '{enc.pokemon_id}'"
                        )
        for tid in loc.trainer_ids:
            if tid not in valid_trainers:
                errors.append(f"Location '{loc_id}' references unknown trainer '{tid}'")

    # Trainers & Bosses
    seen_boss_orders: dict[int, str] = {}
    seen_badges: dict[int, str] = {}
    for trainer_id, trainer in bundle.trainers.items():
        if trainer.location_id is not None and trainer.location_id not in valid_locations:
            errors.append(
                f"Trainer '{trainer_id}' references unknown location '{trainer.location_id}'"
            )
        if trainer.specialty_type is not None and trainer.specialty_type not in valid_types:
            errors.append(
                f"Trainer '{trainer_id}' references unknown specialty_type "
                f"'{trainer.specialty_type}'"
            )
        if trainer.boss_order is not None:
            if trainer.boss_order in seen_boss_orders:
                errors.append(
                    f"Duplicate boss_order {trainer.boss_order} on trainers "
                    f"'{seen_boss_orders[trainer.boss_order]}' and '{trainer_id}'"
                )
            seen_boss_orders[trainer.boss_order] = trainer_id
        if trainer.badge_number is not None:
            if trainer.badge_number in seen_badges:
                errors.append(
                    f"Duplicate badge_number {trainer.badge_number} on trainers "
                    f"'{seen_badges[trainer.badge_number]}' and '{trainer_id}'"
                )
            seen_badges[trainer.badge_number] = trainer_id

        for idx, member in enumerate(trainer.party):
            if member.pokemon_id not in valid_pokemon:
                errors.append(
                    f"Trainer '{trainer_id}' party[{idx}] references unknown pokemon "
                    f"'{member.pokemon_id}'"
                )
            if member.ability is not None and member.ability not in valid_abilities:
                errors.append(
                    f"Trainer '{trainer_id}' party[{idx}] references unknown ability "
                    f"'{member.ability}'"
                )
            if member.held_item is not None and member.held_item not in valid_items:
                errors.append(
                    f"Trainer '{trainer_id}' party[{idx}] references unknown item "
                    f"'{member.held_item}'"
                )
            if member.nature is not None and member.nature not in valid_natures:
                errors.append(
                    f"Trainer '{trainer_id}' party[{idx}] references unknown nature "
                    f"'{member.nature}'"
                )
            for m in member.moves:
                if m not in valid_moves:
                    errors.append(
                        f"Trainer '{trainer_id}' party[{idx}] references unknown move '{m}'"
                    )

    if errors:
        raise BundleValidationError(errors)


def build_game_bundle(
    game_id: str,
    *,
    games_dir: Path,
    csv_dir: Path,
) -> GameBundle:
    """Compile a game's TOML definition + PokeAPI baseline into a validated GameBundle."""
    config = load_game_toml(games_dir, game_id)
    base = extract_game_data(csv_dir, config.game.pokeapi)

    # Apply move patches
    moves = dict(base.moves)
    for move_slug, move_patch in config.moves.items():
        if move_slug not in moves:
            raise BundleValidationError(
                [f"Cannot patch unknown move '{move_slug}' in game '{game_id}'"]
            )
        moves[move_slug] = _apply_move_patch(move_slug, moves[move_slug], move_patch)

    # Apply Pokémon patches
    pokemon = dict(base.pokemon)
    for poke_slug, poke_patch in config.pokemon.items():
        if poke_slug not in pokemon:
            raise BundleValidationError(
                [f"Cannot patch unknown pokemon '{poke_slug}' in game '{game_id}'"]
            )
        pokemon[poke_slug] = _apply_pokemon_patch(poke_slug, pokemon[poke_slug], poke_patch)

    # Apply location patches
    locations = dict(base.locations)
    for loc_slug, loc_patch in config.locations.items():
        locations[loc_slug] = _apply_location_patch(loc_slug, locations.get(loc_slug), loc_patch)

    # Convert trainers and sync location -> trainer_ids
    trainers: dict[str, TrainerEntry] = {}
    for trainer_slug, trainer_patch in config.trainers.items():
        entry = TrainerEntry.model_validate(trainer_patch.model_dump())
        trainers[trainer_slug] = entry
        if entry.location_id is not None and entry.location_id in locations:
            loc = locations[entry.location_id]
            if trainer_slug not in loc.trainer_ids:
                loc.trainer_ids.append(trainer_slug)

    # Sync location.trainer_ids -> trainer.location_id when not explicitly set on the trainer
    for loc_slug, loc in locations.items():
        for trainer_slug in loc.trainer_ids:
            trainer = trainers.get(trainer_slug)
            if trainer is not None and trainer.location_id is None:
                trainer.location_id = loc_slug

    meta = GameMeta(
        id=config.game.id,
        name=config.game.name,
        extends=config.game.extends,
        generation=config.game.pokeapi.generation,
        version=config.game.pokeapi.version,
        version_group=config.game.pokeapi.version_group,
        region=config.game.pokeapi.region,
        pokedex=config.game.pokeapi.pokedex,
        sprite_url_template=config.game.sprites.url_template,
        sprite_fallback_url_template=config.game.sprites.fallback_url_template,
        default_rules=list(config.game.default_rules),
    )

    bundle = GameBundle(
        meta=meta,
        pokemon=pokemon,
        moves=moves,
        abilities=base.abilities,
        types=base.types,
        items=base.items,
        natures=base.natures,
        locations=locations,
        trainers=trainers,
    )

    validate_bundle_integrity(bundle)
    return bundle


def write_game_bundle(bundle: GameBundle, output_dir: Path, *, pretty: bool = False) -> Path:
    """Serialize a compiled GameBundle to `<output_dir>/<game_id>.json`.

    Output is minified by default to minimize download and parse cost; pass
    `pretty=True` for indented, human-readable output when debugging.
    """
    output_dir.mkdir(parents=True, exist_ok=True)
    out_path = output_dir / f"{bundle.meta.id}.json"
    indent = 2 if pretty else None
    out_path.write_text(bundle.model_dump_json(indent=indent) + "\n", encoding="utf-8")
    return out_path


def write_catalog(bundles: list[GameBundle], output_dir: Path, *, pretty: bool = False) -> Path:
    """Write `index.json` catalog summarizing all built game bundles."""
    output_dir.mkdir(parents=True, exist_ok=True)
    catalog = GameCatalog(
        games=[
            GameCatalogEntry(
                id=b.meta.id,
                name=b.meta.name,
                extends=b.meta.extends,
                generation=b.meta.generation,
                region=b.meta.region,
                bundle_file=f"{b.meta.id}.json",
            )
            for b in sorted(bundles, key=lambda item: item.meta.id)
        ]
    )
    out_path = output_dir / "index.json"
    indent = 2 if pretty else None
    out_path.write_text(catalog.model_dump_json(indent=indent) + "\n", encoding="utf-8")
    return out_path


def write_json_schema(output_path: Path) -> Path:
    """Export the JSON Schema for GameBundle (for Phase 2 TypeScript type generation)."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    schema = GameBundle.model_json_schema()
    output_path.write_text(json.dumps(schema, indent=2) + "\n", encoding="utf-8")
    return output_path
