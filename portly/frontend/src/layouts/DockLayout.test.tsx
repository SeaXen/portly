import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ToastProvider } from '../components/Toast';
import type { AppItem } from '../types';
import type { AppGroup } from './types';
import { DockLayout } from './DockLayout';

const mkApp = (ov: Partial<AppItem> = {}): AppItem => ({
  id: 'docker:jellyfin:8096/tcp',
  source: 'docker',
  name: 'jellyfin',
  display_name: 'Jellyfin',
  port: 8096,
  proto: 'tcp',
  bind: '0.0.0.0',
  status: 'up',
  category_id: 'media',
  category_mode: 'auto',
  tags: [],
  pinned: false,
  hidden: false,
  sort_order: 0,
  open_url: 'http://localhost:8096',
  local_only: false,
  cpu_percent: 2,
  ram_mb: 256,
  uptime_sec: 100,
  is_web: true,
  ...ov,
});

const mkGroup = (id: string, name: string, ov: Partial<AppItem> = {}, extraCount = 0): AppGroup => {
  const primary = mkApp({ id: `${id}:0`, display_name: name, name, ...ov });
  const apps = [primary];
  for (let i = 1; i <= extraCount; i += 1) {
    apps.push(mkApp({ id: `${id}:${i}`, port: primary.port + i, is_web: false }));
  }
  return {
    id,
    name,
    apps,
    primary,
    category_id: primary.category_id,
    status: primary.status,
  };
};

describe('DockLayout (Task 4.1)', () => {
  const baseProps = {
    telemetry: { cpu: 18, ram: 59, disk: 44, ports: 12, conflicts: 0 },
    onOpen: vi.fn(),
    onSelect: vi.fn(),
    onTogglePin: vi.fn(),
    density: 'compact' as const,
  };

  it('renders Favorites section for pinned groups, +N badge, and isolates onOpen vs onSelect', () => {
    const g1 = mkGroup('g1', 'Jellyfin', { pinned: true }, 1);
    const g2 = mkGroup('g2', 'Grafana', { pinned: false, port: 3001 });
    const onOpen = vi.fn();
    const onSelect = vi.fn();

    render(
      <ToastProvider>
        <DockLayout {...baseProps} groups={[g1, g2]} onOpen={onOpen} onSelect={onSelect} />
      </ToastProvider>,
    );

    expect(screen.getByText(/Favorites/i)).toBeTruthy();
    expect(screen.getByText(/Everything/i)).toBeTruthy();
    expect(screen.getByText('+1')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Open Jellyfin/i }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Details for Grafana/i }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('shows EmptyState when groups is empty', () => {
    render(
      <ToastProvider>
        <DockLayout {...baseProps} groups={[]} />
      </ToastProvider>,
    );
    expect(screen.getByText(/No apps match/i)).toBeTruthy();
  });

  it('windows large group lists (> 60) so DOM stays lightweight', () => {
    const many = Array.from({ length: 120 }, (_, i) => mkGroup(`g${i}`, `App ${i}`, { port: 4000 + i }));
    const { container } = render(
      <ToastProvider>
        <DockLayout {...baseProps} groups={many} />
      </ToastProvider>,
    );
    const tiles = container.querySelectorAll('.dock-tile');
    expect(tiles.length).toBeLessThan(80);
  });
});
