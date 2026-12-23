# Add UI to your MCP server (ChatGPT UI)

- URL: https://developers.openai.com/plugins/build/chatgpt-ui
- Fetched: 2026-12-21 via WebFetch, 4 passes (offsets 0, 80000, 100000; stored copy 2026-12-21 00:43 UTC)
- **PARTIAL**: the tool's stored page text is capped at 120,000 chars and ends mid-sentence in the CSP section ("…embedded page's `frame-"). Anything after that (rest of CSP, possibly `baseUriDomains`, later sections) was NOT read.
- Note: summarized by the fetch tool, not verbatim.

## Overview
Custom UI optional. "Keep the MCP tools useful without a component so ChatGPT and Codex can complete the workflow without UI." Components run in an iframe and talk to host over the **MCP Apps bridge** (JSON-RPC 2.0 over `postMessage`).

## Start with MCP Apps
- Declare UI with `_meta.ui.resourceUri` on the tool.
- Bridge (`ui/*`): `ui/initialize`, `ui/notifications/tool-input`, `ui/notifications/tool-result`, `tools/call`, `ui/message`, `ui/update-model-context`.
- MIME type `text/html;profile=mcp-app`; prefer `RESOURCE_MIME_TYPE` from `@modelcontextprotocol/ext-apps/server`.

## Layer on ChatGPT extensions
Use `window.openai` only for what the shared spec lacks. Feature-detect, fallback; avoid branching on host/product name.

| Purpose | MCP Apps standard | ChatGPT alias |
|---|---|---|
| Link tool to UI | `_meta.ui.resourceUri` | `_meta["openai/outputTemplate"]` |
| Tool input | `ui/initialize` + `ui/notifications/tool-input` | `window.openai.toolInput` |
| Tool results | `ui/notifications/tool-result` | `window.openai.toolOutput` |
| Call tool from UI | `tools/call` | `window.openai.callTool` |
| Follow-up message | `ui/message` | `window.openai.sendFollowUpMessage` |

Aliases remain for existing integrations; **new UI should use the shared names**. ChatGPT-only extensions: `requestCheckout`; `uploadFile`/`selectFiles`/`getFileDownloadUrl`; `requestModal`; `widgetState`/`setWidgetState`. Optional lib `@openai/apps-sdk-ui`.

## Choose a presentation
Start inline; request more space only when needed; smallest presentation that works. Inline card (focused result/small actions, no deep nav); inline carousel (scan/choose among a small set of similar options); fullscreen (rich tasks like **maps** or editing canvases; composer stays); PiP (ongoing activity).

## Separate data processing from UI rendering
- Attaching a template to every tool call can make ChatGPT re-render the iframe too often.
- Data tools fetch/compute/mutate, return results only (search tools return IDs + metadata, no template). Render tools take final data and own the template; **only the render tool includes `_meta.ui.resourceUri`**.
- Flow: data tool → `structuredContent` → render tool → renders once. Example names: `search`, `render_listings_widget`.
- Keep data tools reusable with complete `structuredContent`; render tools presentation-only; state the dependency in the render tool description ("call X first"); UI can call data tools directly for local actions (e.g. "Re-roll") without remounting.

### Decoupled TS example
- `server.registerResource("dice-widget", "ui://widget/dice.html", {}, handler)` → `contents: [{ uri, mimeType: "text/html;profile=mcp-app", text: <html>, _meta: { ui: { prefersBorder: true } } }]`.
- `roll_dice`: `registerTool` with `title`, `description` ("Roll an N-sided die and return { sides, value }."), `inputSchema` (`sides` int min 2), `outputSchema` (`sides`, `value`), `_meta` `openai/toolInvocation/invoking` "Rolling…" / `openai/toolInvocation/invoked` "Rolled."; no template; returns `structuredContent` + text `content`.
- `render_dice_widget`: description says call `roll_dice` first; input `sides`,`value`; `_meta.ui.resourceUri` = template URI; invoking "Rendering…"/invoked "Rendered.".
- Widget `dice-widget.ts`: `App` from `@modelcontextprotocol/ext-apps`, `ontoolinput`, `ontoolresult`, `callServerTool`.

## Manage state
- Business data (server, source of truth), UI state (per instance), cross-session state (your storage).
- "Business data is the source of truth." "Do not store it only in the UI." Flow: UI calls tool → server validates/updates → returns snapshot → UI renders.
- UI state (selection, open panels, draft filters) stays in UI; send model-relevant selections via `ui/update-model-context`.
- `window.openai.widgetState` / `window.openai.setWidgetState(state)` (synchronous); per instance; not source of truth.
- Structured widget state: `modelContent` (visible to model), `privateContent` (UI-only), `imageIds` (only from `uploadFile`, `selectFiles`, tool file params, or tool result file refs).
- Cross-session: server-side, authenticated, authorized, residency, rate limits, versioned objects. "Avoid `localStorage` for core state."

## Scaffold the component project
`plugin-ui/server/`, `plugin-ui/web/` → `dist/component.js`. Node 18+; `react@^19`, `react-dom@^19`, `typescript`, `esbuild`.

## Author the React component
- Mount into `root`; render from latest `ui/notifications/tool-result`.
- `useToolResult` hook: listens to `message`; checks `event.source === window.parent`, `jsonrpc === "2.0"`, method `ui/notifications/tool-result`.
- "Treat `structuredContent` as untrusted input."
- Pizzaz gallery: List, Carousel (Embla), Map (Mapbox), Album, Video.

## Widget localization
Host sets `document.documentElement.lang`; use for translations/number/date formatting. `react-intl` (`IntlProvider`, `FormattedMessage`), fallback `en-US`.

## Bundle for the iframe
`esbuild src/component.tsx --bundle --format=esm --jsx=automatic --outfile=dist/component.js`; `npm run build`.

## Embed the component in the server response
- Expose as MCP resource with `text/html;profile=mcp-app` (or `RESOURCE_MIME_TYPE`).
- TS: `registerAppResource(server, "project-board", "ui://project-board/v1.html", {}, handler)` from `@modelcontextprotocol/ext-apps/server`; content `{ uri, mimeType: RESOURCE_MIME_TYPE, text: '<div id="root"></div><script type="module">…</script>', _meta: { ui: { prefersBorder: true, domain: "https://example.com", csp: { connectDomains: ["https://api.example.com"], resourceDomains: ["https://static.example.com"] } } } }`.
- Other languages: tool `open_project_board` with `_meta: { ui: { resourceUri: "ui://project-board/v1.html" } }`; escape `</script` as `<\/script`. Python comment: domain → "Use only the hostname, without https://, a path, or a wildcard." (**conflicts with TS sample `domain: "https://example.com"`** — flagged). "Keep allowed_origins restricted to trusted browser origins"; keep DNS-rebinding protection on.
- `registerAppTool` was NOT observed in the readable text.
- Associate resource URI only with tools that should render; use `_meta.ui.resourceUri` for broad compatibility; ChatGPT also honors `_meta["openai/outputTemplate"]`.
- Resource URI is a cache key: on breaking changes "publish a new URI and update every tool that references it."

### Widget origins
- Sandbox origin `https://mcp-endpoint-<hash>.web-sandbox.oaiusercontent.com`; hash = first 32 lowercase hex of SHA-256 of exact configured MCP server URL (no normalization; path/trailing slash/query change it). Codex Desktop uses registration-based origins. Attribute `data-mcp-app-origin-generated` shows generated origin.
- "Keep `_meta.ui.domain` or its compatibility alias [`_meta["openai/widgetDomain"]`] set to your app's domain." "Do not replace it with the generated origin." "Domain metadata is still required when submitting a plugin with UI."
- "Keep durable data on your backend" (localStorage/IndexedDB don't carry across origins). Changing MCP endpoint → update origin allowlists first.

### Content security policy (CSP) — truncated
- "Declare the exact domains the component connects to or loads resources from": `connectDomains` (API requests), `resourceDomains` (scripts, styles, images, assets), `frameDomains` (only to embed specific iframe origins). These allow destinations but don't configure CORS on your API.
- [rest not readable]

## Rules
- SHOULD: keep tools useful without a component.
- SHOULD: start with MCP Apps (`_meta.ui.resourceUri`, `ui/*` bridge, `text/html;profile=mcp-app`); use `window.openai` only for gaps; new UI uses shared names; feature-detect; don't branch on host name.
- SHOULD: start inline; smallest presentation.
- SHOULD: decouple data tools from render tools; only render tool carries `_meta.ui.resourceUri`.
- MUST: "Business data is the source of truth" on server; "Do not store it only in the UI."; "Avoid `localStorage` for core state."
- SHOULD: model-relevant UI selections → `ui/update-model-context` (or `widgetState.modelContent`).
- MUST: "Treat `structuredContent` as untrusted input."; validate `event.source === window.parent`.
- MUST (submission): domain metadata required for plugins with UI; don't set it to the generated origin.
- MUST: declare exact CSP domains (`connectDomains`, `resourceDomains`, `frameDomains`).
- SHOULD: version resource URI on breaking change ("publish a new URI and update every tool that references it").
