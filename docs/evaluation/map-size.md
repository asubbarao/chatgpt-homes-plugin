# How small the map is, and why it is laid out as it is

On 2026-12-30 the map on the server went from 394 MB to 200 MB, with every row the same. alok asked why it could not be far smaller, and whether another way of keeping it, in memory or as DuckDB tables, would do better.

## Where the room went

| What | Before | After | How |
|---|---|---|---|
| Places with a pin | 59 MB for ChatGPT, and again inside the 185 MB for the search | 36 MB | One file, `ask/places.parquet`, for both. Coordinates as whole numbers of 0.00001 degrees, and near things beside each other |
| Roads, shores, flood squares | in the 185 MB | 24 MB | One file in place of one for each state |
| Areas a search asks | in the 185 MB | 13 MB | Only ZIP codes, cities and named neighborhoods, and only the columns that are asked |
| Shapes, distances, larger areas | in the 185 MB | 0 on the server | Nothing that runs reads them. They are in `build/areas.parquet` (85 MB, in the repository only) for the steps and checks that do |
| ChatGPT's other tables | 150 MB | 128 MB | ZSTD at level 19 instead of 3. Reading is as fast; writing takes under a minute more, once a month |

Same rows: old and new tables compared with `EXCEPT ALL` both ways, 32.6 million rows in twelve comparisons, no difference. Same answers: the 420 requests of `plugin/perf/scenario.ts` on both versions differ only in times, file names and the last digit of one average.

## What was compared

| The 10.5 million places and lines, kept as | Size |
|---|---|
| The files before (without areas and shapes) | about 130 MB in two copies |
| A DuckDB table on disk | 135 MB |
| Parquet with ZSTD, sorted by kind, state and tile | 59 MB |
| Parquet with ZSTD, places in blocks of tiles (what is used) | 60 MB |

A DuckDB table is larger, and in memory it would count against the 1 GB the server has. Parquet is read in place, and only the parts a question touches.

The order of the rows matters more for speed than their number of files. Middle of seven or more runs, two threads, in milliseconds:

| Question | Before | By kind and state | In blocks of 20 by 20 tiles |
|---|---|---|---|
| All kinds in a box, by name (`/map/called`) | 72 | 91 | 34 |
| What is outside twelve doors (`/map/walks`) | 64 | 101 | 38 |
| Some kinds in a box (`/map/places`) | 37 | 43 | 29 |
| One kind in a whole state | 4 | 4 | 9 |
| What four areas are like (`/map/areas`) | 105 | | 113 |

The three routes that ask about a spot now name its tiles first; that, with the blocks, is where the gain comes from.

## In memory

| | Before | After |
|---|---|---|
| The four small tables made at every start (`db/4_map.sql`, `db/3_homes.sql`) | 0.6 s, peak 223 MB | 0.17 s, peak 88 MB |
| Headers of the whole map, as DuckDB counts them (it holds about four times that) | 22.5 MB | 0.5 MB |
| Peak of the homes' process over the 420 requests, two runs | 553 and 548 MB | 439 and 438 MB |

So those tables need not be shipped as files, and the headers can be kept from the start.

## What is left

`areas` (54 MB, 161 columns for 246,000 areas), `ranks` (34 MB) and `nearby` (27 MB) are the largest. `ranks` holds 9.8 million numbers with two ranks each, which hardly pack: sorted by value instead, it saves 3 MB and loses the quick look at one area. Rounding or dropping something is what would make them smaller.

## Moving it live

`sh deploy/railway.sh` sees that the map here is not the one it sent last, sends it in three parts and then the server, about five minutes offline. The volume had 27 MB free. The new files take less room than those they replace in `ask`, and the 52 old files stay until `sh deploy/railway.sh tidy`, so it fits. If the new version has to be taken back, the one before finds its 52 files and searches as it did; only its pins on the map would be wrong (coordinates come as text). That is for the hours until the new version is mended: the old map does not fit on the volume beside the new files. `tidy` removes nothing unless the whole new map is on the volume.
