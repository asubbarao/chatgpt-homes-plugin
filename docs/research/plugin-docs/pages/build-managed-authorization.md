# Managed authorization for plugins

- URL: https://developers.openai.com/plugins/build/managed-authorization
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-19 20:21 UTC); complete
- Note: summarized by the fetch tool, not verbatim. Relevance: low (enterprise beta); homes plugin likely needs no auth (inferred).

## Summary
Enterprise-Managed Authorization (EMA) MCP extension: members use plugin without separate sign-in; ChatGPT sends your token endpoint an ID-JAG (signed JWT) from OpenAI or Okta; you return an access token. **Beta**, selected plugins, eligible ChatGPT Business/Enterprise; waitlist.

## Flow
ChatGPT gets assertion from IdP → sends to your token endpoint → you verify, look up member, return token → tool calls with token.

## OAuth discovery
- PRM `resource` = canonical URL (e.g. `https://mcp.example.com/mcp`); issuer in `authorization_servers`.
- AS metadata `issuer`, `token_endpoint` — "Use the same URLs as in your plugin configuration, including paths and trailing slashes."
- `grant_types_supported` includes `urn:ietf:params:oauth:grant-type:jwt-bearer`.

## Token request
Form POST: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`, `assertion`, `resource`, `client_id=https://chatgpt.com/oauth/client.json`, `client_assertion_type`, `client_assertion`. Client ID selection table (`client_secret_basic/post`, `private_key_jwt`, `https://chatgpt.com/oauth/public-client.json`, DCR IDs).

## Verify OpenAI-issued assertion
Issuer `https://auth.openai.com/issuers/{workspace_id}`; JWKS `https://auth.openai.com/.well-known/jwks.json`. Claims `iss`,`sub`,`email`,`email_verified`,`aud`,`client_id`,`resource`,`aud_tenant`,`scope`,`iat`,`exp`,`jti`. Checks: `typ`=`oauth-id-jag+jwt`, `alg`=`RS256`, `kid`; `aud` only your issuer; resource match; client verify; 5-minute lifetime, `iss`+`jti` once; one org; match `iss`+`sub` (email only if `email_verified`). Failure → `invalid_grant`. Response `access_token`, `token_type` "Bearer", `expires_in` (positive), `scope`.

## Admin setup guide
Publish Help Center article (issuers, plans, roles, SSO, where to register issuer, revoke trust, tenant ID). `aud_tenant` optional.

## Rules
- MUST: same URLs incl. paths/trailing slashes; `jwt-bearer` grant; validation checklist; `invalid_grant` on failure; replay protection via `jti`; grant only allowed scopes; positive `expires_in`.
