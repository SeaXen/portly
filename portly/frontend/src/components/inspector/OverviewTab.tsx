import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import type { AppItem, Category, ComposeInfo } from '../../types';
import { ConfirmDialog } from '../ConfirmDialog';
import { Icon } from '../Icon';
import { useToast } from '../Toast';
import {
  AppDetailData,
  copyToClipboard,
  formatUptime,
  SafeActionRunner,
} from './inspectorUtils';

export interface OverviewTabProps {
  app: AppItem;
  detail: AppDetailData | null;
  categories: Category[];
  readOnly: boolean;
  onRefreshApps: () => void;
  onRefreshDetail: () => Promise<void>;
  onRunSafeAction: SafeActionRunner;
  onAdoptApp?: (app: AppItem) => void;
}

function buildSparklinePoints(samples: number[]): string {
  if (samples.length < 2) return '';
  const max = Math.max(...samples, 1);
  const min = Math.min(...samples, 0);
  const span = Math.max(max - min, 1);
  return samples
    .map((val, idx) => {
      const x = (idx / (samples.length - 1)) * 120;
      const y = 24 - ((val - min) / span) * 20;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  app,
  detail,
  categories,
  readOnly,
  onRefreshApps,
  onRefreshDetail,
  onRunSafeAction,
  onAdoptApp,
}) => {
  const { success, error, warning } = useToast();
  const [cpuSamples, setCpuSamples] = useState<number[]>(() =>
    app.cpu_percent != null ? [app.cpu_percent] : [],
  );
  const [ramSamples, setRamSamples] = useState<number[]>(() =>
    app.ram_mb != null ? [app.ram_mb] : [],
  );

  const [composeData, setComposeData] = useState<ComposeInfo | null>(null);
  const [loadingCompose, setLoadingCompose] = useState(false);
  const [executingStackAction, setExecutingStackAction] = useState<string | null>(null);
  const [showComposeDownConfirm, setShowComposeDownConfirm] = useState(false);

  const [updateInfo, setUpdateInfo] = useState<any>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);

  const [revealedEnv, setRevealedEnv] = useState<string[] | null>(null);
  const [showRevealEnvConfirm, setShowRevealEnvConfirm] = useState(false);
  const [revealingEnv, setRevealingEnv] = useState(false);
  const [adopting, setAdopting] = useState(false);

  const prevAppIdRef = useRef(app.id);

  // Reset telemetry buffers on app switch and append real observed samples
  useEffect(() => {
    if (prevAppIdRef.current !== app.id) {
      prevAppIdRef.current = app.id;
      setCpuSamples(app.cpu_percent != null ? [app.cpu_percent] : []);
      setRamSamples(app.ram_mb != null ? [app.ram_mb] : []);
      setRevealedEnv(null);
      setUpdateInfo(null);
      setComposeData(null);
      return;
    }

    if (app.cpu_percent != null) {
      setCpuSamples((prev) => {
        if (prev.length > 0 && prev[prev.length - 1] === app.cpu_percent) return prev;
        return [...prev.slice(-19), app.cpu_percent as number];
      });
    }
    if (app.ram_mb != null) {
      setRamSamples((prev) => {
        if (prev.length > 0 && prev[prev.length - 1] === app.ram_mb) return prev;
        return [...prev.slice(-19), app.ram_mb as number];
      });
    }
  }, [app.id, app.cpu_percent, app.ram_mb]);

  const loadComposeInfo = useCallback(async () => {
    if (app.source !== 'docker') return;
    setLoadingCompose(true);
    try {
      const data = await api.getAppCompose(app.id);
      setComposeData(data);
    } catch {
      // Non-compose containers degrade gracefully
    } finally {
      setLoadingCompose(false);
    }
  }, [app.id, app.source]);

  useEffect(() => {
    if (app.source === 'docker') {
      void loadComposeInfo();
    }
  }, [app.source, loadComposeInfo]);

  const statsStale = app.stats_age_sec == null || app.stats_age_sec > 15;
  const cpuPoints = buildSparklinePoints(cpuSamples);
  const ramPoints = buildSparklinePoints(ramSamples);

  const mergedApp = detail?.app ? { ...app, ...detail.app } : app;
  const healthStatus = detail?.health?.status || mergedApp.health || mergedApp.status || 'unknown';
  const healthLatency = detail?.health?.latency_ms ?? mergedApp.health_latency_ms;
  const healthCode = detail?.health?.code ?? mergedApp.health_code;
  const healthError = detail?.health?.error ?? mergedApp.health_error;
  const categoryName = categories.find((c) => c.id === mergedApp.category_id)?.name || mergedApp.category_id;

  const inspectData = detail?.docker_inspect || null;
  const detailEnvEntries =
    mergedApp.env && typeof mergedApp.env === 'object' && Object.keys(mergedApp.env).length > 0
      ? Object.entries(mergedApp.env).map(([k, v]) => `${k}=${String(v ?? '')}`)
      : null;
  const envEntries: string[] = revealedEnv || detailEnvEntries || inspectData?.env || [];

  const handleCopy = async (text: string, label: string) => {
    const ok = await copyToClipboard(text);
    if (ok) success(`Copied ${label} to clipboard.`);
    else error(`Could not copy ${label}.`);
  };

  const executeStackActionNow = async (action: 'restart' | 'stop' | 'start' | 'down') => {
    const project = composeData?.project || mergedApp.compose_project;
    if (!project) return;
    setExecutingStackAction(action);
    try {
      const res = await api.executeComposeAction(project, action);
      success(
        `Stack '${project}' ${action} executed (${res.affected_containers.length} containers).`,
      );
      onRefreshApps();
      await onRefreshDetail();
    } catch (e: any) {
      error(`Stack action failed: ${e.message}`);
    } finally {
      setExecutingStackAction(null);
    }
  };

  const handleStackAction = (action: 'restart' | 'stop' | 'start' | 'down') => {
    const project = composeData?.project || mergedApp.compose_project;
    if (!project) return;
    onRunSafeAction(`${action} stack '${project}'`, () => {
      if (action === 'down') {
        setShowComposeDownConfirm(true);
        return;
      }
      return executeStackActionNow(action);
    });
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await api.checkImageUpdate(app.id);
      setUpdateInfo(res);
    } catch (e: any) {
      error(`Update check failed: ${e.message}`);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleApplyUpdate = () => {
    onRunSafeAction(`Apply image update for ${app.name}`, async () => {
      setApplyingUpdate(true);
      try {
        await api.applyImageUpdate(app.id);
        success('Image updated successfully.');
        setUpdateInfo(null);
        onRefreshApps();
        await onRefreshDetail();
      } catch (e: any) {
        error(`Image update failed: ${e.message}`);
      } finally {
        setApplyingUpdate(false);
      }
    });
  };

  const handleRevealEnv = async () => {
    if (readOnly) {
      warning('Viewer access is read-only.');
      return;
    }
    setShowRevealEnvConfirm(false);
    setRevealingEnv(true);
    try {
      const res = await api.revealEnv(app.id);
      setRevealedEnv(Object.entries(res.env || {}).map(([k, v]) => `${k}=${v}`));
      success('Environment variables revealed.');
    } catch (e: any) {
      error(`Failed to reveal environment variables: ${e.message}`);
    } finally {
      setRevealingEnv(false);
    }
  };

  const handleAdopt = async () => {
    if (!onAdoptApp || readOnly) return;
    setAdopting(true);
    try {
      const fullDetail = detail?.app ? detail : await api.getAppDetail(app.id);
      onAdoptApp(fullDetail.app || app);
    } catch {
      onAdoptApp(app);
    } finally {
      setAdopting(false);
    }
  };

  const handleToggleHidden = async () => {
    if (readOnly) {
      warning('Viewer access is read-only.');
      return;
    }
    try {
      await api.patchApp(app.id, { hidden: !mergedApp.hidden });
      success(mergedApp.hidden ? `${app.name} unhidden.` : `${app.name} hidden from default view.`);
      onRefreshApps();
      await onRefreshDetail();
    } catch (e: any) {
      error(`Failed to update visibility: ${e.message}`);
    }
  };

  return (
    <>
      {/* Live Resource Readouts */}
      <div className="inspector-metrics-grid">
        <div className="inspector-sparkline-card">
          <div className="inspector-section-header">
            <span className="inspector-kv-key">CPU Load</span>
            <span className="inspector-stat-meta">
              {cpuSamples.length >= 2 ? `${cpuSamples.length} samples` : 'Live readout'}
              {statsStale ? ' · stale' : ''}
            </span>
          </div>
          <div className={`inspector-stat-value ${statsStale ? 'is-stale' : ''}`}>
            {app.cpu_percent == null ? '—' : `${app.cpu_percent}%`}
          </div>
          {cpuPoints ? (
            <svg
              className="inspector-sparkline-svg"
              viewBox="0 0 120 28"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <polyline
                points={cpuPoints}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : (
            <div className="system-bar-track" aria-hidden="true">
              <div
                className="system-bar-fill"
                style={{ width: `${Math.min(100, Math.max(0, app.cpu_percent ?? 0))}%` }}
              />
            </div>
          )}
        </div>

        <div className="inspector-sparkline-card">
          <div className="inspector-section-header">
            <span className="inspector-kv-key">Memory (RSS)</span>
            <span className="inspector-stat-meta">
              {ramSamples.length >= 2 ? `${ramSamples.length} samples` : 'Live readout'}
              {statsStale ? ' · stale' : ''}
            </span>
          </div>
          <div className={`inspector-stat-value ${statsStale ? 'is-stale' : ''}`}>
            {app.ram_mb == null ? '—' : `${app.ram_mb} MB`}
          </div>
          {ramPoints ? (
            <svg
              className="inspector-sparkline-svg"
              viewBox="0 0 120 28"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <polyline
                points={ramPoints}
                fill="none"
                stroke="var(--success)"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : (
            <div className="inspector-stat-meta">
              Uptime: <span className="mono-num">{formatUptime(app.uptime_sec)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Health & Status */}
      <div className="inspector-section">
        <div className="inspector-section-header">
          <span className="inspector-section-title">Health & Reachability</span>
          <span
            className={`badge ${
              healthStatus === 'up'
                ? 'badge-success'
                : healthStatus === 'degraded'
                ? 'badge-warning'
                : healthStatus === 'down'
                ? 'badge-danger'
                : 'badge-neutral'
            }`}
          >
            <span className={`status-dot status-dot-${healthStatus}`} />
            {String(healthStatus).toUpperCase()}
          </span>
        </div>

        <div className="inspector-kv-list">
          <div className="inspector-kv-row">
            <span className="inspector-kv-key">Endpoint</span>
            <span className="inspector-kv-val">{mergedApp.open_url || `${mergedApp.bind}:${mergedApp.port}`}</span>
          </div>
          <div className="inspector-kv-row">
            <span className="inspector-kv-key">Latency</span>
            <span className="inspector-kv-val">
              {healthLatency != null ? `${Math.round(healthLatency)} ms` : '—'}
            </span>
          </div>
          <div className="inspector-kv-row">
            <span className="inspector-kv-key">HTTP Code</span>
            <span className="inspector-kv-val">{healthCode ? String(healthCode) : '—'}</span>
          </div>
          {healthError && (
            <div className="inspector-kv-row">
              <span className="inspector-kv-key">Last Error</span>
              <span className="inspector-kv-val" style={{ color: 'var(--danger)' }}>
                {healthError}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Host Process Adopt CTA */}
      {app.source === 'host' && (
        <div className="inspector-section">
          <div className="inspector-section-header">
            <div>
              <div className="inspector-section-title">Unmanaged Host Process</div>
              <div className="inspector-section-desc">
                Adopt this listener into Portly to manage start/stop commands, health checks, and environment secrets.
              </div>
            </div>
            {!readOnly && onAdoptApp && (
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={adopting}
                onClick={handleAdopt}
              >
                {adopting ? 'Loading details…' : 'Adopt as Custom App'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compose Project Badge & Stack Controls */}
      {app.source === 'docker' && (composeData?.has_compose || mergedApp.compose_project) && (
        <div className="inspector-section">
          <div className="inspector-section-header">
            <div>
              <div className="inspector-section-title">Docker Compose Stack</div>
              <div className="inspector-section-desc">
                Project{' '}
                <span className="badge badge-accent badge-mono">
                  {composeData?.project || mergedApp.compose_project}
                </span>
                {(composeData?.service || mergedApp.compose_service) && (
                  <>
                    {' · '}Service{' '}
                    <span className="badge badge-mono">
                      {composeData?.service || mergedApp.compose_service}
                    </span>
                  </>
                )}
              </div>
            </div>
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={loadingCompose}
              onClick={loadComposeInfo}
            >
              {loadingCompose ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>

          {composeData?.config_file && (
            <div className="inspector-stat-meta mono-num">File: {composeData.config_file}</div>
          )}

          {!readOnly && (composeData?.project || mergedApp.compose_project) && (
            <div className="inspector-actions-row">
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={executingStackAction !== null}
                onClick={() => handleStackAction('start')}
              >
                {executingStackAction === 'start' ? 'Starting…' : 'Start Stack'}
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={executingStackAction !== null}
                onClick={() => handleStackAction('restart')}
              >
                {executingStackAction === 'restart' ? 'Restarting…' : 'Restart Stack'}
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={executingStackAction !== null}
                onClick={() => handleStackAction('stop')}
              >
                {executingStackAction === 'stop' ? 'Stopping…' : 'Stop Stack'}
              </button>
              <button
                type="button"
                className="btn-danger btn-sm"
                disabled={executingStackAction !== null}
                onClick={() => handleStackAction('down')}
              >
                {executingStackAction === 'down' ? 'Downing…' : 'Down Stack'}
              </button>
            </div>
          )}

          {composeData?.content && (
            <div className="inspector-code-wrap">
              <pre className="inspector-code-block" tabIndex={0}>{composeData.content}</pre>
              <button
                type="button"
                className="btn-secondary btn-xs inspector-code-copy"
                onClick={() => handleCopy(composeData.content || '', 'Compose YAML')}
              >
                Copy YAML
              </button>
            </div>
          )}
        </div>
      )}

      {/* Docker Image Update */}
      {app.source === 'docker' && (
        <div className="inspector-section">
          <div className="inspector-section-header">
            <span className="inspector-section-title">Container Image</span>
            <span
              className={`badge ${
                updateInfo?.has_update
                  ? 'badge-warning'
                  : updateInfo && updateInfo.known !== false
                  ? 'badge-success'
                  : 'badge-neutral'
              }`}
            >
              {!updateInfo
                ? 'Not checked'
                : updateInfo.known === false
                ? 'Unknown'
                : updateInfo.has_update
                ? 'Update Available'
                : 'Up to Date'}
            </span>
          </div>
          <div className="inspector-section-desc mono-num">{app.image || app.name}</div>
          <div className="inspector-actions-row">
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={checkingUpdate}
              onClick={handleCheckUpdate}
            >
              {checkingUpdate ? 'Checking…' : 'Check for Update'}
            </button>
            {updateInfo?.has_update && !readOnly && (
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={applyingUpdate}
                onClick={handleApplyUpdate}
              >
                {applyingUpdate ? 'Applying…' : 'Apply Update'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Service Metadata */}
      <div className="inspector-section">
        <div className="inspector-section-header">
          <span className="inspector-section-title">Service Details</span>
          {!readOnly && (
            <button type="button" className="btn-ghost btn-sm" onClick={handleToggleHidden}>
              {mergedApp.hidden ? 'Unhide Service' : 'Hide Service'}
            </button>
          )}
        </div>
        <div className="inspector-kv-list">
          <div className="inspector-kv-row">
            <span className="inspector-kv-key">Identifier</span>
            <span className="inspector-kv-val">{mergedApp.id}</span>
          </div>
          <div className="inspector-kv-row">
            <span className="inspector-kv-key">Category</span>
            <span className="inspector-kv-val">{categoryName}</span>
          </div>
          <div className="inspector-kv-row">
            <span className="inspector-kv-key">Bind / Port</span>
            <span className="inspector-kv-val">
              {mergedApp.bind}:{mergedApp.port || '—'} ({mergedApp.proto.toUpperCase()})
            </span>
          </div>
          {mergedApp.pid != null && (
            <div className="inspector-kv-row">
              <span className="inspector-kv-key">PID</span>
              <span className="inspector-kv-val">{mergedApp.pid}</span>
            </div>
          )}
          {mergedApp.cmdline && (
            <div className="inspector-kv-row">
              <span className="inspector-kv-key">Command</span>
              <span className="inspector-kv-val">{mergedApp.cmdline}</span>
            </div>
          )}
          {mergedApp.cwd && (
            <div className="inspector-kv-row">
              <span className="inspector-kv-key">Working Dir</span>
              <span className="inspector-kv-val">{mergedApp.cwd}</span>
            </div>
          )}
        </div>
      </div>

      {/* Volume Mounts */}
      {inspectData?.mounts && inspectData.mounts.length > 0 && (
        <div className="inspector-section">
          <span className="inspector-section-title">Volume Mounts</span>
          <div className="inspector-kv-list">
            {inspectData.mounts.map((m: any, idx: number) => (
              <div key={idx} className="inspector-kv-row">
                <span className="inspector-kv-key">{m.destination}</span>
                <span className="inspector-kv-val">
                  {m.source} ({m.type || 'bind'})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Environment Variables */}
      <div className="inspector-section">
        <div className="inspector-section-header">
          <span className="inspector-section-title">Environment Variables</span>
          {!revealedEnv && !readOnly && envEntries.length > 0 && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={revealingEnv}
              onClick={() => setShowRevealEnvConfirm(true)}
            >
              <Icon name="eye" size={13} />
              <span>{revealingEnv ? 'Revealing…' : 'Reveal Unmasked'}</span>
            </button>
          )}
        </div>
        {envEntries.length > 0 ? (
          <div className="inspector-env-list">
            {envEntries.map((entry, idx) => {
              const eqIdx = entry.indexOf('=');
              const k = eqIdx >= 0 ? entry.slice(0, eqIdx) : entry;
              const v = eqIdx >= 0 ? entry.slice(eqIdx + 1) : '';
              return (
                <div key={`${k}-${idx}`} className="inspector-env-row">
                  <span className="inspector-env-key">{k}</span>
                  <span className="inspector-env-val">{v}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="inspector-section-desc">
            No environment variables recorded for this service.
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={showComposeDownConfirm}
        title="Stop & Remove Compose Stack?"
        message={`Are you sure you want to run down on compose project '${composeData?.project || mergedApp.compose_project}'? All containers in this stack will be stopped and removed.`}
        confirmLabel="Run Compose Down"
        isDanger={true}
        onConfirm={() => {
          setShowComposeDownConfirm(false);
          void executeStackActionNow('down');
        }}
        onCancel={() => setShowComposeDownConfirm(false)}
      />

      <ConfirmDialog
        isOpen={showRevealEnvConfirm}
        title="Reveal Sensitive Environment Variables?"
        message="Displaying unmasked environment variable values may expose API keys, database credentials, or secret tokens. This action is recorded in the audit log."
        confirmLabel="Reveal Secrets"
        isDanger={true}
        onConfirm={handleRevealEnv}
        onCancel={() => setShowRevealEnvConfirm(false)}
      />
    </>
  );
};

export default OverviewTab;
