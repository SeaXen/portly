import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ToastProvider } from '../components/Toast';
import type { AppItem } from '../types';
import type { AppGroup } from './types';
import { AppTile } from './AppTile';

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
  cpu_percent: 1,
  ram_mb: 100,
  uptime_sec: 100,
  is_web: true,
  ...ov,
});

const mkGroup = (apps: AppItem[]): AppGroup => ({
  id: 'docker:jellyfin/app',
  name: apps[0].display_name ?? apps[0].name,
  apps,
  primary: apps[0],
  category_id: apps[0].category_id,
  status: apps[0].status,
});

describe('AppTile (Task 3.2)', () => {
  it('shows OPEN for web apps, +N badge for multi-port groups, and isolates onOpen from onSelect', () => {
    const a1 = mkApp();
    const a2 = mkApp({ id: 'docker:jellyfin:8920/tcp', port: 8920 });
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    const onTogglePin = vi.fn();

    render(
      <ToastProvider>
        <AppTile group={mkGroup([a1, a2])} onOpen={onOpen} onSelect={onSelect} onTogglePin={onTogglePin} />
      </ToastProvider>,
    );

    expect(screen.getByText('+1')).toBeTruthy();
    expect(screen.getByLabelText('Running')).toBeTruthy();
    const openBtn = screen.getByRole('button', { name: /OPEN/i });
    fireEvent.click(openBtn);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Jellyfin'));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('shows Copy address for non-web apps', () => {
    const db = mkApp({ name: 'postgres', display_name: 'PostgreSQL', port: 5432, is_web: false, open_url: '' });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(
      <ToastProvider>
        <AppTile group={mkGroup([db])} onOpen={vi.fn()} onSelect={vi.fn()} onTogglePin={vi.fn()} />
      </ToastProvider>,
    );

    const copyBtn = screen.getByRole('button', { name: /Copy address/i });
    fireEvent.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith('localhost:5432');
  });

  it('marks health dot as slow strictly when health_latency_ms > 800 (800 ok, 801 slow)', () => {
    const okApp = mkApp({ health_latency_ms: 800 });
    const slowApp = mkApp({ id: 'docker:slow:8097/tcp', health_latency_ms: 801 });

    const { rerender } = render(
      <ToastProvider>
        <AppTile group={mkGroup([okApp])} onOpen={vi.fn()} onSelect={vi.fn()} onTogglePin={vi.fn()} />
      </ToastProvider>,
    );
    expect(screen.getByLabelText('Running')).toBeTruthy();

    rerender(
      <ToastProvider>
        <AppTile group={mkGroup([slowApp])} onOpen={vi.fn()} onSelect={vi.fn()} onTogglePin={vi.fn()} />
      </ToastProvider>,
    );
    expect(screen.getByLabelText('Running (slow 801 ms)')).toBeTruthy();
  });
});
