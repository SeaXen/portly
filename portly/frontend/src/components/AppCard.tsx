import React, { useState } from 'react';
import { useTelemetry } from '../state/TelemetryContext';
import type { AppItem } from '../types';
import { AppIcon } from './AppIcon';
import { Icon } from './Icon';

export type InspectorTab = 'overview' | 'logs' | 'network' | 'settings' | 'history';

interface AppCardMetricsProps {
  appId: string;
  fallbackCpu: number | null;
  fallbackRam: number | null;
  fallbackStatsAge?: number | null;
  hidden?: boolean;
}

function formatRam(ramMb: number): string {
  if (ramMb >= 1024) {
    return `${(ramMb / 1024).toFixed(1)} GB`;
  }
  return `${Math.round(ramMb)} MB`;
}

export const AppCardMetrics: React.FC<AppCardMetricsProps> = React.memo(
  ({ appId, fallbackCpu, fallbackRam, fallbackStatsAge, hidden = false }) => {
    const { appMetrics } = useTelemetry();

    if (hidden) {
      return <span className="app-card-metrics" />;
    }

    const live = appMetrics[appId];
    const cpu = live ? live.cpu_percent : fallbackCpu;
    const ram = live ? live.ram_mb : fallbackRam;
    const statsAge = live?.stats_age_sec !== undefined ? live.stats_age_sec : fallbackStatsAge;
    const isStale = statsAge == null || statsAge > 15;

    if (cpu == null && ram == null) {
      return (
        <span className="app-card-metrics mono-num" title="Metrics unavailable">
          —
        </span>
      );
    }

    const cpuText = cpu != null ? `${cpu}%` : '—';
    const ramText = ram != null ? formatRam(ram) : '—';

    return (
      <span
        className="app-card-metrics mono-num"
        title={isStale ? 'Stats may be stale' : 'Live CPU and memory'}
      >
        {cpuText} · {ramText}
      </span>
    );
  },
);

AppCardMetrics.displayName = 'AppCardMetrics';

export interface AppCardProps {
  app: AppItem;
  readOnly?: boolean;
  safeMode?: boolean;
  compact?: boolean;
  visibleFields?: Record<string, boolean>;
  draggable?: boolean;
  isDragging?: boolean;
  isDropTarget?: boolean;
  onDragStart?: (e: React.DragEvent<HTMLElement>, app: AppItem) => void;
  onDragOver?: (e: React.DragEvent<HTMLElement>, app: AppItem) => void;
  onDragLeave?: (e: React.DragEvent<HTMLElement>, app: AppItem) => void;
  onDrop?: (e: React.DragEvent<HTMLElement>, app: AppItem) => void;
  onDragEnd?: (e: React.DragEvent<HTMLElement>, app: AppItem) => void;
  onTogglePin: (app: AppItem) => void;
  onStartStop?: (app: AppItem, action: 'start' | 'stop') => void;
  onUnlockAndRun?: (label: string, fn: () => void) => void;
  onOpenDetail: (app: AppItem, tab?: InspectorTab) => void;
}

function getStatusTone(app: AppItem): 'up' | 'down' | 'conflict' | 'degraded' | 'unknown' {
  if (app.status === 'conflict') return 'conflict';
  if (app.status === 'down') return 'down';
  if (app.health === 'degraded') return 'degraded';
  if (app.status === 'up') return 'up';
  return 'unknown';
}

function getSourceLabel(source: AppItem['source']): string {
  if (source === 'docker') return 'Docker';
  if (source === 'custom') return 'Custom';
  return 'Host';
}

export const AppCard: React.FC<AppCardProps> = React.memo(
  ({
    app,
    readOnly = false,
    safeMode = false,
    compact = false,
    visibleFields = {},
    draggable = false,
    isDragging = false,
    isDropTarget = false,
    onDragStart,
    onDragOver,
    onDragLeave,
    onDrop,
    onDragEnd,
    onTogglePin,
    onStartStop,
    onUnlockAndRun,
    onOpenDetail,
  }) => {
    const [pendingUnlockAction, setPendingUnlockAction] = useState<'start' | 'stop' | null>(null);

    const launchUrl = (app.url_override || app.open_url || '').trim();
    const isWebApp = /^https?:\/\//i.test(launchUrl);
    const statusTone = getStatusTone(app);
    const isTlsExpired = Boolean(app.tls_expired);
    const isTlsExpiring =
      !isTlsExpired && typeof app.tls_days_remaining === 'number' && app.tls_days_remaining <= 30;
    const canControlLifecycle = !readOnly && Boolean(onStartStop) && app.source !== 'host';
    const nextAction: 'start' | 'stop' = app.status === 'down' ? 'start' : 'stop';

    const handleLifecycleClick = () => {
      if (!onStartStop) return;
      if (safeMode) {
        setPendingUnlockAction((prev) => (prev === nextAction ? null : nextAction));
        return;
      }
      onStartStop(app, nextAction);
    };

    const handleConfirmUnlock = () => {
      const actionToRun = pendingUnlockAction ?? nextAction;
      setPendingUnlockAction(null);
      const actionLabel = `${actionToRun === 'start' ? 'Start' : 'Stop'} ${app.name}`;
      if (onUnlockAndRun) {
        onUnlockAndRun(actionLabel, () => onStartStop?.(app, actionToRun));
      } else {
        onStartStop?.(app, actionToRun);
      }
    };

    const cardClasses = [
      'app-card',
      compact ? 'is-compact' : '',
      isDragging ? 'is-dragging' : '',
      isDropTarget ? 'is-drop-target' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <article
        className={cardClasses}
        data-app-id={app.id}
        draggable={draggable && !readOnly}
        onDragStart={onDragStart ? (e) => onDragStart(e, app) : undefined}
        onDragOver={onDragOver ? (e) => onDragOver(e, app) : undefined}
        onDragLeave={onDragLeave ? (e) => onDragLeave(e, app) : undefined}
        onDrop={onDrop ? (e) => onDrop(e, app) : undefined}
        onDragEnd={onDragEnd ? (e) => onDragEnd(e, app) : undefined}
      >
        <div className="app-card-head">
          <div className="app-card-icon">
            <AppIcon appId={app.id} name={app.display_name || app.name} source={app.source} size={compact ? 28 : 32} />
          </div>

          <div className="app-card-title-wrap">
            {isWebApp ? (
              <a
                href={launchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="app-card-launch"
                title={`Open ${app.display_name || app.name} (${launchUrl})`}
              >
                <span>{app.display_name || app.name}</span>
                <span className="app-card-launch-hint" aria-hidden="true">
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path d="M7 17 17 7" />
                    <path d="M7 7h10v10" />
                  </svg>
                </span>
              </a>
            ) : (
              <button
                type="button"
                className="app-card-launch app-name-btn"
                onClick={() => onOpenDetail(app, 'overview')}
                title={`Inspect ${app.name}`}
              >
                <span>{app.name}</span>
                <span className="app-card-launch-hint" aria-hidden="true">
                  Inspect
                </span>
              </button>
            )}

            <div className="app-card-meta">
              {visibleFields.port !== false && app.port > 0 && (
                <span className="app-card-port mono-num">:{app.port}</span>
              )}
              {visibleFields.source !== false && <span>{getSourceLabel(app.source)}</span>}
              {app.status === 'down' && <span className="badge badge-danger">Down</span>}
              {app.status === 'conflict' && <span className="badge badge-warning">Conflict</span>}
              {app.status !== 'down' && app.health === 'degraded' && (
                <span className="badge badge-warning">Degraded</span>
              )}
              {isTlsExpired && (
                <span className="badge badge-danger" title="TLS certificate expired">
                  <Icon name="warning" size={11} />
                  <span>TLS Expired</span>
                </span>
              )}
              {isTlsExpiring && (
                <span
                  className="badge badge-warning"
                  title={`TLS certificate expires in ${app.tls_days_remaining} days`}
                >
                  <Icon name="warning" size={11} />
                  <span>{app.tls_days_remaining}d</span>
                </span>
              )}
              {!isTlsExpired && !isTlsExpiring && app.has_tls && (
                <span className="badge badge-success" title="TLS enabled">
                  <Icon name="lock" size={11} />
                  <span>TLS</span>
                </span>
              )}
              {app.url_override && (
                <span className="badge badge-accent" title={`Public URL: ${app.url_override}`}>
                  <Icon name="cloud" size={11} />
                </span>
              )}
            </div>
          </div>

          <span
            className={`status-dot status-dot-${statusTone}`}
            role="img"
            title={`Status: ${app.status}`}
            aria-label={`Status: ${app.status}`}
          />
        </div>

        <div className="app-card-footer">
          <AppCardMetrics
            appId={app.id}
            fallbackCpu={app.cpu_percent}
            fallbackRam={app.ram_mb}
            fallbackStatsAge={app.stats_age_sec}
            hidden={compact || visibleFields.cpuram === false}
          />

          <div className="app-card-actions">
            <button
              type="button"
              className={`btn-icon btn-xs is-ghost${app.pinned ? ' is-pinned' : ''}`}
              style={app.pinned ? { color: 'var(--accent-text)' } : undefined}
              aria-label={app.pinned ? `Unpin ${app.name}` : `Pin ${app.name}`}
              aria-pressed={app.pinned}
              title={app.pinned ? 'Unpin' : 'Pin'}
              disabled={readOnly}
              onClick={() => onTogglePin(app)}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill={app.pinned ? 'currentColor' : 'none'}
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                focusable="false"
              >
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
              </svg>
            </button>

            {canControlLifecycle && (
              <button
                type="button"
                className="btn-icon btn-xs is-ghost"
                aria-label={nextAction === 'start' ? `Start ${app.name}` : `Stop ${app.name}`}
                aria-expanded={safeMode ? pendingUnlockAction !== null : undefined}
                title={
                  safeMode
                    ? `Safe Mode locked — click to unlock (5 min) and ${nextAction} ${app.name}`
                    : nextAction === 'start'
                      ? 'Start'
                      : 'Stop'
                }
                onClick={handleLifecycleClick}
              >
                {safeMode && <Icon name="lock" size={10} color="var(--warning)" />}
                {nextAction === 'start' ? (
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <polygon points="6 4 20 12 6 20 6 4" />
                  </svg>
                ) : (
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <rect x="6" y="6" width="12" height="12" rx="1" />
                  </svg>
                )}
              </button>
            )}

            <button
              type="button"
              className="btn-icon btn-xs is-ghost"
              aria-label={`Logs for ${app.name}`}
              title="Logs"
              onClick={() => onOpenDetail(app, 'logs')}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M4 6h16" />
                <path d="M4 12h16" />
                <path d="M4 18h10" />
              </svg>
            </button>

            <button
              type="button"
              className="btn-icon btn-xs is-ghost"
              aria-label={`Inspect ${app.name}`}
              title="Inspect"
              onClick={() => onOpenDetail(app, 'overview')}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                focusable="false"
              >
                <circle cx="12" cy="12" r="1" />
                <circle cx="19" cy="12" r="1" />
                <circle cx="5" cy="12" r="1" />
              </svg>
            </button>
          </div>
        </div>

        {safeMode && pendingUnlockAction && (
          <div className="safe-unlock-popover" role="region" aria-label="Safe mode unlock prompt">
            <Icon name="lock" size={13} color="var(--warning)" />
            <button
              type="button"
              className="btn-primary btn-xs"
              onClick={handleConfirmUnlock}
            >
              Unlock Safe Mode (5 min) &amp; Proceed
            </button>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() => setPendingUnlockAction(null)}
            >
              Cancel
            </button>
          </div>
        )}
      </article>
    );
  },
);

AppCard.displayName = 'AppCard';
