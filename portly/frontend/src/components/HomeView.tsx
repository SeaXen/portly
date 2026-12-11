import React, { Suspense, useMemo, useState } from 'react';
import { useOptionalTelemetry } from '../state/TelemetryContext';
import { groupApps } from '../layouts/groupApps';
import { LAYOUTS, resolveLayoutId } from '../layouts/registry';
import type { AppGroup, LayoutId, LayoutTelemetry } from '../layouts/types';
import type { AppItem, Category, ConflictItem } from '../types';
import type { InspectorTab } from './AppCard';
import { Icon } from './Icon';
import { SystemPortsChip } from './SystemPortsChip';

export interface HomeViewProps {
  apps: AppItem[];
  allApps?: AppItem[];
  categories: Category[];
  conflicts?: ConflictItem[];
  dockerAvailable?: boolean;
  dockerMessage?: string;
  onDismissDockerWarning?: () => void;
  initialLoading?: boolean;
  readOnly?: boolean;
  safeMode?: boolean;
  density?: 'comfy' | 'compact';
  onDensityChange?: (density: 'comfy' | 'compact') => void;
  layout?: LayoutId | string;
  showSystemPorts?: boolean;
  onToggleShowSystemPorts?: () => void;
  hasActiveFilters?: boolean;
  sourceFilter?: string;
  statusFilter?: string;
  categoryFilter?: string;
  visibleFields?: Record<string, boolean>;
  onSourceFilterChange?: (source: string) => void;
  onStatusFilterChange?: (status: string) => void;
  onResetFilters?: () => void;
  onTogglePin: (app: AppItem) => void;
  onStartStop?: (app: AppItem, action: 'start' | 'stop') => void;
  onUnlockAndRun?: (label: string, fn: () => void) => void;
  onOpenDetail: (app: AppItem, tab?: InspectorTab) => void;
  onSelectNav: (nav: string) => void;
  onReorderApps: (orderedIds: string[]) => void;
  onMoveCategory: (appId: string, categoryId: string) => void;
  onAddApp?: () => void;
  onRefreshApps?: () => void;
  onAdoptApp?: (app: AppItem) => void;
}

const HomeSkeleton: React.FC = () => (
  <div className="empty-state" aria-label="Loading layout">
    <div className="empty-state-desc">Loading launcher…</div>
  </div>
);

export const HomeView: React.FC<HomeViewProps> = ({
  apps,
  allApps,
  categories,
  conflicts = [],
  dockerAvailable = true,
  dockerMessage = '',
  onDismissDockerWarning,
  initialLoading = false,
  readOnly = false,
  safeMode = true,
  density = 'compact',
  onDensityChange,
  layout = 'd',
  showSystemPorts: controlledShowSys,
  onToggleShowSystemPorts,
  sourceFilter: controlledSource,
  statusFilter: controlledStatus,
  onSourceFilterChange,
  onStatusFilterChange,
  onResetFilters,
  onTogglePin,
  onStartStop,
  onUnlockAndRun,
  onOpenDetail,
  onSelectNav,
  onRefreshApps,
  onAdoptApp,
}) => {
  const telemetryCtx = useOptionalTelemetry();
  const [localSource, setLocalSource] = useState('');
  const [localStatus, setLocalStatus] = useState('');
  const [localShowSys, setLocalShowSys] = useState(false);
  const [recentOnly, setRecentOnly] = useState(false);

  const activeSource = onSourceFilterChange ? (controlledSource ?? '') : localSource;
  const activeStatus = onStatusFilterChange ? (controlledStatus ?? '') : localStatus;
  const showSys = controlledShowSys !== undefined ? controlledShowSys : localShowSys;

  const resolvedLayout = resolveLayoutId(layout);
  const LayoutComponent = LAYOUTS[resolvedLayout].component;

  const systemPortsCount = useMemo(
    () => (allApps ?? apps).filter((a) => a.is_system_port === true && !a.hidden).length,
    [allApps, apps],
  );

  const filteredByChip = useMemo(() => {
    return apps.filter((a) => {
      if (activeSource && a.source !== activeSource) return false;
      if (activeStatus === 'up' && a.status !== 'up') return false;
      return true;
    });
  }, [apps, activeSource, activeStatus]);

  const groups = useMemo(() => {
    const base = groupApps(filteredByChip, { showSystemPorts: showSys });
    if (!recentOnly) return base;
    let recentIds: string[] = [];
    try {
      recentIds = JSON.parse(localStorage.getItem('portly.recent') || '[]');
      if (!Array.isArray(recentIds)) recentIds = [];
    } catch {
      recentIds = [];
    }
    const byId = new Map(base.map((g) => [g.id, g]));
    return recentIds.map((id) => byId.get(id)).filter((g): g is AppGroup => Boolean(g));
  }, [filteredByChip, showSys, recentOnly]);

  const telemetry: LayoutTelemetry = useMemo(
    () => ({
      cpu: telemetryCtx?.stats?.cpu?.percent,
      ram: telemetryCtx?.stats?.memory?.percent,
      disk: telemetryCtx?.stats?.disk?.percent,
      ports: apps.length,
      conflicts: conflicts.length,
    }),
    [telemetryCtx?.stats, apps.length, conflicts.length],
  );

  const handleOpen = (group: AppGroup) => {
    const url = group.primary.open_url;
    if (!url) return;
    try {
      const prev: string[] = JSON.parse(localStorage.getItem('portly.recent') || '[]');
      const next = [group.id, ...prev.filter((id) => id !== group.id)].slice(0, 20);
      localStorage.setItem('portly.recent', JSON.stringify(next));
    } catch {
      // Ignore storage failures
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleToggleSys = () => {
    if (onToggleShowSystemPorts) onToggleShowSystemPorts();
    else setLocalShowSys((s) => !s);
  };

  const setSource = (src: string) => {
    if (onSourceFilterChange) onSourceFilterChange(src);
    else setLocalSource(src);
  };

  const setStatus = (st: string) => {
    if (onStatusFilterChange) onStatusFilterChange(st);
    else setLocalStatus(st);
  };

  return (
    <div className="home-view" data-layout={resolvedLayout}>
      {conflicts.length > 0 && (
        <div className="attention-banner" role="region" aria-label="Attention">
          <div className="attention-banner-main">
            <Icon name="warning" size={16} />
            <span>
              {conflicts.length === 1 ? '1 port conflict' : `${conflicts.length} port conflicts`}
            </span>
          </div>
          <button
            type="button"
            className="btn-secondary btn-xs"
            onClick={() => onSelectNav('conflicts')}
          >
            Fix conflicts
          </button>
        </div>
      )}

      {!dockerAvailable && (
        <div className="inspector-banner is-warning" role="status">
          <span>{dockerMessage || 'Docker daemon is not reachable.'}</span>
          {onDismissDockerWarning && (
            <button type="button" className="btn-ghost btn-xs" onClick={onDismissDockerWarning}>
              Dismiss
            </button>
          )}
        </div>
      )}

      <div className="home-toolbar-row">
        <div className="home-filter-pills" role="group" aria-label="Quick filters">
          <button
            type="button"
            className={`filter-chip${!activeSource && !activeStatus && !recentOnly ? ' is-active' : ''}`}
            onClick={() => {
              setSource('');
              setStatus('');
              setRecentOnly(false);
            }}
          >
            All
          </button>
          <button
            type="button"
            className={`filter-chip${recentOnly ? ' is-active' : ''}`}
            aria-pressed={recentOnly}
            onClick={() => setRecentOnly((r) => !r)}
          >
            Recent
          </button>
          <button
            type="button"
            className={`filter-chip${activeStatus === 'up' ? ' is-active' : ''}`}
            onClick={() => setStatus(activeStatus === 'up' ? '' : 'up')}
          >
            Running
          </button>
          <button
            type="button"
            className={`filter-chip${activeSource === 'docker' ? ' is-active' : ''}`}
            onClick={() => setSource(activeSource === 'docker' ? '' : 'docker')}
          >
            Docker
          </button>
          <button
            type="button"
            className={`filter-chip${activeSource === 'host' ? ' is-active' : ''}`}
            onClick={() => setSource(activeSource === 'host' ? '' : 'host')}
          >
            Host
          </button>
          <button
            type="button"
            className={`filter-chip${activeSource === 'custom' ? ' is-active' : ''}`}
            onClick={() => setSource(activeSource === 'custom' ? '' : 'custom')}
          >
            Custom
          </button>
          <SystemPortsChip
            count={systemPortsCount}
            shown={showSys}
            onToggle={handleToggleSys}
          />
        </div>

        <div className="home-toolbar-right">
          {onDensityChange && (
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn${density === 'comfy' ? ' is-active' : ''}`}
                onClick={() => onDensityChange('comfy')}
              >
                Comfy
              </button>
              <button
                type="button"
                className={`segmented-btn${density === 'compact' ? ' is-active' : ''}`}
                onClick={() => onDensityChange('compact')}
              >
                Compact
              </button>
            </div>
          )}
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => onSelectNav('services')}
          >
            Services view
          </button>
        </div>
      </div>

      <Suspense fallback={<HomeSkeleton />}>
        <LayoutComponent
          groups={groups}
          categories={categories}
          telemetry={telemetry}
          onOpen={handleOpen}
          onSelect={(g) => onOpenDetail(g.primary, 'overview')}
          onTogglePin={(g) => {
            if (!readOnly) onTogglePin(g.primary);
          }}
          onStart={
            onStartStop ? (g) => onStartStop(g.primary, 'start') : undefined
          }
          onStop={
            onStartStop ? (g) => onStartStop(g.primary, 'stop') : undefined
          }
          density={density}
          initialLoading={initialLoading}
          onResetFilters={onResetFilters}
          safeMode={safeMode}
          readOnly={readOnly}
          onRefreshApps={onRefreshApps}
          onUnlockAndRun={onUnlockAndRun}
          onAdoptApp={onAdoptApp}
        />
      </Suspense>
    </div>
  );
};
