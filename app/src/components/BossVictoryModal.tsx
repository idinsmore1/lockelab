import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from "react";
import { Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Skull, Star } from "lucide-react";
import { formatTrainerDisplayName } from "../data/dex";
import { titleCaseSlug } from "../data/format";
import { normalizePartyOrder } from "../state/runStore";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, TrainerEntry } from "../types/bundle";
import type { EncounterRecord, RunState } from "../types/run";
import { ModalShell } from "./ModalShell";
import { PokemonBoxIcon } from "./PokemonSprite";
import { TrainerSprite } from "./TrainerSprite";
import { POKEMONDB_TYPE_COLORS } from "./TypeBadge";
import { FOCUS_RING } from "./ui";

export interface BossVictoryQueueInfo {
  /** 1-based position of the current boss in the queue. */
  current: number;
  /** Total bosses in this victory queue. */
  total: number;
  /** Display name of the next boss peeking behind this card, if any. */
  nextTrainerName?: string | null;
  /** Step back to the previous boss in the queue (omitted on the first card). */
  onGoBack?: () => void;
  /** Close the entire queue (bosses remain marked defeated). */
  onSkipAll: () => void;
}

export interface BossVictoryModalProps {
  bundle: GameBundle;
  run: RunState;
  trainerId: string;
  trainer: TrainerEntry;
  isEditing?: boolean;
  queue?: BossVictoryQueueInfo;
  onSave: (details: { teamLocationIds: string[]; mvpLocationId: string | null; fallenLocationIds: string[]; notes: string }) => void;
  onClose: () => void;
}

const MAX_TEAM_SIZE = 6;

interface SelectablePokemon {
  locationId: string;
  record: EncounterRecord;
  speciesName: string;
  displayLabel: string;
}

function getSpecialtyPill(trainer: TrainerEntry): { label: string; color: string } {
  const spec = trainer.specialty_type?.trim().toLowerCase();
  if (spec && POKEMONDB_TYPE_COLORS[spec]) return { label: spec.charAt(0).toUpperCase() + spec.slice(1), color: POKEMONDB_TYPE_COLORS[spec] };
  if (trainer.boss_category === "rival") return { label: "Rival", color: "#0284c7" };
  if (trainer.boss_category === "evil_team") return { label: "Evil Team", color: "#be123c" };
  if (trainer.boss_category === "story") return { label: "Story", color: "#6d28d9" };
  return { label: trainer.trainer_class || "Boss", color: "#4f46e5" };
}

export function BossVictoryModal({
  bundle,
  run,
  trainerId,
  trainer,
  isEditing = false,
  queue,
  onSave,
  onClose,
}: BossVictoryModalProps): ReactElement {
  const { settings, setPromptBossVictoryTeam } = useSettingsStore();
  const existingProgress = run.beatenTrainers[trainerId];
  const partyOrder = useMemo(() => normalizePartyOrder(run.encounters, run.partyOrder), [run.encounters, run.partyOrder]);

  const { partyMembers, otherCaughtMembers } = useMemo(() => {
    const partySet = new Set(partyOrder);
    const toItem = (locationId: string, record: EncounterRecord): SelectablePokemon => {
      const speciesName = bundle.pokemon[record.pokemonSlug!]?.display_name ?? titleCaseSlug(record.pokemonSlug!);
      return { locationId, record, speciesName, displayLabel: record.nickname.trim() || speciesName };
    };
    const party = partyOrder.flatMap((locId) => {
      const rec = run.encounters[locId];
      return rec?.outcome === "caught" && rec.pokemonSlug ? [toItem(locId, rec)] : [];
    });
    const others = Object.entries(run.encounters)
      .filter(([locId, rec]) => !partySet.has(locId) && rec.outcome === "caught" && rec.pokemonSlug)
      .map(([locId, rec]) => toItem(locId, rec))
      .sort((a, b) =>
        a.record.status !== b.record.status ? (a.record.status === "box" ? -1 : 1) : b.record.caughtAt.localeCompare(a.record.caughtAt),
      );
    return { partyMembers: party, otherCaughtMembers: others };
  }, [bundle.pokemon, partyOrder, run.encounters]);

  const initialSelection = useMemo(
    () =>
      existingProgress?.teamLocationIds?.length
        ? existingProgress.teamLocationIds.filter((id) => Boolean(run.encounters[id]?.pokemonSlug))
        : partyMembers.map((m) => m.locationId),
    [existingProgress?.teamLocationIds, partyMembers, run.encounters],
  );

  const initialFallen = useMemo(
    () => (existingProgress?.fallenLocationIds ?? []).filter((id) => initialSelection.includes(id)),
    [existingProgress?.fallenLocationIds, initialSelection],
  );

  const [selectedIds, setSelectedIds] = useState<string[]>(initialSelection);
  const [mvpId, setMvpId] = useState<string | null>(existingProgress?.mvpLocationId ?? null);
  const [fallenIds, setFallenIds] = useState<string[]>(initialFallen);
  const [notes, setNotes] = useState<string>(existingProgress?.notes ?? "");
  const [showOtherPokemon, setShowOtherPokemon] = useState<boolean>(() => initialSelection.some((id) => !partyOrder.includes(id)));
  const [dontAskAgain, setDontAskAgain] = useState<boolean>(!settings.promptBossVictoryTeam);
  const [exitDir, setExitDir] = useState<"left" | "right" | null>(null);

  useEffect(() => {
    setSelectedIds(initialSelection);
    setMvpId(existingProgress?.mvpLocationId ?? null);
    setFallenIds(initialFallen);
    setNotes(existingProgress?.notes ?? "");
    setShowOtherPokemon(initialSelection.some((id) => !partyOrder.includes(id)));
    setExitDir(null);
  }, [trainerId, initialSelection, initialFallen, existingProgress?.mvpLocationId, existingProgress?.notes, partyOrder]);

  const remainingInQueue = queue ? Math.max(1, queue.total - queue.current + 1) : 1;
  const hasNextInQueue = Boolean(queue && queue.current < queue.total);

  const runWithOptionalExit = (dir: "left" | "right", action: () => void): void => {
    if (!hasNextInQueue || exitDir) {
      action();
      return;
    }
    setExitDir(dir);
    window.setTimeout(action, 170);
  };

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const fallenSet = useMemo(() => new Set(fallenIds), [fallenIds]);
  const specialtyPill = getSpecialtyPill(trainer);
  const locationName = trainer.location_id ? (bundle.locations[trainer.location_id]?.name ?? null) : null;

  const toggleMember = (locationId: string): void => {
    setSelectedIds((prev) => {
      if (prev.includes(locationId)) {
        if (mvpId === locationId) setMvpId(null);
        setFallenIds((cur) => (cur.includes(locationId) ? cur.filter((id) => id !== locationId) : cur));
        return prev.filter((id) => id !== locationId);
      }
      return prev.length >= MAX_TEAM_SIZE ? prev : [...prev, locationId];
    });
  };

  const toggleMvp = (locationId: string): void => {
    if (mvpId === locationId) { setMvpId(null); return; }
    if (!selectedSet.has(locationId)) {
      if (selectedIds.length >= MAX_TEAM_SIZE) return;
      setSelectedIds((prev) => [...prev, locationId]);
    }
    setMvpId(locationId);
  };

  const toggleFallen = (locationId: string): void => {
    if (fallenSet.has(locationId)) {
      setFallenIds((prev) => prev.filter((id) => id !== locationId));
      return;
    }
    if (!selectedSet.has(locationId)) {
      if (selectedIds.length >= MAX_TEAM_SIZE) return;
      setSelectedIds((prev) => [...prev, locationId]);
    }
    setFallenIds((prev) => [...prev, locationId]);
  };

  const handleDismiss = (): void => {
    if (!isEditing && dontAskAgain && settings.promptBossVictoryTeam) setPromptBossVictoryTeam(false);
    runWithOptionalExit("left", onClose);
  };

  const handleSkipAll = (): void => {
    if (!isEditing && dontAskAgain && settings.promptBossVictoryTeam) setPromptBossVictoryTeam(false);
    queue?.onSkipAll();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!isEditing && dontAskAgain !== !settings.promptBossVictoryTeam) setPromptBossVictoryTeam(!dontAskAgain);
    const payload = {
      teamLocationIds: selectedIds,
      mvpLocationId: mvpId && selectedIds.includes(mvpId) ? mvpId : null,
      fallenLocationIds: fallenIds.filter((id) => selectedIds.includes(id)),
      notes: notes.trim(),
    };
    runWithOptionalExit("right", () => onSave(payload));
  };

  const renderPokemonButton = (item: SelectablePokemon): ReactElement => {
    const isSelected = selectedSet.has(item.locationId);
    const isMvp = mvpId === item.locationId;
    const isFallen = fallenSet.has(item.locationId);
    const isAtCap = !isSelected && selectedIds.length >= MAX_TEAM_SIZE;
    const pokemon = item.record.pokemonSlug ? bundle.pokemon[item.record.pokemonSlug] : undefined;

    return (
      <div
        key={item.locationId}
        onClick={() => !isAtCap && toggleMember(item.locationId)}
        role="button"
        tabIndex={isAtCap ? -1 : 0}
        aria-pressed={isSelected}
        aria-disabled={isAtCap}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !isAtCap) { e.preventDefault(); toggleMember(item.locationId); }
        }}
        className={`relative flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition select-none ${FOCUS_RING} ${
          isSelected
            ? isFallen
              ? "cursor-pointer border-rose-400 bg-rose-50/70 ring-1 ring-rose-400/50"
              : "cursor-pointer border-indigo-400 bg-indigo-50/70 ring-1 ring-indigo-400/50"
            : isAtCap ? "cursor-not-allowed border-slate-200 bg-slate-50/50 opacity-45"
              : "cursor-pointer border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
        }`}
      >
        <div className="shrink-0">
          {pokemon ? <PokemonBoxIcon pokemon={pokemon} /> : (
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-100 text-[10px] font-bold text-slate-500">
              {item.speciesName.slice(0, 2).toUpperCase()}
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-bold text-slate-900">{item.displayLabel}</div>
          <div className="flex items-center gap-1 text-[11px] text-slate-500">
            <span className="truncate">{item.speciesName}</span>
            {item.record.level !== null && <span className="shrink-0 tabular-nums">· Lv.{item.record.level}</span>}
            {item.record.status === "dead" && <span className="shrink-0 font-semibold text-rose-600">· RIP</span>}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              title={isMvp ? "Remove MVP star" : "Mark as battle MVP"}
              aria-label={isMvp ? `Remove MVP from ${item.displayLabel}` : `Mark ${item.displayLabel} as MVP`}
              aria-pressed={isMvp}
              onClick={(e) => { e.stopPropagation(); toggleMvp(item.locationId); }}
              className={`cursor-pointer rounded p-0.5 transition ${FOCUS_RING} ${isMvp ? "text-amber-500" : "text-amber-500/65 hover:text-amber-500"}`}
            >
              <Star className={`h-3.5 w-3.5 ${isMvp ? "fill-amber-400" : ""}`} />
            </button>
            <button
              type="button"
              title={isFallen ? "Unmark fainted in this fight" : "Mark as fainted in this fight"}
              aria-label={isFallen ? `Unmark ${item.displayLabel} as fainted` : `Mark ${item.displayLabel} as fainted`}
              aria-pressed={isFallen}
              onClick={(e) => { e.stopPropagation(); toggleFallen(item.locationId); }}
              className={`cursor-pointer rounded p-0.5 transition ${FOCUS_RING} ${isFallen ? "bg-rose-100 text-rose-600" : "text-rose-500/65 hover:text-rose-600"}`}
            >
              <Skull className={`h-3.5 w-3.5 ${isFallen ? "fill-rose-500/25" : ""}`} />
            </button>
          </div>
          {isSelected && (
            <span className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-white ${isFallen ? "bg-rose-600" : "bg-indigo-600"}`}>
              <Check className="h-2.5 w-2.5" />
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <ModalShell
      isOpen
      onClose={handleDismiss}
      maxWidthClass="max-w-xl"
      panelClassName={`ce-sheet-enter flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white sm:max-h-[90dvh] sm:rounded-2xl transition-[transform,opacity] duration-200 ease-out ${
        remainingInQueue >= 3
          ? "shadow-xl sm:shadow-[0_10px_0_-5px_rgba(148,163,184,0.4),0_20px_0_-10px_rgba(148,163,184,0.22),0_20px_25px_-5px_rgba(0,0,0,0.18)]"
          : remainingInQueue === 2
            ? "shadow-xl sm:shadow-[0_10px_0_-5px_rgba(148,163,184,0.4),0_20px_25px_-5px_rgba(0,0,0,0.18)]"
            : "shadow-xl"
      } ${
        exitDir === "right"
          ? "translate-x-10 opacity-0"
          : exitDir === "left"
            ? "-translate-x-10 opacity-0"
            : ""
      }`}
      titleId="boss-victory-modal-title"
      closeLabel="Skip boss team logging"
      onSubmit={handleSubmit}
      header={
        <div className="shrink-0">
          {queue && queue.total > 1 && (
            <div className="flex items-center justify-between gap-2 border-b border-emerald-200/70 bg-slate-50 px-4 py-1.5 text-[11px] text-slate-600 sm:px-6">
              <span className="font-semibold text-slate-700 tabular-nums">
                {queue.current} of {queue.total}
              </span>
              {queue.nextTrainerName && (
                <span className="truncate text-slate-500">
                  Up next: <strong className="font-semibold text-slate-700">{queue.nextTrainerName}</strong>
                </span>
              )}
            </div>
          )}
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-emerald-200/80 bg-emerald-50/70 px-4 py-2.5 sm:px-6">
            <div className="flex min-w-0 items-center gap-3.5">
              <TrainerSprite meta={bundle.meta} trainer={trainer} size={64} className="shrink-0 border-emerald-200 bg-white" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-emerald-700 uppercase">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{isEditing ? "Edit Boss Victory Team" : "Boss Defeated"}</span>
                </div>
                <h2 id="boss-victory-modal-title" className="truncate text-base font-extrabold text-slate-900">{formatTrainerDisplayName(trainer)}</h2>
                {locationName && <p className="truncate text-xs text-slate-500">{locationName}</p>}
              </div>
            </div>
            <span
              style={{ backgroundColor: specialtyPill.color, textShadow: "0 1px 2px rgba(0, 0, 0, 0.35)" }}
              className="shrink-0 rounded-md border border-black/15 px-2 py-0.5 text-[11px] font-bold tracking-wide text-white uppercase"
            >
              {specialtyPill.label}
            </span>
          </div>
        </div>
      }
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDismiss}
              disabled={Boolean(exitDir)}
              className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${FOCUS_RING} ${
                isEditing
                  ? "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
              }`}
            >
              {isEditing ? "Cancel" : "Skip"}
            </button>
            {queue && remainingInQueue > 1 && (
              <button
                type="button"
                onClick={handleSkipAll}
                disabled={Boolean(exitDir)}
                className={`cursor-pointer rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50 ${FOCUS_RING}`}
              >
                Skip All ({remainingInQueue})
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {queue?.onGoBack && (
              <button
                type="button"
                onClick={queue.onGoBack}
                disabled={Boolean(exitDir)}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 ${FOCUS_RING}`}
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Go Back</span>
              </button>
            )}
            <button type="submit" disabled={Boolean(exitDir)} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50 ${FOCUS_RING}`}>
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{hasNextInQueue ? "Save & Next" : "Save Winning Team"}</span>
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <h3 className="text-sm font-bold text-slate-900">Team</h3>

        {partyMembers.length === 0 && otherCaughtMembers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-5 text-center text-xs text-slate-500">
            No caught Pokémon logged yet. You can still save a battle note or skip for now.
          </div>
        ) : (
          <div className="space-y-3">
            {partyMembers.length > 0 && <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{partyMembers.map(renderPokemonButton)}</div>}
            {otherCaughtMembers.length > 0 && (
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/50">
                <button
                  type="button"
                  onClick={() => setShowOtherPokemon((p) => !p)}
                  className={`flex w-full cursor-pointer items-center justify-between px-3 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 ${FOCUS_RING}`}
                >
                  <span>Swap in Boxed &amp; Fallen Pokémon ({otherCaughtMembers.length})</span>
                  {showOtherPokemon ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </button>
                {showOtherPokemon && (
                  <div className="grid max-h-[188px] grid-cols-1 gap-2 overflow-y-auto overscroll-contain border-t border-slate-200/80 p-2.5 sm:grid-cols-2">
                    {otherCaughtMembers.map(renderPokemonButton)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="boss-victory-note" className="block text-xs font-semibold text-slate-700">Battle Note (optional)</label>
          <input
            id="boss-victory-note"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Garchomp Earthquake swept after safe pivot..."
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>

        {!isEditing && (
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-500">
            <input type="checkbox" checked={dontAskAgain} onChange={(e) => setDontAskAgain(e.target.checked)} className="h-3.5 w-3.5 rounded accent-indigo-600" />
            <span>Don&apos;t show this popup automatically (you can re-enable it in Settings)</span>
          </label>
        )}
      </div>
    </ModalShell>
  );
}
