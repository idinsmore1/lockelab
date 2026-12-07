"""Bundle compiler and cross-reference integrity validator for LockeLab."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from lockelab.models.bundle import (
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
from lockelab.models.toml_schema import (
    LearnsetPatch,
    LocationPatchToml,
    MovePatchToml,
    PokemonPatchToml,
)
from lockelab.pokeapi.extractor import extract_game_data
from lockelab.pokeapi.loader import humanize_slug
from lockelab.toml_loader.merger import load_game_toml


class BundleValidationError(Exception):
    """Raised when cross-reference integrity checks fail on a compiled GameBundle."""

    def __init__(self, errors: list[str]) -> None:
        self.errors = errors
        bullet_list = "\n".join(f"  - {err}" for err in errors)
        super().__init__(
            f"Bundle integrity validation failed with {len(errors)} error(s):\n{bullet_list}"
        )


def _patch_list[T](
    original: list[T],
    replacement: list[T] | None,
    additions: list[T],
    removals: list[str],
    *,
    key: Callable[[T], Any],
    move_of: Callable[[T], str],
) -> list[T]:
    """Replace a list wholesale, or apply add/remove deltas (deduped, sorted by `key`)."""
    if replacement is not None:
        items = list(replacement)
    else:
        removed = set(removals)
        items = [x for x in original if move_of(x) not in removed]
        items.extend(additions)
    unique: dict[Any, T] = {}
    for x in items:
        unique.setdefault(key(x), x)
    return sorted(unique.values(), key=key)


def _apply_learnset_patch(base: Learnset, patch: LearnsetPatch) -> Learnset:
    """Apply full-replacement or incremental add/remove patches to a Learnset."""
    if patch.level_up is not None:
        level_up = list(patch.level_up)
    else:
        level_up = _patch_list(
            base.level_up,
            None,
            patch.level_up_add,
            patch.level_up_remove,
            key=lambda e: (e.level, e.move),
            move_of=lambda e: e.move,
        )
    lists = {
        name: _patch_list(
            getattr(base, name),
            getattr(patch, name),
            getattr(patch, f"{name}_add"),
            getattr(patch, f"{name}_remove"),
            key=str,
            move_of=str,
        )
        for name in ("machine", "tutor", "egg")
    }
    return Learnset(level_up=[LevelUpMove(level=e.level, move=e.move) for e in level_up], **lists)


def _apply_patch[M: BaseModel](base: M, kind: str, slug: str, over: dict[str, Any]) -> M:
    """Overlay `over` onto `base`'s data and revalidate."""
    try:
        return type(base).model_validate(
            {**base.model_dump(exclude={"base_stats": {"bst"}}), **over}
        )
    except Exception as exc:
        raise ValueError(f"Invalid {kind} patch for '{slug}': {exc}") from exc


def _apply_pokemon_patch(slug: str, base: PokemonEntry, patch: PokemonPatchToml) -> PokemonEntry:
    """Apply partial TOML overrides to an extracted PokemonEntry."""
    over = patch.model_dump(exclude_none=True, exclude={"base_stats", "learnset"})
    if patch.base_stats is not None:
        over["base_stats"] = {
            **base.base_stats.model_dump(exclude={"bst"}),
            **patch.base_stats.model_dump(exclude_none=True),
        }
    if patch.learnset is not None:
        over["learnset"] = _apply_learnset_patch(base.learnset, patch.learnset)
    return _apply_patch(base, "Pokémon", slug, over)


def _apply_move_patch(slug: str, base: MoveEntry, patch: MovePatchToml) -> MoveEntry:
    """Apply partial TOML overrides to an extracted MoveEntry."""
    return _apply_patch(base, "move", slug, patch.model_dump(exclude_none=True))


def _apply_location_patch(
    slug: str, base: LocationEntry | None, patch: LocationPatchToml
) -> LocationEntry:
    """Apply TOML route/location overrides or create a new location (e.g. Starter/City)."""
    over = patch.model_dump(exclude_none=True)
    if base is None:
        return LocationEntry.model_validate({"name": humanize_slug(slug), **over})
    # Replacing one of encounters/areas without the other clears the other.
    if patch.encounters is not None and patch.areas is None:
        over["areas"] = []
    elif patch.areas is not None and patch.encounters is None:
        over["encounters"] = {}
    return LocationEntry.model_validate({**base.model_dump(), **over})


def validate_bundle_integrity(bundle: GameBundle) -> None:
    """Verify all cross-references inside a compiled GameBundle."""
    errors: list[str] = []
    valid = {
        "type": bundle.types.keys(),
        "ability": bundle.abilities.keys(),
        "move": bundle.moves.keys(),
        "pokemon": bundle.pokemon.keys(),
        "item": bundle.items.keys(),
        "nature": bundle.natures.keys(),
        "location": bundle.locations.keys(),
        "trainer": bundle.trainers.keys(),
    }

    def check(kind: str, value: str | None, owner: str, what: str = "") -> None:
        """Record an error unless `value` is None/unset or names a known `kind`."""
        if value is not None and value not in valid[kind]:
            errors.append(f"{owner} references unknown {what or kind} '{value}'")

    for move_id, move in bundle.moves.items():
        if move.type != "unknown":
            check("type", move.type, f"Move '{move_id}'")

    for pid, mon in bundle.pokemon.items():
        owner = f"Pokemon '{pid}'"
        for t in mon.types:
            check("type", t, owner)
        for ab in mon.abilities:
            check("ability", ab, owner)
        for form_slug in mon.other_forms:
            check("pokemon", form_slug, owner, "other_form")
        for evo in mon.evolutions:
            check("pokemon", evo.to_species, f"{owner} evolution", "species")
        for lu in mon.learnset.level_up:
            check("move", lu.move, f"{owner} level-up learnset")
        for method in ("machine", "tutor", "egg"):
            for m in getattr(mon.learnset, method):
                check("move", m, f"{owner} {method} learnset")

    for loc_id, loc in bundle.locations.items():
        owner = f"Location '{loc_id}'"
        for nb in loc.nearby:
            check("location", nb.location_id, f"{owner} nearby")
        for method, entries in loc.encounters.items():
            for enc in entries:
                check("pokemon", enc.pokemon_id, f"{owner} encounter ({method})")
        for area in loc.areas:
            for method, entries in area.encounters.items():
                for enc in entries:
                    check(
                        "pokemon", enc.pokemon_id, f"{owner} area '{area.id}' encounter ({method})"
                    )
        for tid in loc.trainer_ids:
            check("trainer", tid, owner)

    seen: dict[str, dict[int, str]] = {"boss_order": {}, "badge_number": {}}
    for trainer_id, trainer in bundle.trainers.items():
        owner = f"Trainer '{trainer_id}'"
        check("location", trainer.location_id, owner)
        check("type", trainer.specialty_type, owner, "specialty_type")
        for attr, seen_map in seen.items():
            num = getattr(trainer, attr)
            if num is None:
                continue
            if num in seen_map:
                errors.append(
                    f"Duplicate {attr} {num} on trainers '{seen_map[num]}' and '{trainer_id}'"
                )
            seen_map[num] = trainer_id

        for idx, member in enumerate(trainer.party):
            party_owner = f"{owner} party[{idx}]"
            check("pokemon", member.pokemon_id, party_owner)
            check("ability", member.ability, party_owner)
            check("item", member.held_item, party_owner)
            check("nature", member.nature, party_owner)
            for m in member.moves:
                check("move", m, party_owner)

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
        if entry.location_id is not None:
            for loc_slug, loc in locations.items():
                if loc_slug == entry.location_id:
                    if trainer_slug not in loc.trainer_ids:
                        loc.trainer_ids.append(trainer_slug)
                elif trainer_slug in loc.trainer_ids:
                    loc.trainer_ids = [tid for tid in loc.trainer_ids if tid != trainer_slug]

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
