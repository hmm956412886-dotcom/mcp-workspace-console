import { memo, useEffect, useMemo, useRef, useState } from 'react';

const ROW_HEIGHT = 20; // exact line-height for 12px mono text
const OVERSCAN = 18;
const VIRTUAL_THRESHOLD = 220;

interface VirtualCodeViewProps {
  content: string;
  compact?: boolean;
}

export const VirtualCodeView = memo(function VirtualCodeView({ content, compact = false }: VirtualCodeViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(640);

  const lines = useMemo(() => content.replace(/\r\n/g, '\n').split('\n'), [content]);
  const isVirtual = lines.length > VIRTUAL_THRESHOLD;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTop = 0;
    setScrollTop(0);
    setViewHeight(el.clientHeight || 640);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setViewHeight(el.clientHeight || 640);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [content]);

  const startIdx = isVirtual ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN) : 0;
  const visibleCount = isVirtual ? Math.ceil(viewHeight / ROW_HEIGHT) + OVERSCAN * 2 : lines.length;
  const endIdx = isVirtual ? Math.min(lines.length, startIdx + visibleCount) : lines.length;
  const topPad = isVirtual ? startIdx * ROW_HEIGHT : 0;
  const bottomPad = isVirtual ? Math.max(0, (lines.length - endIdx) * ROW_HEIGHT) : 0;

  return (
    <div
      ref={containerRef}
      onScroll={isVirtual ? (e) => setScrollTop(e.currentTarget.scrollTop) : undefined}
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
