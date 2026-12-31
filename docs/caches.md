# What is kept, and for how long

Every place where the server keeps something so as not to work it out or fetch it again. A copy earns its place when the work it saves is asked for again; otherwise it only takes memory on a server that has 1 GB. The numbers were measured on 2026-12-30 in a cloud session with 2 processors and the live server's memory settings.

## On disk

| What | How it is stored | Changes | Why |
| --- | --- | --- | --- |
| The map of the country (`db/static/data`) | Parquet with ZSTD (two lists of 21 KB aside), shipped with the server | when it is built again, every few months | far more than fits in memory, and a question reads only the columns and tiles it needs |
| Pages of the sites (`data/raw`) | Parquet with ZSTD, one file each | never: a page is added, not changed | a better reader can be run on them without asking the site again. Nothing reads them after they land, so they take no memory |
| Home records as published (`data/records`) | Parquet with ZSTD, one file for each ZIP code | replaced when it is read again, after 30 days | as above |
| Site maps (`data/sitemaps`) and the towns found in them (`site_towns`) | as they came, and a table | when they are read again | a site that has its own address for each town is asked by it |
| Listings, own pages, records, places of addresses | tables in the database file, on Railway's volume when it runs there | with every page that lands. At a start listings and own pages of over 3 days go, records and places of over 31 | they are changed a page at a time, which a Parquet file cannot do |
| `tile_states`, `zip_middles`, `zip_rents`, `city_rents` | tables in the database file | with the map | every search asks them, and the map itself takes ten times as long |
| The homes of a search, for ChatGPT's own SQL (`homes_table`, `KEPT_SAVED` in `plugin/src/homes.ts`) | a small Parquet file each, up to 24 | the oldest goes first | that SQL runs in the other process, which must not touch the listings |

**Which is smaller?** The same data each way:

| | Snappy (Parquet's usual) | ZSTD | DuckDB table |
| --- | --- | --- | --- |
| 60 pages, 47.5 million characters | 11.2 MB | **3.7 MB** | not tried |
| 112,461 home records | 6.4 MB | **4.0 MB** | 5.8 MB |

ZSTD at its usual level takes as long to write as Snappy (0.13 s against 0.16 for the 60 pages) and to read (44 ms against 41), and saving a page takes no more memory. Level 9 makes the pages 2.0 MB for twice the writing time: not worth it on 2 processors. The records stay a table all the same: ZSTD would save 1.8 MB of disk, and a search joins and replaces them by ZIP code.

**What a sleep forgets.** Railway's own disk is new after each sleep and each deploy, so every city was read and its records cleaned up again. The volume stays, and the free plan's 500 MB has room beside the map, so the database file is there now (`plugin/src/saved.ts`). A city takes about 10 MB, nearly all of it home records. A file over 100 MB (about ten cities, counting the room that deleted ones leave in it) is begun afresh at the next start, and so is one that does not open. A deploy that changes the SQL begins one too, because the tables hold what the SQL before it made of the pages; a sleep changes none. Started again with a million records in the file, a search of Austin answers in 0.4 s and asks no site for a record. Holding them takes 35 MB more memory just after the start.

## In memory

| What | How much | Dropped | Verdict |
| --- | --- | --- | --- |
| Merged lists (`merged.homes_N`, `Store.kept` in `plugin/src/homes.ts`) | up to 12 | the oldest first, with its last reader | keep: one search asks its list many times, and a landing remakes only its ZIP codes. It is made whole again when ten minutes old |
| The nearest places of a list (`merged.squares_N`) | up to 24 | the oldest first, a minute later | keep |
| Ranked answers | up to 24 | the oldest first | keep |
| What is outside a door (`KEPT` in `plugin/src/walk.ts`) | up to 2,000 doors | the oldest first, and at a restart | **new**: a conversation asked the map 10 times, 8 of them for the same doors |
| Plans of a search, addresses looked up | 50 and 1,000 | after ten minutes, and the oldest first | keep: small |
| What the map says of a name, a box, a ZIP code, and the key of a street somebody named (`fact` in `plugin/src/homes.ts`, with `once.ts`) | up to 500 answers | the oldest first, and when the homes' process, which reads the map, is replaced | **new**: one search asked the same name twice. It can go when a released Quack API has CACHE |
| DuckDB's own copy of the pages of its file | up to the memory limit | after 3 quiet seconds (`/homes/give_back`) | keep |
| Headers of Parquet files | 0.5 MB for the whole map | at a restart | keep: every question to the map would read them again |
| Copies of Parquet files | nothing | | off in the homes' process: a page is read as it lands and never again. Left on in the process for ChatGPT's SQL, where switching it off changed neither memory nor time: DuckDB 2.0.1 copies local files only when `cache_local_files` is on, and with that on a process holds more and is no faster |

## Work that is still done again

- **The nearest places of a home on the screen**: `/homes/by_id` works them out at every showing, 8 times in one conversation, 175 ms each.
- **"Has anything landed since?"**: `/homes/stamps` reads the listings each time, 14 times in one conversation, 58 ms each.

Mended by [the smaller map](evaluation/map-size.md): the four small tables made from it at every start took 1.4 s and lifted memory from 74 to 256 MB, because 52 files were opened for them. With two files they took 0.17 s in place of 0.6 on another machine, at a peak of 88 MB in place of 223, so they need not be shipped or kept from one start to the next.
