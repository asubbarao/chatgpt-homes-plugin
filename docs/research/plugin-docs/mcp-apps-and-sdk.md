# MCP Apps, ext-apps and the TypeScript SDK — notes for the US-homes ChatGPT plugin

Read on 2026-12-21. Sources were read in four ways, and each claim names its source:
- **Package contents.** The npm tarballs `@modelcontextprotocol/ext-apps` 2.2.0 and 1.7.5, `sdk` 1.32.3, `server` 2.6.0, `node` 2.1.3, `express` 2.0.3 and `@mcp-ui/server` 6.1.0. I read their `.d.ts` files and READMEs directly, along with the version and peer metadata from the npm registry. These are the strongest sources.
- **Raw files from GitHub `main`.** The ext-apps spec `specification/2026-01-26/apps.mdx` (stable) and `specification/draft/apps.mdx`, `docs/migrate_from_openai_apps.md`, `docs/patterns.md`, `docs/csp-cors.md`, `examples/quickstart/*` (also at tag `v1.7.5`), the typescript-sdk `README.md` (main = v2) and `v1.x:docs/server.md`, and the mcp-ui `README.md`.
- **Web pages.** modelcontextprotocol.io `/extensions/apps/overview` and `/build`, the apps.extensions.modelcontextprotocol.io API index, module list, app-bridge page, quickstart and migrate-to-v2, the ts.sdk.modelcontextprotocol.io/v2 pages (`serving/http`, `serving/express`, `serving/legacy-clients`, `serving/sessions-state-scaling`, `servers/tools`, `protocol-versions`, `get-started/packages`), and mcpui.dev/guide/apps-sdk. WebFetch returns summaries, so anything quoted comes from the raw `.md` copies.
- **Local tests** in scratch directories under /tmp (§3.4). I installed the packages, type-checked with `tsc`, and ran the code. Nothing in the repo was touched.

"(inferred)" marks my own reading, not something a source states.

Short source keys used below:
- [SPEC] ext-apps `specification/2026-01-26/apps.mdx` (stable). [DRAFT] `specification/draft/apps.mdx`.
- [PKG2] `@modelcontextprotocol/ext-apps@2.2.0` `.d.ts`. [PKG1] `@1.7.5`.
- [MIG-OAI] ext-apps `docs/migrate_from_openai_apps.md`. [MIG-V2] apps.extensions…/documents/migrate-to-v2.html. [PAT] ext-apps `docs/patterns.md`. [CSP] ext-apps `docs/csp-cors.md`.
- [QS2] ext-apps `examples/quickstart` on main (v2). [QS1] the same at tag `v1.7.5`.
- [OVW] modelcontextprotocol.io/extensions/apps/overview. [BUILD] …/extensions/apps/build.
- [SDK-README] typescript-sdk `README.md` (main). [SDK1-README] `sdk@1.32.3` README. [SDK1-SRV] `v1.x:docs/server.md`.
- [V2-HTTP], [V2-EXPRESS], [V2-LEGACY], [V2-SESS], [V2-TOOLS], [V2-ERAS], [V2-PKGS]: the ts.sdk…/v2 pages named above.
- [MCPUI] mcp-ui README. [MCPUI-ADP] mcpui.dev/guide/apps-sdk. [MCPUI-PKG] `@mcp-ui/server@6.1.0` tarball.
- [RA]/[RB] our rules-part-a/-b notes. [DD] design-doc.md.

---

## 1. MCP Apps in one page

**What it is.** MCP Apps is the MCP extension `io.modelcontextprotocol/ui` (SEP-1865) [SPEC]. A tool declares a UI resource in its metadata. The host fetches that resource, renders its HTML in a sandboxed iframe, and talks to it over JSON-RPC carried by `postMessage` [OVW][SPEC]. The stable spec is dated **2026-01-26** (`LATEST_PROTOCOL_VERSION = "2026-01-26"` in both PKG1 and PKG2). A draft spec adds more (see below).

**The UI resource** [SPEC "UI Resource Format"]
- Its URI **MUST** start with `ui://`. Its `mimeType` **MUST** be `text/html;profile=mcp-app` (the constant `RESOURCE_MIME_TYPE`). The content is `text` (a string) **or** `blob` (base64) and must be a valid HTML5 document.
- Resource `_meta.ui` (`McpUiResourceMeta`) can carry:
  - `csp: { connectDomains, resourceDomains, frameDomains, baseUriDomains }`
  - `permissions: { camera, microphone, geolocation, clipboardWrite }`
  - `domain`, which is host-specific: "Servers MUST consult host-specific documentation"
  - `prefersBorder`
  - draft/PKG2 only: `availableDisplayModes` and `preferredDisplayMode`
- It can be set on the `resources/list` entry or on the `resources/read` content item. The content item wins [PKG2 server/index.d.ts].
- If `ui.csp` is missing, the host must apply a restrictive default CSP: `connect-src 'none'`, `img-src 'self' data:`, inline script and style allowed. The host "MUST NOT allow undeclared domains" [SPEC].

**Linking a tool to its UI** [SPEC "Resource Discovery"]
- Set `tool._meta.ui.resourceUri = "ui://…"`. The flat `_meta["ui/resourceUri"]` is deprecated ("will be removed before GA"). `registerAppTool` writes both keys for older hosts [PKG2].
- `tool._meta.ui.visibility` takes values from `"model" | "app"` and defaults to `["model","app"]`. The host MUST leave tools without `"model"` out of the agent's tool list, and MUST reject calls from the app to tools without `"app"`.
- Draft/PKG2 adds `_meta.ui.entrypoints` (`{type:"global"}` / `{type:"thread"}`), which lets users open a view from the host's own UI [PKG2][MIG-OAI].
- Hosts may prefetch and cache the resource. Servers MAY leave UI-only resources out of `resources/list` [SPEC].

**Capability negotiation.** The host advertises `capabilities.extensions["io.modelcontextprotocol/ui"] = { mimeTypes: ["text/html;profile=mcp-app"] }` in `initialize`. Servers SHOULD check it with `getUiCapability()`, SHOULD provide a text-only fallback, and "Tools MUST return meaningful content array even when UI is available" [SPEC].

**Lifecycle** [SPEC "Lifecycle"]
1. `tools/call` runs at the same time as the host rendering the iframe. On the web, the iframe is a sandbox proxy on a different origin that loads the HTML.
2. The view sends `ui/initialize`. The host replies with `McpUiInitializeResult {protocolVersion, hostCapabilities, hostInfo, hostContext}`.
3. The view sends `ui/notifications/initialized`.
4. The host sends `ui/notifications/tool-input-partial` (0..n), then `ui/notifications/tool-input` (exactly once), then `ui/notifications/tool-result` or `ui/notifications/tool-cancelled`.
5. The interactive phase follows. Before teardown the host sends `ui/resource-teardown`.

The host MUST NOT send anything to the view before `initialized`.

**Every method name.** These are the exact strings from `spec.types.d.ts` [PKG2]. "Stable" means it appears in [SPEC]. "Draft" means it is only in [DRAFT]/PKG2.

| Direction | Method | Purpose | Status |
|---|---|---|---|
| View→Host req | `ui/initialize` | handshake; view sends `appCapabilities` (incl. `availableDisplayModes`) | stable |
| View→Host notif | `ui/notifications/initialized` | handshake done | stable |
| Host→View notif | `ui/notifications/tool-input` | full tool args `{arguments}`, sent once | stable |
| Host→View notif | `ui/notifications/tool-input-partial` | streamed partial args (best-effort JSON) | stable |
| Host→View notif | `ui/notifications/tool-result` | `CallToolResult` (`content`, `structuredContent`, `_meta`) | stable |
| Host→View notif | `ui/notifications/tool-cancelled` | `{reason}` | stable |
| Host→View notif | `ui/notifications/host-context-changed` | partial `HostContext` (theme, displayMode, …); merge it | stable |
| Host→View req | `ui/resource-teardown` | before unmount; host SHOULD wait for the reply | stable |
| View→Host notif | `ui/notifications/size-changed` | `{width,height}`; the SDK sends it automatically via ResizeObserver (`autoResize` default) | stable |
| View→Host req | `ui/open-link` | `{url}` to open in the browser | stable |
| View→Host req | `ui/message` | `{role:"user", content}` added to the chat; the host MAY ask the user for consent | stable |
| View→Host req | `ui/request-display-mode` | `{mode: "inline"\|"fullscreen"\|"pip"}` → `{mode}` actually set | stable |
| View→Host req | `ui/update-model-context` | `{content?, structuredContent?}`; overwrites the previous update and is used in future turns | stable |
| View→Host req (std MCP) | `tools/call`, `resources/read`, `notifications/message`, `ping` | proxied to the MCP server | stable |
| Sandbox↔Host | `ui/notifications/sandbox-proxy-ready`, `ui/notifications/sandbox-resource-ready` | reserved for web hosts' double iframe | stable |
| View→Host req | `ui/set-view-state` | host-persisted view state (replaces OpenAI `setWidgetState`) | draft (PKG2 only; not in PKG1) |
| View→Host req | `ui/download-file` | file download | draft |
| View→Host notif | `ui/notifications/request-teardown` | view asks to be closed | draft |

**Host context** (`hostContext` in the init result, updated by `host-context-changed`) [SPEC][PKG2]:
- `toolInfo {id, tool}`
- `theme` (`"light"|"dark"`)
- `styles {variables, css.fonts}`
- `displayMode` and `availableDisplayModes`
- `containerDimensions` (`height` or `maxHeight` × `width` or `maxWidth`)
- `locale` (BCP 47) and `timeZone`
- `userAgent`, `platform` (`web|desktop|mobile`) and `deviceCapabilities {touch, hover}`
- `safeAreaInsets`
- `viewState` (PKG2/draft)

**Host capabilities** [SPEC]: `openLinks`, `serverTools`, `serverResources`, `logging`, `sandbox {permissions, csp}`. PKG2 adds `viewState`, per [MIG-OAI].

**Display-mode rules** [SPEC]:
- The view MUST declare its modes in `appCapabilities.availableDisplayModes`.
- The view MUST check `hostContext.availableDisplayModes` before requesting a mode.
- The view MUST handle getting back a different mode from the one it asked for.

**Data channels** [SPEC "Data Passing" best practices]:
- `content` is text for the model and for text-only hosts.
- `structuredContent` is "optimized for UI rendering (not added to model context)".
- `_meta` is not meant for model context.

This conflicts with OpenAI on whether the model sees `structuredContent`; see §5.2.

---

## 2. The ext-apps API (`@modelcontextprotocol/ext-apps`)

Subpath exports are the same in 1.7.5 and 2.2.0: `.`, `./react`, `./server`, `./app-bridge`, `./schema.json`, `./app-with-deps`, `./react-with-deps` [npm metadata].

### 2.1 View side: `App` (from `@modelcontextprotocol/ext-apps`) [PKG2 app.d.ts]
- **Constructor:** `new App(appInfo: {name, version}, appCapabilities?, options?: {autoResize?=true, strict?, allowUnsafeEval?, webMcpBridge?})`.
- **Connection:** `connect(transport?)`. The default transport is `PostMessageTransport` to `window.parent`. Set the handlers **before** `connect()` "to avoid missing the initial tool result" [QS2].
- **Handlers** (setters; each maps to a notification):
  - `ontoolinput`
  - `ontoolinputpartial`
  - `ontoolresult`
  - `ontoolcancelled`
  - `onhostcontextchanged`
  - `onteardown`
  - `oncalltool` and `onlisttools`, used when the view itself exposes tools to the host
- **Events:** `addEventListener` / `removeEventListener` with `AppEventMap = toolinput | toolinputpartial | toolresult | toolcancelled | hostcontextchanged`.
- **Getters:** `getHostContext()`, `getHostCapabilities()`, `getHostVersion()`.
- **View→host calls:**
  - `callServerTool({name, arguments})` → `tools/call`
  - `readServerResource()` and `listServerResources()`
  - `sendMessage({role:"user", content:[…]})` → `ui/message`
  - `updateModelContext({content?, structuredContent?})` → `ui/update-model-context`
  - `openLink({url})` → `ui/open-link`. The alias `sendOpenLink` is the same function.
  - `requestDisplayMode({mode})` → `ui/request-display-mode`
  - `sendSizeChanged({width,height})` and `setupSizeChangedNotifications()`
  - `sendLog()` → `notifications/message`
  - `createSamplingMessage()`
  - `downloadFile()`, `requestTeardown()` and **`setViewState(state)`**. These three are PKG2 only; PKG1 lacks `setViewState` [diff of PKG1 vs PKG2 app.d.ts].
  - `registerTool()` and `sendToolListChanged()`, for app-provided tools
- **PKG2 runtime imports:** `app.js` imports `@modelcontextprotocol/client` and `@modelcontextprotocol/core` at runtime. PKG1 imports `@modelcontextprotocol/sdk/shared/protocol.js` [grep of dist]. The `app-with-deps` export is a prebundled variant (inferred from its name).

### 2.2 Server side (`@modelcontextprotocol/ext-apps/server`) [PKG2 server/index.d.ts; same names in PKG1]
- **`registerAppTool(server, name, config, cb)`** is "a convenience wrapper around `server.registerTool` that normalizes UI metadata". The `config` has `title`, `description`, `inputSchema`, `outputSchema`, `annotations` and `_meta` (required, holding `ui.resourceUri`). In PKG2, schemas are any Standard JSON Schema (zod v4 `z.object(...)`). A raw zod shape is still accepted but deprecated.
- **`registerAppResource(server, name, uri, config, readCallback)`** wraps `server.registerResource`. It "Defaults the MIME type to `RESOURCE_MIME_TYPE`". The `config._meta.ui` is a listing-level fallback.
- **`getUiCapability(clientCapabilities)`**, `EXTENSION_ID = "io.modelcontextprotocol/ui"`, `RESOURCE_MIME_TYPE = "text/html;profile=mcp-app"`, `RESOURCE_URI_META_KEY = "ui/resourceUri"` (deprecated flat key).
- PKG2's `server/index.js` has **no runtime imports**; it only imports types from `@modelcontextprotocol/server`. PKG1's imports `@modelcontextprotocol/sdk/…` [grep of dist]. This matters for §3.4.

### 2.3 AppBridge (`./app-bridge`): host-side, not for us
The doc comment describes the lifecycle as "Create: Instantiate `AppBridge` with MCP client and capabilities → `connect()` with transport → View sends initialize → `sendToolInput`/`sendToolResult` → `teardownResource` before unmounting iframe" [PKG2 app-bridge.d.ts]. The example builds a `Client` to the server plus an iframe `PostMessageTransport`.

[OVW] lists it under "If you're building an MCP client and want to support MCP Apps … Build on AppBridge". **Confirmed: AppBridge is for hosts.** ChatGPT is our host, so we don't use it. It would matter only for a local test host, and ext-apps' `examples/basic-host` already provides one [BUILD]. The module also exports helpers: `getToolUiResourceUri`, `isToolVisibilityAppOnly`/`ModelOnly`, `getToolEntrypoints`, `buildAllowAttribute`, `getPreferredDisplayMode`, `SUPPORTED_PROTOCOL_VERSIONS` [api app-bridge page].

### 2.4 React (`./react`) [PKG2 react/*.d.ts]
"This is optional — the core SDK (`App`, `PostMessageTransport`) is framework-agnostic."
- `useApp({appInfo, capabilities, onAppCreated?, autoResize?, strict?})` → `{app, isConnected, error}`
- `useHostStyles(app, initialContext?)`, which combines `useHostStyleVariables` and `useHostFonts`
- `useDocumentTheme()` → `"light"|"dark"`
- `useAutoResize(app, ref?)`, described as "rarely needed"
- `useViewState(app, initial, {debounceMs})`, which is host-persisted state (PKG2)

### 2.5 OpenAI ↔ MCP Apps mapping (from ext-apps' own migration doc [MIG-OAI])

| OpenAI (`window.openai` / `_meta["openai/…"]`) | MCP Apps equivalent |
|---|---|
| `openai/outputTemplate` | `_meta.ui.resourceUri` |
| `openai/widgetAccessible` / `openai/visibility` | `_meta.ui.visibility` |
| `openai/widgetCSP` (`connect_domains`…) | `_meta.ui.csp` (`connectDomains`…). `redirect_domains` has **no** equivalent; `baseUriDomains` is MCP-only |
| `openai/widgetDomain`, `openai/widgetPrefersBorder` | `_meta.ui.domain`, `_meta.ui.prefersBorder` |
| `openai/toolInvocation/invoking\|invoked`, `openai/widgetDescription` | **"Not yet implemented"** in MCP Apps |
| `text/html+skybridge` | `text/html;profile=mcp-app` |
| `toolInput` / `toolOutput` / `toolResponseMetadata` | `ontoolinput` (`params.arguments`) / `ontoolresult` (`params.structuredContent`, `params._meta`) |
| `callTool(name,args)` | `callServerTool({name, arguments})` |
| `sendFollowUpMessage({prompt})` | `sendMessage({role:"user", content:[{type:"text",text}]})` |
| `openExternal({href})` | `openLink({url})` |
| `requestDisplayMode({mode})` | `requestDisplayMode({mode})` ("Same API") |
| `notifyIntrinsicHeight` | `sendSizeChanged` / `autoResize` (default on) |
| `widgetState` / `setWidgetState` (`privateContent`) | `getHostContext()?.viewState` / `setViewState()` (check `getHostCapabilities()?.viewState`) |
| `setWidgetState({modelContent})` | `updateModelContext({content})` |
| `theme`, `locale`, `displayMode`, `safeArea`, `userAgent` | `getHostContext()?.theme`, `.locale`, `.displayMode`, `.safeAreaInsets`, `.userAgent` |
| `uploadFile`, `getFileDownloadUrl`, `requestModal`, `requestClose`, `setOpenInAppUrl` | **"Not yet implemented"** (OpenAI-only) |

---

## 3. TypeScript SDK

### 3.1 Versions (npm registry, 2026-12-21)

| Package | latest | released | notes |
|---|---|---|---|
| `@modelcontextprotocol/sdk` (v1, single package) | **1.32.3** | 2026-12-17 | maintenance line; implements spec ≤ 2025-11-25 |
| `@modelcontextprotocol/server` (v2) | **2.6.0** | 2026-12-17 | deps `zod ^4.2.0`, `@modelcontextprotocol/core 2.6.0` |
| `@modelcontextprotocol/client` (v2) | 2.6.0 | 2026-12-17 | |
| `@modelcontextprotocol/node` | 2.1.3 | 2026-12-17 | peer `server ^2.6.0` |
| `@modelcontextprotocol/express` | 2.0.3 | 2026-12-17 | peer `express ^4.18 \|\| ^5`, `server ^2.6.0` |
| `@modelcontextprotocol/ext-apps` | **2.2.0** (`latest`) | 2026-12-16 | peers `zod ^4.2.0`, `core ^2`, `client ^2`, `server ^2` (server optional) |
| `@modelcontextprotocol/ext-apps` 1.x | **1.7.5** (last 1.x) | 2026-07-23 | peers `@modelcontextprotocol/sdk ^1.29.0`, `zod ^3.25 \|\| ^4` |
| `@mcp-ui/server` | 6.1.0 | 2026-02-13 | deps `ext-apps ^0.3.1`, `sdk ^1.25.1` (stale) |
| `@mcp-ui/client` | 7.1.1 | 2026-05-09 | deps `ext-apps ^1.2.0`, `sdk ^1.27.1`, `zod ^3.23.8` |

ext-apps 2.0.0 was released on 2026-09-08.

### 3.2 v1 vs v2 [SDK-README][SDK1-README][V2-PKGS][V2-ERAS]
- **v2 is current.** "This is the `main` branch: v2 of the SDK (`@modelcontextprotocol/server`, `@modelcontextprotocol/client`), the stable release line, implementing the 2026-07-28 MCP spec."
- **v2 has nine packages:** `server`, `client`, the adapters `node`/`express`/`hono`/`fastify`, `core` (wire schemas), and `server-legacy` and `codemod` (migration). Import paths are only `@modelcontextprotocol/server` and `…/server/stdio`; v1 deep paths like `sdk/server/mcp.js` do not resolve [V2-PKGS].
- **v1 is the maintenance line.** "v1.x (`@modelcontextprotocol/sdk`) … continues to receive bug fixes and security updates for at least six months after the v2 release (2026-07-27)." That is, at least through about 2027-01-27. Support for the 2026-07-28 spec "is not planned for v1.x".
- **Protocol eras.** `legacy` covers revisions 2024-10-07 through 2025-11-25 and starts with `initialize`. `modern` is 2026-07-28 and uses `server/discover` with no session [V2-ERAS]. A v2 `createMcpHandler` serves **both** eras from one factory by default (`legacy: 'stateless'`) [V2-LEGACY]. I checked this locally: a `2025-06-18` `initialize` plus `tools/call` against a v2 server returned normal results (§3.4).
- **Which era ChatGPT speaks:** not stated in any source I read (inferred: probably a 2025-era client, so it gets the stateless legacy path on v2).

### 3.3 Stateless vs session mode
- **v2:** `createMcpHandler(factory)` "builds a fresh server instance from your factory for every HTTP request and holds nothing between requests, so a v2 server is stateless and scales horizontally by default" [V2-SESS]. Sessions exist only for hand-wired 2025-era `NodeStreamableHTTPServerTransport` with `sessionIdGenerator: () => randomUUID()`; leaving it `undefined` gives stateless mode [V2-SESS]. In stateless legacy mode, GET and DELETE answer 405 [V2-LEGACY]. `responseMode: 'json' | 'sse'` pins the response shape [V2-HTTP].
- **v1:** `new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })` gives stateless mode with a new `McpServer` per POST, and GET/DELETE answer 405 (`simpleStatelessStreamableHttp.ts`). Stateful mode keeps one transport per session and needs idle cleanup and a cap [SDK1-SRV].
- **For us (inferred):** go stateless. A read-only search over DuckDB keeps no per-session server state, and OpenAI's notes require business state to live on the server anyway [RA #51].

### 3.4 Version verdict on the design-doc claim (verified by install + `tsc` + run)
The claim is in [DD line 119]: "ext-apps 2.x requires the split SDK … and can't be mixed with `@modelcontextprotocol/sdk` 1.x."

What the sources say:
- ext-apps 2.x peers are `@modelcontextprotocol/{core,client,server} ^2.0.0` + `zod ^4.2.0`.
- [MIG-V2] says to uninstall `@modelcontextprotocol/sdk@^1`, and that the two SDKs "share no classes or types".
- The wire protocol is unchanged: "a 2.x View runs in a 1.x host, and a 2.x host renders 1.x Views."

Local tests, each in its own `/tmp` directory with `"type":"module"` and `strict`:

| Combo | `tsc` | runtime |
|---|---|---|
| `sdk@1.32.3` + `ext-apps@1.7.5` + `zod@4` (registerAppTool with `z.object` **and** with a raw shape) | **pass** | — |
| `server@2.6.0` + `node@2.1.3` + `express@2.0.3` + `ext-apps@2.2.0` + `zod@4`, via `createMcpHandler` | **pass** | **pass**: a 2025-06-18 `initialize` and a `tools/call` returned `structuredContent` |
| `sdk@1.32.3` + `ext-apps@2.2.0` (the mix) | **fail**: `TS7031 'q' implicitly has an 'any' type` (handler args lose inference) | **works** over InMemoryTransport: `_meta.ui.resourceUri` plus the legacy key, `outputSchema`, `structuredContent` and the mime type all came out correctly |

**Verdict: mostly confirmed, with two corrections.**
1. The mix is **unsupported, and its types break**. `npm install` succeeds without warning: it pulls in `client`/`core` v2 as peers and leaves out the optional `server` peer. As a result, `registerAppTool`'s `server` parameter and the handler args degrade to `any`, and strict mode fails. At runtime it happens to work, because PKG2's server helpers only call `server.registerTool`/`registerResource`. Don't rely on that.
2. **The real trap is that unpinned installs produce the mix.** modelcontextprotocol.io's own build guide still says `npm install @modelcontextprotocol/ext-apps @modelcontextprotocol/sdk` [BUILD], and OpenAI's samples import `@modelcontextprotocol/sdk/server/mcp.js` with `registerAppTool` from ext-apps [RA #15][RB §5]. Today that resolves to **sdk 1.32.3 + ext-apps 2.2.0**.

**Choosing between the two clean lines:**
- **A. v1 line:** `@modelcontextprotocol/sdk@^1.32` + `@modelcontextprotocol/ext-apps@~1.7.5` + `zod@^4`. This matches OpenAI's sample imports exactly. The costs: no `setViewState`/`useViewState`, `entrypoints` or `preferredDisplayMode` (draft features). ext-apps 1.x has had no release since 2026-07-23. v1 security fixes are only guaranteed to about 2027-01-27.
- **B. v2 line:** `@modelcontextprotocol/server@^2.6` + `@modelcontextprotocol/node` + `@modelcontextprotocol/express` + `@modelcontextprotocol/ext-apps@^2.2` + `zod@^4.2`. This is the current line and what ext-apps' quickstart uses [QS2]. It is wire-identical for ChatGPT and serves 2025-era clients statelessly by default. The cost: OpenAI's TS snippets need their imports rewritten (`McpServer` from `@modelcontextprotocol/server`, `z.object` schemas).
- **Recommendation (inferred): B.** Both lines are verified working. B is the supported line, has the better view-state story, and the import change is mechanical. Choose A only if copying OpenAI's samples verbatim matters more. **Either way, pin `ext-apps` to the matching major.**

### 3.5 Minimal working skeleton (v2 line). Every line is assembled from a documented sample, with the source cited per block.

`package.json` dependencies, as in [QS2] but with current versions:
```json
{ "type": "module",
  "dependencies": { "@modelcontextprotocol/server": "^2.6.0", "@modelcontextprotocol/node": "^2.1.3",
    "@modelcontextprotocol/express": "^2.0.3", "@modelcontextprotocol/ext-apps": "^2.2.0",
    "express": "^5.1.0", "zod": "^4.2.0" },
  "devDependencies": { "typescript": "^5.9.3", "vite": "^6.0.0", "vite-plugin-singlefile": "^2.3.0", "tsx": "^4.21.0" } }
```

`server.ts` combines the tool and resource registration from [QS2] `server.ts`, `outputSchema`/`structuredContent`/`annotations` from [V2-TOOLS], and the HTTP mount from [V2-EXPRESS] (`createMcpHandler` + `toNodeHandler` + `createMcpExpressApp`). This exact shape type-checked and ran locally (§3.4).
```ts
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import * as z from "zod/v4";
import fs from "node:fs/promises";

const WIDGET_URI = "ui://homes/results-v1.html";           // versioned: URI is a cache key [RA #39]

const handler = createMcpHandler(() => {                    // fresh server per request [V2-HTTP]
  const server = new McpServer({ name: "us-homes", version: "0.1.0" });

  registerAppTool(server, "search_homes", {
    title: "Search homes",
    description: "Use this when the user wants US homes matching criteria …",
    inputSchema: z.object({ area: z.string().describe("City, ZIP or neighborhood to search"),
                            max_price: z.number().int().optional() }),
    outputSchema: z.object({ homes: z.array(z.object({ id: z.string(), address: z.string(), price: z.number() })) }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    _meta: { ui: { resourceUri: WIDGET_URI } },
  }, async ({ area, max_price }) => {
    const homes = await query(area, max_price);              // DuckDB lookup (ours)
    return { content: [{ type: "text", text: `Found ${homes.length} homes in ${area}.` }],
             structuredContent: { homes } };
  });

  registerAppResource(server, "Home results", WIDGET_URI, {}, async () => ({
    contents: [{ uri: WIDGET_URI, mimeType: RESOURCE_MIME_TYPE,
      text: await fs.readFile("dist/mcp-app.html", "utf-8"),
      _meta: { ui: { csp: { resourceDomains: ["https://photos.example-cdn.com"] }, prefersBorder: true } } }],
  }));                                                        // csp/_meta shape: [PKG2 registerAppResource_withCsp]
  return server;
});

const app = createMcpExpressApp({ host: "0.0.0.0", allowedHosts: ["homes.example.com"] }); // [V2-EXPRESS]
const node = toNodeHandler(handler);
app.all("/mcp", (req, res) => void node(req, res, req.body));
app.listen(3000);
```

`src/mcp-app.ts` (the view) follows the [QS2] `src/mcp-app.ts` pattern: handlers before `connect()`. The other calls come from [PAT] and [MIG-OAI].
```ts
import { App } from "@modelcontextprotocol/ext-apps";
const app = new App({ name: "Homes", version: "0.1.0" }, { availableDisplayModes: ["inline", "fullscreen"] });
app.ontoolresult = (r) => render(r.structuredContent);         // [MIG-OAI] toolOutput → structuredContent
app.onhostcontextchanged = (ctx) => { if (ctx.theme) applyTheme(ctx.theme); };
await app.connect();
// refine without a model turn:
//   await app.callServerTool({ name: "search_homes", arguments: { area, max_price } });
// let the model see the selection:
//   await app.updateModelContext({ content: [{ type: "text", text: "User selected home H123" }] });  [PAT]
// start a turn:
//   await app.sendMessage({ role: "user", content: [{ type: "text", text: "Compare H123 and H456" }] });
// fullscreen map (check availability first, [PAT]):
//   if (app.getHostContext()?.availableDisplayModes?.includes("fullscreen")) await app.requestDisplayMode({ mode: "fullscreen" });
// listing link:
//   await app.openLink({ url });
```

The HTML is bundled to one file with `vite` + `vite-plugin-singlefile` using `INPUT=mcp-app.html vite build` [QS2][BUILD]. You can test locally with ext-apps `examples/basic-host`: `SERVERS='["http://localhost:3000/mcp"]' npm start`, then open http://localhost:8080 [BUILD].

---

## 4. mcp-ui: what it adds, and whether we need it

**What it is.** It is "an SDK implementing the MCP Apps standard", and it "pioneered" the patterns that MCP Apps standardized [MCPUI]. It has four parts:
- `@mcp-ui/server`: `createUIResource({uri, content: {type:'rawHtml'|'externalUrl'}, encoding, adapters?})`, which builds a resource object. It also has legacy `uiActionResult*` helpers [MCPUI-PKG].
- `@mcp-ui/client`: `AppRenderer` for MCP Apps hosts, and `UIResourceRenderer` for legacy hosts that embed resources in tool results. The `@mcp-ui/client` package is "the recommended SDK for MCP Apps Hosts" [MCPUI][OVW].
- Ruby and Python server SDKs.
- An **Apps SDK adapter** that "translates MCP-UI protocol to Apps SDK API calls (e.g., `window.openai`)". It produces MIME **`text/html+skybridge`**, and "you still need to manually serve the resource according to the Apps SDK spec" [MCPUI][MCPUI-ADP][MCPUI-PKG].

**Relation to ext-apps.** Its own MCP Apps example uses ext-apps' `registerAppTool`/`registerAppResource` and only swaps in `createUIResource` to build the content [MCPUI]. Its README still lists ChatGPT under "Hosts Requiring Adapters" (Apps SDK). That is stale: OpenAI now documents MCP Apps (`text/html;profile=mcp-app`, `_meta.ui.resourceUri`) as the standard in ChatGPT, and `skybridge` doesn't appear in OpenAI's current pages [RA "Differences from older naming"].

**Tradeoffs:**
- **Upside:** it is a convenience wrapper for inline HTML or external-URL resources, it offers a legacy-host fallback, and Ruby/Python parity.
- **Downside:** `@mcp-ui/server@6.1.0` hasn't been published since 2026-02-13. It depends on `@modelcontextprotocol/ext-apps ^0.3.1` and `@modelcontextprotocol/sdk ^1.25.1` [npm]. Adding it would drag a pre-1.0 ext-apps and sdk v1 into a v2 project, which is the type-mixing problem from §3.4. The adapter targets the old skybridge protocol. `AppRenderer` is host-side code, which we aren't writing.

**Recommendation: don't use mcp-ui.** We are a server plus a view, and ext-apps covers both (`registerAppTool`/`registerAppResource` + `App`). The only plausible use would be `@mcp-ui/client` `AppRenderer` in a custom local test host, but ext-apps' `basic-host` (or MCPJam/Inspector) already covers that.

---

## 5. Rules for our build, and how they compare with the OpenAI notes and the design doc

### 5.1 Rules (each cited)
1. **Pin one SDK line.** Use v2 (`server`/`node`/`express` ^2 + `ext-apps` ^2.2 + `zod` ^4.2), or v1 (`sdk` ^1.32 + `ext-apps` ~1.7.5). Never `sdk@1` + `ext-apps@2` [MIG-V2][§3.4 tests].
2. Serve **Streamable HTTP at `/mcp`**, stateless (`createMcpHandler(factory)`). Register everything inside the factory, and put pools and caches (the DuckDB connection) at module scope [V2-HTTP][RA #16].
3. If you bind `0.0.0.0`, pass `allowedHosts` to `createMcpExpressApp`. The default Host/Origin (DNS-rebinding) protection only applies to localhost binds [V2-EXPRESS].
4. **UI resource:** a `ui://` URI that is **versioned**, mime `text/html;profile=mcp-app` (`RESOURCE_MIME_TYPE`), a single-file HTML5 document [SPEC][RA #39].
5. **Link the tool to the UI** with `_meta.ui.resourceUri`, set through `registerAppTool`, which also writes the deprecated flat key [PKG2][SPEC].
6. Mark UI-only helper tools (pagination, "load more", map-bounds refresh) with `_meta.ui.visibility: ["app"]` [SPEC][PAT][RA #40].
7. **Always return meaningful `content` text, and `structuredContent` that matches `outputSchema`.** The SDK validates it at runtime. If `content` is omitted, v2 generates it from the JSON of `structuredContent` [V2-TOOLS][SPEC "MUST return meaningful content"].
8. **Annotations on every tool:** `readOnlyHint`, `destructiveHint`, `openWorldHint`. They are hints only and "never change execution" [V2-TOOLS][RB §4.2].
9. Declare **every** external origin in `_meta.ui.csp`: listing photos and map tiles go in `resourceDomains`, APIs in `connectDomains`, including localhost in development. Otherwise the host applies `connect-src 'none'` [SPEC][CSP].
10. **In the view, set `ontoolresult`/`ontoolinput` before `app.connect()`** [QS2]. The [BUILD] page sets them after `connect()`; follow QS2.
11. **Declare `availableDisplayModes` in the `App` capabilities.** Check `hostContext.availableDisplayModes` before `requestDisplayMode`, and handle getting back a different mode [SPEC][PAT].
12. **Prefer the standard `App` methods** over `window.openai`: `openLink`, `requestDisplayMode`, `sendMessage`, `updateModelContext`, `setViewState`. Use `window.openai` only, after feature-detecting it, for `requestModal`/`requestClose`/files/`setOpenInAppUrl`, which have no MCP equivalent [MIG-OAI][RA #42].
13. Use `updateModelContext` to tell the model what the user selected or filtered in the widget (e.g. YAML frontmatter + text), since each update overwrites the last. For large payloads, set context first and then call `sendMessage` with a short prompt [SPEC][PAT].
14. **View state:** use `setViewState`/`useViewState` only if `getHostCapabilities()?.viewState` is set (it is a draft feature). Otherwise keep state on the server [MIG-OAI][RA #53].
15. Keep the OpenAI-only metadata **alongside** the standard keys where it has no equivalent: `openai/toolInvocation/invoking|invoked` and `openai/widgetDescription`, which MCP Apps lists as "Not yet implemented" [MIG-OAI][RB §5] (inferred: harmless to other hosts).
16. Let `autoResize` handle height, which is the default. Avoid fixed heights and read `containerDimensions` [SPEC][RB §1.9].
17. Treat tool results and `structuredContent` as untrusted in the view. Run all validation and authorization on the server [RA #44][SPEC security].
18. Test with ext-apps `basic-host` and MCP Inspector before ChatGPT [BUILD][RA #76].

### 5.2 Confirmations and contradictions vs OpenAI notes (RA/RB) and the design doc (DD)

**Confirmed:**
- RA #37 (mime and `_meta.ui.resourceUri`): confirmed exactly [SPEC][PKG2 constants].
- RA #41 bridge method names (`ui/initialize`, `ui/notifications/tool-input`, `tool-result`, `tools/call`, `ui/message`, `ui/update-model-context`) and `App` `ontoolinput`/`ontoolresult`/`callServerTool`: all confirmed, and the full list is in §1.
- RA "Contradictions": `registerAppTool` "probably also exports (unverified)" → **confirmed**. It exists in both 1.7.5 and 2.2.0 [PKG1][PKG2].
- RA #40 / RB §5 `_meta.ui.visibility` default `["model","app"]`: confirmed [SPEC].
- RA "Gaps" asked whether `baseUriDomains` exists → **yes**, it is in `McpUiResourceCsp` (`base-uri`) [SPEC]. RB §5 legacy `redirect_domains` has **no** MCP equivalent [MIG-OAI].
- RA "Differences": `text/html+skybridge` is replaced by `text/html;profile=mcp-app`. Confirmed by ext-apps' migration table [MIG-OAI].
- DD line 119, "`ui/*` wire protocol is the same in both" (v1 vs v2): confirmed [MIG-V2].

**Corrected:**
- **RA #43 and DD line 264 overstate ChatGPT-only extras.**
  - `requestDisplayMode` is **standard** (`ui/request-display-mode`, `app.requestDisplayMode`, "Same API").
  - `openExternal` maps to standard `app.openLink`.
  - `notifyIntrinsicHeight` maps to standard `size-changed`/`autoResize`.
  - `widgetState`/`setWidgetState` map to `setViewState` (draft, PKG2 only) plus `updateModelContext`.
  - `theme`/`displayMode`/`safeArea`/`locale` come from `hostContext`; `maxHeight` comes from `containerDimensions.maxHeight`.
  - So DD's plan to call `window.openai` for fullscreen, `widgetState` and `openExternal` can use `App` instead. Only `requestModal`, `requestClose`, file APIs and `setOpenInAppUrl` remain OpenAI-only [MIG-OAI].
- **DD line 119 / Q3 (version risk):** "can't be mixed" is right in practice, but the reason is broken types, not a hard runtime failure. The bigger risk is the **unpinned install** the docs show, which silently produces the mix. DD defaults to "ext-apps 1.x + sdk 1.x". That works (verified), but **it must be pinned to `ext-apps@~1.7.5`**, because `latest` is 2.2.0. My recommendation is the v2 line (§3.4).
- **RA #15** says "Use the official TS SDK `@modelcontextprotocol/sdk`". That is now the maintenance line. The official current package is `@modelcontextprotocol/server` (v2) [SDK-README].

**Contradictions (conflicting sources):**
- **Who reads `structuredContent`.** OpenAI: it "holds concise data that the model reads verbatim (and the widget too)" [RA #27][RB §5]. MCP Apps spec best practice: `structuredContent` is "optimized for UI rendering (**not added to model context**)" [SPEC]. This is host-dependent (inferred). For ChatGPT, follow OpenAI: keep it concise and model-safe. For portability, also put a short summary in `content`.
- **`_meta.ui.domain` format.** The spec says the format is host-specific and gives examples like `www-example-com.oaiusercontent.com` / `{hash}.claudemcpcontent.com` [SPEC][CSP]. OpenAI's current docs say it must be **your app's domain**, not the sandbox origin [RA #55][RB §3.10]. For ChatGPT, follow OpenAI (inferred). The spec example reflects an older OpenAI format.

**Doc inconsistencies:**
- [BUILD] calls `app.connect()` before assigning `ontoolresult`, while [QS2] says to assign it before. [BUILD] also reuses one `McpServer` across stateless requests, while [QS2], v1 examples and [V2-HTTP] create one per request. Follow QS2/V2.
- [MIG-OAI] maps `maxHeight` → `getHostContext()?.viewport?.maxHeight`, but `McpUiHostContext` has no `viewport` field. It's `containerDimensions` [PKG2 spec.types.d.ts]. Use `containerDimensions`.

**New for the notes:**
- The v1 SDK only gets security fixes until about 2027-01-27 [SDK-README].
- ext-apps 1.x has had no release since 2026-07-23.
- MCP Apps has no equivalent for `invoking`/`invoked` status strings or `widgetDescription`; keep the `openai/*` keys for ChatGPT [MIG-OAI].
- `tool-input-partial` streaming lets the widget show criteria such as "3 bd · Austin · ≤$500k" while the search is still running [SPEC] (inferred UX use).
