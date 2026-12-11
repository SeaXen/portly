import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TelemetryProvider } from '../state/TelemetryContext';
import { ToastProvider } from '../components/Toast';
import { HomeView } from './HomeView';
import type { AppItem, Category, ConflictItem } from '../types';

const makeApp = (overrides: Partial<AppItem> = {}): AppItem => ({
  id: 'docker:grafana:3000/tcp',
  source: 'docker',
  name: 'grafana',
  display_name: 'Grafana',
  group_id: 'docker:monitoring/grafana',
  port: 3000,
  proto: 'tcp',
  bind: '127.0.0.1',
  status: 'up',
  category_id: 'monitoring',
  category_mode: 'auto',
  tags: ['metrics'],
  pinned: false,
  hidden: false,
  sort_order: 0,
  open_url: 'http://localhost:3000',
  local_only: true,
  cpu_percent: 1.5,
  ram_mb: 128,
  uptime_sec: 3600,
  is_web: true,
  is_system_port: false,
  ...overrides,
});

const categories: Category[] = [
  { id: 'monitoring', name: 'Monitoring', color: '#F5B041', mode: 'auto', sort_order: 0 },
  { id: 'databases', name: 'Databases', color: '#34D399', mode: 'auto', sort_order: 1 },
];

function renderHome(props: Partial<React.ComponentProps<typeof HomeView>> = {}) {
  const defaultProps: React.ComponentProps<typeof HomeView> = {
    apps: [makeApp()],
    categories,
    conflicts: [],
    onTogglePin: vi.fn(),
    onStartStop: vi.fn(),
    onOpenDetail: vi.fn(),
    onSelectNav: vi.fn(),
    onReorderApps: vi.fn(),
    onMoveCategory: vi.fn(),
    ...props,
  };

  return {
    ...render(
      <ToastProvider>
        <TelemetryProvider>
          <HomeView {...defaultProps} />
        </TelemetryProvider>
      </ToastProvider>,
    ),
    props: defaultProps,
  };
}

describe('HomeView layout switch (Task 4.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('defaults to Compact Dock layout (data-layout="d") and falls back to d for invalid layout', async () => {
    const { container, rerender } = renderHome();
    await waitFor(() => {
      expect(container.querySelector('.home-view')?.getAttribute('data-layout')).toBe('d');
      expect(screen.getByText('Grafana')).toBeTruthy();
    });

    rerender(
      <ToastProvider>
        <TelemetryProvider>
          <HomeView
            apps={[makeApp()]}
            categories={categories}
            layout={'invalid' as any}
            onTogglePin={vi.fn()}
            onOpenDetail={vi.fn()}
            onSelectNav={vi.fn()}
            onReorderApps={vi.fn()}
            onMoveCategory={vi.fn()}
          />
        </TelemetryProvider>
      </ToastProvider>,
    );
    expect(container.querySelector('.home-view')?.getAttribute('data-layout')).toBe('d');
  });

  it('switches to layout a when layout="a" is passed', async () => {
    const { container } = renderHome({ layout: 'a' });
    await waitFor(() => {
      expect(container.querySelector('.home-view')?.getAttribute('data-layout')).toBe('a');
      expect(screen.getAllByText('Grafana').length).toBeGreaterThan(0);
    });
  });

  it('hides system ports by default and displays their count in SystemPortsChip', async () => {
    const ssh = makeApp({
      id: 'host:sshd:22/tcp',
      source: 'host',
      name: 'sshd',
      display_name: 'SSHd',
      group_id: 'host:sshd:10',
      port: 22,
      is_system_port: true,
      is_web: false,
      open_url: '',
    });
    const onToggleShowSystemPorts = vi.fn();
    renderHome({
      apps: [makeApp(), ssh],
      allApps: [makeApp(), ssh],
      showSystemPorts: false,
      onToggleShowSystemPorts,
    });

    await waitFor(() => expect(screen.getByText('Grafana')).toBeTruthy());
    expect(screen.queryByText('SSHd')).toBeNull();

    const chip = screen.getByRole('button', { name: /Show system ports \(1\)/i });
    fireEvent.click(chip);
    expect(onToggleShowSystemPorts).toHaveBeenCalledTimes(1);
  });

  it('renders conflict banner and navigates to conflicts on Fix conflicts click', async () => {
    const conflicts: ConflictItem[] = [
      { port: 8080, apps: ['App A', 'App B'], ids: ['a', 'b'] },
    ];
    const onSelectNav = vi.fn();
    renderHome({ conflicts, onSelectNav });

    const btn = await screen.findByRole('button', { name: /Fix conflicts/i });
    fireEvent.click(btn);
    expect(onSelectNav).toHaveBeenCalledWith('conflicts');
  });

  it('shows Reset filters when filtered to zero', async () => {
    const onResetFilters = vi.fn();
    renderHome({ apps: [], hasActiveFilters: true, onResetFilters });
    const resetBtn = await screen.findByRole('button', { name: /Reset filters/i });
    fireEvent.click(resetBtn);
    expect(onResetFilters).toHaveBeenCalledTimes(1);
  });

  it('orders Recent chip apps newest-first across repeated opens', async () => {
    localStorage.clear();
    const a1 = makeApp({ id: 'docker:a:3001/tcp', name: 'Alpha', display_name: 'Alpha', group_id: 'g-a', port: 3001, open_url: 'http://localhost:3001' });
    const a2 = makeApp({ id: 'docker:b:3002/tcp', name: 'Beta', display_name: 'Beta', group_id: 'g-b', port: 3002, open_url: 'http://localhost:3002' });
    const a3 = makeApp({ id: 'docker:c:3003/tcp', name: 'Gamma', display_name: 'Gamma', group_id: 'g-c', port: 3003, open_url: 'http://localhost:3003' });
    vi.stubGlobal('open', vi.fn());

    try {
      renderHome({ apps: [a1, a2, a3], allApps: [a1, a2, a3] });
      await waitFor(() => expect(screen.getByText('Alpha')).toBeTruthy());

      fireEvent.click(screen.getByRole('button', { name: /Open Alpha/i }));
      fireEvent.click(screen.getByRole('button', { name: /Open Beta/i }));
      fireEvent.click(screen.getByRole('button', { name: /Open Gamma/i }));

      fireEvent.click(screen.getByRole('button', { name: /^Recent$/i }));
      const raw = JSON.parse(localStorage.getItem('portly.recent') || '[]');
      expect(raw.slice(0, 3)).toEqual(['g-c', 'g-b', 'g-a']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
