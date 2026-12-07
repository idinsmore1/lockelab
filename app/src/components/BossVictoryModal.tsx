import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from "react";
import { Check, CheckCircle2, ChevronDown, ChevronRight, Star } from "lucide-react";
import { ModalShell } from "./ModalShell";
import { PokemonBoxIcon } from "./PokemonSprite";
import { TrainerSprite } from "./TrainerSprite";
import { POKEMONDB_TYPE_COLORS } from "./TypeBadge";
import { formatTrainerDisplayName } from "../data/dex";
import { titleCaseSlug } from "../data/format";
import { normalizePartyOrder } from "../state/runStore";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, TrainerEntry } from "../types/bundle";
import type { EncounterRecord, RunState } from "../types/run";

export interface BossVictoryModalProps {
  bundle: GameBundle;
  run: RunState;
  trainerId: string;
  trainer: TrainerEntry;
  /** True when opened manually to edit an already-logged victory instead of right after defeat. */
  isEditing?: boolean;
  onSave: (details: {
    teamLocationIds: string[];
    mvpLocationId: string | null;
    notes: string;
  }) => void;
  onClose: () => void;
}

const FOCUS_RING = "focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";
const MAX_TEAM_SIZE = 6;

interface SelectablePokemon {
  locationId: string;
  record: EncounterRecord;
  speciesName: string;
  displayLabel: string;
}

function getSpecialtyPill(trainer: TrainerEntry): { label: string; color: string } {
  const specialty = trainer.specialty_type?.trim().toLowerCase();
  if (specialty && POKEMONDB_TYPE_COLORS[specialty]) {
    return {
      label: specialty.charAt(0).toUpperCase() + specialty.slice(1),
      color: POKEMONDB_TYPE_COLORS[specialty],
    };
  }
  if (trainer.boss_category === "rival") return { label: "Rival", color: "#0284c7" };
  if (trainer.boss_category === "evil_team") return { label: "Evil Team", color: "#be123c" };
  if (trainer.boss_category === "story") return { label: "Story", color: "#6d28d9" };
  return { label: trainer.trainer_class || "Boss", color: "#4f46e5" };
}

/**
 * Optional Quick-Log modal shown when a boss battle is won (or edited from TrainerView)
 * so players can record the Pokémon used, an optional MVP, and a quick battle note.
 */
export function BossVictoryModal({
  bundle,
  run,
  trainerId,
  trainer,
  isEditing = false,
  onSave,
  onClose,
}: BossVictoryModalProps): ReactElement {
  const { settings, setPromptBossVictoryTeam } = useSettingsStore();

  const existingProgress = run.beatenTrainers[trainerId];
  const partyOrder = useMemo(
    () => normalizePartyOrder(run.encounters, run.partyOrder),
    [run.encounters, run.partyOrder],
  );

  const { partyMembers, otherCaughtMembers } = useMemo(() => {
    const partySet = new Set(partyOrder);
    const toItem = (locationId: string, record: EncounterRecord): SelectablePokemon => {
      const slug = record.pokemonSlug!;
      const speciesName = bundle.pokemon[slug]?.display_name ?? titleCaseSlug(slug);
      const nickname = record.nickname.trim();
      return {
        locationId,
        record,
        speciesName,
        displayLabel: nickname || speciesName,
      };
    };

    const party: SelectablePokemon[] = [];
    for (const locId of partyOrder) {
      const rec = run.encounters[locId];
      if (rec && rec.outcome === "caught" && rec.pokemonSlug) {
        party.push(toItem(locId, rec));
      }
    }

    const others: SelectablePokemon[] = [];
    for (const [locId, rec] of Object.entries(run.encounters)) {
      if (partySet.has(locId)) continue;
      if (rec.outcome !== "caught" || !rec.pokemonSlug) continue;
      others.push(toItem(locId, rec));
    }
    others.sort((a, b) => {
      if (a.record.status !== b.record.status) {
        return a.record.status === "box" ? -1 : 1;
      }
      return b.record.caughtAt.localeCompare(a.record.caughtAt);
    });

    return { partyMembers: party, otherCaughtMembers: others };
  }, [bundle.pokemon, partyOrder, run.encounters]);

  const initialSelection = useMemo(() => {
    if (existingProgress?.teamLocationIds && existingProgress.teamLocationIds.length > 0) {
      return existingProgress.teamLocationIds.filter((id) => Boolean(run.encounters[id]?.pokemonSlug));
    }
    return partyMembers.map((m) => m.locationId);
  }, [existingProgress?.teamLocationIds, partyMembers, run.encounters]);

  const [selectedIds, setSelectedIds] = useState<string[]>(initialSelection);
  const [mvpId, setMvpId] = useState<string | null>(existingProgress?.mvpLocationId ?? null);
  const [notes, setNotes] = useState<string>(existingProgress?.notes ?? "");
  const [showOtherPokemon, setShowOtherPokemon] = useState<boolean>(() =>
    initialSelection.some((id) => !partyOrder.includes(id)),
  );
  const [dontAskAgain, setDontAskAgain] = useState<boolean>(!settings.promptBossVictoryTeam);

  useEffect(() => {
    setSelectedIds(initialSelection);
    setMvpId(existingProgress?.mvpLocationId ?? null);
    setNotes(existingProgress?.notes ?? "");
  }, [trainerId, initialSelection, existingProgress?.mvpLocationId, existingProgress?.notes]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const specialtyPill = getSpecialtyPill(trainer);
  const trainerTitle = formatTrainerDisplayName(trainer);
  const locationName =
    trainer.location_id && bundle.locations[trainer.location_id]
      ? bundle.locations[trainer.location_id].name
      : null;

  const toggleMember = (locationId: string): void => {
    setSelectedIds((prev) => {
      if (prev.includes(locationId)) {
        if (mvpId === locationId) {
          setMvpId(null);
        }
        return prev.filter((id) => id !== locationId);
      }
      if (prev.length >= MAX_TEAM_SIZE) {
        return prev;
      }
      return [...prev, locationId];
    });
  };

  const toggleMvp = (locationId: string): void => {
    if (mvpId === locationId) {
      setMvpId(null);
      return;
    }
    if (!selectedSet.has(locationId)) {
      if (selectedIds.length >= MAX_TEAM_SIZE) {
        return;
      }
      setSelectedIds((prev) => [...prev, locationId]);
    }
    setMvpId(locationId);
  };

  const handleDismiss = (): void => {
    if (!isEditing && dontAskAgain && settings.promptBossVictoryTeam) {
      setPromptBossVictoryTeam(false);
    }
    onClose();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!isEditing && dontAskAgain && settings.promptBossVictoryTeam) {
      setPromptBossVictoryTeam(false);
    } else if (!isEditing && !dontAskAgain && !settings.promptBossVictoryTeam) {
      setPromptBossVictoryTeam(true);
    }
    onSave({
      teamLocationIds: selectedIds,
      mvpLocationId: mvpId && selectedIds.includes(mvpId) ? mvpId : null,
      notes: notes.trim(),
    });
  };

  const renderPokemonButton = (item: SelectablePokemon): ReactElement => {
    const isSelected = selectedSet.has(item.locationId);
    const isMvp = mvpId === item.locationId;
    const isAtCap = !isSelected && selectedIds.length >= MAX_TEAM_SIZE;
    const pokemon = item.record.pokemonSlug ? bundle.pokemon[item.record.pokemonSlug] : undefined;

    return (
      <div
        key={item.locationId}
        onClick={() => {
          if (!isAtCap) toggleMember(item.locationId);
        }}
        role="button"
        tabIndex={isAtCap ? -1 : 0}
        aria-pressed={isSelected}
        aria-disabled={isAtCap}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !isAtCap) {
            e.preventDefault();
            toggleMember(item.locationId);
          }
        }}
        className={`relative flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition select-none ${FOCUS_RING} ${
          isSelected
            ? "cursor-pointer border-indigo-400 bg-indigo-50/70 ring-1 ring-indigo-400/50"
            : isAtCap
              ? "cursor-not-allowed border-slate-200 bg-slate-50/50 opacity-45"
              : "cursor-pointer border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
        }`}
      >
        <div className="shrink-0">
          {pokemon ? (
            <PokemonBoxIcon pokemon={pokemon} />
          ) : (
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-100 text-[10px] font-bold text-slate-500">
              {item.speciesName.slice(0, 2).toUpperCase()}
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-xs font-bold text-slate-900">
              {item.displayLabel}
            </span>
          </div>
          <div className="flex items-center gap-1 text-[11px] text-slate-500">
            <span className="truncate">{item.speciesName}</span>
            {item.record.level !== null && (
              <span className="shrink-0 tabular-nums">· Lv.{item.record.level}</span>
            )}
            {item.record.status === "dead" && (
              <span className="shrink-0 font-semibold text-rose-600">· RIP</span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button
            type="button"
            title={isMvp ? "Remove MVP star" : "Mark as battle MVP"}
            aria-label={isMvp ? `Remove MVP from ${item.displayLabel}` : `Mark ${item.displayLabel} as MVP`}
            onClick={(e) => {
              e.stopPropagation();
              toggleMvp(item.locationId);
            }}
            className={`cursor-pointer rounded p-0.5 transition ${FOCUS_RING} ${
              isMvp
                ? "text-amber-500"
                : "text-slate-300 hover:text-amber-500"
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${isMvp ? "fill-amber-400" : ""}`} />
          </button>
          {isSelected && (
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-indigo-600 text-white">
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
      titleId="boss-victory-modal-title"
      closeLabel="Skip boss team logging"
      onSubmit={handleSubmit}
      header={
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-emerald-200/80 bg-emerald-50/70 px-4 py-3.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <TrainerSprite
              meta={bundle.meta}
              trainer={trainer}
              size={44}
              className="shrink-0 border-emerald-200 bg-white"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-emerald-700 uppercase">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{isEditing ? "Edit Boss Victory Team" : "Boss Defeated"}</span>
              </div>
              <h2
                id="boss-victory-modal-title"
                className="truncate text-base font-extrabold text-slate-900"
              >
                {trainerTitle}
              </h2>
              {locationName && (
                <p className="truncate text-xs text-slate-500">{locationName}</p>
              )}
            </div>
          </div>
          <span
            style={{
              backgroundColor: specialtyPill.color,
              textShadow: "0 1px 2px rgba(0, 0, 0, 0.35)",
            }}
            className="shrink-0 rounded-md border border-black/15 px-2 py-0.5 text-[11px] font-bold tracking-wide text-white uppercase"
          >
            {specialtyPill.label}
          </span>
        </div>
      }
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleDismiss}
            className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 ${FOCUS_RING}`}
          >
            {isEditing ? "Cancel" : "Skip"}
          </button>
          <button
            type="submit"
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 ${FOCUS_RING}`}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Save Winning Team</span>
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-slate-900">
              Which Pokémon did you bring to this fight?
            </h3>
            <p className="text-[11px] text-slate-500">
              Your active party is pre-selected. Click to toggle or star an MVP.
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 tabular-nums">
            {selectedIds.length} / {MAX_TEAM_SIZE}
          </span>
        </div>

        {partyMembers.length === 0 && otherCaughtMembers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-5 text-center text-xs text-slate-500">
            No caught Pokémon logged yet. You can still save a battle note or skip for now.
          </div>
        ) : (
          <div className="space-y-3">
            {partyMembers.length > 0 && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {partyMembers.map(renderPokemonButton)}
              </div>
            )}

            {otherCaughtMembers.length > 0 && (
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/50">
                <button
                  type="button"
                  onClick={() => setShowOtherPokemon((prev) => !prev)}
                  className={`flex w-full cursor-pointer items-center justify-between px-3 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 ${FOCUS_RING}`}
                >
                  <span>Boxed &amp; Fallen Pokémon ({otherCaughtMembers.length})</span>
                  {showOtherPokemon ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </button>
                {showOtherPokemon && (
                  <div className="grid grid-cols-1 gap-2 border-t border-slate-200/80 p-2.5 sm:grid-cols-2">
                    {otherCaughtMembers.map(renderPokemonButton)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <label
            htmlFor="boss-victory-note"
            className="block text-xs font-semibold text-slate-700"
          >
            Battle Note (optional)
          </label>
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
            <input
              type="checkbox"
              checked={dontAskAgain}
              onChange={(e) => setDontAskAgain(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-indigo-600"
            />
            <span>
              Don&apos;t show this popup automatically (you can re-enable it in Settings)
            </span>
          </label>
        )}
      </div>
    </ModalShell>
  );
}
