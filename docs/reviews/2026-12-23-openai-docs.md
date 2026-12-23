# The plugin against OpenAI's plugin documentation

2026-12-23, `main` at `73c60c3`. Read side by side: the server and its twelve tools, the view, the skill and the package, with OpenAI's pages on [the server](https://developers.openai.com/plugins/build/mcp-server), [the view](https://developers.openai.com/plugins/build/chatgpt-ui), [its look](https://developers.openai.com/plugins/concepts/ui-guidelines), [skills](https://developers.openai.com/plugins/build/skills), [packaging](https://developers.openai.com/plugins/build/plugins), [the guidelines](https://developers.openai.com/plugins/plugin-guidelines) and [submission](https://developers.openai.com/plugins/deploy/submission) with [its errors](https://developers.openai.com/plugins/deploy/submission-errors). The pages were read through a tool that sums them up from copies of December 6 to 22, not word for word.

**Verdict: sound as a plugin a person adds by its address. Not fit for the public store as it is, for a reason known before: it reads listing sites without their permission.**

## Found and put right

1. **Photos of Xome's auction homes could not load.** ChatGPT shows pictures only from sites the page names, and those photos are at `xomeauction.propertiescdn.com`, which was missing (`plugin/src/server.ts`, `PHOTO_DOMAINS`). Shown by the auction page the tests use, not seen in ChatGPT. A test now holds every photo address on those pages against the list.
2. **The rule never to call an unknown thing met came too late.** ChatGPT weighs the first 512 characters of the instructions most, and they broke off in the middle of the list of money questions. The order of the tools, that rule and "search again with all of it" are now inside them, and a test keeps them there.
3. **The skill's icons pointed at files that are not there,** and it did not name the server it needs. Both are in its `agents/openai.yaml` now.
4. **The skill was one long page.** What is only for some people (loans, letting, two commutes, auctions) is in `references/who-is-asking.md`, opened when needed. The skill is a quarter shorter.
5. **The package had only the older layout.** `plugin.json` and `mcp.json` in the portable one stand beside it, and a test keeps the two alike. The listing has the support link a submission asks for. The package's README promised an `.app.json`, with which a package cannot be submitted.
6. **Areas offered homes to rent before homes for sale.** Turned round.
7. **The card in the chat offered homes not for sale twice,** in the switch at its top and in a block at its end. The block is now only in the large view, where the list is long.
8. **The privacy page** says how long a listing is used, and that ChatGPT may keep what is open in the view.

## Checked and sound

- All twelve tools declare the three hints, and each hint matches what its code does, followed to the last request. Tools that draw are apart from tools that search; the three for the view alone are marked so.
- What the model needs is in `structuredContent`; whole homes go to the view only. Every tool's answer can be used without the view.
- The page has an address made from its content, is one file, loads no font, and names its sites one by one.
- No ads, prices or logo in the view. It never asks where the person is.

## Left as it is, on purpose

- **More controls on the card than OpenAI advises.** Its guide asks for two actions at most and no tabs on a card in the chat. Ours has the switch for sale, for rent and not for sale, the order, the filters and "New search". They were asked for, and work in ChatGPT. The guide would put them in the large view only.
- **`query_places` takes SQL.** The guidelines bar a general tool that reaches operations nobody reviewed. This one can only read published tables, and says so, but a reviewer may still ask.

## Only for the public store

A licensed source of listings in place of the sites, first of all. Then: a file at `/.well-known/openai-apps-challenge` to prove the address is ours, five test questions that should work and three that should not, a recording, a reason for each hint, and a verified name. The support link leads to this repository's issues, so the repository has to be public.

## Not checked

The live server and real ChatGPT with these changes: they show after the next deploy and "Refresh tools". A real phone. The SQL, the deploy and the code in general have reviews of their own.
