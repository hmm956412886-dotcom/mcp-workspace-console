import { memo } from 'react';
import {
  RiExternalLinkLine,
  RiFile3Line,
  RiFolderOpenLine,
  RiGitCommitLine,
  RiGlobalLine,
  RiTerminalBoxLine,
} from '@remixicon/react';

import {
  getGitCommitFileDiff,
  getGitDiff,
  type GitChangedFile,
  type GitCommitSummary,
  type GitSummaryResult,
} from '@/api/bridge';
import { Button } from '@/components/base/buttons/button';
import { DiffViewer } from '@/components/workbench/DiffViewer';
import { cancelPrefetch, diffTextCache, normCacheRoot, schedulePrefetch } from '@/utils/cache';
import { cx } from '@/utils/cx';

export interface ReviewPaneProps {
  activeProject: string;
  gitSummary: GitSummaryResult | null;
  loadingGit: boolean;
  reviewSource: 'working' | 'commits';
  onChangeReviewSource: (src: 'working' | 'commits') => void;
  selectedCommit: GitCommitSummary | null;
  commitFiles: GitChangedFile[];
  loadingCommitFiles: boolean;
  selectedDiffFile: GitChangedFile | null;
  diffText: string;
  loadingDiff: boolean;
  onSelectWorkingFile: (file: GitChangedFile) => void;
  onSelectCommit: (commit: GitCommitSummary) => void;
  onSelectCommitFile: (file: GitChangedFile, commitHash?: string) => void;
  onClearSelection: () => void;
  onCopyForAi: (promptText: string) => void;
  onOpenPath: (fullPath: string, mode: 'default' | 'reveal' | 'vscode' | 'terminal') => void;
  onRevertFile: (filePath: string, untracked: boolean) => Promise<void>;
  onPreviewHtml: (relPath: string) => void;
  formatBytes: (bytes: number) => string;
}

export const ReviewPane = memo(function ReviewPane({
  activeProject,
  gitSummary,
  loadingGit,
  reviewSource,
  onChangeReviewSource,
  selectedCommit,
  commitFiles,
  loadingCommitFiles,
  selectedDiffFile,
  diffText,
  loadingDiff,
  onSelectWorkingFile,
  onSelectCommit,
  onSelectCommitFile,
  onClearSelection,
  onCopyForAi,
  onOpenPath,
  onRevertFile,
  onPreviewHtml,
  formatBytes,
}: ReviewPaneProps) {
  if (loadingGit && !gitSummary) {
    return (
      <div className="flex flex-1 flex-col gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-5">
        <div className="skeleton-bar h-6 w-48" />
        <div className="skeleton-bar h-40 w-full" />
      </div>
    );
  }

  if (!gitSummary?.isGit || (gitSummary.files.length === 0 && (gitSummary.recentCommits?.length || 0) === 0)) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card">
          <div>
            <div className="text-[14.5px] font-semibold text-text-primary">
              {gitSummary?.isGit
                ? '当前工作树干净，没有未提交的代码改动'
                : '当前目录未初始化 Git（已为你列出最近更新的文件）'}
            </div>
            <p className="mt-1 text-[12.5px] text-text-secondary">
              当网页端 Gemini / ChatGPT 修改本机代码后，这里的变更文件与红绿 Diff 会自动浮现，支持一键审查、撤销与回传上下文。
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiFolderOpenLine}
              disabled={!activeProject}
              onClick={() => onOpenPath(activeProject, 'reveal')}
            >
              打开文件夹
            </Button>
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiTerminalBoxLine}
              disabled={!activeProject}
              onClick={() => onOpenPath(activeProject, 'terminal')}
            >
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
                        <Button variant="secondary" size="xs" leadingIcon={RiGlobalLine} onClick={() => onPreviewHtml(f.relPath)}>
                          内置预览
                        </Button>
                      )}
                      <Button variant="ghost" size="xs" leadingIcon={RiExternalLinkLine} onClick={() => onOpenPath(full, 'default')}>
                        打开
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        iconOnly
                        leadingIcon={RiFolderOpenLine}
                        aria-label="定位"
                        onClick={() => onOpenPath(full, 'reveal')}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  const rootCacheKey = normCacheRoot(activeProject);
  const diffCacheKey = selectedDiffFile
    ? `${rootCacheKey}::${reviewSource === 'commits' ? selectedCommit?.hash || 'commits' : 'working'}::${selectedDiffFile.path}`
    : undefined;

  return (
    <>
      {/* Left Column: Uncommitted / Recent Commits Switcher + File List */}
      <div className="flex h-full w-[248px] shrink-0 flex-col overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-card lg:w-[272px]">
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-separator-border p-2">
          <div className="flex flex-1 items-center gap-0.5 rounded-lg bg-background-secondary-default p-0.5">
            <button
              type="button"
              onClick={() => {
                onChangeReviewSource('working');
                if (gitSummary.files.length > 0) {
                  onSelectWorkingFile(gitSummary.files[0]);
                } else {
                  onClearSelection();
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
                onChangeReviewSource('commits');
                const firstCommit = gitSummary.recentCommits?.[0];
                if (firstCommit && (!selectedCommit || commitFiles.length === 0)) {
                  onSelectCommit(firstCommit);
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
                    onClick={() => onSelectCommit(c)}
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
                      onChangeReviewSource('commits');
                      const c = gitSummary.recentCommits?.[0];
                      if (c) onSelectCommit(c);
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
                  const dk = `${rootCacheKey}::working::${file.path}`;
                  return (
                    <button
                      key={file.path}
                      type="button"
                      title={file.path}
                      onMouseEnter={() => {
                        if (diffTextCache.get(dk) === undefined) {
                          schedulePrefetch(`diff:${dk}`, async () => {
                            const res = await getGitDiff(activeProject, file.path, file.untracked);
                            diffTextCache.set(dk, res.diff || '');
                          });
                        }
                      }}
                      onMouseLeave={() => cancelPrefetch(`diff:${dk}`)}
                      onClick={() => onSelectWorkingFile(file)}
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
                const cHash = selectedCommit?.hash;
                const dk = cHash ? `${rootCacheKey}::${cHash}::${file.path}` : '';
                return (
                  <button
                    key={file.path}
                    type="button"
                    title={file.path}
                    onMouseEnter={() => {
                      if (cHash && dk && diffTextCache.get(dk) === undefined) {
                        schedulePrefetch(`diff:${dk}`, async () => {
                          const res = await getGitCommitFileDiff(activeProject, cHash, file.path);
                          diffTextCache.set(dk, res.diff || '');
                        });
                      }
                    }}
                    onMouseLeave={() => {
                      if (dk) cancelPrefetch(`diff:${dk}`);
                    }}
                    onClick={() => onSelectCommitFile(file, cHash)}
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
            cacheKey={diffCacheKey}
            added={selectedDiffFile.added}
            deleted={selectedDiffFile.deleted}
            untracked={selectedDiffFile.untracked}
            readOnly={reviewSource === 'commits'}
            loading={loadingDiff}
            onCopyForAi={onCopyForAi}
            onOpenFile={(fullPath, mode) => onOpenPath(fullPath, mode)}
            onRevertFile={onRevertFile}
            onPreviewHtml={onPreviewHtml}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 rounded-2xl border border-separator-border bg-background-primary-default p-6 text-center text-[13px] text-text-secondary shadow-card">
            <RiGitCommitLine className="size-7 opacity-35" />
            <span>选择左侧文件查看红绿代码差异</span>
          </div>
        )}
      </div>
    </>
  );
});
