# How the plugin keeps getting better

Where it stands today is in [the self-improvement map](self-improvement-map.md).

Something is looked at, what is wrong becomes an issue, an issue becomes a failing test, and the test becomes part of `npm run verify`, which runs before every merge. Nothing here changes the plugin by itself: a change is always a pull request.

| What looks | At what | When | What comes out |
|---|---|---|---|
| CI | Types, lint, tests, golden sets, the view in a browser | Before a merge (`npm run verify`); on GitHub when a draft is marked ready, by hand, or for a tag | A red check |
| [Speed](../evaluation/speed.md) | Every tool, route and query: time, memory, rows, plan, SQL rules | Before a merge (`npm run verify`) | A failed check that names the slow query |
| Evals | Five live searches, and whether the live server is a correct MCP server | Mondays | A red run |
| [Loop](../../.github/workflows/loop.yml), after those and Map | Did one fail on `main`? | At once | An issue "CI fails on main" |
| Loop | Is the server up? | Mondays | An issue "The live server is down" |
| [health.ts](../../plugin/evals/health.ts), by hand | What do the server's logs say? ([limits](../evaluation/telemetry.md)) `railway logs --deployment --since 24h --lines 5000 --json > /tmp/homes.jsonl` where Railway is signed in, then `npx tsx evals/health.ts /tmp/homes.jsonl` in `plugin/` | After a deploy | What was seen and what to do first |
| Loop | Has a source of the map brought out a new year? | Mondays | An issue with the new addresses |
| [Map](../../.github/workflows/map.yml), which runs [refresh_map.py](../../deploy/refresh_map.py) | Every source of the map again; kept only if every check and question passes | The 2nd of each month | The release `map` and an issue that it can go live; or an issue that it failed |
| Prompts through a model (Evals, by hand) | Does ChatGPT choose and use the tools well? | After a tool's wording changes, before a release | A report; needs `OPENAI_API_KEY` |
| [In ChatGPT](../evaluation/in-chatgpt.md) | The real thing, step by step | After each deploy | A row in its table |
| Review ([review-branch](../../.claude/skills/review-branch/SKILL.md)) | The change, by a fresh reviewer | Before a merge | A numbered file in `docs/reviews/` |

An issue has the label `loop`. The same finding never opens a second one, and the issue closes itself once the check passes.

## From finding to fix

1. Take the oldest open issue, then the first open line of the newest [review](../reviews/), then the next item of [the plan](../plan.md).
2. Make it happen, and write the test that shows it. A wrong answer from ChatGPT becomes a line in `evals/golden/prompts.jsonl`; two homes taken for one, a line in `same_home.jsonl`; a wrong place, one in `places.jsonl`.
3. Fix it, have it reviewed, and update its line in [requirements.md](requirements.md) and [the map](self-improvement-map.md) in the same pull request.

## What it needs before it runs

GitHub runs schedules only from `main`. Evals and Loop are switched off in the repository's Actions settings until its free minutes are back, about 2027-01-01. Map is on, and first runs on 2 January. Deploying (`deploy/railway.sh`) and reading the logs need Railway's command line, signed in; the prompts need the secret `OPENAI_API_KEY`. A new map goes live with `sh deploy/railway.sh map`; the issue has the whole command.
