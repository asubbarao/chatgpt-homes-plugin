# The self-improvement map

One page that answers "where are we?". **Good** means built, in `main` and shown to work by the thing named beside it. **Nearly** means it works and something named is missing. **Open** means it does not work yet.

As of 2026-12-23 03:05Z, `main` at `cb78702`.

**In one line: 4 of 12 parts are good, 6 are nearly there and 2 are open.** Of the 22 items the [three reviews](../reviews/2026-12-22-merged.md) asked for, 15 are in `main`, 6 are left (6, 7, 10, 11, 17, 21) and 1 is dropped.

## Where each part stands

| Part | State | Shown by | What is missing |
|---|---|---|---|
| Finding homes for sale and to rent | Nearly | Five listing sites and home records, live; review items 2, 3, 12, 13, 15, 16, 19 | Homes for sale come first, and the first examples and pictures are still rentals. A search to buy in Raleigh up to $450,000 gave 12 homes all from one ZIP code, at $280,000 to $285,000 |
| Every kind of seeker, investors too | Nearly | [What each of them needs](../research/who-is-looking.md) | HOA dues, days on the market and words from the listing |
| Using it inside ChatGPT | Nearly | [Four runs of the script](../evaluation/in-chatgpt.md); the last one passed all it repeated | A full run of all 16 steps on the version that is live; dark mode and a phone were never seen |
| The view | Nearly | `npm run test:view`, on a computer and a phone; the new view was used in ChatGPT on 12-23 | "New search" and recent searches are built, not in `main` |
| The map of the country | Good | `check.sql`, 90 of 96 [questions](../../db/static/questions.sql); special schools and lake beaches are kinds of their own (item 11) | Neighborhood names on ZIP code areas (item 17) are built and wait in a pull request until the submission version is sent |
| The map refreshing itself | Nearly | Steps 2 to 5 are lean and proved on the real files: step 3 gives the landed files again, step 4 builds in 6 GB and two builds with different settings give the same places ([table](../../db/static/README.md#what-the-build-takes)) | No full refresh has ended, and it has no place to run since Modal closed |
| Speed | Nearly | [A limit for every query](../evaluation/speed.md), checked by `npm run verify` | A new city still takes long on the free server: Dallas and Phoenix together 96 s until all is read (item 10) |
| Built on the chosen stack | Good | [stack.md](stack.md), and the architecture check in every review | Nothing |
| Code, types and SQL | Good | `npm run verify`; no SQL line over 160 characters | About 190 long lines of TypeScript (item 21) |
| Checks and telemetry | Good | `npm run verify` before each merge; [telemetry](../evaluation/telemetry.md) | GitHub's own runs are off until its free minutes are back, about 01-01 |
| Hosting | Open | Live and free on Railway | Test versions are live, so no named commit stands yet. Three big searches at once filled its 1 GB; a leaner version is being tested. The trial ends about 01-21 or after $5 of use, and load tests use that up in days, so it may not last through the review |
| The page a reader opens first | Nearly | README and documents rewritten | The README still gives the closed Modal address (pull request 32), its picture shows made-up homes, and [how-it-was-made.md](../how-it-was-made.md) is a draft (items 6 and 7) |

Dropped: item 9, the prompts through a model by script. It needs a paid OpenAI key, and the project stays inside free tiers. The runs in real ChatGPT take its place.

## Before it is sent

The submission review of 12-23 calls it close, and not ready. Its musts:

1. One named commit live, left alone, on a host that lasts through the review.
2. Pull request 32: the right address in the README and in `plugins/homes/.mcp.json`.
3. Homes to buy that do not all come from one ZIP code.
4. A purchase as the first example, with a real picture.
5. All 16 steps in ChatGPT on that same commit.
6. alok: read `how-it-was-made.md`, settle the repository's name, give the panel access, send it.

## Next in line after that

Items 10, 11, 17 and 21; plan items [S4 and U3](../plan.md); a home for the weekly map refresh.

## How this page stays true

- Whoever merges a change that finishes, starts or breaks something here changes its row in the same pull request, with what shows it. No row turns **good** on a promise.
- Once a day until it is sent, a session checks the page against `main`, the live server, the newest review and the open issues, puts right what drifted, and hands the first open thing to someone.
- What is found becomes a test, as [improvement-loop.md](improvement-loop.md) says.
