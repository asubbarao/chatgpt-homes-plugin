# Evaluation: what we check, and where

There are two kinds of question. **Engineering**: do the data, the tools and the server work? **Agentic**: does ChatGPT use them well and tell the truth about the answer? The first is mostly settled by ordinary tests; the second needs a model and repeats.

- [telemetry.md](telemetry.md): what the running server logs, and the queries that say whether it is healthy
- [agentic.md](agentic.md): how prompts are run through a model and graded

**The tools we use**, chosen as the usual ones for a small project with CI/CD:

| Job | Pick | Why |
|---|---|---|
| Tests | vitest in GitHub Actions, on every push | Already the test runner here; fast and free of network |
| Prompts through a model | [Promptfoo](https://github.com/promptfoo/promptfoo) | MIT, part of OpenAI, and what OpenAI [names as the replacement](https://developers.openai.com/api/docs/deprecations) for its hosted Evals, shut down on 2026-11-30 |
| Logs | One JSON line per event, read with DuckDB | One process on one server. `fetch_tasks` already records when each fetch was asked for, started and finished, and why it failed |
| Not now | OpenTelemetry, a collector, hosted tracing | Nothing crosses a service yet. [When that changes](telemetry.md) |

**When things run.** Every push: no network, no model, under a few minutes. Nightly: costs money or touches live sites. Before release: slow, or needs held-out prompts. By hand: only ChatGPT itself can show it.

"To build" means no such check was in the repo on 2026-12-22. The GitHub Actions workflow, log lines and golden set were being written alongside this page; until the workflow is in, "every push" checks run with `npm test`.

## Engineering

| What | Question | Measure | Where | When |
|---|---|---|---|---|
| Static data | Is the map of the country whole and right? | Counts per kind and state; known cities found | `db/static/check.sql` | After each rebuild, by hand |
| `find_areas` | Are these ZIP codes right, and the reasons true? | Known places give known ZIP codes; a home's own ZIP code is in the answer | `plugin/test/plugin.test.ts`; `plugin/test/random.mts` (live) | Every push; before release |
| Each source | Does the parser still read the site? | Homes read against the site's own total | Made-up pages in `plugin.test.ts`; `states.mts` and `coverage.mts` (live) | Every push; live by hand today, nightly to build |
| Merging | Is one home one row, and are two homes two? | Wrong merges and missed merges | Made-up cases in `plugin.test.ts`. A hand-labelled set of real pairs: to build | Every push |
| Search relevance | Are the best homes first, and none that fail a must-have? | Must-haves broken (must be 0); a known home found in the top 25 | `plugin.test.ts`; `random.mts` (live) | Every push; before release |
| Tool contract | Do names, inputs, outputs and hints stay as ChatGPT expects? | Every tool called through a real MCP client | `plugin.test.ts` | Every push |
| Widget | Does each state draw, in light, dark and phone sizes? | Looked at in a stand-in for ChatGPT | `plugin/test/view.mts` (`npm run view`). Automatic check: to build | By hand |
| Latency | How long does a person wait? | p50 and p95 per tool | Queries in [telemetry.md](telemetry.md). Speed test: to build | Weekly from logs |
| Reliability | What happens when a site fails, refuses or the server restarts? | Other sites carry on; nothing is fetched twice | `plugin/test/engine.test.ts` | Every push |
| Load | How many people at once before it slows? | p95 and errors at 1, 10 and 50 searches at once, on made-up sites | To build | Before release |
| Deploy | Is the new version up and answering? | `/health` answers, tools are listed, one saved search works | To build | After each deploy |

## Agentic

All of these are to build, as prompts in the golden set run by Promptfoo. The measure is the share of repeats that pass. Every one runs nightly, and with held-out prompts before release, unless the last column says otherwise.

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

A check that must be 0, or must pass every repeat, blocks a release. The others are compared with the last release.
