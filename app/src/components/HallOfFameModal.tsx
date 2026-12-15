import { useMemo, useState, type ReactElement } from "react";
import { ArrowRight, Download, Plus, Skull, Trophy, X } from "lucide-react";
import { getBadgesEarned, type DerivedDexIndex } from "../data/dex";
import { titleCaseSlug } from "../data/format";
import { buildDefaultHallOfFameTeam, DEFAULT_WINNING_RUN_EXPORT_OPTIONS, type WinningRunExportOptions } from "../data/winningRunExport";
import type { GameBundle } from "../types/bundle";
import { formatRuleToken } from "../data/rulesets";
import { type HallOfFameMember, type HallOfFameRecord, type RunState } from "../types/run";
import { ModalShell } from "./ModalShell";
import { PokemonBoxIcon } from "./PokemonSprite";
import { TypeBadge } from "./TypeBadge";
import { FOCUS_RING } from "./ui";

export interface HallOfFameModalProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  championTrainerId: string | null;
  onSaveAndView: (record: HallOfFameRecord, exportOptions: WinningRunExportOptions | null) => void;
  onClose: () => void;
}

const MAX_TEAM_SIZE = 6;
const EXPORT_TOGGLES: Array<{ key: keyof WinningRunExportOptions; label: string }> = [
  { key: "includeBuilds", label: "Include movesets, abilities, natures & held items" },
  { key: "includeBosses", label: "Include boss-by-boss winning teams & MVPs" },
  { key: "includeDeaths", label: "Include graveyard / death log" },
];

export function HallOfFameModal({ bundle, dexIndex, run, championTrainerId, onSaveAndView, onClose }: HallOfFameModalProps): ReactElement {
  const existingHof = run.hallOfFame;
  const [team, setTeam] = useState<HallOfFameMember[]>(() => existingHof?.team.length ? existingHof.team : buildDefaultHallOfFameTeam(run));
  const [notes, setNotes] = useState<string>(existingHof?.notes ?? "");
  const [showRosterPicker, setShowRosterPicker] = useState(false);
  const [exportOptions, setExportOptions] = useState<WinningRunExportOptions>(DEFAULT_WINNING_RUN_EXPORT_OPTIONS);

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
          survivedGauntlet: rec.status !== "dead",
          ability: rec.ability ?? null,
          nature: rec.nature ?? null,
          heldItem: rec.heldItem ?? null,
          moves: rec.moves ? [...rec.moves] : [],
        } satisfies HallOfFameMember,
      }))
      .sort((a, b) => rank(a.status) - rank(b.status) || (b.level ?? 0) - (a.level ?? 0));
  }, [bundle.pokemon, run.encounters, teamLocationSet]);

  const { badgesEarned, totalBadges, caughtCount, totalDeaths } = useMemo(() => {
    let caught = 0;
    let dead = 0;
    for (const rec of Object.values(run.encounters)) {
      if (rec.outcome === "caught" && rec.pokemonSlug) {
        caught += 1;
        if (rec.status === "dead") dead += 1;
      }
    }
    const extraDeaths = team.filter((m) => !m.survivedGauntlet && run.encounters[m.locationId]?.status !== "dead").length;
    return {
      badgesEarned: getBadgesEarned(dexIndex, run.beatenTrainers),
      totalBadges: dexIndex.gymLeaders.length || 8,
      caughtCount: caught,
      totalDeaths: dead + extraDeaths,
    };
  }, [dexIndex, run.beatenTrainers, run.encounters, team]);

  const buildRecord = (): HallOfFameRecord => ({
    completedAt: existingHof?.completedAt ?? new Date().toISOString(),
    championTrainerId: championTrainerId ?? existingHof?.championTrainerId ?? null,
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    team,
  });

  const noTeam = team.length === 0;
  const handleSave = (opts: WinningRunExportOptions | null) => {
    if (team.length === 0) return;
    onSaveAndView(buildRecord(), opts);
  };

  const statSummary = [
    { label: "Badges", value: `${badgesEarned}/${totalBadges}`, cls: "text-slate-900" },
    { label: "Deaths", value: totalDeaths, cls: "text-rose-600" },
    { label: "Caught", value: caughtCount, cls: "text-slate-900" },
  ];

  return (
    <ModalShell
      isOpen
      onClose={onClose}
      maxWidthClass="max-w-3xl"
      titleId="hall-of-fame-modal-title"
      closeLabel="Close Hall of Fame modal"
      header={
        <div className="relative shrink-0 border-b border-amber-200/80 bg-gradient-to-r from-amber-50 via-indigo-50/50 to-emerald-50/50 px-5 py-4 sm:px-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-300/80 bg-amber-100 text-amber-600 shadow-2xs">
                <Trophy className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold tracking-wider text-amber-700 uppercase">
                  <span>Hall of Fame · Run Cleared</span>
                  <span className="text-slate-400">·</span>
                  <span className="font-semibold text-slate-600">{bundle.meta.name}</span>
                </div>
                <h2 id="hall-of-fame-modal-title" className="mt-0.5 truncate text-lg font-extrabold text-slate-900">{run.name} — Champion!</h2>
                {run.rules.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {run.rules.slice(0, 5).map((ruleSlug) => (
                      <span key={ruleSlug} className="rounded-md border border-slate-200/90 bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        {formatRuleToken(ruleSlug)?.label ?? titleCaseSlug(ruleSlug)}
                      </span>
                    ))}
                    {run.rules.length > 5 && (
                      <span className="rounded-md border border-slate-200/90 bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">+{run.rules.length - 5} more</span>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-start gap-2 self-end sm:self-start">
              <div className="grid grid-cols-3 gap-1.5 text-center">
                {statSummary.map((s) => (
                  <div key={s.label} className="rounded-lg border border-slate-200/80 bg-white/90 px-2.5 py-1.5">
                    <div className={`text-sm font-extrabold tabular-nums ${s.cls}`}>{s.value}</div>
                    <div className="text-[10px] font-medium text-slate-500">{s.label}</div>
                  </div>
                ))}
              </div>
              <button type="button" onClick={onClose} aria-label="Close Hall of Fame modal" className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/80 hover:text-slate-700 ${FOCUS_RING}`}>
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      }
      footer={
        <div className="flex w-full flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <button type="button" onClick={onClose} className={`cursor-pointer rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-500 transition hover:text-slate-900 ${FOCUS_RING}`}>
            Close &amp; keep browsing
          </button>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {noTeam && <p id="hof-empty-team-note" role="status" className="text-xs font-medium text-rose-600">Add at least one Pokémon to save.</p>}
            <button type="button" onClick={() => handleSave(null)} disabled={noTeam} aria-describedby={noTeam ? "hof-empty-team-note" : undefined} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-white ${FOCUS_RING}`}>
              <span>Save &amp; Open Hall of Fame</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => handleSave(exportOptions)} disabled={noTeam} aria-describedby={noTeam ? "hof-empty-team-note" : undefined} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-indigo-600 ${FOCUS_RING}`}>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save, Export JSON &amp; View</span>
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Final Gauntlet Team ({team.length}/{MAX_TEAM_SIZE})</h3>
            <p className="text-xs text-slate-500">Pre-filled from your active party. Click a status pill if a Pokémon fell during the Elite Four or Champion battle.</p>
          </div>
          {availableRoster.length > 0 && (
            <button type="button" onClick={() => setShowRosterPicker((p) => !p)} className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/40 ${FOCUS_RING}`}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{showRosterPicker ? "Hide Roster Picker" : "Add / Swap from Roster"}</span>
            </button>
          )}
        </div>

        {team.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-500">
            No Pokémon selected for the Hall of Fame team yet. Use &ldquo;Add / Swap from Roster&rdquo; to select your winning squad.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {team.map((member) => {
              const pokemon = bundle.pokemon[member.pokemonSlug];
              const speciesName = pokemon?.display_name ?? titleCaseSlug(member.pokemonSlug);
              const displayLabel = member.nickname.trim() || speciesName;
              const heldItemLabel = member.heldItem ? (bundle.items[member.heldItem]?.name ?? titleCaseSlug(member.heldItem)) : null;

              return (
                <div key={member.locationId} className={`relative flex flex-col justify-between gap-2.5 rounded-xl border p-3 transition ${member.survivedGauntlet ? "border-slate-200 bg-slate-50/60" : "border-rose-200 bg-rose-50/50"}`}>
                  <button type="button" onClick={() => setTeam((p) => p.filter((m) => m.locationId !== member.locationId))} title={`Remove ${displayLabel} from Hall of Fame team`} aria-label={`Remove ${displayLabel}`} className={`absolute top-2 right-2 cursor-pointer rounded p-0.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 ${FOCUS_RING}`}>
                    <X className="h-3 w-3" />
                  </button>
                  <div className="flex items-start gap-2.5 pr-4">
                    <div className="shrink-0">
                      {pokemon ? <PokemonBoxIcon pokemon={pokemon} /> : (
                        <div className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-200 text-[10px] font-bold text-slate-600">{speciesName.slice(0, 2).toUpperCase()}</div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="truncate text-xs font-bold text-slate-900">{displayLabel}</span>
                        {member.level !== null && <span className="shrink-0 font-mono text-[11px] font-semibold text-slate-500 tabular-nums">Lv.{member.level}</span>}
                      </div>
                      {member.nickname.trim() && <div className="truncate text-[11px] text-slate-500">{speciesName}</div>}
                      {pokemon && pokemon.types.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">{pokemon.types.map((t) => <TypeBadge key={t} type={t} size="xs" />)}</div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2 text-[11px]">
                    <span className="truncate text-slate-500">{heldItemLabel ?? "No held item"}</span>
                    <button
                      type="button"
                      onClick={() => setTeam((prev) => prev.map((m) => (m.locationId === member.locationId ? { ...m, survivedGauntlet: !m.survivedGauntlet } : m)))}
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${FOCUS_RING} ${member.survivedGauntlet ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200" : "bg-rose-100 text-rose-700 hover:bg-rose-200"}`}
                    >
                      {!member.survivedGauntlet && <Skull className="h-3 w-3" aria-hidden="true" />}
                      <span>{member.survivedGauntlet ? "Survived" : "Fell in E4"}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {showRosterPicker && availableRoster.length > 0 && (
          <div className="space-y-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800">{team.length >= MAX_TEAM_SIZE ? "Click a Pokémon to swap into Slot 6" : "Click a Pokémon to add to the Hall of Fame team"}</span>
              <span className="text-[11px] text-slate-500">{availableRoster.length} available</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {availableRoster.map((item) => (
                <button
                  key={item.locationId}
                  type="button"
                  onClick={() => setTeam((prev) => (prev.length >= MAX_TEAM_SIZE ? [...prev.slice(0, MAX_TEAM_SIZE - 1), item.member] : [...prev, item.member]))}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/60 ${FOCUS_RING}`}
                >
                  {bundle.pokemon[item.pokemonSlug] && <PokemonBoxIcon pokemon={bundle.pokemon[item.pokemonSlug]} />}
                  <span>{item.nickname ? `${item.nickname} (${item.speciesName})` : item.speciesName}</span>
                  {item.level !== null && <span className="text-[11px] text-slate-400 tabular-nums">Lv.{item.level}</span>}
                  {item.status === "dead" && <span className="text-[10px] font-semibold text-rose-600">RIP</span>}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="hof-modal-notes" className="block text-xs font-semibold text-slate-700">Champion Run Notes (optional)</label>
            <textarea
              id="hof-modal-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Weavile swept Cynthia's Garchomp after Togekiss set up Encore..."
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700">Stats Export Options (<code className="font-mono text-[11px]">lockelab-run-summary/v1</code>)</div>
            <div className="space-y-1.5 text-xs text-slate-600">
              {EXPORT_TOGGLES.map(({ key, label }) => (
                <label key={key} className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={exportOptions[key]}
                    onChange={(e) => setExportOptions((prev) => ({ ...prev, [key]: e.target.checked }))}
                    className="h-3.5 w-3.5 rounded accent-indigo-600"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
