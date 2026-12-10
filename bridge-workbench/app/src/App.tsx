import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  RiArrowLeftLine,
  RiCheckLine,
  RiCloseLine,
  RiCommandLine,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiFolder3Line,
  RiFolderAddLine,
  RiGitBranchLine,
  RiGitCommitLine,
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
} from '@remixicon/react';

import {
  apiFetch,
  type AuditEntry,
  type BridgeStatus,
  type DesktopEnvironment,
  getDesktopEnvironment,
  getDesktopRoute,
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
  postNativeMessage,
  revertGitFile,
  saveProjectsRegistry,
  selectDesktopFolder,
  type SnapshotItem,
  startDesktopBridge,
  subscribeDesktopFsChanged,
} from '@/api/bridge';
import { ActivityPane } from '@/components/workbench/ActivityPane';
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
  ModalFooter,
  ModalHeader,
} from '@/components/base/modal/modal';
import { CommandPalette, type PaletteAction } from '@/components/workbench/CommandPalette';
import { FileExplorerPane } from '@/components/workbench/FileExplorerPane';
import { buildLocalPreviewUrl, PreviewPane } from '@/components/workbench/PreviewPane';
import { ReviewPane } from '@/components/workbench/ReviewPane';
import { type SettingsTab, SettingsView } from '@/components/workbench/SettingsView';
import {
  cancelPrefetch,
  diffTextCache,
  invalidateProjectCaches,
  normCacheRoot,
  schedulePrefetch,
} from '@/utils/cache';
import { cx } from '@/utils/cx';

type AppView = 'project' | 'settings';
type StageTab = 'files' | 'review' | 'activity';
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
  web_inspect: '后台网页体检',
  web_act: '后台网页交互',
  web_eval: '执行网页脚本',
  web_console: '查看网页日志',
  web_close: '关闭后台浏览器',
  window_list: '列出打开窗口',
  window_capture: '后台单窗口抓图',
  blender_inspect: 'Blender 后台检视',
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
  const [stageTab, setStageTab] = useState<StageTab>('files');
  const [splitPreview, setSplitPreview] = useState(false);
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('lb.splitRatio'));
      if (Number.isFinite(saved) && saved >= 28 && saved <= 72) return saved;
    } catch {
      // ignore
    }
    return 50;
  });
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const splitContainerRef = useRef<HTMLElement | null>(null);
  const splitPrimaryRef = useRef<HTMLDivElement | null>(null);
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
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    body: string;
    confirmLabel: string;
    tone?: 'danger' | 'primary';
    onConfirm: () => void | Promise<void>;
  } | null>(null);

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
      const env = await getDesktopEnvironment();
      setDesktopEnv(env);
      return env;
    } catch {
      return null;
    }
  }, []);

  const loadRoute = useCallback(async () => {
    try {
      const res = await getDesktopRoute();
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
      const res = await getGitSummary(root, force);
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
      const cacheKey = `${normCacheRoot(root)}::${commitHash || 'working'}::${file.path}`;
      const hit = diffTextCache.get(cacheKey);
      if (hit !== undefined) {
        setDiffText(hit);
        setLoadingDiff(false);
        return;
      }
      // Stale-while-revalidate: avoid flashing blank spinner on fast local git diff reads
      const spinnerTimer = window.setTimeout(() => setLoadingDiff(true), 160);
      try {
        const res = commitHash
          ? await getGitCommitFileDiff(root, commitHash, file.path)
          : await getGitDiff(root, file.path, file.untracked);
        const text = res.diff || '';
        diffTextCache.set(cacheKey, text);
        setDiffText(text);
      } catch (err) {
        setDiffText('');
        showMsg('读取文件差异失败：' + (err as Error).message, true);
      } finally {
        window.clearTimeout(spinnerTimer);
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
      setStageTab(tab);
      if (activeProject) projectTabCacheRef.current[normPath(activeProject)] = tab;
      if (tab === 'activity') void loadSnapshots();
    },
    [activeProject, loadSnapshots]
  );

  const toggleSplitPreview = useCallback(() => {
    setSplitPreview((v) => !v);
  }, []);

  // Switch inspected project with instant 0ms state restoration
  const selectProject = useCallback((projectPath: string) => {
    const key = normPath(projectPath);
    setActiveProject(projectPath);
    setAppView('project');
    setStageTab(projectTabCacheRef.current[key] || 'files');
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
      setSplitPreview(true);
    },
    [activeProject, updatePreviewState]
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
        void loadStatus();
        void loadAudit();
      }
    }, 8000);
    const routeTimer = window.setInterval(() => {
      if (!document.hidden) void loadRoute();
    }, 30000);

    const syncNativeTheme = () => {
      const isDark = document.documentElement.classList.contains('dark');
      postNativeMessage({ type: 'theme', dark: isDark });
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
    // Real-time FileSystemWatcher push from C# host (instant refresh with 0 idle git.exe polling)
    const unsubscribeFs = subscribeDesktopFsChanged((changedRoot) => {
      if (normPath(changedRoot) === normPath(activeProject) && !document.hidden && appView === 'project') {
        invalidateProjectCaches(activeProject);
        void loadProjectGit(activeProject, false);
      }
    });
    // 30s low-frequency safety fallback (hits 0.01ms C# fingerprint cache when clean)
    const gitTimer = window.setInterval(() => {
      if (!document.hidden && appView === 'project') void loadProjectGit(activeProject, false);
    }, 30000);
    return () => {
      unsubscribeFs();
      window.clearInterval(gitTimer);
    };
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

  // Global keyboard shortcuts + Review Up/Down + Escape split dismiss
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inEditable = tag === 'INPUT' || tag === 'TEXTAREA' || Boolean((e.target as HTMLElement | null)?.isContentEditable);

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (inEditable || paletteOpen) return;
        if (e.key === 'Escape' && splitPreview) {
          e.preventDefault();
          setSplitPreview(false);
          return;
        }
        if (appView === 'project' && stageTab === 'review' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          const list = reviewSource === 'commits' ? commitFiles : (gitSummary?.files || []);
          if (list.length === 0 || !activeProject) return;
          e.preventDefault();
          const curIdx = selectedDiffFile ? list.findIndex((f) => f.path === selectedDiffFile.path) : -1;
          const nextIdx =
            e.key === 'ArrowDown'
              ? curIdx < 0
                ? 0
                : Math.min(list.length - 1, curIdx + 1)
              : curIdx <= 0
                ? 0
                : curIdx - 1;
          const target = list[nextIdx];
          if (target && target.path !== selectedDiffFile?.path) {
            void loadFileDiff(activeProject, target, reviewSource === 'commits' ? selectedCommit?.hash : undefined);
          }
        }
        return;
      }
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
        selectStageTab('files');
      } else if (k === '2') {
        e.preventDefault();
        setAppView('project');
        selectStageTab('review');
      } else if (k === '3') {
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
  }, [activeProject, appView, commitFiles, gitSummary, loadFileDiff, paletteOpen, reviewSource, selectStageTab, selectedCommit, selectedDiffFile, splitPreview, stageTab, toggleSplitPreview]);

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
          extraDirectories: (s.extraDirectories || []).filter(Boolean),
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
      const fromName = currentWs ? folderBasename(currentWs) : '未设置';
      const toName = folderBasename(targetPath);
      setConfirmAction({
        title: '确认切换当前工作区',
        description: recentlyActive && currentWs
          ? 'AI 刚才正在操作当前项目，切换后将立即指向新目录。'
          : '切换后 AI 的所有本地读写与命令都将指向新项目根目录。',
        body: recentlyActive && currentWs
          ? `当前工作区「${fromName}」在过去 15 秒内有 AI 调用记录。确认立即切换到「${toName}」（${targetPath}）吗？`
          : `确认将当前服务工作区从「${fromName}」切换到「${toName}」（${targetPath}）吗？`,
        confirmLabel: '确认切换',
        tone: recentlyActive && currentWs ? 'danger' : 'primary',
        onConfirm: () => void commitSwitchWorkspace(targetPath),
      });
    },
    [auditEntries, commitSwitchWorkspace, status]
  );

  const handleAddProject = async () => {
    try {
      const data = await selectDesktopFolder();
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

  const handleRemoveProject = (targetPath: string) => {
    if (normPath(targetPath) === normPath(status?.settings?.workspace || '')) {
      showMsg('当前正在服务的工作区不可移除，请先切换其他项目为工作区。', true);
      return;
    }
    const name = folderBasename(targetPath);
    setConfirmAction({
      title: '确认移除项目',
      description: '仅从左侧项目列表移除，不会删除本地磁盘文件。',
      body: `确认将「${name}」（${targetPath}）从项目列表中移除吗？移除后可随时重新添加。`,
      confirmLabel: '确认移除',
      tone: 'danger',
      onConfirm: async () => {
        const nextReg = projectRegistry.filter((p) => normPath(p) !== normPath(targetPath));
        setProjectRegistry(nextReg);
        await saveProjectsRegistry(nextReg);
        if (normPath(activeProject) === normPath(targetPath)) {
          selectProject(status?.settings?.workspace || nextReg[0] || '');
        }
        showMsg(`已从列表移除「${name}」（本地文件未删除）`);
      },
    });
  };

  const handleRevertFile = useCallback(
    async (filePath: string, untracked: boolean) => {
      if (!activeProject) return;
      setConfirmAction({
        title: untracked ? '确认删除未跟踪文件' : '确认撤销文件改动',
        description: '此操作会直接修改本地工作区文件且不可撤销。',
        body: untracked
          ? `确认永久删除未跟踪的新文件「${filePath}」吗？`
          : `确认丢弃「${filePath}」的所有未提交改动并恢复到上次提交状态吗？`,
        confirmLabel: untracked ? '确认删除' : '确认撤销',
        tone: 'danger',
        onConfirm: async () => {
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
      });
    },
    [activeProject, loadProjectGit, showMsg]
  );

  const handleRollbackSnapshot = (snap: SnapshotItem) => {
    const targetLabel = snap.targetPath ? folderBasename(snap.targetPath) : snap.id;
    setConfirmAction({
      title: '确认回滚历史快照',
      description: '将使用该快照覆盖当前磁盘文件内容。',
      body: `确认将「${targetLabel}」回滚到此快照吗？当前未保存的本地内容将被覆盖。`,
      confirmLabel: '确认回滚',
      tone: 'danger',
      onConfirm: async () => {
        setRollingBackId(snap.id);
        try {
          const res = await postJson<{ ok: boolean; error?: string }>('/api/rollback', { id: snap.id });
          if (!res.ok) throw new Error(res.error || '回滚失败');
          showMsg(`已回滚文件：${targetLabel}`);
          await Promise.all([loadSnapshots(), loadProjectGit(activeProject, true)]);
        } catch (err) {
          showMsg('回滚失败：' + (err as Error).message, true);
        } finally {
          setRollingBackId(null);
        }
      },
    });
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
      const res = await startDesktopBridge();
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

  const requestRestartService = useCallback(() => {
    setConfirmAction({
      title: '确认重启本地桥服务',
      description: '重启期间进行中的 MCP 调用会短暂断开约 2 秒。',
      body: '确认现在重启服务以重新加载配置和最新工具吗？',
      confirmLabel: '确认重启',
      tone: 'primary',
      onConfirm: () => void handleRestartService(),
    });
  }, [handleRestartService]);

  const handleShutdownService = async () => {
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
      { id: 'view-files', group: '视图', label: '切换到「项目文件」', hint: 'Ctrl+1', onSelect: () => { setAppView('project'); selectStageTab('files'); } },
      { id: 'view-review', group: '视图', label: '切换到「变更审查」', hint: 'Ctrl+2', onSelect: () => { setAppView('project'); selectStageTab('review'); } },
      { id: 'view-activity', group: '视图', label: '切换到「动态与快照」', hint: 'Ctrl+3', onSelect: () => { setAppView('project'); selectStageTab('activity'); } },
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

  const handleSelectWorkingFile = useCallback(
    (file: GitChangedFile) => {
      if (activeProject) void loadFileDiff(activeProject, file);
    },
    [activeProject, loadFileDiff]
  );
  const handleSelectCommit = useCallback(
    (commit: GitCommitSummary) => {
      if (activeProject) void loadCommitFiles(activeProject, commit);
    },
    [activeProject, loadCommitFiles]
  );
  const handleSelectCommitFile = useCallback(
    (file: GitChangedFile, hash?: string) => {
      if (activeProject) void loadFileDiff(activeProject, file, hash);
    },
    [activeProject, loadFileDiff]
  );
  const handleClearDiffSelection = useCallback(() => {
    setSelectedDiffFile(null);
    setDiffText('');
  }, []);
  const handleCopyDiffForAi = useCallback(
    (prompt: string) => void handleCopyText(prompt, '文件改动上下文'),
    [handleCopyText]
  );
  const handleOpenPathVoid = useCallback(
    (fullPath: string, mode: 'default' | 'reveal' | 'vscode' | 'terminal') => void handleOpenPath(fullPath, mode),
    [handleOpenPath]
  );
  const handleCopyTextVoid = useCallback(
    (txt: string, label: string) => void handleCopyText(txt, label),
    [handleCopyText]
  );
  const handleCloseSplit = useCallback(() => setSplitPreview(false), []);
  const handleNavigatePreviewUrl = useCallback(
    (url: string) => updatePreviewState((prev) => ({ ...prev, url })),
    [updatePreviewState]
  );
  const handleClearPreviewLocalDoc = useCallback(
    () => updatePreviewState((prev) => ({ ...prev, localDoc: null })),
    [updatePreviewState]
  );

  const showPreviewSplit = splitPreview;

  const startSplitDrag = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      const container = splitContainerRef.current;
      if (!container) return;
      setIsDraggingSplit(true);
      const rect = container.getBoundingClientRect();
      let latestRatio = splitRatio;
      let rafId: number | null = null;

      const onMove = (ev: MouseEvent) => {
        if (rect.width <= 0) return;
        const pct = ((ev.clientX - rect.left) / rect.width) * 100;
        latestRatio = Math.max(28, Math.min(72, Math.round(pct * 10) / 10));
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            if (splitPrimaryRef.current) {
              splitPrimaryRef.current.style.width = `${latestRatio}%`;
            }
          });
        }
      };
      const onUp = () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        setSplitRatio(latestRatio);
        setIsDraggingSplit(false);
        try {
          window.localStorage.setItem('lb.splitRatio', String(latestRatio));
        } catch {
          // ignore
        }
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [splitRatio]
  );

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
                      onMouseEnter={() => {
                        const k = normPath(proj.path);
                        if (!gitCacheRef.current[k]) {
                          schedulePrefetch(`proj:${k}`, async () => {
                            const res = await getGitSummary(proj.path, false);
                            gitCacheRef.current[k] = res;
                          });
                        }
                      }}
                      onMouseLeave={() => cancelPrefetch(`proj:${normPath(proj.path)}`)}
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

              {/* Center: Unified 3-Mode Stage Switcher */}
              <div className="flex shrink-0 items-center gap-0.5 rounded-xl border border-separator-border/80 bg-background-primary-default/70 p-0.5">
                {(
                  [
                    { id: 'files', label: '文件', icon: RiFolder3Line, badge: 0 },
                    { id: 'review', label: '审查', icon: RiGitCommitLine, badge: changedCount },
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
                  variant={splitPreview ? 'secondary' : 'ghost'}
                  size="small"
                  iconOnly
                  leadingIcon={RiLayoutColumnLine}
                  aria-label="切换分屏预览"
                  title={splitPreview ? '关闭右侧分屏预览 (Ctrl+\\)' : '右侧可拖拽分屏预览 (Ctrl+\\)'}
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
                <DropdownItem onSelect={() => requestRestartService()}>
                  <span className="flex items-center gap-2">
                    <RiRestartLine className="size-4 text-text-secondary" />
                    重启服务
                  </span>
                </DropdownItem>
                <DropdownDivider />
                <DropdownItem
                  onSelect={() =>
                    setConfirmAction({
                      title: '退出本地桥服务',
                      description: '退出后网页端 AI 将暂时无法访问本机工作区。',
                      body: '确认完全退出服务吗？退出后可随时在顶部点击「启动本地桥」重新开启。',
                      confirmLabel: '确认退出',
                      tone: 'danger',
                      onConfirm: () => void handleShutdownService(),
                    })
                  }
                >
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
            <main
              ref={splitContainerRef}
              className={cx(
                'flex min-h-0 flex-1 overflow-hidden p-3.5',
                !showPreviewSplit && 'gap-3',
                isDraggingSplit && 'cursor-col-resize select-none'
              )}
            >
            {/* PRIMARY STAGE */}
            <div
              ref={splitPrimaryRef}
              style={showPreviewSplit ? { width: `${splitRatio}%` } : undefined}
              className={cx(
                'flex min-h-0 min-w-0 flex-col overflow-hidden',
                showPreviewSplit ? 'shrink-0' : 'flex-1'
              )}
            >
                {/* STAGE 1: REVIEW (Keep-Alive + memoized ReviewPane for 0ms switching & zero unrelated re-renders) */}
                <div
                  className={cx(
                    'min-h-0 flex-1 gap-3 overflow-hidden',
                    stageTab === 'review' ? 'flex' : 'hidden'
                  )}
                >
                  <ReviewPane
                    activeProject={activeProject}
                    gitSummary={gitSummary}
                    loadingGit={loadingGit}
                    reviewSource={reviewSource}
                    onChangeReviewSource={setReviewSource}
                    selectedCommit={selectedCommit}
                    commitFiles={commitFiles}
                    loadingCommitFiles={loadingCommitFiles}
                    selectedDiffFile={selectedDiffFile}
                    diffText={diffText}
                    loadingDiff={loadingDiff}
                    onSelectWorkingFile={handleSelectWorkingFile}
                    onSelectCommit={handleSelectCommit}
                    onSelectCommitFile={handleSelectCommitFile}
                    onClearSelection={handleClearDiffSelection}
                    onCopyForAi={handleCopyDiffForAi}
                    onOpenPath={handleOpenPathVoid}
                    onRevertFile={handleRevertFile}
                    onPreviewHtml={openHtmlInPreview}
                    formatBytes={formatBytes}
                  />
                </div>

                {/* STAGE 2: FULL-SIZE FILE EXPLORER (Keep-Alive so expanded tree & open file never reset!) */}
                <div
                  className={cx(
                    'min-h-0 flex-1 overflow-hidden',
                    stageTab === 'files' ? 'flex' : 'hidden'
                  )}
                >
                  <FileExplorerPane
                    projectRoot={activeProject}
                    isActiveTab={appView === 'project' && stageTab === 'files'}
                    autoCollapseTree={showPreviewSplit}
                    isDragging={isDraggingSplit}
                    onPreviewHtml={openHtmlInPreview}
                    onNotify={showMsg}
                    onCopyText={handleCopyTextVoid}
                  />
                </div>

                {/* STAGE 3: UNIFIED ACTIVITY + TERMINAL + SNAPSHOTS (Keep-Alive for 0ms switching) */}
                <div
                  className={cx(
                    'min-h-0 flex-1 overflow-hidden',
                    stageTab === 'activity' ? 'flex' : 'hidden'
                  )}
                >
                  <ActivityPane
                    activeProject={activeProject}
                    activityFilter={activityFilter}
                    onFilterChange={setActivityFilter}
                    auditEntries={auditEntries}
                    filteredAudit={filteredAudit}
                    auditQuery={auditQuery}
                    onAuditQueryChange={setAuditQuery}
                    snapshots={snapshots}
                    rollingBackId={rollingBackId}
                    onLoadSnapshots={() => void loadSnapshots()}
                    onRollbackSnapshot={(snap) => void handleRollbackSnapshot(snap)}
                    onOpenTerminal={() => void handleOpenPath(activeProject, 'terminal')}
                    onCopyError={(entry) =>
                      void handleCopyText(
                        `本地操作 \`${entry.tool}\` 报错：\n\`\`\`\n${entry.reason || entry.summary || entry.outcome}\n\`\`\`\n请帮我排查并修复。`,
                        '报错上下文'
                      )
                    }
                    humanToolLabel={humanToolLabel}
                    formatBytes={formatBytes}
                  />
                </div>
            </div>

            {/* DRAGGABLE RESIZE HANDLE (Active only in Split Mode; double-click resets to 50%) */}
            {showPreviewSplit && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="拖拽调节分屏比例（双击还原 50%）"
                title="拖拽调节左右比例 · 双击还原 50%"
                onMouseDown={startSplitDrag}
                onDoubleClick={() => {
                  setSplitRatio(50);
                  try {
                    window.localStorage.setItem('lb.splitRatio', '50');
                  } catch {
                    // ignore
                  }
                }}
                className="group flex w-3 shrink-0 cursor-col-resize items-center justify-center"
              >
                <div
                  className={cx(
                    'h-12 w-1 rounded-full transition-all duration-150',
                    isDraggingSplit
                      ? 'h-20 bg-text-primary/60'
                      : 'bg-separator-border group-hover:h-16 group-hover:bg-text-secondary/60'
                  )}
                />
              </div>
            )}

            {/* KEEP-ALIVE PREVIEW DRAWER (On-demand draggable resizable split preview) */}
            <div
              className={cx(
                'min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
                showPreviewSplit ? 'flex' : 'hidden'
              )}
            >
              <PreviewPane
                activeUrl={previewState.url}
                localDoc={previewState.localDoc}
                isSplit={showPreviewSplit}
                isDragging={isDraggingSplit}
                onCloseSplit={handleCloseSplit}
                onNavigateUrl={handleNavigatePreviewUrl}
                onClearLocalDoc={handleClearPreviewLocalDoc}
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

      {/* Unified Safety Confirmation Modal */}
      <Modal
        isOpen={Boolean(confirmAction)}
        onOpenChange={(open) => !open && setConfirmAction(null)}
        size="sm"
        role="alertdialog"
        isDismissable={confirmAction?.tone !== 'danger'}
      >
        <ModalHeader
            title={confirmAction?.title || ''}
            description={confirmAction?.description || ''}
            tone={confirmAction?.tone === 'danger' ? 'danger' : undefined}
            icon={confirmAction?.tone === 'danger' ? RiDeleteBinLine : undefined}
          />
          <ModalBody>
            <p className="text-[13px] leading-relaxed text-text-secondary break-all">{confirmAction?.body}</p>
          </ModalBody>
          <ModalFooter>
            <Button
              variant="secondary"
              autoFocus={confirmAction?.tone === 'danger'}
              onClick={() => setConfirmAction(null)}
            >
              取消
            </Button>
            <Button
              variant={confirmAction?.tone === 'danger' ? 'danger' : 'primary'}
              onClick={() => {
                const fn = confirmAction?.onConfirm;
                setConfirmAction(null);
                if (fn) void fn();
              }}
            >
              {confirmAction?.confirmLabel || '确认'}
            </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
