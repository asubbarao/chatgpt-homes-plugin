# The self-improvement map

One page that answers "where are we?". **Good** means built, in `main` and shown to work by the thing named beside it. **Nearly** means it works and something named is missing. **Open** means it does not work yet.

As of 2026-12-23 02:45Z, `main` at `9aa3190`.

**In one line: 5 of 12 parts are good, 6 are nearly there and 1 is open.** Of the 22 items the [three reviews](../reviews/2026-12-22-merged.md) asked for, 15 are in `main`, 6 are left (6, 7, 10, 11, 17, 21) and 1 is dropped.

## Where each part stands

| Part | State | Shown by | What is missing |
|---|---|---|---|
| Finding homes for sale and to rent | Good | Five listing sites and home records, live; review items 2, 3, 12, 13, 15, 16, 19 | Homes for sale come first (alok, 12-23): the first examples and pictures are still rentals |
| Every kind of seeker, investors too | Nearly | [What home seekers ask](../research/home-seekers.md) | Being researched again, wider: investors, relocating, retiring, families |
| Using it inside ChatGPT | Nearly | [Four runs of the script](../evaluation/in-chatgpt.md); the last one passed all it repeated | A full run of all 16 steps on the version that is live; dark mode and a phone were never seen |
| The view | Nearly | `npm run test:view`, on a computer and a phone; the new view was used in ChatGPT on 12-23 | "New search" and recent searches are built, not in `main` |
| The map of the country | Good | `check.sql`, 90 of 96 [questions](../../db/static/questions.sql) | Special schools and lake beaches set apart (item 11) and town names on areas (item 17) are being built |
| The map refreshing itself | Open | Steps 2 and 5 are lean and proved on the real files | Step 4 is being proved. No full refresh has ended, and it has no place to run since Modal closed |
| Speed | Nearly | A limit for every query, in pull request 24 | A new city still takes long on the free server: Dallas and Phoenix together 96 s until all is read (item 10) |
| Built on what alok chose | Good | [stack.md](stack.md), and the architecture check in every review | Nothing |
| Code, types and SQL | Good | `npm run verify`; no SQL line over 160 characters | About 190 long lines of TypeScript (item 21) |
| Checks and telemetry | Good | `npm run verify` before each merge; [telemetry](../evaluation/telemetry.md) | GitHub's own runs are off until its free minutes are back, about 01-01 |
| Hosting | Nearly | Live and free on Railway, without a card | Three big searches at once filled its 1 GB on 12-23; a leaner version is being tested. The trial ends about 01-21 or after $5 of use |
| The page a reader opens first | Nearly | README and documents rewritten | The README still gives the closed Modal address (pull request 32), its picture shows made-up homes, and [how-it-was-made.md](../how-it-was-made.md) needs alok's yes (items 6 and 7) |

Dropped: item 9, the prompts through a model by script. It needs a paid OpenAI key, and alok pays for nothing. The runs in real ChatGPT take its place.

## Before it is sent

1. Pull request 32: the right address in the README.
2. All 16 steps in ChatGPT on the live version, homes for sale first, with real pictures for the README.
3. The verdict of the submission review, and what it calls a must.
4. Only alok: read `how-it-was-made.md`, give the panel access to the repository, send it.

## Next in line after that

Items 10, 11, 17 and 21; plan items [S4 and U3](../plan.md); a home for the weekly map refresh.

## How this page stays true

- Whoever merges a change that finishes, starts or breaks something here changes its row in the same pull request, with what shows it. No row turns **good** on a promise.
- Once a day until it is sent, a session checks the page against `main`, the live server, the newest review and the open issues, puts right what drifted, and hands the first open thing to someone.
- What is found becomes a test, as [improvement-loop.md](improvement-loop.md) says.
