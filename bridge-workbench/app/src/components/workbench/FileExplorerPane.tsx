import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  RiArrowDownSLine,
  RiArrowRightSLine,
  RiCodeSSlashLine,
  RiExternalLinkLine,
  RiFile3Line,
  RiFileCopyLine,
  RiFolder3Line,
  RiFolderOpenLine,
  RiGlobalLine,
  RiImageLine,
  RiRefreshLine,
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
import { cx } from '@/utils/cx';

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface FileExplorerPaneProps {
  projectRoot: string;
  onPreviewHtml: (relPath: string) => void;
  onNotify: (text: string, isErr?: boolean) => void;
  onCopyText: (text: string, label: string) => void;
}

export const FileExplorerPane = memo(function FileExplorerPane({
  projectRoot,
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

  const isHtmlFile = fileContent?.ext === '.html' || fileContent?.ext === '.htm';

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-card">
      {/* Left Master Column: File Tree */}
      <div className="flex h-full w-[250px] shrink-0 flex-col border-r border-separator-border bg-background-secondary-default/30 lg:w-[272px]">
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
                const isImg = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(entry.ext);
                const isCode = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cs', '.py', '.json', '.css', '.html', '.ps1'].includes(entry.ext);
                const FileIcon = entry.isDir ? RiFolder3Line : isImg ? RiImageLine : isCode ? RiCodeSSlashLine : RiFile3Line;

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
                          entry.isDir || isSelected ? 'text-text-primary' : 'text-foreground-icon-secondary group-hover:text-text-primary'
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

      {/* Right Detail Column: Spacious File Viewer */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {selectedFile ? (
          <>
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-separator-border bg-background-secondary-default/40 px-4 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-[12.5px] font-semibold text-text-primary" title={selectedFile}>
                  {selectedFile}
                </span>
                {fileContent?.kind === 'text' && (
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-text-secondary">
                    {fileContent.lineCount} 行 · {formatBytes(fileContent.size)}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {isHtmlFile && (
                  <Button variant="primary" size="xs" leadingIcon={RiGlobalLine} onClick={() => onPreviewHtml(selectedFile)}>
                    内置预览
                  </Button>
                )}
                {fileContent?.fullPath && (
                  <>
                    <Button
                      variant="ghost"
                      size="xs"
                      leadingIcon={RiFileCopyLine}
                      onClick={() => onCopyText(fileContent.fullPath, '文件路径')}
                    >
                      复制路径
                    </Button>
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
              </div>
            </div>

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
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-[13px] text-text-secondary">
            <RiFolder3Line className="size-9 opacity-30" />
            <div className="font-medium text-text-primary">选择左侧任意文件即可高速预览</div>
            <p className="max-w-xs text-[12px] leading-relaxed">
              支持代码、Markdown、图片直接查看；点击 <code className="font-mono">.html</code> 文件可一键进入全宽内置浏览器实时验收。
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
