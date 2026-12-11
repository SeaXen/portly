import { describe, expect, it } from 'vitest';
import type { AppItem } from '../types';
import { groupApps } from './groupApps';

const mk = (ov: Partial<AppItem> = {}): AppItem => ({
  id: 'docker:app:80/tcp',
  source: 'docker',
  name: 'app',
  port: 80,
  proto: 'tcp',
  bind: '0.0.0.0',
  status: 'up',
  category_id: 'infrastructure',
  category_mode: 'auto',
  tags: [],
  pinned: false,
  hidden: false,
  sort_order: 5,
  open_url: 'http://localhost:80',
  local_only: false,
  cpu_percent: 0,
  ram_mb: 0,
  uptime_sec: 10,
  ...ov,
});

describe('groupApps (Task 3.2)', () => {
  it('merges apps sharing group_id into one group and picks primary web/up port', () => {
    const a = mk({ id: 'docker:qbit:6881/tcp', group_id: 'docker:qbit/app', display_name: 'Qbittorrent', port: 6881, is_web: false, open_url: '' });
    const b = mk({ id: 'docker:qbit:8181/tcp', group_id: 'docker:qbit/app', display_name: 'Qbittorrent', port: 8181, is_web: true, open_url: 'http://localhost:8181' });
    const groups = groupApps([a, b], { showSystemPorts: false });
    expect(groups).toHaveLength(1);
    expect(groups[0].apps).toHaveLength(2);
    expect(groups[0].primary.port).toBe(8181);
    expect(groups[0].name).toBe('Qbittorrent');
  });

  it('hides all-system-port groups when showSystemPorts=false and shows them when true', () => {
    const sys = mk({ id: 'host:sshd:22/tcp', source: 'host', group_id: 'host:sshd:22', name: 'sshd', display_name: 'SSHd', port: 22, is_system_port: true, is_web: false });
    const webOn22 = mk({ id: 'host:nginx:22/tcp', source: 'host', group_id: 'host:nginx:99', name: 'nginx', display_name: 'Nginx', port: 22, is_system_port: false, is_web: true });
    expect(groupApps([sys, webOn22], { showSystemPorts: false }).map((g) => g.id)).toEqual(['host:nginx:99']);
    expect(groupApps([sys, webOn22], { showSystemPorts: true }).map((g) => g.id)).toHaveLength(2);
  });

  it('drops hidden apps, sorts pinned first, and elevates conflict status', () => {
    const hid = mk({ id: 'a', group_id: 'a', hidden: true });
    const norm = mk({ id: 'b', group_id: 'b', display_name: 'Beta', pinned: false, sort_order: 0 });
    const pin = mk({ id: 'c', group_id: 'c', display_name: 'Zed', pinned: true, sort_order: 9 });
    const conf = mk({ id: 'd1', group_id: 'd', display_name: 'Delta', status: 'conflict', sort_order: 2 });
    const up = mk({ id: 'd2', group_id: 'd', display_name: 'Delta', status: 'up', sort_order: 2 });
    const groups = groupApps([hid, norm, pin, conf, up], { showSystemPorts: false });
    expect(groups.map((g) => g.id)).toEqual(['c', 'b', 'd']);
    expect(groups.find((g) => g.id === 'd')?.status).toBe('conflict');
  });
});
