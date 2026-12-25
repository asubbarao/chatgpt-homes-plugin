# How this was made

I was asked for a ChatGPT plugin that finds homes in the US by any criteria, with the experience in ChatGPT as what counts most. I built it with coding agents. I chose what it should be and what it stands on; they wrote nearly all of the code, reviewed it and tested it, and I turned back what I did not agree with.

## What I decided

- **Homes are read live.** Prices change daily, so no listings are collected ahead of time. Pages are fetched when somebody asks, many at once, and the list fills in while they land. What was read is kept for a day; a big city is read in part first, and further when asked.
- **What does not change is ready beforehand.** Schools, stations, parks, rent, flood risk and climate are one map of the country that ships with the server. It answers hard questions about places before a single home is fetched.
- **ChatGPT may question that map itself,** in SQL, over tables that are already worked out at every level from neighborhood to state. No form can hold every question about a place.
- **The database is a server.** The plugin never opens DuckDB itself. It asks over HTTP, through typed routes, with Quack API, which I also wrote. A bad question then ends one process and not the plugin.
- **The official MCP SDK,** and one page drawn in the chat with the standard ChatGPT follows.
- **Any criteria means any.** What no listing can answer is kept in the person's words and shown as not known.

## How it was checked

- Nearly every item of the [plan](plan.md) that could be tested got its test first, marked as failing until the work was built.
- Three reviewers read the whole submission without seeing each other's notes, as the hiring team, as a person looking for a home and as a principal engineer. A fourth checked their 58 findings against the code and found about nine wrong, overstated or out of date. All of it is in [reviews](reviews/2026-12-22-merged.md).
- It was run in real ChatGPT nine times, [step by step](evaluation/in-chatgpt.md), with the failures written down.
- Speed was measured on the server people use, from a cold start, in several cities. One version showed the first homes in Dallas sooner but took 138 seconds to finish, where the one before took 41; the cause was found and mended.

## What was cut, and what comes next

- **Large sites that refuse automated reading** are not read, and nothing tries to get round them. A product needs licensed feeds.
- **Accounts, saved searches and alerts** need a sign-in and a place to send to.
- **Next:** wishes read from a seller's own words, and days on the market on every row.
