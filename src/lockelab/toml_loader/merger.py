"""Inheritable TOML game loader and recursive patch merger."""

from __future__ import annotations

import copy
import tomllib
from pathlib import Path
from typing import Any

from lockelab.models.toml_schema import GameTomlConfig

ADDITIVE_LEARNSET_FIELDS = frozenset(
    {f"{m}_{op}" for m in ("level_up", "machine", "tutor", "egg") for op in ("add", "remove")}
)
_MANIFEST = frozenset(
    {"id", "name", "extends", "mechanics_generation", "pokeapi", "sprites", "default_rules"}
)
_MODULES = (
    ("pokemon.toml", "pokemon"), ("moves.toml", "moves"), ("abilities.toml", "abilities"),
    ("items.toml", "items"), ("types.toml", "types"), ("routes.toml", "locations"),
    ("locations.toml", "locations"), ("trainers.toml", "trainers"), ("bosses.toml", "trainers"),
)

class TomlInheritanceError(Exception):
    """Raised on missing game.toml, missing parent games, or inheritance cycles."""

def deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    res: dict[str, Any] = {k: v if k in override else copy.deepcopy(v) for k, v in base.items()}
    for k, ov in override.items():
        if isinstance(ov, dict) and ov.get("_delete") is True:
            res.pop(k, None)
        elif isinstance(ov, dict):
            merged_sub = deep_merge(bv if isinstance(bv := base.get(k), dict) else {}, ov)
            if ("encounters" in ov or "areas" in ov) and "encounters_add" not in ov:
                merged_sub.pop("encounters_add", None)
            if "trainer_ids" in ov and "trainer_sections" not in ov:
                merged_sub.pop("trainer_sections", None)
            elif "trainer_sections" in ov and "trainer_ids" not in ov:
                merged_sub.pop("trainer_ids", None)
            res[k] = merged_sub
        elif (
            k in ADDITIVE_LEARNSET_FIELDS
            and isinstance(bv := base.get(k), list) and isinstance(ov, list)
        ):
            res[k] = [*copy.deepcopy(bv), *copy.deepcopy(ov)]
        else:
            res[k] = copy.deepcopy(ov)
    return res

def _update_deleted_locations(deleted: set[str], locs: Any) -> None:
    if not isinstance(locs, dict):
        return
    for slug, val in locs.items():
        if isinstance(val, dict) and val.get("_delete") is True:
            deleted.add(slug)
        else:
            deleted.discard(slug)

def _resolve(games_dir: Path, gid: str, visited: list[str]) -> dict[str, Any]:
    if gid in visited:
        raise TomlInheritanceError(f"Inheritance cycle detected: {' -> '.join([*visited, gid])}")
    if not (tpath := (gdir := games_dir / gid) / "game.toml").is_file():
        role = "parent game" if visited else "game.toml for game"
        raise TomlInheritanceError(f"Missing {role} '{gid}': '{tpath}' not found")
    raw = tomllib.loads(tpath.read_text(encoding="utf-8"))
    top = {k: v for k, v in raw.items() if k in _MANIFEST}
    norm = {k: copy.deepcopy(v) for k, v in raw.items() if k not in _MANIFEST and k != "game"}
    if isinstance(rg := raw.get("game"), dict):
        norm["game"] = deep_merge(top, rg)
    elif "game" in raw or top:
        norm["game"] = copy.deepcopy(raw["game"]) if "game" in raw else top
    ext: str | None = None
    if isinstance(gs := norm.get("game"), dict) and (rext := gs.get("extends")) is not None:
        if not isinstance(rext, str) or not rext.strip():
            raise TomlInheritanceError(f"Invalid 'extends' value in game '{gid}': {rext!r}")
        ext = rext
    parent = _resolve(games_dir, ext, [*visited, gid]) if ext else {}
    deleted: set[str] = set(parent.get("deleted_locations", []))
    _update_deleted_locations(deleted, norm.get("locations"))
    merged = deep_merge(parent, norm)
    for fn, sec in _MODULES:
        if (p := gdir / fn).is_file():
            data = tomllib.loads(p.read_text(encoding="utf-8"))
            if data.pop("_replace", False) is True:
                merged[sec] = {}
            if sec == "locations":
                _update_deleted_locations(deleted, data)
            merged = deep_merge(merged, {sec: data})
    if deleted:
        merged["deleted_locations"] = sorted(deleted)
    else:
        merged.pop("deleted_locations", None)
    if isinstance(merged.get("game"), dict):
        merged["game"]["extends"] = ext
    return merged

def load_game_toml(games_dir: Path, game_id: str) -> GameTomlConfig:
    return GameTomlConfig.model_validate(_resolve(games_dir, game_id, []))

def discover_game_ids(games_dir: Path, include_demos: bool = False) -> list[str]:
    return sorted(
        e.name for e in games_dir.iterdir()
        if e.is_dir() and (e / "game.toml").is_file()
        and (include_demos or not e.name.endswith("-demo"))
    ) if games_dir.is_dir() else []
