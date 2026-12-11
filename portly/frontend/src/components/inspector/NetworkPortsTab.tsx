import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import type { AppItem, ProxyConfigResponse, TlsCertInfo } from '../../types';
import { ConfirmDialog } from '../ConfirmDialog';
import { Icon } from '../Icon';
import { useToast } from '../Toast';
import { AppDetailData, copyToClipboard, SafeActionRunner } from './inspectorUtils';

export interface NetworkPortsTabProps {
  app: AppItem;
  detail: AppDetailData | null;
  readOnly: boolean;
  onRefreshApps: () => void;
  onRefreshDetail: () => Promise<void>;
  onRunSafeAction: SafeActionRunner;
  onClose: () => void;
}

const normalizeBind = (bind?: string): string => {
  if (!bind || bind === 'localhost') return bind === 'localhost' ? '127.0.0.1' : '0.0.0.0';
  return bind;
};

export const NetworkPortsTab: React.FC<NetworkPortsTabProps> = ({
  app,
  detail,
  readOnly,
  onRefreshApps,
  onRefreshDetail,
  onRunSafeAction,
  onClose,
}) => {
  const { success, error, warning } = useToast();

  // Single port & bind editor
  const [targetPort, setTargetPort] = useState<number>(app.port || 3000);
  const [targetBind, setTargetBind] = useState<string>(() => normalizeBind(app.bind));
  const [portAvail, setPortAvail] = useState<{ free: boolean; used_by: string } | null>(null);
  const [portChecking, setPortChecking] = useState(false);
  const [portChanging, setPortChanging] = useState(false);
  const portCheckSeqRef = useRef(0);

  // Multi-port state
  const [multiPorts, setMultiPorts] = useState<
    Array<{ container_port: string; host_port: number; bind: string }>
  >([]);
  const [multiPortsChanging, setMultiPortsChanging] = useState(false);
  const [showRollbackConfirm, setShowRollbackConfirm] = useState(false);

  // TLS inspector state
  const [tlsData, setTlsData] = useState<TlsCertInfo | null>(null);
  const [loadingTls, setLoadingTls] = useState(false);

  // Reverse Proxy generator state
  const [proxyDomain, setProxyDomain] = useState(
    `${app.name.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}.local`,
  );
  const proxyDomainRef = useRef(proxyDomain);
  proxyDomainRef.current = proxyDomain;
  const [proxyFormat, setProxyFormat] = useState<
    'caddy' | 'nginx' | 'traefik_yaml' | 'traefik_labels' | 'cloudflared'
  >('caddy');
  const [proxyData, setProxyData] = useState<ProxyConfigResponse | null>(null);
  const [loadingProxy, setLoadingProxy] = useState(false);

  // Unified Public / Tunnel URL state (url_override)
  const [tunnelUrl, setTunnelUrl] = useState(app.url_override || '');
  const [savingTunnel, setSavingTunnel] = useState(false);

  // Sync state when app changes
  useEffect(() => {
    setTargetPort(app.port || 3000);
    setTargetBind(normalizeBind(app.bind));
    setTunnelUrl(app.url_override || '');
    setProxyDomain(`${app.name.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}.local`);
  }, [app.id, app.port, app.bind, app.url_override, app.name]);

  // Populate multiPorts from docker_inspect or single port
  useEffect(() => {
    const inspectPorts = detail?.docker_inspect?.ports;
    if (inspectPorts && typeof inspectPorts === 'object') {
      const list: Array<{ container_port: string; host_port: number; bind: string }> = [];
      Object.entries(inspectPorts).forEach(([cp, maps]: [string, any]) => {
        const hp = maps && maps.length > 0 ? parseInt(maps[0].HostPort, 10) || 0 : 0;
        const b = normalizeBind(maps && maps.length > 0 ? maps[0].HostIp : undefined);
        list.push({ container_port: cp, host_port: hp, bind: b });
      });
      if (list.length > 0) {
        setMultiPorts(list);
        return;
      }
    }
    if (app.port) {
      setMultiPorts([
        {
          container_port: `${app.port}/${app.proto || 'tcp'}`,
          host_port: app.port,
          bind: normalizeBind(app.bind),
        },
      ]);
    } else {
      setMultiPorts([]);
    }
  }, [detail, app.port, app.proto, app.bind]);

  // 250ms debounced port check with monotonic request sequence guard
  useEffect(() => {
    if (!targetPort || targetPort <= 0) {
      setPortAvail(null);
      setPortChecking(false);
      return;
    }
    const seq = ++portCheckSeqRef.current;
    setPortChecking(true);
    const timer = setTimeout(async () => {
      try {
        const res = await api.checkPort(targetPort, targetBind);
        if (seq === portCheckSeqRef.current) {
          setPortAvail(res);
        }
      } catch {
        if (seq === portCheckSeqRef.current) {
          setPortAvail({ free: false, used_by: 'Error checking port' });
        }
      } finally {
        if (seq === portCheckSeqRef.current) {
          setPortChecking(false);
        }
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [targetPort, targetBind]);

  const loadProxyConfig = useCallback(
    async (domain?: string) => {
      if (!app.port) return;
      setLoadingProxy(true);
      try {
        const data = await api.getProxyConfig(
          app.id,
          undefined,
          domain || proxyDomainRef.current,
        );
        setProxyData(data);
      } catch (e: any) {
        error(`Failed to generate proxy config: ${e.message}`);
      } finally {
        setLoadingProxy(false);
      }
    },
    [app.id, app.port, error],
  );

  const loadTlsInfo = useCallback(async () => {
    if (!app.port) return;
    setLoadingTls(true);
    try {
      const data = await api.getAppTls(app.id);
      setTlsData(data);
    } catch (e: any) {
      error(`TLS check failed: ${e.message}`);
    } finally {
      setLoadingTls(false);
    }
  }, [app.id, app.port, error]);

  useEffect(() => {
    void loadProxyConfig();
    void loadTlsInfo();
  }, [loadProxyConfig, loadTlsInfo]);

  const handleSuggestPort = async () => {
    try {
      const res = await api.suggestPorts((app.port || 3000) + 1, 1, targetBind);
      if (res.suggested.length > 0) {
        setTargetPort(res.suggested[0]);
      }
    } catch {
      // ignore suggestion failure
    }
  };

  const normalizedAppBind = normalizeBind(app.bind);
  const isBindOnlyEdit = targetPort === app.port && targetBind !== normalizedAppBind;
  const canApplySinglePort =
    !readOnly &&
    !portChecking &&
    !portChanging &&
    app.source !== 'host' &&
    targetPort > 0 &&
    (portAvail?.free === true || isBindOnlyEdit);

  const handleApplyPortChange = () => {
    onRunSafeAction(`Change port for ${app.name} to ${targetBind}:${targetPort}`, async () => {
      setPortChanging(true);
      try {
        await api.applyPortChange(app.id, targetPort, targetBind);
        success(`Port updated! ${app.name} running on ${targetBind}:${targetPort}`);
        onRefreshApps();
        onClose();
      } catch (e: any) {
        error(`Port change failed: ${e.message}`);
      } finally {
        setPortChanging(false);
      }
    });
  };

  const handleRollback = () => {
    onRunSafeAction(`Rollback port snapshot for ${app.name}`, () => {
      setShowRollbackConfirm(true);
    });
  };

  const confirmRollback = async () => {
    setShowRollbackConfirm(false);
    try {
      await api.rollbackPortChange(app.id);
      success('Port mapping rolled back successfully.');
      onRefreshApps();
      onClose();
    } catch (e: any) {
      error(`Rollback failed: ${e.message}`);
    }
  };

  const handleApplyMultiPorts = () => {
    onRunSafeAction(`Apply multi-port mappings for ${app.name}`, async () => {
      setMultiPortsChanging(true);
      try {
        await api.applyMultiPortChange(
          app.id,
          multiPorts.map((p) => ({
            container_port: p.container_port,
            host_port: p.host_port,
            bind: p.bind || '0.0.0.0',
          })),
        );
        success('All port mappings applied successfully.');
        onRefreshApps();
        onClose();
      } catch (e: any) {
        error(`Multi-port change failed: ${e.message}`);
      } finally {
        setMultiPortsChanging(false);
      }
    });
  };

  const handleSaveTunnelUrl = async () => {
    if (readOnly) {
      warning('Viewer access is read-only.');
      return;
    }
    setSavingTunnel(true);
    try {
      await api.patchApp(app.id, { url_override: tunnelUrl.trim() });
      success('Public / Tunnel URL updated.');
      onRefreshApps();
      await onRefreshDetail();
    } catch (e: any) {
      error(`Failed to save URL: ${e.message}`);
    } finally {
      setSavingTunnel(false);
    }
  };

  const handleCopy = async (text: string, label: string) => {
    const ok = await copyToClipboard(text);
    if (ok) success(`Copied ${label} to clipboard.`);
    else error(`Could not copy ${label}.`);
  };

  return (
    <>
      {/* Port & Bind Editor */}
      <div className="inspector-section">
        <div>
          <h3 className="inspector-section-title">Port & Bind Editor</h3>
          <p className="inspector-section-desc">
            Change host port or bind address (`127.0.0.1` vs `0.0.0.0`). Docker containers are safely recreated with automatic snapshot rollback.
          </p>
        </div>

        <div className="form-grid-2">
          <div className="field-group">
            <label htmlFor="edit-host-port" className="field-label">
              New Host Port
            </label>
            <input
              id="edit-host-port"
              name="targetPort"
              type="number"
              className="input mono-num"
              disabled={readOnly}
              value={targetPort}
              onChange={(e) => setTargetPort(parseInt(e.target.value, 10) || 0)}
            />
          </div>

          <div className="field-group">
            <label htmlFor="edit-bind-addr" className="field-label">
              Bind Address
            </label>
            <select
              id="edit-bind-addr"
              name="targetBind"
              className="select mono-num"
              disabled={readOnly}
              value={targetBind}
              onChange={(e) => setTargetBind(e.target.value)}
            >
              <option value="0.0.0.0">0.0.0.0 (All interfaces / LAN)</option>
              <option value="127.0.0.1">127.0.0.1 (This machine only)</option>
            </select>
          </div>
        </div>

        {portChecking ? (
          <div aria-live="polite" className="inspector-banner">
            <span>Checking port availability…</span>
          </div>
        ) : portAvail ? (
          <div
            aria-live="polite"
            className={`inspector-banner ${
              portAvail.free || isBindOnlyEdit ? 'is-success' : 'is-danger'
            }`}
          >
            <span>
              <Icon
                name={portAvail.free || isBindOnlyEdit ? 'check' : 'x'}
                size={13}
              />{' '}
              {isBindOnlyEdit
                ? `Bind-only change on :${targetPort} (${normalizedAppBind} → ${targetBind}).`
                : portAvail.free
                ? `Port ${targetPort} is available to bind.`
                : `Port ${targetPort} conflict: ${portAvail.used_by}`}
            </span>
          </div>
        ) : null}

        {app.source === 'host' && (
          <div className="inspector-banner is-warning" role="note">
            Unmanaged host processes cannot be port-remapped directly. Adopt this service as a Custom App to manage its port configuration.
          </div>
        )}

        {!readOnly && (
          <div className="inspector-actions-row">
            <button type="button" className="btn-secondary btn-sm" onClick={handleSuggestPort}>
              Suggest free port
            </button>
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={!canApplySinglePort}
              onClick={handleApplyPortChange}
            >
              {portChanging
                ? 'Recreating…'
                : app.source === 'custom'
                ? 'Save and restart'
                : 'Apply and recreate'}
            </button>
            {app.source === 'docker' && (
              <button
                type="button"
                className="btn-danger btn-sm"
                style={{ marginLeft: 'auto' }}
                onClick={handleRollback}
              >
                Rollback Snapshot
              </button>
            )}
          </div>
        )}

        {app.source === 'docker' && multiPorts.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
            <div className="inspector-section-header">
              <span className="field-label">All Container Ports ({multiPorts.length})</span>
              <span className="field-hint">Remap multiple ports in one recreate</span>
            </div>

            {multiPorts.map((mp, idx) => (
              <div key={mp.container_port} className="multiport-row">
                <div>
                  <span className="field-hint">Container</span>
                  <div className="mono-num" style={{ color: 'var(--success)' }}>
                    {mp.container_port}
                  </div>
                </div>
                <div className="field-group">
                  <label htmlFor={`edit-multi-host-port-${idx}`} className="field-hint">
                    Host Port
                  </label>
                  <input
                    id={`edit-multi-host-port-${idx}`}
                    type="number"
                    className="input input-sm mono-num"
                    disabled={readOnly}
                    value={mp.host_port}
                    onChange={(e) => {
                      const nextHp = parseInt(e.target.value, 10) || 0;
                      setMultiPorts((prev) =>
                        prev.map((p, i) => (i === idx ? { ...p, host_port: nextHp } : p)),
                      );
                    }}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor={`edit-multi-bind-ip-${idx}`} className="field-hint">
                    Bind
                  </label>
                  <select
                    id={`edit-multi-bind-ip-${idx}`}
                    className="select select-sm mono-num"
                    disabled={readOnly}
                    value={mp.bind}
                    onChange={(e) => {
                      const nextB = e.target.value;
                      setMultiPorts((prev) =>
                        prev.map((p, i) => (i === idx ? { ...p, bind: nextB } : p)),
                      );
                    }}
                  >
                    <option value="0.0.0.0">0.0.0.0</option>
                    <option value="127.0.0.1">127.0.0.1</option>
                  </select>
                </div>
              </div>
            ))}

            {!readOnly && (
              <div>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  disabled={multiPortsChanging}
                  onClick={handleApplyMultiPorts}
                >
                  {multiPortsChanging ? 'Recreating Container…' : 'Apply Multi-Port Changes'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Unified Public / Tunnel URL Editor */}
      <div className="inspector-section">
        <div>
          <h3 className="inspector-section-title">Public / Tunnel URL</h3>
          <p className="inspector-section-desc">
            Single source of truth for external access links (Cloudflare Tunnel, Tailscale Funnel, or reverse-proxied domain).
          </p>
        </div>

        <div className="field-group">
          <label htmlFor="tunnel-url-input" className="field-label">
            Public / Tunnel URL
          </label>
          <div className="inspector-actions-row">
            <input
              id="tunnel-url-input"
              type="url"
              className="input"
              style={{ flex: 1 }}
              disabled={readOnly}
              placeholder="https://service.example.com"
              value={tunnelUrl}
              onChange={(e) => setTunnelUrl(e.target.value)}
            />
            {!readOnly && (
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={savingTunnel}
                onClick={handleSaveTunnelUrl}
              >
                {savingTunnel ? 'Saving…' : 'Save URL'}
              </button>
            )}
            {tunnelUrl && (
              <a
                href={tunnelUrl.startsWith('http') ? tunnelUrl : `https://${tunnelUrl}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary btn-sm"
              >
                Open ↗
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Live TLS Certificate Inspector */}
      <div className="inspector-section">
        <div className="inspector-section-header">
          <h3 className="inspector-section-title">TLS / SSL Certificate</h3>
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={loadingTls || !app.port}
            onClick={loadTlsInfo}
          >
            {loadingTls ? 'Checking…' : 'Re-check Certificate'}
          </button>
        </div>

        {loadingTls ? (
          <div className="inspector-section-desc">Probing TLS handshake on :{app.port}…</div>
        ) : tlsData?.is_tls ? (
          <>
            <div className="inspector-metrics-grid">
              <div className="inspector-sparkline-card">
                <span className="inspector-kv-key">Status</span>
                <span
                  className="inspector-stat-value"
                  style={{ color: tlsData.expired ? 'var(--danger)' : 'var(--success)' }}
                >
                  {tlsData.expired ? 'EXPIRED' : 'VALID'}
                </span>
              </div>
              <div className="inspector-sparkline-card">
                <span className="inspector-kv-key">Days Remaining</span>
                <span
                  className="inspector-stat-value"
                  style={{
                    color:
                      tlsData.days_remaining == null
                        ? 'var(--muted)'
                        : tlsData.days_remaining < 14
                        ? 'var(--danger)'
                        : tlsData.days_remaining < 30
                        ? 'var(--warning)'
                        : 'var(--success)',
                  }}
                >
                  {tlsData.days_remaining != null ? `${tlsData.days_remaining}d` : 'N/A'}
                </span>
              </div>
            </div>

            <div className="inspector-kv-list">
              <div className="inspector-kv-row">
                <span className="inspector-kv-key">Issuer</span>
                <span className="inspector-kv-val">{tlsData.issuer || 'Unknown'}</span>
              </div>
              <div className="inspector-kv-row">
                <span className="inspector-kv-key">Subject</span>
                <span className="inspector-kv-val">{tlsData.subject || 'Unknown'}</span>
              </div>
              <div className="inspector-kv-row">
                <span className="inspector-kv-key">Valid Until</span>
                <span className="inspector-kv-val">{tlsData.valid_until || 'N/A'}</span>
              </div>
            </div>

            {tlsData.self_signed && (
              <div className="inspector-banner is-warning">
                <span>
                  <Icon name="warning" size={13} /> Self-signed certificate
                </span>
              </div>
            )}

            {tlsData.san && tlsData.san.length > 0 && (
              <div className="inspector-actions-row">
                {tlsData.san.map((s) => (
                  <span key={s} className="badge badge-accent badge-mono">
                    {s}
                  </span>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="inspector-section-desc">
            Port {app.port || '—'} is not responding over TLS/HTTPS. Use the Reverse Proxy generator below to terminate TLS with Caddy, Nginx, Traefik, or Cloudflared.
          </div>
        )}
      </div>

      {/* Reverse Proxy Generator */}
      <div className="inspector-section">
        <div className="inspector-section-header">
          <h3 className="inspector-section-title">Reverse Proxy Generator</h3>
          <div className="segmented" role="group" aria-label="Reverse proxy format">
            {(
              [
                ['caddy', 'Caddy'],
                ['nginx', 'Nginx'],
                ['traefik_yaml', 'Traefik'],
                ['traefik_labels', 'Labels'],
                ['cloudflared', 'Cloudflared'],
              ] as const
            ).map(([fmt, label]) => (
              <button
                key={fmt}
                type="button"
                className={`segmented-btn ${proxyFormat === fmt ? 'is-active' : ''}`}
                onClick={() => setProxyFormat(fmt)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="inspector-actions-row">
          <input
            type="text"
            name="proxyDomain"
            aria-label="Proxy domain"
            className="input"
            style={{ flex: 1 }}
            autoComplete="off"
            value={proxyDomain}
            onChange={(e) => setProxyDomain(e.target.value)}
            placeholder="app.example.com"
          />
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={loadingProxy || !app.port}
            onClick={() => loadProxyConfig(proxyDomain)}
          >
            {loadingProxy ? 'Generating…' : 'Regenerate'}
          </button>
        </div>

        {proxyData && (
          <div className="inspector-code-wrap">
            <pre className="inspector-code-block" tabIndex={0}>{proxyData.configs[proxyFormat]}</pre>
            <button
              type="button"
              className="btn-secondary btn-xs inspector-code-copy"
              onClick={() =>
                handleCopy(proxyData.configs[proxyFormat] || '', proxyFormat.toUpperCase())
              }
            >
              Copy Snippet
            </button>
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={showRollbackConfirm}
        title="Rollback Port Configuration?"
        message="Rollback this container's port mapping to its previous snapshot? The container will be recreated with its original port bindings."
        confirmLabel="Rollback Snapshot"
        isDanger={true}
        onConfirm={confirmRollback}
        onCancel={() => setShowRollbackConfirm(false)}
      />
    </>
  );
};

export default NetworkPortsTab;
