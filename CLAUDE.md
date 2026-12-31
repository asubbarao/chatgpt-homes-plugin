# Rules for agents working here

Only what the code and the README do not say. alok decided each of these; do not reopen them.

- **Check before every merge**: `npm run verify` in `plugin/`. Put its summary lines in the pull request, and say which parts could not run where you are. Then the full check on GitHub has to be green on the very commit that is merged, documents too: `gh api -X POST repos/{owner}/{repo}/actions/workflows/checks.yml/dispatches -f ref=<branch>`, about 19 minutes. It costs nothing while the repository is public.
- **No GitHub workflow on push or on a daily schedule.** The free minutes ran out once. No paid service of any kind.
- **App code never talks to DuckDB directly.** SQL is a route in `db/routes`, asked through Quack API ([how](docs/architecture-quack.md)).
- **Never drop a piece alok chose** ([the list](docs/internal/stack.md)). If nothing calls it, put it to its job.
- **SQL**: make big tables small first, join only what is needed, read big JSON and CSV with `read_json` and `read_csv`, not `read_text`. No `OR`: `list_has_any` on a list column, or `IN`. When memory runs out, find the fault instead of raising a limit. Before writing any SQL read the skill `write-sql`: every rule is a row of `plugin/review/sql_rules.json`, and a new rule is a new row there with its planted fault in `plugin/test/review.test.ts`.
- **Never change an expected answer in `evals/golden/` to make a test pass.** Only `tune` prompts may guide a change of wording; do not read how `held_out` ones fail.
- **Houses for sale come first**, rentals are a bonus.
- **Pull requests** of up to about 5,000 lines, from a branch off `main`. One that finishes, starts or breaks something changes its row in [the self-improvement map](docs/internal/self-improvement-map.md) and in [requirements.md](docs/internal/requirements.md).
- **One mistake pointed out twice becomes a check** in `plugin/review/checks/` or a test, not a longer list here.
- **Fix what you see.** A failing check, a lead of `npm run review`, a wrong line in a document: mend it in the pull request you are on. What cannot be mended there becomes a test that fails today in `plugin/test/findings.test.ts`. Never only a sentence in a report, and never "it was like that before".
- **A fix starts with the test that fails without it.** `npm run verify` refuses code that changed with no test changing.
- **Before a merge a reader who has not seen the work** (agent `code-reviewer`) reads the diff, and the pull request says under "Review" what it found.
- **Say "fixed" only after the check that shows it ran**, and name the check. Where a check cannot run, say that instead, and run it where it can ([`deploy/check.sh`](deploy/check.sh)).
- **"Good" on the map names a commit.** `npm run map` says which good rows have changed since.

Making a number better (speed, memory, prompts passed, open items)? Use the skill `improve-to-goal`. Reviewing? `review-branch`. Writing SQL? `write-sql`.
