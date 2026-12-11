import { describe, expect, it, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAppRoute } from './useAppRoute';

describe('useAppRoute (Task 5.1)', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('opens /app/<id>, round-trips ids with colons and slashes, and handles popstate', () => {
    const { result } = renderHook(() => useAppRoute());
    expect(result.current.appId).toBeNull();

    act(() => {
      result.current.open('docker:abc/def');
    });
    expect(window.location.pathname).toBe('/app/docker%3Aabc%2Fdef');
    expect(result.current.appId).toBe('docker:abc/def');

    act(() => {
      window.history.replaceState({}, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current.appId).toBeNull();
  });

  it('calls history.back() when closing an entry pushed by open(), else replaceState to /', () => {
    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.history.replaceState({}, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    const { result } = renderHook(() => useAppRoute());
    act(() => {
      result.current.open('host:nginx:80');
    });
    act(() => {
      result.current.close();
    });
    expect(backSpy).toHaveBeenCalledTimes(1);
    backSpy.mockRestore();

    // Direct deep-link visit (no history state marker) -> replaceState('/')
    window.history.replaceState({}, '', '/app/docker%3Adirect');
    const { result: deep } = renderHook(() => useAppRoute());
    expect(deep.current.appId).toBe('docker:direct');
    act(() => {
      deep.current.close();
    });
    expect(window.location.pathname).toBe('/');
    expect(deep.current.appId).toBeNull();
  });
});
