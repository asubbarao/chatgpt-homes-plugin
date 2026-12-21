# ChatGPT Home Search

Help people find US homes through conversation, including homes that may be off the market. A user should be able to explain what matters, see why a home fits, and refine the search without repeating earlier requirements.

## Run the starter

With [uv](https://docs.astral.sh/uv/) installed, run `uv run --locked python server.py` from the project root. Connect a local MCP client to `http://127.0.0.1:3000/mcp` using Streamable HTTP.

The `search_homes` tool uses three fictional homes. It filters by city, state code, minimum bedrooms, maximum estimated value in USD and required features. All requested features must match.

## Try a conversation

> Show me homes with a garage in Portland, Oregon worth up to $500,000.

Both Maple Cottage and Alder Townhouse qualify. Try adding a constraint.

> Which ones have a fenced yard?

Only Maple Cottage qualifies. Lowering the budget to $400,000 should return zero results. Ask which requirement the user wants to change.

## Next steps

Connect a US property data source, cite the evidence for each match and flag unknown details. Expose the MCP endpoint over HTTPS for ChatGPT and test follow-up searches in a conversation.
