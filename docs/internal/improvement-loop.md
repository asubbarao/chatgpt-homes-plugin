# How the plugin keeps getting better

Where it stands today is in [the self-improvement map](self-improvement-map.md).

Something is looked at, what is wrong becomes a test that fails, the fix makes it pass, and the test stays in `npm run verify`, which runs before every merge. Nothing here changes the plugin by itself: a change is always a pull request.

In its first two days this happened only when somebody chose to do it ([what was found](#what-the-first-two-days-showed)). Since 2026-12-24 four things make it happen without anybody choosing:

1. **A scheduled Claude session goes through every merge.** Every two hours it reads what was merged since its last pass with the [review skills](../../.claude/skills/review-branch/SKILL.md), as a reader who has not seen the work. A fault it can prove becomes a failing test and a fix in one pull request; one it cannot mend at once becomes a line in the queue below. It then takes the topmost test of the queue that can be mended there and mends it. It runs on the Claude plan, so it costs no GitHub minutes.
2. **A queue that is made of tests.** [`plugin/test/findings.test.ts`](../../plugin/test/findings.test.ts) holds each known fault as a test that fails today. The run is green only while it still fails, so mending one turns the run red until the test is moved to where it belongs. A fault is never only a sentence in a review.
3. **`npm run verify` refuses what broke a rule twice.** `npm run review -- --strict` is part of it and fails on code that changed with no test, golden row or limit changing with it, on a test that leaves the queue with less than it held (`queue_weakened`), on app code that talks to DuckDB itself, on a chosen piece taken out, on a secret, on the SQL rules, on a new line of SQL or TypeScript over 160 characters (`wide_lines`) and on a changed file of SQL that holds more of what makes a query slow than `plugin/perf/budgets.json` allows it (`sql_over_limit`, which needs DuckDB). The other checks stay questions for the reviewer.
4. **"Good" names a commit.** A row of [the map](self-improvement-map.md) is good at one commit, and `npm run map` lists the rows whose code has changed since. Those are looked at again or read "nearly".

That half is fast and looks at what has just changed. Since 2026-12-30 there is a slow half: every three days a session [steps back](../../loop/README.md), reads everything there is, sees what became of its last bets, and bets on at most two new ideas. A bet is a failing test in the same queue, so the fast half takes it from there. [What was tried, and what became of it](what-was-tried.md).

| What looks | At what | When | What comes out |
|---|---|---|---|
| CI | Types, lint, tests, golden sets, the view in a browser | Before a merge (`npm run verify`), and then on GitHub, started by hand, on the very commit that is merged | A red check, and no merge |
| [Speed](../evaluation/speed.md) | Every tool, route and query: time, memory, rows, plan, SQL rules | Before a merge (`npm run verify`) | A failed check that names the slow query |
| Evals | Five live searches, and whether the live server is a correct MCP server | Mondays | A red run |
| [Loop](../../.github/workflows/loop.yml), after those and Map | Did one fail on `main`? | At once | An issue "CI fails on main" |
| Loop | Is the server up? | Mondays | An issue "The live server is down" |
| [health.ts](../../plugin/evals/health.ts), by hand | What do the server's logs say? ([limits](../evaluation/telemetry.md)) `sh deploy/status.sh` where Railway is signed in | After a deploy | What was seen and what to do first |
| Loop | Has a source of the map brought out a new year? | Mondays | An issue with the new addresses |
| [Map](../../.github/workflows/map.yml), which runs [refresh_map.py](../../deploy/refresh_map.py) | Every source of the map again; kept only if every check and question passes | The 2nd of each month | The release `map` and an issue that it can go live; or an issue that it failed |
| Prompts through a model (Evals, by hand) | Does ChatGPT choose and use the tools well? | After a tool's wording changes, before a release | A report; needs `OPENAI_API_KEY` |
| Prompts through a Claude session ([`evals/relay.ts`](../../plugin/evals/relay.ts)) | Can the tools' wording be followed by a model at all? | After a tool's wording changes | [Passes by kind](../evaluation/prompts-by-claude.md); free. It is not ChatGPT's model |
| [check.sh](../../deploy/check.sh), run by the deploy script | The server as a whole and the questions to the map, which need DuckDB's extensions | Before anything is sent to the host | Nothing is sent if it fails |
| [In ChatGPT](../evaluation/in-chatgpt.md) | The real thing, step by step | After each deploy | A row in its table |
| Review ([review-branch](../../.claude/skills/review-branch/SKILL.md)) | The change, by a fresh reviewer | Before a merge | A numbered file in `docs/reviews/` |

GitHub's own jobs cannot cost more than 1,000 minutes a month if every one ran to its time limit: [a test](../../plugin/test/docs.test.ts) adds them up, and fails on a job without a limit.

An issue has the label `loop`. The same finding never opens a second one, and the issue closes itself once the check passes.

## From finding to fix

1. Take the oldest open issue, then the topmost test in [`findings.test.ts`](../../plugin/test/findings.test.ts) that can be mended where you are (a bet with a due day stands above the rest), then the first open line of the newest [review](../reviews/), then the next item of [the plan](../plan.md).
2. Make it happen, and write the test that shows it. A wrong answer from ChatGPT becomes a line in `evals/golden/prompts.jsonl`; two homes taken for one, a line in `same_home.jsonl`; a wrong place, one in `places.jsonl`.
3. Fix it, have it reviewed, and update its line in [requirements.md](requirements.md) and [the map](self-improvement-map.md) in the same pull request.

## What it needs before it runs

GitHub runs schedules only from `main`. Evals and Loop were switched off in the repository's Actions settings when the free minutes ran out. Since 2026-12-25 the repository is public and GitHub charges no minutes for it. Map is on, and first runs on 2 January. Deploying (`deploy/railway.sh`) and reading the logs need Railway's command line, signed in; the prompts need the secret `OPENAI_API_KEY`. A new map goes live with `sh deploy/railway.sh map`; the issue has the whole command.

## What the first two days showed

Held against the repository on 2026-12-24: 78 merged pull requests, 283 GitHub runs, 2 issues.

- Readers who had not seen the work found more than 50 faults, 21 of them after the map said "good". Nothing else found a comparable number, which is why that is now what runs on a schedule.
- The jobs meant to run by themselves opened two issues, one of them a false alarm, and were then switched off: a check at every push had used the month's free minutes in two days. Hence the budget.
- Half of all pull requests were merged within four minutes of being opened. A review happened before that or not at all, and nothing required it. Hence the scheduled reader, and the checks that fail a build.
- The command that prints the review's leads had pointed at two open faults on `main` for a day. Nobody acted, because a lead was only printed. Hence the queue of failing tests.
- Cloud sessions cannot download DuckDB's extensions, so `server.test.ts` and `eval:ci` never ran there, and nothing made sure they ran anywhere before a deploy. The project had an environment that allows the downloads and was not switched to it. The deploy scripts now run both themselves.
