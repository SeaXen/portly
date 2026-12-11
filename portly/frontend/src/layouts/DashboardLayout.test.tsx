import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TelemetryProvider } from '../state/TelemetryContext';
import { ToastProvider } from '../components/Toast';
import type { AppItem } from '../types';
import type { AppGroup } from './types';
import { DashboardLayout, greetingForHour } from './DashboardLayout';

const mkGroup = (id: string, name: string, cat: string, status: AppItem['status'] = 'up'): AppGroup => {
  const primary: AppItem = {
    id,
    source: 'docker',
    name,
    display_name: name,
    port: 8000,
    proto: 'tcp',
    bind: '0.0.0.0',
    status,
    category_id: cat,
    category_mode: 'auto',
    tags: [],
    pinned: false,
    hidden: false,
    sort_order: 0,
    open_url: 'http://localhost:8000',
    local_only: false,
    cpu_percent: 1,
    ram_mb: 100,
    uptime_sec: 100,
    is_web: true,
  };
  return { id, name, apps: [primary], primary, category_id: cat, status };
};

describe('DashboardLayout (Task 4.4)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('produces time-of-day greeting across hour bands', () => {
    expect(greetingForHour(8)).toBe('Good morning');
    expect(greetingForHour(14)).toBe('Good afternoon');
    expect(greetingForHour(19)).toBe('Good evening');
    expect(greetingForHour(23)).toBe('Good night');
    expect(greetingForHour(2)).toBe('Good night');
  });

  it('renders counts, CPU sparkline <= 30 points, and omits empty category sections', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 12, 18, 0, 0));

    const groups = [
      mkGroup('g1', 'Jellyfin', 'media', 'up'),
      mkGroup('g2', 'Portainer', 'monitor', 'down'),
    ];
    const { container } = render(
      <ToastProvider>
        <TelemetryProvider>
          <DashboardLayout
            groups={groups}
            telemetry={{ cpu: 22, ram: 55, disk: 40, ports: 12, conflicts: 1 }}
            onOpen={vi.fn()}
            onSelect={vi.fn()}
            onTogglePin={vi.fn()}
            density="compact"
          />
        </TelemetryProvider>
      </ToastProvider>,
    );

    expect(screen.getByText(/Good evening/i)).toBeTruthy();
    expect(screen.getByText(/2 apps · 1 running · 1 need attention/i)).toBeTruthy();
    const poly = container.querySelector('.dash-sparkline polyline');
    expect(poly).toBeTruthy();
    const pts = (poly?.getAttribute('points') || '').trim().split(/\s+/).filter(Boolean);
    expect(pts.length).toBeLessThanOrEqual(30);

    // Categories with apps shown; unrelated categories absent
    expect(screen.getByText('media')).toBeTruthy();
    expect(screen.getByText('monitor')).toBeTruthy();
    expect(screen.queryByText('databases')).toBeNull();
  });
});
