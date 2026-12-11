import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import '../styles/layouts/terminal.css';
import { AppGlyph } from './AppGlyph';
import { statusAriaLabel } from './AppTile';
import type { AppGroup, LayoutProps } from './types';

interface CategorySection {
  id: string;
  label: string;
  groups: AppGroup[];
}

export const TerminalLayout: React.FC<LayoutProps> = ({
  groups,
  categories,
  telemetry,
  onOpen,
  onSelect,
  initialLoading = false,
  onResetFilters,
}) => {
  const { success, error } = useToast();
  const [filter, setFilter] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const cellRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) => {
      const hay = `${g.name} ${g.primary.port} ${g.primary.source} ${g.category_id}`.toLowerCase();
      return hay.includes(q);
    });
  }, [groups, filter]);

  const sections = useMemo<CategorySection[]>(() => {
    const byCat = new Map<string, AppGroup[]>();
    for (const g of filtered) {
      const cat = g.category_id || 'other';
      const arr = byCat.get(cat);
      if (arr) arr.push(g);
      else byCat.set(cat, [g]);
    }
    const labelMap = new Map<string, string>();
    const orderedIds: string[] = [];
    if (categories) {
      for (const c of categories) {
        labelMap.set(c.id, c.name);
        if (byCat.has(c.id)) orderedIds.push(c.id);
      }
    }
    for (const cat of byCat.keys()) {
      if (!orderedIds.includes(cat)) orderedIds.push(cat);
    }
    return orderedIds.map((id) => ({
      id,
      label: labelMap.get(id) ?? id,
      groups: byCat.get(id) ?? [],
    }));
  }, [filtered, categories]);

  const orderedGroups = useMemo(
    () => sections.flatMap((s) => s.groups),
    [sections],
  );

  useEffect(() => {
    setActiveIndex((prev) =>
      orderedGroups.length === 0 ? 0 : Math.min(prev, orderedGroups.length - 1),
    );
  }, [orderedGroups.length]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase() ?? '';
      const inEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if (inEditable) {
        if (e.key === 'Escape' && target === searchRef.current) {
          searchRef.current?.blur();
        }
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }

      if (orderedGroups.length === 0) return;

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => {
          const next = Math.min(orderedGroups.length - 1, prev + 1);
          const nextGroup = orderedGroups[next];
          if (nextGroup) cellRefs.current[nextGroup.id]?.focus();
          return next;
        });
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => {
          const next = Math.max(0, prev - 1);
          const nextGroup = orderedGroups[next];
          if (nextGroup) cellRefs.current[nextGroup.id]?.focus();
          return next;
        });
      } else if (e.key === 'Enter') {
        const isOtherControl =
          (tag === 'BUTTON' || tag === 'A') && target?.dataset?.termCell !== 'true';
        if (isOtherControl) return;
        const active = orderedGroups[activeIndex];
        if (active) {
          e.preventDefault();
          onOpen(active);
        }
      } else if (e.key === 'd' || e.key === 'D') {
        const active = orderedGroups[activeIndex];
        if (active) {
          e.preventDefault();
          onSelect(active);
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [orderedGroups, activeIndex, onOpen, onSelect]);

  if (initialLoading && groups.length === 0) {
    return (
      <div className="empty-state" aria-label="Loading apps">
        <div className="empty-state-desc">Loading terminal view…</div>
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

  const hostname =
    (typeof window !== 'undefined' && window.location?.hostname) || 'localhost';

  const handlePrimaryAction = async (g: AppGroup) => {
    const { primary } = g;
    const isWeb = primary.is_web !== false && Boolean(primary.open_url);
    if (isWeb) {
      onOpen(g);
      return;
    }
    const host =
      primary.host ||
      (primary.bind && primary.bind !== '0.0.0.0' && primary.bind !== '::' ? primary.bind : 'localhost');
    const addr = primary.port > 0 ? `${host}:${primary.port}` : host;
    try {
      await navigator.clipboard?.writeText(addr);
      success(`Copied ${addr}`);
    } catch {
      error('Could not copy address');
    }
  };

  let flatCursor = 0;

  return (
    <div className="term-layout" data-layout="e">
      <header className="term-header">
        <span className="term-prompt">{`portly@${hostname}:~$ ports --live`}</span>
        <span className="term-telemetry">
          {`cpu ${Math.round(telemetry.cpu ?? 0)}% · mem ${Math.round(telemetry.ram ?? 0)}% · listening ${telemetry.ports} · conflicts ${telemetry.conflicts} · ● docker ok`}
        </span>
      </header>

      <div className="term-toolbar">
        <input
          ref={searchRef}
          type="search"
          className="term-search"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setActiveIndex(0);
          }}
          placeholder="/ filter process, port, or category..."
          aria-label="Filter terminal apps"
        />
        <span className="term-hints">j/k navigate · Enter open · d details · / filter</span>
      </div>

      {sections.length === 0 ? (
        <div className="empty-state-desc">No matching targets.</div>
      ) : (
        sections.map((section) => (
          <section key={section.id} aria-label={section.label}>
            <h2 className="term-section-title">{`// ${section.label}`}</h2>
            <div className="term-grid">
              {section.groups.map((g) => {
                const idx = flatCursor;
                flatCursor += 1;
                const isActive = idx === activeIndex;
                const { primary, apps, status } = g;
                const isWeb = primary.is_web !== false && Boolean(primary.open_url);
                const extra = apps.length - 1;
                const ramText =
                  typeof primary.ram_mb === 'number' ? `${Math.round(primary.ram_mb)}M` : '—';
                const cpuText =
                  typeof primary.cpu_percent === 'number'
                    ? `${primary.cpu_percent.toFixed(0)}%`
                    : '0%';

                return (
                  <article
                    key={g.id}
                    className={`term-cell${isActive ? ' is-active' : ''}`}
                  >
                    <button
                      ref={(el) => {
                        cellRefs.current[g.id] = el;
                      }}
                      type="button"
                      className="term-cell-main"
                      data-term-cell="true"
                      onFocus={() => setActiveIndex(idx)}
                      onClick={() => {
                        setActiveIndex(idx);
                        onSelect(g);
                      }}
                    >
                      <AppGlyph
                        name={g.name}
                        icon={primary.icon}
                        appId={primary.id}
                        tryFavicon={primary.is_web === true}
                        size={34}
                        radius={8}
                      />
                      <div className="term-cell-info">
                        <div className="term-cell-name">
                          <span
                            className={`tile-dot is-${status}`}
                            role="img"
                            aria-label={statusAriaLabel(status, primary.health_latency_ms)}
                          />
                          <span>{g.name}</span>
                        </div>
                        <div className="term-cell-sub">
                          {`${primary.source} · ${ramText} · ${cpuText}`}
                        </div>
                      </div>
                    </button>

                    <div className="term-cell-right">
                      <span className="term-cell-port">
                        {primary.port > 0 ? `:${primary.port}` : '—'}
                        {extra > 0 ? `+${extra}` : ''}
                      </span>
                      <button
                        type="button"
                        className="term-cell-act"
                        aria-label={`${isWeb ? 'Open' : 'Copy address for'} ${g.name}`}
                        onClick={() => void handlePrimaryAction(g)}
                      >
                        {isWeb ? 'OPEN' : 'COPY'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ))
      )}
    </div>
  );
};

export default TerminalLayout;
