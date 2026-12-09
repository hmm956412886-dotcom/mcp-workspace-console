import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  RiArrowDownSLine,
  RiArrowRightSLine,
  RiCloseLine,
  RiCodeSSlashLine,
  RiComputerLine,
  RiExternalLinkLine,
  RiEyeLine,
  RiFile3Line,
  RiFileCopyLine,
  RiFolder3Line,
  RiFolderOpenLine,
  RiGlobalLine,
  RiImageLine,
  RiLayoutColumnLine,
  RiRefreshLine,
  RiSideBarLine,
  RiSmartphoneLine,
  RiTabletLine,
  RiTerminalBoxLine,
} from '@remixicon/react';

import {
  type FsEntry,
  type FsReadResult,
  listProjectFiles,
  openLocalPath,
  readProjectFile,
} from '@/api/bridge';
import { Button } from '@/components/base/buttons/button';
import { SearchField } from '@/components/base/search-field/search-field';
import { Spinner } from '@/components/base/spinner/spinner';
import { buildLocalPreviewUrl, type ViewportMode } from '@/components/workbench/PreviewPane';
import { cx } from '@/utils/cx';

type HtmlViewMode = 'preview' | 'code' | 'split';

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface FileExplorerPaneProps {
  projectRoot: string;
  autoCollapseTree?: boolean;
  isDragging?: boolean;
  onPreviewHtml: (relPath: string) => void;
  onNotify: (text: string, isErr?: boolean) => void;
  onCopyText: (text: string, label: string) => void;
}

export const FileExplorerPane = memo(function FileExplorerPane({
  projectRoot,
  autoCollapseTree = false,
  isDragging = false,
  onPreviewHtml,
  onNotify,
  onCopyText,
}: FileExplorerPaneProps) {
  const [treeMap, setTreeMap] = useState<Record<string, FsEntry[]>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [loadingTree, setLoadingTree] = useState(false);
  const [fileFilter, setFileFilter] = useState('');
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<FsReadResult | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [htmlMode, setHtmlMode] = useState<HtmlViewMode>('preview');
  const [viewport, setViewport] = useState<ViewportMode>('desktop');
  const [previewKey, setPreviewKey] = useState(0);

  // Auto-yield file tree width when external split preview is open to avoid cramped 4-column layouts
  useEffect(() => {
    if (autoCollapseTree && selectedFile) {
      setTreeCollapsed(true);
    } else if (!autoCollapseTree) {
      setTreeCollapsed(false);
    }
  }, [autoCollapseTree, selectedFile]);

  const loadDir = useCallback(
    async (relPath = '') => {
      if (!projectRoot) return;
      if (relPath === '') setLoadingTree(true);
      try {
        const res = await listProjectFiles(projectRoot, relPath);
        if (res.ok) {
          setTreeMap((prev) => ({ ...prev, [relPath]: res.entries }));
        }
      } catch (err) {
        onNotify('读取目录失败：' + (err as Error).message, true);
      } finally {
        if (relPath === '') setLoadingTree(false);
      }
    },
    [onNotify, projectRoot]
  );

  useEffect(() => {
    setTreeMap({});
    setExpanded({});
    setFileFilter('');
    setSelectedFile(null);
    setFileContent(null);
    setTreeCollapsed(false);
    if (projectRoot) void loadDir('');
  }, [loadDir, projectRoot]);

  const handleToggleDir = (relPath: string) => {
    const next = !expanded[relPath];
    setExpanded((prev) => ({ ...prev, [relPath]: next }));
    if (next && !treeMap[relPath]) void loadDir(relPath);
  };

  const handleOpenFile = async (relPath: string) => {
    if (!projectRoot) return;
    setSelectedFile(relPath);
    const lower = relPath.toLowerCase();
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      setHtmlMode('preview');
      setPreviewKey((k) => k + 1);
    }
    setLoadingFile(true);
    try {
      const res = await readProjectFile(projectRoot, relPath);
      setFileContent(res);
    } catch (err) {
      onNotify('读取文件失败：' + (err as Error).message, true);
    } finally {
      setLoadingFile(false);
    }
  };

  const handleCloseFile = () => {
    setSelectedFile(null);
    setFileContent(null);
    setTreeCollapsed(false);
  };

  const handleSystemOpen = async (targetPath: string, mode: 'default' | 'reveal' | 'vscode' | 'terminal') => {
    try {
      const res = await openLocalPath(targetPath, mode);
      if (!res.ok) throw new Error(res.error || '打开失败');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  };

  const deferredFilter = useDeferredValue(fileFilter);
  const visibleRows = useMemo(() => {
    const q = deferredFilter.trim().toLowerCase();
    const out: { entry: FsEntry; depth: number }[] = [];
    const walk = (dirRel: string, depth: number) => {
      const items = treeMap[dirRel] || [];
      for (const item of items) {
        if (q && !item.isDir && !item.name.toLowerCase().includes(q) && !item.relPath.toLowerCase().includes(q)) {
          continue;
        }
        out.push({ entry: item, depth });
        if (item.isDir && expanded[item.relPath]) walk(item.relPath, depth + 1);
      }
    };
    walk('', 0);
    return out;
  }, [deferredFilter, expanded, treeMap]);

  const isHtmlFile =
    (selectedFile && (selectedFile.toLowerCase().endsWith('.html') || selectedFile.toLowerCase().endsWith('.htm'))) ||
    fileContent?.ext === '.html' ||
    fileContent?.ext === '.htm';

  const inlinePreviewUrl = useMemo(() => {
    if (!isHtmlFile || !projectRoot || !selectedFile) return '';
    return buildLocalPreviewUrl(projectRoot, selectedFile);
  }, [isHtmlFile, projectRoot, selectedFile]);

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-card">
      {/* Left Master Column: Collapsible File Tree */}
      {!treeCollapsed && (
        <div className="flex h-full w-[236px] shrink-0 flex-col border-r border-separator-border bg-background-secondary-default/30 lg:w-[260px]">
          <div className="flex items-center gap-1.5 border-b border-separator-border p-2.5">
            <SearchField
              aria-label="筛选项目文件"
              placeholder="筛选文件…"
              size="small"
              shape="pill"
              value={fileFilter}
              onChange={setFileFilter}
              className="min-w-0 flex-1"
            />
            <Button
              variant="ghost"
              size="small"
              iconOnly
              leadingIcon={RiRefreshLine}
              aria-label="刷新文件树"
              title="刷新目录"
              onClick={() => void loadDir('')}
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {!projectRoot ? (
              <div className="px-3 py-10 text-center text-[12px] text-text-secondary">请先选择项目目录</div>
            ) : loadingTree ? (
              <div className="flex flex-col gap-1.5 p-2">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="skeleton-bar h-7 w-full" />
                ))}
              </div>
            ) : visibleRows.length === 0 ? (
              <div className="px-3 py-10 text-center text-[12px] text-text-secondary">没有匹配的文件</div>
            ) : (
              <div className="flex flex-col gap-0.5">
                {visibleRows.map(({ entry, depth }) => {
                  const isSelected = !entry.isDir && selectedFile === entry.relPath;
                  const isHtml = entry.ext === '.html' || entry.ext === '.htm';
                  const isImg = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(entry.ext);
                  const isCode = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cs', '.py', '.json', '.css', '.ps1'].includes(entry.ext);
                  const FileIcon = entry.isDir
                    ? RiFolder3Line
                    : isHtml
                      ? RiGlobalLine
                      : isImg
                        ? RiImageLine
                        : isCode
                          ? RiCodeSSlashLine
                          : RiFile3Line;

                  return (
                    <button
                      key={entry.relPath}
                      type="button"
                      onClick={() => (entry.isDir ? handleToggleDir(entry.relPath) : void handleOpenFile(entry.relPath))}
                      style={{ paddingLeft: `${8 + depth * 13}px` }}
                      className={cx(
                        'group flex h-8 w-full items-center justify-between gap-2 rounded-lg pr-2 text-left text-[12px] transition',
                        isSelected
                          ? 'nav-item-active font-semibold'
                          : 'text-text-secondary hover:bg-background-tertiary-default/70 hover:text-text-primary'
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {entry.isDir ? (
                          expanded[entry.relPath] ? (
                            <RiArrowDownSLine className="size-3.5 shrink-0 opacity-70" />
                          ) : (
                            <RiArrowRightSLine className="size-3.5 shrink-0 opacity-70" />
                          )
                        ) : (
                          <span className="w-3.5 shrink-0" />
                        )}
                        <FileIcon
                          className={cx(
                            'size-3.5 shrink-0',
                            entry.isDir || isSelected
                              ? 'text-text-primary'
                              : isHtml
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-foreground-icon-secondary group-hover:text-text-primary'
                          )}
                        />
                        <span className="truncate font-mono" title={entry.relPath}>
                          {entry.name}
                        </span>
                      </span>
                      {!entry.isDir && (
                        <span className="shrink-0 font-mono text-[10px] tabular-nums opacity-60">
                          {formatBytes(entry.size)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Right Detail Column: In-Place Reader & Live HTML Preview */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {selectedFile ? (
          <>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-separator-border bg-background-secondary-default/40 px-3 py-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="xs"
                  iconOnly
                  leadingIcon={RiSideBarLine}
                  aria-label={treeCollapsed ? '展开文件树' : '折叠文件树'}
                  title={treeCollapsed ? '展开左侧文件树' : '折叠左侧文件树以全宽查看'}
                  onClick={() => setTreeCollapsed((v) => !v)}
                />
                <span className="truncate font-mono text-[12.5px] font-semibold text-text-primary" title={selectedFile}>
                  {selectedFile}
                </span>
                {fileContent?.kind === 'text' && (
                  <span className="hidden shrink-0 font-mono text-[11px] tabular-nums text-text-secondary sm:inline">
                    {fileContent.lineCount} 行 · {formatBytes(fileContent.size)}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {/* In-Place HTML Mode Switcher: Preview | Code | Side-by-Side (No Tab Jump!) */}
                {isHtmlFile && (
                  <>
                    <div className="flex items-center gap-0.5 rounded-lg border border-separator-border bg-background-primary-default/80 p-0.5">
                      {(
                        [
                          { id: 'preview', label: '预览', icon: RiEyeLine },
                          { id: 'code', label: '源码', icon: RiCodeSSlashLine },
                          { id: 'split', label: '对照', icon: RiLayoutColumnLine },
                        ] as const
                      ).map((m) => {
                        const Icon = m.icon;
                        const active = htmlMode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setHtmlMode(m.id)}
                            className={cx(
                              'flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition',
                              active ? 'nav-item-active text-text-primary' : 'text-text-secondary hover:text-text-primary'
                            )}
                          >
                            <Icon className="size-3.5" />
                            <span>{m.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {htmlMode !== 'code' && (
                      <>
                        <div className="hidden items-center gap-0.5 rounded-lg border border-separator-border bg-background-primary-default/80 p-0.5 md:flex">
                          {(
                            [
                              { id: 'desktop', label: '桌面 (100%)', icon: RiComputerLine },
                              { id: 'tablet', label: '平板 (768px)', icon: RiTabletLine },
                              { id: 'mobile', label: '手机 (390px)', icon: RiSmartphoneLine },
                            ] as const
                          ).map((vp) => {
                            const Icon = vp.icon;
                            const active = viewport === vp.id;
                            return (
                              <button
                                key={vp.id}
                                type="button"
                                title={vp.label}
                                aria-label={vp.label}
                                onClick={() => setViewport(vp.id)}
                                className={cx(
                                  'flex size-6 items-center justify-center rounded-md transition',
                                  active ? 'nav-item-active text-text-primary' : 'text-text-secondary hover:text-text-primary'
                                )}
                              >
                                <Icon className="size-3.5" />
                              </button>
                            );
                          })}
                        </div>
                        <Button
                          variant="ghost"
                          size="xs"
                          iconOnly
                          leadingIcon={RiRefreshLine}
                          aria-label="刷新页面"
                          title="刷新当前网页预览"
                          onClick={() => setPreviewKey((k) => k + 1)}
                        />
                      </>
                    )}

                    <Button
                      variant="ghost"
                      size="xs"
                      iconOnly
                      leadingIcon={RiGlobalLine}
                      aria-label="固定到独立预览页"
                      title="固定到独立「预览」标签页"
                      onClick={() => onPreviewHtml(selectedFile)}
                    />
                  </>
                )}

                {fileContent?.fullPath && (
                  <>
                    <Button
                      variant="ghost"
                      size="xs"
                      iconOnly
                      leadingIcon={RiFileCopyLine}
                      aria-label="复制文件路径"
                      title="复制文件路径"
                      onClick={() => onCopyText(fileContent.fullPath, '文件路径')}
                    />
                    <Button
                      variant="ghost"
                      size="xs"
                      iconOnly
                      leadingIcon={RiExternalLinkLine}
                      aria-label="用默认程序打开"
                      title="用系统默认程序打开"
                      onClick={() => void handleSystemOpen(fileContent.fullPath, 'default')}
                    />
                    <Button
                      variant="ghost"
                      size="xs"
                      iconOnly
                      leadingIcon={RiFolderOpenLine}
                      aria-label="在资源管理器中定位"
                      title="在资源管理器中定位"
                      onClick={() => void handleSystemOpen(fileContent.fullPath, 'reveal')}
                    />
                  </>
                )}

                <Button
                  variant="ghost"
                  size="xs"
                  iconOnly
                  leadingIcon={RiCloseLine}
                  aria-label="关闭当前文件"
                  title="关闭当前文件"
                  onClick={handleCloseFile}
                />
              </div>
            </div>

            {/* Content Area: In-Place HTML Preview / Source / Side-by-Side, or Code / Image */}
            {isHtmlFile && htmlMode === 'preview' ? (
              <div
                className={cx(
                  'flex min-h-0 flex-1 items-stretch justify-center overflow-auto bg-background-secondary-default/40',
                  viewport !== 'desktop' && 'p-4'
                )}
              >
                <div
                  className={cx(
                    'h-full overflow-hidden bg-white',
                    viewport === 'desktop'
                      ? 'w-full'
                      : viewport === 'tablet'
                        ? 'w-[768px] max-w-full rounded-2xl border border-separator-border shadow-lg'
                        : 'w-[390px] max-w-full rounded-[28px] border border-separator-border shadow-lg'
                  )}
                >
                  <iframe
                    key={`${previewKey}-${inlinePreviewUrl}`}
                    title={selectedFile}
                    src={inlinePreviewUrl}
                    className={cx('h-full w-full border-0 bg-white', isDragging && 'pointer-events-none')}
                  />
                </div>
              </div>
            ) : isHtmlFile && htmlMode === 'split' ? (
              <div className="flex min-h-0 flex-1 overflow-hidden">
                <div className="min-h-0 min-w-0 flex-1 overflow-auto border-r border-separator-border p-3">
                  {loadingFile ? (
                    <div className="flex h-40 items-center justify-center gap-2 text-[12.5px] text-text-secondary">
                      <Spinner size="sm" />
                      <span>读取源码中…</span>
                    </div>
                  ) : (
                    <pre className="overflow-x-auto rounded-xl border border-separator-border bg-background-secondary-default/40 p-3.5 font-mono text-[11.5px] leading-[1.6] text-text-primary">
                      {fileContent?.content || ''}
                    </pre>
                  )}
                </div>
                <div
                  className={cx(
                    'flex min-h-0 min-w-0 flex-1 items-stretch justify-center overflow-auto bg-background-secondary-default/40',
                    viewport !== 'desktop' && 'p-3'
                  )}
                >
                  <div
                    className={cx(
                      'h-full overflow-hidden bg-white',
                      viewport === 'desktop'
                        ? 'w-full'
                        : viewport === 'tablet'
                          ? 'w-[768px] max-w-full rounded-2xl border border-separator-border shadow-lg'
                          : 'w-[390px] max-w-full rounded-[28px] border border-separator-border shadow-lg'
                    )}
                  >
                    <iframe
                      key={`${previewKey}-${inlinePreviewUrl}`}
                      title={selectedFile}
                      src={inlinePreviewUrl}
                      className={cx('h-full w-full border-0 bg-white', isDragging && 'pointer-events-none')}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto p-4">
                {loadingFile ? (
                  <div className="flex h-48 items-center justify-center gap-2 text-[12.5px] text-text-secondary">
                    <Spinner size="sm" />
                    <span>读取文件中…</span>
                  </div>
                ) : fileContent?.kind === 'image' && fileContent.dataUrl ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3">
                    <img
                      src={fileContent.dataUrl}
                      alt={selectedFile}
                      className="max-h-[70vh] max-w-full rounded-xl border border-separator-border object-contain shadow-sm"
                    />
                    <span className="font-mono text-[11.5px] text-text-secondary">{formatBytes(fileContent.size)}</span>
                  </div>
                ) : fileContent?.kind === 'text' ? (
                  <pre className="overflow-x-auto rounded-xl border border-separator-border bg-background-secondary-default/40 p-4 font-mono text-[12px] leading-[1.65] text-text-primary">
                    {fileContent.content}
                  </pre>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-[13px] text-text-secondary">
                    <span>{fileContent?.message || '暂不支持内置预览此文件类型。'}</span>
                    {fileContent?.fullPath && (
                      <Button
                        variant="secondary"
                        size="small"
                        leadingIcon={RiExternalLinkLine}
                        onClick={() => void handleSystemOpen(fileContent.fullPath, 'default')}
                      >
                        用系统默认程序打开
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-[13px] text-text-secondary">
            <RiFolder3Line className="size-9 opacity-30" />
            <div className="font-medium text-text-primary">选择左侧任意文件即可就地查看与预览</div>
            <p className="max-w-sm text-[12px] leading-relaxed">
              点击 <code className="font-mono">.html</code> 文件直接在此处渲染实时网页，支持{' '}
              <strong className="font-medium text-text-primary">预览 / 源码 / 对照</strong> 瞬切与一键关闭，无需跳离文件树。
            </p>
            {projectRoot && (
              <div className="mt-1 flex items-center gap-2">
                <Button variant="secondary" size="xs" leadingIcon={RiFolderOpenLine} onClick={() => void handleSystemOpen(projectRoot, 'reveal')}>
                  打开文件夹
                </Button>
                <Button variant="secondary" size="xs" leadingIcon={RiTerminalBoxLine} onClick={() => void handleSystemOpen(projectRoot, 'terminal')}>
                  打开终端
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
