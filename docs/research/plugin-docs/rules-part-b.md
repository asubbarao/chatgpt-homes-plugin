# Rules — part B (deploy, guides, guidelines, reference, changelog)

Fetched 2026-12-21 via WebFetch (model-made extractions of stored copies dated 2026-12-06 → 2026-12-20; not raw text). Per-page notes: `/mnt/project-files/research/plugin-docs/pages/`. "(inferred)" = our application to the homes plugin, not stated by the docs.

Page key: CC=deploy/connect-chatgpt · SUB=deploy/submission · ERR=deploy/submission-errors · REV=deploy/app-review · TS=deploy/troubleshooting · AN=deploy/analytics · DO=deploy/desktop-only · META=guides/optimize-metadata · SEC=guides/security-privacy · WO=guides/widget-origin-migration · CL=changelog · GL=plugin-guidelines · REF=reference · CMS=api/docs/guides/custom-mcp-server (extra) · BLOG=blog/what-makes-a-great-chatgpt-app (extra). All under https://developers.openai.com/plugins/ unless noted.

## 1. Connecting & local testing
1. Server transport: streamable HTTP, typically at `/mcp`; public HTTPS or Secure MCP Tunnel. [CC]
2. Tunnels (incl. ngrok) are for testing only — "do not replace the public HTTPS endpoint required for plugin submission." [CC, TS]
3. Inspect first: `npx @modelcontextprotocol/inspector@latest`; test normal, edge, missing-ID, empty-result inputs; verify schema validation, annotations, model-readable results. [CC]
4. Connect: chatgpt.com/plugins → **+** → **Add custom MCP server** → **Connection** (Server URL incl. `/mcp`, or **Tunnel** + `tunnel_id`) → auth (**No authentication** / **OAuth** / **OAuth or no authentication**) → **I understand and want to continue** → **Create as a plugin** → install. [CC, CMS]
5. Use it: new conversation, type `@`, select plugin. [CC, CMS]
6. After any change to tools/schemas/annotations/auth/UI: redeploy → **Refresh** on the plugin → new conversation → rerun eval set. [CC, CMS]
7. Also test via API Playground (platform.openai.com/playground → Tools → Add → MCP Server) to see raw request/response. [CC]
8. Test the full packaged plugin through a local marketplace install; verify unsupported requests don't activate it and starter prompts are completable. [CC]
9. Must work on desktop and mobile; avoid fixed heights and hover-only actions; inspect `displayMode`/`maxHeight`. [GL 1.2, TS]
10. Keep tool calls under "a few hundred ms" or the widget feels sluggish; cache. [TS]
11. Proxies/CDNs must not buffer SSE/streaming HTTP. [TS]
12. Tools without `readOnlyHint` are treated as write actions and prompt for confirmation. [CMS] → set `readOnlyHint: true` on search/detail tools (inferred).
13. Server `instructions` are read by ChatGPT at initialization; keep the first 512 chars self-contained. [CL 2026-05-26, CMS]

## 2. Metadata & discovery
1. Build a golden prompt set: direct, indirect, negative (+ follow-ups reusing IDs, unsupported). Record tool chosen, args, whether component rendered; measure precision & recall. [META, CC]
2. Tool names: domain + action; unique, human-readable, specific, ideally verbs (blog example: `search_properties`). [META, GL 6.1, BLOG]
3. Descriptions start "Use this when…", list disallowed cases, cover purpose/behaviour/limitations/side effects; no promotional or comparative language; don't encourage broad triggering. [META, TS, GL 6.1]
4. Document every parameter with examples and allowed values (enums); mark required vs optional; no "blob" params. [META, BLOG]
5. Change one metadata field at a time; prioritise precision on negative prompts. [META]
6. One operation per tool; each tool independent; no generic executor / schema fetching; never instruct the model to call another plugin. [GL 6.2]
7. Must not manipulate how the model selects other plugins. [GL 3.4]
8. Plugin name: not generic single dictionary word; don't append "MCP"/"Plugin"; no pricing/promotions/comparisons. [GL 1.3]
9. Listing limits (final submission): `displayName` ≤30, `shortDescription` ≤30, `longDescription` ≤4000, `developerName` ≤80, `capabilities` ≤20×120, `defaultPrompt` ≤3×128 unique, no `@mention`; `brandColor` ≥2:1 vs white, `brandColorDark` ≥2:1 vs `#212121`; category from fixed list (no Real Estate category — "Productivity"/"Other"? choose best fit (inferred)). [SUB, ERR]
10. Status strings `openai/toolInvocation/invoking` / `invoked` ≤64 chars. [REF]
11. `openai/widgetDescription` gives the model a summary when the component loads. [REF, CL 2026-02-02]
12. Vague intent ("Help me figure out where to live"): ≤1–2 clarifying questions then concrete results; specific intent: parse, return structured results, offer refinements. [BLOG]

## 3. Security & privacy
1. Location: "Do not request precise user location"; no GPS/addresses of the user; avoid raw location fields (city, coordinates) in input schemas; use system-shared coarse location. [GL 6.4, SEC] — **Tension (inferred):** a homes search inherently takes a target area (city/ZIP/neighborhood) as a search criterion. The rule targets the *user's own* location; a search-area parameter is task data. Document it clearly as "area to search", never "your location", and don't ask for the user's home address.
2. No full conversation history / transcripts / prior-turn arrays. [GL 6.4, SEC]
3. Minimum data; no PCI, PHI, government IDs, credentials; no tracking/profiling (timestamps, IPs, query patterns) unless disclosed and user-controlled. [GL 4.2–4.3]
4. Responses: only relevant fields; strip internal IDs, trace/request IDs, timestamps, debug payloads, PII (audit nested fields). [SEC, REV]
5. Logs: redact PII, correlation IDs, avoid raw prompts. [SEC]
6. Validate all inputs server-side; assume prompt injection; human confirmation for irreversible ops. [SEC]
7. No secrets/tokens in component props or `structuredContent`. [SEC]
8. CSP: declare `_meta.ui.csp.connectDomains` (fetch/XHR) and `resourceDomains` (assets, e.g. listing photos, map tiles (inferred)); `frameDomains` only when essential, justified at submission. Widgets can't use `alert`/`prompt`/`confirm`/`navigator.clipboard`. [SEC, REF, GL 6.5, REV]
9. Widget origin = `https://mcp-endpoint-<sha256(exact MCP URL)[:32]>.web-sandbox.oaiusercontent.com`; changes if the URL changes (even `/mcp` vs `/mcp/`). Add it to CORS allowlists and any referrer-restricted map/API keys; widget browser storage starts empty. [WO, SEC, CL 2026-11-30]
10. Keep `_meta.ui.domain` = your app domain (required for submission with UI); don't set it to the sandbox origin. [REF, WO]
11. Third-party data: obtain authorization before scraping or relaying third-party APIs, follow their terms, don't bypass rate limits; unofficial pass-through connectors are not approved. [GL 3.5] — **Risk (inferred):** scraping listing sites (Zillow/Redfin/Realtor) for a public submission would violate this; use licensed/open data sources.
12. Auth (only if we add accounts e.g. saved searches): OAuth 2.1 auth-code; CIMD preferred; DCR fallback; 401 + `WWW-Authenticate`; scopes enforced per call. Public listing search can be `auth.type: "none"` (inferred). [SEC, TS, SUB]
13. Publish and follow a privacy policy; suitable for ages 13–17. [GL 4.1, 3.2]

## 4. Review guidelines & common rejection reasons
1. Not a demo/trial: "Trial or demo plugins will not be accepted." [GL 1.2] (A take-home is fine to run in dev mode; this matters only if submitted (inferred).)
2. Annotations on every tool, explicit booleans: `readOnlyHint`, `destructiveHint`, `openWorldHint` (+ optional `idempotentHint`), each with justification; justification doesn't override. [ERR, REV, GL 6.3, REF] — **Inferred for homes:** search over a bounded licensed dataset → `readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`; if querying live public web/third-party sources → `openWorldHint: true`.
3. 5 positive + 3 negative test cases (`prompt`, `description`, `tools_triggered`, `expected_behavior`), demo video URL, release notes; cases must pass on ChatGPT **and Codex** with no UI errors and no irrelevant info/PII. [SUB, REV, ERR]
4. Demo credentials: no MFA, not expired, externally reachable (if auth). [REV, GL 1.4]
5. Four HTTPS listing URLs: `websiteURL`, `supportURL`, `privacyPolicyURL`, `termsOfServiceURL`. [SUB, ERR]
6. Domain verification: plain-text token at `/.well-known/openai-apps-challenge`. [SUB, ERR]
7. No ads, no pricing/upsell, no commerce of digital goods. [GL 5]
8. Organization verification; `api.apps.write`; not EU data residency. [REV]
9. One MCP server per plugin; one active review; changing MCP origin (scheme/host/port) requires a new plugin. [SUB, REV]
10. Published tool changes are continuously re-scanned (daily); keep server compatible with live definitions; UI at same URI may be cached up to an hour. [SUB, REV]
11. No lifecycle hooks, no `apps`/`.app.json`, no secrets/`test_credentials`/`reviewer_instructions` in ZIP. [SUB, ERR]
12. ZIP limits: ≤100 MB compressed, ≤512 MiB uncompressed, ≤5000 entries, ≤20 path segments; images square ≥48×48, ≤5 MiB, raster ≤4096 px. [ERR, SUB]

## 5. Reference API surface (exact names) [REF unless noted]
- Server (TS): `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js`; `registerAppTool` from `@modelcontextprotocol/ext-apps/server`; `zod`. (Resource registration helper name not shown in TS sample; other languages register `uri: "ui://widget/<name>.html"`, `mimeType: "text/html;profile=mcp-app"`.)
- Tool `_meta`: `ui.resourceUri` (preferred), `ui.visibility` (`["model","app"]` default), `securitySchemes`, `openai/outputTemplate` (alias), `openai/widgetAccessible` (compat), `openai/visibility` (deprecated), `openai/toolInvocation/invoking|invoked`, `openai/fileParams`, `openai/profile`.
- Resource `_meta`: `ui.csp.{connectDomains,resourceDomains,frameDomains}`, `ui.domain`, `ui.prefersBorder`, `openai/ui.availableDisplayModes` (`inline`,`fullscreen`,`pip`), `openai/widgetDescription`; legacy `openai/widgetCSP.{connect_domains,resource_domains,frame_domains,redirect_domains}`, `openai/widgetDomain`, `openai/widgetPrefersBorder`.
- Tool result: `structuredContent` (model+widget; must match `outputSchema`), `content` (model+widget), `_meta` (widget only). Host adds `_meta["openai/widgetSessionId"]`; tool calls include `_meta["openai/session"]` [CL 2026-01-15].
- Annotations: `readOnlyHint`, `destructiveHint`, `openWorldHint` (required), `idempotentHint` (optional).
- `window.openai` (legacy layer): `toolInput`, `toolOutput`, `toolResponseMetadata`, `widgetState`, `setWidgetState`, `callTool`, `sendFollowUpMessage({prompt, scrollToBottom})`, `uploadFile`, `selectFiles`, `getFileDownloadUrl`, `requestDisplayMode({mode})`, `requestModal({params, template})`, `requestClose`, `notifyIntrinsicHeight`, `openExternal({href, redirectUrl})`, `setOpenInAppUrl({href})`; globals `theme`, `displayMode`, `maxHeight`, `safeArea`, `view`, `userAgent`, `locale`; event `openai:set_globals`.
- MCP Apps bridge (seen in part B): `ui/notifications/tool-input`, `ui/notifications/host-context-changed`, `hostContext.styles.variables` [CL]. Fuller `ui/*` list is presumably in part A's build/chatgpt-ui (inferred).
- DOM: `data-mcp-app-origin-generated`, `data-mcp-app-frame="true"` [WO].
- Not found in part B: client request `_meta` such as `openai/locale`, `openai/userLocation`, `openai/subject` — check part A (build/mcp-server).

## 6. Changelog items that change older advice [CL]
- 2026-11-30: `ui.domain`/`openai/widgetDomain` no longer choose the sandbox origin; generated origin; deadline Dec 15.
- 2026-08-21: stable OAuth callback `https://chatgpt.com/connector_platform_oauth_redirect`; CIMD client ID `https://chatgpt.com/oauth/client.json`.
- 2026-07-21: `openai/visibility` deprecated → `ui.visibility`.
- 2026-06-12: users choose permission prompting level.
- 2026-05-27: approval-gated tool input arrives via `ui/notifications/tool-input` (`toolInput` may be `null`); `toolResponseMetadata` carries hidden `_meta`.
- 2026-05-26: server `instructions` used by ChatGPT.
- 2026-05-06: declare `outputSchema` for structured results.
- 2026-02-22: ChatGPT fully MCP Apps compatible → `window.openai` now "legacy compatibility layer" [REF].
- 2026-02-02: `setOpenInAppUrl`, `redirectUrl:false`, `scrollToBottom`, `openai/widgetDescription` precedence.

## 7. Contradictions, naming drift, open questions
- **Apps SDK → plugins:** examples repo README and older posts say "Apps SDK", "Enable developer mode… Settings > Connectors", ngrok, `_meta.openai/outputTemplate`. Current docs: ChatGPT Plugins page → "Add custom MCP server" → "Create as a plugin"; `_meta.ui.resourceUri` preferred; mime `text/html;profile=mcp-app`. [CC, CMS, REF vs README]
- **"Developer mode"** isn't mentioned in connect-chatgpt or custom-mcp-server pages (per extraction); treat README wording as outdated.
- **Description limit:** SUB says Codex `description` ≤4000; ERR says manifest `description` ≤1024. Unresolved.
- **Package vs final limits** differ (displayName 80 vs 30, shortDescription 240 vs 30, developerName 120 vs 80, URLs 2048 vs 1024) — final submission is stricter. [ERR]
- **`category`:** SUB says required; ERR says optional at package validation (defaults `Other`). Required at final submission.
- **`openai/widgetAccessible`:** conversion specs say "must be true" for widget-called tools; REF calls it a compatibility field and prefers `ui.visibility` + `tools/call`. Set both for safety (inferred).
- **Test on Codex too:** REV requires test cases to pass on ChatGPT and Codex — relevant only for real submission.
- **Location vs search area:** see §3.1.
- **Truncation:** ERR image-error section and SUB tail partially visible; reference client-supplied `_meta` keys not seen.
- Nav pages not in part B are covered by part A (files `pages/index.md`, `quickstart.md`, `concepts-*`, `plan-*`, `build-*` present alongside these); part A also wrote `pages/reference-partial.md` — this file uses `pages/reference.md` (full 3-pass read).
