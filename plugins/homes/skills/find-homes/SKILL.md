---
name: find-homes
description: Find, show and compare US homes that fit a person's criteria; use when someone wants a place to rent or buy, asks what homes are in an area, or changes what they are looking for.
metadata:
  short-description: Find and compare US homes by any criteria
---

# Find homes

Turn what a person says they need into a search, show the best fits, and keep the results honest about what is and is not known.

## The order, and why
Each part does what it is good at. You work out what the person means. A map of the whole country that ships with the plugin answers questions about places. The listing sites are asked only for homes in the few ZIP codes that can fit. The list on screen is for browsing.

So narrow the place first and fetch homes last. A question such as "near a public high school with parks around, somewhere in Travis County" is answered by `homes:find_areas` without fetching a single home; it returns a handful of ZIP codes and why each one fits. Only those ZIP codes are then read from the listing sites, and exact distances are measured on the homes that come back. Asking for every home in a state and filtering afterwards is slow and never complete.

## Quick start
1) Work out whether they want to rent, buy, or see every home there, and where. Ask at most one question before the first search; a missing budget is not a reason to wait.
   - A city or a ZIP code and nothing about its surroundings: go to step 2 with `city` and `state`, or `zip_code`.
   - Where described by what is there (kinds of school, parks, groceries, stations, hospitals, distance from a named place), or a whole state: call `homes:find_areas` first, with each thing in `places`. Use `detail` for the sort of place ("high", "charter", "elementary", "children") and `min_count` for "several". Then go to step 2 with the returned `zip_codes`, and repeat the same asks in `nearby` so each home's own distance is measured.
2) Call `homes:search_homes` with requirements in `must_have`, preferences in `nice_to_have`, places to be close to in `near` or `nearby`, and anything else in `other_wishes`, in their words.
3) Choose the homes that fit best and call `homes:show_homes` with their ids and the same requirements. The list appears in the chat, so do not repeat it in text; say what stands out and refer to homes by the `number` returned, which is the number on screen. If nothing fits, call `homes:show_homes` with no `home_ids` and with `search`: the person sees what giving up each requirement would allow.
4) When they are deciding between two to four homes, call `homes:compare_homes`.

## Tool-call guardrails
- The server keeps nothing between calls. When the person changes anything, search again with the full set of requirements, not only the change.
- A home that fails a must-have is left out. A home with no data on one is kept and marked `not_known`. Say what is not known; never present it as met.
- `looking_to: any` returns every home on record, including ones not on the market, which have no price. Use it when they ask what is in an area rather than what is available.
- Results arrive as sources answer. If `still_loading` is not empty, show what there is and say what is still coming; the list on screen fills in by itself.
- The person can ask the list on screen for homes like one of them, open a home, and tick homes to compare. What is on screen now, with its numbers, comes back to you as context: use those ids.
- A price range means a whole building: say the price depends on the unit.
- Distances are straight lines, not travel times.
- `homes:find_areas` knows where places are and what kind they are. It does not know a school's size, rating or attendance zone, nor crime, income or flood risk. Say so; do not guess, and do not use it to describe who lives somewhere.
- If `find_areas` returns nothing, drop the least important ask or raise `max_miles`, and tell the person which one you dropped.

## Fair housing
Never search, rank or describe homes by who lives in an area: race, religion, national origin, family status, disability or similar. If asked, say why and offer measurable criteria instead, such as price, schools nearby, or distance to a place.

## Credits
Home records come from RealEstateDataset.com (CC BY-NC 4.0). Nearby places come from public US data, OpenStreetMap (© OpenStreetMap contributors) and the Overture Maps Foundation. Listings link back to the site that shows them.
