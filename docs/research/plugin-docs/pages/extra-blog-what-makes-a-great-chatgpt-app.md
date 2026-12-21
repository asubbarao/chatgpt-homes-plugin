# What makes a great ChatGPT app (blog, extra — linked from plugin-guidelines)

- URL: https://developers.openai.com/blog/what-makes-a-great-chatgpt-app
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-11-28). Model-made extraction.

- Not a copy of your product: capabilities the model calls mid-conversation; pick what you do best.
- Know / Do / Show: new context, actions, better UI (shortlists, comparisons, tables, charts). Must serve at least one.
- Turn jobs into a few clearly named operations, e.g. **`search_properties`**; summarize the app in one sentence.
- Vague intent (example literally "Help me figure out where to live"): use thread context, ask one or two clarifying questions at most, produce something concrete fast; no long onboarding questionnaire.
- Specific intent: parse it, don't make user repeat, focused structured results, optional refinements.
- No brand awareness: one-line role explanation, useful first response, clear next step.
- Build for model + user: clear names, required vs optional fields; no "blob" params; don't ask for whole conversation; stable schemas, IDs, brief summary + machine-friendly list; withhold internals; explain sensitive collection in one sentence.
- Ecosystem: small focused actions; reusable outputs with stable IDs; avoid tunnel-like flows; hand control back.
- Example cited: **Zillow** — live listing search, filters, rich property details in chat, fullscreen mode.
- Pre-ship checklist: new powers; focused surface; first interaction (vague + specific); model-friendliness; evaluation (positive/negative/edge; beat ChatGPT without app?); ecosystem fit.
