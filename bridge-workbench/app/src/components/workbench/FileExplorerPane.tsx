import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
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
  subscribeDesktopFsChanged,
} from '@/api/bridge';
import { Button } from '@/components/base/buttons/button';
import { SearchField } from '@/components/base/search-field/search-field';
import { Spinner } from '@/components/base/spinner/spinner';
import { buildLocalPreviewUrl, type ViewportMode } from '@/components/workbench/PreviewPane';
import { VirtualCodeView } from '@/components/workbench/VirtualCodeView';
import {
  cancelPrefetch,
  dirListCache,
  fileContentCache,
  invalidateProjectCaches,
  normCacheRoot,
  schedulePrefetch,
} from '@/utils/cache';
import { cx } from '@/utils/cx';

type HtmlViewMode = 'preview' | 'code' | 'split';

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface FileExplorerPaneProps {
  projectRoot: string;
  isActiveTab?: boolean;
  autoCollapseTree?: boolean;
  isDragging?: boolean;
  onPreviewHtml: (relPath: string) => void;
  onNotify: (text: string, isErr?: boolean) => void;
  onCopyText: (text: string, label: string) => void;
}

export const FileExplorerPane = memo(function FileExplorerPane({
  projectRoot,
  isActiveTab = true,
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
  const [iframeReady, setIframeReady] = useState(true);

  const lastFileByProjectRef = useRef<Record<string, string | null>>({});
  const selectedFileRef = useRef<string | null>(null);
  selectedFileRef.current = selectedFile;
  const fileContentRef = useRef<FsReadResult | null>(null);
  fileContentRef.current = fileContent;
  const loadTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (autoCollapseTree && selectedFile) {
      setTreeCollapsed(true);
    } else if (!autoCollapseTree) {
      setTreeCollapsed(false);
    }
  }, [autoCollapseTree, selectedFile]);

  const loadDir = useCallback(
    async (relPath = '', force = false, silent = false) => {
      if (!projectRoot) return;
      const cacheKey = `${normCacheRoot(projectRoot)}::${relPath}`;
      if (!force) {
        const hit = dirListCache.get(cacheKey);
        if (hit) {
          setTreeMap((prev) => ({ ...prev, [relPath]: hit }));
          return;
        }
      }
      // Never flash skeleton during silent background refreshes
      if (relPath === '' && !silent) setLoadingTree(true);
      try {
        const res = await listProjectFiles(projectRoot, relPath);
        if (res.ok) {
          dirListCache.set(cacheKey, res.entries);
          setTreeMap((prev) => ({ ...prev, [relPath]: res.entries }));
        }
      } catch (err) {
        if (!silent) onNotify('读取目录失败：' + (err as Error).message, true);
      } finally {
        if (relPath === '' && !silent) setLoadingTree(false);
      }
    },
    [onNotify, projectRoot]
  );

  const handleOpenFile = useCallback(
    async (relPath: string, force = false, silent = false) => {
      if (!projectRoot) return;
      const rootKey = normCacheRoot(projectRoot);
      const cacheKey = `${rootKey}::${relPath}`;
      const isSwitchingFile = selectedFileRef.current !== relPath;
      lastFileByProjectRef.current[rootKey] = relPath;
      if (isSwitchingFile) setSelectedFile(relPath);

      const lower = relPath.toLowerCase();
      if (!silent && isSwitchingFile && (lower.endsWith('.html') || lower.endsWith('.htm'))) {
        setHtmlMode('preview');
        setIframeReady(false);
      }

      if (!force) {
        const cached = fileContentCache.get(cacheKey);
        if (cached) {
          if (loadTimerRef.current) {
            window.clearTimeout(loadTimerRef.current);
            loadTimerRef.current = null;
          }
          setFileContent(cached);
          setLoadingFile(false);
          return;
        }
      }

      // Zero-flash stale-while-revalidate: keep prior content visible and only show spinner if fetch > 160ms on empty pane
      if (loadTimerRef.current) {
        window.clearTimeout(loadTimerRef.current);
        loadTimerRef.current = null;
      }
      if (!silent && !fileContentRef.current) {
        loadTimerRef.current = window.setTimeout(() => {
          if (selectedFileRef.current === relPath) setLoadingFile(true);
        }, 160);
      }

      try {
        const res = await readProjectFile(projectRoot, relPath);
        fileContentCache.set(cacheKey, res);
        if (selectedFileRef.current === relPath) {
          setFileContent((prev) => {
            // Avoid redundant image/text re-renders when content has not changed on silent fs-changed events
            if (silent && prev && prev.kind === res.kind && prev.modifiedAt === res.modifiedAt && prev.size === res.size) {
              return prev;
            }
            return res;
          });
        }
      } catch (err) {
        if (!silent) onNotify('读取文件失败：' + (err as Error).message, true);
      } finally {
        if (loadTimerRef.current) {
          window.clearTimeout(loadTimerRef.current);
          loadTimerRef.current = null;
        }
        if (selectedFileRef.current === relPath) setLoadingFile(false);
      }
    },
    [onNotify, projectRoot]
  );

  // Restore project root tree & last opened file with 0ms cache hit
  useEffect(() => {
    setFileFilter('');
    setTreeCollapsed(false);
    if (!projectRoot) {
      setTreeMap({});
      setExpanded({});
      setSelectedFile(null);
      setFileContent(null);
      return;
    }
    const rootKey = normCacheRoot(projectRoot);
    const cachedRoot = dirListCache.get(`${rootKey}::`);
    setTreeMap(cachedRoot ? { '': cachedRoot } : {});
    setExpanded({});
    if (!cachedRoot) void loadDir('', false, false);

    const prevFile = lastFileByProjectRef.current[rootKey] ?? null;
    if (prevFile) {
      void handleOpenFile(prevFile);
    } else {
      setSelectedFile(null);
      setFileContent(null);
    }
  }, [handleOpenFile, loadDir, projectRoot]);

  // Silent FileSystemWatcher sync: refresh directory & text files without flashing images or remounting iframes
  useEffect(() => {
    if (!projectRoot) return;
    const rootKey = normCacheRoot(projectRoot);
    return subscribeDesktopFsChanged((changedRoot) => {
      if (normCacheRoot(changedRoot) !== rootKey || document.hidden) return;
      invalidateProjectCaches(projectRoot);
      void loadDir('', true, true);
      const cur = selectedFileRef.current;
      if (cur && !/\.(html?|htm)$/i.test(cur)) {
        void handleOpenFile(cur, true, true);
      }
    });
  }, [handleOpenFile, loadDir, projectRoot]);

  const handleToggleDir = (relPath: string) => {
    const next = !expanded[relPath];
    setExpanded((prev) => ({ ...prev, [relPath]: next }));
    if (next && !treeMap[relPath]) void loadDir(relPath, false, true);
  };

  const handleCloseFile = useCallback(() => {
    if (projectRoot) lastFileByProjectRef.current[normCacheRoot(projectRoot)] = null;
    setSelectedFile(null);
    setFileContent(null);
    setTreeCollapsed(false);
  }, [projectRoot]);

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

  useEffect(() => {
    if (!isActiveTab) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement | null)?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'Escape' && selectedFile) {
        e.preventDefault();
        handleCloseFile();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const filesOnly = visibleRows.filter((r) => !r.entry.isDir);
        if (filesOnly.length === 0) return;
        e.preventDefault();
        const curIdx = selectedFile ? filesOnly.findIndex((r) => r.entry.relPath === selectedFile) : -1;
        const nextIdx =
          e.key === 'ArrowDown'
            ? curIdx < 0
              ? 0
              : Math.min(filesOnly.length - 1, curIdx + 1)
            : curIdx <= 0
              ? 0
              : curIdx - 1;
        const target = filesOnly[nextIdx];
        if (target && target.entry.relPath !== selectedFile) {
          void handleOpenFile(target.entry.relPath);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCloseFile, handleOpenFile, isActiveTab, selectedFile, visibleRows]);

  const isHtmlFile =
    (selectedFile && (selectedFile.toLowerCase().endsWith('.html') || selectedFile.toLowerCase().endsWith('.htm'))) ||
    fileContent?.ext === '.html' ||
    fileContent?.ext === '.htm';

  const inlinePreviewUrl = useMemo(() => {
    if (!isHtmlFile || !projectRoot || !selectedFile) return '';
    return buildLocalPreviewUrl(projectRoot, selectedFile);
  }, [isHtmlFile, projectRoot, selectedFile]);

  // Safety fallback so iframe never stays invisible if onLoad does not fire
  useEffect(() => {
    if (!inlinePreviewUrl) return;
    const t = window.setTimeout(() => setIframeReady(true), 450);
    return () => window.clearTimeout(t);
  }, [inlinePreviewUrl, previewKey]);

  const rootKey = normCacheRoot(projectRoot);

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-card">
      {/* Left Master Column: Smooth GPU-Transition Collapsible File Tree */}
      <div
        className={cx(
          'flex h-full shrink-0 flex-col overflow-hidden bg-background-secondary-default/30 transition-[width,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
          treeCollapsed
            ? 'pointer-events-none w-0 border-r-0 opacity-0'
            : 'w-[236px] border-r border-separator-border opacity-100 lg:w-[260px]'
        )}
      >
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
            onClick={() => {
              invalidateProjectCaches(projectRoot);
              void loadDir('', true, true);
            }}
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
                const prefetchKey = `${rootKey}::${entry.relPath}`;

                return (
                  <button
                    key={entry.relPath}
                    type="button"
                    onMouseEnter={() => {
                      if (!projectRoot) return;
                      if (entry.isDir) {
                        if (!dirListCache.get(prefetchKey)) {
                          schedulePrefetch(`dir:${prefetchKey}`, async () => {
                            const res = await listProjectFiles(projectRoot, entry.relPath);
                            if (res.ok) dirListCache.set(prefetchKey, res.entries);
                          });
                        }
                      } else if (!fileContentCache.get(prefetchKey)) {
                        schedulePrefetch(`file:${prefetchKey}`, async () => {
                          const res = await readProjectFile(projectRoot, entry.relPath);
                          fileContentCache.set(prefetchKey, res);
                        });
                      }
                    }}
                    onMouseLeave={() => {
                      cancelPrefetch(`${entry.isDir ? 'dir' : 'file'}:${prefetchKey}`);
                    }}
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

      {/* Right Detail Column: Zero-Flash In-Place Reader, Virtualized Code & Live HTML Preview */}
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
                          onClick={() => {
                            setIframeReady(false);
                            setPreviewKey((k) => k + 1);
                          }}
                        />
                      </>
                    )}

                    <Button
                      variant="ghost"
                      size="xs"
                      iconOnly
                      leadingIcon={RiGlobalLine}
                      aria-label="在右侧分屏中打开预览"
                      title="在右侧分屏中打开预览"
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
                  title="关闭当前文件 (Esc)"
                  onClick={handleCloseFile}
                />
              </div>
            </div>

            {isHtmlFile && htmlMode === 'preview' ? (
              <div
                className={cx(
                  'flex min-h-0 flex-1 items-stretch justify-center overflow-auto bg-background-secondary-default/40',
                  viewport !== 'desktop' && 'p-4'
                )}
              >
                <div
                  className={cx(
                    'h-full overflow-hidden bg-background-primary-default',
                    viewport === 'desktop'
                      ? 'w-full'
                      : viewport === 'tablet'
                        ? 'w-[768px] max-w-full rounded-2xl border border-separator-border shadow-lg'
                        : 'w-[390px] max-w-full rounded-[28px] border border-separator-border shadow-lg'
                  )}
                >
                  <iframe
                    key={previewKey}
                    title={selectedFile}
                    src={inlinePreviewUrl}
                    onLoad={() => setIframeReady(true)}
                    className={cx(
                      'h-full w-full border-0 bg-transparent transition-opacity duration-150',
                      iframeReady ? 'opacity-100' : 'opacity-0',
                      isDragging && 'pointer-events-none'
                    )}
                  />
                </div>
              </div>
            ) : isHtmlFile && htmlMode === 'split' ? (
              <div className="flex min-h-0 flex-1 overflow-hidden">
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-r border-separator-border p-3">
                  {loadingFile && !fileContent ? (
                    <div className="flex h-40 items-center justify-center gap-2 text-[12.5px] text-text-secondary">
                      <Spinner size="sm" />
                      <span>读取源码中…</span>
                    </div>
                  ) : (
                    <VirtualCodeView content={fileContent?.content || ''} compact />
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
                      'h-full overflow-hidden bg-background-primary-default',
                      viewport === 'desktop'
                        ? 'w-full'
                        : viewport === 'tablet'
                          ? 'w-[768px] max-w-full rounded-2xl border border-separator-border shadow-lg'
                          : 'w-[390px] max-w-full rounded-[28px] border border-separator-border shadow-lg'
                    )}
                  >
                    <iframe
                      key={previewKey}
                      title={selectedFile}
                      src={inlinePreviewUrl}
                      onLoad={() => setIframeReady(true)}
                      className={cx(
                        'h-full w-full border-0 bg-transparent transition-opacity duration-150',
                        iframeReady ? 'opacity-100' : 'opacity-0',
                        isDragging && 'pointer-events-none'
                      )}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3.5">
                {loadingFile && !fileContent ? (
                  <div className="flex h-48 items-center justify-center gap-2 text-[12.5px] text-text-secondary">
                    <Spinner size="sm" />
                    <span>读取文件中…</span>
                  </div>
                ) : fileContent?.kind === 'image' && fileContent.dataUrl ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3 overflow-auto">
                    <img
                      src={fileContent.dataUrl}
                      alt={selectedFile}
                      decoding="sync"
                      className="max-h-[70vh] max-w-full rounded-xl border border-separator-border object-contain shadow-sm"
                    />
                    <span className="font-mono text-[11.5px] text-text-secondary">{formatBytes(fileContent.size)}</span>
                  </div>
                ) : fileContent?.kind === 'text' ? (
                  <VirtualCodeView content={fileContent.content || ''} />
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
              <strong className="font-medium text-text-primary">预览 / 源码 / 对照</strong> 瞬切、<code className="font-mono">↑/↓</code> 键盘翻阅与{' '}
              <code className="font-mono">Esc</code> 一键关闭。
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
