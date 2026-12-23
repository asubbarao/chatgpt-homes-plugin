# Reference (Plugins)

- URL: https://developers.openai.com/plugins/reference
- Fetched: 2026-12-21 via WebFetch (page ~120k chars; read at offset 0, a TS-focused pass, and offset 100000; stored copy 2026-12-20). Model-made extraction. Client-supplied request `_meta` keys (`openai/locale`, `openai/userLocation`, `openai/subject`) were NOT found on this page — likely on /plugins/build/mcp-server (part A) (inferred).

## Preamble
- New MCP apps should follow the **MCP Apps UI** and **OpenAI MCP extensions** specs; `window.openai` is a legacy compatibility layer for ChatGPT-specific capabilities.
- Approval-gated tools: `toolInput` may be `null` at first; host later sends `ui/notifications/tool-input`.

## `window.openai` component bridge
- State/data: `toolInput`; `toolOutput` (= `structuredContent`, model reads verbatim); `toolResponseMetadata` (`status`, `call_tool_result`, `mcp_tool_result`, incl. hidden `_meta`); `widgetState`; `setWidgetState(state)` (synchronous; call after each meaningful interaction).
- Runtime: `callTool(name, args)`; `sendFollowUpMessage({ prompt, scrollToBottom })`; `uploadFile(file, { library?: boolean })` → `fileId`; `selectFiles()` → `{ fileId, fileName, mimeType }[]` (feature-detect); `getFileDownloadUrl({ fileId })` → `{ downloadUrl }`; `requestDisplayMode({ mode })` (`inline`, `pip`/picture-in-picture, `fullscreen`; PiP may become fullscreen on mobile); `requestModal({ params, template })` (template must be registered by same server); `requestClose()`; `notifyIntrinsicHeight(...)`; `openExternal({ href, redirectUrl })`; `setOpenInAppUrl({ href })`.
- Context: `theme`, `displayMode`, `maxHeight`, `safeArea`, `view`, `userAgent`, `locale`.
- `useOpenAiGlobal` helper: type `WebplusGlobals`; listens for `openai:set_globals` CustomEvent (`detail.globals[key]`).
- Host-backed navigation: iframe history mirrored into ChatGPT nav (React Router `BrowserRouter` etc. works).

## File inputs
- Tool `_meta["openai/fileParams"]` (string[]) lists top-level file fields; file object properties `download_url` (req), `file_id` (req), `mime_type`, `file_name` — all four declared in `properties`; scan rejects schemas that omit one or require extras.

## Tool descriptor parameters
- Base fields per MCP tool spec; declare `outputSchema` for tools returning `structuredContent`.
- `_meta` on tool descriptor:
  - `securitySchemes` (array) — back-compat mirror.
  - `ui.resourceUri` (URI) — preferred UI link.
  - `ui.visibility` (string[], default `["model","app"]`).
  - `openai/outputTemplate` — alias of `ui.resourceUri`.
  - `openai/profile` (bool) — profile tool.
  - `openai/widgetAccessible` (bool, default false) — compatibility; prefer `ui.visibility` + `tools/call`.
  - `openai/visibility` (`public`|`private`) — compatibility; prefer `ui.visibility`.
  - `openai/toolInvocation/invoking`, `openai/toolInvocation/invoked` (≤64 chars each).
  - `openai/fileParams`.

## TypeScript example
- `import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"`; `import { registerAppTool } from "@modelcontextprotocol/ext-apps/server"`; `zod`.
- `registerAppTool(server, "search", { title, description, inputSchema: { q: z.string() }, outputSchema: { results: [...] }, _meta: { securitySchemes: [{type:"noauth"},{type:"oauth2",scopes:["search.read"]}], ui: { resourceUri: "ui://widget/story.html" }, "openai/toolInvocation/invoking": "Searching…", "openai/toolInvocation/invoked": "Results ready" } }, handler)`.
- Result: `{ structuredContent: { results }, content: [{ type: "text", text: "Found N results." }] }`.
- Resource (other languages): `name: "widget"`, `uri: "ui://widget/story.html"`, `mimeType: "text/html;profile=mcp-app"`.
- A read-only `list_saved_recipes` example appears later.

## Annotations
- `readOnlyHint` (bool, required), `destructiveHint` (bool, required), `openWorldHint` (bool, required), `idempotentHint` (bool, optional). Hints frame the call; servers must still enforce authorization.

## Component resource `_meta`
- `_meta.ui.prefersBorder` (bool).
- `_meta.ui.csp`: `connectDomains` (fetch/XHR), `resourceDomains` (static assets), `frameDomains?` (iframes; blocked by default; justification needed). No `redirect_domains`.
- `_meta.ui.domain` (origin) — app domain for Open in app/links; **required when submitting a plugin with UI**; does not select sandbox subdomain.
- `_meta["openai/ui"].availableDisplayModes` (`inline`, `fullscreen`, `pip`).
- `_meta["openai/widgetDescription"]` — summary to the model when component loads.
- Legacy: `openai/widgetPrefersBorder`, `openai/widgetDomain`, `openai/widgetCSP` {`connect_domains`, `resource_domains`, `frame_domains?`, `redirect_domains?` (needed for trusted `openExternal` targets)}.
- Generated sandbox origin exposed as `data-mcp-app-origin-generated`.

## Tool results
- `structuredContent` (model + component; must match `outputSchema`), `content` (model + component), `_meta` (component only, hidden from model). Only `structuredContent` and `content` in transcript.
- Host `_meta["openai/widgetSessionId"]` — stable ID per mounted widget.

## Rules
- SHOULD build to MCP Apps spec (`ui/*`), using `window.openai` only for ChatGPT-specific extras.
- MUST set `ui.resourceUri` + resource mime `text/html;profile=mcp-app`.
- MUST set `_meta.ui.domain` when submitting with UI.
- MUST declare CSP `connectDomains`/`resourceDomains` (e.g. map tiles) (inferred application).
- MUST have `structuredContent` match `outputSchema`.
- MUST set the three required annotations.
- SHOULD put widget-only data (e.g. full listing photos) in result `_meta` to keep it out of the model context (inferred application).
- Invocation status strings ≤64 chars.
