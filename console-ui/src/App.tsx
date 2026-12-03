import {useCallback, useEffect, useMemo, useState} from 'react';
import * as stylex from '@stylexjs/stylex';
import {Theme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';
import {AppShell} from '@astryxdesign/core/AppShell';
import {
  SideNav,
  SideNavHeading,
  SideNavItem,
  SideNavSection,
} from '@astryxdesign/core/SideNav';
import {TopNav, TopNavHeading} from '@astryxdesign/core/TopNav';
import {NavIcon} from '@astryxdesign/core/NavIcon';
import {VStack, HStack} from '@astryxdesign/core/Stack';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {TabList, Tab} from '@astryxdesign/core/TabList';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Code} from '@astryxdesign/core/Code';
import {
  Activity,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  Layers,
  Moon,
  Play,
  RotateCcw,
  Shield,
  Square,
  Sun,
  Terminal,
  TerminalSquare,
  Trash2,
} from 'lucide-react';
import {api, type ProjectRecord, type ToolSpec} from './api';
import {ConnectionView} from './components/ConnectionView';
import {ToolsView} from './components/ToolsView';
import {LogsView} from './components/LogsView';
import {ProjectDialog} from './components/ProjectDialog';

const styles = stylex.create({
  shellWrap: {
    height: '100vh',
    width: '100%',
  },
  contentContainer: {
    maxWidth: 1080,
    width: '100%',
    marginLeft: 'auto',
    marginRight: 'auto',
  },
  headerBar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16,
  },
  sideActions: {
    paddingLeft: 8,
    paddingRight: 8,
    paddingBottom: 8,
  },
  centerEmpty: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 360,
    gap: 12,
  },
  toastBox: {
    position: 'fixed',
    right: 20,
    bottom: 20,
    zIndex: 9999,
    maxWidth: 380,
  },
});

function setsEqual(a: string[] = [], b: string[] = []): boolean {
  if (a.length !== b.length) return false;
  const sa = new Set(a);
  return b.every((x) => sa.has(x));
}

function statusVariant(status: ProjectRecord['status']): 'success' | 'warning' | 'error' | 'neutral' {
  if (status === 'running') return 'success';
  if (status === 'starting') return 'warning';
  if (status === 'error') return 'error';
  return 'neutral';
}

function statusLabel(status: ProjectRecord['status']): string {
  if (status === 'running') return '运行中';
  if (status === 'starting') return '启动中';
  if (status === 'error') return '异常';
  return '已停止';
}

export default function App() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [toolCatalog, setToolCatalog] = useState<ToolSpec[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'connection' | 'tools' | 'logs'>('connection');
  const [colorMode, setColorMode] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('mcp-console-mode') === 'dark' ? 'dark' : 'light',
  );
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [dialogState, setDialogState] = useState<{open: boolean; mode: 'existing' | 'create'}>({
    open: false,
    mode: 'existing',
  });
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [logTab, setLogTab] = useState<'all' | 'mcp' | 'tunnel'>('all');
  const [autoLogs, setAutoLogs] = useState(true);
  const [logs, setLogs] = useState<{mcp_logs: string[]; tunnel_logs: string[]}>({
    mcp_logs: [],
    tunnel_logs: [],
  });
  const [notice, setNotice] = useState<{status: 'info' | 'success' | 'warning' | 'error'; text: string} | null>(null);

  const notify = useCallback((text: string, status: 'info' | 'success' | 'warning' | 'error' = 'info') => {
    setNotice({text, status});
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    localStorage.setItem('mcp-console-mode', colorMode);
  }, [colorMode]);

  const refreshState = useCallback(async (keepSelected = true) => {
    try {
      const data = await api.getState();
      setProjects(data.projects || []);
      setToolCatalog(data.tool_catalog || []);
      setSelectedId((prev) => {
        if (keepSelected && prev && (data.projects || []).some((p) => p.id === prev)) {
          return prev;
        }
        return data.projects?.[0]?.id ?? null;
      });
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载状态失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    refreshState(false);
    const timer = setInterval(() => refreshState(true), 4000);
    return () => clearInterval(timer);
  }, [refreshState]);

  const selected = useMemo(
    () => projects.find((p) => p.id === selectedId) || null,
    [projects, selectedId],
  );

  const fetchLogs = useCallback(async (projId: string | null) => {
    if (!projId) return;
    try {
      const data = await api.getLogs(projId);
      setLogs({mcp_logs: data.mcp_logs || [], tunnel_logs: data.tunnel_logs || []});
    } catch {
      // ignore transient log fetch errors
    }
  }, []);

  useEffect(() => {
    setShowPassword(false);
    setConfirmDeleteOpen(false);
    if (selectedId) {
      fetchLogs(selectedId);
    } else {
      setLogs({mcp_logs: [], tunnel_logs: []});
    }
  }, [selectedId, fetchLogs]);

  useEffect(() => {
    if (!selectedId || !autoLogs) return;
    const timer = setInterval(() => fetchLogs(selectedId), 2500);
    return () => clearInterval(timer);
  }, [selectedId, autoLogs, fetchLogs]);

  const handleCopy = async (text: string, key: string, label: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      notify('已复制 ' + label, 'success');
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      notify('复制失败，请手动复制', 'error');
    }
  };

  const handleStart = async () => {
    if (!selected) return;
    setBusyAction('start');
    try {
      const res = await api.startProject(selected.id);
      setProjects((prev) => prev.map((p) => (p.id === selected.id ? res.project : p)));
      notify('已启动 ' + selected.name + ' 并生成公网 MCP 链接', 'success');
      fetchLogs(selected.id);
    } catch (e) {
      notify(e instanceof Error ? e.message : '启动失败', 'error');
      refreshState(true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleStop = async () => {
    if (!selected) return;
    setBusyAction('stop');
    try {
      const res = await api.stopProject(selected.id);
      setProjects((prev) => prev.map((p) => (p.id === selected.id ? res.project : p)));
      notify('已停止 ' + selected.name, 'info');
      fetchLogs(selected.id);
    } catch (e) {
      notify(e instanceof Error ? e.message : '停止失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleHealth = async () => {
    if (!selected) return;
    setBusyAction('health');
    try {
      const res = await api.checkHealth(selected.id);
      await refreshState(true);
      if (res.health?.ok) {
        notify('公网三项自检全部通过（Gemini 可直接连接）', 'success');
      } else {
        notify('公网自检未通过，请查看连接状态详情', 'warning');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '自检失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegeneratePassword = async () => {
    if (!selected) return;
    setBusyAction('password');
    try {
      const res = await api.updateProject(selected.id, {regenerate_password: true});
      setProjects((prev) => prev.map((p) => (p.id === selected.id ? res.project : p)));
      setShowPassword(true);
      notify(
        selected.status === 'running'
          ? '已生成新授权密码，重启服务后生效'
          : '已生成新授权密码',
        'info',
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : '重置密码失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleTool = async (toolId: string, enabled: boolean) => {
    if (!selected) return;
    const current = new Set(selected.allowed_tools || []);
    if (enabled) current.add(toolId);
    else current.delete(toolId);
    const next = Array.from(current);
    try {
      const res = await api.updateProject(selected.id, {allowed_tools: next});
      setProjects((prev) => prev.map((p) => (p.id === selected.id ? res.project : p)));
    } catch (e) {
      notify(e instanceof Error ? e.message : '更新工具权限失败', 'error');
    }
  };

  const handlePreset = async (preset: 'files' | 'git' | 'exec') => {
    if (!selected) return;
    const files = ['read_file', 'list_dir', 'list_files', 'search_text', 'view_image', 'apply_patch', 'apply_changes'];
    const git = [...files, 'git_status', 'git_diff', 'git_log', 'git_show', 'git_blame'];
    const exec = [...git, 'exec_command', 'write_stdin', 'kill_command', 'read_output', 'check_exec_environment'];
    const next = preset === 'files' ? files : preset === 'git' ? git : exec;
    try {
      const res = await api.updateProject(selected.id, {allowed_tools: next});
      setProjects((prev) => prev.map((p) => (p.id === selected.id ? res.project : p)));
      notify('已应用权限预设，运行中项目重启后生效', 'info');
    } catch (e) {
      notify(e instanceof Error ? e.message : '应用预设失败', 'error');
    }
  };

  const handleDelete = async () => {
    if (!selected) return;
    setBusyAction('delete');
    try {
      const deletedName = selected.name;
      await api.deleteProject(selected.id);
      setConfirmDeleteOpen(false);
      await refreshState(false);
      notify('已移除项目 ' + deletedName + '（本地文件已保留）', 'info');
    } catch (e) {
      notify(e instanceof Error ? e.message : '移除项目失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const runningCount = useMemo(
    () => projects.filter((p) => p.status === 'running').length,
    [projects],
  );

  const toolsDirty =
    selected?.status === 'running' &&
    (selected.active_tools?.length || 0) > 0 &&
    !setsEqual(selected.allowed_tools, selected.active_tools);

  const execEnabled = Boolean(selected?.allowed_tools?.includes('exec_command'));

  const combinedLogs = useMemo(() => {
    if (logTab === 'mcp') return (logs.mcp_logs || []).map((line) => ({src: 'MCP' as const, line}));
    if (logTab === 'tunnel') return (logs.tunnel_logs || []).map((line) => ({src: 'TUNNEL' as const, line}));
    return [
      ...(logs.mcp_logs || []).slice(-80).map((line) => ({src: 'MCP' as const, line})),
      ...(logs.tunnel_logs || []).slice(-80).map((line) => ({src: 'TUNNEL' as const, line})),
    ];
  }, [logs, logTab]);

  return (
    <Theme theme={neutralTheme} mode={colorMode}>
      <div {...stylex.props(styles.shellWrap)}>
        <AppShell
          height="fill"
          contentPadding={6}
          topNav={
            <TopNav
              label="MCP Workspace Console"
              heading={
                <TopNavHeading
                  heading="MCP Workspace Console"
                  subheading={runningCount + ' / ' + projects.length + ' 运行中'}
                  logo={<NavIcon icon={<Layers size={16} />} />}
                />
              }
              endContent={
                <HStack gap={2} vAlign="center">
                  <Badge label="127.0.0.1:8760" />
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label={colorMode === 'dark' ? '切换浅色模式' : '切换深色模式'}
                    tooltip={colorMode === 'dark' ? '切换浅色模式' : '切换深色模式'}
                    icon={colorMode === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
                    onClick={() => setColorMode((m) => (m === 'dark' ? 'light' : 'dark'))}
                  />
                </HStack>
              }
            />
          }
          sideNav={
            <SideNav
              aria-label="本地项目列表"
              collapsible
              header={
                <SideNavHeading
                  heading="项目工作区"
                  subheading="独立端口 · 独立隧道"
                />
              }
              topContent={
                <div {...stylex.props(styles.sideActions)}>
                  <HStack gap={2}>
                    <Button
                      variant="secondary"
                      size="sm"
                      label="添加目录"
                      icon={<FolderOpen size={14} />}
                      onClick={() => setDialogState({open: true, mode: 'existing'})}
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      label="新建项目"
                      icon={<FolderPlus size={14} />}
                      onClick={() => setDialogState({open: true, mode: 'create'})}
                    />
                  </HStack>
                </div>
              }
              footer={
                <Text type="supporting" color="secondary">
                  coding-tools-mcp · OAuth 2.1
                </Text>
              }
            >
              <SideNavSection title={'已纳管项目 (' + projects.length + ')'}>
                {projects.map((p) => (
                  <SideNavItem
                    key={p.id}
                    label={p.name}
                    icon={<Folder size={16} />}
                    isSelected={p.id === selectedId}
                    onClick={() => setSelectedId(p.id)}
                    endContent={
                      <HStack gap={2} vAlign="center">
                        <Code>{':' + p.port}</Code>
                        <StatusDot
                          variant={statusVariant(p.status)}
                          label={statusLabel(p.status)}
                          isPulsing={p.status === 'running'}
                        />
                      </HStack>
                    }
                  />
                ))}
              </SideNavSection>
            </SideNav>
          }
        >
          <div {...stylex.props(styles.contentContainer)}>
            {loading ? (
              <div {...stylex.props(styles.centerEmpty)}>
                <Spinner />
                <Text type="body" color="secondary">正在加载本地 MCP 项目状态...</Text>
              </div>
            ) : !selected ? (
              <div {...stylex.props(styles.centerEmpty)}>
                <Heading level={3}>尚未添加任何项目</Heading>
                <Text type="body" color="secondary">
                  在左侧点击「添加目录」或「新建项目」，即可为每个项目分配独立端口与公网 MCP 链接。
                </Text>
                <HStack gap={3}>
                  <Button
                    variant="secondary"
                    label="添加已有目录"
                    icon={<FolderOpen size={15} />}
                    onClick={() => setDialogState({open: true, mode: 'existing'})}
                  />
                  <Button
                    variant="primary"
                    label="新建项目目录"
                    icon={<FolderPlus size={15} />}
                    onClick={() => setDialogState({open: true, mode: 'create'})}
                  />
                </HStack>
              </div>
            ) : (
              <VStack gap={5}>
                <div {...stylex.props(styles.headerBar)}>
                  <VStack gap={1}>
                    <HStack gap={2} vAlign="center">
                      <Heading level={2}>{selected.name}</Heading>
                      <StatusDot
                        variant={statusVariant(selected.status)}
                        label={statusLabel(selected.status)}
                        isPulsing={selected.status === 'running'}
                      />
                      <Badge label={statusLabel(selected.status)} />
                      <Badge label={'端口 ' + selected.port} />
                      {execEnabled && (
                        <Badge label="已开启命令执行" icon={<Terminal size={12} />} />
                      )}
                    </HStack>
                    <Text type="supporting" color="secondary">
                      {selected.path}
                    </Text>
                  </VStack>

                  <HStack gap={2} vAlign="center">
                    {selected.status === 'running' ? (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          label="公网自检"
                          icon={<Activity size={14} />}
                          isLoading={busyAction === 'health'}
                          isDisabled={Boolean(busyAction)}
                          onClick={handleHealth}
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          label="重启"
                          icon={<RotateCcw size={14} />}
                          isLoading={busyAction === 'start'}
                          isDisabled={Boolean(busyAction)}
                          onClick={handleStart}
                        />
                        <Button
                          variant="destructive"
                          size="sm"
                          label="停止"
                          icon={<Square size={14} />}
                          isLoading={busyAction === 'stop'}
                          isDisabled={Boolean(busyAction)}
                          onClick={handleStop}
                        />
                      </>
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        label="启动 MCP 服务"
                        icon={<Play size={14} />}
                        isLoading={busyAction === 'start'}
                        isDisabled={Boolean(busyAction)}
                        onClick={handleStart}
                      />
                    )}
                    <IconButton
                      variant="ghost"
                      size="sm"
                      label="从控制台移除项目"
                      tooltip="从控制台移除项目（不删除本地文件）"
                      icon={<Trash2 size={15} />}
                      isDisabled={Boolean(busyAction)}
                      onClick={() => setConfirmDeleteOpen(true)}
                    />
                  </HStack>
                </div>

                {selected.last_error && (
                  <Banner status="error" title="运行异常" description={selected.last_error} />
                )}

                {toolsDirty && (
                  <Banner
                    status="warning"
                    title="工具权限配置已更改"
                    description="当前项目正在运行，点击右上角「重启」后新权限将在公网 MCP 中生效。"
                  />
                )}

                <TabList
                  value={activeTab}
                  onChange={(v) => setActiveTab(v as 'connection' | 'tools' | 'logs')}
                  hasDivider
                  aria-label="项目工作台视图"
                >
                  <Tab value="connection" label="连接与状态" icon={<Globe size={15} />} />
                  <Tab
                    value="tools"
                    label={'工具权限 (' + (selected.allowed_tools || []).length + ')'}
                    icon={<Shield size={15} />}
                  />
                  <Tab value="logs" label="实时日志" icon={<TerminalSquare size={15} />} />
                </TabList>

                {activeTab === 'connection' && (
                  <ConnectionView
                    project={selected}
                    showPassword={showPassword}
                    onTogglePassword={() => setShowPassword((v) => !v)}
                    copiedKey={copiedKey}
                    onCopy={handleCopy}
                    onRegeneratePassword={handleRegeneratePassword}
                    onSwitchToTools={() => setActiveTab('tools')}
                  />
                )}

                {activeTab === 'tools' && (
                  <ToolsView
                    project={selected}
                    toolCatalog={toolCatalog}
                    execEnabled={execEnabled}
                    onToggleTool={handleToggleTool}
                    onPreset={handlePreset}
                  />
                )}

                {activeTab === 'logs' && (
                  <LogsView
                    logTab={logTab}
                    onLogTabChange={setLogTab}
                    autoLogs={autoLogs}
                    onAutoLogsChange={setAutoLogs}
                    entries={combinedLogs}
                    onRefresh={() => fetchLogs(selected.id)}
                  />
                )}
              </VStack>
            )}
          </div>
        </AppShell>

        <ProjectDialog
          isOpen={dialogState.open}
          initialMode={dialogState.mode}
          onClose={() => setDialogState((s) => ({...s, open: false}))}
          onCreated={async (id, name) => {
            setDialogState((s) => ({...s, open: false}));
            await refreshState(true);
            setSelectedId(id);
            notify('已添加项目 ' + name, 'success');
          }}
        />

        <AlertDialog
          isOpen={confirmDeleteOpen}
          onOpenChange={setConfirmDeleteOpen}
          title={'移除项目「' + (selected?.name || '') + '」？'}
          description="若项目正在运行会先自动停止后台服务与隧道，仅从控制台列表移除，不会删除硬盘上的任何文件。"
          cancelLabel="取消"
          actionLabel="确认移除"
          actionVariant="destructive"
          isActionLoading={busyAction === 'delete'}
          onAction={handleDelete}
        />

        {notice && (
          <div {...stylex.props(styles.toastBox)}>
            <Banner
              status={notice.status}
              title={notice.text}
              isDismissable
              onDismiss={() => setNotice(null)}
            />
          </div>
        )}
      </div>
    </Theme>
  );
}
