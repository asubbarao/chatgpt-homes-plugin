# Define tools

- URL: https://developers.openai.com/plugins/plan/tools
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-15 15:15 UTC)
- Note: summarized by the fetch tool, not verbatim. No code samples.

## Map use cases to tools
- Each tool serves a user goal; separate reads from writes. Don't mirror an internal API.
- Checklist: write expected outcome; list required info; identify reads/writes/external actions; group coherent operations; split by permission, risk or confirmation needs.
- Example tools: `list_projects`, `get_project`, `create_project`, `update_project`, `archive_project`.

## Define each contract
- Fields: Name, Title, Description, Input schema, Output schema, Authorization, Side effects, Failure behavior.
- "Use explicit inputs" — don't rely on the model guessing identifiers or account scope.
- Return stable identifiers + enough structured data for follow-up calls.
- Don't return secrets, access tokens, internal diagnostics, unnecessary personal data.

## Write descriptions for selection
- Describe user intent, not implementation: what it does, when to use, how it differs from similar tools, key limits/prerequisites. Avoid repeating the name or internal service terms.

## Plan safety annotations (MCP `ToolAnnotations`)
- `readOnlyHint`: `true` only when the tool cannot change state.
- `destructiveHint`: `true` when outcomes may be irreversible or hard to reverse.
- `openWorldHint`: `true` when accessing the public internet or open-ended external entities; a bounded private account/workspace isn't open-world just because externally hosted.
- Annotations don't replace server-side authorization, input validation, or confirmation.

## Check coverage and boundaries
Every use case has a path; no tools without a use case; reads exist before writes; unsupported requests get a clear limitation; no overlapping descriptions. Next: test contracts with representative, invalid, unauthorized inputs.

## Rules
- MUST NOT: "Do not mirror an internal API."
- SHOULD: separate operations with different permissions/risk/confirmation.
- MUST: "Use explicit inputs."
- SHOULD: return stable IDs and structured data for follow-ups.
- MUST NOT: return secrets, tokens, internal diagnostics, unnecessary personal data.
- SHOULD: descriptions = user intent, when to use, how differs; avoid repeating name / internal jargon.
- MUST: annotations reflect actual behavior (`readOnlyHint` only if cannot change state, etc.).
- SHOULD: avoid overlapping tool descriptions; unsupported requests → clear limitation.
