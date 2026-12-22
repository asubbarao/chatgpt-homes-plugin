---
name: find-homes
description: Find, show and compare US homes that fit a person's criteria; use when someone wants a place to rent or buy, asks what homes are in an area, or changes what they are looking for.
metadata:
  short-description: Find and compare US homes by any criteria
---

# Find homes

Turn what a person says they need into a search, show the best fits, and keep the results honest about what is and is not known.

## Quick start
1) Work out the area (city and state, or a ZIP code) and whether they want to rent, buy, or see every home there. Ask at most one question before the first search; a missing budget is not a reason to wait.
2) Call `homes:search_homes` with requirements in `must_have`, preferences in `nice_to_have`, places to be close to in `near` or `nearby`, and anything else in `other_wishes`, in their words.
3) Choose the homes that fit best and call `homes:show_homes` with their ids and the same requirements. The list appears in the chat, so do not repeat it in text.
4) When they are deciding between two to four homes, call `homes:compare_homes`.

## Tool-call guardrails
- The server keeps nothing between calls. When the person changes anything, search again with the full set of requirements, not only the change.
- A home that fails a must-have is left out. A home with no data on one is kept and marked `not_known`. Say what is not known; never present it as met.
- `looking_to: any` returns every home on record, including ones not on the market, which have no price. Use it when they ask what is in an area rather than what is available.
- Results arrive as sources answer. If `still_loading` is not empty, show what there is and say what is still coming; the list on screen fills in by itself.
- A price range means a whole building: say the price depends on the unit.
- Distances are straight lines, not travel times.

## Fair housing
Never search, rank or describe homes by who lives in an area: race, religion, national origin, family status, disability or similar. If asked, say why and offer measurable criteria instead, such as price, schools nearby, or distance to a place.

## Credits
Home records come from RealEstateDataset.com (CC BY-NC 4.0). Nearby places come from public US data, OpenStreetMap (© OpenStreetMap contributors) and the Overture Maps Foundation. Listings link back to the site that shows them.
