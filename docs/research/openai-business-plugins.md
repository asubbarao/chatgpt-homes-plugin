# OpenAI business plugins: research brief for a "find US homes" ChatGPT plugin

Compiled 2026-12-21. Sources were read with WebFetch between 2026-12-06 and 2026-12-21 (cached copies, retrieval dates noted where the tool gave them). Every claim has a URL next to it. Anything marked **(inferred)** is my reading and was not stated in a source.

Starting page: https://openai.com/business/plugins/ (retrieved 2026-12-20)

---

## 1. What "plugins" are in ChatGPT today (Dec 2026)

**Definition.** "Plugins are the packages people discover, install, share, and publish in ChatGPT and Codex." — https://developers.openai.com/plugins/concepts/plugins

**Parts of a plugin** (https://developers.openai.com/plugins/concepts/plugins, https://developers.openai.com/plugins):
- **Skills**: a folder with a `SKILL.md` file plus optional scripts, references, templates or assets. A skill says when to use a workflow, what its steps are, and what success looks like.
- **MCP server** (optional): exposes tools with input and output schemas, handles auth, returns structured results, and can carry UI resources.
- **Optional UI**: "Custom UI is not required for an MCP server." ChatGPT supports the open **MCP Apps** UI standard plus optional ChatGPT-specific extensions.
- **Lifecycle hooks**: these run in Codex only.
- The docs list four shapes: skills only, MCP only, skills + MCP, or MCP + UI. They advise starting with "the smallest shape that fits."

**How plugins relate to apps and connectors** (help center, "Plugins in ChatGPT", https://help.openai.com/en/articles/20001256-plugins-in-chatgpt): an **app** "connects ChatGPT to a service, such as Slack." A **plugin** "brings apps and skills together for a task." A plugin can include skills, connected apps, app templates and extensions. The page does **not** say that apps were renamed to plugins.

**Timeline (dated sources):**
- 2025-10-06: OpenAI launches "apps in ChatGPT" and the **Apps SDK** (preview, built on MCP). Launch partners were Booking.com, Canva, Coursera, Expedia, Figma, Spotify and **Zillow**. It was available to logged-in users outside the EEA, Switzerland and the UK on Free, Go, Plus and Pro. An update on 2025-11-13 added Business, Enterprise and Edu in preview. — https://openai.com/index/introducing-apps-in-chatgpt/
- 2025-12-17: app submissions open, an in-ChatGPT app directory launches (tools menu or chatgpt.com/apps), and monetization is limited to linking out for physical goods. — https://openai.com/blog/developers-can-now-submit-apps-to-chatgpt
- 2026-02-22: ChatGPT is "fully compatible with the MCP Apps spec." — https://developers.openai.com/plugins/changelog
- 2026-03-25: "Approved Apps SDK integrations can be distributed as Codex plugins. At launch, plugins were available only in Codex." — https://developers.openai.com/plugins/changelog
- By Dec 2026, ChatGPT and Codex share **one plugin directory**, and the developer docs live under `/plugins`. — https://developers.openai.com/plugins/concepts/plugins
- 2026-11-30: remote MCP app widgets move to origins derived from the MCP server URL, and allowlists must be updated before Dec 15. — https://developers.openai.com/plugins/changelog
- I did not find the exact date plugins reached ChatGPT itself, as opposed to Codex. The changelog has no "rename" entry. **(gap)**

**Practical reading (inferred):** for a ChatGPT home-search experience, a "plugin" means an MCP server with tools and an MCP Apps UI widget, optionally packaged with a skill that holds search playbook instructions. The "Apps SDK" name lives on in the docs (`@openai/apps-sdk-ui`, the `openai-apps-sdk-examples` repo).

## 2. How end users discover, install, invoke and use plugins

**Discovery and install:**
- Users open **Plugins** in the ChatGPT sidebar (web, desktop, mobile). The directory has tabs for Public/OpenAI, Your workspace, Personal and Installed. They select **Install plugin**, then **Connect** for any app that needs account authorization. — https://help.openai.com/en/articles/20001256-plugins-in-chatgpt, https://learn.chatgpt.com/docs/plugins
- Some plugins ask for MCP auth at install time and others at first use. "Sign in with ChatGPT" is in beta for a few partners. — https://learn.chatgpt.com/docs/plugins
- From the earlier "apps" era (2025-12-17): users could browse the directory, search, **@-mention** an app, pick it from the tools menu, or follow deep links from other platforms. — https://openai.com/blog/developers-can-now-submit-apps-to-chatgpt
- After OpenAI approves a plugin, the developer must **publish it themselves**. It can then be found by direct link or name search. **Main-page placement is chosen by OpenAI and developers can't request it.** — https://developers.openai.com/plugins/deploy/app-review
- "Desktop only" plugins don't run on the web or mobile. — https://help.openai.com/en/articles/20001256-plugins-in-chatgpt

**Invocation:**
- "ChatGPT uses installed plugins automatically when relevant." Users can also @-mention a plugin, select **+** and type its name, or choose **Plugins** in the composer. — https://help.openai.com/en/articles/20001256-plugins-in-chatgpt
- Starting a message with the app's name works too: "Zillow, show me homes for sale in Kansas City." ChatGPT can also suggest Zillow when someone is talking about buying a home. — https://openai.com/index/introducing-apps-in-chatgpt/, https://www.zillow.com/news/zillow-becomes-first-real-estate-app-in-chatgpt/
- Start a new chat after installing, because bundled skills appear only in new chats. — https://learn.chatgpt.com/docs/plugins
- The model chooses tools based on their **metadata** (names, descriptions, parameter docs). — https://developers.openai.com/plugins/guides/optimize-metadata

**UI surfaces** (https://developers.openai.com/plugins/concepts/ui-guidelines):

| Mode | Intended use (per OpenAI) | Key rules |
|---|---|---|
| **Inline card** (default) | A single action or decision, or small structured data such as a map, summary or status | At most 2 actions (1 primary). No tabs, deep navigation or nested scrolling. Don't duplicate ChatGPT features. |
| **Inline carousel** | A small list of similar, visually rich items (the examples are restaurants and events) | **3–8 items**. Each item needs an image, a title, metadata, an optional badge and one CTA. Text is limited to 2–3 lines (the page contradicts itself). |
| **Fullscreen** | Rich tasks. The page explicitly names "an interactive map with pins" and browsing detailed content like **real estate listings** | A system close button. The ChatGPT composer stays overlaid so users can keep chatting. |
| **Picture-in-picture** | Ongoing or live sessions that run alongside the chat | Pinned while active and updated through the composer |

- A follow-up text reply after a widget should be short and **should not repeat the card**. — same page
- Visual rules: system fonts only, system colors for text and backgrounds, brand accent only on icons, badges and primary buttons. **No logo in the response**, because ChatGPT appends your logo and name. WCAG AA contrast, alt text on every image, and a narrow CSP allowlist. — same page
- Technical side: tools link to UI through `_meta.ui.resourceUri`, with resource MIME `text/html;profile=mcp-app` and `ui://` URIs. The bridge is `ui/*` JSON-RPC over postMessage, with `window.openai` aliases (`toolInput`, `toolOutput`, `callTool`, `sendFollowUpMessage`, `widgetState`/`setWidgetState`, `requestModal`, `requestCheckout`, `uploadFile`, ...). Data tools return `structuredContent` and no resourceUri. Only "render" tools attach UI. — https://developers.openai.com/plugins/build/chatgpt-ui (I read only the first 100k of 120k characters; I did not find `requestDisplayMode`/`openExternal` in the part I read, although the changelog mentions `openExternal`.)
- Changelog details that matter for UX: `scrollToBottom` for follow-ups, `requestModal` can switch templates, and tool input reaches the widget only after user approval. Since 2026-06-12, users choose when connected apps ask for permission. — https://developers.openai.com/plugins/changelog

## 3. What businesses and admins get

- **Workspace control:** admins choose which plugins and connected apps are available, and can limit access by role or group on eligible plans. Some connections need admin setup or approval. Apps can be restricted to **read-only**, with specific actions enabled and approval required before ChatGPT reads or writes. Enterprise and Edu add RBAC. — https://openai.com/business/plugins/
- **Admin console > Plugins:** permissions include Use, Upload, Create plugins with MCPs, Share, and Publish to workspace. Each plugin can be set to "Available" or "Installed" (pre-installed). Admins can change up to 25 plugins at once, sync GitHub marketplaces, and use custom roles on Enterprise and Edu. — https://help.openai.com/en/articles/20001256-plugins-in-chatgpt
- **Private plugins:** organizations can build plugins only their workspace can access, or submit customer-facing plugins for public listing. — https://openai.com/business/plugins/
- **Data:** on Business, Enterprise and Edu, OpenAI does not train on data from connected apps by default, and connected services keep their own terms. — https://openai.com/business/plugins/ (pointing to https://openai.com/business-data/, which I did not fetch)
- **Developer analytics** (beta, OpenAI Platform > Plugins): installs, weekly active users, week-1 retention, and an activation funnel (installed → account connected → first successful use). Per tool: calls, unique users, success and error rates, and latency up to P99. Skill invocations, an auth error rate and CSV export are also available. Data refreshes daily. **No discovery insights yet** and no comparison with other plugins. — https://developers.openai.com/plugins/deploy/analytics
- **Monetization:**
  - External checkout on your own domain (generally available, physical goods only).
  - Saved-payment-method checkout.
  - The `requestCheckout` ChatGPT payment sheet (private beta; PSPs Adyen, Checkout.com, Fiserv, PayPal, Stripe, Worldpay).
  - Guidelines ban ads, showing subscription plans, upselling, and digital goods.
  - Sources: https://developers.openai.com/plugins/build/monetization, https://developers.openai.com/plugins/plugin-guidelines
- **Pricing and availability:** availability "depends on the plugin, your plan, and workspace settings." No plugin-specific price is listed. — https://openai.com/business/plugins/

## 4. Named partners and example plugins (real-estate focus)

**On the business plugins page:** Slack, Gmail, GitHub, HubSpot, Figma, Adobe, Salesforce, Outlook Email and Calendar, Databricks, Canva, Snowflake, Google Drive and Calendar, SharePoint, Teams, BigQuery, ClickHouse and Box. There are also task bundles: Marketing, Sales, Data, Product Design and **Real Estate Agent**. — https://openai.com/business/plugins/

**"Real Estate Agent" plugin (made by OpenAI, Productivity category):** — https://openai.com/business/plugins/real-estate-agent/
- It is aimed at agents, not buyers.
- **Skills:** Build a client site, Create marketing materials, Draft a listing, Follow up with leads/CRM, **Property & Market Brief**, Track deal deadlines, Virtually stage a room.
- **Connected apps:** Follow Up Boss, Cloze, BoldTrail, Lofty, Client Keeper, **Zillow**, Docusign, BoldTrail BackOffice, and 17 more.
- **Sample prompt:** "Build a buyer website from three listings and a wish list, comparing price, commute, and must-have features."
- **Why it matters (inferred):** it shows OpenAI's own pattern, a plugin built as a skills bundle on top of a third-party listings app (Zillow), with no listing data of its own.

**Consumer home-search apps in ChatGPT:**
- **Zillow** (launched 2025-10-06, first real-estate app):
  - Invoked by name or suggested by ChatGPT.
  - Shows for-sale and rental listings with photos, maps, details and prices, styled like Zillow and sorted the way Zillow sorts. Built-in filters cover location and for-sale vs. rent. Users narrow results by chatting.
  - Tour, agent and financing requests open Zillow.com in one click.
  - Available in the US on Free, Plus and Pro.
  - Source: https://www.zillow.com/news/zillow-becomes-first-real-estate-app-in-chatgpt/
- **Zillow data governance** (2025-10-09):
  - Listings come from Zillow's MLS agreements, and Zillow says the app is IDX-compliant.
  - OpenAI gets **no MLS feed**. ChatGPT sends a query, and the results render only inside Zillow's widget. ChatGPT keeps no record of them, and OpenAI can't train on IDX data.
  - Zillow gets limited query context and no personal information.
  - Broker and MLS attribution and disclosures are shown.
  - The app defaults to for-sale listings, and area carousels can show both for-sale and rentals.
  - New construction, StreetEasy and Canadian listings were not included at launch.
  - Source: https://www.zillow.com/news/how-zillows-app-in-chatgpt-expands-listing-reach-and-protects-industry-rules/
- **Redfin** (2026-02-06):
  - Users connect it through Settings > Apps. Listings are "updated directly from the MLS."
  - Natural-language criteria work, such as "homes within 10 miles of a hospital" or "fenced in backyards with a pool."
  - Users refine without re-entering criteria, and follow-ups can cover neighborhoods, commute times and price history.
  - CTAs: tour, Redfin agent, financing.
  - Source: https://www.redfin.com/news/redfin-debuts-its-home-search-app-in-chatgpt/
- **Realtor.com** (2026-03-30):
  - Features an affordability calculator and conversational budgeting, neighborhood discovery, and turning general questions into search criteria.
  - ChatGPT shows **only a preview** of property details, and users go to Realtor.com for the full listing, an agent or a tour.
  - The industry worries about MLS licensing, and Realtor.com says MLS data is not used for training.
  - Source: https://www.realestatenews.com/2026/03/30/realtor-com-the-latest-portal-to-launch-search-app-in-chatgpt
- **Apartments.com** (article dated 2026-06-17 says "coming soon"; a related link dated 2026-08-10 says "now available"):
  - Photos, videos and virtual tours, unit-level pricing and availability, and floor-plan matching.
  - Property placards plus a map.
  - Leads go out without leaving ChatGPT (call, message, schedule a tour).
  - Ranking follows the property's paid advertising package.
  - Source: https://www.apartments.com/grow/learning-center/chatgpt-app

**What these do well:**
1. They support conversational refinement without re-entering criteria (Redfin).
2. They use a map plus photo-led cards (Zillow, Apartments.com).
3. They show attribution and required disclosures (Zillow).
4. They turn fuzzy goals into structured criteria, with budget and affordability folded in (Realtor.com).
5. They answer follow-ups on commute, neighborhood and price history in the same chat (Redfin).
6. Each has a clear single next step (tour or agent).

All of these come from the sources above. Ranking them as strengths is my judgment **(inferred)**.

## 5. Implications for a "find US homes" plugin (take-home)

Direct requirements (cited):
- **Data source must be authorized.** "Developers must not scrape sites or integrate third-party APIs without authorization. Unofficial connectors are not approved." — https://developers.openai.com/plugins/plugin-guidelines. Scraping Zillow or Redfin is therefore out. Use a licensed or open dataset, or a listings API you are allowed to use **(inferred application)**.
- **Location:** "rely on system-shared coarse location. Do not request precise user location." — same page
- **Minimum data:** no "just in case" fields. Tools return only what the request needs, with no internal IDs, secrets or unneeded personal data. — https://developers.openai.com/plugins/plugin-guidelines, https://developers.openai.com/plugins/deploy/app-review
- **Tools:**
  - One operation per tool. Names should be human-readable verbs. Descriptions should start with "Use this when…" and state the disallowed cases.
  - Set `readOnlyHint`, `destructiveHint` and `openWorldHint` explicitly. A search tool is read-only. Whether it is open-world depends on the data source **(inferred)**.
  - Keep reads separate from writes. Return stable IDs for follow-up calls.
  - Sources: https://developers.openai.com/plugins/plan/tools, https://developers.openai.com/plugins/guides/optimize-metadata
- **Value beyond native ChatGPT:** plugins must offer "functionality not natively supported," and trial or demo plugins are not accepted for the directory. — https://developers.openai.com/plugins/plugin-guidelines. A take-home demo will likely be shown through developer mode or a direct connection rather than a public listing **(inferred)**.
- **Audience:** content must suit ages 13–17, with no ads and no upsell. — same page
- **Review:**
  - Needs a public HTTPS MCP endpoint, verified identity, privacy policy, logo, test prompts with expected responses, and a demo account without MFA if auth is required.
  - Mismatched tool hints are a common rejection reason.
  - Source: https://developers.openai.com/plugins/deploy/app-review
- **Display choices:** OpenAI names "an interactive map with pins" and "real estate listings" as **fullscreen** use cases. **Carousels** hold 3–8 items with an image, title, metadata and one CTA. **Inline cards** suit a single home or decision. — https://developers.openai.com/plugins/concepts/ui-guidelines
- **Text after a widget:** keep the model's reply short and don't repeat the cards. Don't put your logo in the response. Use system fonts and colors. — same page

Design suggestions grounded in the above (all **inferred**):
1. **Turn any criteria into a structured query, and show it.** Pull budget, beds and baths, property type, location or radius, and "soft" criteria (yard, pool, near a hospital, commute, schools) into an explicit filter set. Show the filters as editable chips so users can see what the plugin understood. Redfin and Realtor.com lean on this.
2. **Keep criteria across turns.** Store the active search in `widgetState` or server-side so "cheaper", "add a garage" or "only 2 of these" refine the search without restating it.
3. **Use display modes for their jobs:** an inline carousel of 3–8 top matches, a fullscreen map with pins plus a list for browsing, and an inline card for one home's detail or a comparison.
4. **Explain each match.** A badge or line such as "Matches 5/6: pool ✓, yard ✓, <30 min to X". This uses the LLM for something portals' filters can't do.
5. **Separate data tools from render tools** (`search_homes` returns structuredContent, a render tool attaches UI). The model can then reason over results, compare them, or answer "which has the lowest HOA?" without a new UI. This follows the chatgpt-ui guidance.
6. **Write tool metadata for both direct and indirect prompts**, and build a golden prompt set: direct ("Find me 3-bed homes in Austin under $500k"), indirect ("we're having a baby and need more space near Denver"), and negative ("what's a mortgage?" should not trigger search).
7. **Fair housing (inferred, not in OpenAI's guidelines):** don't filter or rank by protected-class proxies such as "family-friendly" or a neighborhood's demographics. Reframe as objective criteria (schools, crime data with sources, commute). The Fair Housing Act risk is real for US housing ads and search. OpenAI's plugin guidelines say nothing specific about housing.
8. **Attribution and freshness:** show the source and "last updated" for each listing, as Zillow does with broker and MLS attribution, and handle no-results and stale data gracefully.
9. **One clear next step for each home**, such as opening the listing source or saving or comparing, with no in-chat checkout (the guidelines forbid linking straight to checkout for non-physical goods, and ads).
10. **Pitfalls:**
    - Too many actions on an inline card (the limit is 2).
    - Nested scroll in a card.
    - Custom fonts or colors.
    - A long text reply that duplicates the carousel.
    - Requesting precise location.
    - Scraping portals.
    - Returning bulky raw listing JSON to the model.
    - Vague tool descriptions that cause wrong-tool calls.

## 6. Open questions / not verified

- The exact date and announcement for **plugins in ChatGPT** (rather than Codex) and how "apps" became "plugins". The changelog shows Codex-only plugins on 2026-03-25 and no rename entry. The help center treats apps as one part of plugins.
- `help.openai.com/en/articles/11509118` (admin controls) failed to load, so the admin details come from openai.com/business/plugins and help article 20001256.
- `https://openai.com/business-data/` and `/plugins/guides/security-privacy` were not fetched.
- The last ~20k characters of `/plugins/build/chatgpt-ui` were not read. I couldn't confirm the current `requestDisplayMode`/`openExternal` API names or the CSP config keys.
- The `/plugins/build/examples` page links only the Pizzaz demo (https://github.com/openai/openai-apps-sdk-examples). I didn't check that repo for a map or listings example.
- I didn't verify whether developer mode or unlisted plugins are available on the evaluator's plan for demoing a take-home. Plan and region availability "depends."
- Zillow and Redfin's UX details come from their own press posts, not from hands-on use. I could not confirm whether they use carousel, fullscreen or PiP.
- The "Real Estate Agent" plugin page lists 25 connected apps but names only 8.
- WebFetch summaries come from a small model reading the page. Exact quotes should be checked against the live pages before they're cited in a deliverable.
