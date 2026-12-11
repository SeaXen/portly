import { describe, expect, it, beforeEach } from 'vitest';
import type { AppItem } from '../types';
import { pickUnseenOpenedApp } from './newAppDetector';

const mkApp = (ov: Partial<AppItem> = {}): AppItem => ({
  id: 'docker:demo:8090/tcp',
  group_id: 'docker:demo/app',
  source: 'docker',
  name: 'demo',
  display_name: 'Demo',
  port: 8090,
  proto: 'tcp',
  bind: '0.0.0.0',
  status: 'up',
  category_id: 'dev',
  category_mode: 'auto',
  tags: [],
  pinned: false,
  hidden: false,
  sort_order: 0,
  open_url: 'http://localhost:8090',
  local_only: false,
  cpu_percent: 1,
  ram_mb: 64,
  uptime_sec: 10,
  ...ov,
});

describe('pickUnseenOpenedApp (Task 6.2)', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('returns an unseen unpinned port_opened app at most once per session', () => {
    const app = mkApp();
    const events = [{ type: 'port_opened', message: 'Port :8090 opened by Demo' }];

    const first = pickUnseenOpenedApp(events, [app]);
    expect(first?.id).toBe(app.id);

    const second = pickUnseenOpenedApp(events, [app]);
    expect(second).toBeNull();
  });

  it('ignores already pinned apps and system ports', () => {
    const pinned = mkApp({ pinned: true });
    const sys = mkApp({ id: 'host:ssh:22/tcp', group_id: 'host:ssh/1', port: 22, is_system_port: true });
    const events = [
      { type: 'port_opened', message: 'Port :8090 opened' },
      { type: 'port_opened', message: 'Port :22 opened' },
    ];
    expect(pickUnseenOpenedApp(events, [pinned, sys])).toBeNull();
  });
});
