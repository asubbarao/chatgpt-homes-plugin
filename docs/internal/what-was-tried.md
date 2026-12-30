# What was tried, and what became of it

Written by `sh loop/run.sh close` from [the ledger](../../loop/ledger.jsonl): do not edit it here. [How the loop works](../../loop/README.md).

| Lens | Ideas | Open | Won | Lost |
|---|---|---|---|---|
| before | 7 | 0 | 3 | 4 |
| chain | 3 | 0 | 0 | 0 |
| outside | 1 | 0 | 0 | 0 |
| repeats | 2 | 1 | 0 | 0 |
| seeker | 3 | 1 | 0 | 0 |

"before" is what was tried before the loop kept count. 0 more ideas fell to a check of their evidence or their number and are only in the ledger.

| Round | State | Idea | What came of it |
|---|---|---|---|
| 2026-12-30 | kept | Let `close` mark as read only the sections that stood in full on at least one lens's page, so that what did not fit is still new in the next round. | True, 175 came out again and close.sql does mark sections nobody was shown, but it costs only the loop's own readers and nobody has counted how many of them stood on no page at all; it is next once that count is known, or when a round brings the same pull requests again. |
| 2026-12-30 | kept | Let `close` refuse a new bet whose test stands below older open tests, and let the two-hourly run take the topmost test of the queue in place of the oldest. | True that two old tests stand above every new bet, but nothing shows yet that a bet went untried for it, and new tests can be written at the top of the queue by hand; it is next if a bet of this round comes due without anybody having tried it. The order was changed by hand in this round (new tests go on top, and the topmost is taken first); only the refusal in close is left. |
| 2026-12-30 | kept | Let `close` refuse the result 'won' for a bet whose test is still open in the queue. | The gap is real and the check is small, but the number is one made-up case, no bet has ended yet and look_back.md already tells the session to see whether the test has left the queue; it is next when the first bet is to be called won, before that round is closed. |
| 2026-12-30 | kept | Let ChatGPT's own scheduled tasks be the alerts: search_homes takes the homes a person was told of before (already_told: home_id and the price then) and answers only with homes that are not among them or whose price changed, and the find-homes skill offers a daily check when somebody says 'tell me when something new comes up'. | People do want alerts, but nobody has tried whether a scheduled task in ChatGPT may call this plugin while the person is away, and without that the new input helps little; it is next once one such task was seen to call search_homes. |
| 2026-12-30 | open | Give every kind of mark on the map the same list of what it may not cover (the place asked for and its words, the miles on a circle, the buttons, the credits), and check all kinds against that list in one browser test. | 132 came out again, 74 of them counts lying on the name of the place asked for, which anybody searching near a school sees; the first step tried on a copy gave 10 and passed the 34 map tests run on it, but counts lying on each other rose from 2 to 15 of 1,260, so the test has to hold that number down too. In the test's own scene, put right after a review, the same step gives 0 and 17. |
| 2026-12-30 | turned down | Take the live version out of the self-improvement map's sentences and have `npm run map` ask the server for it, since /health already names the commit it runs. | The number counts three phrases and falls by rewording them, no home seeker would notice, and asking the live server inside npm run map would make the check before every merge lean on the network; whoever next edits the page can simply take the sentences out. |
| 2026-12-30 | open | Give every ZIP code a drive time to itself on the map, so that 'within 30 minutes of work' includes the ZIP code the work is in. | 32,994 came out again and 78701 is missing from its own 30 minutes, so whoever asks for homes near work by drive time loses the nearest ZIP code without a word; the rows add about 5 KB to the shipped file, but the minutes must come from the source or be called an estimate, and people get it only once a new map is sent live. |
| 2026-12-30 | kept | Read six wishes out of the seller's own words when a listing page lands (in-law suite, loan that can be taken over, no steps, bedroom on the main level, fixer-upper, 55 and older), keep only a short plain line for each, and let a search ask for them by name. | A real gap, but the number only shows that six phrases are not in a list and would reach 0 without one home gaining a wish; it is next once somebody has counted in landed Xome pages how many remarks name each of the six, and how many say there is none. |
| 2026-12-30 | kept | Say how long each home has been on the market on its row and in what ChatGPT reads, and let a search ask for the newest listings first. | Useful to buyers, but the number turns to 1 by adding a word to a list, and nobody knows how many homes on a usual list come with a date; it is next once that share is measured for each site and is large enough to sort by. |
| 2026-12-24 | won | Keep every known fault as a test that fails today, and take the oldest first. | All were mended but two: the sitemap extension, and widget.ts, which is over 1,000 lines. Both need more than a two-hourly run. |
| 2026-12-24 | won | Go through every merge every two hours with fresh eyes. | It runs by itself. But it only looks at what has just changed: from 25 to 30 December it found one fault, and with nothing merged it has nothing to do. |
| 2026-12-22 | lost | Check everything on GitHub at every push. | It used the month's free minutes in two days. No workflow starts at a push now, and a test keeps it so. |
| 2026-12-22 | lost | Let jobs on GitHub look for faults on a schedule and open an issue for each. | Two issues in two days, one of them a false alarm. |
| 2026-12-22 | won | Have the work read by somebody who has not seen it. | More than 50 faults; nothing else found a comparable number. |
| 2026-12-22 | lost | Ask that every pull request is reviewed before it is merged. | Half of all pull requests were merged within four minutes. What only asks somebody to remember is not done. |
| 2026-12-22 | lost | Print the review's leads for whoever runs the command. | Two leads stood on main for a day. Since then 17 rules stop a merge. |
