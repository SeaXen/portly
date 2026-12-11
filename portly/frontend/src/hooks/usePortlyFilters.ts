import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { AppItem, Category, ViewItem } from '../types';
import type { ViewType } from '../utils/shortcuts';

const DEFAULT_VISIBLE_FIELDS: Record<string, boolean> = {
  port: true,
  source: true,
  bind: true,
  cpuram: true,
  uptime: true,
};

export function isExposedBind(bind?: string | null): boolean {
  if (!bind) return false;
  const normalized = bind.trim().toLowerCase();
  return normalized === '0.0.0.0' || normalized === '::' || normalized === '[::]' || normalized === '*';
}

export interface UsePortlyFiltersOptions {
  apps?: AppItem[];
  categories?: Category[];
  views?: ViewItem[];
  activeNav?: string;
  initialSettings?: Record<string, string>;
  persist?: boolean;
}

export function usePortlyFilters(options?: UsePortlyFiltersOptions): {
  categoryFilter: string;
  setCategoryFilter: (val: string) => void;
  sourceFilter: string;
  setSourceFilter: (val: string) => void;
  statusFilter: string;
  setStatusFilter: React.Dispatch<React.SetStateAction<string>>;
  tagFilter: string;
  setTagFilter: React.Dispatch<React.SetStateAction<string>>;
  search: string;
  setSearch: React.Dispatch<React.SetStateAction<string>>;
  sortBy: string;
  setSortBy: (sb: string) => void;
  sortDir: 'asc' | 'desc';
  setSortDir: (dir: 'asc' | 'desc') => void;
  setSort: (by: string, dir: 'asc' | 'desc') => void;
  groupBy: string;
  setGroupBy: (gb: string) => void;
  showHidden: boolean;
  setShowHidden: React.Dispatch<React.SetStateAction<boolean>>;
  activeViewId: string;
  setActiveViewId: React.Dispatch<React.SetStateAction<string>>;
  selectView: (viewId: string) => void;
  defaultNav: string;
  setDefaultNav: (nav: string) => void;
  viewType: ViewType;
  setViewType: (vt: ViewType) => void;
  visibleFields: Record<string, boolean>;
  setVisibleFields: (
    updater: Record<string, boolean> | ((prev: Record<string, boolean>) => Record<string, boolean>),
  ) => void;
  toggleField: (field: string) => void;
  hasActiveFilters: boolean;
  resetFilters: () => void;
  applySettings: (settings: Record<string, string>) => void;
  visibleApps: AppItem[];
  hiddenCount: number;
  allTags: string[];
  viewCounts: { dev: number; exposed: number; docker: number };
  filteredApps: AppItem[];
};
export function usePortlyFilters(
  apps: AppItem[],
  activeNav?: string,
  options?: Omit<UsePortlyFiltersOptions, 'apps' | 'activeNav'>,
): ReturnType<typeof usePortlyFiltersImpl>;
export function usePortlyFilters(
  appsOrOptions: AppItem[] | UsePortlyFiltersOptions = {},
  activeNavArg?: string,
  extraOptions?: Omit<UsePortlyFiltersOptions, 'apps' | 'activeNav'>,
) {
  const normalized: UsePortlyFiltersOptions = Array.isArray(appsOrOptions)
    ? {
        ...extraOptions,
        apps: appsOrOptions,
        activeNav: activeNavArg ?? 'home',
      }
    : appsOrOptions;
  return usePortlyFiltersImpl(normalized);
}

function usePortlyFiltersImpl(options: UsePortlyFiltersOptions = {}) {
  const {
    apps = [],
    categories = [],
    views = [],
    activeNav = 'home',
    initialSettings,
    persist = true,
  } = options;

  const [categoryFilter, setCategoryFilterState] = useState('');
  const [sourceFilter, setSourceFilterState] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [search, setSearch] = useState('');
  const [sortBy, setSortByState] = useState('port');
  const [sortDir, setSortDirState] = useState<'asc' | 'desc'>('asc');
  const [groupBy, setGroupByState] = useState('none');
  const [showHidden, setShowHidden] = useState(false);
  const [activeViewId, setActiveViewId] = useState('all');

  const setCategoryFilter = useCallback((val: string) => {
    setCategoryFilterState(val);
    setActiveViewId((prev) => (prev === 'dev' ? 'all' : prev));
  }, []);

  const setSourceFilter = useCallback((val: string) => {
    setSourceFilterState(val);
    setActiveViewId((prev) => (prev === 'docker' ? 'all' : prev));
  }, []);

  const [defaultNav, setDefaultNavState] = useState('home');
  const [viewType, setViewTypeState] = useState<ViewType>('table');
  const [visibleFields, setVisibleFieldsState] = useState<Record<string, boolean>>(DEFAULT_VISIBLE_FIELDS);

  const settingsQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const persistSettings = useCallback(
    (patch: Record<string, string>) => {
      if (!persist) return;
      settingsQueueRef.current = settingsQueueRef.current
        .then(() => api.updateSettings(patch))
        .catch(() => {});
    },
    [persist],
  );

  const applySettings = useCallback((settings: Record<string, string>) => {
    if (settings.default_nav) {
      setDefaultNavState(settings.default_nav);
    }
    const vt = settings.view_type || settings.default_view;
    if (vt === 'table' || vt === 'grid' || vt === 'list' || vt === 'board') {
      setViewTypeState(vt);
    }
    if (settings.group_by) {
      setGroupByState(settings.group_by);
    }
    if (settings.sort_by) {
      setSortByState(settings.sort_by);
    }
    if (settings.sort_dir === 'asc' || settings.sort_dir === 'desc') {
      setSortDirState(settings.sort_dir);
    }
    if (settings.visible_fields) {
      try {
        const parsed = JSON.parse(settings.visible_fields);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          setVisibleFieldsState((prev) => ({ ...prev, ...parsed }));
        }
      } catch {
        // Ignore malformed persisted JSON.
      }
    }
  }, []);

  const hydratedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialSettings || Object.keys(initialSettings).length === 0) return;
    const sig = JSON.stringify({
      default_nav: initialSettings.default_nav,
      view_type: initialSettings.view_type || initialSettings.default_view,
      group_by: initialSettings.group_by,
      sort_by: initialSettings.sort_by,
      sort_dir: initialSettings.sort_dir,
      visible_fields: initialSettings.visible_fields,
    });
    if (hydratedRef.current === sig) return;
    hydratedRef.current = sig;
    applySettings(initialSettings);
  }, [initialSettings, applySettings]);

  const setDefaultNav = useCallback(
    (nav: string) => {
      setDefaultNavState(nav);
      persistSettings({ default_nav: nav });
    },
    [persistSettings],
  );

  const setViewType = useCallback(
    (vt: ViewType) => {
      setViewTypeState(vt);
      persistSettings({ view_type: vt });
    },
    [persistSettings],
  );

  const setVisibleFields = useCallback(
    (updater: Record<string, boolean> | ((prev: Record<string, boolean>) => Record<string, boolean>)) => {
      setVisibleFieldsState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        persistSettings({ visible_fields: JSON.stringify(next) });
        return next;
      });
    },
    [persistSettings],
  );

  const toggleField = useCallback(
    (field: string) => {
      setVisibleFields((prev) => ({ ...prev, [field]: !prev[field] }));
    },
    [setVisibleFields],
  );

  const setGroupBy = useCallback(
    (gb: string) => {
      setGroupByState(gb);
      persistSettings({ group_by: gb });
    },
    [persistSettings],
  );

  const setSortBy = useCallback(
    (sb: string) => {
      setSortByState(sb);
      persistSettings({ sort_by: sb });
    },
    [persistSettings],
  );

  const setSortDir = useCallback(
    (dir: 'asc' | 'desc') => {
      setSortDirState(dir);
      persistSettings({ sort_dir: dir });
    },
    [persistSettings],
  );

  const setSort = useCallback(
    (by: string, dir: 'asc' | 'desc') => {
      setSortByState(by);
      setSortDirState(dir);
      persistSettings({ sort_by: by, sort_dir: dir });
    },
    [persistSettings],
  );

  const selectView = useCallback(
    (viewId: string) => {
      setActiveViewId(viewId);

      const custom = views.find((v) => v.id === viewId);
      if (custom) {
        setSourceFilterState(custom.filters?.source || '');
        setStatusFilter(custom.filters?.status || '');
        setCategoryFilterState(custom.filters?.category || '');
        if (custom.sort) {
          setSortByState(custom.sort.by || 'port');
          setSortDirState((custom.sort.dir as 'asc' | 'desc') || 'asc');
        }
        if (custom.group_by) {
          setGroupByState(custom.group_by);
        }
        if (custom.view_type) {
          setViewTypeState(custom.view_type);
        }
        return;
      }

      if (viewId === 'all') {
        setSourceFilterState('');
        setStatusFilter('');
        setCategoryFilterState('');
      } else if (viewId === 'dev') {
        setSourceFilterState('');
        setStatusFilter('');
        setCategoryFilterState('development');
      } else if (viewId === 'exposed') {
        setSourceFilterState('');
        setStatusFilter('');
        setCategoryFilterState('');
      } else if (viewId === 'docker') {
        setSourceFilterState('docker');
        setStatusFilter('');
        setCategoryFilterState('');
      }
    },
    [views],
  );

  const hasActiveFilters = Boolean(
    search.trim() ||
      categoryFilter ||
      sourceFilter ||
      statusFilter ||
      tagFilter ||
      showHidden ||
      (activeViewId && activeViewId !== 'all'),
  );

  const resetFilters = useCallback(() => {
    setSearch('');
    setCategoryFilterState('');
    setSourceFilterState('');
    setStatusFilter('');
    setTagFilter('');
    setShowHidden(false);
    setActiveViewId('all');
  }, []);

  const visibleApps = useMemo(() => apps.filter((a) => !a.hidden), [apps]);
  const hiddenCount = apps.length - visibleApps.length;

  const allTags = useMemo(
    () => [...new Set(visibleApps.flatMap((a) => a.tags || []))].sort(),
    [visibleApps],
  );

  const viewCounts = useMemo(() => {
    let dev = 0;
    let exposed = 0;
    let docker = 0;
    for (const a of visibleApps) {
      if (a.category_id === 'development') dev++;
      if (isExposedBind(a.bind)) exposed++;
      if (a.source === 'docker') docker++;
    }
    return { dev, exposed, docker };
  }, [visibleApps]);

  const filteredApps = useMemo(() => {
    let list = showHidden ? apps : visibleApps;

    if (activeNav === 'docker') {
      list = list.filter((a) => a.source === 'docker');
    } else if (activeNav === 'conflicts') {
      list = list.filter((a) => a.status === 'conflict');
    }

    if (activeViewId === 'exposed') {
      list = list.filter((a) => isExposedBind(a.bind));
    }

    if (categoryFilter) {
      list = list.filter((a) => a.category_id === categoryFilter);
    }

    if (sourceFilter) {
      const targetSource = sourceFilter.toLowerCase();
      list = list.filter((a) => a.source.toLowerCase() === targetSource);
    }

    if (statusFilter) {
      const targetStatus = statusFilter.toLowerCase();
      list = list.filter((a) => a.status.toLowerCase() === targetStatus);
    }

    if (tagFilter) {
      list = list.filter((a) => (a.tags || []).includes(tagFilter));
    }

    if (search.trim()) {
      const s = search.trim().toLowerCase();
      list = list.filter(
        (a) =>
          a.name.toLowerCase().includes(s) ||
          String(a.port).includes(s) ||
          (a.process_name && a.process_name.toLowerCase().includes(s)) ||
          (a.image && a.image.toLowerCase().includes(s)) ||
          (a.host && a.host.toLowerCase().includes(s)) ||
          (a.tags || []).some((t) => t.toLowerCase().includes(s)),
      );
    }

    const catNameMap = new Map(categories.map((c) => [c.id, c.name]));
    const compare = (a: AppItem, b: AppItem) => {
      let diff = 0;
      if (sortBy === 'port') {
        if (a.port <= 0 && b.port > 0) return sortDir === 'asc' ? 1 : -1;
        if (b.port <= 0 && a.port > 0) return sortDir === 'asc' ? -1 : 1;
        diff = a.port - b.port;
      } else if (sortBy === 'name') diff = a.name.localeCompare(b.name);
      else if (sortBy === 'cpu') diff = (a.cpu_percent || 0) - (b.cpu_percent || 0);
      else if (sortBy === 'ram') diff = (a.ram_mb || 0) - (b.ram_mb || 0);
      else if (sortBy === 'uptime') diff = (a.uptime_sec || 0) - (b.uptime_sec || 0);
      else if (sortBy === 'status') diff = a.status.localeCompare(b.status);
      else if (sortBy === 'category') {
        diff = (catNameMap.get(a.category_id) || '').localeCompare(catNameMap.get(b.category_id) || '');
      } else if (sortBy === 'order') {
        diff = (a.sort_order || 0) - (b.sort_order || 0);
      }
      return sortDir === 'asc' ? diff : -diff;
    };

    const pinned = list.filter((a) => a.pinned).sort(compare);
    const unpinned = list.filter((a) => !a.pinned).sort(compare);
    return [...pinned, ...unpinned];
  }, [
    apps,
    visibleApps,
    showHidden,
    activeNav,
    activeViewId,
    categoryFilter,
    sourceFilter,
    statusFilter,
    tagFilter,
    search,
    categories,
    sortBy,
    sortDir,
  ]);

  return {
    categoryFilter,
    setCategoryFilter,
    sourceFilter,
    setSourceFilter,
    statusFilter,
    setStatusFilter,
    tagFilter,
    setTagFilter,
    search,
    setSearch,
    sortBy,
    setSortBy,
    sortDir,
    setSortDir,
    setSort,
    groupBy,
    setGroupBy,
    showHidden,
    setShowHidden,
    activeViewId,
    setActiveViewId,
    selectView,
    defaultNav,
    setDefaultNav,
    viewType,
    setViewType,
    visibleFields,
    setVisibleFields,
    toggleField,
    hasActiveFilters,
    resetFilters,
    applySettings,
    visibleApps,
    hiddenCount,
    allTags,
    viewCounts,
    filteredApps,
  };
}
