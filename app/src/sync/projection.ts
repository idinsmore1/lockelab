import type { PersistedRunsV1, RunState } from "../types/run";

function project(state: PersistedRunsV1, runs: RunState[]): PersistedRunsV1 {
  const activeRunId = runs.some(r => r.id === state.activeRunId) ? state.activeRunId : runs[0]?.id ?? null;
  return { version: 1, runs, activeRunId };
}

// Never write account snapshots into the guest localStorage key.
export function guests(state: PersistedRunsV1, owned: ReadonlySet<string>): PersistedRunsV1 {
  return owned.size ? project(state, state.runs.filter(r => !owned.has(r.id))) : state;
}

export function replaceAccount(state: PersistedRunsV1, owned: ReadonlySet<string>, incoming: RunState[]): PersistedRunsV1 {
  const local = guests(state, owned).runs;
  const ids = new Set(local.map(r => r.id));
  if (incoming.some(r => ids.has(r.id))) throw new Error("A local run has the same ID. Export it before syncing.");
  return project(state, [...local, ...incoming]);
}
