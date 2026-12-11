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
});
