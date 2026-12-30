# What is kept, and for how long

Every place where the server keeps something so as not to work it out or fetch it again. A copy earns its place when the work it saves is asked for again; otherwise it only takes memory on a server that has 1 GB. The numbers were measured on 2026-12-30 in a cloud session with 2 processors and the live server's memory settings.

## On disk

| What | How it is stored | Changes | Why |
| --- | --- | --- | --- |
| The map of the country (`db/static/data`) | Parquet with ZSTD, shipped with the server | when it is built again, every few months | far more than fits in memory, and a question reads only the columns and tiles it needs |
| Pages of the sites (`data/raw`), home records as published (`data/records`) | Parquet with ZSTD, one file each | never: a page is added, not changed | a better reader can be run on them without asking the site again. Nothing reads them after they land, so they take no memory |
| Listings, own pages, records, places of addresses | tables in the database file | with every page that lands | they are changed a page at a time, which a Parquet file cannot do |
| `tile_states`, `zip_middles`, `zip_rents`, `city_rents` | tables in the database file | with the map | every search asks them, and the map itself takes ten times as long |

**Which is smaller?** The same data each way:

| | Snappy (Parquet's usual) | ZSTD | DuckDB table |
| --- | --- | --- | --- |
| 60 pages, 47.5 million characters | 11.2 MB | **3.7 MB** | not tried |
| 112,461 home records | 6.4 MB | **4.0 MB** | 5.8 MB |

ZSTD at its usual level takes as long to write as Snappy (0.13 s against 0.16 for the 60 pages) and to read (44 ms against 41), and saving a page takes no more memory. Level 9 makes the pages 2.0 MB for twice the writing time: not worth it on 2 processors. The records stay a table all the same: ZSTD would save 1.8 MB of disk, and a search joins and replaces them by ZIP code.

## In memory

| What | How much | Dropped | Verdict |
| --- | --- | --- | --- |
| Merged lists (`merged.homes_N`, `Store.kept` in `plugin/src/homes.ts`) | up to 12 | the oldest first, with its last reader | keep: one search asks its list many times, and a landing remakes only its ZIP codes |
| The nearest places of a list (`merged.squares_N`) | up to 24 | as above | keep |
| Ranked answers | up to 24 | as above | keep |
| What is outside a door (`KEPT` in `plugin/src/walk.ts`) | up to 2,000 doors | the oldest first, and at a restart | **new**: a conversation asked the map for the same doors 8 times in 10 |
| Plans of a search, addresses looked up, the list of cities | 50, 1,000 and one | after ten minutes, the oldest first, after an hour | keep: small |
| DuckDB's own copy of the pages of its file | up to the memory limit | after 3 quiet seconds (`/homes/give_back`) | keep |
| Headers of Parquet files | 2 to 7 MB for the states asked | at a restart | keep: every question to the map would read them again |
| Copies of Parquet files | nothing | | off in the homes' process: a page is read as it lands and never again |

## Work that is still done again

- **The nearest places of a home on the screen**: `/homes/by_id` works them out at every showing, 8 times in one conversation, 175 ms each.
- **"Has anything landed since?"**: `/homes/stamps` reads the listings each time, 14 times in one conversation, 58 ms each.
- **The four small tables from the map** are made at every start, also after a sleep, when they are still in the database file: 1.4 s, and memory goes from 74 to 256 MB while it does.
