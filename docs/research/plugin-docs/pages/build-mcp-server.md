# Build an MCP server

- URL: https://developers.openai.com/plugins/build/mcp-server
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-20 07:29 UTC); not truncated
- Note: summarized by the fetch tool, not verbatim.

## Intro
Add an MCP server when the plugin needs live data, auth, controlled actions, or self-hosted code. Tools need not return UI. "Each tool should help complete a recognizable user goal." Build tools first, then UI.

## 1. Choose an MCP SDK
- TypeScript `@modelcontextprotocol/sdk` (`npm install @modelcontextprotocol/sdk zod`); Python `mcp` (`pip install mcp`).

## 2. Create the server
- Stable name + version. TS: `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js`, `{ name: "acme-projects", version: "1.0.0" }`.
- Python: `FastMCP("acme-projects", port=3000, stateless_http=True, json_response=True)`; `server.run(transport="streamable-http")`.
- Go/Java/C#/Ruby samples: path `/mcp`, `127.0.0.1:3000`, stateless + JSON response; host allowlist `localhost:*`, `127.0.0.1:*`; origins `http://localhost:6274`, `http://127.0.0.1:6274` (MCP Inspector); C# returns 421 for non-local hosts, 403 disallowed origins; exposes `Mcp-Session-Id`; methods `GET, POST, DELETE, OPTIONS`; headers `Content-Type, Mcp-Session-Id, Mcp-Protocol-Version`.

## 3. Add server instructions
- Optional `instructions` returned at initialization; used with tool metadata.
- "Keep the most important details in the first 512 characters."
- "Do not repeat every tool description or try to change the model's personality."
- Example: "Before updating a project, call get_project to confirm its ID and current status."

## 4. Define tools from user goals
- One tool per distinct action; prefer focused tools over multi-mode tools.
- Each tool: action-oriented name and title; description of when to use; explicit input schema; output schema for structured data; accurate annotations; handler that authorizes and performs.
- Sample `list_projects` (title "List projects"), optional `status` enum `["active","archived"]`, output `projects[]` (`id`,`name`,`status`), text "Found N projects.", annotations `readOnlyHint: true`, `openWorldHint: false`, `destructiveHint: false`. TS: `server.registerTool`, zod `inputSchema`/`outputSchema`, returns `structuredContent` + `content: [{type:"text", ...}]`. Java uses `isError(true)` on invalid status.

## 5. Return useful results without UI
- `structuredContent` (concise data), `content` (text for the answer), `_meta` (client-specific, hidden from the model).
- "Use stable identifiers in structured results so later tools can refer to the same records."
- "Do not put secrets, access tokens, or unnecessary personal data in tool results."
- `_meta` is "hidden from the model, not as a substitute for authorization."

## 6. Authenticate and authorize requests
- Enforce authorization server-side on every request; "never rely on the model to decide whether a user has access."
- Profile tool: authenticated read-only tool with `_meta["openai/profile"]: true` to distinguish connected accounts.

## 7. Tool annotations and elicitation
- `readOnlyHint` "true only when the tool cannot change state"; `destructiveHint` irreversible; `openWorldHint` public internet/open-ended entities, **including read-only web search**.
- Annotations "do not replace authorization, validation, or confirmation."
- MCP elicitation for missing info; "Do not use it to collect secrets or bypass normal authentication."

## 8. Company knowledge compatibility
- Implement standard `search` and `fetch` input schemas; mark other read-only tools `readOnlyHint: true`; return absolute user-openable URLs for citations; internal IDs in `id`. (Link: platform.openai.com/docs/mcp)

## 9. Run and test locally
- `npx @modelcontextprotocol/inspector` → **Streamable HTTP** → `http://localhost:3000/mcp`.
- Checklist: initialization; instructions + tool list; call every tool valid/invalid; verify schemas, results, errors, annotations; confirm authorization.

## 10. Deploy the endpoint
- Public submission needs a stable public HTTPS endpoint; Secure MCP Tunnel alone, temporary tunnels, local endpoints don't qualify.
- Production: streamable HTTP; stable URL "typically ending in `/mcp`"; preserve auth boundaries; logs + metrics for failed init and tool calls.
- Private servers: public HTTPS proxy; OpenAI-managed mTLS or OAuth 2.1; IP allowlist "does not replace authentication or authorization."
- 10a Infra criteria: runtime, streaming, cold starts, network, residency, secrets, observability, rollback; UI asset origins must be allowed by CSP.
- 10b: secrets in a secret manager; auth server + redirects; timeouts and rate limits; remove debug output; tokens out of logs; verify with Inspector.
- 10c Updates: keep tool names and schemas backward compatible (add, don't break); version UI resource identifiers when HTML/JS/CSS changes could break cached components.

## 11. Add MCP extensions → /plugins/build/extensions

## 12. Security reminders
Treat tool input as untrusted; validate & authorize server-side; confirmation for consequential writes; secrets out of metadata/results; log without credentials; rate-limit expensive/externally visible actions.

## Rules
- SHOULD: "Each tool should help complete a recognizable user goal."; build tools first, then UI.
- SHOULD: "Keep the most important details in the first 512 characters" of `instructions`; MUST NOT "repeat every tool description or try to change the model's personality."
- SHOULD: one tool per action; focused over multi-mode; output schema for structured data; accurate annotations.
- SHOULD: "Use stable identifiers in structured results…"
- MUST NOT: "put secrets, access tokens, or unnecessary personal data in tool results."; `_meta` is not authorization.
- MUST: "never rely on the model to decide whether a user has access."
- MUST: annotations accurate; `openWorldHint: true` even for read-only web search.
- MUST NOT: use elicitation "to collect secrets or bypass normal authentication."
- MUST (submission): stable public HTTPS, streamable HTTP, URL typically `/mcp`; tunnels/local not accepted.
- SHOULD: backward-compatible tool names/schemas; version UI resource URIs on breaking changes.
- SHOULD: rate limits, timeouts, no debug output, no tokens in logs.
