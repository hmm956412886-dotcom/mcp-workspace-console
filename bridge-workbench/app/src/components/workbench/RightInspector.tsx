import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  RiArrowDownSLine,
  RiArrowLeftLine,
  RiArrowRightDoubleLine,
  RiArrowRightSLine,
  RiCheckLine,
  RiCodeSSlashLine,
  RiContractLeftRightLine,
  RiExpandLeftRightLine,
  RiExternalLinkLine,
  RiFile3Line,
  RiFileCopyLine,
  RiFolder3Line,
  RiFolderOpenLine,
  RiGlobalLine,
  RiImageLine,
  RiRefreshLine,
  RiSparkling2Line,
  RiTerminalBoxLine,
} from '@remixicon/react';

import {
  type AuditEntry,
  type FsEntry,
  type FsReadResult,
  listProjectFiles,
  openExternalUrl,
  openLocalPath,
  readProjectFile,
} from '@/api/bridge';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { InputBase } from '@/components/base/input/input';
import { SearchField } from '@/components/base/search-field/search-field';
import { Spinner } from '@/components/base/spinner/spinner';
import { cx } from '@/utils/cx';

export type InspectorTab = 'files' | 'preview' | 'terminal';

const PREVIEW_PRESETS = ['http://127.0.0.1:5173', 'http://127.0.0.1:3000', 'http://127.0.0.1:8000'];

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function encodeBase64UrlUtf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function buildLocalPreviewUrl(projectRoot: string, relPath: string): string {
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const encodedRel = cleanRel
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://omni-workbench.local/desktop/preview/${encodeBase64UrlUtf8(projectRoot)}/${encodedRel}`;
}

export interface RightInspectorProps {
  projectRoot: string;
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onCollapse: () => void;
  auditEntries: AuditEntry[];
  previewHtmlDoc: { title: string; url: string } | null;
  onSetPreviewHtmlDoc: (doc: { title: string; url: string } | null) => void;
  onNotify: (text: string, isErr?: boolean) => void;
  onCopyText: (text: string, label: string) => void;
}

export const RightInspector = memo(function RightInspector({
  projectRoot,
  activeTab,
  onTabChange,
  onCollapse,
  auditEntries,
  previewHtmlDoc,
  onSetPreviewHtmlDoc,
  onNotify,
  onCopyText,
}: RightInspectorProps) {
  // Adaptive width + drag-to-resize state
  const [compactWidth, setCompactWidth] = useState<number>(() => {
    const saved = Number(window.localStorage.getItem('lb.inspector.compactWidth') || 0);
    return saved >= 300 && saved <= 560 ? saved : 380;
  });
  const [previewWidth, setPreviewWidth] = useState<number>(() => {
    const saved = Number(window.localStorage.getItem('lb.inspector.previewWidth') || 0);
    return saved >= 480 && saved <= 1200 ? saved : Math.max(660, Math.round(window.innerWidth * 0.52));
  });
  const [isWideMode, setIsWideMode] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; w: number } | null>(null);

  const clampWidth = useCallback((desired: number) => {
    const avail = Math.max(640, window.innerWidth - 244);
    const maxW = Math.max(420, avail - 260);
    return Math.round(Math.min(maxW, Math.max(300, desired)));
  }, []);

  const currentWidth = useMemo(() => {
    if (isWideMode) {
      const avail = Math.max(640, window.innerWidth - 244);
      return clampWidth(Math.round(avail * 0.72));
    }
    return clampWidth(activeTab === 'preview' ? previewWidth : compactWidth);
  }, [activeTab, clampWidth, compactWidth, isWideMode, previewWidth]);

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: MouseEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      const next = clampWidth(start.w + (start.x - e.clientX));
      setIsWideMode(false);
      if (activeTab === 'preview') {
        setPreviewWidth(next);
      } else {
        setCompactWidth(next);
      }
    };
    const onUp = () => {
      setIsDragging(false);
      dragStartRef.current = null;
      window.localStorage.setItem('lb.inspector.compactWidth', String(compactWidth));
      window.localStorage.setItem('lb.inspector.previewWidth', String(previewWidth));
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [activeTab, clampWidth, compactWidth, isDragging, previewWidth]);
  // File tree state
  const [treeMap, setTreeMap] = useState<Record<string, FsEntry[]>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [loadingTree, setLoadingTree] = useState(false);
  const [fileFilter, setFileFilter] = useState('');
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<FsReadResult | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);

  // Built-in preview state
  const [previewUrlInput, setPreviewUrlInput] = useState('http://127.0.0.1:5173');
  const [activePreviewUrl, setActivePreviewUrl] = useState('');
  const [previewKey, setPreviewKey] = useState(0);
  const [copiedErrIdx, setCopiedErrIdx] = useState<number | null>(null);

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
    onSetPreviewHtmlDoc(null);
    if (projectRoot) {
      void loadDir('');
    }
  }, [loadDir, onSetPreviewHtmlDoc, projectRoot]);

  const handleToggleDir = (relPath: string) => {
    const next = !expanded[relPath];
    setExpanded((prev) => ({ ...prev, [relPath]: next }));
    if (next && !treeMap[relPath]) {
      void loadDir(relPath);
    }
  };

  const handleOpenFilePreview = async (relPath: string) => {
    if (!projectRoot) return;
    setSelectedFile(relPath);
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

  const handleSystemOpen = async (
    targetPath: string,
    mode: 'default' | 'reveal' | 'vscode' | 'terminal'
  ) => {
    try {
      const res = await openLocalPath(targetPath, mode);
      if (!res.ok) throw new Error(res.error || '打开失败');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  };

  const deferredFileFilter = useDeferredValue(fileFilter);

  // Flatten visible tree rows for crisp rendering
  const visibleRows = useMemo(() => {
    const q = deferredFileFilter.trim().toLowerCase();
    const out: { entry: FsEntry; depth: number }[] = [];
    const walk = (dirRel: string, depth: number) => {
      const items = treeMap[dirRel] || [];
      for (const item of items) {
        if (q && !item.isDir && !item.name.toLowerCase().includes(q) && !item.relPath.toLowerCase().includes(q)) {
          continue;
        }
        out.push({ entry: item, depth });
        if (item.isDir && expanded[item.relPath]) {
          walk(item.relPath, depth + 1);
        }
      }
    };
    walk('', 0);
    return out;
  }, [deferredFileFilter, expanded, treeMap]);

  // Terminal / Command-focused entries
  const commandEntries = useMemo(
    () => auditEntries.filter((e) => !String(e.tool || '').startsWith('console.')),
    [auditEntries]
  );

  const isHtmlFile = fileContent?.ext === '.html' || fileContent?.ext === '.htm';

  return (
    <aside
      style={{ width: `${currentWidth}px` }}
      className={cx(
        'relative flex h-full min-h-0 shrink-0 flex-col border-l border-separator-border bg-background-primary-default/80',
        !isDragging && 'transition-[width] duration-200 ease-out'
      )}
    >
      {/* Interactive Drag-to-Resize Splitter */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="拖拽调整右侧面板宽度"
        title="拖拽调整宽度 · 双击还原默认"
        onMouseDown={(e) => {
          e.preventDefault();
          dragStartRef.current = { x: e.clientX, w: currentWidth };
          setIsDragging(true);
        }}
        onDoubleClick={() => {
          setIsWideMode(false);
          if (activeTab === 'preview') {
            setPreviewWidth(Math.max(660, Math.round(window.innerWidth * 0.52)));
          } else {
            setCompactWidth(380);
          }
        }}
        className={cx(
          'group absolute inset-y-0 -left-[3px] z-30 w-[6px] cursor-col-resize select-none',
          isDragging && 'bg-text-primary/20'
        )}
      >
        <div
          className={cx(
            'mx-auto h-full w-[2px] transition-colors',
            isDragging ? 'bg-text-primary/50' : 'bg-transparent group-hover:bg-text-primary/25'
          )}
        />
      </div>

      {/* Inspector Header Tabs */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-separator-border px-3">
        <div className="flex items-center gap-1 rounded-xl bg-background-secondary-default p-0.5">
          {(
            [
              { id: 'files', label: '文件', icon: RiFolder3Line },
              { id: 'preview', label: '预览', icon: RiGlobalLine },
              { id: 'terminal', label: '终端流', icon: RiTerminalBoxLine },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onTabChange(t.id)}
                className={cx(
                  'flex items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-[12px] font-medium transition-all',
                  active
                    ? 'bg-background-primary-default text-text-primary shadow-xs'
                    : 'text-text-secondary hover:text-text-primary'
                )}
              >
                <Icon className="size-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-0.5">
          {activeTab === 'files' && (
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiRefreshLine}
              aria-label="刷新文件树"
              title="刷新项目文件"
              onClick={() => void loadDir('')}
            />
          )}
          <Button
            variant={isWideMode ? 'secondary' : 'ghost'}
            size="xs"
            iconOnly
            leadingIcon={isWideMode ? RiContractLeftRightLine : RiExpandLeftRightLine}
            aria-label={isWideMode ? '还原面板宽度' : '宽屏展开面板'}
            title={isWideMode ? '还原默认宽度' : '宽屏展开（适合完整预览网页）'}
            onClick={() => setIsWideMode((v) => !v)}
          />
          <Button
            variant="ghost"
            size="xs"
            iconOnly
            leadingIcon={RiTerminalBoxLine}
            aria-label="在此项目打开终端"
            title="在当前项目目录打开系统终端"
            disabled={!projectRoot}
            onClick={() => void handleSystemOpen(projectRoot, 'terminal')}
          />
          <Button
            variant="ghost"
            size="xs"
            iconOnly
            leadingIcon={RiFolderOpenLine}
            aria-label="在资源管理器打开项目"
            title="在资源管理器中打开项目"
            disabled={!projectRoot}
            onClick={() => void handleSystemOpen(projectRoot, 'reveal')}
          />
          <Button
            variant="ghost"
            size="xs"
            iconOnly
            leadingIcon={RiArrowRightDoubleLine}
            aria-label="收起右侧面板"
            title="收起到右侧窄栏 (Ctrl+B)"
            onClick={onCollapse}
          />
        </div>
      </div>

      {/* ================================================================
          TAB 1: PROJECT FILES EXPLORER + INLINE VIEWER
          ================================================================ */}
      {activeTab === 'files' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {selectedFile ? (
            /* Inline File Viewer */
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center justify-between gap-2 border-b border-separator-border bg-background-secondary-default/40 px-3 py-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    setFileContent(null);
                  }}
                  className="flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 text-[12px] font-medium text-text-secondary transition hover:bg-background-tertiary-default hover:text-text-primary"
                >
                  <RiArrowLeftLine className="size-3.5 shrink-0" />
                  <span className="truncate font-mono text-text-primary" title={selectedFile}>
                    {selectedFile}
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  {isHtmlFile && selectedFile && (
                    <Button
                      variant="primary"
                      size="xs"
                      leadingIcon={RiGlobalLine}
                      onClick={() => {
                        onSetPreviewHtmlDoc({
                          title: selectedFile,
                          url: buildLocalPreviewUrl(projectRoot, selectedFile),
                        });
                        onTabChange('preview');
                      }}
                    >
                      内置预览
                    </Button>
                  )}
                  {fileContent?.fullPath && (
                    <>
                      <Button
                        variant="ghost"
                        size="xs"
                        iconOnly
                        leadingIcon={RiExternalLinkLine}
                        aria-label="用默认程序打开"
                        title="用默认程序打开"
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
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-auto p-3">
                {loadingFile ? (
                  <div className="flex h-40 items-center justify-center gap-2 text-[12.5px] text-text-secondary">
                    <Spinner size="sm" />
                    <span>读取中…</span>
                  </div>
                ) : fileContent?.kind === 'image' && fileContent.dataUrl ? (
                  <div className="flex flex-col items-center gap-3">
                    <img
                      src={fileContent.dataUrl}
                      alt={selectedFile}
                      className="max-h-[420px] max-w-full rounded-xl border border-separator-border object-contain shadow-xs"
                    />
                    <span className="font-mono text-[11.5px] text-text-secondary">
                      {formatBytes(fileContent.size)}
                    </span>
                  </div>
                ) : fileContent?.kind === 'text' ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between text-[11px] text-text-secondary">
                      <span className="font-mono tabular-nums">
                        {fileContent.lineCount} 行 · {formatBytes(fileContent.size)}
                      </span>
                      <Button
                        variant="ghost"
                        size="xs"
                        leadingIcon={RiFileCopyLine}
                        onClick={() => onCopyText(fileContent.fullPath, '文件路径')}
                      >
                        复制路径
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-xl border border-separator-border bg-background-secondary-default/50 p-3 font-mono text-[11.5px] leading-relaxed text-text-primary">
                      {fileContent.content}
                    </pre>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-separator-border px-4 py-10 text-center text-[12.5px] text-text-secondary">
                    <span>{fileContent?.message || '暂不支持内置预览此文件。'}</span>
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
            </div>
          ) : (
            /* Expandable Project File Tree */
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="border-b border-separator-border px-3 py-2">
                <SearchField
                  aria-label="筛选项目文件"
                  placeholder="筛选当前目录文件…"
                  size="small"
                  shape="pill"
                  value={fileFilter}
                  onChange={setFileFilter}
                  className="w-full"
                />
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {!projectRoot ? (
                  <div className="px-4 py-10 text-center text-[12.5px] text-text-secondary">
                    请先在左侧选择或添加一个项目目录。
                  </div>
                ) : loadingTree ? (
                  <div className="flex flex-col gap-2 p-2">
                    {[0, 1, 2, 3, 4].map((i) => (
                      <div key={i} className="skeleton-bar h-7 w-full" />
                    ))}
                  </div>
                ) : visibleRows.length === 0 ? (
                  <div className="px-4 py-10 text-center text-[12.5px] text-text-secondary">
                    当前目录没有匹配的文件。
                  </div>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    {visibleRows.map(({ entry, depth }) => {
                      const isImg = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(
                        entry.ext
                      );
                      const isCode = [
                        '.ts',
                        '.tsx',
                        '.js',
                        '.jsx',
                        '.mjs',
                        '.cs',
                        '.py',
                        '.json',
                        '.css',
                        '.html',
                        '.ps1',
                      ].includes(entry.ext);
                      const FileIcon = entry.isDir
                        ? RiFolder3Line
                        : isImg
                          ? RiImageLine
                          : isCode
                            ? RiCodeSSlashLine
                            : RiFile3Line;

                      return (
                        <button
                          key={entry.relPath}
                          type="button"
                          onClick={() =>
                            entry.isDir
                              ? handleToggleDir(entry.relPath)
                              : void handleOpenFilePreview(entry.relPath)
                          }
                          style={{ paddingLeft: `${8 + depth * 14}px` }}
                          className="group flex h-8 w-full items-center justify-between gap-2 rounded-lg pr-2 text-left text-[12.5px] text-text-primary transition hover:bg-background-secondary-default"
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            {entry.isDir ? (
                              expanded[entry.relPath] ? (
                                <RiArrowDownSLine className="size-3.5 shrink-0 text-text-secondary" />
                              ) : (
                                <RiArrowRightSLine className="size-3.5 shrink-0 text-text-secondary" />
                              )
                            ) : (
                              <span className="w-3.5 shrink-0" />
                            )}
                            <FileIcon
                              className={cx(
                                'size-4 shrink-0',
                                entry.isDir
                                  ? 'text-text-primary'
                                  : 'text-foreground-icon-secondary group-hover:text-text-primary'
                              )}
                            />
                            <span className="truncate font-mono text-[12px]" title={entry.relPath}>
                              {entry.name}
                            </span>
                          </span>
                          {!entry.isDir && (
                            <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-text-secondary/70">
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
        </div>
      )}

      {/* ================================================================
          TAB 2: BUILT-IN WEB / HTML PREVIEW
          ================================================================ */}
      {activeTab === 'preview' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-col gap-2 border-b border-separator-border bg-background-secondary-default/40 p-2.5">
            <div className="flex items-center gap-1.5">
              <InputBase
                value={previewUrlInput}
                onChange={(e) => setPreviewUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    onSetPreviewHtmlDoc(null);
                    setActivePreviewUrl(previewUrlInput.trim());
                    setPreviewKey((k) => k + 1);
                  }
                }}
                placeholder="http://127.0.0.1:5173"
                className="min-w-0 flex-1 font-mono text-[12px]"
              />
              <Button
                variant="primary"
                size="xs"
                onClick={() => {
                  onSetPreviewHtmlDoc(null);
                  setActivePreviewUrl(previewUrlInput.trim());
                  setPreviewKey((k) => k + 1);
                }}
              >
                打开
              </Button>
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                leadingIcon={RiRefreshLine}
                aria-label="刷新预览"
                onClick={() => setPreviewKey((k) => k + 1)}
              />
              {activePreviewUrl && (
                <Button
                  variant="ghost"
                  size="xs"
                  iconOnly
                  leadingIcon={RiExternalLinkLine}
                  aria-label="在外部浏览器打开"
                  title="在系统浏览器中打开"
                  onClick={() => void openExternalUrl(activePreviewUrl)}
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {PREVIEW_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    onSetPreviewHtmlDoc(null);
                    setPreviewUrlInput(preset);
                    setActivePreviewUrl(preset);
                    setPreviewKey((k) => k + 1);
                  }}
                  className="rounded-md border border-separator-border bg-background-primary-default px-2 py-0.5 font-mono text-[10.5px] text-text-secondary transition hover:border-text-primary hover:text-text-primary"
                >
                  {preset.replace('http://127.0.0.1:', ':')}
                </button>
              ))}
              {previewHtmlDoc && (
                <span className="ml-auto truncate font-mono text-[11px] text-text-secondary">
                  本地预览：{previewHtmlDoc.title}
                </span>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 bg-background-secondary-default/30">
            {previewHtmlDoc ? (
              <iframe
                key={`doc-${previewKey}-${previewHtmlDoc.url}`}
                title={previewHtmlDoc.title}
                src={previewHtmlDoc.url}
                className={cx('h-full w-full border-0 bg-white', isDragging && 'pointer-events-none')}
              />
            ) : activePreviewUrl ? (
              <iframe
                key={`url-${previewKey}-${activePreviewUrl}`}
                title="本地服务预览"
                src={activePreviewUrl}
                className={cx('h-full w-full border-0 bg-white', isDragging && 'pointer-events-none')}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-[12.5px] text-text-secondary">
                <RiGlobalLine className="size-8 opacity-40" />
                <div className="font-medium text-text-primary">内置本地预览器</div>
                <p className="max-w-[260px] leading-relaxed">
                  输入本地开发服务地址（如 <code className="font-mono">:5173</code> /{' '}
                  <code className="font-mono">:3000</code>），或在「文件」面板点击任意{' '}
                  <code className="font-mono">.html</code> 文件直接在此验收。
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================
          TAB 3: COMMAND & EXECUTION STREAM (TERMINAL FEED)
          ================================================================ */}
      {activeTab === 'terminal' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-separator-border bg-background-secondary-default/40 px-3 py-2">
            <span className="text-[12px] font-medium text-text-secondary">
              最近 AI 执行记录 ({commandEntries.length})
            </span>
            <Button
              variant="secondary"
              size="xs"
              leadingIcon={RiTerminalBoxLine}
              disabled={!projectRoot}
              onClick={() => void handleSystemOpen(projectRoot, 'terminal')}
            >
              打开终端
            </Button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {commandEntries.length === 0 ? (
              <div className="flex h-48 flex-col items-center justify-center gap-1.5 text-center text-[12.5px] text-text-secondary">
                <RiTerminalBoxLine className="size-7 opacity-40" />
                <span>暂无 AI 工具与命令执行记录</span>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {commandEntries.map((entry, idx) => (
                  <div
                    key={`${entry.at}-${entry.tool}-${idx}`}
                    className={cx(
                      'rounded-xl border p-2.5 text-[12px]',
                      entry.ok
                        ? 'border-separator-border bg-background-secondary-default/40'
                        : 'border-status-rose-background bg-notification-error-background/40'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono font-medium text-text-primary">
                        {entry.tool}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-[10.5px] tabular-nums text-text-secondary">
                          {entry.durationMs}ms
                        </span>
                        <Chip color={entry.ok ? 'lime' : 'rose'} variant="subtle">
                          {entry.ok ? '成功' : '异常'}
                        </Chip>
                      </div>
                    </div>
                    {(entry.reason || entry.summary) && (
                      <div className="mt-1.5 break-all font-mono text-[11px] leading-relaxed text-text-secondary">
                        {entry.reason || entry.summary}
                      </div>
                    )}
                    <div className="mt-1.5 flex items-center justify-between">
                      <span className="font-mono text-[10.5px] text-text-secondary/70">
                        {new Date(entry.at).toLocaleTimeString()}
                      </span>
                      {!entry.ok && (
                        <Button
                          variant="ghost"
                          size="xs"
                          leadingIcon={copiedErrIdx === idx ? RiCheckLine : RiSparkling2Line}
                          onClick={() => {
                            const prompt = `刚才调用 \`${entry.tool}\` 出现异常（耗时 ${entry.durationMs}ms）：\n\`\`\`\n${entry.reason || entry.summary || entry.outcome}\n\`\`\`\n请帮我排查并修复。`;
                            onCopyText(prompt, '报错上下文');
                            setCopiedErrIdx(idx);
                            window.setTimeout(() => setCopiedErrIdx(null), 1600);
                          }}
                        >
                          {copiedErrIdx === idx ? '已复制' : '复制报错给 AI'}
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
    </aside>
  );
});
