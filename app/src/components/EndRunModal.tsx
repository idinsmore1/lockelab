import { useEffect, useMemo, useState, type ReactElement } from "react";
import { ArrowRight, Check, CloudOff, Download, Flag, Plus, Search, Skull, Trash2, Unlink, X } from "lucide-react";
import {
  formatTrainerDisplayName,
  getBadgesEarned,
  getDisplayedBossEntries,
  getLocationDisplayName,
  type DerivedDexIndex,
} from "../data/dex";
import { titleCaseSlug } from "../data/format";
import { buildDefaultEndedRunTeam } from "../data/winningRunExport";
import { removeBackup, type BackupInfo } from "../sync/backup";
import { inspectBackup, transfer } from "../sync/backupSession";
import { useCloud } from "../sync/context";
import { backupPreference, backupsEnabled, cancelBackup } from "../sync/pendingBackup";
import type { GameBundle, TrainerEntry } from "../types/bundle";
import {
  getRunAttemptNumber,
  type EndedRunCauseType,
  type EndedRunMember,
  type EndedRunOutcome,
  type EndedRunRecord,
  type RunState,
} from "../types/run";
import { ModalShell } from "./ModalShell";
import { PokemonBoxIcon } from "./PokemonSprite";
import { FOCUS_RING } from "./ui";

export interface EndRunCleanupOptions {
  unlinkLocalSave: boolean;
  wipeCloudBackup: boolean;
  removeCloudRunJson: boolean;
  backupAlreadyWiped: boolean;
}

export interface EndRunModalProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  initialOutcome?: EndedRunOutcome;
  initialTrainerId?: string | null;
  linkedSaveFileName?: string | null;
  onExportDraft: (record: EndedRunRecord, attemptNumber: number) => void;
  onConfirmEnd: (
    record: EndedRunRecord,
    attemptNumber: number,
    cleanup: EndRunCleanupOptions,
    nextAction: "summary" | "next-attempt",
  ) => Promise<void> | void;
  onClose: () => void;
}

const MAX_TEAM_SIZE = 6;
const BACKUP_QUOTA_BYTES = 2 * 1024 * 1024;
const ABANDON_REASONS = [
  "Restarting fresh seed",
  "Broke a Nuzlocke rule",
  "Lost save file",
  "Taking a break",
] as const;

function formatPlaytimeShort(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function formatKiB(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KiB`;
}

function resolveTrainerLocationInfo(bundle: GameBundle, trainer: TrainerEntry | undefined): { id: string | null; name: string } {
  if (!trainer?.location_id) return { id: null, name: "" };
  const loc = bundle.locations[trainer.location_id];
  return { id: loc ? trainer.location_id : null, name: loc?.name ?? titleCaseSlug(trainer.location_id) };
}

function formatPartyMonOption(bundle: GameBundle, mon: TrainerEntry["party"][number]): string {
  const species = bundle.pokemon[mon.pokemon_id]?.display_name ?? titleCaseSlug(mon.pokemon_id);
  return `${species} (Lv. ${mon.level})`;
}

export function EndRunModal({
  bundle,
  dexIndex,
  run,
  initialOutcome,
  initialTrainerId,
  linkedSaveFileName,
  onExportDraft,
  onConfirmEnd,
  onClose,
}: EndRunModalProps): ReactElement {
  const cloud = useCloud();
  const isEditing = Boolean(run.endedRun);
  const existing = run.endedRun;

  const displayedBosses = useMemo(
    () => getDisplayedBossEntries(bundle, dexIndex, run, { showLeague: true, showStoryBattles: true }),
    [bundle, dexIndex, run],
  );
  const upNextBoss = useMemo(
    () => displayedBosses.find((b) => !run.beatenTrainers[b.id]?.beaten) ?? displayedBosses[displayedBosses.length - 1] ?? null,
    [displayedBosses, run.beatenTrainers],
  );

  const defaultTrainerId = useMemo(() => {
    if (initialTrainerId && bundle.trainers[initialTrainerId]) return initialTrainerId;
    if (existing?.trainerId && bundle.trainers[existing.trainerId]) return existing.trainerId;
    return upNextBoss?.id ?? null;
  }, [bundle.trainers, existing?.trainerId, initialTrainerId, upNextBoss?.id]);

  const [outcome, setOutcome] = useState<EndedRunOutcome>(
    () => initialOutcome ?? existing?.outcome ?? "whiteout",
  );
  const [attemptNumber, setAttemptNumber] = useState<number>(() => getRunAttemptNumber(run));
  const [causeType, setCauseType] = useState<EndedRunCauseType>(() => {
    const startOutcome = initialOutcome ?? existing?.outcome ?? "whiteout";
    if (startOutcome === "abandoned") return "abandoned";
    if (initialTrainerId) return "trainer";
    return existing?.causeType === "wild" ? "wild" : "trainer";
  });
  const [selectedTrainerId, setSelectedTrainerId] = useState<string | null>(defaultTrainerId);
  const [trainerSearch, setTrainerSearch] = useState("");
  const [showTrainerSearch, setShowTrainerSearch] = useState(false);
  const [killerPokemon, setKillerPokemon] = useState<string>(() => {
    if (existing?.killerPokemon) return existing.killerPokemon;
    const t = defaultTrainerId ? bundle.trainers[defaultTrainerId] : undefined;
    if (!t || t.party.length === 0) return "";
    const ace = t.party.reduce((best, p) => (p.level >= best.level ? p : best), t.party[0]);
    return formatPartyMonOption(bundle, ace);
  });
  const [killerMove, setKillerMove] = useState<string>(existing?.killerMove ?? "");
  const [wildLocationId, setWildLocationId] = useState<string>(existing?.locationId ?? "");
  const [reason, setReason] = useState<string>(existing?.reason ?? "");
  const [notes, setNotes] = useState<string>(existing?.notes ?? "");
  const [team, setTeam] = useState<EndedRunMember[]>(() =>
    existing?.team.length ? existing.team : buildDefaultEndedRunTeam(run, (initialOutcome ?? existing?.outcome ?? "whiteout") === "whiteout"),
  );
  const [showRosterPicker, setShowRosterPicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Save & Cloud cleanup state
  const accountId = cloud?.accountId ?? null;
  const isCloudEnrolled = Boolean(accountId && cloud?.enrolled.includes(run.id));
  const showCloudBackupSection = Boolean(accountId && backupsEnabled);
  const [unlinkLocalSave, setUnlinkLocalSave] = useState<boolean>(Boolean(linkedSaveFileName));
  const [wipeCloudBackup, setWipeCloudBackup] = useState<boolean>(true);
  const [removeCloudRunJson, setRemoveCloudRunJson] = useState<boolean>(false);

  const [backupLoading, setBackupLoading] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupMeta, setBackupMeta] = useState<BackupInfo | null>(null);
  const [backupPrefEnabled, setBackupPrefEnabled] = useState(false);
  const [backupUsedBytes, setBackupUsedBytes] = useState<number | null>(null);
  const [backupAlreadyWiped, setBackupAlreadyWiped] = useState(false);

  useEffect(() => {
    if (!accountId || !backupsEnabled) return;
    let cancelled = false;
    setBackupLoading(true);
    setBackupError(null);
    inspectBackup(accountId, run.id)
      .then(({ info, used }) => {
        if (cancelled) return;
        setBackupMeta(info);
        setBackupUsedBytes(used);
        setBackupPrefEnabled(backupPreference(accountId, run.id) !== null);
      })
      .catch(() => {
        if (!cancelled) setBackupError("Could not check cloud backup status right now.");
      })
      .finally(() => {
        if (!cancelled) setBackupLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, run.id]);

  const selectedTrainer = selectedTrainerId ? bundle.trainers[selectedTrainerId] : undefined;
  const selectedTrainerLoc = useMemo(() => resolveTrainerLocationInfo(bundle, selectedTrainer), [bundle, selectedTrainer]);

  const quickPickBosses = useMemo(() => {
    const picks: Array<{ id: string; label: string; isNext: boolean }> = [];
    const seen = new Set<string>();
    const add = (id: string | null | undefined, isNext: boolean) => {
      if (!id || seen.has(id) || !bundle.trainers[id]) return;
      seen.add(id);
      picks.push({ id, label: formatTrainerDisplayName(bundle.trainers[id]), isNext });
    };
    if (initialTrainerId) add(initialTrainerId, upNextBoss?.id === initialTrainerId);
    if (upNextBoss) add(upNextBoss.id, true);
    for (const b of displayedBosses) {
      if (picks.length >= 3) break;
      if (!run.beatenTrainers[b.id]?.beaten) add(b.id, false);
    }
    return picks;
  }, [bundle.trainers, displayedBosses, initialTrainerId, run.beatenTrainers, upNextBoss]);

  const allTrainerOptions = useMemo(() => {
    const q = trainerSearch.trim().toLowerCase();
    const bossIds = new Set(displayedBosses.map((b) => b.id));
    const list: Array<{ id: string; label: string; locationName: string; isBoss: boolean }> = [];
    for (const [id, tr] of Object.entries(bundle.trainers)) {
      const label = formatTrainerDisplayName(tr);
      const locName = resolveTrainerLocationInfo(bundle, tr).name;
      if (q && !label.toLowerCase().includes(q) && !locName.toLowerCase().includes(q)) continue;
      list.push({ id, label, locationName: locName, isBoss: bossIds.has(id) });
    }
    list.sort((a, b) => Number(b.isBoss) - Number(a.isBoss) || a.label.localeCompare(b.label));
    return list.slice(0, 40);
  }, [bundle, displayedBosses, trainerSearch]);

  const teamLocationSet = useMemo(() => new Set(team.map((m) => m.locationId)), [team]);
  const availableRoster = useMemo(() => {
    const rank = (s: string) => (s === "party" ? 0 : s === "box" ? 1 : 2);
    return Object.entries(run.encounters)
      .filter(([locId, rec]) => rec.outcome === "caught" && Boolean(rec.pokemonSlug) && !teamLocationSet.has(locId))
      .map(([locationId, rec]) => ({
        locationId,
        pokemonSlug: rec.pokemonSlug!,
        nickname: rec.nickname.trim(),
        speciesName: bundle.pokemon[rec.pokemonSlug!]?.display_name ?? titleCaseSlug(rec.pokemonSlug!),
        level: rec.level,
        status: rec.status,
        member: {
          locationId,
          pokemonSlug: rec.pokemonSlug!,
          nickname: rec.nickname,
          level: rec.level,
          faintedInFinalBattle: outcome === "whiteout" || rec.status === "dead",
          ability: rec.ability ?? null,
          nature: rec.nature ?? null,
          heldItem: rec.heldItem ?? null,
          moves: rec.moves ? [...rec.moves] : [],
        } satisfies EndedRunMember,
      }))
      .sort((a, b) => rank(a.status) - rank(b.status) || (b.level ?? 0) - (a.level ?? 0));
  }, [bundle.pokemon, outcome, run.encounters, teamLocationSet]);

  const { badgesEarned, totalBadges, caughtCount, priorDeaths, bossesBeaten } = useMemo(() => {
    let caught = 0;
    let dead = 0;
    for (const rec of Object.values(run.encounters)) {
      if (rec.outcome === "caught" && rec.pokemonSlug) {
        caught += 1;
        if (rec.status === "dead") dead += 1;
      }
    }
    let beaten = 0;
    for (const b of displayedBosses) {
      if (run.beatenTrainers[b.id]?.beaten) beaten += 1;
    }
    return {
      badgesEarned: getBadgesEarned(dexIndex, run.beatenTrainers),
      totalBadges: dexIndex.gymLeaders.length || 8,
      caughtCount: caught,
      priorDeaths: dead,
      bossesBeaten: beaten,
    };
  }, [dexIndex, displayedBosses, run.beatenTrainers, run.encounters]);

  const handleSelectOutcome = (next: EndedRunOutcome): void => {
    setOutcome(next);
    if (next === "abandoned") {
      setCauseType("abandoned");
      setTeam((prev) => prev.map((m) => ({ ...m, faintedInFinalBattle: run.encounters[m.locationId]?.status === "dead" })));
    } else {
      setCauseType(selectedTrainerId ? "trainer" : "wild");
      setTeam((prev) => prev.map((m) => ({ ...m, faintedInFinalBattle: true })));
    }
  };

  const handleSelectTrainer = (trainerId: string): void => {
    setCauseType("trainer");
    setSelectedTrainerId(trainerId);
    setShowTrainerSearch(false);
    const tr = bundle.trainers[trainerId];
    if (tr && tr.party.length > 0) {
      const ace = tr.party.reduce((best, p) => (p.level >= best.level ? p : best), tr.party[0]);
      setKillerPokemon(formatPartyMonOption(bundle, ace));
    } else {
      setKillerPokemon("");
    }
  };

  const handleWipeBackupNow = async (): Promise<void> => {
    if (!accountId || backupBusy) return;
    setBackupBusy(true);
    setBackupError(null);
    try {
      await cancelBackup(accountId, run.id);
      if (backupMeta) {
        await removeBackup(run.id, backupMeta.revision, transfer(accountId));
      }
      setBackupAlreadyWiped(true);
      setBackupPrefEnabled(false);
      setWipeCloudBackup(true);
      if (backupUsedBytes !== null && backupMeta) {
        setBackupUsedBytes(Math.max(0, backupUsedBytes - backupMeta.storedBytes));
      }
      setBackupMeta(null);
    } catch {
      setBackupError("Could not wipe the cloud backup right now. Check your connection and try again.");
    } finally {
      setBackupBusy(false);
    }
  };

  const buildRecord = (): EndedRunRecord => {
    const cleanOutcome = outcome;
    const cleanCause: EndedRunCauseType = cleanOutcome === "abandoned" ? "abandoned" : causeType;
    const wildLocName = wildLocationId ? getLocationDisplayName(bundle, run, wildLocationId) : "";
    return {
      outcome: cleanOutcome,
      endedAt: existing?.endedAt ?? new Date().toISOString(),
      causeType: cleanCause,
      ...(cleanCause === "trainer" && selectedTrainerId
        ? {
            trainerId: selectedTrainerId,
            trainerName: selectedTrainer ? formatTrainerDisplayName(selectedTrainer) : titleCaseSlug(selectedTrainerId),
            ...(selectedTrainerLoc.id ? { locationId: selectedTrainerLoc.id } : {}),
            ...(selectedTrainerLoc.name ? { locationName: selectedTrainerLoc.name } : {}),
          }
        : {}),
      ...(cleanCause === "wild"
        ? {
            ...(wildLocationId ? { locationId: wildLocationId, locationName: wildLocName } : {}),
          }
        : {}),
      ...(cleanOutcome === "whiteout" && killerPokemon.trim() ? { killerPokemon: killerPokemon.trim() } : {}),
      ...(cleanOutcome === "whiteout" && killerMove.trim() ? { killerMove: killerMove.trim() } : {}),
      ...(cleanOutcome === "abandoned" && reason.trim() ? { reason: reason.trim() } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      team,
    };
  };

  const handleSubmit = async (nextAction: "summary" | "next-attempt"): Promise<void> => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const cleanAttempt = Number.isInteger(attemptNumber) && attemptNumber >= 1 ? attemptNumber : 1;
      const cleanup: EndRunCleanupOptions = {
        unlinkLocalSave: Boolean(linkedSaveFileName) && unlinkLocalSave,
        wipeCloudBackup: showCloudBackupSection && (backupAlreadyWiped || wipeCloudBackup),
        removeCloudRunJson: isCloudEnrolled && removeCloudRunJson,
        backupAlreadyWiped,
      };
      await onConfirmEnd(buildRecord(), cleanAttempt, cleanup, nextAction);
    } finally {
      setSubmitting(false);
    }
  };

  const faintedCount = team.filter((m) => m.faintedInFinalBattle).length;
  const allFainted = team.length > 0 && faintedCount === team.length;
  const playtimeText = formatPlaytimeShort(run.lastSave?.playtimeSeconds);
  const nextAttempt = (Number.isInteger(attemptNumber) && attemptNumber >= 1 ? attemptNumber : 1) + 1;
  const hasStoredCloudBackup = Boolean(backupMeta || backupPrefEnabled);
  const isWipe = outcome === "whiteout";

  return (
    <ModalShell
      isOpen
      onClose={onClose}
      maxWidthClass="max-w-3xl"
      titleId="end-run-modal-title"
      closeLabel="Close End Run modal"
      header={
        <div className={`relative shrink-0 border-b px-5 py-4 sm:px-6 ${isWipe ? "border-rose-200/80 bg-rose-50/60" : "border-amber-200/80 bg-amber-50/50"}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border shadow-2xs ${isWipe ? "border-rose-300/80 bg-rose-100 text-rose-700" : "border-amber-300/80 bg-amber-100 text-amber-700"}`}>
                {isWipe ? <Skull className="h-5 w-5" aria-hidden="true" /> : <Flag className="h-5 w-5" aria-hidden="true" />}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-[11px] font-bold tracking-wider uppercase ${isWipe ? "text-rose-700" : "text-amber-700"}`}>
                    {isEditing ? "Edit Ended Run Record" : isWipe ? "Whiteout · Archive Run" : "Abandon · Archive Run"}
                  </span>
                  <label className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                    <span className="text-slate-500">Attempt #</span>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      aria-label="Attempt number"
                      value={attemptNumber}
                      onChange={(e) => setAttemptNumber(Math.max(1, parseInt(e.target.value, 10) || 1))}
                      className="w-10 bg-transparent text-center font-bold text-slate-900 tabular-nums focus:outline-none"
                    />
                  </label>
                </div>
                <h2 id="end-run-modal-title" className="mt-0.5 truncate text-base font-extrabold text-slate-900 sm:text-lg">
                  {run.name} — {bundle.meta.name}
                </h2>
                <p className="text-xs text-slate-600">
                  {[
                    `${badgesEarned}/${totalBadges} badges`,
                    `${bossesBeaten} bosses`,
                    `${caughtCount} caught`,
                    `${priorDeaths} prior ${priorDeaths === 1 ? "death" : "deaths"}`,
                    playtimeText ? `${playtimeText} playtime` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close End Run modal"
              className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/80 hover:text-slate-700 ${FOCUS_RING}`}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      }
      footer={
        <div className="flex w-full flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={() => onExportDraft(buildRecord(), Number.isInteger(attemptNumber) && attemptNumber >= 1 ? attemptNumber : 1)}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 ${FOCUS_RING}`}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export Run (.json)</span>
          </button>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {!isEditing && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmit("next-attempt")}
                className={`inline-flex flex-1 sm:flex-none cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>End &amp; Start Attempt #{nextAttempt}</span>
              </button>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmit("summary")}
              className={`inline-flex flex-1 sm:flex-none cursor-pointer items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white shadow-xs transition disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING} ${
                isWipe ? "bg-rose-600 hover:bg-rose-700" : "bg-indigo-600 hover:bg-indigo-700"
              }`}
            >
              <span>{isEditing ? "Save Changes" : "End Run & View Summary"}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Outcome Selector */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold tracking-wider text-slate-500 uppercase">How did this run end?</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => handleSelectOutcome("whiteout")}
              className={`cursor-pointer rounded-xl border p-3 text-left transition ${FOCUS_RING} ${
                isWipe ? "border-rose-300 bg-rose-50/70" : "border-slate-200 bg-white hover:border-slate-300"
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                <Skull className={`h-3.5 w-3.5 ${isWipe ? "text-rose-600" : "text-slate-400"}`} aria-hidden="true" />
                <span>Whiteout / Wipe</span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">Lost in battle — record who KO&apos;d you and which Pokémon fell.</p>
            </button>
            <button
              type="button"
              onClick={() => handleSelectOutcome("abandoned")}
              className={`cursor-pointer rounded-xl border p-3 text-left transition ${FOCUS_RING} ${
                !isWipe ? "border-indigo-300 bg-indigo-50/70" : "border-slate-200 bg-white hover:border-slate-300"
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                <Flag className={`h-3.5 w-3.5 ${!isWipe ? "text-indigo-600" : "text-slate-400"}`} aria-hidden="true" />
                <span>Abandoned / Retired</span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">Stopped early while preserving all progress and stats.</p>
            </button>
          </div>
        </div>

        {/* Cause Details */}
        {isWipe ? (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">Who ended the run?</span>
              <button
                type="button"
                onClick={() => setShowTrainerSearch((p) => !p)}
                className={`inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-800 ${FOCUS_RING}`}
              >
                <Search className="h-3 w-3" aria-hidden="true" />
                <span>{showTrainerSearch ? "Hide trainer search" : "Search any trainer"}</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {quickPickBosses.map((b) => {
                const active = causeType === "trainer" && selectedTrainerId === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => handleSelectTrainer(b.id)}
                    className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${FOCUS_RING} ${
                      active
                        ? "border-rose-300 bg-rose-100 text-rose-800"
                        : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300"
                    }`}
                  >
                    {b.label}
                    {b.isNext ? " · Up Next" : ""}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setCauseType("wild");
                  setKillerPokemon("");
                  setShowTrainerSearch(false);
                }}
                className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${FOCUS_RING} ${
                  causeType === "wild"
                    ? "border-rose-300 bg-rose-100 text-rose-800"
                    : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300"
                }`}
              >
                Wild Pokémon
              </button>
            </div>

            {showTrainerSearch && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
                <input
                  type="text"
                  value={trainerSearch}
                  onChange={(e) => setTrainerSearch(e.target.value)}
                  placeholder="Filter trainers or locations..."
                  className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:outline-none"
                />
                <div className="max-h-36 space-y-1 overflow-y-auto overscroll-contain">
                  {allTrainerOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectTrainer(opt.id)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                        selectedTrainerId === opt.id && causeType === "trainer"
                          ? "bg-rose-50 font-semibold text-rose-800"
                          : "text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <span className="truncate">{opt.label}</span>
                      {opt.locationName && <span className="shrink-0 text-[11px] text-slate-400">{opt.locationName}</span>}
                    </button>
                  ))}
                  {allTrainerOptions.length === 0 && (
                    <p className="py-2 text-center text-xs text-slate-400">No matching trainers.</p>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {causeType === "trainer" && selectedTrainer && selectedTrainer.party.length > 0 ? (
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600">KO&apos;d by Pokémon</span>
                  <select
                    value={killerPokemon}
                    onChange={(e) => setKillerPokemon(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-400 focus:outline-none"
                  >
                    <option value="">Not specified</option>
                    {selectedTrainer.party.map((mon, idx) => {
                      const label = formatPartyMonOption(bundle, mon);
                      return (
                        <option key={`${mon.pokemon_id}-${idx}`} value={label}>
                          {label}
                        </option>
                      );
                    })}
                  </select>
                </label>
              ) : (
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600">KO&apos;d by Pokémon (optional)</span>
                  <input
                    type="text"
                    value={killerPokemon}
                    onChange={(e) => setKillerPokemon(e.target.value)}
                    placeholder="e.g. Graveler (Self-Destruct)"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none"
                  />
                </label>
              )}

              <label className="space-y-1 text-xs">
                <span className="font-medium text-slate-600">KO move (optional)</span>
                <input
                  type="text"
                  value={killerMove}
                  onChange={(e) => setKillerMove(e.target.value)}
                  placeholder="e.g. Ice Punch (crit)"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none"
                />
              </label>

              {causeType === "wild" ? (
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600">Location (optional)</span>
                  <select
                    value={wildLocationId}
                    onChange={(e) => setWildLocationId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-400 focus:outline-none"
                  >
                    <option value="">Not specified</option>
                    {dexIndex.storyLocations.map(({ id, location }) => (
                      <option key={id} value={id}>
                        {location.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-600">Battle</span>
                  <input
                    type="text"
                    readOnly
                    value={
                      selectedTrainer
                        ? [formatTrainerDisplayName(selectedTrainer), selectedTrainerLoc.name].filter(Boolean).join(" · ")
                        : "Select a trainer"
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-100/70 px-2.5 py-1.5 text-xs text-slate-600 focus:outline-none"
                  />
                </label>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
            <div className="text-xs font-bold text-slate-900">Why are you retiring this run? (optional)</div>
            <div className="flex flex-wrap gap-1.5">
              {ABANDON_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason((cur) => (cur === preset ? "" : preset))}
                  className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${FOCUS_RING} ${
                    reason === preset
                      ? "border-indigo-300 bg-indigo-100 text-indigo-800"
                      : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Or type a custom reason..."
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none"
            />
          </div>
        )}

        {/* Final Party Snapshot */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Final Party ({team.length}/{MAX_TEAM_SIZE})
                {team.length > 0 && (
                  <span className="ml-2 text-xs font-semibold text-rose-600 tabular-nums">
                    {faintedCount}/{team.length} fainted
                  </span>
                )}
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {team.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTeam((prev) => prev.map((m) => ({ ...m, faintedInFinalBattle: !allFainted })))}
                  className={`cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:border-rose-300 hover:text-rose-700 ${FOCUS_RING}`}
                >
                  {allFainted ? "Mark all survived" : `Mark full wipe (${team.length}/${team.length})`}
                </button>
              )}
              {availableRoster.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowRosterPicker((p) => !p)}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/40 ${FOCUS_RING}`}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{showRosterPicker ? "Hide Box" : "Swap from Box"}</span>
                </button>
              )}
            </div>
          </div>

          {team.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-5 text-center text-xs text-slate-500">
              No active party Pokémon logged. You can still archive this run or add Pokémon from your roster.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {team.map((member) => {
                const pokemon = bundle.pokemon[member.pokemonSlug];
                const speciesName = pokemon?.display_name ?? titleCaseSlug(member.pokemonSlug);
                const displayLabel = member.nickname.trim() || speciesName;
                return (
                  <div
                    key={member.locationId}
                    className={`relative flex items-center gap-2 rounded-xl border p-2.5 transition ${
                      member.faintedInFinalBattle ? "border-rose-200 bg-rose-50/55" : "border-slate-200 bg-white"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setTeam((prev) =>
                          prev.map((m) =>
                            m.locationId === member.locationId
                              ? { ...m, faintedInFinalBattle: !m.faintedInFinalBattle }
                              : m,
                          ),
                        )
                      }
                      aria-pressed={member.faintedInFinalBattle}
                      className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 pr-5 text-left ${FOCUS_RING}`}
                    >
                      <div className="shrink-0">
                        {pokemon ? (
                          <PokemonBoxIcon pokemon={pokemon} />
                        ) : (
                          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-200 text-[10px] font-bold text-slate-600">
                            {speciesName.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <span className="truncate text-xs font-bold text-slate-900">{displayLabel}</span>
                        </div>
                        <div className="flex items-center gap-1 text-[11px] text-slate-500">
                          <span className="truncate">{speciesName}</span>
                          {member.level !== null && <span className="shrink-0 tabular-nums">· Lv.{member.level}</span>}
                        </div>
                        <span
                          className={`mt-1 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                            member.faintedInFinalBattle ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"
                          }`}
                        >
                          {member.faintedInFinalBattle ? (
                            <>
                              <Skull className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>Fainted</span>
                            </>
                          ) : (
                            <>
                              <Check className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>Survived</span>
                            </>
                          )}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTeam((prev) => prev.filter((m) => m.locationId !== member.locationId))}
                      aria-label={`Remove ${displayLabel}`}
                      title={`Remove ${displayLabel}`}
                      className={`absolute top-1.5 right-1.5 cursor-pointer rounded p-0.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 ${FOCUS_RING}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {showRosterPicker && availableRoster.length > 0 && (
            <div className="space-y-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">
                  {team.length >= MAX_TEAM_SIZE ? "Click a Pokémon to swap into Slot 6" : "Click a Pokémon to add to your final party"}
                </span>
                <span className="text-[11px] text-slate-500">{availableRoster.length} available</span>
              </div>
              <div className="max-h-36 overflow-y-auto overscroll-contain">
                <div className="flex flex-wrap gap-1.5">
                  {availableRoster.map((item) => (
                    <button
                      key={item.locationId}
                      type="button"
                      onClick={() =>
                        setTeam((prev) =>
                          prev.length >= MAX_TEAM_SIZE ? [...prev.slice(0, MAX_TEAM_SIZE - 1), item.member] : [...prev, item.member],
                        )
                      }
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/60 ${FOCUS_RING}`}
                    >
                      {bundle.pokemon[item.pokemonSlug] && <PokemonBoxIcon pokemon={bundle.pokemon[item.pokemonSlug]} />}
                      <span>{item.nickname ? `${item.nickname} (${item.speciesName})` : item.speciesName}</span>
                      {item.level !== null && <span className="text-[11px] text-slate-400 tabular-nums">Lv.{item.level}</span>}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Epitaph / Note */}
        <div className="space-y-1">
          <label htmlFor="end-run-notes" className="block text-xs font-semibold text-slate-700">
            Run note / epitaph (optional)
          </label>
          <textarea
            id="end-run-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Missed Focus Blast on Electivire; Ice Punch crit swept the rest."
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
          />
        </div>

        {/* Save File & Cloud Sync Cleanup */}
        {!isEditing && (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">Save File &amp; Sync Cleanup</span>
              <span className="text-[11px] text-slate-500">Your local .sav file on disk is never modified</span>
            </div>

            {/* 1. Cloud Emulator Backup card at TOP of container */}
            {showCloudBackupSection && (
              <div
                className={`space-y-2.5 rounded-lg border p-3 ${
                  backupAlreadyWiped
                    ? "border-emerald-200 bg-emerald-50/50"
                    : hasStoredCloudBackup
                      ? "border-amber-200 bg-amber-50/50"
                      : "border-slate-200 bg-white"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-900">Cloud Emulator Backup (.sav)</span>
                      {backupLoading ? (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500">Checking…</span>
                      ) : backupAlreadyWiped ? (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800">Backup wiped</span>
                      ) : backupMeta ? (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 tabular-nums">
                          {formatKiB(backupMeta.storedBytes)} stored
                        </span>
                      ) : backupPrefEnabled ? (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">Auto-backup enabled</span>
                      ) : (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500">No cloud backup stored</span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600">
                      {backupAlreadyWiped
                        ? "Old cloud emulator backup removed and future backup uploads stopped."
                        : hasStoredCloudBackup
                          ? "Wipe the cloud copy of this old emulator save and stop future uploads to free backup quota."
                          : "No emulator save is currently stored in your cloud backup quota for this run."}
                    </p>
                  </div>

                  {!backupAlreadyWiped && hasStoredCloudBackup && (
                    <button
                      type="button"
                      disabled={backupBusy || backupLoading}
                      onClick={() => void handleWipeBackupNow()}
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{backupBusy ? "Wiping…" : "Wipe backup now"}</span>
                    </button>
                  )}
                </div>

                {backupUsedBytes !== null && (
                  <div className="space-y-1 text-[11px]">
                    <div className="flex items-center justify-between text-slate-500">
                      <span>Account backup quota</span>
                      <span className="font-mono tabular-nums">
                        {(backupUsedBytes / (1024 * 1024)).toFixed(2)} / 2.00 MiB used
                      </span>
                    </div>
                    <meter
                      className="h-2 w-full"
                      min={0}
                      max={BACKUP_QUOTA_BYTES}
                      value={backupUsedBytes}
                      aria-label="Cloud backup storage used"
                    />
                  </div>
                )}

                {!backupAlreadyWiped && hasStoredCloudBackup && (
                  <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={wipeCloudBackup}
                      onChange={(e) => setWipeCloudBackup(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-rose-600"
                    />
                    <span>Wipe cloud backup &amp; disable backup sync when ending run</span>
                  </label>
                )}

                {backupError && (
                  <p role="alert" className="text-[11px] font-medium text-rose-600">
                    {backupError}
                  </p>
                )}
              </div>
            )}

            {/* 2 & 3. Stacked Cleanup Checkboxes */}
            <div className="space-y-2">
              {linkedSaveFileName && (
                <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-slate-200 bg-white p-2.5 text-xs">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={unlinkLocalSave}
                      onChange={(e) => setUnlinkLocalSave(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-indigo-600"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                        <Unlink className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        <span>Stop watching local save file</span>
                      </div>
                      <p className="truncate text-[11px] text-slate-500">
                        Unlinks <code className="font-mono">{linkedSaveFileName}</code> so old emulator saves stop auto-syncing.
                      </p>
                    </div>
                  </div>
                </label>
              )}

              {isCloudEnrolled && (
                <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-slate-200 bg-white p-2.5 text-xs">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={removeCloudRunJson}
                      onChange={(e) => setRemoveCloudRunJson(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-rose-600"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                        <CloudOff className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        <span>Remove synced run JSON from cloud</span>
                        <span className="font-normal text-slate-400">(opt-in)</span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Ended stats stay synced across your devices by default. Check this to remove cloud sync and keep the archive only in this browser.
                      </p>
                    </div>
                  </div>
                </label>
              )}

              {!linkedSaveFileName && !showCloudBackupSection && !isCloudEnrolled && (
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-500">
                  Nothing is deleted — your ended run stays archived in this browser so you can inspect or export stats anytime.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
