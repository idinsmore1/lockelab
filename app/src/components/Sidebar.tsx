import { titleCaseSlug } from "../data/format";
import { memo, useMemo, useRef, useState, type ChangeEvent, type ReactElement } from "react";
import { AlertTriangle, Download, SlidersHorizontal, Upload } from "lucide-react";
import { PokemonBoxIcon } from "./PokemonSprite";
import { RosterInspectorCard } from "./RosterInspectorCard";
import { TypeBadge } from "./TypeBadge";
import {
  getActiveLevelCap,
  getLocationDisplayName,
  getNextBoss,
  getTypeEffectiveness,
  type DerivedDexIndex,
} from "../data/dex";
import { calculateActualStats } from "../data/stats";
import { sortPartyByOrder } from "../state/runStore";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import {
  isStarterLocationId,
  type EncounterRecord,
  type PokemonStatus,
  type RunState,
  type TabDescriptor,
  type TabKind,
} from "../types/run";

export interface SidebarProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  activeTab: TabDescriptor;
  selectedRosterLocationId?: string | null;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
  onEditPokemonSet?: (locationId: string) => void;
  onSetPokemonStatus?: (
    locationId: string,
    status: PokemonStatus,
    deathNote?: string,
  ) => void;
  onSwapPartyMember?: (
    incomingLocationId: string,
    outgoingLocationId: string,
  ) => void;
  onEvolvePokemon?: (locationId: string, newPokemonSlug: string) => void;
  onOpenEncounterModal?: (locationId: string) => void;
  onOpenCalc?: () => void;
  onExportRun: () => void;
  onImportRunFile: (file: File) => void;
}

function formatTypeLabel(typeSlug: string): string {
  if (!typeSlug) return "";
  return typeSlug.charAt(0).toUpperCase() + typeSlug.slice(1);
}

function formatDirection(direction: string | null): string | null {
  if (!direction) return null;
  const trimmed = direction.trim();
  if (!trimmed) return null;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function joinList(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/**
 * Build a concise one-line type matchup note comparing a Pokémon's STAB types
 * against the next boss trainer's specialty type.
 */
function buildTypeMatchupNote(
  bundle: GameBundle,
  pokemon: PokemonEntry,
  specialtyType: string | null,
): string | null {
  if (!specialtyType || pokemon.types.length === 0) {
    return null;
  }

  const specLabel = formatTypeLabel(specialtyType);
  const superEffective: string[] = [];
  const neutral: string[] = [];
  const resisted: string[] = [];
  const immune: string[] = [];

  for (const typeSlug of pokemon.types) {
    const label = formatTypeLabel(typeSlug);
    const mult = getTypeEffectiveness(bundle, typeSlug, [specialtyType]);
    if (mult === 0) {
      immune.push(label);
    } else if (mult > 1) {
      superEffective.push(label);
    } else if (mult < 1) {
      resisted.push(label);
    } else {
      neutral.push(label);
    }
  }

  if (superEffective.length > 0) {
    const both =
      superEffective.length === 2 && pokemon.types.length === 2 ? "both " : "";
    return `${pokemon.display_name}'s ${joinList(superEffective)} moves are ${both}super effective against ${specLabel}.`;
  }

  if (resisted.length === pokemon.types.length) {
    const both = resisted.length === 2 ? "both " : "";
    return `${pokemon.display_name}'s ${joinList(resisted)} moves are ${both}resisted by ${specLabel}.`;
  }

  if (immune.length === pokemon.types.length) {
    return `${pokemon.display_name}'s ${joinList(immune)} moves have no effect on ${specLabel}.`;
  }

  if (neutral.length > 0 && (resisted.length > 0 || immune.length > 0)) {
    const weakPart =
      immune.length > 0
        ? `${joinList(immune)} ${immune.length === 1 ? "has" : "have"} no effect on ${specLabel}`
        : `${joinList(resisted)} ${resisted.length === 1 ? "is" : "are"} resisted`;
    return `${pokemon.display_name}'s ${joinList(neutral)} moves hit ${specLabel} neutrally, while ${weakPart}.`;
  }

  return `${pokemon.display_name}'s ${joinList(neutral)} moves hit ${specLabel} for neutral damage.`;
}

function sortCaughtRecords(records: EncounterRecord[]): EncounterRecord[] {
  return [...records].sort((a, b) => a.caughtAt.localeCompare(b.caughtAt));
}

const toTitleCase = (slug: string): string => titleCaseSlug(slug, /[-_\s]+/);

function formatRunStatusLabel(status: EncounterRecord["status"]): string {
  if (status === "party") return "in party";
  if (status === "box") return "in box";
  return "dead";
}

function findRunEncounterForFamily(
  dexIndex: DerivedDexIndex,
  run: RunState,
  pokemonSlug: string,
): EncounterRecord | null {
  const caught = Object.values(run.encounters).filter(
    (rec): rec is EncounterRecord & { pokemonSlug: string } =>
      rec.outcome === "caught" && Boolean(rec.pokemonSlug),
  );

  const statusPriority: Record<EncounterRecord["status"], number> = {
    party: 0,
    box: 1,
    dead: 2,
  };

  const exactMatches = caught
    .filter((rec) => rec.pokemonSlug === pokemonSlug)
    .sort((a, b) => statusPriority[a.status] - statusPriority[b.status]);
  if (exactMatches.length > 0) {
    return exactMatches[0];
  }

  const targetRoot = dexIndex.familyRootByPokemon[pokemonSlug] ?? pokemonSlug;
  const familyMatches = caught
    .filter((rec) => {
      const recRoot =
        dexIndex.familyRootByPokemon[rec.pokemonSlug] ?? rec.pokemonSlug;
      return recRoot === targetRoot;
    })
    .sort((a, b) => statusPriority[a.status] - statusPriority[b.status]);

  return familyMatches[0] ?? null;
}

interface RosterListItemProps {
  record: EncounterRecord;
  bundle: GameBundle;
  onOpenTab: SidebarProps["onOpenTab"];
  onEditPokemonSet: SidebarProps["onEditPokemonSet"];
}

/** One caught Pokémon row in the sidebar Party and Box lists. */
function RosterListItem({
  record,
  bundle,
  onOpenTab,
  onEditPokemonSet,
}: RosterListItemProps): ReactElement {
  const slug = record.pokemonSlug ?? "";
  const species = bundle.pokemon[slug];
  const displayName = species?.display_name ?? slug;
  const nickname = record.nickname.trim();

  return (
    <li className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
      <button
        type="button"
        onClick={() => onOpenTab("pokemon", slug, displayName)}
        title={displayName}
        className="group flex min-w-0 items-center gap-2 text-left text-sm"
      >
        {species ? (
          <PokemonBoxIcon
            pokemon={species}
            fallback={
              nickname ? (
                <span className="text-slate-500 group-hover:text-indigo-700 group-hover:underline">
                  {displayName}
                </span>
              ) : null
            }
          />
        ) : null}
        <span className="truncate font-semibold text-slate-900 group-hover:text-indigo-700 group-hover:underline">
          {nickname || displayName}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-1.5">
        {record.level !== null && (
          <span className="text-xs font-medium text-slate-600 tabular-nums">
            Lv. {record.level}
          </span>
        )}
        {onEditPokemonSet && (
          <button
            type="button"
            onClick={() => onEditPokemonSet(record.locationId)}
            title="Edit moves & stats"
            aria-label={`Edit moves and stats for ${nickname || displayName}`}
            className="rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-indigo-700 cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * Contextual right-hand sidebar adapting to the active workspace tab
 * (Run, Pokémon, Location, or reference views).
 */
function SidebarImpl({
  bundle,
  dexIndex,
  run,
  activeTab,
  selectedRosterLocationId = null,
  onOpenTab,
  onEditPokemonSet,
  onSetPokemonStatus,
  onSwapPartyMember,
  onEvolvePokemon,
  onOpenEncounterModal,
  onOpenCalc,
  onExportRun,
  onImportRunFile,
}: SidebarProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isGraveyardDropActive, setIsGraveyardDropActive] = useState(false);

  const { party, box, graveyard } = useMemo(() => {
    const partyList: EncounterRecord[] = [];
    const boxList: EncounterRecord[] = [];
    const deadList: EncounterRecord[] = [];

    for (const record of Object.values(run.encounters)) {
      if (record.outcome !== "caught" || !record.pokemonSlug) {
        continue;
      }
      if (record.status === "party") {
        partyList.push(record);
      } else if (record.status === "box") {
        boxList.push(record);
      } else if (record.status === "dead") {
        deadList.push(record);
      }
    }

    return {
      party: sortPartyByOrder(partyList, run.partyOrder),
      box: sortCaughtRecords(boxList),
      graveyard: sortCaughtRecords(deadList),
    };
  }, [run.encounters, run.partyOrder]);

  const nextBoss = useMemo(
    () => getNextBoss(dexIndex, run.beatenTrainers),
    [dexIndex, run.beatenTrainers],
  );

  const levelCap = useMemo(
    () => getActiveLevelCap(dexIndex, run.beatenTrainers),
    [dexIndex, run.beatenTrainers],
  );

  const overCapMembers = useMemo(() => {
    if (levelCap === null) return [];
    return party.filter(
      (record) => record.level !== null && record.level > levelCap,
    );
  }, [party, levelCap]);

  const viewedPokemon =
    activeTab.kind === "pokemon" ? bundle.pokemon[activeTab.slug] : undefined;

  const viewedPokemonRunEncounter = useMemo(
    () =>
      activeTab.kind === "pokemon" && viewedPokemon
        ? findRunEncounterForFamily(dexIndex, run, activeTab.slug)
        : null,
    [activeTab.kind, activeTab.slug, dexIndex, run, viewedPokemon],
  );

  const viewedLocation =
    activeTab.kind === "location" ? bundle.locations[activeTab.slug] : undefined;

  const bossLocationName =
    nextBoss?.trainer.location_id
      ? bundle.locations[nextBoss.trainer.location_id]?.name ?? null
      : null;

  const matchupNote =
    viewedPokemon && nextBoss
      ? buildTypeMatchupNote(
          bundle,
          viewedPokemon,
          nextBoss.trainer.specialty_type,
        )
      : null;

  const handleImportClick = (): void => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (file) {
      onImportRunFile(file);
    }
    event.target.value = "";
  };

  return (
    <aside className={`flex flex-col ${isCompact ? "gap-2.5" : "gap-4"}`}>
      {/* In your run card on Pokémon tab */}
      {activeTab.kind === "pokemon" && viewedPokemon && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">In your run</h2>
          {viewedPokemonRunEncounter && viewedPokemonRunEncounter.pokemonSlug ? (
            (() => {
              const caughtEntry =
                bundle.pokemon[viewedPokemonRunEncounter.pokemonSlug];
              const caughtSpeciesName =
                caughtEntry?.display_name ??
                toTitleCase(viewedPokemonRunEncounter.pokemonSlug);
              const isSameForm =
                viewedPokemonRunEncounter.pokemonSlug === activeTab.slug;
              const displayLabel = viewedPokemonRunEncounter.nickname
                ? isSameForm
                  ? viewedPokemonRunEncounter.nickname
                  : `${viewedPokemonRunEncounter.nickname} (${caughtSpeciesName})`
                : caughtSpeciesName;
              const levelPart =
                viewedPokemonRunEncounter.level !== null
                  ? `, Lv. ${viewedPokemonRunEncounter.level}`
                  : "";
              const statusPart = formatRunStatusLabel(
                viewedPokemonRunEncounter.status,
              );
              const isStarter =
                isStarterLocationId(viewedPokemonRunEncounter.locationId);
              const caughtLocationName = getLocationDisplayName(
                bundle,
                run,
                viewedPokemonRunEncounter.locationId,
              );

              const caughtAbility = viewedPokemonRunEncounter.ability
                ? (bundle.abilities[viewedPokemonRunEncounter.ability]?.name ??
                  toTitleCase(viewedPokemonRunEncounter.ability))
                : null;
              const caughtNature = viewedPokemonRunEncounter.nature
                ? (bundle.natures[viewedPokemonRunEncounter.nature]?.name ??
                  toTitleCase(viewedPokemonRunEncounter.nature))
                : null;
              const caughtItem = viewedPokemonRunEncounter.heldItem
                ? (bundle.items[viewedPokemonRunEncounter.heldItem]?.name ??
                  toTitleCase(viewedPokemonRunEncounter.heldItem))
                : null;
              const caughtMoves = (
                viewedPokemonRunEncounter.moves ?? []
              ).filter(Boolean);
              const computedStats =
                caughtEntry && viewedPokemonRunEncounter.level !== null
                  ? calculateActualStats(
                      caughtEntry.base_stats,
                      viewedPokemonRunEncounter.level,
                      viewedPokemonRunEncounter.nature
                        ? bundle.natures[viewedPokemonRunEncounter.nature]
                        : undefined,
                      viewedPokemonRunEncounter.ivs,
                      viewedPokemonRunEncounter.evs,
                    )
                  : null;

              return (
                <div className="mt-2 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p
                        className={`text-sm font-semibold ${
                          viewedPokemonRunEncounter.status === "dead"
                            ? "text-red-700"
                            : "text-slate-900"
                        }`}
                      >
                        {displayLabel}
                        {levelPart}, {statusPart}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {isStarter ? (
                          "Starter Pokémon"
                        ) : viewedPokemonRunEncounter.locationId in
                          bundle.locations ? (
                          <>
                            Caught on{" "}
                            <button
                              type="button"
                              onClick={() =>
                                onOpenTab(
                                  "location",
                                  viewedPokemonRunEncounter.locationId,
                                  caughtLocationName,
                                )
                              }
                              className="font-medium text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
                            >
                              {caughtLocationName}
                            </button>
                          </>
                        ) : (
                          <>
                            Met at{" "}
                            <span className="font-medium text-slate-700">
                              {caughtLocationName}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                    {onEditPokemonSet && (
                      <button
                        type="button"
                        onClick={() =>
                          onEditPokemonSet(viewedPokemonRunEncounter.locationId)
                        }
                        className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-50 cursor-pointer"
                      >
                        Edit set
                      </button>
                    )}
                  </div>

                  {(caughtAbility || caughtNature || caughtItem) && (
                    <div className="flex flex-wrap gap-1 text-[11px] text-slate-600">
                      {caughtNature && (
                        <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium">
                          {caughtNature}
                        </span>
                      )}
                      {caughtAbility && (
                        <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium">
                          {caughtAbility}
                        </span>
                      )}
                      {caughtItem && (
                        <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium">
                          @ {caughtItem}
                        </span>
                      )}
                    </div>
                  )}

                  {caughtMoves.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {caughtMoves.map((moveSlug, idx) => {
                        const m = bundle.moves[moveSlug];
                        const mName = m?.name ?? toTitleCase(moveSlug);
                        return (
                          <button
                            key={`${moveSlug}-${idx}`}
                            type="button"
                            onClick={() => onOpenTab("move", moveSlug, mName)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-800 hover:border-indigo-300 hover:text-indigo-700 cursor-pointer"
                          >
                            {m && <TypeBadge type={m.type} size="xs" />}
                            <span>{mName}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {computedStats && (
                    <div className="grid grid-cols-6 gap-1 rounded-md border border-slate-200/80 bg-slate-50/70 px-2 py-1 text-center text-[10px] tabular-nums">
                      <div>
                        <div className="text-slate-400">HP</div>
                        <div className="font-semibold text-slate-800">
                          {computedStats.hp}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Atk</div>
                        <div className="font-semibold text-slate-800">
                          {computedStats.attack}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Def</div>
                        <div className="font-semibold text-slate-800">
                          {computedStats.defense}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">SpA</div>
                        <div className="font-semibold text-slate-800">
                          {computedStats.sp_atk}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">SpD</div>
                        <div className="font-semibold text-slate-800">
                          {computedStats.sp_def}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Spe</div>
                        <div className="font-semibold text-slate-800">
                          {computedStats.speed}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <p className="mt-2 text-xs text-slate-500">
              Not caught in this run yet.
            </p>
          )}
        </section>
      )}

      {/* Nearby card on Location tab */}
      {activeTab.kind === "location" && viewedLocation && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">Nearby</h2>
          {viewedLocation.nearby.length === 0 ? (
            <p className="mt-2.5 text-xs text-slate-500">
              No adjacent locations listed.
            </p>
          ) : (
            <ul className="mt-2.5 divide-y divide-slate-100">
              {viewedLocation.nearby.map((item) => {
                const target = bundle.locations[item.location_id];
                const label = target?.name ?? item.location_id;
                const dir = formatDirection(item.direction);
                const isEncounterOpen =
                  Boolean(target?.is_encounter_area) &&
                  !(item.location_id in run.encounters);
                const metaParts: string[] = [];
                if (dir) metaParts.push(dir);
                if (isEncounterOpen) metaParts.push("encounter open");

                return (
                  <li
                    key={`${item.location_id}-${item.direction ?? ""}`}
                    className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onOpenTab("location", item.location_id, label)
                      }
                      className="text-left text-sm font-medium text-indigo-700 hover:text-indigo-900 hover:underline"
                    >
                      {label}
                    </button>
                    {metaParts.length > 0 && (
                      <span
                        className={`shrink-0 text-right text-xs ${
                          isEncounterOpen
                            ? "font-medium text-slate-600"
                            : "text-slate-500"
                        }`}
                      >
                        {metaParts.join(", ")}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Party card (hidden on Roster tab, where Active Party is at the top) */}
      {activeTab.kind !== "roster" && (
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <h2 className="text-sm font-semibold text-slate-900">
          {activeTab.kind === "run" ? `Party, ${party.length} of 6` : "Party"}
        </h2>

        {party.length === 0 ? (
          <p className="mt-2.5 text-xs text-slate-500">
            No Pokémon in your party yet.
          </p>
        ) : (
          <ul className="mt-2.5 divide-y divide-slate-100">
            {party.map((record) => (
              <RosterListItem
                key={record.locationId}
                record={record}
                bundle={bundle}
                onOpenTab={onOpenTab}
                onEditPokemonSet={onEditPokemonSet}
              />
            ))}
          </ul>
        )}

        {activeTab.kind === "run" && levelCap !== null && (
          <div className="mt-3 border-t border-slate-100 pt-2.5">
            {overCapMembers.length === 0 ? (
              <p className="text-xs text-slate-500">
                Everyone is under the level cap of {levelCap}.
              </p>
            ) : (
              <div className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-800">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>
                  {overCapMembers.length === 1
                    ? `${
                        overCapMembers[0].nickname.trim() ||
                        bundle.pokemon[overCapMembers[0].pokemonSlug ?? ""]
                          ?.display_name ||
                        "1 Pokémon"
                      } is over the level cap of ${levelCap}.`
                    : `${overCapMembers.length} Pokémon are over the level cap of ${levelCap}.`}
                </span>
              </div>
            )}
          </div>
        )}
      </section>
      )}

      {/* Next boss card on Pokémon tab */}
      {activeTab.kind === "pokemon" && nextBoss && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">Next boss</h2>
          <p className="mt-1 text-sm text-slate-700">
            <button
              type="button"
              onClick={() =>
                onOpenTab("trainer", nextBoss.id, nextBoss.trainer.name)
              }
              className="font-medium text-indigo-700 hover:text-indigo-900 hover:underline"
            >
              {nextBoss.trainer.name}
            </button>
            {bossLocationName ? (
              <span className="text-slate-500">, {bossLocationName}</span>
            ) : null}
          </p>

          {nextBoss.trainer.party.length > 0 && (
            <ul className="mt-2.5 divide-y divide-slate-100">
              {nextBoss.trainer.party.map((mon, idx) => {
                const monEntry = bundle.pokemon[mon.pokemon_id];
                const monName = monEntry?.display_name ?? mon.pokemon_id;
                return (
                  <li
                    key={`${mon.pokemon_id}-${idx}`}
                    className="flex items-baseline justify-between gap-2 py-1.5 text-sm first:pt-0 last:pb-0"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onOpenTab("pokemon", mon.pokemon_id, monName)
                      }
                      className="text-left text-slate-800 hover:text-indigo-700 hover:underline"
                    >
                      {monName}
                    </button>
                    <span className="shrink-0 text-xs text-slate-500">
                      Lv. {mon.level}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {matchupNote && (
            <p className="mt-3 border-t border-slate-100 pt-2.5 text-xs leading-relaxed text-slate-600">
              {matchupNote}
            </p>
          )}
        </section>
      )}

      {/* Box card on Run tab */}
      {activeTab.kind === "run" && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">
            Box{box.length > 0 ? `, ${box.length}` : ""}
          </h2>
          {box.length === 0 ? (
            <p className="mt-2.5 text-xs leading-relaxed text-slate-500">
              Nothing boxed yet. Pokémon you catch after your party is full will
              show up here.
            </p>
          ) : (
            <ul className="mt-2.5 divide-y divide-slate-100">
              {box.map((record) => (
                <RosterListItem
                  key={record.locationId}
                  record={record}
                  bundle={bundle}
                  onOpenTab={onOpenTab}
                  onEditPokemonSet={onEditPokemonSet}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Graveyard card (always shown; accepts dragged Pokémon on Roster tab) */}
      <section
        onDragOver={(e) => {
          if (!onSetPokemonStatus) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          if (!isGraveyardDropActive) {
            setIsGraveyardDropActive(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsGraveyardDropActive(false);
          }
        }}
        onDrop={(e) => {
          setIsGraveyardDropActive(false);
          if (!onSetPokemonStatus) return;
          const locationId = e.dataTransfer.getData("text/plain");
          if (locationId && locationId in run.encounters) {
            e.preventDefault();
            onSetPokemonStatus(locationId, "dead");
          }
        }}
        className={`rounded-xl border bg-white p-4 shadow-xs transition-all ${
          isGraveyardDropActive
            ? "border-rose-400 bg-rose-50/60 ring-2 ring-rose-500/40"
            : "border-slate-200"
        }`}
      >
        <h2 className="text-sm font-semibold text-slate-900">Graveyard</h2>
        {graveyard.length === 0 ? (
          <p className="mt-2.5 text-xs text-slate-500">No losses yet.</p>
        ) : (
          <ul className="mt-2.5 divide-y divide-slate-100">
            {graveyard.map((record) => {
              const slug = record.pokemonSlug ?? "";
              const species = bundle.pokemon[slug];
              const displayName = species?.display_name ?? slug;
              const nickname = record.nickname.trim();
              const note = record.deathNote.trim();

              return (
                <li
                  key={record.locationId}
                  className="py-2 first:pt-0 last:pb-0"
                >
                  <div className="text-sm text-slate-800">
                    {nickname ? (
                      <>
                        <span className="font-semibold text-slate-900">
                          {nickname}
                        </span>{" "}
                        <button
                          type="button"
                          onClick={() =>
                            onOpenTab("pokemon", slug, displayName)
                          }
                          className="text-slate-600 hover:text-indigo-700 hover:underline"
                        >
                          {displayName}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenTab("pokemon", slug, displayName)}
                        className="font-semibold text-slate-900 hover:text-indigo-700 hover:underline"
                      >
                        {displayName}
                      </button>
                    )}
                    {record.level !== null ? (
                      <span className="text-slate-600">, Lv. {record.level}</span>
                    ) : null}
                  </div>
                  {note && (
                    <p className="mt-0.5 text-xs text-slate-500">{note}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Selected Pokémon inspector underneath Graveyard on Roster tab */}
      {activeTab.kind === "roster" &&
        onSetPokemonStatus &&
        onSwapPartyMember &&
        onEvolvePokemon &&
        onEditPokemonSet &&
        onOpenEncounterModal &&
        onOpenCalc && (
          <RosterInspectorCard
            bundle={bundle}
            run={run}
            selectedLocationId={selectedRosterLocationId}
            onOpenTab={onOpenTab}
            onSetPokemonStatus={onSetPokemonStatus}
            onSwapPartyMember={onSwapPartyMember}
            onEvolvePokemon={onEvolvePokemon}
            onEditPokemonSet={onEditPokemonSet}
            onOpenEncounterModal={onOpenEncounterModal}
            onOpenCalc={onOpenCalc}
          />
        )}

      {/* Export / Import run row */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={onExportRun}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
        >
          <Download className="h-3.5 w-3.5 text-slate-500" />
          Export run
        </button>
        <button
          type="button"
          onClick={handleImportClick}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
        >
          <Upload className="h-3.5 w-3.5 text-slate-500" />
          Import run
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Import run JSON file"
        />
      </div>
    </aside>
  );
}

/** Memoised: re-renders only when its props change, not on every shell update. */
export const Sidebar = memo(SidebarImpl);
