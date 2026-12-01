"""Inheritable TOML game configuration loader."""

from __future__ import annotations

from catchem.toml_loader.merger import (
    TomlInheritanceError,
    deep_merge,
    discover_game_ids,
    load_game_toml,
)

__all__ = [
    "TomlInheritanceError",
    "deep_merge",
    "discover_game_ids",
    "load_game_toml",
]
