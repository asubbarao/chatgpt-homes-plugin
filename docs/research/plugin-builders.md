# What people who shipped ChatGPT plugins and MCP Apps say, against our code

Read 2026-12-22. Code: `greybeam-founding-takehome` at `2458cc4`. New sources only; the ones used earlier (sunpeak "What I wish I knew", OpenAI/Alpic "15 lessons", Flavio Copes, forum topics 1393276, 1387574, 1388910, 1388460, 1396512) are left out except for a check for updates.

How far to trust this: pages were read through WebFetch, where a small model summarises the page, and many were stored copies weeks old. Quotes should be checked on the page before they are reused. "Measured" marks numbers I took from our own code by calling the server in memory. Tokens are characters divided by 4, so rough.

## People and places worth following

| Who | Why | Link |
|---|---|---|
| Abe Wheeler, sunpeak | Most practical writer on testing, evals and speed of ChatGPT apps; still posting (Dec 20) | https://sunpeak.ai/blogs/complete-guide-testing-chatgpt-apps |
| Omri Lavi, monday.com | Shipped MCP Apps in a large product; view design, state, streaming | https://engineering.monday.com/?p=11624 |
| Olivier Chafik and Anton Pidkuiko, Anthropic | Engineers; conference talk on lessons from building MCP Apps | https://aaif.io/blog/anthropics-lessons-from-building-mcp-apps |
| Ido Salomon and Liad Yosef | Started MCP-UI; talks at AI Engineer | https://ai.engineer/talks/mcp-apps-extending-the-frontier-ido-salomon-liad-yosef |
| Pietro Zullo, Manufact (mcp-use) | Talk on state, partial input, store review | https://ai.engineer/talks/mcp-apps-primitives-discovery-and-the-future-of-software |
| Chanaka Perera, Amplitude | Merged a 96-tool server, with usage numbers | https://amplitude.com/blog/lessons-from-consolidating-our-mcp-server |
| Natalia Amorim, PostHog | 63M real tool calls: errors, retries, answer sizes | https://posthog.com/blog/how-ai-agents-behave |
| Ksenia Bobrova, GitHub | How GitHub scores tool choice | https://github.blog/ai-and-ml/generative-ai/measuring-what-matters-how-offline-evaluation-of-github-mcp-server-works/ |
| Rizel Scarlett (goose) and Matthew Wang (MCPJam) | Tips from building MCP Apps | https://goose-docs.ai/blog/2026/01/30/5-tips-building-mcp-apps |
| casey-chow, OpenAI staff, and the forum's `widget` and `app-submit-guide` tags | Where faults and rejections show first | https://community.openai.com/tag/widget/1076 , https://community.openai.com/tag/app-submit-guide/1164 |

## Ranked: what to change

### 1. Run it in real ChatGPT and record the result
- **Says who:** Abe Wheeler (2026-12-20): a few high-value live tests, on top of local ones. Flora Ghnassia (UX Collective, 2026-01-23): test inside ChatGPT itself, since builder environments differ from it. https://sunpeak.ai/blogs/complete-guide-testing-chatgpt-apps , https://uxdesign.cc/field-notes-from-building-a-chatgpt-app-as-a-non-technical-builder-2b2b1201b65e
- **Ours: not done.** The 15-step script is good, but its Runs table is empty (`docs/evaluation/in-chatgpt.md`, end). Project memory also says nothing has run there (testing-in-chatgpt, 17:42Z).
- **Do:** one run, with screenshots. sunpeak's `pnpm test:live` drives a signed-in ChatGPT; its author does not recommend it for CI (needs sign-in, visible browser). https://dev.to/abewheeler/live-testing-for-claude-connectors-and-chatgpt-apps-35lh
- Add these steps, each from a reported fault:
  - A sentence before the tool call, first message of a new chat: view went blank in 5 of 5 runs, 0 of 2 without the sentence (2026-12-17, no OpenAI answer). https://community.openai.com/t/1436818
  - Two searches in consecutive turns: the second view got no result (2026-07-31; OpenAI says similar behaviour was fixed). https://community.openai.com/t/1388501
  - Tick a home, then ask about "the one I ticked": `updateModelContext` answered OK but the model never saw it (2026-04-24; no fix verified by 2026-09-08). https://community.openai.com/t/1379700
  - Full screen on an iPhone browser: taps do not reach the view (2026-10-30, open). https://community.openai.com/t/1410994

### 2. Shrink what the tools cost before anyone types
- **Says who:**
  - A developer connecting an MCP server saw "All tools (including name, description, and input schema) must be less than 5000 tokens" (2026-01-05). One report, nearly a year old, no staff answer; not known whether it still applies, or whether it is per tool or in total. https://community.openai.com/t/1371022
  - casey-chow, OpenAI (2026-04-15): the submission form now shows "token-limit errors on tool metadata", so some limit exists. No number given. https://community.openai.com/t/1379047
  - Maria Paktiti, WorkOS (2026-09-18), citing Anthropic: consider deferred loading at 10 or more tools or over 10,000 tokens. https://workos.com/blog/mcp-server-token-cost
  - Wells and Osman, AWS (2026-07-09): about eight parameters or fewer per tool. https://aws.amazon.com/blogs/machine-learning/mcp-tool-design-practical-approaches-and-tradeoffs/
- **Ours: not followed (measured).** Eight tools the model sees: about 48,100 characters, 12,000 tokens, counting output schemas. Names, descriptions and inputs alone: about 34,300 characters, 8,600 tokens; about 12,000 with the three view-only tools. No single tool reaches 5,000.
- **Why:** `wantsShape` (`plugin/src/homes.ts:58`) is written out in full in four model tools: `search_homes` (`server.ts:151`), `show_homes` (`:233`), `compare_homes` (`:256`), `show_areas` (`:99`). Each input schema is 5,900 to 6,900 characters. `search_homes` has 11 parameters.
- **Do:** either shorten the field notes everywhere except `search_homes`, or have `search_homes` return a short handle for the requirements that the others take. The second also stops the model retyping requirements wrongly, but the server keeps nothing between calls today, so the handle would have to hold the requirements itself. Then add a test that fails above a set size; there is none.

### 3. Settle whether `describe_places` + `query_places` passes OpenAI's rule 6.2(b)
- **Says who:** the guideline: one tool per operation; do not use "discovery, operation selection, or schema fetching with a generic executor" to reach operations not individually exposed. https://developers.openai.com/plugins/plugin-guidelines.md . A plugin approved earlier was blocked under it (2026-10-09), and another developer asked about it on 2026-12-22, unanswered. https://community.openai.com/t/1404629 , https://community.openai.com/t/1445578
- **Ours: at risk.** `server.ts:53` fetches a schema and `:65` runs any SELECT. That it breaks the rule is **my inference**: the reported case hid actions, including writes, while ours reads one fixed map.
- **The other side:** Block's engineers recommend exactly this, DuckDB with a query tool over tidy tables (2025-06-16), and SQL is 25% of PostHog's calls. https://engineering.block.xyz/blog/blocks-playbook-for-designing-mcp-servers
- **Do:** keep it for a private install, and write the reason in `docs/design.md`. Before a public submission, add a switch to leave both tools out, or replace the commonest questions with named tools (rank areas, compare areas, areas like this one). `createServer` already works without them (`server.ts:145`).

### 4. Run the prompt set through a model once and publish the table
- **Says who:** casey-chow, OpenAI (2026-06-13): write many evals and iterate. https://community.openai.com/t/1382558 . Wheeler (2026-10-23): repeat each case, pin the model, save the tool version, run on a schedule or by hand. https://sunpeak.ai/blogs/mcp-app-evals-test-tool-calling
- **Ours: built, never run.** 74 prompts, repeats, held-out split, code checks and judge (`plugin/evals/grade.ts`, `evals.yml` job `prompts`); `docs/evaluation/README.md` says no model had been run. It needs the `OPENAI_API_KEY` secret.
- **Add to `report.ts`:**
  - Per tool: precision, recall and a table of which tool was called instead of which (Bobrova, GitHub, 2025-10-30). Ours reports by kind of prompt only, so it cannot show `find_areas` losing calls to `query_places`, our likeliest mix-up.
  - Argument names that do not exist (same source).
  - Tokens per prompt. `provider.ts` passes them on; the report drops them.
  - The same prompts without the plugin: how often do our answers beat plain ChatGPT (Corey Ching, OpenAI, 2025-11-24)? https://developers.openai.com/blog/what-makes-a-great-chatgpt-app

### 5. Do not leave the view on its skeleton forever
- **Says who:** Grapes Studio team (2026-05-11): the first result may not arrive by the normal callback, so they fall back to `window.openai` data after a short delay. https://grapesjs.com/blog/studio-mcp-app-journey . The blank-view reports in item 1 point the same way.
- **Ours: partly.** If `_meta` is missing the view asks for the homes itself (`widget.ts:682`), and unanswered calls end in words after about a minute (`view.check.ts:254`). But if no result ever comes, `shown` stays "waiting" (`widget.ts:31`, `:664`) with no time limit, and nothing reads `window.openai`.
- **Do:** after a few seconds, read `window.openai.toolOutput` if it is there; later, say what happened and offer to try again. Add a "no result" case to the view tests.

### 6. Send the model less per search
- **Says who:** PostHog (2026-09-30): median answer 440 tokens, 5% over 7,800; a few heavy tools dominate. AWS: return only what a decision needs, details on request. Forum (2026-06-08, 06-17): ChatGPT cuts long tool answers to fit a "tool response budget"; no number published. https://community.openai.com/t/1383071
- **Ours: partly.** `show_homes` is lean: about 2,000 characters to the model, 17,800 to the view. `search_homes` sends whole records: 12,600 characters, about 3,150 tokens, for 11 sparse made-up homes (measured); real ones are fuller. It includes `photo_url`, `source_url`, coordinates and `listed_on`, which the model does not need to choose (`homes.ts:94`, `server.ts:187`). `get_home` exists for detail.
- **Do:** return the short line `show_homes` uses, plus `home_id` and the criteria; put the rest in `_meta`. The view also calls `search_homes` (`widget.ts:214`, `:274`) and reads homes from the answer, so it must change too.

### 7. Log answer size, recovery, and whether the view drew
- **Says who:** PostHog: track response size and retries; after an error 39% of next moves retry the same tool, and 75% of those work. Perera, Amplitude (2026-10-06): track whether a failure is followed by success within five minutes. Jordan Porter, New Relic (2026-07-20): load time, script errors and render success inside ChatGPT. https://newrelic.com/blog/dem/observability-for-chatgpt-apps-in-the-age-of-agentic-ai
- **Ours: partly.** Outcome, time, error type, client and counts are logged (`plugin/src/log.ts:50-62`). No answer size, and no word from the view: `telemetry.md` lists "whether the list showed up" as unknowable.
- **Do:** add `response_bytes` in `watch()`. Add one view-only tool call after the first draw with milliseconds to first draw, screen mode and error name, and nothing about the search. Recovery needs a way to link calls, which we chose not to keep: leave it out unless a privacy policy covers it.

### 8. Write the store pieces reviewers check
- **Says who:** OpenAI's review page lists: cannot connect, test cases fail, data not disclosed in the privacy policy, hints that do not match. https://developers.openai.com/plugins/deploy/app-review.md . Developers were also rejected over a developer name that does not match the verified one (2026-05-14). https://community.openai.com/t/1380927
- **Ours: partly.** Hints are explicit on every tool (`server.ts:31`), with `openWorldHint` true where listing sites are read, which matches OpenAI's forum answer. Missing: a privacy policy (`plugins/homes/README.md:17` says so), screenshots (`plugin.json:41`), and a written reason per hint, required since April.
- **Do:** a short privacy page from `telemetry.md`, and a reason per hint. Neither is needed for a private install.

### 9. Smaller
- Set a size limit on the view in CI. It is 1.41 MB, 378 KB gzipped (measured), mostly the map library, I assume. sunpeak's own map template is 692 KB gzipped, so ours is fine; a limit keeps it so. https://sunpeak.ai/docs/mcp-apps/performance
- Load test and a check of `/health` from outside are still "to build" in our own docs.

## Already followed

| Advice | Who, when | Where in ours |
|---|---|---|
| Separate fetching from drawing, and say when to draw | Lavi, monday.com, 2026-01-27 | `server.ts:150`, `:231` |
| Loading skeleton; treat partial input as preview only | Lavi; Zullo (World's Fair 2026) | `widget.ts:662`, `bones()` |
| Tell the model what is selected; only the last update counts | Chafik and Pidkuiko, 2026-05-07 | `tell()`, `widget.ts:154` |
| Do work with tool calls in the view, not by sending chat messages | Forum 1387574, 1388910 | `compareTicked`, `giveUp`, `searchAgain` |
| Heavy data for the view alone in `_meta` | Scarlett and Wang, 2026-01-30; Grapes | `server.ts:248` |
| Avoid relying only on `_meta` | OpenAI support, 2026-04-10, forum 1377697 | `widget.ts:682` |
| Hide view-only tools from the model | Scarlett; Perera | `visibility: ["app"]`, `server.ts` last three tools |
| No scrolling inside the card | Chafik and Pidkuiko | Three homes, then "Show more"; `widget.ts:376` |
| No `min-height: 100%`, which made phones jitter | Forum 1380483, 2026-05-08 | None on the page in `widget.html`; full height only in host full screen (`:79`) |
| One file, all assets inside, narrow CSP | Tony Lewis, MCPBundles, 2026-03-31 | `build.mjs`, `server.ts` CSP |
| Errors that say what to do next | Block; AWS | `problem()` throughout `server.ts` |
| "Use this when…", limits stated, closed lists as enums | Liberal, Arcade, 2026-02-26; Wang et al., arXiv 2602.18914 | All descriptions |
| Text that stands without the view | Larson, Arcade, 2026-05-20 | `content` on every tool; `show_homes` gives lines in `structuredContent` |
| Test themes, sizes, empty, partial and failed states | Wheeler, 2026-12-20 | `view.check.ts`, light and dark, phone and computer |
| Check with MCPJam | Thoughtworks, 2025-11-27; Grapes | `evals.yml` `conformance` |
| `ttlMs` and `cacheScope` on `resources/read`; missing ones gave "Unable to open" | Forum 1430672, 2026-12-13 | The SDK we use fills both in for the 2026-07-28 protocol |
| Speed targets: warm reads 200 to 500 ms | Wheeler, 2026-09-27 (his examples, not a standard) | 500 ms in `telemetry.md`; `test/speed.mts` |

## Advice to turn down
- **A `context` or "why are you calling" argument on every tool** (Han Lee, 2026-12-05). PostHog, which sells this, says to switch it off before directory review, because each parameter must be needed by the tool. It would also bring people's words into our logs. https://leehanchung.github.io/blogs/2026/12/05/agent-analytics-mcp-servers/ , https://posthog.com/docs/mcp-analytics/directory-review
- **Strings with examples in place of enums** (Shea, TELUS, 2025-11-05). Arcade tested the opposite and enums won.
- **Tuning for being suggested by ChatGPT.** OpenAI picks which plugins get it, and developers cannot apply (MCPJam on DevDay, 2026-09-30). https://www.mcpjam.com/blog/openai-devday-2026

## Checked for updates since mid-December
- 1393276, 1387574 and 1388910: no posts since Dec 10; all still unresolved.
- Plugin changelog: no December entry in the copy read (stored Dec 19).
- Published plugins failing on ChatGPT web with "Unknown resource" (forum 1417043): OpenAI said on Dec 17 it is investigating. Developer mode is reported to work, so a private install should not meet it. https://community.openai.com/t/1417043
- 1388460 and 1396512, Copes, sunpeak "What I wish I knew" and the "15 lessons" post were not opened again.

## Could not open or not read
- Chrome's "Evals for WebMCP" (refused by the site's robots rule).
- A search for Alpic's blog was blocked by this session's permission check, so nothing new from Alpic is here.
- `submission-errors`: no limit on tool size found; the page was read in two parts, and the summary of the second says it may be incomplete.
- arXiv 2602.18914: last 20,000 characters not read.
- Talks were read as written summaries, not watched.
- Zillow, Expedia, Booking.com: one search found no engineering write-up on their ChatGPT apps.
- The three rival repos were not opened.
