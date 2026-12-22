# Plugin Extensions

- URL: https://developers.openai.com/plugins/build/extensions
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-20 08:11 UTC); complete
- Note: summarized by the fetch tool, not verbatim.

## Intro
OpenAI MCP Extensions hook plugins into ChatGPT surfaces: sidebar, composer, file viewers, conversations. Sample "kitchen sink" plugin: Bits & Bolts (https://github.com/openai/mcp-extensions/tree/main/plugins/bits-and-bolts). SDKs: `github.com/openai/mcp-extensions` (`typescript/README.md`, `python/README.md`, spec `docs/spec.md`).

## Extension reference
Sidebar apps; Conversation panels; Plugin settings; File viewers and editors; Display modes; Deep links; Extended model context; Extended message sending; Composer mentions; Extended forms; Plugin onboarding (spec anchors e.g. `#global-entrypoint`, `#thread-entrypoint`, `#file-extension-entrypoint`).

### Sidebar apps
```ts
import type { OpenAIUiToolMetadata } from "@openai/mcp-extensions/server";
const toolMetadata = {
  ui: { resourceUri: "ui://parts/library" },
  "openai/ui": { entrypoints: [{ type: "global" }] },
} satisfies OpenAIUiToolMetadata;
```
"Pass this metadata as `_meta` when registering your MCP App tool." `{ type: "thread" }` = entrypoint in a conversation's side panel. Global entry launches the app fullscreen.

### File viewers and editors
`"openai/ui": { entrypoints: [{ type: "file", extensions: ["stl"] }] }`, `ui.resourceUri: "ui://parts/viewer"`; app receives a resource URI for the file.

### Extended forms
ChatGPT-native components in MCP forms (elicitation), e.g. image choice. "Pass this schema as `requestedSchema` in your form request." "OpenAI-registered MCP servers require multi-round-trip requests (MRTR)." Options `oneOf` with `const`, `title`, optional `x-openai-thumbnail`. TS types `OpenAIForm`, `OpenAIFormOption` from `@openai/mcp-extensions/server`.

## Extensions in the wild
Canva (sidebar tabs), Figma (composer mentions, desktop), Adobe (file extension handlers).

## Rules
- MUST: extension metadata goes in the tool's `_meta` at registration (`"openai/ui"` key with `entrypoints`).
- MUST: extended forms use `requestedSchema`; OpenAI-registered servers require MRTR.
- (inferred) Extended forms with `x-openai-thumbnail` could power an image-choice step (e.g. pick a home style) — optional.
