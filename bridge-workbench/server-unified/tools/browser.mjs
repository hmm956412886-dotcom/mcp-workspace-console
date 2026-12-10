import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkedPath } from '../security.mjs';
import { buildImageContent, fileExists, runGatedTool } from './tool-kit.mjs';

const VIEWPORT_PRESETS = {
  desktop: { width: 1440, height: 900, mobile: false, scale: 1 },
  tablet: { width: 768, height: 1024, mobile: true, scale: 2 },
  mobile: { width: 390, height: 844, mobile: true, scale: 2 },
};

const IDLE_CLOSE_MS = 10 * 60 * 1000;
const READ_ONLY_WEB = new Set(['web_inspect', 'web_console']);
const DEV_PORTS = [5173, 3000, 4173, 5174, 8080, 8000, 4200, 3001];
const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm',
};

class LocalPreviewServer {
  constructor(getRootsFn) {
    this.getRootsFn = getRootsFn;
    this.activeRoot = null;
    this.server = null;
    this.port = 0;
  }
  getAuthorizedRoots() {
    const raw = this.getRootsFn();
    const list = Array.isArray(raw) ? raw : [raw];
    return list.filter(Boolean).map(r => path.resolve(r));
  }
  isWithin(root, target) {
    const rel = path.relative(root, target);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  }
  async ensureStarted() {
    if (this.server && this.port) return this.port;
    this.server = http.createServer(async (req, res) => {
      try {
        const roots = this.getAuthorizedRoots();
        const root = this.activeRoot || roots[0] || path.resolve('.');
        const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
        const rel = reqPath.replace(/^\/+/, '') || 'index.html';
        let target = path.resolve(root, rel);
        if (!this.isWithin(root, target)) {
          res.writeHead(403); res.end('Forbidden'); return;
        }
        let st = await fs.stat(target).catch(() => null);
        if (st?.isDirectory()) {
          target = path.join(target, 'index.html');
          st = await fs.stat(target).catch(() => null);
        }
        if (!st?.isFile()) {
          res.writeHead(404); res.end('Not Found'); return;
        }
        const ext = path.extname(target).toLowerCase();
        const body = await fs.readFile(target);
        res.writeHead(200, { 'Content-Type': STATIC_MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(body);
      } catch {
        res.writeHead(500); res.end('Error');
      }
    });
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', resolve);
    });
    this.port = this.server.address().port;
    return this.port;
  }
  async urlForFile(absFile) {
    const resolved = path.resolve(absFile);
    const roots = this.getAuthorizedRoots();
    // absFile is already security-validated by checkedPath(localInput, settings).
    // Prefer an explicit workspace/extraDirectory root so sibling assets resolve cleanly;
    // otherwise (e.g. full permission mode on another project folder) serve from the file's directory.
    let matchedRoot = roots.find(r => this.isWithin(r, resolved));
    if (!matchedRoot) {
      // Walk up to 3 levels to locate a project root (.git / package.json) so sibling assets (../assets, /shared) resolve cleanly
      let cur = path.dirname(resolved);
      matchedRoot = cur;
      for (let depth = 0; depth < 3; depth++) {
        const parent = path.dirname(cur);
        if (!parent || parent === cur) break;
        if (await fileExists(path.join(cur, 'package.json')) || await fileExists(path.join(cur, '.git'))) {
          matchedRoot = cur;
          break;
        }
        cur = parent;
      }
    }
    this.activeRoot = matchedRoot;
    const port = await this.ensureStarted();
    const rel = path.relative(matchedRoot, resolved).split(path.sep).map(encodeURIComponent).join('/');
    return `http://127.0.0.1:${port}/${rel}`;
  }
  async close() {
    const srv = this.server;
    this.server = null;
    this.port = 0;
    if (!srv) return;
    await new Promise(r => srv.close(() => r()));
  }
}

async function detectLocalDevUrl() {
  const checks = DEV_PORTS.map(async port => {
    const url = `http://127.0.0.1:${port}/`;
    try {
      const r = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(250) });
      if (r.status < 500) return url;
    } catch {}
    return null;
  });
  const found = (await Promise.all(checks)).find(Boolean);
  return found || null;
}

// ---------------------------------------------------------------------------
// 1. Zero-Dependency Headless Browser Auto-Discovery (Windows / macOS / Linux)
//    Prefers Playwright's chrome-headless-shell (fastest, 0 GUI) -> Chrome -> Edge
// ---------------------------------------------------------------------------
async function findPlaywrightBinary(localAppData, prefix, subPath) {
  if (!localAppData) return null;
  const root = path.join(localAppData, 'ms-playwright');
  try {
    const entries = (await fs.readdir(root))
      .filter(name => name.startsWith(prefix))
      .sort()
      .reverse();
    for (const dir of entries) {
      const candidate = path.join(root, dir, subPath);
      if (await fileExists(candidate)) return candidate;
    }
  } catch {
    // ignore
  }
  return null;
}

export async function findHeadlessBrowser() {
  if (await fileExists(process.env.BRIDGE_BROWSER_EXE)) {
    const exe = process.env.BRIDGE_BROWSER_EXE;
    return { exe, isHeadlessShell: exe.toLowerCase().includes('headless-shell') };
  }

  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || '';
    const prog = process.env.ProgramFiles || 'C:\\Program Files';
    const prog86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

    const pwShell = await findPlaywrightBinary(
      localApp,
      'chromium_headless_shell-',
      path.join('chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
    );
    if (pwShell) return { exe: pwShell, isHeadlessShell: true };

    const pwChrome = await findPlaywrightBinary(
      localApp,
      'chromium-',
      path.join('chrome-win64', 'chrome.exe'),
    );
    if (pwChrome) return { exe: pwChrome, isHeadlessShell: false };

    const systemCandidates = [
      path.join(prog, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(prog86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(prog86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(prog, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];
    for (const exe of systemCandidates) {
      if (await fileExists(exe)) return { exe, isHeadlessShell: false };
    }
    return null;
  }

  const unixCandidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const exe of unixCandidates) {
    if (await fileExists(exe)) return { exe, isHeadlessShell: false };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 2. Native Node 24 WebSocket Chrome DevTools Protocol (CDP) Client
// ---------------------------------------------------------------------------
class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
  }

  connect(timeoutMs = 10_000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error('CDP WebSocket connection timed out.'));
      }, timeoutMs);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', err => {
        clearTimeout(timer);
        reject(new Error(err?.message || 'CDP WebSocket error.'));
      });
      ws.addEventListener('message', ev => {
        let msg;
        try {
          msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
        } catch {
          return;
        }
        if (typeof msg.id === 'number') {
          const item = this.pending.get(msg.id);
          if (!item) return;
          this.pending.delete(msg.id);
          clearTimeout(item.timer);
          if (msg.error) item.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else item.resolve(msg.result || {});
        } else if (msg.method) {
          const set = this.listeners.get(msg.method);
          if (set) {
            for (const fn of set) {
              try { fn(msg.params || {}); } catch {}
            }
          }
        }
      });
      ws.addEventListener('close', () => {
        this.closed = true;
        for (const [, item] of this.pending) {
          clearTimeout(item.timer);
          item.reject(new Error('CDP session closed.'));
        }
        this.pending.clear();
      });
    });
  }

  on(event, fn) {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn);
    return () => set.delete(fn);
  }

  send(method, params = {}, timeoutMs = 20_000) {
    if (!this.ws || this.closed || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP WebSocket is not open.'));
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.closed = true;
    try { this.ws?.close(); } catch {}
  }
}

// ---------------------------------------------------------------------------
// 3. In-Page X-Ray Diagnostic + Set-of-Mark Script (Atomic DOM Snapshot)
// ---------------------------------------------------------------------------
const XRAY_SCAN_JS = `((annotate) => {
  const prevOverlay = document.getElementById('__lb_som_overlay__');
  if (prevOverlay) prevOverlay.remove();

  const INTERACTIVE_SEL = [
    'a[href]', 'button', 'input:not([type="hidden"])', 'textarea', 'select',
    '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]',
    '[role="checkbox"]', '[role="radio"]', '[role="switch"]', '[role="combobox"]',
    '[contenteditable="true"]', '[onclick]', 'summary'
  ].join(',');

  const vw = window.innerWidth || document.documentElement.clientWidth || 1440;
  const vh = window.innerHeight || document.documentElement.clientHeight || 900;

  const rawNodes = Array.from(document.querySelectorAll(INTERACTIVE_SEL));
  const elements = [];
  let offscreenInteractiveCount = 0;

  const overlay = annotate ? document.createElement('div') : null;
  if (overlay) {
    overlay.id = '__lb_som_overlay__';
    overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:monospace;';
  }

  for (const el of rawNodes) {
    if (elements.length >= 120) break;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;

    const inViewport = rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw;
    if (rect.right > vw + 2 || rect.left < -2) offscreenInteractiveCount++;
    if (!inViewport && elements.length >= 80) continue;

    const ref = 'e' + (elements.length + 1);
    el.setAttribute('data-lb-ref', ref);

    const label = (
      el.getAttribute('aria-label') ||
      el.getAttribute('title') ||
      el.getAttribute('placeholder') ||
      (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() ||
      el.getAttribute('name') ||
      el.getAttribute('id') ||
      ''
    ).slice(0, 80);

    const item = {
      ref,
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role') || el.getAttribute('type') || undefined,
      name: label,
      href: el.tagName === 'A' ? (el.getAttribute('href') || '').slice(0, 120) : undefined,
      value: 'value' in el && typeof el.value === 'string' && el.type !== 'password' ? el.value.slice(0, 60) : undefined,
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true') || undefined,
      inViewport,
      rect: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        w: Math.round(rect.width),
        h: Math.round(rect.height),
      },
    };
    elements.push(item);

    if (overlay && inViewport) {
      const box = document.createElement('div');
      box.style.cssText = [
        'position:fixed',
        'left:' + Math.max(0, rect.left) + 'px',
        'top:' + Math.max(0, rect.top) + 'px',
        'width:' + Math.max(2, rect.width) + 'px',
        'height:' + Math.max(2, rect.height) + 'px',
        'border:1.5px solid rgba(220,38,38,0.85)',
        'border-radius:3px',
        'box-sizing:border-box',
      ].join(';');
      const tag = document.createElement('span');
      tag.textContent = ref;
      tag.style.cssText = [
        'position:absolute',
        'left:-1px',
        'top:-15px',
        'background:#dc2626',
        'color:#fff',
        'font-size:10px',
        'line-height:13px',
        'font-weight:700',
        'padding:0 3px',
        'border-radius:2px',
        'white-space:nowrap',
      ].join(';');
      box.appendChild(tag);
      overlay.appendChild(box);
    }
  }

  if (overlay) document.documentElement.appendChild(overlay);

  const brokenImages = Array.from(document.querySelectorAll('img'))
    .filter(img => img.complete && img.naturalWidth === 0)
    .slice(0, 20)
    .map(img => ({ src: (img.currentSrc || img.getAttribute('src') || '').slice(0, 160), alt: (img.alt || '').slice(0, 60) }));

  const docEl = document.documentElement;
  const scrollWidth = Math.max(docEl.scrollWidth, document.body ? document.body.scrollWidth : 0);
  const clientWidth = docEl.clientWidth || vw;
  const overflowPx = Math.max(0, scrollWidth - clientWidth);
  const bodyText = (document.body?.innerText || '').trim();

  return {
    url: location.href,
    title: document.title || '',
    viewport: { width: vw, height: vh, dpr: window.devicePixelRatio || 1 },
    document: {
      scrollWidth,
      scrollHeight: Math.max(docEl.scrollHeight, document.body ? document.body.scrollHeight : 0),
      scrollY: Math.round(window.scrollY || 0),
    },
    layoutAudit: {
      horizontalOverflow: overflowPx > 2 ? { detected: true, overflowPx, scrollWidth, clientWidth } : { detected: false, overflowPx: 0 },
      brokenImagesCount: brokenImages.length,
      brokenImages,
      emptyPage: bodyText.length === 0 && elements.length === 0,
      offscreenInteractiveCount,
    },
    textPreview: bodyText.slice(0, 600),
    elementCount: elements.length,
    elements,
  };
})`;

const REMOVE_OVERLAY_JS = `(() => { const el = document.getElementById('__lb_som_overlay__'); if (el) el.remove(); })()`;

function resolveViewport(vp) {
  if (typeof vp === 'string' && VIEWPORT_PRESETS[vp]) return VIEWPORT_PRESETS[vp];
  if (vp && typeof vp === 'object') {
    const width = Math.max(320, Math.min(2560, Number(vp.width) || 1440));
    const height = Math.max(320, Math.min(2560, Number(vp.height) || 900));
    return { width, height, mobile: width <= 768, scale: width <= 768 ? 2 : 1 };
  }
  return VIEWPORT_PRESETS.desktop;
}

function validateUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('A valid URL is required.');
  const trimmed = raw.trim();
  const parsed = new URL(trimmed);
  if (!['http:', 'https:', 'file:'].includes(parsed.protocol)) {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  return parsed.href;
}

// ---------------------------------------------------------------------------
// 4. Persistent Background Browser Session Manager
// ---------------------------------------------------------------------------
class HeadlessBrowserSession {
  constructor(stateDir) {
    this.stateDir = stateDir;
    this.proc = null;
    this.cdp = null;
    this.port = 0;
    this.exe = null;
    this.idleTimer = null;
    this.currentViewport = VIEWPORT_PRESETS.desktop;
    this.consoleLogs = [];
    this.pageErrors = [];
    this.networkFailures = [];
    this.inflightRequests = new Map();
    this.startPromise = null;
  }

  touch() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { void this.close(); }, IDLE_CLOSE_MS);
    this.idleTimer.unref?.();
  }

  clearDiagnostics() {
    this.consoleLogs = [];
    this.pageErrors = [];
    this.networkFailures = [];
  }

  async ensureStarted() {
    this.touch();
    if (this.cdp && !this.cdp.closed && this.proc && !this.proc.killed) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this._launch().finally(() => { this.startPromise = null; });
    return this.startPromise;
  }

  async _launch() {
    const found = await findHeadlessBrowser();
    if (!found) {
      throw new Error('No Chromium/Edge executable found on this machine. Set BRIDGE_BROWSER_EXE or install Edge/Chrome.');
    }
    this.exe = found.exe;
    const profileDir = path.join(this.stateDir, 'browser-profile');
    await fs.mkdir(profileDir, { recursive: true });

    const args = [
      ...(found.isHeadlessShell ? [] : ['--headless=new']),
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--disable-gpu',
      '--window-size=1440,900',
      'about:blank',
    ];

    const proc = spawn(found.exe, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.proc = proc;

    const port = await new Promise((resolve, reject) => {
      let stderrBuf = '';
      const timer = setTimeout(() => {
        try { proc.kill(); } catch {}
        reject(new Error(`Headless browser did not expose DevTools port in time. stderr=${stderrBuf.slice(-400)}`));
      }, 15_000);

      proc.stderr.on('data', chunk => {
        stderrBuf += chunk.toString('utf8');
        const m = /DevTools listening on ws:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)\//i.exec(stderrBuf);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      proc.once('error', err => {
        clearTimeout(timer);
        reject(err);
      });
      proc.once('exit', code => {
        clearTimeout(timer);
        reject(new Error(`Headless browser exited early with code ${code}. stderr=${stderrBuf.slice(-400)}`));
      });
    });

    this.port = port;
    proc.once('exit', () => {
      this.proc = null;
      this.cdp?.close();
      this.cdp = null;
    });

    // Fetch active page WebSocket target
    const targetsRes = await fetch(`http://127.0.0.1:${port}/json/list`);
    const targets = await targetsRes.json();
    let pageTarget = Array.isArray(targets) ? targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl) : null;
    if (!pageTarget) {
      const createdRes = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
      pageTarget = await createdRes.json();
    }
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('Could not locate a CDP page target.');
    }

    const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    this.cdp = cdp;

    // Subscribe to console, uncaught exceptions, and failed network requests
    cdp.on('Runtime.consoleAPICalled', params => {
      const text = (params.args || [])
        .map(a => (a.value !== undefined ? String(a.value) : a.description || a.type || ''))
        .join(' ')
        .slice(0, 500);
      this.consoleLogs.push({
        level: params.type || 'log',
        text,
        at: new Date().toISOString(),
      });
      if (this.consoleLogs.length > 100) this.consoleLogs.shift();
    });

    cdp.on('Runtime.exceptionThrown', params => {
      const ex = params.exceptionDetails || {};
      this.pageErrors.push({
        text: (ex.exception?.description || ex.text || 'Uncaught exception').slice(0, 600),
        url: ex.url || '',
        line: ex.lineNumber ?? 0,
        at: new Date().toISOString(),
      });
      if (this.pageErrors.length > 50) this.pageErrors.shift();
    });

    cdp.on('Network.requestWillBeSent', params => {
      if (params.requestId && params.request) {
        this.inflightRequests.set(params.requestId, {
          method: params.request.method,
          url: params.request.url,
        });
        if (this.inflightRequests.size > 300) {
          const oldest = this.inflightRequests.keys().next().value;
          if (oldest) this.inflightRequests.delete(oldest);
        }
      }
    });

    cdp.on('Network.responseReceived', params => {
      const status = params.response?.status ?? 0;
      if (status >= 400) {
        const req = this.inflightRequests.get(params.requestId);
        this.networkFailures.push({
          method: req?.method || 'GET',
          url: (params.response?.url || req?.url || '').slice(0, 200),
          status,
          statusText: params.response?.statusText || '',
          at: new Date().toISOString(),
        });
        if (this.networkFailures.length > 50) this.networkFailures.shift();
      }
    });

    cdp.on('Network.loadingFailed', params => {
      if (params.canceled) return;
      const req = this.inflightRequests.get(params.requestId);
      this.networkFailures.push({
        method: req?.method || 'GET',
        url: (req?.url || '').slice(0, 200),
        status: 0,
        errorText: params.errorText || 'net::ERR_FAILED',
        at: new Date().toISOString(),
      });
      if (this.networkFailures.length > 50) this.networkFailures.shift();
    });

    await Promise.all([
      cdp.send('Page.enable'),
      cdp.send('Runtime.enable'),
      cdp.send('Network.enable'),
    ]);
    await this.setViewport(this.currentViewport);
  }

  async setViewport(vp) {
    this.currentViewport = vp;
    await this.cdp.send('Emulation.setDeviceMetricsOverride', {
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: vp.scale || 1,
      mobile: Boolean(vp.mobile),
    });
  }

  async navigate(url, waitMs = 450) {
    this.clearDiagnostics();
    let loadedResolve;
    const loadPromise = new Promise(resolve => { loadedResolve = resolve; });
    const offLoad = this.cdp.on('Page.loadEventFired', () => loadedResolve());
    try {
      const nav = await this.cdp.send('Page.navigate', { url }, 25_000);
      if (nav.errorText) throw new Error(`Navigation failed: ${nav.errorText}`);
      await Promise.race([
        loadPromise,
        new Promise(resolve => setTimeout(resolve, 12_000)),
      ]);
      if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, Math.min(waitMs, 10_000)));
    } finally {
      offLoad();
    }
  }

  async evalJson(expression) {
    const res = await this.cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }, 20_000);
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'JS evaluation failed');
    }
    return res.result?.value;
  }

  async inspect({ url, viewport, annotate = true, screenshot = true, fullPage = false, format = 'jpeg', waitMs = 0, savePath } = {}) {
    await this.ensureStarted();
    if (viewport !== undefined) {
      await this.setViewport(resolveViewport(viewport));
    }
    if (url) {
      await this.navigate(validateUrl(url), waitMs);
    } else if (waitMs > 0) {
      await new Promise(resolve => setTimeout(resolve, Math.min(waitMs, 10_000)));
    }
    // Wait 2 animation frames for crisp layout settle with ~16-32ms instead of blind 350ms sleeps
    await this.evalJson('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))').catch(() => {});

    const xray = await this.evalJson(`${XRAY_SCAN_JS}(${Boolean(annotate && screenshot)})`);
    const usePng = format === 'png';
    const mimeType = usePng ? 'image/png' : 'image/jpeg';
    let imgBase64 = null;
    let screenshotPath = null;
    try {
      if (screenshot) {
        const shot = await this.cdp.send('Page.captureScreenshot', {
          format: usePng ? 'png' : 'jpeg',
          ...(usePng ? {} : { quality: 82 }),
          fromSurface: true,
          captureBeyondViewport: Boolean(fullPage),
        }, 20_000);
        imgBase64 = shot.data || null;
        if (imgBase64 && savePath) {
          const target = path.resolve(savePath);
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.writeFile(target, Buffer.from(imgBase64, 'base64'));
          screenshotPath = target;
        }
      }
    } finally {
      if (annotate && screenshot) {
        await this.evalJson(REMOVE_OVERLAY_JS).catch(() => {});
      }
    }

    const consoleErrors = this.consoleLogs.filter(l => l.level === 'error' || l.level === 'warning');
    return {
      report: {
        ok: true,
        browser: path.basename(this.exe || 'chromium'),
        headless: true,
        ...xray,
        diagnostics: {
          consoleErrorsCount: consoleErrors.length,
          consoleErrors: consoleErrors.slice(-15),
          pageErrorsCount: this.pageErrors.length,
          pageErrors: this.pageErrors.slice(-10),
          networkFailuresCount: this.networkFailures.length,
          networkFailures: this.networkFailures.slice(-15),
        },
        mimeType,
        screenshotPath,
        screenshotBytes: imgBase64 ? Math.floor((imgBase64.length * 3) / 4) : 0,
      },
      imgBase64,
      mimeType,
    };
  }

  async act({ action, ref, selector, text, key, clear = false, deltaY = 600, value, waitMs = 0, annotate = true, screenshot = true, format = 'jpeg' } = {}) {
    await this.ensureStarted();
    const targetExpr = ref
      ? `document.querySelector('[data-lb-ref="${String(ref).replace(/"/g, '')}"]')`
      : selector
        ? `document.querySelector(${JSON.stringify(String(selector))})`
        : 'null';

    if (action === 'back') {
      await this.evalJson('history.back()');
    } else if (action === 'reload') {
      await this.cdp.send('Page.reload', { ignoreCache: false });
    } else if (action === 'wait') {
      await new Promise(resolve => setTimeout(resolve, Math.min(Math.max(50, Number(waitMs) || 500), 10_000)));
    } else if (action === 'scroll') {
      await this.evalJson(`window.scrollBy({ top: ${Number(deltaY) || 600}, behavior: 'instant' })`);
    } else if (action === 'press') {
      const k = String(key || 'Enter');
      await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, text: k.length === 1 ? k : '' });
      await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k });
    } else if (action === 'click' || action === 'hover' || action === 'type' || action === 'select') {
      const pt = await this.evalJson(`(() => {
        const el = ${targetExpr};
        if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), tag: el.tagName };
      })()`);
      if (!pt) throw new Error(`Target element not found (${ref || selector || 'none'}). Call web_inspect first to refresh refs.`);

      if (action === 'hover') {
        await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
      } else if (action === 'click') {
        await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
        await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
        await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      } else if (action === 'type') {
        await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
        await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
        if (clear) {
          await this.evalJson(`(() => {
            const el = ${targetExpr};
            if (el && 'value' in el) {
              el.value = '';
              el.dispatchEvent(new Event('input', { bubbles: true }));
            }
          })()`);
        }
        if (typeof text === 'string' && text.length > 0) {
          await this.cdp.send('Input.insertText', { text });
        }
      } else if (action === 'select') {
        await this.evalJson(`(() => {
          const el = ${targetExpr};
          if (!el) return false;
          el.value = ${JSON.stringify(String(value ?? ''))};
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })()`);
      }
    } else {
      throw new Error(`Unsupported action: ${action}`);
    }

    return await this.inspect({ annotate, screenshot, waitMs, format });
  }

  async close() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const cdp = this.cdp;
    const proc = this.proc;
    this.cdp = null;
    this.proc = null;
    if (cdp && !cdp.closed) {
      await cdp.send('Browser.close', {}, 1500).catch(() => {});
      cdp.close();
    }
    if (proc) {
      try { proc.stdout?.destroy(); proc.stderr?.destroy(); } catch {}
      if (!proc.killed && proc.exitCode === null) {
        if (process.platform === 'win32' && proc.pid) {
          spawn('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { windowsHide: true, stdio: 'ignore' });
        } else {
          try { proc.kill('SIGKILL'); } catch {}
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 5. MCP Tool Definitions & Security/Audit Wrapper
// ---------------------------------------------------------------------------
const TOOLS = [
  {
    name: 'web_inspect',
    description:
      'Open or inspect a local or remote webpage in an invisible background headless browser WITHOUT touching the user main screen, mouse, or window focus. Returns a complete X-Ray diagnostic report (Set-of-Mark interactive element refs e1..eN, layout overflow & broken-image audit, console errors, uncaught exceptions, 4xx/5xx network failures) plus a high-DPI PNG screenshot.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'HTTP(S) URL OR a local workspace HTML path (e.g. "index.html", "dist/index.html" — auto-served on an invisible 127.0.0.1 static server with full ES Module/CSS support, NEVER open files externally). Omit or pass "auto" to auto-detect a running dev server or workspace index.html.' },
        viewport: {
          description: 'Viewport preset ("desktop" 1440x900, "tablet" 768x1024, "mobile" 390x844) or custom { width, height }.',
          oneOf: [
            { type: 'string', enum: ['desktop', 'tablet', 'mobile'] },
            { type: 'object', properties: { width: { type: 'integer' }, height: { type: 'integer' } } },
          ],
        },
        annotate: { type: 'boolean', description: 'Draw Set-of-Mark e1..eN badges on screenshot for deterministic clicking (default true).' },
        screenshot: { type: 'boolean', description: 'Include PNG screenshot in response (default true).' },
        fullPage: { type: 'boolean', description: 'Capture full scrollable page instead of current viewport (default false).' },
        waitMs: { type: 'integer', description: 'Extra settle wait in ms after load (default 450).' },
      },
    },
  },
  {
    name: 'web_act',
    description:
      'Interact with the background headless browser session using a deterministic element ref (e.g. "e5" from web_inspect) or CSS selector, without disturbing the user main screen. Automatically returns the updated X-Ray diagnostic report and screenshot.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['click', 'type', 'press', 'hover', 'scroll', 'select', 'wait', 'back', 'reload'] },
        ref: { type: 'string', description: 'Element ref from web_inspect (e.g. "e3"). Preferred over CSS selector.' },
        selector: { type: 'string', description: 'Optional CSS selector fallback if ref is not used.' },
        text: { type: 'string', description: 'Text to insert when action is "type".' },
        clear: { type: 'boolean', description: 'Clear existing input value before typing (default false).' },
        key: { type: 'string', description: 'Key name when action is "press" (e.g. "Enter", "Escape", "Tab").' },
        deltaY: { type: 'integer', description: 'Vertical scroll pixels when action is "scroll" (default 600).' },
        value: { type: 'string', description: 'Option value when action is "select".' },
        waitMs: { type: 'integer', description: 'Settle wait in ms after action (default 350).' },
        annotate: { type: 'boolean', description: 'Include Set-of-Mark badges on updated screenshot (default true).' },
        screenshot: { type: 'boolean', description: 'Include updated PNG screenshot (default true).' },
      },
    },
  },
  {
    name: 'web_eval',
    description: 'Evaluate a JavaScript expression in the background headless browser page and return its JSON result (e.g. inspect computed CSS, DOM metrics, or app state).',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      required: ['expression'],
      properties: {
        expression: { type: 'string', description: 'JavaScript expression to evaluate in page context.' },
      },
    },
  },
  {
    name: 'web_console',
    description: 'Read buffered console logs, uncaught page exceptions, and failed network requests (4xx/5xx) from the background headless browser session.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        onlyErrors: { type: 'boolean', description: 'Return only warnings/errors (default false).' },
        clear: { type: 'boolean', description: 'Clear diagnostic buffers after reading (default false).' },
      },
    },
  },
  {
    name: 'web_close',
    description: 'Close the background headless browser session cleanly.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {} },
  },
];

export function createBrowserTools({ stateDir, getSettings, audit, customApprove }) {
  const session = new HeadlessBrowserSession(stateDir);
  const previewServer = new LocalPreviewServer(() => { const s = getSettings(); return [s.workspace, ...(s.extraDirectories || [])]; });
  const toolSet = new Set(TOOLS.map(t => t.name));

  return {
    tools: TOOLS,
    has: name => toolSet.has(name),
    call(name, rawArgs = {}, signal) {
      return runGatedTool({
        tool: name,
        args: rawArgs,
        kind: READ_ONLY_WEB.has(name) ? 'read' : 'execute',
        getSettings,
        audit,
        signal,
        customApprove,
        async execute(settings) {
          if (name === 'web_inspect') {
            let effectiveArgs = rawArgs;
            const rawUrl = typeof rawArgs.url === 'string' ? rawArgs.url.trim() : '';
            if (rawUrl && !/^(https?:|about:|data:)/i.test(rawUrl)) {
              const localInput = rawUrl.startsWith('file://') ? fileURLToPath(rawUrl) : rawUrl;
              const safeFile = await checkedPath(localInput, settings);
              const servedUrl = await previewServer.urlForFile(safeFile);
              if (servedUrl) effectiveArgs = { ...rawArgs, url: servedUrl };
            } else if (rawUrl === 'auto' || (!rawUrl && !session.ws)) {
              const detected = await detectLocalDevUrl();
              if (detected) {
                effectiveArgs = { ...rawArgs, url: detected };
              } else {
                const ws = settings.workspace || '';
                const candidates = [path.join(ws, 'index.html'), path.join(ws, 'dist', 'index.html'), path.join(ws, 'public', 'index.html')];
                let served = null;
                for (const c of candidates) {
                  if (await fileExists(c)) {
                    served = await previewServer.urlForFile(c);
                    if (served) break;
                  }
                }
                if (served) {
                  effectiveArgs = { ...rawArgs, url: served };
                } else if (rawUrl === 'auto') {
                  throw new Error('No running local dev server or index.html found in the current workspace. Pass an explicit url or HTML file path.');
                }
              }
            }
            const { report, imgBase64, mimeType } = await session.inspect(effectiveArgs);
            return { summary: `${report.url} (${report.elementCount} els)`, content: buildImageContent(report, imgBase64, mimeType) };
          }
          if (name === 'web_act') {
            const { report, imgBase64, mimeType } = await session.act(rawArgs);
            return { summary: `${rawArgs.action} ${rawArgs.ref || rawArgs.selector || ''}`.trim(), content: buildImageContent(report, imgBase64, mimeType) };
          }
          if (name === 'web_eval') {
            await session.ensureStarted();
            const value = await session.evalJson(String(rawArgs.expression || ''));
            return { content: [{ type: 'text', text: JSON.stringify({ ok: true, value }, null, 2) }] };
          }
          if (name === 'web_console') {
            const logs = rawArgs.onlyErrors
              ? session.consoleLogs.filter(l => l.level === 'error' || l.level === 'warning')
              : [...session.consoleLogs];
            const out = { ok: true, consoleLogs: logs, pageErrors: [...session.pageErrors], networkFailures: [...session.networkFailures] };
            if (rawArgs.clear) session.clearDiagnostics();
            return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] };
          }
          if (name === 'web_close') {
            await session.close();
            return { content: [{ type: 'text', text: JSON.stringify({ ok: true, closed: true }) }] };
          }
          throw new Error(`Unknown browser tool: ${name}`);
        },
      });
    },
    async close() {
      await session.close();
      await previewServer.close();
    },
  };
}
