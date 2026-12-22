# Brainstorm plugin use cases

- URL: https://developers.openai.com/plugins/plan/use-case
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-14 21:29 UTC)
- Note: summarized by the fetch tool, not verbatim.

## Intro
Name, description, skills, tools and product connection set expectations; "Your implementation should cover those expectations or have a deliberate reason not to." Skill → guidable workflows; MCP server → live data, auth, controlled tools, your infra; UI → only when visual interaction materially improves the workflow.

## Start from user expectations
Imagine a user who installed it but never read docs. Sources: tasks in your product, interviews, support requests, search queries, feature requests, common terms, workarounds that copy data, plugin name/listing/starter prompts. Include direct ("Show my Acme launch board") and indirect ("What is blocking the launch?") requests.

## Build a use-case inventory
Fields per use case: **User goal**, **Example requests**, **Expected result**, **Required context**, **Plugin capability** (skill vs MCP tool), **Safety boundary** (expose data, change state, spend money, affect another person?), **Support decision** (v1 / defer / exclude). Group requests with the same goal (e.g. "List my open tasks", "What do I need to do today?", "Show overdue work" = one use case, different filters).

## Check coverage
1. Each supported use case has a complete path from request to useful result.
2. Identify missing skills, tools, data, permissions, error states.
3. Find tools exposing technical operations without completing a recognizable user goal.
4. Write actions include "appropriate authorization and confirmation."
5. Plugin can explain what it cannot do and offer a useful next step.
- Plugin "should not imply broad capability while supporting only a narrow slice."

## Document intentional exclusions
Reasons: safety/privacy risk; API doesn't support reliably; permissions can't be verified; result would be misleading without info the plugin can't access; out of scope for v1 (listing sets expectation). "Record these decisions." They "should inform skill boundaries, tool descriptions, refusal behavior," test cases and listing copy.

## Turn use cases into build decisions
Smallest implementation per use case: skill / MCP server / UI (inspect, compare, edit, confirm, navigate). Keep the inventory as a **test plan** (direct, indirect, edge-case, out-of-scope requests). Next: Define tools.

## Rules
- SHOULD: "Your implementation should cover those expectations or have a deliberate reason not to."
- MUST NOT: "Do not limit the brainstorm to workflows that fit your current API."
- SHOULD: "Include direct requests that name your plugin and indirect requests that state the goal."
- SHOULD: write actions need "appropriate authorization and confirmation."
- SHOULD: explain what it cannot do + offer a next step.
- SHOULD NOT: "imply broad capability while supporting only a narrow slice."
- SHOULD: "Record these decisions" (exclusions) and use inventory as test plan.
