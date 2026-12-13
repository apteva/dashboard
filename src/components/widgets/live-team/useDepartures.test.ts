import { afterEach, expect, test } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useDepartures } from "./useDepartures";
import type { Member, Station } from "./activity";

afterEach(cleanup);

const team: Member[] = ["a", "b", "c"].map(key => ({ key, name: key, role: "", status: "", links: [] }));

function setup() {
  const { result, rerender } = renderHook(
    ({ rows, roster, scope, live }) => useDepartures(rows, roster, scope, live, []),
    { initialProps: { rows: team, roster: team, scope: "team", live: true } },
  );
  return {
    result,
    update: (rows: Member[], roster = rows, scope = "team", live = true) => rerender({ rows, roster, scope, live }),
  };
}

test("deleted agents keep their slots until each exit ends and a returning agent cancels its exit", () => {
  const { result, update } = setup();
  update([team[0], team[2]]);
  expect(result.current.displayed).toEqual(team);
  expect([...result.current.leaving]).toEqual(["b"]);
  update([team[2]]);
  expect([...result.current.leaving]).toEqual(["a", "b"]);
  act(() => result.current.finish("b"));
  expect(result.current.displayed).toEqual([team[0], team[2]]);
  update(team);
  expect(result.current.leaving.size).toBe(0);
  expect(result.current.displayed).toEqual(team);
});

test("paging, scope changes and replay do not animate deletions", () => {
  const { result, update } = setup();
  update([team[1]], team);
  expect(result.current.displayed).toEqual([team[1]]);
  update([], [], "other");
  expect(result.current.displayed).toEqual([]);
  update(team);
  update([], [], "team", false);
  expect(result.current.displayed).toEqual([]);
});

test("an agent keeps its shared app column during deletion", () => {
  const app: Station = { key: "shared", name: "Chat", status: "running", view: "conversation", tools: [] };
  const { result, rerender } = renderHook(
    (show: boolean) => useDepartures(show ? team : [], show ? team : [], "by app", true, show ? [app] : []),
    { initialProps: true },
  );
  rerender(false);
  expect(result.current.stations).toEqual([app]);
  act(() => team.forEach(m => result.current.finish(m.key)));
  expect(result.current.stations).toEqual([]);
});
