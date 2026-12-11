import React, { useMemo, useState } from 'react';
import { AppItem, Category } from '../types';
import { useBreakpoint } from '../hooks/useBreakpoint';
import { useOptionalTelemetry } from '../state/TelemetryContext';
import { AppIcon } from './AppIcon';
import { Icon } from './Icon';
import { EmptyState } from './EmptyState';
import { copyToClipboard } from './inspector/inspectorUtils';
import type { InspectorTab } from './AppCard';
import '../styles/views.css';

interface TableViewProps {
  apps: AppItem[];
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onSelectAll: () => void;
  categories: Category[];
  density: 'compact' | 'comfy';
  onOpenDetail: (app: AppItem, tab?: InspectorTab) => void;
  onQuickStart?: (app: AppItem, e: React.MouseEvent) => void;
  onQuickStop?: (app: AppItem, e: React.MouseEvent) => void;
  onQuickLogs?: (app: AppItem, e: React.MouseEvent) => void;
  onStartStop?: (app: AppItem, action: 'start' | 'stop') => void;
  onUnlockAndRun?: (label: string, fn: () => void) => void;
  onTogglePin?: (app: AppItem) => void;
  onReorderApps?: (orderedIds: string[]) => void;
  onAdoptApp?: (app: AppItem) => void;
  safeMode: boolean;
  readOnly?: boolean;
  visibleFields?: Record<string, boolean>;
  groupBy?: string;
  isFiltered?: boolean;
  isLoading?: boolean;
  onResetFilters?: () => void;
}

function formatUptime(uptimeSec: number | null): string {
  if (uptimeSec == null) return '—';
  if (uptimeSec >= 86400) {
    return `${Math.floor(uptimeSec / 86400)}d ${Math.floor((uptimeSec % 86400) / 3600)}h`;
  }
  if (uptimeSec >= 3600) {
    return `${Math.floor(uptimeSec / 3600)}h ${Math.floor((uptimeSec % 3600) / 60)}m`;
  }
  return `${Math.floor(uptimeSec / 60)}m`;
}

interface TableMetricsCellsProps {
  appId: string;
  fallbackCpu: number | null;
  fallbackRam: number | null;
  fallbackUptime: number | null;
  fallbackStatsAge?: number | null;
  showCpuRam: boolean;
  showUptime: boolean;
}

const TableMetricsCells: React.FC<TableMetricsCellsProps> = React.memo(
  ({ appId, fallbackCpu, fallbackRam, fallbackUptime, fallbackStatsAge, showCpuRam, showUptime }) => {
    const telemetry = useOptionalTelemetry();
    const live = telemetry?.appMetrics[appId];

    const rawCpu = live ? live.cpu_percent : fallbackCpu;
    const cpuVal = rawCpu == null ? null : Math.min(100, Math.max(0, rawCpu));
    const ramVal = live ? live.ram_mb : fallbackRam;
    const uptimeVal = live ? live.uptime_sec : fallbackUptime;
    const statsAge = live?.stats_age_sec !== undefined ? live.stats_age_sec : fallbackStatsAge;
    const statsStale = statsAge == null || statsAge > 15;

    return (
      <>
        {showCpuRam && (
          <div className="services-cell">
            <div className="services-cpu-bar">
              <div
                className="services-cpu-fill"
                style={{ width: `${cpuVal === null ? 0 : Math.max(4, cpuVal)}%` }}
              />
            </div>
            <span
              className="mono-num"
              title={statsStale ? 'Stale or unavailable stats' : undefined}
            >
              {cpuVal === null ? '—' : `${cpuVal}%`}
            </span>
          </div>
        )}

        {showCpuRam && (
          <div
            className="services-cell mono-num"
            title={statsStale ? 'Stale or unavailable stats' : undefined}
          >
            {ramVal == null ? '—' : `${ramVal} MB`}
          </div>
        )}

        {showUptime && (
          <div className="services-cell mono-num">
            {formatUptime(uptimeVal)}
          </div>
        )}
      </>
    );
  },
);

TableMetricsCells.displayName = 'TableMetricsCells';

export const TableView: React.FC<TableViewProps> = React.memo(({
  apps,
  selectedIds,
  onToggleSelect,
  onSelectAll,
  categories,
  density,
  onOpenDetail,
  onQuickStart,
  onQuickStop,
  onQuickLogs,
  onStartStop,
  onUnlockAndRun,
  onTogglePin,
  onReorderApps,
  onAdoptApp,
  safeMode,
  readOnly = false,
  visibleFields = {},
  groupBy = 'none',
  isFiltered = false,
  isLoading = false,
  onResetFilters,
}) => {
  const bp = useBreakpoint();
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [pendingUnlockId, setPendingUnlockId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allSelected = apps.length > 0 && apps.every((a) => selectedSet.has(a.id));

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );
  const getCategoryName = (catId: string) => categoryMap.get(catId)?.name || 'Uncategorized';

  const showPort = visibleFields.port !== false;
  const showSource = visibleFields.source !== false;
  const showBind = visibleFields.bind !== false;
  const showCpuRam = visibleFields.cpuram !== false;
  const showUptime = visibleFields.uptime !== false;

  const gridCols = [
    '28px',
    '20px',
    'minmax(120px, 1.8fr)',
    showPort ? '58px' : null,
    showSource ? '68px' : null,
    'minmax(76px, 0.9fr)',
    showBind ? '82px' : null,
    '70px',
    showCpuRam ? '72px' : null,
    showCpuRam ? '60px' : null,
    showUptime ? '54px' : null,
    'minmax(190px, auto)',
  ]
    .filter(Boolean)
    .join(' ');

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

  const handleRowDragOver = (e: React.DragEvent, targetId: string) => {
    if (readOnly || !onReorderApps) return;
    e.preventDefault();
    if (dropTargetId !== targetId) {
      setDropTargetId(targetId);
    }
  };

  const handleRowDragLeave = (e: React.DragEvent, targetId: string) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    if (dropTargetId === targetId) setDropTargetId(null);
  };

  const handleRowDrop = (e: React.DragEvent, targetId: string) => {
    if (readOnly || !onReorderApps) return;
    e.preventDefault();
    const sourceId = e.dataTransfer?.getData('text/plain') || draggedId;
    setDraggedId(null);
    setDropTargetId(null);
    if (!sourceId || sourceId === targetId) return;

    const currentIds = apps.map((a) => a.id);
    const fromIdx = currentIds.indexOf(sourceId);
    const toIdx = currentIds.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const nextIds = [...currentIds];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);
    onReorderApps(nextIds);
  };

  const handleDragEnd = () => {
    setDraggedId(null);
    setDropTargetId(null);
  };

  if (apps.length === 0) {
    return (
      <EmptyState
        variant={isLoading ? 'loading' : isFiltered ? 'filtered' : 'empty'}
        onResetFilters={onResetFilters}
      />
    );
  }

  const handleCopyAddress = async (app: AppItem) => {
    const host =
      app.host || (app.bind && app.bind !== '0.0.0.0' && app.bind !== '::' ? app.bind : 'localhost');
    const addr = app.port > 0 ? `${host}:${app.port}` : host;
    const ok = await copyToClipboard(addr);
    if (ok) {
      setCopiedId(app.id);
      setTimeout(() => setCopiedId((prev) => (prev === app.id ? null : prev)), 1500);
    }
  };

  if (bp === 'phone') {
    return (
      <div className="svc-cards">
        {groups.map((grp, grpIdx) => (
          <React.Fragment key={grp.name || grpIdx}>
            {grp.name && (
              <div className="services-table-group-header">
                <span>{grp.name}</span>
                <span className="badge badge-mono">{grp.items.length}</span>
              </div>
            )}
            {grp.items.map((app) => {
              const displayName = app.display_name || app.name;
              const isSelected = selectedSet.has(app.id);
              const catName = getCategoryName(app.category_id);
              const launchUrl = (app.url_override || app.open_url || '').trim();
              const isWebApp = app.is_web !== false && /^https?:\/\//i.test(launchUrl);
              const nextAction: 'start' | 'stop' = app.status === 'down' ? 'start' : 'stop';
              const runLifecycle = (e: React.MouseEvent) => {
                if (nextAction === 'start') {
                  if (onStartStop) onStartStop(app, 'start');
                  else onQuickStart?.(app, e);
                } else {
                  if (onStartStop) onStartStop(app, 'stop');
                  else onQuickStop?.(app, e);
                }
              };

              return (
                <article
                  key={app.id}
                  data-app-id={app.id}
                  className={`svc-card${isSelected ? ' is-selected' : ''}`}
                >
                  <div className="svc-card-head">
                    <input
                      type="checkbox"
                      aria-label={`Select ${displayName}`}
                      checked={isSelected}
                      onChange={() => onToggleSelect(app.id)}
                      className="checkbox"
                    />
                    <AppIcon appId={app.id} name={displayName} source={app.source} size={32} />
                    <div className="app-card-title-wrap">
                      <button
                        type="button"
                        className="app-card-launch app-name-btn"
                        onClick={() => onOpenDetail(app, 'overview')}
                      >
                        <span>{displayName}</span>
                      </button>
                      <span className="app-card-metrics mono-num">
                        {app.port ? `:${app.port}` : '—'} · {app.source} · {catName} · {app.bind}
                      </span>
                    </div>
                    <span className="status-pill">
                      <span className={`status-dot status-dot-${app.status}`} role="img" aria-label={`Status: ${app.status}`} />
                      <span>{app.status}</span>
                    </span>
                  </div>

                  <div className="svc-card-actions">
                    {isWebApp ? (
                      <a
                        href={launchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-primary btn-xs svc-card-tap"
                        aria-label={`Open ${displayName}`}
                      >
                        Open ↗
                      </a>
                    ) : (
                      <button
                        type="button"
                        className="btn-secondary btn-xs svc-card-tap"
                        aria-label={`Copy address for ${displayName}`}
                        onClick={() => void handleCopyAddress(app)}
                      >
                        {copiedId === app.id ? 'Copied' : 'Copy'}
                      </button>
                    )}

                    {!readOnly && onTogglePin && (
                      <button
                        type="button"
                        className={`btn-secondary btn-xs svc-card-tap ${app.pinned ? 'is-pinned' : ''}`}
                        aria-label={app.pinned ? `Unpin ${displayName}` : `Pin ${displayName}`}
                        aria-pressed={app.pinned}
                        onClick={() => onTogglePin(app)}
                      >
                        {app.pinned ? 'Pinned' : 'Pin'}
                      </button>
                    )}

                    {!readOnly && (
                      <button
                        type="button"
                        className="btn-secondary btn-xs svc-card-tap"
                        aria-label={`${nextAction === 'start' ? 'Start' : 'Stop'} ${displayName}`}
                        onClick={(e) => {
                          if (safeMode && onUnlockAndRun) {
                            onUnlockAndRun(`${nextAction} ${displayName}`, () => runLifecycle(e));
                          } else {
                            runLifecycle(e);
                          }
                        }}
                      >
                        {nextAction === 'start' ? 'Start' : 'Stop'}
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn-ghost btn-xs svc-card-tap"
                      aria-label={`Logs for ${displayName}`}
                      onClick={(e) => {
                        if (onQuickLogs) onQuickLogs(app, e);
                        else onOpenDetail(app, 'logs');
                      }}
                    >
                      Logs
                    </button>

                    <button
                      type="button"
                      className="btn-ghost btn-xs svc-card-tap"
                      aria-label={`Details for ${displayName}`}
                      onClick={() => onOpenDetail(app, 'overview')}
                    >
                      Details
                    </button>
                  </div>
                </article>
              );
            })}
          </React.Fragment>
        ))}
      </div>
    );
  }

  return (
    <div className={`services-table-wrap ${density === 'comfy' ? 'is-comfy' : ''}`}>
      <div className="services-table">
        <div className="services-table-head" style={{ gridTemplateColumns: gridCols }}>
          <div className="services-cell">
            <input
              type="checkbox"
              aria-label="Select all"
              checked={allSelected}
              onChange={onSelectAll}
              className="checkbox"
            />
          </div>
          <div className="services-cell" />
          <div className="services-cell">Name</div>
          {showPort && <div className="services-cell">Port</div>}
          {showSource && <div className="services-cell">Source</div>}
          <div className="services-cell">Category</div>
          {showBind && <div className="services-cell">Bind</div>}
          <div className="services-cell">Status</div>
          {showCpuRam && <div className="services-cell">CPU</div>}
          {showCpuRam && <div className="services-cell">RAM</div>}
          {showUptime && <div className="services-cell">Uptime</div>}
          <div className="services-cell services-row-actions">Actions</div>
        </div>

        {groups.map((grp, grpIdx) => (
          <React.Fragment key={grp.name || grpIdx}>
            {grp.name && (
              <div className="services-table-group-header">
                <span>{grp.name}</span>
                <span className="badge badge-mono">{grp.items.length}</span>
              </div>
            )}

            {grp.items.map((app) => {
              const displayName = app.display_name || app.name;
              const isSelected = selectedSet.has(app.id);
              const catName = getCategoryName(app.category_id);
              const launchUrl = (app.url_override || app.open_url || '').trim();
              const isWebApp = app.is_web !== false && /^https?:\/\//i.test(launchUrl);
              const isTlsExpired = Boolean(app.tls_expired);
              const isTlsExpiring =
                !isTlsExpired && typeof app.tls_days_remaining === 'number' && app.tls_days_remaining <= 30;
              const nextAction: 'start' | 'stop' = app.status === 'down' ? 'start' : 'stop';
              const isRowDragging = draggedId === app.id;
              const isRowDropTarget = dropTargetId === app.id && draggedId !== app.id;

              const runLifecycle = (e: React.MouseEvent) => {
                if (nextAction === 'start') {
                  if (onStartStop) onStartStop(app, 'start');
                  else onQuickStart?.(app, e);
                } else {
                  if (onStartStop) onStartStop(app, 'stop');
                  else onQuickStop?.(app, e);
                }
              };

              return (
                <div
                  key={app.id}
                  data-app-id={app.id}
                  className={[
                    'services-table-row',
                    isSelected ? 'is-selected' : '',
                    isRowDragging ? 'is-dragging' : '',
                    isRowDropTarget ? 'is-drop-target' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={{ gridTemplateColumns: gridCols }}
                  onDragOver={(e) => handleRowDragOver(e, app.id)}
                  onDragLeave={(e) => handleRowDragLeave(e, app.id)}
                  onDrop={(e) => handleRowDrop(e, app.id)}
                  onDragEnd={handleDragEnd}
                >
                  {/* Checkbox */}
                  <div className="services-cell">
                    <input
                      type="checkbox"
                      aria-label={`Select ${app.name}`}
                      checked={isSelected}
                      onChange={() => onToggleSelect(app.id)}
                      className="checkbox"
                    />
                  </div>

                  {/* Drag handle */}
                  <div className="services-cell">
                    {!readOnly && (
                      <button
                        type="button"
                        className="btn-icon btn-xs is-ghost"
                        aria-label={`Reorder ${app.name}`}
                        title="Drag to reorder"
                        draggable={Boolean(onReorderApps)}
                        onDragStart={(e) => {
                          setDraggedId(app.id);
                          e.dataTransfer?.setData('text/plain', app.id);
                          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragEnd={handleDragEnd}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <circle cx="9" cy="6" r="1" />
                          <circle cx="15" cy="6" r="1" />
                          <circle cx="9" cy="12" r="1" />
                          <circle cx="15" cy="12" r="1" />
                          <circle cx="9" cy="18" r="1" />
                          <circle cx="15" cy="18" r="1" />
                        </svg>
                      </button>
                    )}
                  </div>

                  {/* Name & Subtext */}
                  <div className="services-cell">
                    <AppIcon appId={app.id} name={displayName} source={app.source} size={28} />
                    <div className="app-card-title-wrap">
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
                      <span className="app-card-metrics">
                        {app.source === 'docker'
                          ? app.image || app.container_name
                          : app.process_name
                            ? `${app.process_name}${app.pid ? ` · PID ${app.pid}` : ''}`
                            : app.cmdline || 'Host'}
                      </span>
                    </div>
                  </div>

                  {/* Port */}
                  {showPort && (
                    <div className="services-cell services-port">
                      {app.port || '—'}
                    </div>
                  )}

                  {/* Source + TLS */}
                  {showSource && (
                    <div className="services-cell">
                      <span className={`badge ${app.source === 'docker' ? 'badge-success' : 'badge-accent'}`}>
                        {app.source}
                      </span>
                      {isTlsExpired && (
                        <span className="badge badge-danger" title="TLS certificate expired">
                          <Icon name="warning" size={11} />
                        </span>
                      )}
                      {isTlsExpiring && (
                        <span className="badge badge-warning" title={`TLS expires in ${app.tls_days_remaining}d`}>
                          {app.tls_days_remaining}d
                        </span>
                      )}
                    </div>
                  )}

                  {/* Category */}
                  <div className="services-cell">
                    <span className="badge badge-neutral" title={catName}>
                      {catName}
                    </span>
                  </div>

                  {/* Bind */}
                  {showBind && (
                    <div className="services-cell mono-num">
                      <span>{app.bind}</span>
                    </div>
                  )}

                  {/* Status */}
                  <div className="services-cell">
                    <span className="status-pill">
                      <span
                        className={`status-dot status-dot-${app.status}`}
                        role="img"
                        aria-label={`Status: ${app.status}`}
                      />
                      <span>{app.status}</span>
                    </span>
                  </div>

                  {/* Live CPU, RAM, Uptime */}
                  <TableMetricsCells
                    appId={app.id}
                    fallbackCpu={app.cpu_percent}
                    fallbackRam={app.ram_mb}
                    fallbackUptime={app.uptime_sec}
                    fallbackStatsAge={app.stats_age_sec}
                    showCpuRam={showCpuRam}
                    showUptime={showUptime}
                  />

                  {/* Actions */}
                  <div className="services-cell services-row-actions">
                    {isWebApp ? (
                      <a
                        href={launchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-ghost btn-xs"
                        aria-label={`Open ${displayName}`}
                        title={`Open ${displayName} in new tab`}
                      >
                        Open ↗
                      </a>
                    ) : (
                      <button
                        type="button"
                        className="btn-ghost btn-xs"
                        aria-label={`Copy address for ${displayName}`}
                        title="Copy address"
                        onClick={() => void handleCopyAddress(app)}
                      >
                        {copiedId === app.id ? 'Copied' : 'Copy'}
                      </button>
                    )}

                    {!readOnly && onTogglePin && (
                      <button
                        type="button"
                        className={`btn-icon btn-xs is-ghost ${app.pinned ? 'is-pinned' : ''}`}
                        aria-label={app.pinned ? `Unpin ${app.name}` : `Pin ${app.name}`}
                        aria-pressed={app.pinned}
                        title={app.pinned ? 'Unpin' : 'Pin'}
                        onClick={() => onTogglePin(app)}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill={app.pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                        </svg>
                      </button>
                    )}

                    {!readOnly && safeMode && pendingUnlockId === app.id ? (
                      <span className="services-row-actions">
                        <button
                          type="button"
                          className="btn-secondary btn-xs"
                          onClick={(e) => {
                            setPendingUnlockId(null);
                            const label = `${nextAction === 'start' ? 'Start' : 'Stop'} ${app.name}`;
                            if (onUnlockAndRun) {
                              onUnlockAndRun(label, () => runLifecycle(e));
                            } else {
                              runLifecycle(e);
                            }
                          }}
                        >
                          Unlock 5m
                        </button>
                        <button
                          type="button"
                          className="btn-icon btn-xs is-ghost"
                          aria-label={`Cancel unlock for ${app.name}`}
                          onClick={() => setPendingUnlockId(null)}
                        >
                          <Icon name="x" size={12} />
                        </button>
                      </span>
                    ) : (
                      !readOnly && (
                        <button
                          type="button"
                          className="btn-icon btn-xs is-ghost"
                          aria-label={`${nextAction === 'start' ? 'Start' : 'Stop'} ${app.name}`}
                          title={safeMode ? 'Safe mode is ON (click to unlock)' : `${nextAction === 'start' ? 'Start' : 'Stop'} ${app.name}`}
                          onClick={(e) => {
                            if (safeMode) {
                              setPendingUnlockId(app.id);
                            } else {
                              runLifecycle(e);
                            }
                          }}
                        >
                          {nextAction === 'stop' ? (
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <rect x="6" y="6" width="12" height="12" rx="2" />
                            </svg>
                          ) : (
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M7 5v14l12-7z" />
                            </svg>
                          )}
                        </button>
                      )
                    )}

                    <button
                      type="button"
                      className="btn-icon btn-xs is-ghost"
                      aria-label={`Logs for ${app.name}`}
                      title="View live logs"
                      onClick={(e) => {
                        if (onQuickLogs) onQuickLogs(app, e);
                        else onOpenDetail(app, 'logs');
                      }}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
                      </svg>
                    </button>

                    {!readOnly && app.source === 'host' && onAdoptApp && (
                      <button
                        type="button"
                        className="btn-ghost btn-xs"
                        aria-label={`Adopt ${app.name} as Custom App`}
                        title="Adopt this host process as a Custom App"
                        onClick={() => onAdoptApp(app)}
                      >
                        Adopt
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn-icon btn-xs is-ghost"
                      aria-label={`Details for ${app.name}`}
                      title="Open inspector"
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
          </React.Fragment>
        ))}
      </div>
    </div>
  );
});
