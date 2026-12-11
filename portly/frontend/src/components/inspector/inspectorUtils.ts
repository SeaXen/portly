import type { AppItem } from '../../types';

export type InspectorTab = 'overview' | 'logs' | 'network' | 'settings' | 'history';

export interface HealthHistoryEntry {
  ts: number;
  ok: boolean;
  status?: string;
  http_code?: number | null;
  error?: string | null;
  latency_ms: number | null;
}

export interface AppDetailData {
  app: AppItem;
  health?: {
    status: string;
    ok: boolean;
    latency_ms: number;
    code: number;
    error?: string | null;
  };
  health_history: HealthHistoryEntry[];
  docker_inspect?: any;
}

export type SafeActionRunner = (label: string, run: () => void | Promise<void>) => void;

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function formatUptime(uptimeSec: number | null | undefined): string {
  if (uptimeSec == null) return '—';
  if (uptimeSec >= 86400) {
    const days = Math.floor(uptimeSec / 86400);
    const hours = Math.floor((uptimeSec % 86400) / 3600);
    return `${days}d ${hours}h`;
  }
  if (uptimeSec >= 3600) {
    return `${Math.floor(uptimeSec / 3600)}h ${Math.floor((uptimeSec % 3600) / 60)}m`;
  }
  return `${Math.floor(uptimeSec / 60)}m`;
}
