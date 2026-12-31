---
name: step-back
description: Use for a round of the homes plugin's slow loop, every three days or when alok asks what to improve next, what was tried, or whether the bets paid off.
---

# Step back

One round: see what became of the last bets, have ideas with fresh eyes, bet on two at most. [loop/README.md](../../../loop/README.md) says why it is built like this. Work from the root of the repository, on a new branch from `origin/main`.

1. **Notes.** Put into `.tmp/loop/notes/` what no reader can fetch: `asked.md` with what alok asked or complained about since the last round (from the project's memory and chat, a heading for each), and `live.md` with what the logs of the live server showed, if a session wrote that down. Also `flame.md`, where the database's time goes and what changed since the last round: `git fetch --unshallow origin 2>/dev/null; cd plugin && npm run flame -- --against "$(git log -1 --format=%h origin/main -- ../loop/rounds.csv)"`, about seven minutes with nothing else running, so give the command ten, which is as long as a foreground command may take, then copy `plugin/dist/flame/flame.md` there. If that commit cannot be found or measured, `npm run flame` alone; if neither runs, go on without it and say so. A round does not stop for this. These files never go into a commit: the repository is public. Before step 10 read the new rows of `loop/ledger.jsonl` once: nothing from the notes may be repeated in them.
2. **Read**: `sh loop/run.sh read`. If DuckDB is missing, `sh deploy/install_duckdb.sh` first. If the only new things are the loop's own last pull request and pages it wrote, and no bet is due, stop here without a message.
3. **Look back**: do what `.tmp/loop/look_back.md` says. A bet about speed is judged by the question it named, on both commits and on this machine, which is what `flame.md` compares.
4. **Brief**: `sh loop/run.sh brief`.
5. **Ideas**: one subagent for each page in `.tmp/loop/briefs/`, side by side. Tell it only: "Read <page> and do what it says." Not what you think, and not what the others found.
6. **Check**: `sh loop/run.sh choose`. An idea that fell stays fallen: nobody mends its quote afterwards.
7. **Choose**: one more subagent: "Read .tmp/loop/choose.md and do what it says."
8. **Bet**: write the test of each idea that is `open` at the top of `plugin/test/findings.test.ts`, with the day it is due, and see it fail with `FINDINGS=1 npx vitest run test/findings.test.ts`.
9. **Close**: `sh loop/run.sh close`. It refuses a round that is not complete and says what is missing.
10. **Merge**: a pull request with `loop/`, `docs/internal/what-was-tried.md` and the queue. Its text says what was bet on and what became of the last bets. The checks: `npx vitest run test/loop.test.ts test/findings.test.ts test/docs.test.ts` and `npm run review -- --strict`.

Then tell alok in under 80 words: what the last bets did, and the new ones, each with its number today and the number aimed at.

**Where it runs.** `read` needs DuckDB's extensions, and a cloud container whose network refuses them stops there. Then do not carry extensions over by hand: run the steps of `loop/run.sh` on alok's Mac, if this session has Desktop Commander's tools, in a clone of its own under `/private/tmp/` and never in a folder of alok's. The notes, pages and answers stay in that clone's `.tmp/loop/`. Tell each subagent that its page is on the Mac, how to print it and where to write its answer, and that its commands run in the clone in the cloud at the same commit, which it may not change. Push the queue before `close`, because `close` looks for the new tests there. If neither place can do it, stop and say which step failed.

**When it stops.** `close` prints the rounds since a bet was won. At four, stop the schedule and tell alok: the loop is not worth its cost any more, and that is a result too.

**Do not** mend a bet in the round that made it. The two-hourly run does that, and somebody else having to make the test pass is what shows that the test says enough.
