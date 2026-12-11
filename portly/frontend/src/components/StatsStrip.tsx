import React from 'react';
import type { StatsData } from '../types';

interface StatsStripProps {
  stats: StatsData | null;
  onOpenSystemDrawer: (section?: string) => void;
}

export const StatsStrip: React.FC<StatsStripProps> = ({ stats, onOpenSystemDrawer }) => {
  if (!stats) return null;

  const segments = [
    { key: 'cpu', data: stats.cpu },
    { key: 'memory', data: stats.memory },
    { key: 'disk', data: stats.disk },
    { key: 'network', data: stats.network },
    { key: 'containers', data: stats.containers },
    { key: 'listening', data: stats.listening },
  ];

  return (
    <div
      className="system-drawer-grid"
      style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}
      title="Click to view detailed system telemetry"
    >
      {segments.map(({ key, data }) => {
        const polyPoints = data?.sparkline || '0.0,20.0 60.0,20.0';
        const pct = key === 'cpu' || key === 'memory' || key === 'disk' ? data?.percent : undefined;
        const severityClass =
          pct == null ? '' : pct >= 90 ? ' is-danger' : pct >= 75 ? ' is-warn' : '';

        return (
          <button
            type="button"
            key={key}
            className="system-metric-card"
            style={{
              textAlign: 'left',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-2)',
            }}
            onClick={() => onOpenSystemDrawer(key)}
            aria-label={`${data?.label || key.toUpperCase()}${data?.value || '—'}${data?.context || ''} telemetry`}
          >
            <div>
              <div className="inspector-stat-meta">{data?.label || key.toUpperCase()}</div>
              <div className={`telemetry-value${severityClass}`}>{data?.value || '—'}</div>
              {data?.context && <div className="inspector-stat-meta">{data.context}</div>}
            </div>

            <svg
              width="48"
              height="22"
              viewBox="0 0 60 22"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <polyline
                points={polyPoints}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="1.6"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>
          </button>
        );
      })}
    </div>
  );
};
