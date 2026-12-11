import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { InspectorTab } from './components/AppCard';
import { BottomNav } from './components/BottomNav';
import { HomeView } from './components/HomeView';
import { Icon } from './components/Icon';
import { SafeModeUnlockPrompt } from './components/SafeModeUnlockPrompt';
import type { SavedViewPayload } from './components/ServicesToolbar';
import { Sidebar } from './components/Sidebar';
import { useToast } from './components/Toast';
import { TopBar } from './components/TopBar';
import { useAppRoute } from './hooks/useAppRoute';
import { useFocusTrap } from './hooks/useFocusTrap';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { usePortlyFilters } from './hooks/usePortlyFilters';
import { usePullToRefresh } from './hooks/usePullToRefresh';
import { useSafeMode } from './hooks/useSafeMode';
import { AppsProvider, useApps } from './state/AppsContext';
import { TelemetryProvider, useTelemetry } from './state/TelemetryContext';
import { DEFAULT_LAYOUT, resolveLayoutId } from './layouts/registry';
import type { LayoutId } from './layouts/types';
import type { AppearancePatch } from './components/AppearanceSettings';
import { THEMES, isThemeId, type ThemeSetting } from './theme/themes';
import { useTheme } from './theme/useTheme';
import type { AppItem, Category } from './types';
import { pickUnseenOpenedApp } from './utils/newAppDetector';

const AddAppModal = lazy(() => import('./components/AddAppModal').then((m) => ({ default: m.AddAppModal })));
const BulkActionBar = lazy(() => import('./components/BulkActionBar').then((m) => ({ default: m.BulkActionBar })));
const CommandPalette = lazy(() => import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })));
const KeyboardShortcutsModal = lazy(() =>
  import('./components/KeyboardShortcutsModal').then((m) => ({ default: m.KeyboardShortcutsModal })),
);
const ServicesToolbar = lazy(() =>
  import('./components/ServicesToolbar').then((m) => ({ default: m.ServicesToolbar })),
);
const TableView = lazy(() => import('./components/TableView').then((m) => ({ default: m.TableView })));
const AppDetail = lazy(() => import('./components/AppDetail').then((m) => ({ default: m.AppDetail })));
const BoardView = lazy(() => import('./components/BoardView').then((m) => ({ default: m.BoardView })));
const ConflictsView = lazy(() =>
  import('./components/ConflictsView').then((m) => ({ default: m.ConflictsView })),
);
const CustomizeDrawer = lazy(() =>
  import('./components/CustomizeDrawer').then((m) => ({ default: m.CustomizeDrawer })),
);
const GridView = lazy(() => import('./components/GridView').then((m) => ({ default: m.GridView })));
const HistoryView = lazy(() =>
  import('./components/HistoryView').then((m) => ({ default: m.HistoryView })),
);
const ListView = lazy(() => import('./components/ListView').then((m) => ({ default: m.ListView })));
const StacksView = lazy(() => import('./components/StacksView').then((m) => ({ default: m.StacksView })));
const SystemDrawer = lazy(() =>
  import('./components/SystemDrawer').then((m) => ({ default: m.SystemDrawer })),
);
const UserManagementDrawer = lazy(() =>
  import('./components/UserManagementDrawer').then((m) => ({ default: m.UserManagementDrawer })),
);

export type Theme = ThemeSetting;

const VALID_NAVS = new Set(['home', 'services', 'stacks', 'conflicts', 'activity']);
const NAV_TITLES: Record<string, string> = {
  home: 'Home',
  services: 'Services',
  stacks: 'Compose Stacks',
  conflicts: 'Conflicts',
  activity: 'Activity',
};

interface AppProps {
  user?: any;
  onLogout?: () => void;
}

const AppShell: React.FC<AppProps> = ({ user, onLogout }) => {
  const readOnly = user?.role === 'viewer';
  const { toast, success, error, warning, info } = useToast();
  const {
    apps,
    conflicts,
    categories,
    views,
    rules,
    events,
    settings,
    dockerAvailable,
    dockerMessage,
    initialLoading,
    initialLoadError,
    refresh,
    reloadAll,
    optimisticPin,
    reorderApps,
    setCategories,
    setViews,
  } = useApps();
  const { safeModeFromStream, unlockRemainingFromStream } = useTelemetry();

  const [activeNav, setActiveNav] = useState(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('nav');
      if (p && VALID_NAVS.has(p)) return p;
    } catch { /* ignore */ }
    return 'home';
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [density, setDensity] = useState<'compact' | 'comfy'>('compact');
  const [layout, setLayout] = useState<LayoutId>(DEFAULT_LAYOUT);
  const [showSystemPorts, setShowSystemPorts] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const cached = localStorage.getItem('portly.theme');
      if (cached && (cached === 'system' || isThemeId(cached))) return cached;
    } catch { /* ignore */ }
    return 'dark';
  });
  const [accent, setAccent] = useState(() => {
    try {
      const cached = localStorage.getItem('portly.accent');
      if (cached && /^#[0-9a-f]{6}$/i.test(cached)) return cached;
    } catch { /* ignore */ }
    return '#7C93FF';
  });
  const [kioskMode, setKioskMode] = useState(false);
  const [kioskAutoCycle, setKioskAutoCycle] = useState(false);
  const [dockerBannerDismissed, setDockerBannerDismissed] = useState(false);
  const [scanning, setScanning] = useState(false);
  const pullToRefresh = usePullToRefresh(() => refresh());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Overlays
  const { appId: detailAppId, open: openAppRoute, close: closeAppRoute } = useAppRoute();
  const [detailInitialTab, setDetailInitialTab] = useState<InspectorTab>('overview');
  const [showAddApp, setShowAddApp] = useState(false);
  const [adoptingApp, setAdoptingApp] = useState<AppItem | null>(null);
  const [showCustomize, setShowCustomize] = useState(false);
  const [showSystemDrawer, setShowSystemDrawer] = useState(false);
  const [systemDrawerSection, setSystemDrawerSection] = useState<string | undefined>(undefined);
  const [showUserManagement, setShowUserManagement] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);

  // Category modal state
  const [showCatModal, setShowCatModal] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [catName, setCatName] = useState('');
  const [catColor, setCatColor] = useState('#8C9EFF');
  const catModalRef = useFocusTrap<HTMLDivElement>(showCatModal, () => setShowCatModal(false));

  const filters = usePortlyFilters({
    apps,
    categories,
    views,
    activeNav,
    initialSettings: settings,
  });

  const safeModeHook = useSafeMode({
    initialSafeMode: settings.safe_mode !== 'false',
    readOnly,
    onNotify: { success, warning, error, info },
  });

  const { syncFromStream, setSafeMode } = safeModeHook;

  // Hydrate shell preferences once from backend settings
  const hydratedRef = useRef(false);
  useEffect(() => {
    if (hydratedRef.current || Object.keys(settings).length === 0) return;
    hydratedRef.current = true;
    if (settings.default_nav && VALID_NAVS.has(settings.default_nav)) {
      setActiveNav(settings.default_nav);
    }
    if (settings.theme && (settings.theme === 'system' || isThemeId(settings.theme))) {
      setTheme(settings.theme);
    }
    if (settings.layout) setLayout(resolveLayoutId(settings.layout));
    if (settings.show_system_ports !== undefined) {
      setShowSystemPorts(settings.show_system_ports === 'true');
    }
    const savedAccent = settings.accent || settings.accent_color;
    if (savedAccent) setAccent(savedAccent);
    if (settings.density === 'compact' || settings.density === 'comfy') setDensity(settings.density);
    if (settings.kiosk_auto_cycle !== undefined) {
      setKioskAutoCycle(settings.kiosk_auto_cycle === 'true');
    }
    if (settings.safe_mode !== undefined) {
      setSafeMode(settings.safe_mode !== 'false');
    }
  }, [settings, setSafeMode]);

  // Keep Safe Mode synchronized with SSE ticks
  useEffect(() => {
    if (safeModeFromStream !== null) {
      syncFromStream(safeModeFromStream, unlockRemainingFromStream);
    }
  }, [safeModeFromStream, unlockRemainingFromStream, syncFromStream]);

  // Theme & accent CSS variable sync (lazy loads theme CSS + sets data-theme, color-scheme, theme-color)
  const effectiveAccent =
    (accent === '#7C93FF' || accent === '#8C9EFF') &&
    theme !== 'dark' &&
    theme !== 'oled' &&
    theme !== 'light' &&
    theme !== 'system'
      ? ''
      : accent;
  useTheme(theme, effectiveAccent);

  useEffect(() => {
    try {
      localStorage.setItem('portly.theme', theme);
      if (accent) localStorage.setItem('portly.accent', accent);
    } catch { /* ignore */ }
  }, [theme, accent]);

  // Kiosk auto-cycle
  useEffect(() => {
    if (!kioskMode || !kioskAutoCycle) return;
    const cycle = ['home', 'services', 'conflicts'];
    const timer = setInterval(() => {
      setActiveNav((curr) => cycle[(cycle.indexOf(curr) + 1) % cycle.length]);
    }, 30000);
    return () => clearInterval(timer);
  }, [kioskMode, kioskAutoCycle]);

  const handleSelectNav = useCallback((nav: string) => {
    const normalized = nav === 'ports' ? 'services' : nav === 'overview' ? 'home' : nav;
    setActiveNav(VALID_NAVS.has(normalized) ? normalized : 'home');
    setMobileSidebarOpen(false);
  }, []);

  const closeAllOverlays = useCallback(() => {
    setShowShortcutsModal(false);
    setShowCommandPalette(false);
    setShowAddApp(false);
    setShowCustomize(false);
    setShowSystemDrawer(false);
    setShowUserManagement(false);
    setShowCatModal(false);
    if (detailAppId) closeAppRoute();
  }, [detailAppId, closeAppRoute]);

  useKeyboardShortcuts({
    onToggleCommandPalette: () => setShowCommandPalette((p) => !p),
    onToggleShortcutsModal: () => setShowShortcutsModal((p) => !p),
    onToggleKioskMode: () => setKioskMode((p) => !p),
    onEscape: closeAllOverlays,
    onChangeViewType: (vt) => {
      setActiveNav('services');
      filters.setViewType(vt);
    },
    onNavigate: handleSelectNav,
  });

  const handleTriggerScan = useCallback(async () => {
    if (readOnly || scanning) return;
    setScanning(true);
    try {
      await api.triggerScan();
      await refresh();
      success('Port scan completed.');
    } catch (e: any) {
      error(`Scan failed: ${e.message}`);
    } finally {
      setScanning(false);
    }
  }, [readOnly, scanning, refresh, success, error]);

  const handleOpenDetail = useCallback(
    (app: AppItem, tab: InspectorTab = 'overview') => {
      setDetailInitialTab(tab);
      openAppRoute(app.id);
    },
    [openAppRoute],
  );

  const handleAdoptApp = useCallback(async (app: AppItem) => {
    let enriched = app;
    try {
      const detail = await api.getAppDetail(app.id);
      if (detail?.app) {
        enriched = { ...app, ...detail.app };
      }
    } catch {
      // Fall back to snapshot app fields
    }
    setAdoptingApp(enriched);
    setShowAddApp(true);
  }, []);

  const handleTogglePin = useCallback(
    async (app: AppItem) => {
      if (readOnly) return;
      try {
        await optimisticPin(app.id);
      } catch (e: any) {
        error(`Failed to update pin: ${e.message}`);
      }
    },
    [readOnly, optimisticPin, error],
  );

  // Notify once per session when a newly discovered unpinned port opens
  useEffect(() => {
    if (initialLoading || readOnly || events.length === 0 || apps.length === 0) return;
    const found = pickUnseenOpenedApp(events, apps);
    if (!found) return;
    const label = found.display_name || found.name;
    toast(`New app detected: ${label}`, 'info', 7000, {
      label: 'Add to library',
      onClick: () => void handleTogglePin(found),
    });
  }, [events, apps, initialLoading, readOnly, toast, handleTogglePin]);

  const handleStartStop = useCallback(
    (app: AppItem, action: 'start' | 'stop') => {
      const label = `${action === 'start' ? 'Start' : 'Stop'} ${app.name}`;
      safeModeHook.requestAction(label, async () => {
        try {
          if (action === 'start') {
            await api.startApp(app.id);
          } else {
            await api.stopApp(app.id);
          }
          success(`${app.name} ${action} requested.`);
          await refresh();
        } catch (e: any) {
          error(`Action failed: ${e.message}`);
        }
      });
    },
    [safeModeHook, success, error, refresh],
  );

  const handleMoveCategory = useCallback(
    async (appId: string, categoryId: string) => {
      if (readOnly) return;
      try {
        await api.patchApp(appId, { category_id: categoryId, category_mode: 'manual' });
        await refresh();
      } catch (e: any) {
        error(`Failed to move category: ${e.message}`);
      }
    },
    [readOnly, refresh, error],
  );

  // Prune selectedIds when filteredApps changes
  useEffect(() => {
    const visibleIds = new Set(filters.filteredApps.map((a) => a.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => visibleIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [filters.filteredApps]);

  const handleBulkAction = useCallback(
    async (
      action: 'start' | 'stop' | 'restart' | 'pin' | 'unpin' | 'hide' | 'unhide' | 'move' | 'tag',
      extra?: { category_id?: string; tag?: string },
    ) => {
      if (readOnly || selectedIds.length === 0) return;
      const run = async () => {
        try {
          const res = await api.bulkAction({ ids: selectedIds, action, ...extra });
          if (res?.failed && res.failed.length > 0) {
            warning(
              `Bulk '${action}' partially completed: ${res.failed.length} of ${selectedIds.length} failed.`,
            );
          } else {
            success(`Bulk action '${action}' applied to ${selectedIds.length} service(s).`);
          }
          setSelectedIds([]);
          await refresh();
        } catch (e: any) {
          error(`Bulk action failed: ${e.message}`);
        }
      };

      if (action === 'start' || action === 'stop' || action === 'restart') {
        safeModeHook.requestAction(`Bulk ${action} (${selectedIds.length} services)`, run);
      } else {
        await run();
      }
    },
    [readOnly, selectedIds, safeModeHook, success, warning, error, refresh],
  );

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !catName.trim()) return;
    try {
      const saved = await api.saveCategory({
        id: editingCategory?.id,
        name: catName.trim(),
        color: catColor,
      });
      setCategories((prev) =>
        editingCategory
          ? prev.map((c) => (c.id === saved.id ? saved : c))
          : [...prev, saved],
      );
      setShowCatModal(false);
      setEditingCategory(null);
      setCatName('');
      success(`Category '${saved.name}' saved.`);
    } catch (err: any) {
      error(`Failed to save category: ${err.message}`);
    }
  };

  const handleDeleteCategory = async (catId: string) => {
    if (readOnly) return;
    try {
      await api.deleteCategory(catId);
      setCategories((prev) => prev.filter((c) => c.id !== catId));
      if (filters.categoryFilter === catId) filters.setCategoryFilter('');
      success('Category deleted.');
      await refresh();
    } catch (err: any) {
      error(`Failed to delete category: ${err.message}`);
    }
  };

  const handleSaveView = async (name: string, payload?: SavedViewPayload) => {
    if (readOnly || !name.trim()) return;
    try {
      const saved = await api.saveView({
        id: `view-${Date.now()}`,
        name: name.trim(),
        filters: payload?.filters ?? {},
        sort: payload?.sort ?? { by: filters.sortBy, dir: filters.sortDir },
        group_by: payload?.group_by ?? filters.groupBy,
        view_type: payload?.view_type ?? filters.viewType,
        columns: payload?.columns ?? [],
      });
      setViews((prev) => [...prev, saved]);
      filters.selectView(saved.id);
      success(`Saved view '${saved.name}'.`);
    } catch (err: any) {
      error(`Failed to save view: ${err.message}`);
    }
  };

  const handleDeleteView = async (viewId: string) => {
    if (readOnly) return;
    try {
      await api.deleteView(viewId);
      setViews((prev) => prev.filter((v) => v.id !== viewId));
      if (filters.activeViewId === viewId) filters.selectView('all');
      success('Saved view deleted.');
    } catch (err: any) {
      error(`Failed to delete view: ${err.message}`);
    }
  };

  const handleToggleTheme = () => {
    const order: Theme[] = ['dark', 'light', 'oled', 'system'];
    const idx = order.indexOf(theme);
    const next = order[(idx === -1 ? 0 : idx + 1) % order.length];
    setTheme(next);
    void api.updateSettings({ theme: next }).catch(() => {});
  };

  const handleAppearanceChange = async (patch: AppearancePatch) => {
    const prev = { layout, theme, accent, showSystemPorts };
    const payload: Record<string, string> = {};
    if (patch.layout !== undefined) {
      setLayout(patch.layout);
      payload.layout = patch.layout;
    }
    if (patch.theme !== undefined) {
      setTheme(patch.theme);
      payload.theme = patch.theme;
      const def = THEMES.find((t) => t.id === patch.theme);
      if (def) {
        setAccent(def.swatch[2]);
        payload.accent = def.swatch[2];
      }
    }
    if (patch.accent !== undefined) {
      setAccent(patch.accent);
      payload.accent = patch.accent;
    }
    if (patch.show_system_ports !== undefined) {
      setShowSystemPorts(patch.show_system_ports);
      payload.show_system_ports = String(patch.show_system_ports);
    }
    if (Object.keys(payload).length === 0) return;
    try {
      await api.updateSettings(payload);
    } catch (err: any) {
      setLayout(prev.layout);
      setTheme(prev.theme);
      setAccent(prev.accent);
      setShowSystemPorts(prev.showSystemPorts);
      error(`Failed to save appearance settings: ${err?.message || 'Error'}`);
    }
  };

  const pageTitle = NAV_TITLES[activeNav] ?? 'Home';

  return (
    <div
      id="portly-app-root"
      className={`app-shell${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}${kioskMode ? ' kiosk-mode' : ''}`}
    >
      <Sidebar
        activeNav={activeNav}
        onSelectNav={handleSelectNav}
        categories={categories}
        selectedCategory={filters.categoryFilter || null}
        onSelectCategory={(catId) => {
          filters.setCategoryFilter(catId || '');
          if (catId && activeNav !== 'home' && activeNav !== 'services') {
            setActiveNav('services');
          }
        }}
        onNewCategoryClick={() => {
          setEditingCategory(null);
          setCatName('');
          setCatColor('#8C9EFF');
          setShowCatModal(true);
        }}
        onEditCategory={(cat) => {
          setEditingCategory(cat);
          setCatName(cat.name);
          setCatColor(cat.color || '#8C9EFF');
          setShowCatModal(true);
        }}
        onDeleteCategory={handleDeleteCategory}
        conflictCount={conflicts.length}
        safeMode={safeModeHook.safeMode}
        onToggleSafeMode={(newVal, sec) => void safeModeHook.toggleSafeMode(newVal, sec)}
        unlockCountdown={safeModeHook.unlockCountdown}
        onOpenSettings={() => setShowCustomize(true)}
        onOpenUserManagement={() => setShowUserManagement(true)}
        user={user}
        readOnly={readOnly}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      <div className="app-main">
        <TopBar
          title={pageTitle}
          search={filters.search}
          onSearchChange={filters.setSearch}
          onOpenCommandPalette={() => setShowCommandPalette(true)}
          onOpenAddApp={() => {
            setAdoptingApp(null);
            setShowAddApp(true);
          }}
          onTriggerScan={handleTriggerScan}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          kioskMode={kioskMode}
          onToggleKiosk={() => setKioskMode((k) => !k)}
          user={user}
          onOpenUserManagement={() => setShowUserManagement(true)}
          onLogout={onLogout}
          readOnly={readOnly}
          onOpenSystemDrawer={() => {
            setSystemDrawerSection(undefined);
            setShowSystemDrawer(true);
          }}
          onOpenMobileMenu={() => setMobileSidebarOpen(true)}
          scanning={scanning}
        />

        <main className="app-page-body" {...pullToRefresh.bind}>
          {(pullToRefresh.refreshing || pullToRefresh.pullDistance > 16) && (
            <div className="pull-refresh-pill" aria-live="polite">
              {pullToRefresh.refreshing ? 'Refreshing…' : 'Pull to refresh'}
            </div>
          )}
          {initialLoadError && (
            <div className="attention-banner is-danger" role="alert">
              <div className="attention-banner-main">
                <Icon name="warning" size={16} color="var(--danger)" />
                <span>{initialLoadError}</span>
              </div>
              <div className="attention-banner-actions">
                <button type="button" className="btn-secondary btn-xs" onClick={() => void reloadAll()}>
                  Retry
                </button>
              </div>
            </div>
          )}

          {activeNav === 'home' && (
            <HomeView
              apps={filters.filteredApps}
              allApps={apps}
              categories={categories}
              conflicts={conflicts}
              dockerAvailable={dockerAvailable && !dockerBannerDismissed}
              dockerMessage={dockerMessage}
              onDismissDockerWarning={() => setDockerBannerDismissed(true)}
              initialLoading={initialLoading}
              readOnly={readOnly}
              safeMode={safeModeHook.safeMode}
              layout={layout}
              showSystemPorts={showSystemPorts}
              onToggleShowSystemPorts={() =>
                void handleAppearanceChange({ show_system_ports: !showSystemPorts })
              }
              density={density}
              onDensityChange={(d) => {
                setDensity(d);
                void api.updateSettings({ density: d }).catch(() => {});
              }}
              hasActiveFilters={filters.hasActiveFilters}
              sourceFilter={filters.sourceFilter}
              statusFilter={filters.statusFilter}
              categoryFilter={filters.categoryFilter}
              visibleFields={filters.visibleFields}
              onSourceFilterChange={filters.setSourceFilter}
              onStatusFilterChange={filters.setStatusFilter}
              onResetFilters={filters.resetFilters}
              onTogglePin={handleTogglePin}
              onStartStop={handleStartStop}
              onUnlockAndRun={async (_label, fn) => {
                const ok = await safeModeHook.toggleSafeMode(false, 300);
                if (ok) await fn();
              }}
              onOpenDetail={handleOpenDetail}
              onSelectNav={handleSelectNav}
              onReorderApps={reorderApps}
              onMoveCategory={handleMoveCategory}
              onRefreshApps={() => void refresh()}
              onAdoptApp={handleAdoptApp}
              onAddApp={() => {
                setAdoptingApp(null);
                setShowAddApp(true);
              }}
            />
          )}

          {activeNav === 'services' && (() => {
            const systemPortsCount = filters.filteredApps.filter(
              (a) => a.is_system_port === true && a.is_web !== true && !a.pinned,
            ).length;
            const servicesApps = showSystemPorts
              ? filters.filteredApps
              : filters.filteredApps.filter(
                  (a) => !(a.is_system_port === true && a.is_web !== true && !a.pinned),
                );
            const runInlineUnlock = async (_label: string, fn: () => void | Promise<void>) => {
              const ok = await safeModeHook.toggleSafeMode(false, 300);
              if (ok) await fn();
            };
            return (
            <div className="services-view">
              <Suspense fallback={null}>
              <ServicesToolbar
                viewType={filters.viewType}
                onChangeViewType={filters.setViewType}
                sourceFilter={filters.sourceFilter}
                onChangeSourceFilter={filters.setSourceFilter}
                statusFilter={filters.statusFilter}
                onChangeStatusFilter={filters.setStatusFilter}
                categoryFilter={filters.categoryFilter}
                onChangeCategoryFilter={filters.setCategoryFilter}
                tagFilter={filters.tagFilter}
                onChangeTagFilter={filters.setTagFilter}
                tags={filters.allTags}
                categories={categories}
                search={filters.search}
                sortBy={filters.sortBy}
                sortDir={filters.sortDir}
                onChangeSort={filters.setSort}
                groupBy={filters.groupBy}
                onChangeGroupBy={filters.setGroupBy}
                showHidden={filters.showHidden}
                onToggleShowHidden={() => filters.setShowHidden((h) => !h)}
                hiddenCount={filters.hiddenCount}
                density={density}
                onChangeDensity={(d) => {
                  setDensity(d);
                  void api.updateSettings({ density: d }).catch(() => {});
                }}
                onToggleCustomize={() => setShowCustomize(true)}
                visibleFields={filters.visibleFields}
                views={views}
                activeViewId={filters.activeViewId}
                onSelectView={filters.selectView}
                onSaveCurrentView={handleSaveView}
                onDeleteView={handleDeleteView}
                readOnly={readOnly}
                showSystemPorts={showSystemPorts}
                systemPortsCount={systemPortsCount}
                onToggleShowSystemPorts={() =>
                  void handleAppearanceChange({ show_system_ports: !showSystemPorts })
                }
              />

              <BulkActionBar
                selectedCount={selectedIds.length}
                readOnly={readOnly}
                categories={categories}
                onMoveToCategory={(catId) => void handleBulkAction('move', { category_id: catId })}
                onAddTag={(tag) => void handleBulkAction('tag', { tag })}
                onPin={() => void handleBulkAction('pin')}
                onUnpin={() => void handleBulkAction('unpin')}
                onHide={() => void handleBulkAction('hide')}
                onUnhide={() => void handleBulkAction('unhide')}
                onStart={() => void handleBulkAction('start')}
                onStop={() => void handleBulkAction('stop')}
                onRestart={() => void handleBulkAction('restart')}
                onClear={() => setSelectedIds([])}
              />
              </Suspense>

              <Suspense fallback={<div className="empty-state"><div className="empty-state-desc">Loading view…</div></div>}>
                {filters.viewType === 'table' && (
                  <TableView
                    apps={servicesApps}
                    selectedIds={selectedIds}
                    onToggleSelect={(id) =>
                      setSelectedIds((prev) =>
                        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
                      )
                    }
                    onSelectAll={() =>
                      setSelectedIds((prev) =>
                        prev.length === servicesApps.length
                          ? []
                          : servicesApps.map((a) => a.id),
                      )
                    }
                    categories={categories}
                    density={density}
                    onOpenDetail={handleOpenDetail}
                    onStartStop={handleStartStop}
                    onUnlockAndRun={(label, fn) => void runInlineUnlock(label, fn)}
                    onTogglePin={handleTogglePin}
                    onReorderApps={reorderApps}
                    onAdoptApp={handleAdoptApp}
                    safeMode={safeModeHook.safeMode}
                    readOnly={readOnly}
                    visibleFields={filters.visibleFields}
                    groupBy={filters.groupBy}
                    isFiltered={filters.hasActiveFilters}
                    isLoading={initialLoading}
                    onResetFilters={filters.resetFilters}
                  />
                )}
                {filters.viewType === 'grid' && (
                  <GridView
                    apps={servicesApps}
                    onOpenDetail={handleOpenDetail}
                    categories={categories}
                    visibleFields={filters.visibleFields}
                    onAdoptApp={handleAdoptApp}
                    density={density}
                    groupBy={filters.groupBy}
                    readOnly={readOnly}
                    safeMode={safeModeHook.safeMode}
                    onTogglePin={handleTogglePin}
                    onStartStop={handleStartStop}
                    onUnlockAndRun={(label, fn) => void runInlineUnlock(label, fn)}
                    isFiltered={filters.hasActiveFilters}
                    isLoading={initialLoading}
                    onResetFilters={filters.resetFilters}
                  />
                )}
                {filters.viewType === 'list' && (
                  <ListView
                    apps={servicesApps}
                    onOpenDetail={handleOpenDetail}
                    categories={categories}
                    density={density}
                    groupBy={filters.groupBy}
                    readOnly={readOnly}
                    onTogglePin={handleTogglePin}
                    isFiltered={filters.hasActiveFilters}
                    isLoading={initialLoading}
                    onResetFilters={filters.resetFilters}
                  />
                )}
                {filters.viewType === 'board' && (
                  <BoardView
                    apps={servicesApps}
                    categories={categories}
                    onOpenDetail={handleOpenDetail}
                    onMoveAppCategory={handleMoveCategory}
                    onNewCategoryClick={() => {
                      setEditingCategory(null);
                      setCatName('');
                      setCatColor('#8C9EFF');
                      setShowCatModal(true);
                    }}
                    readOnly={readOnly}
                    isFiltered={filters.hasActiveFilters}
                    isLoading={initialLoading}
                    onResetFilters={filters.resetFilters}
                  />
                )}
              </Suspense>
            </div>
            );
          })()}

          {activeNav === 'stacks' && (
            <Suspense fallback={<div className="empty-state"><div className="empty-state-desc">Loading stacks…</div></div>}>
              <StacksView
                safeMode={safeModeHook.safeMode}
                readOnly={readOnly}
                onUnlockAndRun={(label, fn) => {
              safeModeHook.requestAction(label, fn);
            }}
              />
            </Suspense>
          )}

          {activeNav === 'conflicts' && (
            <Suspense fallback={<div className="empty-state"><div className="empty-state-desc">Loading conflicts…</div></div>}>
              <ConflictsView
                conflicts={conflicts}
                apps={apps}
                onOpenDetail={handleOpenDetail}
                onSelectNav={handleSelectNav}
                readOnly={readOnly}
              />
            </Suspense>
          )}

          {activeNav === 'activity' && (
            <Suspense fallback={<div className="empty-state"><div className="empty-state-desc">Loading activity…</div></div>}>
              <HistoryView events={events} onRefreshEvents={() => void reloadAll()} />
            </Suspense>
          )}
        </main>
      </div>

      <BottomNav
        activeNav={activeNav}
        onSelectNav={handleSelectNav}
        conflictCount={conflicts.length}
        onOpenSettings={() => setShowCustomize(true)}
        onOpenSystem={() => {
          setSystemDrawerSection(undefined);
          setShowSystemDrawer(true);
        }}
        onOpenUsers={() => setShowUserManagement(true)}
        onOpenAddApp={() => {
          setAdoptingApp(null);
          setShowAddApp(true);
        }}
        onToggleTheme={handleToggleTheme}
        onLogout={onLogout}
        readOnly={readOnly}
      />

      {/* Overlays */}
      <Suspense fallback={null}>
        {detailAppId && (!initialLoading || apps.some((a) => a.id === detailAppId)) && (
          <AppDetail
            appId={detailAppId}
            apps={apps}
            initialTab={detailInitialTab}
            onClose={closeAppRoute}
            categories={categories}
            safeMode={safeModeHook.safeMode}
            readOnly={readOnly}
            onRefreshApps={() => void refresh()}
            onUnlockAndRun={async (_label, fn) => {
              const ok = await safeModeHook.toggleSafeMode(false, 300);
              if (ok) await fn();
            }}
            onAdoptApp={handleAdoptApp}
            onTogglePin={handleTogglePin}
          />
        )}

        {showAddApp && !readOnly && (
          <AddAppModal
            onClose={() => {
              setShowAddApp(false);
              setAdoptingApp(null);
            }}
            categories={categories}
            availableApps={apps}
            onAppAdded={() => void refresh()}
            initialAdoptApp={adoptingApp}
          />
        )}

        {showSystemDrawer && (
          <SystemDrawer
            onClose={() => setShowSystemDrawer(false)}
            defaultSection={systemDrawerSection}
            readOnly={readOnly}
          />
        )}

        {showCustomize && (
          <CustomizeDrawer
            onClose={() => setShowCustomize(false)}
            layout={layout}
            showSystemPorts={showSystemPorts}
            onChangeAppearance={(patch) => void handleAppearanceChange(patch)}
            viewType={filters.viewType}
            onChangeViewType={filters.setViewType}
            defaultNav={filters.defaultNav}
            onChangeDefaultNav={filters.setDefaultNav}
            theme={theme}
            onChangeTheme={(t) => {
              setTheme(t);
              void api.updateSettings({ theme: t }).catch(() => {});
            }}
            density={density}
            onChangeDensity={(d) => {
              setDensity(d);
              void api.updateSettings({ density: d }).catch(() => {});
            }}
            groupBy={filters.groupBy}
            onChangeGroupBy={filters.setGroupBy}
            sortBy={filters.sortBy}
            onChangeSortBy={filters.setSortBy}
            categories={categories}
            rules={rules}
            onRulesUpdated={() => void reloadAll()}
            accent={accent}
            onChangeAccent={(col) => {
              setAccent(col);
              void api.updateSettings({ accent: col }).catch(() => {});
            }}
            visibleFields={filters.visibleFields}
            onToggleField={filters.toggleField}
            readOnly={readOnly}
          />
        )}

        {showUserManagement && !readOnly && (
          <UserManagementDrawer
            isOpen={showUserManagement}
            onClose={() => setShowUserManagement(false)}
            currentUser={user}
          />
        )}
      </Suspense>

      <Suspense fallback={null}>
        {showCommandPalette && (
          <CommandPalette
            isOpen={showCommandPalette}
            onClose={() => setShowCommandPalette(false)}
            apps={apps}
            onSelectApp={(a) => handleOpenDetail(a, 'overview')}
            onTriggerScan={() => void handleTriggerScan()}
            onSwitchView={(vt) => {
              setActiveNav('services');
              filters.setViewType(vt);
            }}
            onOpenAddApp={() => {
              setAdoptingApp(null);
              setShowAddApp(true);
            }}
            onToggleSafeMode={() => void safeModeHook.toggleSafeMode(!safeModeHook.safeMode)}
            safeMode={safeModeHook.safeMode}
            readOnly={readOnly}
          />
        )}

        {showShortcutsModal && (
          <KeyboardShortcutsModal
            isOpen={showShortcutsModal}
            onClose={() => setShowShortcutsModal(false)}
          />
        )}
      </Suspense>

      <SafeModeUnlockPrompt
        pendingAction={safeModeHook.pendingAction}
        onUnlockAndProceed={async (sec) => {
          await safeModeHook.unlockAndRun(sec);
        }}
        onCancel={safeModeHook.cancelPending}
      />

      {kioskMode && (
        <div
          className="bulk-action-bar"
          role="region"
          aria-label="Kiosk controls"
        >
          <span className="badge badge-accent">Kiosk Mode</span>
          <button
            type="button"
            className={kioskAutoCycle ? 'btn-primary btn-xs' : 'btn-secondary btn-xs'}
            aria-pressed={kioskAutoCycle}
            onClick={() => {
              const next = !kioskAutoCycle;
              setKioskAutoCycle(next);
              void api.updateSettings({ kiosk_auto_cycle: String(next) }).catch(() => {});
            }}
          >
            Auto-Cycle: {kioskAutoCycle ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            className="btn-secondary btn-xs"
            onClick={() => setKioskMode(false)}
          >
            Exit Kiosk
          </button>
        </div>
      )}

      {showCatModal && !readOnly && (
        <div className="modal-backdrop" onClick={() => setShowCatModal(false)}>
          <div
            ref={catModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="cat-modal-title"
            className="modal-content"
            style={{ maxWidth: 400 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="cat-modal-title" className="drawer-title">
                {editingCategory ? 'Edit Category' : 'New Category'}
              </h3>
              <button
                type="button"
                className="btn-icon btn-sm"
                onClick={() => setShowCatModal(false)}
                aria-label="Close"
              >
                <Icon name="x" size={14} />
              </button>
            </div>
            <form onSubmit={handleSaveCategory}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
                <div className="field-group">
                  <label htmlFor="cat-name-input" className="field-label">
                    Category Name
                  </label>
                  <input
                    id="cat-name-input"
                    type="text"
                    required
                    autoFocus
                    value={catName}
                    onChange={(e) => setCatName(e.target.value)}
                    placeholder="e.g. Media & Streaming"
                    className="input"
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="cat-color-input" className="field-label">
                    Badge Color
                  </label>
                  <input
                    id="cat-color-input"
                    type="color"
                    value={catColor}
                    onChange={(e) => setCatColor(e.target.value)}
                    className="accent-swatch-btn"
                    style={{ padding: 0, cursor: 'pointer' }}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => setShowCatModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn-primary btn-sm">
                  {editingCategory ? 'Save Changes' : 'Create Category'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export const App: React.FC<AppProps> = (props) => (
  <TelemetryProvider>
    <AppsProvider>
      <AppShell {...props} />
    </AppsProvider>
  </TelemetryProvider>
);
