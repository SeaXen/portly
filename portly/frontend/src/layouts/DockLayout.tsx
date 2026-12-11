import React, { useMemo, useRef, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { QuickActionsMenu } from '../components/QuickActionsMenu';
import { useToast } from '../components/Toast';
import { useVirtualList } from '../hooks/useVirtualList';
import '../styles/layouts/dock.css';
import { AppGlyph } from './AppGlyph';
import { statusAriaLabel } from './AppTile';
import type { AppGroup, LayoutProps } from './types';

const VIRTUAL_THRESHOLD = 60;
const VIRTUAL_COLS = 10;

interface DockTileItemProps {
  group: AppGroup;
  iconSize: number;
  onOpen: (g: AppGroup) => void;
  onSelect: (g: AppGroup) => void;
  onMore: (g: AppGroup) => void;
}

const DockTileItem: React.FC<DockTileItemProps> = ({
  group,
  iconSize,
  onOpen,
  onSelect,
  onMore,
}) => {
  const { success, error } = useToast();
  const pressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressedRef = useRef(false);
  const { primary, apps, status } = group;
  const isWeb = primary.is_web !== false && Boolean(primary.open_url);
  const dotLabel = statusAriaLabel(status, primary.health_latency_ms);
  const isSlow =
    status === 'up' && typeof primary.health_latency_ms === 'number' && primary.health_latency_ms > 800;
  const extraCount = apps.length - 1;
  const hostForCopy =
    primary.host ||
    (primary.bind && primary.bind !== '0.0.0.0' && primary.bind !== '::' ? primary.bind : 'localhost');
  const address = primary.port > 0 ? `${hostForCopy}:${primary.port}` : hostForCopy;

  const clearPress = () => {
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const handleTouchStart = () => {
    longPressedRef.current = false;
    clearPress();
    pressTimerRef.current = setTimeout(() => {
      longPressedRef.current = true;
      onMore(group);
    }, 500);
  };

  const handlePrimaryAction = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isWeb) {
      onOpen(group);
      return;
    }
    try {
      await navigator.clipboard?.writeText(address);
      success(`Copied ${address}`);
    } catch {
      error('Could not copy address');
    }
  };

  return (
    <article
      className="dock-tile"
      onTouchStart={handleTouchStart}
      onTouchEnd={clearPress}
      onTouchMove={clearPress}
      onTouchCancel={clearPress}
    >
      <button
        type="button"
        className="dock-tile-main"
        aria-label={`Details for ${group.name}`}
        onClick={() => {
          if (longPressedRef.current) {
            longPressedRef.current = false;
            return;
          }
          onSelect(group);
        }}
      >
        <div className="dock-icon-wrap">
          <AppGlyph
            name={group.name}
            icon={primary.icon}
            appId={primary.id}
            tryFavicon={primary.is_web === true}
            size={iconSize}
            radius={15}
          />
          <span
            className={`dock-dot is-${isSlow ? 'slow' : status}`}
            role="img"
            aria-label={dotLabel}
            title={dotLabel}
          />
        </div>
        <span className="dock-name">{group.name}</span>
        <span className="dock-port mono-num">
          <span>{primary.port > 0 ? `:${primary.port}` : '—'}</span>
          {extraCount > 0 && <span className="dock-extra">+{extraCount}</span>}
        </span>
      </button>

      <div className="dock-quick-strip">
        <button
          type="button"
          className={`dock-strip-btn${isWeb ? ' is-open' : ''}`}
          aria-label={isWeb ? `Open ${group.name}` : `Copy address for ${group.name}`}
          onClick={(e) => void handlePrimaryAction(e)}
        >
          {isWeb ? 'OPEN' : 'COPY'}
        </button>
        <button
          type="button"
          className="dock-strip-btn"
          aria-label={`More actions for ${group.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onMore(group);
          }}
        >
          ⋯
        </button>
      </div>
    </article>
  );
};

export const DockLayout: React.FC<LayoutProps> = ({
  groups,
  onOpen,
  onSelect,
  onTogglePin,
  onStart,
  onStop,
  onRestart,
  density,
  initialLoading = false,
  onResetFilters,
}) => {
  const [menuGroup, setMenuGroup] = useState<AppGroup | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const iconSize = density === 'compact' ? 54 : 60;

  const favorites = useMemo(
    () => groups.filter((g) => g.apps.some((a) => a.pinned)),
    [groups],
  );
  const rest = useMemo(
    () => groups.filter((g) => !g.apps.some((a) => a.pinned)),
    [groups],
  );

  const useVirtual = rest.length > VIRTUAL_THRESHOLD;
  const rows = useMemo(() => {
    if (!useVirtual) return [];
    const out: AppGroup[][] = [];
    for (let i = 0; i < rest.length; i += VIRTUAL_COLS) {
      out.push(rest.slice(i, i + VIRTUAL_COLS));
    }
    return out;
  }, [rest, useVirtual]);

  const { start, end, padTop, padBottom } = useVirtualList({
    count: rows.length,
    itemHeight: 120,
    overscan: 1,
    containerRef: scrollRef,
  });

  if (initialLoading && groups.length === 0) {
    return (
      <div className="dock-skeleton-grid" aria-label="Loading apps">
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className="dock-skeleton-item skeleton" />
        ))}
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

  return (
    <div className="dock-layout">
      {favorites.length > 0 && (
        <section aria-label="Favorites">
          <h2 className="dock-section-title">Favorites</h2>
          <div className="dock-grid">
            {favorites.map((g) => (
              <DockTileItem
                key={g.id}
                group={g}
                iconSize={iconSize}
                onOpen={onOpen}
                onSelect={onSelect}
                onMore={setMenuGroup}
              />
            ))}
          </div>
        </section>
      )}

      {rest.length > 0 && (
        <section aria-label="Everything">
          <h2 className="dock-section-title">{favorites.length > 0 ? 'Everything' : 'All Apps'}</h2>
          {useVirtual ? (
            <div ref={scrollRef} className="dock-virtual-viewport">
              {padTop > 0 && <div style={{ height: padTop }} aria-hidden="true" />}
              <div className="dock-grid">
                {rows.slice(start, end).flat().map((g) => (
                  <DockTileItem
                    key={g.id}
                    group={g}
                    iconSize={iconSize}
                    onOpen={onOpen}
                    onSelect={onSelect}
                    onMore={setMenuGroup}
                  />
                ))}
              </div>
              {padBottom > 0 && <div style={{ height: padBottom }} aria-hidden="true" />}
            </div>
          ) : (
            <div className="dock-grid">
              {rest.map((g) => (
                <DockTileItem
                  key={g.id}
                  group={g}
                  iconSize={iconSize}
                  onOpen={onOpen}
                  onSelect={onSelect}
                  onMore={setMenuGroup}
                />
              ))}
            </div>
          )}
        </section>
      )}

      <QuickActionsMenu
        group={menuGroup}
        onClose={() => setMenuGroup(null)}
        onOpen={onOpen}
        onSelect={onSelect}
        onTogglePin={onTogglePin}
        onStart={onStart}
        onStop={onStop}
        onRestart={onRestart}
      />
    </div>
  );
};

export default DockLayout;
