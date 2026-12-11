import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { AppMetric, AppMetricTuple, StatsData, StatsTickPayload } from '../types';

export interface TelemetryContextValue {
  stats: StatsData | null;
  cpuHistory: number[];
  lastScanTime: number;
  streamDown: boolean;
  appMetrics: Record<string, AppMetric>;
  safeModeFromStream: boolean | null;
  unlockRemainingFromStream: number | null;
  applyStatsTick: (payload: StatsTickPayload) => void;
  setStreamDown: (down: boolean) => void;
  setLastScanTime: (ts: number) => void;
}

export interface TelemetryDispatchValue {
  applyStatsTick: (payload: StatsTickPayload) => void;
  setStreamDown: (down: boolean) => void;
  setLastScanTime: (ts: number) => void;
}

const TelemetryContext = createContext<TelemetryContextValue | null>(null);
const TelemetryDispatchContext = createContext<TelemetryDispatchValue | null>(null);

function normalizeMetricEntry(raw: AppMetric | AppMetricTuple): AppMetric {
  if (Array.isArray(raw)) {
    return {
      cpu_percent: raw[0] ?? null,
      ram_mb: raw[1] ?? null,
      uptime_sec: raw[2] ?? null,
      stats_age_sec: raw[3] ?? null,
    };
  }
  return {
    cpu_percent: raw.cpu_percent ?? null,
    ram_mb: raw.ram_mb ?? null,
    uptime_sec: raw.uptime_sec ?? null,
    stats_age_sec: raw.stats_age_sec ?? null,
  };
}

function normalizeAppMetrics(
  rawMetrics: Record<string, AppMetric | AppMetricTuple>,
): Record<string, AppMetric> {
  const next: Record<string, AppMetric> = {};
  for (const [id, entry] of Object.entries(rawMetrics)) {
    if (entry) next[id] = normalizeMetricEntry(entry);
  }
  return next;
}

export const TelemetryProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [stats, setStats] = useState<StatsData | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [lastScanTime, setLastScanTime] = useState<number>(() => Date.now() / 1000);
  const [streamDown, setStreamDown] = useState(false);
  const [appMetrics, setAppMetrics] = useState<Record<string, AppMetric>>({});
  const [safeModeFromStream, setSafeModeFromStream] = useState<boolean | null>(null);
  const [unlockRemainingFromStream, setUnlockRemainingFromStream] = useState<number | null>(null);

  const applyStatsTick = useCallback((payload: StatsTickPayload) => {
    if (payload.stats !== undefined) {
      setStats(payload.stats);
      const pct = payload.stats?.cpu?.percent;
      if (typeof pct === 'number' && !Number.isNaN(pct)) {
        setCpuHistory((prev) => [...prev.slice(-29), pct]);
      }
    }
    if (typeof payload.last_scan === 'number') {
      setLastScanTime(payload.last_scan);
    }
    if (payload.app_metrics) {
      setAppMetrics(normalizeAppMetrics(payload.app_metrics));
    }
    if (typeof payload.safe_mode === 'boolean') {
      setSafeModeFromStream(payload.safe_mode);
    }
    if (payload.unlock_remaining_sec !== undefined) {
      setUnlockRemainingFromStream(payload.unlock_remaining_sec ?? null);
    }
  }, []);

  // Stable dispatch identity prevents AppsProvider from re-rendering on 3s telemetry ticks.
  const dispatchValue = useMemo<TelemetryDispatchValue>(
    () => ({ applyStatsTick, setStreamDown, setLastScanTime }),
    [applyStatsTick],
  );

  const value = useMemo<TelemetryContextValue>(
    () => ({
      stats,
      cpuHistory,
      lastScanTime,
      streamDown,
      appMetrics,
      safeModeFromStream,
      unlockRemainingFromStream,
      applyStatsTick,
      setStreamDown,
      setLastScanTime,
    }),
    [
      stats,
      cpuHistory,
      lastScanTime,
      streamDown,
      appMetrics,
      safeModeFromStream,
      unlockRemainingFromStream,
      applyStatsTick,
    ],
  );

  return (
    <TelemetryDispatchContext.Provider value={dispatchValue}>
      <TelemetryContext.Provider value={value}>{children}</TelemetryContext.Provider>
    </TelemetryDispatchContext.Provider>
  );
};

export function useTelemetry(): TelemetryContextValue {
  const ctx = useContext(TelemetryContext);
  if (!ctx) {
    throw new Error('useTelemetry must be used within a TelemetryProvider');
  }
  return ctx;
}

export function useOptionalTelemetry(): TelemetryContextValue | null {
  return useContext(TelemetryContext);
}

const NOOP_DISPATCH: TelemetryDispatchValue = {
  applyStatsTick: () => {},
  setStreamDown: () => {},
  setLastScanTime: () => {},
};

export function useTelemetryDispatch(): TelemetryDispatchValue {
  return useContext(TelemetryDispatchContext) ?? NOOP_DISPATCH;
}
