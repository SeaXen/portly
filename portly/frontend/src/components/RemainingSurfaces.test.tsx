import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ToastProvider } from './Toast';
import { api } from '../api';
import { THEMES } from '../theme/themes';
import { LoginScreen } from './LoginScreen';
import { SetupScreen } from './SetupScreen';
import { CustomizeDrawer } from './CustomizeDrawer';
import { UserManagementDrawer } from './UserManagementDrawer';
import { parseAddTarget } from './AddAppModal';

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    exportUrl: vi.fn(() => '/api/export?format=json'),
    importBackup: vi.fn(),
    listUsers: vi.fn(),
    getAuditLogs: vi.fn(),
    getAppDetail: vi.fn(),
  },
}));

const mockedApi = vi.mocked(api);

describe('Remaining Surfaces (Task 5.3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.getSettings.mockResolvedValue({
      webhook_url: '',
      webhook_type: 'generic',
      webhook_enabled: 'false',
      system_ports_extra: '2222',
    });
    mockedApi.listUsers.mockResolvedValue([
      { id: 'u1', username: 'alice', role: 'admin' } as any,
      { id: 'u2', username: 'bob', role: 'viewer' } as any,
    ]);
    mockedApi.getAuditLogs.mockResolvedValue([]);
  });

  describe('LoginScreen & SetupScreen', () => {
    it('renders under all 10 themes and SetupScreen mentions stderr setup token', () => {
      for (const theme of THEMES) {
        document.documentElement.setAttribute('data-theme', theme.id);
        const { unmount } = render(<LoginScreen onLoginSuccess={vi.fn()} />);
        expect(screen.getByRole('heading', { name: /Portly Dashboard/i })).toBeTruthy();
        expect(screen.getByRole('button', { name: /Sign In/i })).toBeTruthy();
        unmount();
      }

      render(<SetupScreen onSetupSuccess={vi.fn()} />);
      expect(screen.getByText(/stderr/i)).toBeTruthy();
      expect(screen.getByRole('button', { name: /Create Admin Account/i })).toBeTruthy();
    });
  });

  describe('CustomizeDrawer', () => {
    it('renders 5 sections and supports Data export/import retaining layout, theme, and system_ports_extra', async () => {
      const exported = {
        settings: { layout: 'a', theme: 'nord', system_ports_extra: '2222,8888' },
      };
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          blob: async () => new Blob([JSON.stringify(exported)], { type: 'application/json' }),
        }),
      );
      mockedApi.importBackup.mockResolvedValue({ status: 'ok' });

      render(
        <ToastProvider>
          <CustomizeDrawer
            onClose={vi.fn()}
            layout="a"
            theme="nord"
            accent="#88C0D0"
            showSystemPorts={false}
            onChangeTheme={vi.fn()}
            onChangeAccent={vi.fn()}
            viewType="table"
            onChangeViewType={vi.fn()}
            density="compact"
            onChangeDensity={vi.fn()}
            groupBy="none"
            onChangeGroupBy={vi.fn()}
            sortBy="name"
            onChangeSortBy={vi.fn()}
            categories={[{ id: 'dev', name: 'Dev', color: '#88C0D0', mode: 'auto', sort_order: 0 }]}
            rules={[]}
            onRulesUpdated={vi.fn()}
            visibleFields={{}}
            onToggleField={vi.fn()}
          />
        </ToastProvider>,
      );

      expect(screen.getByText('Appearance')).toBeTruthy();
      expect(screen.getByText('Discovery')).toBeTruthy();
      expect(screen.getByText('Safety')).toBeTruthy();
      expect(screen.getByText('Notifications')).toBeTruthy();
      expect(screen.getByText('Data')).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));
      await waitFor(() => {
        expect(fetch).toHaveBeenCalledWith('/api/export?format=json', expect.any(Object));
      });

      const fileInput = screen.getByLabelText(/Import configuration JSON/i) as HTMLInputElement;
      const file = new File([JSON.stringify(exported)], 'portly-backup.json', {
        type: 'application/json',
      });
      Object.defineProperty(file, 'text', { value: async () => JSON.stringify(exported) });
      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(mockedApi.importBackup).toHaveBeenCalledWith(exported);
      });
      vi.unstubAllGlobals();
    });
  });

  describe('UserManagementDrawer', () => {
    it('hides all mutation buttons when readOnly is true (viewer role)', async () => {
      render(
        <ToastProvider>
          <UserManagementDrawer
            isOpen={true}
            onClose={vi.fn()}
            currentUser={{ id: 'u2', username: 'bob', role: 'viewer' }}
            readOnly={true}
          />
        </ToastProvider>,
      );

      expect(await screen.findByText('alice')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Create Account/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /Delete/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /Password/i })).toBeNull();
    });
  });

  describe('parseAddTarget', () => {
    it('parses port numbers, host:port, and HTTP/HTTPS URLs while rejecting invalid inputs', () => {
      expect(parseAddTarget('8080')).toEqual({ host: 'localhost', port: 8080, https: false });
      expect(parseAddTarget('localhost:3000')).toEqual({
        host: 'localhost',
        port: 3000,
        https: false,
      });
      expect(parseAddTarget('http://192.168.1.5:9000/ui')).toEqual({
        host: '192.168.1.5',
        port: 9000,
        path: '/ui',
        https: false,
      });
      expect(parseAddTarget('https://x.y:8443')).toEqual({
        host: 'x.y',
        port: 8443,
        path: '/',
        https: true,
      });
      expect(parseAddTarget('abc')).toBeNull();
      expect(parseAddTarget('70000')).toBeNull();
      expect(parseAddTarget('0')).toBeNull();
    });
  });
});
