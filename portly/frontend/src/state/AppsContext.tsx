import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, resolveAppUrl } from '../api';
import type {
  AppItem,
  Category,
  ConflictItem,
  Rule,
  SnapshotEventPayload,
  StatsTickPayload,
  ViewItem,
} from '../types';
import { useTelemetryDispatch } from './TelemetryContext';
import { usePageVisible } from '../hooks/usePageVisible';

export interface AppsContextValue {
  apps: AppItem[];
  conflicts: ConflictItem[];
  categories: Category[];
  views: ViewItem[];
  rules: Rule[];
  events: any[];
  settings: Record<string, string>;
  dockerAvailable: boolean;
  dockerMessage: string;
  initialLoading: boolean;
  initialLoadError: string | null;
  refresh: () => Promise<boolean>;
  reloadAll: () => Promise<void>;
  optimisticPin: (appId: string, nextPinned?: boolean) => Promise<void>;
  reorderApps: (appIds: string[]) => Promise<void>;
  setAppsState: React.Dispatch<React.SetStateAction<AppItem[]>>;
  setCategories: React.Dispatch<React.SetStateAction<Category[]>>;
  setViews: React.Dispatch<React.SetStateAction<ViewItem[]>>;
  setRules: React.Dispatch<React.SetStateAction<Rule[]>>;
  setEvents: React.Dispatch<React.SetStateAction<any[]>>;
}

const AppsContext = createContext<AppsContextValue | null>(null);

export const AppsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const telemetry = useTelemetryDispatch();

  const [apps, setApps] = useState<AppItem[]>([]);
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [views, setViews] = useState<ViewItem[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [dockerAvailable, setDockerAvailable] = useState(true);
  const [dockerMessage, setDockerMessage] = useState('');
  const [initialLoading, setInitialLoading] = useState(true);
  const [initialLoadError, setInitialLoadError] = useState<string | null>(null);

  const appsRef = useRef(apps);
  appsRef.current = apps;
  const lastEventsTsRef = useRef<number>(0);
  const visible = usePageVisible();
  const wasHiddenRef = useRef(false);

  const reloadAll = useCallback(async () => {
    setInitialLoading(true);
    setInitialLoadError(null);
    try {
      const [appData, statData, catData, ruleData, viewData, setts, eventData] = await Promise.all([
        api.getApps({ include_hidden: true }),
        api.getStats(),
        api.getCategories(),
        api.getRules(),
        api.getViews(),
        api.getSettings(),
        api.getEvents(),
      ]);

      setApps(appData.apps);
      setConflicts(appData.conflicts);
      setEvents(eventData.slice(0, 50));
      setDockerAvailable(appData.docker_status.available);
      setDockerMessage(appData.docker_status.message || '');
      setCategories(catData);
      setRules(ruleData);
      setViews(viewData);
      setSettings(setts);

      telemetry.applyStatsTick({
        stats: statData,
        last_scan: appData.last_scan,
      });
    } catch (e: any) {
      if (e?.code === 'UNAUTHORIZED') return;
      setInitialLoadError(e?.message || 'Failed to load dashboard data.');
    } finally {
      setInitialLoading(false);
    }
  }, [telemetry]);

  const refresh = useCallback(async (): Promise<boolean> => {
    try {
      const [appData, statData] = await Promise.all([
        api.getApps({ include_hidden: true }),
        api.getStats(),
      ]);
      setApps(appData.apps);
      setConflicts(appData.conflicts);
      setDockerAvailable(appData.docker_status.available);
      setDockerMessage(appData.docker_status.message || '');
      telemetry.applyStatsTick({
        stats: statData,
        last_scan: appData.last_scan,
      });
      return true;
    } catch {
      return false;
    }
  }, [telemetry]);

  const optimisticPin = useCallback(async (appId: string, nextPinned?: boolean) => {
    const existing = appsRef.current.find((a) => a.id === appId);
    if (!existing) return;
    const prevPinned = existing.pinned;
    const targetPinned = nextPinned !== undefined ? nextPinned : !prevPinned;

    setApps((prev) => prev.map((a) => (a.id === appId ? { ...a, pinned: targetPinned } : a)));
    try {
      await api.patchApp(appId, { pinned: targetPinned });
    } catch (err) {
      setApps((prev) => prev.map((a) => (a.id === appId ? { ...a, pinned: prevPinned } : a)));
      throw err;
    }
  }, []);

  const reorderApps = useCallback(async (appIds: string[]) => {
    const orderMap = new Map(appIds.map((id, idx) => [id, idx]));
    const prevOrderById = new Map<string, number>();
    for (const a of appsRef.current) {
      if (orderMap.has(a.id)) {
        prevOrderById.set(a.id, a.sort_order);
      }
    }
    setApps((prev) =>
      prev.map((a) => (orderMap.has(a.id) ? { ...a, sort_order: orderMap.get(a.id)! } : a)),
    );
    try {
      await api.reorderApps(appIds);
    } catch (err) {
      setApps((curr) =>
        curr.map((a) =>
          prevOrderById.has(a.id) ? { ...a, sort_order: prevOrderById.get(a.id)! } : a,
        ),
      );
      throw err;
    }
  }, []);

  useEffect(() => {
    void reloadAll();
  }, [reloadAll]);

  useEffect(() => {
    if (!visible) {
      wasHiddenRef.current = true;
      return;
    }
    if (wasHiddenRef.current) {
      wasHiddenRef.current = false;
      void refresh();
    }

    let es: EventSource | null = null;
    let fallbackInterval: ReturnType<typeof setInterval> | null = null;
    let reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempts = 0;
    let isMounted = true;

    const applySnapshotPayload = (data: SnapshotEventPayload) => {
      if (!isMounted) return;
      if (data.apps) {
        setApps(data.apps.map(resolveAppUrl));
      }
      if (data.conflicts) {
        setConflicts(data.conflicts);
      }
      if (data.docker_status) {
        setDockerAvailable(data.docker_status.available);
        setDockerMessage(data.docker_status.message || '');
      }
      if (data.events) {
        setEvents(data.events.slice(0, 50));
      } else if (
        typeof data.events_latest_ts === 'number' &&
        data.events_latest_ts > lastEventsTsRef.current
      ) {
        lastEventsTsRef.current = data.events_latest_ts;
        void api.getEvents().then((ev) => {
          if (isMounted) setEvents(ev.slice(0, 50));
        }).catch(() => {});
      }

      if (
        data.stats !== undefined ||
        data.last_scan !== undefined ||
        data.app_metrics !== undefined ||
        data.safe_mode !== undefined ||
        data.unlock_remaining_sec !== undefined
      ) {
        telemetry.applyStatsTick({
          stats: data.stats,
          last_scan: data.last_scan,
          app_metrics: data.app_metrics,
          safe_mode: data.safe_mode,
          unlock_remaining_sec: data.unlock_remaining_sec,
        });
      }
    };

    const startPollingFallback = () => {
      if (!fallbackInterval && isMounted) {
        fallbackInterval = setInterval(() => {
          void refresh().then((ok) => {
            if (ok && isMounted) telemetry.setStreamDown(false);
          });
        }, 4000);
      }
    };

    const stopPollingFallback = () => {
      if (fallbackInterval) {
        clearInterval(fallbackInterval);
        fallbackInterval = null;
      }
    };

    const connectSSE = () => {
      if (!isMounted) return;
      if (es) {
        try { es.close(); } catch {}
        es = null;
      }

      try {
        es = new EventSource('/api/stream');

        es.onopen = () => {
          reconnectAttempts = 0;
          stopPollingFallback();
          telemetry.setStreamDown(false);
        };

        // Split SSE: 3s telemetry ticks route strictly to TelemetryContext.
        es.addEventListener('stats', (event: Event) => {
          try {
            const payload = JSON.parse((event as MessageEvent).data) as StatsTickPayload;
            telemetry.applyStatsTick(payload);
          } catch {}
        });

        es.addEventListener('snapshot', (event: Event) => {
          try {
            const payload = JSON.parse((event as MessageEvent).data) as SnapshotEventPayload;
            applySnapshotPayload(payload);
          } catch {}
        });

        // Legacy default `message` handler supporting both old `update`/`snapshot` and `type: 'stats'`.
        es.onmessage = (event: MessageEvent) => {
          try {
            const data = JSON.parse(event.data) as SnapshotEventPayload & StatsTickPayload;
            if (data.type === 'stats' && !data.apps) {
              telemetry.applyStatsTick(data);
              return;
            }
            applySnapshotPayload(data);
          } catch {}
        };

        es.onerror = () => {
          telemetry.setStreamDown(true);
          if (es) {
            try { es.close(); } catch {}
            es = null;
          }
          startPollingFallback();

          if (isMounted) {
            const delay = Math.min(30000, 2000 * Math.pow(1.5, reconnectAttempts));
            reconnectAttempts += 1;
            if (reconnectTimeout) clearTimeout(reconnectTimeout);
            reconnectTimeout = setTimeout(() => {
              if (isMounted) connectSSE();
            }, delay);
          }
        };
      } catch {
        telemetry.setStreamDown(true);
        startPollingFallback();
        if (isMounted) {
          reconnectTimeout = setTimeout(connectSSE, 4000);
        }
      }
    };

    connectSSE();

    return () => {
      isMounted = false;
      if (es) {
        try { es.close(); } catch {}
      }
      if (fallbackInterval) clearInterval(fallbackInterval);
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
    };
  }, [refresh, telemetry, visible]);

  const value = useMemo<AppsContextValue>(
    () => ({
      apps,
      conflicts,
      categories,
      views,
      rules,
      events,
      settings,
      dockerAvailable,
      dockerMessage,
      initialLoading,
      initialLoadError,
      refresh,
      reloadAll,
      optimisticPin,
      reorderApps,
      setAppsState: setApps,
      setCategories,
      setViews,
      setRules,
      setEvents,
    }),
    [
      apps,
      conflicts,
      categories,
      views,
      rules,
      events,
      settings,
      dockerAvailable,
      dockerMessage,
      initialLoading,
      initialLoadError,
      refresh,
      reloadAll,
      optimisticPin,
      reorderApps,
    ],
  );

  return <AppsContext.Provider value={value}>{children}</AppsContext.Provider>;
};

export function useApps(): AppsContextValue {
  const ctx = useContext(AppsContext);
  if (!ctx) {
    throw new Error('useApps must be used within an AppsProvider');
  }
  return ctx;
}
