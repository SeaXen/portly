import React, { useMemo } from 'react';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import '../styles/layouts/store.css';
import { AppGlyph, glyphFor } from './AppGlyph';
import { statusAriaLabel } from './AppTile';
import type { AppGroup, LayoutProps } from './types';

export interface StoreHeroCard {
  kicker: 'Featured' | 'Most used' | 'Needs attention';
  group: AppGroup;
}

export function pickStoreHeroCards(groups: AppGroup[]): StoreHeroCard[] {
  if (groups.length === 0) return [];
  const cards: StoreHeroCard[] = [];
  const used = new Set<string>();

  const featured =
    groups.find((g) => g.apps.some((a) => a.pinned)) ??
    [...groups]
      .filter((g) => g.primary.is_web !== false)
      .sort((a, b) => (b.primary.ram_mb ?? 0) - (a.primary.ram_mb ?? 0))[0] ??
    groups[0];

  if (featured) {
    cards.push({ kicker: 'Featured', group: featured });
    used.add(featured.id);
  }

  let recentIds: string[] = [];
  try {
    const raw = localStorage.getItem('portly.recent');
    if (raw) recentIds = JSON.parse(raw);
  } catch {
    recentIds = [];
  }

  const mostUsed =
    recentIds
      .map((id) => groups.find((g) => g.id === id))
      .find((g): g is AppGroup => Boolean(g && !used.has(g.id))) ??
    groups.find((g) => !used.has(g.id));

  if (mostUsed) {
    cards.push({ kicker: 'Most used', group: mostUsed });
    used.add(mostUsed.id);
  }

  const attention = groups.find(
    (g) => (g.status === 'down' || g.status === 'conflict') && !used.has(g.id),
  ) ?? groups.find((g) => g.status === 'down' || g.status === 'conflict');

  if (attention && !cards.some((c) => c.kicker === 'Needs attention')) {
    cards.push({ kicker: 'Needs attention', group: attention });
  }

  return cards;
}

export const StoreLayout: React.FC<LayoutProps> = ({
  groups,
  onOpen,
  onSelect,
  onStart,
  initialLoading = false,
  onResetFilters,
}) => {
  const { success, error } = useToast();
  const heroCards = useMemo(() => pickStoreHeroCards(groups), [groups]);

  if (initialLoading && groups.length === 0) {
    return (
      <div className="empty-state" aria-label="Loading apps">
        <div className="empty-state-desc">Loading discover view…</div>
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

  const handleRowButton = async (g: AppGroup) => {
    const { primary, status } = g;
    const startable = primary.source === 'docker' || Boolean(primary.start_cmd);
    if (status === 'down' && startable && onStart) {
      onStart(g);
      return;
    }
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

  return (
    <div className="store-layout">
      {heroCards.length > 0 && (
        <section className="store-hero" aria-label="Featured highlights">
          {heroCards.map(({ kicker, group }) => {
            const { gradient } = glyphFor(group.name);
            return (
              <button
                key={`${kicker}-${group.id}`}
                type="button"
                className="store-hero-card"
                style={{
                  background: `linear-gradient(135deg, ${gradient[0]}, ${gradient[1]})`,
                  color: '#FFFFFF',
                }}
                onClick={() => onSelect(group)}
              >
                <span className="store-hero-card-kicker">{kicker}</span>
                <div className="store-hero-card-icon">
                  <AppGlyph
                    name={group.name}
                    icon={group.primary.icon}
                    appId={group.primary.id}
                    tryFavicon={group.primary.is_web === true}
                    size={56}
                    radius={14}
                  />
                </div>
                <span className="store-hero-card-title">{group.name}</span>
                <span className="store-hero-card-sub mono-num">
                  {group.primary.source} · {group.primary.port > 0 ? `:${group.primary.port}` : 'no port'}
                </span>
              </button>
            );
          })}
        </section>
      )}

      <section aria-label="All apps">
        <div className="store-sec-header">
          <h2>Apps &amp; Services</h2>
          <span className="mono-num" style={{ color: 'var(--muted)', fontSize: 'var(--text-meta)' }}>
            {groups.length}
          </span>
        </div>

        <div className="store-list">
          {groups.map((g) => {
            const { primary, status } = g;
            const startable = primary.source === 'docker' || Boolean(primary.start_cmd);
            const isStart = status === 'down' && startable && Boolean(onStart);
            const isWeb = primary.is_web !== false && Boolean(primary.open_url);
            const label = isStart ? 'START' : isWeb ? 'OPEN' : 'COPY';
            const btnAria = isStart
              ? `Start ${g.name}`
              : isWeb
                ? `Open ${g.name}`
                : `Copy address for ${g.name}`;
            const dotLabel = statusAriaLabel(status, primary.health_latency_ms);

            return (
              <article key={g.id} className="store-row">
                <button
                  type="button"
                  className="store-row-trigger"
                  aria-label={`Details for ${g.name}`}
                  onClick={() => onSelect(g)}
                >
                  <AppGlyph
                    name={g.name}
                    icon={primary.icon}
                    appId={primary.id}
                    tryFavicon={primary.is_web === true}
                    size={52}
                    radius={13}
                  />
                  <div className="store-row-text">
                    <span className="store-row-name">{g.name}</span>
                    <span className="store-row-sub mono-num">
                      <span className={`app-tile-dot is-${status}`} role="img" aria-label={dotLabel} />
                      <span>{primary.source}</span>
                      <span>·</span>
                      <span>{primary.port > 0 ? `:${primary.port}` : '—'}</span>
                      {g.apps.length > 1 && <span>+{g.apps.length - 1}</span>}
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  className={`store-pill-btn${isStart ? ' is-start' : ''}`}
                  aria-label={btnAria}
                  onClick={() => void handleRowButton(g)}
                >
                  {label}
                </button>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};

export default StoreLayout;
