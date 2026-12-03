import http.server
import os
from urllib.parse import urlsplit

from coding_tools_mcp import server


DEFAULT_ALLOWED_TOOLS = frozenset({
    "read_file",
    "list_dir",
    "list_files",
    "search_text",
    "view_image",
    "apply_patch",
    "apply_changes",
})


def _load_allowed_tools():
    raw = os.environ.get("CODING_TOOLS_MCP_ALLOWED_TOOLS", "").strip()
    if not raw:
        return DEFAULT_ALLOWED_TOOLS
    parsed = {item.strip() for item in raw.split(",") if item.strip()}
    return frozenset(parsed) if parsed else DEFAULT_ALLOWED_TOOLS


ALLOWED_TOOLS = _load_allowed_tools()


class WorkspaceRuntime(server.Runtime):
    def exposed_tool_names(self):
        return [name for name in super().exposed_tool_names() if name in ALLOWED_TOOLS]

    def _is_callable_tool(self, name):
        return name in ALLOWED_TOOLS and super()._is_callable_tool(name)


class WorkspaceHandler(server.MCPHandler):
    def handle_metadata_request(self, *, head_only):
        if urlsplit(self.path).path == "/.well-known/oauth-protected-resource/mcp":
            return self.handle_oauth_resource_metadata(head_only=head_only)
        return super().handle_metadata_request(head_only=head_only)

    def log_request(self, code="-", size="-"):
        path = urlsplit(self.path).path
        if path in {"/mcp", "/oauth/register", "/oauth/authorize", "/oauth/token"}:
            http.server.BaseHTTPRequestHandler.log_message(self, "%s %s %s", self.command, path, code)


server.Runtime = WorkspaceRuntime
server.MCPHandler = WorkspaceHandler
raise SystemExit(server.main())
