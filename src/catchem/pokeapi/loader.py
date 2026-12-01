"""CSV loading utilities and PokeAPI prose normalization."""

from __future__ import annotations

import csv
import re
from pathlib import Path

_MARKUP_RE = re.compile(r"\[([^\]]*)\]\{(?:[^:}]+:)?([^}]+)\}")
_WHITESPACE_RE = re.compile(r"\s+")


def humanize_slug(slug: str) -> str:
    """Convert a kebab-case PokeAPI identifier into a human-readable title."""
    return " ".join(part.capitalize() for part in slug.split("-") if part)


def clean_prose(text: str, effect_chance: str | int | None = None) -> str:
    """Normalize PokeAPI prose strings for display in the web app.

    - Substitutes `$effect_chance` with `str(effect_chance)` when provided.
    - Converts `[Display Text]{type:slug}` -> `Display Text`.
    - Converts `[]{type:slug}` -> humanized `slug`.
    - Collapses newlines and repeated whitespace.
    """
    if not text:
        return ""

    cleaned = text
    if effect_chance is not None and str(effect_chance) != "":
        cleaned = cleaned.replace("$effect_chance", str(effect_chance))

    def _replace_markup(match: re.Match[str]) -> str:
        display = match.group(1).strip()
        slug = match.group(2).strip()
        if display:
            return display
        return humanize_slug(slug)

    cleaned = _MARKUP_RE.sub(_replace_markup, cleaned)
    return _WHITESPACE_RE.sub(" ", cleaned).strip()


class PokeApiCsvLoader:
    """Selective reader for PokeAPI v2 CSV exports."""

    def __init__(self, csv_dir: Path) -> None:
        self.csv_dir = Path(csv_dir)

    def read_csv(self, filename: str) -> list[dict[str, str]]:
        """Read a CSV file from `csv_dir` with UTF-8 BOM handling."""
        path = self.csv_dir / filename
        with path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle, restval="")
            return [{str(k): str(v) for k, v in row.items() if k is not None} for row in reader]
