import type { AppItem } from '../types';
import type { AppGroup } from './types';

function pickPrimary(apps: AppItem[]): AppItem {
  return (
    apps.find((a) => a.is_web === true) ??
    apps.find((a) => a.status === 'up') ??
    apps[0]
  );
}

function groupStatus(apps: AppItem[]): AppItem['status'] {
  if (apps.some((a) => a.status === 'conflict')) return 'conflict';
  if (apps.some((a) => a.status === 'up')) return 'up';
  return apps[0]?.status ?? 'unknown';
}

/**
 * Group multi-port apps by group_id, filter hidden apps & system ports,
 * pick each group's primary web/up port, and sort pinned-first.
 */
export function groupApps(
  apps: AppItem[],
  opts: { showSystemPorts: boolean },
): AppGroup[] {
  const byGroup = new Map<string, AppItem[]>();

  for (const app of apps) {
    if (app.hidden) continue;
    const gid = app.group_id || app.id;
    const list = byGroup.get(gid);
    if (list) list.push(app);
    else byGroup.set(gid, [app]);
  }

  const groups: Array<{ group: AppGroup; pinned: boolean; sortOrder: number }> = [];

  for (const [id, list] of byGroup.entries()) {
    if (!opts.showSystemPorts && list.every((a) => a.is_system_port === true)) {
      continue;
    }
    const primary = pickPrimary(list);
    const pinned = list.some((a) => a.pinned);
    const sortOrder = Math.min(...list.map((a) => (typeof a.sort_order === 'number' ? a.sort_order : 0)));
    const name = primary.display_name || primary.name || 'App';
    groups.push({
      group: {
        id,
        name,
        apps: list,
        primary,
        category_id: primary.category_id || 'uncategorized',
        status: groupStatus(list),
      },
      pinned,
      sortOrder,
    });
  }

  groups.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.group.name.localeCompare(b.group.name);
  });

  return groups.map((g) => g.group);
}
