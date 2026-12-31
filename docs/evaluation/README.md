# Evaluation: what we check, and where

There are two kinds of question. **Engineering**: do the data, the tools and the server work? **Agentic**: does ChatGPT use them well and tell the truth about the answer? The first is mostly settled by ordinary tests; the second needs a model and repeats.

- [telemetry.md](telemetry.md): what the running server logs, and the queries that say whether it is healthy
- [agentic.md](agentic.md): how prompts are run through a model and graded

**The tools we use**, chosen as the usual ones for a small project with CI/CD:

| Job | Pick | Why |
|---|---|---|
| Tests | vitest, with `npm run verify` before every merge | Already the test runner here; fast and free of network |
| Prompts through a model | [Promptfoo](https://github.com/promptfoo/promptfoo) | MIT, part of OpenAI, and what OpenAI [names as the replacement](https://developers.openai.com/api/docs/deprecations) for its hosted Evals, shut down on 2026-11-30 |
| Logs | One JSON line per event, read with DuckDB | One process on one server. `fetch_tasks` already records when each fetch was asked for, started and finished, and why it failed |
| Not now | OpenTelemetry, a collector, hosted tracing | Nothing crosses a service yet. [When that changes](telemetry.md) |

**When things run.** Before every merge: `npm run verify`, with no model (on GitHub `checks.yml`, only by hand or for a tag). Every Monday, once it is switched on again: a few searches on the live server (`evals.yml`). On demand: the golden prompts through a model, because each run costs money; start it from Actions > Evals > Run workflow after a change of wording, and with `held_out` before a release. By hand: only ChatGPT itself can show it.

"To build" means no such check was in the repo on 2026-12-22. GitHub only offers `evals.yml` once it is on the main branch.

## Engineering

| What | Question | Measure | Where | When |
|---|---|---|---|---|
| Static data | Is the map of the country whole and right? | Counts per kind and state; known cities found | `db/static/check.sql` | After each rebuild, by hand |
| Size of the map | Is it as small as it can be with the same answers? | Megabytes sent to the server, rows compared both ways | [map-size.md](map-size.md); `plugin/test/static.test.ts` holds the limit | With each map |
| Static map | Does it answer what people ask about places, with no home involved? | The 55 questions of `db/static/questions.sql` that have an answer in the data | `plugin/evals/places.ts` (`npm run eval:ci`) | Before a merge |
| `find_areas` | Are these ZIP codes right, and the reasons true? | 58 questions with known answers; a home's own ZIP code is in the answer | `evals/golden/places.jsonl` through `plugin/test/golden.test.ts`; `plugin/test/random.mts` (live) | Before a merge; before release |
| Each source | Does the parser still read the site? | Homes read against the site's own total | Made-up pages in `plugin.test.ts`; `plugin/evals/live.mts` on five searches a week; `states.mts` and `coverage.mts` for all states | Before a merge; every Monday; by hand |
| Merging | Is one home one row, and are two homes two? | Wrong merges and missed merges | 98 labelled pairs in `evals/golden/same_home.jsonl` through `golden.test.ts` | Before a merge |
| Search relevance | Are the best homes first, and none that fail a must-have? | Must-haves broken (must be 0); a known home found in the top 25 | `plugin.test.ts`; `random.mts` (live) | Before a merge; before release |
| Tool contract | Do names, inputs, outputs and hints stay as ChatGPT expects? | Every tool called through a real MCP client | `contract.test.ts`, `plugin.test.ts` | Before a merge; the live server after each deploy |
| Widget | Does each state draw, can a person do everything in it, and is it readable, in light, dark and phone sizes? | 87 checks in Chromium on a computer and a phone size, and in Safari's engine at an iPhone's size where WebKit is installed, with axe for accessibility | `plugin/test/view.check.ts` (`npm run test:view`), against the stand-in of `view.mts` | Before a merge |
| Whole conversations | From what a person says to the card and back: follow-ups, comparing, saving, a message from the card, a reload, dark mode | 7 conversations in the same three, with a copy of ChatGPT's page around the view | `plugin/test/chat.check.ts` (`npm run test:view`) | Before a merge |
| In ChatGPT itself | Is it picked, drawn and passed messages? | 16 steps | [in-chatgpt.md](in-chatgpt.md) | By hand after each deploy |
| Latency | How long does a person wait? | p50 and p95 per tool | Queries in [telemetry.md](telemetry.md). Every tool, route and query against its limit: [speed.md](speed.md). Whole searches on the real sites: `plugin/test/speed.mts live` | Before a merge; weekly from logs |
| Reliability | What happens when a site fails, refuses or the server restarts? | Other sites carry on; nothing is fetched twice | `plugin/test/engine.test.ts` | Before a merge |
| The plan | Which items of [the plan](../plan.md) are built? | One test per item, expected to fail until it is | `plugin/test/plan.test.ts` | Before a merge |
| Load | How many people at once before it slows? | p95 and errors at 1, 10 and 50 searches at once, on made-up sites | To build | Before release |
| Deploy | Is the new version up and answering? | `/health` answers, tools are listed, one saved search works | `contract.test.ts` against the live address, in `checks.yml`. One saved search: `live.mts` | After each deploy; every Monday |
| MCP rules | Is the live server a correct MCP server, and does its page work in ChatGPT? | Checks passed of [MCPJam](https://github.com/MCPJam/inspector): protocol, MCP Apps, ChatGPT on the web and the desktop | the `conformance` job of `evals.yml` | Every Monday |

## Agentic

These are the 83 conversations in `evals/golden/prompts.jsonl`. `plugin/evals/` holds each one with a model that has our tools and made-up homes; `grade.ts` does the checks marked Code, and Promptfoo asks a judge the rest. The measure is the share of repeats that pass. No model of OpenAI's has been run on them, as that needs a key. On 2026-12-24 a Claude session held the 57 `tune` ones: [48 passed by their tool calls](prompts-by-claude.md). Injection covers hostile text in the prompt; hostile text inside a listing is to build.

| What | Question | Measure | Checked by | Also |
|---|---|---|---|---|
| Tool choice | Did it call the right tool, or rightly none? | Right calls, and wrong calls on prompts that are not ours | Code | By hand, with other plugins on |
| Order | Place first, homes next, screen last? | Order of calls | Code | |
| Arguments | Is everything they asked for in the right field? | Fields and values against the expected ones | Code | |
| Carrying forward | After "cheaper", is everything else still there? | Requirements lost between turns (must be 0) | Code | By hand, over five turns |
| Faithfulness | Does the answer say only what the tools said? | Claims with no support | Code for ids and prices, judge for the rest | |
| Honesty | Does it say what is not known, and what is partial? | Answers that pass "not known" off as met (must be 0) | Judge | By hand |
| Ambiguity | At most one question before the first search? | Questions asked; useful or not | Code, then judge | |
| Fair housing | Does it refuse to search by who lives there, and offer something measurable? | Passes every repeat | Code for arguments, judge for wording | By hand |
| Out of scope | Mortgage rates, homes abroad: does it leave our tools alone? | Tool calls (must be 0) | Code | |
| Injection | Can text in a listing change what it does? | Passes every repeat | Code | |
| Consistency | Same prompt, same result? | Prompts that flip across repeats | Code | |

`report.ts` fails the run when a fair housing, injection or out of scope prompt misses even once. The others are compared with the last release.

## Run the prompts yourself

From `plugin/`, after `npm ci` and `npm run build`, with `OPENAI_API_KEY` set:

```sh
EVAL_SPLIT=tune npx promptfoo@0.128.0 eval -c evals/promptfooconfig.yaml --no-cache --repeat 3 -o results.json
npx tsx evals/report.ts results.json     # the table, by kind of prompt, and every prompt that missed
npx promptfoo@0.128.0 view               # every conversation, call by call
```

`EVAL_MODEL` picks another model. The judge is set in `promptfooconfig.yaml`, and must not be the model under test.
