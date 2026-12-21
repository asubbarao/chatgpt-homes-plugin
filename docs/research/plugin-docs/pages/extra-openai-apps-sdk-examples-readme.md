# openai/openai-apps-sdk-examples README (extra)

- URL: https://github.com/openai/openai-apps-sdk-examples
- Fetched: 2026-12-21 via WebFetch (stored copy, date unknown). Model-made extraction. README still uses "Apps SDK" naming (older).

## Overview
- Gallery of widget examples + example MCP servers. MIT.
- Concepts: list tools (JSON Schema, annotations like `readOnlyHint`), handle `call_tool` returning structured content, return widget resources; transport SSE or streamable HTTP; widgets linked via `_meta.openai/outputTemplate` (older key; now alias of `_meta.ui.resourceUri`).

## Structure
- `src/` widget sources; `assets/` built bundles; `pizzaz_server_node/` (TypeScript, official TS SDK); `pizzaz_server_python/`; `solar-system_server_python/`; `build-all.mts` (Vite, hashed bundles).
- README names no map/listings/carousel example explicitly. (Not verified here: the `src/` folder may contain pizzaz map/carousel/list widgets — check the repo tree directly (inferred).)

## Setup
- Node 18+, pnpm; `pnpm install`; `pnpm run build`; `pnpm run dev`; `pnpm run serve` (http://localhost:4444, CORS).
- Node server: `cd pizzaz_server_node && pnpm start`. Python: `uvicorn pizzaz_server_python.main:app --port 8000`.

## Connecting to ChatGPT (older flow)
- "Enable developer mode, then add apps under Settings > Connectors"; `ngrok http 8000`; URL `https://<custom_endpoint>.ngrok-free.app/mcp`.
- NOTE: current docs (connect-chatgpt) say ChatGPT Plugins (chatgpt.com/plugins) → **Add custom MCP server** → **Create as a plugin**; dev-mode/Settings > Connectors wording is older.
