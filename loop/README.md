# The step back: every three days

[The two-hourly run](../docs/internal/improvement-loop.md) looks at what has just changed and mends it. It cannot see what nobody has changed, and when nothing merges it has nothing to do. This is the other half: every three days a session reads everything, asks what should be different, and bets on at most two answers. A bet is a test that fails today, so it goes into the same queue the two-hourly run already works through. There is one loop, with a fast and a slow half.

Only asking a model for ideas gives a list nobody acts on: [the first attempts](../docs/internal/what-was-tried.md) showed that what is only written down is not done. So each round starts with what became of the last bets, a query throws out every idea whose evidence is not really there, and somebody who did not have the ideas chooses.

| Step | Who | What goes in | What comes out |
|---|---|---|---|
| `sh loop/run.sh read` | DuckDB | Every place in [sources.json](sources.json): Markdown, PDF, web pages, pull requests | One table of sections, those new since the last round marked; `look_back.md` with the open bets |
| Look back | The session | `look_back.md` | `results.jsonl`: won, lost or still open, with the number |
| `sh loop/run.sh brief` | DuckDB | The sections, the ledger, [lenses.json](lenses.json) | A page for each lens |
| Ideas | A fresh reader for each lens | Its page | At most three ideas each, with quotes, a number today and a number aimed at |
| `sh loop/run.sh choose` | DuckDB | The ideas | Those that hold, in `choose.md`; the rest with why they fell |
| Choose | A fresh reader | `choose.md` | An answer for every idea |
| `sh loop/run.sh close` | DuckDB | The answers | [The ledger](ledger.jsonl), [the rounds](rounds.csv), what was read, and [the page of it](../docs/internal/what-was-tried.md) |

What passes between the steps is in `.tmp/loop/`, which git leaves out. [The skill](../.claude/skills/step-back/SKILL.md) tells a session how to run a round.

An idea in the ledger is **open** (a bet), **won** or **lost** (a bet that ended), **kept** (true, but not now), **turned down**, **fell** (its evidence or number was not there) or **done** (built without having been a bet, which counts for nothing when the loop is judged).

## To change it

- **Another document**: a place in `sources.json`. Another kind of document: a template `templates/read_<reader>.tera` that inserts into `documents`, and its name as the `reader`.
- **Another question**: a row in `lenses.json`.
- **What a reader is told**: `templates/brief.tera` and `templates/choose.tera`.

SQL decides and a template only has holes. A place that cannot be read is named in the pages of the lenses that wanted it, and the round goes on. A round needs DuckDB's extensions (`setup.sql`) and `gh`; [the skill](../.claude/skills/step-back/SKILL.md) says what to do where they cannot be had.
