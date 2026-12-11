import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { usePageVisible } from './usePageVisible';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => state === 'hidden',
  });
}

const Harness: React.FC = () => {
  const visible = usePageVisible();
  return <div data-testid="vis">{String(visible)}</div>;
};

describe('usePageVisible', () => {
  afterEach(() => {
    setVisibility('visible');
  });

  it('returns true initially when document is visible', () => {
    setVisibility('visible');
    render(<Harness />);
    expect(screen.getByTestId('vis').textContent).toBe('true');
  });

  it('returns false after visibilitychange to hidden and true when visible again', () => {
    setVisibility('visible');
    render(<Harness />);
    act(() => {
      setVisibility('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByTestId('vis').textContent).toBe('false');

    act(() => {
      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByTestId('vis').textContent).toBe('true');
  });
});
