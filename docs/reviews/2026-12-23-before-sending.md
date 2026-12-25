# The submission as its readers will meet it

2026-12-23, evening. `main` at `512a47d`, the live server at `6bf1a89`. Read as the hiring team would: first in ChatGPT, then the README, then the code merged that day (pull requests 74 to 79 and 81; the SQL of 80 had a review of its own).

**Verdict: good to send.** Nothing found stops it. Five small faults, put right in the pull request that added this page.

## In ChatGPT

Three conversations with the live version. "We have about $3,000 a month and $60,000 saved. Find us a 3 bedroom house to buy in Raleigh with a yard, near a good park and groceries" worked for 26 seconds: the highest price that budget allows ($398,000), a list of three-bedroom houses with photos, park and grocery distances, a pick with its reason, and the plain statement that most listings do not say whether there is a yard. "How do the second and third compare, and which one is cheaper to own each month?" worked for 11 seconds: the two side by side, $2,500 against $2,382 a month, and a pick for the one whose yard is confirmed. The plugin was not named the second time.

The README's other two examples, each once: "Where in Denver should I live" worked for 6 seconds and drew four areas on a map with a pick, and the Austin rental with pets worked for 16 seconds and found 73 that fit.

Nine calls straight to the server were answered as they should be: Austin to buy, twice, and to rent with a dog; Port Washington; rentals 15 minutes by bike from an address; Capitol Hill in Seattle; a budget in Columbus; areas of Denver; and Boise with a wish nothing meets. First homes came in 3 to 12 seconds.

## Found and put right

1. **"Zilker Park" went straight to the wrong place.** The new box under "Near a place" looked for the words side by side, so it found only the historic district and searched around that. It now finds every place whose name has all the words, Zilker Metropolitan Park too (`db/routes/map.sql`).
2. **Car chargers and polluted ground were offered as places to live near,** and some kinds were written as the map stores them ("ev charger").
3. **The documents said five listing sites, the live server reads four.** Apartment List is switched off there because it turned down requests from a cloud server. Every answer in ChatGPT said so, the README did not.
4. **The README did not mention "Near a place"** or that all homes that fit are on the large map.
5. **Documents led to pages only we can open,** the list of tools lacked two, and two lines about the runs in ChatGPT were out of date.

## What a reader may still hold against it, worst first

1. **`how-it-was-made.md` says it is a draft.** It speaks for alok, so only alok can take that line away. *Taken away on 12-25, when alok asked for everything left before sending.*
2. **Rentals on the live server come from one site.** A search to buy reads three.
3. **A better home can stand below the first ones.** Homes that arrive later join below, and "Sort again" puts the best first. The first homes themselves are put in order by how well they fit once everything is in (since pull request 84), unless the person already uses the list.
4. **A seller's own words are not read,** so "quiet street" is always not known. The largest gain left.
5. **512 long lines of TypeScript.**

## "Near a place" in ChatGPT, once it was live

2026-12-24, on `e1fca5a`, houses to buy in Austin with three bedrooms up to $700,000. "zilker park" offered three places by name; around Zilker Metropolitan Park nothing fits within a mile, which took about 30 seconds to say, as the sites were read again for the streets around it. Five miles gave 211 homes in 8 seconds, the nearest at 1.8 miles, with the circle and all of them on the map. A tap on a school moved the circle there within 4 seconds.

Two faults, put right in pull request 86:

1. **An empty circle offered only to give up the place.** It now offers the next two distances as well.
2. **The map stayed as it was when an empty circle got another size** and was still empty, so the new circle could lie outside it.

On 2026-12-25, with both live (`85f5791`): the empty mile around Zilker Park offered 2 and 3 miles, and 3 miles showed the first homes within 10 seconds. A search in Raleigh with six things asked for put the three homes that fit all six first, in place of the order they came in.

That search showed one more fault. "Groceries within a mile" was named as nice to have, but a kind of place could only be required, so ChatGPT left it out, and "Fits all 6" did not count it. `nearby` takes `nice_to_have` since pull request 98.

The same search again on 2026-12-25, on `bd484f2`: "Grocery within 1 mi" stood among the seven filters. A home's own table had it too, marked as nice to have, with the shop and its distance. 177 homes fit, as many as when the wish was not counted. The home at the top fitted all seven.

## Checked

Types, lint, 299 tests without the network and 168 browser tests pass on `512a47d`. `test/server.test.ts` and `npm run eval:ci` need extensions that cannot be downloaded where this was run.

## Not checked

A real phone. Several people searching at once.
