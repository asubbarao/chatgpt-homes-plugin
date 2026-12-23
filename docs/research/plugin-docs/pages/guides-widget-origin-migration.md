# Migrate to generated widget origins

- URL: https://developers.openai.com/plugins/guides/widget-origin-migration
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-18). Model-made extraction.

## Intro
- Widget sandbox subdomain changes to one derived from SHA-256 of the MCP server URL. Deadline: update dependent config "before December 15" (2026 per changelog date 2026-11-30 — inferred year). Applies to remote MCP apps in ChatGPT; Codex Desktop uses registration-based origins.

## What is changing
- Old: from `_meta.ui.domain` / `_meta["openai/widgetDomain"]`, e.g. `https://example-com.web-sandbox.oaiusercontent.com`.
- New: `https://mcp-endpoint-<first 32 hex of SHA-256(MCP server URL)>.web-sandbox.oaiusercontent.com`; e.g. `https://example.com/mcp` → `mcp-endpoint-c3d80a4ed901ee05b21755a88273b4a4`.
- Identical URLs share a subdomain across dev/prod/registrations.
- Keep existing `ui.domain` metadata — "Do not replace it with the generated widget origin"; still drives "Open in app" and link handling.

## Does your app need changes?
- Only if it has widget UI and depends on origin: CORS allowlists; embedded pages' `frame-ancestors`; third-party referrer/domain restrictions (e.g. **maps providers**); hardcoded origins; browser storage (`localStorage`, IndexedDB) — will start empty; reload state from backend. Search for `web-sandbox.oaiusercontent.com`.

## Determine your new origin
- DevTools: attribute `data-mcp-app-origin-generated` on host wrapper (`data-mcp-app-frame="true"`); console `document.querySelectorAll("[data-mcp-app-origin-generated]")` in top-level context. Reports destination, not active origin.
- Calculate: SHA-256 of exact URL UTF-8 bytes, first 32 lowercase hex, prefix `mcp-endpoint-`. No normalization: `/mcp`, `/mcp/`, `/mcp?x=1` differ. "Do not hash only the hostname." TS sample uses `createHash`; run `node --experimental-strip-types widget-origin.mts` (Node 22.6+).

## Update embedded pages using `frame-ancestors`
- Must allow every ancestor: widget sandbox origin and `https://chatgpt.com`. Set via HTTP header (not `<meta>`). Keep old origin during transition.
- `_meta.ui.csp.frameDomains` (legacy `_meta["openai/widgetCSP"].frame_domains`) governs `frame-src` only.

## Update and verify
1. Add new origin (full `https://` origin, no path/query/trailing slash) alongside old one before Dec 15. 2. Keep old during transition. 3. Prepare for empty storage. 4. Verify CORS (`Origin`, `Access-Control-Allow-Origin|Methods|Headers`, preflight). 5. Verify embedded pages render. 6. Retire old entries; if MCP URL changes later, allow new origin before switching.

## Rules
- MUST keep `_meta.ui.domain` set to the app domain (not sandbox origin).
- MUST allow-list generated origin in CORS / maps-provider referrer restrictions / `frame-ancestors` if used.
- MUST NOT rely on widget browser storage persisting across origin changes; persist state server-side or via widget state.
- (inferred) For homes plugin: if map tiles/API keys are referrer-restricted (e.g. Mapbox/Google), add the generated origin; compute it from the exact production `/mcp` URL.
