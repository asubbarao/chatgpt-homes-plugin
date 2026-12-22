# MCP server (concept)

- URL: https://developers.openai.com/plugins/concepts/mcp-server
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-14 22:34 UTC)
- Note: summarized by the fetch tool, not verbatim. No code on page.

## Intro
MCP is an open spec connecting AI clients to tools/data. An MCP server is optional; a skills-only plugin is valid.

## What an MCP server provides
- Tools (functions with structured inputs), Resources (readable data), Prompts (templates), Instructions (server-wide guidance).
- Plugins primarily use **tools**. Each tool: name, description, input schema, optional output schema.
- "Tool results should work without custom UI." Return concise text or structured content.
- Optional UI resource for clients supporting MCP Apps (/plugins/build/chatgpt-ui#start-with-mcp-apps).

## How tool calls work
1. Client discovers tools. 2. Model selects a tool, supplies args matching input schema. 3. Server validates, performs, returns result. 4. Model uses result to continue.

## Transport and authorization
- "Deploy production MCP servers at stable HTTPS endpoints using the streamable HTTP transport."
- If tools access private data or act for a user, "protect the server with the authorization flow defined by the MCP specification."
- SDKs: Python https://github.com/modelcontextprotocol/python-sdk ; TypeScript https://github.com/modelcontextprotocol/typescript-sdk

## Rules
- SHOULD: "Tool results should work without custom UI."
- SHOULD: production = stable HTTPS + streamable HTTP transport.
- MUST (conditional): private data / user actions → MCP-spec authorization flow.
