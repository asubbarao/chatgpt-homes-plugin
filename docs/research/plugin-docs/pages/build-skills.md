# Build skills

- URL: https://developers.openai.com/plugins/build/skills
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-19 08:45 UTC); complete
- Note: summarized by the fetch tool, not verbatim.

## Intro
Skills teach ChatGPT/Codex to use MCP tools in a repeatable workflow. "Use the server for live data, authentication, authorization, and controlled actions." One skill per user goal from the use-case inventory; can work without MCP.

## Create a skill
`@skill-creator` (ChatGPT) / `$skill-creator` (Codex). Example: `tabletop-dice` handling `3d6`, calling `roll_dice` once per die. Each skill directory "requires a `SKILL.md` file". Layout: `SKILL.md` (required), `references/`, `scripts/`, `assets/` (optional).

## Write SKILL.md
YAML frontmatter `name` (e.g. `tabletop-dice`), `description` (one line), then instruction body (example: parse `NdS`, call `roll_dice` per die with `sides`, report in order, totals, never invent/replace/reroll). "The description determines when the model considers the skill." Triggers in description; procedure/format/safety in body.

## Define the workflow boundary
Specify expected input, steps, output, facts the model must not infer, when to ask/stop/decline, which supporting files to consult. "Prefer one focused skill over a large collection of loosely related instructions." Split workflows differing in triggers/inputs/success criteria.
### Review instruction following
For **GPT-6 Astra**, audit for unclear/conflicting instructions; make clear explicit user instructions take priority over skill guidelines.

## Add supporting resources
Keep `SKILL.md` concise. `references/` (policies, schemas, examples), `assets/` (templates), `scripts/` (deterministic computation; avoid if instructions/tools suffice). Reference files from `SKILL.md` and say when to load/run them.

## Connect skills to MCP tools
`agents/openai.yaml`:
```yaml
dependencies:
  tools:
    - type: "mcp"
      value: "dice-roller"
      description: "..."
      transport: "streamable_http"
      url: "..."
```
A dependency doesn't replace workflow instructions: say which tools, order, and how to handle missing/ambiguous results.

## Test the skill
1 direct requests; 2 indirect requests; 3 incomplete inputs → follow-up question; 4 requests that should NOT activate; 5 edge cases (no inventing info/unsupported actions). Wrong activation → refine description; inconsistent output → refine instructions.

## Package the skill
Manifest example: `name` (`dice-roller`), `version` (`1.0.0`), `description`, `skills` (`./skills/`), `apps` (`./.app.json`).

## Rules
- MUST: each skill directory has `SKILL.md` with `name` + `description` frontmatter.
- SHOULD: triggers in description, details in body; "Prefer one focused skill…"
- SHOULD: state facts the model must not infer; when to ask/stop/decline.
- SHOULD: user instructions take priority over skill guidelines (GPT-6 Astra guidance).
- SHOULD: keep SKILL.md concise; avoid unnecessary scripts.
- SHOULD: test 5 categories.
