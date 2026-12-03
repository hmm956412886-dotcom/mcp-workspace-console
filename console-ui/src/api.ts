export interface ToolSpec {
  id: string;
  label: string;
  group: 'read' | 'write' | 'git' | 'exec';
  risk: 'low' | 'medium' | 'high';
  desc: string;
}

export interface HealthCheckItem {
  ok: boolean;
  status?: number;
  error?: string;
}

export interface ProjectHealth {
  ok: boolean;
  checked_at: string;
  checks: {
    protected_resource?: HealthCheckItem;
    authorization_server?: HealthCheckItem;
    mcp_auth_guard?: HealthCheckItem;
  };
}

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  port: number;
  status: 'stopped' | 'starting' | 'running' | 'error';
  allowed_tools: string[];
  active_tools?: string[];
  oauth_password: string;
  tunnel_url?: string | null;
  mcp_url?: string | null;
  server_pid?: number | null;
  tunnel_pid?: number | null;
  last_error?: string | null;
  last_health?: ProjectHealth | null;
}

export interface ConsoleState {
  projects: ProjectRecord[];
  tool_catalog: ToolSpec[];
}

function getToken(): string {
  const meta = document.querySelector('meta[name="console-token"]');
  return meta ? meta.getAttribute('content') || '' : '';
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'X-Console-Token': getToken(),
    ...(options.body ? {'Content-Type': 'application/json'} : {}),
    ...((options.headers as Record<string, string>) || {}),
  };
  const resp = await fetch(path, {...options, headers});
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || `请求失败 (HTTP ${resp.status})`);
  }
  return data as T;
}

export const api = {
  getState: () => request<ConsoleState>('/api/state'),
  pickFolder: (initialDir = 'D:\\') =>
    request<{cancelled?: boolean; path?: string}>('/api/pick-folder', {
      method: 'POST',
      body: JSON.stringify({initial_dir: initialDir}),
    }),
  createProject: (payload: Record<string, unknown>) =>
    request<{project: ProjectRecord}>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProject: (id: string, payload: Record<string, unknown>) =>
    request<{project: ProjectRecord}>(`/api/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteProject: (id: string) =>
    request<{deleted: string}>(`/api/projects/${id}`, {
      method: 'DELETE',
    }),
  startProject: (id: string) =>
    request<{project: ProjectRecord}>(`/api/projects/${id}/start`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  stopProject: (id: string) =>
    request<{project: ProjectRecord}>(`/api/projects/${id}/stop`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  checkHealth: (id: string) =>
    request<{health: ProjectHealth}>(`/api/projects/${id}/health`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  getLogs: (id: string, tail = 140) =>
    request<{mcp_logs: string[]; tunnel_logs: string[]}>(`/api/projects/${id}/logs?tail=${tail}`),
};
