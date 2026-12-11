import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { TelemetryProvider } from '../state/TelemetryContext';
import { TableView } from './TableView';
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

      // 1-click Open launch link
      const openLinks = screen.getAllByRole('link', { name: /Open/i });
      expect(openLinks[0].getAttribute('href')).toBe('http://localhost:3000');
      expect(openLinks[0].getAttribute('target')).toBe('_blank');
      expect(openLinks[0].getAttribute('rel')).toContain('noopener');

      // Pin / Unpin button
      fireEvent.click(screen.getByRole('button', { name: 'Pin Grafana' }));
      expect(onTogglePin).toHaveBeenCalledWith(app1);

      fireEvent.click(screen.getByRole('button', { name: 'Unpin Gitea' }));
      expect(onTogglePin).toHaveBeenCalledWith(app2);

      // Logs button calls onOpenDetail(app, 'logs')
      fireEvent.click(screen.getByRole('button', { name: 'Logs for Grafana' }));
      expect(onOpenDetail).toHaveBeenCalledWith(app1, 'logs');

      // Drag-to-reorder handle calls onReorderApps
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
  });

  describe('BoardView', () => {
    it('clears draggedAppId on dragEnd and renders unrecognized category_id in Uncategorized fallback column', () => {
      const knownApp = makeApp({ id: 'app-1', name: 'Grafana', category_id: 'monitoring' });
      const orphanApp = makeApp({ id: 'app-2', name: 'Orphan', port: 8081, category_id: 'nonexistent-cat' });

      render(
        <BoardView
          apps={[knownApp, orphanApp]}
          categories={categories}
          onOpenDetail={vi.fn()}
          onMoveAppCategory={vi.fn()}
          onNewCategoryClick={vi.fn()}
        />,
      );

      expect(screen.getByText('Uncategorized')).toBeTruthy();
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
    it('deletes a custom saved view via ConfirmDialog -> onDeleteView and saves actual columns/tagFilter/search', () => {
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

      // Delete custom view via ConfirmDialog
      fireEvent.click(screen.getByRole('button', { name: 'Delete view My Metrics' }));
      const dialog = screen.getByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /Delete/i }));
      expect(onDeleteView).toHaveBeenCalledWith('v_custom_1');

      // Save view captures actual columns, tagFilter, and search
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

    it('ServicesToolbar hides irrelevant controls on Board view and uses Dropdown for filters', () => {
      const onChangeViewType = vi.fn();
      const onChangeSourceFilter = vi.fn();

      const { rerender } = render(
        <ServicesToolbar
          viewType="table"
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

      // Density, Group, and Customize are visible in table view
      expect(screen.getByRole('button', { name: /Group/i })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Density|Compact|Comfy/i })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Customize/i })).toBeTruthy();

      // Source dropdown opens and selects
      fireEvent.click(screen.getByRole('button', { name: /Source/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Docker' }));
      expect(onChangeSourceFilter).toHaveBeenCalledWith('docker');

      // Switch to board view: Group, Density, Customize should be hidden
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
  });
});
