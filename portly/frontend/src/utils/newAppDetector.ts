import type { AppItem } from '../types';

export const SEEN_NEW_KEY = 'portly.seenNew';

export interface ActivityEventLike {
  type?: string;
  message?: string;
  ts?: number;
}

export function pickUnseenOpenedApp(
  events: ActivityEventLike[],
  apps: AppItem[],
): AppItem | null {
  if (!events.length || !apps.length) return null;

  let seen: string[];
  try {
    const parsed = JSON.parse(sessionStorage.getItem(SEEN_NEW_KEY) || '[]');
    seen = Array.isArray(parsed) ? parsed : [];
  } catch {
    seen = [];
  }
  const seenSet = new Set(seen);

  for (const evt of events) {
    if ((evt.type || '').toLowerCase() !== 'port_opened') continue;
    const msg = (evt.message || '').toLowerCase();
    if (!msg) continue;

    const match = apps.find((a) => {
      if (a.pinned || a.hidden || a.is_system_port) return false;
      const key = a.group_id || a.id;
      if (seenSet.has(key)) return false;
      const portToken = a.port > 0 ? `:${a.port}` : '';
      const nameToken = (a.display_name || a.name).toLowerCase();
      return (portToken && msg.includes(portToken)) || (nameToken && msg.includes(nameToken));
    });

    if (match) {
      const key = match.group_id || match.id;
      seenSet.add(key);
      try {
        sessionStorage.setItem(SEEN_NEW_KEY, JSON.stringify(Array.from(seenSet).slice(-100)));
      } catch {
        /* ignore */
      }
      return match;
    }
  }
  return null;
}
