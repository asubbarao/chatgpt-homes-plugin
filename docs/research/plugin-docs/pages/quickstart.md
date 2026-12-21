# Quickstart

- URL: https://developers.openai.com/plugins/quickstart
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-11 08:55 UTC)
- Note: summarized by the fetch tool, not verbatim.

## Summary
Connect an MCP server and test the resulting plugin in **ChatGPT Work**. Example server `https://tinymcp.dev/api/moldy-aloof-zettabyte/mcp` exposes a read-only `roll_dice` tool, no auth. Custom UI is optional and not part of the quickstart.

### Connect your MCP server
1. Go to ChatGPT Plugins (https://chatgpt.com/plugins).
2. Plus button → **Add custom MCP server**.
3. Name it; **Server URL** = the example URL; **Authentication** = **No authentication**.
4. Review risk warning → **I understand and want to continue**.
5. **Create as a plugin**.
(Related: https://developers.openai.com/api/docs/guides/custom-mcp-server)

### Test the plugin
1. Open personal plugins (https://chatgpt.com/plugins?view=personal), find the plugin.
2. Open it, plus button to install.
3. Back to https://chatgpt.com, switch top tab from **Chat** to **Work**.
4. New Work chat; type `@` in prompt box, select the plugin.
5. Ask to roll one 20-sided die; confirm `roll_dice` called once with `sides`=20, returns 1–20.
- Test different sizes, invalid values, and prompts that should NOT call the tool.

### Add more capabilities
- Add focused tools when the use-case inventory calls for them; optional: build skills, package plugin, add UI.

### Publish the plugin
- Review build guide (/plugins/build/plugins); publish publicly via submission portal (/plugins/deploy/submission).

## Rules
- SHOULD test edge cases: "test several inputs, including different die sizes, invalid values, and requests that should not call the tool" (paraphrased by fetch tool).
- SHOULD tune metadata: "Refine the tool metadata when the wrong tool is selected."
- UI is optional (no MUST).

(inferred) Testing happens in ChatGPT **Work** mode with `@`-mention of the plugin; no "developer mode" toggle is mentioned on this page.
