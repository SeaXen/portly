import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Dropdown } from './Dropdown';
import { SafeModeUnlockPrompt } from './SafeModeUnlockPrompt';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { EmptyState } from './EmptyState';
import { LoginScreen } from './LoginScreen';
import { SetupScreen } from './SetupScreen';
import { ToastProvider } from './Toast';
import { TelemetryProvider, useTelemetryDispatch } from '../state/TelemetryContext';
import { api } from '../api';
import type { Category, StatsData } from '../types';

vi.mock('../api', () => ({
  api: {
    exportUrl: vi.fn((fmt: string) => `/api/export/${fmt}`),
    importBackup: vi.fn(),
    deleteCategory: vi.fn(),
    login: vi.fn(),
    setupAdmin: vi.fn(),
  },
}));

const sampleCategories: Category[] = [
  { id: 'development', name: 'Development', color: '#7C93FF', mode: 'auto', sort_order: 1, count: 4 },
  { id: 'uncategorized', name: 'Uncategorized', color: '#8892A6', mode: 'auto', sort_order: 6, count: 1 },
];

const sampleStats: StatsData = {
  cpu: { label: 'CPU', value: '14%', context: '4 cores', percent: 14, sparkline: '', history: [14] },
  memory: { label: 'RAM', value: '4.2 GB', context: 'of 10 GB', percent: 42, sparkline: '', history: [42] },
  disk: { label: 'Disk', value: '61 GB', context: 'of 100 GB', percent: 61, sparkline: '', history: [61] },
  network: { label: 'Network', value: '1 MB/s', context: '0.2 MB/s', percent: 10, sparkline: '', history: [10] },
  containers: { label: 'Containers', value: '5', context: 'running', percent: 50, sparkline: '', history: [5] },
  listening: { label: 'Listening Ports', value: '12', context: 'no conflicts', percent: 60, sparkline: '', history: [12] },
  ts: 1700000000,
};

const TelemetrySeeder: React.FC<{ stats: StatsData }> = ({ stats }) => {
  const { applyStatsTick } = useTelemetryDispatch();
  React.useEffect(() => {
    applyStatsTick({ stats, last_scan: 1700000000 });
  }, [applyStatsTick, stats]);
  return null;
};

describe('Portly v2 App Shell components', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Dropdown', () => {
    it('opens on trigger click and closes on outside click and Escape', () => {
      render(
        <div>
          <button type="button">Outside Target</button>
          <Dropdown trigger={<button type="button">Actions</button>}>
            {({ close }) => (
              <button type="button" className="dropdown-item" onClick={close}>
                Item One
              </button>
            )}
          </Dropdown>
        </div>,
      );

      expect(screen.queryByRole('menu')).toBeNull();

      // Open menu
      fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
      expect(screen.getByRole('menu')).toBeTruthy();
      expect(screen.getByText('Item One')).toBeTruthy();

      // Outside click closes menu
      fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside Target' }));
      expect(screen.queryByRole('menu')).toBeNull();

      // Re-open and press Escape
      fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
      expect(screen.getByRole('menu')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('menu')).toBeNull();
    });

    it('captures Escape before outer listeners and composes caller trigger ref', () => {
      const triggerRef = React.createRef<HTMLButtonElement>();
      const outerKeyDown = vi.fn();
      document.addEventListener('keydown', outerKeyDown);

      try {
        render(
          <Dropdown
            trigger={
              <button ref={triggerRef} type="button">
                Ref Trigger
              </button>
            }
          >
            <button type="button" role="menuitem" className="dropdown-item">
              Action
            </button>
          </Dropdown>,
        );

        expect(triggerRef.current).toBeInstanceOf(HTMLButtonElement);
        fireEvent.click(triggerRef.current!);
        expect(screen.getByRole('menu')).toBeTruthy();

        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('menu')).toBeNull();
        expect(outerKeyDown).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('keydown', outerKeyDown);
      }
    });
  });

  describe('SafeModeUnlockPrompt', () => {
    it('prompts "Unlock Safe Mode (5 min) & Proceed" and triggers callbacks', async () => {
      const onUnlockAndProceed = vi.fn().mockResolvedValue(undefined);
      const onCancel = vi.fn();

      render(
        <div id="portly-app-root">
          <SafeModeUnlockPrompt
            pendingAction={{ label: 'Restart grafana', run: vi.fn() }}
            onUnlockAndProceed={onUnlockAndProceed}
            onCancel={onCancel}
          />
        </div>,
      );

      expect(screen.getByRole('dialog')).toBeTruthy();
      expect(screen.getByText(/Restart grafana/)).toBeTruthy();

      const proceedBtn = screen.getByRole('button', { name: /Unlock Safe Mode \(5 min\) & Proceed/i });
      fireEvent.click(proceedBtn);
      await waitFor(() => {
        expect(onUnlockAndProceed).toHaveBeenCalledWith(300);
      });

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onCancel).toHaveBeenCalledTimes(1);
    });
  });

  describe('Sidebar', () => {
    it('renders 5 primary nav items, single + category button, delete category ConfirmDialog, and persistent footer', async () => {
      const onSelectNav = vi.fn();
      const onSelectCategory = vi.fn();
      const onNewCategoryClick = vi.fn();
      const onDeleteCategory = vi.fn();
      const onOpenSettings = vi.fn();
      const onOpenUserManagement = vi.fn();

      render(
        <div id="portly-app-root">
          <Sidebar
            activeNav="home"
            onSelectNav={onSelectNav}
            categories={sampleCategories}
            selectedCategory={null}
            onSelectCategory={onSelectCategory}
            onNewCategoryClick={onNewCategoryClick}
            onDeleteCategory={onDeleteCategory}
            conflictCount={2}
            safeMode={true}
            onToggleSafeMode={vi.fn()}
            onOpenSettings={onOpenSettings}
            onOpenUserManagement={onOpenUserManagement}
            user={{ username: 'admin', role: 'admin' }}
          />
        </div>,
      );

      // 5 primary nav items
      for (const label of ['Home', 'Services', 'Stacks', 'Conflicts', 'Activity']) {
        expect(screen.getByRole('button', { name: new RegExp(label, 'i') })).toBeTruthy();
      }
      expect(screen.getByText('2')).toBeTruthy();

      // Single '+' category button (no duplicate 'New Category' button)
      const addCatBtns = screen.getAllByRole('button', { name: /create new category/i });
      expect(addCatBtns).toHaveLength(1);
      expect(screen.queryByText('New Category')).toBeNull();
      fireEvent.click(addCatBtns[0]);
      expect(onNewCategoryClick).toHaveBeenCalledTimes(1);

      // Delete category button opens ConfirmDialog and invokes onDeleteCategory
      const delBtn = screen.getByRole('button', { name: /delete category development/i });
      fireEvent.click(delBtn);
      expect(screen.getByRole('dialog')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /delete category$/i }));
      await waitFor(() => {
        expect(onDeleteCategory).toHaveBeenCalledWith('development');
        expect(screen.queryByRole('dialog')).toBeNull();
      });

      // Persistent footer: Safe Mode pill, Settings, Users
      expect(screen.getByText('Safe Mode')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      expect(onOpenSettings).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: /users/i }));
      expect(onOpenUserManagement).toHaveBeenCalledTimes(1);
    });

    it('hides/disables mutating controls when readOnly={true}', () => {
      render(
        <div id="portly-app-root">
          <Sidebar
            activeNav="home"
            onSelectNav={vi.fn()}
            categories={sampleCategories}
            selectedCategory={null}
            onSelectCategory={vi.fn()}
            onNewCategoryClick={vi.fn()}
            onEditCategory={vi.fn()}
            onDeleteCategory={vi.fn()}
            conflictCount={0}
            safeMode={true}
            onToggleSafeMode={vi.fn()}
            onOpenSettings={vi.fn()}
            onOpenUserManagement={vi.fn()}
            user={{ username: 'viewer', role: 'viewer' }}
            readOnly={true}
          />
        </div>,
      );

      expect(screen.queryByRole('button', { name: /create new category/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /edit category/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /delete category/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /^users$/i })).toBeNull();
      const safeToggle = screen.getByRole('checkbox', { name: /toggle safe mode/i }) as HTMLInputElement;
      expect(safeToggle.disabled).toBe(true);
    });

    it('supports category collapse toggle, hover edit callback, and surfaces delete errors', async () => {
      const onEditCategory = vi.fn();
      const onDeleteCategory = vi.fn().mockRejectedValue(new Error('Category in use'));

      render(
        <div id="portly-app-root">
          <ToastProvider>
            <Sidebar
              activeNav="home"
              onSelectNav={vi.fn()}
              categories={sampleCategories}
              selectedCategory={null}
              onSelectCategory={vi.fn()}
              onNewCategoryClick={vi.fn()}
              onEditCategory={onEditCategory}
              onDeleteCategory={onDeleteCategory}
              conflictCount={0}
              safeMode={true}
              onToggleSafeMode={vi.fn()}
            />
          </ToastProvider>
        </div>,
      );

      // Edit category button fires callback
      fireEvent.click(screen.getByRole('button', { name: /edit category development/i }));
      expect(onEditCategory).toHaveBeenCalledWith(sampleCategories[0]);

      // Collapse categories section hides list
      const collapseBtn = screen.getByRole('button', { name: /collapse categories/i });
      fireEvent.click(collapseBtn);
      expect(screen.queryByText('Development')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /expand categories/i }));
      expect(screen.getByText('Development')).toBeTruthy();

      // Failed category delete surfaces toast error and keeps ConfirmDialog open
      fireEvent.click(screen.getByRole('button', { name: /delete category development/i }));
      fireEvent.click(screen.getByRole('button', { name: /delete category$/i }));

      expect(await screen.findByText('Category in use')).toBeTruthy();
      expect(screen.getByRole('dialog')).toBeTruthy();
    });
  });

  describe('TopBar', () => {
    it('renders inline telemetry ribbon from useTelemetry(), 4 theme icons, spinning scan icon, search/⌘K trigger, and Add App button', () => {
      const onOpenCommandPalette = vi.fn();
      const onOpenSystemDrawer = vi.fn();
      const onOpenAddApp = vi.fn();
      const onTriggerScan = vi.fn();
      const onToggleTheme = vi.fn();

      const baseProps = {
        title: 'Home',
        search: '',
        onSearchChange: vi.fn(),
        onOpenCommandPalette,
        onOpenAddApp,
        onTriggerScan,
        onToggleTheme,
        onOpenSystemDrawer,
        lastScanTime: 1700000000,
      };

      const { rerender } = render(
        <ToastProvider>
          <TelemetryProvider>
            <TelemetrySeeder stats={sampleStats} />
            <TopBar {...baseProps} theme="dark" scanning={false} />
          </TelemetryProvider>
        </ToastProvider>,
      );

      // Telemetry ribbon reads CPU, RAM, Disk, Up
      const ribbon = screen.getByRole('button', { name: /system hardware/i });
      expect(ribbon.textContent).toContain('CPU');
      expect(ribbon.textContent).toContain('14%');
      expect(ribbon.textContent).toContain('RAM');
      expect(ribbon.textContent).toContain('42%');
      expect(ribbon.textContent).toContain('Disk');
      expect(ribbon.textContent).toContain('61%');
      expect(ribbon.textContent).toContain('12');
      expect(ribbon.textContent).toContain('Up');

      fireEvent.click(ribbon);
      expect(onOpenSystemDrawer).toHaveBeenCalledTimes(1);

      // Search / ⌘K trigger
      const searchBtn = screen.getByRole('button', { name: /search/i });
      expect(searchBtn.textContent).toContain('⌘K');
      fireEvent.click(searchBtn);
      expect(onOpenCommandPalette).toHaveBeenCalledTimes(1);

      // Theme icons inside More actions menu differ across all 4 themes
      const getThemeIconMarkup = () => {
        const more = screen.getByRole('button', { name: /more actions/i });
        fireEvent.click(more);
        const item = screen.getByRole('menuitem', { name: /theme/i });
        const html = item.querySelector('svg')?.innerHTML;
        fireEvent.click(more);
        return html;
      };

      const darkMarkup = getThemeIconMarkup();
      rerender(
        <ToastProvider>
          <TelemetryProvider>
            <TelemetrySeeder stats={sampleStats} />
            <TopBar {...baseProps} theme="light" scanning={false} />
          </TelemetryProvider>
        </ToastProvider>,
      );
      const lightMarkup = getThemeIconMarkup();

      rerender(
        <ToastProvider>
          <TelemetryProvider>
            <TelemetrySeeder stats={sampleStats} />
            <TopBar {...baseProps} theme="oled" scanning={false} />
          </TelemetryProvider>
        </ToastProvider>,
      );
      const oledMarkup = getThemeIconMarkup();

      rerender(
        <ToastProvider>
          <TelemetryProvider>
            <TelemetrySeeder stats={sampleStats} />
            <TopBar {...baseProps} theme="system" scanning={true} />
          </TelemetryProvider>
        </ToastProvider>,
      );
      const systemMarkup = getThemeIconMarkup();

      expect(new Set([darkMarkup, lightMarkup, oledMarkup, systemMarkup]).size).toBe(4);

      // Scan menuitem has spinning class when scanning
      fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
      const scanItem = screen.getByRole('menuitem', { name: /scanning|rescan/i });
      expect(scanItem.querySelector('svg.spin')).not.toBeNull();

      // Add App visible for admin
      const addBtn = screen.getByRole('button', { name: /add app/i });
      fireEvent.click(addBtn);
      expect(onOpenAddApp).toHaveBeenCalledTimes(1);
    });

    it('hides + Add App and mutating scan/export controls when readOnly={true}', () => {
      render(
        <ToastProvider>
          <TelemetryProvider>
            <TopBar
              title="Home"
              onOpenCommandPalette={vi.fn()}
              onOpenAddApp={vi.fn()}
              onTriggerScan={vi.fn()}
              theme="dark"
              onToggleTheme={vi.fn()}
              readOnly={true}
            />
          </TelemetryProvider>
        </ToastProvider>,
      );

      expect(screen.queryByRole('button', { name: /add app/i })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
      expect(screen.queryByRole('menuitem', { name: /rescan|scan/i })).toBeNull();
    });

    it('renders cleanly without TelemetryProvider and uses ARIA menuitem/separator roles in More actions dropdown', () => {
      render(
        <ToastProvider>
          <TopBar
            title="Home"
            onOpenCommandPalette={vi.fn()}
            onOpenAddApp={vi.fn()}
            onTriggerScan={vi.fn()}
            theme="dark"
            onToggleTheme={vi.fn()}
            stats={sampleStats}
          />
        </ToastProvider>,
      );

      const ribbon = screen.getByRole('button', { name: /system hardware/i });
      expect(ribbon.textContent).toContain('14%');

      fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
      const menu = screen.getByRole('menu');
      expect(menu).toBeTruthy();
      expect(screen.getAllByRole('menuitem').length).toBeGreaterThanOrEqual(4);
      expect(screen.getByRole('separator')).toBeTruthy();
    });
  });

  describe('EmptyState', () => {
    it('supports filtered variant with "No matching services" and "Reset filters", loading skeletons, and empty defaults', () => {
      const onResetFilters = vi.fn();
      const onAction = vi.fn();
      const { container, rerender } = render(
        <EmptyState variant="filtered" onResetFilters={onResetFilters} />,
      );

      expect(screen.getByText('No matching services')).toBeTruthy();
      const resetBtn = screen.getByRole('button', { name: 'Reset filters' });
      fireEvent.click(resetBtn);
      expect(onResetFilters).toHaveBeenCalledTimes(1);

      rerender(<EmptyState variant="loading" />);
      expect(screen.getByText(/discovering services/i)).toBeTruthy();
      expect(container.querySelector('.skeleton')).not.toBeNull();

      rerender(<EmptyState variant="empty" onAction={onAction} />);
      expect(screen.queryByText(/matching current filters/i)).toBeNull();
      const addFirstBtn = screen.getByRole('button', { name: 'Add your first app' });
      fireEvent.click(addFirstBtn);
      expect(onAction).toHaveBeenCalledTimes(1);

      rerender(<EmptyState message="Custom empty message" />);
      expect(screen.getByText('Custom empty message')).toBeTruthy();
    });
  });

  describe('Auth screens', () => {
    it('renders LoginScreen with studio auth classes and submits credentials', async () => {
      const onLoginSuccess = vi.fn();
      vi.mocked(api.login).mockResolvedValue({ username: 'admin', role: 'admin' });

      const { container } = render(<LoginScreen onLoginSuccess={onLoginSuccess} />);
      expect(container.querySelector('.auth-screen')).not.toBeNull();
      expect(container.querySelector('.auth-card')).not.toBeNull();

      fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'admin' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'supersecret123' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

      await waitFor(() => {
        expect(api.login).toHaveBeenCalledWith({ username: 'admin', password: 'supersecret123' });
        expect(onLoginSuccess).toHaveBeenCalledWith({ username: 'admin', role: 'admin' });
      });
    });

    it('renders SetupScreen with password length guard and submits setup payload', async () => {
      const onSetupSuccess = vi.fn();
      vi.mocked(api.setupAdmin).mockResolvedValue({ username: 'admin', role: 'admin' });

      const { container } = render(<SetupScreen onSetupSuccess={onSetupSuccess} />);
      expect(container.querySelector('.auth-screen')).not.toBeNull();
      expect(screen.getByText('Welcome to Portly')).toBeTruthy();

      fireEvent.change(screen.getByLabelText(/Password \(min 10 characters\)/i), {
        target: { value: 'short' },
      });
      fireEvent.change(screen.getByLabelText('Confirm Password'), {
        target: { value: 'short' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Create Admin Account' }));
      expect(screen.getByRole('alert').textContent).toContain('at least 10 characters');

      fireEvent.change(screen.getByLabelText(/Password \(min 10 characters\)/i), {
        target: { value: 'verysecurepass123' },
      });
      fireEvent.change(screen.getByLabelText('Confirm Password'), {
        target: { value: 'verysecurepass123' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Create Admin Account' }));

      await waitFor(() => {
        expect(api.setupAdmin).toHaveBeenCalledWith({
          username: 'admin',
          password: 'verysecurepass123',
          setup_token: undefined,
        });
        expect(onSetupSuccess).toHaveBeenCalled();
      });
    });
  });
});
