"""catchem — Pokemon Nuzlocke Tracker data pipeline."""

from catchem.builder import (
    BundleValidationError,
    build_game_bundle,
    validate_bundle_integrity,
    write_catalog,
    write_game_bundle,
    write_json_schema,
)
from catchem.cli import main

__all__ = [
    "BundleValidationError",
    "build_game_bundle",
    "main",
    "validate_bundle_integrity",
    "write_catalog",
    "write_game_bundle",
    "write_json_schema",
]
