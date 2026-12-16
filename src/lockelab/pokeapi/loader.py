"""Streaming CSV loading utilities and PokeAPI prose normalization."""

from __future__ import annotations

import csv
import re
from collections.abc import Iterator
from operator import itemgetter
from pathlib import Path

_MARKUP_RE, _WS_RE = re.compile(r"\[([^\]]*)\]\{(?:[^:}]+:)?([^}]+)\}"), re.compile(r"\s+")

def humanize_slug(slug: str) -> str:
    return " ".join(p.capitalize() for p in slug.split("-") if p)

def clean_prose(text: str, effect_chance: str | int | None = None) -> str:
    if not text:
        return ""
    if effect_chance is not None and str(effect_chance) != "":
        text = text.replace("$effect_chance", str(effect_chance))
    return _WS_RE.sub(
        " ", _MARKUP_RE.sub(lambda m: m.group(1).strip() or humanize_slug(m.group(2).strip()), text)
    ).strip()

class PokeApiCsvLoader:
    """Selective tuple-streaming reader for PokeAPI v2 CSV exports."""

    def __init__(self, csv_dir: Path, *, cache_rows: bool = False) -> None:
        self.csv_dir = Path(csv_dir)
        self._cache_rows = cache_rows
        self._cache: dict[tuple[str, str, str, bool], dict[str, str]] = {}
        self._rows_cache: dict[tuple[str, str], list[tuple[str, ...]]] = {}

    def _stream_rows(self, filename: str, cols: str) -> Iterator[tuple[str, ...]]:
        with (self.csv_dir / filename).open("r", encoding="utf-8-sig", newline="") as h:
            r = csv.reader(h)
            if not (hdr := next(r, None)):
                return
            idx = {n: i for i, n in enumerate(hdr)}
            idxs = [idx[c] for c in cols.split(",")]
            yield from (
                ((row[idxs[0]],) for row in r) if len(idxs) == 1 else map(itemgetter(*idxs), r)
            )

    def iter_rows(self, filename: str, cols: str) -> Iterator[tuple[str, ...]]:
        if self._cache_rows:
            key = (filename, cols)
            if (cached := self._rows_cache.get(key)) is None:
                cached = self._rows_cache[key] = list(self._stream_rows(filename, cols))
            return iter(cached)
        return self._stream_rows(filename, cols)

    def id_map(self, fn: str, k: str = "id", v: str = "identifier") -> dict[str, str]:
        if (res := self._cache.get((fn, k, v, False))) is None:
            res = self._cache[(fn, k, v, False)] = {
                r[0]: r[1] for r in self.iter_rows(fn, f"{k},{v}")
            }
        return res

    def english_names(self, fn: str, id_col: str, val_col: str = "name") -> dict[str, str]:
        if (res := self._cache.get((fn, id_col, val_col, True))) is None:
            res = self._cache[(fn, id_col, val_col, True)] = {
                k: v for k, lang, v in self.iter_rows(fn, f"{id_col},local_language_id,{val_col}")
                if lang == "9" and v
            }
        return res
