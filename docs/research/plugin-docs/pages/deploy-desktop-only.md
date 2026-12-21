# Submitting desktop-only plugins

- URL: https://developers.openai.com/plugins/deploy/desktop-only
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-13). Model-made extraction; summary-level only (tool declined detailed reproduction).

## What qualifies
- Plugins needing local execution (local stdio MCP server, calling local programs). Get a "Desktop only" badge; install only from the ChatGPT desktop app; usable only in threads that run locally.

## Approval
- Local MCP submissions limited to approved partners; contact your OpenAI representative and get the organization allowlisted before submitting.

## Before submitting
- Package, test on a clean desktop installation, complete standard prerequisites incl. identity verification.

## MCP configuration
- In root `mcp.json`, replace the HTTP server entry with a stdio entry defining the launch command; bundle the server and dependencies.

## Submission steps
- Get organization ID from platform settings → send to representative → wait for confirmation → portal: create plugin with "Skills only" → upload ZIP incl. MCP config → submit → publish after approval.

## Skills-only plugins needing local execution
- Set `requires_local_executor` to `true` in the plugin manifest; if rejected, contact your representative.

## Rules
- MUST be an allowlisted partner for local MCP submissions.
- MUST bundle stdio server + deps in package.
- Relevance to homes plugin: none expected (we use a remote HTTPS MCP server) (inferred).
