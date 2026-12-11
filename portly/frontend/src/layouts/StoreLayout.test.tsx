import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ToastProvider } from '../components/Toast';
import type { AppItem } from '../types';
import type { AppGroup } from './types';
import { StoreLayout, pickStoreHeroCards } from './StoreLayout';

const mkApp = (ov: Partial<AppItem> = {}): AppItem => ({
  id: 'docker:app:80/tcp',
  source: 'docker',
  name: 'app',
  display_name: 'App',
  port: 80,
  proto: 'tcp',
  bind: '0.0.0.0',
  status: 'up',
  category_id: 'media',
  category_mode: 'auto',
  tags: [],
  pinned: false,
  hidden: false,
  sort_order: 0,
  open_url: 'http://localhost:80',
  local_only: false,
  cpu_percent: 1,
  ram_mb: 100,
  uptime_sec: 100,
  is_web: true,
  ...ov,
});

const mkGroup = (id: string, name: string, ov: Partial<AppItem> = {}): AppGroup => {
  const primary = mkApp({ id, name, display_name: name, ...ov });
  return {
    id,
    name,
    apps: [primary],
    primary,
    category_id: primary.category_id,
    status: primary.status,
  };
};

describe('StoreLayout (Task 4.2)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('picks Featured (pinned or highest RAM web), Most Used (recent), and Attention (down/conflict)', () => {
    const immich = mkGroup('g_immich', 'Immich', { pinned: true, ram_mb: 1100, port: 2283 });
    const jelly = mkGroup('g_jelly', 'Jellyfin', { ram_mb: 600, port: 8096 });
    const down = mkGroup('g_portainer', 'Portainer', { status: 'down', port: 9443 });

    localStorage.setItem('portly.recent', JSON.stringify(['g_jelly']));
    const cards = pickStoreHeroCards([immich, jelly, down]);
    expect(cards.map((c) => [c.kicker, c.group.id])).toEqual([
      ['Featured', 'g_immich'],
      ['Most used', 'g_jelly'],
      ['Needs attention', 'g_portainer'],
    ]);
  });

  it('hides Needs attention hero card when all apps are healthy', () => {
    const g1 = mkGroup('g1', 'Immich', { ram_mb: 500 });
    const g2 = mkGroup('g2', 'Jellyfin', { ram_mb: 200 });
    const cards = pickStoreHeroCards([g1, g2]);
    expect(cards.some((c) => c.kicker === 'Needs attention')).toBe(false);
  });

  it('shows START for startable down apps and calls onStart', () => {
    const downDocker = mkGroup('g_down', 'Portainer', { status: 'down', source: 'docker', port: 9443 });
    const downHostNoCmd = mkGroup('g_host', 'Custom', { status: 'down', source: 'host', port: 5000, is_web: false, open_url: '' });
    const onStart = vi.fn();

    render(
      <ToastProvider>
        <StoreLayout
          groups={[downDocker, downHostNoCmd]}
          telemetry={{ conflicts: 0 }}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          onTogglePin={vi.fn()}
          onStart={onStart}
          density="compact"
        />
      </ToastProvider>,
    );

    const startBtn = screen.getByRole('button', { name: /Start Portainer/i });
    fireEvent.click(startBtn);
    expect(onStart).toHaveBeenCalledWith(downDocker);
    expect(screen.queryByRole('button', { name: /Start Custom/i })).toBeNull();
  });
});
