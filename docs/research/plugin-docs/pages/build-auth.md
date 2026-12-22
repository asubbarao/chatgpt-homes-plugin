# Authentication

- URL: https://developers.openai.com/plugins/build/auth
- Fetched: 2026-12-21 via WebFetch, 3 passes (offsets 0, 88000, 100000; stored copy 2026-12-20 16:40 UTC)
- **PARTIAL**: stored text capped at 120,000 chars; ends mid-Java sample in "Describe each tool's auth policy". The exact runtime-error shape for `_meta["mcp/www_authenticate"]` was NOT readable.
- Note: summarized by the fetch tool, not verbatim.

## Authenticate your users
Read-only anonymous MCP servers are fine; customer-specific data or write actions should authenticate. MCP authorization contract applies to ChatGPT and Codex.

## Custom auth with OAuth 2.1
Implement OAuth 2.1 per MCP authorization spec. Roles: resource server (your MCP server), authorization server, client (OpenAI host; CIMD, DCR, predefined clients, PKCE).

### Checklist
- Protected resource metadata: `/.well-known/oauth-protected-resource` (HTTPS) or advertise via `WWW-Authenticate` on 401. Fields `resource`, `authorization_servers`, `scopes_supported` (+ optional RFC 9728 `resource_documentation`, `resource_policy_uri`, `resource_tos_uri`). 401 with `WWW-Authenticate: Bearer resource_metadata="..."` (+ optional `scope`).
- AS metadata: `/.well-known/oauth-authorization-server` or `/.well-known/openid-configuration`; `issuer`, `authorization_endpoint`, `token_endpoint`, `client_id_metadata_document_supported`, `token_endpoint_auth_methods_supported` (`none`, `private_key_jwt`, `client_secret_post`, `client_secret_basic`), `registration_endpoint`, `code_challenge_methods_supported` (**must include `S256`**), `scopes_supported`.
- OIDC scopes (`openid`,`email`,`profile`) requested by default if advertised; enable every advertised scope.
- Workspace domain restrictions: OIDC metadata, `openid`+`email`, UserInfo endpoint returning `email` and `email_verified: true` (required).
- Reauth: may send `id_token_hint` (honoring optional).
- RFC 9207: `authorization_response_iss_parameter_supported: true`; same issuer string; `iss` in every response; exact compare; mismatch → rejected.
- Redirect: `https://chatgpt.com/connector/oauth/{callback_id}` (non-compliant) or `https://chatgpt.com/connector_platform_oauth_redirect`; allowlist exact production URI.
- Echo `resource` (e.g. `resource=https%3A%2F%2Fyour-mcp.example.com`) into token (`aud`); reject wrong audience/scopes with `WWW-Authenticate`.
- Authorization code + PKCE, `S256` only.

## OAuth flow
1 metadata query → 2 client ID: CIMD `https://chatgpt.com/oauth/client.json` or `https://chatgpt.com/oauth/{callback_id}/client.json`; or DCR once per connection → 3 on first tool use, auth code + PKCE → 4 `Authorization: Bearer <token>` → 5 verify issuer, audience, expiry, scopes each request.

## Client registration / identification
CIMD preferred; DCR supported. JWKS at `/oauth/jwks.json` for `private_key_jwt`. Expired credentials → `invalid_client`. OpenAI-managed mTLS client cert (SAN `mtls.prod.connectors.openai.com`; don't pin leaf). ChatGPT does NOT support client credentials, service accounts, JWT bearer grants, custom API keys, customer mTLS certs.

## Identity provider
Prefer CIMD-capable established providers (Auth0, Stytch guides); don't build from scratch.

## Token verification
Verify signature (JWKS), `iss`, `exp`/`nbf`, `aud`/`resource`, scopes; failure → 401 + `WWW-Authenticate` to resource metadata.

## Support multiple accounts
Profile tool `_meta["openai/profile"]: true`, read-only, empty args, returns exactly one profile with stable opaque `id` (non-empty, `minLength` 1, pattern `\S`), optional `name`,`email`,`nickname`, `additionalProperties: false`; in `structuredContent` and JSON text in `content`; `isError: true` "Profile identity unavailable." if blank. Annotations read-only, `securitySchemes` oauth2, `outputSchema`.

## Testing and rollout
Dev tenant short-lived tokens; dogfood; linking per tool or server-wide; treat stale tokens as unauthenticated; MCP Inspector Auth settings.

## Triggering authentication UI
- Linking UI shown only when server signals OAuth "available or necessary." Requires BOTH metadata (resource metadata + per-tool `securitySchemes`) AND runtime errors carrying `_meta["mcp/www_authenticate"]`.
- `securitySchemes` per tool: `{ type: "noauth" }`, `{ type: "oauth2", scopes: ["search.read"] }`; both = anonymous start, linking unlocks more; omitted = inherits server default. "Stick to per-tool declarations."
- Server must still verify token, scopes, audience on every call.
- Examples: `search` ("Public Search", `q`, noauth+oauth2 `search.read`), `create_doc` (oauth2 `docs.write`).

## Rules
- SHOULD: authenticate when exposing customer data or writes; anonymous read-only is fine.
- MUST: `code_challenge_methods_supported` includes `S256`; PKCE S256.
- MUST: echo `resource`; verify `iss`,`aud`,`exp`,scopes each request.
- MUST: both resource metadata and per-tool `securitySchemes` + `mcp/www_authenticate` runtime errors to show linking UI.
- SHOULD: "Stick to per-tool declarations."
- MUST NOT: rely on unsupported flows (client credentials, API keys, etc.).
