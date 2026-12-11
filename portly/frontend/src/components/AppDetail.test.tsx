import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ToastProvider } from './Toast';
import { api } from '../api';
import type { AppItem, Category } from '../types';
import { AppDetail } from './AppDetail';

vi.mock('../api', () => ({
  api: {
    getAppDetail: vi.fn(),
    patchApp: vi.fn(),
    refreshFavicon: vi.fn(),
    startApp: vi.fn(),
    stopApp: vi.fn(),
    restartApp: vi.fn(),
  },
}));

const mockedApi = vi.mocked(api);

const categories: Category[] = [
  { id: 'dev', name: 'Development', color: '#7C93FF', mode: 'auto', sort_order: 0 },
];

const sampleApp: AppItem = {
  id: 'docker:grafana',
  source: 'docker',
  name: 'grafana',
  display_name: 'Grafana',
  port: 3001,
  proto: 'tcp',
  bind: '0.0.0.0',
  status: 'up',
  category_id: 'dev',
  category_mode: 'auto',
  tags: [],
  pinned: false,
  hidden: false,
  sort_order: 0,
  open_url: 'http://localhost:3001',
  local_only: false,
  cpu_percent: 4.2,
  ram_mb: 256,
  uptime_sec: 1200,
  is_web: true,
};

describe('AppDetail (Task 5.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.getAppDetail.mockResolvedValue({ app: sampleApp } as any);
  });

  it('renders drawer mode on desktop with role="dialog", closes on Esc and backdrop click', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, writable: true, configurable: true });
    const onClose = vi.fn();
    const { container } = render(
      <ToastProvider>
        <AppDetail
          appId="docker:grafana"
          apps={[sampleApp]}
          categories={categories}
          safeMode={true}
          onClose={onClose}
          onRefreshApps={vi.fn()}
        />
      </ToastProvider>,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    const backdrop = container.querySelector('.drawer-backdrop') as HTMLElement;
    expect(backdrop).toBeTruthy();
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('renders page mode on phone (<700px) with sticky back button and no backdrop', () => {
    Object.defineProperty(window, 'innerWidth', { value: 390, writable: true, configurable: true });
    const onClose = vi.fn();
    const { container } = render(
      <ToastProvider>
        <AppDetail
          appId="docker:grafana"
          apps={[sampleApp]}
          categories={categories}
          safeMode={true}
          onClose={onClose}
          onRefreshApps={vi.fn()}
        />
      </ToastProvider>,
    );

    expect(container.querySelector('.drawer-backdrop')).toBeNull();
    const back = screen.getByRole('button', { name: /back/i });
    fireEvent.click(back);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders not-found state with Back button when appId is unknown', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, writable: true, configurable: true });
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <AppDetail
          appId="missing:app"
          apps={[sampleApp]}
          categories={categories}
          safeMode={true}
          onClose={onClose}
          onRefreshApps={vi.fn()}
        />
      </ToastProvider>,
    );

    expect(screen.getByText(/no longer running/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('supports Copy link and native navigator.share when available', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, writable: true, configurable: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText }, share });

    render(
      <ToastProvider>
        <AppDetail
          appId="docker:grafana"
          apps={[sampleApp]}
          categories={categories}
          safeMode={true}
          onClose={vi.fn()}
          onRefreshApps={vi.fn()}
        />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Copy link/i }));
    expect(writeText).toHaveBeenCalledWith('http://localhost:3001');

    const shareBtn = screen.getByRole('button', { name: /^Share$/i });
    fireEvent.click(shareBtn);
    expect(share).toHaveBeenCalledWith({ title: 'Grafana', url: 'http://localhost:3001' });
  });
});
