import React, { useRef } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, waitFor, fireEvent } from '@testing-library/react';
import { api, resolveAppUrl } from '../api';
import { TelemetryProvider, useTelemetry } from './TelemetryContext';
import { AppsProvider, useApps } from './AppsContext';
import { usePortlyFilters } from '../hooks/usePortlyFilters';
import { useSafeMode } from '../hooks/useSafeMode';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import type { AppItem, StatsData } from '../types';

const makeStats = (cpuPercent: number): StatsData => ({
  cpu: { label: 'CPU', value: `${cpuPercent}%`, context: '4 cores', percent: cpuPercent, sparkline: '', history: [cpuPercent] },
  memory: { label: 'Memory', value: '4.0 GB', context: 'of 16 GB', percent: 25, sparkline: '', history: [25] },
  disk: { label: 'Disk', value: '50 GB', context: 'of 100 GB', percent: 50, sparkline: '', history: [50] },
  network: { label: 'Network', value: '1 MB/s', context: 'up 0.2 MB/s', sparkline: '', history: [1] },
  containers: { label: 'Containers', value: '2', context: 'running', sparkline: '', history: [2] },
  listening: { label: 'Listening', value: '3', context: '0 conflicts', sparkline: '', history: [3] },
  ts: Date.now() / 1000,
});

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
  open_url: 'http://127.0.0.1:3000',
  local_only: true,
  cpu_percent: 1.2,
  ram_mb: 128,
  uptime_sec: 100,
  ...overrides,
});

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  private listeners: Record<string, Array<(ev: MessageEvent) => void>> = {};
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, cb: (ev: MessageEvent) => void) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(cb);
  }

  removeEventListener(type: string, cb: (ev: MessageEvent) => void) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter((fn) => fn !== cb);
  }

  emitNamed(type: string, payload: unknown) {
    const ev = new MessageEvent(type, { data: JSON.stringify(payload) });
    for (const cb of this.listeners[type] || []) {
      cb(ev);
    }
  }

  emitMessage(payload: unknown) {
    if (this.onmessage) {
      this.onmessage(new MessageEvent('message', { data: JSON.stringify(payload) }));
    }
  }

  close() {
    this.closed = true;
  }
}

describe('api.ts Task 9 additions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exposes reorderApps, refreshFavicon, bulkAction unpin, and checkPreflight with ports[]', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'ok' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await api.reorderApps(['a1', 'a2']);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/apps/reorder',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ app_ids: ['a1', 'a2'] }),
      }),
    );

    await api.refreshFavicon('docker:app/1:80/tcp');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/apps/docker%3Aapp%2F1%3A80%2Ftcp/favicon/refresh',
      expect.objectContaining({ method: 'POST' }),
    );

    await api.bulkAction({ ids: ['a1'], action: 'unpin' });
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/apps/bulk',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ ids: ['a1'], action: 'unpin' }),
      }),
    );

    await api.checkPreflight({ ports: [8080, 9090] });
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      '/api/ports/preflight',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ ports: [8080, 9090] }),
      }),
    );
  });
});

describe('TelemetryContext and AppsContext decoupling', () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    vi.stubGlobal('EventSource', MockEventSource as unknown as typeof EventSource);
    vi.spyOn(api, 'getApps').mockResolvedValue({
      apps: [makeApp()],
      total: 1,
      conflicts: [],
      docker_status: { available: true, message: '' },
      last_scan: 1000,
    });
    vi.spyOn(api, 'getStats').mockResolvedValue(makeStats(12));
    vi.spyOn(api, 'getCategories').mockResolvedValue([]);
    vi.spyOn(api, 'getRules').mockResolvedValue([]);
    vi.spyOn(api, 'getViews').mockResolvedValue([]);
    vi.spyOn(api, 'getSettings').mockResolvedValue({});
    vi.spyOn(api, 'getEvents').mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does NOT re-render a useApps() consumer when TelemetryContext receives 3s stats ticks', async () => {
    const appsRenderCount = { current: 0 };

    const AppsConsumer: React.FC = () => {
      const { apps, initialLoading } = useApps();
      const renders = useRef(0);
      renders.current += 1;
      appsRenderCount.current = renders.current;
      return <div data-testid="apps-state">{initialLoading ? 'loading' : `apps:${apps.length}`}</div>;
    };

    const TelemetryConsumer: React.FC = () => {
      const { stats, appMetrics, applyStatsTick } = useTelemetry();
      const cpu = stats?.cpu.percent ?? 0;
      const appCpu = appMetrics['docker:grafana:3000/tcp']?.cpu_percent ?? 0;
      return (
        <div>
          <span data-testid="telemetry-cpu">{cpu}</span>
          <span data-testid="telemetry-app-cpu">{appCpu}</span>
          <button
            type="button"
            onClick={() =>
              applyStatsTick({
                stats: makeStats(55),
                last_scan: 2000,
                app_metrics: { 'docker:grafana:3000/tcp': [9.5, 256, 300, 1] },
              })
            }
          >
            Tick
          </button>
        </div>
      );
    };

    render(
      <TelemetryProvider>
        <AppsProvider>
          <AppsConsumer />
          <TelemetryConsumer />
        </AppsProvider>
      </TelemetryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('apps-state').textContent).toBe('apps:1');
    });

    const settledAppsRenders = appsRenderCount.current;

    // 1) Direct TelemetryContext tick
    fireEvent.click(screen.getByText('Tick'));
    expect(screen.getByTestId('telemetry-cpu').textContent).toBe('55');
    expect(screen.getByTestId('telemetry-app-cpu').textContent).toBe('9.5');
    expect(appsRenderCount.current).toBe(settledAppsRenders);

    // 2) SSE named `stats` event
    const es = MockEventSource.instances[0];
    expect(es).toBeDefined();
    act(() => {
      es.emitNamed('stats', {
        stats: makeStats(77),
        last_scan: 2003,
        app_metrics: { 'docker:grafana:3000/tcp': [14.2, 300, 303, 0] },
      });
    });
    expect(screen.getByTestId('telemetry-cpu').textContent).toBe('77');
    expect(screen.getByTestId('telemetry-app-cpu').textContent).toBe('14.2');
    expect(appsRenderCount.current).toBe(settledAppsRenders);

    // 3) Legacy message event with type: 'stats'
    act(() => {
      es.emitMessage({
        type: 'stats',
        stats: makeStats(88),
        last_scan: 2006,
      });
    });
    expect(screen.getByTestId('telemetry-cpu').textContent).toBe('88');
    expect(appsRenderCount.current).toBe(settledAppsRenders);

    // 4) Structural `snapshot` event DOES update AppsContext
    act(() => {
      es.emitNamed('snapshot', {
        apps: [makeApp(), makeApp({ id: 'host:vite:5173', name: 'Vite', port: 5173, source: 'host' })],
        conflicts: [],
      });
    });
    expect(screen.getByTestId('apps-state').textContent).toBe('apps:2');
    expect(appsRenderCount.current).toBe(settledAppsRenders + 1);
  });

  it('caps TelemetryContext cpuHistory ring buffer at 30 samples', () => {
    let latest!: ReturnType<typeof useTelemetry>;
    const Harness: React.FC = () => {
      latest = useTelemetry();
      return <div data-testid="len">{latest.cpuHistory.length}</div>;
    };
    render(
      <TelemetryProvider>
        <Harness />
      </TelemetryProvider>,
    );
    act(() => {
      for (let i = 0; i < 40; i += 1) {
        latest.applyStatsTick({ stats: makeStats(i) });
      }
    });
    expect(latest.cpuHistory).toHaveLength(30);
    expect(latest.cpuHistory[0]).toBe(10);
    expect(latest.cpuHistory[29]).toBe(39);
  });

  it('closes EventSource when hidden and reopens once with one refresh when visible', async () => {
    const setVis = (state: 'visible' | 'hidden') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
    };
    setVis('visible');

    const getAppsSpy = vi.spyOn(api, 'getApps');
    const Harness: React.FC = () => {
      const { initialLoading } = useApps();
      return <div data-testid="ready">{initialLoading ? 'loading' : 'ready'}</div>;
    };

    render(
      <TelemetryProvider>
        <AppsProvider>
          <Harness />
        </AppsProvider>
      </TelemetryProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('ready').textContent).toBe('ready'));
    expect(MockEventSource.instances).toHaveLength(1);
    const firstEs = MockEventSource.instances[0];
    const initialGetAppsCalls = getAppsSpy.mock.calls.length;

    // Hide tab -> EventSource must close immediately
    act(() => {
      setVis('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(firstEs.closed).toBe(true);
    expect(MockEventSource.instances).toHaveLength(1);

    // Show tab -> one refresh + one new EventSource (no duplicate listeners)
    await act(async () => {
      setVis('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(MockEventSource.instances).toHaveLength(2);
    expect(getAppsSpy.mock.calls.length).toBe(initialGetAppsCalls + 1);

    setVis('visible');
  });

  it('reorderApps rollback restores only sort_order and preserves concurrent app updates', async () => {
    let rejectReorder!: (err: Error) => void;
    vi.spyOn(api, 'reorderApps').mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectReorder = reject;
        }),
    );

    vi.spyOn(api, 'getApps').mockResolvedValue({
      apps: [
        makeApp({ id: 'a1', name: 'App One', sort_order: 0 }),
        makeApp({ id: 'a2', name: 'App Two', port: 3001, sort_order: 1 }),
      ],
      total: 2,
      conflicts: [],
      docker_status: { available: true, message: '' },
      last_scan: 1000,
    });

    let ctx!: ReturnType<typeof useApps>;
    const Harness: React.FC = () => {
      ctx = useApps();
      return <div data-testid="apps-loaded">{ctx.initialLoading ? 'loading' : 'ready'}</div>;
    };

    render(
      <TelemetryProvider>
        <AppsProvider>
          <Harness />
        </AppsProvider>
      </TelemetryProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('apps-loaded').textContent).toBe('ready'));

    let reorderPromise!: Promise<void>;
    act(() => {
      reorderPromise = ctx.reorderApps(['a2', 'a1']).catch(() => {});
    });

    // Optimistic order applied
    expect(ctx.apps.find((a) => a.id === 'a2')?.sort_order).toBe(0);
    expect(ctx.apps.find((a) => a.id === 'a1')?.sort_order).toBe(1);

    // Concurrent SSE/mutation update changes a1's name and adds a3 while reorder is in-flight
    act(() => {
      ctx.setAppsState((prev) => [
        ...prev.map((a) => (a.id === 'a1' ? { ...a, name: 'App One Renamed' } : a)),
        makeApp({ id: 'a3', name: 'App Three', port: 3002, sort_order: 2 }),
      ]);
    });

    await act(async () => {
      rejectReorder(new Error('Reorder failed'));
      await reorderPromise;
    });

    // Rollback restored original sort_order without clobbering concurrent rename or added app
    expect(ctx.apps.find((a) => a.id === 'a1')).toMatchObject({
      name: 'App One Renamed',
      sort_order: 0,
    });
    expect(ctx.apps.find((a) => a.id === 'a2')?.sort_order).toBe(1);
    expect(ctx.apps.find((a) => a.id === 'a3')?.name).toBe('App Three');
  });
});

describe('usePortlyFilters', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses a single categoryFilter, matches IPv6 :: / [::] in Exposed, and persists preferences', async () => {
    const updateSpy = vi.spyOn(api, 'updateSettings').mockResolvedValue({});

    const sampleApps: AppItem[] = [
      makeApp({ id: 'a1', name: 'Dev API', category_id: 'development', bind: '::', port: 8000 }),
      makeApp({ id: 'a2', name: 'Postgres', category_id: 'databases', bind: '[::]', port: 5432 }),
      makeApp({ id: 'a3', name: 'Local Tool', category_id: 'development', bind: '127.0.0.1', port: 3001 }),
    ];

    let latest!: ReturnType<typeof usePortlyFilters>;
    const Harness: React.FC = () => {
      latest = usePortlyFilters({ apps: sampleApps });
      return <div data-testid="count">{latest.filteredApps.length}</div>;
    };

    render(<Harness />);
    expect(latest.filteredApps).toHaveLength(3);
    expect(latest.hasActiveFilters).toBe(false);

    // Single categoryFilter: switching dev -> databases does NOT AND to zero
    act(() => latest.selectView('dev'));
    expect(latest.categoryFilter).toBe('development');
    expect(latest.filteredApps.map((a) => a.id)).toEqual(['a3', 'a1']);

    act(() => latest.setCategoryFilter('databases'));
    expect(latest.categoryFilter).toBe('databases');
    expect(latest.filteredApps.map((a) => a.id)).toEqual(['a2']);
    expect(latest.hasActiveFilters).toBe(true);

    // Exposed preset matches :: and [::] (and 0.0.0.0)
    act(() => latest.selectView('exposed'));
    expect(latest.filteredApps.map((a) => a.id)).toEqual(['a2', 'a1']);
    expect(latest.viewCounts.exposed).toBe(2);
    expect(latest.hasActiveFilters).toBe(true);

    // resetFilters restores all
    act(() => latest.resetFilters());
    expect(latest.hasActiveFilters).toBe(false);
    expect(latest.filteredApps).toHaveLength(3);

    // Persists default_nav, view_type, visible_fields, group_by, sort_by via api.updateSettings
    act(() => {
      latest.setDefaultNav('services');
      latest.setViewType('grid');
      latest.toggleField('uptime');
      latest.setGroupBy('category');
      latest.setSortBy('name');
    });

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith({ default_nav: 'services' });
      expect(updateSpy).toHaveBeenCalledWith({ view_type: 'grid' });
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ visible_fields: expect.stringContaining('"uptime":false') }),
      );
      expect(updateSpy).toHaveBeenCalledWith({ group_by: 'category' });
      expect(updateSpy).toHaveBeenCalledWith({ sort_by: 'name' });
    });
  });

  it('supports positional (apps, activeNav) call signature and swallows failed updateSettings cleanly', async () => {
    vi.spyOn(api, 'updateSettings').mockRejectedValue(new Error('Network down'));
    const sampleApps: AppItem[] = [
      makeApp({ id: 'd1', source: 'docker', port: 8080 }),
      makeApp({ id: 'h1', source: 'host', port: 9000 }),
    ];

    let latest!: ReturnType<typeof usePortlyFilters>;
    const Harness: React.FC = () => {
      latest = usePortlyFilters(sampleApps, 'docker');
      return <div />;
    };

    render(<Harness />);
    expect(latest.filteredApps.map((a) => a.id)).toEqual(['d1']);

    // Should not trigger an unhandled rejection when updateSettings rejects
    act(() => {
      latest.setSortBy('name');
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(latest.sortBy).toBe('name');
  });
});

describe('useSafeMode and useKeyboardShortcuts', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('queues pendingAction via requestAction when Safe Mode is locked and executes it on unlockAndRun', async () => {
    vi.spyOn(api, 'updateSettings').mockResolvedValue({});
    const actionFn = vi.fn();

    let safeState!: ReturnType<typeof useSafeMode>;
    const Harness: React.FC = () => {
      safeState = useSafeMode({ initialSafeMode: true });
      return <div data-testid="safe">{String(safeState.safeMode)}</div>;
    };

    render(<Harness />);
    act(() => {
      safeState.requestAction('Restart Grafana', actionFn);
    });

    expect(actionFn).not.toHaveBeenCalled();
    expect(safeState.pendingAction?.label).toBe('Restart Grafana');

    await act(async () => {
      await safeState.unlockAndRun(300);
    });

    expect(safeState.safeMode).toBe(false);
    expect(safeState.unlockCountdown).toBe(300);
    expect(safeState.pendingAction).toBeNull();
    expect(actionFn).toHaveBeenCalledTimes(1);
  });

  it('counts down auto-relock once without double-toasts or tight retry loops on failure', async () => {
    vi.useFakeTimers();
    const updateSpy = vi.spyOn(api, 'updateSettings').mockResolvedValue({});
    const notify = {
      success: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
    };

    let safeState!: ReturnType<typeof useSafeMode>;
    const Harness: React.FC = () => {
      safeState = useSafeMode({ initialSafeMode: true, onNotify: notify });
      return <div />;
    };

    render(<Harness />);

    await act(async () => {
      await safeState.toggleSafeMode(false, 3);
    });
    expect(safeState.safeMode).toBe(false);
    expect(safeState.unlockCountdown).toBe(3);

    // Tick 1s -> 2s -> 1s -> 0 (auto-relock)
    await act(async () => {
      vi.advanceTimersByTime(3000);
      await Promise.resolve();
    });

    expect(safeState.safeMode).toBe(true);
    expect(safeState.unlockCountdown).toBeNull();
    // Single auto-relock info toast, NO duplicate success toast
    expect(notify.info).toHaveBeenCalledTimes(1);
    expect(notify.success).not.toHaveBeenCalled();

    // If auto-relock updateSettings fails, it must restore safeMode=false, keep unlockCountdown=null, and not retry in a loop
    updateSpy.mockClear();
    notify.error.mockClear();
    await act(async () => {
      await safeState.toggleSafeMode(false, 2);
    });
    updateSpy.mockClear();
    updateSpy.mockRejectedValueOnce(new Error('Server unavailable'));

    // Reach countdown 0 and flush microtasks for the failed auto-relock call
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(safeState.safeMode).toBe(false);
    expect(safeState.unlockCountdown).toBeNull();
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(notify.error).toHaveBeenCalledTimes(1);

    // Advance another 5000ms and assert auto-relock is NOT retried in a loop
    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(notify.error).toHaveBeenCalledTimes(1);
  });

  it('dispatches global shortcuts and ignores Ctrl/Cmd/Alt combos and Esc-cancelled chords', () => {
    const onToggleCommandPalette = vi.fn();
    const onToggleShortcutsModal = vi.fn();
    const onToggleKioskMode = vi.fn();
    const onEscape = vi.fn();
    const onFocusSearch = vi.fn();
    const onChangeViewType = vi.fn();
    const onNavigate = vi.fn();

    const Harness: React.FC = () => {
      useKeyboardShortcuts({
        onToggleCommandPalette,
        onToggleShortcutsModal,
        onToggleKioskMode,
        onEscape,
        onFocusSearch,
        onChangeViewType,
        onNavigate,
      });
      return <div />;
    };

    render(<Harness />);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(onToggleCommandPalette).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: '/' });
    expect(onFocusSearch).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: '?' });
    expect(onToggleShortcutsModal).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'K', shiftKey: true });
    expect(onToggleKioskMode).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onEscape).toHaveBeenCalledTimes(1);

    // Modifier combos after `g` must NOT trigger chords
    fireEvent.keyDown(window, { key: 'g' });
    fireEvent.keyDown(window, { key: 'c', ctrlKey: true });
    fireEvent.keyDown(window, { key: 't', metaKey: true });
    fireEvent.keyDown(window, { key: '/', altKey: true });
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onChangeViewType).not.toHaveBeenCalled();
    expect(onFocusSearch).toHaveBeenCalledTimes(1);

    // Escape resets pending `g` chord
    fireEvent.keyDown(window, { key: 'g' });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'g' });
    expect(onChangeViewType).not.toHaveBeenCalled();

    // Clean `g` + `g` triggers grid view
    fireEvent.keyDown(window, { key: 'g' });
    expect(onChangeViewType).toHaveBeenCalledWith('grid');
  });
});

describe('resolveAppUrl (Task 2.4)', () => {
  const origLocation = window.location;
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: origLocation });
  });

  const setHostname = (hostname: string) => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...origLocation, hostname },
    });
  };

  it('rewrites local hosts to browser hostname, preserves url_override, and clears non-web open_url', () => {
    setHostname('192.168.1.20');
    expect(resolveAppUrl(makeApp({ open_url: 'http://localhost:8096', is_web: true })).open_url).toBe(
      'http://192.168.1.20:8096',
    );
    expect(resolveAppUrl(makeApp({ open_url: 'https://0.0.0.0:8443', is_web: true })).open_url).toBe(
      'https://192.168.1.20:8443',
    );
    expect(
      resolveAppUrl(makeApp({ open_url: 'http://localhost:8096', url_override: 'http://localhost:8096', is_web: true }))
        .open_url,
    ).toBe('http://localhost:8096');
    expect(resolveAppUrl(makeApp({ open_url: 'http://localhost:5432', is_web: false })).open_url).toBe('');

    setHostname('localhost');
    const local = makeApp({ open_url: 'http://localhost:8096', is_web: true });
    expect(resolveAppUrl(local).open_url).toBe('http://localhost:8096');
  });
});
