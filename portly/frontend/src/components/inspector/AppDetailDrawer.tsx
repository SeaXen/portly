import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import type { Breakpoint } from '../../hooks/useBreakpoint';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import type { AppItem, Category } from '../../types';
import { AppGlyph } from '../../layouts/AppGlyph';
import { Icon } from '../Icon';
import { useToast } from '../Toast';
import { copyToClipboard, formatUptime, type AppDetailData, type InspectorTab } from './inspectorUtils';

export type { InspectorTab } from './inspectorUtils';

const OverviewTab = lazy(() => import('./OverviewTab'));
const LogsTerminalTab = lazy(() => import('./LogsTerminalTab'));
const NetworkPortsTab = lazy(() => import('./NetworkPortsTab'));
const SettingsTab = lazy(() => import('./SettingsTab'));
const HistoryTab = lazy(() => import('./HistoryTab'));

export type AppDetailMode = 'drawer' | 'page' | 'pane';

export interface AppDetailDrawerProps {
  app: AppItem;
  initialTab?: InspectorTab;
  onClose: () => void;
  categories: Category[];
  safeMode: boolean;
  readOnly?: boolean;
  onRefreshApps: () => void;
  onUnlockAndRun?: (label: string, action: () => void | Promise<void>) => void | Promise<void>;
  onAdoptApp?: (app: AppItem) => void;
  onTogglePin?: (app: AppItem) => void | Promise<void>;
  mode?: AppDetailMode;
  breakpoint?: Breakpoint;
}

const TAB_ITEMS: Array<{ id: InspectorTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'logs', label: 'Logs & Terminal' },
  { id: 'network', label: 'Network & Ports' },
  { id: 'settings', label: 'Settings' },
  { id: 'history', label: 'History' },
];

export const AppDetailDrawer: React.FC<AppDetailDrawerProps> = ({
  app,
  initialTab = 'overview',
  onClose,
  categories,
  safeMode,
  readOnly = false,
  onRefreshApps,
  onUnlockAndRun,
  onAdoptApp,
  onTogglePin,
  mode = 'drawer',
  breakpoint = 'desktop',
}) => {
  const { success, error, warning, info } = useToast();
  const [activeTab, setActiveTab] = useState<InspectorTab>(initialTab);
  const [detail, setDetail] = useState<AppDetailData | null>(null);
  const [faviconNonce, setFaviconNonce] = useState(0);
  const [refreshingFavicon, setRefreshingFavicon] = useState(false);
  const [optimisticPinned, setOptimisticPinned] = useState(app.pinned);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [pendingSafeAction, setPendingSafeAction] = useState<{
    label: string;
    run: () => void | Promise<void>;
  } | null>(null);

  const containerRef = useFocusTrap<HTMLDivElement>(mode === 'drawer', onClose);

  useEffect(() => {
    if (mode !== 'page') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, onClose]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, app.id]);

  useEffect(() => {
    setOptimisticPinned(app.pinned);
  }, [app.id, app.pinned]);

  const refreshDetail = useCallback(async () => {
    try {
      const data = await api.getAppDetail(app.id);
      setDetail(data);
    } catch {
      // Keep rendering with list app data if detail fetch fails
    }
  }, [app.id]);

  useEffect(() => {
    setDetail(null);
    void refreshDetail();
  }, [refreshDetail]);

  const runSafeAction = useCallback(
    (label: string, run: () => void | Promise<void>) => {
      if (readOnly) {
        warning('Viewer access is read-only.');
        return;
      }
      if (!safeMode) {
        void run();
        return;
      }
      setPendingSafeAction({ label, run });
    },
    [readOnly, safeMode, warning],
  );

  const handleConfirmUnlockAndRun = async () => {
    const pending = pendingSafeAction;
    if (!pending) return;
    setPendingSafeAction(null);
    if (onUnlockAndRun) {
      await onUnlockAndRun(pending.label, pending.run);
      return;
    }
    try {
      await api.updateSettings({ safe_mode: 'false', auto_relock_seconds: '300' });
      warning('Safe mode disabled for 5 minutes.');
      await pending.run();
      onRefreshApps();
    } catch (e: any) {
      error(`Failed to unlock safe mode: ${e.message}`);
    }
  };

  const handleRefreshFavicon = async () => {
    if (readOnly) {
      warning('Viewer access is read-only.');
      return;
    }
    setRefreshingFavicon(true);
    try {
      await api.refreshFavicon(app.id);
      setFaviconNonce((n) => n + 1);
      success('Favicon refreshed.');
    } catch (e: any) {
      error(`Favicon refresh failed: ${e.message}`);
    } finally {
      setRefreshingFavicon(false);
    }
  };

  const handleTogglePin = async () => {
    if (readOnly) {
      warning('Viewer access is read-only.');
      return;
    }
    const nextPinned = !optimisticPinned;
    setOptimisticPinned(nextPinned);
    try {
      if (onTogglePin) {
        await onTogglePin(app);
      } else {
        await api.patchApp(app.id, { pinned: nextPinned });
        onRefreshApps();
      }
      success(nextPinned ? `Pinned ${app.name}.` : `Unpinned ${app.name}.`);
    } catch (e: any) {
      setOptimisticPinned(!nextPinned);
      error(`Failed to update pin: ${e.message}`);
    }
  };

  const handleLifecycle = (kind: 'start' | 'stop' | 'restart' | 'update') => {
    const labels = {
      start: `Start ${app.name}`,
      stop: `Stop ${app.name}`,
      restart: `Restart ${app.name}`,
      update: `Update ${app.name}`,
    };
    runSafeAction(labels[kind], async () => {
      setActionBusy(kind);
      try {
        if (kind === 'start') {
          await api.startApp(app.id);
          success(`Started ${app.name}.`);
        } else if (kind === 'stop') {
          await api.stopApp(app.id);
          info(`Stopped ${app.name}.`);
        } else if (kind === 'restart') {
          await api.restartApp(app.id);
          success(`Restarted ${app.name}.`);
        } else {
          const res = await api.updateCustomApp(app.id);
          if (res.status === 'ok') success('Update command completed.');
          else error(`Update failed: ${res.stderr || res.stdout || 'unknown error'}`);
        }
        onRefreshApps();
        await refreshDetail();
      } catch (e: any) {
        error(`Failed to ${kind}: ${e.message}`);
      } finally {
        setActionBusy(null);
      }
    });
  };

  const displayApp = detail?.app ? { ...app, ...detail.app } : app;
  const displayTitle = displayApp.display_name || displayApp.name;
  const hasCustomUpdate = Boolean(displayApp.update_cmd) && displayApp.id.startsWith('custom:');
  const shareUrl =
    displayApp.open_url ||
    (displayApp.port > 0
      ? `http://${displayApp.host || (displayApp.bind && displayApp.bind !== '0.0.0.0' && displayApp.bind !== '::' ? displayApp.bind : 'localhost')}:${displayApp.port}`
      : '');
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function' && Boolean(shareUrl);

  const handleCopyLink = async () => {
    if (!shareUrl) return;
    const ok = await copyToClipboard(shareUrl);
    if (ok) success(`Copied ${shareUrl}`);
    else error('Could not copy link');
  };

  const handleShare = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({ title: displayTitle, url: shareUrl });
    } catch {
      /* user cancelled share sheet */
    }
  };

  const panelClass =
    mode === 'page'
      ? 'app-detail-page'
      : mode === 'pane'
        ? 'app-detail-pane'
        : `drawer-panel drawer-panel--inspector drawer-panel--detail${breakpoint === 'tablet' ? ' drawer-panel--tablet' : ''}`;

  const innerContent = (
    <div
      ref={mode === 'drawer' ? containerRef : undefined}
      role={mode === 'drawer' ? 'dialog' : undefined}
      aria-modal={mode === 'drawer' ? 'true' : undefined}
      aria-labelledby="inspector-drawer-title"
      className={panelClass}
      onClick={(e) => e.stopPropagation()}
    >
      {mode === 'page' && (
        <div className="app-detail-page-bar">
          <button type="button" className="btn-ghost btn-sm app-detail-back-btn" onClick={onClose}>
            ‹ Back
          </button>
          <span className="app-detail-bar-title">{displayTitle}</span>
        </div>
      )}

      {/* Header */}
      <div className="drawer-header">
        <div className="drawer-header-main">
          <div className="drawer-icon-wrap">
            <AppGlyph
              key={`${app.id}-${faviconNonce}`}
              name={displayTitle}
              icon={displayApp.icon}
              appId={app.id}
              tryFavicon={displayApp.is_web === true}
              size={64}
              radius={16}
            />
            {!readOnly && (
              <button
                type="button"
                className="drawer-favicon-btn"
                aria-label="Refresh favicon"
                title="Refresh favicon"
                disabled={refreshingFavicon}
                onClick={handleRefreshFavicon}
              >
                <Icon name="refresh" size={12} />
              </button>
            )}
          </div>

          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="drawer-header-title-row">
              <h2 id="inspector-drawer-title" className="drawer-title">
                {displayTitle}
              </h2>
              <span className="badge" style={{ textTransform: 'capitalize' }}>
                {displayApp.source}
              </span>
              <span className="status-pill">
                <span className={`status-dot status-dot-${displayApp.status}`} />
                <span style={{ textTransform: 'capitalize' }}>{displayApp.status}</span>
              </span>
            </div>
            <div className="drawer-subtitle mono-num">
              {displayApp.source === 'docker'
                ? displayApp.image || displayApp.container_name || 'Docker container'
                : displayApp.process_name || 'Service'}{' '}
              · :{displayApp.port || '—'} · {displayApp.bind}
            </div>
          </div>
        </div>

        <div className="drawer-header-actions">
          {displayApp.open_url && (
            <a
              href={displayApp.open_url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary btn-sm"
            >
              Open ↗
            </a>
          )}

          {shareUrl && (
            <button type="button" className="btn-secondary btn-sm" onClick={() => void handleCopyLink()}>
              Copy link
            </button>
          )}

          {canNativeShare && (
            <button type="button" className="btn-secondary btn-sm" onClick={() => void handleShare()}>
              Share
            </button>
          )}

          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => setActiveTab('logs')}
          >
            Logs
          </button>

          {!readOnly && (
            <>
              <button
                type="button"
                className={`btn-secondary btn-sm ${optimisticPinned ? 'badge-accent' : ''}`}
                aria-label={optimisticPinned ? 'Unpin app' : 'Pin app'}
                aria-pressed={optimisticPinned}
                onClick={handleTogglePin}
              >
                {optimisticPinned ? 'Unpin' : 'Pin'}
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={actionBusy !== null}
                onClick={() => handleLifecycle('start')}
              >
                {actionBusy === 'start' ? 'Starting…' : 'Start'}
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={actionBusy !== null}
                onClick={() => handleLifecycle('stop')}
              >
                {actionBusy === 'stop' ? 'Stopping…' : 'Stop'}
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={actionBusy !== null}
                onClick={() => handleLifecycle('restart')}
              >
                {actionBusy === 'restart' ? 'Restarting…' : 'Restart'}
              </button>
              {hasCustomUpdate && (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={actionBusy !== null}
                  onClick={() => handleLifecycle('update')}
                >
                  {actionBusy === 'update' ? 'Updating…' : 'Update'}
                </button>
              )}
            </>
          )}

          {mode === 'drawer' && (
            <button
              type="button"
              className="btn-icon btn-sm is-ghost"
              aria-label="Close inspector"
              onClick={onClose}
            >
              <Icon name="x" size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Stat strip */}
      <div className="drawer-stat-strip" aria-label="Service quick stats">
        <div className="drawer-stat-cell">
          <span className="drawer-stat-label">Status</span>
          <span className="drawer-stat-val" style={{ textTransform: 'capitalize' }}>
            {displayApp.status}
          </span>
        </div>
        <div className="drawer-stat-cell">
          <span className="drawer-stat-label">Port</span>
          <span className="drawer-stat-val mono-num">{displayApp.port ? `:${displayApp.port}` : '—'}</span>
        </div>
        <div className="drawer-stat-cell">
          <span className="drawer-stat-label">CPU</span>
          <span className="drawer-stat-val mono-num">
            {typeof displayApp.cpu_percent === 'number' ? `${displayApp.cpu_percent.toFixed(1)}%` : '—'}
          </span>
        </div>
        <div className="drawer-stat-cell">
          <span className="drawer-stat-label">Memory</span>
          <span className="drawer-stat-val mono-num">
            {typeof displayApp.ram_mb === 'number' ? `${Math.round(displayApp.ram_mb)} MB` : '—'}
          </span>
        </div>
        <div className="drawer-stat-cell">
          <span className="drawer-stat-label">Uptime</span>
          <span className="drawer-stat-val mono-num">{formatUptime(displayApp.uptime_sec)}</span>
        </div>
      </div>

        {/* Inline Safe Mode Unlock Popover */}
        {pendingSafeAction && (
          <div style={{ padding: '10px 22px 0' }}>
            <div className="safe-unlock-popover" role="alert" style={{ width: '100%', justifyContent: 'space-between' }}>
              <span>
                <Icon name="lock" size={13} /> Safe Mode blocks &quot;{pendingSafeAction.label}&quot;.
              </span>
              <span className="inspector-actions-row">
                <button
                  type="button"
                  className="btn-primary btn-xs"
                  onClick={handleConfirmUnlockAndRun}
                >
                  Unlock Safe Mode (5m) &amp; Proceed
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-xs"
                  onClick={() => setPendingSafeAction(null)}
                >
                  Cancel
                </button>
              </span>
            </div>
          </div>
        )}

        {/* 5 Tabs */}
        <div className="tabs drawer-tabs" role="tablist" aria-label="Service inspector sections">
          {TAB_ITEMS.map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`inspector-tab-${tab.id}`}
                aria-selected={isSelected}
                aria-controls={`inspector-panel-${tab.id}`}
                className={`tab-btn ${isSelected ? 'is-active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div
          id={`inspector-panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`inspector-tab-${activeTab}`}
          className="drawer-body"
        >
          <Suspense
            fallback={
              <div className="inspector-section" aria-busy="true">
                <div className="skeleton skeleton-line" />
                <div className="skeleton skeleton-card" />
              </div>
            }
          >
            {activeTab === 'overview' && (
              <OverviewTab
                app={displayApp}
                detail={detail}
                categories={categories}
                readOnly={readOnly}
                onRefreshApps={onRefreshApps}
                onRefreshDetail={refreshDetail}
                onRunSafeAction={runSafeAction}
                onAdoptApp={onAdoptApp}
              />
            )}
            {activeTab === 'logs' && (
              <LogsTerminalTab
                app={displayApp}
                safeMode={safeMode}
                readOnly={readOnly}
              />
            )}
            {activeTab === 'network' && (
              <NetworkPortsTab
                app={displayApp}
                detail={detail}
                readOnly={readOnly}
                onRefreshApps={onRefreshApps}
                onRefreshDetail={refreshDetail}
                onRunSafeAction={runSafeAction}
                onClose={onClose}
              />
            )}
            {activeTab === 'settings' && (
              <SettingsTab
                app={displayApp}
                detail={detail}
                categories={categories}
                readOnly={readOnly}
                onRefreshApps={onRefreshApps}
                onRefreshDetail={refreshDetail}
                onRunSafeAction={runSafeAction}
                onClose={onClose}
              />
            )}
            {activeTab === 'history' && (
              <HistoryTab app={displayApp} detail={detail} />
            )}
          </Suspense>
        </div>
      </div>
  );

  if (mode === 'drawer') {
    return (
      <div
        className="drawer-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {innerContent}
      </div>
    );
  }

  return innerContent;
};

export default AppDetailDrawer;
