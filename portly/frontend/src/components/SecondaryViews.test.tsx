import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ToastProvider } from './Toast';
import { api } from '../api';
import { StacksView } from './StacksView';
import { ConflictsView } from './ConflictsView';
import { HistoryView } from './HistoryView';
import type { AppItem, ConflictItem } from '../types';

vi.mock('../api', () => ({
  api: {
    getComposeStacks: vi.fn(),
    executeStackAction: vi.fn(),
    getPortReservations: vi.fn(),
    suggestPorts: vi.fn(),
    getEvents: vi.fn(),
  },
}));

const mockedApi = vi.mocked(api);

const makeApp = (overrides: Partial<AppItem> = {}): AppItem => ({
  id: 'docker:a',
  source: 'docker',
  name: 'app-a',
  display_name: 'App A',
  port: 8080,
  proto: 'tcp',
  bind: '0.0.0.0',
  status: 'conflict',
  category_id: 'dev',
  category_mode: 'auto',
  tags: [],
  pinned: false,
  hidden: false,
  sort_order: 0,
  open_url: 'http://localhost:8080',
  local_only: false,
  cpu_percent: 1,
  ram_mb: 64,
  uptime_sec: 100,
  ...overrides,
});

describe('Secondary Views (Task 5.3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  describe('StacksView', () => {
    it('disables action buttons with tooltip when locked without unlock handler, and runs via Safe Mode when unlocked/allowed', async () => {
      mockedApi.getComposeStacks.mockResolvedValue({
        stacks: [
          {
            name: 'media',
            status: 'running',
            compose_source: 'portly',
            compose_yaml: 'services: {}',
            ports: [8096],
            containers_running: 1,
          } as any,
        ],
      });
      mockedApi.executeStackAction.mockResolvedValue({ status: 'success', message: 'restarted' } as any);

      const { rerender } = render(
        <ToastProvider>
          <StacksView safeMode={true} />
        </ToastProvider>,
      );

      const restartBtn = await screen.findByRole('button', { name: /Restart/i });
      expect((restartBtn as HTMLButtonElement).disabled).toBe(true);
      expect(restartBtn.getAttribute('title')).toMatch(/Safe Mode/i);

      const onUnlockAndRun = vi.fn((_label: string, fn: () => void | Promise<void>) => void fn());
      rerender(
        <ToastProvider>
          <StacksView safeMode={true} onUnlockAndRun={onUnlockAndRun} />
        </ToastProvider>,
      );

      const activeRestart = screen.getByRole('button', { name: /Restart/i });
      expect((activeRestart as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(activeRestart);
      expect(onUnlockAndRun).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(mockedApi.executeStackAction).toHaveBeenCalledWith('media', 'restart');
      });
    });
  });

  describe('ConflictsView', () => {
    it('shows No port conflicts empty state and conflict card with explanation and free port suggestion', async () => {
      mockedApi.getPortReservations.mockResolvedValue({ reservations: [] });
      mockedApi.suggestPorts.mockResolvedValue({ suggested: [8081, 8082] } as any);

      const { rerender } = render(
        <ToastProvider>
          <ConflictsView conflicts={[]} apps={[]} onOpenDetail={vi.fn()} onSelectNav={vi.fn()} />
        </ToastProvider>,
      );

      expect(screen.getByText('No port conflicts')).toBeTruthy();

      const conflict: ConflictItem = {
        port: 8080,
        proto: 'tcp',
        owners: ['App A', 'App B'],
        severity: 'error',
      } as any;
      const app1 = makeApp({ id: 'docker:a', name: 'a', display_name: 'Service A', container_name: 'cnt-a' });
      const app2 = makeApp({ id: 'host:b', source: 'host', name: 'b', display_name: 'Service B', pid: 4321 });

      rerender(
        <ToastProvider>
          <ConflictsView conflicts={[conflict]} apps={[app1, app2]} onOpenDetail={vi.fn()} onSelectNav={vi.fn()} />
        </ToastProvider>,
      );

      expect(screen.getByText(/Two apps use port 8080/i)).toBeTruthy();
      expect(screen.getByText('Service A')).toBeTruthy();
      expect(screen.getByText('Service B')).toBeTruthy();
      expect(await screen.findByText(/Suggested free port: :8081/i)).toBeTruthy();
    });
  });

  describe('HistoryView', () => {
    it('renders filter chips with counts and Since your last visit divider', () => {
      const nowSec = Math.floor(Date.now() / 1000);
      localStorage.setItem('portly.lastVisit', String((nowSec - 300) * 1000));

      const events = [
        { id: '1', ts: nowSec - 60, type: 'port_opened', message: 'Opened :3000', actor: 'discovery' },
        { id: '2', ts: nowSec - 600, type: 'port_closed', message: 'Closed :4000', actor: 'discovery' },
        { id: '3', ts: nowSec - 900, type: 'app_restart', message: 'Restarted Grafana', actor: 'admin' },
      ];

      render(<HistoryView events={events} />);

      expect(screen.getByRole('button', { name: /All.*3/i })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Opened.*1/i })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Closed.*1/i })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Actions.*1/i })).toBeTruthy();
      expect(screen.getByText(/Since your last visit/i)).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: /Closed.*1/i }));
      expect(screen.getByText('Closed :4000')).toBeTruthy();
      expect(screen.queryByText('Opened :3000')).toBeNull();
    });
  });
});
