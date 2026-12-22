# Local services Get Quote conversion spec

- URL: https://developers.openai.com/plugins/guides/local-services-request-quote-conversion-spec
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-14). Model-made extraction.

## Status
- Beta, partner-only; apply via the ChatGPT merchants form.

## Purpose
- ChatGPT invokes partner plugins for local-service quote requests. Providers supply local business data and an MCP tool that opens a quote widget.

## User experience
- **Get Quote** button on business card/sidebar; opens provider widget in a modal; only when an eligible provider has a configured partner plugin.

## Required contract
- Tool `request_service`; `_meta.ui.resourceUri` = `ui://widget/request-service.html`; launched in `modal` display mode.
- Input `business_id` (string) = provider's `provider_business_id` (may differ from feed `id`).
- `_meta["openai/widgetAccessible"]` "must" be `true` on helper tools the widget calls directly (not required on the launcher just because it opens the widget).

## Business feed
- Required: `id`, `name`, `address` (object or string), `location` {`latitude`,`longitude`}, `phone_number` ("preferably in E.164 format"), `website_url`, `platform_url`. Address example fields `line1`, `locality`, `region`, `postal_code`, `country`, `formatted`.
- `service_providers[]`: `provider` (matches partner plugin), `provider_business_id` (non-empty), `action_type` = `request_a_quote`, `provider_action_url` (absolute http/https), `display_name` (optional).

## Paginated listing endpoint
- `GET /v1/businesses`; one pagination style (`page`/`page_size`, `offset`/`limit`, `next_page_token`); optional `changes_token`; response `checksum`, `businesses`, pagination metadata.

## Eligibility
- Non-empty business `id`; provider has non-empty `provider_business_id` + valid `provider_action_url`; configured partner plugin. Label always **Get Quote**.

## Future expansion
- Only quote requests; booking etc. not required.

## Rules
- MUST match tool/widget names; MUST set `widgetAccessible` on widget-called helper tools.
- Relevance (inferred): not applicable to our homes plugin directly; illustrates `modal` display mode launch and feed record shape.
