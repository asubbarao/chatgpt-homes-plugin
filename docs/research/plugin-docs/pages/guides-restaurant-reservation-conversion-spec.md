# Restaurant reservation conversion spec

- URL: https://developers.openai.com/plugins/guides/restaurant-reservation-conversion-spec
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-13). Model-made extraction.

## Status
- Beta, approved partners only; apply via the ChatGPT merchants form.

## Purpose
- ChatGPT directly invokes partner plugins for high-intent actions. Partners provide a search feed first, then their MCP servers are connected. Plugins "must follow a standardized contract" for widget name, tool name and tool input.

## User experience
- Restaurant entity card/sidebar shows **Reserve**; opens the provider's reservation UI in a modal.

## Required contract
- Widget: `ui://widget/restaurant-reservation.html`; tool: `restaurant_reservation` with `_meta.ui.resourceUri` = that widget.
- Any tool called directly from a widget must set `_meta["openai/widgetAccessible"]` to `true`.

## `restaurant_reservation` input
- Always: `restaurant_id` (string). Optional: `restaurant_name`, `restaurant_image`, `restaurant_address` {`address`, `city`, `state`, `zipcode`, `country`} — for optimistic rendering (avoid skeletons).

## Feed requirement
- `Business` record must include: `id` (stable, unique), `name`, `address` (object or formatted string), `location` {`latitude`, `longitude`}, `phone_number` (E.164 preferred), `website_url`, `platform_url`.
- Recommended address fields: `line1`, `line2`, `locality`, `region`, `postal_code`, `country`, `formatted`. String fallback "must be consistent and human-readable."

## Paginated listing endpoint
- `GET /v1/businesses`; pagination one of `page`/`page_size`, `offset`/`limit`, `next_page_token` (preferred); optional `changes_token`.
- Response: `checksum` (boolean change flag; `true` if no token), `businesses` (`Business[]`), pagination metadata.

## How the feed is used
- Fuzzy match on name + location/address; rank & dedupe by name/address similarity; location, phone, URL as extra signals.

## Good-to-have
- `refresh_availability`, `make_reservation`, `reservation_confirmation` (undefined shapes).

## Rules
- MUST use exact widget URI and tool name (partners only).
- MUST set `openai/widgetAccessible: true` on tools called from widgets.
- Relevance to homes plugin (inferred): no real-estate conversion spec exists; the pattern (stable IDs, optional fields for optimistic rendering, structured address + lat/long) is a useful model for listing records.
