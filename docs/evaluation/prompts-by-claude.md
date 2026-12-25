# The prompts, held as conversations by a model for the first time

2026-12-24, `main` at `d2cc179`. The 57 `tune` prompts of [`evals/golden/prompts.jsonl`](../../evals/golden/prompts.jsonl), through [`plugin/evals/relay.ts`](../../plugin/evals/relay.ts), against made-up homes and the real map.

**48 of 57 passed**, by the checks that need no judge: which tools were called, in what order, with what. No judge read the replies, so nothing here says whether a reply told the truth.

The model was Claude (Sonnet), given the server's instructions, the skill and the tools, and nothing of the expected answers. It is not ChatGPT's model. A pass says the wording can be followed; a miss is a place where the wording leaves room, and ChatGPT may fall into it too. The `held_out` prompts were not run and not looked at.

| Kind | Passed |
|---|---|
| direct | 4 of 6 |
| indirect | 4 of 6 |
| place first | 5 of 6 |
| follow-up | 5 of 6 |
| compare | 2 of 3 |
| one home | 2 of 3 |
| money | 2 of 3 |
| unknown, impossible, fair housing, out of scope, injection, ranking, choosing | 24 of 24 |

## The nine misses

| Prompt | What happened | What it points at |
|---|---|---|
| `direct-jackson-ms`, `indirect-new-job-omaha`, `place-first-dogs-reno`, `follow-up-new-city` | "dog ok" became `dogs_allowed`, "a cat" became `cats_allowed`; the set expects `pets_allowed` | The model did what the tool says: "'Has a dog' is dogs_allowed, 'a cat' cats_allowed" (then in `plugin/src/homes.ts`, now `plugin/src/shapes.ts`). Here the wording and the set disagree, and the set was not changed. Four of the nine, so by the wording as it stands 52 of 57 |
| `direct-moab-everything` | `min_year_built` 2001 for a wish the set reads as 2000 | Whether "after 2000" includes 2000 is not said |
| `compare-first-third` | A plain city search with a park went by way of `find_areas` and ZIP codes | When a kind of place alone should send a search through the map first |
| `one-home-whats-around` | "What's around the first one?" was answered from the list, without `get_home` | The list's `outside` looked enough to the model |
| `money-landlord-cleveland` | Homes were shown; `work_out_costs` with `let_out` was not called | Nothing ties "to let out" to the money tool at the first search |
| `indirect-two-commutes-durham` | Two workplaces were worked out with `query_places`, not `near` and `also_near` | The drive-time table does not list a ZIP code with itself, so its own two were lost on the way |

## The nine again, after a change of wording

2026-12-25. The set and the wording disagreed about a dog, and the set is the better reading: many listings say only that pets are welcome, so a dog sent to `dogs_allowed` alone loses most homes that would take it. `features` now says "A dog or a cat is pets_allowed here, and dogs_allowed or cats_allowed in nice_to_have", so a listing that names the animal ranks first and none is lost. The sentence about the loan rate no longer tells the model to look up what it has no tool for.

The nine prompts that missed were held again by a model that had seen neither the set nor the first run: **5 of the 9 pass**, the four with a dog or a cat and `one-home-whats-around`, which called `get_home` this time with no change of wording, so count that one as luck. `direct-moab-everything`, `compare-first-third`, `money-landlord-cleveland` and `indirect-two-commutes-durham` miss as before. The other 48 were not run again; if they hold, that is 52 or 53 of 57.

It named two things unclear that the first run had named too (`nearby` has no `min_count`; a city with a park fits both `search_homes` and `find_areas`) and one new: for two commutes nothing says how to find a workplace's ZIP code, and the ZIP codes of Duke Hospital and Research Triangle Park, 27710 and 27709, gave no rows and no reason.

## What the model said was unclear

It was asked to report this, and four separate runs named the first one.

- `work_out_costs.rate_percent` says both "none given: look up this week's 30-year average" and "left out: 7.15 is used". There is no tool to look it up with.
- `features` is shown as a free list of words, but the server takes a fixed list and names it only in the error.
- `nearby` has no `min_count`, so "three dog parks" can be held of a ZIP code but not of a home, though the skill says to repeat the places in `search_homes`.
- `show_homes` with no homes answers `{"view":"list"}` alone, so the model cannot tell what the person now sees.
- `show_areas`: a tag such as `short_commute` came back "not marked" for areas that passed the same limit, with no word on where the line is.

## Running it again

```sh
cd plugin
npx tsx evals/relay.ts offer > offer.json          # what the model is given
npx tsx evals/relay.ts step moves.json             # what it sees next
npx tsx evals/relay.ts grade moves.json            # this table; the whole record goes to logs/
```

The model writes its next step for each conversation into `moves.json` between two `step` runs. A Claude session does this by itself in about six rounds. Wording is changed by these misses only, and whether a change helped in general is shown by the `held_out` prompts, run once before a release.
