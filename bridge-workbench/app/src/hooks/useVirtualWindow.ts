import { useCallback, useEffect, useRef, useState } from 'react';

interface VirtualWindowOptions {
  count: number;
  rowHeight: number;
  overscan?: number;
  threshold?: number;
  resetKey?: string;
}

/**
 * Shared 120fps virtual window hook:
 * - Zero ResizeObserver overhead below threshold
 * - rAF-coalesced scrollTop updates so high-DPI 120Hz scrolling never queues redundant React renders
 */
export function useVirtualWindow({
  count,
  rowHeight,
  overscan = 18,
  threshold = 220,
  resetKey = '',
}: VirtualWindowOptions) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(640);

  const isVirtual = count > threshold;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTop = 0;
    setScrollTop(0);
    if (isVirtual) setViewHeight(el.clientHeight || 640);
  }, [resetKey, isVirtual]);

  useEffect(() => {
    if (!isVirtual) return;
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    setViewHeight(el.clientHeight || 640);
    const ro = new ResizeObserver(() => {
      const next = el.clientHeight || 640;
      setViewHeight((prev) => (prev === next ? prev : next));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [isVirtual]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const onScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (!isVirtual) return;
      const top = e.currentTarget.scrollTop;
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        setScrollTop(top);
      });
    },
    [isVirtual]
  );

  const startIdx = isVirtual ? Math.max(0, Math.floor(scrollTop / rowHeight) - overscan) : 0;
  const visibleCount = isVirtual ? Math.ceil(viewHeight / rowHeight) + overscan * 2 : count;
  const endIdx = isVirtual ? Math.min(count, startIdx + visibleCount) : count;
  const topPad = isVirtual ? startIdx * rowHeight : 0;
  const bottomPad = isVirtual ? Math.max(0, (count - endIdx) * rowHeight) : 0;

  return { containerRef, isVirtual, startIdx, endIdx, topPad, bottomPad, onScroll };
}
