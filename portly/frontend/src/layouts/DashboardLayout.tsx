import React, { useMemo } from 'react';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { useOptionalTelemetry } from '../state/TelemetryContext';
import '../styles/layouts/dashboard.css';
import { AppGlyph } from './AppGlyph';
import { statusAriaLabel } from './AppTile';
import type { AppGroup, LayoutProps } from './types';

export function greetingForHour(hour: number): string {
  if (hour >= 5 && hour <= 11) return 'Good morning';
  if (hour >= 12 && hour <= 16) return 'Good afternoon';
  if (hour >= 17 && hour <= 21) return 'Good evening';
  return 'Good night';
}

function buildSparkPoints(samples: number[]): string {
  const list = samples.length > 0 ? samples.slice(-30) : [0];
  if (list.length === 1) {
    const y = Math.round(28 - (Math.min(100, Math.max(0, list[0])) / 100) * 24);
    return `0,${y} 100,${y}`;
  }
  return list
    .map((val, idx) => {
      const x = Math.round((idx / (list.length - 1)) * 100);
      const y = Math.round(28 - (Math.min(100, Math.max(0, val)) / 100) * 24);
      return `${x},${y}`;
    })
    .join(' ');
}

export const DashboardLayout: React.FC<LayoutProps> = ({
  groups,
  categories = [],
  telemetry,
  onOpen,
  onSelect,
  initialLoading = false,
  onResetFilters,
}) => {
  const { success, error } = useToast();
  const telemetryCtx = useOptionalTelemetry();
  const cpuHistory = useMemo(() => telemetryCtx?.cpuHistory ?? [], [telemetryCtx?.cpuHistory]);

  const greeting = greetingForHour(new Date().getHours());
  const runningCount = useMemo(() => groups.filter((g) => g.status === 'up').length, [groups]);
  const attentionCount = useMemo(
    () => groups.filter((g) => g.status === 'down' || g.status === 'conflict').length,
    [groups],
  );

  const sections = useMemo(() => {
    const byCat = new Map<string, AppGroup[]>();
    for (const g of groups) {
      const cid = g.category_id || 'uncategorized';
      const arr = byCat.get(cid);
      if (arr) arr.push(g);
      else byCat.set(cid, [g]);
    }
    const ordered: Array<{ id: string; label: string; items: AppGroup[] }> = [];
    const seen = new Set<string>();
    const sortedCats = [...categories].sort((a, b) => a.sort_order - b.sort_order);
    for (const c of sortedCats) {
      const items = byCat.get(c.id);
      if (items && items.length > 0) {
        ordered.push({ id: c.id, label: c.name, items });
        seen.add(c.id);
      }
    }
    for (const [cid, items] of byCat.entries()) {
      if (!seen.has(cid) && items.length > 0) {
        ordered.push({ id: cid, label: cid, items });
      }
    }
    return ordered;
  }, [groups, categories]);

  const cpuVal = Math.round(telemetry.cpu ?? 0);
  const ramVal = Math.round(telemetry.ram ?? 0);
  const diskVal = Math.round(telemetry.disk ?? 0);
  const points = useMemo(
    () => buildSparkPoints(cpuHistory.length > 0 ? cpuHistory : [cpuVal]),
    [cpuHistory, cpuVal],
  );

  if (initialLoading && groups.length === 0) {
    return (
      <div className="empty-state" aria-label="Loading apps">
        <div className="empty-state-desc">Loading dashboard view…</div>
      </div>
    );
  }

  const handleAction = async (g: AppGroup) => {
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
    <div className="dash-layout">
      <div className="dash-greeting">
        <h2>{greeting}</h2>
        <p className="mono-num">
          {groups.length} {groups.length === 1 ? 'app' : 'apps'} · {runningCount} running · {attentionCount} need attention
        </p>
      </div>

      <section className="dash-widgets" aria-label="System telemetry widgets">
        <div className="dash-widget">
          <small>CPU</small>
          <strong className="mono-num">{cpuVal}%</strong>
          <svg className="dash-sparkline" viewBox="0 0 100 30" aria-hidden="true">
            <polyline fill="none" stroke="var(--accent-solid)" strokeWidth="2" points={points} />
          </svg>
        </div>

        <div className="dash-widget">
          <small>Memory</small>
          <strong className="mono-num">{ramVal}%</strong>
          <div className="dash-meter">
            <i style={{ width: `${Math.min(100, Math.max(0, ramVal))}%` }} />
          </div>
        </div>

        <div className="dash-widget">
          <small>Disk</small>
          <strong className="mono-num">{diskVal}%</strong>
          <div className="dash-meter">
            <i style={{ width: `${Math.min(100, Math.max(0, diskVal))}%` }} />
          </div>
        </div>

        <div className="dash-widget">
          <small>Ports listening</small>
          <strong className="mono-num">
            {telemetry.ports ?? groups.length}{' '}
            {telemetry.conflicts > 0 && (
              <span style={{ fontSize: 13, color: 'var(--warning)' }}>
                · {telemetry.conflicts} conflict{telemetry.conflicts > 1 ? 's' : ''}
              </span>
            )}
          </strong>
          <div className="dash-meter">
            <i style={{ width: '80%', background: telemetry.conflicts > 0 ? 'var(--warning)' : 'var(--success)' }} />
          </div>
        </div>
      </section>

      {sections.length === 0 ? (
        <EmptyState
          variant={onResetFilters ? 'filtered' : 'empty'}
          title="No apps match"
          message="Try clearing filters or showing system ports."
          onResetFilters={onResetFilters}
        />
      ) : (
        sections.map((sec) => (
          <section key={sec.id} aria-label={sec.label}>
            <h3 className="dash-cat-head">{sec.label}</h3>
            <div className="dash-tile-grid">
              {sec.items.map((g) => {
                const { primary, status } = g;
                const isWeb = primary.is_web !== false && Boolean(primary.open_url);
                const dotLabel = statusAriaLabel(status, primary.health_latency_ms);
                const hostLabel =
                  primary.host ||
                  (primary.bind && primary.bind !== '0.0.0.0' && primary.bind !== '::'
                    ? primary.bind
                    : 'localhost');
                return (
                  <article key={g.id} className="dash-tile">
                    <button
                      type="button"
                      className="dash-tile-trigger"
                      aria-label={`Details for ${g.name}`}
                      onClick={() => onSelect(g)}
                    >
                      <AppGlyph
                        name={g.name}
                        icon={primary.icon}
                        appId={primary.id}
                        tryFavicon={primary.is_web === true}
                        size={44}
                        radius={12}
                      />
                      <div className="dash-tile-meta">
                        <span className="dash-tile-name">{g.name}</span>
                        <span className="dash-tile-host mono-num">
                          {primary.port > 0 ? `${hostLabel}:${primary.port}` : primary.source}
                        </span>
                      </div>
                    </button>
                    <span
                      className={`dash-tile-dot app-tile-dot is-${status}`}
                      role="img"
                      aria-label={dotLabel}
                      title={dotLabel}
                    />
                    <button
                      type="button"
                      className="dash-tile-open"
                      aria-label={isWeb ? `Open ${g.name}` : `Copy address for ${g.name}`}
                      onClick={() => void handleAction(g)}
                    >
                      {isWeb ? 'OPEN' : 'COPY'}
                    </button>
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

export default DashboardLayout;
