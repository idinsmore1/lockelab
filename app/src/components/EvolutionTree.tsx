import { useEffect, useState, type ReactElement } from "react";
import { PokemonSprite } from "./PokemonSprite";
import {
  countEvolutionNodes,
  type EvolutionConditionBadge,
  type EvolutionTreeEdge,
  type EvolutionTreeNode,
} from "../data/evolutions";
import { getItemSpriteUrls } from "../data/sprites";
import type { GameMeta } from "../types/bundle";
import type { TabKind } from "../types/run";

export interface EvolutionTreeProps {
  meta: GameMeta;
  root: EvolutionTreeNode | null;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}

function ItemSprite({
  itemSlug,
  itemName,
}: {
  itemSlug: string;
  itemName: string;
}): ReactElement | null {
  const { primary, fallback } = getItemSpriteUrls(itemSlug);
  const [src, setSrc] = useState(primary);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    setSrc(primary);
    setHidden(false);
  }, [primary]);

  if (hidden) {
    return null;
  }

  return (
    <img
      src={src}
      alt={itemName}
      title={itemName}
      width={22}
      height={22}
      loading="lazy"
      onError={() => {
        if (src !== fallback) {
          setSrc(fallback);
        } else {
          setHidden(true);
        }
      }}
      style={{ imageRendering: "pixelated" }}
      className="h-[22px] w-[22px] shrink-0 object-contain"
    />
  );
}

function EvolutionConditionLabel({
  condition,
  onOpenTab,
}: {
  condition: EvolutionConditionBadge;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  const content = (
    <span className="inline-flex flex-col items-center text-center leading-tight">
      <span className="inline-flex items-center justify-center gap-1">
        {condition.itemSlug && condition.itemName && (
          <ItemSprite
            itemSlug={condition.itemSlug}
            itemName={condition.itemName}
          />
        )}
        <span className="text-[11px] font-semibold text-slate-700 whitespace-nowrap">
          {condition.label}
        </span>
      </span>
      {condition.sublabel && (
        <span className="text-[10px] font-medium text-slate-500 whitespace-nowrap">
          {condition.sublabel}
        </span>
      )}
    </span>
  );

  if (condition.itemSlug && condition.itemName && condition.itemInBundle) {
    const slug = condition.itemSlug;
    const name = condition.itemName;
    return (
      <button
        type="button"
        onClick={() => onOpenTab("item", slug, name)}
        title={`View ${name}`}
        className="rounded-md px-1 py-0.5 transition hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer"
      >
        {content}
      </button>
    );
  }

  return <div className="px-0.5">{content}</div>;
}

function EvolutionArrow({
  conditions,
  onOpenTab,
}: {
  conditions: EvolutionConditionBadge[];
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  return (
    <div className="flex min-w-[54px] max-w-[140px] shrink-0 flex-col items-center justify-center gap-0.5 px-1">
      <div className="flex flex-col items-center gap-0.5">
        {conditions.map((cond, idx) => (
          <div
            key={`${cond.label}-${cond.sublabel ?? ""}-${cond.itemSlug ?? ""}-${idx}`}
            className="flex flex-col items-center"
          >
            {idx > 0 && (
              <span className="text-[9px] font-medium uppercase tracking-wide text-slate-400">
                or
              </span>
            )}
            <EvolutionConditionLabel condition={cond} onOpenTab={onOpenTab} />
          </div>
        ))}
      </div>

      {/* Horizontal right-pointing arrow */}
      <div className="flex w-full items-center" aria-hidden="true">
        <div className="h-[1.5px] flex-1 rounded-full bg-slate-300" />
        <svg
          viewBox="0 0 8 10"
          className="-ml-0.5 h-2.5 w-2 shrink-0 text-slate-400"
          fill="none"
        >
          <path
            d="M1.5 1.5L6.5 5L1.5 8.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
}

function EvolutionNodeCard({
  meta,
  node,
  compact,
  onOpenTab,
}: {
  meta: GameMeta;
  node: EvolutionTreeNode;
  compact: boolean;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  const spriteSize = compact ? 44 : 52;
  const inner = (
    <>
      <div className="flex items-center justify-center">
        <PokemonSprite meta={meta} pokemon={node.pokemon} size={spriteSize} />
      </div>
      <span
        className={`mt-0.5 max-w-[76px] truncate text-center text-[11px] font-semibold leading-tight ${
          node.isCurrent ? "text-indigo-900" : "text-slate-700"
        }`}
      >
        {node.pokemon.display_name}
      </span>
    </>
  );

  if (node.isCurrent) {
    return (
      <div
        aria-current="page"
        className="flex min-w-[62px] shrink-0 flex-col items-center rounded-lg border border-indigo-300 bg-indigo-50/90 px-1.5 py-1.5 ring-1 ring-indigo-200/70"
      >
        {inner}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpenTab("pokemon", node.slug, node.pokemon.display_name)}
      title={`Open ${node.pokemon.display_name}`}
      className="flex min-w-[62px] shrink-0 flex-col items-center rounded-lg border border-slate-200/90 bg-white px-1.5 py-1.5 transition hover:border-indigo-300 hover:bg-indigo-50/40 cursor-pointer"
    >
      {inner}
    </button>
  );
}

function EvolutionBranch({
  meta,
  node,
  compact,
  onOpenTab,
}: {
  meta: GameMeta;
  node: EvolutionTreeNode;
  compact: boolean;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}): ReactElement {
  const hasManyLeafBranches =
    node.edges.length >= 4 &&
    node.edges.every((edge) => edge.target.edges.length === 0);

  return (
    <div className="flex items-center gap-1">
      <EvolutionNodeCard
        meta={meta}
        node={node}
        compact={compact}
        onOpenTab={onOpenTab}
      />

      {node.edges.length === 1 && (
        <div className="flex items-center gap-1">
          <EvolutionArrow
            conditions={node.edges[0].conditions}
            onOpenTab={onOpenTab}
          />
          <EvolutionBranch
            meta={meta}
            node={node.edges[0].target}
            compact={compact}
            onOpenTab={onOpenTab}
          />
        </div>
      )}

      {node.edges.length > 1 && hasManyLeafBranches && (
        <div className="ml-1 grid grid-cols-1 gap-1.5 border-l-2 border-slate-200/90 pl-2 sm:grid-cols-2">
          {node.edges.map((edge: EvolutionTreeEdge) => (
            <div key={edge.target.slug} className="flex items-center gap-1">
              <EvolutionArrow
                conditions={edge.conditions}
                onOpenTab={onOpenTab}
              />
              <EvolutionNodeCard
                meta={meta}
                node={edge.target}
                compact
                onOpenTab={onOpenTab}
              />
            </div>
          ))}
        </div>
      )}

      {node.edges.length > 1 && !hasManyLeafBranches && (
        <div className="ml-1 flex flex-col gap-2 border-l-2 border-slate-200/90 pl-2">
          {node.edges.map((edge: EvolutionTreeEdge) => (
            <div key={edge.target.slug} className="flex items-center gap-1">
              <EvolutionArrow
                conditions={edge.conditions}
                onOpenTab={onOpenTab}
              />
              <EvolutionBranch
                meta={meta}
                node={edge.target}
                compact={compact}
                onOpenTab={onOpenTab}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Visual evolution family diagram with Pokémon sprites, arrows, and item sprites.
 */
export function EvolutionTree({
  meta,
  root,
  onOpenTab,
}: EvolutionTreeProps): ReactElement | null {
  if (!root) {
    return null;
  }

  const totalNodes = countEvolutionNodes(root);

  if (totalNodes <= 1) {
    return (
      <div className="flex items-center rounded-xl border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5 text-xs text-slate-500">
        Does not evolve
      </div>
    );
  }

  const compact = totalNodes >= 4;

  return (
    <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-2.5">
      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        Evolution
      </div>
      <div className="overflow-x-auto overscroll-x-contain no-scrollbar pb-0.5">
        <div className="inline-flex items-center">
          <EvolutionBranch
            meta={meta}
            node={root}
            compact={compact}
            onOpenTab={onOpenTab}
          />
        </div>
      </div>
    </div>
  );
}
