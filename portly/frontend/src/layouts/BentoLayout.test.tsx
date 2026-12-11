import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ToastProvider } from '../components/Toast';
import type { AppItem } from '../types';
import type { AppGroup } from './types';
import { BentoLayout } from './BentoLayout';

const mkGroup = (id: string, name: string, pinned = false): AppGroup => {
  const primary: AppItem = {
    id,
    source: 'docker',
    name,
    display_name: name,
    port: 8000,
    proto: 'tcp',
    bind: '0.0.0.0',
    status: 'up',
    category_id: 'media',
    category_mode: 'auto',
    tags: [],
    pinned,
    hidden: false,
    sort_order: 0,
    open_url: 'http://localhost:8000',
    local_only: false,
    cpu_percent: 1,
    ram_mb: 100,
    uptime_sec: 100,
    is_web: true,
  };
  return { id, name, apps: [primary], primary, category_id: 'media', status: 'up' };
};

describe('BentoLayout (Task 4.3)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders HH:MM clock for mocked Date, system meters, and favorites empty state', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 12, 9, 5, 0));

    const clearSpy = vi.spyOn(globalThis, 'clearInterval');
    const { unmount } = render(
      <ToastProvider>
        <BentoLayout
          groups={[mkGroup('g1', 'Jellyfin', false)]}
          telemetry={{ cpu: 18, ram: 59, disk: 44, ports: 12, conflicts: 0 }}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          onTogglePin={vi.fn()}
          density="compact"
        />
      </ToastProvider>,
    );

    expect(screen.getByText('09:05')).toBeTruthy();
    const meters = screen.getAllByRole('meter');
    expect(meters).toHaveLength(3);
    expect(meters[0].getAttribute('aria-valuenow')).toBe('18');
    expect(screen.getByText(/Pin apps to see them here/i)).toBeTruthy();

    unmount();
    expect(clearSpy).toHaveBeenCalled();
  });

  it('applies fallback class when CSS.supports backdrop-filter is false', () => {
    vi.stubGlobal('CSS', { supports: vi.fn().mockReturnValue(false) });
    const { container } = render(
      <ToastProvider>
        <BentoLayout
          groups={[mkGroup('g1', 'Jellyfin', true)]}
          telemetry={{ cpu: 10, ram: 20, disk: 30, ports: 1, conflicts: 0 }}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          onTogglePin={vi.fn()}
          density="compact"
        />
      </ToastProvider>,
    );
    expect(container.querySelector('.bento-layout.is-no-blur')).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
