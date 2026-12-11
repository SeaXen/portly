import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ToastProvider } from '../components/Toast';
import type { AppItem } from '../types';
import type { AppGroup } from './types';
import { SplitLayout } from './SplitLayout';

const mkGroup = (id: string, name: string, port: number, source: AppItem['source'] = 'docker'): AppGroup => {
  const primary: AppItem = {
    id,
    source,
    name,
    display_name: name,
    port,
    proto: 'tcp',
    bind: '0.0.0.0',
    status: 'up',
    category_id: 'media',
    category_mode: 'auto',
    tags: [],
    pinned: false,
    hidden: false,
    sort_order: 0,
    open_url: `http://localhost:${port}`,
    local_only: false,
    cpu_percent: 3,
    ram_mb: 120,
    uptime_sec: 1000,
    is_web: true,
  };
  return { id, name, apps: [primary], primary, category_id: 'media', status: 'up' };
};

describe('SplitLayout (Task 4.5)', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('preselects first group, updates pane on click and ArrowDown, and persists selection', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const g1 = mkGroup('g1', 'Jellyfin', 8096);
    const g2 = mkGroup('g2', 'Grafana', 3001);

    render(
      <ToastProvider>
        <SplitLayout
          groups={[g1, g2]}
          telemetry={{ cpu: 12, ram: 40, disk: 30, ports: 2, conflicts: 0 }}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          onTogglePin={vi.fn()}
          density="compact"
        />
      </ToastProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Jellyfin' })).toBeTruthy();

    fireEvent.click(screen.getByRole('option', { name: /Grafana/i }));
    expect(screen.getByRole('heading', { name: 'Grafana' })).toBeTruthy();
    expect(sessionStorage.getItem('portly.split.sel')).toBe('g2');

    const listbox = screen.getByRole('listbox');
    fireEvent.keyDown(listbox, { key: 'ArrowUp' });
    expect(screen.getByRole('heading', { name: 'Jellyfin' })).toBeTruthy();
  });

  it('degrades to DockLayout below 1024px', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const { container } = render(
      <ToastProvider>
        <SplitLayout
          groups={[mkGroup('g1', 'Jellyfin', 8096)]}
          telemetry={{ cpu: 12, ram: 40, disk: 30, ports: 1, conflicts: 0 }}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          onTogglePin={vi.fn()}
          density="compact"
        />
      </ToastProvider>,
    );
    expect(container.querySelector('.dock-layout')).toBeTruthy();
  });
});
