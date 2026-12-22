import { useMemo, useRef, useState, type FormEvent, type ReactElement } from "react";
import { ArrowRight, Search, Trash2 } from "lucide-react";
import { getLocationDisplayName, getLocationEncounterAreas, type DerivedDexIndex } from "../data/dex";
import { getPokemonSpriteUrls } from "../data/sprites";
import { usePopoverDismiss } from "../hooks/usePopoverDismiss";
import { normalizeFieldLocks } from "../state/runStore";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import { BUNDLE_STARTER_LOCATION_ID, isStarterLocationId, STARTER_LOCATION_ID, type EncounterFieldLocks, type EncounterOutcome, type EncounterRecord, type LockableEncounterField, type PokemonStatus, type RunState } from "../types/run";
import { ModalShell } from "./ModalShell";
import { PokemonBoxIcon } from "./PokemonSprite";
import { FieldLockButton, FOCUS_RING, PokemonChip, SegmentedControl, type SegmentedOption } from "./ui";

export interface EncounterModalProps {
  bundle: GameBundle; dexIndex: DerivedDexIndex; run: RunState; locationId: string;
  existing?: EncounterRecord; onSave: (record: EncounterRecord) => void;
  onDelete?: (locationId: string) => void; onOpenInRoster?: (locationId: string) => void; onClose: () => void;
}

const OUTCOME_OPTS: Array<SegmentedOption<EncounterOutcome>> = [
  { value: "caught", label: "Caught", activeClass: "bg-indigo-600 text-white shadow-xs" },
  { value: "missed", label: "Missed", activeClass: "bg-indigo-600 text-white shadow-xs" },
  { value: "skipped", label: "Skipped", activeClass: "bg-indigo-600 text-white shadow-xs" },
];
const STATUS_OPTS: Array<SegmentedOption<PokemonStatus>> = [
  { value: "party", label: "In party", activeClass: "bg-indigo-600 text-white shadow-xs" },
  { value: "box", label: "In box", activeClass: "bg-indigo-600 text-white shadow-xs" },
  { value: "dead", label: "Dead", activeClass: "bg-rose-600 text-white shadow-xs" },
  { value: "released", label: "Released", activeClass: "bg-amber-600 text-white shadow-xs" },
];
const INPUT_CLS = "mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none";

const cmpDex = (a: PokemonEntry, b: PokemonEntry) => {
  const ad = a.regional_dex ?? 10000 + a.species_id; const bd = b.regional_dex ?? 10000 + b.species_id;
  return ad !== bd ? ad - bd : a.display_name.localeCompare(b.display_name);
};
const fmtTypes = (types: string[], sep: string) => types.map((t) => t.charAt(0).toUpperCase() + t.slice(1)).join(sep);

function scoreMatch(p: PokemonEntry, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const d = p.display_name.toLowerCase(); const s = p.species_slug.toLowerCase(); const n = p.name.toLowerCase();
  if (d === q || s === q || n === q) return 1000;
  if (d.startsWith(q) || s.startsWith(q)) return 800;
  for (const a of p.aliases) { const l = a.toLowerCase(); if (l === q) return 900; if (l.startsWith(q)) return 700; }
  if (d.includes(q) || s.includes(q) || n.includes(q)) return 500;
  return p.aliases.some((a) => a.toLowerCase().includes(q)) ? 400 : 0;
}

export function EncounterModal({ bundle, dexIndex, run, locationId, existing, onSave, onDelete, onOpenInRoster, onClose }: EncounterModalProps): ReactElement {
  const isStarter = isStarterLocationId(locationId);
  const location = locationId === STARTER_LOCATION_ID ? (bundle.locations[BUNDLE_STARTER_LOCATION_ID] ?? null) : (bundle.locations[locationId] ?? null);
  const locationName = getLocationDisplayName(bundle, run, locationId);

  const { caughtFamilyRoots, otherPartyCount } = useMemo(() => {
    const roots = new Map<string, EncounterRecord>();
    let party = 0;
    for (const [id, rec] of Object.entries(run.encounters)) {
      if (id === locationId || rec.outcome !== "caught") continue;
      if (rec.status === "party") party += 1;
      if (!rec.pokemonSlug) continue;
      const root = dexIndex.familyRootByPokemon[rec.pokemonSlug] ?? rec.pokemonSlug;
      if (!roots.has(root)) roots.set(root, rec);
    }
    return { caughtFamilyRoots: roots, otherPartyCount: party };
  }, [dexIndex, run.encounters, locationId]);

  const [outcome, setOutcome] = useState<EncounterOutcome>(existing?.outcome ?? "caught");
  const [pokemonSlug, setPokemonSlug] = useState<string | null>(existing?.pokemonSlug ?? null);
  const [nickname, setNickname] = useState(existing?.nickname ?? "");
  const [levelInput, setLevelInput] = useState(existing?.level != null ? String(existing.level) : "");
  const [status, setStatus] = useState<PokemonStatus>(existing?.outcome === "caught" ? existing.status : otherPartyCount >= 6 ? "box" : "party");
  const [deathNote, setDeathNote] = useState(existing?.deathNote ?? "");
  const [locks, setLocks] = useState<EncounterFieldLocks>(() => ({ ...(existing?.lockedFields ?? {}) }));
  const [searchQuery, setSearchQuery] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [hlIdx, setHlIdx] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [spriteFb, setSpriteFb] = useState(false);
  const searchRef = useRef<HTMLDivElement | null>(null);

  const isEditingCaught = Boolean(existing && existing.outcome === "caught");
  const setFieldLocked = (field: LockableEncounterField, locked: boolean) => {
    setLocks((prev) => {
      const next: EncounterFieldLocks = { ...prev };
      if (locked) next[field] = true;
      else delete next[field];
      return next;
    });
  };
  const markLockedIfEditing = (field: LockableEncounterField) => {
    if (!isEditingCaught) return;
    setLocks((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  };

  usePopoverDismiss(dropdownOpen, searchRef, () => setDropdownOpen(false));

  const wildChips = useMemo(() => {
    if (!location) return [];
    const bySlug = new Map<string, { min: number; max: number }>();
    for (const area of getLocationEncounterAreas(location)) {
      for (const entries of Object.values(area.encounters)) {
        for (const e of entries) {
          const cur = bySlug.get(e.pokemon_id);
          if (cur) {
            if (e.min_level > 0) cur.min = cur.min > 0 ? Math.min(cur.min, e.min_level) : e.min_level;
            if (e.max_level > 0) cur.max = Math.max(cur.max, e.max_level);
          } else {
            bySlug.set(e.pokemon_id, { min: e.min_level, max: e.max_level });
          }
        }
      }
    }
    return Array.from(bySlug.entries()).map(([slug, r]) => {
      const dupe = caughtFamilyRoots.get(dexIndex.familyRootByPokemon[slug] ?? slug) ?? null;
      return {
        slug, displayName: bundle.pokemon[slug]?.display_name ?? slug, minLevel: r.min, maxLevel: r.max, isDupe: dupe !== null,
        dupeLabel: dupe ? dupe.nickname.trim() || bundle.pokemon[dupe.pokemonSlug ?? ""]?.display_name || dupe.pokemonSlug : null,
      };
    });
  }, [location, bundle.pokemon, dexIndex, caughtFamilyRoots]);

  const allSorted = useMemo(() => Object.entries(bundle.pokemon).filter(([, e]) => !e.is_mega && !e.is_battle_only).sort(([, a], [, b]) => cmpDex(a, b)), [bundle.pokemon]);
  const filteredPokemon = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return allSorted.slice(0, 40).map(([slug, entry]) => ({ slug, entry }));
    return allSorted.map(([slug, entry]) => ({ slug, entry, score: scoreMatch(entry, q) })).filter((x) => x.score > 0)
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : cmpDex(a.entry, b.entry))).slice(0, 40).map(({ slug, entry }) => ({ slug, entry }));
  }, [allSorted, searchQuery]);

  const selectedPokemon = pokemonSlug ? bundle.pokemon[pokemonSlug] : undefined;
  const selectedDupe = pokemonSlug ? (caughtFamilyRoots.get(dexIndex.familyRootByPokemon[pokemonSlug] ?? pokemonSlug) ?? null) : null;
  const selectedUrls = selectedPokemon ? getPokemonSpriteUrls(bundle.meta, selectedPokemon) : null;

  const selectSpecies = (slug: string, minLevel?: number) => {
    setPokemonSlug(slug);
    if (existing && slug !== existing.pokemonSlug) markLockedIfEditing("pokemonSlug");
    if (minLevel !== undefined && minLevel > 0 && !levelInput.trim()) setLevelInput(String(minLevel));
    setSearchQuery(""); setDropdownOpen(false); setHlIdx(0); setErr(null); setSpriteFb(false);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (outcome === "caught" && !pokemonSlug) { setErr("Select a Pokémon before saving this catch."); return; }
    const parsedLv = outcome === "caught" && levelInput.trim() ? Number.parseInt(levelInput.trim(), 10) : null;
    const validLv = parsedLv !== null && Number.isFinite(parsedLv) && parsedLv > 0 ? Math.min(parsedLv, 100) : null;
    const cleanLocks = normalizeFieldLocks(locks);
    onSave({
      ...(outcome === "caught" && existing
        ? {
            ...(existing.encounterId ? { encounterId: existing.encounterId } : {}),
            ...(existing.saveIdentity ? { saveIdentity: existing.saveIdentity } : {}),
            ...(pokemonSlug === existing.pokemonSlug ? { ability: existing.ability, moves: existing.moves } : {}),
            nature: existing.nature,
            heldItem: existing.heldItem,
            ivs: existing.ivs,
            evs: existing.evs,
            // Explicitly pass `{}` when locks were cleared so `UPSERT_ENCOUNTER` respects unlocks.
            lockedFields: cleanLocks ?? {},
          }
        : {}),
      locationId, outcome, pokemonSlug: pokemonSlug ?? null,
      nickname: outcome === "caught" ? nickname.trim() : "", level: outcome === "caught" ? validLv : null,
      status: outcome === "caught" ? status : "box",
      deathNote: outcome === "caught" && (status === "dead" || status === "released") ? deathNote.trim() : "",
      caughtAt: existing?.caughtAt ?? new Date().toISOString(),
    });
    onClose();
  };

  const isStarterWithChips = isStarter && wildChips.length > 0;

  return (
    <ModalShell
      onClose={onClose} closeOnEscape={!dropdownOpen} maxWidthClass="max-w-lg" titleId="encounter-modal-title"
      backdropClassName="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      eyebrow={existing ? "Edit encounter" : "Log encounter"} title={locationName} onSubmit={handleSubmit}
      bodyClassName="flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5"
      footerClassName="flex shrink-0 items-center justify-between gap-3 border-t border-slate-100 bg-white px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-4"
      footer={
        <>
          <div>
            {existing && onDelete && (
              <button type="button" onClick={() => { onDelete(locationId); onClose(); }} className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-rose-600 transition hover:bg-rose-50 hover:text-rose-700 cursor-pointer"><Trash2 className="h-3.5 w-3.5" />Delete</button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="min-h-[40px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer">Cancel</button>
            <button type="submit" className="min-h-[40px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-indigo-700 cursor-pointer">Save encounter</button>
          </div>
        </>
      }
    >
      {!isStarterWithChips && <SegmentedControl label="Outcome" value={outcome} options={OUTCOME_OPTS} onChange={(next) => { setOutcome(next); setErr(null); }} />}

      {wildChips.length > 0 && (
        <div>
          <span className="block text-xs font-medium text-slate-700">{isStarter ? "Choose your starter" : outcome === "caught" ? "Wild Pokémon here" : "Wild Pokémon encountered (optional)"}</span>
          <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {wildChips.map((chip) => {
              const cp = bundle.pokemon[chip.slug];
              return (
                <PokemonChip
                  key={chip.slug}
                  pokemon={cp}
                  label={chip.displayName}
                  active={pokemonSlug === chip.slug}
                  onClick={() => selectSpecies(chip.slug, chip.minLevel)}
                  sublabel={
                    <>
                      <span>{chip.minLevel > 0 ? `Lv.${chip.minLevel}${chip.maxLevel !== chip.minLevel ? `-${chip.maxLevel}` : ""}` : "Trade"}</span>
                      {!isStarter && chip.isDupe && <span title={chip.dupeLabel ? `Dupe of ${chip.dupeLabel}` : "Already caught in this family"} className="rounded bg-amber-100 px-1 py-px text-[10px] font-semibold text-amber-800">Dupe</span>}
                    </>
                  }
                />
              );
            })}
          </div>
        </div>
      )}

      {!isStarterWithChips && (
        <div ref={searchRef} className="relative">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="encounter-pokemon-search" className="block text-xs font-medium text-slate-700">{outcome === "caught" ? "Pokémon" : "Pokémon (optional)"}</label>
            {isEditingCaught && locks.pokemonSlug && <FieldLockButton field="pokemonSlug" locked compact onToggle={(next) => setFieldLocked("pokemonSlug", next)} />}
          </div>
          {selectedPokemon && (
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2.5">
                {selectedUrls && <img src={spriteFb ? selectedUrls.fallback : selectedUrls.primary} alt={selectedPokemon.display_name} onError={() => !spriteFb && setSpriteFb(true)} className="sprite-pixelated h-8 w-8 shrink-0 object-contain" />}
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-slate-900">{selectedPokemon.display_name}</span>
                    {selectedDupe && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Dupe</span>}
                  </div>
                  <p className="text-xs text-slate-500">{fmtTypes(selectedPokemon.types, " / ")}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {onOpenInRoster && isEditingCaught && Boolean(existing?.pokemonSlug) && outcome === "caught" && (
                  <button
                    type="button"
                    onClick={() => { onClose(); onOpenInRoster(locationId); }}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-1 text-xs font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-50 ${FOCUS_RING}`}
                  >
                    <span>Show in Roster</span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
                {outcome !== "caught" && <button type="button" onClick={() => setPokemonSlug(null)} className="text-xs font-medium text-slate-500 hover:text-slate-700 cursor-pointer">Clear</button>}
                <button type="button" onClick={() => { setPokemonSlug(null); setDropdownOpen(true); }} className="text-xs font-medium text-indigo-700 hover:text-indigo-900 cursor-pointer">Change</button>
              </div>
            </div>
          )}

          <div className="relative mt-1.5">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              id="encounter-pokemon-search" type="text" enterKeyHint="search" value={searchQuery}
              onFocus={() => { setHlIdx(0); setDropdownOpen(true); }}
              onChange={(e) => { setSearchQuery(e.target.value); setHlIdx(0); setDropdownOpen(true); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); if (!dropdownOpen) { setDropdownOpen(true); setHlIdx(0); } else if (filteredPokemon.length) setHlIdx((p) => (p + 1) % filteredPokemon.length); }
                else if (e.key === "ArrowUp") { e.preventDefault(); if (!dropdownOpen) { setDropdownOpen(true); setHlIdx(Math.max(0, filteredPokemon.length - 1)); } else if (filteredPokemon.length) setHlIdx((p) => (p - 1 + filteredPokemon.length) % filteredPokemon.length); }
                else if (e.key === "Enter" && dropdownOpen && filteredPokemon.length) {
                  e.preventDefault();
                  const match = filteredPokemon[hlIdx >= 0 && hlIdx < filteredPokemon.length ? hlIdx : 0];
                  selectSpecies(match.slug, wildChips.find((c) => c.slug === match.slug)?.minLevel);
                }
              }}
              placeholder={selectedPokemon ? "Search to switch Pokémon..." : "Search any Pokémon (e.g. Chimchar, Eevee, Rotom)..."}
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-8 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
            />
          </div>

          {dropdownOpen && (
            <div className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
              {filteredPokemon.length === 0 ? <p className="px-3 py-2 text-xs text-slate-500">No Pokémon matching "{searchQuery}".</p> : filteredPokemon.map(({ slug, entry }, idx) => {
                const isDupe = caughtFamilyRoots.has(dexIndex.familyRootByPokemon[slug] ?? slug);
                const isSel = slug === pokemonSlug; const isHl = idx === (hlIdx < filteredPokemon.length ? hlIdx : 0);
                return (
                  <button
                    key={slug} type="button" onMouseEnter={() => setHlIdx(idx)}
                    onClick={() => selectSpecies(slug, wildChips.find((c) => c.slug === slug)?.minLevel)}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm transition ${isSel ? "bg-indigo-50 font-medium text-indigo-900" : isHl ? "bg-slate-100 text-slate-900" : "text-slate-800 hover:bg-slate-50"}`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <PokemonBoxIcon pokemon={entry} className="-my-1 h-7 w-8 shrink-0" />
                      <div className="min-w-0 truncate"><span>{entry.display_name}</span>{entry.regional_dex !== null && <span className="ml-2 text-xs text-slate-400">#{String(entry.regional_dex).padStart(3, "0")}</span>}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {isDupe && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Dupe</span>}
                      <span className="text-xs text-slate-400">{fmtTypes(entry.types, "/")}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
          {err && <p className="mt-1.5 text-xs font-medium text-rose-600">{err}</p>}
        </div>
      )}

      {outcome === "caught" ? (
        <>
          {isStarterWithChips && err && <p className="text-xs font-medium text-rose-600">{err}</p>}
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <div className="flex items-center justify-between gap-1.5">
                <label htmlFor="encounter-nickname" className="block text-xs font-medium text-slate-700">Nickname</label>
                {isEditingCaught && locks.nickname && <FieldLockButton field="nickname" locked compact onToggle={(next) => setFieldLocked("nickname", next)} />}
              </div>
              <input id="encounter-nickname" type="text" value={nickname} onChange={(e) => { setNickname(e.target.value); markLockedIfEditing("nickname"); }} placeholder="Optional nickname" className={INPUT_CLS} />
            </div>
            <div>
              <div className="flex items-center justify-between gap-1.5">
                <label htmlFor="encounter-level" className="block text-xs font-medium text-slate-700">Level</label>
                {isEditingCaught && locks.level && <FieldLockButton field="level" locked compact onToggle={(next) => setFieldLocked("level", next)} />}
              </div>
              <input id="encounter-level" type="number" inputMode="numeric" min={1} max={100} value={levelInput} onChange={(e) => { setLevelInput(e.target.value); markLockedIfEditing("level"); }} placeholder="Lv." className={INPUT_CLS} />
            </div>
          </div>
          <div>
            <SegmentedControl label="Status" value={status} options={STATUS_OPTS} onChange={setStatus} />
            {status === "party" && otherPartyCount >= 6 && <p className="mt-1.5 text-xs text-amber-700">Your party already has 6 Pokémon, so saving will move this catch to the Box.</p>}
          </div>
          {(status === "dead" || status === "released") && (
            <div><label htmlFor="encounter-death-note" className="block text-xs font-medium text-slate-700">{status === "dead" ? "Death note" : "Notes"}</label><textarea id="encounter-death-note" rows={2} value={deathNote} onChange={(e) => setDeathNote(e.target.value)} placeholder={status === "dead" ? "e.g. Lost to the rival's Piplup on Route 203." : "Optional note (encounter history is preserved)."} className={INPUT_CLS} /></div>
          )}
        </>
      ) : (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
          {outcome === "missed" ? "This encounter will be marked as missed (fled or fainted before capture)." : "This encounter will be marked as skipped."}
        </p>
      )}
    </ModalShell>
  );
}
