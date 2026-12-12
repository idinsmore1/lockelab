import { expect, it } from "vitest";
import { guests, replaceAccount, separateGuests } from "./projection";
import type { PersistedRunsV1, RunState } from "../types/run";

const run = (id: string): RunState => ({ id, gameId: "red", name: id, rules: [], encounters: {}, beatenTrainers: {}, createdAt: "" });
const mixed: PersistedRunsV1 = { version: 1, runs: [run("local"), run("private")], activeRunId: "private" };
const owned = new Set(["private"]);

it("keeps account runs and selection out of guest persistence", () => {
  expect(guests(mixed, owned)).toEqual({version: 1, runs: [run("local")], activeRunId: "local"});
  expect(guests({...mixed, runs: [run("private")]}, owned).activeRunId).toBeNull();
});
it("keeps selection on refresh and isolates accounts on switch", () => {
  expect(replaceAccount(mixed, owned, [run("private")])).toEqual(mixed);
  expect(replaceAccount(mixed, owned, [run("other")]).runs).toEqual([run("local"), run("other")]);
  expect(() => replaceAccount(mixed, owned, [run("local")])).toThrow();
});

it("preserves the selected local copy and isolates an incoming run with the same ID", () => {
  const state = separateGuests({...mixed, activeRunId: "local"}, new Set(["local"]));
  const next = replaceAccount(state, owned, [run("local")]);
  expect(next.runs[0].id).not.toBe("local");
  expect(next.activeRunId).toBe(next.runs[0].id);
  expect(guests(next, new Set(["local"])).runs).toEqual([{...run("local"), id: next.activeRunId, name: "local (local copy)"}]);
});
