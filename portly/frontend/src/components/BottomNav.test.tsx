import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ToastProvider } from './Toast';
import { BottomNav } from './BottomNav';
import { TopBar } from './TopBar';

describe('BottomNav & slim TopBar (Task 6.1)', () => {
  const origWidth = window.innerWidth;

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: origWidth, writable: true, configurable: true });
    vi.restoreAllMocks();
  });

  it('renders 5 items at phone width and returns null at desktop width', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, writable: true, configurable: true });
    const { container, rerender } = render(
      <BottomNav
        activeNav="home"
        onSelectNav={vi.fn()}
        conflictCount={3}
        onOpenSettings={vi.fn()}
        onOpenSystem={vi.fn()}
        onOpenUsers={vi.fn()}
        onToggleTheme={vi.fn()}
      />,
    );
    expect(container.querySelector('.bottom-nav')).toBeNull();

    Object.defineProperty(window, 'innerWidth', { value: 390, writable: true, configurable: true });
    fireEvent(window, new Event('resize'));
    rerender(
      <BottomNav
        activeNav="home"
        onSelectNav={vi.fn()}
        conflictCount={3}
        onOpenSettings={vi.fn()}
        onOpenSystem={vi.fn()}
        onOpenUsers={vi.fn()}
        onToggleTheme={vi.fn()}
        onLogout={vi.fn()}
      />,
    );

    expect(container.querySelector('.bottom-nav')).toBeTruthy();
    for (const label of ['Home', 'Apps', 'Stacks', 'Alerts', 'More']) {
      const btn = screen.getByRole('button', { name: new RegExp(label, 'i') });
      expect(btn.className).toContain('bn-item');
    }
    expect(screen.getByText('3')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /More/i }));
    expect(screen.getByRole('button', { name: /Activity/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Settings/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /System/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Users/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Theme/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sign out|Logout/i })).toBeTruthy();
  });

  it('TopBar renders compact bar on phone and labeled More menu on desktop', () => {
    Object.defineProperty(window, 'innerWidth', { value: 390, writable: true, configurable: true });
    const { rerender } = render(
      <ToastProvider>
        <TopBar
          title="Home"
          onOpenCommandPalette={vi.fn()}
          onOpenAddApp={vi.fn()}
          onTriggerScan={vi.fn()}
          theme="dark"
          onToggleTheme={vi.fn()}
          onLogout={vi.fn()}
          user={{ username: 'admin' }}
        />
      </ToastProvider>,
    );

    expect(screen.getByRole('button', { name: /Search/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Refresh|Scan/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /More actions/i })).toBeNull();

    Object.defineProperty(window, 'innerWidth', { value: 1280, writable: true, configurable: true });
    fireEvent(window, new Event('resize'));
    rerender(
      <ToastProvider>
        <TopBar
          title="Home"
          onOpenCommandPalette={vi.fn()}
          onOpenAddApp={vi.fn()}
          onTriggerScan={vi.fn()}
          theme="dark"
          onToggleTheme={vi.fn()}
          onLogout={vi.fn()}
          user={{ username: 'admin' }}
        />
      </ToastProvider>,
    );

    const moreBtn = screen.getByRole('button', { name: /More actions/i });
    fireEvent.click(moreBtn);
    expect(screen.getByRole('menuitem', { name: /Theme/i })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Rescan|Scan/i })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Sign out/i })).toBeTruthy();
  });
});
