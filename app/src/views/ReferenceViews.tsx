import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { ArrowRight, Backpack, Compass, MapPin, Shield, Sparkles, Swords, Tag } from "lucide-react";
import { PokemonSprite } from "../components/PokemonSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import { Card, FOCUS_RING, NotFoundCard, SearchFilterBar, StatusPill, type StatusPillTone } from "../components/ui";
import { filterTrainersForStarter, formatTrainerDisplayName, getDefensiveMatchups, type DerivedDexIndex, type PokemonMoveLearn } from "../data/dex";
import { parseEvolutionCondition } from "../data/evolutions";
import { normalizeAlnum, titleCaseSlug } from "../data/format";
import { useRunStore } from "../state/runStore";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import type { PokemonStatus, TabKind } from "../types/run";

export interface ReferenceViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  slug: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}
export type MoveViewProps = ReferenceViewProps;
export type TypeViewProps = ReferenceViewProps;
export type ItemViewProps = ReferenceViewProps;
export type AbilityViewProps = ReferenceViewProps;

interface PokemonGridItem { slug: string; pokemon: PokemonEntry; detail?: string; }
interface RunCatchInfo { status: PokemonStatus; label: string; }

const LEARN_LABELS: Record<string, string> = { machine: "TM/HM", tutor: "Tutor", egg: "Egg" };
const RUN_PRIORITY: Record<PokemonStatus, number> = { party: 0, box: 1, dead: 2, released: 3 };
const RUN_TONE: Record<PokemonStatus, StatusPillTone> = { party: "indigo", box: "emerald", dead: "rose", released: "amber" };
const MATCHUP_BADGES = {
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-800",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
  rose: "border-rose-200 bg-rose-50 text-rose-800",
  slate: "border-slate-200 bg-slate-100 text-slate-700",
} as const;

const comparePokemon = (a: PokemonEntry, b: PokemonEntry): number =>
  (a.regional_dex ?? 9999) - (b.regional_dex ?? 9999) || a.id - b.id || a.display_name.localeCompare(b.display_name);

function formatLearnMethods(learn: PokemonMoveLearn): string {
  const parts: string[] = [];
  if (learn.methods.includes("level-up")) parts.push(learn.level !== undefined ? `Lv. ${learn.level}` : "Level-up");
  for (const m of learn.methods) if (m !== "level-up") parts.push(LEARN_LABELS[m] ?? titleCaseSlug(m));
  return parts.join(" · ");
}

function useActiveRunCaughtMap(bundle: GameBundle): { isMatchingRun: boolean; caughtMap: Map<string, RunCatchInfo> } {
  const { activeRun } = useRunStore();
  const isMatchingRun = Boolean(activeRun && activeRun.gameId === bundle.meta.id);
  const caughtMap = useMemo(() => {
    const map = new Map<string, RunCatchInfo>();
    if (!activeRun || activeRun.gameId !== bundle.meta.id) return map;
    for (const rec of Object.values(activeRun.encounters)) {
      if (rec.outcome !== "caught" || !rec.pokemonSlug) continue;
      const prev = map.get(rec.pokemonSlug);
      if (!prev || RUN_PRIORITY[rec.status] < RUN_PRIORITY[prev.status]) {
        const st = rec.status === "party" ? "Party" : rec.status === "box" ? "Box" : rec.status === "released" ? "Released" : "Dead";
        const nick = rec.nickname.trim();
        map.set(rec.pokemonSlug, { status: rec.status, label: nick ? `${nick} · ${st}` : st });
      }
    }
    return map;
  }, [activeRun, bundle.meta.id]);
  return { isMatchingRun, caughtMap };
}

function ReferenceLayout({ icon, label, title, badges, isCompact, effectText, effectNote, headerContent, children }: {
  icon: ReactNode; label: string; title: string; badges?: ReactNode; isCompact: boolean; effectText?: string; effectNote?: string; headerContent?: ReactNode; children: ReactNode;
}): ReactElement {
  return (
    <div className={`mx-auto max-w-5xl ${isCompact ? "space-y-3" : "space-y-5"}`}>
      <Card as="header" compact={isCompact}>
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">{icon}<span>{label}</span></div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"}`}>{title}</h1>
          {badges}
        </div>
        {headerContent}
        {effectText !== undefined && (
          <div className={`border-t border-slate-100 ${effectNote ? "space-y-1.5" : ""} ${isCompact ? "mt-3 pt-2.5" : "mt-4 pt-3"}`}>
            <p className="text-sm leading-relaxed text-slate-700">{effectText || "No effect description available."}</p>
            {effectNote && <p className="text-xs text-slate-400">{effectNote}</p>}
          </div>
        )}
      </Card>
      {children}
    </div>
  );
}

function ReferencePokemonGrid({
  title, emptyMessage, noMatchMessage = "No Pokémon match your filter criteria.", placeholder = "Filter Pokémon...",
  items: explicitItems, pokemonSlugs, bundle, filterKey, onOpenTab, detailHeader,
}: {
  title: string; emptyMessage: string; noMatchMessage?: string; placeholder?: string;
  items?: PokemonGridItem[]; pokemonSlugs?: string[]; bundle: GameBundle; filterKey: string; onOpenTab: ReferenceViewProps["onOpenTab"]; detailHeader?: string;
}): ReactElement {
  const { isCompact } = useSettingsStore();
  const { isMatchingRun, caughtMap } = useActiveRunCaughtMap(bundle);
  const [searchQuery, setSearchQuery] = useState("");
  const [inRunOnly, setInRunOnly] = useState(false);

  useEffect(() => { setSearchQuery(""); setInRunOnly(false); }, [filterKey]);

  const items = useMemo<PokemonGridItem[]>(
    () => explicitItems ?? (pokemonSlugs ?? [])
      .map((s) => (bundle.pokemon[s] ? { slug: s, pokemon: bundle.pokemon[s] } : null))
      .filter((x): x is PokemonGridItem => x !== null)
      .sort((a, b) => comparePokemon(a.pokemon, b.pokemon)),
    [bundle.pokemon, explicitItems, pokemonSlugs],
  );
  const inRunCount = useMemo(() => items.filter((i) => caughtMap.has(i.slug)).length, [caughtMap, items]);
  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter(({ slug, pokemon }) => (!inRunOnly || caughtMap.has(slug)) && (!q || pokemon.display_name.toLowerCase().includes(q) || pokemon.species_slug.toLowerCase().includes(q)));
  }, [caughtMap, inRunOnly, items, searchQuery]);

  const isTable = Boolean(detailHeader);
  const pad = isCompact ? "py-2" : "py-2.5";
  const renderPill = (info: RunCatchInfo | undefined) =>
    info ? <StatusPill size="xs" tone={RUN_TONE[info.status]} className="max-w-full truncate">{info.label}</StatusPill> : null;

  return (
    <Card compact={isCompact} className={isTable ? "overflow-hidden !p-0" : ""}>
      <div className={`flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between ${isTable ? `border-b border-slate-200 ${isCompact ? "px-3 py-2.5 sm:px-4" : "px-4 py-3 sm:px-5 sm:py-3.5"}` : isCompact ? "mb-2.5" : "mb-3"}`}>
        <h2 className="text-sm font-semibold tracking-wider text-slate-500 uppercase">{title} ({filtered.length}{filtered.length !== items.length ? ` of ${items.length}` : ""})</h2>
        {items.length > 0 && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <SearchFilterBar value={searchQuery} onChange={setSearchQuery} placeholder={placeholder} className="w-full sm:w-56" inputClassName="bg-slate-50/50 focus:bg-white" />
            {isMatchingRun && (
              <button type="button" onClick={() => setInRunOnly((p) => !p)} aria-pressed={inRunOnly}
                className={`inline-flex min-h-[34px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition sm:min-h-0 ${inRunOnly ? "border-transparent bg-indigo-600 text-white shadow-xs hover:bg-indigo-700" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /><span>In your run ({inRunCount})</span>
              </button>
            )}
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <p className={`text-sm text-slate-500 ${isTable ? "p-4 sm:p-5" : ""}`}>{emptyMessage}</p>
      ) : filtered.length === 0 ? (
        <p className={`text-center text-sm text-slate-500 ${isTable ? "p-4 sm:p-5" : "py-4"}`}>{noMatchMessage}</p>
      ) : isTable ? (
        <>
          <div className="divide-y divide-slate-100 sm:hidden">
            {filtered.map(({ slug: pSlug, pokemon, detail }) => {
              const info = caughtMap.get(pSlug);
              return (
                <button key={`m-${pSlug}`} type="button" onClick={() => onOpenTab("pokemon", pSlug, pokemon.display_name)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition active:bg-slate-50 ${info ? (info.status === "dead" ? "bg-rose-50/40" : "bg-indigo-50/50") : ""}`}>
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={32} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5"><span className="truncate text-sm font-semibold text-slate-900">{pokemon.display_name}</span>{renderPill(info)}</div>
                      <div className="mt-0.5 flex flex-wrap gap-1">{pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
                    </div>
                  </div>
                  {detail && <span className="shrink-0 text-right text-xs font-medium text-slate-600 tabular-nums">{detail}</span>}
                </button>
              );
            })}
          </div>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                  <th className="px-5 py-2.5">Pokémon</th><th className="px-4 py-2.5">Types</th><th className="px-5 py-2.5 text-right">{detailHeader}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map(({ slug: pSlug, pokemon, detail }) => {
                  const info = caughtMap.get(pSlug);
                  const rowBg = info ? (info.status === "dead" ? "bg-rose-50/35 hover:bg-rose-50/60" : "bg-indigo-50/45 hover:bg-indigo-50/75") : "hover:bg-slate-50/80";
                  return (
                    <tr key={pSlug} className={`transition ${rowBg}`}>
                      <td className={`px-5 ${pad}`}>
                        <div className="flex items-center gap-2.5">
                          <button type="button" onClick={() => onOpenTab("pokemon", pSlug, pokemon.display_name)}
                            className={`flex cursor-pointer items-center gap-2.5 text-left font-semibold text-slate-900 transition hover:text-indigo-600 ${FOCUS_RING}`}>
                            <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={32} /><span>{pokemon.display_name}</span>
                          </button>
                          {renderPill(info)}
                        </div>
                      </td>
                      <td className={`px-4 ${pad}`}><div className="flex flex-wrap gap-1">{pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" onClick={() => onOpenTab("type", t, bundle.types[t]?.name ?? titleCaseSlug(t))} />)}</div></td>
                      <td className={`px-5 ${pad} text-right text-xs font-medium text-slate-600 tabular-nums`}>{detail}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 ${isCompact ? "gap-2" : "gap-2.5"}`}>
          {filtered.map(({ slug: pSlug, pokemon }) => {
            const info = caughtMap.get(pSlug);
            const hl = info
              ? (info.status === "dead" ? "border-rose-200 bg-rose-50/40 hover:border-rose-300" : "border-indigo-300 bg-indigo-50/50 hover:border-indigo-400")
              : "border-slate-200 bg-slate-50/60 hover:border-indigo-300 hover:bg-indigo-50/50";
            return (
              <button key={pSlug} type="button" onClick={() => onOpenTab("pokemon", pSlug, pokemon.display_name)}
                className={`flex cursor-pointer items-center gap-3 rounded-lg border text-left transition ${FOCUS_RING} ${isCompact ? "p-2" : "p-2.5"} ${hl}`}>
                <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5"><span className="truncate text-sm font-semibold text-slate-900">{pokemon.display_name}</span>{renderPill(info)}</div>
                  <div className="mt-1 flex flex-wrap gap-1">{pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </Card>
  );
}

/** Game-specific move reference page showing stats, effect, and all Pokémon that learn the move. */
export function MoveView({ bundle, dexIndex, slug, onOpenTab }: MoveViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const move = bundle.moves[slug];
  const learners = useMemo<PokemonGridItem[]>(
    () => (dexIndex.pokemonByMove[slug] ?? [])
      .map((learn) => (bundle.pokemon[learn.pokemonSlug] ? { learn, pokemon: bundle.pokemon[learn.pokemonSlug] } : null))
      .filter((x): x is { learn: PokemonMoveLearn; pokemon: PokemonEntry } => x !== null)
      .sort((a, b) => ((a.learn.level ?? Infinity) - (b.learn.level ?? Infinity)) || comparePokemon(a.pokemon, b.pokemon))
      .map(({ learn, pokemon }) => ({ slug: learn.pokemonSlug, pokemon, detail: formatLearnMethods(learn) })),
    [bundle.pokemon, dexIndex.pokemonByMove, slug],
  );
  if (!move) return <NotFoundCard entityLabel="Move" slug={slug} gameName={bundle.meta.name} />;

  const stats = [
    ["Power", move.power !== null ? String(move.power) : "—"],
    ["Accuracy", move.accuracy !== null ? `${move.accuracy}%` : "—"],
    ["PP", String(move.pp)],
    ["Priority", move.priority > 0 ? `+${move.priority}` : String(move.priority)],
  ] as const;

  return (
    <ReferenceLayout
      icon={<Swords className="h-3.5 w-3.5 text-indigo-500" />} label="Move" title={move.name} isCompact={isCompact}
      badges={<><TypeBadge type={move.type} onClick={() => onOpenTab("type", move.type, bundle.types[move.type]?.name ?? titleCaseSlug(move.type))} /><CategoryBadge category={move.category} /></>}
      effectText={move.short_effect} effectNote={`Values shown are for ${bundle.meta.name}`}
      headerContent={
        <div className={`grid grid-cols-2 sm:grid-cols-4 ${isCompact ? "mt-3 gap-2" : "mt-4 gap-3"}`}>
          {stats.map(([lbl, val]) => (
            <div key={lbl} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <div className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{lbl}</div>
              <div className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">{val}</div>
            </div>
          ))}
        </div>
      }
    >
      <ReferencePokemonGrid
        title={`Pokémon that learn ${move.name}`} emptyMessage={`No Pokémon in ${bundle.meta.name} learn this move.`}
        noMatchMessage="No learners match your filter criteria." placeholder="Filter learners..."
        items={learners} bundle={bundle} filterKey={`move:${slug}`} onOpenTab={onOpenTab} detailHeader="Learn Method"
      />
    </ReferenceLayout>
  );
}

/** Type chart and Pokémon roster reference view for a single elemental type. */
export function TypeView({ bundle, dexIndex, slug, onOpenTab }: TypeViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const typeEntry = bundle.types[slug];
  if (!typeEntry) return <NotFoundCard entityLabel="Type" slug={slug} gameName={bundle.meta.name} />;

  const def = getDefensiveMatchups(bundle, [slug]);
  const filterDef = (m: number) => Object.entries(def).filter(([, v]) => v === m).map(([t]) => t);
  const sections = [
    ["Offensive", <Swords className="h-4 w-4 text-slate-500" />, [
      ["2× Super effective", MATCHUP_BADGES.emerald, typeEntry.damage_relations.double_damage_to],
      ["0.5× Not very effective", MATCHUP_BADGES.amber, typeEntry.damage_relations.half_damage_to],
      ["0× No effect", MATCHUP_BADGES.slate, typeEntry.damage_relations.no_damage_to],
    ]],
    ["Defensive", <Shield className="h-4 w-4 text-slate-500" />, [
      ["2× Weak to", MATCHUP_BADGES.rose, filterDef(2)],
      ["0.5× Resists", MATCHUP_BADGES.emerald, filterDef(0.5)],
      ["0× Immune to", MATCHUP_BADGES.slate, filterDef(0)],
    ]],
  ] as const;

  return (
    <ReferenceLayout
      icon={<Tag className="h-3.5 w-3.5 text-indigo-500" />} label="Type" title={typeEntry.name} isCompact={isCompact} badges={<TypeBadge type={slug} />}
      headerContent={<p className="mt-2 text-xs text-slate-500">Matchups shown are for Generation {bundle.meta.mechanics_generation ?? bundle.meta.generation} ({bundle.meta.name})</p>}
    >
      <div className={`grid grid-cols-1 md:grid-cols-2 ${isCompact ? "gap-3" : "gap-4"}`}>
        {sections.map(([secTitle, secIcon, rows]) => (
          <Card key={secTitle} compact={isCompact} className={isCompact ? "space-y-3" : "space-y-4"}>
            <div className="flex items-center gap-2">{secIcon}<h2 className="text-sm font-semibold tracking-wider text-slate-600 uppercase">{secTitle}</h2></div>
            {rows.map(([label, cls, types]) => (
              <div key={label} className="space-y-1.5">
                <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${cls}`}>{label}</span>
                {types.length === 0 ? <p className="text-xs text-slate-400">None</p> : (
                  <div className="flex flex-wrap gap-1.5">{types.map((t) => <TypeBadge key={t} type={t} onClick={() => onOpenTab("type", t, bundle.types[t]?.name ?? titleCaseSlug(t))} />)}</div>
                )}
              </div>
            ))}
          </Card>
        ))}
      </div>
      <ReferencePokemonGrid
        title={`${typeEntry.name}-type Pokémon`} emptyMessage={`No ${typeEntry.name}-type Pokémon found in ${bundle.meta.name}.`}
        pokemonSlugs={dexIndex.pokemonByType[slug] ?? []} bundle={bundle} filterKey={`type:${slug}`} onOpenTab={onOpenTab}
      />
    </ReferenceLayout>
  );
}

/** Held/bag item reference view listing item effect, evolutions using it, and trainers holding it. */
export function ItemView({ bundle, dexIndex, slug, onOpenTab }: ItemViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const { activeRun } = useRunStore();
  const item = bundle.items[slug];

  const itemEvolutions = useMemo(() => {
    if (!item) return [];
    const defaultForm = new Map<string, string>();
    for (const [pSlug, e] of Object.entries(bundle.pokemon)) if (!defaultForm.has(e.species_slug) || e.is_default_form) defaultForm.set(e.species_slug, pSlug);
    const targetNorm = normalizeAlnum(item.name);
    const seen = new Set<string>();
    const results: Array<{ fromSlug: string; fromPokemon: PokemonEntry; toSlug: string; toPokemon: PokemonEntry; detail: string }> = [];
    for (const [fromSlug, fromPokemon] of Object.entries(bundle.pokemon)) {
      for (const step of fromPokemon.evolutions) {
        const badge = parseEvolutionCondition(bundle, step);
        if (badge.itemSlug !== slug && (badge.itemName === null || normalizeAlnum(badge.itemName) !== targetNorm)) continue;
        const toSlug = step.to_species in bundle.pokemon ? step.to_species : defaultForm.get(step.to_species);
        if (!toSlug || !(toSlug in bundle.pokemon) || seen.has(`${fromSlug}->${toSlug}`)) continue;
        seen.add(`${fromSlug}->${toSlug}`);
        results.push({ fromSlug, fromPokemon, toSlug, toPokemon: bundle.pokemon[toSlug], detail: badge.sublabel ?? (step.trigger === "use-item" ? "Use item" : titleCaseSlug(step.trigger)) });
      }
    }
    return results.sort((a, b) => comparePokemon(a.fromPokemon, b.fromPokemon));
  }, [bundle, item, slug]);

  if (!item) return <NotFoundCard entityLabel="Item" slug={slug} gameName={bundle.meta.name} />;

  const rawTrainers = (dexIndex.trainersByHeldItem[slug] ?? []).filter((id) => Boolean(bundle.trainers[id]));
  const trainerIds = activeRun && activeRun.gameId === bundle.meta.id ? filterTrainersForStarter(bundle, dexIndex, activeRun, rawTrainers) : rawTrainers;

  return (
    <ReferenceLayout
      icon={<Backpack className="h-3.5 w-3.5 text-indigo-500" />} label="Item" title={item.name} isCompact={isCompact}
      badges={item.category ? <StatusPill tone="slate">{titleCaseSlug(item.category)}</StatusPill> : undefined}
      effectText={item.short_effect}
    >
      {itemEvolutions.length > 0 && (
        <Card compact={isCompact}>
          <h2 className="mb-3 text-sm font-semibold tracking-wider text-slate-500 uppercase">Pokémon that evolve with {item.name} ({itemEvolutions.length})</h2>
          <div className={`grid grid-cols-1 sm:grid-cols-2 ${isCompact ? "gap-2" : "gap-2.5"}`}>
            {itemEvolutions.map(({ fromSlug, fromPokemon, toSlug, toPokemon, detail }) => (
              <div key={`${fromSlug}-${toSlug}`} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
                <button type="button" onClick={() => onOpenTab("pokemon", fromSlug, fromPokemon.display_name)} className="flex min-w-0 cursor-pointer items-center gap-2 text-left transition hover:text-indigo-700"><PokemonSprite meta={bundle.meta} pokemon={fromPokemon} size={36} /><span className="truncate text-xs font-semibold text-slate-900">{fromPokemon.display_name}</span></button>
                <div className="flex shrink-0 flex-col items-center px-1 text-slate-400"><ArrowRight className="h-3.5 w-3.5 text-indigo-500" aria-hidden="true" /><span className="text-[10px] font-medium text-slate-500">{detail}</span></div>
                <button type="button" onClick={() => onOpenTab("pokemon", toSlug, toPokemon.display_name)} className="flex min-w-0 cursor-pointer items-center gap-2 text-right transition hover:text-indigo-700"><span className="truncate text-xs font-semibold text-indigo-700">{toPokemon.display_name}</span><PokemonSprite meta={bundle.meta} pokemon={toPokemon} size={36} /></button>
              </div>
            ))}
          </div>
        </Card>
      )}
      <Card compact={isCompact}>
        <h2 className="mb-3 text-sm font-semibold tracking-wider text-slate-500 uppercase">Trainers holding {item.name} ({trainerIds.length})</h2>
        {trainerIds.length === 0 ? <p className="text-sm text-slate-500">No trainers in {bundle.meta.name} hold this item.</p> : (
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {trainerIds.map((tId) => {
              const t = bundle.trainers[tId];
              const name = formatTrainerDisplayName(t);
              const loc = t.location_id ? bundle.locations[t.location_id] : undefined;
              const holders = t.party.filter((m) => m.held_item === slug).map((m) => `${bundle.pokemon[m.pokemon_id]?.display_name ?? titleCaseSlug(m.pokemon_id)} (Lv. ${m.level})`);
              return (
                <button key={tId} type="button" onClick={() => onOpenTab("trainer", tId, name)}
                  className={`flex w-full cursor-pointer flex-col gap-1 px-4 text-left transition hover:bg-indigo-50/50 sm:flex-row sm:items-center sm:justify-between ${FOCUS_RING} ${isCompact ? "py-2" : "py-3"}`}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{name}</span>
                      {t.trainer_class && <StatusPill tone="slate" size="xs" className="px-2 text-[11px] font-medium">{t.trainer_class}</StatusPill>}
                      {t.is_boss && t.level_cap !== null && <StatusPill tone="indigo" size="xs" className="px-2 text-[11px] tabular-nums">Cap {t.level_cap}</StatusPill>}
                    </div>
                    {holders.length > 0 && <p className="mt-0.5 text-xs text-slate-500">Held by: {holders.join(", ")}</p>}
                  </div>
                  {loc && <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-slate-500"><MapPin className="h-3.5 w-3.5 text-slate-400" />{loc.name}</span>}
                </button>
              );
            })}
          </div>
        )}
      </Card>
    </ReferenceLayout>
  );
}

/** Ability reference view showing effect text and every Pokémon with the ability. */
export function AbilityView({ bundle, dexIndex, slug, onOpenTab }: AbilityViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const ability = bundle.abilities[slug];
  if (!ability) return <NotFoundCard entityLabel="Ability" slug={slug} gameName={bundle.meta.name} />;

  return (
    <ReferenceLayout icon={<Compass className="h-3.5 w-3.5 text-indigo-500" />} label="Ability" title={ability.name} isCompact={isCompact} effectText={ability.short_effect}>
      <ReferencePokemonGrid
        title={`Pokémon with ${ability.name}`} emptyMessage={`No Pokémon in ${bundle.meta.name} have this ability.`}
        pokemonSlugs={dexIndex.pokemonByAbility[slug] ?? []} bundle={bundle} filterKey={`ability:${slug}`} onOpenTab={onOpenTab}
      />
    </ReferenceLayout>
  );
}
