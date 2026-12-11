import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { EmptyState } from './EmptyState';
import { Icon } from './Icon';
import '../styles/views.css';

interface HistoryViewProps {
  events?: any[];
  onRefreshEvents?: () => void;
}

type ActivityFilter = 'all' | 'opened' | 'closed' | 'actions';

const LAST_VISIT_KEY = 'portly.lastVisit';

function classifyEvent(type: string): 'opened' | 'closed' | 'actions' {
  const t = (type || '').toLowerCase();
  if (t.includes('open')) return 'opened';
  if (t.includes('close')) return 'closed';
  return 'actions';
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

function dayLabel(tsSec: number): string {
  const d = new Date(tsSec * 1000);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startToday - startTarget) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(d);
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  events: propEvents,
  onRefreshEvents,
}) => {
  const [localEvents, setLocalEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(propEvents === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [prevLastVisit] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem(LAST_VISIT_KEY);
      if (!raw) return null;
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
  }, []);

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

  const counts = useMemo(() => {
    let opened = 0;
    let closed = 0;
    let actions = 0;
    for (const evt of events) {
      const c = classifyEvent(evt.type || '');
      if (c === 'opened') opened += 1;
      else if (c === 'closed') closed += 1;
      else actions += 1;
    }
    return { all: events.length, opened, closed, actions };
  }, [events]);

  const filtered = useMemo(() => {
    const sorted = [...events].sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
    if (filter === 'all') return sorted;
    return sorted.filter((evt) => classifyEvent(evt.type || '') === filter);
  }, [events, filter]);

  const groupedByDay = useMemo(() => {
    const out: Array<{ label: string; items: any[] }> = [];
    for (const evt of filtered) {
      const label = dayLabel(evt.ts ?? 0);
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(evt);
      else out.push({ label, items: [evt] });
    }
    return out;
  }, [filtered]);

  const hasNewSinceLastVisit =
    prevLastVisit !== null &&
    filtered.some((e) => (e.ts ?? 0) * 1000 > prevLastVisit) &&
    filtered.some((e) => (e.ts ?? 0) * 1000 <= prevLastVisit);

  let dividerRendered = false;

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

        <div className="activity-filters" role="group" aria-label="Filter activity">
          {(
            [
              ['all', 'All', counts.all],
              ['opened', 'Opened', counts.opened],
              ['closed', 'Closed', counts.closed],
              ['actions', 'Actions', counts.actions],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              className={`filter-chip${filter === key ? ' is-active' : ''}`}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              <span>{label}</span>
              <span className="mono-num">({count})</span>
            </button>
          ))}
        </div>

        <div className="panel-body">
          {loading ? (
            <div aria-busy="true" aria-label="Loading event log" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="skeleton skeleton-line" />
              <div className="skeleton skeleton-line" />
              <div className="skeleton skeleton-line" />
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              variant={events.length > 0 ? 'filtered' : 'empty'}
              title={events.length > 0 ? 'No matching events' : 'No system events recorded yet'}
              message={
                events.length > 0
                  ? 'Try selecting All to view every event type.'
                  : 'Events trigger automatically as ports open, close, or containers change status.'
              }
              onResetFilters={events.length > 0 ? () => setFilter('all') : undefined}
            />
          ) : (
            <div className="activity-feed">
              {groupedByDay.map((day) => (
                <section key={day.label} className="activity-day-group">
                  <h3 className="activity-day-title">{day.label}</h3>
                  {day.items.map((evt: any) => {
                    const evtMs = (evt.ts ?? 0) * 1000;
                    const showDividerHere =
                      hasNewSinceLastVisit &&
                      !dividerRendered &&
                      prevLastVisit !== null &&
                      evtMs <= prevLastVisit;
                    if (showDividerHere) dividerRendered = true;

                    const dateStr = new Intl.DateTimeFormat(undefined, {
                      dateStyle: 'short',
                      timeStyle: 'medium',
                    }).format(new Date(evtMs));
                    const badgeVar = getBadgeVar(evt.type || '');

                    return (
                      <React.Fragment key={evt.id}>
                        {showDividerHere && (
                          <div className="activity-visit-divider" role="separator">
                            <span>Since your last visit</span>
                          </div>
                        )}
                        <div className="activity-item">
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
                      </React.Fragment>
                    );
                  })}
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
