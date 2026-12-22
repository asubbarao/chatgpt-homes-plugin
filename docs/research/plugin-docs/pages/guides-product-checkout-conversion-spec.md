# Product checkout conversion spec

- URL: https://developers.openai.com/plugins/guides/product-checkout-conversion-spec
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-08). Model-made extraction.

## Status
- Beta, approved partners; apply via ChatGPT merchants form.

## Purpose / UX
- Product entity sidebar shows **Open** buttons for sellers; with a plugin, checkout opens inline.

## Required contract
- Widget `ui://widget/checkout-session.html`; tool `checkout_session` with `_meta.ui.resourceUri` = widget.
- Tools called directly from a widget must set `_meta["openai/widgetAccessible"]` = `true`.

## `checkout_session` input
- `checkout_session.items[]`: required `id` (string), `quantity` (number); optional `offerId`, `name`, `description`, `images` (string[], first primary), `url`, `merchant_name`, `price` (string).

## Input handling
- ChatGPT omits unavailable optional fields; doesn't generate descriptions or substitute another merchant's content.
- Declare optional item fields as optional in the input schema.
- Use item/offer IDs to look up authoritative product, inventory and pricing data in your own catalog.

## Data shape
- Follows the legacy Agentic Commerce Protocol checkout spec (create-session endpoint).

## Rules
- MUST match tool/widget names; MUST mark optional fields optional; SHOULD treat client-sent display fields as hints and re-fetch authoritative data by ID.
- Relevance (inferred): homes search is not commerce of physical goods; checkout spec not applicable. The "re-fetch authoritative data by ID" principle applies to listing details.
