import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CommandPalette } from './CommandPalette';
import { AppItem } from '../types';

const app: AppItem = {
  id: 'app-1',
  source: 'host',
  name: 'grafana',
  port: 3000,
  proto: 'tcp',
  bind: '127.0.0.1',
  status: 'up',
  category_id: 'development',
  category_mode: 'auto',
  tags: [],
  pinned: false,
  hidden: false,
  sort_order: 0,
  open_url: '',
  local_only: true,
  cpu_percent: null,
  ram_mb: null,
  uptime_sec: null,
};

const appWithUrl: AppItem = {
  ...app,
  open_url: 'http://127.0.0.1:3000',
};

function renderPalette(
  onSwitchView = vi.fn(),
  overrides: Partial<React.ComponentProps<typeof CommandPalette>> = {},
) {
  const onSelectApp = overrides.onSelectApp ?? vi.fn();
  const onClose = overrides.onClose ?? vi.fn();
  render(
    <CommandPalette
      isOpen
      onClose={onClose}
      apps={[appWithUrl]}
      onSelectApp={onSelectApp}
      onTriggerScan={vi.fn()}
      onSwitchView={onSwitchView}
      onOpenAddApp={vi.fn()}
      onToggleSafeMode={vi.fn()}
      safeMode
      {...overrides}
    />
  );
  return {
    input: screen.getByRole('textbox', { name: /type a command/i }),
    onSwitchView,
    onSelectApp,
    onClose,
  };
}

describe('CommandPalette selection', () => {
  it('resets the highlight to the first item when the query changes', () => {
    const { input, onSwitchView } = renderPalette();

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.change(input, { target: { value: 'switch' } });

    const items = document.querySelectorAll('.command-item');
    expect(items.length).toBeGreaterThan(0);
    expect(items[0].classList.contains('active') || items[0].classList.contains('is-active')).toBe(true);

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSwitchView).toHaveBeenCalledWith('table');
  });

  it('hides admin actions when readOnly is true', () => {
    renderPalette(vi.fn(), { readOnly: true });

    expect(screen.queryByText('Trigger Immediate Port Scan')).toBeNull();
    expect(screen.queryByText('Add Custom App / Container')).toBeNull();
    expect(screen.queryByText(/Safe Mode/i)).toBeNull();
    expect(screen.getByText('Switch to Table View')).toBeTruthy();
  });

  it('launches HTTP/HTTPS open_url on Enter and exposes secondary Inspect action', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { input, onSelectApp, onClose } = renderPalette();

    fireEvent.change(input, { target: { value: 'grafana' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(openSpy).toHaveBeenCalledWith('http://127.0.0.1:3000', '_blank', 'noopener,noreferrer');
    expect(onClose).toHaveBeenCalled();

    const inspectBtn = screen.getByRole('button', { name: /Inspect grafana/i });
    fireEvent.click(inspectBtn);
    expect(onSelectApp).toHaveBeenCalledWith(appWithUrl);

    openSpy.mockRestore();
  });

  it('inspects launchable app on Shift+Enter without opening a new tab', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { input, onSelectApp, onClose } = renderPalette();

    fireEvent.change(input, { target: { value: 'grafana' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });

    expect(openSpy).not.toHaveBeenCalled();
    expect(onSelectApp).toHaveBeenCalledWith(appWithUrl);
    expect(onClose).toHaveBeenCalled();

    openSpy.mockRestore();
  });

  it('uses theme-aware semantic styling without inline dark-only backgrounds', () => {
    renderPalette();
    const palette = document.querySelector('.command-palette') as HTMLElement;
    expect(palette).toBeTruthy();
    expect(palette.getAttribute('style') || '').not.toContain('#');
  });
});
