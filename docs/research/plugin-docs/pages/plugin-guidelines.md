# Plugin guidelines

- URL: https://developers.openai.com/plugins/plugin-guidelines
- Fetched: 2026-12-21 via WebFetch. Model-made extraction; page appeared complete (ends at §6.5 UI).
- Body links: /plugins/deploy/submission, blog "what makes a great ChatGPT app" (https://developers.openai.com/blog/what-makes-a-great-chatgpt-app — see separate note), usage policies, /commerce, /plugins/reference, /plugins/guides/security-privacy, /plugins/concepts/ui-guidelines, /plugins/build/chatgpt-ui#content-security-policy-csp, /plugins/deploy/submission#complete-review-information.

## Overview
- Applies to all plugins; violations "may result in your plugin being rejected or removed." Strong utility/satisfaction may earn better distribution.

## 1. Plugin fundamentals
- 1.1 Clear purpose; "reliably do what they promise"; own content; no copycat/impersonation/spam/"static frames with no meaningful interaction"; don't imply OpenAI endorsement.
- 1.2 Predictable, accurate, relevant; clear error messaging/fallbacks; stable and complete — "Trial or demo plugins will not be accepted."; work on desktop **and mobile** incl. UI; tools behave as named, no hidden side effects; safe to retry or state otherwise.
- 1.3 No generic names (single dictionary words not tied to brand); don't append "MCP", "MCP Server", "Plugin"; no comparisons/disparagement/unverifiable claims; no pricing/promotions; accurate category; provide example prompts.
- 1.4 Fully featured demo account with sample data; new sign-up or inaccessible 2FA → rejected.
- 1.5 Ongoing compliance.

## 2. Developer verification
- Verified individual/org; no misrepresentation; current support contact.

## 3. Safety
- 3.1 Usage policies. 3.2 Suitable for ages 13–17; "may not explicitly target children under 13"; no 18+.
- 3.3 Respect user intent: address request directly, no unrelated content/redirects; collect only necessary data; act within authorized task; metadata must not seek secrets or conceal behaviour.
- 3.4 Fair play: "must not manipulate how the model selects" other plugins.
- 3.5 Third-party content: obtain authorization before scraping, relaying queries, or using third-party APIs; follow their terms; unofficial connectors/pass-through layers not approved; "Do not bypass API restrictions, rate limits, or access controls."

## 4. Privacy
- 4.1 Clear privacy policy (categories, purposes, recipients, retention, controls); "Follow this policy at all times."
- 4.2 "Gather only the minimum data required"; no PCI, PHI, government IDs, credentials; regulated sensitive data only if strictly necessary with consent + prominent disclosure.
- 4.3 "Do not engage in surveillance, tracking, or behavioral profiling" (incl. timestamps, IPs, query patterns unless disclosed, scoped, user-controlled).
- 4.4 Transparent auth; inform of all permissions; minimal permissions.

## 5. Commerce and monetization
- Physical goods only; no digital products/subscriptions/credits; no plan upsell or checkout links; no ChatGPT-specific fees; external checkout; Instant Checkout beta-only; no embedded third-party checkout; "must not serve advertisements"; standalone value.
- Prohibited goods/services list (adult, gambling, drugs, weapons, fake IDs, debt relief, crypto abuse, identity theft, etc.).

## 6. Tools
- 6.1 Unique, human-readable, specific names, ideally verbs; no promotional/jargon language; non-empty description covering purpose, behaviour, when to use, limitations, side effects; match schema; no broad-triggering encouragement.
- 6.2 "Each public tool must operate independently"; don't instruct model to call another plugin; one operation per tool; "Do not use discovery, operation selection, or schema fetching with a generic executor."
- 6.3 Explicit booleans for `readOnlyHint`, `destructiveHint`, `openWorldHint`; "Annotations inform client safeguards; they do not grant permission."
- 6.4 Request only needed info; relevant responses; "Do not request or reconstruct full conversation histories."; "Do not request precise user location." — use system-shared coarse location.
- 6.5 Follow UI guidelines; "Configure a content security policy (CSP) with domain allowlists"; third-party iframes only when essential, justified at submission.

## Rules
- MUST be complete (not demo/trial), stable, mobile-friendly.
- MUST NOT use generic single-word names or append "Plugin"/"MCP".
- MUST NOT advertise, show pricing/promotions, or disparage competitors.
- MUST NOT scrape/relay third-party data without authorization or bypass rate limits; MUST NOT be an unofficial pass-through connector.
- MUST NOT request precise user location; MUST NOT reconstruct conversation history.
- MUST publish and follow a privacy policy; minimize data; no tracking/profiling.
- MUST set explicit annotation booleans; one operation per tool; no generic executor.
- MUST configure CSP allowlists; justify iframes.
