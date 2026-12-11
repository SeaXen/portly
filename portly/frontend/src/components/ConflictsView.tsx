import React, { useEffect, useState } from 'react';
import { api } from '../api';
import type { AppItem, ConflictItem, PortReservation } from '../types';
import type { InspectorTab } from './AppCard';
import { EmptyState } from './EmptyState';
import { Icon } from './Icon';
import { useToast } from './Toast';
import '../styles/views.css';

interface ConflictsViewProps {
  conflicts: ConflictItem[];
  apps: AppItem[];
  onOpenDetail: (app: AppItem, tab?: InspectorTab) => void;
  onSelectNav: (nav: string) => void;
  readOnly?: boolean;
}

export const ConflictsView: React.FC<ConflictsViewProps> = ({
  conflicts,
  apps,
  onOpenDetail,
  onSelectNav,
  readOnly = false,
}) => {
  const { success, error } = useToast();
  const [reservations, setReservations] = useState<PortReservation[]>([]);
  const [showAddRes, setShowAddRes] = useState(false);
  const [resPort, setResPort] = useState(8080);
  const [resProto, setResProto] = useState('tcp');
  const [resName, setResName] = useState('');
  const [resService, setResService] = useState('');
  const [resDesc, setResDesc] = useState('');
  const [submittingRes, setSubmittingRes] = useState(false);
  const [suggestions, setSuggestions] = useState<Record<number, number[]>>({});

  useEffect(() => {
    void loadReservations();
  }, []);

  useEffect(() => {
    if (conflicts.length === 0 || typeof api.suggestPorts !== 'function') return;
    let cancelled = false;
    const ports = Array.from(new Set(conflicts.map((c) => c.port)));
    ports.forEach((port) => {
      void Promise.resolve(api.suggestPorts(port))
        .then((res) => {
          if (cancelled || !res?.suggested) return;
          setSuggestions((prev) => ({ ...prev, [port]: res.suggested }));
        })
        .catch(() => {});
    });
    return () => {
      cancelled = true;
    };
  }, [conflicts]);

  const loadReservations = async () => {
    try {
      const data = await api.getPortReservations();
      setReservations(data.reservations || []);
    } catch {
      // Ignored if unauthenticated or error
    }
  };

  const handleCreateReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !resName.trim() || !resPort) return;
    setSubmittingRes(true);
    try {
      await api.createPortReservation({
        port: resPort,
        proto: resProto,
        name: resName.trim(),
        service: resService.trim() || undefined,
        description: resDesc.trim() || undefined,
      });
      success(`Port ${resPort}/${resProto} reserved for '${resName}'!`);
      setShowAddRes(false);
      setResName('');
      setResService('');
      setResDesc('');
      void loadReservations();
    } catch (err: any) {
      error(`Failed to reserve port: ${err.message}`);
    } finally {
      setSubmittingRes(false);
    }
  };

  const handleDeleteReservation = async (id: string, name: string) => {
    if (readOnly) return;
    try {
      await api.deletePortReservation(id);
      success(`Reservation for '${name}' deleted.`);
      void loadReservations();
    } catch (err: any) {
      error(`Failed to delete reservation: ${err.message}`);
    }
  };

  return (
    <div className="conflicts-layout">
      {/* Port Conflicts Section */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="drawer-title">Port Conflicts &amp; Collisions</h2>
            <p className="drawer-subtitle">
              Conflicts occur when two different processes or containers attempt to bind to the same host port.
            </p>
          </div>
        </div>

        <div className="panel-body">
          {conflicts.length === 0 ? (
            <EmptyState
              variant="empty"
              title="No port conflicts"
              message="Every active listener on your system has a unique, uncontested port assignment."
              actionLabel="View All Services"
              onAction={() => onSelectNav('services')}
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
              {conflicts.map((c, i) => {
                const collidingApps = apps.filter((a) => a.port === c.port);
                const freePorts = suggestions[c.port];
                const explanation =
                  collidingApps.length === 2
                    ? `Two apps use port ${c.port}`
                    : `${collidingApps.length || 2} apps use port ${c.port}`;

                return (
                  <div key={`${c.port}-${i}`} className="conflict-card">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: 'var(--space-2)',
                        marginBottom: 'var(--space-3)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                        <span className="status-dot status-dot-conflict" />
                        <span style={{ fontWeight: 700, color: 'var(--danger)' }}>
                          Port Conflict on :{c.port}
                        </span>
                        <span className="drawer-subtitle">· {explanation}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                        {freePorts && freePorts.length > 0 && (
                          <span className="badge badge-accent mono-num">
                            Suggested free port: :{freePorts[0]}
                          </span>
                        )}
                        <span className="drawer-subtitle">{collidingApps.length} competing services</span>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                        gap: 'var(--space-3)',
                      }}
                    >
                      {collidingApps.map((app) => (
                        <div key={app.id} className="conflict-app-card">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, color: 'var(--text)' }}>
                              {app.display_name || app.name}
                            </div>
                            <div className="drawer-subtitle">
                              {app.source === 'docker'
                                ? app.container_name || app.image
                                : app.process_name
                                  ? `${app.process_name}${app.pid ? ` (PID ${app.pid})` : ''}`
                                  : 'Host'}{' '}
                              · {app.bind}
                            </div>
                          </div>

                          {!readOnly && (
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              onClick={() => onOpenDetail(app, 'network')}
                            >
                              Fix Port
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Port Reservations & Intent Registry Section */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="drawer-title">Port Reservations &amp; Intent Registry</h2>
            <p className="drawer-subtitle">
              Reserve ports for planned databases or stacks. Portly alerts if unexpected listeners bind to them and warns during preflight checks.
            </p>
          </div>
          {!readOnly && (
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => setShowAddRes(!showAddRes)}
            >
              {showAddRes ? (
                <>
                  <Icon name="x" size={12} /> Close Form
                </>
              ) : (
                '+ New Reservation'
              )}
            </button>
          )}
        </div>

        <div className="panel-body">
          {showAddRes && !readOnly && (
            <form
              onSubmit={handleCreateReservation}
              className="preflight-panel"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-3)',
                marginBottom: 'var(--space-4)',
              }}
            >
              <div className="inspector-section-title">Create Port Reservation</div>
              <div className="form-grid-3">
                <div className="field-group">
                  <label htmlFor="res-port" className="field-label">
                    Port
                  </label>
                  <input
                    id="res-port"
                    type="number"
                    required
                    min={1}
                    max={65535}
                    value={resPort}
                    onChange={(e) => setResPort(parseInt(e.target.value, 10) || 0)}
                    className="input"
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="res-proto" className="field-label">
                    Protocol
                  </label>
                  <select
                    id="res-proto"
                    value={resProto}
                    onChange={(e) => setResProto(e.target.value)}
                    className="select"
                  >
                    <option value="tcp">TCP</option>
                    <option value="udp">UDP</option>
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="res-name" className="field-label">
                    Reservation Name
                  </label>
                  <input
                    id="res-name"
                    type="text"
                    name="reservation_name"
                    autoComplete="off"
                    required
                    placeholder="e.g. Staging PostgreSQL"
                    value={resName}
                    onChange={(e) => setResName(e.target.value)}
                    className="input"
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field-group">
                  <label htmlFor="res-service" className="field-label">
                    Target Service (optional)
                  </label>
                  <input
                    id="res-service"
                    type="text"
                    name="target_service"
                    autoComplete="off"
                    placeholder="e.g. postgres-staging"
                    value={resService}
                    onChange={(e) => setResService(e.target.value)}
                    className="input"
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="res-desc" className="field-label">
                    Notes / Description
                  </label>
                  <input
                    id="res-desc"
                    type="text"
                    name="reservation_description"
                    autoComplete="off"
                    placeholder="e.g. Reserved for Q4 analytics cluster"
                    value={resDesc}
                    onChange={(e) => setResDesc(e.target.value)}
                    className="input"
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)' }}>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => setShowAddRes(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn-primary btn-sm" disabled={submittingRes}>
                  {submittingRes ? 'Saving…' : 'Save Reservation'}
                </button>
              </div>
            </form>
          )}

          {reservations.length === 0 ? (
            <EmptyState
              variant="empty"
              title="No port reservations defined"
              message="Reserve ports for planned workloads to prevent collisions during preflight checks."
            />
          ) : (
            <div className="reservations-list">
              {reservations.map((r) => (
                <div key={r.id} className="reservation-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 'var(--space-2)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                      <span
                        className={`badge badge-mono ${r.is_colliding ? 'badge-danger' : 'badge-accent'}`}
                      >
                        :{r.port}/{r.proto}
                      </span>
                      <span style={{ fontWeight: 600, color: 'var(--text)' }}>{r.name}</span>
                    </div>
                    {!readOnly && (
                      <button
                        type="button"
                        className="btn-icon btn-xs is-ghost"
                        aria-label={`Delete reservation for port ${r.port}`}
                        title="Delete reservation"
                        onClick={() => handleDeleteReservation(r.id, r.name)}
                      >
                        <Icon name="x" size={13} />
                      </button>
                    )}
                  </div>

                  {r.is_colliding && (
                    <div className="inspector-banner is-danger">
                      <Icon name="warning" size={13} color="var(--danger)" />
                      <span>
                        In use by active app: <strong>{r.colliding_app || 'Active Listener'}</strong>
                      </span>
                    </div>
                  )}

                  {r.description && <div className="drawer-subtitle">{r.description}</div>}

                  <div
                    className="drawer-subtitle"
                    style={{ display: 'flex', justifyContent: 'space-between' }}
                  >
                    <span>Reserved by {r.created_by}</span>
                    <span>{r.service ? `Target: ${r.service}` : 'General Intent'}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
