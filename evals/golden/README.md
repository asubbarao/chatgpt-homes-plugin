# Golden sets

What the plugin should do, written down before asking it. One JSON object per line. `plugin/test/golden.test.ts` checks
every file on each `npm test`, without a network. It runs `places.jsonl` and `same_home.jsonl` against the real code.
`prompts.jsonl` and `random_homes.jsonl` need a model or the live sites, so there it checks only that the rows are sound.
How to run the prompts through a model: `docs/evaluation/README.md`. Nothing runs `random_homes.jsonl` yet.

| File | A row is | Rows |
|---|---|---|
| `prompts.jsonl` | a conversation, and which tools should be called with what | 71 |
| `places.jsonl` | a question about places, and the ZIP codes that `find_areas` must or must not give | 58 |
| `same_home.jsonl` | two addresses, and whether they are one home | 94 |
| `random_homes.jsonl` | a ZIP code to pick a home from | 102, two for each state and DC |

## prompts.jsonl

`id`, `kind`, `split`, `turns`. Change tool wording by looking at `tune` rows only; run `held_out` before a release, to see
whether the change helped in general. Each turn has `say` and `expect`:

| Field of `expect` | Passes when |
|---|---|
| `tools` | these are called, in this order. Other calls may come before, between and after: only `never` forbids |
| `never` | none of these is called |
| `args` | at least one call of that tool has these arguments. Fields not named may be anything. Text matches if it is contained, whatever the capitals. A list matches if each of its items matches some item. Numbers match exactly |
| `answer` | a judge says yes to each statement. Give the judge the tools' answers too: "says what is not known" cannot be judged without them |
| `or` (optional) | another way to be right: `tools` and `args` in place of the ones above. `[{"tools": []}]` means that asking one question first is fine too. `never` and `answer` still hold |
| `zip_codes_from` (optional) | `search_homes` got `zip_codes`, and all of them came from `find_areas` or `query_places` |
| `numbers` (optional) | the `home_id` or `home_ids` are those of the homes with these numbers in the last `show_homes` answer |

Every reply that comes with homes on screen is also held to one statement that is not in the rows: the places it names near a home are
ones the tools gave for that home (`SURROUNDINGS` in `plugin/evals/promptfoo.ts`).

Expectations come from the tool descriptions and `INSTRUCTIONS` in `plugin/src/server.ts`, the skill, and sections 2, 3, 7
and 9 of `docs/design.md`; nothing is required that none of them promises. Places that the person names (Fort Sill, Stateline) are
checked by distance only, as their coordinates may differ a little.

## places.jsonl

`question` is what a person would say, `args` the same as `find_areas` input. `expect` has `includes`, `excludes` or
`none: true` (nothing fits), and `why`. A ZIP code that is in neither list is not judged.

`known_from` says where the expected answer comes from. None was copied from `find_areas`:

- `geography`: common knowledge of the place, written before the case was run.
- `plain_sql`: the query below, over the static Parquet. It counts the places that lie in the ZIP code or within the
  distance of where its addresses are. That is narrower than `find_areas`, so it can only prove that a ZIP code fits.
  That one does not fit was proved by measuring from every corner of its outline instead of from its middle.
- `not_established`: only on `not_yet` rows.

```sql
-- here: dog parks in or within a mile of 89502
FROM static_us z JOIN static_us p ON p.kind = 'dog_park' AND NOT p.outline
SELECT count(DISTINCT coalesce(p.name, p.latitude::VARCHAR))
WHERE z.kind = 'zip' AND z.zip_code = '89502' AND (p.zip_code = z.zip_code OR 3958.76 * acos(least(1, sin(radians(z.latitude)) * sin(radians(p.latitude))
  + cos(radians(z.latitude)) * cos(radians(p.latitude)) * cos(radians(p.longitude - z.longitude)))) <= 1);
```

`not_yet: true`: the map cannot answer this yet. No row has the mark today. The test only checks that the arguments are
valid and counts these rows apart. When the map learns it, put the new field in `args`, fill in `expect` and take the mark off.

## same_home.jsonl

`a` and `b`: `address`, `state`, `zip_code`, and where it matters `building_name`, `unit` (given apart from the address) and
`from: "record"` (a public home record, not a listing). `feet_apart`: how far apart the sites put them; without it, no site
gave a location. `same` is what a person would say: could the same people be living in both? The addresses are made up or
stand for a pattern. Rows were labelled before the matching was run.

## random_homes.jsonl

`state`, `seed`, `zip_code`. The ZIP code was drawn with a chance in proportion to its number of homes, so a rural place comes
up as often as homes there do. The home is picked when the test runs, because listings expire.

`plugin/test/random.mts` does not do this yet. It gives every ZIP code with 300 homes or more the same chance, and picks the home
among the first 25 the plugin shows. The plugin shows homes on the market first, so those come up far too often, and a home that
the plugin ranks low or never shows is never tested. An unbiased draw needs to:

1. take the ZIP code from this file;
2. read the whole home record file of that ZIP code, not a search result;
3. pick one home from all of its rows by `hash(record_id, seed)`, before looking at price, status or how complete it is;
4. count a home without a location or a bedroom count as "cannot be described", and report how many there were, not skip it silently.

Even so, a home that the records do not hold cannot be drawn.

## Known misses

`known_miss: "<reason>"` marks a row that the plugin gets wrong today. The expected answer stays the true one. The test fails if a
row without the mark misses, and also if a row with it is right, so that a fix takes its marks off.

## Add a case

1. Write the row, with the answer a person would give, before running anything. Give it a new `id`.
2. For `prompts.jsonl`, keep about 3 in 10 of each kind `held_out`.
3. `cd plugin && npx vitest run test/golden.test.ts`. If it misses, check the label once more against a source other than the
   plugin. If the label holds, it is a bug: fix it or mark it `known_miss`. Do not change the answer to fit.

To see the counts: `npx vitest run test/golden.test.ts --reporter=default`.
