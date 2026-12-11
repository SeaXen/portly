import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UserManagementDrawer } from './UserManagementDrawer';
import { AppDetailDrawer } from './inspector/AppDetailDrawer';
import { AddAppModal } from './AddAppModal';
import { ConflictsView } from './ConflictsView';
import { CustomizeDrawer } from './CustomizeDrawer';
import { StacksView } from './StacksView';
import { SystemDrawer } from './SystemDrawer';
import { App } from '../App';
import { ToastProvider } from './Toast';
import { api } from '../api';
import type { AppItem } from '../types';

vi.mock('../api', () => ({
  resolveAppUrl: (app: AppItem) => app,
  api: {
    listUsers: vi.fn(),
    getAuditLogs: vi.fn(),
    getAppLogs: vi.fn(),
    checkPort: vi.fn(),
    getAppDetail: vi.fn(),
    checkPreflight: vi.fn(),
    getPortReservations: vi.fn(),
    getComposeStacks: vi.fn(),
    getApps: vi.fn(),
    getStats: vi.fn(),
    getSystemStats: vi.fn(),
    getDockerSystemDf: vi.fn(),
    getCategories: vi.fn(),
    getRules: vi.fn(),
    getViews: vi.fn(),
    getSettings: vi.fn(),
    getEvents: vi.fn(),
    getAppTls: vi.fn(),
    getAppMetricsHistory: vi.fn(),
    getProxyConfig: vi.fn(),
    getPortSnapshots: vi.fn(),
    updateSettings: vi.fn(),
  },
}));

const listUsers = vi.mocked(api.listUsers);
const getAuditLogs = vi.mocked(api.getAuditLogs);
const getAppLogs = vi.mocked(api.getAppLogs);
const checkPort = vi.mocked(api.checkPort);
const getAppDetail = vi.mocked(api.getAppDetail);
const checkPreflight = vi.mocked(api.checkPreflight);
const getPortReservations = vi.mocked(api.getPortReservations);
const getComposeStacks = vi.mocked(api.getComposeStacks);
const getApps = vi.mocked(api.getApps);
const getStats = vi.mocked(api.getStats);
const getSystemStats = vi.mocked(api.getSystemStats);
const getDockerSystemDf = vi.mocked(api.getDockerSystemDf);
const getCategories = vi.mocked(api.getCategories);
const getRules = vi.mocked(api.getRules);
const getViews = vi.mocked(api.getViews);
const getSettings = vi.mocked(api.getSettings);
const getEvents = vi.mocked(api.getEvents);
const getAppTls = vi.mocked(api.getAppTls);
const getProxyConfig = vi.mocked(api.getProxyConfig);

const baseHostApp: AppItem = {
  id: 'host:python:9000',
  name: 'Local Worker',
  port: 9000,
  proto: 'tcp',
  bind: '127.0.0.1',
  source: 'host',
  category_id: 'development',
  category_mode: 'auto',
  tags: [],
  pinned: false,
  hidden: false,
  sort_order: 0,
  status: 'up',
  local_only: true,
  open_url: 'http://127.0.0.1:9000',
  cpu_percent: 1.2,
  ram_mb: 32,
  uptime_sec: 120,
};

describe('Final pre-Docker regression fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listUsers.mockResolvedValue([]);
    getAppLogs.mockResolvedValue({ lines: [], count: 0 });
    checkPort.mockResolvedValue({ free: true, used_by: '' });
    getPortReservations.mockResolvedValue({ reservations: [] });
    getComposeStacks.mockResolvedValue({
      stacks: [
        {
          name: 'demo-stack',
          compose_yaml: 'services:\n  web:\n    image: nginx:alpine\n',
          status: 'running',
          containers_running: 1,
          ports: [8080],
          created_at: 0,
          updated_at: 0,
        },
      ],
    });
    getApps.mockResolvedValue({
      apps: [baseHostApp],
      total: 1,
      conflicts: [],
      docker_status: { available: true, message: '' },
      last_scan: Date.now() / 1000,
    });
    getStats.mockResolvedValue({} as any);
    getSystemStats.mockResolvedValue({
      hostname: 'portly-host',
      platform: 'Linux',
      uptime: '2d',
      cpu_per_core: [12, 18],
      memory: { used_gb: 4, total_gb: 16, percent: 25 },
      swap: { used_gb: 0, total_gb: 2, percent: 0 },
      disks: [{ mountpoint: '/', device: '/dev/sda1', used_gb: 20, total_gb: 100, percent: 20 }],
      interfaces: [{ name: 'eth0', ip: '10.0.0.2' }],
    } as any);
    getDockerSystemDf.mockResolvedValue({ available: false } as any);
    getCategories.mockResolvedValue([
      { id: 'development', name: 'Development', color: '#8C9EFF', sort_order: 0, mode: 'auto' },
    ]);
    getRules.mockResolvedValue([]);
    getViews.mockResolvedValue([]);
    getSettings.mockResolvedValue({});
    getEvents.mockResolvedValue([]);
    getAppTls.mockResolvedValue({ available: false } as any);
    getProxyConfig.mockResolvedValue({ configs: { caddy: '', nginx: '', traefik: '', cloudflared: '' } } as any);
  });

  it('renders audit log timestamps from the backend ts field', async () => {
    const sampleTs = 1700000000;
    const expectedTsText = new Date(sampleTs * 1000).toLocaleString();
    getAuditLogs.mockResolvedValue([
      { id: 1, type: 'auth.login', ts: sampleTs, message: 'Admin logged in', actor: 'admin' },
    ]);

    render(
      <div id="portly-app-root">
        <ToastProvider>
          <UserManagementDrawer isOpen={true} onClose={vi.fn()} currentUser={{ username: 'admin' }} />
        </ToastProvider>
      </div>,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Audit Logs' }));

    expect(await screen.findByText('Admin logged in')).toBeTruthy();
    expect(screen.getByText(expectedTsText)).toBeTruthy();
  });

  it('preserves equals signs in env values and disables port remap on host processes', async () => {
    getAppDetail.mockResolvedValue({
      app: {
        ...baseHostApp,
        env: {
          DATABASE_URL: 'postgres://user:pass@localhost:5432/db?sslmode=require',
        },
      },
      health_history: [],
      docker_inspect: null,
    } as any);

    render(
      <div id="portly-app-root">
        <ToastProvider>
          <AppDetailDrawer
            app={baseHostApp}
            onClose={vi.fn()}
            categories={[]}
            safeMode={false}
            onRefreshApps={vi.fn()}
          />
        </ToastProvider>
      </div>,
    );

    expect(
      await screen.findByText('postgres://user:pass@localhost:5432/db?sslmode=require'),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Network & Ports' }));
    const applyBtn = (await screen.findByRole(
      'button',
      { name: 'Apply and recreate' },
      { timeout: 4000 },
    )) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);
    expect(screen.getByRole('note')).toBeTruthy();
  });

  it('remaps only matching standalone port tokens without corrupting substrings', async () => {
    checkPreflight.mockResolvedValue({
      checked_ports: [80],
      has_collision: true,
      collisions: [
        {
          port: 80,
          proto: 'tcp',
          service_name: 'host-nginx',
          source: 'host',
        },
      ],
      details: [
        {
          requested_port: 80,
          free: false,
          suggested_port: 8081,
        },
      ],
    } as any);

    render(
      <div id="portly-app-root">
        <ToastProvider>
          <AddAppModal
            onClose={vi.fn()}
            categories={[]}
            availableApps={[]}
            onAppAdded={vi.fn()}
          />
        </ToastProvider>
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Preflight Collision Check/i }));
    const textarea = screen.getByLabelText(/Command Line Invocation/i) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'docker run -d -p 80:8080 nginx' } });

    fireEvent.click(screen.getByRole('button', { name: 'Run Preflight Check' }));
    const remapBtn = await screen.findByRole('button', { name: /Use Free :8081/i });
    fireEvent.click(remapBtn);

    expect(textarea.value).toBe('docker run -d -p 8081:8080 nginx');
  });

  it('defaults App to HomeView and sets --user-accent without inline --accent override', async () => {
    render(
      <div id="portly-app-root">
        <ToastProvider>
          <App user={{ username: 'admin', role: 'admin' }} onLogout={vi.fn()} />
        </ToastProvider>
      </div>,
    );

    await waitFor(() => {
      expect(document.querySelector('.home-view')).toBeTruthy();
    });
    expect(document.documentElement.style.getPropertyValue('--user-accent')).toBe('#7C93FF');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('');
  });

  it('opens AppDetailDrawer on initialTab="network" from ConflictsView Fix Port button', async () => {
    const onOpenDetail = vi.fn();
    render(
      <div id="portly-app-root">
        <ToastProvider>
          <ConflictsView
            conflicts={[{ port: 9000, proto: 'tcp', apps: ['Local Worker'] } as any]}
            apps={[baseHostApp]}
            onOpenDetail={onOpenDetail}
            onSelectNav={vi.fn()}
          />
        </ToastProvider>
      </div>,
    );

    const fixBtn = await screen.findByRole('button', { name: /Fix Port/i });
    fireEvent.click(fixBtn);
    expect(onOpenDetail).toHaveBeenCalledWith(baseHostApp, 'network');
  });

  it('reverts edited YAML when Cancel is clicked in StacksView', async () => {
    render(
      <div id="portly-app-root">
        <ToastProvider>
          <StacksView safeMode={false} />
        </ToastProvider>
      </div>,
    );

    const editBtn = await screen.findByRole('button', { name: /Edit YAML/i });
    fireEvent.click(editBtn);

    const yamlInput = screen.getByLabelText('docker-compose.yml definition') as HTMLTextAreaElement;
    fireEvent.change(yamlInput, { target: { value: 'modified: true' } });
    expect(yamlInput.value).toBe('modified: true');

    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    fireEvent.click(cancelBtn);

    await waitFor(() => {
      const reverted = screen.getByLabelText('docker-compose.yml definition') as HTMLTextAreaElement;
      expect(reverted.readOnly).toBe(true);
      expect(reverted.value).toContain('nginx:alpine');
    });
  });

  it('renders 60-point CPU, Memory, Disk, and Network sparklines in SystemDrawer', async () => {
    const telemetryStats = {
      cpu: { label: 'CPU', value: '18%', context: '', sparkline: '0,18 30,10 60,14', percent: 18 },
      memory: { label: 'RAM', value: '25%', context: '', sparkline: '0,15 30,15 60,15', percent: 25 },
      disk: { label: 'DISK', value: '20%', context: '', sparkline: '0,16 30,16 60,16', percent: 20 },
      network: { label: 'NET', value: '1.2 MB/s', context: '', sparkline: '0,20 30,8 60,12' },
    } as any;

    render(
      <div id="portly-app-root">
        <ToastProvider>
          <SystemDrawer onClose={vi.fn()} telemetryStats={telemetryStats} />
        </ToastProvider>
      </div>,
    );

    expect(await screen.findByLabelText('CPU 60-point sparkline')).toBeTruthy();
    expect(screen.getByLabelText('Memory 60-point sparkline')).toBeTruthy();
    expect(screen.getByLabelText('Disk 60-point sparkline')).toBeTruthy();
    expect(screen.getByLabelText('Network 60-point sparkline')).toBeTruthy();
  });

  it('renders live accent contrast preview with WCAG ratio in CustomizeDrawer', async () => {
    render(
      <div id="portly-app-root">
        <ToastProvider>
          <CustomizeDrawer
            onClose={vi.fn()}
            viewType="table"
            onChangeViewType={vi.fn()}
            theme="dark"
            onChangeTheme={vi.fn()}
            density="compact"
            onChangeDensity={vi.fn()}
            groupBy="none"
            onChangeGroupBy={vi.fn()}
            sortBy="port"
            onChangeSortBy={vi.fn()}
            categories={[]}
            rules={[]}
            onRulesUpdated={vi.fn()}
            accent="#7C93FF"
            onChangeAccent={vi.fn()}
            visibleFields={{}}
            onToggleField={vi.fn()}
          />
        </ToastProvider>
      </div>,
    );

    const preview = await screen.findByLabelText('Live accent contrast preview');
    expect(preview.textContent).toContain('AA Pass');
    expect(preview.textContent).toContain(':1');
  });
});
