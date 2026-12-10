import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { checkedPath } from '../security.mjs';
import { buildImageContent, fileExists, runGatedTool } from './tool-kit.mjs';

const execFileAsync = promisify(execFile);
const IDLE_MS = 5 * 60 * 1000;

// ---------------------------------------------------------------------------
// 1. Persistent JSON-Lines Daemon for WindowCapture.exe (~15ms/call, 0 disk)
// ---------------------------------------------------------------------------
class JsonLineDaemon {
  constructor(spawnFn, readyPrefix = '') {
    this.spawnFn = spawnFn;
    this.readyPrefix = readyPrefix;
    this.proc = null;
    this.pending = new Map();
    this.seq = 0;
    this.idleTimer = null;
    this.startPromise = null;
  }

  touch() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { void this.close(); }, IDLE_MS);
    this.idleTimer.unref?.();
  }

  async ensureStarted() {
    this.touch();
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this._start().finally(() => { this.startPromise = null; });
    return this.startPromise;
  }

  async _start() {
    const proc = await this.spawnFn();
    this.proc = proc;
    const rl = readline.createInterface({ input: proc.stdout });

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try { proc.kill(); } catch {}
        reject(new Error('Background vision daemon failed to start in time.'));
      }, 25_000);

      rl.on('line', line => {
        const trimmed = line.trim();
        if (!trimmed) return;
        if (this.readyPrefix && !trimmed.startsWith(this.readyPrefix)) return;
        const raw = this.readyPrefix ? trimmed.slice(this.readyPrefix.length) : trimmed;
        let msg;
        try { msg = JSON.parse(raw); } catch { return; }
        if (msg.ready) {
          clearTimeout(timer);
          resolve();
          return;
        }
        if (typeof msg.id === 'number') {
          const item = this.pending.get(msg.id);
          if (!item) return;
          this.pending.delete(msg.id);
          clearTimeout(item.timer);
          item.resolve(msg.data);
        }
      });

      proc.once('error', err => { clearTimeout(timer); reject(err); });
      proc.once('exit', code => {
        clearTimeout(timer);
        this.proc = null;
        for (const [, item] of this.pending) {
          clearTimeout(item.timer);
          item.reject(new Error(`Vision daemon exited (code=${code}).`));
        }
        this.pending.clear();
        reject(new Error(`Vision daemon exited early (code=${code}).`));
      });
    });
  }

  async call(payload, timeoutMs = 20_000) {
    await this.ensureStarted();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Vision daemon timeout: ${payload.cmd || 'call'}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ id, ...payload }) + '\n');
    });
  }

  async close() {
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    const proc = this.proc;
    this.proc = null;
    if (!proc) return;
    try { proc.stdin.write(JSON.stringify({ cmd: 'quit' }) + '\n'); } catch {}
    await new Promise(r => setTimeout(r, 150));
    if (!proc.killed && proc.exitCode === null) {
      if (process.platform === 'win32' && proc.pid) {
        spawn('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { windowsHide: true, stdio: 'ignore' });
      } else {
        try { proc.kill('SIGKILL'); } catch {}
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Persistent Headless Blender Worker (Caches .blend by mtime -> ~120ms/view)
// ---------------------------------------------------------------------------
const BLENDER_WORKER_PY = `
import base64, bpy, json, os, sys, tempfile
from mathutils import Vector

PREFIX = "__LB_JSON__:"
loaded_path = None
loaded_mtime = 0.0
tmp_img = os.path.join(tempfile.gettempdir(), "lb_blender_worker_frame.jpg")

def emit(obj):
    sys.stdout.write(PREFIX + json.dumps(obj, ensure_ascii=False) + "\\n")
    sys.stdout.flush()

def handle(req):
    global loaded_path, loaded_mtime
    blend = req.get("blendFile")
    view_mode = req.get("view") or "iso"
    res = int(req.get("resolution") or 768)
    engine_pref = (req.get("engine") or "workbench").lower()
    use_png = (req.get("format") or "jpeg").lower() == "png"

    if blend:
        st = os.stat(blend)
        if loaded_path != blend or loaded_mtime != st.st_mtime:
            bpy.ops.wm.open_mainfile(filepath=blend)
            loaded_path = blend
            loaded_mtime = st.st_mtime

    scene = bpy.context.scene
    objs = []
    min_v = Vector((1e9, 1e9, 1e9))
    max_v = Vector((-1e9, -1e9, -1e9))
    has_mesh = False
    for o in list(scene.objects)[:200]:
        if o.name == "__lb_cam__":
            continue
        mats = [m.name for m in getattr(o.data, "materials", []) if m] if o.data else []
        objs.append({
            "name": o.name, "type": o.type, "visible": o.visible_get(),
            "location": [round(v, 3) for v in o.location],
            "dimensions": [round(v, 3) for v in o.dimensions],
            "materials": mats,
        })
        if o.type == "MESH" and o.visible_get():
            has_mesh = True
            for corner in o.bound_box:
                wc = o.matrix_world @ Vector(corner)
                min_v.x = min(min_v.x, wc.x); min_v.y = min(min_v.y, wc.y); min_v.z = min(min_v.z, wc.z)
                max_v.x = max(max_v.x, wc.x); max_v.y = max(max_v.y, wc.y); max_v.z = max(max_v.z, wc.z)

    center = (min_v + max_v) * 0.5 if has_mesh else Vector((0.0, 0.0, 0.0))
    radius = max(1.5, (max_v - min_v).length * 0.65) if has_mesh else 4.0

    orig_cam = scene.camera
    temp_cam = bpy.data.objects.get("__lb_cam__")
    if view_mode != "camera" or orig_cam is None:
        if temp_cam is None:
            cam_data = bpy.data.cameras.new("__lb_cam__")
            temp_cam = bpy.data.objects.new("__lb_cam__", cam_data)
            scene.collection.objects.link(temp_cam)
        scene.camera = temp_cam
        dist = radius * 3.15
        if view_mode == "front": temp_cam.location = center + Vector((0.0, -dist, 0.0))
        elif view_mode == "right": temp_cam.location = center + Vector((dist, 0.0, 0.0))
        elif view_mode == "top": temp_cam.location = center + Vector((0.0, -0.001, dist))
        else: temp_cam.location = center + Vector((dist * 0.72, -dist * 0.72, dist * 0.55))
        temp_cam.rotation_euler = (center - temp_cam.location).to_track_quat("-Z", "Y").to_euler()

    out_file = tmp_img.replace(".jpg", ".png") if use_png else tmp_img
    scene.render.resolution_x = res
    scene.render.resolution_y = int(round(res * 9 / 16))
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG" if use_png else "JPEG"
    if not use_png:
        scene.render.image_settings.quality = 82
    scene.render.filepath = out_file

    if engine_pref == "workbench":
        scene.render.engine = "BLENDER_WORKBENCH"
        scene.display.shading.light = "STUDIO"
        scene.display.shading.color_type = "MATERIAL"
    elif engine_pref == "eevee":
        scene.render.engine = "BLENDER_EEVEE"
    elif scene.render.engine == "CYCLES":
        scene.cycles.samples = min(getattr(scene.cycles, "samples", 32), 24)

    bpy.ops.render.render(write_still=True)
    if orig_cam is not None and view_mode != "camera":
        scene.camera = orig_cam

    img_b64 = None
    img_bytes = 0
    if os.path.exists(out_file):
        with open(out_file, "rb") as f:
            raw = f.read()
        img_bytes = len(raw)
        img_b64 = base64.b64encode(raw).decode("ascii")

    return {
        "ok": True,
        "source": "blender-worker",
        "blenderVersion": bpy.app.version_string,
        "filepath": bpy.data.filepath or "(default)",
        "view": view_mode,
        "renderEngine": scene.render.engine,
        "resolution": [scene.render.resolution_x, scene.render.resolution_y],
        "sceneBounds": {"center": [round(v, 3) for v in center], "radius": round(radius, 3)},
        "objectCount": len(objs),
        "objects": objs,
        "mimeType": "image/png" if use_png else "image/jpeg",
        "imageBytes": img_bytes,
        "imageBase64": img_b64,
    }

emit({"ready": True})
for line in sys.stdin:
    line = line.strip()
    if not line: continue
    rid = None
    try:
        req = json.loads(line)
        rid = req.get("id")
        if req.get("cmd") == "quit": break
        emit({"id": rid, "data": handle(req)})
    except Exception as exc:
        emit({"id": rid, "data": {"ok": False, "error": str(exc)}})
`;

const TOOLS = [
  {
    name: 'window_list',
    description:
      'List all open visible Windows desktop applications (hwnd, pid, process name, window title, size, minimized status) in ~15ms via persistent native daemon without touching focus.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'window_capture',
    description:
      'Ultra-fast (~15-25ms) occluded-safe capture of a single Windows application window by hwnd, process name, or title — EVEN WHEN 100% BEHIND OTHER WINDOWS — with ZERO focus steal, ZERO disk I/O, in-memory BGRA Visual Diff + zoomed changed-region crop, and normalized ROI crop.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'integer', description: 'Exact window handle from window_list.' },
        process: { type: 'string', description: 'Process name substring (e.g. "blender", "BridgeClient", "Code").' },
        title: { type: 'string', description: 'Window title substring.' },
        maxWidth: { type: 'integer', description: 'Max width in pixels (default 1440).' },
        format: { type: 'string', enum: ['jpeg', 'png'], description: 'Image format (default "jpeg" q82 for 5x speed).' },
        crop: {
          type: 'object',
          description: 'Optional normalized Region-of-Interest crop (0..1 coordinates).',
          properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
        },
        comparePrevious: { type: 'boolean', description: 'In-memory Visual Diff against previous frame of this window (default true).' },
      },
    },
  },
  {
    name: 'blender_inspect',
    description:
      'Dedicated non-intrusive Blender inspector with persistent background worker (~120ms repeat views). With blendFile: caches loaded .blend in RAM by mtime, extracts Scene Graph JSON, and renders camera/iso/front/right/top via ultra-fast Workbench (or EEVEE/scene engine). Without blendFile: queries live Blender addon (127.0.0.1:19876) or falls back to occluded window_capture.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        blendFile: { type: 'string', description: 'Optional .blend file path for persistent background worker render + scene graph.' },
        view: { type: 'string', enum: ['camera', 'iso', 'front', 'right', 'top'], description: 'Camera angle (default "iso").' },
        engine: { type: 'string', enum: ['workbench', 'eevee', 'scene'], description: 'Render engine: "workbench" (default, ~120ms studio shading), "eevee", or "scene".' },
        resolution: { type: 'integer', description: 'Render width in pixels (default 768, max 1920).' },
        format: { type: 'string', enum: ['jpeg', 'png'], description: 'Image format (default "jpeg").' },
        renderLive: { type: 'boolean', description: 'Trigger live addon render when connected to 127.0.0.1:19876.' },
      },
    },
  },
];

export function createVisionTools({ projectRoot, getSettings, audit, customApprove }) {
  const helperExe = path.join(projectRoot, 'WindowCapture.exe');
  const toolSet = new Set(TOOLS.map(t => t.name));

  const winDaemon = new JsonLineDaemon(async () => {
    if (!(await fileExists(helperExe))) throw new Error('WindowCapture.exe not found in bridge directory.');
    return spawn(helperExe, ['--daemon'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  });

  let cachedBlenderExe = null;
  async function resolveBlenderExe() {
    if (cachedBlenderExe && (await fileExists(cachedBlenderExe))) return cachedBlenderExe;
    if (await fileExists(process.env.BRIDGE_BLENDER_EXE)) return (cachedBlenderExe = process.env.BRIDGE_BLENDER_EXE);
    try {
      const found = await winDaemon.call({ cmd: 'find-process', name: 'blender' }, 4000);
      if (found?.ok && found.path && (await fileExists(found.path))) return (cachedBlenderExe = found.path);
    } catch {}
    for (const c of [
      'D:\\blender\\blender.exe',
      'C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe',
      'C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe',
      'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
    ]) {
      if (await fileExists(c)) return (cachedBlenderExe = c);
    }
    if (process.platform === 'win32') {
      try {
        const { stdout } = await execFileAsync('where.exe', ['blender.exe'], { windowsHide: true, timeout: 3000 });
        const first = stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean);
        if (first && (await fileExists(first))) return (cachedBlenderExe = first);
      } catch {}
    }
    return null;
  }

  let workerScriptPath = null;
  const blenderWorker = new JsonLineDaemon(async () => {
    const exe = await resolveBlenderExe();
    if (!exe) throw new Error('blender.exe not found. Set BRIDGE_BLENDER_EXE or open Blender.');
    workerScriptPath = path.join(os.tmpdir(), 'lb_blender_worker.py');
    await fs.writeFile(workerScriptPath, BLENDER_WORKER_PY, 'utf8');
    return spawn(exe, ['--background', '--factory-startup', '--python', workerScriptPath], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
  }, '__LB_JSON__:');

  async function captureWindowDirect(rawArgs) {
    const req = {
      cmd: 'capture',
      hwnd: rawArgs.hwnd || 0,
      process: rawArgs.process || '',
      title: rawArgs.title || '',
      maxWidth: Math.max(320, Math.min(2560, Number(rawArgs.maxWidth) || 1440)),
      format: rawArgs.format === 'png' ? 'png' : 'jpeg',
      comparePrevious: rawArgs.comparePrevious !== false,
    };
    if (rawArgs.crop && typeof rawArgs.crop === 'object') {
      const c = rawArgs.crop;
      req.crop = `${Number(c.x) || 0},${Number(c.y) || 0},${Number(c.w) || 1},${Number(c.h) || 1}`;
    }
    const res = await winDaemon.call(req, 15_000);
    const { imageBase64, visualDiff, ...meta } = res;
    let cleanDiff = visualDiff;
    let diffBase64 = null;
    let diffMime = 'image/jpeg';
    if (visualDiff && typeof visualDiff === 'object') {
      const { diffImageBase64, diffMimeType, ...restDiff } = visualDiff;
      cleanDiff = restDiff;
      diffBase64 = diffImageBase64 || null;
      diffMime = diffMimeType || 'image/jpeg';
    }
    const report = { ...meta, visualDiff: cleanDiff };
    return {
      ok: Boolean(res.ok),
      summary: `${res.process || ''} ${res.width || 0}x${res.height || 0}`.trim(),
      content: buildImageContent(report, imageBase64, res.mimeType || 'image/jpeg', diffBase64, diffMime),
    };
  }

  return {
    tools: TOOLS,
    has: name => toolSet.has(name),
    call(name, rawArgs = {}, signal) {
      return runGatedTool({
        tool: name,
        args: rawArgs,
        kind: 'read',
        getSettings,
        audit,
        signal,
        customApprove,
        async execute(settings) {
          if (name === 'window_list') {
            const res = await winDaemon.call({ cmd: 'list' }, 8000);
            return {
              ok: Boolean(res.ok),
              summary: `${res.windows?.length || 0} windows`,
              content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
            };
          }
          if (name === 'window_capture') {
            return await captureWindowDirect(rawArgs);
          }
          if (name === 'blender_inspect') {
            if (rawArgs.blendFile) {
              const safeBlend = await checkedPath(String(rawArgs.blendFile), settings);
              const res = await blenderWorker.call({
                blendFile: safeBlend,
                view: rawArgs.view || 'iso',
                engine: rawArgs.engine || 'workbench',
                resolution: Math.max(256, Math.min(1920, Number(rawArgs.resolution) || 768)),
                format: rawArgs.format === 'png' ? 'png' : 'jpeg',
              }, 45_000);
              const { imageBase64, ...meta } = res;
              return {
                ok: Boolean(res.ok),
                summary: `worker ${res.view} ${res.renderEngine} (${res.objectCount || 0} objs)`,
                content: buildImageContent(meta, imageBase64, res.mimeType || 'image/jpeg'),
              };
            }
            try {
              const liveUrl = rawArgs.renderLive ? 'http://127.0.0.1:19876/inspect?render=1' : 'http://127.0.0.1:19876/inspect';
              const r = await fetch(liveUrl, { signal: AbortSignal.timeout(1200) });
              if (r.ok) {
                const data = await r.json();
                let b64 = null;
                if (data.renderPath && (await fileExists(data.renderPath))) {
                  b64 = (await fs.readFile(data.renderPath)).toString('base64');
                }
                return {
                  ok: Boolean(data.ok),
                  summary: `live-addon (${data.objectCount || 0} objs)`,
                  content: buildImageContent(data, b64, 'image/png'),
                };
              }
            } catch {}
            return await captureWindowDirect({ process: 'blender', maxWidth: 1440, comparePrevious: true });
          }
          throw new Error(`Unknown vision tool: ${name}`);
        },
      });
    },
    async close() {
      await Promise.all([winDaemon.close(), blenderWorker.close()]);
    },
  };
}
