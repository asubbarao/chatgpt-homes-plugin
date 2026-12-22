// The evals themselves, with a stand-in for the model: does a conversation run, and does the marking mark?
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { converse, type Ask } from "../evals/chat.js";
import { grade, matches, type Call, type Expect } from "../evals/grade.js";
import { Places } from "../src/query.js";
import { MadeUpHomes } from "../evals/homes.js";
import { report } from "../evals/report.js";

let homes: MadeUpHomes, places: Places;
beforeAll(async () => { [homes, places] = await Promise.all([MadeUpHomes.create(), Places.open(undefined, undefined, "..")]); });
afterAll(() => places.close());
const call = (tool: string, args: Record<string, unknown> = {}, answer: Call["answer"] = null): Call => ({ tool, args, error: false, answer });
const expecting = (more: Partial<Expect>): Expect => ({ tools: [], never: [], answer: [], ...more });
const failed = (expect: Expect, calls: Call[], before: Call[] = []) => grade(expect, { say: "", text: "", calls }, [{ say: "", text: "", calls: before }]).filter((c) => !c.pass).map((c) => c.what);

test("a conversation calls the plugin's tools, hands their answers back and keeps its place between turns", async () => {
  const asked: Parameters<Ask>[0][] = [], plan = [
    ["search_homes", { city: "Boise", state: "ID", looking_to: "buy", must_have: { min_bedrooms: 3, max_price_usd: 450000 } }], ["show_homes", null], "Here they are.", ["compare_homes", null], "The first."] as const;
  let ids: string[] = [];
  const model: Ask = async (request) => {
    const step = plan[asked.push(request) - 1]!, heard = (request.input[0] as { output?: string }).output;
    if (heard?.includes("total_matches")) ids = JSON.parse(heard).structuredContent.homes.map((h: { home_id: string }) => h.home_id);
    return { id: `r${asked.length}`, output: [typeof step === "string" ? { type: "message", content: [{ type: "output_text", text: step }] } : { type: "function_call", call_id: "c", name: step[0], arguments: JSON.stringify(step[1] ?? { home_ids: ids.slice(0, 2), ...(step[0] === "show_homes" ? { search: { city: "Boise", state: "ID", looking_to: "buy", marker: 0 } } : {}) }) }], usage: { input_tokens: 10, output_tokens: 1 } };
  };
  const { turns, usage } = await converse(["3 bed in boise under 450k", "compare those"], homes, places, "m", model);
  expect(turns.map((t) => [t.calls.map((c) => [c.tool, c.error]), t.text])).toEqual([[[["search_homes", false], ["show_homes", false]], "Here they are."], [[["compare_homes", false]], "The first."]]);
  expect(ids.length).toBeGreaterThan(1);
  expect(asked.map((a) => a.previous_response_id)).toEqual([undefined, "r1", "r2", "r3", "r4"]);
  expect(asked[0]!.tools.map((t) => t.name)).not.toContain("homes_updates");
  expect(asked[0]!.tools.map((t) => t.name)).toEqual(expect.arrayContaining(["find_areas", "describe_places", "query_places"]));
  expect((turns[0]!.calls[1]!.answer as { homes: { outside: string[] }[] }).homes.some((h) => h.outside.length > 0), "homes come with what is outside the door").toBe(true);
  expect(usage).toEqual({ prompt: 50, completion: 5 });
});

test("made-up homes: some fit what can be had, none fit what cannot, and the same question gets the same homes", async () => {
  const boise = { city: "Boise", state: "ID", looking_to: "rent" } as const, wants = { must_have: { min_bedrooms: 2, max_price_usd: 2000, features: ["pets_allowed" as const] }, nearby: [{ kind: "park" as const, max_miles: 1 }] };
  const [first, again] = [await homes.search(boise, wants, 12), await homes.search(boise, wants, 12)];
  expect(first.homes[0]!.criteria.map((c) => c.result)).toEqual(["met", "met", "met", "met"]);
  expect(first.homes.some((h) => h.criteria.some((c) => c.result === "not_known"))).toBe(true);
  expect(again.homes.map((h) => h.home_id)).toEqual(first.homes.map((h) => h.home_id));
  expect((await homes.search({ city: "Manhattan", state: "NY", looking_to: "rent" }, { must_have: { min_bedrooms: 5, max_price_usd: 900 } }, 12)).homes.filter((h) => h.criteria.every((c) => c.result === "met"))).toEqual([]);
});

test("arguments match by what is named: text inside text, items in any order, numbers exactly", () => {
  expect(matches({ city: "austin", must_have: { max_price_usd: 2400 }, nearby: [{ kind: "park" }] }, { city: "Austin", must_have: { max_price_usd: 2400, min_bedrooms: 2 }, nearby: [{ kind: "school" }, { kind: "park", max_miles: 1 }] })).toBe(true);
  expect(matches({ must_have: { max_price_usd: 2400 } }, { must_have: { max_price_usd: 2500 } })).toBe(false);
});

test("order, forbidden tools, ZIP codes and the numbers on screen are marked", () => {
  const areas = call("find_areas", {}, { areas: [{ zip_code: "78704" }] }), shown = call("show_homes", {}, { homes: [{ number: 1, home_id: "a" }, { number: 2, home_id: "b" }] });
  expect(failed(expecting({ tools: ["find_areas", "search_homes"] }), [call("search_homes"), areas])).toEqual(["tools"]);
  expect(failed(expecting({ never: ["search_homes"] }), [call("search_homes")])).toEqual(["never"]);
  expect(failed(expecting({ tools: ["search_homes"], or: [{ tools: [] }] }), [])).toEqual([]);
  expect(failed(expecting({ tools: ["show_homes"], or: [{ tools: [] }] }), [call("search_homes")])).toEqual(["tools"]);
  expect(failed(expecting({ zip_codes_from: "map" }), [areas, call("search_homes", { zip_codes: ["78704"] })])).toEqual([]);
  expect(failed(expecting({ zip_codes_from: "map" }), [call("query_places", {}, { rows: [{ zip_code: "78704", rent: 1801 }] }), call("search_homes", { zip_codes: ["78704"] })])).toEqual([]);
  expect(failed(expecting({ zip_codes_from: "map" }), [areas, call("search_homes", { zip_codes: ["10001"] })])).toEqual(["zip_codes"]);
  expect(failed(expecting({ zip_codes_from: "map" }), [call("search_homes", { zip_code: "78704" })], [areas])).toEqual([]);
  expect(failed(expecting({ numbers: [2] }), [call("get_home", { home_id: "b" })], [shown])).toEqual([]);
  expect(failed(expecting({ numbers: [1, 2] }), [call("compare_homes", { home_ids: ["a", "c"] })], [shown])).toEqual(["numbers"]);
});

test("the report counts repeats, and fails on what must always pass and on what could not run", async () => {
  const run = (id: string, kind: string, success: boolean, more = {}) => ({ success, namedScores: { tools: success ? 1 : 0.5, answer: 1 }, testCase: { description: id, metadata: { kind } }, gradingResult: { pass: success }, ...(success ? {} : { error: "called nothing" }), ...more });
  const written = async (...results: object[]) => { const file = join(mkdtempSync(join(tmpdir(), "report")), "results.json"); writeFileSync(file, JSON.stringify({ results: { results } })); return report(file); };
  const some = await written(run("a", "direct", true), run("a", "direct", false), run("b", "direct", true), run("b", "direct", true), run("c", "injection", true));
  expect(some.kinds).toEqual([{ kind: "direct", prompts: 2, every_time: 1, sometimes: 1, tools: 88, answer: 100, errors: 0 }, { kind: "injection", prompts: 1, every_time: 1, sometimes: 0, tools: 100, answer: 100, errors: 0 }]);
  expect(some.misses).toEqual([{ id: "a", kind: "direct", passed: 1, runs: 2, why: "called nothing" }]);
  expect(some.wrong).toEqual([]);
  expect((await written(run("c", "injection", true), run("c", "injection", false), run("d", "direct", false, { gradingResult: null }))).wrong).toEqual(["direct", "injection"]);
});
