import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { blocked, checkedPath, gateAction } from '../security.mjs';

const execFileAsync = promisify(execFile);

const BLENDER_HEADLESS_PY = `
import bpy, json, math, os, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out_json = argv[0]
out_png = argv[1]
view_mode = argv[2] if len(argv) > 2 else "camera"
res = int(argv[3]) if len(argv) > 3 else 768

scene = bpy.context.scene

# Collect structured scene graph
objs = []
min_v = Vector((1e9, 1e9, 1e9))
max_v = Vector((-1e9, -1e9, -1e9))
has_mesh = False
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
    if o.type == "MESH" and o.visible_get():
        has_mesh = True
        for corner in o.bound_box:
            wc = o.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, wc.x); min_v.y = min(min_v.y, wc.y); min_v.z = min(min_v.z, wc.z)
            max_v.x = max(max_v.x, wc.x); max_v.y = max(max_v.y, wc.y); max_v.z = max(max_v.z, wc.z)

center = (min_v + max_v) * 0.5 if has_mesh else Vector((0.0, 0.0, 0.0))
radius = max(1.5, (max_v - min_v).length * 0.65) if has_mesh else 4.0

# Configure camera angle if requested or missing
cam = scene.camera
if view_mode != "camera" or cam is None:
    cam_data = bpy.data.cameras.new("__lb_cam__")
    cam = bpy.data.objects.new("__lb_cam__", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    dist = radius * 2.4
    if view_mode == "front":
        cam.location = center + Vector((0.0, -dist, 0.0))
    elif view_mode == "right":
        cam.location = center + Vector((dist, 0.0, 0.0))
    elif view_mode == "top":
        cam.location = center + Vector((0.0, -0.001, dist))
    else: # iso
        cam.location = center + Vector((dist * 0.72, -dist * 0.72, dist * 0.55))
    direction = center - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

# Fast clean background render (Workbench if no lights or fast mode, else scene engine)
scene.render.resolution_x = res
scene.render.resolution_y = int(round(res * 9 / 16))
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = out_png
if not any(o.type == "LIGHT" for o in scene.objects):
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "MATERIAL"
elif scene.render.engine == "CYCLES":
    scene.cycles.samples = min(getattr(scene.cycles, "samples", 32), 24)

bpy.ops.render.render(write_still=True)

report = {
    "ok": True,
    "source": "blender-headless",
    "blenderVersion": bpy.app.version_string,
    "filepath": bpy.data.filepath or "(default)",
    "view": view_mode,
    "renderEngine": scene.render.engine,
    "resolution": [scene.render.resolution_x, scene.render.resolution_y],
    "sceneBounds": {
        "center": [round(v, 3) for v in center],
        "radius": round(radius, 3),
    },
    "objectCount": len(scene.objects),
    "objects": objs,
    "renderPath": out_png if os.path.exists(out_png) else None,
}
with open(out_json, "w", encoding="utf-8") as f:
    json.dump(report, f, ensure_ascii=False)
`;

async function fileExists(p) {
  if (!p) return false;
  try { return (await fs.stat(p)).isFile(); } catch { return false; }
}

async function runHelper(helperExe, args, timeout = 15_000) {
  const { stdout } = await execFileAsync(helperExe, args, {
    windowsHide: true,
    timeout,
    maxBuffer: 8 * 1024 * 1024,
  });
  return JSON.parse(String(stdout || '{}').trim());
}

async function detectBlenderExe(helperExe) {
  if (await fileExists(process.env.BRIDGE_BLENDER_EXE)) return process.env.BRIDGE_BLENDER_EXE;
  if (await fileExists(helperExe)) {
    try {
      const found = await runHelper(helperExe, ['find-process', '--name', 'blender'], 4000);
      if (found?.ok && found.path && (await fileExists(found.path))) return found.path;
    } catch {}
  }
  const common = [
    'D:\\blender\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
  ];
  for (const c of common) {
    if (await fileExists(c)) return c;
  }
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync('where.exe', ['blender.exe'], { windowsHide: true, timeout: 3000 });
      const first = stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean);
      if (first && (await fileExists(first))) return first;
    } catch {}
  }
  return null;
}

const TOOLS = [
  {
    name: 'window_list',
    description:
      'List all open visible Windows desktop applications (hwnd, pid, process name, window title, size, minimized status) without touching the user screen or focus.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'window_capture',
    description:
      'Silently capture a single specific Windows application window by hwnd, process name (e.g. "blender", "BridgeClient"), or title substring — EVEN WHEN 100% OCCLUDED BEHIND OTHER WINDOWS — with ZERO focus steal, ZERO foreground switch, and ZERO desktop clutter. Supports normalized crop ROI and automatic Visual Diff against the previous capture of the same window.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'integer', description: 'Exact window handle from window_list.' },
        process: { type: 'string', description: 'Process name substring (e.g. "blender", "BridgeClient", "Code").' },
        title: { type: 'string', description: 'Window title substring.' },
        maxWidth: { type: 'integer', description: 'Max PNG width in pixels (default 1440).' },
        crop: {
          type: 'object',
          description: 'Optional normalized Region-of-Interest crop (0..1 coordinates).',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            w: { type: 'number' },
            h: { type: 'number' },
          },
        },
        comparePrevious: {
          type: 'boolean',
          description: 'Compare against the previous capture of this window to compute changedPercent, diffBox, and a zoomed diff-region PNG (default true).',
        },
      },
    },
  },
  {
    name: 'blender_inspect',
    description:
      'Dedicated non-intrusive Blender visual & scene inspector. With blendFile: runs headless "blender --background" to extract full Scene Graph JSON (objects, bounds, materials, cameras) AND render a clean PNG angle (camera/iso/front/right/top) with 0 GUI disturbance. Without blendFile: connects to live Blender addon (127.0.0.1:19876) if enabled, or falls back to occluded single-window capture of the open Blender window.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        blendFile: { type: 'string', description: 'Optional path to a .blend file (workspace-relative or absolute) for headless background render + scene graph inspection.' },
        view: { type: 'string', enum: ['camera', 'iso', 'front', 'right', 'top'], description: 'Camera angle for headless render (default "iso").' },
        resolution: { type: 'integer', description: 'Render width in pixels (default 768, max 1920).' },
        renderLive: { type: 'boolean', description: 'When connected to live Blender addon, also trigger a clean background render (default false).' },
      },
    },
  },
];

export function createVisionTools({ projectRoot, stateDir, getSettings, audit, customApprove }) {
  const helperExe = path.join(projectRoot, 'WindowCapture.exe');
  const shotsDir = path.join(stateDir, 'vision-shots');
  const toolSet = new Set(TOOLS.map(t => t.name));

  return {
    tools: TOOLS,
    has: name => toolSet.has(name),
    async call(name, rawArgs = {}, signal) {
      const started = Date.now();
      const settings = getSettings();
      const verdict = await gateAction({ tool: name, args: rawArgs, kind: 'read', settings, signal, customApprove });
      if (!verdict.allow) {
        audit.record({ tool: name, args: rawArgs, outcome: verdict.code, ok: false, reason: verdict.message, durationMs: Date.now() - started });
        return blocked(verdict.message, verdict.code);
      }

      try {
        if (name === 'window_list') {
          if (!(await fileExists(helperExe))) {
            return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'WindowCapture.exe not found in bridge directory.' }) }] };
          }
          const res = await runHelper(helperExe, ['list']);
          audit.record({ tool: name, args: rawArgs, outcome: 'ok', ok: true, summary: `${res.windows?.length || 0} windows`, durationMs: Date.now() - started });
          return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
        }

        if (name === 'window_capture') {
          if (!(await fileExists(helperExe))) {
            return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'WindowCapture.exe not found in bridge directory.' }) }] };
          }
          await fs.mkdir(shotsDir, { recursive: true });
          const key = String(rawArgs.hwnd || rawArgs.process || rawArgs.title || 'win').replace(/[^a-z0-9_-]+/gi, '_');
          const outPng = path.join(shotsDir, `win_${key}_cur.png`);
          const prevPng = path.join(shotsDir, `win_${key}_prev.png`);
          const diffPng = path.join(shotsDir, `win_${key}_diff.png`);
          if (await fileExists(outPng)) {
            await fs.copyFile(outPng, prevPng).catch(() => {});
          }
          await fs.rm(diffPng, { force: true }).catch(() => {});

          const args = ['capture', '--out', outPng, '--maxWidth', String(Math.max(320, Math.min(2560, Number(rawArgs.maxWidth) || 1440)))];
          if (rawArgs.hwnd) args.push('--hwnd', String(rawArgs.hwnd));
          if (rawArgs.process) args.push('--process', String(rawArgs.process));
          if (rawArgs.title) args.push('--title', String(rawArgs.title));
          if (rawArgs.crop && typeof rawArgs.crop === 'object') {
            const c = rawArgs.crop;
            args.push('--crop', `${Number(c.x) || 0},${Number(c.y) || 0},${Number(c.w) || 1},${Number(c.h) || 1}`);
          }
          if (rawArgs.comparePrevious !== false && (await fileExists(prevPng))) {
            args.push('--prev', prevPng, '--diffOut', diffPng);
          }

          const res = await runHelper(helperExe, args, 15_000);
          const content = [{ type: 'text', text: JSON.stringify(res, null, 2) }];
          if (res.ok && (await fileExists(outPng))) {
            const buf = await fs.readFile(outPng);
            content.push({ type: 'image', data: buf.toString('base64'), mimeType: 'image/png' });
            if (res.visualDiff?.diffCropPath && (await fileExists(res.visualDiff.diffCropPath))) {
              const diffBuf = await fs.readFile(res.visualDiff.diffCropPath);
              content.push({ type: 'image', data: diffBuf.toString('base64'), mimeType: 'image/png' });
            }
          }
          audit.record({ tool: name, args: rawArgs, outcome: res.ok ? 'ok' : 'warn', ok: Boolean(res.ok), summary: `${res.process || ''} ${res.width || 0}x${res.height || 0}`.trim(), durationMs: Date.now() - started });
          return { content };
        }

        if (name === 'blender_inspect') {
          await fs.mkdir(shotsDir, { recursive: true });
          const blenderExe = await detectBlenderExe(helperExe);

          // Mode A: Headless .blend file inspection + render (0 GUI, works even if Blender is closed/minimized)
          if (rawArgs.blendFile) {
            if (!blenderExe) {
              return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'blender.exe not found. Set BRIDGE_BLENDER_EXE or open Blender.' }) }] };
            }
            const safeBlend = await checkedPath(String(rawArgs.blendFile), settings);
            const scriptPath = path.join(os.tmpdir(), `lb_blender_inspect_${Date.now()}.py`);
            const outJson = path.join(shotsDir, 'blender_report.json');
            const outPng = path.join(shotsDir, 'blender_render.png');
            const view = String(rawArgs.view || 'iso');
            const resolution = Math.max(256, Math.min(1920, Number(rawArgs.resolution) || 768));

            await fs.writeFile(scriptPath, BLENDER_HEADLESS_PY, 'utf8');
            try {
              await execFileAsync(
                blenderExe,
                ['--background', safeBlend, '--factory-startup', '--python-exit-code', '1', '--python', scriptPath, '--', outJson, outPng, view, String(resolution)],
                { windowsHide: true, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 },
              );
            } finally {
              await fs.rm(scriptPath, { force: true }).catch(() => {});
            }

            const report = JSON.parse(await fs.readFile(outJson, 'utf8'));
            const content = [{ type: 'text', text: JSON.stringify(report, null, 2) }];
            if (report.renderPath && (await fileExists(report.renderPath))) {
              const png = await fs.readFile(report.renderPath);
              content.push({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' });
            }
            audit.record({ tool: name, args: rawArgs, outcome: 'ok', ok: true, summary: `headless ${view} (${report.objectCount} objs)`, durationMs: Date.now() - started });
            return { content };
          }

          // Mode B: Try Live Blender Addon first (127.0.0.1:19876)
          try {
            const liveUrl = rawArgs.renderLive ? 'http://127.0.0.1:19876/inspect?render=1' : 'http://127.0.0.1:19876/inspect';
            const r = await fetch(liveUrl, { signal: AbortSignal.timeout(1500) });
            if (r.ok) {
              const data = await r.json();
              const content = [{ type: 'text', text: JSON.stringify(data, null, 2) }];
              if (data.renderPath && (await fileExists(data.renderPath))) {
                const png = await fs.readFile(data.renderPath);
                content.push({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' });
              }
              audit.record({ tool: name, args: rawArgs, outcome: 'ok', ok: true, summary: `live-addon (${data.objectCount || 0} objs)`, durationMs: Date.now() - started });
              return { content };
            }
          } catch {
            // Live addon not running; fall back to occluded single-window capture
          }

          // Mode C: Occluded single-window capture of running Blender window
          const fallback = await this.call('window_capture', { process: 'blender', maxWidth: 1440, comparePrevious: true }, signal);
          return fallback;
        }

        return blocked(`Unknown vision tool: ${name}`, 'UNKNOWN_TOOL');
      } catch (err) {
        const msg = err?.message || String(err);
        audit.record({ tool: name, args: rawArgs, outcome: 'error', ok: false, reason: msg, durationMs: Date.now() - started });
        return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: msg }) }] };
      }
    },
    async close() {},
  };
}
