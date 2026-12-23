# Changelog

- URL: https://developers.openai.com/plugins/changelog
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-19). Model-made extraction; newest first.

| Date | Entry |
|---|---|
| 2026-11-30 | Generated widget origins: remote MCP widgets move to origins derived from the exact MCP server URL. `_meta.ui.domain` / `_meta["openai/widgetDomain"]` no longer select the sandbox subdomain but keep them for Open in app / links. Deadline December 15. Read origin from `data-mcp-app-origin-generated`; update allowlists/embeds/third-party settings; plan for empty browser storage. |
| 2026-08-21 | Stable OAuth callback `https://chatgpt.com/connector_platform_oauth_redirect` (requires protected-resource + OAuth metadata to identify same AS and RFC 9207 issuer identification). CIMD stable client ID `https://chatgpt.com/oauth/client.json`. |
| 2026-07-21 | `_meta["openai/visibility"]` deprecated (its `private` hid a tool from the model); use `_meta.ui.visibility` (model, app, or both). |
| 2026-06-12 | App permission controls: users choose when apps ask permission (always / before changes / only before important changes); admins set workspace defaults. |
| 2026-05-28 | MCP Apps host style variables at `hostContext.styles.variables`, updated via `ui/notifications/host-context-changed`. |
| 2026-05-27 | `window.openai.toolResponseMetadata` keeps full MCP result envelope incl. hidden `_meta`; approval-gated tools receive input via `ui/notifications/tool-input` after approval (not preloaded). |
| 2026-05-26 | ChatGPT reads MCP server `instructions` returned at initialization. |
| 2026-05-06 | Docs show `outputSchema`; recommended for tools returning structured content. |
| 2026-03-25 | Approved Apps SDK integrations can be distributed as Codex plugins (plugins initially Codex-only). |
| 2026-03-24 | `window.openai.selectFiles()`; `window.openai.uploadFile(file, { library: true })`. |
| 2026-03-09 | `uploadFile` supports non-image files. |
| 2026-02-22 | ChatGPT fully compatible with the MCP Apps spec. |
| 2026-02-02 | `openExternal({ href, redirectUrl })` with `redirectUrl: false`; `setOpenInAppUrl({ href })`; `openai/widgetDescription` precedence over `resource.description`; `sendFollowUpMessage` `scrollToBottom` (default true). |
| 2026-01-21 | Company knowledge guidance for `search`/`fetch` tools. |
| 2026-01-15 | `_meta["openai/session"]` anonymized conversation ID on tool calls; `requestModal({ template })`. |
| 2025-11-04 | State-preservation guidance; unified developers changelog. |

## Items that change older advice
- `openai/visibility` → `ui.visibility` (2026-07-21).
- `ui.domain` / `openai/widgetDomain` no longer pick the sandbox origin (2026-11-30).
- Approval-gated tool input arrives late via `ui/notifications/tool-input`; `toolInput` may be `null` initially (2026-05-27).
- `setOpenInAppUrl` is the supported fullscreen "Open in" override (2026-02-02).
- MCP Apps spec (2026-02-22) is the primary standard; `window.openai` becomes the legacy layer (see reference page).
- Naming: "Apps SDK" (older) vs "plugins" (current); 2026-03-25 is the bridge entry.

## Rules
- MUST use `_meta.ui.visibility`, not `openai/visibility`, in new code.
- SHOULD declare `outputSchema` for tools with `structuredContent`.
- SHOULD handle `toolInput === null` until `ui/notifications/tool-input` arrives.
- SHOULD use `hostContext.styles.variables` for theming (inferred from entry).
