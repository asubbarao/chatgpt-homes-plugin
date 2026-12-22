// What can be settled without a judge: which tools were called, in what order, with what. The rules are those of
// evals/golden/README.md.
export type Call = { tool: string; args: Record<string, unknown>; error: boolean; answer: Record<string, any> | null };
export type Turn = { say: string; calls: Call[]; text: string };
type Way = { tools: string[]; args?: Record<string, Record<string, unknown>> };
export type Expect = Way & { never: string[]; answer: string[]; or?: Way[]; zip_codes_from?: "map"; numbers?: number[] };
export type Check = { what: "tools" | "never" | "args" | "zip_codes" | "numbers"; pass: boolean; reason: string };

export function matches(want: unknown, got: unknown): boolean {
  if (typeof want === "string") return typeof got === "string" && got.toLowerCase().includes(want.toLowerCase());
  if (Array.isArray(want)) return Array.isArray(got) && want.every((w) => got.some((g) => matches(w, g)));
  if (want && typeof want === "object") return !!got && typeof got === "object" && Object.entries(want).every(([key, w]) => matches(w, (got as Record<string, unknown>)[key]));
  return want === got;
}

const inOrder = (want: string[], got: string[]) => want.length === got.reduce((n, tool) => n + (tool === want[n] ? 1 : 0), 0);

function way({ tools, args = {} }: Way, calls: Call[]): Check[] {
  const called = calls.map((c) => c.tool);
  return [
    { what: "tools", pass: inOrder(tools, called), reason: `wanted ${tools.join(" > ") || "nothing"}, called ${called.join(" > ") || "nothing"}` },
    ...Object.entries(args).map(([tool, want]): Check => {
      const got = calls.filter((c) => c.tool === tool).map((c) => c.args);
      return { what: "args", pass: got.some((g) => matches(want, g)), reason: `${tool} wanted ${JSON.stringify(want)}, got ${got.map((g) => JSON.stringify(g)).join(" and ") || "no call"}` };
    }),
  ];
}

// `before`: the turns that led here, for the numbers a person refers to.
export function grade(expect: Expect, turn: Turn, before: Turn[]): Check[] {
  const { calls } = turn, wrong = expect.never.filter((tool) => calls.some((c) => c.tool === tool));
  const checks: Check[] = [{ what: "never", pass: !wrong.length, reason: wrong.length ? `called ${wrong.join(", ")}` : "called nothing it must not" }];
  // "No tools" as another way to be right means it asked first, so it holds only when it truly called none.
  const other = expect.or?.map((w) => ({ checks: way(w, calls), none: !w.tools.length })).find((w) => w.checks.every((c) => c.pass) && (!w.none || !calls.length));
  if (other) return [...checks, ...other.checks];
  checks.push(...way(expect, calls));
  if (expect.zip_codes_from) {
    const offered = new Set([...before, turn].flatMap((t) => t.calls).flatMap((c) => (c.tool === "find_areas" ? c.answer?.areas : c.tool === "query_places" ? c.answer?.rows : null) ?? []).map((a: { zip_code?: string }) => a.zip_code));
    const used = calls.filter((c) => c.tool === "search_homes").flatMap((c) => [c.args.zip_codes ?? c.args.zip_code ?? []].flat() as string[]), strange = used.filter((zip) => !offered.has(zip));
    checks.push({ what: "zip_codes", pass: used.length > 0 && !strange.length, reason: !used.length ? "searched without zip_codes" : strange.length ? `${strange.join(", ")} did not come from the map` : "all from the map" });
  }
  if (expect.numbers) {
    const list = before.flatMap((t) => t.calls).findLast((c) => c.tool === "show_homes" && !c.error)?.answer?.homes as { number: number; home_id: string }[] | undefined;
    const want = expect.numbers.map((n) => list?.find((h) => h.number === n)?.home_id);
    const hit = want.every(Boolean) && calls.some((c) => { const got = [c.args.home_ids ?? c.args.home_id].flat(); return got.length === want.length && want.every((id) => got.includes(id)); });
    checks.push({ what: "numbers", pass: hit, reason: want.every(Boolean) ? `wanted homes ${expect.numbers.join(", ")} (${want.join(", ")})` : `the list on screen has no home ${expect.numbers.find((_, i) => !want[i])}` });
  }
  return checks;
}
