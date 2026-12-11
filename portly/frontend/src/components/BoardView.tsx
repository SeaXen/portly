import React, { useMemo, useState } from 'react';
import { AppItem, Category } from '../types';
import { useOptionalTelemetry } from '../state/TelemetryContext';
import { EmptyState } from './EmptyState';
import type { InspectorTab } from './AppCard';
import '../styles/views.css';

interface BoardViewProps {
  apps: AppItem[];
  categories: Category[];
  onOpenDetail: (app: AppItem, tab?: InspectorTab) => void;
  onMoveAppCategory: (appId: string, newCategoryId: string) => void;
  onNewCategoryClick: () => void;
  readOnly?: boolean;
  isFiltered?: boolean;
  isLoading?: boolean;
  onResetFilters?: () => void;
}

interface BoardMetricsProps {
  appId: string;
  fallbackCpu: number | null;
  fallbackRam: number | null;
  fallbackStatsAge?: number | null;
}

const BoardMetrics: React.FC<BoardMetricsProps> = React.memo(
  ({ appId, fallbackCpu, fallbackRam, fallbackStatsAge }) => {
    const telemetry = useOptionalTelemetry();
    const live = telemetry?.appMetrics[appId];
    const cpu = live ? live.cpu_percent : fallbackCpu;
    const ram = live ? live.ram_mb : fallbackRam;
    const statsAge = live?.stats_age_sec !== undefined ? live.stats_age_sec : fallbackStatsAge;
    const statsStale = statsAge == null || statsAge > 15;

    return (
      <div
        className="app-card-metrics mono-num"
        title={statsStale ? 'Stale or unavailable stats' : undefined}
      >
        CPU {cpu == null ? '—' : `${cpu}%`} · RAM {ram == null ? '—' : `${ram} MB`}
      </div>
    );
  },
);

BoardMetrics.displayName = 'BoardMetrics';

export const BoardView: React.FC<BoardViewProps> = React.memo(({
  apps,
  categories,
  onOpenDetail,
  onMoveAppCategory,
  onNewCategoryClick,
  readOnly = false,
  isFiltered = false,
  isLoading = false,
  onResetFilters,
}) => {
  const [draggedAppId, setDraggedAppId] = useState<string | null>(null);
  const [activeDropCategory, setActiveDropCategory] = useState<string | null>(null);

  const uncategorizedCat = useMemo(
    () => categories.find((c) => c.id === 'uncategorized'),
    [categories],
  );
  const knownCategories = useMemo(
    () => categories.filter((c) => c.id !== 'uncategorized'),
    [categories],
  );
  const knownCategoryIds = useMemo(
    () => new Set(knownCategories.map((c) => c.id)),
    [knownCategories],
  );

  const { appsByCategory, uncategorizedApps } = useMemo(() => {
    const map = new Map<string, AppItem[]>();
    const uncat: AppItem[] = [];
    for (const app of apps) {
      if (knownCategoryIds.has(app.category_id)) {
        const list = map.get(app.category_id);
        if (list) list.push(app);
        else map.set(app.category_id, [app]);
      } else {
        uncat.push(app);
      }
    }
    return { appsByCategory: map, uncategorizedApps: uncat };
  }, [apps, knownCategoryIds]);

  const handleDragStart = (e: React.DragEvent, appId: string) => {
    if (readOnly) {
      e.preventDefault();
      return;
    }
    e.dataTransfer?.setData('text/plain', appId);
    setDraggedAppId(appId);
  };

  const handleDragEnd = () => {
    setDraggedAppId(null);
    setActiveDropCategory(null);
  };

  const handleDragOver = (e: React.DragEvent, categoryId: string) => {
    if (readOnly) return;
    e.preventDefault();
    if (activeDropCategory !== categoryId) {
      setActiveDropCategory(categoryId);
    }
  };

  const handleDragLeave = (e: React.DragEvent, categoryId: string) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null) && activeDropCategory === categoryId) {
      setActiveDropCategory(null);
    }
  };

  const handleDrop = (e: React.DragEvent, categoryId: string) => {
    if (readOnly) return;
    e.preventDefault();
    const appId = e.dataTransfer?.getData('text/plain') || draggedAppId;
    if (appId) {
      onMoveAppCategory(appId, categoryId);
    }
    setDraggedAppId(null);
    setActiveDropCategory(null);
  };

  if (apps.length === 0) {
    return (
      <EmptyState
        variant={isLoading ? 'loading' : isFiltered ? 'filtered' : 'empty'}
        onResetFilters={onResetFilters}
      />
    );
  }

  const columns: Array<{ id: string; name: string; color?: string; mode?: string; items: AppItem[] }> = knownCategories
    .filter((cat) => draggedAppId || (appsByCategory.get(cat.id)?.length ?? 0) > 0)
    .map((cat) => ({
      id: cat.id,
      name: cat.name,
      color: cat.color,
      mode: cat.mode || 'auto',
      items: appsByCategory.get(cat.id) ?? [],
    }));

  if (uncategorizedApps.length > 0 || (draggedAppId && uncategorizedCat)) {
    columns.push({
      id: 'uncategorized',
      name: uncategorizedCat?.name || 'Uncategorized',
      color: uncategorizedCat?.color,
      mode: uncategorizedCat?.mode || 'auto',
      items: uncategorizedApps,
    });
  }

  return (
    <div className="services-board">
      {columns.map((col) => {
        const isTarget = activeDropCategory === col.id;
        return (
          <div
            key={col.id}
            className={`board-column ${isTarget ? 'is-drop-target' : ''}`}
            onDragOver={(e) => handleDragOver(e, col.id)}
            onDragLeave={(e) => handleDragLeave(e, col.id)}
            onDrop={(e) => handleDrop(e, col.id)}
          >
            <div className="board-column-header">
              <div className="services-cell">
                <span
                  className="home-section-dot"
                  style={{ backgroundColor: col.color || 'var(--muted)' }}
                />
                <span>{col.name}</span>
              </div>
              <span className="badge badge-mono">{col.items.length}</span>
            </div>

            <div className="board-column-list">
              {col.items.map((app) => {
                const launchUrl = (app.url_override || app.open_url || '').trim();
                const isWebApp = /^https?:\/\//i.test(launchUrl);

                return (
                  <div
                    key={app.id}
                    className={`board-card ${draggedAppId === app.id ? 'is-dragging' : ''}`}
                    draggable={!readOnly}
                    onDragStart={(e) => handleDragStart(e, app.id)}
                    onDragEnd={handleDragEnd}
                  >
                    <div className="app-card-head">
                      <div className="app-card-title-wrap">
                        {isWebApp ? (
                          <a
                            href={launchUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="app-card-launch"
                            title={`Open ${app.name} (${launchUrl})`}
                          >
                            <span>{app.name}</span>
                          </a>
                        ) : (
                          <button
                            type="button"
                            className="app-card-launch app-name-btn"
                            onClick={() => onOpenDetail(app, 'overview')}
                          >
                            <span>{app.name}</span>
                          </button>
                        )}
                      </div>
                      <span
                        className={`status-dot status-dot-${app.status}`}
                        role="img"
                        aria-label={`Status: ${app.status}`}
                      />
                    </div>

                    <div className="app-card-meta">
                      <span className="app-card-port mono-num">:{app.port || '—'}</span>
                      <span className="badge badge-neutral">{app.source}</span>
                      {isWebApp && (
                        <a
                          href={launchUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-ghost btn-xs"
                          aria-label={`Open ${app.name}`}
                        >
                          Open ↗
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn-icon btn-xs is-ghost"
                        aria-label={`Details for ${app.name}`}
                        onClick={() => onOpenDetail(app, 'overview')}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <circle cx="5" cy="12" r="1.5" />
                          <circle cx="12" cy="12" r="1.5" />
                          <circle cx="19" cy="12" r="1.5" />
                        </svg>
                      </button>
                    </div>

                    <BoardMetrics
                      appId={app.id}
                      fallbackCpu={app.cpu_percent}
                      fallbackRam={app.ram_mb}
                      fallbackStatsAge={app.stats_age_sec}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {!readOnly && (
        <button
          type="button"
          aria-label="Add category"
          className="btn-secondary"
          onClick={onNewCategoryClick}
          title="Create a new category"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          <span>Category</span>
        </button>
      )}
    </div>
  );
});
