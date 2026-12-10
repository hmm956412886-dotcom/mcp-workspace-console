bl_info = {
    "name": "Local Bridge Live Vision",
    "author": "Local Bridge",
    "version": (1, 0, 0),
    "blender": (4, 0, 0),
    "location": "Background HTTP (127.0.0.1:19876)",
    "description": "Exposes read-only scene graph and non-intrusive background renders for Local Bridge MCP.",
    "category": "System",
}

import http.server
import json
import os
import queue
import tempfile
import threading
import bpy

PORT = 19876
_req_queue = queue.Queue()
_server = None
_thread = None


def _collect_scene_graph():
    scene = bpy.context.scene
    objs = []
    for o in list(scene.objects)[:200]:
        mats = [m.name for m in getattr(o.data, "materials", []) if m] if o.data else []
        objs.append({
            "name": o.name,
            "type": o.type,
            "visible": o.visible_get(),
            "location": [round(v, 3) for v in o.location],
            "dimensions": [round(v, 3) for v in o.dimensions],
            "materials": mats,
        })
    return {
        "ok": True,
        "source": "blender-live-addon",
        "blenderVersion": bpy.app.version_string,
        "filepath": bpy.data.filepath or "(unsaved)",
        "scene": scene.name,
        "renderEngine": scene.render.engine,
        "frameCurrent": scene.frame_current,
        "activeObject": bpy.context.active_object.name if bpy.context.active_object else None,
        "objectCount": len(scene.objects),
        "objects": objs,
    }


def _render_preview(res=768):
    scene = bpy.context.scene
    out_path = os.path.join(tempfile.gettempdir(), "local_bridge_blender_live.png")
    old_x, old_y, old_pct = scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage
    old_path, old_fmt = scene.render.filepath, scene.render.image_settings.file_format
    try:
        scene.render.resolution_x = int(res)
        scene.render.resolution_y = int(round(int(res) * 9 / 16))
        scene.render.resolution_percentage = 100
        scene.render.image_settings.file_format = "PNG"
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        return out_path if os.path.exists(out_path) else None
    finally:
        scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = old_x, old_y, old_pct
        scene.render.filepath, scene.render.image_settings.file_format = old_path, old_fmt


def _drain_queue():
    while not _req_queue.empty():
        action, params, done_evt, holder = _req_queue.get_nowait()
        try:
            data = _collect_scene_graph()
            if action == "render" or params.get("render"):
                data["renderPath"] = _render_preview(params.get("resolution", 768))
            holder["result"] = data
        except Exception as exc:
            holder["result"] = {"ok": False, "error": str(exc)}
        finally:
            done_evt.set()
    return 0.1


class _Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def do_GET(self):
        if not self.path.startswith("/inspect"):
            self.send_response(404)
            self.end_headers()
            return
        want_render = "render=1" in self.path
        done = threading.Event()
        holder = {}
        _req_queue.put(("render" if want_render else "inspect", {"render": want_render}, done, holder))
        done.wait(timeout=25.0)
        body = json.dumps(holder.get("result", {"ok": False, "error": "Blender timer timeout"})).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def register():
    global _server, _thread
    if _server is not None:
        return
    _server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), _Handler)
    _thread = threading.Thread(target=_server.serve_forever, daemon=True)
    _thread.start()
    bpy.app.timers.register(_drain_queue, persistent=True)


def unregister():
    global _server, _thread
    if bpy.app.timers.is_registered(_drain_queue):
        bpy.app.timers.unregister(_drain_queue)
    if _server is not None:
        try:
            _server.shutdown()
            _server.server_close()
        except Exception:
            pass
        _server = None
        _thread = None


if __name__ == "__main__":
    register()
