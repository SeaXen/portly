import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ToastProvider } from '../components/Toast';
import type { AppItem } from '../types';
import type { AppGroup } from './types';
import { TerminalLayout } from './TerminalLayout';

const mkGroup = (id: string, name: string, port: number): AppGroup => {
  const primary: AppItem = {
    id,
    source: 'docker',
    name,
    display_name: name,
    port,
    proto: 'tcp',
    bind: '0.0.0.0',
    status: 'up',
    category_id: 'dev',
    category_mode: 'auto',
    tags: [],
    pinned: false,
    hidden: false,
    sort_order: 0,
    open_url: `http://localhost:${port}`,
    local_only: false,
    cpu_percent: 2,
    ram_mb: 96,
    uptime_sec: 100,
    is_web: true,
  };
  return { id, name, apps: [primary], primary, category_id: 'dev', status: 'up' };
};

describe('TerminalLayout (Task 4.6)', () => {
  it('renders telemetry header, navigates with j/k, opens on Enter, details on d, and cleans up on unmount', () => {
    const g1 = mkGroup('g1', 'Gitea', 3000);
    const g2 = mkGroup('g2', 'Grafana', 3001);
    const onOpen = vi.fn();
    const onSelect = vi.fn();

    const { unmount } = render(
      <ToastProvider>
        <TerminalLayout
          groups={[g1, g2]}
          telemetry={{ cpu: 18, ram: 59, disk: 44, ports: 27, conflicts: 1 }}
          onOpen={onOpen}
          onSelect={onSelect}
          onTogglePin={vi.fn()}
          density="compact"
        />
      </ToastProvider>,
    );

    expect(screen.getByText(/cpu 18%/i)).toBeTruthy();
    expect(screen.getByText(/listening 27/i)).toBeTruthy();

    fireEvent.keyDown(document, { key: 'j' });
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledWith(g2);

    fireEvent.keyDown(document, { key: 'd' });
    expect(onSelect).toHaveBeenCalledWith(g2);

    unmount();
    onOpen.mockClear();
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(onOpen).not.toHaveBeenCalled();
  });
});
