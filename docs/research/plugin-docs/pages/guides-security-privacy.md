# Security & Privacy

- URL: https://developers.openai.com/plugins/guides/security-privacy
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-06). Model-made extraction.
- Body links: /plugins/build/chatgpt-ui#content-security-policy-csp ("iframe requirements"), /plugins/build/chatgpt-ui#widget-origins, /plugins/guides/widget-origin-migration.

## Principles
- Treat every MCP server and UI component as production software. Least privilege (scopes, storage, network). Explicit user consent for account linking / write access; use host confirmation prompts for destructive actions. Defense in depth: assume prompt injection and malicious inputs; check every input; keep audit logs.

## Data handling
- Structured content: only data needed for the current prompt; no secrets/tokens in component props.
- Storage: decide retention, publish retention policy, honour deletion requests.
- Logging: redact PII; store correlation IDs; avoid raw prompt text unless necessary.

## Input schemas and task context
- Limit data collection by default; fields must relate to the tool's purpose.
- Do not request full conversation history, raw transcripts, or broad context fields "just in case"; no prior-turn arrays.
- A brief task-specific user-intent field is allowed only if it meaningfully improves execution and is within the privacy policy.

## Response payloads
- Return only directly relevant data; omit diagnostic/telemetry/internal IDs (session, trace, request IDs, timestamps, logging metadata) unless strictly required.

## Chat-context boundaries
- Server must not pull, reconstruct or infer the full chat log; operate only on what client/model sends.

## Location
- Rely on coarse location shared by the system when needed.
- Do not request precise location (GPS coordinates or addresses).
- Avoid raw location fields (city, coordinates) in input schemas; obtain location via client's controlled side channel (environment metadata or a referenced resource).

## Prompt injection and write actions
- Review tool descriptions; validate all inputs server-side; human confirmation for irreversible ops; share injection test prompts with QA.

## Network access
- Widgets run in an isolated iframe with strict CSP; no `window.alert`, `window.prompt`, `window.confirm`, `navigator.clipboard`.
- CSP governs `fetch`. Nested frames off by default; enable via `_meta.ui.csp.frameDomains`. Plugins may embed pages from their MCP server's own registrable domain.
- Embedded pages use their own CSP; `connectDomains`/`resourceDomains` don't restrict requests inside them.
- Remote MCP widget origins derive from the exact MCP server URL; changing URL changes origin → update CORS allowlists and embedded `frame-ancestors`; old-origin browser storage unavailable.
- Server-side: no network restrictions beyond hosting; use TLS verification, retries, timeouts.

## Authentication & authorization
- OAuth 2.1 authorization-code for external accounts; prefer CIMD when supported; token auth `none` or `private_key_jwt`; DCR when chosen or CIMD unavailable. Verify scopes on every call; `401` for expired/malformed tokens. Built-in identity: avoid long-lived secrets.

## Operational readiness
- Security review before launch; monitor anomalous traffic; alert on repeated errors/failed auth; patch dependencies.

## Rules
- MUST NOT request precise location (GPS/addresses); SHOULD avoid raw location fields (city, coordinates) in input schemas.
- MUST NOT request full conversation history / transcripts / prior-turn arrays.
- MUST return only relevant data; omit internal IDs, timestamps, telemetry.
- MUST validate inputs server-side; assume prompt injection.
- MUST redact PII in logs.
- MUST keep secrets out of component props / structured content.
- MUST declare CSP domains; nested frames only via `frameDomains`.
- MUST return 401 on bad tokens; enforce scopes per call (OAuth servers).
