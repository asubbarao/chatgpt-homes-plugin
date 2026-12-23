# Homes plugin

This is the package ChatGPT installs. It follows the layout of the official examples in
[openai/plugins](https://github.com/openai/plugins) (`plugins/figma`, `plugins/notion`).

- `.codex-plugin/plugin.json`: the manifest. Name, descriptions, starter prompts and icons, and where the skills and the MCP server are.
- `.mcp.json`: where the plugin's MCP server is. It is the hosted server; to work on one of your own, put `http://127.0.0.1:3000/mcp` there. The server needs no sign-in, so there is no `oauth_resource`.
- `agents/openai.yaml`: how the plugin is named and introduced.
- `skills/find-homes/`: the skill that tells ChatGPT how to use the tools well.
- `assets/`: icons.

The server itself, with its tools and the list and compare views, is in [`../../plugin`](../../plugin).

The website, privacy and terms pages in the manifest are served by the server itself (`plugin/src/pages.ts`).

Not here yet: `.app.json`. It holds the id ChatGPT gives the app when it is registered. There is no id until that is done.
