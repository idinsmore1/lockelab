import { memo, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  Award,
  Backpack,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Flag,
  Pencil,
  Plus,
  RotateCcw,
  Skull,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
} from "lucide-react";
import { PokemonBoxIcon, PokemonSprite } from "../components/PokemonSprite";
import { TypeBadge } from "../components/TypeBadge";
import { WinningTeamStrip } from "../components/WinningTeamStrip";
import { Card, FOCUS_RING, HoverTooltip, NatureIcon, StatusPill, formatMoveTooltip } from "../components/ui";
import {
  formatTrainerDisplayName,
  getBadgesEarned,
  getTotalBadges,
  getDisplayedBossEntries,
  getLocationDisplayName,
  summarizeRunCounts,
  type DerivedDexIndex,
} from "../data/dex";
import { formatByteSize, formatPlaytime, titleCaseSlug } from "../data/format";
import {
  buildDefaultEndedRunTeam,
  buildDefaultHallOfFameTeam,
  DEFAULT_RUN_SUMMARY_EXPORT_OPTIONS,
  serializeRunExport,
  type RunSummaryExportOptions,
} from "../data/winningRunExport";
import { useIsCompact } from "../state/settingsStore";
import { removeBackup, type BackupInfo } from "../sync/backup";
import { inspectBackup, transfer } from "../sync/backupSession";
import { useCloud } from "../sync/context";
import { backupsEnabled, cancelBackup } from "../sync/pendingBackup";
import type { GameBundle } from "../types/bundle";
import { formatRuleToken } from "../data/rulesets";
import { getRunAttemptNumber, type RunState, type TabKind } from "../types/run";

export interface HallOfFameViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onEditHallOfFame: () => void;
  onEditEndedRun?: () => void;
  onResumeRun?: () => void;
  onStartNextAttempt?: () => void;
  onEditBossTeam: (trainerId: string) => void;
  onExportWinningRun: (options: RunSummaryExportOptions) => void;
}

interface NormalizedSummaryMember {
  locationId: string;
  pokemonSlug: string;
  nickname: string;
  level: number | null;
  survivedFinalBattle: boolean;
  ability?: string | null;
  nature?: string | null;
  heldItem?: string | null;
  moves?: string[];
}

const BTN_OUTLINE = `ce-btn-secondary cursor-pointer px-3 py-2 font-semibold ${FOCUS_RING}`;
const BTN_PRIMARY = `ce-btn-primary cursor-pointer px-3.5 py-2 ${FOCUS_RING}`;
const nameOf = (rec: Record<string, { name: string }>, slug: string | null | undefined): string | null =>
  slug ? (rec[slug]?.name ?? titleCaseSlug(slug)) : null;

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatRunDuration(startedAt: string, endedAt: string, verb: string): string | null {
  const start = new Date(startedAt).getTime();
  const end = new Date(endedAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  const h = Math.round((end - start) / 3_600_000);
  if (h < 1) return `${verb} in < 1 hour`;
  if (h < 24) return `${verb} in ${h}h`;
  const d = Math.max(1, Math.round(h / 24));
  return `${verb} in ${d} ${d === 1 ? "day" : "days"}`;
}

function formatPlaytimeLabel(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  return `${formatPlaytime(seconds, "hm")} playtime`;
}

const RunSummaryExportCard = memo(function RunSummaryExportCard({
  run,
  exportOptions,
  onChangeExportOptions,
  onExportWinningRun,
}: {
  run: RunState;
  exportOptions: RunSummaryExportOptions;
  onChangeExportOptions: (updater: (prev: RunSummaryExportOptions) => RunSummaryExportOptions) => void;
  onExportWinningRun: (options: RunSummaryExportOptions) => void;
}): ReactElement {
  const [showJsonPreview, setShowJsonPreview] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  const serializedJson = useMemo(
    () => (showJsonPreview ? serializeRunExport(run, exportOptions) : ""),
    [exportOptions, run, showJsonPreview],
  );

  const handleCopyJson = async (): Promise<void> => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(serializeRunExport(run, exportOptions));
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
    window.setTimeout(() => setCopyState("idle"), 2000);
  };

  return (
    <Card>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Code2 className="h-4 w-4 text-indigo-600 lab:text-[var(--ce-accent-text)]" aria-hidden="true" />
            <h2 className="text-sm font-bold text-slate-900 lab:text-[var(--ce-text)]">Export Run Backup &amp; Archive (.json)</h2>
            <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 lab:border lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)]">
              lockelab-runs-v1
            </span>
          </div>
          <p className="text-xs text-slate-500 lab:text-[var(--ce-text-muted)]">
            Exports your complete run—encounters, builds, bosses, deaths, and Hall of Fame / end-of-run details—in LockeLab&apos;s standard restorable JSON format.
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-2 pt-2 text-xs text-slate-700 lab:text-[var(--ce-text)]">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={exportOptions.stripNicknames}
                onChange={(e) => onChangeExportOptions((prev) => ({ ...prev, stripNicknames: e.target.checked }))}
                className="h-3.5 w-3.5 rounded accent-indigo-600 lab:accent-[var(--ce-accent)]"
              />
              <span>Strip nicknames</span>
            </label>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button type="button" onClick={() => setShowJsonPreview((p) => !p)} className={BTN_OUTLINE}>
            {showJsonPreview ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <span>{showJsonPreview ? "Hide JSON" : "Inspect JSON"}</span>
          </button>
          <button type="button" onClick={() => void handleCopyJson()} className={BTN_OUTLINE}>
            {copyState === "copied" ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                <span>Copied</span>
              </>
            ) : copyState === "failed" ? (
              <span className="text-rose-600">Copy failed</span>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy JSON</span>
              </>
            )}
          </button>
          <button type="button" onClick={() => onExportWinningRun(exportOptions)} className={BTN_PRIMARY}>
            <Download className="h-3.5 w-3.5" />
            <span>Download .json</span>
          </button>
        </div>
      </div>
      {showJsonPreview && (
        <pre className="ce-well mt-4 max-h-96 overflow-auto rounded-xl p-3.5 font-mono text-[11px] leading-relaxed text-slate-700 lab:text-[var(--ce-text)]">
          {serializedJson}
        </pre>
      )}
    </Card>
  );
});

function SummaryMemberCard({
  member,
  bundle,
  run,
  isChampion,
  onOpenTab,
}: {
  member: NormalizedSummaryMember;
  bundle: GameBundle;
  run: RunState;
  isChampion: boolean;
  onOpenTab: HallOfFameViewProps["onOpenTab"];
}): ReactElement {
  const enc = run.encounters[member.locationId];
  const pokemon = bundle.pokemon[member.pokemonSlug];
  const speciesName = pokemon?.display_name ?? titleCaseSlug(member.pokemonSlug);
  const nickname = member.nickname.trim();
  const level = member.level ?? enc?.level ?? null;
  const abilitySlug = member.ability ?? enc?.ability ?? null;
  const heldItemSlug = member.heldItem ?? enc?.heldItem ?? null;
  const abilityName = nameOf(bundle.abilities, abilitySlug);
  const heldItemName = nameOf(bundle.items, heldItemSlug);
  const natureName = nameOf(bundle.natures, member.nature ?? enc?.nature);
  const moves = (member.moves?.length ? member.moves : (enc?.moves ?? [])).slice(0, 4);

  return (
    <article
      className={`ce-sheet flex flex-col justify-between gap-3 p-4 ${
        member.survivedFinalBattle ? "" : "border-rose-200 bg-rose-50/20 lab:border-rose-400/40 lab:bg-[var(--ce-surface)]"
      }`}
    >
      <div className="space-y-3">
        <div className="flex items-start gap-3">
          {pokemon ? (
            <button
              type="button"
              onClick={() => onOpenTab("pokemon", member.pokemonSlug, speciesName)}
              aria-label={`Open ${speciesName}`}
              className={`ce-well shrink-0 cursor-pointer p-1 transition hover:border-indigo-300 hover:bg-indigo-50/40 lab:hover:border-[var(--ce-accent-border)] lab:hover:bg-[var(--ce-accent-soft)] ${FOCUS_RING}`}
            >
              <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={52} />
            </button>
          ) : (
            <div className="ce-well flex h-[60px] w-[60px] shrink-0 items-center justify-center text-xs font-bold text-slate-500 lab:text-[var(--ce-text-muted)]">
              {speciesName.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <button
                type="button"
                onClick={() => onOpenTab("pokemon", member.pokemonSlug, speciesName)}
                className={`cursor-pointer truncate text-left text-sm font-bold text-slate-900 transition hover:text-indigo-600 lab:text-[var(--ce-text)] lab:hover:text-[var(--ce-accent-text)] ${FOCUS_RING}`}
              >
                {nickname || speciesName}
              </button>
              {level !== null && (
                <StatusPill tone="slate" className="shrink-0 !px-2 text-[11px] tabular-nums">
                  Lv.{level}
                </StatusPill>
              )}
            </div>
            {nickname && <div className="truncate text-xs text-slate-500 lab:text-[var(--ce-text-muted)]">{speciesName}</div>}
            {pokemon && pokemon.types.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {pokemon.types.map((t) => (
                  <TypeBadge
                    key={t}
                    type={t}
                    size="xs"
                    onClick={() => onOpenTab("type", t, bundle.types[t]?.name ?? titleCaseSlug(t))}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        {(abilityName || heldItemName || natureName) && (
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {abilitySlug && abilityName && (
              <HoverTooltip heading={abilityName} text={bundle.abilities[abilitySlug]?.short_effect}>
                <button
                  type="button"
                  onClick={() => onOpenTab("ability", abilitySlug, abilityName)}
                  className={`ce-well inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-slate-700 transition hover:border-indigo-300 hover:text-indigo-700 lab:text-[var(--ce-text)] lab:hover:border-[var(--ce-accent-border)] lab:hover:text-[var(--ce-accent-text)] ${FOCUS_RING}`}
                >
                  <Sparkles className="h-3 w-3 text-slate-400 lab:text-[var(--ce-text-muted)]" />
                  <span>{abilityName}</span>
                </button>
              </HoverTooltip>
            )}
            {natureName && (
              <span className="ce-well inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-slate-600 lab:text-[var(--ce-text)]">
                <NatureIcon className="h-3 w-3 shrink-0 text-emerald-600" />
                <span>{natureName}</span>
              </span>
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
          </div>
        )}

        {moves.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center gap-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase lab:text-[var(--ce-text-muted)]">
              <Swords className="h-3 w-3" />
              <span>Moves</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {moves.map((moveSlug, idx) => {
                const moveEntry = bundle.moves[moveSlug];
                const moveName = moveEntry?.name ?? titleCaseSlug(moveSlug);
                const moveTooltip = formatMoveTooltip(moveName, moveEntry);
                return (
                  <HoverTooltip key={`${moveSlug}-${idx}`} heading={moveTooltip.heading} text={moveTooltip.text} className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenTab("move", moveSlug, moveName)}
                      className={`ce-well w-full cursor-pointer truncate rounded-md px-2 py-1 text-left text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700 lab:text-[var(--ce-text)] lab:hover:border-[var(--ce-accent-border)] lab:hover:bg-[var(--ce-accent-soft)] lab:hover:text-[var(--ce-accent-text)] ${FOCUS_RING}`}
                    >
                      {moveName}
                    </button>
                  </HoverTooltip>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] lab:border-[var(--ce-border)]">
        <span className="truncate text-slate-500 lab:text-[var(--ce-text-muted)]">Met: {getLocationDisplayName(bundle, run, member.locationId)}</span>
        <span
          className={`inline-flex shrink-0 items-center gap-1 font-semibold ${
            member.survivedFinalBattle ? "text-emerald-700 lab:dark:text-emerald-300" : "text-rose-600 lab:dark:text-rose-300"
          }`}
        >
          {!member.survivedFinalBattle && <Skull className="h-3 w-3" aria-hidden="true" />}
          <span>
            {isChampion
              ? member.survivedFinalBattle
                ? "Hall of Fame Survivor"
                : "Fell in Final Gauntlet"
              : member.survivedFinalBattle
                ? "Survived"
                : "Fainted in Final Fight"}
          </span>
        </span>
      </div>
    </article>
  );
}

function HallOfFameViewImpl({
  bundle,
  dexIndex,
  run,
  onOpenTab,
  onEditHallOfFame,
  onEditEndedRun,
  onResumeRun,
  onStartNextAttempt,
  onEditBossTeam,
  onExportWinningRun,
}: HallOfFameViewProps): ReactElement {
  const isCompact = useIsCompact();
  const cloud = useCloud();
  const [exportOptions, setExportOptions] = useState<RunSummaryExportOptions>(DEFAULT_RUN_SUMMARY_EXPORT_OPTIONS);

  // Late backup wipe support on ended runs
  const accountId = cloud?.accountId ?? null;
  const [storedBackup, setStoredBackup] = useState<BackupInfo | null>(null);
  const [wipingBackup, setWipingBackup] = useState(false);
  const [backupWipeNotice, setBackupWipeNotice] = useState<string | null>(null);

  const ended = run.endedRun;
  const hof = run.hallOfFame;
  const isEnded = Boolean(ended);
  const isWhiteout = ended?.outcome === "whiteout";
  const isChampion = !isEnded;
  const attemptNumber = getRunAttemptNumber(run);

  useEffect(() => {
    if (!isEnded || !accountId || !backupsEnabled) {
      setStoredBackup(null);
      return;
    }
    let cancelled = false;
    inspectBackup(accountId, run.id)
      .then(({ info }) => {
        if (!cancelled) setStoredBackup(info);
      })
      .catch(() => {
        if (!cancelled) setStoredBackup(null);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, isEnded, run.id]);

  const handleLateWipeBackup = async (): Promise<void> => {
    if (!accountId || !storedBackup || wipingBackup) return;
    setWipingBackup(true);
    try {
      await cancelBackup(accountId, run.id);
      await removeBackup(run.id, storedBackup.revision, transfer(accountId));
      setStoredBackup(null);
      setBackupWipeNotice("Old cloud emulator backup wiped.");
    } catch {
      setBackupWipeNotice("Could not wipe cloud backup right now.");
    } finally {
      setWipingBackup(false);
    }
  };

  const team: NormalizedSummaryMember[] = useMemo(() => {
    if (ended) {
      const src = ended.team.length > 0 ? ended.team : buildDefaultEndedRunTeam(run, isWhiteout);
      return src.map((m) => ({
        locationId: m.locationId,
        pokemonSlug: m.pokemonSlug,
        nickname: m.nickname,
        level: m.level,
        survivedFinalBattle: !m.faintedInFinalBattle,
        ability: m.ability,
        nature: m.nature,
        heldItem: m.heldItem,
        moves: m.moves,
      }));
    }
    const src = hof?.team.length ? hof.team : buildDefaultHallOfFameTeam(run);
    return src.map((m) => ({
      locationId: m.locationId,
      pokemonSlug: m.pokemonSlug,
      nickname: m.nickname,
      level: m.level,
      survivedFinalBattle: m.survivedGauntlet,
      ability: m.ability,
      nature: m.nature,
      heldItem: m.heldItem,
      moves: m.moves,
    }));
  }, [ended, hof?.team, isWhiteout, run]);

  const bossProgression = useMemo(
    () =>
      getDisplayedBossEntries(bundle, dexIndex, run, { showLeague: true, showStoryBattles: true })
        .filter(({ id }) => Boolean(run.beatenTrainers[id]?.beaten))
        .map(({ id, trainer }) => ({
          id,
          trainer,
          progress: run.beatenTrainers[id]!,
          title: formatTrainerDisplayName(trainer),
        })),
    [bundle, dexIndex, run],
  );

  const fallenBossByLocationId = useMemo(() => {
    const map = new Map<string, string>();
    for (const { progress, title } of bossProgression) {
      for (const locId of progress.fallenLocationIds ?? []) {
        if (!map.has(locId)) map.set(locId, title);
      }
    }
    return map;
  }, [bossProgression]);

  const finalCauseShort = useMemo(() => {
    if (!ended) return null;
    if (ended.causeType === "trainer") return ended.trainerName?.trim() || "Final battle";
    if (ended.causeType === "wild") return ended.killerPokemon?.trim() || "Wild Pokémon";
    return null;
  }, [ended]);

  const { caughtCount } = summarizeRunCounts(run);
  const { badgesEarned, totalBadges, totalDeaths, survivorsCount, fallenList } = useMemo(() => {
    const fallen: Array<{
      locationId: string;
      pokemonSlug: string;
      nickname: string;
      level: number | null;
      locationName: string;
      note: string;
      fellInFinal: boolean;
    }> = [];
    const seenDead = new Set<string>();
    for (const [locationId, rec] of Object.entries(run.encounters)) {
      if (rec.outcome !== "caught" || !rec.pokemonSlug) continue;
      if (rec.status === "dead") {
        seenDead.add(locationId);
        fallen.push({
          locationId,
          pokemonSlug: rec.pokemonSlug,
          nickname: rec.nickname.trim(),
          level: rec.level,
          locationName: getLocationDisplayName(bundle, run, locationId),
          note: rec.deathNote.trim(),
          fellInFinal: team.some((m) => m.locationId === locationId && !m.survivedFinalBattle),
        });
      }
    }
    for (const m of team) {
      if (!m.survivedFinalBattle && !seenDead.has(m.locationId)) {
        fallen.push({
          locationId: m.locationId,
          pokemonSlug: m.pokemonSlug,
          nickname: m.nickname.trim(),
          level: m.level,
          locationName: getLocationDisplayName(bundle, run, m.locationId),
          note: isChampion
            ? "Fell during the final gauntlet"
            : finalCauseShort
              ? `Fainted against ${finalCauseShort}`
              : "Fainted in the final battle",
          fellInFinal: true,
        });
      }
    }
    return {
      badgesEarned: getBadgesEarned(dexIndex, run.beatenTrainers),
      totalBadges: getTotalBadges(dexIndex),
      totalDeaths: fallen.length,
      survivorsCount: team.filter((m) => m.survivedFinalBattle).length,
      fallenList: fallen,
    };
  }, [bundle, dexIndex, finalCauseShort, isChampion, run, team]);

  const completedAt = ended?.endedAt ?? hof?.completedAt;
  const durationText = completedAt
    ? formatRunDuration(run.createdAt, completedAt, isChampion ? "Cleared" : "Ended")
    : null;
  const playtimeText = formatPlaytimeLabel(run.lastSave?.playtimeSeconds);
  const notesText = (ended ? ended.notes : hof?.notes)?.trim();

  const endedCauseLine = useMemo(() => {
    if (!ended) return null;
    if (ended.outcome === "abandoned") {
      return ended.reason?.trim() || "Retired early";
    }
    const parts: string[] = [];
    if (ended.causeType === "trainer") {
      const base = ended.trainerName?.trim() || "Trainer battle";
      const detail = [ended.killerPokemon?.trim(), ended.killerMove?.trim()].filter(Boolean).join(" · ");
      parts.push(detail ? `${base} (${detail})` : base);
      if (ended.locationName?.trim()) parts.push(ended.locationName.trim());
    } else {
      const wildBase = ended.killerPokemon?.trim() ? `Wild ${ended.killerPokemon.trim()}` : "Wild Pokémon";
      parts.push(ended.killerMove?.trim() ? `${wildBase} (${ended.killerMove.trim()})` : wildBase);
      if (ended.locationName?.trim()) parts.push(ended.locationName.trim());
    }
    return parts.join(" · ");
  }, [ended]);

  const heroToneCls = isChampion
    ? "ce-hof-hero-gold"
    : isWhiteout
      ? "ce-hof-hero-rose"
      : "ce-hof-hero-slate";
  const kickerLabel = isChampion ? "Champion Record" : isWhiteout ? "Whiteout Record" : "Abandoned Record";
  const editHandler = isEnded ? (onEditEndedRun ?? onEditHallOfFame) : onEditHallOfFame;

  return (
    <div className={`mx-auto w-full max-w-6xl ${isCompact ? "space-y-4" : "space-y-6"}`}>
      <section className={`ce-sheet overflow-hidden rounded-2xl lab:rounded-[var(--ce-radius-sheet)] ${heroToneCls}`}>
        <div className="ce-hof-hero-body px-5 py-5 sm:px-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3.5">
              <div className="ce-hof-hero-icon flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border">
                {isChampion ? (
                  <Trophy className="h-6 w-6" aria-hidden="true" />
                ) : isWhiteout ? (
                  <Skull className="h-6 w-6" aria-hidden="true" />
                ) : (
                  <Flag className="h-6 w-6" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0">
                <div className="ce-hof-hero-kicker flex flex-wrap items-center gap-1.5 text-xs font-bold tracking-wider uppercase">
                  <span>{kickerLabel}</span>
                  <span className="ce-well rounded px-1.5 py-0.5 text-[11px] font-bold text-slate-700 normal-case tabular-nums lab:text-[var(--ce-text)]">
                    Attempt #{attemptNumber}
                  </span>
                  {completedAt && (
                    <>
                      <span className="text-slate-400 lab:text-[var(--ce-text-muted)]">·</span>
                      <span className="font-semibold text-slate-600 normal-case lab:text-[var(--ce-text-muted)]">{formatShortDate(completedAt)}</span>
                    </>
                  )}
                </div>
                <h1 className="mt-0.5 text-xl font-extrabold tracking-tight text-slate-900 lab:text-[var(--ce-text)]">
                  {run.name} — {bundle.meta.name}
                </h1>
                <p className="mt-1 text-xs text-slate-600 tabular-nums lab:text-[var(--ce-text-muted)]">
                  {[
                    durationText,
                    playtimeText,
                    `${badgesEarned}/${totalBadges} badges`,
                    `${bossProgression.length} bosses beaten`,
                    `${totalDeaths} ${totalDeaths === 1 ? "death" : "deaths"}`,
                    isChampion ? `${survivorsCount}/${team.length} gauntlet survivors` : null,
                    `${caughtCount} caught`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {run.rules.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {run.rules.map((slug) => (
                      <span
                        key={slug}
                        className="ce-well rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-600 lab:text-[var(--ce-text-muted)]"
                      >
                        {formatRuleToken(slug)?.label ?? titleCaseSlug(slug)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onStartNextAttempt && (
                <button type="button" onClick={onStartNextAttempt} className={BTN_PRIMARY}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Start Attempt #{attemptNumber + 1}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onExportWinningRun(exportOptions)}
                className={onStartNextAttempt ? `${BTN_OUTLINE} px-3.5` : `${BTN_PRIMARY} px-4`}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export Run (.json)</span>
              </button>
              <button
                type="button"
                onClick={editHandler}
                className={BTN_OUTLINE}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isChampion ? "Edit Hall of Fame" : "Edit Record"}</span>
              </button>
            </div>
          </div>

          {isEnded && (
            <div className="ce-well mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs">
              <div className="min-w-0">
                <span className={`font-bold ${isWhiteout ? "text-rose-700 lab:dark:text-rose-300" : "text-slate-700 lab:text-[var(--ce-text-muted)]"}`}>
                  {isWhiteout ? "Ended by: " : "Reason: "}
                </span>
                <span className="font-semibold text-slate-900 lab:text-[var(--ce-text)]">{endedCauseLine}</span>
              </div>
              {onResumeRun && (
                <button
                  type="button"
                  onClick={onResumeRun}
                  className={`ce-btn-ghost shrink-0 cursor-pointer gap-1 rounded-md px-2 py-1 text-xs font-semibold ${FOCUS_RING}`}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>Resume run</span>
                </button>
              )}
            </div>
          )}

          {notesText && (
            <p className="ce-well mt-3 rounded-xl px-3.5 py-2.5 text-xs text-slate-700 italic lab:text-[var(--ce-text-muted)]">
              &ldquo;{notesText}&rdquo;
            </p>
          )}
        </div>
      </section>

      {isEnded && (storedBackup || backupWipeNotice) && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            storedBackup ? "border-amber-200 bg-amber-50/70 text-amber-950" : "border-emerald-200 bg-emerald-50/70 text-emerald-900"
          }`}
        >
          {storedBackup ? (
            <>
              <div>
                <span className="font-bold">Old cloud emulator backup still stored</span>{" "}
                <span className="text-amber-800">
                  ({formatByteSize(storedBackup.storedBytes)} in your 2 MiB backup quota)
                </span>
              </div>
              <button
                type="button"
                disabled={wipingBackup}
                onClick={() => void handleLateWipeBackup()}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 ${FOCUS_RING}`}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{wipingBackup ? "Wiping…" : "Wipe cloud backup"}</span>
              </button>
            </>
          ) : (
            <span className="font-semibold">{backupWipeNotice}</span>
          )}
        </div>
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isChampion ? (
              <Award className="h-4 w-4 text-amber-600" aria-hidden="true" />
            ) : (
              <Skull className="h-4 w-4 text-rose-600" aria-hidden="true" />
            )}
            <h2 className="text-sm font-bold text-slate-900">
              {isChampion ? `Champion Squad (${team.length})` : `Final Party (${team.length})`}
            </h2>
          </div>
          <span className="text-xs text-slate-500">Click any Pokémon, move, ability, or item to inspect</span>
        </div>
        {team.length === 0 ? (
          <div className="ce-sheet border-dashed px-6 py-8 text-center">
            <p className="text-sm font-medium text-slate-700 lab:text-[var(--ce-text)]">
              {isChampion ? "No Champion squad recorded yet." : "No final party recorded yet."}
            </p>
            <button type="button" onClick={editHandler} className={`mt-3 ${BTN_PRIMARY}`}>
              <Pencil className="h-3.5 w-3.5" />
              <span>{isChampion ? "Select Winning Team" : "Select Final Party"}</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {team.map((member) => (
              <SummaryMemberCard
                key={member.locationId}
                member={member}
                bundle={bundle}
                run={run}
                isChampion={isChampion}
                onOpenTab={onOpenTab}
              />
            ))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card compact className="lg:col-span-2 sm:!p-4">
          <div className="border-b border-slate-100 pb-3 lab:border-[var(--ce-border)]">
            <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase lab:text-[var(--ce-text)]">
              Boss Progression &amp; Teams Used ({bossProgression.length})
            </h2>
            <p className="text-[11px] text-slate-500 lab:text-[var(--ce-text-muted)]">
              Teams logged via the Boss Victory Popup — click Edit on any boss to update.
            </p>
          </div>
          {bossProgression.length === 0 && !(isWhiteout && ended?.causeType === "trainer") ? (
            <p className="py-6 text-center text-xs text-slate-400 lab:text-[var(--ce-text-muted)]">No defeated bosses recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 lab:divide-[var(--ce-border)]">
              {bossProgression.map(({ id, trainer, progress, title }) => {
                const capLevel =
                  trainer.level_cap ?? (trainer.party.length > 0 ? Math.max(...trainer.party.map((m) => m.level)) : null);
                return (
                  <div key={id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenTab("trainer", id, title)}
                          className={`cursor-pointer truncate text-xs font-bold text-slate-900 hover:text-indigo-600 lab:text-[var(--ce-text)] lab:hover:text-[var(--ce-accent-text)] ${FOCUS_RING}`}
                        >
                          {title}
                        </button>
                        {capLevel !== null && <span className="shrink-0 text-[11px] text-slate-400 tabular-nums lab:text-[var(--ce-text-muted)]">Lv.{capLevel}</span>}
                      </div>
                      {progress.notes?.trim() && <p className="mt-0.5 text-[11px] text-slate-500 lab:text-[var(--ce-text-muted)]">{progress.notes.trim()}</p>}
                    </div>
                    <WinningTeamStrip
                      bundle={bundle}
                      run={run}
                      progress={progress}
                      variant="avatars"
                      onOpenTab={onOpenTab}
                      onEditTeam={() => onEditBossTeam(id)}
                    />
                  </div>
                );
              })}

              {isWhiteout && ended?.causeType === "trainer" && ended.trainerName && (
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50/60 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-rose-800">
                      <Skull className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {ended.trainerId && bundle.trainers[ended.trainerId] ? (
                        <button
                          type="button"
                          onClick={() => onOpenTab("trainer", ended.trainerId!, ended.trainerName!)}
                          className={`cursor-pointer truncate hover:text-indigo-700 ${FOCUS_RING}`}
                        >
                          {ended.trainerName}
                        </button>
                      ) : (
                        <span className="truncate">{ended.trainerName}</span>
                      )}
                    </div>
                    {(ended.killerPokemon || ended.killerMove) && (
                      <p className="mt-0.5 text-[11px] text-rose-700">
                        KO&apos;d by {[ended.killerPokemon, ended.killerMove].filter(Boolean).join(" · ")}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 rounded-md bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                    Run Ended
                  </span>
                </div>
              )}
            </div>
          )}
        </Card>

        <Card compact className="sm:!p-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 lab:border-[var(--ce-border)]">
            <h2 className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-rose-700 uppercase lab:dark:text-rose-300">
              <Skull className="h-3.5 w-3.5" aria-hidden="true" />
              <span>In Memoriam ({fallenList.length})</span>
            </h2>
            <span className="text-[11px] text-slate-400 lab:text-[var(--ce-text-muted)]">Graveyard</span>
          </div>
          {fallenList.length === 0 ? (
            <p className="py-6 text-center text-xs font-medium text-emerald-700 lab:dark:text-emerald-300">
              Deathless run! Every caught Pokémon survived.
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {fallenList.map((entry) => {
                const mon = bundle.pokemon[entry.pokemonSlug];
                const speciesName = mon?.display_name ?? titleCaseSlug(entry.pokemonSlug);
                const fallenBoss =
                  fallenBossByLocationId.get(entry.locationId) ?? (entry.fellInFinal && !isChampion ? finalCauseShort : null);
                return (
                  <div
                    key={entry.locationId}
                    className={`ce-well p-2.5 text-xs ${
                      entry.fellInFinal ? "border-rose-200 bg-rose-50/40 lab:border-rose-400/35 lab:bg-rose-500/12" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-900 lab:text-[var(--ce-text)]">
                        {mon && <PokemonBoxIcon pokemon={mon} />}
                        <span className="truncate">
                          {entry.nickname ? `${entry.nickname} (${speciesName})` : speciesName}
                        </span>
                      </div>
                      {fallenBoss ? (
                        <span className="shrink-0 text-[10px] font-bold text-rose-700 uppercase lab:dark:text-rose-300">
                          Fell vs. {fallenBoss}
                        </span>
                      ) : entry.fellInFinal && isChampion ? (
                        <span className="shrink-0 text-[10px] font-bold text-amber-700 uppercase lab:dark:text-amber-300">Fell in E4</span>
                      ) : entry.level !== null ? (
                        <span className="shrink-0 text-[11px] text-slate-500 tabular-nums lab:text-[var(--ce-text-muted)]">Lv.{entry.level}</span>
                      ) : null}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500 lab:text-[var(--ce-text-muted)]">{entry.note || `Met at ${entry.locationName}`}</div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      <RunSummaryExportCard
        run={run}
        exportOptions={exportOptions}
        onChangeExportOptions={setExportOptions}
        onExportWinningRun={onExportWinningRun}
      />
    </div>
  );
}

export const HallOfFameView = memo(HallOfFameViewImpl);
