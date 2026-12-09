import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  RiCommandLine,
  RiFolder3Line,
  RiSearchLine,
  RiSparkling2Line,
} from '@remixicon/react';

import { cx } from '@/utils/cx';

export interface PaletteAction {
  id: string;
  group: '项目' | '视图' | '快捷操作';
  label: string;
  hint?: string;
  active?: boolean;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  actions: PaletteAction[];
}

export const CommandPalette = memo(function CommandPalette({
  isOpen,
  onClose,
  actions,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setCursor(0);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }, [isOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q) ||
        (a.hint || '').toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  if (!isOpen) return null;

  const runItem = (item?: PaletteAction) => {
    if (!item) return;
    onClose();
    item.onSelect();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="全局命令面板"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 px-4 pt-[13vh] backdrop-blur-[2px]"
    >
      <div className="animate-toast-enter flex w-full max-w-[520px] flex-col overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default/95 shadow-2xl backdrop-blur-2xl">
        <div className="flex items-center gap-2.5 border-b border-separator-border px-3.5 py-2.5">
          <RiSearchLine className="size-4 shrink-0 text-text-secondary" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor((c) => (filtered.length ? (c + 1) % filtered.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor((c) => (filtered.length ? (c - 1 + filtered.length) % filtered.length : 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                runItem(filtered[cursor]);
              }
            }}
            placeholder="搜索项目、切换视图或执行快捷操作…"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-text-primary outline-none placeholder:text-text-secondary/70"
          />
          <kbd className="rounded-md border border-separator-border bg-background-secondary-default px-1.5 py-0.5 font-mono text-[10px] text-text-secondary">
            ESC
          </kbd>
        </div>

        <div className="max-h-[340px] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-[12.5px] text-text-secondary">没有匹配的命令</div>
          ) : (
            filtered.map((item, idx) => {
              const selected = idx === cursor;
              const Icon = item.group === '项目' ? RiFolder3Line : item.group === '视图' ? RiCommandLine : RiSparkling2Line;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setCursor(idx)}
                  onClick={() => runItem(item)}
                  className={cx(
                    'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-[13px] transition',
                    selected ? 'nav-item-active font-medium' : 'text-text-secondary hover:text-text-primary'
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="size-4 shrink-0 opacity-75" />
                    <span className="truncate text-text-primary">{item.label}</span>
                    {item.active && (
                      <span className="inline-flex size-1.5 shrink-0 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {item.hint && <span className="font-mono text-[11px] text-text-secondary">{item.hint}</span>}
                    <span className="rounded bg-background-secondary-default px-1.5 py-0.5 text-[10px] text-text-secondary">
                      {item.group}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
});
