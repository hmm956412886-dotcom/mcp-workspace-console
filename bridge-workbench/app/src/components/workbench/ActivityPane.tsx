import { memo } from 'react';
import {
  RiArrowGoBackLine,
  RiHistoryLine,
  RiPulseLine,
  RiSparkling2Line,
  RiTerminalBoxLine,
} from '@remixicon/react';
import type { AuditEntry, SnapshotItem } from '@/api/bridge';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { SearchField } from '@/components/base/search-field/search-field';
import { PillTab, PillTabList } from '@/components/base/tabs/pill-tab';

export type ActivityFilter = 'all' | 'ok' | 'err' | 'snapshots';

interface ActivityPaneProps {
  activeProject: string;
  activityFilter: ActivityFilter;
  onFilterChange: (filter: ActivityFilter) => void;
  auditEntries: AuditEntry[];
  filteredAudit: AuditEntry[];
  auditQuery: string;
  onAuditQueryChange: (q: string) => void;
  snapshots: SnapshotItem[];
  rollingBackId: string | null;
  onLoadSnapshots: () => void;
  onRollbackSnapshot: (snap: SnapshotItem) => void;
  onOpenTerminal: () => void;
  onCopyError: (entry: AuditEntry) => void;
  humanToolLabel: (tool: string) => string;
  formatBytes: (bytes: number) => string;
}

export const ActivityPane = memo(function ActivityPane({
  activeProject,
  activityFilter,
  onFilterChange,
  auditEntries,
  filteredAudit,
  auditQuery,
  onAuditQueryChange,
  snapshots,
  rollingBackId,
  onLoadSnapshots,
  onRollbackSnapshot,
  onOpenTerminal,
  onCopyError,
  humanToolLabel,
  formatBytes,
}: ActivityPaneProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
      <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <PillTabList>
          <PillTab variant="gray" isSelected={activityFilter === 'all'} onSelect={() => onFilterChange('all')}>
            全部记录 ({auditEntries.length})
          </PillTab>
          <PillTab variant="gray" isSelected={activityFilter === 'ok'} onSelect={() => onFilterChange('ok')}>
            成功
          </PillTab>
          <PillTab variant="gray" isSelected={activityFilter === 'err'} onSelect={() => onFilterChange('err')}>
            异常与拦截
          </PillTab>
          <PillTab
            variant="gray"
            isSelected={activityFilter === 'snapshots'}
            onSelect={() => {
              onFilterChange('snapshots');
              onLoadSnapshots();
            }}
          >
            <span className="flex items-center gap-1">
              <RiHistoryLine className="size-3.5" />
              快照回滚 ({snapshots.length})
            </span>
          </PillTab>
        </PillTabList>

        <div className="flex items-center gap-2">
          {activityFilter !== 'snapshots' && (
            <SearchField
              aria-label="搜索动态"
              placeholder="筛选操作或命令…"
              size="small"
              shape="pill"
              value={auditQuery}
              onChange={onAuditQueryChange}
              className="w-48"
            />
          )}
          <Button
            variant="secondary"
            size="small"
            leadingIcon={RiTerminalBoxLine}
            disabled={!activeProject}
            onClick={onOpenTerminal}
          >
            打开终端
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {activityFilter === 'snapshots' ? (
          snapshots.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2 text-center text-[13px] text-text-secondary">
              <RiHistoryLine className="size-6 opacity-40" />
              <span>当前暂无文件快照记录（AI 每次改写文件前会自动备份）</span>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {snapshots.map((snap) => (
                <div
                  key={snap.id}
                  className="cv-card flex items-center justify-between gap-3 rounded-xl border border-separator-border bg-background-secondary-default/40 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-[12.5px] font-medium text-text-primary" title={snap.targetPath || snap.id}>
                      {snap.targetPath || snap.id}
                    </div>
                    <div className="mt-0.5 text-[11px] tabular-nums text-text-secondary">
                      {new Date(snap.at).toLocaleString()} · {humanToolLabel(snap.tool)} · {formatBytes(snap.bytes)}
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    leadingIcon={RiArrowGoBackLine}
                    disabled={rollingBackId === snap.id}
                    onClick={() => onRollbackSnapshot(snap)}
                  >
                    {rollingBackId === snap.id ? '还原中…' : '一键回滚'}
                  </Button>
                </div>
              ))}
            </div>
          )
        ) : filteredAudit.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center gap-2 text-center text-[13px] text-text-secondary">
            <RiPulseLine className="size-6 opacity-40" />
            <span>{auditEntries.length === 0 ? '暂无 AI 执行记录' : '没有匹配的记录'}</span>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {filteredAudit.map((entry, idx) => (
              <div
                key={`${entry.at}-${entry.tool}-${idx}`}
                className="cv-card flex items-start justify-between gap-3 rounded-xl border border-separator-border bg-background-secondary-default/40 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-text-primary" title={entry.tool}>
                      {humanToolLabel(entry.tool)}
                    </span>
                    <span className="font-mono text-[11px] text-text-secondary">{entry.tool}</span>
                    <Chip color={entry.ok ? 'lime' : 'rose'} variant="subtle">
                      {entry.outcome}
                    </Chip>
                  </div>
                  {(entry.reason || entry.summary) && (
                    <div className="mt-1 break-all font-mono text-[11.5px] text-text-secondary">
                      {entry.reason || entry.summary}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="font-mono text-[11px] tabular-nums text-text-secondary">
                    {new Date(entry.at).toLocaleTimeString()} · {entry.durationMs}ms
                  </span>
                  {!entry.ok && (
                    <Button variant="ghost" size="xs" leadingIcon={RiSparkling2Line} onClick={() => onCopyError(entry)}>
                      复制报错给 AI
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});
