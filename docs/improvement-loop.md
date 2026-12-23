# How the plugin keeps getting better

Something is looked at, what is wrong becomes an issue, an issue becomes a failing test, and the test becomes part of every push. Nothing here changes the plugin by itself: a change is always a pull request.

| What looks | At what | When | What comes out |
|---|---|---|---|
| CI | Types, lint, tests, golden sets, the view in a browser | Every push | A red check |
| Evals | Five live searches, and whether the live server is a correct MCP server | Every morning | A red run |
| CI, [speed](evaluation/speed.md) | Every tool, route and query: time, memory, rows, plan, SQL rules | Every push | A red check; on `main`, one issue per slow query |
| [Loop](../.github/workflows/loop.yml), after those two | Did either fail on `main`? | At once | An issue "CI fails on main" |
| Loop | Is the server up? What does its last day of logs say? ([limits](evaluation/telemetry.md)) | Every day | An issue with what was seen and what to do first |
| Loop | How long do the README's prompts take there, asked cold and once more? | Every day | One issue per prompt that is too slow |
| Loop | Has a source of the map brought out a new year? | Mondays | An issue with the new addresses |
| [refresh_map.py](../deploy/refresh_map.py) | Every source of the map again; kept only if every check and question passes | Mondays | A new map, or a failed step in the logs |
| Prompts through a model (Evals, by hand) | Does ChatGPT choose and use the tools well? | After a tool's wording changes, before a release | A report; needs `OPENAI_API_KEY` |
| [In ChatGPT](evaluation/in-chatgpt.md) | The real thing, step by step | After each deploy | A row in its table |
| Review ([review-branch](../.claude/skills/review-branch/SKILL.md)) | The change, by a fresh reviewer | Before a merge | A numbered file in `docs/reviews/` |

An issue has the label `loop`. The same finding never opens a second one, and the issue closes itself once the check passes.

## From finding to fix

1. Take the oldest open issue, then the first open line of the newest [review](reviews/), then the next item of [the plan](plan.md).
2. Make it happen, and write the test that shows it. A wrong answer from ChatGPT becomes a line in `evals/golden/prompts.jsonl`; two homes taken for one, a line in `same_home.jsonl`; a wrong place, one in `places.jsonl`.
3. Fix it, have it reviewed, and update its line in [requirements.md](requirements.md) in the same pull request.

## What it needs before it runs

GitHub runs schedules only from `main`. Reading the logs and deploying need the repository secrets `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET`; the prompts need `OPENAI_API_KEY`. `refresh_map.py` has to be deployed once, and the server has to take the newest map from the volume `homes-map` when it starts.
