import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { ArrowRight, Backpack, Compass, MapPin, Search, Shield, Sparkles, Swords, Tag, X } from "lucide-react";
import { PokemonSprite } from "../components/PokemonSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import { filterTrainersForStarter, formatTrainerDisplayName, getDefensiveMatchups } from "../data/dex";
import type { DerivedDexIndex, PokemonMoveLearn } from "../data/dex";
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

const LEARN_METHOD_LABELS: Record<string, string> = {
  machine: "TM/HM",
  tutor: "Tutor",
  egg: "Egg",
};

const MATCHUP_BADGES = {
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-800",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
  rose: "border-rose-200 bg-rose-50 text-rose-800",
  slate: "border-slate-200 bg-slate-100 text-slate-700",
} as const;

function NotFoundCard({ entityLabel, slug, gameName }: { entityLabel: string; slug: string; gameName: string }): ReactElement {
  return (
    <div className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
      <h1 className="text-lg font-semibold text-slate-900">{entityLabel} not found</h1>
      <p className="mt-1 text-sm text-slate-500">
        Could not find <code className="font-mono">{slug}</code> in {gameName}.
      </p>
    </div>
  );
}

function ReferenceHeader({
  icon,
  label,
  title,
  badges,
  isCompact,
  children,
}: {
  icon: ReactNode;
  label: string;
  title: string;
  badges?: ReactNode;
  isCompact: boolean;
  children?: ReactNode;
}): ReactElement {
  return (
    <header className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3 sm:p-4" : "p-4 sm:p-5"}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
        {icon}
        <span>{label}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className={`font-bold tracking-tight text-slate-900 ${isCompact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"}`}>{title}</h1>
        {badges}
      </div>
      {children}
    </header>
  );
}

interface RunCatchInfo {
  status: PokemonStatus;
  label: string;
}

const RUN_STATUS_PRIORITY: Record<PokemonStatus, number> = { party: 0, box: 1, dead: 2 };

function useActiveRunCaughtMap(bundle: GameBundle): {
  isMatchingRun: boolean;
  caughtMap: Map<string, RunCatchInfo>;
} {
  const { activeRun } = useRunStore();
  const isMatchingRun = Boolean(activeRun && activeRun.gameId === bundle.meta.id);
  const caughtMap = useMemo(() => {
    const map = new Map<string, RunCatchInfo>();
    if (!activeRun || activeRun.gameId !== bundle.meta.id) {
      return map;
    }
    for (const rec of Object.values(activeRun.encounters)) {
      if (rec.outcome !== "caught" || !rec.pokemonSlug) continue;
      const existing = map.get(rec.pokemonSlug);
      if (!existing || RUN_STATUS_PRIORITY[rec.status] < RUN_STATUS_PRIORITY[existing.status]) {
        const statusText = rec.status === "party" ? "Party" : rec.status === "box" ? "Box" : "Dead";
        const nick = rec.nickname.trim();
        map.set(rec.pokemonSlug, {
          status: rec.status,
          label: nick ? `${nick} · ${statusText}` : statusText,
        });
      }
    }
    return map;
  }, [activeRun, bundle.meta.id]);

  return { isMatchingRun, caughtMap };
}

function RunCatchBadge({ info }: { info: RunCatchInfo }): ReactElement {
  const toneClass =
    info.status === "party"
      ? "border-indigo-200 bg-indigo-50 text-indigo-700"
      : info.status === "dead"
        ? "border-rose-200 bg-rose-50 text-rose-700"
        : "border-emerald-200 bg-emerald-50 text-emerald-700";
  return (
    <span className={`inline-flex max-w-full items-center gap-1 truncate rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneClass}`}>
      {info.label}
    </span>
  );
}

function RunPokemonFilterBar({
  searchQuery,
  onSearchChange,
  inRunOnly,
  onToggleInRunOnly,
  showInRunToggle,
  inRunCount,
  placeholder = "Filter Pokémon...",
}: {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  inRunOnly: boolean;
  onToggleInRunOnly: () => void;
  showInRunToggle: boolean;
  inRunCount: number;
  placeholder?: string;
}): ReactElement {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div className="relative w-full sm:w-56">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input
          type="text"
          enterKeyHint="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="w-full rounded-lg border border-slate-200 bg-slate-50/50 py-1.5 pr-7 pl-8 text-base text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:outline-none sm:text-xs"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear filter"
            className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-slate-400 hover:text-slate-600"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {showInRunToggle && (
        <button
          type="button"
          onClick={onToggleInRunOnly}
          aria-pressed={inRunOnly}
          className={`inline-flex min-h-[34px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition sm:min-h-0 ${
            inRunOnly
              ? "border-transparent bg-indigo-600 text-white shadow-xs hover:bg-indigo-700"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          <span>In your run ({inRunCount})</span>
        </button>
      )}
    </div>
  );
}

function comparePokemonEntries(a: PokemonEntry, b: PokemonEntry): number {
  return (
    (a.regional_dex ?? 9999) - (b.regional_dex ?? 9999) ||
    a.id - b.id ||
    a.display_name.localeCompare(b.display_name)
  );
}

function PokemonGridSection({
  title,
  emptyMessage,
  pokemonSlugs,
  bundle,
  filterKey,
  onOpenTab,
}: {
  title: string;
  emptyMessage: string;
  pokemonSlugs: string[];
  bundle: GameBundle;
  filterKey: string;
  onOpenTab: ReferenceViewProps["onOpenTab"];
}): ReactElement {
  const { isCompact } = useSettingsStore();
  const { isMatchingRun, caughtMap } = useActiveRunCaughtMap(bundle);
  const [searchQuery, setSearchQuery] = useState("");
  const [inRunOnly, setInRunOnly] = useState(false);

  useEffect(() => {
    setSearchQuery("");
    setInRunOnly(false);
  }, [filterKey]);

  const entries = useMemo(
    () =>
      pokemonSlugs
        .map((s) => (bundle.pokemon[s] ? { slug: s, entry: bundle.pokemon[s] } : null))
        .filter((item): item is { slug: string; entry: PokemonEntry } => item !== null)
        .sort((a, b) => comparePokemonEntries(a.entry, b.entry)),
    [bundle.pokemon, pokemonSlugs],
  );

  const inRunCount = useMemo(
    () => entries.filter(({ slug }) => caughtMap.has(slug)).length,
    [caughtMap, entries],
  );

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter(({ slug, entry }) => {
      if (inRunOnly && !caughtMap.has(slug)) return false;
      if (!q) return true;
      return (
        entry.display_name.toLowerCase().includes(q) ||
        entry.species_slug.toLowerCase().includes(q)
      );
    });
  }, [caughtMap, entries, inRunOnly, searchQuery]);

  return (
    <section className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3 sm:p-4" : "p-4 sm:p-5"}`}>
      <div className={`flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between ${isCompact ? "mb-2.5" : "mb-3"}`}>
        <h2 className="text-sm font-semibold tracking-wider text-slate-500 uppercase">
          {title} ({filteredEntries.length}
          {filteredEntries.length !== entries.length ? ` of ${entries.length}` : ""})
        </h2>
        {entries.length > 0 && (
          <RunPokemonFilterBar
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            inRunOnly={inRunOnly}
            onToggleInRunOnly={() => setInRunOnly((prev) => !prev)}
            showInRunToggle={isMatchingRun}
            inRunCount={inRunCount}
          />
        )}
      </div>

      {entries.length === 0 ? (
        <p className="text-sm text-slate-500">{emptyMessage}</p>
      ) : filteredEntries.length === 0 ? (
        <p className="py-4 text-center text-sm text-slate-500">No Pokémon match your filter criteria.</p>
      ) : (
        <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 ${isCompact ? "gap-2" : "gap-2.5"}`}>
          {filteredEntries.map(({ slug: pokemonSlug, entry }) => {
            const runInfo = caughtMap.get(pokemonSlug);
            const highlightClass = runInfo
              ? runInfo.status === "dead"
                ? "border-rose-200 bg-rose-50/40 hover:border-rose-300"
                : "border-indigo-300 bg-indigo-50/50 hover:border-indigo-400"
              : "border-slate-200 bg-slate-50/60 hover:border-indigo-300 hover:bg-indigo-50/50";
            return (
              <button
                key={pokemonSlug}
                type="button"
                onClick={() => onOpenTab("pokemon", pokemonSlug, entry.display_name)}
                className={`flex cursor-pointer items-center gap-3 rounded-lg border text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  isCompact ? "p-2" : "p-2.5"
                } ${highlightClass}`}
              >
                <PokemonSprite meta={bundle.meta} pokemon={entry} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-sm font-semibold text-slate-900">{entry.display_name}</span>
                    {runInfo && <RunCatchBadge info={runInfo} />}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {entry.types.map((typeSlug) => (
                      <TypeBadge key={typeSlug} type={typeSlug} size="xs" />
                    ))}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function formatLearnMethods(learn: PokemonMoveLearn): string {
  const parts: string[] = [];
  if (learn.methods.includes("level-up")) {
    parts.push(learn.level !== undefined ? `Lv. ${learn.level}` : "Level-up");
  }
  for (const method of learn.methods) {
    if (method !== "level-up") {
      parts.push(LEARN_METHOD_LABELS[method] ?? titleCaseSlug(method));
    }
  }
  return parts.join(" · ");
}

function MatchupRow({
  label,
  badgeClass,
  types,
  bundle,
  onOpenTab,
}: {
  label: string;
  badgeClass: string;
  types: string[];
  bundle: GameBundle;
  onOpenTab: ReferenceViewProps["onOpenTab"];
}): ReactElement {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${badgeClass}`}>
          {label}
        </span>
      </div>
      {types.length === 0 ? (
        <p className="text-xs text-slate-400">None</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {types.map((typeSlug) => (
            <TypeBadge
              key={typeSlug}
              type={typeSlug}
              onClick={() => onOpenTab("type", typeSlug, bundle.types[typeSlug]?.name ?? titleCaseSlug(typeSlug))}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Game-specific move reference page showing stats, effect, and all Pokémon that learn the move.
 */
export function MoveView({ bundle, dexIndex, slug, onOpenTab }: ReferenceViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const { isMatchingRun, caughtMap } = useActiveRunCaughtMap(bundle);
  const [searchQuery, setSearchQuery] = useState("");
  const [inRunOnly, setInRunOnly] = useState(false);

  useEffect(() => {
    setSearchQuery("");
    setInRunOnly(false);
  }, [slug]);

  const move = bundle.moves[slug];
  const learners = useMemo(
    () =>
      (dexIndex.pokemonByMove[slug] ?? [])
        .map((learn) => (bundle.pokemon[learn.pokemonSlug] ? { learn, pokemon: bundle.pokemon[learn.pokemonSlug] } : null))
        .filter((item): item is { learn: PokemonMoveLearn; pokemon: PokemonEntry } => item !== null)
        .sort((a, b) => {
          const levelDiff = (a.learn.level ?? Infinity) - (b.learn.level ?? Infinity);
          return levelDiff !== 0 ? levelDiff : comparePokemonEntries(a.pokemon, b.pokemon);
        }),
    [bundle.pokemon, dexIndex.pokemonByMove, slug],
  );

  const inRunCount = useMemo(
    () => learners.filter(({ learn }) => caughtMap.has(learn.pokemonSlug)).length,
    [caughtMap, learners],
  );

  const filteredLearners = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return learners.filter(({ learn, pokemon }) => {
      if (inRunOnly && !caughtMap.has(learn.pokemonSlug)) return false;
      if (!q) return true;
      return (
        pokemon.display_name.toLowerCase().includes(q) ||
        pokemon.species_slug.toLowerCase().includes(q)
      );
    });
  }, [caughtMap, inRunOnly, learners, searchQuery]);

  if (!move) return <NotFoundCard entityLabel="Move" slug={slug} gameName={bundle.meta.name} />;

  const moveTypeLabel = bundle.types[move.type]?.name ?? titleCaseSlug(move.type);

  const statItems = [
    { label: "Power", value: move.power !== null ? String(move.power) : "—" },
    { label: "Accuracy", value: move.accuracy !== null ? `${move.accuracy}%` : "—" },
    { label: "PP", value: String(move.pp) },
    { label: "Priority", value: move.priority > 0 ? `+${move.priority}` : String(move.priority) },
  ];

  return (
    <div className={`mx-auto max-w-5xl ${isCompact ? "space-y-3" : "space-y-5"}`}>
      <ReferenceHeader
        icon={<Swords className="h-3.5 w-3.5 text-indigo-500" />}
        label="Move"
        title={move.name}
        isCompact={isCompact}
        badges={
          <>
            <TypeBadge type={move.type} onClick={() => onOpenTab("type", move.type, moveTypeLabel)} />
            <CategoryBadge category={move.category} />
          </>
        }
      >
        <div className={`grid grid-cols-2 sm:grid-cols-4 ${isCompact ? "mt-3 gap-2" : "mt-4 gap-3"}`}>
          {statItems.map((stat) => (
            <div key={stat.label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <div className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{stat.label}</div>
              <div className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">{stat.value}</div>
            </div>
          ))}
        </div>
        <div className={`space-y-1.5 border-t border-slate-100 ${isCompact ? "mt-3 pt-2.5" : "mt-4 pt-3"}`}>
          <p className="text-sm leading-relaxed text-slate-700">
            {move.short_effect || "No effect description available."}
          </p>
          <p className="text-xs text-slate-400">Values shown are for {bundle.meta.name}</p>
        </div>
      </ReferenceHeader>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className={`flex flex-col gap-2.5 border-b border-slate-200 sm:flex-row sm:items-center sm:justify-between ${isCompact ? "px-3 py-2.5 sm:px-4" : "px-4 py-3 sm:px-5 sm:py-3.5"}`}>
          <h2 className="text-sm font-semibold tracking-wider text-slate-500 uppercase">
            Pokémon that learn {move.name} ({filteredLearners.length}
            {filteredLearners.length !== learners.length ? ` of ${learners.length}` : ""})
          </h2>
          {learners.length > 0 && (
            <RunPokemonFilterBar
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              inRunOnly={inRunOnly}
              onToggleInRunOnly={() => setInRunOnly((prev) => !prev)}
              showInRunToggle={isMatchingRun}
              inRunCount={inRunCount}
              placeholder="Filter learners..."
            />
          )}
        </div>

        {learners.length === 0 ? (
          <div className="p-4 sm:p-5 text-sm text-slate-500">No Pokémon in {bundle.meta.name} learn this move.</div>
        ) : filteredLearners.length === 0 ? (
          <div className="p-4 sm:p-5 text-center text-sm text-slate-500">No learners match your filter criteria.</div>
        ) : (
          <>
            <div className="divide-y divide-slate-100 sm:hidden">
              {filteredLearners.map(({ learn, pokemon }) => {
                const runInfo = caughtMap.get(learn.pokemonSlug);
                const rowBg = runInfo
                  ? runInfo.status === "dead"
                    ? "bg-rose-50/40"
                    : "bg-indigo-50/50"
                  : "";
                return (
                  <button
                    key={`mobile-${learn.pokemonSlug}`}
                    type="button"
                    onClick={() => onOpenTab("pokemon", learn.pokemonSlug, pokemon.display_name)}
                    className={`flex w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition active:bg-slate-50 cursor-pointer ${rowBg}`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={32} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-slate-900">{pokemon.display_name}</span>
                          {runInfo && <RunCatchBadge info={runInfo} />}
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {pokemon.types.map((typeSlug) => (
                            <TypeBadge key={typeSlug} type={typeSlug} size="xs" />
                          ))}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 text-right text-xs font-medium text-slate-600 tabular-nums">
                      {formatLearnMethods(learn)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                    <th className="px-5 py-2.5">Pokémon</th>
                    <th className="px-4 py-2.5">Types</th>
                    <th className="px-5 py-2.5 text-right">Learn Method</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLearners.map(({ learn, pokemon }) => {
                    const runInfo = caughtMap.get(learn.pokemonSlug);
                    const rowBg = runInfo
                      ? runInfo.status === "dead"
                        ? "bg-rose-50/35 hover:bg-rose-50/60"
                        : "bg-indigo-50/45 hover:bg-indigo-50/75"
                      : "hover:bg-slate-50/80";
                    return (
                      <tr key={learn.pokemonSlug} className={`transition ${rowBg}`}>
                        <td className={isCompact ? "px-5 py-2" : "px-5 py-2.5"}>
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => onOpenTab("pokemon", learn.pokemonSlug, pokemon.display_name)}
                              className="flex cursor-pointer items-center gap-2.5 text-left font-semibold text-slate-900 transition hover:text-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                            >
                              <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={32} />
                              <span>{pokemon.display_name}</span>
                            </button>
                            {runInfo && <RunCatchBadge info={runInfo} />}
                          </div>
                        </td>
                        <td className={isCompact ? "px-4 py-2" : "px-4 py-2.5"}>
                          <div className="flex flex-wrap gap-1">
                            {pokemon.types.map((typeSlug) => (
                              <TypeBadge
                                key={typeSlug}
                                type={typeSlug}
                                size="xs"
                                onClick={() =>
                                  onOpenTab("type", typeSlug, bundle.types[typeSlug]?.name ?? titleCaseSlug(typeSlug))
                                }
                              />
                            ))}
                          </div>
                        </td>
                        <td className={`${isCompact ? "px-5 py-2" : "px-5 py-2.5"} text-right text-xs font-medium text-slate-600 tabular-nums`}>
                          {formatLearnMethods(learn)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

/**
 * Type chart and Pokémon roster reference view for a single elemental type.
 */
export function TypeView({ bundle, dexIndex, slug, onOpenTab }: ReferenceViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const typeEntry = bundle.types[slug];
  if (!typeEntry) return <NotFoundCard entityLabel="Type" slug={slug} gameName={bundle.meta.name} />;

  const defensive = getDefensiveMatchups(bundle, [slug]);
  const filterDef = (mult: number) =>
    Object.entries(defensive)
      .filter(([, value]) => value === mult)
      .map(([attackType]) => attackType);

  const sections = [
    {
      title: "Offensive",
      icon: <Swords className="h-4 w-4 text-slate-500" />,
      rows: [
        { label: "2× Super effective", badgeClass: MATCHUP_BADGES.emerald, types: typeEntry.damage_relations.double_damage_to },
        { label: "0.5× Not very effective", badgeClass: MATCHUP_BADGES.amber, types: typeEntry.damage_relations.half_damage_to },
        { label: "0× No effect", badgeClass: MATCHUP_BADGES.slate, types: typeEntry.damage_relations.no_damage_to },
      ],
    },
    {
      title: "Defensive",
      icon: <Shield className="h-4 w-4 text-slate-500" />,
      rows: [
        { label: "2× Weak to", badgeClass: MATCHUP_BADGES.rose, types: filterDef(2) },
        { label: "0.5× Resists", badgeClass: MATCHUP_BADGES.emerald, types: filterDef(0.5) },
        { label: "0× Immune to", badgeClass: MATCHUP_BADGES.slate, types: filterDef(0) },
      ],
    },
  ];

  return (
    <div className={`mx-auto max-w-5xl ${isCompact ? "space-y-3" : "space-y-5"}`}>
      <ReferenceHeader
        icon={<Tag className="h-3.5 w-3.5 text-indigo-500" />}
        label="Type"
        title={typeEntry.name}
        isCompact={isCompact}
        badges={<TypeBadge type={slug} />}
      >
        <p className="mt-2 text-xs text-slate-500">
          Matchups shown are for Generation {bundle.meta.generation} ({bundle.meta.name})
        </p>
      </ReferenceHeader>

      <div className={`grid grid-cols-1 md:grid-cols-2 ${isCompact ? "gap-3" : "gap-4"}`}>
        {sections.map((section) => (
          <section key={section.title} className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "space-y-3 p-3.5 sm:p-4" : "space-y-4 p-5"}`}>
            <div className="flex items-center gap-2">
              {section.icon}
              <h2 className="text-sm font-semibold tracking-wider text-slate-600 uppercase">{section.title}</h2>
            </div>
            {section.rows.map((row) => (
              <MatchupRow key={row.label} {...row} bundle={bundle} onOpenTab={onOpenTab} />
            ))}
          </section>
        ))}
      </div>

      <PokemonGridSection
        title={`${typeEntry.name}-type Pokémon`}
        emptyMessage={`No ${typeEntry.name}-type Pokémon found in ${bundle.meta.name}.`}
        pokemonSlugs={dexIndex.pokemonByType[slug] ?? []}
        bundle={bundle}
        filterKey={`type:${slug}`}
        onOpenTab={onOpenTab}
      />
    </div>
  );
}

/**
 * Held/bag item reference view listing item effect, evolutions using it, and trainers holding it.
 */
export function ItemView({ bundle, dexIndex, slug, onOpenTab }: ReferenceViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const { activeRun } = useRunStore();
  const item = bundle.items[slug];

  const itemEvolutions = useMemo(() => {
    if (!item) return [];
    const defaultFormBySpecies = new Map<string, string>();
    for (const [pSlug, entry] of Object.entries(bundle.pokemon)) {
      if (!defaultFormBySpecies.has(entry.species_slug) || entry.is_default_form) {
        defaultFormBySpecies.set(entry.species_slug, pSlug);
      }
    }

    const targetItemNorm = normalizeAlnum(item.name);
    const seenPairs = new Set<string>();
    const results: Array<{
      fromSlug: string;
      fromPokemon: PokemonEntry;
      toSlug: string;
      toPokemon: PokemonEntry;
      detail: string;
    }> = [];

    for (const [fromSlug, fromPokemon] of Object.entries(bundle.pokemon)) {
      for (const step of fromPokemon.evolutions) {
        const badge = parseEvolutionCondition(bundle, step);
        const matchesItem =
          badge.itemSlug === slug ||
          (badge.itemName !== null && normalizeAlnum(badge.itemName) === targetItemNorm);
        if (!matchesItem) continue;

        const toSlug =
          step.to_species in bundle.pokemon
            ? step.to_species
            : defaultFormBySpecies.get(step.to_species);
        if (!toSlug || !(toSlug in bundle.pokemon)) continue;

        const pairKey = `${fromSlug}->${toSlug}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        results.push({
          fromSlug,
          fromPokemon,
          toSlug,
          toPokemon: bundle.pokemon[toSlug],
          detail: badge.sublabel ?? (step.trigger === "use-item" ? "Use item" : titleCaseSlug(step.trigger)),
        });
      }
    }

    return results.sort((a, b) => comparePokemonEntries(a.fromPokemon, b.fromPokemon));
  }, [bundle, item, slug]);

  if (!item) return <NotFoundCard entityLabel="Item" slug={slug} gameName={bundle.meta.name} />;

  const rawTrainerIds = (dexIndex.trainersByHeldItem[slug] ?? []).filter((id) => Boolean(bundle.trainers[id]));
  const trainerIds =
    activeRun && activeRun.gameId === bundle.meta.id
      ? filterTrainersForStarter(bundle, dexIndex, activeRun, rawTrainerIds)
      : rawTrainerIds;

  return (
    <div className={`mx-auto max-w-5xl ${isCompact ? "space-y-3" : "space-y-5"}`}>
      <ReferenceHeader
        icon={<Backpack className="h-3.5 w-3.5 text-indigo-500" />}
        label="Item"
        title={item.name}
        isCompact={isCompact}
        badges={
          item.category ? (
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
              {titleCaseSlug(item.category)}
            </span>
          ) : undefined
        }
      >
        <p className={`border-t border-slate-100 text-sm leading-relaxed text-slate-700 ${isCompact ? "mt-3 pt-2.5" : "mt-4 pt-3"}`}>
          {item.short_effect || "No effect description available."}
        </p>
      </ReferenceHeader>

      {itemEvolutions.length > 0 && (
        <section className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3 sm:p-4" : "p-4 sm:p-5"}`}>
          <h2 className="mb-3 text-sm font-semibold tracking-wider text-slate-500 uppercase">
            Pokémon that evolve with {item.name} ({itemEvolutions.length})
          </h2>
          <div className={`grid grid-cols-1 sm:grid-cols-2 ${isCompact ? "gap-2" : "gap-2.5"}`}>
            {itemEvolutions.map(({ fromSlug, fromPokemon, toSlug, toPokemon, detail }) => (
              <div
                key={`${fromSlug}-${toSlug}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2"
              >
                <button
                  type="button"
                  onClick={() => onOpenTab("pokemon", fromSlug, fromPokemon.display_name)}
                  className="flex min-w-0 cursor-pointer items-center gap-2 text-left transition hover:text-indigo-700"
                >
                  <PokemonSprite meta={bundle.meta} pokemon={fromPokemon} size={36} />
                  <span className="truncate text-xs font-semibold text-slate-900">{fromPokemon.display_name}</span>
                </button>
                <div className="flex shrink-0 flex-col items-center px-1 text-slate-400">
                  <ArrowRight className="h-3.5 w-3.5 text-indigo-500" aria-hidden="true" />
                  <span className="text-[10px] font-medium text-slate-500">{detail}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenTab("pokemon", toSlug, toPokemon.display_name)}
                  className="flex min-w-0 cursor-pointer items-center gap-2 text-right transition hover:text-indigo-700"
                >
                  <span className="truncate text-xs font-semibold text-indigo-700">{toPokemon.display_name}</span>
                  <PokemonSprite meta={bundle.meta} pokemon={toPokemon} size={36} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className={`rounded-xl border border-slate-200 bg-white shadow-xs ${isCompact ? "p-3 sm:p-4" : "p-4 sm:p-5"}`}>
        <h2 className="mb-3 text-sm font-semibold tracking-wider text-slate-500 uppercase">
          Trainers holding {item.name} ({trainerIds.length})
        </h2>

        {trainerIds.length === 0 ? (
          <p className="text-sm text-slate-500">No trainers in {bundle.meta.name} hold this item.</p>
        ) : (
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {trainerIds.map((trainerId) => {
              const trainer = bundle.trainers[trainerId];
              const displayName = formatTrainerDisplayName(trainer);
              const location = trainer.location_id ? bundle.locations[trainer.location_id] : undefined;
              const holders = trainer.party
                .filter((mon) => mon.held_item === slug)
                .map((mon) => `${bundle.pokemon[mon.pokemon_id]?.display_name ?? titleCaseSlug(mon.pokemon_id)} (Lv. ${mon.level})`);

              return (
                <button
                  key={trainerId}
                  type="button"
                  onClick={() => onOpenTab("trainer", trainerId, displayName)}
                  className={`flex w-full cursor-pointer flex-col gap-1 px-4 text-left transition hover:bg-indigo-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 sm:flex-row sm:items-center sm:justify-between ${isCompact ? "py-2" : "py-3"}`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{displayName}</span>
                      {trainer.trainer_class && (
                        <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          {trainer.trainer_class}
                        </span>
                      )}
                      {trainer.is_boss && trainer.level_cap !== null && (
                        <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 tabular-nums">
                          Cap {trainer.level_cap}
                        </span>
                      )}
                    </div>
                    {holders.length > 0 && <p className="mt-0.5 text-xs text-slate-500">Held by: {holders.join(", ")}</p>}
                  </div>
                  {location && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-slate-500">
                      <MapPin className="h-3.5 w-3.5 text-slate-400" />
                      {location.name}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * Ability reference view showing effect text and every Pokémon with the ability.
 */
export function AbilityView({ bundle, dexIndex, slug, onOpenTab }: ReferenceViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const ability = bundle.abilities[slug];
  if (!ability) return <NotFoundCard entityLabel="Ability" slug={slug} gameName={bundle.meta.name} />;

  return (
    <div className={`mx-auto max-w-5xl ${isCompact ? "space-y-3" : "space-y-5"}`}>
      <ReferenceHeader
        icon={<Compass className="h-3.5 w-3.5 text-indigo-500" />}
        label="Ability"
        title={ability.name}
        isCompact={isCompact}
      >
        <p className={`border-t border-slate-100 text-sm leading-relaxed text-slate-700 ${isCompact ? "mt-3 pt-2.5" : "mt-4 pt-3"}`}>
          {ability.short_effect || "No effect description available."}
        </p>
      </ReferenceHeader>

      <PokemonGridSection
        title={`Pokémon with ${ability.name}`}
        emptyMessage={`No Pokémon in ${bundle.meta.name} have this ability.`}
        pokemonSlugs={dexIndex.pokemonByAbility[slug] ?? []}
        bundle={bundle}
        filterKey={`ability:${slug}`}
        onOpenTab={onOpenTab}
      />
    </div>
  );
}
