import type { ReactElement } from "react";
import { Backpack, Compass, MapPin, Shield, Swords, Tag } from "lucide-react";
import { PokemonSprite } from "../components/PokemonSprite";
import { CategoryBadge, TypeBadge } from "../components/TypeBadge";
import { getDefensiveMatchups } from "../data/dex";
import type { DerivedDexIndex, PokemonMoveLearn } from "../data/dex";
import type { GameBundle, PokemonEntry } from "../types/bundle";
import type { TabKind } from "../types/run";

export interface ReferenceViewProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  slug: string;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}

const LEARN_METHOD_LABELS: Record<string, string> = {
  machine: "TM/HM",
  tutor: "Tutor",
  egg: "Egg",
};

function formatSlugLabel(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function NotFoundCard({
  entityLabel,
  slug,
  gameName,
}: {
  entityLabel: string;
  slug: string;
  gameName: string;
}): ReactElement {
  return (
    <div className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
      <h1 className="text-lg font-semibold text-slate-900">
        {entityLabel} not found
      </h1>
      <p className="mt-1 text-sm text-slate-500">
        Could not find <code className="font-mono">{slug}</code> in {gameName}.
      </p>
    </div>
  );
}

function comparePokemonEntries(a: PokemonEntry, b: PokemonEntry): number {
  const dexDiff = (a.regional_dex ?? 9999) - (b.regional_dex ?? 9999);
  if (dexDiff !== 0) {
    return dexDiff;
  }
  const idDiff = a.id - b.id;
  if (idDiff !== 0) {
    return idDiff;
  }
  return a.display_name.localeCompare(b.display_name);
}

function PokemonGridSection({
  title,
  emptyMessage,
  pokemonSlugs,
  bundle,
  onOpenTab,
}: {
  title: string;
  emptyMessage: string;
  pokemonSlugs: string[];
  bundle: GameBundle;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  const entries = pokemonSlugs
    .map((pokemonSlug) => {
      const entry = bundle.pokemon[pokemonSlug];
      return entry ? { slug: pokemonSlug, entry } : null;
    })
    .filter(
      (item): item is { slug: string; entry: PokemonEntry } => item !== null,
    )
    .sort((a, b) => comparePokemonEntries(a.entry, b.entry));

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
      <h2 className="mb-3 text-sm font-semibold tracking-wider text-slate-500 uppercase">
        {title} ({entries.length})
      </h2>

      {entries.length === 0 ? (
        <p className="text-sm text-slate-500">{emptyMessage}</p>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {entries.map(({ slug: pokemonSlug, entry }) => (
            <button
              key={pokemonSlug}
              type="button"
              onClick={() =>
                onOpenTab("pokemon", pokemonSlug, entry.display_name)
              }
              className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 text-left transition hover:border-indigo-300 hover:bg-indigo-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <PokemonSprite meta={bundle.meta} pokemon={entry} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-slate-900">
                  {entry.display_name}
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {entry.types.map((typeSlug) => (
                    <TypeBadge key={typeSlug} type={typeSlug} size="xs" />
                  ))}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function formatLearnMethods(learn: PokemonMoveLearn): string {
  const parts: string[] = [];
  if (learn.methods.includes("level-up")) {
    parts.push(learn.level !== undefined ? `Lv. ${learn.level}` : "Level-up");
  }
  for (const method of learn.methods) {
    if (method === "level-up") {
      continue;
    }
    parts.push(LEARN_METHOD_LABELS[method] ?? formatSlugLabel(method));
  }
  return parts.join(" · ");
}

function MatchupRow({
  label,
  badgeClass,
  types,
  bundle,
  onOpenTab,
}: {
  label: string;
  badgeClass: string;
  types: string[];
  bundle: GameBundle;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span
          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${badgeClass}`}
        >
          {label}
        </span>
      </div>
      {types.length === 0 ? (
        <p className="text-xs text-slate-400">None</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {types.map((typeSlug) => {
            const typeLabel =
              bundle.types[typeSlug]?.name ?? formatSlugLabel(typeSlug);
            return (
              <TypeBadge
                key={typeSlug}
                type={typeSlug}
                onClick={() => onOpenTab("type", typeSlug, typeLabel)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Game-specific move reference page showing stats, effect, and all Pokémon that learn the move.
 */
export function MoveView({
  bundle,
  dexIndex,
  slug,
  onOpenTab,
}: ReferenceViewProps): ReactElement {
  const move = bundle.moves[slug];
  if (!move) {
    return (
      <NotFoundCard
        entityLabel="Move"
        slug={slug}
        gameName={bundle.meta.name}
      />
    );
  }

  const moveTypeLabel =
    bundle.types[move.type]?.name ?? formatSlugLabel(move.type);
  const learners = (dexIndex.pokemonByMove[slug] ?? [])
    .map((learn) => {
      const pokemon = bundle.pokemon[learn.pokemonSlug];
      return pokemon ? { learn, pokemon } : null;
    })
    .filter(
      (item): item is { learn: PokemonMoveLearn; pokemon: PokemonEntry } =>
        item !== null,
    )
    .sort((a, b) => {
      const aHasLevel = a.learn.level !== undefined ? 0 : 1;
      const bHasLevel = b.learn.level !== undefined ? 0 : 1;
      if (aHasLevel !== bHasLevel) {
        return aHasLevel - bHasLevel;
      }
      if (a.learn.level !== undefined && b.learn.level !== undefined) {
        const levelDiff = a.learn.level - b.learn.level;
        if (levelDiff !== 0) {
          return levelDiff;
        }
      }
      return comparePokemonEntries(a.pokemon, b.pokemon);
    });

  const statItems: Array<{ label: string; value: string }> = [
    { label: "Power", value: move.power !== null ? String(move.power) : "—" },
    {
      label: "Accuracy",
      value: move.accuracy !== null ? `${move.accuracy}%` : "—",
    },
    { label: "PP", value: String(move.pp) },
    {
      label: "Priority",
      value: move.priority > 0 ? `+${move.priority}` : String(move.priority),
    },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
          <Swords className="h-3.5 w-3.5 text-indigo-500" />
          <span>Move</span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            {move.name}
          </h1>
          <TypeBadge
            type={move.type}
            onClick={() => onOpenTab("type", move.type, moveTypeLabel)}
          />
          <CategoryBadge category={move.category} />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {statItems.map((stat) => (
            <div
              key={stat.label}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
            >
              <div className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                {stat.label}
              </div>
              <div className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">
                {stat.value}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-3">
          <p className="text-sm leading-relaxed text-slate-700">
            {move.short_effect || "No effect description available."}
          </p>
          <p className="text-xs text-slate-400">
            Values shown are for {bundle.meta.name}
          </p>
        </div>
      </header>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 px-4 py-3 sm:px-5 sm:py-3.5">
          <h2 className="text-sm font-semibold tracking-wider text-slate-500 uppercase">
            Pokémon that learn {move.name} ({learners.length})
          </h2>
        </div>

        {learners.length === 0 ? (
          <div className="p-4 sm:p-5 text-sm text-slate-500">
            No Pokémon in {bundle.meta.name} learn this move.
          </div>
        ) : (
          <>
            {/* Mobile Learners List (< sm) */}
            <div className="divide-y divide-slate-100 sm:hidden">
              {learners.map(({ learn, pokemon }) => (
                <button
                  key={`mobile-${learn.pokemonSlug}`}
                  type="button"
                  onClick={() =>
                    onOpenTab("pokemon", learn.pokemonSlug, pokemon.display_name)
                  }
                  className="flex w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition active:bg-slate-50 cursor-pointer"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={32} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-900">
                        {pokemon.display_name}
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        {pokemon.types.map((typeSlug) => (
                          <TypeBadge key={typeSlug} type={typeSlug} size="xs" />
                        ))}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 text-right text-xs font-medium text-slate-600 tabular-nums">
                    {formatLearnMethods(learn)}
                  </span>
                </button>
              ))}
            </div>

            {/* Desktop Learners Table (sm+) */}
            <div className="hidden overflow-x-auto sm:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                  <th className="px-5 py-2.5">Pokémon</th>
                  <th className="px-4 py-2.5">Types</th>
                  <th className="px-5 py-2.5 text-right">Learn Method</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {learners.map(({ learn, pokemon }) => (
                  <tr
                    key={learn.pokemonSlug}
                    className="transition hover:bg-slate-50/80"
                  >
                    <td className="px-5 py-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenTab(
                            "pokemon",
                            learn.pokemonSlug,
                            pokemon.display_name,
                          )
                        }
                        className="flex items-center gap-2.5 text-left font-semibold text-slate-900 transition hover:text-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <PokemonSprite
                          meta={bundle.meta}
                          pokemon={pokemon}
                          size={32}
                        />
                        <span>{pokemon.display_name}</span>
                      </button>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {pokemon.types.map((typeSlug) => {
                          const typeLabel =
                            bundle.types[typeSlug]?.name ??
                            formatSlugLabel(typeSlug);
                          return (
                            <TypeBadge
                              key={typeSlug}
                              type={typeSlug}
                              size="xs"
                              onClick={() =>
                                onOpenTab("type", typeSlug, typeLabel)
                              }
                            />
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-5 py-2.5 text-right text-xs font-medium text-slate-600 tabular-nums">
                      {formatLearnMethods(learn)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>
    </div>
  );
}

/**
 * Type chart and Pokémon roster reference view for a single elemental type.
 */
export function TypeView({
  bundle,
  dexIndex,
  slug,
  onOpenTab,
}: ReferenceViewProps): ReactElement {
  const typeEntry = bundle.types[slug];
  if (!typeEntry) {
    return (
      <NotFoundCard
        entityLabel="Type"
        slug={slug}
        gameName={bundle.meta.name}
      />
    );
  }

  const defensive = getDefensiveMatchups(bundle, [slug]);
  const weakTo = Object.entries(defensive)
    .filter(([, mult]) => mult === 2)
    .map(([attackType]) => attackType);
  const resists = Object.entries(defensive)
    .filter(([, mult]) => mult === 0.5)
    .map(([attackType]) => attackType);
  const immuneTo = Object.entries(defensive)
    .filter(([, mult]) => mult === 0)
    .map(([attackType]) => attackType);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
          <Tag className="h-3.5 w-3.5 text-indigo-500" />
          <span>Type</span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            {typeEntry.name}
          </h1>
          <TypeBadge type={slug} />
        </div>

        <p className="mt-2 text-xs text-slate-500">
          Matchups shown are for Generation {bundle.meta.generation} (
          {bundle.meta.name})
        </p>
      </header>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2">
            <Swords className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold tracking-wider text-slate-600 uppercase">
              Offensive
            </h2>
          </div>

          <MatchupRow
            label="2× Super effective"
            badgeClass="border-emerald-200 bg-emerald-50 text-emerald-800"
            types={typeEntry.damage_relations.double_damage_to}
            bundle={bundle}
            onOpenTab={onOpenTab}
          />
          <MatchupRow
            label="0.5× Not very effective"
            badgeClass="border-amber-200 bg-amber-50 text-amber-800"
            types={typeEntry.damage_relations.half_damage_to}
            bundle={bundle}
            onOpenTab={onOpenTab}
          />
          <MatchupRow
            label="0× No effect"
            badgeClass="border-slate-200 bg-slate-100 text-slate-700"
            types={typeEntry.damage_relations.no_damage_to}
            bundle={bundle}
            onOpenTab={onOpenTab}
          />
        </section>

        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold tracking-wider text-slate-600 uppercase">
              Defensive
            </h2>
          </div>

          <MatchupRow
            label="2× Weak to"
            badgeClass="border-rose-200 bg-rose-50 text-rose-800"
            types={weakTo}
            bundle={bundle}
            onOpenTab={onOpenTab}
          />
          <MatchupRow
            label="0.5× Resists"
            badgeClass="border-emerald-200 bg-emerald-50 text-emerald-800"
            types={resists}
            bundle={bundle}
            onOpenTab={onOpenTab}
          />
          <MatchupRow
            label="0× Immune to"
            badgeClass="border-slate-200 bg-slate-100 text-slate-700"
            types={immuneTo}
            bundle={bundle}
            onOpenTab={onOpenTab}
          />
        </section>
      </div>

      <PokemonGridSection
        title={`${typeEntry.name}-type Pokémon`}
        emptyMessage={`No ${typeEntry.name}-type Pokémon found in ${bundle.meta.name}.`}
        pokemonSlugs={dexIndex.pokemonByType[slug] ?? []}
        bundle={bundle}
        onOpenTab={onOpenTab}
      />
    </div>
  );
}

/**
 * Held/bag item reference view listing item effect and trainers holding it.
 */
export function ItemView({
  bundle,
  dexIndex,
  slug,
  onOpenTab,
}: ReferenceViewProps): ReactElement {
  const item = bundle.items[slug];
  if (!item) {
    return (
      <NotFoundCard
        entityLabel="Item"
        slug={slug}
        gameName={bundle.meta.name}
      />
    );
  }

  const trainerIds = (dexIndex.trainersByHeldItem[slug] ?? []).filter(
    (trainerId) => Boolean(bundle.trainers[trainerId]),
  );

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
          <Backpack className="h-3.5 w-3.5 text-indigo-500" />
          <span>Item</span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            {item.name}
          </h1>
          {item.category && (
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
              {formatSlugLabel(item.category)}
            </span>
          )}
        </div>

        <p className="mt-4 border-t border-slate-100 pt-3 text-sm leading-relaxed text-slate-700">
          {item.short_effect || "No effect description available."}
        </p>
      </header>

      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
        <h2 className="mb-3 text-sm font-semibold tracking-wider text-slate-500 uppercase">
          Trainers holding {item.name} ({trainerIds.length})
        </h2>

        {trainerIds.length === 0 ? (
          <p className="text-sm text-slate-500">
            No trainers in {bundle.meta.name} hold this item.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {trainerIds.map((trainerId) => {
              const trainer = bundle.trainers[trainerId];
              const location = trainer.location_id
                ? bundle.locations[trainer.location_id]
                : undefined;
              const holders = trainer.party
                .filter((mon) => mon.held_item === slug)
                .map((mon) => {
                  const monName =
                    bundle.pokemon[mon.pokemon_id]?.display_name ??
                    formatSlugLabel(mon.pokemon_id);
                  return `${monName} (Lv. ${mon.level})`;
                });

              return (
                <button
                  key={trainerId}
                  type="button"
                  onClick={() => onOpenTab("trainer", trainerId, trainer.name)}
                  className="flex w-full flex-col gap-1 px-4 py-3 text-left transition hover:bg-indigo-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">
                        {trainer.name}
                      </span>
                      {trainer.trainer_class && (
                        <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          {trainer.trainer_class}
                        </span>
                      )}
                      {trainer.is_boss && trainer.level_cap !== null && (
                        <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 tabular-nums">
                          Cap {trainer.level_cap}
                        </span>
                      )}
                    </div>
                    {holders.length > 0 && (
                      <p className="mt-0.5 text-xs text-slate-500">
                        Held by: {holders.join(", ")}
                      </p>
                    )}
                  </div>

                  {location && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-slate-500">
                      <MapPin className="h-3.5 w-3.5 text-slate-400" />
                      {location.name}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * Ability reference view showing effect text and every Pokémon with the ability.
 */
export function AbilityView({
  bundle,
  dexIndex,
  slug,
  onOpenTab,
}: ReferenceViewProps): ReactElement {
  const ability = bundle.abilities[slug];
  if (!ability) {
    return (
      <NotFoundCard
        entityLabel="Ability"
        slug={slug}
        gameName={bundle.meta.name}
      />
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
          <Compass className="h-3.5 w-3.5 text-indigo-500" />
          <span>Ability</span>
        </div>

        <h1 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          {ability.name}
        </h1>

        <p className="mt-4 border-t border-slate-100 pt-3 text-sm leading-relaxed text-slate-700">
          {ability.short_effect || "No effect description available."}
        </p>
      </header>

      <PokemonGridSection
        title={`Pokémon with ${ability.name}`}
        emptyMessage={`No Pokémon in ${bundle.meta.name} have this ability.`}
        pokemonSlugs={dexIndex.pokemonByAbility[slug] ?? []}
        bundle={bundle}
        onOpenTab={onOpenTab}
      />
    </div>
  );
}
