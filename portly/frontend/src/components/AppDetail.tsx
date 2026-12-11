import React from 'react';
import { useBreakpoint } from '../hooks/useBreakpoint';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { AppItem, Category } from '../types';
import { AppDetailDrawer, type AppDetailMode, type InspectorTab } from './inspector/AppDetailDrawer';

export interface AppDetailProps {
  appId: string;
  apps: AppItem[];
  onClose: () => void;
  categories: Category[];
  safeMode: boolean;
  readOnly?: boolean;
  onRefreshApps: () => void;
  onUnlockAndRun?: (label: string, action: () => void | Promise<void>) => void | Promise<void>;
  onAdoptApp?: (app: AppItem) => void;
  onTogglePin?: (app: AppItem) => void | Promise<void>;
  initialTab?: InspectorTab;
  mode?: AppDetailMode;
}

export const AppDetail: React.FC<AppDetailProps> = ({
  appId,
  apps,
  onClose,
  categories,
  safeMode,
  readOnly = false,
  onRefreshApps,
  onUnlockAndRun,
  onAdoptApp,
  onTogglePin,
  initialTab = 'overview',
  mode,
}) => {
  const breakpoint = useBreakpoint();
  const effectiveMode: AppDetailMode = mode ?? (breakpoint === 'phone' ? 'page' : 'drawer');
  const target = apps.find((a) => a.id === appId || a.group_id === appId) ?? null;
  const notFoundTrapRef = useFocusTrap<HTMLDivElement>(!target && effectiveMode === 'drawer', onClose);

  if (!target) {
    if (effectiveMode === 'page') {
      return (
        <div className="app-detail-page">
          <div className="app-detail-page-bar">
            <button type="button" className="btn-ghost btn-sm app-detail-back-btn" onClick={onClose}>
              ‹ Back
            </button>
            <span className="app-detail-bar-title">App unavailable</span>
          </div>
          <div className="app-detail-notfound">
            <p className="empty-state-title">This app is no longer running</p>
            <p className="empty-state-desc">The service may have stopped or changed ports.</p>
            <button type="button" className="btn-primary btn-sm" onClick={onClose}>
              Back
            </button>
          </div>
        </div>
      );
    }

    if (effectiveMode === 'pane') {
      return (
        <div className="app-detail-notfound">
          <p className="empty-state-title">This app is no longer running</p>
        </div>
      );
    }

    return (
      <div
        className="drawer-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          ref={notFoundTrapRef}
          role="dialog"
          aria-modal="true"
          aria-label="App unavailable"
          className={`drawer-panel drawer-panel--inspector drawer-panel--detail${breakpoint === 'tablet' ? ' drawer-panel--tablet' : ''}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="app-detail-notfound">
            <h2 className="drawer-title">This app is no longer running</h2>
            <p className="empty-state-desc">The service may have stopped or changed ports.</p>
            <button type="button" className="btn-primary btn-sm" onClick={onClose}>
              Back
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <AppDetailDrawer
      app={target}
      initialTab={initialTab}
      onClose={onClose}
      categories={categories}
      safeMode={safeMode}
      readOnly={readOnly}
      onRefreshApps={onRefreshApps}
      onUnlockAndRun={onUnlockAndRun}
      onAdoptApp={onAdoptApp}
      onTogglePin={onTogglePin}
      mode={effectiveMode}
      breakpoint={breakpoint}
    />
  );
};

export default AppDetail;
