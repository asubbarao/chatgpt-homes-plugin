# Rules for the US-homes ChatGPT plugin — Part A (consolidated)

Source: 18 assigned pages + partial /plugins/reference, read 2026-12-21 with WebFetch. Fetch tool returns summaries with short quotes, not verbatim text. Per-page notes are in `pages/`. "(inferred)" = our reading, not stated by the docs. Abbreviated page refs:
- [MCPS] https://developers.openai.com/plugins/build/mcp-server
- [UI] https://developers.openai.com/plugins/build/chatgpt-ui (**partial**: stored copy ends mid-CSP)
- [UIG] https://developers.openai.com/plugins/concepts/ui-guidelines
- [TOOLS] https://developers.openai.com/plugins/plan/tools
- [UC] https://developers.openai.com/plugins/plan/use-case
- [CMCP] https://developers.openai.com/plugins/concepts/mcp-server
- [CPLG] https://developers.openai.com/plugins/concepts/plugins
- [CSK] https://developers.openai.com/plugins/concepts/skills
- [BSK] https://developers.openai.com/plugins/build/skills
- [PKG] https://developers.openai.com/plugins/build/plugins
- [AUTH] https://developers.openai.com/plugins/build/auth (**partial**)
- [EXT] https://developers.openai.com/plugins/build/extensions
- [QS] https://developers.openai.com/plugins/quickstart
- [EVT] https://developers.openai.com/plugins/build/mcp-events
- [REF] https://developers.openai.com/plugins/reference (**partial, extra**)
- [EX] https://developers.openai.com/plugins/build/examples
- [MON] https://developers.openai.com/plugins/build/monetization

## 1. Plugin packaging & skills
1. A plugin is skills and/or an MCP server (+ optional UI). Pick the smallest shape; "MCP server with UI" fits when "visual interaction materially improves part of an MCP-backed workflow" [CPLG]. For homes: Skills + MCP server + UI (inferred).
2. Root `plugin.json` required: `$schema`, `name` (kebab-case), `version`, `description`; optional `author`, `homepage`, `repository`, `license`, `keywords` [PKG].
3. OpenAI metadata under `extensions.com.openai`: `apps` (`./.app.json`), `onboardingSkill`, `interface { displayName, shortDescription, longDescription, developerName, category, capabilities, websiteURL, privacyPolicyURL, termsOfServiceURL, defaultPrompt[], brandColor, composerIcon, logo }` [PKG]. Full field reference is on the submission page (part B).
4. Every path is relative, starts with `./`, stays inside the root [PKG].
5. `mcp.json` server entries need a transport `type` (`"streamable-http"`) and `url`; `extensions.com.openai.auth.type` is `none` | `oauth` | `mixed` [PKG]. Use `none` for an anonymous homes search (inferred).
6. Don't put a client secret in the ZIP. Fixed API keys and bearer tokens are not supported for public remote submissions [PKG].
7. Plugins with hooks can't go in the public directory. Don't ship hooks [PKG].
8. Each skill is a directory with `SKILL.md`: YAML frontmatter `name` + `description`, then the body. Optional `references/`, `scripts/`, `assets/` [BSK]. Skills are auto-discovered from root `skills/` in portable packages [PKG].
9. "The description determines when the model considers the skill." Put the user goal and triggers in the description and the procedure in the body [BSK][CSK]. Only the metadata is loaded until the skill matches (progressive disclosure) [CSK].
10. "Prefer one focused skill over a large collection of loosely related instructions." Spell out inputs, steps, output, "facts the model must not infer", and when to ask, stop or decline [BSK].
11. Explicit user instructions must win over skill guidelines (GPT-6 Astra guidance) [BSK].
12. Declare an MCP dependency in `agents/openai.yaml` → `dependencies.tools[] { type: "mcp", value, description, transport: "streamable_http", url }` [BSK]. Note: `streamable_http` here vs `streamable-http` in `mcp.json` (flag: different spelling on two pages).
13. Test skills on 5 kinds of request: direct, indirect, incomplete (should ask a follow-up), should-not-trigger, and edge cases with no inventing [BSK].
14. Optional `onboardingSkill` runs after install [PKG].

## 2. MCP server & tools
### Transport / server
15. Use the official TS SDK `@modelcontextprotocol/sdk` (+ `zod`) with `McpServer` and a stable `name`/`version` [MCPS].
16. Production needs a stable public HTTPS endpoint with streamable HTTP, URL "typically ending in `/mcp`". Tunnels and local endpoints don't qualify for submission [MCPS][CMCP].
17. Locally, bind 127.0.0.1:3000, keep the host/origin allowlist (`localhost:*`, `127.0.0.1:*`; Inspector origin `http://localhost:6274`) and DNS-rebinding protection on [MCPS][UI].
18. Optional server `instructions`: "Keep the most important details in the first 512 characters." "Do not repeat every tool description or try to change the model's personality." [MCPS]
### Tool design / naming / descriptions
19. "Each tool should help complete a recognizable user goal." Use one tool per distinct action and prefer focused tools over multi-mode ones [MCPS][TOOLS].
20. "Do not mirror an internal API." Keep reads separate from writes [TOOLS].
21. Each tool needs an action-oriented `name` and `title`, a description of when to use it, an explicit input schema, an output schema, accurate annotations and a handler that authorizes [MCPS]. A contract also documents authorization, side effects and failure behavior [TOOLS].
22. Descriptions state the user intent, when to use the tool, how it differs from similar tools, and its limits. Don't repeat the name or use internal jargon. Descriptions must not overlap [TOOLS].
23. "Use explicit inputs." Don't make the model guess IDs or scope [TOOLS].
24. Tune metadata when the model picks the wrong tool. Test invalid inputs and prompts that shouldn't trigger the tool [QS][MCPS §9].
### Annotations (MCP `ToolAnnotations`)
25. `readOnlyHint: true` only if the tool cannot change state. `destructiveHint` marks irreversible effects. `openWorldHint: true` for the public internet or open-ended entities, "including read-only web search". A bounded private workspace is not open-world [TOOLS][MCPS]. For a homes search over our own DuckDB dataset: `readOnlyHint: true`, `destructiveHint: false`. `openWorldHint` is a judgment call: false if the data is a bounded dataset we host, true if a tool fetches live from the web (inferred).
26. Annotations "do not replace authorization, validation, or confirmation" [MCPS][TOOLS].
### Results: structuredContent vs content vs _meta
27. `structuredContent` holds concise data that the model reads verbatim (and the widget too). `content` holds text for the answer. `_meta` is client-only and "hidden from the model, not as a substitute for authorization" [MCPS][REF].
28. Declare an `outputSchema` for every tool that returns `structuredContent` [REF][MCPS].
29. "Use stable identifiers in structured results so later tools can refer to the same records." (listing IDs) [MCPS][TOOLS].
30. "Do not put secrets, access tokens, or unnecessary personal data in tool results." [MCPS][TOOLS]
31. "Tool results should work without custom UI." Keep tools useful without the component [CMCP][UI][CPLG].
32. `_meta["openai/toolInvocation/invoking"]` / `invoked` status strings: ≤64 chars [REF][UI].
33. Company-knowledge compatibility (optional): standard `search`/`fetch` schemas, absolute user-openable URLs for citations, internal IDs in `id` [MCPS]. (inferred) Naming our tools `search`/`fetch` could unlock this, but it constrains their schemas, so decide deliberately.
34. Keep tool names and schemas backward compatible: add fields, don't break them [MCPS].
35. Elicitation is for missing info only, never for secrets [MCPS]. Extended forms (`requestedSchema`, `oneOf` with `x-openai-thumbnail`) need MRTR [EXT].
36. Security: treat all tool input as untrusted. Validate and authorize server-side. Rate-limit expensive actions. Keep tokens out of logs, set timeouts and remove debug output [MCPS].

## 3. UI widget (MCP Apps first)
### Registration
37. Start with the MCP Apps standard: tool `_meta.ui.resourceUri` → resource `ui://…` with MIME `text/html;profile=mcp-app` (or `RESOURCE_MIME_TYPE` from `@modelcontextprotocol/ext-apps/server`, via `registerAppResource`) [UI].
38. Separate data tools from render tools. Only the render tool carries `_meta.ui.resourceUri`. Flow: data tool → `structuredContent` → render tool → renders once. Its description names the dependency ("call X first") [UI]. The doc's own example names are `search` + `render_listings_widget` [UI].
39. The resource URI is a cache key. Version it (e.g. `ui://homes/v1.html`) and on breaking changes "publish a new URI and update every tool that references it." [UI][MCPS]
40. `_meta.ui.visibility` (default `["model","app"]`) controls whether the model, the UI or both can see a tool. Prefer it over `openai/widgetAccessible` / `openai/visibility` [REF]. (inferred) Use `["app"]` for UI-only helper tools.
### Bridge APIs
41. Use the `ui/*` JSON-RPC bridge over `postMessage`: `ui/initialize`, `ui/notifications/tool-input`, `ui/notifications/tool-result`, `tools/call`, `ui/message`, `ui/update-model-context`. The TS helper is `App` from `@modelcontextprotocol/ext-apps` (`ontoolinput`, `ontoolresult`, `callServerTool`) [UI].
42. Use `window.openai` only for capabilities the standard lacks. Feature-detect, provide a fallback, and don't branch on host name. "New UI should use the shared names" instead of the aliases `toolInput` / `toolOutput` / `callTool` / `sendFollowUpMessage` / `openai/outputTemplate` [UI].
43. ChatGPT-only extras: `requestDisplayMode({mode})`, `requestModal`, `requestClose`, `notifyIntrinsicHeight`, `openExternal({href})`, `widgetState` / `setWidgetState`, file APIs; context `theme`, `displayMode`, `maxHeight`, `safeArea`, `locale` [REF][UI].
44. Validate messages (`event.source === window.parent`, `jsonrpc: "2.0"`) and "Treat `structuredContent` as untrusted input." [UI]
### Display modes / layout
45. Everything starts inline. Use the smallest presentation that works. Larger modes only "when visual interaction improves the workflow" [UI][UIG].
46. Inline card: at most 2 actions (1 primary + 1 secondary) at the bottom; no multiple drill-ins; "Cards should auto fit their content" (no nested scroll); "Don't replicate ChatGPT features in a card." [UIG]
47. Inline carousel: 3–8 similar items, each with an image (+ title), one optional CTA per item, ≤2 lines of metadata (or 3; the page contradicts itself) [UIG]. (inferred) This fits a set of home results.
48. Fullscreen suits rich tasks like maps. The composer stays overlaid: "Design your UX to work with the system composer." [UIG][UI] (inferred) Map + list browsing of homes lives here.
49. PiP is for ongoing sessions. Not relevant (inferred) [UIG].
50. The model's follow-up text should "Avoid content that is redundant with the card." [UIG]
### State
51. "Business data is the source of truth" on the server. "Do not store it only in the UI." [UI]
52. UI state (selection, draft filters) stays in the widget. Send model-relevant selections via `ui/update-model-context`, or `widgetState.modelContent` (`privateContent` is UI-only) [UI].
53. "Avoid `localStorage` for core state." Sandbox origins change with the MCP URL, so keep durable data (e.g. saved homes) on the backend [UI].
### CSP / domain
54. Declare exact CSP domains in resource `_meta.ui.csp`: `connectDomains` (APIs), `resourceDomains` (scripts, styles, images such as listing photos and map tiles), `frameDomains` (only if embedding iframes). Keep the lists narrow and avoid "broadly permissive sources" [UI][UIG]. (inferred) Map tile and photo CDNs must be listed in `resourceDomains`.
55. `_meta.ui.domain` (alias `openai/widgetDomain`) must be your app's domain. "Domain metadata is still required when submitting a plugin with UI." Don't set it to the generated `*.web-sandbox.oaiusercontent.com` origin [UI].
### Visual / a11y
56. Use system colors, the system font stack (no custom fonts), system spacing and radii. No gradients or patterns. Monochrome outlined icons. Brand accent only on primary buttons. "Do not include your logo as part of the response." [UIG] `@openai/apps-sdk-ui` is optional [UIG][UI].
57. WCAG AA contrast, alt text on all images (house photos), and layouts that survive text resizing [UIG].
58. Localization: read `document.documentElement.lang` and format numbers and prices accordingly (fallback `en-US`) [UI].
59. Build: React 19 + esbuild into a single ESM `dist/component.js`, inlined into HTML with `<div id="root">`, escaping `</script` [UI]. Pizzaz examples (List, Carousel, Map/Mapbox) are the reference patterns [UI][EX].

## 4. Auth
60. "Read-only, anonymous MCP servers are fine." Authenticate only for customer-specific data or write actions [AUTH]. (inferred) Homes search v1 = `noauth`. If we add "saved searches/favorites", that needs auth or must be session-scoped.
61. If auth is added: OAuth 2.1 per the MCP spec; `/.well-known/oauth-protected-resource`; AS metadata with `code_challenge_methods_supported` including `S256`; echo `resource`; RFC 9207 `iss`; verify `iss` / `aud` / `exp` / scopes on every request; per-tool `securitySchemes` (`noauth` / `oauth2` + `scopes`); runtime errors carrying `_meta["mcp/www_authenticate"]` to trigger linking UI [AUTH]. Exact error shape not readable (truncated).
62. Never "rely on the model to decide whether a user has access." [MCPS]
63. Managed authorization (EMA / ID-JAG) is an enterprise beta. Ignore it [build/managed-authorization].

## 5. UX / conversation design
64. Start from user expectations, including direct requests ("find homes in Austin under $500k with 3 beds") and indirect ones ("somewhere walkable near good schools for a family") [UC] (examples inferred).
65. Keep a use-case inventory (goal, example requests, expected result, required context, capability, safety boundary, support decision) and reuse it as the test plan [UC].
66. "Do not limit the brainstorm to workflows that fit your current API." [UC]
67. Don't "imply broad capability while supporting only a narrow slice." Explain what can't be done and offer a next step. Record exclusions with reasons, e.g. no live MLS data, no mortgage advice, no fair-housing-sensitive filtering (examples inferred) [UC].
68. Results can be "misleading without information the plugin can't access", which is a valid exclusion reason. (inferred) Be explicit about data source and freshness.
69. Write actions need "appropriate authorization and confirmation" [UC][MCPS].
70. Keep the widget and the model text complementary (no redundancy). The widget's actions should start a conversation turn or a tool call [UIG].
71. Prefer a focused search tool + detail tool (+ render tool) over one mega-tool. Return stable listing IDs so "tell me more about the second one" and "compare these two" work across turns [MCPS][TOOLS] (application inferred).

## 6. Review / submission (part A coverage only; details are in part B pages)
72. Public submission needs a stable public HTTPS endpoint. Tunnels and local URLs are rejected [MCPS].
73. Domain metadata is required for plugins with UI [UI].
74. No hooks, no fixed API keys and no client secrets in public plugins [PKG].
75. Test in ChatGPT: Plugins → Add custom MCP server → Create as a plugin → install → **Work** tab → `@plugin` [QS].
76. Use MCP Inspector (`npx @modelcontextprotocol/inspector`, Streamable HTTP, `http://localhost:3000/mcp`): check init, instructions, tool list, valid and invalid calls, annotations [MCPS].
77. Have logs and metrics for failed init and tool calls [MCPS].

## Contradictions / inconsistencies found
- **Carousel metadata lines:** "Avoid showing more than two lines of text" vs "three lines max", both on [UIG].
- **`ui.domain` format:** the TS sample uses `domain: "https://example.com"`, but a Python sample comment says "Use only the hostname, without https://, a path, or a wildcard" [UI]. Part B's `pages/reference.md` lists `_meta.ui.domain` as "(origin)", which supports the TS form `https://…`. It also lists `_meta["openai/widgetDescription"]` and the legacy `openai/widgetCSP` with snake_case keys, including `redirect_domains` for trusted `openExternal` targets. That one has no `ui.csp` equivalent listed, so cross-check it.
- **Transport spelling:** `streamable_http` in `agents/openai.yaml` [BSK] vs `streamable-http` in `mcp.json` [PKG]. Probably different schemas, each correct in its own file (inferred).
- **Manifest location:** [BSK] shows a manifest with `skills: "./skills/"` and `apps: "./.app.json"` at top level, while [PKG] puts `apps` under `extensions.com.openai` for portable `plugin.json` and auto-discovers `skills/`. The top-level form matches the `.codex-plugin/plugin.json` compatibility layout.
- **`openWorldHint`:** [MCPS] says it is true even for read-only web search. [TOOLS] says a bounded externally hosted workspace isn't open-world. These agree, but the call for our case is ours to make.
- **`registerAppTool`:** not seen in readable text. The TS samples use `server.registerTool` + `registerAppResource`/`registerResource`. `@modelcontextprotocol/ext-apps/server` probably also exports `registerAppTool` (unverified).

## Differences from older "Apps SDK" naming
- Product is now **plugins** (for ChatGPT and Codex) with skills + MCP server + optional UI. The old "Apps SDK / ChatGPT apps" name survives only in `@openai/apps-sdk-ui`, the `openai-apps-sdk-examples` repo, Java class names `AppsSdk*`, and test IDs `plugin_asdk_app…` [UIG][EX][MCPS][PKG].
- MIME type: the MCP Apps `text/html;profile=mcp-app` is now the standard. The old `text/html+skybridge` **does not appear** in any page read.
- Tool→UI link: `_meta.ui.resourceUri` is the standard; `_meta["openai/outputTemplate"]` is now a "compatibility alias" [UI][REF].
- Widget I/O: `ui/*` bridge is preferred over `window.openai.toolInput/toolOutput/callTool/sendFollowUpMessage` (aliases kept for existing integrations) [UI].
- Visibility: `_meta.ui.visibility` supersedes `openai/widgetAccessible` and `openai/visibility` [REF].
- CSP / domain: `_meta.ui.csp.{connectDomains,resourceDomains,frameDomains}` and `_meta.ui.domain`. `openai/widgetDomain` is the alias. `openai/widgetCSP` was not seen in readable text [UI].
- Widget origin moved to a per-MCP-URL hashed sandbox origin `mcp-endpoint-<hash>.web-sandbox.oaiusercontent.com` (a migration guide exists: /plugins/guides/widget-origin-migration, part B) [UI].
- Testing is now in ChatGPT **Work** mode via Plugins → custom MCP server → "Create as a plugin". The quickstart mentions no "developer mode" connector flow [QS].

## Gaps for part B / follow-up
- Rest of [UI] after the CSP section (stored copy truncated at 120k chars). Check whether `baseUriDomains` exists.
- Full [REF], especially the component resource `_meta` fields (`ui.csp`, `ui.domain`, `prefersBorder`, `openai/widgetDescription`).
- Exact `mcp/www_authenticate` error shape [AUTH].
- Submission manifest field reference, plugin guidelines, app review, optimize-metadata, security-privacy (all part B).
