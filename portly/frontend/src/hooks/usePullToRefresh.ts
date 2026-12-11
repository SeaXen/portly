import { useRef, useState } from 'react';
import type React from 'react';

export const PULL_THRESHOLD_PX = 70;

export function usePullToRefresh(onRefresh: () => void | Promise<unknown>) {
  const startYRef = useRef<number | null>(null);
  const pullRef = useRef(0);
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const onTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (refreshing) return;
    const el = e.currentTarget;
    const scrollTop = el?.scrollTop ?? window.scrollY ?? 0;
    if (scrollTop > 0) {
      startYRef.current = null;
      return;
    }
    startYRef.current = e.touches[0]?.clientY ?? null;
    pullRef.current = 0;
  };

  const onTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    if (startYRef.current === null || refreshing) return;
    const y = e.touches[0]?.clientY;
    if (typeof y !== 'number') return;
    const delta = y - startYRef.current;
    const clamped = delta > 0 ? Math.min(120, delta) : 0;
    pullRef.current = clamped;
    setPullDistance(clamped);
  };

  const onTouchEnd = () => {
    const dist = pullRef.current;
    startYRef.current = null;
    pullRef.current = 0;
    setPullDistance(0);
    if (dist >= PULL_THRESHOLD_PX && !refreshing) {
      setRefreshing(true);
      void Promise.resolve(onRefresh()).finally(() => setRefreshing(false));
    }
  };

  return {
    refreshing,
    pullDistance,
    bind: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: onTouchEnd,
    },
  };
}
