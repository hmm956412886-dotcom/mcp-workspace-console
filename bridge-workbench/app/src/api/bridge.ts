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

export const listProjectFiles = (root: string, relPath = '', showHidden = false) =>
  postJson<FsListResult>('/desktop/fs/list', { root, relPath, showHidden }, false);

export const readProjectFile = (root: string, relPath: string) =>
  postJson<FsReadResult>('/desktop/fs/read', { root, relPath }, false);

export const openLocalPath = (path: string, mode: 'default' | 'reveal' | 'vscode' | 'terminal' = 'default') =>
  postJson<{ ok: boolean; error?: string }>('/desktop/fs/open', { path, mode }, false);

export const openExternalUrl = (url: string) =>
  postJson<{ ok: boolean; error?: string }>('/desktop/open-url', { url }, false);

export const getGitSummary = (root: string, force = false) =>
  postJson<GitSummaryResult>('/desktop/git/summary', { root, force }, false);

export function subscribeDesktopFsChanged(handler: (root: string) => void): () => void {
  const wv = (
    window as unknown as {
      chrome?: {
        webview?: {
          addEventListener: (type: string, fn: (e: { data: unknown }) => void) => void;
          removeEventListener: (type: string, fn: (e: { data: unknown }) => void) => void;
        };
      };
    }
  ).chrome?.webview;
  if (!wv) return () => {};
  const listener = (e: { data: unknown }) => {
    try {
      const msg = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      if (msg && msg.type === 'fs-changed' && typeof msg.root === 'string') {
        handler(msg.root);
      }
    } catch {
      // ignore malformed messages
    }
  };
  wv.addEventListener('message', listener);
  return () => wv.removeEventListener('message', listener);
}

export const getGitDiff = (root: string, filePath: string, untracked = false) =>
  postJson<GitDiffResult>('/desktop/git/diff', { root, filePath, untracked }, false);

export const getGitCommitFiles = (root: string, commitHash: string) =>
  postJson<{ ok: boolean; commitHash: string; files: GitChangedFile[]; error?: string }>(
    '/desktop/git/commit-files',
    { root, commitHash },
    false
  );

export const getGitCommitFileDiff = (root: string, commitHash: string, filePath: string) =>
  postJson<GitDiffResult>('/desktop/git/commit-diff', { root, commitHash, filePath }, false);

export const revertGitFile = (root: string, filePath: string, untracked = false) =>
  postJson<{ ok: boolean; message?: string; error?: string }>(
    '/desktop/git/revert',
    { root, filePath, untracked },
    false
  );

export const getProjectsRegistry = () =>
  getJson<{ ok: boolean; projects: string[] }>('/desktop/projects', false);

export const saveProjectsRegistry = (projects: string[]) =>
  postJson<{ ok: boolean; projects: string[] }>('/desktop/projects', { projects }, false);
