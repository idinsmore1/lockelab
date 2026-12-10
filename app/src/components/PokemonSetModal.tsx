import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Check, ClipboardPaste, Dna, Sparkles, SquarePen, X } from "lucide-react";
import { getNextEvolutions } from "../data/evolutions";
import {
  calculateActualStats, clampInt, formatNatureLabel, getLearnsetMoveSlugs,
  getNatureMultiplier, getTotalEvs, parseShowdownSet, solveIvRangeForStat,
  STAT_KEYS, STAT_LABELS, ZERO_SPREAD, type IvRange, type StatKey,
} from "../data/stats";
import type { GameBundle, StatSpread } from "../types/bundle";
import type { EncounterRecord } from "../types/run";
import { ModalShell } from "./ModalShell";
import { PokemonSprite } from "./PokemonSprite";
import { EvolutionModal } from "./RosterInspectorCard";
import { CategoryBadge, TypeBadge } from "./TypeBadge";
import { SelectField } from "./ui";

export interface PokemonSetModalProps {
  bundle: GameBundle; record: EncounterRecord;
  onEvolve?: (locationId: string, newPokemonSlug: string) => void;
  onSave: (updated: EncounterRecord) => void; onClose: () => void;
}

const FOCUS_INPUT = "focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none";
const createSpread = (v: number): StatSpread => ({ hp: v, attack: v, defense: v, sp_atk: v, sp_def: v, speed: v });
const toMoveSlots = (m?: string[]): [string, string, string, string] => [m?.[0] ?? "", m?.[1] ?? "", m?.[2] ?? "", m?.[3] ?? ""];
const omitKey = <T,>(obj: Partial<Record<StatKey, T>>, key: StatKey) => { const n = { ...obj }; delete n[key]; return n; };
const sortByName = <T extends { name: string }>(rec: Record<string, T>) => Object.entries(rec).sort((a, b) => a[1].name.localeCompare(b[1].name));
const parseClampedInt = (raw: string, min: number, max: number, fallback: number): number => {
  const t = raw.trim();
  if (!t) return fallback;
  const p = Number.parseInt(t, 10);
  return Number.isFinite(p) ? clampInt(p, min, max) : fallback;
};

interface StatRowModel {
  key: StatKey; label: string; isBoosted: boolean; isLowered: boolean;
  baseValue: number | string; actualValue: number | string;
  solvedRange: IvRange | null | undefined; hasInvalidObserved: boolean; observedText: string;
}

const StatLabel = ({ stat, fallbackClass }: { stat: StatRowModel; fallbackClass: string }): ReactElement => (
  <span className={stat.isBoosted ? "font-semibold text-emerald-700" : stat.isLowered ? "font-semibold text-sky-700" : fallbackClass}>
    {stat.label}{stat.isBoosted && <span className="ml-1 text-emerald-600">+</span>}{stat.isLowered && <span className="ml-1 text-sky-600">-</span>}
  </span>
);

export function PokemonSetModal({ bundle, record, onEvolve, onSave, onClose }: PokemonSetModalProps): ReactElement {
  const [nickname, setNickname] = useState(record.nickname);
  const [level, setLevel] = useState(() => clampInt(record.level ?? 5, 1, 100));
  const [levelInput, setLevelInput] = useState(() => (record.level != null ? String(clampInt(record.level, 1, 100)) : ""));
  const [ability, setAbility] = useState(record.ability ?? "");
  const [nature, setNature] = useState(record.nature ?? "");
  const [heldItem, setHeldItem] = useState(record.heldItem ?? "");
  const [itemFilter, setItemFilter] = useState("");
  const [moves, setMoves] = useState<[string, string, string, string]>(() => toMoveSlots(record.moves));
  const [ivs, setIvs] = useState<StatSpread>(() => ({ ...(record.ivs ?? ZERO_SPREAD) }));
  const [evs, setEvs] = useState<StatSpread>(() => ({ ...(record.evs ?? ZERO_SPREAD) }));
  const [ivDrafts, setIvDrafts] = useState<Partial<Record<StatKey, string>>>({});
  const [evDrafts, setEvDrafts] = useState<Partial<Record<StatKey, string>>>({});
  const [observedInputs, setObservedInputs] = useState<Partial<Record<StatKey, string>>>({});
  const [solvedRanges, setSolvedRanges] = useState<Partial<Record<StatKey, IvRange | null>>>({});
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteStatus, setPasteStatus] = useState<{ tone: "success" | "warn"; message: string } | null>(null);
  const [isEvolutionModalOpen, setIsEvolutionModalOpen] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const prevSlugRef = useRef(record.pokemonSlug);

  const clearObservedSolver = useCallback(() => { setObservedInputs({}); setSolvedRanges({}); }, []);
  useEffect(() => { clearObservedSolver(); }, [level, nature, evs, record.pokemonSlug, clearObservedSolver]);
  useEffect(() => {
    if (prevSlugRef.current === record.pokemonSlug) return;
    prevSlugRef.current = record.pokemonSlug;
    const valid = record.pokemonSlug ? (bundle.pokemon[record.pokemonSlug]?.abilities ?? []) : [];
    setAbility((cur) => (cur && !valid.includes(cur) ? (record.ability ?? "") : cur));
  }, [record.pokemonSlug, record.ability, bundle.pokemon]);

  const pokemon = record.pokemonSlug ? bundle.pokemon[record.pokemonSlug] : undefined;
  const nextEvolutions = useMemo(() => (record.pokemonSlug ? getNextEvolutions(bundle, record.pokemonSlug) : []), [bundle, record.pokemonSlug]);
  const speciesAbilities = useMemo(() => (pokemon ? Array.from(new Set(pokemon.abilities)) : []), [pokemon]);
  const otherAbilities = useMemo(() => sortByName(bundle.abilities).filter(([slug]) => !speciesAbilities.includes(slug)), [bundle.abilities, speciesAbilities]);
  const sortedNatures = useMemo(() => sortByName(bundle.natures), [bundle.natures]);
  const sortedItems = useMemo(() => sortByName(bundle.items), [bundle.items]);
  const filteredItems = useMemo(() => {
    const q = itemFilter.trim().toLowerCase();
    return q ? sortedItems.filter(([slug, e]) => slug === heldItem || e.name.toLowerCase().includes(q) || slug.toLowerCase().includes(q)) : sortedItems;
  }, [sortedItems, itemFilter, heldItem]);
  const learnsetMoves = useMemo(() => getLearnsetMoveSlugs(pokemon, bundle.moves), [pokemon, bundle.moves]);
  const allMovesSorted = useMemo(() => sortByName(bundle.moves), [bundle.moves]);
  const moveOptions = useMemo(() => (
    <>
      {learnsetMoves.length > 0 && <optgroup label="Learnset moves">{learnsetMoves.map((s) => <option key={`l-${s}`} value={s}>{bundle.moves[s].name}</option>)}</optgroup>}
      <optgroup label="All moves">{allMovesSorted.map(([s, e]) => <option key={`a-${s}`} value={s}>{e.name}</option>)}</optgroup>
    </>
  ), [learnsetMoves, allMovesSorted, bundle.moves]);

  const natureEntry = nature ? bundle.natures[nature] : undefined;
  const actualStats = useMemo(() => (pokemon ? calculateActualStats(pokemon.base_stats, level, natureEntry, ivs, evs) : null), [pokemon, level, natureEntry, ivs, evs]);
  const totalEvs = useMemo(() => getTotalEvs(evs), [evs]);

  const handleApplyPaste = (): void => {
    const parsed = parseShowdownSet(pasteText, bundle);
    const applied: string[] = [];
    if (parsed.nickname?.trim()) { setNickname(parsed.nickname.trim()); applied.push("nickname"); }
    if (parsed.level !== undefined) { const l = clampInt(parsed.level, 1, 100); setLevel(l); setLevelInput(String(l)); applied.push("level"); }
    if (parsed.ability !== undefined) { setAbility(parsed.ability ?? ""); if (parsed.ability) applied.push("ability"); }
    if (parsed.nature !== undefined) { setNature(parsed.nature ?? ""); if (parsed.nature) applied.push("nature"); }
    if (parsed.heldItem !== undefined) { setHeldItem(parsed.heldItem ?? ""); if (parsed.heldItem) applied.push("item"); }
    if (parsed.moves !== undefined) { setMoves(toMoveSlots(parsed.moves)); applied.push(`${parsed.moves.length} move${parsed.moves.length === 1 ? "" : "s"}`); }
    if (parsed.ivs !== undefined) { setIvs({ ...parsed.ivs }); setIvDrafts({}); applied.push("IVs"); }
    if (parsed.evs !== undefined) { setEvs({ ...parsed.evs }); setEvDrafts({}); applied.push("EVs"); }
    if (applied.length > 0) clearObservedSolver();
    setPasteStatus(applied.length === 0 ? { tone: "warn", message: "No matching Showdown or PKHeX fields found for this game." } : { tone: "success", message: `Applied ${applied.join(", ")}.` });
  };

  const handleStatChange = (kind: "iv" | "ev", stat: StatKey, raw: string): void => {
    const val = parseClampedInt(raw, 0, kind === "iv" ? 31 : 252, 0);
    if (kind === "iv") {
      setIvDrafts((p) => ({ ...p, [stat]: raw })); setIvs((p) => ({ ...p, [stat]: val }));
      setObservedInputs((p) => omitKey(p, stat)); setSolvedRanges((p) => omitKey(p, stat));
    } else { setEvDrafts((p) => ({ ...p, [stat]: raw })); setEvs((p) => ({ ...p, [stat]: val })); }
  };

  const handleStatBlur = (kind: "iv" | "ev", stat: StatKey): void => {
    const draft = (kind === "iv" ? ivDrafts : evDrafts)[stat];
    if (draft === undefined) return;
    const val = parseClampedInt(draft, 0, kind === "iv" ? 31 : 252, 0);
    if (kind === "iv") { setIvs((p) => ({ ...p, [stat]: val })); setIvDrafts((p) => omitKey(p, stat)); }
    else { setEvs((p) => ({ ...p, [stat]: val })); setEvDrafts((p) => omitKey(p, stat)); }
  };

  const handleObservedStatChange = (stat: StatKey, raw: string): void => {
    setObservedInputs((p) => ({ ...p, [stat]: raw }));
    if (!pokemon || !raw.trim()) { setSolvedRanges((p) => omitKey(p, stat)); return; }
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 1) { setSolvedRanges((p) => ({ ...p, [stat]: null })); return; }
    const range = solveIvRangeForStat(pokemon.base_stats[stat], level, parsed, stat, natureEntry, evs[stat]);
    setSolvedRanges((p) => ({ ...p, [stat]: range }));
    if (range) { setIvs((p) => ({ ...p, [stat]: range.mid })); setIvDrafts((p) => omitKey(p, stat)); }
  };

  const handleSave = (): void => {
    const resolvedIvs: StatSpread = { ...ivs };
    const resolvedEvs: StatSpread = { ...evs };
    for (const k of STAT_KEYS) {
      if (ivDrafts[k] !== undefined) resolvedIvs[k] = parseClampedInt(ivDrafts[k], 0, 31, 0);
      if (evDrafts[k] !== undefined) resolvedEvs[k] = parseClampedInt(evDrafts[k], 0, 252, 0);
    }
    onSave({ ...record, nickname, level: levelInput.trim() ? parseClampedInt(levelInput, 1, 100, 1) : null, ability: ability || null, nature: nature || null, heldItem: heldItem || null, moves: moves.filter(Boolean), ivs: resolvedIvs, evs: resolvedEvs });
    onClose();
  };

  const displaySpeciesName = pokemon?.display_name ?? record.pokemonSlug ?? "Pokémon";
  const displayNickname = nickname.trim();
  const statRows: StatRowModel[] = STAT_KEYS.map((key) => {
    const mult = getNatureMultiplier(natureEntry, key);
    const solvedRange = solvedRanges[key];
    return {
      key, label: STAT_LABELS[key], isBoosted: mult > 1, isLowered: mult < 1,
      baseValue: pokemon ? pokemon.base_stats[key] : "—", actualValue: actualStats ? actualStats[key] : "—",
      solvedRange, hasInvalidObserved: solvedRange === null,
      observedText: observedInputs[key] !== undefined ? (observedInputs[key] ?? "") : actualStats ? String(actualStats[key]) : "",
    };
  });

  const renderActualControl = (stat: StatRowModel, isDesktop: boolean): ReactElement => {
    if (!pokemon) return isDesktop ? <span className="font-mono text-sm font-semibold text-slate-900">{stat.actualValue}</span> : <div className="flex h-[38px] items-center justify-center font-mono text-sm font-semibold text-slate-900">{stat.actualValue}</div>;
    const tone = stat.hasInvalidObserved
      ? "border-amber-400 bg-amber-50 text-amber-800 focus:border-amber-500 focus:ring-amber-500/20"
      : `border-slate-200 bg-white ${stat.isBoosted ? "text-emerald-700" : stat.isLowered ? "text-sky-700" : "text-slate-900"} focus:border-indigo-500 focus:ring-indigo-500/20`;
    return (
      <input
        type="number" inputMode={isDesktop ? undefined : "numeric"} min={1} max={999} aria-label={`${stat.label} actual stat`}
        title={isDesktop ? (stat.hasInvalidObserved ? "No valid IV (0–31) produces this stat for the current level, nature, and EV" : "Type your Pokémon's in-game stat to auto-compute its IV range") : undefined}
        value={stat.observedText} onChange={(e) => handleObservedStatChange(stat.key, e.target.value)}
        className={`${isDesktop ? "w-16 rounded-md border px-2 py-1 text-right font-mono text-sm" : "w-full rounded-md border px-2 py-1.5 text-center font-mono text-base"} font-semibold focus:ring-2 focus:outline-none ${tone}`}
      />
    );
  };

  const renderIv = (stat: StatRowModel, cls: string) => (
    <>
      <input type="number" inputMode="numeric" min={0} max={31} aria-label={`${stat.label} IV`} value={ivDrafts[stat.key] ?? String(ivs[stat.key])} onChange={(e) => handleStatChange("iv", stat.key, e.target.value)} onBlur={() => handleStatBlur("iv", stat.key)} className={cls} />
      {stat.solvedRange && <span className="mt-0.5 block text-center text-[10px] font-medium text-indigo-600 tabular-nums">{stat.solvedRange.min === stat.solvedRange.max ? `exact ${stat.solvedRange.min}` : `${stat.solvedRange.min}–${stat.solvedRange.max}`}</span>}
    </>
  );
  const renderEv = (stat: StatRowModel, cls: string) => (
    <input type="number" inputMode="numeric" min={0} max={252} aria-label={`${stat.label} EV`} value={evDrafts[stat.key] ?? String(evs[stat.key])} onChange={(e) => handleStatChange("ev", stat.key, e.target.value)} onBlur={() => handleStatBlur("ev", stat.key)} className={cls} />
  );

  return (
    <ModalShell
      onClose={onClose} closeOnEscape={!isEvolutionModalOpen && !isEditingName} escapeOptions={{ exclusive: true }} titleId="pokemon-set-modal-title" maxWidthClass="max-w-3xl"
      panelClassName="ce-sheet-enter flex h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-xl sm:h-auto sm:max-h-[90dvh] sm:rounded-2xl"
      bodyClassName="flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5"
      footerClassName="flex shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-5 sm:py-3"
      header={
        <div className="shrink-0 border-b border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-5 sm:py-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex min-w-0 items-center gap-3">
              {pokemon ? <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={48} /> : <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-500">?</div>}
              <div className="min-w-0">
                {isEditingName ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text" value={nickname} onChange={(e) => setNickname(e.target.value)} autoFocus maxLength={32} placeholder={displaySpeciesName} aria-label="Pokémon nickname"
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setIsEditingName(false); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setIsEditingName(false); } }}
                      onBlur={() => setIsEditingName(false)}
                      className="w-40 sm:w-48 rounded-md border border-indigo-400 bg-white px-2 py-0.5 text-base sm:text-sm font-semibold text-slate-900 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                    <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setIsEditingName(false)} aria-label="Done editing nickname" className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-white transition hover:bg-indigo-700 cursor-pointer"><Check className="h-3.5 w-3.5" /></button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <h2 id="pokemon-set-modal-title" className="truncate text-base font-semibold text-slate-900">
                      {displayNickname ? <>{displayNickname} <span className="font-normal text-slate-500">({displaySpeciesName})</span></> : displaySpeciesName}
                    </h2>
                    <button type="button" onClick={() => setIsEditingName(true)} title="Edit nickname" aria-label="Edit nickname" className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"><SquarePen className="h-3.5 w-3.5" /></button>
                  </div>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <span>Lv.</span>
                    <input
                      type="number" inputMode="numeric" min={1} max={100} placeholder="?" value={levelInput}
                      onChange={(e) => { setLevelInput(e.target.value); const v = Number.parseInt(e.target.value, 10); if (e.target.value.trim() && Number.isFinite(v)) setLevel(clampInt(v, 1, 100)); }}
                      onBlur={() => { if (!levelInput.trim()) return; const c = parseClampedInt(levelInput, 1, 100, 1); setLevel(c); setLevelInput(String(c)); }}
                      className={`w-16 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-base sm:text-xs font-semibold text-slate-900 ${FOCUS_INPUT}`}
                    />
                  </label>
                  {pokemon && pokemon.types.length > 0 && <div className="flex items-center gap-1">{pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2">
              {onEvolve && pokemon && nextEvolutions.length > 0 && (
                <button type="button" onClick={() => setIsEvolutionModalOpen(true)} className="inline-flex min-h-[36px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-100 cursor-pointer"><Dna className="h-3.5 w-3.5" />Evolve</button>
              )}
              <button type="button" onClick={() => setPasteOpen((p) => !p)} aria-expanded={pasteOpen} className={`inline-flex min-h-[36px] sm:min-h-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${pasteOpen ? "border-indigo-300 bg-indigo-50 text-indigo-700" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
                <ClipboardPaste className="h-3.5 w-3.5" /><span className="sm:hidden">Paste set</span><span className="hidden sm:inline">Paste from PKHeX / Showdown</span>
              </button>
              <button type="button" onClick={onClose} aria-label="Close modal" className="inline-flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"><X className="h-4 w-4" /></button>
            </div>
          </div>

          {pasteOpen && (
            <div className="mt-3 rounded-xl border border-indigo-200 bg-white p-3">
              <textarea rows={4} value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder={`Garchomp @ Choice Scarf\nAbility: Rough Skin\nLevel: 50\nEVs: 252 Atk / 4 SpD / 252 Spe\nJolly Nature\n- Earthquake\n- Outrage`} className={`w-full rounded-lg border border-slate-300 bg-slate-50/50 px-2.5 py-2 font-mono text-base sm:text-xs text-slate-800 placeholder:text-slate-400 focus:bg-white ${FOCUS_INPUT}`} />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">{pasteStatus ? <span className={pasteStatus.tone === "success" ? "font-medium text-emerald-700" : "font-medium text-amber-700"}>{pasteStatus.message}</span> : <span className="text-slate-500">Populates nickname, level, ability, nature, item, moves, IVs, and EVs.</span>}</div>
                <button type="button" onClick={handleApplyPaste} disabled={!pasteText.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"><Sparkles className="h-3.5 w-3.5" />Apply paste</button>
              </div>
            </div>
          )}
        </div>
      }
      footer={
        <>
          <button type="button" onClick={onClose} className="min-h-[40px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer">Cancel</button>
          <button type="button" onClick={handleSave} className="min-h-[40px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 cursor-pointer">Save moves &amp; stats</button>
        </>
      }
      afterPanel={isEvolutionModalOpen && onEvolve && pokemon && nextEvolutions.length > 0 ? (
        <EvolutionModal
          bundle={bundle} sourcePokemon={pokemon} sourceName={displayNickname || displaySpeciesName} options={nextEvolutions}
          onSelect={(t) => { setAbility((cur) => (cur && !(bundle.pokemon[t]?.abilities ?? []).includes(cur) ? "" : cur)); onEvolve(record.locationId, t); setIsEvolutionModalOpen(false); }}
          onClose={() => setIsEvolutionModalOpen(false)}
        />
      ) : undefined}
    >
      <section aria-label="Build details">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 md:items-end">
          <SelectField id="set-ability-select" label="Ability" value={ability} onChange={setAbility}>
            <option value="">—</option>
            {speciesAbilities.length > 0 && <optgroup label="Species abilities">{speciesAbilities.map((s) => <option key={`s-${s}`} value={s}>{bundle.abilities[s]?.name ?? s}</option>)}</optgroup>}
            <optgroup label="Other abilities">{otherAbilities.map(([s, e]) => <option key={`o-${s}`} value={s}>{e.name}</option>)}</optgroup>
          </SelectField>
          <SelectField id="set-nature-select" label="Nature" value={nature} onChange={setNature}>
            <option value="">—</option>
            {sortedNatures.map(([s, e]) => <option key={s} value={s}>{formatNatureLabel(e, STAT_LABELS)}</option>)}
          </SelectField>
          <SelectField id="set-item-select" label="Held Item" value={heldItem} onChange={setHeldItem} headerExtra={<input type="search" value={itemFilter} onChange={(e) => setItemFilter(e.target.value)} placeholder="Filter..." aria-label="Filter held items" className="w-28 sm:w-24 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-base sm:text-[11px] text-slate-700 placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:outline-none" />}>
            <option value="">None</option>
            {filteredItems.map(([s, e]) => <option key={s} value={s}>{e.name}</option>)}
          </SelectField>
        </div>
      </section>

      <section aria-label="Current moves">
        <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-600 uppercase">Current Moves</h3>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {moves.map((moveSlug, idx) => {
            const selectedMove = moveSlug ? bundle.moves[moveSlug] : undefined;
            return (
              <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5">
                <select aria-label={`Move slot ${idx + 1}`} value={moveSlug} onChange={(e) => setMoves((p) => p.map((m, i) => (i === idx ? e.target.value : m)) as [string, string, string, string])} className={`w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-base sm:text-sm text-slate-900 ${FOCUS_INPUT}`}>
                  <option value="">— Empty slot —</option>
                  {moveOptions}
                </select>
                <div className="mt-2 flex min-h-5 flex-wrap items-center gap-1.5 text-xs text-slate-600">
                  {selectedMove ? (
                    <><TypeBadge type={selectedMove.type} size="xs" /><CategoryBadge category={selectedMove.category} /><span className="ml-auto font-medium text-slate-600">Pow {selectedMove.power ?? "—"} · Acc {selectedMove.accuracy !== null ? `${selectedMove.accuracy}%` : "—"}</span></>
                  ) : <span className="text-slate-400">No move selected</span>}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section aria-label="Stats, IVs, and EVs">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold tracking-wide text-slate-600 uppercase">Stats, IVs &amp; EVs</h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 text-xs text-slate-500">
              <span>All IVs:</span>
              {[0, 15, 31].map((preset) => (
                <button key={preset} type="button" onClick={() => { setIvs(createSpread(preset)); setIvDrafts({}); clearObservedSolver(); }} className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700">{preset}</button>
              ))}
            </div>
            <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${totalEvs > 510 ? "border-amber-300 bg-amber-100 text-amber-800" : "border-slate-200 bg-slate-100 text-slate-700"}`}>{totalEvs} / 510 EVs</span>
          </div>
        </div>

        <div className="space-y-2 sm:hidden">
          {statRows.map((stat) => (
            <div key={`m-${stat.key}`} className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5">
              <div className="mb-2 flex items-center justify-between text-xs"><StatLabel stat={stat} fallbackClass="font-semibold text-slate-800" /><span className="font-mono text-[11px] text-slate-500">Base {stat.baseValue}</span></div>
              <div className="grid grid-cols-3 gap-2">
                <label className="block"><span className="mb-0.5 block text-[10px] font-medium text-slate-500">IV (0–31)</span>{renderIv(stat, `w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-center font-mono text-base text-slate-900 ${FOCUS_INPUT}`)}</label>
                <label className="block"><span className="mb-0.5 block text-[10px] font-medium text-slate-500">EV (0–252)</span>{renderEv(stat, `w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-center font-mono text-base text-slate-900 ${FOCUS_INPUT}`)}</label>
                <label className="block"><span className="mb-0.5 block text-[10px] font-medium text-slate-500">Actual</span>{renderActualControl(stat, false)}</label>
              </div>
            </div>
          ))}
        </div>

        <div className="hidden overflow-x-auto rounded-xl border border-slate-200 sm:block">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-500">
                <th className="px-3 py-2">Stat</th><th className="px-3 py-2 text-right">Base</th><th className="px-3 py-2 text-center">IV (0–31)</th><th className="px-3 py-2 text-center">EV (0–252)</th><th className="px-3 py-2 text-right">Actual <span className="font-normal text-slate-400">(type to solve IV)</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {statRows.map((stat) => (
                <tr key={stat.key} className="hover:bg-slate-50/70">
                  <td className="px-3 py-1.5 font-medium"><StatLabel stat={stat} fallbackClass="text-slate-700" /></td>
                  <td className="px-3 py-1.5 text-right font-mono text-xs text-slate-500">{stat.baseValue}</td>
                  <td className="px-3 py-1.5 text-center"><div className="inline-flex flex-col items-center gap-0.5">{renderIv(stat, `w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-center font-mono text-xs text-slate-900 ${FOCUS_INPUT}`)}</div></td>
                  <td className="px-3 py-1.5 text-center">{renderEv(stat, `w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-center font-mono text-xs text-slate-900 ${FOCUS_INPUT}`)}</td>
                  <td className="px-3 py-1.5 text-right">{renderActualControl(stat, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </ModalShell>
  );
}
