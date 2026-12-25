# Homes plugin

This is the package ChatGPT installs. It follows the layout of the official examples in
[openai/plugins](https://github.com/openai/plugins) (`plugins/figma`, `plugins/notion`).

- `plugin.json` and `mcp.json`: the package in the [portable layout](https://developers.openai.com/plugins/build/plugins): what it is and where its MCP server is.
- `.codex-plugin/plugin.json` and `.mcp.json`: the same for apps that read the older layout. The listing (names, descriptions, starter prompts, icons and links) is only here: OpenAI reads it from here when `plugin.json` has none. `test/contract.test.ts` keeps the two alike.
- `agents/openai.yaml`: how the plugin is named and introduced.
- `skills/find-homes/`: the skill that tells ChatGPT how to use the tools well, with a page in `references/` it opens for special cases.
- `assets/`: icons.

[`.agents/plugins/marketplace.json`](../../.agents/plugins/marketplace.json) at the top of the repository lists this package, as in OpenAI's own.

The address in `mcp.json` and `.mcp.json` is the hosted server's; to work on one of your own, put `http://127.0.0.1:3000/mcp` there. The server needs no sign-in, so there is no `oauth_resource`.

The server itself, with its tools and the list and compare views, is in [`../../plugin`](../../plugin).

The website, privacy and terms pages in the manifest are served by the server itself (`plugin/src/pages.ts`).

There is no `.app.json`: a package with one cannot be [submitted](https://developers.openai.com/plugins/deploy/submission).
