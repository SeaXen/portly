import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { EmptyState } from './EmptyState';
import { Icon } from './Icon';
import '../styles/views.css';

interface HistoryViewProps {
  events?: any[];
  onRefreshEvents?: () => void;
}

function getBadgeClass(type: string): string {
  if (type.includes('start') || type.includes('open')) return 'badge badge-success';
  if (type.includes('stop') || type.includes('close') || type.includes('conflict')) return 'badge badge-danger';
  if (type.includes('change') || type.includes('rollback')) return 'badge badge-accent';
  return 'badge badge-warning';
}

function getBadgeVar(type: string): string {
  if (type.includes('start') || type.includes('open')) return 'var(--success)';
  if (type.includes('stop') || type.includes('close') || type.includes('conflict')) return 'var(--danger)';
  if (type.includes('change') || type.includes('rollback')) return 'var(--accent)';
  return 'var(--warning)';
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  events: propEvents,
  onRefreshEvents,
}) => {
  const [localEvents, setLocalEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(propEvents === undefined);
  const [refreshing, setRefreshing] = useState(false);

  const loadEvents = useCallback(async () => {
    setRefreshing(true);
    try {
      if (onRefreshEvents) {
        onRefreshEvents();
      } else {
        const data = await api.getEvents();
        setLocalEvents(data);
      }
    } catch {
      // Ignore fetch errors
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [onRefreshEvents]);

  useEffect(() => {
    if (propEvents === undefined) {
      void loadEvents();
    } else {
      setLoading(false);
    }
  }, [propEvents, loadEvents]);

  const events = propEvents ?? localEvents;

  return (
    <div className="activity-view">
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="drawer-title">Change Log &amp; System Events</h2>
            <p className="drawer-subtitle">
              Live record of newly opened ports, closed sockets, container state changes, and management actions.
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={loadEvents}
            disabled={refreshing}
          >
            <Icon name="refresh" size={13} />
            {refreshing ? 'Refreshing…' : 'Refresh Log'}
          </button>
        </div>

        <div className="panel-body">
          {loading ? (
            <div className="empty-state">
              <div className="empty-state-desc">Loading event log…</div>
            </div>
          ) : events.length === 0 ? (
            <EmptyState
              variant="empty"
              title="No system events recorded yet"
              message="Events trigger automatically as ports open, close, or containers change status."
            />
          ) : (
            <div className="activity-feed">
              {events.map((evt: any) => {
                const dateStr = new Intl.DateTimeFormat(undefined, {
                  dateStyle: 'short',
                  timeStyle: 'medium',
                }).format(new Date(evt.ts * 1000));
                const badgeVar = getBadgeVar(evt.type || '');

                return (
                  <div key={evt.id} className="activity-item">
                    <span className="activity-item-time mono-num">{dateStr}</span>
                    <span
                      className={`${getBadgeClass(evt.type || '')} badge-mono`}
                      style={{
                        background: `color-mix(in srgb, ${badgeVar} 14%, transparent)`,
                        borderColor: `color-mix(in srgb, ${badgeVar} 30%, transparent)`,
                      }}
                    >
                      {(evt.type || 'event').replace(/_/g, ' ')}
                    </span>
                    <span className="activity-item-msg">{evt.message}</span>
                    <span className="drawer-subtitle">{evt.actor || 'system'}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
