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

export interface MemoryItem {
  key?: string;
  project?: string;
  goal?: string;
  content?: string;
  updatedAt?: string;
}

export interface DesktopEnvironment {
  product?: string;
  configured?: boolean;
  controlReady?: boolean;
  firstSetup?: boolean;
  settingsDamaged?: boolean;
  startupProblem?: string;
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
