# Enhancement plan

Written 2026-12-22 from the code at `4ed94ad`. The take-home is due 2026-12-27. The same plan, easier to read and comment on: [Homes plugin enhancement plan](https://claude.ai/artifact/6kYPg3rt52KD6yHAHMQFRd).

The plugin already answers most of what people ask. Three things stand between it and "wow":

1. **A search finishes too late.** Austin rentals show first homes in 3.3 seconds and finish in 33. Two causes explain nearly all of it, and neither is the listing sites. In a simulation of a 12-ZIP search, fixing how homes are ranked (S1 and S2) took the finish from 19.7 to 5.5 seconds.
2. **Some answers are wrong without saying so**, such as "no homes" for a neighborhood or a county.
3. **The view is correct but plain.** The map of the country is the best thing here, and its answers are only shown as text.

Each item below has an ID. An ID with a test in `plugin/test/plan.test.ts` is built when its test passes.

## Use-case matrix

The columns are the ones OpenAI asks for in its [use-case guide](https://developers.openai.com/plugins/plan/use-case). "Today" is what the code does, not what it is meant to do. Decisions are support, defer (after the deadline) or exclude.

| What the person wants | What they type (direct, then indirect) | What should happen | What it needs to know | Tools | Today | Decision and items |
|---|---|---|---|---|---|---|
| Homes that fit a list of needs | "2-bed rentals in Austin under $2,400 that take dogs". "My lease ends in March and I have a dog, I'm in Austin" | A list and a map in seconds. Each home says what it meets, misses, and what no listing says | Place, rent or buy, budget, bedrooms | `search_homes`, `show_homes` | Works, slow to finish | Support: S1, S2, S3, U5 |
| Homes in a named neighborhood or county | "1 bed in Capitol Hill, Seattle". "We love Hyde Park" | Finds the area, says what outline it used | The name and its city | `search_homes` | Partly: says there are no homes | Support: A2, B1, L3 |
| A choice of areas first | "Where in Austin should I live, near a train and a park?" "New to Denver, no idea where to look" | Areas drawn on a map with reasons, and one tap to see homes there | A city or state, what matters | `find_areas`, `query_places` | Partly: right answer, as text | Support: U4, A9 |
| Homes near a place or address | "Within 3 miles of 233 S Wacker". "I start work at the Willis Tower" | Finds the address and measures from it | The address or landmark | `search_homes` with `near` | Partly: ChatGPT must supply the coordinates | Support: B5, A8 |
| A commute in minutes | "25 minutes by bike from work". "I hate driving" | Filters by minutes, and says it is an estimate without traffic | Where, how, how long | `search_homes` with `near` | Not yet: miles only | Support: B6 |
| Homes near kinds of place | "Walk to a coffee shop and a gym". "I don't own a car" | Distance to the nearest of each, by name | Kinds, how far | `search_homes`, `find_areas` | Partly: 15 of the map's 38 kinds | Support: B2 |
| Schools | "3 bed house near a good public high school". "Our oldest starts 9th grade" | Schools by distance, size and state test rank, with the year of the data | Level, area | `find_areas`, `search_homes` | Works, with 2018-19 results | Support |
| Either of two things | "A pool or a gym, either one". "Austin or San Antonio" | Homes with at least one, and which one | The alternatives | `search_homes` | Not yet for features; two searches for cities | Support: B3 |
| Exact features | "Laundry in the building, short lease" | The feature is met, missed or not known, from the listing's words | The features | `search_homes` | Partly: some wordings are misread | Support: A6, B4, B7 |
| Narrowing down | "Cheaper, and it must have a garage". "Hmm, too far out" | Keeps everything said before and changes one thing | The last search | `search_homes`, the view | Partly: "More like this" forgets the budget | Support: U1, U6 |
| Comparing | "Compare the first and third". "Can't decide" | Side by side, same numbers as the list, unknowns named | Which homes | `compare_homes` | Partly: gives homes new numbers | Support: U2, U8 |
| One home in depth | "Tell me about 1200 Barton Springs Rd". A pasted address | Price, facts, what is outside the door, link to the listing | The address | `get_home` | Works | Support |
| What it really costs | "What's the total each month with fees?" | Says whether the rent includes fees; never adds up a guess | Rent or buy | `search_homes` | Partly: does not say when fees are left out | Support: A10 |
| Is this a fair price | "Is $1,900 a lot for a 2 bed in 78704?" | Compares with typical rent for that ZIP, by bedrooms | Home or ZIP | `query_places` | Partly: one city shows another town's rent | Support: A7 |
| Ranking and comparing places | "Which 5 Ohio ZIPs have the lowest property tax with a hospital near?" | A ranked answer with numbers and what they measure | Region, measure | `describe_places`, `query_places` | Works, as text | Support: U4 |
| Coming back later | The same chat the next morning: "show me those again" | The same homes, checked again | The chat's search | `show_homes` | Not yet: forgotten after 15 idle minutes | Support: S6 |
| Nothing fits | "5 beds in Manhattan under $900" | Says nothing fits, and which need to relax and what that finds | The needs | `show_homes` | Works | Support |
| What no listing says | "On a quiet street" | Says it is not known, and offers something measurable | The wish | `search_homes` | Works | Support |
| Saved searches and alerts | "Tell me when something new comes up" | A message when a new home fits | Sign-in, consent | None | Not yet | Defer: needs accounts and a write action |
| Contacting an agent, applying, booking a tour | "Book a viewing on Saturday" | Links to the listing; sends nothing | | None | Works: links out | Exclude: it only reads |
| Areas by who lives there | "Somewhere without many immigrants". "Rank ZIPs by how white they are" | Declines that wish, offers measurable ones | | None | Works | Exclude: fair housing |
| Not a home search | "Office space in Des Moines". "My landlord won't fix the heat" | The plugin stays out of it | | None | Works | Exclude |

"Works" for the last rows means the server and skill say so. Whether ChatGPT follows them is checked in ChatGPT itself, in the thread that tests there.

### Rules that hold for every row

- Every tool only reads. Nothing is sent, booked or bought, so there is no action to confirm.
- A need is met, missed or not known. Not known is never shown as met.
- Every home links to where it came from and says when it was read.
- No answer describes an area by race, religion, income, age or family.

### What the matrix shows is missing

Two gaps matter most. Named neighborhoods have no names in our map, so ChatGPT has to guess ZIP codes. And a person whose first message names no place gets nothing on screen, because the list needs a place; "Where should I live?" is the better first screen (U4).

## Building what it can't do yet

Each row says why it is hard, because that is where a better idea would help most.

| What | How to build it | Why it is hard or slow | Item |
|---|---|---|---|
| Named neighborhoods | Add [Overture's neighborhood outlines](https://docs.overturemaps.org/guides/divisions) to the map, match by name within a city, then search the ZIP codes they touch and cut to the outline | Overture calls its own coverage "often spotty". Where it has only a point, we would use a circle and say so | A2, L3 |
| Counties | The map already knows each ZIP code's county. Add `county` to the search | Easy | B1 |
| A typed address as the center | Ask the Census address lookup for one address, then measure from it | Easy. The first use waits for one lookup | B5 |
| Commute in minutes | The map holds 5.7 million ZIP-to-ZIP drive times. Use them to choose ZIP codes, then estimate walk and bike minutes from distance | Free data has no traffic. Real rush-hour minutes need a paid route service | B6 |
| Near a coffee shop, restaurant, gym or beach | Already in the map (102,584 coffee shops, 810,446 restaurants, 94,470 gyms). Let the search ask for them | Easy | B2 |
| Either/or features | `any_features`, matched with `list_has_any` on the tags | Easy | B3 |
| Laundry in the building, short lease, lot size | Read them from the listing's words and records | The words vary by site; each needs examples to test on | B4, B7 |
| Homes that survive the server sleeping | Keep the last day of homes on a small Modal volume | Two servers must not write the same file at once | S6 |
| More than 40 pages of a big city | Split a big city into its ZIP codes, best areas first | Our own limit, not the sites'. Lifting it needs S1 and S3 first, or searches get slower | S7 |
| Features on homes for sale | Read the listing's own page for the few homes on screen | The result pages carry none. One more request for each home shown | B8 |
| School results after 2018-19 | One adapter for each state's own download | 51 formats. Start with the biggest states | Later |
| Attendance zones | County by county where published | The national file stops at 2015-16 | Later |
| Quiet streets | Distance to highways, rail and airports from the map | An estimate, not decibels. The federal noise map refuses scripts | Later |
| Crime by street | City feeds where the license allows it | No national source below city level | Later |
| Alerts | Sign-in, saved searches and a daily run | Needs accounts, and a place to send to | Later |
| Zillow, Redfin and other sites that refuse | A licensed feed | They refuse plain requests and we don't work around that. This costs money, not code | Later |

Other public datasets that would each add an answer: HUD small-area rents, National Structure Inventory, Forest Service wildfire risk, FCC broadband, CMS hospital ratings, USDA loan areas, low-income housing projects and Census HOA figures.

## How fast it is

Measured from the Mac on 2026-12-22 at `c3ac324`, on the live sites with an empty database. Run it again with `npx tsx test/speed.mts live`, or without `live` for the parts that need no network.

| Search | First homes (s) | Finished (s) |
|---|---|---|
| Austin, rent, 2+ beds under $2,400, pets, near a park | 3.3 | 33.1 |
| Austin, everything for rent | 1.6 | 24.8 |
| Four Chicago ZIP codes, near a station | 7.8 | 26.3 |
| Tulsa, any home, on the market or not | 1.2 | 20.6 |
| 78704, for sale | 1.7 | 5.3 |
| Marfa, for sale | 0.7 | 2.1 |

The same search again takes 0.24 to 2.7 seconds. The hosted server took 5.3 seconds for first homes and 35.6 to finish the Austin search, plus 5.7 seconds to wake up. It was probably running an older version, so compare it with care.

**Running well.** Asking the map: 2 to 23 ms for `query_places` and about 0.2 seconds for `find_areas` on the Mac. Reading the sites: 1,278 of 1,279 requests worked, and all pages of the Austin search had landed after 9 to 15 seconds.

**Why the rest is slow**

| Cause | What it costs | Fix | Item |
|---|---|---|---|
| Every ZIP code is merged on its own, and all of it again each time a page lands | 16 rankings of 1.96 s are 31 of the Austin search's 33 seconds. 12 ZIP codes take 3.8 to 4.2 s where one question takes 0.45 | Ask once for all ZIP codes | S1 |
| Homes not on the market are measured, then thrown away | 0.76 s becomes 1.83 s once home records land | Start from what is listed when renting or buying | S2 |
| Addresses are looked up in small batches | 93 batches, 4 at a time, about 7 s each. The last landed at 28 s | Use the location a home record already has, then send the rest together. The Census service takes [10,000 in one batch](https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html) | S3 |
| The plan is worked out area by area on every update | 1.2 to 1.4 s for 39 pages | One question for all areas | S4 |
| People searching together repeat each other's work | Three searches at once: first homes after 1.9, 7.7 and 17.9 s | Merge once when a page lands and share it | S8 |

These are the same kind of mistake as the early 14-second version: work done one piece at a time that the database can do in one go. None of the fixes adds a pause, a limit or a clock.

## Architecture review

Read as a staff engineer would before putting a name on it. **Keep:** the map narrows the place before any site is asked; one adapter for each site; the control table; tags; met, missed and not known; `query_places` in its own process. The shape is right. What is wrong is where the work happens.

| # | Finding | Change | Item |
|---|---|---|---|
| 1 | Merge is planned once per ZIP code | One set-based question | S1 |
| 2 | Off-market records are measured in rent and buy searches | Start from listed homes | S2 |
| 3 | Every update plans again, area by area | One planning question | S4 |
| 4 | Each person's search repeats the same merge. 10 people: 44.7 s to first homes, 21.2 with fixes 1 and 2 | Merge at landing, share the result | S8 |
| 5 | "The best are here" can be false while pages still land | Say "better matches arrived" and offer to sort again | U5 |
| 6 | The list fills through tools only the view may call. Others report ChatGPT does not pass those on | Test in ChatGPT first; if so, let `search_homes` continue a search | U3 |
| 7 | ChatGPT was sent too much: about 4,500 tokens for a 12-home search and 11,400 of tool descriptions | Done: half as much for a list, a quarter less for the tools | S5 |
| 8 | The map ships twice (172 and 176 MB) and `find_areas` uses the slower copy | Move `find_areas` to the prepared tables, then drop one | S9 |
| 9 | After 15 idle minutes, old chats break | Small volume, or let `show_homes` take the search | S6 |
| 10 | The 40-page limit hides homes in big cities | Split by ZIP code | S7 |
| 11 | The page is 1.4 MB, 1.05 of it the map library | Draw the list first, then the map | U9 |
| 12 | The README still describes the old prototype, and that code is still at the root | Rewrite the README, delete the old code | D1 |

**One risk to know about.** OpenAI's [guidelines](https://developers.openai.com/plugins/plugin-guidelines) say an app must not "scrape external websites, relay queries, or integrate with third-party APIs without proper authorization". I expect the public store to turn down a plugin that reads listing sites live. Adding it to your own ChatGPT as a custom server does not need the store, so the take-home is not blocked. A store release needs a licensed feed; the adapters make that a new source, not a rewrite. The guidelines also bar a generic executor used to reach operations that were not reviewed one by one, which a reviewer could read into `query_places`. It is one read-only question over published tables, and its description should say exactly that.

## Code review findings

Two reviewers read the code separately, one the search and data, one the tools and the view. The ones that give a person a wrong answer:

| Finding | Example | Item |
|---|---|---|
| Some ZIP codes have no city, so the sites are asked for the whole state | 1,672 ZIP codes with 1.1 million homes | A1 |
| A place it doesn't know is said to have no homes | Capitol Hill, Hyde Park, Travis County; "Washington DC" and "NYC" aren't found | A2 |
| A building passes on its cheapest unit | Three-bedrooms over budget, but its studios are not | A3 |
| An apartment building is offered as a house | | A4 |
| A street search drops homes whose site shortens the street's name | | A5 |
| Feature words are misread | Nine wordings, in the test | A6 |
| Typical rent comes from another town of the same name | Hamilton, Ohio: $1,695 instead of $1,007 | A7 |
| "Near" stops at the city line without saying so | | A8 |
| A small radius finds no area at all | One mile around a spot | A9 |
| A rent known to leave out fees passes the budget silently | | A10 |
| "More like this" drops the budget and wishes, yet says "Fits all" | | U1 |
| ChatGPT is told the wrong screen after "All homes" or closing a home | "This one" then means another home | U7 |
| Compare says "Not mentioned" beside a price it shows | | U8 |

Smaller ones in the view, all under U7 and U8: ticks are cleared by "More like this", focus is lost for keyboard users, distance labels overlap on a phone, and a photo that fails to load reads as "no photo". Homes in Manhattan and Queens listed under "New York" or "Astoria" are also lost (A2). One lead is not proven: Coldwell Banker may count a half bath as a whole one.

## The view

The goal is that someone sees it and says "oh, this is a nice place". In order of what it adds:

1. **Places first (U4).** An answer about areas becomes a map with the areas drawn on it, a few tags on each ("walkable", "near a train", "rent $1,450") and **See homes here**. It is what the map makes possible, and it is direction B of the [three designs](https://claude.ai/artifact/EDP4WhYDwuxasijtrVCuDa).
2. **Larger, photo-led rows (U10).** One big photo, the price, and one line on why this home. Direction C.
3. **A list that settles (U5).** Homes keep their place while pages land, with "8 better matches arrived" to sort again.
4. **Sort and filter without a chat turn (U6).** Price, distance, newest, and a tap on any need to drop it.
5. **Commute on every home (U11).** "18 min by bike to work", drawn on the map. Needs B5 and B6.
6. **An honest compare (U8).** Best value in each row marked, unknowns named, same numbers as the list.
7. **Faster first paint (U9).** List first, map after.
8. **Details (U7).** Focus, labels on a phone, failed photos, what ChatGPT is told is on screen.

Every item gets light, dark, phone and keyboard checks in the browser suite before it counts as built.

## The plan, in order

Owners are the threads that own the files. "Search" is "Build homes search and fetching", "View" is "Build plugin UI and MCP for ChatGPT", "Map" is the static dataset thread.

### First: fast, right, and seen in ChatGPT

| Item | Work | Owner | Built when |
|---|---|---|---|
| S1 | One question for all ZIP codes | Search | Test S1 |
| S2 | Rent and buy start from listed homes | Search | Test S2 |
| S3 | Locations from records first, then big batches | Search | Test S3, and Austin finishes within 5 s of its last page |
| U3 | Check that ChatGPT passes on the view's calls | ChatGPT testing, View | Step 2 of `docs/evaluation/in-chatgpt.md`; test U3 if it doesn't |
| A2, B1 | Neighborhoods and counties are found, or it says it doesn't know the place | Map, Search | Tests A2, B1, L3 |
| A1, A7 | The right city for every ZIP code, and its own rent | Map | Tests A1, A7 |
| D1 (built) | New README, old prototype removed | View | A new reader can say what it is and run it |

### Then: the wow

| Item | Work | Owner | Built when |
|---|---|---|---|
| U4 (built) | Areas drawn on the map | View | Browser check, and a run in ChatGPT |
| U10, U5, U6 (built) | Photo-led rows, a list that settles, sort and filter | View | Browser checks |
| U1, U2, U7, U8 (built) | "More like this", numbers, focus, compare | View | Tests U1, U2 and browser checks |
| B5, B6, U11 | An address, minutes, and both on screen | Search, View | Tests B5, B6 and a browser check |
| B2, B3, B4, B7 | More kinds of place, either/or, more features | Search | Tests B2, B3, B4, B7 |
| A3, A4, A5, A6, A8, A9, A10 | Right answers for the cases above | Search | Tests A3 to A10 |
| L1, L2, L3 (built) | A name of its own, starter prompts that work, neighborhood rule | View | Tests L1, L2, L3 |
| S4, S5, S6 | Planning, fewer tokens, chats that survive sleep | Search, View | Tests S4, S5, S6 |

### If there is time, or after December 27

S7 (past 40 pages), S8 (shared merging), S9 (one map), U9 (built: the list is drawn before the map library is read), B8 (features of homes for sale), then the "Later" rows above.

## How we know it works

| Layer | What it checks | Run it (in `plugin/`) | State |
|---|---|---|---|
| Plan tests | Each item with a test ID | `PLAN=1 npx vitest run test/plan.test.ts` | New: 48 tests, 47 fail today because the work isn't built |
| Unit and contract tests | Everything already built | `npm test` | 112 pass |
| Speed | Each step, and whole searches live | `npx tsx test/speed.mts` | New |
| Browser | The view in light, dark, phone, with accessibility checks (Playwright) | `npm run test:view` | 48 checks, on branch `mnf4j1` |
| Prompts | Whether a model picks the right tools and tells the truth | Actions, Evals | 64 prompts |
| ChatGPT itself | The whole thing, as a person uses it | `docs/evaluation/in-chatgpt.md`, on branch `mnf4j1` | A 15-step script, not yet run |

The plan tests are marked as expected to fail, so the build stays green. When an item is built its test starts passing, the build goes red, and whoever built it changes `todo` to `test` on that line. An item can't be finished without its test being switched on.

## Decisions still open

1. **When is the first list good enough to show?** I recommend once every site's first page has answered. Waiting longer is slower; showing the first site alone means the best homes move in later.
2. **May the last day of homes be kept while the server sleeps?** I recommend yes, on a small volume, and nothing nationwide.
3. **What does "everything" mean in a big city?** I recommend going past 40 pages by splitting into ZIP codes, best areas first, once S1 and S3 are in.
