# Rules for agents working here

Only what the code and the README do not say. alok decided each of these; do not reopen them.

- **Check before every merge**: `npm run verify` in `plugin/`. Put its summary lines in the pull request, and say which parts could not run where you are.
- **No GitHub workflow on push or on a daily schedule.** The free minutes ran out once. No paid service of any kind.
- **App code never talks to DuckDB directly.** SQL is a route in `db/routes`, asked through Quack API ([how](docs/architecture-quack.md)).
- **Never drop a piece alok chose** ([the list](docs/internal/stack.md)). If nothing calls it, put it to its job.
- **SQL**: make big tables small first, join only what is needed, read big JSON and CSV with `read_json` and `read_csv`, not `read_text`. No `OR`: `list_has_any` on a list column, or `IN`. When memory runs out, find the fault instead of raising a limit.
- **Never change an expected answer in `evals/golden/` to make a test pass.** Only `tune` prompts may guide a change of wording; do not read how `held_out` ones fail.
- **Houses for sale come first**, rentals are a bonus.
- **Pull requests** of up to about 5,000 lines, from a branch off `main`. One that finishes, starts or breaks something changes its row in [the self-improvement map](docs/internal/self-improvement-map.md) and in [requirements.md](docs/internal/requirements.md).
- **One mistake pointed out twice becomes a check** in `plugin/review/checks/` or a test, not a longer list here.

Making a number better (speed, memory, prompts passed, open items)? Use the skill `improve-to-goal`. Reviewing? `review-branch`. Designing tools, changing the view, testing in ChatGPT or preparing submission? `chatgpt-plugin-specialist`, which routes to the vendored OpenAI, MCP Apps and MCP SDK skills.
