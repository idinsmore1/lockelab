import type { ReactElement } from "react";
import { Pencil, Skull, Star } from "lucide-react";
import { titleCaseSlug } from "../data/format";
import type { GameBundle } from "../types/bundle";
import type { RunState, TabKind, TrainerProgress } from "../types/run";
import { PokemonBoxIcon } from "./PokemonSprite";
import { FOCUS_RING, HoverTooltip } from "./ui";

export interface WinningTeamStripProps {
  bundle: GameBundle;
  run: RunState;
  progress: TrainerProgress | undefined;
  variant: "tiles" | "avatars";
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onEditTeam: () => void;
  showNotes?: boolean;
  className?: string;
}

interface ResolvedMember {
  locId: string;
  slug: string;
  displayName: string;
  label: string;
  isNicknamed: boolean;
  isMvp: boolean;
  isFallen: boolean;
  mon: GameBundle["pokemon"][string] | undefined;
}

function resolveMembers(bundle: GameBundle, run: RunState, progress: TrainerProgress | undefined): ResolvedMember[] {
  const ids = progress?.teamLocationIds ?? [];
  const out: ResolvedMember[] = [];
  for (const locId of ids) {
    const rec = run.encounters[locId];
    if (!rec?.pokemonSlug) continue;
    const slug = rec.pokemonSlug;
    const mon = bundle.pokemon[slug];
    const displayName = mon?.display_name ?? titleCaseSlug(slug);
    const nick = rec.nickname.trim();
    out.push({
      locId,
      slug,
      displayName,
      label: nick || displayName,
      isNicknamed: Boolean(nick && nick !== displayName),
      isMvp: progress?.mvpLocationId === locId,
      isFallen: progress?.fallenLocationIds?.includes(locId) ?? false,
      mon,
    });
  }
  return out;
}

function memberToneClass(isMvp: boolean, isFallen: boolean): string {
  if (isMvp) return "border-amber-300 bg-amber-50/80 text-amber-900 hover:border-amber-400";
  if (isFallen) return "border-rose-300 bg-rose-50/80 text-rose-800 hover:border-rose-400";
  return "border-slate-200 bg-slate-50/75 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/50";
}

function buildTooltipText(m: ResolvedMember): string {
  const parts: string[] = [];
  if (m.isNicknamed) parts.push(m.displayName);
  if (m.isMvp) parts.push("MVP");
  if (m.isFallen) parts.push("Fainted in this fight");
  return parts.length > 0 ? parts.join(" · ") : m.displayName;
}

/**
 * Shared winning-team display for Bosses, Trainer detail, and Hall of Fame rows.
 * - `tiles`: 6-slot mini tile strip (header row + balanced 3×2 mobile / 6×1 desktop grid).
 * - `avatars`: ultra-compact single-row sprite badges with hover tooltips.
 */
export function WinningTeamStrip({
  bundle,
  run,
  progress,
  variant,
  onOpenTab,
  onEditTeam,
  showNotes = false,
  className = "",
}: WinningTeamStripProps): ReactElement {
  const members = resolveMembers(bundle, run, progress);
  const notes = showNotes ? progress?.notes?.trim() : "";

  if (variant === "avatars") {
    return (
      <div className={`flex flex-wrap items-center gap-1.5 sm:flex-nowrap ${className}`}>
        {members.length > 0 ? (
          <div className="flex items-center gap-1">
            {members.map((m) => (
              <HoverTooltip
                key={m.locId}
                heading={m.label}
                text={buildTooltipText(m)}
              >
                <button
                  type="button"
                  onClick={() => onOpenTab("pokemon", m.slug, m.displayName)}
                  aria-label={`${m.label} (${buildTooltipText(m)})`}
                  className={`relative inline-flex h-8 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md border transition ${memberToneClass(m.isMvp, m.isFallen)} ${FOCUS_RING}`}
                >
                  {m.mon ? (
                    <PokemonBoxIcon pokemon={m.mon} showTitle={false} className="h-7 w-[34px]" />
                  ) : (
                    <span className="text-[10px] font-bold">{m.label.slice(0, 2)}</span>
                  )}
                  {(m.isMvp || m.isFallen) && (
                    <span className="pointer-events-none absolute -top-1 -right-1 flex items-center gap-0.5 rounded-full bg-white px-0.5 py-0.5 shadow-xs ring-1 ring-slate-200/80">
                      {m.isMvp && <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-500" aria-hidden="true" />}
                      {m.isFallen && <Skull className="h-2.5 w-2.5 text-rose-600" aria-hidden="true" />}
                    </span>
                  )}
                </button>
              </HoverTooltip>
            ))}
          </div>
        ) : (
          <span className="text-[11px] text-slate-400">No team logged</span>
        )}
        <button
          type="button"
          onClick={onEditTeam}
          className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium whitespace-nowrap text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 ${FOCUS_RING}`}
        >
          <Pencil className="h-2.5 w-2.5" aria-hidden="true" />
          <span>{members.length > 0 ? "Edit" : "Log team"}</span>
        </button>
      </div>
    );
  }

  return (
    <div className={`space-y-2 border-t border-slate-100 pt-2.5 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[11px] font-semibold tracking-wider whitespace-nowrap text-slate-500 uppercase">
            Winning Team
          </span>
          {members.length === 0 && <span className="text-xs text-slate-400">Not logged yet</span>}
          {notes && <span className="truncate text-xs text-slate-500 italic">— {notes}</span>}
        </div>
        <button
          type="button"
          onClick={onEditTeam}
          className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 ${FOCUS_RING}`}
        >
          <Pencil className="h-3 w-3" aria-hidden="true" />
          <span>{members.length > 0 ? "Edit team" : "Log team"}</span>
        </button>
      </div>

      {members.length > 0 && (
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
          {members.map((m) => (
            <button
              key={m.locId}
              type="button"
              onClick={() => onOpenTab("pokemon", m.slug, m.displayName)}
              title={`${m.label}${m.isNicknamed ? ` (${m.displayName})` : ""}${m.isMvp ? " · MVP" : ""}${m.isFallen ? " · Fainted" : ""}`}
              className={`relative flex min-w-0 cursor-pointer flex-col items-center justify-center rounded-lg border px-1.5 py-1.5 text-center transition ${memberToneClass(m.isMvp, m.isFallen)} ${FOCUS_RING}`}
            >
              {(m.isMvp || m.isFallen) && (
                <span className="pointer-events-none absolute top-1 right-1 flex items-center gap-0.5">
                  {m.isMvp && <Star className="h-3 w-3 fill-amber-400 text-amber-500" aria-label="MVP" />}
                  {m.isFallen && <Skull className="h-3 w-3 text-rose-600" aria-label="Fainted in this fight" />}
                </span>
              )}
              {m.mon && <PokemonBoxIcon pokemon={m.mon} showTitle={false} className="h-9 w-[42px]" />}
              <span className="mt-0.5 w-full truncate text-[11px] leading-tight font-semibold">
                {m.label}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
