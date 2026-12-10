// Keep literal placeholder so DesktopWorkbench.cs injects the per-session token at serve time
const CONSOLE_SESSION = '__CONSOLE_SESSION__';

export type PermissionMode = 'readonly' | 'workspace' | 'full';
export type ApprovalMode = 'auto' | 'prompt';

export interface BridgeSettings {
  permissionMode: PermissionMode;
  approvalMode: ApprovalMode;
  workspace: string;
  extraDirectories?: string[];
  publicOrigin?: string;
  pathPrefix?: string;
  commandTimeoutSec: number;
  accessTokenDays: number;
  emergencyPaused?: boolean;
  installerConnection?: 'local' | 'quick' | 'existing';
}

export interface BridgeStatus {
  ok: boolean;
  error?: string;
  pid?: number;
  bridgePort?: number;
  consolePort?: number;
  uptimeSec?: number;
  mcpUrl?: string;
  temporaryOrigin?: string;
  restartRequired?: boolean;
  workspaceProblem?: { message?: string } | null;
  runtimeProblems?: {
    project?: string;
    oauth?: string;
    tunnel?: string;
  };
  desktop?: {
    available: boolean;
    toolCount?: number;
    reason?: string;
    visionToolCount?: number;
    totalToolCount?: number;
    serverPid?: number;
  };
  settings: BridgeSettings;
}

export interface AuditEntry {
  at: string;
  tool: string;
  ok: boolean;
  outcome: string;
  durationMs: number;
  reason?: string;
  summary?: string;
}

export interface SnapshotItem {
  id: string;
  at: string;
  tool: string;
  targetPath?: string;
  bytes: number;
}

export interface DesktopEnvironment {
  product?: string;
  configured?: boolean;
  controlReady?: boolean;
  firstSetup?: boolean;
  settingsDamaged?: boolean;
  startupProblem?: string;
}

export interface FsEntry {
  name: string;
  relPath: string;
  isDir: boolean;
  size: number;
  modifiedAt: string;
  ext: string;
}

export interface FsListResult {
  ok: boolean;
  root: string;
  relPath: string;
  entries: FsEntry[];
  error?: string;
}

export interface FsReadResult {
  ok: boolean;
  kind: 'text' | 'image' | 'binary';
  fullPath: string;
  size: number;
  lineCount?: number;
  modifiedAt: string;
  ext: string;
  content?: string;
  dataUrl?: string;
  message?: string;
  error?: string;
}

export interface GitChangedFile {
  path: string;
  code: string;
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked';
  untracked: boolean;
  added: number;
  deleted: number;
}

export interface RecentFileItem {
  name: string;
  relPath: string;
  size: number;
  modifiedAt: string;
  ext: string;
}

export interface GitCommitSummary {
  hash: string;
  shortHash: string;
  subject: string;
  at: string;
}

export interface GitSummaryResult {
  ok: boolean;
  isGit: boolean;
  branch: string;
  files: GitChangedFile[];
  recentFiles: RecentFileItem[];
  recentCommits?: GitCommitSummary[];
  error?: string;
}

export interface GitDiffResult {
  ok: boolean;
  filePath: string;
  untracked: boolean;
  diff: string;
  error?: string;
}

// ---------------------------------------------------------------------------
// Native WebView2 Full-Duplex RPC + Single Shared Message Dispatcher
// Bypasses local HTTP / WebResourceRequested / Stream overhead (<0.3ms calls)
// ---------------------------------------------------------------------------
interface WebView2Bridge {
  postMessage: (msg: string) => void;
  addEventListener: (type: string, fn: (e: { data: unknown }) => void) => void;
}

interface PendingRpc {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: number;
}

let rpcSeq = 0;
let bridgeListenerBound = false;
const pendingRpcs = new Map<number, PendingRpc>();
const fsChangedListeners = new Set<(root: string) => void>();

function getWebView(): WebView2Bridge | null {
  return (
    (window as unknown as { chrome?: { webview?: WebView2Bridge } }).chrome?.webview ?? null
  );
}

function ensureBridgeListener(wv: WebView2Bridge): void {
  if (bridgeListenerBound) return;
  bridgeListenerBound = true;
  wv.addEventListener('message', (e) => {
    try {
      const msg = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'rpc-res' && typeof msg.id === 'number') {
        const entry = pendingRpcs.get(msg.id);
        if (!entry) return;
        pendingRpcs.delete(msg.id);
        window.clearTimeout(entry.timer);
        if (msg.ok) entry.resolve(msg.data);
        else entry.reject(new Error(String(msg.error || 'RPC 调用失败')));
        return;
      }
      if (msg.type === 'fs-changed' && typeof msg.root === 'string') {
        for (const fn of fsChangedListeners) fn(msg.root);
      }
    } catch {
      // ignore malformed messages
    }
  });
}

export function postNativeMessage(payload: Record<string, unknown>): void {
  try {
    getWebView()?.postMessage(JSON.stringify(payload));
  } catch {
    // ignore outside WebView2
  }
}

export function subscribeDesktopFsChanged(handler: (root: string) => void): () => void {
  const wv = getWebView();
  if (!wv) return () => {};
  ensureBridgeListener(wv);
  fsChangedListeners.add(handler);
  return () => {
    fsChangedListeners.delete(handler);
  };
}

export function apiFetch(url: string, options: RequestInit = {}) {
  return fetch(url, {
    ...options,
    headers: {
      ...(options.headers || {}),
      'X-Console-Session': CONSOLE_SESSION,
    },
  });
}

export async function getJson<T>(url: string, useSession = true): Promise<T> {
  const res = await (useSession ? apiFetch(url) : fetch(url));
  return res.json() as Promise<T>;
}

export async function postJson<T>(url: string, body?: unknown, useSession = true): Promise<T> {
  const opts: RequestInit = {
    method: 'POST',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  };
  const res = await (useSession ? apiFetch(url, opts) : fetch(url, opts));
  return res.json() as Promise<T>;
}

export function desktopRpc<T>(route: string, body?: Record<string, unknown>): Promise<T> {
  const wv = getWebView();
  if (wv) {
    ensureBridgeListener(wv);
    const id = ++rpcSeq;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pendingRpcs.delete(id);
        reject(new Error(`RPC 超时: ${route}`));
      }, 45000);
      pendingRpcs.set(id, {
        resolve: (d) => resolve(d as T),
        reject,
        timer,
      });
      wv.postMessage(JSON.stringify({ type: 'rpc', id, route, body: body ?? {} }));
    });
  }
  const space = route.indexOf(' ');
  const verb = space > 0 ? route.slice(0, space) : 'POST';
  const path = space > 0 ? route.slice(space + 1) : route;
  return verb === 'GET' ? getJson<T>(path, false) : postJson<T>(path, body, false);
}

export const getDesktopEnvironment = () =>
  desktopRpc<DesktopEnvironment>('GET /desktop/environment');

export const getDesktopRoute = () =>
  desktopRpc<{ result?: string; error?: string }>('GET /desktop/route');

export const startDesktopBridge = () =>
  desktopRpc<{ ok: boolean; error?: string }>('POST /desktop/start');

export const selectDesktopFolder = () =>
  desktopRpc<{ ok?: boolean; path?: string; error?: string }>('POST /api/select-folder');

export const listProjectFiles = (root: string, relPath = '', showHidden = false) =>
  desktopRpc<FsListResult>('POST /desktop/fs/list', { root, relPath, showHidden });

export const readProjectFile = (root: string, relPath: string) =>
  desktopRpc<FsReadResult>('POST /desktop/fs/read', { root, relPath });

export const openLocalPath = (path: string, mode: 'default' | 'reveal' | 'vscode' | 'terminal' = 'default') =>
  desktopRpc<{ ok: boolean; error?: string }>('POST /desktop/fs/open', { path, mode });

export const openExternalUrl = (url: string) =>
  desktopRpc<{ ok: boolean; error?: string }>('POST /desktop/open-url', { url });

export const getGitSummary = (root: string, force = false) =>
  desktopRpc<GitSummaryResult>('POST /desktop/git/summary', { root, force });

export const getGitDiff = (root: string, filePath: string, untracked = false) =>
  desktopRpc<GitDiffResult>('POST /desktop/git/diff', { root, filePath, untracked });

export const getGitCommitFiles = (root: string, commitHash: string) =>
  desktopRpc<{ ok: boolean; commitHash: string; files: GitChangedFile[]; error?: string }>(
    'POST /desktop/git/commit-files',
    { root, commitHash }
  );

export const getGitCommitFileDiff = (root: string, commitHash: string, filePath: string) =>
  desktopRpc<GitDiffResult>('POST /desktop/git/commit-diff', { root, commitHash, filePath });

export const revertGitFile = (root: string, filePath: string, untracked = false) =>
  desktopRpc<{ ok: boolean; message?: string; error?: string }>('POST /desktop/git/revert', {
    root,
    filePath,
    untracked,
  });

export const getProjectsRegistry = () =>
  desktopRpc<{ ok: boolean; projects: string[] }>('GET /desktop/projects');

export const saveProjectsRegistry = (projects: string[]) =>
  desktopRpc<{ ok: boolean; projects: string[] }>('POST /desktop/projects', { projects });
