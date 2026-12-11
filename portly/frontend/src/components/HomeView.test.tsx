import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { TelemetryProvider, useTelemetry } from '../state/TelemetryContext';
import { HomeView } from './HomeView';
import type { AppItem, Category, ConflictItem } from '../types';

const makeApp = (overrides: Partial<AppItem> = {}): AppItem => ({
  id: 'docker:grafana:3000/tcp',
  source: 'docker',
  name: 'Grafana',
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
  tls_days_remaining: null as unknown as number,
  tls_expired: false,
  ...overrides,
});

const categories: Category[] = [
  { id: 'monitoring', name: 'Monitoring', color: '#F5B041', mode: 'auto', sort_order: 0 },
  { id: 'databases', name: 'Databases', color: '#34D399', mode: 'auto', sort_order: 1 },
  { id: 'development', name: 'Development', color: '#7C93FF', mode: 'auto', sort_order: 2 },
];

function renderHome(
  props: Partial<React.ComponentProps<typeof HomeView>> = {},
) {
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
      <TelemetryProvider>
        <HomeView {...defaultProps} />
      </TelemetryProvider>,
    ),
    props: defaultProps,
  };
}

describe('HomeView & AppCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a direct external launch link for web apps and an Inspector button for non-web apps without role="button" on cards', () => {
    const webApp = makeApp({
      id: 'docker:grafana:3000/tcp',
      name: 'Grafana',
      open_url: 'http://localhost:3000',
    });
    const dbApp = makeApp({
      id: 'docker:postgres:5432/tcp',
      name: 'Postgres',
      port: 5432,
      category_id: 'databases',
      open_url: '',
    });

    const onOpenDetail = vi.fn();
    renderHome({ apps: [webApp, dbApp], onOpenDetail });

    const launchLink = screen.getByRole('link', { name: /Grafana/i });
    expect(launchLink.getAttribute('href')).toBe('http://localhost:3000');
    expect(launchLink.getAttribute('target')).toBe('_blank');
    expect(launchLink.getAttribute('rel')).toBe('noopener noreferrer');

    const dbButton = screen.getByRole('button', { name: 'Postgres' });
    expect(dbButton.className).toContain('app-name-btn');
    fireEvent.click(dbButton);
    expect(onOpenDetail).toHaveBeenCalledWith(dbApp, 'overview');

    const cards = document.querySelectorAll('.app-card');
    expect(cards.length).toBe(2);
    cards.forEach((card) => {
      expect(card.getAttribute('role')).toBeNull();
    });
  });

  it('toggles Pin/Unpin in both directions via onTogglePin(app)', () => {
    const unpinned = makeApp({ id: 'app-unpinned', name: 'Portainer', pinned: false });
    const pinned = makeApp({ id: 'app-pinned', name: 'Gitea', port: 3001, pinned: true });
    const onTogglePin = vi.fn();

    renderHome({ apps: [unpinned, pinned], onTogglePin });

    const pinBtn = screen.getByRole('button', { name: 'Pin Portainer' });
    fireEvent.click(pinBtn);
    expect(onTogglePin).toHaveBeenCalledWith(unpinned);

    const pinnedSection = screen.getByRole('region', { name: /Pinned/i });
    const unpinBtn = within(pinnedSection).getByRole('button', { name: 'Unpin Gitea' });
    fireEvent.click(unpinBtn);
    expect(onTogglePin).toHaveBeenCalledWith(pinned);
  });

  it('does NOT render Attention Strip when all apps are healthy and tls_days_remaining is null', () => {
    const healthy = makeApp({
      status: 'up',
      has_tls: true,
      tls_expired: false,
      tls_days_remaining: null as unknown as number,
    });
    renderHome({ apps: [healthy], conflicts: [] });

    expect(screen.queryByRole('region', { name: /Attention/i })).toBeNull();
    expect(document.querySelector('.attention-banner')).toBeNull();
  });

  it('renders Attention Strip for conflicts, expiring/expired TLS, and down pinned apps with working Fix CTAs', () => {
    const conflictApp = makeApp({
      id: 'app-conflict',
      name: 'Nginx',
      port: 80,
      status: 'conflict',
    });
    const tlsApp = makeApp({
      id: 'app-tls',
      name: 'Traefik',
      port: 443,
      has_tls: true,
      tls_expired: false,
      tls_days_remaining: 10,
    });
    const downPinned = makeApp({
      id: 'app-down',
      name: 'Redis',
      port: 6379,
      status: 'down',
      pinned: true,
      open_url: '',
      category_id: 'databases',
    });
    const conflicts: ConflictItem[] = [{ port: 80, apps: ['Nginx', 'Caddy'], ids: ['app-conflict', 'caddy'] }];

    const onSelectNav = vi.fn();
    const onOpenDetail = vi.fn();

    renderHome({
      apps: [conflictApp, tlsApp, downPinned],
      conflicts,
      onSelectNav,
      onOpenDetail,
    });

    const banner = document.querySelector('.attention-banner');
    expect(banner).not.toBeNull();

    const fixConflictsBtn = screen.getByRole('button', { name: /Fix conflicts/i });
    fireEvent.click(fixConflictsBtn);
    expect(onSelectNav).toHaveBeenCalledWith('conflicts');

    const fixTlsBtn = screen.getByRole('button', { name: /Fix TLS/i });
    fireEvent.click(fixTlsBtn);
    expect(onOpenDetail).toHaveBeenCalledWith(tlsApp, 'network');
  });

  it('renders "No matching services" and "Reset filters" button when filtered to zero', () => {
    const onResetFilters = vi.fn();
    renderHome({
      apps: [],
      hasActiveFilters: true,
      onResetFilters,
    });

    expect(screen.getByText('No matching services')).toBeTruthy();
    const resetBtn = screen.getByRole('button', { name: 'Reset filters' });
    fireEvent.click(resetBtn);
    expect(onResetFilters).toHaveBeenCalledTimes(1);
  });

  it('supports quick actions (Logs, Inspect, Start/Stop) and hides Start/Stop when readOnly', () => {
    const dockerApp = makeApp({ id: 'docker:web:8080', name: 'Web', status: 'up', source: 'docker' });
    const onOpenDetail = vi.fn();
    const onStartStop = vi.fn();

    const { rerender } = render(
      <TelemetryProvider>
        <HomeView
          apps={[dockerApp]}
          categories={categories}
          onTogglePin={vi.fn()}
          onStartStop={onStartStop}
          onOpenDetail={onOpenDetail}
          onSelectNav={vi.fn()}
          onReorderApps={vi.fn()}
          onMoveCategory={vi.fn()}
        />
      </TelemetryProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Logs for Web' }));
    expect(onOpenDetail).toHaveBeenCalledWith(dockerApp, 'logs');

    fireEvent.click(screen.getByRole('button', { name: 'Inspect Web' }));
    expect(onOpenDetail).toHaveBeenCalledWith(dockerApp, 'overview');

    fireEvent.click(screen.getByRole('button', { name: 'Stop Web' }));
    expect(onStartStop).toHaveBeenCalledWith(dockerApp, 'stop');

    rerender(
      <TelemetryProvider>
        <HomeView
          apps={[dockerApp]}
          categories={categories}
          readOnly
          onTogglePin={vi.fn()}
          onStartStop={onStartStop}
          onOpenDetail={onOpenDetail}
          onSelectNav={vi.fn()}
          onReorderApps={vi.fn()}
          onMoveCategory={vi.fn()}
        />
      </TelemetryProvider>,
    );

    expect(screen.queryByRole('button', { name: 'Stop Web' })).toBeNull();
  });

  it('renders Uncategorized fallback group, supports collapsing, and handles drag reorder & cross-category move', () => {
    const a1 = makeApp({ id: 'a1', name: 'One', category_id: 'monitoring', sort_order: 0, pinned: true });
    const a2 = makeApp({ id: 'a2', name: 'Two', category_id: 'monitoring', sort_order: 1, pinned: true, port: 3001 });
    const orphan = makeApp({ id: 'a3', name: 'OrphanSvc', category_id: 'missing-cat', port: 9999 });

    const onReorderApps = vi.fn();
    const onMoveCategory = vi.fn();

    renderHome({
      apps: [a1, a2, orphan],
      onReorderApps,
      onMoveCategory,
    });

    // Uncategorized fallback ensures orphan never vanishes
    expect(screen.getByText('Uncategorized')).toBeTruthy();
    expect(screen.getByText('OrphanSvc')).toBeTruthy();

    // Drag a1 onto a2 inside Pinned section -> onReorderApps(['a2', 'a1'])
    const pinnedSection = screen.getByRole('region', { name: /Pinned/i });
    const cards = pinnedSection.querySelectorAll('.app-card');
    const dataTransfer = {
      data: {} as Record<string, string>,
      setData(k: string, v: string) { this.data[k] = v; },
      getData(k: string) { return this.data[k] || ''; },
    };
    fireEvent.dragStart(cards[0], { dataTransfer });
    fireEvent.dragOver(cards[1], { dataTransfer });
    fireEvent.drop(cards[1], { dataTransfer });
    expect(onReorderApps).toHaveBeenCalledWith(['a2', 'a1']);

    // Drag from Monitoring section to Development section -> onMoveCategory
    const monitoringSection = screen.getByRole('region', { name: /Monitoring/i });
    const monCard = monitoringSection.querySelector('.app-card')!;
    fireEvent.dragStart(monCard, { dataTransfer });
    const devSection = screen.getByRole('region', { name: /Development/i });
    fireEvent.dragOver(devSection, { dataTransfer });
    fireEvent.drop(devSection, { dataTransfer });
    expect(onMoveCategory).toHaveBeenCalledWith('a1', 'development');
  });

  it('isolates live TelemetryContext CPU/RAM updates to AppCardMetrics without re-rendering HomeView', () => {
    const app = makeApp({ id: 'docker:grafana:3000/tcp', cpu_percent: 1.0, ram_mb: 100 });
    let homeRenderCount = 0;

    const HomeObserver: React.FC = () => {
      homeRenderCount += 1;
      return (
        <HomeView
          apps={[app]}
          categories={categories}
          onTogglePin={vi.fn()}
          onStartStop={vi.fn()}
          onOpenDetail={vi.fn()}
          onSelectNav={vi.fn()}
          onReorderApps={vi.fn()}
          onMoveCategory={vi.fn()}
        />
      );
    };

    const Ticker: React.FC = () => {
      const { applyStatsTick } = useTelemetry();
      return (
        <button
          type="button"
          onClick={() =>
            applyStatsTick({
              app_metrics: { 'docker:grafana:3000/tcp': [42.5, 512, 900, 0] },
            })
          }
        >
          TickMetrics
        </button>
      );
    };

    render(
      <TelemetryProvider>
        <HomeObserver />
        <Ticker />
      </TelemetryProvider>,
    );

    const settled = homeRenderCount;
    fireEvent.click(screen.getByRole('button', { name: 'TickMetrics' }));

    expect(screen.getByText(/42\.5%/)).toBeTruthy();
    expect(screen.getByText(/512 MB/)).toBeTruthy();
    expect(homeRenderCount).toBe(settled);
  });

  it('filters by quick source/status pills and collapses/expands category sections', () => {
    const dockerUp = makeApp({ id: 'd1', name: 'DockerUp', source: 'docker', status: 'up', category_id: 'monitoring' });
    const hostDown = makeApp({ id: 'h1', name: 'HostDown', source: 'host', status: 'down', port: 9000, category_id: 'monitoring' });
    const customUp = makeApp({ id: 'c1', name: 'CustomUp', source: 'custom', status: 'up', port: 9001, category_id: 'development' });

    renderHome({ apps: [dockerUp, hostDown, customUp] });

    expect(screen.getByText('DockerUp')).toBeTruthy();
    expect(screen.getByText('HostDown')).toBeTruthy();
    expect(screen.getByText('CustomUp')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Running' }));
    expect(screen.getByText('DockerUp')).toBeTruthy();
    expect(screen.queryByText('HostDown')).toBeNull();
    expect(screen.getByText('CustomUp')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Host' }));
    expect(screen.queryByText('DockerUp')).toBeNull();
    expect(screen.getByText('HostDown')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('DockerUp')).toBeTruthy();
    expect(screen.getByText('HostDown')).toBeTruthy();

    // Collapse Monitoring section
    const monToggle = screen.getByRole('button', { name: /Monitoring/i });
    expect(monToggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(monToggle);
    expect(monToggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('DockerUp')).toBeNull();
  });

  it('shows inline Safe Mode unlock prompt on Start/Stop when safeMode=true and invokes onUnlockAndRun', () => {
    const dockerApp = makeApp({ id: 'docker:web:8080', name: 'Web', status: 'up', source: 'docker' });
    const onStartStop = vi.fn();
    const onUnlockAndRun = vi.fn((_label: string, fn: () => void) => fn());

    renderHome({
      apps: [dockerApp],
      safeMode: true,
      onStartStop,
      onUnlockAndRun,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Stop Web' }));
    expect(onStartStop).not.toHaveBeenCalled();

    const unlockBtn = screen.getByRole('button', { name: /Unlock Safe Mode \(5 min\) & Proceed/i });
    fireEvent.click(unlockBtn);

    expect(onUnlockAndRun).toHaveBeenCalledTimes(1);
    expect(onUnlockAndRun.mock.calls[0][0]).toBe('Stop Web');
    expect(onStartStop).toHaveBeenCalledWith(dockerApp, 'stop');
  });

  it('renders Docker daemon unreachable warning in Attention Strip with CTA and dismiss', () => {
    const onSelectNav = vi.fn();
    const onDismissDockerWarning = vi.fn();

    renderHome({
      apps: [makeApp()],
      dockerAvailable: false,
      dockerMessage: 'socket permission denied',
      onSelectNav,
      onDismissDockerWarning,
    });

    const banner = document.querySelector('.attention-banner');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('Docker daemon unreachable');
    expect(banner?.textContent).toContain('socket permission denied');

    fireEvent.click(screen.getByRole('button', { name: 'Check Stacks' }));
    expect(onSelectNav).toHaveBeenCalledWith('stacks');

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismissDockerWarning).toHaveBeenCalledTimes(1);
  });

  it('rejects non-pinned card drag over Pinned section and supports inline density & Services switch', () => {
    const pinnedApp = makeApp({ id: 'p1', name: 'PinnedOne', pinned: true, category_id: 'monitoring' });
    const unpinnedApp = makeApp({ id: 'u1', name: 'UnpinnedOne', pinned: false, port: 3005, category_id: 'monitoring' });
    const onReorderApps = vi.fn();
    const onSelectNav = vi.fn();

    renderHome({
      apps: [pinnedApp, unpinnedApp],
      onReorderApps,
      onSelectNav,
    });

    const dataTransfer = {
      data: {} as Record<string, string>,
      setData(k: string, v: string) { this.data[k] = v; },
      getData(k: string) { return this.data[k] || ''; },
    };

    const monitoringSection = screen.getByRole('region', { name: /Monitoring/i });
    const unpinnedCard = monitoringSection.querySelector('[data-app-id="u1"]')!;
    const pinnedSection = screen.getByRole('region', { name: /Pinned/i });
    const pinnedCard = pinnedSection.querySelector('[data-app-id="p1"]')!;

    fireEvent.dragStart(unpinnedCard, { dataTransfer });
    fireEvent.dragOver(pinnedCard, { dataTransfer });
    expect(pinnedCard.classList.contains('is-drop-target')).toBe(false);

    fireEvent.drop(pinnedCard, { dataTransfer });
    expect(onReorderApps).not.toHaveBeenCalled();

    // Density toggle & Services switch
    fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
    expect(document.querySelector('.home-view')?.getAttribute('data-density')).toBe('compact');

    fireEvent.click(screen.getByRole('button', { name: 'Services view' }));
    expect(onSelectNav).toHaveBeenCalledWith('services');
  });
});
