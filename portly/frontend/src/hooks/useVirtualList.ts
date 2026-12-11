import { useEffect, useState } from 'react';
import type React from 'react';

export interface VirtualListOptions {
  count: number;
  itemHeight: number;
  overscan?: number;
  containerRef: React.RefObject<HTMLElement | null>;
}

export interface VirtualListWindow {
  start: number;
  end: number;
  padTop: number;
  padBottom: number;
}

/** Windows a long uniform-height list or grid row sequence using passive scroll + ResizeObserver. */
export function useVirtualList({
  count,
  itemHeight,
  overscan = 2,
  containerRef,
}: VirtualListOptions): VirtualListWindow {
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const readDims = () => {
      setScrollTop(el.scrollTop);
      if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
    };
    readDims();

    const onScroll = () => setScrollTop(el.scrollTop);
    el.addEventListener('scroll', onScroll, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
      });
      ro.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', onScroll);
      ro?.disconnect();
    };
  }, [containerRef]);

  if (count <= 0 || itemHeight <= 0) {
    return { start: 0, end: 0, padTop: 0, padBottom: 0 };
  }

  const visibleCount = Math.max(1, Math.ceil(viewportHeight / itemHeight));
  const rawStart = Math.floor(scrollTop / itemHeight);
  const start = Math.max(0, rawStart - overscan);
  const end = Math.min(count, rawStart + visibleCount + overscan);
  const padTop = start * itemHeight;
  const padBottom = Math.max(0, (count - end) * itemHeight);

  return { start, end, padTop, padBottom };
}
