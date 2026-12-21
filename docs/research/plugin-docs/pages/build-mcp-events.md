# MCP Events

- URL: https://developers.openai.com/plugins/build/mcp-events
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-20 00:03 UTC); not truncated
- Note: summarized by the fetch tool, not verbatim. Relevance to homes plugin: possible "alert me when a new listing matches" (inferred); not needed for v1.

## Intro
ChatGPT subscribes to MCP server updates; users choose what to monitor. Examples `message.created` (filter `channel_id`), `comment.created` (filter `document_id`).

## Before you start
- Eligible cloud ChatGPT conversations on web/desktop. Streamable HTTP with `initialize`, or MCP 2.0 HTTP (protocol version `2026-07-28`).
- Need persistent subscription storage + outbound HTTPS to callback URLs. Webhook delivery only (no polling/streaming, no `gap`/`terminated`).

## Advertise event support
`capabilities: { "tools": {}, "events": {} }`; methods `events/list`, `events/subscribe`, `events/unsubscribe` on the same authenticated endpoint. MCP 2.0 `server/discover`: `resultType: "complete"`, `supportedVersions: ["2026-07-28"]`.

## Define an event
`events/list` → `events[]` with `name`, `description`, `delivery: ["webhook"]`, `inputSchema`, `payloadSchema`. Pagination `nextCursor`/`cursor`. "Use stable event names and specific descriptions." "Return only events the connected account is allowed to discover."

## Create a subscription
Params `name`, `arguments`, `delivery {mode:"webhook", url, secret}`, `cursor: null`. Secret `whsec_<base64>` decoding to 24–64 bytes. Deterministic subscription ID. Response `id`, `refreshBefore`, `cursor`, `truncated`. "Make subscription creation idempotent."
- Verify callback: signed `{type:"verification", challenge}`; headers `webhook-id`, `webhook-timestamp`, `webhook-signature`, `X-MCP-Subscription-Id`; expect 2xx echoing challenge; constant-time compare; failure JSON-RPC `-32015` (`CallbackEndpointError`), `data.reason`. HTTPS only, block private addresses, "do not follow redirects."

## Send an event
Body `eventId`, `name`, `timestamp`, `data`, `cursor`. Same `eventId` across retries. Large records: summary + read tool. Treat user text as data; no model instructions in payloads. Standard Webhooks HMAC signature over exact bytes; max 256 KiB (262,144 bytes). Node: `standardwebhooks`, `redirect: "error"`, `AbortSignal.timeout(10_000)`.

## Delivery responses
2xx = ack. Retry transient failures with backoff; fresh timestamp/signature. "Do not retry deliveries that return `410` or `413`." "Make write tools idempotent."

## Manage subscriptions
Persist across restarts; recheck access. Refresh before `refreshBefore` (`ttlMs`; `null` = no expiry). Secret rotation: dual signatures. `events/unsubscribe` → `{}`, idempotent.

## Test in ChatGPT
9 steps (capability, list, cloud chat — desktop needs **Work Cloud**, subscribe, verify, trigger 2xx, response, filter, unsubscribe) plus duplicates, bad signatures, restarts, revoked access, feedback loops.

## Rules
- MUST: persistent storage, HTTPS callbacks, block private addresses, don't follow redirects.
- SHOULD: stable event names; only discoverable events for account; idempotent subscribe/unsubscribe; same `eventId` on retry; don't retry 410/413; body ≤256 KiB; no model instructions in payloads; idempotent write tools.
