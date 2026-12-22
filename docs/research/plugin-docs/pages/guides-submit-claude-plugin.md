# Submit your Claude Code plugin to OpenAI

- URL: https://developers.openai.com/plugins/guides/submit-claude-plugin
- Fetched: 2026-12-21 via WebFetch. Model-made extraction.

## Choose a submission path
- Skills only → skills-only upload; public HTTPS MCP → remote MCP submission (+skills in same draft); local MCP → desktop-only. Claude marketplace listings/approvals don't transfer.

## Skills-only plugin
- Conversions: keep `skills/<name>/SKILL.md` + scripts/assets; replace "Claude" with provider-neutral wording ("the model"); convert `commands/`, `agents/` to skills; remove `hooks`/`hooks/hooks.json`; `userConfig`/`${user_config.*}` unsupported; Claude live artifacts unsupported (return normal output); remove Claude-only settings (`settings.json`, `CLAUDE.md`, `.claude/settings*.json`); move `outputStyles`, `lspServers`, `experimental.*`, `channels`, `dependencies` into skills; keep `.claude-plugin/plugin.json` (portal converts to `.codex-plugin/plugin.json`); don't rely on `marketplace.json`, `.mcp.json`, `mcpServers`, `.app.json`, `apps`.
- Steps: root has `.claude-plugin/plugin.json` with non-empty `description` + ≥1 `skills/<name>/SKILL.md` → Create plugin → Skills only → upload → review generated manifest → test in clean env → listing fields, fix scans, submit.

## Plugin with a remote MCP server
- Remote server: reuse; URL + auth in MCP manifest. Local/`.mcpb`: deploy to HTTPS or desktop-only (`.mcpb` not accepted).
- Steps: 1) production HTTPS, Streamable HTTP; OAuth 2.1 when accessing private user data or acting for user. 2) accurate schemas + safety annotations; test connection, auth, result shape, confirmations. 3) convert commands/agents. 4) URL+auth in `mcp.json` / `.mcp.json`. 5) upload, verify domain, OAuth client secret in portal — "Never include it in the ZIP." 6) listing, scans, submit.
- Domain verification at `/.well-known/openai-apps-challenge`. OAuth workspace restrictions: UserInfo endpoint returning `email` and `email_verified: true`; `openid` and `email` scopes.

## Replace Claude `userConfig`
- Per-task choice → explicit tool input when needed; credential → OAuth 2.1; persistent preference → hosted storage tied to authenticated user; local setting → env var/config; fixed value → default in instructions.

## Complete submission requirements
- Apps Management write access; identity verification; all plugins require OpenAI review; contact partner first for local execution/file/hardware/offline/inbound channels.

## Rules
- MUST NOT include hooks, `userConfig`, secrets, or `apps` references.
- MUST use Streamable HTTP over production HTTPS for remote MCP.
- SHOULD use OAuth 2.1 only when private user data/actions are involved (a public listings search can be `auth.type: "none"` — inferred).
- Relevance (inferred): not directly relevant unless we also ship as a Claude plugin; note the "persistent preference → hosted storage tied to authenticated user" guidance for saved searches.
