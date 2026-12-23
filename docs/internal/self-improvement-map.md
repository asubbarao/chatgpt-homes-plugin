# The self-improvement map

One page that answers "where are we?". **Good** means built, in `main` and shown to work by the thing named beside it. **Nearly** means it works and something named is missing. **Open** means it does not work yet.

As of 2026-12-23 05:15Z. Live: `8667ffd`.

**In one line: 4 of 12 parts are good, 8 are nearly there and none is open.** Of the 22 items the [three reviews](../reviews/2026-12-22-merged.md) asked for, 16 are in `main`, 5 are left (6, 7, 10, 17, 21) and 1 is dropped.

## Where each part stands

| Part | State | Shown by | What is missing |
|---|---|---|---|
| Finding homes for sale and to rent | Nearly | Five listing sites and home records, live; review items 2, 3, 12, 13, 15, 16, 19. Homes for sale come first. Seen live on 2026-12-23: searches to buy in Raleigh and Austin each show 12 homes from 12 ZIP codes | Empty land still comes up among homes for sale. After sending: wishes read from a seller's own words |
| Every kind of seeker, investors too | Nearly | [What each of them needs](../research/who-is-looking.md) | In main: HOA dues, property tax, garage, stories and sale status from a home's own page, and what it would bring as a rental. Left for after the release: words from the listing, days on the market from list pages |
| Using it inside ChatGPT | Nearly | [Six runs](../evaluation/in-chatgpt.md); the fifth, homes to buy first, passed 13 of 16, and the sixth saw its fixes work | The two faults of the sixth, fixed, again on the final version; dark mode and a phone were never seen |
| The view | Nearly | `npm run test:view`, on a computer and a phone; "More like this", "New search" and going back to earlier searches were used in ChatGPT on 12-23 | To be seen in ChatGPT: homes not for sale beside the ones on the map, a home's own table and monthly cost, a look at a home from its pin |
| The map of the country | Good | `check.sql`, 90 of 96 [questions](../../db/static/questions.sql); special schools and lake beaches are kinds of their own (item 11) | Town names on areas (item 17) are being built |
| The map refreshing itself | Nearly | Steps 2 to 5 are lean and proved on the real files: step 3 gives the landed files again, step 4 builds in 6 GB and two builds with different settings give the same places ([table](../../db/static/README.md#what-the-build-takes)) | [A monthly job](../../.github/workflows/map.yml) is ready and first runs on 01-02, when GitHub's free minutes are back. Steps 1 and 2 have not run in one go with the rest |
| Speed | Nearly | [A limit for every query](../evaluation/speed.md), checked by `npm run verify` | First homes to buy in a new city are to come within 10 s, and took 11.9 s in Raleigh, 15.9 s in Tampa and 51 s in Columbus with a yard (`8667ffd`). A big city now reads a part of each list first and more when asked: replayed on saved pages, Austin to buy is finished after 9 s instead of 43 s ([where the time went](../evaluation/speed.md#where-the-time-of-a-big-city-goes)). Not yet timed on the live server, where Houston took 99 s before (item 10) |
| Built on the chosen stack | Good | [stack.md](stack.md), and the architecture check in every review | Nothing |
| Code, types and SQL | Good | `npm run verify`; no SQL line over 160 characters | About 190 long lines of TypeScript (item 21) |
| Checks and telemetry | Good | `npm run verify` before each merge; [telemetry](../evaluation/telemetry.md) | GitHub's own runs are off until its free minutes are back, about 01-01 |
| Hosting | Nearly | Live and free on Railway; Dallas and Phoenix at once no longer stop it | The version with the switch between for sale, for rent and off market goes live next, and is then left alone. The free $5 ends between 01-07 and 01-12 at the resting cost measured on 12-23 |
| The page a reader opens first | Nearly | README and documents rewritten; [how it measures up](../for-hiringcafe.md); a plain clone (2.7 GB) and the short one (760 MB) both work, and the short one installs and passes its tests | The README's picture shows made-up homes, and [how-it-was-made.md](../how-it-was-made.md) is a draft (items 6 and 7) |

Dropped: item 9, the prompts through a model by script. It needs a paid OpenAI key, and the project stays inside free tiers. The runs in real ChatGPT take its place.

## Before it is sent

The submission review of 12-23, after its own checks on `8667ffd`: good to send after one more deploy. What that deploy needs:

1. First homes to buy within 10 s in a city nobody has asked for.
2. Empty land left out of homes.
3. A real picture of a search to buy at the top of the README.

Then alok: read `how-it-was-made.md`, settle the repository's name, give the panel access, send it.

## Next in line after that

Items 10, 17 and 21; plan items [S4 and U3](../plan.md); the first run of the monthly map refresh.

## How this page stays true

- Whoever merges a change that finishes, starts or breaks something here changes its row in the same pull request, with what shows it. No row turns **good** on a promise.
- Once a day until it is sent, a session checks the page against `main`, the live server, the newest review and the open issues, puts right what drifted, and hands the first open thing to someone.
- What is found becomes a test, as [improvement-loop.md](improvement-loop.md) says.
