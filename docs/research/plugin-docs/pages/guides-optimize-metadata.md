# Optimize metadata

- URL: https://developers.openai.com/plugins/guides/optimize-metadata
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-17). Model-made extraction.

## Why metadata matters
- ChatGPT and Codex use names, descriptions and parameter docs to decide when to call a tool; good metadata raises recall and cuts accidental activations. "Treat metadata like product copy."

## Gather a golden prompt set
- Direct prompts (name product/data source); indirect prompts (describe outcome); negative prompts (built-in or other tools should handle). Document expected behaviour per prompt (call tool / do nothing / alternative). Reuse for regression.

## Draft metadata that guides the model
- Name: domain + action, e.g. `calendar.create_event`.
- Description: start "Use this when…"; call out disallowed cases ("Do not use for reminders.").
- Parameter docs: describe each argument, examples, allowed values (enums) for constrained inputs.
- `readOnlyHint: true` for retrieve/compute-only tools (must never create/update/delete/send outside the conversation).
- `destructiveHint: false` for tools that don't delete/overwrite user data.
- `openWorldHint: true` when accessing the public internet or open-ended external entities (incl. read-only web search); `false` for bounded private account/workspace even if externally hosted.

## Evaluate your custom MCP server
1. Connect the custom MCP server in ChatGPT and install the plugin.
2. Run golden prompts; record tool selected, arguments, whether the component rendered.
3. Measure precision (right tool ran?) and recall (ran when it should?). Fix wrong picks by stressing intended scenario or narrowing scope.

## Iterate methodically
- "Change one metadata field at a time"; timestamped log of revisions + results; share diffs with reviewers; re-evaluate each revision.
- "Aim for high precision on negative prompts before chasing marginal recall improvements."

## Production monitoring
- Review tool-call analytics weekly; spikes in "wrong tool" confirmations signal drift; collect feedback; replay prompts after adding tools/changing structured fields.

## Rules
- SHOULD build a golden prompt set (direct/indirect/negative) with expected behaviour.
- SHOULD name tools domain+action; descriptions start "Use this when…" and list disallowed cases.
- SHOULD document every parameter with examples and allowed values.
- MUST set annotations accurately (readOnly only if never writes).
- SHOULD change one field at a time; prioritise negative-prompt precision.
