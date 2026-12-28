import { type ReactElement } from "react";
import { ChevronRight } from "lucide-react";
import { ItemSprite } from "./ItemSprite";
import { PokemonSprite } from "./PokemonSprite";
import { FOCUS_RING } from "./ui";
import { countEvolutionNodes, type EvolutionConditionBadge, type EvolutionTreeEdge, type EvolutionTreeNode } from "../data/evolutions";
import { useIsLab } from "../state/settingsStore";
import type { GameMeta } from "../types/bundle";
import type { TabKind } from "../types/run";

export interface EvolutionTreeProps {
  meta: GameMeta;
  root: EvolutionTreeNode | null;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}

function EvolutionConditionLabel({ condition, onOpenTab }: { condition: EvolutionConditionBadge; onOpenTab: EvolutionTreeProps["onOpenTab"] }): ReactElement {
  const content = (
    <span className="inline-flex flex-col items-center text-center leading-tight">
      <span className="inline-flex items-center justify-center gap-1">
        {condition.itemSlug && condition.itemName && <ItemSprite itemSlug={condition.itemSlug} itemName={condition.itemName} />}
        <span className="text-[11px] font-semibold text-slate-700 whitespace-nowrap">{condition.label}</span>
      </span>
      {condition.sublabel && <span className="text-[10px] font-medium text-slate-500 whitespace-nowrap">{condition.sublabel}</span>}
    </span>
  );

  if (condition.itemSlug && condition.itemName && condition.itemInBundle) {
    const { itemSlug, itemName } = condition;
    return (
      <button type="button" onClick={() => onOpenTab("item", itemSlug, itemName)} title={`View ${itemName}`} className="rounded-md px-1 py-0.5 transition hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer">
        {content}
      </button>
    );
  }
  return <div className="px-0.5">{content}</div>;
}

function EvolutionArrow({ conditions, onOpenTab }: { conditions: EvolutionConditionBadge[]; onOpenTab: EvolutionTreeProps["onOpenTab"] }): ReactElement {
  return (
    <div className="flex min-w-[54px] max-w-[140px] shrink-0 flex-col items-center justify-center gap-0.5 px-1">
      <div className="flex flex-col items-center gap-0.5">
        {conditions.map((cond, idx) => (
          <div key={`${cond.label}-${cond.sublabel ?? ""}-${cond.itemSlug ?? ""}-${idx}`} className="flex flex-col items-center">
            {idx > 0 && <span className="text-[9px] font-medium uppercase tracking-wide text-slate-400">or</span>}
            <EvolutionConditionLabel condition={cond} onOpenTab={onOpenTab} />
          </div>
        ))}
      </div>
      <div className="flex w-full items-center" aria-hidden="true">
        <div className="h-[1.5px] flex-1 rounded-full bg-slate-300" />
        <svg viewBox="0 0 8 10" className="-ml-0.5 h-2.5 w-2 shrink-0 text-slate-400" fill="none">
          <path d="M1.5 1.5L6.5 5L1.5 8.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    </div>
  );
}

function EvolutionNodeCard({ meta, node, compact, onOpenTab }: { meta: GameMeta; node: EvolutionTreeNode; compact: boolean; onOpenTab: EvolutionTreeProps["onOpenTab"] }): ReactElement {
  const inner = (
    <>
      <div className="flex items-center justify-center">
        <PokemonSprite meta={meta} pokemon={node.pokemon} size={compact ? 44 : 52} />
      </div>
      <span className={`mt-0.5 max-w-[104px] truncate text-center text-[11px] font-semibold leading-tight ${node.isCurrent ? "text-indigo-900" : "text-slate-700"}`}>
        {node.pokemon.display_name}
      </span>
    </>
  );

  if (node.isCurrent) {
    return (
      <div aria-current="page" className="flex min-w-[62px] shrink-0 flex-col items-center rounded-lg border border-indigo-300 bg-indigo-50/90 px-1.5 py-1.5 ring-1 ring-indigo-200/70">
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

function EvolutionBranch({ meta, node, compact, onOpenTab }: { meta: GameMeta; node: EvolutionTreeNode; compact: boolean; onOpenTab: EvolutionTreeProps["onOpenTab"] }): ReactElement {
  const isLeafFan = node.edges.length >= 4 && node.edges.every((edge) => edge.target.edges.length === 0);

  return (
    <div className="flex items-center gap-1">
      <EvolutionNodeCard meta={meta} node={node} compact={compact} onOpenTab={onOpenTab} />
      {node.edges.length === 1 && (
        <div className="flex items-center gap-1">
          <EvolutionArrow conditions={node.edges[0].conditions} onOpenTab={onOpenTab} />
          <EvolutionBranch meta={meta} node={node.edges[0].target} compact={compact} onOpenTab={onOpenTab} />
        </div>
      )}
      {node.edges.length > 1 && (
        <div className={`ml-1 border-l-2 border-slate-200/90 pl-2 ${isLeafFan ? "grid grid-cols-1 gap-1.5 sm:grid-cols-2" : "flex flex-col gap-2"}`}>
          {node.edges.map((edge: EvolutionTreeEdge) => (
            <div key={edge.target.slug} className="flex items-center gap-1">
              <EvolutionArrow conditions={edge.conditions} onOpenTab={onOpenTab} />
              {isLeafFan ? (
                <EvolutionNodeCard meta={meta} node={edge.target} compact onOpenTab={onOpenTab} />
              ) : (
                <EvolutionBranch meta={meta} node={edge.target} compact={compact} onOpenTab={onOpenTab} />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function LabConditionBadge({ condition, onOpenTab }: { condition: EvolutionConditionBadge; onOpenTab: EvolutionTreeProps["onOpenTab"] }): ReactElement {
  const inner = (
    <span className="inline-flex items-center gap-1 leading-tight">
      {condition.itemSlug && condition.itemName && <ItemSprite itemSlug={condition.itemSlug} itemName={condition.itemName} />}
      <span className="whitespace-nowrap text-[10px] font-semibold text-[var(--ce-text-muted)]">
        {condition.label}
        {condition.sublabel ? ` · ${condition.sublabel}` : ""}
      </span>
    </span>
  );
  if (condition.itemSlug && condition.itemName && condition.itemInBundle) {
    const { itemSlug, itemName } = condition;
    return (
      <button
        type="button"
        onClick={() => onOpenTab("item", itemSlug, itemName)}
        title={`View ${itemName}`}
        className={`inline-flex cursor-pointer items-center rounded border border-[var(--ce-border)] bg-[var(--ce-well)] px-1 py-0.5 transition hover:border-[var(--ce-accent)] hover:bg-[var(--ce-accent-soft)] ${FOCUS_RING}`}
      >
        {inner}
      </button>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-[var(--ce-border)] bg-[var(--ce-well)] px-1 py-0.5">
      {inner}
    </span>
  );
}

function LabEvolutionArrow({ conditions, onOpenTab }: { conditions: EvolutionConditionBadge[]; onOpenTab: EvolutionTreeProps["onOpenTab"] }): ReactElement {
  return (
    <div className="flex min-w-[44px] max-w-[128px] shrink-0 flex-col items-center justify-center gap-0.5 px-0.5">
      {conditions.map((cond, idx) => (
        <div key={`${cond.label}-${cond.sublabel ?? ""}-${cond.itemSlug ?? ""}-${idx}`} className="flex flex-col items-center">
          {idx > 0 && <span className="text-[9px] font-medium uppercase tracking-wide text-[var(--ce-text-muted)]">or</span>}
          <LabConditionBadge condition={cond} onOpenTab={onOpenTab} />
        </div>
      ))}
      <div className="flex w-full items-center" aria-hidden="true">
        <div className="h-[1.5px] flex-1 bg-[var(--ce-border)]" />
        <ChevronRight className="-ml-1.5 h-3 w-3 shrink-0 text-[var(--ce-text-muted)]" />
      </div>
    </div>
  );
}

function LabEvolutionNodeCard({ meta, node, compact, onOpenTab }: { meta: GameMeta; node: EvolutionTreeNode; compact: boolean; onOpenTab: EvolutionTreeProps["onOpenTab"] }): ReactElement {
  const inner = (
    <>
      <PokemonSprite meta={meta} pokemon={node.pokemon} size={compact ? 40 : 46} />
      <span
        className={`mt-0.5 max-w-[84px] truncate text-center text-[11px] font-bold leading-tight ${
          node.isCurrent ? "text-[var(--ce-accent-text)]" : "text-[var(--ce-text)]"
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
        className="flex min-w-[60px] shrink-0 flex-col items-center rounded-lg border border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] px-1.5 py-1.5"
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
      className={`flex min-w-[60px] shrink-0 cursor-pointer flex-col items-center rounded-lg border border-transparent bg-[var(--ce-surface)] px-1.5 py-1.5 transition hover:border-[var(--ce-accent)] ${FOCUS_RING}`}
    >
      {inner}
    </button>
  );
}

function LabLeafFanTile({ meta, edge, onOpenTab }: { meta: GameMeta; edge: EvolutionTreeEdge; onOpenTab: EvolutionTreeProps["onOpenTab"] }): ReactElement {
  const { target, conditions } = edge;
  const openTarget = () => onOpenTab("pokemon", target.slug, target.pokemon.display_name);

  return (
    <div
      aria-current={target.isCurrent ? "page" : undefined}
      className={`flex min-w-0 flex-col rounded-lg border px-2 py-1.5 transition ${
        target.isCurrent
          ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)]"
          : "border-transparent bg-[var(--ce-surface)] hover:border-[var(--ce-accent)]"
      }`}
    >
      {target.isCurrent ? (
        <div className="flex min-w-0 items-center gap-1.5 text-left">
          <span className="shrink-0">
            <PokemonSprite meta={meta} pokemon={target.pokemon} size={32} />
          </span>
          <span className="min-w-0 flex-1 truncate text-xs font-bold leading-tight text-[var(--ce-accent-text)]">
            {target.pokemon.display_name}
          </span>
        </div>
      ) : (
        <button
          type="button"
          onClick={openTarget}
          title={`Open ${target.pokemon.display_name}`}
          className={`flex min-w-0 cursor-pointer items-center gap-1.5 rounded text-left ${FOCUS_RING}`}
        >
          <span className="shrink-0">
            <PokemonSprite meta={meta} pokemon={target.pokemon} size={32} />
          </span>
          <span className="min-w-0 flex-1 truncate text-xs font-bold leading-tight text-[var(--ce-text)] hover:text-[var(--ce-accent-text)]">
            {target.pokemon.display_name}
          </span>
        </button>
      )}
      {conditions.length > 0 && (
        <div className="-mt-0.5 flex flex-wrap gap-1 pl-[38px]">
          {conditions.map((cond, idx) => (
            <LabConditionBadge
              key={`${cond.label}-${cond.sublabel ?? ""}-${cond.itemSlug ?? ""}-${idx}`}
              condition={cond}
              onOpenTab={onOpenTab}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function LabEvolutionBranch({ meta, node, compact, onOpenTab }: { meta: GameMeta; node: EvolutionTreeNode; compact: boolean; onOpenTab: EvolutionTreeProps["onOpenTab"] }): ReactElement {
  const isLeafFan = node.edges.length >= 4 && node.edges.every((edge) => edge.target.edges.length === 0);

  if (isLeafFan) {
    return (
      <div className="flex w-full flex-col gap-2">
        <div className="flex items-center">
          <LabEvolutionNodeCard meta={meta} node={node} compact onOpenTab={onOpenTab} />
        </div>
        <div data-evo-leaf-fan="true" className="grid grid-cols-2 gap-1.5">
          {node.edges.map((edge: EvolutionTreeEdge) => (
            <LabLeafFanTile key={edge.target.slug} meta={meta} edge={edge} onOpenTab={onOpenTab} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1">
      <LabEvolutionNodeCard meta={meta} node={node} compact={compact} onOpenTab={onOpenTab} />
      {node.edges.length === 1 && (
        <div className="flex items-center gap-1">
          <LabEvolutionArrow conditions={node.edges[0].conditions} onOpenTab={onOpenTab} />
          <LabEvolutionBranch meta={meta} node={node.edges[0].target} compact={compact} onOpenTab={onOpenTab} />
        </div>
      )}
      {node.edges.length > 1 && (
        <div className="ml-1 flex flex-col gap-2 border-l-2 border-[var(--ce-border)] pl-2">
          {node.edges.map((edge: EvolutionTreeEdge) => (
            <div key={edge.target.slug} className="flex items-center gap-1">
              <LabEvolutionArrow conditions={edge.conditions} onOpenTab={onOpenTab} />
              <LabEvolutionBranch meta={meta} node={edge.target} compact={compact} onOpenTab={onOpenTab} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function EvolutionTree({ meta, root, onOpenTab }: EvolutionTreeProps): ReactElement | null {
  const isLab = useIsLab();
  if (!root) return null;
  const totalNodes = countEvolutionNodes(root);

  if (isLab) {
    if (totalNodes <= 1) {
      return (
        <div className="ce-well px-3 py-2 text-xs text-[var(--ce-text-muted)]">
          Does not evolve
        </div>
      );
    }
    return (
      <div className="ce-well overflow-x-auto overscroll-x-contain no-scrollbar px-2.5 py-2.5">
        <LabEvolutionBranch meta={meta} node={root} compact={totalNodes >= 4} onOpenTab={onOpenTab} />
      </div>
    );
  }

  if (totalNodes <= 1) {
    return (
      <div className="flex items-center rounded-xl border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5 text-xs text-slate-500">
        Does not evolve
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-2.5">
      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Evolution</div>
      <div className="overflow-x-auto overscroll-x-contain no-scrollbar pb-0.5">
        <div className="inline-flex items-center">
          <EvolutionBranch meta={meta} node={root} compact={totalNodes >= 4} onOpenTab={onOpenTab} />
        </div>
      </div>
    </div>
  );
}
