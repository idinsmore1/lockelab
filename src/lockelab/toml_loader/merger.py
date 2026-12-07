"""Inheritable TOML game loader and recursive patch merger."""

from __future__ import annotations

import copy
import tomllib
from pathlib import Path
from typing import Any

from lockelab.models.toml_schema import GameTomlConfig

ADDITIVE_LEARNSET_FIELDS: frozenset[str] = frozenset(
    {
        "level_up_add",
        "level_up_remove",
        "machine_add",
        "machine_remove",
        "tutor_add",
        "tutor_remove",
        "egg_add",
        "egg_remove",
    }
)

_MANIFEST_KEYS: frozenset[str] = frozenset(
    {"id", "name", "extends", "pokeapi", "sprites", "default_rules"}
)

_MODULE_FILES: tuple[tuple[str, str], ...] = (
    ("pokemon.toml", "pokemon"),
    ("moves.toml", "moves"),
    ("routes.toml", "locations"),
    ("locations.toml", "locations"),
    ("trainers.toml", "trainers"),
    ("bosses.toml", "trainers"),
)


class TomlInheritanceError(Exception):
    """Raised on missing game.toml, missing parent games, or inheritance cycles."""


def deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    """Recursively merge two dictionaries without mutating either input.

    - Dict entries in ``override`` containing ``"_delete": True`` remove the
      corresponding key from the merged result.
    - Nested dicts are merged recursively.
    - ``LearnsetPatch`` additive list fields (``*_add`` and ``*_remove``) are
      concatenated when present as lists in both ``base`` and ``override``.
    - All other values (scalars, non-additive lists) in ``override`` replace
      values in ``base``.
    """
    # Copy only the subtrees ``override`` leaves alone; the rest are rebuilt by
    # the recursive merge below, so copying them here would be wasted work.
    result: dict[str, Any] = {
        key: value if key in override else copy.deepcopy(value) for key, value in base.items()
    }

    for key, override_val in override.items():
        if isinstance(override_val, dict) and override_val.get("_delete") is True:
            result.pop(key, None)
            continue

        base_val = base.get(key)
        if isinstance(base_val, dict) and isinstance(override_val, dict):
            result[key] = deep_merge(base_val, override_val)
        elif isinstance(override_val, dict):
            result[key] = deep_merge({}, override_val)
        elif (
            key in ADDITIVE_LEARNSET_FIELDS
            and isinstance(base_val, list)
            and isinstance(override_val, list)
        ):
            result[key] = [*copy.deepcopy(base_val), *copy.deepcopy(override_val)]
        else:
            result[key] = copy.deepcopy(override_val)

    return result


def _load_toml_file(path: Path) -> dict[str, Any]:
    """Read and parse a TOML file into a dictionary."""
    with path.open("rb") as handle:
        return tomllib.load(handle)


def _normalize_game_toml(raw: dict[str, Any]) -> dict[str, Any]:
    """Normalize top-level manifest keys under 'game', keeping [game] primary."""
    top_manifest: dict[str, Any] = {}
    normalized: dict[str, Any] = {}

    for key, value in raw.items():
        if key in _MANIFEST_KEYS:
            top_manifest[key] = value
        elif key != "game":
            normalized[key] = copy.deepcopy(value)

    raw_game = raw.get("game")
    if isinstance(raw_game, dict):
        normalized["game"] = deep_merge(top_manifest, raw_game)
    elif "game" in raw:
        normalized["game"] = copy.deepcopy(raw_game)
    elif top_manifest:
        normalized["game"] = top_manifest

    return normalized


def _load_game_layers(
    games_dir: Path, game_id: str, is_parent: bool
) -> tuple[list[dict[str, Any]], str | None]:
    """Load and normalize game.toml plus optional modular TOML files for one game."""
    game_dir = games_dir / game_id
    game_toml_path = game_dir / "game.toml"
    if not game_toml_path.is_file():
        if is_parent:
            raise TomlInheritanceError(
                f"Missing parent game '{game_id}': '{game_toml_path}' not found"
            )
        raise TomlInheritanceError(
            f"Missing game.toml for game '{game_id}': '{game_toml_path}' not found"
        )

    normalized_game = _normalize_game_toml(_load_toml_file(game_toml_path))
    game_section = normalized_game.get("game")

    extends: str | None = None
    if isinstance(game_section, dict) and "extends" in game_section:
        raw_extends = game_section["extends"]
        if raw_extends is not None:
            if not isinstance(raw_extends, str) or not raw_extends.strip():
                raise TomlInheritanceError(
                    f"Invalid 'extends' value in game '{game_id}': {raw_extends!r}"
                )
            extends = raw_extends

    layers: list[dict[str, Any]] = [normalized_game]
    for filename, section in _MODULE_FILES:
        module_path = game_dir / filename
        if module_path.is_file():
            layers.append({section: _load_toml_file(module_path)})

    return layers, extends


def _resolve_merged_dict(games_dir: Path, game_id: str, visited: list[str]) -> dict[str, Any]:
    """Recursively resolve inheritance from root ancestor down to ``game_id``."""
    if game_id in visited:
        cycle = " -> ".join([*visited, game_id])
        raise TomlInheritanceError(f"Inheritance cycle detected: {cycle}")

    layers, extends = _load_game_layers(games_dir, game_id, is_parent=bool(visited))

    if extends is not None:
        merged = _resolve_merged_dict(games_dir, extends, [*visited, game_id])
    else:
        merged = {}

    for layer in layers:
        merged = deep_merge(merged, layer)

    if isinstance(merged.get("game"), dict):
        merged["game"]["extends"] = extends

    return merged


def load_game_toml(games_dir: Path, game_id: str) -> GameTomlConfig:
    """Load, inherit-resolve, merge, and validate a game's TOML configuration."""
    merged = _resolve_merged_dict(games_dir, game_id, [])
    return GameTomlConfig.model_validate(merged)


def discover_game_ids(games_dir: Path, include_demos: bool = False) -> list[str]:
    """Return sorted directory names under ``games_dir`` that contain a ``game.toml``.

    Directories ending in ``-demo`` are excluded unless ``include_demos=True``.
    """
    if not games_dir.is_dir():
        return []

    return sorted(
        entry.name
        for entry in games_dir.iterdir()
        if entry.is_dir()
        and (entry / "game.toml").is_file()
        and (include_demos or not entry.name.endswith("-demo"))
    )
