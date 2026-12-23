# Troubleshooting

- URL: https://developers.openai.com/plugins/deploy/troubleshooting
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-19). Model-made extraction.

## How to triage issues
- Isolate the failing layer: server, component, or ChatGPT client. Server/tool/discovery checks apply to ChatGPT and Codex; UI, widget state and client-auth checks describe ChatGPT.

## Server-side issues
- No tools listed: server running and reachable at `/mcp`; after port change update URL and restart MCP Inspector.
- Structured content only, no component: set `_meta.ui.resourceUri` on the tool descriptor to a registered HTML resource with `mimeType: "text/html;profile=mcp-app"`; ChatGPT also accepts alias `_meta["openai/outputTemplate"]`. Confirm resource loads without CSP errors.
- Schema mismatch: make TS/Python models match `outputSchema`; regenerate types.
- Slow responses: components feel sluggish when tool calls exceed a few hundred ms; profile and cache.

## Widget issues
- Widget fails to load: check console / Inspector logs for CSP violations or missing bundles; HTML must include compiled JS with all dependencies.
- Edits don't persist: call `window.openai.setWidgetState` after each update; restore from `window.openai.widgetState` on mount.
- Mobile layout: inspect `window.openai.displayMode` and `window.openai.maxHeight`; avoid fixed heights and hover-only actions.

## Discovery and entry-point issues
- Tool never triggers: rewrite descriptions with "Use this when…", update starter prompts, retest with golden prompt set.
- Wrong tool: add clarifying details, state disallowed scenarios; consider splitting large tools.
- Launcher ranking off: refresh directory metadata; icon and descriptions match user expectations.

## Authentication problems
- 401: include a `WWW-Authenticate` header so ChatGPT restarts OAuth; check issuer URLs and audience claims.
- Client registration: CIMD needs `client_id_metadata_document_supported: true` in AS metadata and fetching ChatGPT's client metadata doc; `private_key_jwt` needs fetching ChatGPT's public JWKS; DCR needs `registration_endpoint` and ≥1 login connection enabled.
- `invalid_client` on existing connection: restore the dynamically registered client credentials rather than creating a new client.

## Deployment problems
- ngrok tunnel times out: restart tunnel, confirm local server runs; use a stable host with health checks in production.
- Streaming breaks behind proxies: load balancer/CDN must pass SSE / streaming HTTP without buffering.

## When to escalate
- Collect server logs, component console output, ChatGPT tool-call transcript, screenshots, prompts and confirmations → OpenAI partner contact.

## Rules
- MUST link UI via `_meta.ui.resourceUri` → resource with `text/html;profile=mcp-app` (alias `openai/outputTemplate`).
- MUST keep returned data matching `outputSchema`.
- SHOULD keep tool latency under "a few hundred ms"; cache.
- SHOULD call `setWidgetState` after each update and restore `widgetState` on mount.
- SHOULD avoid fixed heights and hover-only actions (mobile).
- SHOULD write descriptions "Use this when…" and state disallowed scenarios.
- MUST return `WWW-Authenticate` on 401 (OAuth servers).
- MUST NOT buffer streaming responses at proxy/CDN.
