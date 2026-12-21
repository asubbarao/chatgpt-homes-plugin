# Homes plugin

This is the package ChatGPT installs. It follows the layout of the official examples in
[openai/plugins](https://github.com/openai/plugins) (`plugins/figma`, `plugins/notion`).

- `.codex-plugin/plugin.json`: the manifest. Name, descriptions, starter prompts and icons, and where the skills and the MCP server are.
- `.mcp.json`: where the plugin's MCP server is. It points at a server on this machine for now; it becomes the public address once the server is hosted. The server needs no sign-in, so there is no `oauth_resource`.
- `agents/openai.yaml`: how the plugin is named and introduced.
- `skills/find-homes/`: the skill that tells ChatGPT how to use the tools well.
- `assets/`: icons.

The server itself, with its tools and the list and compare views, is in [`../../plugin`](../../plugin).

Not here yet, and why:

- `.app.json`: it holds the id ChatGPT gives the app when it is registered. There is no id until that is done.
- Privacy policy and terms links in the manifest: none exist yet, so none are claimed.
