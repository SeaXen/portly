import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { TelemetryProvider } from '../state/TelemetryContext';
import { TableView } from './TableView';
import { GridView } from './GridView';
import { ListView } from './ListView';
import { BoardView } from './BoardView';
import { BulkActionBar } from './BulkActionBar';
import { SavedViewTabs } from './SavedViewTabs';
import { ServicesToolbar } from './ServicesToolbar';
import type { AppItem, Category, ViewItem } from '../types';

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
  { id: 'development', name: 'Development', color: '#7C93FF', mode: 'auto', sort_order: 1 },
];

describe('ServicesViews', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('TableView', () => {
    it('includes status: "unknown" group when groupBy="status"', () => {
      const upApp = makeApp({ id: 'app-1', name: 'Grafana', status: 'up' });
      const unknownApp = makeApp({ id: 'app-2', name: 'Mystery', port: 9999, status: 'unknown' });

      render(
        <TableView
          apps={[upApp, unknownApp]}
          selectedIds={[]}
          onToggleSelect={vi.fn()}
          onSelectAll={vi.fn()}
          categories={categories}
          density="compact"
          onOpenDetail={vi.fn()}
          onQuickStart={vi.fn()}
          onQuickStop={vi.fn()}
          onQuickLogs={vi.fn()}
          safeMode={false}
          groupBy="status"
        />,
      );

      expect(screen.getByText('UP')).toBeTruthy();
      expect(screen.getByText('UNKNOWN')).toBeTruthy();
      expect(screen.getByText('Mystery')).toBeTruthy();
    });

    it('renders 1-click Open launch link, Pin/Unpin button, Logs button (onOpenDetail(app, "logs")), and drag-to-reorder handle calling onReorderApps', () => {
      const app1 = makeApp({ id: 'app-1', name: 'Grafana', pinned: false, open_url: 'http://localhost:3000' });
      const app2 = makeApp({ id: 'app-2', name: 'Gitea', port: 3001, pinned: true, open_url: 'http://localhost:3001' });

      const onOpenDetail = vi.fn();
      const onTogglePin = vi.fn();
      const onReorderApps = vi.fn();

      render(
        <TableView
          apps={[app1, app2]}
          selectedIds={[]}
          onToggleSelect={vi.fn()}
          onSelectAll={vi.fn()}
          categories={categories}
          density="compact"
          onOpenDetail={onOpenDetail}
          onTogglePin={onTogglePin}
          onReorderApps={onReorderApps}
          safeMode={false}
        />,
      );

      const openLinks = screen.getAllByRole('link', { name: /Open/i });
      expect(openLinks[0].getAttribute('href')).toBe('http://localhost:3000');
      expect(openLinks[0].getAttribute('target')).toBe('_blank');
      expect(openLinks[0].getAttribute('rel')).toContain('noopener');

      fireEvent.click(screen.getByRole('button', { name: 'Pin Grafana' }));
      expect(onTogglePin).toHaveBeenCalledWith(app1);

      fireEvent.click(screen.getByRole('button', { name: 'Unpin Gitea' }));
      expect(onTogglePin).toHaveBeenCalledWith(app2);

      fireEvent.click(screen.getByRole('button', { name: 'Logs for Grafana' }));
      expect(onOpenDetail).toHaveBeenCalledWith(app1, 'logs');

      const dragHandle = screen.getByRole('button', { name: 'Reorder Grafana' });
      const targetRow = screen.getByText('Gitea').closest('.services-table-row')!;
      const dataTransfer = {
        setData: vi.fn(),
        getData: vi.fn(() => 'app-1'),
        effectAllowed: 'move',
      };

      fireEvent.dragStart(dragHandle, { dataTransfer });
      fireEvent.dragOver(targetRow, { dataTransfer });
      fireEvent.drop(targetRow, { dataTransfer });

      expect(onReorderApps).toHaveBeenCalledWith(['app-2', 'app-1']);
    });

    it('gates Pin/Unpin, reorder, and lifecycle actions when readOnly={true}, and supports inline Safe Mode unlock', () => {
      const app = makeApp({ id: 'app-1', name: 'Grafana', status: 'up' });
      const onUnlockAndRun = vi.fn((_label: string, fn: () => void) => fn());
      const onStartStop = vi.fn();

      const { rerender } = render(
        <TableView
          apps={[app]}
          selectedIds={[]}
          onToggleSelect={vi.fn()}
          onSelectAll={vi.fn()}
          categories={categories}
          density="compact"
          onOpenDetail={vi.fn()}
          onTogglePin={vi.fn()}
          onReorderApps={vi.fn()}
          onStartStop={onStartStop}
          onUnlockAndRun={onUnlockAndRun}
          safeMode={true}
          readOnly={true}
        />,
      );

      expect(screen.queryByRole('button', { name: 'Pin Grafana' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Reorder Grafana' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Stop Grafana' })).toBeNull();

      rerender(
        <TableView
          apps={[app]}
          selectedIds={[]}
          onToggleSelect={vi.fn()}
          onSelectAll={vi.fn()}
          categories={categories}
          density="compact"
          onOpenDetail={vi.fn()}
          onTogglePin={vi.fn()}
          onReorderApps={vi.fn()}
          onStartStop={onStartStop}
          onUnlockAndRun={onUnlockAndRun}
          safeMode={true}
          readOnly={false}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Stop Grafana' }));
      expect(screen.getByRole('button', { name: 'Unlock 5m' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Cancel unlock for Grafana' })).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Unlock 5m' }));
      expect(onUnlockAndRun).toHaveBeenCalledWith('Stop Grafana', expect.any(Function));
      expect(onStartStop).toHaveBeenCalledWith(app, 'stop');
    });
  });

  describe('GridView & ListView', () => {
    it('GridView renders AppCard items grouped by category and supports empty filtered state', () => {
      const app = makeApp({ id: 'app-1', name: 'Grafana', category_id: 'monitoring' });
      const onResetFilters = vi.fn();

      const { rerender } = render(
        <TelemetryProvider>
          <GridView
            apps={[app]}
            categories={categories}
            onOpenDetail={vi.fn()}
            groupBy="category"
            density="compact"
          />
        </TelemetryProvider>,
      );

      expect(screen.getByText('Monitoring')).toBeTruthy();
      expect(screen.getByRole('link', { name: /Grafana/i })).toBeTruthy();

      rerender(
        <TelemetryProvider>
          <GridView
            apps={[]}
            categories={categories}
            onOpenDetail={vi.fn()}
            isFiltered={true}
            onResetFilters={onResetFilters}
          />
        </TelemetryProvider>,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
      expect(onResetFilters).toHaveBeenCalledTimes(1);
    });

    it('ListView renders semantic rows, 1-click launch, Pin/Unpin, and hides Pin when readOnly={true}', () => {
      const app = makeApp({ id: 'app-1', name: 'Grafana', pinned: false });
      const onTogglePin = vi.fn();
      const onOpenDetail = vi.fn();

      const { rerender } = render(
        <ListView
          apps={[app]}
          categories={categories}
          onOpenDetail={onOpenDetail}
          onTogglePin={onTogglePin}
          density="comfy"
          readOnly={false}
        />,
      );

      expect(screen.getByRole('img', { name: 'Status: up' })).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Open Grafana' }).getAttribute('href')).toBe('http://localhost:3000');

      fireEvent.click(screen.getByRole('button', { name: 'Pin Grafana' }));
      expect(onTogglePin).toHaveBeenCalledWith(app);

      fireEvent.click(screen.getByRole('button', { name: 'Logs for Grafana' }));
      expect(onOpenDetail).toHaveBeenCalledWith(app, 'logs');

      rerender(
        <ListView
          apps={[app]}
          categories={categories}
          onOpenDetail={onOpenDetail}
          onTogglePin={onTogglePin}
          readOnly={true}
        />,
      );

      expect(screen.queryByRole('button', { name: 'Pin Grafana' })).toBeNull();
    });
  });

  describe('BoardView', () => {
    it('clears draggedAppId on dragEnd and renders a single Uncategorized column even when categories includes "uncategorized"', () => {
      const categoriesWithUncat: Category[] = [
        ...categories,
        { id: 'uncategorized', name: 'Uncategorized', color: '#8892A6', mode: 'auto', sort_order: 99 },
      ];
      const knownApp = makeApp({ id: 'app-1', name: 'Grafana', category_id: 'monitoring' });
      const explicitUncatApp = makeApp({ id: 'app-2', name: 'Loose', port: 8080, category_id: 'uncategorized' });
      const orphanApp = makeApp({ id: 'app-3', name: 'Orphan', port: 8081, category_id: 'nonexistent-cat' });

      render(
        <BoardView
          apps={[knownApp, explicitUncatApp, orphanApp]}
          categories={categoriesWithUncat}
          onOpenDetail={vi.fn()}
          onMoveAppCategory={vi.fn()}
          onNewCategoryClick={vi.fn()}
        />,
      );

      const uncatHeaders = screen.getAllByText('Uncategorized');
      expect(uncatHeaders.length).toBe(1);
      expect(screen.getByText('Loose')).toBeTruthy();
      expect(screen.getByText('Orphan')).toBeTruthy();

      const card = screen.getByText('Grafana').closest('.board-card')!;
      const dataTransfer = {
        setData: vi.fn(),
        getData: vi.fn(() => 'app-1'),
      };
      fireEvent.dragStart(card, { dataTransfer });
      expect(card.className).toContain('is-dragging');

      fireEvent.dragEnd(card);
      expect(card.className).not.toContain('is-dragging');
    });
  });

  describe('BulkActionBar', () => {
    it('exposes both Pin and Unpin and is hidden when readOnly={true}', () => {
      const onPin = vi.fn();
      const onUnpin = vi.fn();

      const { rerender } = render(
        <BulkActionBar
          selectedCount={2}
          categories={categories}
          onMoveToCategory={vi.fn()}
          onAddTag={vi.fn()}
          onPin={onPin}
          onUnpin={onUnpin}
          onHide={vi.fn()}
          onUnhide={vi.fn()}
          onStart={vi.fn()}
          onStop={vi.fn()}
          onRestart={vi.fn()}
          onClear={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Pin' }));
      expect(onPin).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Unpin' }));
      expect(onUnpin).toHaveBeenCalledTimes(1);

      rerender(
        <BulkActionBar
          selectedCount={2}
          readOnly={true}
          categories={categories}
          onMoveToCategory={vi.fn()}
          onAddTag={vi.fn()}
          onPin={onPin}
          onUnpin={onUnpin}
          onHide={vi.fn()}
          onUnhide={vi.fn()}
          onStart={vi.fn()}
          onStop={vi.fn()}
          onRestart={vi.fn()}
          onClear={vi.fn()}
        />,
      );

      expect(screen.queryByRole('button', { name: 'Pin' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Unpin' })).toBeNull();
    });
  });

  describe('SavedViewTabs & ServicesToolbar', () => {
    it('SavedViewTabs deletes a custom saved view via ConfirmDialog -> onDeleteView and saves actual columns/tagFilter/search', () => {
      const customView: ViewItem = {
        id: 'v_custom_1',
        name: 'My Metrics',
        filters: { tag: 'metrics', search: 'graf' },
        sort: { by: 'name', dir: 'asc' },
        group_by: 'none',
        view_type: 'table',
        columns: ['port', 'source'],
      };
      const onSaveCurrentView = vi.fn();
      const onDeleteView = vi.fn();

      render(
        <TelemetryProvider>
          <SavedViewTabs
            views={[customView]}
            activeViewId="all"
            onSelectView={vi.fn()}
            onSaveCurrentView={onSaveCurrentView}
            onDeleteView={onDeleteView}
            appsCount={5}
            devCount={2}
            exposedCount={1}
            dockerCount={3}
            sourceFilter="docker"
            statusFilter="up"
            categoryFilter="monitoring"
            tagFilter="metrics"
            search="graf"
            sortBy="port"
            sortDir="asc"
            groupBy="category"
            viewType="table"
            columns={['port', 'source', 'bind']}
          />
        </TelemetryProvider>,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Delete view My Metrics' }));
      const dialog = screen.getByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /Delete/i }));
      expect(onDeleteView).toHaveBeenCalledWith('v_custom_1');

      fireEvent.click(screen.getByRole('button', { name: /Save View/i }));
      const saveDialog = screen.getByRole('dialog', { name: 'Save Current View' });
      fireEvent.change(within(saveDialog).getByLabelText('View name'), {
        target: { value: 'Prod Metrics' },
      });
      fireEvent.submit(within(saveDialog).getByLabelText('View name').closest('form')!);

      expect(onSaveCurrentView).toHaveBeenCalledWith(
        'Prod Metrics',
        expect.objectContaining({
          columns: ['port', 'source', 'bind'],
          filters: expect.objectContaining({
            tag: 'metrics',
            search: 'graf',
            source: 'docker',
            status: 'up',
            category: 'monitoring',
          }),
        }),
      );
    });

    it('ServicesToolbar hides irrelevant controls on Board view and supports Saved Views dropdown (select/save/delete)', () => {
      const customView: ViewItem = {
        id: 'v_custom_2',
        name: 'Docker Metrics',
        filters: { source: 'docker', tag: 'metrics' },
        sort: { by: 'port', dir: 'asc' },
        group_by: 'none',
        view_type: 'table',
        columns: ['port', 'source'],
      };
      const onChangeViewType = vi.fn();
      const onChangeSourceFilter = vi.fn();
      const onSelectView = vi.fn();
      const onSaveCurrentView = vi.fn();
      const onDeleteView = vi.fn();

      const { rerender } = render(
        <ServicesToolbar
          viewType="table"
          onChangeViewType={onChangeViewType}
          sourceFilter="docker"
          onChangeSourceFilter={onChangeSourceFilter}
          statusFilter=""
          onChangeStatusFilter={vi.fn()}
          tagFilter="metrics"
          onChangeTagFilter={vi.fn()}
          tags={['metrics', 'core']}
          search="graf"
          sortBy="name"
          sortDir="asc"
          onChangeSort={vi.fn()}
          groupBy="none"
          onChangeGroupBy={vi.fn()}
          showHidden={false}
          onToggleShowHidden={vi.fn()}
          hiddenCount={2}
          density="compact"
          onChangeDensity={vi.fn()}
          onToggleCustomize={vi.fn()}
          visibleFields={{ port: true, source: true, bind: false }}
          views={[customView]}
          activeViewId="all"
          onSelectView={onSelectView}
          onSaveCurrentView={onSaveCurrentView}
          onDeleteView={onDeleteView}
        />,
      );

      expect(screen.getByRole('button', { name: /Group/i })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Density|Compact|Comfy/i })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Customize/i })).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: /Source/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Docker' }));
      expect(onChangeSourceFilter).toHaveBeenCalledWith('docker');

      // Saved Views dropdown: select, delete, save
      fireEvent.click(screen.getByRole('button', { name: /Views:/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Docker Metrics' }));
      expect(onSelectView).toHaveBeenCalledWith('v_custom_2');

      fireEvent.click(screen.getByRole('button', { name: /Views:/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete view Docker Metrics' }));
      const confirmDialog = screen.getByRole('dialog');
      fireEvent.click(within(confirmDialog).getByRole('button', { name: /Delete/i }));
      expect(onDeleteView).toHaveBeenCalledWith('v_custom_2');

      fireEvent.click(screen.getByRole('button', { name: /Views:/i }));
      fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
      const saveDialog = screen.getByRole('dialog', { name: 'Save Current View' });
      fireEvent.change(within(saveDialog).getByLabelText('View name'), {
        target: { value: 'Toolbar Saved' },
      });
      fireEvent.submit(within(saveDialog).getByLabelText('View name').closest('form')!);
      expect(onSaveCurrentView).toHaveBeenCalledWith(
        'Toolbar Saved',
        expect.objectContaining({
          columns: ['port', 'source'],
          filters: expect.objectContaining({
            source: 'docker',
            tag: 'metrics',
            search: 'graf',
          }),
        }),
      );

      rerender(
        <ServicesToolbar
          viewType="board"
          onChangeViewType={onChangeViewType}
          sourceFilter=""
          onChangeSourceFilter={onChangeSourceFilter}
          statusFilter=""
          onChangeStatusFilter={vi.fn()}
          tagFilter=""
          onChangeTagFilter={vi.fn()}
          tags={['metrics', 'core']}
          sortBy="name"
          sortDir="asc"
          onChangeSort={vi.fn()}
          groupBy="none"
          onChangeGroupBy={vi.fn()}
          showHidden={false}
          onToggleShowHidden={vi.fn()}
          hiddenCount={2}
          density="compact"
          onChangeDensity={vi.fn()}
          onToggleCustomize={vi.fn()}
        />,
      );

      expect(screen.queryByRole('button', { name: /Group/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /Density|Compact|Comfy/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /Customize/i })).toBeNull();
    });

    it('renders mobile Filters toggle button on phone and SystemPortsChip when toggled', () => {
      const origWidth = window.innerWidth;
      Object.defineProperty(window, 'innerWidth', { value: 390, writable: true, configurable: true });
      const onToggleSys = vi.fn();

      try {
        render(
          <ServicesToolbar
            viewType="table"
            onChangeViewType={vi.fn()}
            sourceFilter=""
            onChangeSourceFilter={vi.fn()}
            statusFilter=""
            onChangeStatusFilter={vi.fn()}
            tagFilter=""
            onChangeTagFilter={vi.fn()}
            tags={[]}
            sortBy="name"
            sortDir="asc"
            onChangeSort={vi.fn()}
            groupBy="none"
            onChangeGroupBy={vi.fn()}
            showHidden={false}
            onToggleShowHidden={vi.fn()}
            hiddenCount={0}
            density="compact"
            onChangeDensity={vi.fn()}
            onToggleCustomize={vi.fn()}
            showSystemPorts={false}
            systemPortsCount={4}
            onToggleShowSystemPorts={onToggleSys}
          />,
        );

        const filtersBtn = screen.getByRole('button', { name: /Filters/i });
        expect(filtersBtn).toBeTruthy();
        fireEvent.click(filtersBtn);
        expect(document.querySelector('.svc-filter-sheet')).toBeTruthy();

        const sysChip = screen.getByRole('button', { name: /Show system ports \(4\)/i });
        fireEvent.click(sysChip);
        expect(onToggleSys).toHaveBeenCalledTimes(1);
      } finally {
        Object.defineProperty(window, 'innerWidth', { value: origWidth, writable: true, configurable: true });
      }
    });
  });

  describe('Task 5.2 responsive cards, display names, and Copy for non-web', () => {
    it('renders .svc-card mobile cards instead of table at phone width and displays display_name + Copy for non-web', () => {
      const origWidth = window.innerWidth;
      Object.defineProperty(window, 'innerWidth', { value: 390, writable: true, configurable: true });
      const nonWeb = makeApp({
        id: 'host:pg:5432',
        source: 'host',
        name: 'postgres',
        display_name: 'PostgreSQL',
        port: 5432,
        is_web: false,
        open_url: '',
      });

      try {
        const { container } = render(
          <TableView
            apps={[nonWeb]}
            selectedIds={[]}
            onToggleSelect={vi.fn()}
            onSelectAll={vi.fn()}
            categories={categories}
            density="compact"
            onOpenDetail={vi.fn()}
            safeMode={false}
          />,
        );

        expect(container.querySelector('.svc-card')).toBeTruthy();
        expect(container.querySelector('.services-table')).toBeNull();
        expect(screen.getByText('PostgreSQL')).toBeTruthy();
        expect(screen.getByRole('button', { name: /Copy address for PostgreSQL/i })).toBeTruthy();
        expect(screen.queryByRole('link', { name: /Open/i })).toBeNull();
      } finally {
        Object.defineProperty(window, 'innerWidth', { value: origWidth, writable: true, configurable: true });
      }
    });
  });
});
