import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RiCheckDoubleLine,
  RiCheckLine,
  RiCloseLine,
  RiComputerLine,
  RiDeleteBinLine,
  RiDownloadLine,
  RiEyeLine,
  RiEyeOffLine,
  RiFileCopyLine,
  RiFolder3Line,
  RiFolderAddLine,
  RiFolderOpenLine,
  RiGlobalLine,
  RiHome7Fill,
  RiHomeLine,
  RiLinkM,
  RiLockLine,
  RiMore2Fill,
  RiPauseCircleLine,
  RiPlayCircleLine,
  RiPulseLine,
  RiRefreshLine,
  RiRestartLine,
  RiSave3Line,
  RiShieldCheckLine,
  RiShieldFlashLine,
  RiShieldKeyholeLine,
  RiShutDownLine,
  RiToolsLine,
} from '@remixicon/react';

import {
  apiFetch,
  type AuditEntry,
  type BridgeStatus,
  type DesktopEnvironment,
  getJson,
  postJson,
} from '@/api/bridge';
import { ThemeToggle } from '@/components/application/theme/theme-toggle';
import { Accordion, AccordionItem } from '@/components/base/accordion/accordion';
import { Chip } from '@/components/base/badges/chip';
import { Counter } from '@/components/base/badges/counter';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import {
  Dropdown,
  DropdownDivider,
  DropdownItem,
  DropdownPopover,
  DropdownTrigger,
} from '@/components/base/dropdown/dropdown';
import { HintText } from '@/components/base/input/hint-text';
import { InputBase } from '@/components/base/input/input';
import { Label } from '@/components/base/input/label';
import {
  Modal,
  ModalBody,
  ModalDialog,
  ModalFooter,
  ModalHeader,
} from '@/components/base/modal/modal';
import { SearchField } from '@/components/base/search-field/search-field';
import { Select, SelectItem } from '@/components/base/select/select';
import { Spinner } from '@/components/base/spinner/spinner';
import { Switch } from '@/components/base/switch/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableColumn,
  TableHeader,
  TableRow,
} from '@/components/base/table/table';
import { PillTab, PillTabList } from '@/components/base/tabs/pill-tab';
import { cx } from '@/utils/cx';

type NavTab = 'overview' | 'connect' | 'permissions' | 'setup';
type ConnectionMode = 'local' | 'quick' | 'existing';
type AuditFilter = 'all' | 'ok' | 'err';

const CAPABILITIES = ['文件索引与查找', '批量分页读取', '图片预览 (ChatGPT)', '中文 UTF-8 命令'];
const FIRST_PROMPT =
  '请用当前选中的本地桥读取工作区里的「首测.txt」，只返回文件正文。若找不到文件，请告诉我，不要创建文件。';

const PERMISSION_OPTIONS = [
  {
    id: 'readonly' as const,
    title: '只读模式',
    desc: '最安全，仅允许检索与读取文件',
    icon: RiLockLine,
  },
  {
    id: 'workspace' as const,
    title: '工作区模式',
    desc: '推荐，文件读写限定在授权目录内',
    icon: RiShieldCheckLine,
  },
  {
    id: 'full' as const,
    title: '全盘模式',
    desc: '高风险，允许访问本机任意路径',
    icon: RiShieldFlashLine,
  },
];

function folderBasename(p: string) {
  if (!p) return '未设置';
  const cleaned = p.replace(/[\\/]+$/, '');
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

export default function App() {
  const [tab, setTab] = useState<NavTab>('overview');
  const [status, setStatus] = useState<BridgeStatus | null>(null);
  const [serviceDown, setServiceDown] = useState(false);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [desktopEnv, setDesktopEnv] = useState<DesktopEnvironment | null>(null);
  const [liveRoute, setLiveRoute] = useState<string>('正在检测公网路由…');

  // Audit search & pill filter
  const [auditQuery, setAuditQuery] = useState('');
  const [auditFilter, setAuditFilter] = useState<AuditFilter>('all');

  // Toast feedback
  const [banner, setBanner] = useState<{ text: string; isErr: boolean } | null>(null);
  const bannerTimer = useRef<number | undefined>(undefined);
  const showMsg = useCallback((text: string, isErr = false) => {
    setBanner({ text, isErr });
    window.clearTimeout(bannerTimer.current);
    bannerTimer.current = window.setTimeout(() => setBanner(null), 5500);
  }, []);

  // Form states
  const initializedRef = useRef(false);
  const [permissionMode, setPermissionMode] = useState<'readonly' | 'workspace' | 'full'>('workspace');
  const [approvalMode, setApprovalMode] = useState<'auto' | 'prompt'>('prompt');
  const [workspace, setWorkspace] = useState('');
  const [extraDirList, setExtraDirList] = useState<string[]>([]);
  const [publicOrigin, setPublicOrigin] = useState('');
  const [pathPrefix, setPathPrefix] = useState('');
  const [commandTimeoutSec, setCommandTimeoutSec] = useState('60');
  const [accessTokenDays, setAccessTokenDays] = useState('7');

  // Connection mode controls
  const [connMode, setConnMode] = useState<ConnectionMode>('local');
  const [connOrigin, setConnOrigin] = useState('');
  const [connApplying, setConnApplying] = useState(false);
  const [connFeedback, setConnFeedback] = useState('');

  // Owner token
  const [ownerToken, setOwnerToken] = useState('');
  const [showToken, setShowToken] = useState(false);

  // Web call verification (inline in Step 3!)
  const [webCallSince, setWebCallSince] = useState<number | null>(null);
  const [webCallState, setWebCallState] = useState<'idle' | 'waiting' | 'ok' | 'err'>('idle');
  const [webCallResult, setWebCallResult] = useState('');

  // Modals
  const [riskModalOpen, setRiskModalOpen] = useState(false);
  const [riskChecked, setRiskChecked] = useState(false);
  const [shutdownModalOpen, setShutdownModalOpen] = useState(false);
  const [connConfirmOpen, setConnConfirmOpen] = useState(false);

  // Setup & Diagnostics
  const [setupCheckResult, setSetupCheckResult] = useState('');
  const [setupDiagnostic, setSetupDiagnostic] = useState('');
  const [setupChecking, setSetupChecking] = useState(false);
  const [setupApplying, setSetupApplying] = useState(false);
  const [setupPython, setSetupPython] = useState(false);
  const [setupDesktop, setSetupDesktop] = useState(false);
  const [setupWrite, setSetupWrite] = useState(true);
  const [setupCommands, setSetupCommands] = useState(false);
  const [setupAutostart, setSetupAutostart] = useState(false);
  const [setupConn, setSetupConn] = useState<ConnectionMode>('local');
  const [setupOrigin, setSetupOrigin] = useState('');
  const [setupWorkspace, setSetupWorkspace] = useState('');
  const [setupRequirements, setSetupRequirements] = useState('');
  const [desktopComponentVisible, setDesktopComponentVisible] = useState(false);
  const [desktopComponentResult, setDesktopComponentResult] = useState('');

  // Busy flags
  const [saving, setSaving] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [startingBridge, setStartingBridge] = useState(false);

  const syncFormFromStatus = useCallback((data: BridgeStatus) => {
    const s = data.settings;
    setPermissionMode(s.permissionMode);
    setApprovalMode(s.approvalMode);
    setWorkspace(s.workspace || '');
    setExtraDirList((s.extraDirectories || []).filter(Boolean));
    setPublicOrigin(s.publicOrigin || '');
    setPathPrefix(s.pathPrefix || '');
    setCommandTimeoutSec(String(s.commandTimeoutSec ?? 60));
    setAccessTokenDays(String(s.accessTokenDays ?? 7));
    const origin = s.publicOrigin || '';
    const mode: ConnectionMode =
      s.installerConnection === 'quick' ? 'quick' : origin ? 'existing' : 'local';
    setConnMode(mode);
    setConnOrigin(origin);
    initializedRef.current = true;
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      const data = await getJson<BridgeStatus>('/api/status');
      if (!data.ok) {
        setServiceDown(true);
        return;
      }
      setServiceDown(false);
      setStatus(data);
      if (!initializedRef.current) syncFormFromStatus(data);
    } catch {
      setServiceDown(true);
    }
  }, [syncFormFromStatus]);

  const loadAudit = useCallback(async () => {
    try {
      const res = await apiFetch('/api/audit?limit=30');
      const data = (await res.json()) as { entries?: AuditEntry[] };
      if (!res.ok || !Array.isArray(data.entries)) throw new Error();
      setAuditEntries(data.entries);
    } catch {
      // keep prior entries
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
      setLiveRoute(res.result || res.error || '公网检测失败');
    } catch {
      setLiveRoute('公网检测失败');
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    void loadAudit();
    void loadRoute();
    void loadEnvironment().then((env) => {
      if (env?.firstSetup && !env.configured) setTab('setup');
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

    // Sync Light/Dark theme with native Windows 11 DWM title bar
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
  }, [loadAudit, loadEnvironment, loadRoute, loadStatus]);

  // Live verification listener
  useEffect(() => {
    if (webCallSince === null) return;
    const found = auditEntries.find(
      (e) => e.tool === 'local_status' && Date.parse(e.at) >= webCallSince
    );
    if (found) {
      setWebCallState(found.ok ? 'ok' : 'err');
      setWebCallResult(
        found.ok
          ? '验证通过！已收到网页 AI 发来的 local_status 并执行成功。'
          : '调用已到达但执行失败，请到「工作台概览」查看审计详情。'
      );
      setWebCallSince(null);
    } else if (Date.now() - webCallSince >= 20000) {
      setWebCallState('err');
      setWebCallResult('暂未收到新的 local_status，请检查 HTTPS 地址并在聊天中 @ 此桥重试。');
    }
  }, [auditEntries, webCallSince]);

  const currentPaused = Boolean(status?.settings?.emergencyPaused);
  const workspaceWarning = status?.workspaceProblem?.message || '';
  const runtimeIssues = useMemo(
    () => [status?.runtimeProblems?.project, status?.runtimeProblems?.oauth].filter(Boolean).join(' '),
    [status]
  );
  const hasHealthAlert = Boolean(serviceDown || !status?.ok || desktopEnv?.settingsDamaged || workspaceWarning);

  const isDirty = useMemo(() => {
    if (!status) return false;
    const s = status.settings;
    return (
      permissionMode !== s.permissionMode ||
      approvalMode !== s.approvalMode ||
      workspace.trim() !== (s.workspace || '').trim() ||
      extraDirList.join('\n') !== (s.extraDirectories || []).filter(Boolean).join('\n') ||
      publicOrigin.trim() !== (s.publicOrigin || '').trim() ||
      pathPrefix.trim() !== (s.pathPrefix || '').trim() ||
      Number(commandTimeoutSec) !== Number(s.commandTimeoutSec) ||
      Number(accessTokenDays) !== Number(s.accessTokenDays)
    );
  }, [
    accessTokenDays,
    approvalMode,
    commandTimeoutSec,
    extraDirList,
    pathPrefix,
    permissionMode,
    publicOrigin,
    status,
    workspace,
  ]);

  // Filtered audit rows
  const filteredAudit = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    return auditEntries.filter((e) => {
      if (auditFilter === 'ok' && !e.ok) return false;
      if (auditFilter === 'err' && e.ok) return false;
      if (!q) return true;
      return (
        String(e.tool || '').toLowerCase().includes(q) ||
        String(e.outcome || '').toLowerCase().includes(q) ||
        String(e.reason || e.summary || '').toLowerCase().includes(q)
      );
    });
  }, [auditEntries, auditFilter, auditQuery]);

  const aiCallsCount = useMemo(
    () => auditEntries.filter((e) => !String(e.tool || '').startsWith('console.')).length,
    [auditEntries]
  );

  // Handlers
  const handleTogglePause = async () => {
    try {
      const data = await postJson<{ emergencyPaused?: boolean }>('/api/pause', {
        paused: !currentPaused,
      });
      showMsg(
        data.emergencyPaused
          ? '已开启紧急暂停：所有本地工具调用已被拦截。'
          : '已恢复本地桥正常运行。'
      );
      await Promise.all([loadStatus(), loadAudit()]);
    } catch (err) {
      showMsg('操作失败：' + (err as Error).message, true);
    }
  };

  const commitSaveSettings = async () => {
    setSaving(true);
    try {
      const payload = {
        permissionMode,
        approvalMode,
        workspace: workspace.trim(),
        extraDirectories: extraDirList,
        publicOrigin: publicOrigin.trim(),
        pathPrefix: pathPrefix.trim(),
        commandTimeoutSec: Number(commandTimeoutSec) || 60,
        accessTokenDays: Number(accessTokenDays) || 7,
        refreshTokenDays: Number(accessTokenDays) || 7,
      };
      const data = await postJson<{ ok: boolean; error?: string }>('/api/settings', payload);
      if (!data.ok) throw new Error(data.error || '保存失败');
      initializedRef.current = false;
      showMsg('安全与工作区设置已保存。');
      await loadStatus();
    } catch (err) {
      showMsg('保存失败：' + (err as Error).message, true);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveClick = () => {
    if (permissionMode === 'full') {
      setRiskChecked(false);
      setRiskModalOpen(true);
      return;
    }
    void commitSaveSettings();
  };

  const handleSelectFolder = async (target: 'workspace' | 'extra') => {
    try {
      const data = await postJson<{ path?: string; error?: string }>('/api/select-folder');
      if (data.error) throw new Error(data.error);
      if (!data.path) return;
      if (target === 'workspace') {
        setWorkspace(data.path);
      } else {
        const norm = (s: string) => s.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
        if (extraDirList.some((s) => norm(s) === norm(data.path!))) {
          showMsg('该目录已在额外允许列表中。');
          return;
        }
        setExtraDirList((prev) => [...prev, data.path!]);
      }
    } catch (err) {
      showMsg((err as Error).message, true);
    }
  };

  const handleRestartService = async () => {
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
          initializedRef.current = false;
          await Promise.all([loadStatus(), loadAudit(), loadRoute()]);
          return;
        }
      } catch {
        // retry
      }
    }
    setRestarting(false);
    showMsg('等待重启超时，请在左下角「环境体检与诊断」检查状态。', true);
  };

  const handleShutdownService = async () => {
    setShutdownModalOpen(false);
    try {
      const data = await postJson<{ ok: boolean; error?: string }>('/api/shutdown');
      if (!data.ok) throw new Error(data.error || '无法停止服务');
      showMsg('本地桥正在退出。');
      await loadStatus();
    } catch (err) {
      showMsg((err as Error).message, true);
    }
  };

  const fetchOwnerToken = async () => {
    if (ownerToken) return ownerToken;
    const data = await postJson<{ token?: string }>('/api/owner');
    if (data.token) setOwnerToken(data.token);
    return data.token || '';
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showMsg(`已复制${label}`);
    } catch {
      showMsg(`无法自动写入剪贴板，请手动复制${label}`, true);
    }
  };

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
          setServiceDown(false);
          setStatus(st);
          syncFormFromStatus(st);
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

  const handleApplyConnection = async () => {
    setConnConfirmOpen(false);
    const info = await loadEnvironment();
    if (!info?.configured || info.settingsDamaged) {
      setConnFeedback('请先在左下角「环境体检与诊断」完成安装或恢复设置。');
      return;
    }
    const origin = connMode === 'existing' ? connOrigin.trim().replace(/\/+$/, '') : '';
    if (connMode === 'existing') {
      try {
        const u = new URL(origin);
        if (u.protocol !== 'https:' || u.origin !== origin) throw new Error();
      } catch {
        setConnFeedback('请填写完整的 HTTPS 域名（如 https://example.ts.net）。');
        return;
      }
    }
    setConnApplying(true);
    setConnFeedback('正在重启服务并应用新的接入方式…');
    try {
      if (status?.ok) {
        const stop = await postJson<{ ok: boolean; error?: string }>('/api/shutdown');
        if (!stop.ok) throw new Error(stop.error || '无法停止旧服务');
        for (let i = 0; i < 20; i++) {
          await new Promise((r) => setTimeout(r, 250));
          const check = await getJson<BridgeStatus>('/api/status').catch(() => ({ ok: false }));
          if (!check.ok) break;
        }
      }
      const changed = await postJson<{ ok: boolean; error?: string }>(
        '/desktop/install',
        { mode: 'connection', plan: { connection: connMode, origin } },
        false
      );
      if (!changed.ok) throw new Error(changed.error || '应用接入方式失败');
      const start = await postJson<{ ok: boolean; error?: string }>('/desktop/start', undefined, false);
      if (!start.ok) throw new Error(start.error || '请手动启动本地桥');
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 650));
        const ready = await getJson<BridgeStatus>('/api/status').catch(() => null);
        if (ready?.ok) {
          setServiceDown(false);
          setStatus(ready);
          syncFormFromStatus(ready);
          setConnFeedback('接入方式已生效。');
          void loadRoute();
          return;
        }
      }
      setConnFeedback('服务仍在启动中，请稍候查看状态。');
    } catch (err) {
      setConnFeedback((err as Error).message);
    } finally {
      setConnApplying(false);
    }
  };

  const runHealthCheck = async () => {
    setSetupChecking(true);
    setSetupCheckResult('正在检查本机环境与接入状态…');
    try {
      const info = await loadEnvironment();
      const st = await getJson<BridgeStatus>('/api/status').catch(() => null);
      const issues = Object.values(st?.runtimeProblems || {}).filter(Boolean);
      if (info?.settingsDamaged) {
        setSetupCheckResult(info.startupProblem || '配置文件损坏，请点击「恢复只读设置」。');
      } else if (issues.length) {
        setSetupCheckResult(issues.join(' '));
      } else if (st?.workspaceProblem?.message) {
        setSetupCheckResult(st.workspaceProblem.message + ' 可在「安全与工作区」修改。');
      } else if (st?.ok) {
        const probe = await getJson<{ result?: string; error?: string }>('/desktop/route', false);
        setSetupCheckResult('本地桥运行正常。' + (probe.result || probe.error || ''));
      } else {
        setSetupCheckResult(
          info?.configured
            ? info.startupProblem || '本地桥未启动，点击「启动本地桥」即可。'
            : '请先在下方勾选需要的功能并安装组件。'
        );
      }
    } catch (err) {
      setSetupCheckResult('体检失败：' + (err as Error).message);
    } finally {
      setSetupChecking(false);
    }
  };

  const runDiagnostic = async () => {
    const info = await loadEnvironment();
    const st = await getJson<BridgeStatus>('/api/status').catch(() => null);
    const issues = st?.runtimeProblems || {};
    const text = [
      `${info?.product || 'Gemini Local Bridge'} 1.0.2`,
      `配置：${info?.settingsDamaged ? '损坏或不可读' : info?.configured ? '已安装' : '未安装'}`,
      `服务：${st?.ok ? '本机可用' : '本机不可达'}`,
      `工作区：${st?.workspaceProblem ? '不可用' : st?.ok ? '可访问' : '待检查'}`,
      `异常：${[issues.project && '任务存储', issues.oauth && '授权写盘', issues.tunnel && '临时通道'].filter(Boolean).join('、') || '无'}`,
      `启动：${info?.startupProblem || '无'}`,
    ].join('\n');
    setSetupDiagnostic(text);
  };

  const handleSetupApply = async () => {
    setSetupApplying(true);
    setSetupRequirements('正在安装并配置所选组件，请稍候…');
    try {
      const plan = {
        workspace: setupWorkspace.trim(),
        write: setupWrite || setupCommands || setupDesktop || setupPython,
        commands: setupCommands || setupDesktop || setupPython,
        python: setupPython,
        desktop: setupDesktop,
        connection: setupConn,
        origin: setupConn === 'existing' ? setupOrigin.trim() : '',
        autostart: setupAutostart,
      };
      const res = await postJson<{ ok: boolean; error?: string }>(
        '/desktop/install',
        { mode: 'apply', plan },
        false
      );
      if (!res.ok) throw new Error(res.error || '安装未完成');
      setSetupRequirements('安装与配置完成。');
      showMsg('环境已就绪！');
      setTab('overview');
      await loadStatus();
    } catch (err) {
      setSetupRequirements((err as Error).message);
    } finally {
      setSetupApplying(false);
    }
  };

  const statusChip = useMemo(() => {
    if (serviceDown || !status?.ok) return { color: 'rose' as const, label: '未连接' };
    if (currentPaused) return { color: 'yellow' as const, label: '已暂停' };
    if (workspaceWarning) return { color: 'yellow' as const, label: '工作区异常' };
    return { color: 'lime' as const, label: '运行中' };
  }, [currentPaused, serviceDown, status, workspaceWarning]);

  const pageTitles: Record<NavTab, string> = {
    overview: '工作台概览',
    connect: '连接网页 AI',
    permissions: '安全与工作区',
    setup: '环境体检与诊断',
  };

  const primaryNav: {
    id: NavTab;
    label: string;
    icon: typeof RiHomeLine;
    activeIcon?: typeof RiHome7Fill;
    badge?: number;
    dot?: boolean;
  }[] = [
    {
      id: 'overview',
      label: '工作台概览',
      icon: RiHomeLine,
      activeIcon: RiHome7Fill,
      badge: aiCallsCount || undefined,
    },
    { id: 'connect', label: '连接网页 AI', icon: RiLinkM },
    { id: 'permissions', label: '安全与工作区', icon: RiShieldKeyholeLine, dot: isDirty },
  ];

  const hasHttps = Boolean(status?.mcpUrl?.startsWith('https://') && !status?.runtimeProblems?.tunnel);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background-secondary-default text-text-primary">
      {/* BoardUI Concentric Floating Sidebar (responsive 224px -> 248px, radius/3xl = 24px) */}
      <aside className="glass-sidebar m-3 mr-0 flex w-[224px] shrink-0 flex-col rounded-[24px] border border-separator-border p-2 shadow-sidebar lg:w-[248px]">
        {/* Clean Typographic Brand Header (no duplicate icon next to exe icon) */}
        <div className="mb-2.5 border-b border-separator-border px-3 pb-3 pt-2">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[14.5px] font-semibold tracking-tight text-text-primary">
              Local Bridge
            </span>
            <span className="rounded-md bg-background-secondary-default px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-text-secondary">
              v1.0.2
            </span>
          </div>
          <div className="mt-1 truncate text-[11.5px] text-text-secondary" title="Gemini + ChatGPT 二合一工作台">
            {status?.ok ? `Gemini + GPT · 端口 ${status.bridgePort}` : 'Gemini + ChatGPT 二合一'}
          </div>
        </div>

        {/* Primary 3-Tab Navigation */}
        <nav className="flex flex-1 flex-col gap-1 px-1" aria-label="主导航">
          {primaryNav.map((item) => {
            const active = tab === item.id;
            const Icon = active && item.activeIcon ? item.activeIcon : item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cx(
                  'group flex h-10 w-full items-center justify-between rounded-[14px] px-3 text-[13.5px] font-medium transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
                  active
                    ? 'bg-gradient-to-b from-accent-400 to-accent-600 text-white shadow-nav-selected'
                    : 'text-text-secondary hover:bg-background-tertiary-default hover:text-text-primary'
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={cx(
                      'size-[18px] shrink-0',
                      active ? 'text-white' : 'text-foreground-icon-secondary group-hover:text-text-primary'
                    )}
                  />
                  <span>{item.label}</span>
                </span>
                {item.badge ? (
                  <Counter color={active ? 'primary' : 'neutral'}>{item.badge}</Counter>
                ) : item.dot ? (
                  <span
                    className={cx(
                      'size-2 rounded-full',
                      active ? 'bg-white' : 'bg-accent-500'
                    )}
                  />
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* Bottom Utility Dock: Diagnostics + ThemeToggle */}
        <div className="mt-2 flex flex-col gap-1.5 border-t border-separator-border px-1 pt-2.5">
          <button
            type="button"
            onClick={() => setTab('setup')}
            className={cx(
              'group flex h-9 w-full items-center justify-between rounded-[12px] px-3 text-[13px] font-medium transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
              tab === 'setup'
                ? 'bg-background-tertiary-default text-text-primary'
                : 'text-text-secondary hover:bg-background-tertiary-default hover:text-text-primary'
            )}
          >
            <span className="flex items-center gap-2.5">
              <RiToolsLine className="size-[16px] text-foreground-icon-secondary group-hover:text-text-primary" />
              <span>环境体检与诊断</span>
            </span>
            {hasHealthAlert && <span className="size-2 rounded-full bg-status-yellow-text" />}
          </button>

          <div className="flex items-center justify-between rounded-[12px] px-3 py-1.5">
            <span className="text-[12px] font-medium text-text-secondary">外观主题</span>
            <ThemeToggle size="small" />
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
        {/* Ultra-Clean Frosted Header (h-14, minimal noise) */}
        <header className="glass-header sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-separator-border px-7">
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="truncate text-[16px] font-semibold tracking-tight text-text-primary">
              {pageTitles[tab]}
            </h1>
            <Chip color={statusChip.color} variant="subtle">
              {statusChip.label}
            </Chip>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {serviceDown || !status?.ok ? (
              <Button
                variant="primary"
                size="small"
                leadingIcon={RiPlayCircleLine}
                onClick={handleStartBridge}
                disabled={startingBridge}
              >
                {startingBridge ? '启动中…' : '启动本地桥'}
              </Button>
            ) : (
              <Button
                variant={currentPaused ? 'primary' : 'secondary'}
                size="small"
                leadingIcon={currentPaused ? RiPlayCircleLine : RiPauseCircleLine}
                onClick={handleTogglePause}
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
                  onSelect={() => void Promise.all([loadStatus(), loadAudit(), loadRoute()])}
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

        {/* Global Toast Banner */}
        {banner && (
          <div className="px-7 pt-4">
            <div
              role="status"
              className={cx(
                'mx-auto flex max-w-[1080px] items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-[13px] shadow-xs',
                banner.isErr
                  ? 'border-status-rose-background bg-notification-error-background text-notification-error-foreground'
                  : 'border-status-lime-background bg-status-lime-background text-status-lime-text'
              )}
            >
              <span>{banner.text}</span>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="rounded p-0.5 opacity-70 hover:opacity-100"
                aria-label="关闭提示"
              >
                <RiCloseLine className="size-4" />
              </button>
            </div>
          </div>
        )}

        {/* Main Workspace */}
        <main className="flex-1 px-7 py-6 pb-24">
          {/* ================================================================
              TAB 1: WORKBENCH OVERVIEW (Health Strip + Searchable Audit Table)
              ================================================================ */}
          {tab === 'overview' && (
            <div className="mx-auto flex max-w-[1080px] flex-col gap-5">
              {/* 3 Equal-Height Clean Health Summary Cards */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {/* 1. Local Service */}
                <div className="flex flex-col justify-between rounded-2xl border border-separator-border bg-background-primary-default p-4 shadow-card">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-text-secondary">本地桥服务</span>
                    <div className="flex size-8 items-center justify-center rounded-xl bg-background-secondary-default text-text-primary">
                      <RiComputerLine className="size-4" />
                    </div>
                  </div>
                  <div className="mt-2.5 text-[16px] font-semibold tracking-tight text-text-primary">
                    {serviceDown || !status?.ok
                      ? '未连接'
                      : currentPaused
                        ? '已暂停拦截'
                        : `端口 ${status.bridgePort}`}
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[12px] text-text-secondary">
                    <span
                      className="truncate"
                      title={
                        status?.ok
                          ? `PID ${status.pid} · 已运行 ${status.uptimeSec ?? 0}s`
                          : '点击右上角启动本地桥'
                      }
                    >
                      {status?.ok
                        ? `PID ${status.pid} · 已运行 ${status.uptimeSec ?? 0}s`
                        : '点击右上角启动本地桥'}
                    </span>
                  </div>
                </div>

                {/* 2. HTTPS Channel + Quick Copy MCP */}
                <div className="flex flex-col justify-between rounded-2xl border border-separator-border bg-background-primary-default p-4 shadow-card">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-text-secondary">公网接入通道</span>
                    <div className="flex size-8 items-center justify-center rounded-xl bg-background-secondary-default text-text-primary">
                      <RiGlobalLine className="size-4" />
                    </div>
                  </div>
                  <div className="mt-2.5 text-[16px] font-semibold tracking-tight text-text-primary">
                    {status?.runtimeProblems?.tunnel
                      ? '临时通道异常'
                      : status?.restartRequired
                        ? '待重启生效'
                        : status?.temporaryOrigin
                          ? '临时 HTTPS 就绪'
                          : status?.settings?.publicOrigin
                            ? '固定 HTTPS 就绪'
                            : '仅本机回环'}
                  </div>
                  <div className="mt-2 flex min-w-0 items-center justify-between gap-2">
                    <span
                      className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-text-secondary"
                      title={liveRoute}
                    >
                      {liveRoute}
                    </span>
                    {status?.restartRequired || status?.runtimeProblems?.tunnel ? (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={handleRestartService}
                        disabled={restarting}
                      >
                        重启
                      </Button>
                    ) : hasHttps ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        leadingIcon={RiFileCopyLine}
                        onClick={() => void handleCopyText(status?.mcpUrl || '', 'MCP 地址')}
                      >
                        复制地址
                      </Button>
                    ) : (
                      <Button variant="ghost" size="xs" onClick={() => setTab('connect')}>
                        去配置
                      </Button>
                    )}
                  </div>
                </div>

                {/* 3. Workspace & Security Boundary */}
                <div className="flex flex-col justify-between rounded-2xl border border-separator-border bg-background-primary-default p-4 shadow-card">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-text-secondary">授权工作区</span>
                    <div className="flex size-8 items-center justify-center rounded-xl bg-background-secondary-default text-text-primary">
                      <RiFolder3Line className="size-4" />
                    </div>
                  </div>
                  <div
                    className="mt-2.5 truncate text-[16px] font-semibold tracking-tight text-text-primary"
                    title={status?.settings?.workspace || ''}
                  >
                    {folderBasename(status?.settings?.workspace || '')}
                  </div>
                  <div className="mt-2 flex min-w-0 items-center justify-between gap-2">
                    <span
                      className="min-w-0 flex-1 truncate text-[12px] text-text-secondary"
                      title={
                        workspaceWarning ||
                        (status?.ok
                          ? `${status.settings.permissionMode} · ${
                              status.settings.approvalMode === 'auto' ? '允许命令' : '禁止命令'
                            }`
                          : '等待连接')
                      }
                    >
                      {workspaceWarning
                        ? '目录不可访问'
                        : status?.ok
                          ? `${status.settings.permissionMode} · ${
                              status.settings.approvalMode === 'auto' ? '允许命令' : '禁止命令'
                            }`
                          : '等待连接'}
                    </span>
                    <Button variant="ghost" size="xs" onClick={() => setTab('permissions')}>
                      调整权限
                    </Button>
                  </div>
                </div>
              </div>

              {/* Searchable & Filterable Audit Table (BoardUI Table + SearchField + PillTab) */}
              <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <h2 className="text-[15px] font-semibold text-text-primary">实时操作审计</h2>
                    <PillTabList>
                      <PillTab
                        variant="gray"
                        isSelected={auditFilter === 'all'}
                        onSelect={() => setAuditFilter('all')}
                      >
                        全部
                      </PillTab>
                      <PillTab
                        variant="gray"
                        isSelected={auditFilter === 'ok'}
                        onSelect={() => setAuditFilter('ok')}
                      >
                        成功
                      </PillTab>
                      <PillTab
                        variant="gray"
                        isSelected={auditFilter === 'err'}
                        onSelect={() => setAuditFilter('err')}
                      >
                        异常与拦截
                      </PillTab>
                    </PillTabList>
                  </div>

                  <div className="flex items-center gap-2">
                    <SearchField
                      aria-label="搜索操作记录"
                      placeholder="搜索工具或路径…"
                      size="small"
                      shape="pill"
                      value={auditQuery}
                      onChange={setAuditQuery}
                      className="w-52"
                    />
                    <Button
                      variant="secondary"
                      size="small"
                      iconOnly
                      leadingIcon={RiRefreshLine}
                      aria-label="刷新操作记录"
                      onClick={() => void loadAudit()}
                    />
                  </div>
                </div>

                {filteredAudit.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-separator-border bg-background-secondary-default/40 px-6 py-12 text-center">
                    <div className="flex size-11 items-center justify-center rounded-full bg-background-primary-default text-text-secondary shadow-xs">
                      <RiPulseLine className="size-5" />
                    </div>
                    <div className="mt-3 text-[14px] font-medium text-text-primary">
                      {auditEntries.length === 0 ? '暂无操作记录' : '没有匹配的记录'}
                    </div>
                    <p className="mt-1 max-w-md text-[12.5px] text-text-secondary">
                      {auditEntries.length === 0
                        ? '在网页端 AI 接入本机 MCP 并发起首次调用后，所有文件读写与命令执行都会实时记录在此。'
                        : '试试清空搜索关键词或切换筛选状态。'}
                    </p>
                    {auditEntries.length === 0 && (
                      <div className="mt-4 flex items-center gap-2">
                        <Button
                          variant="primary"
                          size="small"
                          leadingIcon={RiFileCopyLine}
                          onClick={() => void handleCopyText(FIRST_PROMPT, '首测指令')}
                        >
                          复制首测指令
                        </Button>
                        <Button variant="secondary" size="small" onClick={() => setTab('connect')}>
                          前往连接引导
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <Table aria-label="实时操作审计" size="sm">
                    <TableHeader>
                      <TableColumn isRowHeader>时间</TableColumn>
                      <TableColumn>工具</TableColumn>
                      <TableColumn>结果</TableColumn>
                      <TableColumn>耗时</TableColumn>
                      <TableColumn>摘要</TableColumn>
                    </TableHeader>
                    <TableBody>
                      {filteredAudit.map((entry, idx) => (
                        <TableRow key={`${entry.at}-${entry.tool}-${idx}`}>
                          <TableCell>
                            <span
                              className="font-mono text-[12px] text-text-secondary"
                              title={new Date(entry.at).toLocaleString()}
                            >
                              {new Date(entry.at).toLocaleTimeString()}
                            </span>
                          </TableCell>
                          <TableCell>
                            <span
                              className="block max-w-[180px] truncate font-mono text-[12.5px] font-medium text-text-primary"
                              title={entry.tool}
                            >
                              {entry.tool}
                            </span>
                          </TableCell>
                          <TableCell>
                            <Chip color={entry.ok ? 'lime' : 'rose'} variant="bold">
                              {entry.outcome}
                            </Chip>
                          </TableCell>
                          <TableCell>
                            <span className="font-mono text-[12px] text-text-secondary">
                              {entry.durationMs}ms
                            </span>
                          </TableCell>
                          <TableCell>
                            <span
                              className="block max-w-[320px] truncate text-[12.5px] text-text-secondary"
                              title={entry.reason || entry.summary || ''}
                            >
                              {entry.reason || entry.summary || '—'}
                            </span>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </section>
            </div>
          )}

          {/* ================================================================
              TAB 2: CONNECT WEB AI (3-Step Guided Flow — All in One Page)
              ================================================================ */}
          {tab === 'connect' && (
            <div className="mx-auto flex max-w-[820px] flex-col gap-5">
              {runtimeIssues && (
                <div className="rounded-xl border border-status-yellow-background bg-status-yellow-background px-4 py-3 text-[13px] text-status-yellow-text">
                  {runtimeIssues}
                </div>
              )}

              {/* Step 1: Channel */}
              <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                <div className="mb-4 flex items-center gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-text-primary text-[12px] font-semibold text-background-primary-default">
                    1
                  </span>
                  <div>
                    <h2 className="text-[15px] font-semibold text-text-primary">选择 HTTPS 接入方式</h2>
                    <p className="text-[12.5px] text-text-secondary">
                      网页端 AI 需要通过 HTTPS 隧道访问本机服务。
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <Select
                      label="通道模式"
                      selectedKey={connMode}
                      onSelectionChange={(k) => setConnMode(String(k) as ConnectionMode)}
                    >
                      <SelectItem id="local">仅本机测试 (127.0.0.1)</SelectItem>
                      <SelectItem id="quick">申请临时 HTTPS (Cloudflare Tunnel)</SelectItem>
                      <SelectItem id="existing">使用固定 HTTPS 域名</SelectItem>
                    </Select>
                  </div>
                  <Button
                    variant="primary"
                    onClick={() => setConnConfirmOpen(true)}
                    disabled={connApplying}
                  >
                    {connApplying ? '应用中…' : '应用接入方式'}
                  </Button>
                </div>

                {connMode === 'existing' && (
                  <div className="mt-4">
                    <Label>固定 HTTPS 域名</Label>
                    <InputBase
                      value={connOrigin}
                      onChange={(e) => setConnOrigin(e.target.value)}
                      placeholder="https://your-machine.tailnet.ts.net"
                      className="font-mono"
                    />
                  </div>
                )}

                {connFeedback && <HintText className="mt-2.5">{connFeedback}</HintText>}
              </section>

              {/* Step 2: Copy Credentials */}
              <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                <div className="mb-4 flex items-center gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-text-primary text-[12px] font-semibold text-background-primary-default">
                    2
                  </span>
                  <div>
                    <h2 className="text-[15px] font-semibold text-text-primary">复制地址与授权密码</h2>
                    <p className="text-[12.5px] text-text-secondary">
                      Gemini 与 ChatGPT 网页端共用同一个 MCP 地址与授权密码（自动按客户端适配能力）。
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-4">
                  <div>
                    <Label>MCP 接入地址</Label>
                    <div className="flex items-center gap-2">
                      <InputBase
                        readOnly
                        value={status?.mcpUrl || ''}
                        title={status?.mcpUrl || ''}
                        placeholder="请先完成 Step 1 配置 HTTPS 通道"
                        className="min-w-0 flex-1 font-mono"
                      />
                      <Button
                        variant="primary"
                        leadingIcon={RiFileCopyLine}
                        disabled={!hasHttps}
                        onClick={() => void handleCopyText(status?.mcpUrl || '', 'MCP 接入地址')}
                      >
                        复制
                      </Button>
                    </div>
                  </div>

                  <div>
                    <Label>Owner 授权密码</Label>
                    <div className="flex items-center gap-2">
                      <InputBase
                        readOnly
                        type={showToken ? 'text' : 'password'}
                        value={ownerToken || '••••••••••••••••••••••••••••••••'}
                        className="flex-1 font-mono"
                      />
                      <Button
                        variant="secondary"
                        leadingIcon={showToken ? RiEyeOffLine : RiEyeLine}
                        onClick={async () => {
                          if (!showToken) await fetchOwnerToken();
                          setShowToken((v) => !v);
                        }}
                      >
                        {showToken ? '隐藏' : '显示'}
                      </Button>
                      <Button
                        variant="secondary"
                        leadingIcon={RiFileCopyLine}
                        onClick={async () => {
                          const tok = await fetchOwnerToken();
                          if (tok) await handleCopyText(tok, 'Owner 授权密码');
                        }}
                      >
                        复制
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-separator-border pt-4">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {CAPABILITIES.map((cap) => (
                        <Chip key={cap} color="gray" variant="caption">
                          {cap}
                        </Chip>
                      ))}
                    </div>
                    <Chip
                      color={status?.desktop?.available ? 'lime' : 'neutral'}
                      variant="subtle"
                    >
                      {status?.desktop?.available
                        ? `桌面自动化已启用 (${status.desktop.toolCount ?? 0} 工具)`
                        : '桌面自动化未启用'}
                    </Chip>
                  </div>
                </div>
              </section>

              {/* Step 3: Live Verification Right Here */}
              <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-text-primary text-[12px] font-semibold text-background-primary-default">
                      3
                    </span>
                    <div>
                      <h2 className="text-[15px] font-semibold text-text-primary">发送首测并现场验证</h2>
                      <p className="text-[12.5px] text-text-secondary">
                        复制首测指令发给网页 AI，同时在此监听本机是否收到真实调用。
                      </p>
                    </div>
                  </div>
                  {webCallState === 'waiting' && <Spinner size="sm" />}
                  {webCallState === 'ok' && <Chip color="lime" variant="bold">已连通</Chip>}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    leadingIcon={RiFileCopyLine}
                    onClick={() => void handleCopyText(FIRST_PROMPT, '首测指令')}
                  >
                    复制首测指令
                  </Button>
                  <Button
                    variant="primary"
                    leadingIcon={RiCheckDoubleLine}
                    onClick={() => {
                      setWebCallSince(Date.now());
                      setWebCallState('waiting');
                      setWebCallResult('正在监听网页 AI 发来的 local_status 调用（等待 20 秒）…');
                      void loadAudit();
                    }}
                  >
                    开始验证连通性
                  </Button>
                </div>

                {webCallResult && (
                  <div
                    className={cx(
                      'mt-3 rounded-xl border px-3.5 py-2.5 text-[12.5px]',
                      webCallState === 'ok'
                        ? 'border-status-lime-background bg-status-lime-background text-status-lime-text'
                        : webCallState === 'err'
                          ? 'border-status-rose-background bg-notification-error-background text-notification-error-foreground'
                          : 'border-separator-border bg-background-secondary-default text-text-secondary'
                    )}
                  >
                    {webCallResult}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ================================================================
              TAB 3: SECURITY & WORKSPACE (Visual Cards + Switch + Folder List)
              ================================================================ */}
          {tab === 'permissions' && (
            <div className="mx-auto flex max-w-[820px] flex-col gap-5">
              {workspaceWarning && (
                <div className="rounded-xl border border-status-yellow-background bg-status-yellow-background px-4 py-3 text-[13px] text-status-yellow-text">
                  {workspaceWarning}
                </div>
              )}

              {/* Permission Mode Visual Selector */}
              <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                <h2 className="text-[15px] font-semibold text-text-primary">文件访问权限</h2>
                <p className="mt-0.5 text-[12.5px] text-text-secondary">
                  控制本地桥允许网页 AI 访问的本机路径范围。
                </p>

                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {PERMISSION_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const active = permissionMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPermissionMode(opt.id)}
                        className={cx(
                          'flex flex-col items-start rounded-xl border p-4 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
                          active
                            ? 'border-text-primary bg-background-secondary-default/90 shadow-xs'
                            : 'border-separator-border bg-background-primary-default hover:border-border-button-default hover:bg-background-secondary-default/50'
                        )}
                      >
                        <div className="flex w-full items-center justify-between">
                          <Icon
                            className={cx(
                              'size-5',
                              active ? 'text-text-primary' : 'text-foreground-icon-secondary'
                            )}
                          />
                          {active && (
                            <span className="flex size-4 items-center justify-center rounded-full bg-text-primary text-background-primary-default">
                              <RiCheckLine className="size-3" />
                            </span>
                          )}
                        </div>
                        <div className="mt-3 text-[13.5px] font-semibold text-text-primary">
                          {opt.title}
                        </div>
                        <div className="mt-1 text-[12px] leading-snug text-text-secondary">
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Command Execution BoardUI Switch Row */}
                <div className="mt-5 flex items-center justify-between gap-4 border-t border-separator-border pt-5">
                  <div>
                    <div className="text-[13.5px] font-medium text-text-primary">允许执行终端命令</div>
                    <div className="mt-0.5 text-[12px] text-text-secondary">
                      开启后 AI 可按当前 Windows 用户权限运行 PowerShell / Python / Node 脚本。
                    </div>
                  </div>
                  <Switch
                    isSelected={approvalMode === 'auto'}
                    onChange={(checked) => setApprovalMode(checked ? 'auto' : 'prompt')}
                    aria-label="允许执行终端命令"
                  />
                </div>
              </section>

              {/* Workspace & Visual Extra Folders List */}
              <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                <h2 className="text-[15px] font-semibold text-text-primary">授权目录管理</h2>
                <p className="mt-0.5 text-[12.5px] text-text-secondary">
                  工作区模式下，原生文件工具仅允许操作以下目录。
                </p>

                <div className="mt-4">
                  <Label>主工作区目录</Label>
                  <div className="flex items-center gap-2">
                    <InputBase
                      value={workspace}
                      onChange={(e) => setWorkspace(e.target.value)}
                      placeholder="D:\Projects\my-workspace"
                      className="flex-1 font-mono"
                    />
                    <Button
                      variant="secondary"
                      leadingIcon={RiFolderOpenLine}
                      onClick={() => void handleSelectFolder('workspace')}
                    >
                      选择文件夹
                    </Button>
                  </div>
                </div>

                <div className="mt-5 border-t border-separator-border pt-5">
                  <div className="mb-2.5 flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-medium text-text-primary">额外允许目录</div>
                      <div className="text-[12px] text-text-secondary">
                        无需修改主工作区即可临时授权其他项目文件夹。
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="small"
                      leadingIcon={RiFolderAddLine}
                      onClick={() => void handleSelectFolder('extra')}
                    >
                      添加文件夹
                    </Button>
                  </div>

                  {extraDirList.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-separator-border bg-background-secondary-default/40 px-4 py-5 text-center text-[12.5px] text-text-secondary">
                      尚未添加额外允许目录
                    </div>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {extraDirList.map((dir) => (
                        <li
                          key={dir}
                          className="flex items-center justify-between gap-3 rounded-xl border border-separator-border bg-background-secondary-default/60 px-3.5 py-2.5"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <RiFolder3Line className="size-4 shrink-0 text-text-primary" />
                            <span
                              className="truncate font-mono text-[12.5px] text-text-primary"
                              title={dir}
                            >
                              {dir}
                            </span>
                          </div>
                          <Button
                            variant="ghost"
                            size="xs"
                            iconOnly
                            leadingIcon={RiDeleteBinLine}
                            aria-label={`移除 ${dir}`}
                            onClick={() =>
                              setExtraDirList((prev) => prev.filter((item) => item !== dir))
                            }
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

              {/* Advanced Settings Accordion */}
              <Accordion variant="contained">
                <AccordionItem id="advanced-params" title="高级参数（公网 Origin / 路径前缀 / 超时与 Token 有效期）">
                  <div className="flex flex-col gap-4 pt-1">
                    <div>
                      <Label>公网 Origin</Label>
                      <InputBase
                        value={publicOrigin}
                        onChange={(e) => setPublicOrigin(e.target.value)}
                        placeholder="https://your-machine.tailnet.ts.net"
                        className="font-mono"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      <div>
                        <Label>挂载路径前缀</Label>
                        <InputBase
                          value={pathPrefix}
                          onChange={(e) => setPathPrefix(e.target.value)}
                          placeholder="留空默认 /mcp"
                          className="font-mono"
                        />
                      </div>
                      <div>
                        <Label>命令超时（秒）</Label>
                        <InputBase
                          type="number"
                          value={commandTimeoutSec}
                          onChange={(e) => setCommandTimeoutSec(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label>Token 有效期（天）</Label>
                        <InputBase
                          type="number"
                          value={accessTokenDays}
                          onChange={(e) => setAccessTokenDays(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                </AccordionItem>
              </Accordion>
            </div>
          )}

          {/* ================================================================
              UTILITY VIEW: SETUP & DIAGNOSTICS
              ================================================================ */}
          {tab === 'setup' && (
            <div className="mx-auto flex max-w-[820px] flex-col gap-5">
              <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="text-[15px] font-semibold text-text-primary">环境与连接体检</h2>
                    <p className="mt-0.5 text-[12.5px] text-text-secondary">
                      {desktopEnv?.configured
                        ? status?.ok
                          ? '本地桥运行正常。'
                          : desktopEnv.startupProblem || '已找到配置，可点击启动或运行体检。'
                        : '首次使用请检查运行环境并按需安装依赖组件。'}
                    </p>
                  </div>
                  {setupChecking && <Spinner size="sm" />}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    size="small"
                    leadingIcon={RiShieldCheckLine}
                    onClick={runHealthCheck}
                    disabled={setupChecking}
                  >
                    开始体检
                  </Button>
                  <Button variant="secondary" size="small" onClick={runDiagnostic}>
                    生成脱敏诊断
                  </Button>
                  <Button
                    variant="secondary"
                    size="small"
                    leadingIcon={RiToolsLine}
                    onClick={() => setDesktopComponentVisible((v) => !v)}
                  >
                    Windows 桌面组件
                  </Button>
                  {desktopEnv?.settingsDamaged && (
                    <Button
                      variant="danger"
                      size="small"
                      onClick={async () => {
                        const res = await postJson<{ ok: boolean; error?: string }>(
                          '/desktop/recover-settings',
                          undefined,
                          false
                        );
                        setSetupCheckResult(
                          res.ok ? '已恢复为只读、暂停状态。' : res.error || '恢复失败'
                        );
                        await loadEnvironment();
                      }}
                    >
                      恢复只读设置
                    </Button>
                  )}
                  {!desktopEnv?.configured && (
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={async () => {
                        const res = await postJson<{ ok: boolean; error?: string }>(
                          '/desktop/choose',
                          undefined,
                          false
                        );
                        if (res.ok) {
                          await loadEnvironment();
                          await loadStatus();
                          showMsg('已找回原有安装配置。');
                        } else if (res.error) {
                          setSetupCheckResult(res.error);
                        }
                      }}
                    >
                      找回已有安装
                    </Button>
                  )}
                </div>

                {setupCheckResult && (
                  <div className="mt-4 rounded-xl border border-separator-border bg-background-secondary-default px-4 py-3 text-[13px] text-text-primary">
                    {setupCheckResult}
                  </div>
                )}

                {setupDiagnostic && (
                  <div className="mt-4">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[12px] font-medium text-text-secondary">脱敏诊断报告</span>
                      <Button
                        variant="ghost"
                        size="xs"
                        leadingIcon={RiFileCopyLine}
                        onClick={() => void handleCopyText(setupDiagnostic, '脱敏诊断')}
                      >
                        复制报告
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-xl bg-neutral-925 p-4 font-mono text-[12px] leading-relaxed text-neutral-100">
                      {setupDiagnostic}
                    </pre>
                  </div>
                )}
              </section>

              {desktopComponentVisible && (
                <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                  <h2 className="text-[15px] font-semibold text-text-primary">Windows 桌面组件</h2>
                  <p className="mt-1 text-[12.5px] text-text-secondary">
                    安装 Windows MCP 0.8.5 并确保启动环境可找到 windows-mcp.exe，再回来重新检测。
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      size="small"
                      leadingIcon={RiDownloadLine}
                      onClick={async () => {
                        const r = await postJson<{ ok: boolean; error?: string }>(
                          '/desktop/windows-mcp-download',
                          undefined,
                          false
                        );
                        setDesktopComponentResult(
                          r.ok ? '已打开发行下载页，安装后回来重新检测。' : r.error || '打开失败'
                        );
                      }}
                    >
                      打开发行下载页
                    </Button>
                    <Button
                      variant="secondary"
                      size="small"
                      leadingIcon={RiRestartLine}
                      onClick={handleRestartService}
                    >
                      重启并重新检测
                    </Button>
                  </div>
                  {desktopComponentResult && <HintText className="mt-2.5">{desktopComponentResult}</HintText>}
                </section>
              )}

              {desktopEnv?.firstSetup && (
                <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                  <h2 className="text-[15px] font-semibold text-text-primary">初始化安装选项</h2>
                  <div className="mt-4 flex flex-col gap-3">
                    <Checkbox isSelected={setupPython} onChange={setSetupPython}>
                      Python · 运行 Python 脚本
                    </Checkbox>
                    <Checkbox isSelected={setupDesktop} onChange={setSetupDesktop}>
                      桌面操作 · 让 AI 与 Windows 界面交互
                    </Checkbox>
                    <Checkbox isSelected={setupWrite} onChange={setSetupWrite}>
                      允许修改工作区里的文件
                    </Checkbox>
                    <Checkbox isSelected={setupCommands} onChange={setSetupCommands}>
                      允许执行命令
                    </Checkbox>
                    <Checkbox isSelected={setupAutostart} onChange={setSetupAutostart}>
                      登录 Windows 后自动启动
                    </Checkbox>
                  </div>

                  <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Select
                      label="接入方式"
                      selectedKey={setupConn}
                      onSelectionChange={(k) => setSetupConn(String(k) as ConnectionMode)}
                    >
                      <SelectItem id="local">先在本机使用</SelectItem>
                      <SelectItem id="quick">申请临时 HTTPS 地址</SelectItem>
                      <SelectItem id="existing">使用我已有的 HTTPS 地址</SelectItem>
                    </Select>
                    <div>
                      <Label>工作区文件夹</Label>
                      <div className="flex gap-2">
                        <InputBase
                          value={setupWorkspace}
                          onChange={(e) => setSetupWorkspace(e.target.value)}
                          placeholder="默认使用安装目录里的 workspaces"
                          className="flex-1 font-mono"
                        />
                        <Button
                          variant="secondary"
                          onClick={async () => {
                            const r = await postJson<{ path?: string }>('/desktop/choose', undefined, false);
                            if (r.path) setSetupWorkspace(r.path);
                          }}
                        >
                          选择
                        </Button>
                      </div>
                    </div>
                  </div>

                  {setupConn === 'existing' && (
                    <div className="mt-4">
                      <Label>自己的 HTTPS 地址</Label>
                      <InputBase
                        value={setupOrigin}
                        onChange={(e) => setSetupOrigin(e.target.value)}
                        placeholder="https://…"
                        className="font-mono"
                      />
                    </div>
                  )}

                  {setupRequirements && <HintText className="mt-3">{setupRequirements}</HintText>}

                  <div className="mt-5 flex gap-2">
                    <Button
                      variant="primary"
                      leadingIcon={RiCheckLine}
                      onClick={handleSetupApply}
                      disabled={setupApplying}
                    >
                      {setupApplying ? '安装中…' : '按勾选安装'}
                    </Button>
                    {setupApplying && (
                      <Button
                        variant="secondary"
                        onClick={() => void postJson('/desktop/cancel-install', undefined, false)}
                      >
                        取消安装
                      </Button>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}
        </main>

        {/* Floating Unsaved Changes Bar (BoardUI Settings Signature) */}
        {isDirty && tab === 'permissions' && (
          <div className="pointer-events-none fixed right-6 bottom-6 left-[244px] z-30 flex justify-center lg:left-[268px]">
            <div className="pointer-events-auto flex items-center gap-4 rounded-2xl border border-separator-border bg-background-primary-default/95 px-4 py-2.5 shadow-lg backdrop-blur-xl">
              <span className="text-[13px] font-medium text-text-primary">有未保存的安全设置更改</span>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="small"
                  onClick={() => {
                    if (status) syncFormFromStatus(status);
                  }}
                >
                  放弃更改
                </Button>
                <Button
                  variant="primary"
                  size="small"
                  leadingIcon={RiSave3Line}
                  onClick={handleSaveClick}
                  disabled={saving || serviceDown}
                >
                  {saving ? '保存中…' : '保存设置'}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* BoardUI Modal: Full Disk Permission Risk */}
      <Modal isOpen={riskModalOpen} onOpenChange={setRiskModalOpen} size="md">
        <ModalDialog>
          <ModalHeader
            title="确认开启全盘模式"
            description="全盘模式允许 AI 访问本机任意路径，请谨慎确认。"
          />
          <ModalBody>
            <p className="mb-4 text-[13px] text-text-secondary">
              开启后，网页端 AI 将可以读写当前 Windows 用户权限范围内的任意文件。建议随时留意操作审计，必要时使用顶部「紧急暂停」。
            </p>
            <Checkbox isSelected={riskChecked} onChange={setRiskChecked}>
              我已了解全盘访问风险，确认保存
            </Checkbox>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setRiskModalOpen(false)}>
              取消
            </Button>
            <Button
              variant="danger"
              disabled={!riskChecked}
              onClick={() => {
                setRiskModalOpen(false);
                void commitSaveSettings();
              }}
            >
              确认并保存
            </Button>
          </ModalFooter>
        </ModalDialog>
      </Modal>

      {/* BoardUI Modal: Apply Connection Confirmation */}
      <Modal isOpen={connConfirmOpen} onOpenChange={setConnConfirmOpen} size="sm">
        <ModalDialog>
          <ModalHeader
            title="应用接入方式"
            description="切换通道需要重启本地桥服务，正在运行的任务可能中断。"
          />
          <ModalBody>
            <p className="text-[13px] text-text-secondary">
              若新的 HTTPS 地址发生变化，重启后请同步更新网页端 AI 中的 MCP 连接地址。
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setConnConfirmOpen(false)}>
              取消
            </Button>
            <Button variant="primary" onClick={() => void handleApplyConnection()}>
              确认并重启
            </Button>
          </ModalFooter>
        </ModalDialog>
      </Modal>

      {/* BoardUI Modal: Shutdown Confirmation */}
      <Modal isOpen={shutdownModalOpen} onOpenChange={setShutdownModalOpen} size="sm">
        <ModalDialog>
          <ModalHeader
            title="退出本地桥服务"
            description="退出后网页端 AI 将暂时无法访问本机工作区。"
            tone="danger"
            icon={RiDeleteBinLine}
          />
          <ModalBody>
            <p className="text-[13px] text-text-secondary">
              确认完全退出服务吗？退出后可随时在顶部点击「启动本地桥」重新开启。
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setShutdownModalOpen(false)}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void handleShutdownService()}>
              确认退出
            </Button>
          </ModalFooter>
        </ModalDialog>
      </Modal>
    </div>
  );
}
