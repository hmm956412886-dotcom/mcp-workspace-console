import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  RiArrowGoBackLine,
  RiArrowLeftLine,
  RiCheckLine,
  RiCloseLine,
  RiCommandLine,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiExternalLinkLine,
  RiFile3Line,
  RiFolder3Line,
  RiFolderAddLine,
  RiFolderOpenLine,
  RiGitBranchLine,
  RiGitCommitLine,
  RiGlobalLine,
  RiHistoryLine,
  RiLayoutColumnLine,
  RiLinkM,
  RiMore2Fill,
  RiPauseCircleLine,
  RiPlayCircleLine,
  RiPulseLine,
  RiRefreshLine,
  RiRestartLine,
  RiSettings3Line,
  RiShutDownLine,
  RiSparkling2Line,
  RiTerminalBoxLine,
} from '@remixicon/react';

import {
  apiFetch,
  type AuditEntry,
  type BridgeStatus,
  type DesktopEnvironment,
  getGitCommitFileDiff,
  getGitCommitFiles,
  getGitDiff,
  getGitSummary,
  getJson,
  getProjectsRegistry,
  type GitChangedFile,
  type GitCommitSummary,
  type GitSummaryResult,
  openLocalPath,
  postJson,
  revertGitFile,
  saveProjectsRegistry,
  type SnapshotItem,
} from '@/api/bridge';
import { ThemeToggle } from '@/components/application/theme/theme-toggle';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import {
  Dropdown,
  DropdownDivider,
  DropdownItem,
  DropdownPopover,
  DropdownTrigger,
} from '@/components/base/dropdown/dropdown';
import {
  Modal,
  ModalBody,
  ModalDialog,
  ModalFooter,
  ModalHeader,
} from '@/components/base/modal/modal';
import { SearchField } from '@/components/base/search-field/search-field';
import { PillTab, PillTabList } from '@/components/base/tabs/pill-tab';
import { CommandPalette, type PaletteAction } from '@/components/workbench/CommandPalette';
import { DiffViewer } from '@/components/workbench/DiffViewer';
import { FileExplorerPane } from '@/components/workbench/FileExplorerPane';
import { buildLocalPreviewUrl, PreviewPane } from '@/components/workbench/PreviewPane';
import { type SettingsTab, SettingsView } from '@/components/workbench/SettingsView';
import { cx } from '@/utils/cx';

type AppView = 'project' | 'settings';
type StageTab = 'review' | 'files' | 'preview' | 'activity';
type ActivityFilter = 'all' | 'ok' | 'err' | 'snapshots';

interface ToastItem {
  id: number;
  text: string;
  isErr: boolean;
}

interface ProjectPreviewState {
  url: string;
  localDoc: { title: string; url: string } | null;
}

const TOOL_HUMAN_LABELS: Record<string, string> = {
  edit_file: '编辑文件',
  write_file: '写入文件',
  read_file: '读取文件',
  list_files: '浏览目录',
  search_files: '搜索代码',
  file_find: '查找文件',
  file_index: '建立索引',
  run_command: '执行命令',
  start_process: '启动后台进程',
  read_process: '读取进程输出',
  stop_process: '停止进程',
  list_processes: '查看进程列表',
  local_status: '检查连接状态',
  project_context: '读取项目上下文',
  project_create: '创建项目',
  project_register: '注册项目',
  'console.settings.save': '更新工作区设置',
  'console.pause.set': '切换紧急暂停',
  'console.rollback': '回滚文件快照',
};

function humanToolLabel(tool: string) {
  return TOOL_HUMAN_LABELS[tool] || tool;
}

function formatUptime(sec?: number) {
  const s = Math.max(0, Number(sec) || 0);
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  return `${h} 小时 ${m % 60} 分`;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function folderBasename(p: string) {
  const clean = (p || '').replace(/[\\/]+$/, '');
  if (!clean) return '未选择项目';
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || clean;
}

function normPath(p: string) {
  return (p || '').trim().replace(/[\\/]+$/, '').toLowerCase();
}

function stableStatusSignature(data: BridgeStatus) {
  const { uptimeSec: _ignored, ...rest } = data;
  return JSON.stringify(rest);
}

const LiveUptime = memo(function LiveUptime({
  baseSec,
  syncedAt,
}: {
  baseSec: number;
  syncedAt: number;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => {
      if (!document.hidden) setNow(Date.now());
    }, 15000);
    return () => window.clearInterval(t);
  }, []);
  const elapsed = baseSec + Math.max(0, Math.floor((now - syncedAt) / 1000));
  return <>已运行 {formatUptime(elapsed)}</>;
});

export default function App() {
  const [appView, setAppView] = useState<AppView>('project');
  const [stageTab, setStageTab] = useState<StageTab>('review');
  const [splitPreview, setSplitPreview] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('connect');

  const [status, setStatus] = useState<BridgeStatus | null>(null);
  const [uptimeAnchor, setUptimeAnchor] = useState<{ baseSec: number; syncedAt: number }>({
    baseSec: 0,
    syncedAt: Date.now(),
  });
  const [serviceDown, setServiceDown] = useState(false);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>([]);
  const [desktopEnv, setDesktopEnv] = useState<DesktopEnvironment | null>(null);
  const [liveRoute, setLiveRoute] = useState<string>('正在检测公网路由…');

  // Multi-project registry & per-project workspace memory
  const [projectRegistry, setProjectRegistry] = useState<string[]>([]);
  const registryLoadedRef = useRef(false);
  const [activeProject, setActiveProject] = useState<string>('');
  const [gitSummary, setGitSummary] = useState<GitSummaryResult | null>(null);
  const [loadingGit, setLoadingGit] = useState(false);
  const [selectedDiffFile, setSelectedDiffFile] = useState<GitChangedFile | null>(null);
  const [diffText, setDiffText] = useState('');
  const [loadingDiff, setLoadingDiff] = useState(false);

  // Review mode: uncommitted working tree vs recent git commits (auto-falls back to recent commit when clean!)
  const [reviewSource, setReviewSource] = useState<'working' | 'commits'>('working');
  const [selectedCommit, setSelectedCommit] = useState<GitCommitSummary | null>(null);
  const [commitFiles, setCommitFiles] = useState<GitChangedFile[]>([]);
  const [loadingCommitFiles, setLoadingCommitFiles] = useState(false);
  const lastNonPreviewTabRef = useRef<Exclude<StageTab, 'preview'>>('review');

  // Per-project preview state (Keep-Alive across tab switches & remembered per project)
  const [previewState, setPreviewState] = useState<ProjectPreviewState>({ url: '', localDoc: null });
  const projectTabCacheRef = useRef<Record<string, StageTab>>({});
  const projectPreviewCacheRef = useRef<Record<string, ProjectPreviewState>>({});
  const gitCacheRef = useRef<Record<string, GitSummaryResult>>({});
  const gitReqSeqRef = useRef(0);

  // Activity filter
  const [auditQuery, setAuditQuery] = useState('');
  const deferredAuditQuery = useDeferredValue(auditQuery);
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');

  // Busy flags & modals
  const [switchingWorkspace, setSwitchingWorkspace] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [startingBridge, setStartingBridge] = useState(false);
  const [shutdownModalOpen, setShutdownModalOpen] = useState(false);
  const [busySwitchTarget, setBusySwitchTarget] = useState<string | null>(null);

  // Toasts & copy feedback
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(0);
  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  const showMsg = useCallback(
    (text: string, isErr = false) => {
      const id = ++toastIdRef.current;
      setToasts((prev) => [...prev.slice(-2), { id, text, isErr }]);
      window.setTimeout(() => dismissToast(id), 4000);
    },
    [dismissToast]
  );

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copiedTimerRef = useRef<number | undefined>(undefined);
  const handleCopyText = useCallback(
    async (text: string, label: string, key?: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showMsg(`已复制${label}`);
        if (key) {
          setCopiedKey(key);
          window.clearTimeout(copiedTimerRef.current);
          copiedTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1600);
        }
      } catch {
        showMsg(`无法自动写入剪贴板，请手动复制${label}`, true);
      }
    },
    [showMsg]
  );

  const lastStatusSigRef = useRef('');
  const lastAuditSigRef = useRef('');
  const lastRouteRef = useRef('');
  const lastGitSigRef = useRef('');

  const loadStatus = useCallback(async (force = false) => {
    try {
      const data = await getJson<BridgeStatus>('/api/status');
      if (!data.ok) {
        setServiceDown(true);
        return;
      }
      setServiceDown(false);
      const sig = stableStatusSignature(data);
      if (force || sig !== lastStatusSigRef.current) {
        lastStatusSigRef.current = sig;
        setStatus(data);
        setUptimeAnchor({ baseSec: data.uptimeSec ?? 0, syncedAt: Date.now() });
      }
      setActiveProject((prev) => prev || data.settings.workspace || '');
    } catch {
      setServiceDown(true);
    }
  }, []);

  const loadAudit = useCallback(async (force = false) => {
    try {
      const res = await apiFetch('/api/audit?limit=40');
      const data = (await res.json()) as { entries?: AuditEntry[] };
      if (!res.ok || !Array.isArray(data.entries)) throw new Error();
      const sig = JSON.stringify(data.entries);
      if (force || sig !== lastAuditSigRef.current) {
        lastAuditSigRef.current = sig;
        setAuditEntries(data.entries);
      }
    } catch {
      // keep prior
    }
  }, []);

  const loadSnapshots = useCallback(async () => {
    try {
      const data = await getJson<{ snapshots?: SnapshotItem[]; items?: SnapshotItem[] }>('/api/snapshots');
      setSnapshots(Array.isArray(data.snapshots) ? data.snapshots : Array.isArray(data.items) ? data.items : []);
    } catch {
      // ignore
    }
  }, []);

  const loadEnvironment = useCallback(async () => {
    try {
      const env = await getJson<DesktopEnvironment>('/desktop/environment', false);
      setDesktopEnv(env);
      return env;
    } catch {
      return null;
    }
  }, []);

  const loadRoute = useCallback(async () => {
    try {
      const res = await getJson<{ result?: string; error?: string }>('/desktop/route', false);
      const next = res.result || res.error || '公网检测失败';
      if (next !== lastRouteRef.current) {
        lastRouteRef.current = next;
        setLiveRoute(next);
      }
    } catch {
      if (lastRouteRef.current !== '公网检测失败') {
        lastRouteRef.current = '公网检测失败';
        setLiveRoute('公网检测失败');
      }
    }
  }, []);

  const loadProjectGit = useCallback(async (root: string, force = false) => {
    if (!root) return;
    const key = normPath(root);
    const reqId = ++gitReqSeqRef.current;
    const hasCache = Boolean(gitCacheRef.current[key]);
    if (force && !hasCache) setLoadingGit(true);
    try {
      const res = await getGitSummary(root);
      gitCacheRef.current[key] = res;
      if (reqId !== gitReqSeqRef.current) return;
      const sig = JSON.stringify(res);
      if (force || sig !== lastGitSigRef.current) {
        lastGitSigRef.current = sig;
        setGitSummary(res);
      }
    } catch {
      // keep prior
    } finally {
      if (reqId === gitReqSeqRef.current) setLoadingGit(false);
    }
  }, []);

  const loadFileDiff = useCallback(
    async (root: string, file: GitChangedFile, commitHash?: string) => {
      setSelectedDiffFile(file);
      setLoadingDiff(true);
      try {
        const res = commitHash
          ? await getGitCommitFileDiff(root, commitHash, file.path)
          : await getGitDiff(root, file.path, file.untracked);
        setDiffText(res.diff || '');
      } catch (err) {
        setDiffText('');
        showMsg('读取文件差异失败：' + (err as Error).message, true);
      } finally {
        setLoadingDiff(false);
      }
    },
    [showMsg]
  );

  const loadCommitFiles = useCallback(
    async (root: string, commit: GitCommitSummary) => {
      setSelectedCommit(commit);
      setLoadingCommitFiles(true);
      setSelectedDiffFile(null);
      setDiffText('');
      try {
        const res = await getGitCommitFiles(root, commit.hash);
        const list = res.ok && Array.isArray(res.files) ? res.files : [];
        setCommitFiles(list);
        if (list.length > 0) {
          void loadFileDiff(root, list[0], commit.hash);
        }
      } catch (err) {
        setCommitFiles([]);
        showMsg('读取提交记录失败：' + (err as Error).message, true);
      } finally {
        setLoadingCommitFiles(false);
      }
    },
    [loadFileDiff, showMsg]
  );

  // Switch active stage tab and persist per project
  const selectStageTab = useCallback(
    (tab: StageTab) => {
      if (tab !== 'preview') lastNonPreviewTabRef.current = tab;
      setStageTab(tab);
      if (activeProject) projectTabCacheRef.current[normPath(activeProject)] = tab;
      if (tab === 'activity') void loadSnapshots();
    },
    [activeProject, loadSnapshots]
  );

  const toggleSplitPreview = useCallback(() => {
    if (stageTab === 'preview') {
      selectStageTab(lastNonPreviewTabRef.current || 'review');
      setSplitPreview(true);
    } else {
      setSplitPreview((v) => !v);
    }
  }, [selectStageTab, stageTab]);

  // Switch inspected project with instant 0ms state restoration
  const selectProject = useCallback((projectPath: string) => {
    const key = normPath(projectPath);
    setActiveProject(projectPath);
    setAppView('project');
    setStageTab(projectTabCacheRef.current[key] || 'review');
    setPreviewState(projectPreviewCacheRef.current[key] || { url: '', localDoc: null });
  }, []);

  // Update preview state and remember per project
  const updatePreviewState = useCallback(
    (updater: (prev: ProjectPreviewState) => ProjectPreviewState) => {
      setPreviewState((prev) => {
        const next = updater(prev);
        if (activeProject) projectPreviewCacheRef.current[normPath(activeProject)] = next;
        return next;
      });
    },
    [activeProject]
  );

  const openHtmlInPreview = useCallback(
    (relPath: string) => {
      if (!activeProject) return;
      updatePreviewState((prev) => ({
        ...prev,
        localDoc: { title: relPath, url: buildLocalPreviewUrl(activeProject, relPath) },
      }));
      selectStageTab('preview');
    },
    [activeProject, selectStageTab, updatePreviewState]
  );

  // Initial load + background timers + native Windows 11 theme sync
  useEffect(() => {
    void loadStatus(true);
    void loadAudit(true);
    void loadSnapshots();
    void loadRoute();
    void loadEnvironment().then((env) => {
      if (env?.firstSetup && !env.configured) {
        setAppView('settings');
        setSettingsTab('setup');
      }
    });
    void getProjectsRegistry()
      .then((res) => {
        registryLoadedRef.current = true;
        if (res.ok && Array.isArray(res.projects)) setProjectRegistry(res.projects);
      })
      .catch(() => {
        registryLoadedRef.current = true;
      });

    const fastTimer = window.setInterval(() => {
      if (!document.hidden) {
        void loadAudit();
        void loadStatus();
      }
    }, 5000);
    const routeTimer = window.setInterval(() => {
      if (!document.hidden) void loadRoute();
    }, 30000);

    const syncNativeTheme = () => {
      try {
        const isDark = document.documentElement.classList.contains('dark');
        const wv = (window as unknown as { chrome?: { webview?: { postMessage: (m: string) => void } } }).chrome?.webview;
        wv?.postMessage(JSON.stringify({ type: 'theme', dark: isDark }));
      } catch {
        // ignore outside WebView2
      }
    };
    syncNativeTheme();
    const themeObserver = new MutationObserver(syncNativeTheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    return () => {
      window.clearInterval(fastTimer);
      window.clearInterval(routeTimer);
      themeObserver.disconnect();
    };
  }, [loadAudit, loadEnvironment, loadRoute, loadSnapshots, loadStatus]);

  // Seed registry once from active workspace
  useEffect(() => {
    if (!status?.ok || !registryLoadedRef.current) return;
    const seeds = [
      status.settings.workspace?.trim() || '',
      ...(status.settings.extraDirectories || []).filter(Boolean),
    ].filter(Boolean);
    if (!seeds.length) return;
    setProjectRegistry((prev) => {
      const seen = new Set(prev.map(normPath));
      const added = seeds.filter((p) => !seen.has(normPath(p)));
      if (!added.length) return prev;
      const merged = [...prev, ...added];
      void saveProjectsRegistry(merged);
      return merged;
    });
  }, [status]);

  // Instant cached Git restore + silent background refresh on project switch
  useEffect(() => {
    if (!activeProject) return;
    const cached = gitCacheRef.current[normPath(activeProject)] ?? null;
    lastGitSigRef.current = cached ? JSON.stringify(cached) : '';
    setGitSummary(cached);
    setSelectedDiffFile(null);
    setDiffText('');
    setSelectedCommit(null);
    setCommitFiles([]);
    setReviewSource(cached && cached.files.length === 0 && (cached.recentCommits?.length || 0) > 0 ? 'commits' : 'working');
    void loadProjectGit(activeProject, !cached);
    const gitTimer = window.setInterval(() => {
      if (!document.hidden && appView === 'project') void loadProjectGit(activeProject, false);
    }, 8000);
    return () => window.clearInterval(gitTimer);
  }, [activeProject, appView, loadProjectGit]);

  // Auto-select working file OR automatically switch to latest commit diff when working tree is clean
  useEffect(() => {
    if (!activeProject || !gitSummary?.isGit) return;
    if (gitSummary.files.length > 0) {
      if (reviewSource === 'working') {
        const stillExists = selectedDiffFile
          ? gitSummary.files.find((f) => f.path === selectedDiffFile.path)
          : null;
        if (!stillExists) void loadFileDiff(activeProject, gitSummary.files[0]);
      }
      return;
    }
    // Working tree is clean: auto-open the latest commit so user immediately sees AI's recent red/green Diff!
    const commits = gitSummary.recentCommits || [];
    if (commits.length > 0) {
      if (reviewSource !== 'commits') setReviewSource('commits');
      const stillValid = selectedCommit && commits.some((c) => c.hash === selectedCommit.hash);
      if (!stillValid) {
        void loadCommitFiles(activeProject, commits[0]);
      }
    } else if (selectedDiffFile) {
      setSelectedDiffFile(null);
      setDiffText('');
    }
  }, [activeProject, gitSummary, loadCommitFiles, loadFileDiff, reviewSource, selectedCommit, selectedDiffFile]);

  // Global keyboard shortcuts (Linear / Raycast velocity)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (k === '\\') {
        e.preventDefault();
        toggleSplitPreview();
      } else if (k === '1') {
        e.preventDefault();
        setAppView('project');
        selectStageTab('review');
      } else if (k === '2') {
        e.preventDefault();
        setAppView('project');
        selectStageTab('files');
      } else if (k === '3') {
        e.preventDefault();
        setAppView('project');
        selectStageTab('preview');
      } else if (k === '4') {
        e.preventDefault();
        setAppView('project');
        selectStageTab('activity');
      } else if (k === ',') {
        e.preventDefault();
        setAppView((v) => (v === 'settings' ? 'project' : 'settings'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectStageTab, toggleSplitPreview]);

  const projectList = useMemo(() => {
    const primary = status?.settings?.workspace?.trim() || '';
    const seen = new Set<string>();
    const items: { path: string; name: string; isLocked: boolean }[] = [];
    for (const dir of primary ? [primary, ...projectRegistry] : projectRegistry) {
      const key = normPath(dir);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      items.push({ path: dir, name: folderBasename(dir), isLocked: Boolean(primary) && key === normPath(primary) });
    }
    return items;
  }, [projectRegistry, status]);

  const filteredAudit = useMemo(() => {
    const q = deferredAuditQuery.trim().toLowerCase();
    return auditEntries.filter((e) => {
      if (activityFilter === 'ok' && !e.ok) return false;
      if (activityFilter === 'err' && e.ok) return false;
      if (!q) return true;
      return (
        String(e.tool || '').toLowerCase().includes(q) ||
        humanToolLabel(e.tool).toLowerCase().includes(q) ||
        String(e.outcome || '').toLowerCase().includes(q) ||
        String(e.reason || e.summary || '').toLowerCase().includes(q)
      );
    });
  }, [activityFilter, auditEntries, deferredAuditQuery]);

  const aiCallsCount = useMemo(
    () => auditEntries.filter((e) => !String(e.tool || '').startsWith('console.')).length,
    [auditEntries]
  );

  // Actions
  const handleOpenPath = useCallback(
    async (targetPath: string, mode: 'default' | 'reveal' | 'vscode' | 'terminal') => {
      try {
        const res = await openLocalPath(targetPath, mode);
        if (!res.ok) throw new Error(res.error || '打开失败');
      } catch (err) {
        showMsg((err as Error).message, true);
      }
    },
    [showMsg]
  );

  const commitSwitchWorkspace = useCallback(
    async (targetPath: string) => {
      if (!status?.ok) return;
      const s = status.settings;
      setSwitchingWorkspace(true);
      try {
        const saved = await postJson<{ ok: boolean; error?: string }>('/api/settings', {
          permissionMode: s.permissionMode,
          approvalMode: s.approvalMode,
          workspace: targetPath.trim(),
          extraDirectories: [],
          publicOrigin: (s.publicOrigin || '').trim(),
          pathPrefix: (s.pathPrefix || '').trim(),
          commandTimeoutSec: Number(s.commandTimeoutSec) || 60,
          accessTokenDays: Number(s.accessTokenDays) || 7,
          refreshTokenDays: Number(s.accessTokenDays) || 7,
        });
        if (!saved.ok) throw new Error(saved.error || '切换工作区失败');
        await loadStatus(true);
        showMsg(`已将「${folderBasename(targetPath)}」设为当前工作区`);
      } catch (err) {
        showMsg('切换工作区失败：' + (err as Error).message, true);
      } finally {
        setSwitchingWorkspace(false);
      }
    },
    [loadStatus, showMsg, status]
  );

  const requestSwitchWorkspace = useCallback(
    (targetPath: string) => {
      if (!status?.ok) return;
      const currentWs = status.settings.workspace || '';
      if (normPath(currentWs) === normPath(targetPath)) return;
      const now = Date.now();
      const recentlyActive = auditEntries.some(
        (e) =>
          !String(e.tool || '').startsWith('console.') &&
          Number.isFinite(Date.parse(e.at)) &&
          now - Date.parse(e.at) < 15000
      );
      if (recentlyActive && currentWs) {
        setBusySwitchTarget(targetPath);
        return;
      }
      void commitSwitchWorkspace(targetPath);
    },
    [auditEntries, commitSwitchWorkspace, status]
  );

  const handleAddProject = async () => {
    try {
      const data = await postJson<{ path?: string; error?: string }>('/api/select-folder');
      if (data.error) throw new Error(data.error);
      if (!data.path) return;
      const picked = data.path;
      const nextReg = projectRegistry.some((p) => normPath(p) === normPath(picked))
        ? projectRegistry
        : [...projectRegistry, picked];
      setProjectRegistry(nextReg);
      await saveProjectsRegistry(nextReg);
      selectProject(picked);
      showMsg(`已添加项目「${folderBasename(picked)}」`);
    } catch (err) {
      showMsg((err as Error).message, true);
    }
  };

  const handleRemoveProject = async (targetPath: string) => {
    if (normPath(targetPath) === normPath(status?.settings?.workspace || '')) {
      showMsg('当前正在服务的工作区不可移除，请先切换其他项目为工作区。', true);
      return;
    }
    const nextReg = projectRegistry.filter((p) => normPath(p) !== normPath(targetPath));
    setProjectRegistry(nextReg);
    await saveProjectsRegistry(nextReg);
    if (normPath(activeProject) === normPath(targetPath)) {
      selectProject(status?.settings?.workspace || nextReg[0] || '');
    }
    showMsg(`已从列表移除「${folderBasename(targetPath)}」（本地文件未删除）`);
  };

  const handleRevertFile = useCallback(
    async (filePath: string, untracked: boolean) => {
      if (!activeProject) return;
      try {
        const res = await revertGitFile(activeProject, filePath, untracked);
        if (!res.ok) throw new Error(res.error || '撤销失败');
        showMsg(res.message || `已撤销 ${filePath}`);
        setSelectedDiffFile(null);
        setDiffText('');
        await loadProjectGit(activeProject, true);
      } catch (err) {
        showMsg((err as Error).message, true);
      }
    },
    [activeProject, loadProjectGit, showMsg]
  );

  const handleRollbackSnapshot = async (snap: SnapshotItem) => {
    setRollingBackId(snap.id);
    try {
      const res = await postJson<{ ok: boolean; error?: string }>('/api/rollback', { id: snap.id });
      if (!res.ok) throw new Error(res.error || '回滚失败');
      showMsg(`已回滚文件：${snap.targetPath ? folderBasename(snap.targetPath) : snap.id}`);
      await Promise.all([loadSnapshots(), loadProjectGit(activeProject, true)]);
    } catch (err) {
      showMsg('回滚失败：' + (err as Error).message, true);
    } finally {
      setRollingBackId(null);
    }
  };

  const currentPaused = Boolean(status?.settings?.emergencyPaused);
  const handleTogglePause = useCallback(async () => {
    const nextPaused = !currentPaused;
    setStatus((prev) => (prev ? { ...prev, settings: { ...prev.settings, emergencyPaused: nextPaused } } : prev));
    try {
      const data = await postJson<{ emergencyPaused?: boolean }>('/api/pause', { paused: nextPaused });
      showMsg(data.emergencyPaused ? '已开启紧急暂停：所有本地工具调用已被拦截。' : '已恢复本地桥正常运行。');
      await Promise.all([loadStatus(true), loadAudit(true)]);
    } catch (err) {
      setStatus((prev) => (prev ? { ...prev, settings: { ...prev.settings, emergencyPaused: !nextPaused } } : prev));
      showMsg('操作失败：' + (err as Error).message, true);
    }
  }, [currentPaused, loadAudit, loadStatus, showMsg]);

  const handleRestartService = useCallback(async () => {
    setRestarting(true);
    showMsg('正在重启服务，请稍候…');
    try {
      await apiFetch('/api/restart', { method: 'POST' });
    } catch {
      // expected
    }
    for (let i = 0; i < 28; i++) {
      await new Promise((r) => setTimeout(r, 700));
      try {
        const res = await apiFetch('/api/status');
        if (res.ok) {
          showMsg('服务重启完成。');
          setRestarting(false);
          await Promise.all([loadStatus(true), loadAudit(true), loadRoute()]);
          return;
        }
      } catch {
        // retry
      }
    }
    setRestarting(false);
    showMsg('等待重启超时，请在设置中运行环境体检。', true);
  }, [loadAudit, loadRoute, loadStatus, showMsg]);

  const handleStartBridge = async () => {
    setStartingBridge(true);
    try {
      const res = await postJson<{ ok: boolean; error?: string }>('/desktop/start', undefined, false);
      if (!res.ok) throw new Error(res.error || '启动失败');
      showMsg('正在启动本地桥…');
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 650));
        const st = await getJson<BridgeStatus>('/api/status').catch(() => null);
        if (st?.ok) {
          await loadStatus(true);
          showMsg('本地桥已启动。');
          setStartingBridge(false);
          return;
        }
      }
      showMsg('本地桥启动超时，请运行环境体检。', true);
    } catch (err) {
      showMsg((err as Error).message, true);
    } finally {
      setStartingBridge(false);
    }
  };

  const handleShutdownService = async () => {
    setShutdownModalOpen(false);
    try {
      const data = await postJson<{ ok: boolean; error?: string }>('/api/shutdown');
      if (!data.ok) throw new Error(data.error || '无法停止服务');
      showMsg('本地桥正在退出。');
      await loadStatus(true);
    } catch (err) {
      showMsg((err as Error).message, true);
    }
  };

  const loadingInitial = status === null && !serviceDown;
  const workspaceWarning = status?.workspaceProblem?.message || '';
  const hasHealthAlert = Boolean(
    serviceDown || (!loadingInitial && !status?.ok) || desktopEnv?.settingsDamaged || workspaceWarning
  );
  const hasHttps = Boolean(status?.mcpUrl?.startsWith('https://') && !status?.runtimeProblems?.tunnel);
  const isActiveWorkspace =
    Boolean(activeProject) && normPath(activeProject) === normPath(status?.settings?.workspace || '');
  const changedCount = gitSummary?.files?.length || 0;

  const statusChip = useMemo(() => {
    if (loadingInitial) return { color: 'neutral' as const, label: '连接中…' };
    if (serviceDown || !status?.ok) return { color: 'rose' as const, label: '未连接' };
    if (currentPaused) return { color: 'yellow' as const, label: '已暂停' };
    if (workspaceWarning) return { color: 'yellow' as const, label: '工作区异常' };
    return { color: 'lime' as const, label: '运行中' };
  }, [currentPaused, loadingInitial, serviceDown, status, workspaceWarning]);

  // Global Command Palette actions
  const paletteActions = useMemo<PaletteAction[]>(() => {
    const items: PaletteAction[] = [];
    for (const p of projectList) {
      items.push({
        id: `proj-${p.path}`,
        group: '项目',
        label: p.name,
        hint: p.isLocked ? '当前工作区' : '点击浏览',
        active: p.isLocked,
        onSelect: () => selectProject(p.path),
      });
    }
    items.push(
      { id: 'view-review', group: '视图', label: '切换到「变更审查」', hint: 'Ctrl+1', onSelect: () => { setAppView('project'); selectStageTab('review'); } },
      { id: 'view-files', group: '视图', label: '切换到「项目文件」', hint: 'Ctrl+2', onSelect: () => { setAppView('project'); selectStageTab('files'); } },
      { id: 'view-preview', group: '视图', label: '切换到「全宽预览」', hint: 'Ctrl+3', onSelect: () => { setAppView('project'); selectStageTab('preview'); } },
      { id: 'view-activity', group: '视图', label: '切换到「动态与快照」', hint: 'Ctrl+4', onSelect: () => { setAppView('project'); selectStageTab('activity'); } },
      { id: 'view-settings', group: '视图', label: '打开「设置与连接」', hint: 'Ctrl+,', onSelect: () => setAppView('settings') },
      { id: 'act-split', group: '快捷操作', label: splitPreview ? '关闭右侧分屏预览' : '开启右侧 50/50 分屏预览', hint: 'Ctrl+\\', onSelect: () => toggleSplitPreview() }
    );
    if (activeProject && status?.ok && !isActiveWorkspace) {
      items.push({
        id: 'act-set-ws',
        group: '快捷操作',
        label: `将「${folderBasename(activeProject)}」设为当前工作区`,
        onSelect: () => requestSwitchWorkspace(activeProject),
      });
    }
    if (activeProject) {
      items.push(
        { id: 'act-folder', group: '快捷操作', label: '在资源管理器中打开当前项目', onSelect: () => void handleOpenPath(activeProject, 'reveal') },
        { id: 'act-term', group: '快捷操作', label: '在当前项目打开系统终端', onSelect: () => void handleOpenPath(activeProject, 'terminal') }
      );
    }
    if (hasHttps && status?.mcpUrl) {
      items.push({
        id: 'act-copy-mcp',
        group: '快捷操作',
        label: '复制 MCP 接入地址',
        onSelect: () => void handleCopyText(status.mcpUrl || '', 'MCP 接入地址'),
      });
    }
    items.push({
      id: 'act-pause',
      group: '快捷操作',
      label: currentPaused ? '恢复本地桥运行' : '紧急暂停本地桥',
      onSelect: () => void handleTogglePause(),
    });
    return items;
  }, [
    activeProject,
    currentPaused,
    handleCopyText,
    handleOpenPath,
    handleTogglePause,
    hasHttps,
    isActiveWorkspace,
    projectList,
    requestSwitchWorkspace,
    selectProject,
    selectStageTab,
    splitPreview,
    status,
    toggleSplitPreview,
  ]);

  const showPreviewFull = stageTab === 'preview';
  const showPreviewSplit = splitPreview && stageTab !== 'preview';
  const showPreviewAny = showPreviewFull || showPreviewSplit;

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background-secondary-default text-text-primary">
      {/* LEFT SIDEBAR: PROJECTS + SETTINGS DOCK */}
      <aside className="glass-sidebar flex h-full w-[228px] shrink-0 flex-col border-r border-separator-border lg:w-[240px]">
        <div className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-separator-border px-3.5">
          <span className="flex min-w-0 items-center gap-2 truncate text-[13.5px] font-semibold tracking-tight text-text-primary">
            <svg viewBox="0 0 32 32" className="size-[21px] shrink-0 rounded-[6px] shadow-xs" aria-hidden="true">
              <defs>
                <linearGradient id="lb-mark-bg" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#27272a" />
                  <stop offset="100%" stopColor="#09090b" />
                </linearGradient>
              </defs>
              <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="url(#lb-mark-bg)" stroke="rgba(255,255,255,0.16)" />
              <path d="M8 20 C 10 11.5, 22 11.5, 24 20" fill="none" stroke="#fafafa" strokeWidth="2.6" strokeLinecap="round" />
              <circle cx="8" cy="20" r="2.4" fill="#fafafa" />
              <circle cx="24" cy="20" r="2.4" fill="#fafafa" />
              <path d="M16 5.2 L16.9 7.5 L19.2 8.4 L16.9 9.3 L16 11.6 L15.1 9.3 L12.8 8.4 L15.1 7.5 Z" fill="#fafafa" />
            </svg>
            <span className="truncate">Local Bridge</span>
          </span>
          <span
            className="flex shrink-0 items-center gap-1.5 rounded-md border border-separator-border/80 bg-background-primary-default/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-text-secondary"
            title={liveRoute}
          >
            <span
              className={cx(
                'inline-flex size-1.5 rounded-full',
                serviceDown || (!loadingInitial && !status?.ok)
                  ? 'bg-status-rose-text'
                  : currentPaused
                    ? 'bg-status-yellow-text'
                    : 'bg-status-lime-text'
              )}
            />
            {status?.ok ? `:${status.bridgePort}` : 'v1.0.2'}
          </span>
        </div>

        <div className="flex min-h-0 flex-1 flex-col px-2.5 pb-2.5 pt-3">
          <div className="mb-1.5 flex items-center justify-between px-2">
            <span className="text-[11px] font-semibold tracking-wider text-text-secondary uppercase">项目</span>
            <button
              type="button"
              onClick={() => void handleAddProject()}
              title="添加本地项目文件夹"
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-text-secondary transition hover:bg-background-tertiary-default hover:text-text-primary"
            >
              <RiFolderAddLine className="size-3.5" />
              <span>添加</span>
            </button>
          </div>

          <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto" aria-label="项目列表">
            {loadingInitial ? (
              <div className="flex flex-col gap-1.5 px-2 py-1">
                <div className="skeleton-bar h-9 w-full rounded-xl" />
                <div className="skeleton-bar h-9 w-full rounded-xl" />
              </div>
            ) : projectList.length === 0 ? (
              <div className="mx-1 mt-1 rounded-xl border border-dashed border-separator-border px-3 py-4 text-center text-[12px] text-text-secondary">
                暂未配置项目目录
                <div className="mt-2">
                  <Button variant="secondary" size="xs" onClick={() => void handleAddProject()}>
                    选择项目文件夹
                  </Button>
                </div>
              </div>
            ) : (
              projectList.map((proj) => {
                const selected = appView === 'project' && normPath(activeProject) === normPath(proj.path);
                return (
                  <div
                    key={proj.path}
                    className={cx(
                      'group relative flex w-full items-center rounded-[10px] transition-colors duration-150',
                      selected
                        ? 'nav-item-active font-medium'
                        : 'text-text-secondary hover:bg-background-tertiary-default/80 hover:text-text-primary'
                    )}
                  >
                    <button
                      type="button"
                      title={proj.isLocked ? `${proj.path}\n当前服务运行在此工作区` : `${proj.path}\n点击浏览项目`}
                      onClick={() => selectProject(proj.path)}
                      className="flex h-9 min-w-0 flex-1 items-center justify-between gap-2 px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <RiFolder3Line
                          className={cx(
                            'size-4 shrink-0',
                            selected ? 'text-text-primary' : 'text-foreground-icon-secondary group-hover:text-text-primary'
                          )}
                        />
                        <span className={cx('truncate text-[13px]', selected ? 'font-semibold text-text-primary' : 'font-medium')}>
                          {proj.name}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {selected && changedCount > 0 && (
                          <span className="rounded-full bg-text-primary/10 px-1.5 py-0.2 font-mono text-[10.5px] font-semibold tabular-nums text-text-primary">
                            {changedCount}
                          </span>
                        )}
                        {proj.isLocked && (
                          <span className="relative flex size-2 shrink-0" title="当前服务运行在此工作区">
                            <span className="status-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 dark:bg-emerald-400" />
                            <span className="relative inline-flex size-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                          </span>
                        )}
                      </span>
                    </button>
                    {!proj.isLocked && (
                      <div className="mr-1.5 hidden shrink-0 items-center gap-1 group-hover:flex">
                        {status?.ok && (
                          <button
                            type="button"
                            disabled={switchingWorkspace}
                            title={`将「${proj.name}」设为当前工作区`}
                            onClick={(e) => {
                              e.stopPropagation();
                              requestSwitchWorkspace(proj.path);
                            }}
                            className="rounded-md border border-separator-border bg-background-primary-default/90 px-1.5 py-0.5 text-[10.5px] font-medium text-text-primary transition hover:border-text-primary/30 hover:bg-background-primary-default disabled:opacity-50"
                          >
                            {switchingWorkspace ? '…' : '启用'}
                          </button>
                        )}
                        <button
                          type="button"
                          title="从列表移除（不删除本地文件）"
                          aria-label={`从列表移除 ${proj.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleRemoveProject(proj.path);
                          }}
                          className="inline-flex size-5 items-center justify-center rounded-md text-text-secondary opacity-70 transition hover:bg-text-primary/10 hover:text-text-primary hover:opacity-100"
                        >
                          <RiCloseLine className="size-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </nav>

          <div className="mt-2 flex flex-col gap-1 border-t border-separator-border pt-2">
            {hasHttps && (
              <button
                type="button"
                onClick={() => void handleCopyText(status?.mcpUrl || '', 'MCP 接入地址', 'side-mcp')}
                title={status?.mcpUrl || ''}
                className="group flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-[12px] font-medium text-text-secondary transition hover:bg-background-tertiary-default/80 hover:text-text-primary"
              >
                {copiedKey === 'side-mcp' ? (
                  <RiCheckLine className="size-3.5 shrink-0 text-status-lime-text" />
                ) : (
                  <RiLinkM className="size-3.5 shrink-0 text-foreground-icon-secondary group-hover:text-text-primary" />
                )}
                <span className="truncate">{copiedKey === 'side-mcp' ? '已复制 MCP 地址' : '复制 MCP 地址'}</span>
              </button>
            )}
            <button
              type="button"
              title="MCP 连接、安全权限与环境体检 (Ctrl+,)"
              onClick={() => setAppView((v) => (v === 'settings' ? 'project' : 'settings'))}
              className={cx(
                'group flex h-9 w-full items-center justify-between rounded-[10px] px-2.5 text-[13px] transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
                appView === 'settings'
                  ? 'nav-item-active font-semibold'
                  : 'font-medium text-text-secondary hover:bg-background-tertiary-default/80 hover:text-text-primary'
              )}
            >
              <span className="flex items-center gap-2">
                <RiSettings3Line
                  className={cx(
                    'size-4',
                    appView === 'settings' ? 'text-text-primary' : 'text-foreground-icon-secondary group-hover:text-text-primary'
                  )}
                />
                <span>设置与连接</span>
              </span>
              {hasHealthAlert ? (
                <span className="size-2 rounded-full bg-status-yellow-text" />
              ) : (
                <span className="font-mono text-[10px] text-text-secondary opacity-0 transition-opacity group-hover:opacity-70">
                  Ctrl+,
                </span>
              )}
            </button>
            <div className="flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-1">
              <span className="min-w-0 truncate text-[11px] tabular-nums text-text-secondary" title={liveRoute}>
                {status?.ok ? <LiveUptime baseSec={uptimeAnchor.baseSec} syncedAt={uptimeAnchor.syncedAt} /> : '外观主题'}
              </span>
              <ThemeToggle appearance="sidebar-segmented" size="small" className="shrink-0" />
            </div>
          </div>
        </div>
      </aside>

      {/* UNIFIED STAGE SHELL */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="glass-header z-20 flex h-13 shrink-0 items-center justify-between gap-3 border-b border-separator-border px-4">
          {appView === 'project' ? (
            <>
              {/* Left: Project Identity */}
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <h1 className="truncate text-[14.5px] font-semibold tracking-tight text-text-primary" title={activeProject}>
                  {folderBasename(activeProject)}
                </h1>
                {gitSummary?.isGit && gitSummary.branch && (
                  <span className="hidden max-w-[160px] shrink-0 items-center gap-1 truncate rounded-md border border-separator-border bg-background-primary-default px-2 py-0.5 font-mono text-[11px] text-text-secondary lg:inline-flex">
                    <RiGitBranchLine className="size-3 shrink-0" />
                    <span className="truncate">{gitSummary.branch}</span>
                  </span>
                )}
              </div>

              {/* Center: Unified 4-Mode Stage Switcher */}
              <div className="flex shrink-0 items-center gap-0.5 rounded-xl border border-separator-border/80 bg-background-primary-default/70 p-0.5">
                {(
                  [
                    { id: 'review', label: '审查', icon: RiGitCommitLine, badge: changedCount },
                    { id: 'files', label: '文件', icon: RiFolder3Line, badge: 0 },
                    { id: 'preview', label: '预览', icon: RiGlobalLine, badge: 0 },
                    { id: 'activity', label: '动态', icon: RiPulseLine, badge: aiCallsCount },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = stageTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => selectStageTab(tab.id)}
                      className={cx(
                        'flex h-7 items-center gap-1.5 rounded-[9px] px-2.5 text-[12px] transition-all duration-150',
                        active
                          ? 'nav-item-active font-semibold text-text-primary'
                          : 'font-medium text-text-secondary hover:text-text-primary'
                      )}
                    >
                      <Icon className="size-3.5 shrink-0" />
                      <span>{tab.label}</span>
                      {tab.badge > 0 && (
                        <span className="rounded-full bg-text-primary/10 px-1.5 font-mono text-[10px] font-semibold tabular-nums text-text-primary">
                          {tab.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <Button variant="ghost" size="small" leadingIcon={RiArrowLeftLine} onClick={() => setAppView('project')}>
                返回项目
              </Button>
              <h1 className="truncate text-[15px] font-semibold tracking-tight text-text-primary">设置与连接</h1>
            </div>
          )}

          {/* Right: 100% Immutable Global Controls (Zero-CLS) */}
          <div className="flex shrink-0 items-center justify-end gap-1.5">
            {appView === 'project' && (
              <>
                <Button
                  variant={splitPreview && stageTab !== 'preview' ? 'secondary' : 'ghost'}
                  size="small"
                  iconOnly
                  leadingIcon={RiLayoutColumnLine}
                  aria-label="切换分屏预览"
                  title={splitPreview && stageTab !== 'preview' ? '关闭右侧分屏预览 (Ctrl+\\)' : '右侧 50/50 分屏预览 (Ctrl+\\)'}
                  onClick={toggleSplitPreview}
                />
                <Button
                  variant="ghost"
                  size="small"
                  iconOnly
                  leadingIcon={RiCommandLine}
                  aria-label="打开命令面板"
                  title="全局命令面板 (Ctrl+K)"
                  onClick={() => setPaletteOpen(true)}
                />
              </>
            )}

            <Chip color={statusChip.color} variant="subtle">
              {statusChip.label}
            </Chip>

            <span className="mx-0.5 h-4 w-px bg-separator-border" aria-hidden="true" />

            {appView === 'project' && activeProject && (
              <Button
                variant="ghost"
                size="small"
                iconOnly
                leadingIcon={RiRefreshLine}
                aria-label="刷新项目变更"
                title="刷新变更与动态"
                onClick={() => {
                  void loadProjectGit(activeProject, true);
                  void loadAudit(true);
                  void loadSnapshots();
                }}
              />
            )}

            {serviceDown || (!loadingInitial && !status?.ok) ? (
              <Button variant="primary" size="small" leadingIcon={RiPlayCircleLine} onClick={handleStartBridge} disabled={startingBridge}>
                {startingBridge ? '启动中…' : '启动本地桥'}
              </Button>
            ) : (
              <Button
                variant={currentPaused ? 'primary' : 'secondary'}
                size="small"
                leadingIcon={currentPaused ? RiPlayCircleLine : RiPauseCircleLine}
                onClick={() => void handleTogglePause()}
                disabled={loadingInitial}
              >
                {currentPaused ? '恢复运行' : '紧急暂停'}
              </Button>
            )}

            <Dropdown>
              <DropdownTrigger
                aria-label="更多服务操作"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-button-default bg-background-primary-default text-text-secondary shadow-xs transition hover:bg-background-primary-hover hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              >
                <RiMore2Fill className="size-4" />
              </DropdownTrigger>
              <DropdownPopover aria-label="服务操作">
                <DropdownItem
                  onSelect={() => {
                    void Promise.all([
                      loadStatus(true),
                      loadAudit(true),
                      loadRoute(),
                      activeProject ? loadProjectGit(activeProject, true) : Promise.resolve(),
                    ]);
                    showMsg('已刷新全部状态。');
                  }}
                >
                  <span className="flex items-center gap-2">
                    <RiRefreshLine className="size-4 text-text-secondary" />
                    刷新状态
                  </span>
                </DropdownItem>
                <DropdownItem onSelect={() => void handleRestartService()}>
                  <span className="flex items-center gap-2">
                    <RiRestartLine className="size-4 text-text-secondary" />
                    重启服务
                  </span>
                </DropdownItem>
                <DropdownDivider />
                <DropdownItem onSelect={() => setShutdownModalOpen(true)}>
                  <span className="flex items-center gap-2 text-notification-error-foreground">
                    <RiShutDownLine className="size-4" />
                    退出服务
                  </span>
                </DropdownItem>
              </DropdownPopover>
            </Dropdown>
          </div>
        </header>

        {appView === 'project' ? (
          <>
            {activeProject && status?.ok && !isActiveWorkspace && (
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-separator-border bg-background-primary-default/80 px-4 py-1.5 text-[12px]">
                <div className="flex min-w-0 items-center gap-2 text-text-secondary">
                  <span className="inline-flex size-1.5 shrink-0 rounded-full bg-amber-500 dark:bg-amber-400" />
                  <span className="truncate">
                    当前仅在浏览 <strong className="font-semibold text-text-primary">{folderBasename(activeProject)}</strong>
                    {status.settings.workspace ? (
                      <>
                        {' '}· AI 仍服务于{' '}
                        <span className="font-medium text-text-primary">{folderBasename(status.settings.workspace)}</span>
                      </>
                    ) : null}
                  </span>
                </div>
                <Button
                  variant="primary"
                  size="xs"
                  disabled={switchingWorkspace}
                  onClick={() => requestSwitchWorkspace(activeProject)}
                >
                  {switchingWorkspace ? '切换中…' : '设为当前工作区'}
                </Button>
              </div>
            )}
            <main className="flex min-h-0 flex-1 gap-3 overflow-hidden p-3.5">
            {/* PRIMARY STAGE (Hidden only when Preview is full-stage) */}
            {!showPreviewFull && (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                {/* STAGE 1: REVIEW (Working Tree Diff + Recent Commits Diff) */}
                {stageTab === 'review' && (
                  <div key="review" className="animate-page-enter flex min-h-0 flex-1 gap-3 overflow-hidden">
                    {loadingGit && !gitSummary ? (
                      <div className="flex flex-1 flex-col gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-5">
                        <div className="skeleton-bar h-6 w-48" />
                        <div className="skeleton-bar h-40 w-full" />
                      </div>
                    ) : gitSummary?.isGit && (gitSummary.files.length > 0 || (gitSummary.recentCommits?.length || 0) > 0) ? (
                      <>
                        {/* Left Column: Uncommitted / Recent Commits Switcher + File List */}
                        <div className="flex h-full w-[248px] shrink-0 flex-col overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-card lg:w-[272px]">
                          <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-separator-border p-2">
                            <div className="flex flex-1 items-center gap-0.5 rounded-lg bg-background-secondary-default p-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewSource('working');
                                  if (gitSummary.files.length > 0) {
                                    void loadFileDiff(activeProject, gitSummary.files[0]);
                                  } else {
                                    setSelectedDiffFile(null);
                                    setDiffText('');
                                  }
                                }}
                                className={cx(
                                  'flex-1 rounded-md px-2 py-1 text-[11.5px] transition',
                                  reviewSource === 'working'
                                    ? 'bg-background-primary-default font-semibold text-text-primary shadow-xs'
                                    : 'font-medium text-text-secondary hover:text-text-primary'
                                )}
                              >
                                未提交 ({gitSummary.files.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewSource('commits');
                                  const firstCommit = gitSummary.recentCommits?.[0];
                                  if (firstCommit && (!selectedCommit || commitFiles.length === 0)) {
                                    void loadCommitFiles(activeProject, firstCommit);
                                  }
                                }}
                                className={cx(
                                  'flex-1 rounded-md px-2 py-1 text-[11.5px] transition',
                                  reviewSource === 'commits'
                                    ? 'bg-background-primary-default font-semibold text-text-primary shadow-xs'
                                    : 'font-medium text-text-secondary hover:text-text-primary'
                                )}
                              >
                                最近提交 ({gitSummary.recentCommits?.length || 0})
                              </button>
                            </div>
                          </div>

                          {reviewSource === 'commits' && (gitSummary.recentCommits?.length || 0) > 0 && (
                            <div className="max-h-[168px] shrink-0 overflow-y-auto border-b border-separator-border bg-background-secondary-default/30 p-1.5">
                              <div className="flex flex-col gap-0.5">
                                {(gitSummary.recentCommits || []).map((c) => {
                                  const isSel = selectedCommit?.hash === c.hash;
                                  return (
                                    <button
                                      key={c.hash}
                                      type="button"
                                      title={`${c.shortHash} · ${c.subject}\n${new Date(c.at).toLocaleString()}`}
                                      onClick={() => void loadCommitFiles(activeProject, c)}
                                      className={cx(
                                        'flex w-full flex-col rounded-lg px-2 py-1.5 text-left transition',
                                        isSel
                                          ? 'nav-item-active text-text-primary'
                                          : 'text-text-secondary hover:bg-background-tertiary-default/70 hover:text-text-primary'
                                      )}
                                    >
                                      <div className="flex items-center justify-between gap-1.5">
                                        <span className="font-mono text-[10.5px] font-semibold opacity-80">{c.shortHash}</span>
                                        <span className="text-[10px] tabular-nums opacity-60">
                                          {new Date(c.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                        </span>
                                      </div>
                                      <span className="truncate text-[11.5px] font-medium">{c.subject}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                            {reviewSource === 'working' ? (
                              gitSummary.files.length === 0 ? (
                                <div className="flex h-full flex-col items-center justify-center gap-2 px-3 py-8 text-center text-[12px] text-text-secondary">
                                  <span>工作树干净，暂无未提交改动</span>
                                  {(gitSummary.recentCommits?.length || 0) > 0 && (
                                    <Button
                                      variant="secondary"
                                      size="xs"
                                      onClick={() => {
                                        setReviewSource('commits');
                                        const c = gitSummary.recentCommits?.[0];
                                        if (c) void loadCommitFiles(activeProject, c);
                                      }}
                                    >
                                      查看最近提交 Diff
                                    </Button>
                                  )}
                                </div>
                              ) : (
                                <div className="flex flex-col gap-0.5">
                                  {gitSummary.files.map((file) => {
                                    const active = selectedDiffFile?.path === file.path;
                                    const badge =
                                      file.status === 'untracked' ? 'U' : file.status === 'added' ? 'A' : file.status === 'deleted' ? 'D' : 'M';
                                    return (
                                      <button
                                        key={file.path}
                                        type="button"
                                        title={file.path}
                                        onClick={() => void loadFileDiff(activeProject, file)}
                                        className={cx(
                                          'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition',
                                          active
                                            ? 'nav-item-active font-semibold text-text-primary'
                                            : 'text-text-secondary hover:bg-background-tertiary-default/70 hover:text-text-primary'
                                        )}
                                      >
                                        <span className="flex min-w-0 items-center gap-1.5">
                                          <span
                                            className={cx(
                                              'flex size-4 shrink-0 items-center justify-center rounded font-mono text-[10px] font-bold',
                                              file.status === 'untracked' || file.status === 'added'
                                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                                : file.status === 'deleted'
                                                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                                                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                                            )}
                                          >
                                            {badge}
                                          </span>
                                          <span className="truncate font-mono">{file.path}</span>
                                        </span>
                                        {(file.added > 0 || file.deleted > 0) && (
                                          <span className="shrink-0 font-mono text-[10px] tabular-nums opacity-70">
                                            {file.added > 0 ? `+${file.added}` : ''}
                                            {file.deleted > 0 ? ` -${file.deleted}` : ''}
                                          </span>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              )
                            ) : loadingCommitFiles ? (
                              <div className="flex flex-col gap-1.5 p-2">
                                <div className="skeleton-bar h-7 w-full" />
                                <div className="skeleton-bar h-7 w-full" />
                              </div>
                            ) : commitFiles.length === 0 ? (
                              <div className="py-8 text-center text-[12px] text-text-secondary">该提交在当前目录无文件变更</div>
                            ) : (
                              <div className="flex flex-col gap-0.5">
                                {commitFiles.map((file) => {
                                  const active = selectedDiffFile?.path === file.path;
                                  const badge = file.status === 'added' ? 'A' : file.status === 'deleted' ? 'D' : 'M';
                                  return (
                                    <button
                                      key={file.path}
                                      type="button"
                                      title={file.path}
                                      onClick={() => void loadFileDiff(activeProject, file, selectedCommit?.hash)}
                                      className={cx(
                                        'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition',
                                        active
                                          ? 'nav-item-active font-semibold text-text-primary'
                                          : 'text-text-secondary hover:bg-background-tertiary-default/70 hover:text-text-primary'
                                      )}
                                    >
                                      <span className="flex min-w-0 items-center gap-1.5">
                                        <span
                                          className={cx(
                                            'flex size-4 shrink-0 items-center justify-center rounded font-mono text-[10px] font-bold',
                                            file.status === 'added'
                                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                              : file.status === 'deleted'
                                                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                                          )}
                                        >
                                          {badge}
                                        </span>
                                        <span className="truncate font-mono">{file.path}</span>
                                      </span>
                                      {(file.added > 0 || file.deleted > 0) && (
                                        <span className="shrink-0 font-mono text-[10px] tabular-nums opacity-70">
                                          {file.added > 0 ? `+${file.added}` : ''}
                                          {file.deleted > 0 ? ` -${file.deleted}` : ''}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Spacious Diff Canvas */}
                        <div className="min-h-0 min-w-0 flex-1">
                          {selectedDiffFile ? (
                            <DiffViewer
                              projectRoot={activeProject}
                              filePath={selectedDiffFile.path}
                              diff={diffText}
                              added={selectedDiffFile.added}
                              deleted={selectedDiffFile.deleted}
                              untracked={selectedDiffFile.untracked}
                              readOnly={reviewSource === 'commits'}
                              loading={loadingDiff}
                              onCopyForAi={(prompt) => void handleCopyText(prompt, '文件改动上下文')}
                              onOpenFile={(fullPath, mode) => void handleOpenPath(fullPath, mode)}
                              onRevertFile={handleRevertFile}
                              onPreviewHtml={openHtmlInPreview}
                            />
                          ) : (
                            <div className="flex h-full flex-col items-center justify-center gap-2 rounded-2xl border border-separator-border bg-background-primary-default p-6 text-center text-[13px] text-text-secondary shadow-card">
                              <RiGitCommitLine className="size-7 opacity-35" />
                              <span>选择左侧文件查看红绿代码差异</span>
                            </div>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card">
                          <div>
                            <div className="text-[14.5px] font-semibold text-text-primary">
                              {gitSummary?.isGit ? '当前工作树干净，没有未提交的代码改动' : '当前目录未初始化 Git（已为你列出最近更新的文件）'}
                            </div>
                            <p className="mt-1 text-[12.5px] text-text-secondary">
                              当网页端 Gemini / ChatGPT 修改本机代码后，这里的变更文件与红绿 Diff 会自动浮现，支持一键审查、撤销与回传上下文。
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <Button variant="secondary" size="small" leadingIcon={RiFolderOpenLine} disabled={!activeProject} onClick={() => void handleOpenPath(activeProject, 'reveal')}>
                              打开文件夹
                            </Button>
                            <Button variant="secondary" size="small" leadingIcon={RiTerminalBoxLine} disabled={!activeProject} onClick={() => void handleOpenPath(activeProject, 'terminal')}>
                              打开终端
                            </Button>
                          </div>
                        </div>

                        <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card">
                          <div className="mb-3 flex items-center justify-between">
                            <h2 className="text-[14px] font-semibold text-text-primary">最近更新的项目文件</h2>
                            <span className="text-[11.5px] text-text-secondary">点击即可快速打开或预览</span>
                          </div>
                          {!gitSummary?.recentFiles?.length ? (
                            <div className="rounded-xl border border-dashed border-separator-border py-10 text-center text-[12.5px] text-text-secondary">
                              该目录下暂无文件
                            </div>
                          ) : (
                            <div className="flex flex-col divide-y divide-separator-border/70">
                              {gitSummary.recentFiles.map((f) => {
                                const full = `${activeProject.replace(/[\\/]+$/, '')}\\${f.relPath.replace(/\//g, '\\')}`;
                                const isHtml = /\.(html?|htm)$/i.test(f.relPath);
                                return (
                                  <div key={f.relPath} className="cv-card flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1">
                                    <div className="flex min-w-0 items-center gap-2.5">
                                      <RiFile3Line className="size-4 shrink-0 text-foreground-icon-secondary" />
                                      <div className="min-w-0">
                                        <div className="truncate font-mono text-[12.5px] font-medium text-text-primary" title={f.relPath}>
                                          {f.relPath}
                                        </div>
                                        <div className="text-[11px] tabular-nums text-text-secondary">
                                          {new Date(f.modifiedAt).toLocaleString()} · {formatBytes(f.size)}
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                      {isHtml && (
                                        <Button variant="secondary" size="xs" leadingIcon={RiGlobalLine} onClick={() => openHtmlInPreview(f.relPath)}>
                                          内置预览
                                        </Button>
                                      )}
                                      <Button variant="ghost" size="xs" leadingIcon={RiExternalLinkLine} onClick={() => void handleOpenPath(full, 'default')}>
                                        打开
                                      </Button>
                                      <Button variant="ghost" size="xs" iconOnly leadingIcon={RiFolderOpenLine} aria-label="定位" onClick={() => void handleOpenPath(full, 'reveal')} />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </section>
                      </div>
                    )}
                  </div>
                )}

                {/* STAGE 2: FULL-SIZE FILE EXPLORER (Keep-Alive so expanded tree & open file never reset!) */}
                <div
                  className={cx(
                    'min-h-0 flex-1 overflow-hidden',
                    stageTab === 'files' ? 'animate-page-enter flex' : 'hidden'
                  )}
                >
                  <FileExplorerPane
                    projectRoot={activeProject}
                    onPreviewHtml={openHtmlInPreview}
                    onNotify={showMsg}
                    onCopyText={(text, label) => void handleCopyText(text, label)}
                  />
                </div>

                {/* STAGE 4: UNIFIED ACTIVITY + TERMINAL + SNAPSHOTS */}
                {stageTab === 'activity' && (
                  <div key="activity" className="animate-page-enter flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default p-4 shadow-card">
                    <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
                      <PillTabList>
                        <PillTab variant="gray" isSelected={activityFilter === 'all'} onSelect={() => setActivityFilter('all')}>
                          全部记录 ({auditEntries.length})
                        </PillTab>
                        <PillTab variant="gray" isSelected={activityFilter === 'ok'} onSelect={() => setActivityFilter('ok')}>
                          成功
                        </PillTab>
                        <PillTab variant="gray" isSelected={activityFilter === 'err'} onSelect={() => setActivityFilter('err')}>
                          异常与拦截
                        </PillTab>
                        <PillTab
                          variant="gray"
                          isSelected={activityFilter === 'snapshots'}
                          onSelect={() => {
                            setActivityFilter('snapshots');
                            void loadSnapshots();
                          }}
                        >
                          <span className="flex items-center gap-1">
                            <RiHistoryLine className="size-3.5" />
                            快照回滚 ({snapshots.length})
                          </span>
                        </PillTab>
                      </PillTabList>

                      <div className="flex items-center gap-2">
                        {activityFilter !== 'snapshots' && (
                          <SearchField
                            aria-label="搜索动态"
                            placeholder="筛选操作或命令…"
                            size="small"
                            shape="pill"
                            value={auditQuery}
                            onChange={setAuditQuery}
                            className="w-48"
                          />
                        )}
                        <Button
                          variant="secondary"
                          size="small"
                          leadingIcon={RiTerminalBoxLine}
                          disabled={!activeProject}
                          onClick={() => void handleOpenPath(activeProject, 'terminal')}
                        >
                          打开终端
                        </Button>
                      </div>
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                      {activityFilter === 'snapshots' ? (
                        snapshots.length === 0 ? (
                          <div className="flex h-48 flex-col items-center justify-center gap-2 text-center text-[13px] text-text-secondary">
                            <RiHistoryLine className="size-6 opacity-40" />
                            <span>当前暂无文件快照记录（AI 每次改写文件前会自动备份）</span>
                          </div>
                        ) : (
                          <div className="flex flex-col gap-2">
                            {snapshots.map((snap) => (
                              <div key={snap.id} className="cv-card flex items-center justify-between gap-3 rounded-xl border border-separator-border bg-background-secondary-default/40 px-3.5 py-2.5">
                                <div className="min-w-0">
                                  <div className="truncate font-mono text-[12.5px] font-medium text-text-primary" title={snap.targetPath || snap.id}>
                                    {snap.targetPath || snap.id}
                                  </div>
                                  <div className="mt-0.5 text-[11px] tabular-nums text-text-secondary">
                                    {new Date(snap.at).toLocaleString()} · {humanToolLabel(snap.tool)} · {formatBytes(snap.bytes)}
                                  </div>
                                </div>
                                <Button
                                  variant="secondary"
                                  size="xs"
                                  leadingIcon={RiArrowGoBackLine}
                                  disabled={rollingBackId === snap.id}
                                  onClick={() => void handleRollbackSnapshot(snap)}
                                >
                                  {rollingBackId === snap.id ? '还原中…' : '一键回滚'}
                                </Button>
                              </div>
                            ))}
                          </div>
                        )
                      ) : filteredAudit.length === 0 ? (
                        <div className="flex h-48 flex-col items-center justify-center gap-2 text-center text-[13px] text-text-secondary">
                          <RiPulseLine className="size-6 opacity-40" />
                          <span>{auditEntries.length === 0 ? '暂无 AI 执行记录' : '没有匹配的记录'}</span>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-2">
                          {filteredAudit.map((entry, idx) => (
                            <div
                              key={`${entry.at}-${entry.tool}-${idx}`}
                              className="cv-card flex items-start justify-between gap-3 rounded-xl border border-separator-border bg-background-secondary-default/40 px-3.5 py-2.5"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[13px] font-semibold text-text-primary" title={entry.tool}>
                                    {humanToolLabel(entry.tool)}
                                  </span>
                                  <span className="font-mono text-[11px] text-text-secondary">{entry.tool}</span>
                                  <Chip color={entry.ok ? 'lime' : 'rose'} variant="subtle">{entry.outcome}</Chip>
                                </div>
                                {(entry.reason || entry.summary) && (
                                  <div className="mt-1 break-all font-mono text-[11.5px] text-text-secondary">
                                    {entry.reason || entry.summary}
                                  </div>
                                )}
                              </div>
                              <div className="flex shrink-0 flex-col items-end gap-1">
                                <span className="font-mono text-[11px] tabular-nums text-text-secondary">
                                  {new Date(entry.at).toLocaleTimeString()} · {entry.durationMs}ms
                                </span>
                                {!entry.ok && (
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    leadingIcon={RiSparkling2Line}
                                    onClick={() =>
                                      void handleCopyText(
                                        `本地操作 \`${entry.tool}\` 报错：\n\`\`\`\n${entry.reason || entry.summary || entry.outcome}\n\`\`\`\n请帮我排查并修复。`,
                                        '报错上下文'
                                      )
                                    }
                                  >
                                    复制报错给 AI
                                  </Button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* KEEP-ALIVE PREVIEW STAGE (Full-stage in Preview mode, 50/50 split when Split View is on, instant 0ms resume!) */}
            <div
              className={cx(
                'min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
                showPreviewAny ? 'animate-page-enter flex' : 'hidden'
              )}
            >
              <PreviewPane
                activeUrl={previewState.url}
                localDoc={previewState.localDoc}
                onNavigateUrl={(url) => updatePreviewState((prev) => ({ ...prev, url }))}
                onClearLocalDoc={() => updatePreviewState((prev) => ({ ...prev, localDoc: null }))}
              />
            </div>
          </main>
          </>
        ) : (
          <SettingsView
            tab={settingsTab}
            onTabChange={setSettingsTab}
            status={status}
            serviceDown={serviceDown}
            desktopEnv={desktopEnv}
            liveRoute={liveRoute}
            auditEntries={auditEntries}
            restarting={restarting}
            onReloadAll={async () => {
              await loadStatus(true);
            }}
            onLoadAudit={async () => {
              await loadAudit(true);
            }}
            onLoadEnvironment={loadEnvironment}
            onLoadRoute={loadRoute}
            onRestartService={handleRestartService}
            onReturnProject={() => setAppView('project')}
            onNotify={showMsg}
            onCopyText={(text, label, key) => void handleCopyText(text, label, key)}
            copiedKey={copiedKey}
          />
        )}
      </div>

      {/* Global Command Palette (Ctrl+K) */}
      <CommandPalette isOpen={paletteOpen} onClose={() => setPaletteOpen(false)} actions={paletteActions} />

      {/* Floating Bottom-Right Toast Stack */}
      {toasts.length > 0 && (
        <div aria-live="polite" className="pointer-events-none fixed right-6 bottom-6 z-40 flex max-w-sm flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              role="status"
              className={cx(
                'animate-toast-enter pointer-events-auto flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-[13px] shadow-lg backdrop-blur-xl',
                t.isErr
                  ? 'border-status-rose-background bg-notification-error-background/95 text-notification-error-foreground'
                  : 'border-separator-border bg-background-primary-default/95 text-text-primary'
              )}
            >
              <span className="flex items-center gap-2">
                {t.isErr ? (
                  <RiErrorWarningLine className="size-4 shrink-0 text-notification-error-foreground" />
                ) : (
                  <RiCheckLine className="size-4 shrink-0 text-status-lime-text" />
                )}
                <span>{t.text}</span>
              </span>
              <button type="button" onClick={() => dismissToast(t.id)} className="rounded p-0.5 opacity-60 transition hover:opacity-100" aria-label="关闭提示">
                <RiCloseLine className="size-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Busy-Switch Guard Modal */}
      <Modal isOpen={Boolean(busySwitchTarget)} onOpenChange={(open) => !open && setBusySwitchTarget(null)} size="sm">
        <ModalDialog>
          <ModalHeader title="确认切换当前工作区" description="AI 刚才正在操作当前项目，切换后将立即指向新目录。" />
          <ModalBody>
            <p className="text-[13px] text-text-secondary">
              当前工作区「{folderBasename(status?.settings?.workspace || '')}」在过去 15 秒内有 AI 调用记录。确认现在将工作区切换到「{folderBasename(busySwitchTarget || '')}」吗？
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setBusySwitchTarget(null)}>取消</Button>
            <Button
              variant="primary"
              onClick={() => {
                const target = busySwitchTarget;
                setBusySwitchTarget(null);
                if (target) void commitSwitchWorkspace(target);
              }}
            >
              确认切换
            </Button>
          </ModalFooter>
        </ModalDialog>
      </Modal>

      {/* Shutdown Modal */}
      <Modal isOpen={shutdownModalOpen} onOpenChange={setShutdownModalOpen} size="sm">
        <ModalDialog>
          <ModalHeader title="退出本地桥服务" description="退出后网页端 AI 将暂时无法访问本机工作区。" tone="danger" icon={RiDeleteBinLine} />
          <ModalBody>
            <p className="text-[13px] text-text-secondary">确认完全退出服务吗？退出后可随时在顶部点击「启动本地桥」重新开启。</p>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setShutdownModalOpen(false)}>取消</Button>
            <Button variant="danger" onClick={() => void handleShutdownService()}>确认退出</Button>
          </ModalFooter>
        </ModalDialog>
      </Modal>
    </div>
  );
}
