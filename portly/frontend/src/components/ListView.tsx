import React, { useMemo } from 'react';
import { AppItem, Category } from '../types';
import { useOptionalTelemetry } from '../state/TelemetryContext';
import { AppIcon } from './AppIcon';
import { EmptyState } from './EmptyState';
import type { InspectorTab } from './AppCard';
import '../styles/views.css';

interface ListViewProps {
  apps: AppItem[];
  onOpenDetail: (app: AppItem, tab?: InspectorTab) => void;
  categories: Category[];
  density?: 'compact' | 'comfy';
  groupBy?: string;
  readOnly?: boolean;
  onTogglePin?: (app: AppItem) => void;
  isFiltered?: boolean;
  isLoading?: boolean;
  onResetFilters?: () => void;
}

interface ListMetricsProps {
  appId: string;
  fallbackCpu: number | null;
  fallbackRam: number | null;
  fallbackStatsAge?: number | null;
}

const ListMetrics: React.FC<ListMetricsProps> = React.memo(
  ({ appId, fallbackCpu, fallbackRam, fallbackStatsAge }) => {
    const telemetry = useOptionalTelemetry();
    const live = telemetry?.appMetrics[appId];
    const cpu = live ? live.cpu_percent : fallbackCpu;
    const ram = live ? live.ram_mb : fallbackRam;
    const statsAge = live?.stats_age_sec !== undefined ? live.stats_age_sec : fallbackStatsAge;
    const statsStale = statsAge == null || statsAge > 15;

    return (
      <span
        className="mono-num app-card-metrics service-list-secondary"
        title={statsStale ? 'Stale or unavailable stats' : undefined}
      >
        {cpu == null ? '—' : `${cpu}%`} · {ram == null ? '—' : `${ram} MB`}
      </span>
    );
  },
);

ListMetrics.displayName = 'ListMetrics';

export const ListView: React.FC<ListViewProps> = React.memo(({
  apps,
  onOpenDetail,
  categories,
  density = 'compact',
  groupBy = 'none',
  readOnly = false,
  onTogglePin,
  isFiltered = false,
  isLoading = false,
  onResetFilters,
}) => {
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const groups = useMemo(() => {
    const out: Array<{ name: string; items: AppItem[] }> = [];
    if (groupBy === 'category') {
      const byCat = new Map<string, AppItem[]>();
      const remaining: AppItem[] = [];
      for (const app of apps) {
        if (categoryMap.has(app.category_id)) {
          const list = byCat.get(app.category_id);
          if (list) list.push(app);
          else byCat.set(app.category_id, [app]);
        } else {
          remaining.push(app);
        }
      }
      categories.forEach((c) => {
        const items = byCat.get(c.id);
        if (items && items.length > 0) out.push({ name: c.name, items });
      });
      if (remaining.length > 0) out.push({ name: 'Uncategorized', items: remaining });
    } else if (groupBy === 'source') {
      ['host', 'docker', 'custom'].forEach((src) => {
        const items = apps.filter((a) => a.source.toLowerCase() === src);
        if (items.length > 0) out.push({ name: src.toUpperCase(), items });
      });
    } else if (groupBy === 'status') {
      ['up', 'down', 'conflict', 'unknown'].forEach((st) => {
        const items = apps.filter((a) => a.status.toLowerCase() === st);
        if (items.length > 0) out.push({ name: st.toUpperCase(), items });
      });
    } else {
      out.push({ name: '', items: apps });
    }
    return out;
  }, [apps, categories, categoryMap, groupBy]);

  if (apps.length === 0) {
    return (
      <EmptyState
        variant={isLoading ? 'loading' : isFiltered ? 'filtered' : 'empty'}
        onResetFilters={onResetFilters}
      />
    );
  }

  return (
    <div className="services-view">
      {groups.map((grp, idx) => (
        <section key={grp.name || idx} className="home-section">
          {grp.name && (
            <div className="home-section-header">
              <div className="home-section-toggle">
                <span>{grp.name}</span>
                <span className="home-section-count">{grp.items.length}</span>
              </div>
            </div>
          )}
          <div className={`services-list ${density === 'comfy' ? 'is-comfy' : ''}`}>
            {grp.items.map((app) => {
              const displayName = app.display_name || app.name;
              const launchUrl = (app.url_override || app.open_url || '').trim();
              const isWebApp = app.is_web !== false && /^https?:\/\//i.test(launchUrl);

              return (
                <div key={app.id} className="service-list-row" data-app-id={app.id}>
                  <div className="services-cell">
                    <span
                      className={`status-dot status-dot-${app.status}`}
                      role="img"
                      aria-label={`Status: ${app.status}`}
                    />
                    <AppIcon appId={app.id} name={displayName} source={app.source} size={24} />
                    {isWebApp ? (
                      <a
                        href={launchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="app-card-launch"
                        title={`Open ${displayName} (${launchUrl})`}
                      >
                        <span>{displayName}</span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        className="app-card-launch app-name-btn"
                        onClick={() => onOpenDetail(app, 'overview')}
                      >
                        <span>{displayName}</span>
                      </button>
                    )}
                    <span className="services-port mono-num">:{app.port || '—'}</span>
                    <span className="app-card-metrics service-list-secondary">
                      {app.source === 'docker' ? app.image : app.process_name}
                    </span>
                  </div>

                  <div className="services-row-actions">
                    <span className="mono-num app-card-metrics service-list-secondary">
                      {app.bind}
                    </span>
                    <ListMetrics
                      appId={app.id}
                      fallbackCpu={app.cpu_percent}
                      fallbackRam={app.ram_mb}
                      fallbackStatsAge={app.stats_age_sec}
                    />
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

                    {!readOnly && onTogglePin && (
                      <button
                        type="button"
                        className={`btn-icon btn-xs is-ghost ${app.pinned ? 'is-pinned' : ''}`}
                        aria-label={app.pinned ? `Unpin ${app.name}` : `Pin ${app.name}`}
                        aria-pressed={app.pinned}
                        onClick={() => onTogglePin(app)}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill={app.pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                        </svg>
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn-icon btn-xs is-ghost"
                      aria-label={`Logs for ${app.name}`}
                      onClick={() => onOpenDetail(app, 'logs')}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
                      </svg>
                    </button>

                    <button
                      type="button"
                      className="btn-icon btn-xs is-ghost"
                      aria-label={`Details for ${displayName}`}
                      onClick={() => onOpenDetail(app, 'overview')}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="5" cy="12" r="1.5" />
                        <circle cx="12" cy="12" r="1.5" />
                        <circle cx="19" cy="12" r="1.5" />
                      </svg>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
});
