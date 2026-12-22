# Connect and test your plugin

- URL: https://developers.openai.com/plugins/deploy/connect-chatgpt
- Fetched: 2026-12-21 via WebFetch (stored copy retrieved 2026-12-20 07:29 UTC). WebFetch returns a model-made extraction, not raw text; quotes are short and as relayed.

## Intro
- Test each capability (MCP server) first, then the complete installed plugin. Skills-only plugins can skip the MCP section.
- Keep evaluation prompts and results so behaviour can be compared across releases.

## Test an MCP server (optional)

### Prepare the endpoint
- Public HTTPS endpoint, or reachable through **Secure MCP Tunnel**.
- Transport: streamable HTTP, typically at `/mcp`.
- Tool names, descriptions, schemas and annotations must be present.
- Authentication discovery must work for tools that need an account.
- Tunnels/forwarding services are for testing only: "These testing options do not replace the public HTTPS endpoint required for plugin submission."

### Inspect the MCP server
- MCP Inspector: `npx @modelcontextprotocol/inspector@latest` — list and call tools.
- Test representative inputs, edge cases, missing identifiers, empty results.
- Verify schema validation, auth errors, annotations, confirmation behaviour, model-readable results.

### Add the MCP server (ChatGPT)
1. ChatGPT Plugins (chatgpt.com/plugins) → plus button → **Add custom MCP server**.
2. Enter user-facing name and description.
3. **Connection**: URL including `/mcp` for public endpoints, or select **Tunnel** and choose/enter a `tunnel_id`.
4. Configure authentication; review risk warning; select **I understand and want to continue**; then **Create as a plugin**.
5. Review discovered tools and metadata.
- On failure: verify endpoint with MCP Inspector, or check tunnel's workspace association and `tunnel-client` status. Resolve transport, initialization, schema or auth errors before continuing.

### Check tool selection
- Install plugin, start a **new conversation**, type `@` in the prompt box, select the plugin.
- Evaluation set: direct requests; indirect requests; follow-ups reusing identifiers; write actions needing confirmation; unsupported requests.
- Record: selected tool, arguments, results, errors, confirmation behaviour.
- Rerun after any change to names, descriptions, schemas or annotations.
- If UI is returned, test both the component and the model-readable result.

### Test through the API Playground
- platform.openai.com/playground → **Tools → Add → MCP Server** → HTTPS endpoint → connect; inspect request/response data.

### Refresh metadata
- After changing names, descriptions, schemas, annotations, auth or UI resources: deploy/restart server → open connection in ChatGPT Plugins → **Refresh** → confirm metadata changed → new conversation → rerun tests.
- Refresh applies to directly connected custom MCP servers. Published plugins use **continuous review** for tool updates.
- Submitted plugin info or imported skill changes "still require a new version, review, and publication."
- Pre-packaging checklist: tool list matches documented capabilities; results match output schemas; auth errors are useful; positive & negative prompts behave; optional UI renders without console errors and restores state.

## Test the complete plugin
- Package with skills, manifest, MCP connection; add to a **local marketplace**, install from the Plugins Directory, new conversation with it enabled.
- Run requests from the use-case inventory; evaluation set: direct, indirect, follow-up, negative, boundary.
- Check skill adherence, resource use, required steps, result quality; record missing steps, unnecessary activations, inconsistencies.
- MCP plugins: correct tool invocation, results return to workflow, post-install auth, end-to-end workflows.
- Pre-submission: skills activate as intended; phrasing consistent; unsupported requests don't activate; bundled files resolve after install; starter prompts are completable; skills and tools work together.

Not on this page: "developer mode", ngrok, mobile testing (per extraction).

## Rules
- MUST: endpoint public HTTPS or Secure MCP Tunnel; streamable HTTP, typically `/mcp`.
- MUST: tools have names, descriptions, schemas, annotations ("must be present").
- MUST NOT rely on tunnels for submission — "do not replace the public HTTPS endpoint required for plugin submission."
- MUST resolve transport/initialization/schema/auth errors before continuing.
- SHOULD keep evaluation prompts and results across releases.
- SHOULD rerun eval set after any metadata change; Refresh after server changes and start a new conversation.
- SHOULD ensure UI renders without console errors and restores state.
- SHOULD ensure unsupported requests don't activate the plugin; starter prompts must be completable.
