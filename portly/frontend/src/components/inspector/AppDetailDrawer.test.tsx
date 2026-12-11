import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppDetailDrawer } from './AppDetailDrawer';
import { AddAppModal } from '../AddAppModal';
import { ToastProvider } from '../Toast';
import { api } from '../../api';
import type { AppItem, Category } from '../../types';

vi.mock('../../api', () => ({
  api: {
    getAppDetail: vi.fn(),
    getAppLogs: vi.fn(),
    checkPort: vi.fn(),
    suggestPorts: vi.fn(),
    getProxyConfig: vi.fn(),
    getAppTls: vi.fn(),
    getAppCompose: vi.fn(),
    getAuditLogs: vi.fn(),
    getEvents: vi.fn(),
    patchApp: vi.fn(),
    saveCustomApp: vi.fn(),
    deleteCustomApp: vi.fn(),
    refreshFavicon: vi.fn(),
    startApp: vi.fn(),
    stopApp: vi.fn(),
    restartApp: vi.fn(),
    applyPortChange: vi.fn(),
    applyMultiPortChange: vi.fn(),
    rollbackPortChange: vi.fn(),
    execContainerCommand: vi.fn(),
    checkImageUpdate: vi.fn(),
    applyImageUpdate: vi.fn(),
    updateCustomApp: vi.fn(),
    executeComposeAction: vi.fn(),
    revealEnv: vi.fn(),
    updateSettings: vi.fn(),
    checkPreflight: vi.fn(),
    deployContainer: vi.fn(),
  },
}));

const mockedApi = vi.mocked(api);

const categories: Category[] = [
  { id: 'development', name: 'Development', color: '#7C93FF', mode: 'auto', sort_order: 0 },
  { id: 'infrastructure', name: 'Infrastructure', color: '#34D399', mode: 'auto', sort_order: 1 },
];

const baseCustomApp: AppItem = {
  id: 'custom:my-service',
  source: 'custom',
  name: 'My Custom API',
  port: 4100,
  proto: 'tcp',
  bind: '127.0.0.1',
  host: 'localhost',
  status: 'up',
  health: 'up',
  health_latency_ms: 14,
  category_id: 'development',
  category_mode: 'manual',
  tags: ['api', 'internal'],
  notes: 'Internal billing service',
  pinned: true,
  hidden: false,
  sort_order: 0,
  open_url: 'http://localhost:4100',
  local_only: true,
  cpu_percent: 2.5,
  ram_mb: 128,
  uptime_sec: 3600,
  start_cmd: 'node server.js',
  stop_cmd: 'auto',
  workdir: '/opt/my-service',
  log_file: '/opt/my-service/app.log',
  health_path: '/health',
  health_interval: 30,
  env: {
    API_SECRET: '********',
    NODE_ENV: 'production',
  },
};

const baseHostApp: AppItem = {
  id: 'host:uvicorn:8000',
  source: 'host',
  name: 'uvicorn',
  process_name: 'uvicorn',
  port: 8000,
  proto: 'tcp',
  bind: '127.0.0.1',
  status: 'up',
  category_id: 'development',
  category_mode: 'auto',
  tags: [],
  pinned: false,
  hidden: false,
  sort_order: 1,
  open_url: 'http://127.0.0.1:8000',
  local_only: true,
  cpu_percent: 0.8,
  ram_mb: 64,
  uptime_sec: 600,
  pid: 4242,
};

describe('AppDetailDrawer & AddAppModal (Task 13)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.getAppDetail.mockResolvedValue({
      app: baseCustomApp,
      health: { status: 'up', ok: true, latency_ms: 14, code: 200 },
      health_history: [
        { ts: 1700000000, ok: true, status: 'up', http_code: 200, latency_ms: 14 },
      ],
      docker_inspect: null,
    });
    mockedApi.getAppLogs.mockResolvedValue({
      lines: [
        'INFO Server started on :4100',
        'WARN Cache miss for session key',
        'ERROR Failed to reach upstream',
      ],
      count: 3,
    });
    mockedApi.checkPort.mockResolvedValue({ free: true, used_by: '' });
    mockedApi.getProxyConfig.mockResolvedValue({
      domain: 'my-custom-api.local',
      upstream_host: '127.0.0.1',
      port: 4100,
      router_name: 'my-custom-api',
      configs: {
        caddy: 'my-custom-api.local {\n  reverse_proxy 127.0.0.1:4100\n}',
        nginx: 'server { listen 80; }',
        traefik: '',
        traefik_yaml: 'http: {}',
        traefik_labels: 'traefik.enable=true',
        cloudflared: 'ingress:\n  - hostname: my-custom-api.local',
      },
    });
    mockedApi.getAppTls.mockResolvedValue({
      is_tls: false,
      expired: false,
      self_signed: false,
      san: [],
    });
    mockedApi.getAuditLogs.mockResolvedValue([]);
    mockedApi.deleteCustomApp.mockResolvedValue({ status: 'deleted', id: 'my-service' });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('opens directly on the Network & Ports tab when initialTab="network" is passed', async () => {
    render(
      <div id="portly-app-root">
        <ToastProvider>
          <AppDetailDrawer
            app={baseCustomApp}
            initialTab="network"
            onClose={vi.fn()}
            categories={categories}
            safeMode={false}
            onRefreshApps={vi.fn()}
          />
        </ToastProvider>
      </div>,
    );

    const networkTab = await screen.findByRole('tab', { name: /Network & Ports/i });
    expect(networkTab.getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByLabelText(/New Host Port/i)).toBeTruthy();
    expect(screen.getByLabelText(/Public \/ Tunnel URL/i)).toBeTruthy();
  });

  it('exposes Delete Custom App with ConfirmDialog in SettingsTab and hides/disables mutating controls when readOnly=true', async () => {
    const onClose = vi.fn();
    const onRefreshApps = vi.fn();

    const { unmount } = render(
      <div id="portly-app-root">
        <ToastProvider>
          <AppDetailDrawer
            app={baseCustomApp}
            initialTab="settings"
            onClose={onClose}
            categories={categories}
            safeMode={false}
            readOnly={false}
            onRefreshApps={onRefreshApps}
          />
        </ToastProvider>
      </div>,
    );

    const deleteBtn = await screen.findByRole('button', { name: /Delete Custom App/i });
    fireEvent.click(deleteBtn);

    const dialog = await screen.findByRole('dialog', { name: /Delete Custom App/i });
    expect(dialog).toBeTruthy();

    const confirmBtn = screen.getByRole('button', { name: /^Delete App$/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockedApi.deleteCustomApp).toHaveBeenCalledWith('custom:my-service');
    });

    unmount();

    render(
      <div id="portly-app-root">
        <ToastProvider>
          <AppDetailDrawer
            app={baseCustomApp}
            initialTab="settings"
            onClose={vi.fn()}
            categories={categories}
            safeMode={false}
            readOnly={true}
            onRefreshApps={vi.fn()}
          />
        </ToastProvider>
      </div>,
    );

    await screen.findByLabelText(/Display Name/i);
    expect(screen.queryByRole('button', { name: /Delete Custom App/i })).toBeNull();
    const saveSettingsBtn = screen.queryByRole('button', { name: /Save Settings/i }) as HTMLButtonElement | null;
    if (saveSettingsBtn) {
      expect(saveSettingsBtn.disabled).toBe(true);
    }
    expect((screen.getByLabelText(/Display Name/i) as HTMLInputElement).disabled).toBe(true);
  });

  it('handles invalid regex filter gracefully in LogsTerminalTab and compiles regex once per query', async () => {
    const originalRegExp = globalThis.RegExp;
    const compiledPatterns: string[] = [];
    const SpyRegExp = new Proxy(originalRegExp, {
      construct(target, args, newTarget) {
        compiledPatterns.push(String(args[0] ?? ''));
        return Reflect.construct(target, args, newTarget);
      },
    });
    vi.stubGlobal('RegExp', SpyRegExp);

    try {
      render(
        <div id="portly-app-root">
          <ToastProvider>
            <AppDetailDrawer
              app={baseCustomApp}
              initialTab="logs"
              onClose={vi.fn()}
              categories={categories}
              safeMode={false}
              onRefreshApps={vi.fn()}
            />
          </ToastProvider>
        </div>,
      );

      expect(await screen.findByText(/INFO Server started on :4100/)).toBeTruthy();

      const regexToggle = screen.getByRole('button', { name: /Toggle regex filter/i });
      fireEvent.click(regexToggle);

      const filterInput = screen.getByLabelText(/Filter logs/i);
      fireEvent.change(filterInput, { target: { value: '[unclosed(' } });

      expect(await screen.findByText(/Regex error:/i)).toBeTruthy();

      compiledPatterns.length = 0;
      fireEvent.change(filterInput, { target: { value: 'WARN|ERROR' } });

      await waitFor(() => {
        expect(screen.queryByText(/INFO Server started on :4100/)).toBeNull();
      });
      expect(screen.getByText(/WARN Cache miss for session key/)).toBeTruthy();
      expect(screen.getByText(/ERROR Failed to reach upstream/)).toBeTruthy();
      const warnOrErrCompiles = compiledPatterns.filter((p) => p === 'WARN|ERROR');
      expect(warnOrErrCompiles.length).toBe(1);
    } finally {
      vi.stubGlobal('RegExp', originalRegExp);
    }
  });

  it('fetches unredacted cmdline/cwd via getAppDetail on initialAdoptApp and debounces deploy port check without duplicate calls', async () => {
    mockedApi.getAppDetail.mockResolvedValue({
      app: {
        ...baseHostApp,
        cmdline: 'uvicorn main:app --host 127.0.0.1 --port 8000',
        cwd: '/srv/backend',
      },
      health: { status: 'up', ok: true, latency_ms: 5, code: 200 },
      health_history: [],
      docker_inspect: null,
    });

    render(
      <div id="portly-app-root">
        <ToastProvider>
          <AddAppModal
            onClose={vi.fn()}
            categories={categories}
            availableApps={[baseHostApp]}
            onAppAdded={vi.fn()}
            initialAdoptApp={baseHostApp}
          />
        </ToastProvider>
      </div>,
    );

    await waitFor(() => {
      expect(mockedApi.getAppDetail).toHaveBeenCalledWith('host:uvicorn:8000');
    });

    await waitFor(() => {
      expect((screen.getByLabelText(/Start command/i) as HTMLInputElement).value).toBe(
        'uvicorn main:app --host 127.0.0.1 --port 8000',
      );
      expect((screen.getByLabelText(/Working directory/i) as HTMLInputElement).value).toBe('/srv/backend');
    });

    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: /Deploy Container/i }));

    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    mockedApi.checkPort.mockClear();

    const deployPortInput = screen.getByLabelText(/Host Port/i);
    fireEvent.change(deployPortInput, { target: { value: '6380' } });

    expect(mockedApi.checkPort).toHaveBeenCalledTimes(0);
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(mockedApi.checkPort).toHaveBeenCalledTimes(1);
    expect(mockedApi.checkPort).toHaveBeenCalledWith(6380);
  });

  it('renders OverviewTab without hardcoded fake sparkline polylines and shows HistoryTab health rows', async () => {
    mockedApi.getAppDetail.mockResolvedValue({
      app: baseCustomApp,
      health: { status: 'degraded', ok: false, latency_ms: 215, code: 503, error: 'Upstream timeout' },
      health_history: [
        { ts: 1700000100, ok: false, status: 'degraded', http_code: 503, error: 'Upstream timeout', latency_ms: 215 },
      ],
      docker_inspect: null,
    });

    const { container } = render(
      <div id="portly-app-root">
        <ToastProvider>
          <AppDetailDrawer
            app={baseCustomApp}
            initialTab="overview"
            onClose={vi.fn()}
            categories={categories}
            safeMode={false}
            onRefreshApps={vi.fn()}
          />
        </ToastProvider>
      </div>,
    );

    expect(await screen.findByText('Upstream timeout')).toBeTruthy();
    expect(screen.getAllByText('2.5%').length).toBeGreaterThan(0);
    expect(screen.getAllByText('128 MB').length).toBeGreaterThan(0);
    expect(container.querySelector('.inspector-sparkline-svg polyline')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: /History/i }));
    expect(await screen.findByText('Health Check History')).toBeTruthy();
    expect(await screen.findByText('degraded')).toBeTruthy();
    expect(screen.getByText('503')).toBeTruthy();
    expect(screen.getByText('215 ms')).toBeTruthy();
  });

  it('clarifies Docker empty message when running containers already have published ports', () => {
    const dockerWithPort: AppItem = {
      ...baseHostApp,
      id: 'docker:grafana',
      source: 'docker',
      name: 'grafana',
      port: 3000,
    };

    render(
      <div id="portly-app-root">
        <ToastProvider>
          <AddAppModal
            onClose={vi.fn()}
            categories={categories}
            availableApps={[dockerWithPort]}
            onAppAdded={vi.fn()}
          />
        </ToastProvider>
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: /From Docker/i }));
    expect(screen.getByText(/All running containers already have published ports/i)).toBeTruthy();
  });

  it('preserves start_on_boot, update_cmd, custom_headers, and masked env secrets in SettingsTab', async () => {
    const richCustomApp: AppItem = {
      ...baseCustomApp,
      start_on_boot: true,
      update_cmd: 'git pull && npm run build',
      custom_headers: { 'X-Api-Key': '********' },
      env: { API_SECRET: '********', NODE_ENV: 'production' },
    };
    mockedApi.getAppDetail.mockResolvedValue({
      app: richCustomApp,
      health: { status: 'up', ok: true, latency_ms: 14, code: 200 },
      health_history: [],
      docker_inspect: null,
    });
    mockedApi.saveCustomApp.mockResolvedValue(richCustomApp);

    render(
      <div id="portly-app-root">
        <ToastProvider>
          <AppDetailDrawer
            app={richCustomApp}
            initialTab="settings"
            onClose={vi.fn()}
            categories={categories}
            safeMode={false}
            onRefreshApps={vi.fn()}
          />
        </ToastProvider>
      </div>,
    );

    const saveCustomBtn = await screen.findByRole('button', { name: /Save Custom Configuration/i });
    fireEvent.click(saveCustomBtn);

    await waitFor(() => {
      expect(mockedApi.saveCustomApp).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'custom:my-service',
          start_on_boot: true,
          update_cmd: 'git pull && npm run build',
          custom_headers: { 'X-Api-Key': '********' },
          env: { API_SECRET: '********', NODE_ENV: 'production' },
        }),
      );
    });
  });

  it('invokes onUnlockAndRun(label, action) when Safe Mode blocks lifecycle actions', async () => {
    const onUnlockAndRun = vi.fn(async (_label, action) => {
      await action();
    });
    mockedApi.restartApp.mockResolvedValue({ status: 'ok' });

    render(
      <div id="portly-app-root">
        <ToastProvider>
          <AppDetailDrawer
            app={baseCustomApp}
            initialTab="overview"
            onClose={vi.fn()}
            categories={categories}
            safeMode={true}
            onUnlockAndRun={onUnlockAndRun}
            onRefreshApps={vi.fn()}
          />
        </ToastProvider>
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    const unlockBtn = await screen.findByRole('button', { name: /Unlock Safe Mode \(5m\) & Proceed/i });
    fireEvent.click(unlockBtn);

    await waitFor(() => {
      expect(onUnlockAndRun).toHaveBeenCalledTimes(1);
      expect(typeof onUnlockAndRun.mock.calls[0][0]).toBe('string');
      expect(typeof onUnlockAndRun.mock.calls[0][1]).toBe('function');
      expect(mockedApi.restartApp).toHaveBeenCalledWith('custom:my-service');
    });
  });

  it('shows neutral checking banner during port debounce, normalizes localhost bind, and aborts logs on unmount', async () => {
    const appWithLocalhostBind: AppItem = {
      ...baseCustomApp,
      bind: 'localhost',
    };
    mockedApi.getAppDetail.mockResolvedValue({
      app: appWithLocalhostBind,
      health: { status: 'up', ok: true, latency_ms: 10, code: 200 },
      health_history: [],
      docker_inspect: null,
    });

    const { container, unmount } = render(
      <div id="portly-app-root">
        <ToastProvider>
          <AppDetailDrawer
            app={appWithLocalhostBind}
            initialTab="network"
            onClose={vi.fn()}
            categories={categories}
            safeMode={false}
            onRefreshApps={vi.fn()}
          />
        </ToastProvider>
      </div>,
    );

    const bindSelect = (await screen.findByLabelText(/Bind Address/i)) as HTMLSelectElement;
    expect(bindSelect.value).toBe('127.0.0.1');

    vi.useFakeTimers();
    const portInput = screen.getByLabelText(/New Host Port/i);
    fireEvent.change(portInput, { target: { value: '4200' } });

    const checkingBanner = screen.getByText(/Checking port availability…/i).closest('.inspector-banner');
    expect(checkingBanner).toBeTruthy();
    expect(checkingBanner?.classList.contains('is-success')).toBe(false);
    expect(checkingBanner?.classList.contains('is-danger')).toBe(false);
    expect(container.querySelector('.inspector-banner.is-success')).toBeNull();
    vi.useRealTimers();

    fireEvent.click(screen.getByRole('tab', { name: /Logs & Terminal/i }));
    await waitFor(() => {
      expect(mockedApi.getAppLogs).toHaveBeenCalled();
    });
    const lastCall = mockedApi.getAppLogs.mock.calls[mockedApi.getAppLogs.mock.calls.length - 1];
    const signal = lastCall[2] as AbortSignal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);

    unmount();
    expect(signal.aborted).toBe(true);
  });
});
