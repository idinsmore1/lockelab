import { useMemo, type ReactElement } from "react";
import {
  AlertTriangle,
  Award,
  GitCompareArrows,
  Info,
  Lock,
  ShieldAlert,
  Skull,
  UserX,
} from "lucide-react";
import { getLocationDisplayName } from "../data/dex";
import { titleCaseSlug } from "../data/format";
import {
  createInitialSaveSyncDecisions,
  needsRollbackChoice,
  validateSaveSyncDecisions,
  type MissingPokemonResolution,
  type SaveProgressComparison,
  type SaveRollbackDecision,
  type SaveSyncDecisions,
  type SaveSyncPlan,
} from "../data/save";
import type { GameBundle } from "../types/bundle";
import { BUNDLE_STARTER_LOCATION_ID, STARTER_LOCATION_ID, type RunState } from "../types/run";
import { PokemonSprite } from "./PokemonSprite";
import { FOCUS_RING, LOCKABLE_FIELD_LABELS } from "./ui";

export { createInitialSaveSyncDecisions, needsRollbackChoice, validateSaveSyncDecisions };

const DIFF_BADGE_CLS: Record<string, string> = {
  added: "bg-emerald-100 text-emerald-800 lab:border lab:border-emerald-300/70 lab:bg-emerald-50 lab:text-emerald-800 lab:dark:border-emerald-400/35 lab:dark:bg-emerald-500/15 lab:dark:text-emerald-200",
  updated: "bg-indigo-100 text-indigo-800 lab:border lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)]",
  unchanged: "bg-slate-100 text-slate-500 lab:border lab:border-[var(--ce-border)] lab:bg-[var(--ce-well)] lab:text-[var(--ce-text-muted)]",
};

const SIGNAL_STATUS_BADGE: Record<SaveProgressComparison["status"], { label: string; cls: string }> = {
  newer: { label: "Newer", cls: "bg-emerald-100 text-emerald-800 lab:border lab:border-emerald-300/70 lab:bg-emerald-50 lab:text-emerald-800 lab:dark:border-emerald-400/35 lab:dark:bg-emerald-500/15 lab:dark:text-emerald-200" },
  same: { label: "Same", cls: "bg-slate-100 text-slate-600 lab:border lab:border-[var(--ce-border)] lab:bg-[var(--ce-well)] lab:text-[var(--ce-text-muted)]" },
  older: { label: "Older", cls: "bg-rose-100 text-rose-800 lab:border lab:border-rose-300/70 lab:bg-rose-50 lab:text-rose-800 lab:dark:border-rose-400/35 lab:dark:bg-rose-500/15 lab:dark:text-rose-200" },
  mismatch: { label: "Mismatch", cls: "bg-amber-100 text-amber-900 lab:border lab:border-amber-300/80 lab:bg-amber-50 lab:text-amber-950 lab:dark:border-amber-400/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-200" },
  unavailable: { label: "—", cls: "bg-slate-100 text-slate-400 lab:bg-[var(--ce-well)] lab:text-[var(--ce-text-muted)]" },
};

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

export interface SaveSyncReviewPanelProps {
  bundle: GameBundle;
  run: RunState;
  plan: SaveSyncPlan;
  decisions: SaveSyncDecisions;
  onChangeDecisions: (next: SaveSyncDecisions) => void;
  /** Disable all interactive review controls (e.g. while a linked save write is pending). */
  disabled?: boolean;
  /** Optional custom validation message from parent. */
  validationError?: string | null;
  /** Hide the diff list if the host modal renders its own item list. */
  showDiffList?: boolean;
}

/**
 * Embeddable review body used by `SaveSyncReviewModal`, `SaveImportModal`, and `SaveEditorWorkspace`.
 * Stages rollback/mismatch decisions, ambiguous match confirmations, missing Pokémon choices,
 * locked-field notices, and newly added location overrides in one unified UI.
 */
export function SaveSyncReviewPanel({
  bundle,
  run,
  plan,
  decisions,
  onChangeDecisions,
  disabled = false,
  validationError = null,
  showDiffList = true,
}: SaveSyncReviewPanelProps): ReactElement {
  const rollbackRequired = needsRollbackChoice(plan);
  const rollbackAction: SaveRollbackDecision = decisions.rollbackAction ?? (rollbackRequired ? "keep-current" : "accept-save");
  const isApplyingToCurrent = rollbackAction === "accept-save";

  const availableLocations = useMemo(
    () =>
      Object.entries(bundle.locations)
        .filter(([id]) => id !== BUNDLE_STARTER_LOCATION_ID)
        .sort(([, a], [, b]) => (a.story_order ?? 9999) - (b.story_order ?? 9999) || a.name.localeCompare(b.name))
        .map(([id, loc]) => ({ id, name: loc.name })),
    [bundle.locations],
  );

  // Any existing encounter claimed by an ambiguous match choice is no longer missing!
  const claimedAmbiguousTargets = useMemo(() => {
    const set = new Set<string>();
    for (const val of Object.values(decisions.matchChoices ?? {})) {
      if (val && val !== "new") set.add(val);
    }
    return set;
  }, [decisions.matchChoices]);

  const effectiveMissing = useMemo(
    () => plan.missingPokemon.filter((m) => !claimedAmbiguousTargets.has(m.locationId)),
    [plan.missingPokemon, claimedAmbiguousTargets],
  );

  const visibleComparisons = useMemo(
    () => plan.assessment.comparisons.filter((c) => c.status !== "unavailable"),
    [plan.assessment.comparisons],
  );

  const setRollbackAction = (next: SaveRollbackDecision) => {
    if (disabled) return;
    onChangeDecisions({ ...decisions, rollbackAction: next });
  };

  const setMatchChoice = (saveItemId: string, target: string | "new") => {
    if (disabled) return;
    onChangeDecisions({
      ...decisions,
      matchChoices: { ...(decisions.matchChoices ?? {}), [saveItemId]: target },
    });
  };

  const setMissingChoice = (locationId: string, resolution: MissingPokemonResolution) => {
    if (disabled) return;
    onChangeDecisions({
      ...decisions,
      missingChoices: { ...(decisions.missingChoices ?? {}), [locationId]: resolution },
    });
  };

  const setLocationOverride = (itemId: string, locId: string) => {
    if (disabled) return;
    onChangeDecisions({
      ...decisions,
      locationOverrides: { ...(decisions.locationOverrides ?? {}), [itemId]: locId },
    });
  };

  const formatLocName = (locId: string) => getLocationDisplayName(bundle, run, locId);

  return (
    <div className="space-y-4">
      {/* Duplicate file info notice */}
      {plan.assessment.isDuplicateFile && (
        <div role="status" className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900 lab:rounded-lg lab:border-sky-300/80 lab:bg-sky-50 lab:text-sky-950 lab:dark:border-sky-400/35 lab:dark:bg-sky-500/15 lab:dark:text-sky-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 lab:dark:text-sky-300" aria-hidden="true" />
          <span>This save file is byte-for-byte identical to the last accepted save for this run.</span>
        </div>
      )}

      {/* Rollback / Trainer mismatch / Game mismatch / Conflicting signals banner + 3-way choice */}
      {rollbackRequired && (
        <section
          aria-label="Save progress review"
          className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/80 p-3.5 text-xs text-amber-950 lab:rounded-[14px] lab:border-amber-300 lab:bg-amber-50 lab:text-amber-950 lab:dark:border-amber-400/35 lab:dark:bg-amber-500/12 lab:dark:text-amber-100"
        >
          <div className="flex items-start gap-2.5">
            {plan.assessment.isTrainerMismatch ? (
              <UserX className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 lab:dark:text-amber-300" aria-hidden="true" />
            ) : (
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 lab:dark:text-amber-300" aria-hidden="true" />
            )}
            <div className="min-w-0 space-y-1">
              <h3 className="text-xs font-bold text-amber-950 lab:dark:text-amber-100">
                {plan.assessment.isTrainerMismatch
                  ? "Different trainer detected"
                  : plan.assessment.isGameMismatch
                    ? "Different game detected"
                    : plan.assessment.hasConflictingSignals
                      ? "Conflicting save progress detected"
                      : "Potentially older save detected"}
              </h3>
              <ul className="list-disc space-y-0.5 pl-4 text-amber-900 lab:dark:text-amber-200">
                {plan.assessment.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          </div>

          {visibleComparisons.length > 0 && (
            <div className="ce-sheet overflow-x-auto lab:border-[var(--ce-border)]">
              <table className="w-full border-collapse text-left text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-amber-100 bg-amber-50/60 text-amber-900 lab:border-[var(--ce-border)] lab:bg-[var(--ce-well)] lab:text-[var(--ce-text-muted)]">
                    <th className="px-2.5 py-1.5 font-semibold">Signal</th>
                    <th className="px-2.5 py-1.5 font-semibold">Current run</th>
                    <th className="px-2.5 py-1.5 font-semibold">Incoming save</th>
                    <th className="px-2.5 py-1.5 text-right font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 lab:divide-[var(--ce-border)]">
                  {visibleComparisons.map((row) => {
                    const badge = SIGNAL_STATUS_BADGE[row.status];
                    return (
                      <tr key={row.signal}>
                        <td className="px-2.5 py-1.5 font-medium text-slate-700 lab:text-[var(--ce-text)]">{row.label}</td>
                        <td className="px-2.5 py-1.5 font-mono text-slate-600 lab:text-[var(--ce-text-muted)]">{row.previous ?? "—"}</td>
                        <td className="px-2.5 py-1.5 font-mono font-semibold text-slate-900 lab:text-[var(--ce-text)]">{row.incoming ?? "—"}</td>
                        <td className="px-2.5 py-1.5 text-right">
                          <span className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="space-y-1.5">
            <span className="block text-[11px] font-semibold text-amber-950 lab:dark:text-amber-100">How would you like to proceed?</span>
            <div role="radiogroup" aria-label="Choose how to handle this save" className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              {[
                {
                  value: "keep-current" as const,
                  title: "Keep current progress",
                  desc: "Leave tracker & backup unchanged",
                },
                {
                  value: "accept-save" as const,
                  title: "Accept incoming save",
                  desc: "Apply this save to the active run",
                },
                {
                  value: "create-separate-run" as const,
                  title: "Create separate run",
                  desc: "Import into a new run instead",
                },
              ].map((opt) => {
                const active = rollbackAction === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={disabled}
                    onClick={() => setRollbackAction(opt.value)}
                    className={`cursor-pointer rounded-lg border px-2.5 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS_RING} ${
                      active
                        ? "border-amber-600 bg-[var(--ce-surface)] ring-2 ring-amber-500/30 lab:border-[var(--ce-accent)] lab:bg-[var(--ce-accent-soft)] lab:ring-1 lab:ring-[var(--ce-accent)]"
                        : "border-amber-200 bg-[var(--ce-surface)]/70 hover:border-amber-400 hover:bg-[var(--ce-surface)] lab:border-[var(--ce-border)] lab:bg-[var(--ce-surface)] lab:hover:bg-[var(--ce-well)]"
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900 lab:text-[var(--ce-text)]">{opt.title}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500 lab:text-[var(--ce-text-muted)]">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {rollbackAction === "create-separate-run" && (
            <div className="ce-well p-2.5 lab:bg-[var(--ce-surface)]">
              <label htmlFor="separate-run-name-input" className="block text-[11px] font-semibold text-slate-700 lab:text-[var(--ce-text)]">
                New run name
              </label>
              <input
                id="separate-run-name-input"
                type="text"
                disabled={disabled}
                value={decisions.separateRunName ?? ""}
                onChange={(e) => {
                  if (!disabled) onChangeDecisions({ ...decisions, separateRunName: e.target.value });
                }}
                placeholder={`${run.name} (Copy)`}
                className="ce-input mt-1 px-2.5 py-1.5 text-base sm:text-xs disabled:cursor-not-allowed disabled:opacity-60"
              />
            </div>
          )}
        </section>
      )}

      {isApplyingToCurrent && (
        <>
          {/* Ambiguous matches section */}
          {plan.ambiguousMatches.length > 0 && (
            <section aria-label="Confirm Pokémon matches" className="ce-well space-y-2.5 rounded-xl p-3.5 lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)]">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <GitCompareArrows className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 lab:text-[var(--ce-accent-text)]" aria-hidden="true" />
                  <div>
                    <h3 className="text-xs font-bold text-indigo-950 lab:text-[var(--ce-text)]">
                      Confirm {plural(plan.ambiguousMatches.length, "Pokémon match")}
                    </h3>
                    <p className="text-[11px] text-indigo-800/80 lab:text-[var(--ce-text-muted)]">
                      Choose an existing tracker entry or create a new one. Confirmed matches are remembered across future imports.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                {plan.ambiguousMatches.map((amb) => {
                  const monEntry = bundle.pokemon[amb.pokemonSlug];
                  const selectedTarget = decisions.matchChoices?.[amb.saveItemId] ?? "";
                  return (
                    <div key={amb.saveItemId} className="ce-sheet rounded-xl p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          {monEntry && <PokemonSprite meta={bundle.meta} pokemon={monEntry} size={36} />}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="truncate font-bold text-slate-900 lab:text-[var(--ce-text)]">
                                {amb.nickname || amb.displayName}
                              </span>
                              {amb.nickname && <span className="text-[11px] text-slate-400 lab:text-[var(--ce-text-muted)]">({amb.displayName})</span>}
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums lab:bg-[var(--ce-well)] lab:text-[var(--ce-text-muted)]">
                                Lv. {amb.level ?? "?"}
                              </span>
                              {amb.isIdentityCollision && (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 lab:bg-amber-50 lab:text-amber-950 lab:dark:bg-amber-500/15 lab:dark:text-amber-200">
                                  Identity collision
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-500 lab:text-[var(--ce-text-muted)]">{amb.reason}</p>
                          </div>
                        </div>

                        <select
                          aria-label={`Match for ${amb.nickname || amb.displayName}`}
                          disabled={disabled}
                          value={selectedTarget}
                          onChange={(e) => setMatchChoice(amb.saveItemId, e.target.value)}
                          className={`ce-input max-w-full px-2.5 py-1.5 text-base font-medium sm:max-w-[260px] sm:text-xs disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS_RING}`}
                        >
                          <option disabled value="">Choose a match</option>
                          <option value="new">Create as new encounter</option>
                          {amb.candidates.map((cand) => {
                            const candSpecies = cand.pokemonSlug
                              ? (bundle.pokemon[cand.pokemonSlug]?.display_name ?? titleCaseSlug(cand.pokemonSlug))
                              : "Pokémon";
                            const candName = cand.nickname.trim()
                              ? `${cand.nickname.trim()} (${candSpecies})`
                              : candSpecies;
                            const takenByOther = Object.entries(decisions.matchChoices ?? {}).some(
                              ([otherId, otherTarget]) => otherId !== amb.saveItemId && otherTarget === cand.locationId,
                            );
                            return (
                              <option key={cand.locationId} value={cand.locationId} disabled={takenByOther}>
                                {candName} · {formatLocName(cand.locationId)} (Lv. {cand.level ?? "?"}) — {cand.reason}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Missing Pokémon section (only for complete PC box reads) */}
          {effectiveMissing.length > 0 && (
            <section aria-label="Missing Pokémon review" className="space-y-2.5 rounded-xl border border-rose-200 bg-rose-50/60 p-3.5 lab:rounded-[14px] lab:border-rose-300/80 lab:bg-rose-50 lab:dark:border-rose-400/35 lab:dark:bg-rose-500/12">
              <div className="flex items-start gap-2">
                <Skull className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 lab:dark:text-rose-300" aria-hidden="true" />
                <div>
                  <h3 className="text-xs font-bold text-rose-950 lab:dark:text-rose-100">
                    {plural(effectiveMissing.length, "previously matched Pokémon")} missing from this save
                  </h3>
                  <p className="text-[11px] text-rose-800/80 lab:dark:text-rose-200">
                    Choose what happened to each Pokémon. Encounter history and notes are preserved in every case.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                {effectiveMissing.map((missing) => {
                  const rec = missing.record;
                  const monEntry = rec.pokemonSlug ? bundle.pokemon[rec.pokemonSlug] : undefined;
                  const displayName = rec.nickname.trim() || monEntry?.display_name || rec.pokemonSlug || "Pokémon";
                  const currentChoice = decisions.missingChoices?.[missing.locationId];
                  return (
                    <div
                      key={missing.locationId}
                      className="ce-sheet flex flex-wrap items-center justify-between gap-2 rounded-xl p-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {monEntry && <PokemonSprite meta={bundle.meta} pokemon={monEntry} size={36} />}
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-slate-900 lab:text-[var(--ce-text)]">
                            {displayName}
                            {rec.nickname.trim() && monEntry ? (
                              <span className="ml-1 font-normal text-slate-400 lab:text-[var(--ce-text-muted)]">({monEntry.display_name})</span>
                            ) : null}
                          </div>
                          <div className="truncate text-[11px] text-slate-500 lab:text-[var(--ce-text-muted)]">
                            {formatLocName(missing.locationId)} · Lv. {rec.level ?? "?"} · was {rec.status}
                          </div>
                        </div>
                      </div>

                      <div role="group" aria-label={`Status for missing ${displayName}`} className="ce-well inline-flex rounded-lg p-0.5">
                        {(
                          [
                            { value: "dead", label: "Mark Dead", activeCls: "bg-rose-600 text-white" },
                            { value: "released", label: "Released", activeCls: "bg-amber-600 text-white" },
                            { value: "keep", label: "Keep", activeCls: "ce-btn-secondary px-2.5 py-1 text-[11px] font-semibold" },
                          ] as const
                        ).map((opt) => {
                          const active = currentChoice === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={active}
                              disabled={disabled}
                              onClick={() => setMissingChoice(missing.locationId, opt.value)}
                              className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                                active ? opt.activeCls : "text-slate-600 hover:text-slate-900 lab:text-[var(--ce-text-muted)] lab:hover:text-[var(--ce-text)]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {!plan.pcBoxesComplete && (
            <div className="ce-well flex items-start gap-2 rounded-xl px-3 py-2 text-[11px] text-slate-600 lab:text-[var(--ce-text-muted)]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 lab:text-[var(--ce-text-muted)]" aria-hidden="true" />
              <span>Partial / party-only read — boxed Pokémon are left untouched and will not trigger missing-Pokémon prompts.</span>
            </div>
          )}

          {/* Summary pills */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold tabular-nums">
            <span className="rounded-md bg-emerald-100 px-2.5 py-0.5 text-emerald-800 lab:border lab:border-emerald-300/70 lab:bg-emerald-50 lab:dark:border-emerald-400/35 lab:dark:bg-emerald-500/15 lab:dark:text-emerald-200">+{plan.addedCount} new</span>
            <span className="rounded-md bg-indigo-100 px-2.5 py-0.5 text-indigo-800 lab:border lab:border-[var(--ce-accent-border)] lab:bg-[var(--ce-accent-soft)] lab:text-[var(--ce-accent-text)]">~{plan.updatedCount} updated</span>
            <span className="rounded-md bg-slate-100 px-2.5 py-0.5 text-slate-600 lab:border lab:border-[var(--ce-border)] lab:bg-[var(--ce-well)] lab:text-[var(--ce-text-muted)]">{plan.unchangedCount} unchanged</span>
            {plan.lockedFieldsPreservedCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-amber-900 lab:dark:border-amber-400/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-200">
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>{plural(plan.lockedFieldsPreservedCount, "locked field")} preserved</span>
              </span>
            )}
            {plan.badgesToMark.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2.5 py-0.5 text-amber-900 lab:border lab:border-amber-300/80 lab:bg-amber-50 lab:dark:border-amber-400/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-200">
                <Award className="h-3 w-3" aria-hidden="true" />
                <span>+{plural(plan.badgesToMark.length, "badge")}</span>
              </span>
            )}
            {plan.badgesToUnmark.length > 0 && decisions.rollbackAction === "accept-save" && (
              <span className="inline-flex items-center gap-1 rounded-md bg-rose-100 px-2.5 py-0.5 text-rose-800 lab:border lab:border-rose-300/80 lab:bg-rose-50 lab:dark:border-rose-400/35 lab:dark:bg-rose-500/15 lab:dark:text-rose-200">
                <Award className="h-3 w-3" aria-hidden="true" />
                <span>−{plural(plan.badgesToUnmark.length, "badge")}</span>
              </span>
            )}
            {plan.storyBossesToMark.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-100/80 px-2.5 py-0.5 text-amber-900 lab:border lab:border-amber-300/80 lab:bg-amber-50 lab:dark:border-amber-400/35 lab:dark:bg-amber-500/15 lab:dark:text-amber-200">
                <span>+{plural(plan.storyBossesToMark.length, "prior boss")}</span>
              </span>
            )}
          </div>

          {/* Diff list */}
          {showDiffList && (
            plan.items.length === 0 ? (
              <div className="ce-well rounded-xl px-4 py-6 text-center text-xs text-slate-500 lab:text-[var(--ce-text-muted)]">
                No matching Pokémon found in this save file.
              </div>
            ) : (
              <div className="ce-sheet max-h-72 divide-y divide-slate-100 overflow-y-auto lab:divide-[var(--ce-border)]">
                {plan.items.map((item) => {
                  const pokemon = item.record.pokemonSlug ? bundle.pokemon[item.record.pokemonSlug] : null;
                  if (!pokemon) return null;
                  const matchChoice = decisions.matchChoices?.[item.id];
                  const isMatchedViaReview = Boolean(matchChoice && matchChoice !== "new");
                  const currentLocId = isMatchedViaReview
                    ? matchChoice!
                    : (decisions.locationOverrides?.[item.id] ?? item.record.locationId);
                  const locLabel = currentLocId === STARTER_LOCATION_ID
                    ? "Starter"
                    : bundle.locations[currentLocId]?.name ?? item.customLocationName ?? titleCaseSlug(currentLocId);
                  return (
                    <div
                      key={item.id}
                      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 52px" }}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={36} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-semibold text-slate-900 lab:text-[var(--ce-text)]">
                              {item.record.nickname || pokemon.display_name}
                            </span>
                            {item.record.nickname && <span className="text-[11px] text-slate-400 lab:text-[var(--ce-text-muted)]">({pokemon.display_name})</span>}
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${DIFF_BADGE_CLS[isMatchedViaReview ? "updated" : item.kind] ?? DIFF_BADGE_CLS.unchanged}`}>
                              {isMatchedViaReview ? "matched" : item.kind}
                            </span>
                            {item.record.status === "dead" && (
                              <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 uppercase lab:bg-rose-50 lab:text-rose-800 lab:dark:bg-rose-500/15 lab:dark:text-rose-200">Dead</span>
                            )}
                            {item.lockedFieldsPreserved.length > 0 && (
                              <span
                                title={`Preserved locked fields: ${item.lockedFieldsPreserved.map((f) => LOCKABLE_FIELD_LABELS[f]).join(", ")}`}
                                className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 lab:bg-amber-50 lab:text-amber-950 lab:dark:bg-amber-500/15 lab:dark:text-amber-200"
                              >
                                <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                                <span>{item.lockedFieldsPreserved.map((f) => LOCKABLE_FIELD_LABELS[f]).join(", ")}</span>
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11px] text-slate-500 lab:text-[var(--ce-text-muted)]">
                            Lv. {item.record.level ?? "?"}
                            {item.record.nature ? ` · ${titleCaseSlug(item.record.nature)}` : ""}
                            {item.record.ability ? ` · ${titleCaseSlug(item.record.ability)}` : ""}
                            {item.changes.length > 0 && item.kind === "updated" ? ` · ${item.changes.join(", ")}` : ""}
                          </div>
                        </div>
                      </div>
                      {item.kind === "added" && !isMatchedViaReview ? (
                        <select
                          aria-label={`Location for ${item.record.nickname || pokemon.display_name}`}
                          disabled={disabled}
                          value={currentLocId}
                          onChange={(e) => setLocationOverride(item.id, e.target.value)}
                          className="ce-input max-w-[170px] truncate px-2 py-1 text-[11px] disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {item.needsCustomLocation && (
                            <option value={item.record.locationId}>{item.customLocationName ?? "Custom location"}</option>
                          )}
                          <option value={STARTER_LOCATION_ID}>Starter</option>
                          {availableLocations.map((loc) => (
                            <option key={loc.id} value={loc.id}>{loc.name}</option>
                          ))}
                        </select>
                      ) : (
                        <span className="shrink-0 text-[11px] text-slate-400 lab:text-[var(--ce-text-muted)]">{locLabel}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          )}
        </>
      )}

      {validationError && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 lab:rounded-lg lab:border-rose-300/80 lab:dark:border-rose-400/35 lab:dark:bg-rose-500/15 lab:dark:text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 lab:dark:text-rose-300" aria-hidden="true" />
          <span>{validationError}</span>
        </div>
      )}
    </div>
  );
}
