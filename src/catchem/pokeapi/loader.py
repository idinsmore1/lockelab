"""CSV loading utilities and PokeAPI prose normalization."""

from __future__ import annotations

import csv
import re
from collections import defaultdict
from collections.abc import Callable, Iterable, Iterator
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


def group_by[K, R](rows: Iterable[R], key: Callable[[R], K]) -> dict[K, list[R]]:
    """Group `rows` by `key(row)`, preserving row order within each group."""
    groups: dict[K, list[R]] = defaultdict(list)
    for row in rows:
        groups[key(row)].append(row)
    return dict(groups)


def id_to_slug(rows: Iterable[dict[str, str]]) -> dict[str, str]:
    """Map each row's `id` to its `identifier`."""
    return {r["id"]: r["identifier"] for r in rows}


# Parsed rows keyed by (path, mtime, size). The PokeAPI export is static, so every
# game build and test in one process can share a single parse of each file.
_ROW_CACHE: dict[tuple[str, int, int], list[dict[str, str]]] = {}


class PokeApiCsvLoader:
    """Selective reader for PokeAPI v2 CSV exports."""

    def __init__(self, csv_dir: Path) -> None:
        self.csv_dir = Path(csv_dir)

    def iter_csv(self, filename: str) -> Iterator[dict[str, str]]:
        """Stream rows of a CSV file from `csv_dir` with UTF-8 BOM handling.

        Use this for very large files that are filtered down to a few rows, so
        the discarded rows are never held in memory.
        """
        path = self.csv_dir / filename
        with path.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.DictReader(handle, restval=""):
                yield {str(k): str(v) for k, v in row.items() if k is not None}

    def read_csv(self, filename: str) -> list[dict[str, str]]:
        """Read a whole CSV file from `csv_dir`.

        The returned list is cached and shared between callers: treat the rows
        as read-only.
        """
        path = (self.csv_dir / filename).resolve()
        stat = path.stat()
        key = (str(path), stat.st_mtime_ns, stat.st_size)
        rows = _ROW_CACHE.get(key)
        if rows is None:
            rows = _ROW_CACHE[key] = list(self.iter_csv(filename))
        return rows
