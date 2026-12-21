# Vendored agent skills

Skills for building this ChatGPT app (an MCP server plus an MCP Apps widget) with Claude Code or Codex.
Except `chatgpt-plugin-specialist`, copied unmodified from upstream; each folder keeps its upstream license. Refresh by re-copying from the same paths.

| Skill | Use it for | Upstream (commit) |
|---|---|---|
| chatgpt-plugin-specialist | Start here: routes to the skills below and lists the rules ChatGPT review enforces | written for this repo; `references/` are notes from developers.openai.com/plugins (2026-12-21) |
| chatgpt-apps | Apps SDK tool design, widget resources, `window.openai` + MCP Apps bridge, CSP/domains, scaffold | openai/skills `skills/.curated/chatgpt-apps` (49f948f) |
| openai-docs | Current OpenAI docs lookups via the OpenAI Developer Docs MCP server | openai/skills `skills/.curated/openai-docs` (49f948f) |
| create-mcp-app | New MCP App (tool + UI resource) with `@modelcontextprotocol/ext-apps` | modelcontextprotocol/ext-apps `plugins/mcp-apps` (28501ce) |
| add-app-to-server | Add a UI to an existing MCP server's tools | same |
| convert-web-app | Turn a web app into an MCP App | same |
| migrate-oai-app | Move an OpenAI Apps SDK (`window.openai`) app to MCP Apps | same |
| build-mcp-server | MCP server design: tools, transports, auth, deployment | anthropics/claude-plugins-official `plugins/mcp-server-dev` (c9308d8) |
| build-mcp-app | Interactive MCP App widgets that work in Claude and ChatGPT | same |
| mcp-typescript-sdk-upgrade-to-v2 | Moving TypeScript code from `@modelcontextprotocol/sdk` v1 to v2 | modelcontextprotocol/typescript-sdk `skills/` (be37b5c) |
| mcp-typescript-sdk-skills | Serving skills over MCP with the v2 TypeScript SDK | same |
| build-mcpb | Packaging a local MCP server as an MCPB bundle | same |

`.mcp.json` at the repo root adds the OpenAI Developer Docs MCP server (`https://developers.openai.com/mcp`) that `openai-docs` and `chatgpt-apps` call.
Note: Claude Code cloud sessions for this project cannot reach developers.openai.com, so that server only works locally.
