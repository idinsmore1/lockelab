import { memo, useMemo, useState, type ReactElement } from "react";
import {
  Award,
  Backpack,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Pencil,
  Skull,
  Sparkles,
  Star,
  Swords,
  Trophy,
} from "lucide-react";
import { PokemonBoxIcon, PokemonSprite } from "../components/PokemonSprite";
import { TypeBadge } from "../components/TypeBadge";
import {
  formatTrainerDisplayName,
  getBadgesEarned,
  getDisplayedBossEntries,
  getLocationDisplayName,
  type DerivedDexIndex,
} from "../data/dex";
import { titleCaseSlug } from "../data/format";
import {
  buildDefaultHallOfFameTeam,
  DEFAULT_WINNING_RUN_EXPORT_OPTIONS,
  serializeWinningRunExport,
  type WinningRunExportOptions,
} from "../data/winningRunExport";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle } from "../types/bundle";
import { KNOWN_RULES, type RunState, type TabKind } from "../types/run";

export interface HallOfFameViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onEditHallOfFame: () => void;
  onEditBossTeam: (trainerId: string) => void;
  onExportWinningRun: (options: WinningRunExportOptions) => void;
}

const FOCUS_RING = "focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatRunDuration(startedAt: string, completedAt: string): string | null {
  const start = new Date(startedAt).getTime();
  const end = new Date(completedAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  const diffHours = Math.round((end - start) / (1000 * 60 * 60));
  if (diffHours < 1) return "Cleared in < 1 hour";
  if (diffHours < 24) return `Cleared in ${diffHours}h`;
  const diffDays = Math.max(1, Math.round(diffHours / 24));
  return `Cleared in ${diffDays} ${diffDays === 1 ? "day" : "days"}`;
}

function HallOfFameViewImpl({
  bundle,
  dexIndex,
  run,
  onOpenTab,
  onEditHallOfFame,
  onEditBossTeam,
  onExportWinningRun,
}: HallOfFameViewProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const [exportOptions, setExportOptions] = useState<WinningRunExportOptions>(
    DEFAULT_WINNING_RUN_EXPORT_OPTIONS,
  );
  const [showJsonPreview, setShowJsonPreview] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  const hof = run.hallOfFame;
  const team = useMemo(
    () => (hof?.team.length ? hof.team : buildDefaultHallOfFameTeam(run)),
    [hof?.team, run],
  );

  const { badgesEarned, totalBadges, caughtCount, totalDeaths, survivorsCount, fallenList } =
    useMemo(() => {
      let caught = 0;
      const fallen: Array<{
        locationId: string;
        pokemonSlug: string;
        nickname: string;
        level: number | null;
        locationName: string;
        note: string;
        fellInGauntlet: boolean;
      }> = [];
      const seenDead = new Set<string>();

      for (const [locationId, rec] of Object.entries(run.encounters)) {
        if (rec.outcome !== "caught" || !rec.pokemonSlug) continue;
        caught += 1;
        if (rec.status === "dead") {
          seenDead.add(locationId);
          fallen.push({
            locationId,
            pokemonSlug: rec.pokemonSlug,
            nickname: rec.nickname.trim(),
            level: rec.level,
            locationName: getLocationDisplayName(bundle, run, locationId),
            note: rec.deathNote.trim(),
            fellInGauntlet: team.some(
              (m) => m.locationId === locationId && !m.survivedGauntlet,
            ),
          });
        }
      }

      for (const member of team) {
        if (!member.survivedGauntlet && !seenDead.has(member.locationId)) {
          fallen.push({
            locationId: member.locationId,
            pokemonSlug: member.pokemonSlug,
            nickname: member.nickname.trim(),
            level: member.level,
            locationName: getLocationDisplayName(bundle, run, member.locationId),
            note: "Fell during the final gauntlet",
            fellInGauntlet: true,
          });
        }
      }

      return {
        badgesEarned: getBadgesEarned(dexIndex, run.beatenTrainers),
        totalBadges: dexIndex.gymLeaders.length || 8,
        caughtCount: caught,
        totalDeaths: fallen.length,
        survivorsCount: team.filter((m) => m.survivedGauntlet).length,
        fallenList: fallen,
      };
    }, [bundle, dexIndex, run, team]);

  const bossProgression = useMemo(() => {
    const displayed = getDisplayedBossEntries(bundle, dexIndex, run, {
      showLeague: true,
      showStoryBattles: true,
    });
    return displayed
      .filter(({ id }) => Boolean(run.beatenTrainers[id]?.beaten))
      .map(({ id, trainer }) => ({
        id,
        trainer,
        progress: run.beatenTrainers[id]!,
        title: formatTrainerDisplayName(trainer),
      }));
  }, [bundle, dexIndex, run]);

  const serializedJson = useMemo(() => {
    if (!showJsonPreview) return "";
    return serializeWinningRunExport(bundle, dexIndex, run, exportOptions);
  }, [bundle, dexIndex, exportOptions, run, showJsonPreview]);

  const durationText = hof?.completedAt
    ? formatRunDuration(run.createdAt, hof.completedAt)
    : null;

  const handleCopyJson = (): void => {
    const json = serializeWinningRunExport(bundle, dexIndex, run, exportOptions);
    navigator.clipboard?.writeText(json);
    setCopiedJson(true);
    window.setTimeout(() => setCopiedJson(false), 1800);
  };

  return (
    <div className={`mx-auto w-full max-w-6xl ${isCompact ? "space-y-4" : "space-y-6"}`}>
      {/* Hero Banner */}
      <section className="overflow-hidden rounded-2xl border border-amber-200/90 bg-white shadow-xs">
        <div className="bg-gradient-to-r from-amber-50 via-indigo-50/40 to-emerald-50/40 px-5 py-5 sm:px-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-amber-300/80 bg-amber-100 text-amber-600 shadow-2xs">
                <Trophy className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold tracking-wider text-amber-700 uppercase">
                  <span>Champion Record</span>
                  {hof?.completedAt && (
                    <>
                      <span className="text-slate-400">·</span>
                      <span className="font-semibold text-slate-600 normal-case">
                        {formatShortDate(hof.completedAt)}
                      </span>
                    </>
                  )}
                </div>
                <h1 className="mt-0.5 text-xl font-extrabold tracking-tight text-slate-900">
                  {run.name} — {bundle.meta.name}
                </h1>
                <p className="mt-1 text-xs text-slate-600">
                  {[
                    durationText,
                    `${badgesEarned}/${totalBadges} badges`,
                    `${totalDeaths} ${totalDeaths === 1 ? "death" : "deaths"}`,
                    `${survivorsCount}/${team.length} gauntlet survivors`,
                    `${caughtCount} caught`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {run.rules.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {run.rules.map((ruleSlug) => (
                      <span
                        key={ruleSlug}
                        className="rounded-md border border-slate-200 bg-white/85 px-2 py-0.5 text-[11px] font-medium text-slate-600"
                      >
                        {KNOWN_RULES[ruleSlug]?.label ?? titleCaseSlug(ruleSlug)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onEditHallOfFame}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 ${FOCUS_RING}`}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Edit Hall of Fame</span>
              </button>
              <button
                type="button"
                onClick={() => onExportWinningRun(exportOptions)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 ${FOCUS_RING}`}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export Winning Run (.json)</span>
              </button>
            </div>
          </div>

          {hof?.notes?.trim() && (
            <p className="mt-4 rounded-xl border border-amber-200/70 bg-white/80 px-3.5 py-2.5 text-xs text-slate-700 italic">
              &ldquo;{hof.notes.trim()}&rdquo;
            </p>
          )}
        </div>
      </section>

      {/* Champion Squad Showcase */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-amber-600" aria-hidden="true" />
            <h2 className="text-sm font-bold text-slate-900">
              Champion Squad ({team.length})
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Click any Pokémon, move, ability, or item to inspect
          </span>
        </div>

        {team.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-white px-6 py-8 text-center">
            <p className="text-sm font-medium text-slate-700">No Champion squad recorded yet.</p>
            <button
              type="button"
              onClick={onEditHallOfFame}
              className={`mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 ${FOCUS_RING}`}
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Select Winning Team</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {team.map((member) => {
              const encounter = run.encounters[member.locationId];
              const pokemon = bundle.pokemon[member.pokemonSlug];
              const speciesName = pokemon?.display_name ?? titleCaseSlug(member.pokemonSlug);
              const nickname = member.nickname.trim();
              const level = member.level ?? encounter?.level ?? null;
              const abilitySlug = member.ability ?? encounter?.ability ?? null;
              const natureSlug = member.nature ?? encounter?.nature ?? null;
              const heldItemSlug = member.heldItem ?? encounter?.heldItem ?? null;
              const moves = (member.moves?.length ? member.moves : (encounter?.moves ?? [])).slice(
                0,
                4,
              );
              const abilityName = abilitySlug
                ? (bundle.abilities[abilitySlug]?.name ?? titleCaseSlug(abilitySlug))
                : null;
              const natureName = natureSlug
                ? (bundle.natures[natureSlug]?.name ?? titleCaseSlug(natureSlug))
                : null;
              const heldItemName = heldItemSlug
                ? (bundle.items[heldItemSlug]?.name ?? titleCaseSlug(heldItemSlug))
                : null;
              const metLocation = getLocationDisplayName(bundle, run, member.locationId);

              return (
                <article
                  key={member.locationId}
                  className={`flex flex-col justify-between gap-3 rounded-xl border bg-white p-4 shadow-xs ${
                    member.survivedGauntlet ? "border-slate-200" : "border-rose-200 bg-rose-50/20"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start gap-3">
                      {pokemon ? (
                        <button
                          type="button"
                          onClick={() => onOpenTab("pokemon", member.pokemonSlug, speciesName)}
                          aria-label={`Open ${speciesName}`}
                          className={`shrink-0 cursor-pointer rounded-lg border border-slate-200/80 bg-slate-50 p-1 transition hover:border-indigo-300 hover:bg-indigo-50/40 ${FOCUS_RING}`}
                        >
                          <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={52} />
                        </button>
                      ) : (
                        <div className="flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-xs font-bold text-slate-500">
                          {speciesName.slice(0, 2).toUpperCase()}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenTab("pokemon", member.pokemonSlug, speciesName)}
                            className={`truncate text-left text-sm font-bold text-slate-900 transition hover:text-indigo-600 cursor-pointer ${FOCUS_RING}`}
                          >
                            {nickname || speciesName}
                          </button>
                          {level !== null && (
                            <span className="shrink-0 rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums">
                              Lv.{level}
                            </span>
                          )}
                        </div>
                        {nickname && (
                          <div className="truncate text-xs text-slate-500">{speciesName}</div>
                        )}
                        {pokemon && pokemon.types.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {pokemon.types.map((t) => (
                              <TypeBadge
                                key={t}
                                type={t}
                                size="xs"
                                onClick={() =>
                                  onOpenTab("type", t, bundle.types[t]?.name ?? titleCaseSlug(t))
                                }
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {(abilityName || heldItemName || natureName) && (
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        {abilitySlug && abilityName && (
                          <button
                            type="button"
                            onClick={() => onOpenTab("ability", abilitySlug, abilityName)}
                            className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700 transition hover:border-indigo-300 hover:text-indigo-700 ${FOCUS_RING}`}
                          >
                            <Sparkles className="h-3 w-3 text-slate-400" />
                            <span>{abilityName}</span>
                          </button>
                        )}
                        {heldItemSlug && heldItemName && (
                          <button
                            type="button"
                            onClick={() => onOpenTab("item", heldItemSlug, heldItemName)}
                            className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-amber-200/80 bg-amber-50/70 px-2 py-0.5 font-medium text-amber-900 transition hover:border-amber-300 ${FOCUS_RING}`}
                          >
                            <Backpack className="h-3 w-3 text-amber-600" />
                            <span>{heldItemName}</span>
                          </button>
                        )}
                        {natureName && (
                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-600">
                            {natureName}
                          </span>
                        )}
                      </div>
                    )}

                    {moves.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                          <Swords className="h-3 w-3" />
                          <span>Moves</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {moves.map((moveSlug, idx) => {
                            const moveName = bundle.moves[moveSlug]?.name ?? titleCaseSlug(moveSlug);
                            return (
                              <button
                                key={`${moveSlug}-${idx}`}
                                type="button"
                                onClick={() => onOpenTab("move", moveSlug, moveName)}
                                className={`cursor-pointer truncate rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1 text-left text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700 ${FOCUS_RING}`}
                              >
                                {moveName}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px]">
                    <span className="truncate text-slate-500">Met: {metLocation}</span>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 font-semibold ${
                        member.survivedGauntlet ? "text-emerald-700" : "text-rose-600"
                      }`}
                    >
                      {!member.survivedGauntlet && <Skull className="h-3 w-3" aria-hidden="true" />}
                      <span>
                        {member.survivedGauntlet ? "Hall of Fame Survivor" : "Fell in Final Gauntlet"}
                      </span>
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Boss Progression & In Memoriam */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Boss Progression & Teams Used */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-2">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
                Boss Progression &amp; Teams Used ({bossProgression.length})
              </h2>
              <p className="text-[11px] text-slate-500">
                Teams logged via the Boss Victory Popup — click Edit on any boss to update.
              </p>
            </div>
          </div>

          {bossProgression.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">
              No defeated bosses recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {bossProgression.map(({ id, trainer, progress, title }) => {
                const loggedTeam = (progress.teamLocationIds ?? [])
                  .map((locId) => ({
                    locId,
                    rec: run.encounters[locId],
                  }))
                  .filter(
                    (entry): entry is { locId: string; rec: NonNullable<typeof entry.rec> } =>
                      Boolean(entry.rec?.pokemonSlug),
                  );
                const capLevel =
                  trainer.level_cap ??
                  (trainer.party.length > 0
                    ? Math.max(...trainer.party.map((m) => m.level))
                    : null);

                return (
                  <div
                    key={id}
                    className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenTab("trainer", id, title)}
                          className={`cursor-pointer truncate text-xs font-bold text-slate-900 hover:text-indigo-600 ${FOCUS_RING}`}
                        >
                          {title}
                        </button>
                        {capLevel !== null && (
                          <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                            Lv.{capLevel}
                          </span>
                        )}
                      </div>
                      {progress.notes?.trim() && (
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {progress.notes.trim()}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {loggedTeam.length > 0 ? (
                        loggedTeam.map(({ locId, rec }) => {
                          const mon = bundle.pokemon[rec.pokemonSlug!];
                          const isMvp = progress.mvpLocationId === locId;
                          const label =
                            rec.nickname.trim() ||
                            mon?.display_name ||
                            titleCaseSlug(rec.pokemonSlug!);
                          return (
                            <span
                              key={locId}
                              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                                isMvp
                                  ? "border-amber-300 bg-amber-50 text-amber-900"
                                  : "border-slate-200 bg-slate-50 text-slate-700"
                              }`}
                            >
                              {mon && <PokemonBoxIcon pokemon={mon} />}
                              <span>{label}</span>
                              {isMvp && (
                                <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-500" />
                              )}
                            </span>
                          );
                        })
                      ) : (
                        <span className="text-[11px] text-slate-400">No team logged</span>
                      )}
                      <button
                        type="button"
                        onClick={() => onEditBossTeam(id)}
                        className={`cursor-pointer rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:border-indigo-300 hover:text-indigo-700 ${FOCUS_RING}`}
                      >
                        {loggedTeam.length > 0 ? "Edit" : "Log team"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Fallen Heroes Memorial */}
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-rose-700 uppercase">
              <Skull className="h-3.5 w-3.5" aria-hidden="true" />
              <span>In Memoriam ({fallenList.length})</span>
            </h2>
            <span className="text-[11px] text-slate-400">Graveyard</span>
          </div>

          {fallenList.length === 0 ? (
            <p className="py-6 text-center text-xs font-medium text-emerald-700">
              Deathless run! Every caught Pokémon survived.
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {fallenList.map((entry) => {
                const mon = bundle.pokemon[entry.pokemonSlug];
                const speciesName = mon?.display_name ?? titleCaseSlug(entry.pokemonSlug);
                return (
                  <div
                    key={entry.locationId}
                    className={`rounded-lg border p-2.5 text-xs ${
                      entry.fellInGauntlet
                        ? "border-amber-300/80 bg-amber-50/40"
                        : "border-slate-200 bg-slate-50/60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-900">
                        {mon && <PokemonBoxIcon pokemon={mon} />}
                        <span className="truncate">
                          {entry.nickname ? `${entry.nickname} (${speciesName})` : speciesName}
                        </span>
                      </div>
                      {entry.fellInGauntlet ? (
                        <span className="shrink-0 text-[10px] font-bold text-amber-700 uppercase">
                          Fell in E4
                        </span>
                      ) : entry.level !== null ? (
                        <span className="shrink-0 text-[11px] text-slate-500 tabular-nums">
                          Lv.{entry.level}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      {entry.note || `Met at ${entry.locationName}`}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Stats-Ready Export Panel */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Code2 className="h-4 w-4 text-indigo-600" aria-hidden="true" />
              <h2 className="text-sm font-bold text-slate-900">
                Export Winning Run for Statistics App
              </h2>
              <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700">
                lockelab-winning-run/v1
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Exports canonical game, rule, Pokémon, move, item, and boss slugs ready for future win-rate and team analytics.
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-2 pt-2 text-xs text-slate-700">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={exportOptions.includeBuilds}
                  onChange={(e) =>
                    setExportOptions((prev) => ({ ...prev, includeBuilds: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 rounded accent-indigo-600"
                />
                <span>Full builds</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={exportOptions.includeBosses}
                  onChange={(e) =>
                    setExportOptions((prev) => ({ ...prev, includeBosses: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 rounded accent-indigo-600"
                />
                <span>Boss-by-boss teams</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={exportOptions.includeDeaths}
                  onChange={(e) =>
                    setExportOptions((prev) => ({ ...prev, includeDeaths: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 rounded accent-indigo-600"
                />
                <span>Graveyard log</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={exportOptions.stripNicknames}
                  onChange={(e) =>
                    setExportOptions((prev) => ({ ...prev, stripNicknames: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 rounded accent-indigo-600"
                />
                <span>Strip nicknames</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowJsonPreview((prev) => !prev)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 ${FOCUS_RING}`}
            >
              {showJsonPreview ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>{showJsonPreview ? "Hide JSON" : "Inspect JSON"}</span>
            </button>
            <button
              type="button"
              onClick={handleCopyJson}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 ${FOCUS_RING}`}
            >
              {copiedJson ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy JSON</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => onExportWinningRun(exportOptions)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 ${FOCUS_RING}`}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download .json</span>
            </button>
          </div>
        </div>

        {showJsonPreview && (
          <pre className="mt-4 max-h-96 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-3.5 font-mono text-[11px] leading-relaxed text-slate-700">
            {serializedJson}
          </pre>
        )}
      </section>
    </div>
  );
}

export const HallOfFameView = memo(HallOfFameViewImpl);
