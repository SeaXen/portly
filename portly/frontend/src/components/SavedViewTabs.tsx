import React, { useState } from 'react';
import { ViewItem } from '../types';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import type { SavedViewPayload, ServicesViewType } from './ServicesToolbar';

interface SavedViewTabsProps {
  views: ViewItem[];
  activeViewId: string;
  onSelectView: (viewId: string) => void;
  onSaveCurrentView: (name: string, payload?: SavedViewPayload) => void;
  onDeleteView?: (viewId: string) => void;
  readOnly?: boolean;
  appsCount: number;
  devCount: number;
  exposedCount: number;
  dockerCount: number;
  sourceFilter?: string;
  statusFilter?: string;
  categoryFilter?: string;
  tagFilter?: string;
  search?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  groupBy?: string;
  viewType?: ServicesViewType;
  columns?: string[];
  visibleFields?: Record<string, boolean>;
}

const DEFAULT_VIEW_IDS = new Set(['all', 'dev', 'exposed', 'docker']);

export const SavedViewTabs: React.FC<SavedViewTabsProps> = ({
  views,
  activeViewId,
  onSelectView,
  onSaveCurrentView,
  onDeleteView,
  readOnly = false,
  appsCount,
  devCount,
  exposedCount,
  dockerCount,
  sourceFilter = '',
  statusFilter = '',
  categoryFilter = '',
  tagFilter = '',
  search = '',
  sortBy = 'name',
  sortDir = 'asc',
  groupBy = 'none',
  viewType = 'table',
  columns,
  visibleFields,
}) => {
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [newViewName, setNewViewName] = useState('');
  const [pendingDeleteView, setPendingDeleteView] = useState<ViewItem | null>(null);
  const saveModalRef = useFocusTrap<HTMLDivElement>(showSaveModal, () => setShowSaveModal(false));

  const getCountForView = (id: string) => {
    if (id === 'all') return appsCount;
    if (id === 'dev') return devCount;
    if (id === 'exposed') return exposedCount;
    if (id === 'docker') return dockerCount;
    return undefined;
  };

  const resolveColumns = (): string[] => {
    if (columns && columns.length > 0) return columns;
    if (visibleFields) {
      return Object.entries(visibleFields)
        .filter(([, visible]) => visible !== false)
        .map(([key]) => key);
    }
    return [];
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newViewName.trim();
    if (!trimmed) return;
    const payload: SavedViewPayload = {
      filters: {
        source: sourceFilter,
        status: statusFilter,
        category: categoryFilter,
        tag: tagFilter,
        search,
      },
      sort: { by: sortBy, dir: sortDir },
      group_by: groupBy,
      view_type: viewType,
      columns: resolveColumns(),
    };
    onSaveCurrentView(trimmed, payload);
    setNewViewName('');
    setShowSaveModal(false);
  };

  const defaultViews: ViewItem[] = [
    { id: 'all', name: 'All Ports', filters: {}, sort: {}, group_by: 'none', view_type: 'table', columns: [] },
    { id: 'dev', name: 'Dev Only', filters: { category: 'development' }, sort: {}, group_by: 'none', view_type: 'table', columns: [] },
    { id: 'exposed', name: 'Exposed', filters: { bind: '0.0.0.0' }, sort: {}, group_by: 'none', view_type: 'table', columns: [] },
    { id: 'docker', name: 'Docker Only', filters: { source: 'docker' }, sort: {}, group_by: 'none', view_type: 'table', columns: [] },
  ];

  const customViews = views.filter((v) => !DEFAULT_VIEW_IDS.has(v.id));
  const allTabs = [...defaultViews, ...customViews];

  return (
    <>
      <div className="saved-views-bar" role="region" aria-label="Saved views">
        {allTabs.map((v) => {
          const isActive = activeViewId === v.id;
          const count = getCountForView(v.id);
          const isCustom = !DEFAULT_VIEW_IDS.has(v.id);

          return (
            <div key={v.id} className={`saved-view-tab ${isActive ? 'is-active' : ''}`}>
              <button
                type="button"
                aria-pressed={isActive}
                className="saved-view-tab-btn"
                onClick={() => onSelectView(v.id)}
              >
                <span>{v.name}</span>
                {count !== undefined && (
                  <span className="badge badge-mono">{count}</span>
                )}
              </button>
              {isCustom && !readOnly && onDeleteView && (
                <button
                  type="button"
                  className="btn-icon btn-xs is-ghost"
                  aria-label={`Delete view ${v.name}`}
                  title={`Delete ${v.name}`}
                  onClick={() => setPendingDeleteView(v)}
                >
                  <Icon name="x" size={12} />
                </button>
              )}
            </div>
          );
        })}

        {!readOnly && (
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setShowSaveModal(true)}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span>Save View</span>
          </button>
        )}
      </div>

      {showSaveModal && (
        <div className="modal-backdrop" onClick={() => setShowSaveModal(false)}>
          <div
            ref={saveModalRef}
            className="modal-content"
            role="dialog"
            aria-modal="true"
            aria-label="Save Current View"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setShowSaveModal(false);
              }
            }}
          >
            <div className="modal-header">
              <h3 className="modal-title">Save Current View</h3>
              <button
                type="button"
                className="btn-icon btn-sm is-ghost"
                aria-label="Close"
                onClick={() => setShowSaveModal(false)}
              >
                <Icon name="x" size={15} />
              </button>
            </div>
            <form onSubmit={handleSave}>
              <div className="modal-body">
                <p className="field-hint">
                  Save current filters, sort order, and column visibility as a tab.
                </p>
                <input
                  type="text"
                  name="viewName"
                  aria-label="View name"
                  autoComplete="off"
                  placeholder="View name (e.g. Backend only)"
                  value={newViewName}
                  onChange={(e) => setNewViewName(e.target.value)}
                  autoFocus
                  className="input"
                  required
                />
              </div>
              <div className="modal-footer">
                <button type="button" className="btn-secondary" onClick={() => setShowSaveModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Save View
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(pendingDeleteView)}
        title="Delete Saved View"
        message={`Delete saved view "${pendingDeleteView?.name ?? ''}"?`}
        confirmLabel="Delete"
        isDanger={true}
        onConfirm={() => {
          if (pendingDeleteView && onDeleteView) {
            onDeleteView(pendingDeleteView.id);
          }
          setPendingDeleteView(null);
        }}
        onCancel={() => setPendingDeleteView(null)}
      />
    </>
  );
};
