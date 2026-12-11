import React, { useEffect, useMemo, useState } from 'react';
import { AppDetail } from '../components/AppDetail';
import { EmptyState } from '../components/EmptyState';
import '../styles/layouts/split.css';
import { AppGlyph } from './AppGlyph';
import { statusAriaLabel } from './AppTile';
import DockLayout from './DockLayout';
import type { LayoutProps } from './types';

const SPLIT_SEL_KEY = 'portly.split.sel';

type SplitTab = 'all' | 'docker' | 'host' | 'down';

function useIsNarrowViewport(): boolean {
  const [narrow, setNarrow] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(max-width: 1023px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 1023px)');
    setNarrow(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setNarrow(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  return narrow;
}

function readStoredSelection(): string | null {
  try {
    return sessionStorage.getItem(SPLIT_SEL_KEY);
  } catch {
    return null;
  }
}

export const SplitLayout: React.FC<LayoutProps> = (props) => {
  const narrow = useIsNarrowViewport();
  if (narrow) {
    return <DockLayout {...props} />;
  }
  return <SplitDesktop {...props} />;
};

const SplitDesktop: React.FC<LayoutProps> = ({
  groups,
  categories = [],
  onOpen,
  onSelect,
  onTogglePin,
  initialLoading = false,
  onResetFilters,
  safeMode = true,
  readOnly = false,
  onRefreshApps,
  onUnlockAndRun,
  onAdoptApp,
}) => {
  const [tab, setTab] = useState<SplitTab>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(() => readStoredSelection());

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups.filter((g) => {
      if (tab === 'docker' && g.primary.source !== 'docker') return false;
      if (tab === 'host' && g.primary.source === 'docker') return false;
      if (tab === 'down' && g.status !== 'down' && g.status !== 'conflict') return false;
      if (q) {
        const hay = `${g.name} ${g.primary.port} ${g.primary.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [groups, tab, query]);

  const activeGroup = useMemo(() => {
    if (filtered.length === 0) return groups[0] ?? null;
    return filtered.find((g) => g.id === selectedId) ?? filtered[0];
  }, [filtered, groups, selectedId]);

  const selectGroup = (id: string) => {
    setSelectedId(id);
    try {
      sessionStorage.setItem(SPLIT_SEL_KEY, id);
    } catch {
      /* ignore storage failure */
    }
  };

  if (initialLoading && groups.length === 0) {
    return (
      <div className="empty-state" aria-label="Loading apps">
        <div className="empty-state-desc">Loading split view…</div>
      </div>
    );
  }

  if (groups.length === 0) {
    return (
      <EmptyState
        variant={onResetFilters ? 'filtered' : 'empty'}
        title="No apps match"
        message="Try clearing filters or showing system ports."
        onResetFilters={onResetFilters}
      />
    );
  }

  const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (filtered.length === 0) return;
    const idx = activeGroup ? filtered.findIndex((g) => g.id === activeGroup.id) : 0;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = filtered[Math.min(filtered.length - 1, Math.max(0, idx) + 1)];
      if (next) selectGroup(next.id);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = filtered[Math.max(0, (idx >= 0 ? idx : 0) - 1)];
      if (prev) selectGroup(prev.id);
    } else if (e.key === 'Home') {
      e.preventDefault();
      selectGroup(filtered[0].id);
    } else if (e.key === 'End') {
      e.preventDefault();
      selectGroup(filtered[filtered.length - 1].id);
    } else if (e.key === 'Enter' && activeGroup) {
      e.preventDefault();
      onOpen(activeGroup);
    }
  };

  return (
    <div className="split-layout" data-layout="c">
      <section className="split-list-pane" aria-label="App selector">
        <div className="split-list-controls">
          <input
            type="search"
            className="split-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter apps…"
            aria-label="Filter split list"
          />
          <div className="split-tabs" role="group" aria-label="Source filter">
            {(
              [
                ['all', 'All'],
                ['docker', 'Docker'],
                ['host', 'Processes'],
                ['down', 'Down'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="split-tab"
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div
          className="split-listbox"
          role="listbox"
          tabIndex={0}
          aria-label="Applications"
          aria-activedescendant={activeGroup ? `split-opt-${activeGroup.id}` : undefined}
          onKeyDown={handleListKeyDown}
        >
          {filtered.length === 0 ? (
            <div className="empty-state-desc" style={{ padding: '16px', textAlign: 'center' }}>
              No matching apps
            </div>
          ) : (
            filtered.map((g) => {
              const isSelected = activeGroup?.id === g.id;
              const extra = g.apps.length - 1;
              return (
                <div
                  key={g.id}
                  id={`split-opt-${g.id}`}
                  role="option"
                  aria-selected={isSelected}
                  className="split-option"
                  onClick={() => selectGroup(g.id)}
                >
                  <AppGlyph
                    name={g.name}
                    icon={g.primary.icon}
                    appId={g.primary.id}
                    tryFavicon={g.primary.is_web === true}
                    size={40}
                    radius={10}
                  />
                  <div className="split-option-info">
                    <div className="split-option-name">{g.name}</div>
                    <div className="split-option-sub">
                      <span
                        className={`tile-dot is-${g.status}`}
                        role="img"
                        aria-label={statusAriaLabel(g.status, g.primary.health_latency_ms)}
                      />
                      <span>{g.primary.source}</span>
                    </div>
                  </div>
                  <span className="split-option-port">
                    {g.primary.port > 0 ? `:${g.primary.port}` : '—'}
                    {extra > 0 ? ` +${extra}` : ''}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </section>

      {activeGroup && (
        <aside className="split-detail-pane" aria-label="Selected app details">
          <AppDetail
            appId={activeGroup.primary.id}
            apps={activeGroup.apps}
            mode="pane"
            categories={categories}
            safeMode={safeMode}
            readOnly={readOnly}
            onClose={() => onSelect(activeGroup)}
            onRefreshApps={onRefreshApps ?? (() => {})}
            onUnlockAndRun={onUnlockAndRun}
            onAdoptApp={onAdoptApp}
            onTogglePin={(a) => onTogglePin({ ...activeGroup, primary: a })}
          />
        </aside>
      )}
    </div>
  );
};

export default SplitLayout;
