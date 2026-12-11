import { describe, expect, it, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { useRef } from 'react';
import { usePullToRefresh } from './usePullToRefresh';

function Harness({ onRefresh }: { onRefresh: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { pullDistance, bind } = usePullToRefresh(onRefresh);
  return (
    <div ref={ref} data-testid="box" data-pull={pullDistance} {...bind}>
      content
    </div>
  );
}

describe('usePullToRefresh (Task 6.1)', () => {
  it('calls onRefresh once when dragged >= 70px at scrollTop === 0 and ignores short drags', () => {
    const onRefresh = vi.fn();
    const { getByTestId } = render(<Harness onRefresh={onRefresh} />);
    const box = getByTestId('box');
    Object.defineProperty(box, 'scrollTop', { value: 0, configurable: true });

    // Short drag < 70px -> no trigger
    fireEvent.touchStart(box, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(box, { touches: [{ clientY: 140 }] });
    fireEvent.touchEnd(box);
    expect(onRefresh).not.toHaveBeenCalled();

    // Drag >= 70px -> triggers once
    fireEvent.touchStart(box, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(box, { touches: [{ clientY: 185 }] });
    fireEvent.touchEnd(box);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});
