import React, { useMemo } from 'react';
import { AppItem, Category } from '../types';
import { AppCard, InspectorTab } from './AppCard';
import { EmptyState } from './EmptyState';
import '../styles/views.css';

interface GridViewProps {
  apps: AppItem[];
  onOpenDetail: (app: AppItem, tab?: InspectorTab) => void;
  categories: Category[];
  visibleFields?: Record<string, boolean>;
  onAdoptApp?: (app: AppItem) => void;
  density?: 'compact' | 'comfy';
  groupBy?: string;
  readOnly?: boolean;
  safeMode?: boolean;
  onTogglePin?: (app: AppItem) => void;
  onStartStop?: (app: AppItem, action: 'start' | 'stop') => void;
  onUnlockAndRun?: (label: string, fn: () => void) => void;
  isFiltered?: boolean;
  isLoading?: boolean;
  onResetFilters?: () => void;
}

export const GridView: React.FC<GridViewProps> = React.memo(({
  apps,
  onOpenDetail,
  categories,
  visibleFields = {},
  density = 'comfy',
  groupBy = 'none',
  readOnly = false,
  safeMode = false,
  onTogglePin = () => {},
  onStartStop,
  onUnlockAndRun,
  isFiltered = false,
  isLoading = false,
  onResetFilters,
}) => {
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const groups = useMemo(() => {
    const out: Array<{ name: string; color?: string; items: AppItem[] }> = [];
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
        if (items && items.length > 0) out.push({ name: c.name, color: c.color, items });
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
                {grp.color && (
                  <span className="home-section-dot" style={{ backgroundColor: grp.color }} />
                )}
                <span>{grp.name}</span>
                <span className="home-section-count">{grp.items.length}</span>
              </div>
            </div>
          )}
          <div className="services-grid">
            {grp.items.map((app) => (
              <AppCard
                key={app.id}
                app={app}
                readOnly={readOnly}
                safeMode={safeMode}
                compact={density === 'compact'}
                visibleFields={visibleFields}
                onTogglePin={onTogglePin}
                onStartStop={onStartStop}
                onUnlockAndRun={onUnlockAndRun}
                onOpenDetail={onOpenDetail}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
});
