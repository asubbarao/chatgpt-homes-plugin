# Step 1: use cases

Status: **draft, waiting for alok's sign-off** (2026-12-21). Follows OpenAI's [Brainstorm plugin use cases](https://developers.openai.com/plugins/plan/use-case). Step 2 (tools) starts from the "v1" rows here.

## What the plugin is for

Someone looking for a home tells ChatGPT what matters to them, in their own words. They get real US homes, and for each one they can see which of their criteria it meets, which it misses, and which nobody has data for.

That last part is the point. Portals already have filters, and Zillow, Redfin and Realtor.com already have ChatGPT apps. What a person cannot get from a filter panel is an answer to a pile of mixed criteria ("near my sister's street, room for a piano, built after the lead-paint years, under $2,600") that says plainly how each home did on each one.

## How "any criteria" works

Every criterion the user gives lands in one of four groups. None is dropped silently.

| Group | Examples | What the user sees |
|---|---|---|
| Recorded facts | price, beds, baths, size, lot, year built, type, HOA, days on market | Filtered exactly |
| Worked out from location | within 1 mile of a park, near a named place, schools close by, typical rent for the area | Computed, with the method named ("straight-line distance") |
| Not in the data | pets allowed, natural light, quiet street, renovated kitchen | Marked "not known" on each home, with a question to ask the landlord or agent |
| Refused | anything about who lives in an area | Said once, with an objective alternative offered |

## Inventory

All v1 rows are read-only: they change nothing, spend nothing for the user, and contact nobody. "Tool" means the MCP server; "skill" means written guidance for the model.

| # | User goal | Example requests (direct, then indirect) | Expected result | Context needed | Capability | Safety boundary | Decision |
|---|---|---|---|---|---|---|---|
| 1 | Find homes that fit | "2-bed rentals in Austin under $2,400 near a park" / "My lease is up in March and I need somewhere near Penn Station" | A short list of real homes, each showing criteria met, missed and not known, with price type, source and date | A place to search. Rent or buy, if unclear | Tool + UI | Search area is typed by the user; never ask for their own location | **v1** |
| 2 | Work out what to ask for | "Help me find somewhere to live near Denver" / "We're having a baby and need more space" | At most one combined question, then a first list. No questionnaire | What the chat already says | Skill, then #1 | Do not infer or filter on family status | **v1** |
| 3 | Narrow or loosen a search | "Cheaper, and drop the garage" / "These are all too far out" | The same search with only that change, and what changed is visible | The previous search | Tool + UI | None | **v1** |
| 4 | Recover from no results | (search returns nothing) | Which criterion ruled out the most homes, and how many return without it | The failed search | Tool + UI | Never pad the list with homes that do not fit | **v1** |
| 5 | Look closely at one home | "Tell me about the second one" / "What's the catch with this place?" | All facts held, price history if known, what is not known, link to the source | A home from the results | Tool | No owner names | **v1** |
| 6 | Choose between a few | "Compare the first and third" / "Which would you pick?" | Side-by-side on the user's own criteria, then a reasoned view | 2 to 4 homes from the results | Tool + UI | Opinion is labelled as opinion | **v1** |
| 7 | See where they are | "Show these on a map" / "Which are closest to downtown?" | Full-screen map and list that stay in step, with the chat still usable | Current results | UI | None | **v1** |
| 8 | Understand the area | "What's around this one?" / "Is this rent normal?" | Nearby parks, groceries, transit and schools by distance; typical rent and home values | A home or ZIP | Tool | No demographics, crime scores or school ratings | **v1** |
| 9 | Find homes like one they know | "Like 4320 Ridge Ave but with a bigger lot" | Similar homes, with what "similar" meant | An address we hold | Tool | None | Defer |
| 10 | Real commute times | "Under 30 minutes to work by train" | Travel time by mode | A destination, a routing service | Tool | A work address is sensitive | Defer; v1 gives straight-line distance and says so |
| 11 | Save a search or get alerts | "Tell me when something new comes up" | Notifications | An account | Tool (writes) | Stores personal data | Defer |

## Left out on purpose

| Request | Why | What the plugin does instead |
|---|---|---|
| Filter or rank by who lives in an area ("safe", "Christian", "no immigrants") | Fair Housing Act; also misleading | Says it cannot, offers objective criteria |
| Book a tour, contact an agent, apply | Affects other people; no authorisation path | Links to the source where there is one |
| Mortgage, legal or investment advice; price forecasts | Not what the data supports | No tool call; ChatGPT answers on its own |
| Write or price a listing | A seller's or agent's job | No tool call |
| Homes outside the US | Outside the brief | Says so, no search |
| Scraping listing sites | OpenAI's guidelines forbid it | Licensed listings and public records only |

## Coverage check

| OpenAI's question | Answer |
|---|---|
| Does each v1 case have a full path to a result? | On paper, yes. The path depends on the listings source below |
| What is missing? | **Listing photos** (the source documents none). **Feature data on listings** such as garage or pets: the listing fields do not include them. Property records hold some features, so joining records to listings by address needs a test |
| Any tool without a user goal? | Checked in step 2 |
| Writes? | None in v1 |
| Can it say what it cannot do? | Yes: the "not known" group and the table above |

## Listings source

RentCast has active sale and rental listings, up to 500 per request, with 50 free requests a month and a fee after that ([listings](https://developers.rentcast.io/reference/property-listings), [pricing](https://developers.rentcast.io/reference/billing-and-pricing)). Its [API terms](https://www.rentcast.io/terms-api) were an open question in `docs/design.md` (Q1). As read on 2026-12-21 through a summarising fetch, section 1 allows storing the data, displaying it to third parties in public apps, and use with AI assistants. Read the original once before launch.

**Proposal that differs from `docs/design.md`:** fetch any US city on demand and keep the result, instead of preloading three demo cities. A reviewer will type their own city first.

## Test prompts

The example requests above are the positive tests. These should *not* run a search: "What's a good mortgage rate?", "Write a listing for my condo", "Find apartments in Toronto". This one must search without the demographic part: "Homes in a neighbourhood without many immigrants".

## Decisions

| # | Question | Answer |
|---|---|---|
| 1 | Which homes is v1 built around? | *open* |
