import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import type { AppItem } from '../../types';
import { AppDetailData } from './inspectorUtils';

export interface HistoryTabProps {
  app: AppItem;
  detail: AppDetailData | null;
}

export const HistoryTab: React.FC<HistoryTabProps> = ({ app, detail }) => {
  const [auditEvents, setAuditEvents] = useState<any[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoadingEvents(true);
    api
      .getAuditLogs(100)
      .then((items) => {
        if (!cancelled) {
          setAuditEvents(Array.isArray(items) ? items : []);
        }
      })
      .catch(() => {
        if (!cancelled) setAuditEvents([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingEvents(false);
      });

    return () => {
      cancelled = true;
    };
  }, [app.id]);

  const healthHistory = useMemo(
    () => [...(detail?.health_history || [])].reverse(),
    [detail?.health_history],
  );

  const scopedEvents = useMemo(() => {
    const shortId = app.id.replace(/^custom:/, '').toLowerCase();
    const fullId = app.id.toLowerCase();
    const appName = (app.name || '').toLowerCase();

    return auditEvents.filter((ev) => {
      const haystack = `${ev.target || ''} ${ev.message || ''} ${ev.type || ''}`.toLowerCase();
      return (
        haystack.includes(fullId) ||
        (shortId && haystack.includes(shortId)) ||
        (appName && haystack.includes(appName))
      );
    });
  }, [auditEvents, app.id, app.name]);

  return (
    <>
      <div className="inspector-section">
        <div className="inspector-section-header">
          <h3 className="inspector-section-title">Health Check History</h3>
          <span className="badge badge-mono">{healthHistory.length} checks</span>
        </div>

        {healthHistory.length === 0 ? (
          <div className="inspector-section-desc">
            No health check records stored for this service yet.
          </div>
        ) : (
          <div className="inspector-table-wrap">
            <table className="inspector-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Status</th>
                  <th>HTTP</th>
                  <th>Latency</th>
                  <th>Error</th>
                </tr>
              </thead>
              <tbody>
                {healthHistory.map((h, idx) => {
                  const statusText = h.status || (h.ok ? 'up' : 'down');
                  const badgeClass =
                    statusText === 'up'
                      ? 'badge-success'
                      : statusText === 'degraded'
                      ? 'badge-warning'
                      : 'badge-danger';
                  return (
                    <tr key={`${h.ts}-${idx}`}>
                      <td className="mono-num">
                        {new Date(h.ts * 1000).toLocaleTimeString()}
                      </td>
                      <td>
                        <span className={`badge ${badgeClass}`}>{statusText}</span>
                      </td>
                      <td className="mono-num">
                        {h.http_code != null ? h.http_code : '—'}
                      </td>
                      <td className="mono-num">
                        {h.latency_ms != null ? `${Math.round(h.latency_ms)} ms` : '—'}
                      </td>
                      <td style={{ color: h.error ? 'var(--danger)' : 'var(--muted)' }}>
                        {h.error || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="inspector-section">
        <div className="inspector-section-header">
          <h3 className="inspector-section-title">Service Audit Events</h3>
          <span className="badge badge-mono">{scopedEvents.length}</span>
        </div>

        {loadingEvents ? (
          <div className="inspector-section-desc">Loading audit history…</div>
        ) : scopedEvents.length === 0 ? (
          <div className="inspector-section-desc">
            No audit events recorded for {app.name}.
          </div>
        ) : (
          <div className="inspector-table-wrap">
            <table className="inspector-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Event</th>
                  <th>Actor</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {scopedEvents.map((ev, idx) => (
                  <tr key={ev.id ?? idx}>
                    <td className="mono-num">
                      {ev.ts ? new Date(ev.ts * 1000).toLocaleString() : '—'}
                    </td>
                    <td>
                      <span className="badge badge-mono">{ev.type || ev.action || 'event'}</span>
                    </td>
                    <td className="mono-num">{ev.actor || ev.user || 'system'}</td>
                    <td>{ev.message || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
};

export default HistoryTab;
