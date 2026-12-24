# The self-improvement map

One page that answers "where are we?". **Good** means built, in `main` and shown to work by the thing named beside it. **Nearly** means it works and something named is missing. **Open** means it does not work yet.

As of 2026-12-24 04:25Z. Live: `e1fca5a`.

**In one line: 9 of 12 parts are good, 3 are nearly there and none is open.** Of the 22 items the [three reviews](../reviews/2026-12-22-merged.md) asked for, 16 are in `main`, 2 are in `main` in part, 3 are left (7, 17, 21) and 1 is dropped. In part: 6, the README's prompts have not each passed twice in ChatGPT on one version, and there is no recording; 10, searches near an address were not timed on the live version.

## Where each part stands

| Part | State | Shown by | What is missing |
|---|---|---|---|
| Finding homes for sale and to rent | Good | Five listing sites and home records, live; review items 2, 3, 12, 13, 15, 16, 19. Homes for sale come first. Seen live on 2026-12-23: searches to buy in Raleigh and Austin each show 12 homes from 12 ZIP codes | Nothing before sending: empty land is left out since pull request 60. After sending: wishes read from a seller's own words |
| Every kind of seeker, investors too | Nearly | [What each of them needs](../research/who-is-looking.md) | In main: HOA dues, property tax, garage, stories and sale status from a home's own page, and what it would bring as a rental. Left for after the release: words from the listing, days on the market from list pages |
| Using it inside ChatGPT | Good | [Nine runs](../evaluation/in-chatgpt.md); the fifth, homes to buy first, passed 13 of 16, and the later ones saw its fixes, a big city and homes not for sale work. Seven whole conversations, with a copy of ChatGPT's page around the view, run before every merge | Dark mode passed; a phone's width was seen, a real phone not. The broken icon in a sent message is ChatGPT's own address, not ours. [Held against OpenAI's documentation](../reviews/2026-12-23-openai-docs.md) on 12-23: eight things put right, among them photos of auction homes, which could not load. Live since `6bf1a89` |
| The view | Good | `npm run test:view`, on a computer and a phone, with a list as long as a real one too; "More like this", "New search" and going back to earlier searches were used in ChatGPT on 12-23; so were the shorter head above the list, "Show on map", homes not for sale beside the ones on the map, and a home's own table and monthly cost | Live and seen in ChatGPT on `74f4528`. Live since `e1fca5a` and seen in ChatGPT on 12-24: all homes that fit on the map, "Near a place" with a circle around a place written down or pressed, and one more wish offered when too many fit. Live with the next deploy: the first homes in order of fit, and larger circles offered when one is empty |
| The map of the country | Good | `check.sql`, 90 of 96 [questions](../../db/static/questions.sql); special schools and lake beaches are kinds of their own (item 11) | Town names on areas (item 17) are being built |
| The map refreshing itself | Nearly | Steps 2 to 5 are lean and proved on the real files: step 3 gives the landed files again, step 4 builds in 6 GB and two builds with different settings give the same places ([table](../../db/static/README.md#what-the-build-takes)) | [A monthly job](../../.github/workflows/map.yml) is ready and first runs on 01-02, when GitHub's free minutes are back. Steps 1 and 2 have not run in one go with the rest |
| Speed | Good | [A limit for every query](../evaluation/speed.md), checked by `npm run verify`. Live on `1d43a2c`, one search at a time in cities not asked for yet, first homes to buy: Tampa 2.8 s, Houston 3.4, Boise 3.6, Raleigh 4.2, Austin 5.2, Columbus with a yard 9.7. On `74f4528`, by another tester: Raleigh 6.7, Tampa 6.8, Columbus 7.2, Indianapolis by yield 4.6, a rental in Nashville 5.9. The goal was 10 s | All that is read at first is in after 18 to 23 s. That is not comparable with the 99 s Houston took before: a big city is now read in part, and further when asked ([where the time went](../evaluation/speed.md#where-the-time-of-a-big-city-goes)). [Forty kinds of question](../evaluation/speed.md#every-kind-of-question-one-after-another) were asked one after another of a copy with the live limits: homes not for sale in a whole big city, cheapest first, and running out of memory after a very long list are mended and live since `22e6ce6`: all of Houston, not for sale, first homes 9.1 s and done after 10.9 s, from over two minutes. All queries were gone through again on 12-23: the same requests take 22.0 s in all instead of 31.9, with the same answers ([table](../evaluation/speed.md#every-query-before-and-after)); this is not live yet. Several people searching at once were not timed on this version |
| Built on the chosen stack | Good | [stack.md](stack.md), and the architecture check in every review | Nothing |
| Code, types and SQL | Good | `npm run verify`; no SQL line over 160 characters; no `OR`, `LIKE` or unordered pick left in the SQL a search runs; [all of the TypeScript read again on 2026-12-23](../reviews/2026-12-23-code.md), 8 faults found and fixed, each with a test | 512 lines of TypeScript in `src` and `web` over 160 characters (item 21) |
| Checks and telemetry | Good | `npm run verify` before each merge; [telemetry](../evaluation/telemetry.md), which now also names crashes, a database that ended and the memory held; `sh deploy/status.sh` shows all of it at once | GitHub's own runs are off until its free minutes are back, about 01-01. No workflow starts at a push or a pull request, and a test keeps it so |
| Hosting | Good | `e1fca5a` is live since 2026-12-24, free, on Railway. The deploy script starts the image once before it can go live and takes back a version that is not healthy ([rehearsed](../../plugin/test/deploy.test.ts) with a stand-in). Its first live use stopped a version that could not start, and the live one was not touched. Railway now asks `/health` before it switches over | A deploy still means a gap of up to half a minute, because the map's volume can belong to one version only. The volume is 95% full (473 of 500 MB): a larger map needs room first. The server sleeps when nobody asks, which costs nothing, and wakes in about 6 s; $0.17 of the free $5 is used. The trial ends about 01-21 at the latest |
| The page a reader opens first | Nearly | [Read again as its readers will](../reviews/2026-12-23-before-sending.md) on 12-23: good to send, five small faults put right. README and documents rewritten; [how it measures up](../for-hiringcafe.md); a plain clone (2.7 GB) and the short one (760 MB) both work, and the short one installs and passes its tests | The README opens with a real search to buy. [how-it-was-made.md](../how-it-was-made.md) is a draft (item 7) |

Dropped: item 9, the prompts through a model by script. It needs a paid OpenAI key, and the project stays inside free tiers. The runs in real ChatGPT take its place.

## Before it is sent

The submission review's final word, on 2026-12-23 at 08:29Z, after its own searches on `74f4528` and in ChatGPT: good to send. Nothing built is waited for. Left is alok's: read `how-it-was-made.md`, give the panel access, send it.

## Next in line after that

The rest of items 6 and 10; items 17 and 21; plan items [S4 and U3](../plan.md); the first run of the monthly map refresh.

## How this page stays true

- Whoever merges a change that finishes, starts or breaks something here changes its row in the same pull request, with what shows it. No row turns **good** on a promise.
- Once a day until it is sent, a session checks the page against `main`, the live server, the newest review and the open issues, puts right what drifted, and hands the first open thing to someone.
- What is found becomes a test, as [improvement-loop.md](improvement-loop.md) says.
