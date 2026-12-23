# How this was made

> **Draft for alok to approve.** Written from what alok decided in the project chat. It speaks for alok, so it is not finished until alok has read it and changed what is not right.

I was asked for a ChatGPT plugin that finds homes in the US by any criteria, with the experience in ChatGPT as what counts most. I built it with coding agents. I chose what it should be and what it stands on; they wrote nearly all of the code, reviewed it and tested it, and I turned back what I did not agree with.

## What I decided

- **Homes are read live.** Prices change daily, so nothing nationwide is stored. Every page is fetched when somebody asks, all at once, and the list fills in while it lands.
- **What does not change is ready beforehand.** Schools, stations, parks, rent, flood risk and climate are one map of the country that ships with the server. It answers hard questions about places before a single home is fetched.
- **ChatGPT may question that map itself,** in SQL, over tables that are already worked out at every level from neighborhood to state. No form can hold every question about a place.
- **The database is a server.** The plugin never opens DuckDB itself. It asks over HTTP, through typed routes, with Quack API, which I also wrote. A bad question then ends one process and not the plugin.
- **The official MCP SDK,** and one page drawn in the chat with the standard ChatGPT follows.
- **Any criteria means any.** What no listing can answer is kept in the person's words and shown as not known.

## How it was checked

- Each item of the [plan](plan.md) that could be tested got its test first, marked as failing until the work was built.
- Three reviewers read the whole submission without seeing each other's notes, as the hiring team, as a person looking for a home and as a principal engineer. A fourth checked their 58 findings against the code and found about nine wrong, overstated or out of date. All of it is in [reviews](reviews/2026-12-22-merged.md).
- It was run in real ChatGPT four times, [step by step](evaluation/in-chatgpt.md), with the failures written down.
- Speed was measured on the server people use, from a cold start, in several cities. More than one version that was quick on a laptop turned out slow there and was taken back.

## What was cut, and what comes next

- **Large sites that refuse automated reading** are not read, and nothing tries to get round them. A product needs licensed feeds.
- **Accounts, saved searches and alerts** need a sign-in and a place to send to.
- **Next:** bathrooms and size for rentals, what a home for sale costs each month, and shorter answers for ChatGPT.
