import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  RiArrowGoBackLine,
  RiCheckLine,
  RiExternalLinkLine,
  RiFileCopyLine,
  RiFolderOpenLine,
  RiGlobalLine,
  RiSparkling2Line,
} from '@remixicon/react';

import { Button } from '@/components/base/buttons/button';
import { Spinner } from '@/components/base/spinner/spinner';
import { cx } from '@/utils/cx';

const DIFF_ROW_HEIGHT = 20;
const DIFF_OVERSCAN = 20;
const DIFF_VIRTUAL_THRESHOLD = 260;

interface ParsedLine {
  kind: 'hunk' | 'add' | 'del' | 'ctx' | 'meta';
  oldNo: string;
  newNo: string;
  text: string;
}

function parseUnifiedDiff(raw: string): ParsedLine[] {
  if (!raw.trim()) return [];
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const out: ParsedLine[] = [];
  let oldNum = 0;
  let newNum = 0;

  for (const line of lines) {
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file mode') ||
      line.startsWith('deleted file mode')
    ) {
      continue;
    }
    if (line.startsWith('@@')) {
      const m = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        oldNum = Number(m[1]);
        newNum = Number(m[2]);
      }
      out.push({ kind: 'hunk', oldNo: '', newNo: '', text: line });
      continue;
    }
    if (line.startsWith('+')) {
      out.push({ kind: 'add', oldNo: '', newNo: String(newNum++), text: line.slice(1) });
    } else if (line.startsWith('-')) {
      out.push({ kind: 'del', oldNo: String(oldNum++), newNo: '', text: line.slice(1) });
    } else if (line.startsWith('\\')) {
      out.push({ kind: 'meta', oldNo: '', newNo: '', text: line });
    } else {
      out.push({
        kind: 'ctx',
        oldNo: oldNum ? String(oldNum++) : '',
        newNo: newNum ? String(newNum++) : '',
        text: line.startsWith(' ') ? line.slice(1) : line,
      });
    }
  }
  return out;
}

export interface DiffViewerProps {
  projectRoot: string;
  filePath: string;
  diff: string;
  added?: number;
  deleted?: number;
  untracked?: boolean;
  readOnly?: boolean;
  loading?: boolean;
  onCopyForAi: (promptText: string) => void;
  onOpenFile: (fullPath: string, mode: 'default' | 'reveal' | 'vscode') => void;
  onRevertFile: (filePath: string, untracked: boolean) => Promise<void>;
  onPreviewHtml?: (relPath: string) => void;
}

export const DiffViewer = memo(function DiffViewer({
  projectRoot,
  filePath,
  diff,
  added = 0,
  deleted = 0,
  untracked = false,
  readOnly = false,
  loading = false,
  onCopyForAi,
  onOpenFile,
  onRevertFile,
  onPreviewHtml,
}: DiffViewerProps) {
  const [confirmRevert, setConfirmRevert] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [copiedAi, setCopiedAi] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(640);

  // Reset armed revert & scroll position whenever switching files or projects
  useEffect(() => {
    setConfirmRevert(false);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
      setScrollTop(0);
      setViewHeight(scrollRef.current.clientHeight || 640);
    }
  }, [filePath, projectRoot]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setViewHeight(el.clientHeight || 640));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isHtml = /\.(html?|htm)$/i.test(filePath);
  const parsed = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const isVirtual = parsed.length > DIFF_VIRTUAL_THRESHOLD;
  const startIdx = isVirtual ? Math.max(0, Math.floor(scrollTop / DIFF_ROW_HEIGHT) - DIFF_OVERSCAN) : 0;
  const visibleCount = isVirtual ? Math.ceil(viewHeight / DIFF_ROW_HEIGHT) + DIFF_OVERSCAN * 2 : parsed.length;
  const endIdx = isVirtual ? Math.min(parsed.length, startIdx + visibleCount) : parsed.length;
  const topPad = isVirtual ? startIdx * DIFF_ROW_HEIGHT : 0;
  const bottomPad = isVirtual ? Math.max(0, (parsed.length - endIdx) * DIFF_ROW_HEIGHT) : 0;

  const fullPath = useMemo(() => {
    const cleanRoot = projectRoot.replace(/[\\/]+$/, '');
    return `${cleanRoot}\\${filePath.replace(/\//g, '\\')}`;
  }, [filePath, projectRoot]);

  const handleCopyContext = () => {
    const clipped = diff.length > 6000 ? `${diff.slice(0, 6000)}\n... (已截断)` : diff;
    const text = [
      `请基于以下文件改动继续审查或修改：`,
      `- 项目目录：\`${projectRoot}\``,
      `- 文件路径：\`${filePath}\`${untracked ? '（新建文件）' : ''}`,
      '',
      '```diff',
      clipped.trim() || '(暂无文本 diff)',
      '```',
      '',
      '请告诉我你发现的问题或直接按我的要求修改这个文件：',
    ].join('\n');
    onCopyForAi(text);
    setCopiedAi(true);
    window.setTimeout(() => setCopiedAi(false), 1600);
  };

  const handleConfirmRevert = async () => {
    setReverting(true);
    try {
      await onRevertFile(filePath, untracked);
      setConfirmRevert(false);
    } finally {
      setReverting(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-card">
      {/* File Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator-border bg-background-secondary-default/50 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[12.5px] font-semibold text-text-primary" title={fullPath}>
            {filePath}
          </span>
          {untracked ? (
            <span className="shrink-0 rounded-md bg-status-lime-background px-1.5 py-0.5 font-mono text-[11px] font-medium text-status-lime-text">
              新建
            </span>
          ) : (
            <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] tabular-nums">
              {added > 0 && <span className="text-emerald-600 dark:text-emerald-400">+{added}</span>}
              {deleted > 0 && <span className="text-rose-600 dark:text-rose-400">-{deleted}</span>}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isHtml && onPreviewHtml && (
            <Button variant="secondary" size="xs" leadingIcon={RiGlobalLine} onClick={() => onPreviewHtml(filePath)}>
              分屏预览
            </Button>
          )}
          <Button
            variant="primary"
            size="xs"
            leadingIcon={copiedAi ? RiCheckLine : RiSparkling2Line}
            onClick={handleCopyContext}
          >
            {copiedAi ? '已复制上下文' : '复制发给 AI'}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            iconOnly
            leadingIcon={RiExternalLinkLine}
            aria-label="用默认程序打开"
            title="用系统默认程序打开"
            onClick={() => onOpenFile(fullPath, 'default')}
          />
          <Button
            variant="ghost"
            size="xs"
            iconOnly
            leadingIcon={RiFolderOpenLine}
            aria-label="在资源管理器中定位"
            title="在资源管理器中定位"
            onClick={() => onOpenFile(fullPath, 'reveal')}
          />
          {!readOnly &&
            (!confirmRevert ? (
              <Button
                variant="ghost"
                size="xs"
                leadingIcon={RiArrowGoBackLine}
                title={untracked ? '删除此新建文件' : '撤销对此文件的修改'}
                onClick={() => setConfirmRevert(true)}
              >
                撤销
              </Button>
            ) : (
              <div className="flex items-center gap-1 rounded-lg border border-status-rose-background bg-notification-error-background px-2 py-0.5">
                <span className="text-[11.5px] text-notification-error-foreground">
                  {untracked ? '确认删除？' : '确认还原？'}
                </span>
                <Button variant="danger" size="xs" disabled={reverting} onClick={() => void handleConfirmRevert()}>
                  {reverting ? '处理中…' : '确认'}
                </Button>
                <Button variant="ghost" size="xs" onClick={() => setConfirmRevert(false)}>
                  取消
                </Button>
              </div>
            ))}
        </div>
      </div>

      {/* Virtualized Diff Code Canvas */}
      <div
        ref={scrollRef}
        onScroll={isVirtual ? (e) => setScrollTop(e.currentTarget.scrollTop) : undefined}
        className="min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-[20px]"
      >
        {loading ? (
          <div className="flex h-48 items-center justify-center gap-2 text-text-secondary">
            <Spinner size="sm" />
            <span>正在加载变更对比…</span>
          </div>
        ) : parsed.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center gap-2 px-6 text-center font-sans text-[13px] text-text-secondary">
            <span>当前文件没有可展示的文本行差异（可能为二进制文件或仅权限变更）。</span>
            <Button
              variant="secondary"
              size="xs"
              leadingIcon={RiFileCopyLine}
              onClick={() => onOpenFile(fullPath, 'default')}
            >
              用系统默认程序打开查看
            </Button>
          </div>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {topPad > 0 && (
                <tr aria-hidden="true" style={{ height: topPad }}>
                  <td colSpan={4} />
                </tr>
              )}
              {parsed.slice(startIdx, endIdx).map((row, i) => {
                const idx = startIdx + i;
                return (
                  <tr
                    key={idx}
                    style={{ height: DIFF_ROW_HEIGHT }}
                    className={cx(
                      row.kind === 'add' && 'bg-emerald-500/12 dark:bg-emerald-500/15',
                      row.kind === 'del' && 'bg-rose-500/12 dark:bg-rose-500/15',
                      row.kind === 'hunk' && 'bg-background-secondary-default/90 text-text-secondary'
                    )}
                  >
                    <td className="w-10 select-none border-r border-separator-border/60 px-2 text-right text-[11px] tabular-nums text-text-secondary/60">
                      {row.oldNo}
                    </td>
                    <td className="w-10 select-none border-r border-separator-border/60 px-2 text-right text-[11px] tabular-nums text-text-secondary/60">
                      {row.newNo}
                    </td>
                    <td
                      className={cx(
                        'w-5 select-none text-center font-semibold',
                        row.kind === 'add' && 'text-emerald-600 dark:text-emerald-400',
                        row.kind === 'del' && 'text-rose-600 dark:text-rose-400'
                      )}
                    >
                      {row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ''}
                    </td>
                    <td
                      className={cx(
                        'whitespace-pre px-2.5 pr-4',
                        row.kind === 'hunk' && 'text-[11.5px] font-medium text-text-secondary',
                        row.kind === 'add' && 'text-emerald-950 dark:text-emerald-100',
                        row.kind === 'del' && 'text-rose-950 dark:text-rose-100',
                        row.kind === 'ctx' && 'text-text-primary/90'
                      )}
                    >
                      {row.text}
                    </td>
                  </tr>
                );
              })}
              {bottomPad > 0 && (
                <tr aria-hidden="true" style={{ height: bottomPad }}>
                  <td colSpan={4} />
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
});
