import { describe, expect, it, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useBreakpoint } from './useBreakpoint';

describe('useBreakpoint (Task 5.1)', () => {
  const origWidth = window.innerWidth;

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: origWidth, writable: true, configurable: true });
  });

  it('returns phone at 390, tablet at 800, desktop at 1280 and updates on resize', () => {
    Object.defineProperty(window, 'innerWidth', { value: 390, writable: true, configurable: true });
    const { result } = renderHook(() => useBreakpoint());
    expect(result.current).toBe('phone');

    act(() => {
      Object.defineProperty(window, 'innerWidth', { value: 800, writable: true, configurable: true });
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toBe('tablet');

    act(() => {
      Object.defineProperty(window, 'innerWidth', { value: 1280, writable: true, configurable: true });
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toBe('desktop');
  });
});
