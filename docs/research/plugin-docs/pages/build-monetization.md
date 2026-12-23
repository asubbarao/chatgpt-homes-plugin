# Checkout API reference (Monetization)

- URL: https://developers.openai.com/plugins/build/monetization
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-20 15:35 UTC); complete
- Note: summarized by the fetch tool. Relevance: none for v1 homes search (inferred); listed for completeness.

## Overview / approach
"the **recommended** and **generally available** approach is to use **external checkout**" (approval limited to physical goods). Embedded checkout with ChatGPT payment sheet = beta for select marketplace partners. Saved-payment-method checkout "cannot collect new payment method credentials."

## Flow
Tool returns checkout session in `structuredContent` → widget previews cart → `window.openai.requestCheckout(session_data)` → server tool `complete_checkout` → result back to `requestCheckout`.

## Session fields
`id`, `payment_provider {provider, merchant_id, supported_payment_methods, managed_payment_methods}`, `payment_mode` (`live`/`test`), `status` ("ready_for_payment"), `currency`, `metadata`, `line_items`, `totals` (`items_base_amount`, `subtotal`, `fulfillment`, `tax`, `total`), `fulfillment_options`, `fulfillment_option_id`, `fulfillment_address`, `messages`, `links` (`terms_of_use`, `privacy_policy`, `support_url`). Host-owned: `merchant`, `logo_url`, `conversation_id`, `connector_id`, `ecosystem_app_uri`. `_meta["openai/checkoutSessionId"]`. PSPs: Adyen, Checkout.com, Fiserv, PayPal, Stripe, Worldpay. Raw payment methods need PCI DSS Level 1 (ACP Delegate Payment). Errors `payment_declined`, `requires_3ds` shown on sheet.

## Rules
- SHOULD: external checkout; "Render the session JSON so users can review what they're paying for."; integer minor units; `metadata` values strings.
