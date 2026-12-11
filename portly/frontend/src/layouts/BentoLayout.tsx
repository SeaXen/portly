import React, { useEffect, useMemo, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { usePageVisible } from '../hooks/usePageVisible';
import '../styles/layouts/bento.css';
import { AppGlyph } from './AppGlyph';
import { statusAriaLabel } from './AppTile';
import type { AppGroup, LayoutProps } from './types';

function formatClock(d: Date): { time: string; date: string } {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const date = d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  return { time: `${hh}:${mm}`, date };
}

export const BentoLayout: React.FC<LayoutProps> = ({
  groups,
  telemetry,
  onOpen,
  onSelect,
  initialLoading = false,
  onResetFilters,
}) => {
  const { success, error } = useToast();
  const visible = usePageVisible();
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    if (!visible) return;
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, [visible]);

  const supportsBlur = useMemo(() => {
    if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return true;
    return CSS.supports('backdrop-filter', 'blur(1px)');
  }, []);

  const favorites = useMemo(
    () => groups.filter((g) => g.apps.some((a) => a.pinned)).slice(0, 6),
    [groups],
  );

  const { time, date } = formatClock(now);
  const cpuVal = Math.round(telemetry.cpu ?? 0);
  const ramVal = Math.round(telemetry.ram ?? 0);
  const diskVal = Math.round(telemetry.disk ?? 0);

  if (initialLoading && groups.length === 0) {
    return (
      <div className="empty-state" aria-label="Loading apps">
        <div className="empty-state-desc">Loading bento view…</div>
      </div>
    );
  }

  const handleOpenOrCopy = async (g: AppGroup) => {
    const { primary } = g;
    if (primary.is_web !== false && primary.open_url) {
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
    <div className={`bento-layout${supportsBlur ? '' : ' is-no-blur'}`}>
      <section className="bento-grid" aria-label="Dashboard overview">
        <div className="bento-glass bento-clock">
          <strong className="bento-clock-time mono-num">{time}</strong>
          <span className="bento-clock-date">{date}</span>
        </div>

        <div className="bento-glass bento-sys">
          <div className="bento-widget-title">System</div>
          {[
            { label: 'CPU', value: cpuVal },
            { label: 'Memory', value: ramVal },
            { label: 'Disk', value: diskVal },
          ].map((m) => (
            <div key={m.label}>
              <div className="bento-meter-row">
                <span>{m.label}</span>
                <span className="mono-num">{m.value}%</span>
              </div>
              <div
                className="bento-meter-bar"
                role="meter"
                aria-label={m.label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={m.value}
              >
                <div className="bento-meter-fill" style={{ width: `${Math.min(100, Math.max(0, m.value))}%` }} />
              </div>
            </div>
          ))}
        </div>

        <div className="bento-glass bento-fav">
          <div className="bento-widget-title">Favorites</div>
          {favorites.length === 0 ? (
            <p style={{ color: 'var(--muted)', fontSize: 'var(--text-meta)' }}>
              Pin apps to see them here
            </p>
          ) : (
            <div className="bento-fav-grid">
              {favorites.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className="bento-fav-btn"
                  onClick={() => (g.primary.is_web !== false && g.primary.open_url ? onOpen(g) : onSelect(g))}
                >
                  <AppGlyph
                    name={g.name}
                    icon={g.primary.icon}
                    appId={g.primary.id}
                    tryFavicon={g.primary.is_web === true}
                    size={42}
                    radius={11}
                  />
                  <span style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {g.name}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <section aria-label="All apps">
        <div className="bento-widget-title">All apps</div>
        {groups.length === 0 ? (
          <EmptyState
            variant={onResetFilters ? 'filtered' : 'empty'}
            title="No apps match"
            message="Try clearing filters or showing system ports."
            onResetFilters={onResetFilters}
          />
        ) : (
          <div className="bento-grid">
            {groups.map((g) => {
              const { primary, status } = g;
              const isWeb = primary.is_web !== false && Boolean(primary.open_url);
              const dotLabel = statusAriaLabel(status, primary.health_latency_ms);
              return (
                <article key={g.id} className="bento-glass bento-tile">
                  <span
                    className={`bento-tile-dot app-tile-dot is-${status}`}
                    role="img"
                    aria-label={dotLabel}
                    title={dotLabel}
                  />
                  <button
                    type="button"
                    className="bento-tile-trigger"
                    aria-label={`Details for ${g.name}`}
                    onClick={() => onSelect(g)}
                  >
                    <AppGlyph
                      name={g.name}
                      icon={primary.icon}
                      appId={primary.id}
                      tryFavicon={primary.is_web === true}
                      size={36}
                      radius={10}
                    />
                    <div>
                      <span className="bento-tile-name">{g.name}</span>
                      <span className="bento-tile-sub mono-num">
                        {primary.port > 0 ? `:${primary.port}` : '—'} · {primary.source}
                      </span>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="bento-tile-open"
                    aria-label={isWeb ? `Open ${g.name}` : `Copy address for ${g.name}`}
                    onClick={() => void handleOpenOrCopy(g)}
                  >
                    {isWeb ? 'OPEN' : 'COPY'}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

export default BentoLayout;
