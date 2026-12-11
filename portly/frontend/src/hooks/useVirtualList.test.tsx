import React, { useRef } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { useVirtualList } from './useVirtualList';

const Harness: React.FC<{ count: number; itemHeight: number; overscan?: number }> = ({
  count,
  itemHeight,
  overscan,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const { start, end, padTop, padBottom } = useVirtualList({
    count,
    itemHeight,
    overscan,
    containerRef: ref,
  });

  return (
    <div
      ref={(node) => {
        if (node) {
          Object.defineProperty(node, 'clientHeight', { configurable: true, value: 500 });
        }
        ref.current = node;
      }}
      data-testid="scroller"
      style={{ height: 500, overflow: 'auto' }}
    >
      <div data-testid="range">{`${start}:${end}:${padTop}:${padBottom}`}</div>
    </div>
  );
};

describe('useVirtualList', () => {
  it('windows visible items from 0 and updates on scroll with accurate padding', () => {
    render(<Harness count={1000} itemHeight={50} />);
    const parse = () => screen.getByTestId('range').textContent!.split(':').map(Number);

    const [s0, e0, top0, bot0] = parse();
    expect(s0).toBe(0);
    expect(e0).toBeLessThanOrEqual(12);
    expect(top0 + (e0 - s0) * 50 + bot0).toBe(50000);

    const scroller = screen.getByTestId('scroller');
    act(() => {
      Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 5000 });
      fireEvent.scroll(scroller);
    });

    const [s1, e1, top1, bot1] = parse();
    expect(s1).toBeGreaterThanOrEqual(98);
    expect(top1 + (e1 - s1) * 50 + bot1).toBe(50000);
  });
});
