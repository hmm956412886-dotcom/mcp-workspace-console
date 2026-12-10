import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RiCheckDoubleLine,
  RiCheckLine,
  RiDeleteBinLine,
  RiDownloadLine,
  RiEyeLine,
  RiEyeOffLine,
  RiFileCopyLine,
  RiFolder3Line,
  RiFolderAddLine,
  RiFolderOpenLine,
  RiLinkM,
  RiLockLine,
  RiRestartLine,
  RiSave3Line,
  RiShieldCheckLine,
  RiShieldFlashLine,
  RiShieldKeyholeLine,
  RiToolsLine,
} from '@remixicon/react';

import {
  type AuditEntry,
  type BridgeStatus,
  type DesktopEnvironment,
  getJson,
  postJson,
} from '@/api/bridge';
import { Accordion, AccordionItem } from '@/components/base/accordion/accordion';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { HintText } from '@/components/base/input/hint-text';
import { InputBase } from '@/components/base/input/input';
import { Label } from '@/components/base/input/label';
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '@/components/base/modal/modal';
import { Select, SelectItem } from '@/components/base/select/select';
import { Spinner } from '@/components/base/spinner/spinner';
import { Switch } from '@/components/base/switch/switch';
import { PillTab, PillTabList } from '@/components/base/tabs/pill-tab';
import { cx } from '@/utils/cx';

export type SettingsTab = 'connect' | 'permissions' | 'setup';
type ConnectionMode = 'local' | 'quick' | 'existing';

const CAPABILITIES = ['文件索引与查找', '批量分页读取', '图片预览 (ChatGPT)', '中文 UTF-8 命令'];
const FIRST_PROMPT =
  '请用当前选中的本地桥读取工作区里的「首测.txt」，只返回文件正文。若找不到文件，请告诉我，不要创建文件。';

const PERMISSION_OPTIONS = [
  { id: 'readonly' as const, title: '只读模式', desc: '最安全，仅允许检索与读取文件', icon: RiLockLine },
  { id: 'workspace' as const, title: '工作区模式', desc: '推荐，文件读写限定在授权目录内', icon: RiShieldCheckLine },
  { id: 'full' as const, title: '全盘模式', desc: '高风险，允许访问本机任意路径', icon: RiShieldFlashLine },
];

function normPath(p: string) {
  return (p || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

export interface SettingsViewProps {
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  status: BridgeStatus | null;
  serviceDown: boolean;
  desktopEnv: DesktopEnvironment | null;
  liveRoute: string;
  auditEntries: AuditEntry[];
  restarting: boolean;
  onReloadAll: () => Promise<void>;
  onLoadAudit: () => Promise<void>;
  onLoadEnvironment: () => Promise<DesktopEnvironment | null>;
  onLoadRoute: () => Promise<void>;
  onRestartService: () => Promise<void>;
  onReturnProject: () => void;
  onNotify: (text: string, isErr?: boolean) => void;
  onCopyText: (text: string, label: string, key?: string) => void;
  copiedKey: string | null;
}

export const SettingsView = memo(function SettingsView({
  tab,
  onTabChange,
  status,
  serviceDown,
  desktopEnv,
  liveRoute,
  auditEntries,
  restarting,
  onReloadAll,
  onLoadAudit,
  onLoadEnvironment,
  onLoadRoute,
  onRestartService,
  onReturnProject,
  onNotify,
  onCopyText,
  copiedKey,
}: SettingsViewProps) {
  const initializedRef = useRef(false);
  const [permissionMode, setPermissionMode] = useState<'readonly' | 'workspace' | 'full'>('workspace');
  const [approvalMode, setApprovalMode] = useState<'auto' | 'prompt'>('prompt');
  const [workspace, setWorkspace] = useState('');
  const [extraDirList, setExtraDirList] = useState<string[]>([]);
  const [publicOrigin, setPublicOrigin] = useState('');
  const [pathPrefix, setPathPrefix] = useState('');
  const [commandTimeoutSec, setCommandTimeoutSec] = useState('60');
  const [accessTokenDays, setAccessTokenDays] = useState('7');

  const [connMode, setConnMode] = useState<ConnectionMode>('local');
  const [connOrigin, setConnOrigin] = useState('');
  const [connApplying, setConnApplying] = useState(false);
  const [connFeedback, setConnFeedback] = useState('');

  const [ownerToken, setOwnerToken] = useState('');
  const [showToken, setShowToken] = useState(false);

  const [webCallSince, setWebCallSince] = useState<number | null>(null);
  const [webCallState, setWebCallState] = useState<'idle' | 'waiting' | 'ok' | 'err'>('idle');
  const [webCallResult, setWebCallResult] = useState('');

  const [riskModalOpen, setRiskModalOpen] = useState(false);
  const [riskChecked, setRiskChecked] = useState(false);
  const [connConfirmOpen, setConnConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);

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
  const [showSetupInstaller, setShowSetupInstaller] = useState(false);

  const syncForm = useCallback((data: BridgeStatus) => {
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
    const mode: ConnectionMode = s.installerConnection === 'quick' ? 'quick' : origin ? 'existing' : 'local';
    setConnMode(mode);
    setConnOrigin(origin);
    setSetupConn(mode);
    setSetupOrigin(origin);
    setSetupWorkspace(s.workspace || '');
    setSetupDesktop(Boolean(data.desktop?.available));
    setSetupPython(Boolean(s.permissionMode !== 'readonly'));
    setSetupWrite(s.permissionMode !== 'readonly');
    setSetupCommands(s.permissionMode !== 'readonly');
    initializedRef.current = true;
  }, []);

  useEffect(() => {
    if (status?.ok && !initializedRef.current) syncForm(status);
  }, [status, syncForm]);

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
          : '调用已到达但执行失败，请到「动态摘要」查看详情。'
      );
      setWebCallSince(null);
    } else if (Date.now() - webCallSince >= 20000) {
      setWebCallState('err');
      setWebCallResult('暂未收到新的 local_status，请检查 HTTPS 地址并在聊天中 @ 此桥重试。');
    }
  }, [auditEntries, webCallSince]);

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

  const commitSaveSettings = useCallback(async () => {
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
      onNotify('安全与工作区设置已保存。');
      await onReloadAll();
    } catch (err) {
      onNotify('保存失败：' + (err as Error).message, true);
    } finally {
      setSaving(false);
    }
  }, [
    accessTokenDays,
    approvalMode,
    commandTimeoutSec,
    extraDirList,
    onNotify,
    onReloadAll,
    pathPrefix,
    permissionMode,
    publicOrigin,
    workspace,
  ]);

  const handleSaveClick = useCallback(() => {
    if (permissionMode === 'full') {
      setRiskChecked(false);
      setRiskModalOpen(true);
      return;
    }
    void commitSaveSettings();
  }, [commitSaveSettings, permissionMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        if (tab === 'permissions' && isDirty && !saving && !serviceDown) {
          e.preventDefault();
          handleSaveClick();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveClick, isDirty, saving, serviceDown, tab]);

  const handleSelectFolder = async (target: 'workspace' | 'extra') => {
    try {
      const data = await postJson<{ path?: string; error?: string }>('/api/select-folder');
      if (data.error) throw new Error(data.error);
      if (!data.path) return;
      if (target === 'workspace') {
        setWorkspace(data.path);
      } else {
        if (extraDirList.some((s) => normPath(s) === normPath(data.path!))) {
          onNotify('该目录已在额外允许列表中。');
          return;
        }
        setExtraDirList((prev) => [...prev, data.path!]);
      }
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  };

  const fetchOwnerToken = async () => {
    if (ownerToken) return ownerToken;
    const data = await postJson<{ token?: string }>('/api/owner');
    if (data.token) setOwnerToken(data.token);
    return data.token || '';
  };

  const handleApplyConnection = async () => {
    setConnConfirmOpen(false);
    const info = await onLoadEnvironment();
    if (!info?.configured || info.settingsDamaged) {
      setConnFeedback('请先在「环境体检与诊断」完成安装或恢复设置。');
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
          initializedRef.current = false;
          await onReloadAll();
          await onLoadRoute();
          setConnFeedback('接入方式已生效。');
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
      const info = await onLoadEnvironment();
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
    const info = await onLoadEnvironment();
    const st = await getJson<BridgeStatus>('/api/status').catch(() => null);
    const issues = st?.runtimeProblems || {};
    setSetupDiagnostic(
      [
        `${info?.product || 'Gemini Local Bridge'} 1.0.2`,
        `配置：${info?.settingsDamaged ? '损坏或不可读' : info?.configured ? '已安装' : '未安装'}`,
        `服务：${st?.ok ? '本机可用' : '本机不可达'}`,
        `工作区：${st?.workspaceProblem ? '不可用' : st?.ok ? '可访问' : '待检查'}`,
        `异常：${[issues.project && '任务存储', issues.oauth && '授权写盘', issues.tunnel && '临时通道'].filter(Boolean).join('、') || '无'}`,
        `启动：${info?.startupProblem || '无'}`,
      ].join('\n')
    );
  };

  const handleSetupApply = async () => {
    setSetupApplying(true);
    setSetupRequirements('正在安装并配置所选组件，请稍候…');
    try {
      const res = await postJson<{ ok: boolean; error?: string }>(
        '/desktop/install',
        {
          mode: 'apply',
          plan: {
            workspace: setupWorkspace.trim(),
            write: setupWrite || setupCommands || setupDesktop || setupPython,
            commands: setupCommands || setupDesktop || setupPython,
            python: setupPython,
            desktop: setupDesktop,
            connection: setupConn,
            origin: setupConn === 'existing' ? setupOrigin.trim() : '',
            autostart: setupAutostart,
          },
        },
        false
      );
      if (!res.ok) throw new Error(res.error || '安装未完成');
      setSetupRequirements('安装与配置完成。');
      onNotify('环境已就绪！');
      onReturnProject();
      await onReloadAll();
    } catch (err) {
      setSetupRequirements((err as Error).message);
    } finally {
      setSetupApplying(false);
    }
  };

  const hasHttps = Boolean(status?.mcpUrl?.startsWith('https://') && !status?.runtimeProblems?.tunnel);
  const workspaceWarning = status?.workspaceProblem?.message || '';
  const runtimeIssues = [status?.runtimeProblems?.project, status?.runtimeProblems?.oauth]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <main key="settings" className="animate-page-enter flex-1 overflow-y-auto px-7 py-5 pb-24">
        <div className="mx-auto flex max-w-[840px] flex-col gap-5">
          <PillTabList>
            <PillTab variant="gray" isSelected={tab === 'connect'} onSelect={() => onTabChange('connect')}>
              <span className="flex items-center gap-1.5">
                <RiLinkM className="size-3.5" />
                连接网页 AI
              </span>
            </PillTab>
            <PillTab variant="gray" isSelected={tab === 'permissions'} onSelect={() => onTabChange('permissions')}>
              <span className="flex items-center gap-1.5">
                <RiShieldKeyholeLine className="size-3.5" />
                安全与工作区
              </span>
            </PillTab>
            <PillTab variant="gray" isSelected={tab === 'setup'} onSelect={() => onTabChange('setup')}>
              <span className="flex items-center gap-1.5">
                <RiToolsLine className="size-3.5" />
                环境体检与诊断
              </span>
            </PillTab>
          </PillTabList>

          {tab === 'connect' && (
            <div className="flex flex-col gap-5">
              {runtimeIssues && (
                <div className="rounded-xl border border-status-yellow-background bg-status-yellow-background px-4 py-3 text-[13px] text-status-yellow-text">
                  {runtimeIssues}
                </div>
              )}

              <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                <div className="mb-4 flex items-center gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-text-primary text-[12px] font-semibold text-background-primary-default">
                    1
                  </span>
                  <div>
                    <h2 className="text-[15px] font-semibold text-text-primary">选择 HTTPS 接入方式</h2>
                    <p className="text-[12.5px] text-text-secondary">
                      网页端 AI 需要通过 HTTPS 隧道访问本机服务（当前路由：{liveRoute}）。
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
                  <Button variant="primary" onClick={() => setConnConfirmOpen(true)} disabled={connApplying}>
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
                        leadingIcon={copiedKey === 'connect-mcp' ? RiCheckLine : RiFileCopyLine}
                        disabled={!hasHttps}
                        onClick={() => onCopyText(status?.mcpUrl || '', 'MCP 接入地址', 'connect-mcp')}
                      >
                        {copiedKey === 'connect-mcp' ? '已复制' : '复制'}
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
                        leadingIcon={copiedKey === 'owner-token' ? RiCheckLine : RiFileCopyLine}
                        onClick={async () => {
                          const tok = await fetchOwnerToken();
                          if (tok) onCopyText(tok, 'Owner 授权密码', 'owner-token');
                        }}
                      >
                        {copiedKey === 'owner-token' ? '已复制' : '复制'}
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
                    <Chip color={status?.desktop?.available ? 'lime' : 'neutral'} variant="subtle">
                      {status?.desktop?.available
                        ? `桌面自动化已启用 (${status.desktop.toolCount ?? 0} 工具)`
                        : '桌面自动化未启用'}
                    </Chip>
                  </div>
                </div>
              </section>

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
                    leadingIcon={copiedKey === 'first-prompt' ? RiCheckLine : RiFileCopyLine}
                    onClick={() => onCopyText(FIRST_PROMPT, '首测指令', 'first-prompt')}
                  >
                    {copiedKey === 'first-prompt' ? '已复制指令' : '复制首测指令'}
                  </Button>
                  <Button
                    variant="primary"
                    leadingIcon={RiCheckDoubleLine}
                    onClick={() => {
                      setWebCallSince(Date.now());
                      setWebCallState('waiting');
                      setWebCallResult('正在监听网页 AI 发来的 local_status 调用（等待 20 秒）…');
                      void onLoadAudit();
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

          {tab === 'permissions' && (
            <div className="flex flex-col gap-5">
              {workspaceWarning && (
                <div className="rounded-xl border border-status-yellow-background bg-status-yellow-background px-4 py-3 text-[13px] text-status-yellow-text">
                  {workspaceWarning}
                </div>
              )}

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
                          <Icon className={cx('size-5', active ? 'text-text-primary' : 'text-foreground-icon-secondary')} />
                          {active && (
                            <span className="flex size-4 items-center justify-center rounded-full bg-text-primary text-background-primary-default">
                              <RiCheckLine className="size-3" />
                            </span>
                          )}
                        </div>
                        <div className="mt-3 text-[13.5px] font-semibold text-text-primary">{opt.title}</div>
                        <div className="mt-1 text-[12px] leading-snug text-text-secondary">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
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
                    <Button variant="secondary" leadingIcon={RiFolderOpenLine} onClick={() => void handleSelectFolder('workspace')}>
                      选择文件夹
                    </Button>
                  </div>
                </div>
                <div className="mt-5 border-t border-separator-border pt-5">
                  <div className="mb-2.5 flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-medium text-text-primary">额外允许目录</div>
                      <div className="text-[12px] text-text-secondary">
                        需要同时跨目录操作时可在此临时添加。
                      </div>
                    </div>
                    <Button variant="secondary" size="small" leadingIcon={RiFolderAddLine} onClick={() => void handleSelectFolder('extra')}>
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
                            <span className="truncate font-mono text-[12.5px] text-text-primary" title={dir}>
                              {dir}
                            </span>
                          </div>
                          <Button
                            variant="ghost"
                            size="xs"
                            iconOnly
                            leadingIcon={RiDeleteBinLine}
                            aria-label={`移除 ${dir}`}
                            onClick={() => setExtraDirList((prev) => prev.filter((item) => item !== dir))}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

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
                        <InputBase value={pathPrefix} onChange={(e) => setPathPrefix(e.target.value)} placeholder="留空默认 /mcp" className="font-mono" />
                      </div>
                      <div>
                        <Label>命令超时（秒）</Label>
                        <InputBase type="number" value={commandTimeoutSec} onChange={(e) => setCommandTimeoutSec(e.target.value)} />
                      </div>
                      <div>
                        <Label>Token 有效期（天）</Label>
                        <InputBase type="number" value={accessTokenDays} onChange={(e) => setAccessTokenDays(e.target.value)} />
                      </div>
                    </div>
                  </div>
                </AccordionItem>
              </Accordion>
            </div>
          )}

          {tab === 'setup' && (
            <div className="flex flex-col gap-5">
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
                  <Button variant="primary" size="small" leadingIcon={RiShieldCheckLine} onClick={runHealthCheck} disabled={setupChecking}>
                    开始体检
                  </Button>
                  <Button variant="secondary" size="small" onClick={runDiagnostic}>
                    生成脱敏诊断
                  </Button>
                  <Button variant="secondary" size="small" leadingIcon={RiToolsLine} onClick={() => setDesktopComponentVisible((v) => !v)}>
                    Windows 桌面组件
                  </Button>
                  {desktopEnv?.settingsDamaged && (
                    <Button
                      variant="danger"
                      size="small"
                      onClick={async () => {
                        const res = await postJson<{ ok: boolean; error?: string }>('/desktop/recover-settings', undefined, false);
                        setSetupCheckResult(res.ok ? '已恢复为只读、暂停状态。' : res.error || '恢复失败');
                        await onLoadEnvironment();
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
                        const res = await postJson<{ ok: boolean; error?: string }>('/desktop/choose', undefined, false);
                        if (res.ok) {
                          await onLoadEnvironment();
                          await onReloadAll();
                          onNotify('已找回原有安装配置。');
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
                        leadingIcon={copiedKey === 'diag-report' ? RiCheckLine : RiFileCopyLine}
                        onClick={() => onCopyText(setupDiagnostic, '脱敏诊断', 'diag-report')}
                      >
                        {copiedKey === 'diag-report' ? '已复制' : '复制报告'}
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-xl bg-neutral-925 p-4 font-mono text-[12px] leading-relaxed text-neutral-100">
                      {setupDiagnostic}
                    </pre>
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-semibold text-text-primary">全局运行组件（所有工作区通用）</h2>
                    <p className="mt-1 text-[12.5px] text-text-secondary">
                      所有组件均安装在 Local Bridge 程序目录中，切换任意项目文件夹后自动生效，无需重复安装或重新配置。
                    </p>
                  </div>
                  {desktopEnv?.configured && desktopEnv?.firstSetup && (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setShowSetupInstaller((v) => !v)}
                    >
                      {showSetupInstaller ? '收起全局安装器' : '重新运行全局安装器'}
                    </Button>
                  )}
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Chip color={status?.desktop?.available ? 'lime' : 'yellow'}>
                    Windows 桌面组件：{status?.desktop?.available ? `全局就绪 (${status.desktop.toolCount ?? 0} 工具)` : '未启用'}
                  </Chip>
                  <Chip color={(status?.desktop?.visionToolCount ?? 0) > 0 ? 'lime' : 'yellow'}>
                    {(status?.desktop?.visionToolCount ?? 0) > 0
                      ? `无打扰视觉引擎：已加载 (${status?.desktop?.visionToolCount} 工具 · PID ${status?.desktop?.serverPid ?? '-'})`
                      : '无打扰视觉引擎：待重启生效（请退出并重新启动本地桥）'}
                  </Chip>
                  <Chip color="neutral">
                    当前服务工作区：{status?.settings?.workspace || '未设置'}
                  </Chip>
                </div>
              </section>

              {desktopComponentVisible && (
                <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                  <h2 className="text-[15px] font-semibold text-text-primary">Windows 桌面组件</h2>
                  <p className="mt-1 text-[12.5px] text-text-secondary">
                    {status?.desktop?.available
                      ? `已全局安装并启用（${status.desktop.toolCount ?? 0} 个桌面自动化工具），切换任何工作区均可直接使用，无需重新安装。`
                      : '安装 Windows MCP 0.8.5 到本地桥安装目录并确保启动环境可找到 windows-mcp.exe，再回来重新检测。'}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      size="small"
                      leadingIcon={RiDownloadLine}
                      onClick={async () => {
                        const r = await postJson<{ ok: boolean; error?: string }>('/desktop/windows-mcp-download', undefined, false);
                        setDesktopComponentResult(r.ok ? '已打开发行下载页，安装后回来重新检测。' : r.error || '打开失败');
                      }}
                    >
                      打开发行下载页
                    </Button>
                    <Button variant="secondary" size="small" leadingIcon={RiRestartLine} disabled={restarting} onClick={() => void onRestartService()}>
                      重启并重新检测
                    </Button>
                  </div>
                  {desktopComponentResult && <HintText className="mt-2.5">{desktopComponentResult}</HintText>}
                </section>
              )}

              {desktopEnv?.firstSetup && (!desktopEnv?.configured || showSetupInstaller) && (
                <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                  <h2 className="text-[15px] font-semibold text-text-primary">全局组件安装器（所有工作区共用）</h2>
                  <div className="mt-4 flex flex-col gap-3">
                    <Checkbox isSelected={setupPython} onChange={setSetupPython}>Python · 运行 Python 脚本</Checkbox>
                    <Checkbox isSelected={setupDesktop} onChange={setSetupDesktop}>桌面操作 · 让 AI 与 Windows 界面交互</Checkbox>
                    <Checkbox isSelected={setupWrite} onChange={setSetupWrite}>允许修改工作区里的文件</Checkbox>
                    <Checkbox isSelected={setupCommands} onChange={setSetupCommands}>允许执行命令</Checkbox>
                    <Checkbox isSelected={setupAutostart} onChange={setSetupAutostart}>登录 Windows 后自动启动</Checkbox>
                  </div>
                  <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Select label="接入方式" selectedKey={setupConn} onSelectionChange={(k) => setSetupConn(String(k) as ConnectionMode)}>
                      <SelectItem id="local">先在本机使用</SelectItem>
                      <SelectItem id="quick">申请临时 HTTPS 地址</SelectItem>
                      <SelectItem id="existing">使用我已有的 HTTPS 地址</SelectItem>
                    </Select>
                    <div>
                      <Label>默认工作区文件夹（可随时在左侧栏切换，不影响已装组件）</Label>
                      <div className="flex gap-2">
                        <InputBase value={setupWorkspace} onChange={(e) => setSetupWorkspace(e.target.value)} placeholder="填写或选择任意项目目录" className="flex-1 font-mono" />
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
                      <InputBase value={setupOrigin} onChange={(e) => setSetupOrigin(e.target.value)} placeholder="https://…" className="font-mono" />
                    </div>
                  )}
                  {setupRequirements && <HintText className="mt-3">{setupRequirements}</HintText>}
                  <div className="mt-5 flex gap-2">
                    <Button variant="primary" leadingIcon={RiCheckLine} onClick={handleSetupApply} disabled={setupApplying}>
                      {setupApplying ? '安装中…' : '按勾选安装'}
                    </Button>
                    {setupApplying && (
                      <Button variant="secondary" onClick={() => void postJson('/desktop/cancel-install', undefined, false)}>
                        取消安装
                      </Button>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </main>

      {isDirty && tab === 'permissions' && (
        <div className="pointer-events-none fixed right-6 bottom-6 left-[244px] z-30 flex justify-center lg:left-[264px]">
          <div className="animate-toast-enter pointer-events-auto flex items-center gap-4 rounded-2xl border border-separator-border bg-background-primary-default/95 px-4 py-2.5 shadow-lg backdrop-blur-xl">
            <span className="text-[13px] font-medium text-text-primary">
              有未保存的安全设置更改
              <span className="ml-2 font-mono text-[11px] text-text-secondary">Ctrl+S</span>
            </span>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="small" onClick={() => status && syncForm(status)}>放弃更改</Button>
              <Button variant="primary" size="small" leadingIcon={RiSave3Line} onClick={handleSaveClick} disabled={saving || serviceDown}>
                {saving ? '保存中…' : '保存设置'}
              </Button>
            </div>
          </div>
        </div>
      )}

      <Modal isOpen={riskModalOpen} onOpenChange={setRiskModalOpen} size="md">
          <ModalHeader title="确认开启全盘模式" description="全盘模式允许 AI 访问本机任意路径，请谨慎确认。" />
          <ModalBody>
            <p className="mb-4 text-[13px] text-text-secondary">
              开启后，网页端 AI 将可以读写当前 Windows 用户权限范围内的任意文件。建议随时留意变更审查与动态摘要，必要时使用顶部「紧急暂停」。
            </p>
            <Checkbox isSelected={riskChecked} onChange={setRiskChecked}>我已了解全盘访问风险，确认保存</Checkbox>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setRiskModalOpen(false)}>取消</Button>
            <Button variant="danger" disabled={!riskChecked} onClick={() => { setRiskModalOpen(false); void commitSaveSettings(); }}>
              确认并保存
            </Button>
          </ModalFooter>
      </Modal>

      <Modal isOpen={connConfirmOpen} onOpenChange={setConnConfirmOpen} size="sm">
          <ModalHeader title="应用接入方式" description="切换通道需要重启本地桥服务，正在运行的任务可能中断。" />
          <ModalBody>
            <p className="text-[13px] text-text-secondary">
              若新的 HTTPS 地址发生变化，重启后请同步更新网页端 AI 中的 MCP 连接地址。
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={() => setConnConfirmOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void handleApplyConnection()}>确认并重启</Button>
          </ModalFooter>
      </Modal>
    </>
  );
});
