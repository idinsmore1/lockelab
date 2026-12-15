import type { ReactElement } from "react";
import { titleCaseSlug } from "../data/format";
import type { GameBundle } from "../types/bundle";
import type { EncounterRecord, PokemonStatus, RunState } from "../types/run";
import { PokemonBoxIcon } from "./PokemonSprite";
import { FOCUS_RING } from "./ui";

export interface SelectableRosterItem<TMember> {
  locationId: string;
  pokemonSlug: string;
  nickname: string;
  speciesName: string;
  level: number | null;
  status: PokemonStatus;
  member: TMember;
}

const STATUS_RANK: Record<string, number> = {
  party: 0,
  box: 1,
};

/**
 * Collects caught Pokémon from `run.encounters` not in `excludeLocationIds`,
 * sorted by party → box → other, then descending level.
 */
export function collectSelectableRoster<TMember>(
  bundle: GameBundle,
  run: Pick<RunState, "encounters">,
  excludeLocationIds: ReadonlySet<string>,
  mapMember: (locationId: string, record: EncounterRecord) => TMember,
): Array<SelectableRosterItem<TMember>> {
  return Object.entries(run.encounters)
    .filter(([locId, rec]) => rec.outcome === "caught" && Boolean(rec.pokemonSlug) && !excludeLocationIds.has(locId))
    .map(([locationId, rec]) => ({
      locationId,
      pokemonSlug: rec.pokemonSlug!,
      nickname: rec.nickname.trim(),
      speciesName: bundle.pokemon[rec.pokemonSlug!]?.display_name ?? titleCaseSlug(rec.pokemonSlug!),
      level: rec.level,
      status: rec.status,
      member: mapMember(locationId, rec),
    }))
    .sort((a, b) => (STATUS_RANK[a.status] ?? 2) - (STATUS_RANK[b.status] ?? 2) || (b.level ?? 0) - (a.level ?? 0));
}

export function RosterTeamPickerDrawer<TMember>({
  bundle,
  availableRoster,
  teamLength,
  maxTeamSize = 6,
  addPrompt,
  swapPrompt = "Click a Pokémon to swap into Slot 6",
  showRipBadge = false,
  scrollContainerClassName,
  containerClassName = "p-3",
  buttonClassName = "px-2 py-1",
  onPick,
}: {
  bundle: GameBundle;
  availableRoster: ReadonlyArray<SelectableRosterItem<TMember>>;
  teamLength: number;
  maxTeamSize?: number;
  addPrompt: string;
  swapPrompt?: string;
  showRipBadge?: boolean;
  scrollContainerClassName?: string;
  containerClassName?: string;
  buttonClassName?: string;
  onPick: (member: TMember) => void;
}): ReactElement | null {
  if (availableRoster.length === 0) return null;

  const chips = (
    <div className="flex flex-wrap gap-1.5">
      {availableRoster.map((item) => (
        <button
          key={item.locationId}
          type="button"
          onClick={() => onPick(item.member)}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white ${buttonClassName} text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/60 ${FOCUS_RING}`}
        >
          {bundle.pokemon[item.pokemonSlug] && <PokemonBoxIcon pokemon={bundle.pokemon[item.pokemonSlug]} />}
          <span>{item.nickname ? `${item.nickname} (${item.speciesName})` : item.speciesName}</span>
          {item.level !== null && <span className="text-[11px] text-slate-400 tabular-nums">Lv.{item.level}</span>}
          {showRipBadge && item.status === "dead" && <span className="text-[10px] font-semibold text-rose-600">RIP</span>}
        </button>
      ))}
    </div>
  );

  return (
    <div className={`space-y-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 ${containerClassName}`}>
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-800">{teamLength >= maxTeamSize ? swapPrompt : addPrompt}</span>
        <span className="text-[11px] text-slate-500">{availableRoster.length} available</span>
      </div>
      {scrollContainerClassName ? <div className={scrollContainerClassName}>{chips}</div> : chips}
    </div>
  );
}
