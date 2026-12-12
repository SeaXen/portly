import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useOptionalTelemetry } from '../state/TelemetryContext';
import type { DockerSystemDf, StatsData, SystemStats } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { useToast } from './Toast';

interface SystemDrawerProps {
  onClose: () => void;
  defaultSection?: string;
  readOnly?: boolean;
  telemetryStats?: StatsData | null;
}

const SPARKLINE_SERIES: Array<{ key: 'cpu' | 'memory' | 'disk' | 'network'; label: string; stroke: string }> = [
  { key: 'cpu', label: 'CPU', stroke: 'var(--accent)' },
  { key: 'memory', label: 'Memory', stroke: 'var(--success)' },
  { key: 'disk', label: 'Disk', stroke: 'var(--warning)' },
  { key: 'network', label: 'Network', stroke: 'var(--accent)' },
];

const SECTION_IDS: Record<string, string> = {
  cpu: 'sys-cpu',
  memory: 'sys-memory',
  disk: 'sys-disk',
  network: 'sys-network',
  containers: 'sys-containers',
  listening: 'sys-overview',
};

function buildTrendPoints(values: number[]): string {
  if (!values.length) return '0.0,20.0 60.0,20.0';
  if (values.length === 1) {
    const y = Math.max(2, Math.min(20, 20 - (values[0] / 100) * 18));
    return `0.0,${y.toFixed(1)} 60.0,${y.toFixed(1)}`;
  }
  const maxVal = Math.max(100, ...values);
  return values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * 60;
      const y = Math.max(2, Math.min(20, 20 - (v / maxVal) * 18));
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export const SystemDrawer: React.FC<SystemDrawerProps> = ({
  onClose,
  defaultSection,
  readOnly = false,
  telemetryStats: propTelemetryStats,
}) => {
  const { success, error } = useToast();
  const telemetry = useOptionalTelemetry();
  const telemetryStats = propTelemetryStats ?? telemetry?.stats ?? null;
  const containerRef = useFocusTrap<HTMLDivElement>(true, onClose);
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [dockerDf, setDockerDf] = useState<DockerSystemDf | null>(null);
  const [pruning, setPruning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showPruneConfirm, setShowPruneConfirm] = useState(false);
  const [historyHours, setHistoryHours] = useState<24 | 168 | 720>(24);
  const [historySamples, setHistorySamples] = useState<
    Array<{ ts: number; cpu_pct: number; mem_pct: number; disk_pct: number; net_down_bps: number; net_up_bps: number }>
  >([]);

  const fetchingRef = useRef(false);
  const didScrollRef = useRef(false);

  useEffect(() => {
    if (!defaultSection || didScrollRef.current || !stats) return;
    const id = SECTION_IDS[defaultSection];
    if (!id) return;
    didScrollRef.current = true;
    document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, [defaultSection, stats]);

  const loadStats = useCallback(async () => {
    try {
      const data = await api.getSystemStats();
      setStats(data);
    } catch {
      // Ignore transient errors
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDockerStats = useCallback(async () => {
    try {
      const df = await api.getDockerSystemDf();
      setDockerDf(df);
    } catch {
      // Ignore if docker unavailable
    }
  }, []);

  const loadHistory = useCallback(async (hours: number) => {
    if (typeof api.getStatsHistory !== 'function') return;
    try {
      const res = await api.getStatsHistory(hours);
      setHistorySamples(res.samples || []);
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    void loadHistory(historyHours);
  }, [historyHours, loadHistory]);

  const loadAll = useCallback(async () => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    try {
      await Promise.all([loadStats(), loadDockerStats()]);
    } finally {
      fetchingRef.current = false;
    }
  }, [loadStats, loadDockerStats]);

  useEffect(() => {
    void loadAll();
    const interval = setInterval(() => {
      void loadAll();
    }, 4000);
    return () => clearInterval(interval);
  }, [loadAll]);

  const confirmPrune = async () => {
    if (readOnly) return;
    setShowPruneConfirm(false);
    setPruning(true);
    try {
      const res = await api.pruneDockerSystem();
      success(`Docker system pruned! Reclaimed ${res.space_reclaimed_mb} MB.`);
      void loadDockerStats();
    } catch (e: any) {
      error(`Prune failed: ${e.message}`);
    } finally {
      setPruning(false);
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div
        ref={containerRef}
        className="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="system-drawer-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <div className="drawer-header-main">
            <h2 id="system-drawer-title" className="drawer-title">
              System Telemetry &amp; Hardware
            </h2>
            <div className="drawer-subtitle">
              {stats?.hostname || 'Localhost'} · {stats?.platform || 'Host'}
            </div>
          </div>
          <button
            type="button"
            className="btn-icon btn-sm"
            onClick={onClose}
            aria-label="Close"
          >
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="drawer-body">
          <div role="note" className="inspector-banner is-warning">
            <div>
              <strong>Limited host visibility (not running as root)</strong>
              <div className="drawer-subtitle" style={{ marginTop: 'var(--space-1)' }}>
                Without elevated privileges, Portly may not see all host processes, privileged ports (&lt;1024), or container details. Metrics may be unavailable or stale.
              </div>
            </div>
          </div>

          {loading && !stats ? (
            <div className="empty-state">
              <div className="empty-state-desc">Loading system telemetry…</div>
            </div>
          ) : stats ? (
            <>
              {stats.untrusted_proxy_detected && (
                <div role="note" className="inspector-banner is-warning">
                  <div>
                    <strong>Behind a proxy?</strong>
                    <div className="drawer-subtitle" style={{ marginTop: 'var(--space-1)' }}>
                      Proxy headers were seen but <code>PORTLY_TRUSTED_PROXIES</code> is not set. Client IPs (login lockout) and Secure cookies are unreliable. Set it to your proxy address.
                    </div>
                  </div>
                </div>
              )}

              <div id="sys-overview" className="system-drawer-grid">
                <div className="system-metric-card">
                  <div className="inspector-stat-meta">Host Uptime</div>
                  <div className="inspector-stat-value">{stats.uptime}</div>
                </div>
                <div className="system-metric-card">
                  <div className="inspector-stat-meta">Total Cores</div>
                  <div className="inspector-stat-value">
                    {stats.cpu_per_core?.length || 1} Cores
                  </div>
                </div>
              </div>

              {telemetryStats && (
                <div className="inspector-section" aria-label="Live telemetry sparklines">
                  <div className="inspector-section-title">Live 60-Point Telemetry</div>
                  <div className="system-drawer-grid">
                    {SPARKLINE_SERIES.map(({ key, label, stroke }) => {
                      const metric = telemetryStats[key];
                      const points = metric?.sparkline || '0.0,20.0 60.0,20.0';
                      return (
                        <div key={key} className="inspector-sparkline-card">
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'baseline',
                              marginBottom: 'var(--space-1)',
                            }}
                          >
                            <span className="inspector-stat-meta">{metric?.label || label}</span>
                            <span className="mono-num" style={{ fontWeight: 600, color: 'var(--text)' }}>
                              {metric?.value || '—'}
                            </span>
                          </div>
                          <svg
                            viewBox="0 0 60 22"
                            preserveAspectRatio="none"
                            className="inspector-sparkline-svg"
                            role="img"
                            aria-label={`${label} 60-point sparkline`}
                          >
                            <polyline
                              points={points}
                              fill="none"
                              stroke={stroke}
                              strokeWidth="1.6"
                              strokeLinejoin="round"
                              strokeLinecap="round"
                            />
                          </svg>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="inspector-section" aria-label="Historical telemetry trends">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-2)' }}>
                  <div className="inspector-section-title" style={{ marginBottom: 0 }}>Historical Trends</div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {([24, 168, 720] as const).map((h) => (
                      <button
                        key={h}
                        type="button"
                        className={`btn-xs ${historyHours === h ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => setHistoryHours(h)}
                      >
                        {h === 24 ? '24h' : h === 168 ? '7d' : '30d'}
                      </button>
                    ))}
                  </div>
                </div>
                {historySamples.length === 0 ? (
                  <div className="drawer-subtitle">
                    Long-term samples are recorded every 15 minutes and retained in SQLite.
                  </div>
                ) : (
                  <div className="system-drawer-grid">
                    {[
                      { label: 'CPU Avg', vals: historySamples.map((s) => s.cpu_pct), suffix: '%', stroke: 'var(--accent)' },
                      { label: 'RAM Avg', vals: historySamples.map((s) => s.mem_pct), suffix: '%', stroke: 'var(--success)' },
                      { label: 'Disk', vals: historySamples.map((s) => s.disk_pct), suffix: '%', stroke: 'var(--warning)' },
                    ].map((series) => {
                      const latest = series.vals[series.vals.length - 1] ?? 0;
                      return (
                        <div key={series.label} className="inspector-sparkline-card">
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 'var(--space-1)' }}>
                            <span className="inspector-stat-meta">{series.label}</span>
                            <span className="mono-num" style={{ fontWeight: 600, color: 'var(--text)' }}>
                              {latest.toFixed(1)}{series.suffix}
                            </span>
                          </div>
                          <svg
                            viewBox="0 0 60 22"
                            preserveAspectRatio="none"
                            className="inspector-sparkline-svg"
                            role="img"
                            aria-label={`${series.label} historical trend`}
                          >
                            <polyline
                              points={buildTrendPoints(series.vals)}
                              fill="none"
                              stroke={series.stroke}
                              strokeWidth="1.6"
                              strokeLinejoin="round"
                              strokeLinecap="round"
                            />
                          </svg>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div id="sys-cpu" className="inspector-section">
                <div className="inspector-section-title">CPU Load Per Core</div>
                <div className="system-drawer-grid">
                  {stats.cpu_per_core?.map((pct, idx) => (
                    <div key={idx} className="system-metric-card">
                      <div
                        className="drawer-subtitle"
                        style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-1)' }}
                      >
                        <span>Core {idx}</span>
                        <span className="mono-num" style={{ color: 'var(--text)' }}>
                          {pct}%
                        </span>
                      </div>
                      <div className="system-bar-track">
                        <div
                          className={`system-bar-fill${pct >= 90 ? ' is-danger' : pct >= 75 ? ' is-warn' : ''}`}
                          style={{ width: `${Math.min(100, Math.max(2, pct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div id="sys-memory" className="inspector-section">
                <div className="inspector-section-title">Memory &amp; Swap Allocation</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
                  <div>
                    <div
                      className="drawer-subtitle"
                      style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-1)' }}
                    >
                      <span style={{ color: 'var(--text)' }}>
                        Physical RAM: {stats.memory?.used_gb} GB of {stats.memory?.total_gb} GB
                      </span>
                      <span className="mono-num" style={{ color: 'var(--success)' }}>
                        {stats.memory?.percent}%
                      </span>
                    </div>
                    <div className="system-bar-track">
                      <div
                        className={`system-bar-fill${(stats.memory?.percent || 0) >= 90 ? ' is-danger' : (stats.memory?.percent || 0) >= 75 ? ' is-warn' : ''}`}
                        style={{ width: `${stats.memory?.percent || 0}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div
                      className="drawer-subtitle"
                      style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-1)' }}
                    >
                      <span style={{ color: 'var(--text)' }}>
                        Swap Space: {stats.swap?.used_gb} GB of {stats.swap?.total_gb} GB
                      </span>
                      <span className="mono-num" style={{ color: 'var(--warning)' }}>
                        {stats.swap?.percent}%
                      </span>
                    </div>
                    <div className="system-bar-track">
                      <div
                        className="system-bar-fill is-warn"
                        style={{ width: `${stats.swap?.percent || 0}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div id="sys-disk" className="inspector-section">
                <div className="inspector-section-title">Disk Storage &amp; Mounts</div>
                {stats.host_visible === false && (
                  <div role="note" className="drawer-subtitle" style={{ marginBottom: 'var(--space-2)' }}>
                    Container disk shown. Mount <code>/:/hostfs:ro</code> and set{' '}
                    <code>PORTLY_HOSTFS=/hostfs</code> for host numbers.
                  </div>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                  {stats.disks?.map((d, i) => (
                    <div key={i} className="system-metric-card">
                      <div
                        className="drawer-subtitle"
                        style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-1)' }}
                      >
                        <span style={{ fontWeight: 600, color: 'var(--text)' }}>
                          {d.mountpoint} ({d.device})
                        </span>
                        <span className="mono-num">
                          {d.used_gb} GB / {d.total_gb} GB ({d.percent}%)
                        </span>
                      </div>
                      <div className="system-bar-track">
                        <div
                          className={`system-bar-fill${d.percent > 90 ? ' is-danger' : d.percent > 75 ? ' is-warn' : ''}`}
                          style={{ width: `${d.percent}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {dockerDf?.available && (
                <div id="sys-containers" className="inspector-section">
                  <div className="inspector-section-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                      <span className="inspector-section-title">Docker Storage &amp; Hygiene</span>
                      <span className="badge badge-success">Engine</span>
                    </div>
                    {!readOnly && (
                      <button
                        type="button"
                        className="btn-danger btn-xs"
                        disabled={pruning}
                        onClick={() => setShowPruneConfirm(true)}
                      >
                        <Icon name="trash" size={12} />
                        <span>{pruning ? 'Pruning…' : 'Prune Unused Space'}</span>
                      </button>
                    )}
                  </div>

                  <div className="system-drawer-grid" style={{ marginBottom: 'var(--space-2)' }}>
                    <div className="system-metric-card">
                      <div className="inspector-stat-meta">Docker Images</div>
                      <div className="inspector-stat-value">{dockerDf.images_count}</div>
                    </div>
                    <div className="system-metric-card">
                      <div className="inspector-stat-meta">Volumes</div>
                      <div className="inspector-stat-value">{dockerDf.volumes_count}</div>
                    </div>
                  </div>

                  <div
                    className="system-metric-card drawer-subtitle"
                    style={{ display: 'flex', justifyContent: 'space-between' }}
                  >
                    <span>
                      Total Docker Disk:{' '}
                      <strong style={{ color: 'var(--text)' }}>
                        {dockerDf.total_size_mb > 1024
                          ? `${(dockerDf.total_size_mb / 1024).toFixed(1)} GB`
                          : `${dockerDf.total_size_mb} MB`}
                      </strong>
                    </span>
                    <span>
                      Reclaimable:{' '}
                      <strong style={{ color: 'var(--success)' }}>
                        {dockerDf.total_reclaimable_mb > 1024
                          ? `${(dockerDf.total_reclaimable_mb / 1024).toFixed(1)} GB`
                          : `${dockerDf.total_reclaimable_mb} MB`}
                      </strong>
                    </span>
                  </div>
                </div>
              )}

              <div id="sys-network" className="inspector-section">
                <div className="inspector-section-title">Network Interfaces</div>
                <div className="inspector-kv-list">
                  {stats.interfaces
                    ?.filter((iface) => iface.ip)
                    .map((iface, i) => (
                      <div key={i} className="inspector-kv-row">
                        <span className="inspector-kv-key">{iface.name}</span>
                        <span className="inspector-kv-val mono-num" style={{ color: 'var(--accent-text)' }}>
                          {iface.ip}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            </>
          ) : null}
        </div>

        <ConfirmDialog
          isOpen={showPruneConfirm}
          title="Prune Docker System?"
          message="Are you sure you want to prune dangling images, stopped containers, and unused volumes to reclaim host disk space? This operation cannot be undone."
          confirmLabel="Prune System"
          isDanger={true}
          onConfirm={confirmPrune}
          onCancel={() => setShowPruneConfirm(false)}
        />
      </div>
    </div>
  );
};
