# Custom MCP server in ChatGPT (extra, linked from app-review)

- URL: https://developers.openai.com/api/docs/guides/custom-mcp-server
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-20). Model-made extraction.

- ChatGPT web; workspace permissions & Lockdown apply. No mention of "developer mode" or plan requirements.
- Steps: chatgpt.com/plugins → plus → **Add custom MCP server** → name/description → **Connection**: **Server URL** or **Tunnel** (Secure MCP Tunnel) → auth → **I understand and want to continue** → **Create as a plugin** → install before use.
- Protocols: SSE and streaming HTTP.
- Auth options: **OAuth**, **No authentication**, **OAuth or no authentication** (mixed: initialize & list-tools unauthenticated; per-tool by security schemes). OAuth: static creds, CIMD (`none` / `private_key_jwt`), or DCR.
- Admins: Admin console → **Plugins** → **Add** → **Create MCP plugin**; **Use dynamic tools** default on.
- Refresh app to pull new tools, descriptions, server instructions; toggle tools.
- Use: type `@` and select the plugin.
- Server instructions: "the first 512 characters should be self-contained."
- Read tools return current data only; live updates → MCP Events.
- Confirmation: write actions require confirmation by default; read-only detection uses `readOnlyHint`; tools without it treated as write actions. Approvals can be remembered per conversation.
- "Elevated risk"; "Only connect to MCP servers you trust." Custom servers don't need `search`/`fetch` tools.

## Rules
- MUST set `readOnlyHint: true` on search tools or every call prompts for confirmation.
- SHOULD keep the first 512 chars of server `instructions` self-contained.
