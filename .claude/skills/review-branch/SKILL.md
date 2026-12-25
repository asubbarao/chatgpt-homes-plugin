---
name: review-branch
description: Use when a branch, commit, diff or pull request of the homes plugin is to be reviewed, before a merge or deploy, or when a new kind of review skill is wanted.
---

# Review a branch

The output is a short list of proven faults. Two kinds of thing feed it: **leads**, printed by small check functions, and what you find by reading.

## Steps
1. Scope. The branch since `origin/main`, unless a base is named. Read `docs/internal/requirements.md` and the project's `CLAUDE.md` if there is one: what is recorded there as decided by alok is not a finding.
2. Leads: `cd plugin && npm ci && npm run review -- --base origin/main`. All groups, or name some: `npm run review -- sql security`.
3. Read the changed code and what calls it, one lens at a time: `review-architecture`, `review-correctness`, `review-security`, `review-plugin`, `review-sql`, `review-typescript`. Take the lenses the diff touches; for a whole branch, all six. `review-architecture` starts with alok's chosen stack, on every review.
4. Prove each candidate (below). Drop what you cannot prove.
5. Report.

## Prove it
Run something that shows the fault: a query against `test/database.ts`, a schema's `safeParse`, a call through the in-memory client as in `test/contract.test.ts`, a failing test in a scratch file outside the repo. Keep the command and what it printed. When only reading can show it, quote the lines from the input to the wrong result and mark it **read, not run**.

Change no file of the branch. A review reports; fixing is a separate ask.

## Report
First line: `Verdict: ready` or `Verdict: fix 1 and 3 first`. Then the findings, worst first, numbered across groups:

- **Must fix**: a wrong answer, a crash, a security hole, lost data, or something ChatGPT's review would reject.
- **Should fix**: real, but rarer or milder; risky logic with no test.
- **Nice to have**: code that could go, small gains.

Each finding has four parts, a sentence or two each: where (`file:line`), what happens for which input, how it was shown, the smallest fix. One cause is one finding. End with `Not checked:` and what you did not look at. No findings is a good result: say what you checked.

## Add a review skill
1. Put its checks in `plugin/review/checks/<name>.ts`. Most are one call: `linesLike(paths, pattern, ask, except)`. A check takes a `Scope` and returns leads, each with the question the reviewer should answer.
2. Add a line to `GROUPS` in `plugin/review/run.ts`.
3. Add a planted fault and its sound version to `plugin/test/review.test.ts`.
4. Copy a lens skill to `.claude/skills/review-<name>/SKILL.md`: what to run, then what only a reader can judge. Add it to step 3 above and to `skills:` in `.claude/agents/code-reviewer.md`.

A rule about how SQL is written is not a new check function: it is a row in `plugin/review/sql_rules.json` (a `pattern`, a level, what to write instead), a planted fault in `PLANTED` in `plugin/test/review.test.ts`, and `npm run rules`, which writes the skill `write-sql` again. The hook in `.claude/settings.json` reads the same rows.

Which outside review tools these ideas come from: `docs/research/code-review-tools.md`.
