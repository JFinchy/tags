import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { TabsLayout } from './helpers';

const VIRTUAL_THRESHOLD = 60;
const OVERSCAN = 10;

interface VirtualListProps<T> {
  items: readonly T[];
  layout: TabsLayout;
  activeIndex: number;
  renderItem: (item: T, index: number) => ReactNode;
  onNearEnd?: () => void;
  className?: string;
  'aria-label'?: string;
}

/**
 * Windowed list for 500–2,000+ tabs (`tags-rvhh`). Falls back to direct rendering when the list
 * has <= 60 rows so small lists keep exact DOM layout and scroll behavior.
 */
export function VirtualList<T>({
  items,
  layout,
  activeIndex,
  renderItem,
  onNearEnd,
  className,
  'aria-label': ariaLabel,
}: VirtualListProps<T>) {
  const containerRef = useRef<HTMLUListElement>(null);
  const onNearEndRef = useRef(onNearEnd);
  onNearEndRef.current = onNearEnd;
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(480);

  const rowHeight = layout === 'big' ? 68 : layout === 'grid' ? 110 : 36;
  const cols = layout === 'grid' ? 2 : 1;
  const isVirtual = items.length > VIRTUAL_THRESHOLD;
  const totalRows = Math.ceil(items.length / cols);
  const totalHeight = totalRows * rowHeight;

  useEffect(() => {
    const scroller = containerRef.current?.parentElement;
    if (!scroller) return;
    const syncHeight = () => {
      if (scroller.clientHeight > 0) setViewHeight(scroller.clientHeight);
    };
    syncHeight();
    let rafId = 0;
    const onScroll = () => {
      if (
        onNearEndRef.current &&
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 200
      ) {
        onNearEndRef.current();
      }
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        setScrollTop(scroller.scrollTop);
      });
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncHeight);
      ro.observe(scroller);
    }
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      scroller.removeEventListener('scroll', onScroll);
      ro?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!isVirtual) return;
    const scroller = containerRef.current?.parentElement;
    if (!scroller) return;
    const maxScroll = Math.max(0, totalHeight - viewHeight);
    if (scroller.scrollTop > maxScroll) {
      scroller.scrollTop = maxScroll;
      setScrollTop(maxScroll);
    }
  }, [isVirtual, totalHeight, viewHeight]);

  useEffect(() => {
    if (!isVirtual || activeIndex < 0) return;
    const scroller = containerRef.current?.parentElement;
    if (!scroller) return;
    const rowIdx = Math.floor(activeIndex / cols);
    const top = rowIdx * rowHeight;
    const bottom = top + rowHeight;
    if (top < scroller.scrollTop) {
      scroller.scrollTop = top;
      setScrollTop(top);
    } else if (bottom > scroller.scrollTop + viewHeight) {
      const next = Math.max(0, bottom - viewHeight);
      scroller.scrollTop = next;
      setScrollTop(next);
    }
  }, [activeIndex, cols, isVirtual, rowHeight, viewHeight]);

  if (!isVirtual) {
    return (
      <ul
        ref={containerRef}
        className={className ?? (layout === 'grid' ? 'grid' : undefined)}
        aria-label={ariaLabel}
      >
        {items.map((item, idx) => renderItem(item, idx))}
      </ul>
    );
  }

  const maxScroll = Math.max(0, totalHeight - viewHeight);
  const clampedScrollTop = Math.min(scrollTop, maxScroll);
  const startRow = Math.max(0, Math.floor(clampedScrollTop / rowHeight) - OVERSCAN);
  const endRow = Math.min(
    totalRows,
    Math.ceil((clampedScrollTop + viewHeight) / rowHeight) + OVERSCAN
  );
  const startIdx = startRow * cols;
  const endIdx = Math.min(items.length, endRow * cols);
  const topPad = startRow * rowHeight;
  const bottomPad = Math.max(0, totalHeight - endRow * rowHeight);
  const spacerStyle = (h: number) => ({
    height: h,
    listStyle: 'none' as const,
    ...(cols > 1 ? { gridColumn: '1 / -1' as const } : {}),
  });

  return (
    <ul
      ref={containerRef}
      className={className ?? (layout === 'grid' ? 'grid' : undefined)}
      aria-label={ariaLabel}
    >
      {topPad > 0 ? <li aria-hidden="true" style={spacerStyle(topPad)} /> : null}
      {items.slice(startIdx, endIdx).map((item, offset) => renderItem(item, startIdx + offset))}
      {bottomPad > 0 ? <li aria-hidden="true" style={spacerStyle(bottomPad)} /> : null}
    </ul>
  );
}
