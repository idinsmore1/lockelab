import { lazy, memo, Suspense, useMemo, useRef, useState, type ChangeEvent, type ReactElement, type ReactNode } from "react";
import { AlertTriangle, Download, SlidersHorizontal, Upload } from "lucide-react";
import { formatTrainerDisplayName, getActiveLevelCap, getLocationDisplayName, getNextBoss, getTypeEffectiveness, type DerivedDexIndex } from "../data/dex";
import { titleCaseSlug } from "../data/format";
import { calculateActualStats } from "../data/stats";
import { sortPartyByOrder } from "../state/runStore";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, LocationEntry, PokemonEntry } from "../types/bundle";
import { isStarterLocationId, type EncounterRecord, type PokemonStatus, type RunState, type TabDescriptor, type TabKind } from "../types/run";
import { PokemonBoxIcon } from "./PokemonSprite";
import { TypeBadge } from "./TypeBadge";

const RosterInspectorCard = lazy(() => import("./RosterInspectorCard").then((m) => ({ default: m.RosterInspectorCard })));

export interface SidebarProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  activeTab: TabDescriptor;
  selectedRosterLocationId?: string | null;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onEditPokemonSet?: (locationId: string) => void;
  onSetPokemonStatus?: (locationId: string, status: PokemonStatus, deathNote?: string) => void;
  onSwapPartyMember?: (incomingLocationId: string, outgoingLocationId: string) => void;
  onEvolvePokemon?: (locationId: string, newPokemonSlug: string) => void;
  onOpenEncounterModal?: (locationId: string) => void;
  onOpenCalc?: () => void;
  onExportRun: () => void;
  onExportAllRuns?: () => void;
  runCount?: number;
  onImportRunFile: (file: File) => void;
}

const toTitleCase = (slug: string) => titleCaseSlug(slug, /[-_\s]+/);
const capitalize = (v: string) => (v ? v.charAt(0).toUpperCase() + v.slice(1) : "");
const joinList = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : items.length === 2 ? `${items[0]} and ${items[1]}` : `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`);

function buildTypeMatchupNote(bundle: GameBundle, pokemon: PokemonEntry, specialtyType: string | null): string | null {
  if (!specialtyType || pokemon.types.length === 0) return null;
  const spec = capitalize(specialtyType);
  const buckets = { se: [] as string[], neutral: [] as string[], resisted: [] as string[], immune: [] as string[] };
  for (const t of pokemon.types) {
    const mult = getTypeEffectiveness(bundle, t, [specialtyType]);
    (mult === 0 ? buckets.immune : mult > 1 ? buckets.se : mult < 1 ? buckets.resisted : buckets.neutral).push(capitalize(t));
  }
  const both = (arr: string[]) => (arr.length === 2 && pokemon.types.length === 2 ? "both " : "");
  if (buckets.se.length > 0) return `${pokemon.display_name}'s ${joinList(buckets.se)} moves are ${both(buckets.se)}super effective against ${spec}.`;
  if (buckets.resisted.length === pokemon.types.length) return `${pokemon.display_name}'s ${joinList(buckets.resisted)} moves are ${both(buckets.resisted)}resisted by ${spec}.`;
  if (buckets.immune.length === pokemon.types.length) return `${pokemon.display_name}'s ${joinList(buckets.immune)} moves have no effect on ${spec}.`;
  if (buckets.neutral.length > 0 && (buckets.resisted.length > 0 || buckets.immune.length > 0)) {
    const weak = buckets.immune.length > 0 ? `${joinList(buckets.immune)} ${buckets.immune.length === 1 ? "has" : "have"} no effect on ${spec}` : `${joinList(buckets.resisted)} ${buckets.resisted.length === 1 ? "is" : "are"} resisted`;
    return `${pokemon.display_name}'s ${joinList(buckets.neutral)} moves hit ${spec} neutrally, while ${weak}.`;
  }
  return `${pokemon.display_name}'s ${joinList(buckets.neutral)} moves hit ${spec} for neutral damage.`;
}

const STATUS_PRIORITY: Record<EncounterRecord["status"], number> = { party: 0, box: 1, dead: 2 };

function findRunEncounterForFamily(dexIndex: DerivedDexIndex, run: RunState, pokemonSlug: string): EncounterRecord | null {
  const caught = Object.values(run.encounters).filter((r): r is EncounterRecord & { pokemonSlug: string } => r.outcome === "caught" && Boolean(r.pokemonSlug));
  const byPrio = (a: EncounterRecord, b: EncounterRecord) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
  const exact = caught.filter((r) => r.pokemonSlug === pokemonSlug).sort(byPrio);
  if (exact.length > 0) return exact[0];
  const root = dexIndex.familyRootByPokemon[pokemonSlug] ?? pokemonSlug;
  return caught.filter((r) => (dexIndex.familyRootByPokemon[r.pokemonSlug] ?? r.pokemonSlug) === root).sort(byPrio)[0] ?? null;
}

function SidebarCard({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  );
}

function RosterListItem({ record, bundle, onOpenTab, onEditPokemonSet }: {
  record: EncounterRecord; bundle: GameBundle; onOpenTab: SidebarProps["onOpenTab"]; onEditPokemonSet: SidebarProps["onEditPokemonSet"];
}): ReactElement {
  const slug = record.pokemonSlug ?? "";
  const species = bundle.pokemon[slug];
  const displayName = species?.display_name ?? slug;
  const nickname = record.nickname.trim();
  return (
    <li className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
      <button type="button" onClick={() => onOpenTab("pokemon", slug, displayName)} title={displayName} className="group flex min-w-0 items-center gap-2 text-left text-sm">
        {species && <PokemonBoxIcon pokemon={species} fallback={nickname ? <span className="text-slate-500 group-hover:text-indigo-700 group-hover:underline">{displayName}</span> : null} />}
        <span className="truncate font-semibold text-slate-900 group-hover:text-indigo-700 group-hover:underline">{nickname || displayName}</span>
      </button>
      <div className="flex shrink-0 items-center gap-1.5">
        {record.level !== null && <span className="text-xs font-medium text-slate-600 tabular-nums">Lv. {record.level}</span>}
        {onEditPokemonSet && (
          <button type="button" onClick={() => onEditPokemonSet(record.locationId)} title="Edit moves & stats" aria-label={`Edit moves and stats for ${nickname || displayName}`} className="cursor-pointer rounded p-2 md:p-1 text-slate-400 transition hover:bg-slate-50 hover:text-indigo-700">
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </li>
  );
}

function InYourRunCard({ bundle, run, activeSlug, encounter, onOpenTab, onEditPokemonSet }: {
  bundle: GameBundle; run: RunState; activeSlug: string; encounter: EncounterRecord | null;
  onOpenTab: SidebarProps["onOpenTab"]; onEditPokemonSet?: SidebarProps["onEditPokemonSet"];
}): ReactElement {
  if (!encounter?.pokemonSlug) return <SidebarCard title="In your run"><p className="mt-2 text-xs text-slate-500">Not caught in this run yet.</p></SidebarCard>;
  const caughtEntry = bundle.pokemon[encounter.pokemonSlug];
  const speciesName = caughtEntry?.display_name ?? toTitleCase(encounter.pokemonSlug);
  const displayLabel = encounter.nickname ? (encounter.pokemonSlug === activeSlug ? encounter.nickname : `${encounter.nickname} (${speciesName})`) : speciesName;
  const caughtLocationName = getLocationDisplayName(bundle, run, encounter.locationId);
  const metaTags = [
    encounter.nature ? (bundle.natures[encounter.nature]?.name ?? toTitleCase(encounter.nature)) : null,
    encounter.ability ? (bundle.abilities[encounter.ability]?.name ?? toTitleCase(encounter.ability)) : null,
    encounter.heldItem ? `@ ${bundle.items[encounter.heldItem]?.name ?? toTitleCase(encounter.heldItem)}` : null,
  ].filter((t): t is string => Boolean(t));
  const caughtMoves = (encounter.moves ?? []).filter(Boolean);
  const stats = caughtEntry && encounter.level !== null
    ? calculateActualStats(caughtEntry.base_stats, encounter.level, encounter.nature ? bundle.natures[encounter.nature] : undefined, encounter.ivs, encounter.evs)
    : null;

  return (
    <SidebarCard title="In your run">
      <div className="mt-2 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className={`text-sm font-semibold ${encounter.status === "dead" ? "text-red-700" : "text-slate-900"}`}>
              {displayLabel}{encounter.level !== null ? `, Lv. ${encounter.level}` : ""}, {encounter.status === "party" ? "in party" : encounter.status === "box" ? "in box" : "dead"}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {isStarterLocationId(encounter.locationId) ? "Starter Pokémon" : encounter.locationId in bundle.locations ? (
                <>Caught on <button type="button" onClick={() => onOpenTab("location", encounter.locationId, caughtLocationName)} className="cursor-pointer font-medium text-indigo-700 hover:text-indigo-900 hover:underline">{caughtLocationName}</button></>
              ) : (<>Met at <span className="font-medium text-slate-700">{caughtLocationName}</span></>)}
            </p>
          </div>
          {onEditPokemonSet && (
            <button type="button" onClick={() => onEditPokemonSet(encounter.locationId)} className="shrink-0 cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-50">Edit set</button>
          )}
        </div>
        {metaTags.length > 0 && (
          <div className="flex flex-wrap gap-1 text-[11px] text-slate-600">
            {metaTags.map((tag) => <span key={tag} className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium">{tag}</span>)}
          </div>
        )}
        {caughtMoves.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {caughtMoves.map((moveSlug, idx) => {
              const m = bundle.moves[moveSlug];
              const mName = m?.name ?? toTitleCase(moveSlug);
              return (
                <button key={`${moveSlug}-${idx}`} type="button" onClick={() => onOpenTab("move", moveSlug, mName)} className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-800 hover:border-indigo-300 hover:text-indigo-700">
                  {m && <TypeBadge type={m.type} size="xs" />}<span>{mName}</span>
                </button>
              );
            })}
          </div>
        )}
        {stats && (
          <div className="grid grid-cols-6 gap-1 rounded-md border border-slate-200/80 bg-slate-50/70 px-2 py-1 text-center text-[10px] tabular-nums">
            {([["HP", stats.hp], ["Atk", stats.attack], ["Def", stats.defense], ["SpA", stats.sp_atk], ["SpD", stats.sp_def], ["Spe", stats.speed]] as const).map(([lbl, val]) => (
              <div key={lbl}><div className="text-slate-400">{lbl}</div><div className="font-semibold text-slate-800">{val}</div></div>
            ))}
          </div>
        )}
      </div>
    </SidebarCard>
  );
}

function NearbyCard({ bundle, run, location, onOpenTab }: { bundle: GameBundle; run: RunState; location: LocationEntry; onOpenTab: SidebarProps["onOpenTab"] }): ReactElement {
  return (
    <SidebarCard title="Nearby">
      {location.nearby.length === 0 ? <p className="mt-2.5 text-xs text-slate-500">No adjacent locations listed.</p> : (
        <ul className="mt-2.5 divide-y divide-slate-100">
          {location.nearby.map((item) => {
            const target = bundle.locations[item.location_id];
            const label = target?.name ?? item.location_id;
            const dir = item.direction?.trim() ? capitalize(item.direction.trim()) : null;
            const isOpen = Boolean(target?.is_encounter_area) && !(item.location_id in run.encounters);
            const metaParts = [dir, isOpen ? "encounter open" : null].filter(Boolean);
            return (
              <li key={`${item.location_id}-${item.direction ?? ""}`} className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0">
                <button type="button" onClick={() => onOpenTab("location", item.location_id, label)} className="text-left text-sm font-medium text-indigo-700 hover:text-indigo-900 hover:underline">{label}</button>
                {metaParts.length > 0 && <span className={`shrink-0 text-right text-xs ${isOpen ? "font-medium text-slate-600" : "text-slate-500"}`}>{metaParts.join(", ")}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </SidebarCard>
  );
}

function SidebarImpl({
  bundle, dexIndex, run, activeTab, selectedRosterLocationId = null, onOpenTab, onEditPokemonSet,
  onSetPokemonStatus, onSwapPartyMember, onEvolvePokemon, onOpenEncounterModal, onOpenCalc,
  onExportRun, onExportAllRuns, runCount = 1, onImportRunFile,
}: SidebarProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isGraveyardDropActive, setIsGraveyardDropActive] = useState(false);

  const { party, box, graveyard } = useMemo(() => {
    const p: EncounterRecord[] = [];
    const b: EncounterRecord[] = [];
    const d: EncounterRecord[] = [];
    for (const r of Object.values(run.encounters)) {
      if (r.outcome !== "caught" || !r.pokemonSlug) continue;
      (r.status === "party" ? p : r.status === "box" ? b : d).push(r);
    }
    const byCaught = (a: EncounterRecord, c: EncounterRecord) => a.caughtAt.localeCompare(c.caughtAt);
    return { party: sortPartyByOrder(p, run.partyOrder), box: [...b].sort(byCaught), graveyard: [...d].sort(byCaught) };
  }, [run.encounters, run.partyOrder]);

  const nextBoss = useMemo(() => getNextBoss(dexIndex, run.beatenTrainers), [dexIndex, run.beatenTrainers]);
  const levelCap = useMemo(() => getActiveLevelCap(dexIndex, run.beatenTrainers, { bundle, run }), [bundle, dexIndex, run]);
  const overCapMembers = useMemo(() => (levelCap === null ? [] : party.filter((r) => r.level !== null && r.level > levelCap)), [party, levelCap]);

  const viewedPokemon = activeTab.kind === "pokemon" ? bundle.pokemon[activeTab.slug] : undefined;
  const viewedRunEnc = useMemo(() => (activeTab.kind === "pokemon" && viewedPokemon ? findRunEncounterForFamily(dexIndex, run, activeTab.slug) : null), [activeTab.kind, activeTab.slug, dexIndex, run, viewedPokemon]);
  const viewedLocation = activeTab.kind === "location" ? bundle.locations[activeTab.slug] : undefined;
  const bossLocName = nextBoss?.trainer.location_id ? (bundle.locations[nextBoss.trainer.location_id]?.name ?? null) : null;
  const matchupNote = viewedPokemon && nextBoss ? buildTypeMatchupNote(bundle, viewedPokemon, nextBoss.trainer.specialty_type) : null;

  const actionBtnCls = "inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 cursor-pointer";
  const overCapBanner = levelCap !== null && overCapMembers.length > 0 ? (
    <div className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-800">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
      <span>
        {overCapMembers.length === 1
          ? `${overCapMembers[0].nickname.trim() || bundle.pokemon[overCapMembers[0].pokemonSlug ?? ""]?.display_name || "1 Pokémon"} is over the level cap of ${levelCap}.`
          : `${overCapMembers.length} Pokémon are over the level cap of ${levelCap}.`}
      </span>
    </div>
  ) : null;

  return (
    <aside className={`ce-sidebar flex flex-col ${isCompact ? "gap-2.5" : "gap-4"}`}>
      {activeTab.kind === "pokemon" && viewedPokemon && <InYourRunCard bundle={bundle} run={run} activeSlug={activeTab.slug} encounter={viewedRunEnc} onOpenTab={onOpenTab} onEditPokemonSet={onEditPokemonSet} />}
      {activeTab.kind === "location" && viewedLocation && <NearbyCard bundle={bundle} run={run} location={viewedLocation} onOpenTab={onOpenTab} />}
      {activeTab.kind === "roster" && overCapBanner}
      {activeTab.kind === "roster" && onSetPokemonStatus && onSwapPartyMember && onEvolvePokemon && onEditPokemonSet && onOpenEncounterModal && onOpenCalc && (
        <Suspense fallback={null}>
          <RosterInspectorCard
            bundle={bundle} run={run} selectedLocationId={selectedRosterLocationId} onOpenTab={onOpenTab}
            onSetPokemonStatus={onSetPokemonStatus} onSwapPartyMember={onSwapPartyMember} onEvolvePokemon={onEvolvePokemon}
            onEditPokemonSet={onEditPokemonSet} onOpenEncounterModal={onOpenEncounterModal} onOpenCalc={onOpenCalc}
          />
        </Suspense>
      )}

      {activeTab.kind !== "roster" && (
        <SidebarCard title={activeTab.kind === "run" ? `Party, ${party.length} of 6` : "Party"}>
          {party.length === 0 ? <p className="mt-2.5 text-xs text-slate-500">No Pokémon in your party yet.</p> : (
            <ul className="mt-2.5 divide-y divide-slate-100">
              {party.map((r) => <RosterListItem key={r.locationId} record={r} bundle={bundle} onOpenTab={onOpenTab} onEditPokemonSet={onEditPokemonSet} />)}
            </ul>
          )}
          {levelCap !== null && <div className="mt-3 border-t border-slate-100 pt-2.5">{overCapBanner ?? <p className="text-xs text-slate-500">Everyone is under the level cap of {levelCap}.</p>}</div>}
        </SidebarCard>
      )}

      {activeTab.kind === "pokemon" && nextBoss && (() => {
        const label = formatTrainerDisplayName(nextBoss.trainer);
        return (
          <SidebarCard title="Next boss">
            <p className="mt-1 text-sm text-slate-700">
              <button type="button" onClick={() => onOpenTab("trainer", nextBoss.id, label)} className="font-medium text-indigo-700 hover:text-indigo-900 hover:underline">{label}</button>
              {bossLocName && <span className="text-slate-500">, {bossLocName}</span>}
            </p>
            {nextBoss.trainer.party.length > 0 && (
              <ul className="mt-2.5 divide-y divide-slate-100">
                {nextBoss.trainer.party.map((mon, idx) => {
                  const monName = bundle.pokemon[mon.pokemon_id]?.display_name ?? mon.pokemon_id;
                  return (
                    <li key={`${mon.pokemon_id}-${idx}`} className="flex items-baseline justify-between gap-2 py-1.5 text-sm first:pt-0 last:pb-0">
                      <button type="button" onClick={() => onOpenTab("pokemon", mon.pokemon_id, monName)} className="text-left text-slate-800 hover:text-indigo-700 hover:underline">{monName}</button>
                      <span className="shrink-0 text-xs text-slate-500">Lv. {mon.level}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            {matchupNote && <p className="mt-3 border-t border-slate-100 pt-2.5 text-xs leading-relaxed text-slate-600">{matchupNote}</p>}
          </SidebarCard>
        );
      })()}

      {activeTab.kind !== "roster" && (
        <>
          <SidebarCard title={`Box${box.length > 0 ? `, ${box.length}` : ""}`}>
            {box.length === 0 ? (
              <p className="mt-2.5 text-xs leading-relaxed text-slate-500">Nothing boxed yet. Pokémon you catch after your party is full will show up here.</p>
            ) : (
              <ul className="mt-2.5 divide-y divide-slate-100">
                {box.map((r) => <RosterListItem key={r.locationId} record={r} bundle={bundle} onOpenTab={onOpenTab} onEditPokemonSet={onEditPokemonSet} />)}
              </ul>
            )}
          </SidebarCard>

          <section
            onDragOver={(e) => { if (!onSetPokemonStatus) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (!isGraveyardDropActive) setIsGraveyardDropActive(true); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsGraveyardDropActive(false); }}
            onDrop={(e) => {
              setIsGraveyardDropActive(false);
              if (!onSetPokemonStatus) return;
              const locId = e.dataTransfer.getData("text/plain");
              if (locId && locId in run.encounters) { e.preventDefault(); onSetPokemonStatus(locId, "dead"); }
            }}
            className={`rounded-xl border bg-white p-4 shadow-xs transition-all ${isGraveyardDropActive ? "border-rose-400 bg-rose-50/60 ring-2 ring-rose-500/40" : "border-slate-200"}`}
          >
            <h2 className="text-sm font-semibold text-slate-900">Graveyard</h2>
            {graveyard.length === 0 ? <p className="mt-2.5 text-xs text-slate-500">No losses yet.</p> : (
              <ul className="mt-2.5 divide-y divide-slate-100">
                {graveyard.map((r) => {
                  const slug = r.pokemonSlug ?? "";
                  const displayName = bundle.pokemon[slug]?.display_name ?? slug;
                  const nick = r.nickname.trim();
                  return (
                    <li key={r.locationId} className="py-2 first:pt-0 last:pb-0">
                      <div className="text-sm text-slate-800">
                        {nick && <span className="font-semibold text-slate-900">{nick} </span>}
                        <button type="button" onClick={() => onOpenTab("pokemon", slug, displayName)} className={nick ? "text-slate-600 hover:text-indigo-700 hover:underline" : "font-semibold text-slate-900 hover:text-indigo-700 hover:underline"}>{displayName}</button>
                        {r.level !== null && <span className="text-slate-600">, Lv. {r.level}</span>}
                      </div>
                      {r.deathNote.trim() && <p className="mt-0.5 text-xs text-slate-500">{r.deathNote.trim()}</p>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      <div className="grid grid-cols-2 gap-2.5">
        <button type="button" onClick={onExportRun} className={actionBtnCls}><Download className="h-3.5 w-3.5 text-slate-500" />Export run</button>
        <button type="button" onClick={() => fileInputRef.current?.click()} className={actionBtnCls}><Upload className="h-3.5 w-3.5 text-slate-500" />Import run</button>
        {onExportAllRuns && (
          <button type="button" onClick={onExportAllRuns} className={`${actionBtnCls} col-span-2`}>
            <Download className="h-3.5 w-3.5 text-slate-500" />Export all runs{runCount > 1 ? ` (${runCount})` : ""}
          </button>
        )}
        <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={(e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; if (f) onImportRunFile(f); e.target.value = ""; }} className="hidden" aria-label="Import run JSON file" />
      </div>
    </aside>
  );
}

export const Sidebar = memo(SidebarImpl);
