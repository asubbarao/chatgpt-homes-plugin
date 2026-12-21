# Plugins (concept)

- URL: https://developers.openai.com/plugins/concepts/plugins
- Fetched: 2026-12-21 via WebFetch (two passes)
- Note: summarized by the fetch tool, not verbatim.

## Plugin architecture
- Plugins = packages people discover, install, share, publish in ChatGPT and Codex.
- May contain: skills, an MCP server, both, and/or lifecycle hooks (hooks run commands at configured points in the Codex runtime).
- "ChatGPT and Codex share one universal plugin directory."
- Capabilities can be surface-specific; hook scripts must exist in the execution environment; installing on web does not deploy them.
- MCP server can return structured data and model-readable text, and optionally a UI resource.
- Start with the smallest shape; add MCP/UI later without changing purpose.
- Diagram: Plugin → Skills + optional MCP server → tools with structured results + optional UI resources.

## Skills
- Folder with `SKILL.md` plus optional scripts, references, templates, assets. Says when to use a workflow, steps, what success looks like.
- Use when instructions + tools the model already has suffice. One skill or a group of related skills per plugin.
- Example: meeting follow-up plugin with separate recap / action items / customer email skills.
- Follow instruction-following guidance (/plugins/build/skills#review-instruction-following).

## MCP servers
- Build one when the plugin must connect to a service, expose a controlled tool set, authenticate users, or run on your infra.
- Server defines: tools; input & output schemas; authn/authz requirements; structured results and model-readable content; optional UI resources.
- Benefits: control exposed capabilities, update independently, observe requests.

## Optional UI
- Custom UI not required. Add it when people need to "inspect, compare, edit, confirm, or navigate structured information" (examples: product comparison, editable schedule, **map**). Background status lookup often doesn't need it.
- ChatGPT supports the open **MCP Apps** UI standard; start with it; add ChatGPT extensions only for capabilities the standard lacks.
- Keep tools useful without the component.

## Choose a plugin shape
| Shape | Choose when |
|---|---|
| Skills only | Instructions + existing tools suffice |
| MCP server only | Need MCP tools, no extra workflow instructions |
| Skills and MCP server | Skills guide the model through MCP-tool workflows |
| MCP server with UI | Visual interaction materially improves part of the workflow |

## Rules
- SHOULD: "Start with the smallest shape that fits your use cases" (paraphrase).
- SHOULD: add UI only when people need to inspect/compare/edit/confirm/navigate structured info.
- SHOULD: "Start with [MCP Apps]… add ChatGPT extensions only when the UI needs capabilities the standard doesn't cover" (paraphrase).
- SHOULD: keep tools useful without the component.
- NOTE: hooks are Codex-runtime; not deployed by web install.
