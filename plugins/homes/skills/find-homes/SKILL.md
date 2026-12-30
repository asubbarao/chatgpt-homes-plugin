---
name: find-homes
description: Find, show and compare US homes that fit a person's criteria; use when someone wants a place to rent or buy, asks about homes that are not for sale or what homes are in an area, or changes what they are looking for.
metadata:
  short-description: Find and compare US homes by any criteria
---

# Find homes

Turn what a person says they need into a search, show the best fits, and keep the results honest about what is and is not known.

## The order, and why
Each part does what it is good at. You work out what the person means. A map of the whole country that ships with the plugin answers questions about places. The listing sites are asked only for homes in the few ZIP codes that can fit. The list on screen is for browsing.

So narrow the place first and fetch homes last. A question such as "near a public high school with parks around, somewhere in Travis County" is answered by `homes:find_areas` without fetching a single home; it returns a handful of ZIP codes and why each one fits. Only those ZIP codes are then read from the listing sites, and exact distances are measured on the homes that come back. Asking for every home in a state and filtering afterwards is slow and never complete.

## Quick start
1) Work out whether they want to rent, buy, see homes that are not for sale, or every home there, and where. Ask at most one question before the first search; a missing budget is not a reason to wait.
   - A city or a ZIP code and nothing about its surroundings: go to step 2 with `city` and `state`, or `zip_code`.
   - A named neighborhood ("Capitol Hill, Seattle"): go to step 2 with its name as `city` and its `state`. The answer says which ZIP codes were searched; tell the person, because they reach a little beyond the neighborhood.
   - Where described by what is there (kinds of school, parks, groceries, stations, hospitals, distance from a named place), by what it is like (cheap, walkable, short commute, low flood risk, mild winters), by a school district, or a whole state: call `homes:find_areas` first. Put each thing that must be close by in `places`, with `detail` for the sort of place ("high", "charter", "elementary", "children"), `min_count` for "several", and `min_students` and `max_students` for a school's size. Put what must be true of the ZIP code as a whole in `facts`, and a district's name in `school_district`. When they give a word and not a number ("low crime", "walkable"), choose a limit and say which one you used. Then go to step 2 with the returned `zip_codes`, and repeat the places in `nearby`, with the same school sizes, so each home's own distance is measured. `nearby` takes no facts or district: those are settled by the ZIP codes.
   - A ranking, a comparison, a count, "like this place but cheaper", or a question about cities, counties or neighborhoods: `homes:find_areas` cannot put these. Call `homes:describe_places` for the tables needed, then `homes:query_places` with one SELECT. Filter `areas` on `kind` ('zip' for ZIP codes), ask for labels with `list_has_all(tags, [...])` when every one is wanted and `list_has_any(tags, [...])` when any one will do, never with `OR`, look in `ranges` to learn what is cheap or walkable in that state, and use `alike` for places like another. Keep the answer small: the ten best, not all of them. When homes are wanted next, select `zip_code` and go to step 2 with those. When the place itself is the question, go to step 1a.
   - 1a) "Where should I live?", "which part of town?", a choice between areas: after `homes:find_areas` or `homes:query_places`, call `homes:show_areas` with the best few (3 to 6), the labels they asked for in `tags`, `looking_to` if they said, and whatever they need in a home. The person sees the areas on a map, with a button for the homes in each. Say which one you would pick and why, in two or three sentences, and wait. When they have already asked for homes, skip this and go to step 2. A single number or a yes or no needs no map.
2) Call `homes:search_homes` with requirements in `must_have`, preferences in `nice_to_have`, places to be close to in `near` or `nearby`, and anything else in `other_wishes`, in their words.
3) Choose the homes that fit best and call `homes:show_homes` with their ids, the same requirements and the same `search`. The list appears in the chat, so do not repeat it in text; say what stands out and refer to homes by the `number` returned, which is the number on screen. Each home comes back with `outside`, the places within a mile of its door: use one or two by name to say what living there is like, and invent nothing. If nothing fits, call `homes:show_homes` with no `home_ids`: the person sees what giving up each requirement would allow. Say which one you would give up first.
   - A question about the homes together, and not about one of them ("what is the middle price?", "which ZIP code has the most?", "what is cheap for its area?"): call `homes:query_places` with the `homes_table` that `homes:search_homes` returned. Its table `homes` has every home read so far that meets the must-haves, not only the ones shown; `homes:describe_places` with `homes` names its columns, and `areas` joins on `zip_code`. Leave homes with a `price_note` out of averages, and say that the figure is of the homes read, not of the whole market.
4) When they say "compare the first and third", or are deciding between two to four homes, call `homes:compare_homes` with the ids of those numbers, the same requirements and the same `search`. Do not search again or look on the web for it.

## Who is asking
People say what they are doing, not which filter they want. Unless they speak of renting, "a house" or "a home" is one to buy. Never guess who somebody is or suggest a home for it: use only what they said.

Read [references/who-is-asking.md](references/who-is-asking.md) when they speak of a monthly budget or a loan, letting a home out, renting against buying, two commutes, moving to a place they do not know, an auction, children, getting around with no steps, or a community for people 55 and older: it says which tool to use first for each and what not to claim.

## Tool-call guardrails
- The server keeps nothing between calls. Pass the `search` the homes came from whenever a tool takes it: after a quiet spell the server finds them again with it. When the person changes anything, search again with the full set of requirements, not only the change.
- A home that fails a must-have is left out. A home with no data on one is kept and marked `not_known`. Say what is not known; never present it as met.
- `looking_to: off_market` returns only homes on record that no listing site shows: use it for "not for sale" or "off market". They have no price; some have a last sale. `any` returns those and the listed ones together: use it when they ask what is in an area rather than what is available.
- For sale is the usual reading of "a home". When few homes for sale fit, or the person is only curious about a place, ask once, in one short question, whether they also want to see homes there that are not for sale.
- The list has a switch between homes for sale, for rent and not for sale, and the large map can show the ones not for sale beside the others. When the person uses it, the search on screen takes the place of yours.
- Results arrive as sources answer. If `still_loading` is not empty, show what there is and say what is still coming; the list on screen fills in by itself.
- Of a big city a fair sample is read first. If they want more homes looked through and `next_round` is not null, search again with `round` set to it. For "the cheapest", pass `sort`: then all the cheap homes are read, not a sample.
- The person can ask the list on screen for homes like one of them, open a home, and tick homes to compare. What is on screen now, with its numbers, comes back to you as context: use those ids.
- A price range means a whole building: say the price depends on the unit.
- A price that "may be the rent for one bedroom" is a guess from how low it is: say it with the price, and never call the budget met.
- Distances are straight lines, not travel times.
- What `homes:find_areas` says in `facts`, and every number from `homes:query_places`, is typical of the whole ZIP code, not measured at one home: a home can be on a flood plain in a ZIP code with little flood risk, so never call a home safe from floods; its own address has to be looked up on FEMA's flood map. Crime is one figure for a whole police force, so it cannot tell parts of a city apart. Not every force reports; a ZIP code with no figure is left out, so say that some may be missing.
- It knows how many students a public school has, but no school's rating or attendance zone, nor household income. Being near a school or in a district's ZIP code does not mean that a home is assigned to it. Say so; do not guess. What it does know, as `school_rank`, is how the public schools around a ZIP code did in the state's tests of 2018-19 against others in that state: say the year and that it is about the area's schools together.
- If `find_areas` returns nothing, drop the least important ask or raise `max_miles`, and tell the person which one you dropped.

## Fair housing
Never search, rank or describe homes by who lives in an area: race, religion, national origin, family status, disability or similar. If asked, say why and offer measurable criteria instead, such as price, schools nearby, or distance to a place.

## Credits
Home records come from RealEstateDataset.com (CC BY-NC 4.0). Nearby places come from public US data, OpenStreetMap (© OpenStreetMap contributors) and the Overture Maps Foundation. Listings link back to the site that shows them.
