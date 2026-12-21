"""Adapt DuckDB MCP's text results for the ChatGPT Apps interactive view."""

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from mcp import types
from mcp.server.lowlevel import Server
from mcp.server.lowlevel.helper_types import ReadResourceContents
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings
from starlette.applications import Starlette
from starlette.routing import Route

from backend import call_search, mcp_request, open_backend
from models import SearchQuery, SearchResults


WIDGET_URI = "ui://homes/results.html"
WIDGET_MIME = "text/html;profile=mcp-app"
WIDGET_META = {"ui": {"prefersBorder": True}}
INSTRUCTIONS = """
USA Structures covers residential addresses, building type and footprint where available.
Footprint is the area covered by a building. Living area, rooms, assessments and amenities
require Philadelphia records or configured RentCast access. Never substitute footprint
for living area or an assessment for asking price. Explain coverage limits and preserve
all user constraints on follow-ups. Use next_offset with the same filters for more homes.
"""


def create_app() -> Starlette:
    server = Server("US Home Search")
    transport = StreamableHTTPSessionManager(
        app=server,
        json_response=True,
        stateless=True,
        security_settings=TransportSecuritySettings(
            allowed_hosts=["localhost:*", "127.0.0.1:*", "[::1]:*"],
            allowed_origins=["http://localhost:*", "http://127.0.0.1:*", "http://[::1]:*"],
        ),
    )

    @asynccontextmanager
    async def lifespan(app):
        with open_backend() as db:
            try:
                tool, = mcp_request(db, "tools/list", {})["tools"]
                app.state.db = db
                app.state.tool = types.Tool(
                    name=tool["name"],
                    title="Search US homes",
                    description=tool["description"] + INSTRUCTIONS,
                    inputSchema=SearchQuery.model_json_schema(),
                    outputSchema=SearchResults.model_json_schema(),
                    annotations=types.ToolAnnotations(
                        readOnlyHint=True, destructiveHint=False, openWorldHint=True
                    ),
                    _meta={
                        "ui": {"resourceUri": WIDGET_URI},
                        "openai/outputTemplate": WIDGET_URI,
                        "openai/widgetAccessible": True,
                        "openai/toolInvocation/invoking": "Searching property records",
                        "openai/toolInvocation/invoked": "Property search complete",
                    },
                )
                async with transport.run():
                    yield
            finally:
                db.execute("SELECT mcp_server_stop()")

    @server.list_resources()
    async def resources():
        return [types.Resource(
            uri=WIDGET_URI, name="Property results", mimeType=WIDGET_MIME, _meta=WIDGET_META
        )]

    @server.read_resource()
    async def read_widget(uri):
        if str(uri) != WIDGET_URI:
            raise ValueError("Unknown widget")
        html = Path(__file__).with_name("widget.html").read_text(encoding="utf-8")
        return [ReadResourceContents(content=html, mime_type=WIDGET_MIME, meta=WIDGET_META)]

    @server.list_tools()
    async def tools():
        return [app.state.tool]

    @server.call_tool(validate_input=False)
    async def call(name, arguments):
        if name != app.state.tool.name:
            raise ValueError("Unknown tool")
        query = SearchQuery.model_validate(arguments)
        return await asyncio.to_thread(call_search, app.state.db, query)

    # Route a complete ASGI scope to the SDK so it can use Streamable HTTP.
    class MCPTransport:
        async def __call__(self, scope, receive, send):
            await transport.handle_request(scope, receive, send)

    app = Starlette(routes=[Route("/mcp", MCPTransport())], lifespan=lifespan)
    return app


if __name__ == "__main__":
    uvicorn.run(create_app(), host="127.0.0.1", port=3000, log_level="warning")
