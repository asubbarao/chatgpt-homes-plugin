---
name: review-plugin
description: Use when reviewing MCP tools, their schemas, descriptions or annotations, the ChatGPT view, its CSP or resource address, the plugin manifest or the find-homes skill, or before submitting the plugin.
---

# Review: does it work in ChatGPT, and would it pass review?

Run `cd plugin && npm run review -- plugin` and `npx vitest run test/contract.test.ts`, then read for these. The rules are in `docs/research/plugin-docs/rules-part-a.md` (A) and `rules-part-b.md` (B); cite the number. They are notes made on 2026-12-21: for a rule a finding rests on, open the page it cites and check. Report as in `review-branch`.

- **Hints match behaviour** (A25, B4.2). Follow each handler down to its fetches. A tool that can fetch from the web on any path is `openWorldHint: true`. One that changes nothing is `readOnlyHint: true`.
- **The model can choose** (A22, B2.3). Read the descriptions side by side: for a direct, an indirect and an out-of-scope request, is exactly one tool, or none, the right pick?
- **Inputs explain themselves** (B2.4). If a rule such as "a city or a ZIP code" is not in the schema, it is in the description and the handler checks it.
- **Useful without the view** (A31). The text and `structuredContent` alone answer the question.
- **Three places for data** (A27, B3.4). `structuredContent` is what the model should read, `_meta` what only the view needs. Neither holds secrets, contacts or internals.
- **The view's address** (A39). A changed page has a new `ui://` address, and every tool that draws it names that one.
- **CSP** (A54). Every host the page loads from is listed, and no other.
- **View calls.** For each `callServerTool`, compare the arguments it can send with the tool's schema, and see what the person gets when it fails.
- **One story.** Server instructions, tool descriptions and `plugins/homes/skills/find-homes/SKILL.md` say the same thing.
- **Fair housing and location** (B3.1). No search or ranking by who lives somewhere, and the person's own location is never asked for.
