import { memo, useMemo } from 'react';

import { useVirtualWindow } from '@/hooks/useVirtualWindow';

const ROW_HEIGHT = 20;

interface VirtualCodeViewProps {
  content: string;
  compact?: boolean;
}

export const VirtualCodeView = memo(function VirtualCodeView({ content, compact = false }: VirtualCodeViewProps) {
  const lines = useMemo(() => content.replace(/\r\n/g, '\n').split('\n'), [content]);
  const { containerRef, isVirtual, startIdx, endIdx, topPad, bottomPad, onScroll } = useVirtualWindow({
    count: lines.length,
    rowHeight: ROW_HEIGHT,
    overscan: 18,
    threshold: 220,
    resetKey: `${lines.length}:${content.slice(0, 64)}`,
  });

  return (
    <div
      ref={containerRef}
      onScroll={isVirtual ? onScroll : undefined}
      className="h-full min-h-0 flex-1 overflow-auto rounded-xl border border-separator-border bg-background-secondary-default/40 font-mono text-[12px] leading-[20px] text-text-primary"
    >
      <div className="min-w-max py-2.5" style={{ paddingTop: topPad + 10, paddingBottom: bottomPad + 10 }}>
        {lines.slice(startIdx, endIdx).map((line, i) => {
          const lineNo = startIdx + i + 1;
          return (
            <div key={lineNo} className="flex hover:bg-background-tertiary-default/40" style={{ height: ROW_HEIGHT }}>
              <span
                className={
                  compact
                    ? 'w-9 shrink-0 select-none pr-2.5 text-right text-[11px] tabular-nums text-text-secondary/55'
                    : 'w-12 shrink-0 select-none pr-3 text-right text-[11px] tabular-nums text-text-secondary/55'
                }
              >
                {lineNo}
              </span>
              <span className="whitespace-pre pr-4">{line || ' '}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
});
