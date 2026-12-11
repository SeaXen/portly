import React, { useState } from 'react';
import { Category, ViewItem } from '../types';
import { useBreakpoint } from '../hooks/useBreakpoint';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { ConfirmDialog } from './ConfirmDialog';
import { Dropdown } from './Dropdown';
import { Icon } from './Icon';
import { SystemPortsChip } from './SystemPortsChip';
import '../styles/views.css';

export type ServicesViewType = 'table' | 'grid' | 'list' | 'board';

export interface SavedViewPayload {
  filters: Record<string, string>;
  sort: { by: string; dir: 'asc' | 'desc' };
  group_by: string;
  view_type: ServicesViewType;
  columns: string[];
}

export interface ServicesToolbarProps {
  viewType: ServicesViewType;
  onChangeViewType: (vt: ServicesViewType) => void;
  sourceFilter: string;
  onChangeSourceFilter: (val: string) => void;
  statusFilter: string;
  onChangeStatusFilter: (val: string) => void;
  categoryFilter?: string;
  onChangeCategoryFilter?: (val: string) => void;
  tagFilter: string;
  onChangeTagFilter: (val: string) => void;
  tags: string[];
  categories?: Category[];
  search?: string;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  onChangeSort: (by: string, dir: 'asc' | 'desc') => void;
  groupBy: string;
  onChangeGroupBy: (group: string) => void;
  showHidden: boolean;
  onToggleShowHidden: () => void;
  hiddenCount: number;
  density: 'compact' | 'comfy';
  onChangeDensity: (d: 'compact' | 'comfy') => void;
  onToggleCustomize: () => void;
  visibleFields?: Record<string, boolean>;
  views?: ViewItem[];
  activeViewId?: string;
  onSelectView?: (viewId: string) => void;
  onSaveCurrentView?: (name: string, payload?: SavedViewPayload) => void;
  onDeleteView?: (viewId: string) => void;
  readOnly?: boolean;
  showSystemPorts?: boolean;
  systemPortsCount?: number;
  onToggleShowSystemPorts?: () => void;
}

const DEFAULT_VIEW_IDS = new Set(['all', 'dev', 'exposed', 'docker']);

const DEFAULT_VIEWS: ViewItem[] = [
  { id: 'all', name: 'All Ports', filters: {}, sort: {}, group_by: 'none', view_type: 'table', columns: [] },
  { id: 'dev', name: 'Dev Only', filters: { category: 'development' }, sort: {}, group_by: 'none', view_type: 'table', columns: [] },
  { id: 'exposed', name: 'Exposed', filters: { bind: '0.0.0.0' }, sort: {}, group_by: 'none', view_type: 'table', columns: [] },
  { id: 'docker', name: 'Docker Only', filters: { source: 'docker' }, sort: {}, group_by: 'none', view_type: 'table', columns: [] },
];

const SOURCE_OPTIONS = [
  { value: '', label: 'All Sources' },
  { value: 'host', label: 'Host' },
  { value: 'docker', label: 'Docker' },
  { value: 'custom', label: 'Custom' },
];

const STATUS_OPTIONS = [
  { value: '', label: 'All Status' },
  { value: 'up', label: 'Up' },
  { value: 'down', label: 'Down' },
  { value: 'conflict', label: 'Conflict' },
  { value: 'unknown', label: 'Unknown' },
];

const SORT_OPTIONS = [
  { value: 'manual', label: 'Manual Order' },
  { value: 'name', label: 'Name' },
  { value: 'port', label: 'Port' },
  { value: 'status', label: 'Status' },
  { value: 'cpu', label: 'CPU' },
  { value: 'ram', label: 'RAM' },
];

const GROUP_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'category', label: 'Category' },
  { value: 'source', label: 'Source' },
  { value: 'status', label: 'Status' },
];

export const ServicesToolbar: React.FC<ServicesToolbarProps> = ({
  viewType,
  onChangeViewType,
  sourceFilter,
  onChangeSourceFilter,
  statusFilter,
  onChangeStatusFilter,
  categoryFilter = '',
  onChangeCategoryFilter,
  tagFilter,
  onChangeTagFilter,
  tags,
  categories,
  search = '',
  sortBy,
  sortDir,
  onChangeSort,
  groupBy,
  onChangeGroupBy,
  showHidden,
  onToggleShowHidden,
  hiddenCount,
  density,
  onChangeDensity,
  onToggleCustomize,
  visibleFields,
  views,
  activeViewId = 'all',
  onSelectView,
  onSaveCurrentView,
  onDeleteView,
  readOnly = false,
  showSystemPorts = false,
  systemPortsCount = 0,
  onToggleShowSystemPorts,
}) => {
  const bp = useBreakpoint();
  const isPhone = bp === 'phone';
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [newViewName, setNewViewName] = useState('');
  const [pendingDeleteView, setPendingDeleteView] = useState<ViewItem | null>(null);
  const saveModalRef = useFocusTrap<HTMLDivElement>(showSaveModal, () => setShowSaveModal(false));

  const isBoard = viewType === 'board';
  const showCustomize = viewType === 'table' || viewType === 'grid';

  const sourceLabel = SOURCE_OPTIONS.find((o) => o.value === sourceFilter)?.label;
  const statusLabel = STATUS_OPTIONS.find((o) => o.value === statusFilter)?.label;
  const sortLabel = SORT_OPTIONS.find((o) => o.value === sortBy)?.label || sortBy;
  const groupLabel = GROUP_OPTIONS.find((o) => o.value === groupBy)?.label || 'None';
  const activeCatName = categories?.find((c) => c.id === categoryFilter)?.name;

  const hasSavedViews =
    views !== undefined || Boolean(onSelectView) || Boolean(onSaveCurrentView) || Boolean(onDeleteView);
  const customViews = (views ?? []).filter((v) => !DEFAULT_VIEW_IDS.has(v.id));
  const allViews = [...DEFAULT_VIEWS, ...customViews];
  const activeViewName = allViews.find((v) => v.id === activeViewId)?.name || 'All Ports';

  const resolveColumns = (): string[] => {
    if (!visibleFields) return [];
    return Object.entries(visibleFields)
      .filter(([, visible]) => visible !== false)
      .map(([key]) => key);
  };

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newViewName.trim();
    if (!trimmed || !onSaveCurrentView) return;
    onSaveCurrentView(trimmed, {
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
    });
    setNewViewName('');
    setShowSaveModal(false);
  };

  return (
    <>
      <div className="services-toolbar">
        <div className="services-toolbar-row">
          <div className="services-toolbar-group">
            {/* View Switcher */}
            <div className="segmented" role="group" aria-label="View layout">
              <button
                type="button"
                aria-label="Table"
                aria-pressed={viewType === 'table'}
                className={`segmented-btn ${viewType === 'table' ? 'is-active' : ''}`}
                onClick={() => onChangeViewType('table')}
                title="Table view"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M3 10h18M3 15h18M9 4v16" />
                </svg>
                <span>Table</span>
              </button>

              <button
                type="button"
                aria-label="Grid"
                aria-pressed={viewType === 'grid'}
                className={`segmented-btn ${viewType === 'grid' ? 'is-active' : ''}`}
                onClick={() => onChangeViewType('grid')}
                title="Grid view"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="7" height="7" rx="1.5" />
                  <rect x="14" y="3" width="7" height="7" rx="1.5" />
                  <rect x="3" y="14" width="7" height="7" rx="1.5" />
                  <rect x="14" y="14" width="7" height="7" rx="1.5" />
                </svg>
                <span>Grid</span>
              </button>

              <button
                type="button"
                aria-label="List"
                aria-pressed={viewType === 'list'}
                className={`segmented-btn ${viewType === 'list' ? 'is-active' : ''}`}
                onClick={() => onChangeViewType('list')}
                title="List view"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="8" y1="6" x2="21" y2="6" />
                  <line x1="8" y1="12" x2="21" y2="12" />
                  <line x1="8" y1="18" x2="21" y2="18" />
                  <line x1="3" y1="6" x2="3.01" y2="6" />
                  <line x1="3" y1="12" x2="3.01" y2="12" />
                  <line x1="3" y1="18" x2="3.01" y2="18" />
                </svg>
                <span>List</span>
              </button>

              <button
                type="button"
                aria-label="Board"
                aria-pressed={viewType === 'board'}
                className={`segmented-btn ${viewType === 'board' ? 'is-active' : ''}`}
                onClick={() => onChangeViewType('board')}
                title="Board view"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="5" height="18" rx="1" />
                  <rect x="10.5" y="3" width="5" height="12" rx="1" />
                  <rect x="18" y="3" width="5" height="15" rx="1" />
                </svg>
                <span>Board</span>
              </button>
            </div>

            {onToggleShowSystemPorts && (
              <SystemPortsChip
                count={systemPortsCount}
                shown={showSystemPorts}
                onToggle={onToggleShowSystemPorts}
              />
            )}

            {isPhone && (
              <button
                type="button"
                className={`btn-secondary btn-sm${mobileFiltersOpen ? ' is-active' : ''}`}
                aria-expanded={mobileFiltersOpen}
                onClick={() => setMobileFiltersOpen((v) => !v)}
              >
                <span>Filters</span>
              </button>
            )}
          </div>
        </div>

        {(!isPhone || mobileFiltersOpen) && (
          <div className={isPhone ? 'services-toolbar-row svc-filter-sheet' : 'services-toolbar-row'}>
            <div className="services-toolbar-group">

            {/* Source Filter */}
            <Dropdown
              open={sourceOpen}
              onOpenChange={setSourceOpen}
              align="left"
              ariaLabel="Source filter"
              trigger={({ isOpen, toggle }) => (
                <button
                  type="button"
                  className={`btn-secondary btn-sm ${sourceFilter ? 'is-active' : ''}`}
                  aria-expanded={isOpen}
                  onClick={toggle}
                >
                  <span>Source{sourceFilter ? `: ${sourceLabel}` : ''}</span>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              )}
            >
              {({ close }) =>
                SOURCE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value || 'all'}
                    type="button"
                    className={`dropdown-item ${sourceFilter === opt.value ? 'is-active' : ''}`}
                    onClick={() => {
                      onChangeSourceFilter(opt.value);
                      close();
                    }}
                  >
                    <span>{opt.label}</span>
                    {sourceFilter === opt.value && <Icon name="check" size={13} />}
                  </button>
                ))
              }
            </Dropdown>

            {/* Status Filter */}
            <Dropdown
              open={statusOpen}
              onOpenChange={setStatusOpen}
              align="left"
              ariaLabel="Status filter"
              trigger={({ isOpen, toggle }) => (
                <button
                  type="button"
                  className={`btn-secondary btn-sm ${statusFilter ? 'is-active' : ''}`}
                  aria-expanded={isOpen}
                  onClick={toggle}
                >
                  <span>Status{statusFilter ? `: ${statusLabel}` : ''}</span>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              )}
            >
              {({ close }) =>
                STATUS_OPTIONS.map((opt) => (
                  <button
                    key={opt.value || 'all'}
                    type="button"
                    className={`dropdown-item ${statusFilter === opt.value ? 'is-active' : ''}`}
                    onClick={() => {
                      onChangeStatusFilter(opt.value);
                      close();
                    }}
                  >
                    <span>{opt.label}</span>
                    {statusFilter === opt.value && <Icon name="check" size={13} />}
                  </button>
                ))
              }
            </Dropdown>

            {/* Optional Category Filter */}
            {categories && onChangeCategoryFilter && (
              <Dropdown
                open={categoryOpen}
                onOpenChange={setCategoryOpen}
                align="left"
                ariaLabel="Category filter"
                trigger={({ isOpen, toggle }) => (
                  <button
                    type="button"
                    className={`btn-secondary btn-sm ${categoryFilter ? 'is-active' : ''}`}
                    aria-expanded={isOpen}
                    onClick={toggle}
                  >
                    <span>Category{categoryFilter ? `: ${activeCatName || categoryFilter}` : ''}</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                )}
              >
                {({ close }) => (
                  <>
                    <button
                      type="button"
                      className={`dropdown-item ${!categoryFilter ? 'is-active' : ''}`}
                      onClick={() => {
                        onChangeCategoryFilter('');
                        close();
                      }}
                    >
                      <span>All Categories</span>
                      {!categoryFilter && <Icon name="check" size={13} />}
                    </button>
                    {categories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        className={`dropdown-item ${categoryFilter === cat.id ? 'is-active' : ''}`}
                        onClick={() => {
                          onChangeCategoryFilter(cat.id);
                          close();
                        }}
                      >
                        <span>{cat.name}</span>
                        {categoryFilter === cat.id && <Icon name="check" size={13} />}
                      </button>
                    ))}
                  </>
                )}
              </Dropdown>
            )}

            {/* Tag Filter */}
            <Dropdown
              open={tagOpen}
              onOpenChange={setTagOpen}
              align="left"
              ariaLabel="Tag filter"
              trigger={({ isOpen, toggle }) => (
                <button
                  type="button"
                  className={`btn-secondary btn-sm ${tagFilter ? 'is-active' : ''}`}
                  aria-expanded={isOpen}
                  onClick={toggle}
                >
                  <span>Tag{tagFilter ? `: ${tagFilter}` : ''}</span>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              )}
            >
              {({ close }) => (
                <>
                  <button
                    type="button"
                    className={`dropdown-item ${tagFilter === '' ? 'is-active' : ''}`}
                    onClick={() => {
                      onChangeTagFilter('');
                      close();
                    }}
                  >
                    <span>All Tags</span>
                    {tagFilter === '' && <Icon name="check" size={13} />}
                  </button>
                  {tags.length === 0 ? (
                    <div className="dropdown-item" aria-disabled="true">
                      <span>No tags yet</span>
                    </div>
                  ) : (
                    tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className={`dropdown-item ${tagFilter === tag ? 'is-active' : ''}`}
                        onClick={() => {
                          onChangeTagFilter(tag);
                          close();
                        }}
                      >
                        <span>{tag}</span>
                        {tagFilter === tag && <Icon name="check" size={13} />}
                      </button>
                    ))
                  )}
                </>
              )}
            </Dropdown>

            {/* Sort */}
            <Dropdown
              open={sortOpen}
              onOpenChange={setSortOpen}
              align="left"
              ariaLabel="Sort options"
              trigger={({ isOpen, toggle }) => (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  aria-expanded={isOpen}
                  onClick={toggle}
                >
                  <span>Sort: {sortLabel}</span>
                  <span className="mono-num" aria-hidden="true">
                    {sortDir === 'asc' ? '↑' : '↓'}
                  </span>
                </button>
              )}
            >
              {({ close }) => (
                <>
                  {SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`dropdown-item ${sortBy === opt.value ? 'is-active' : ''}`}
                      onClick={() => {
                        onChangeSort(opt.value, sortDir);
                        close();
                      }}
                    >
                      <span>{opt.label}</span>
                      {sortBy === opt.value && <Icon name="check" size={13} />}
                    </button>
                  ))}
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      onChangeSort(sortBy, sortDir === 'asc' ? 'desc' : 'asc');
                      close();
                    }}
                  >
                    <span>Direction: {sortDir === 'asc' ? 'Ascending' : 'Descending'}</span>
                  </button>
                </>
              )}
            </Dropdown>

            {/* Group (hidden on Board view since Board is already grouped by category) */}
            {!isBoard && (
              <Dropdown
                open={groupOpen}
                onOpenChange={setGroupOpen}
                align="left"
                ariaLabel="Group options"
                trigger={({ isOpen, toggle }) => (
                  <button
                    type="button"
                    className={`btn-secondary btn-sm ${groupBy !== 'none' ? 'is-active' : ''}`}
                    aria-expanded={isOpen}
                    onClick={toggle}
                  >
                    <span>Group: {groupLabel}</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                )}
              >
                {({ close }) =>
                  GROUP_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`dropdown-item ${groupBy === opt.value ? 'is-active' : ''}`}
                      onClick={() => {
                        onChangeGroupBy(opt.value);
                        close();
                      }}
                    >
                      <span>{opt.label}</span>
                      {groupBy === opt.value && <Icon name="check" size={13} />}
                    </button>
                  ))
                }
              </Dropdown>
            )}

            {/* Saved Views Dropdown */}
            {hasSavedViews && (
              <Dropdown
                open={viewsOpen}
                onOpenChange={setViewsOpen}
                align="left"
                ariaLabel="Saved views"
                trigger={({ isOpen, toggle }) => (
                  <button
                    type="button"
                    className={`btn-secondary btn-sm ${activeViewId !== 'all' ? 'is-active' : ''}`}
                    aria-expanded={isOpen}
                    onClick={toggle}
                  >
                    <span>Views: {activeViewName}</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                )}
              >
                {({ close }) => (
                  <>
                    {allViews.map((v) => {
                      const isCustom = !DEFAULT_VIEW_IDS.has(v.id);
                      const isActive = activeViewId === v.id;
                      return (
                        <div key={v.id} className="services-toolbar-group">
                          <button
                            type="button"
                            className={`dropdown-item ${isActive ? 'is-active' : ''}`}
                            onClick={() => {
                              onSelectView?.(v.id);
                              close();
                            }}
                          >
                            <span>{v.name}</span>
                            {isActive && <Icon name="check" size={13} />}
                          </button>
                          {isCustom && !readOnly && onDeleteView && (
                            <button
                              type="button"
                              className="btn-icon btn-xs is-ghost"
                              aria-label={`Delete view ${v.name}`}
                              title={`Delete ${v.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                close();
                                setPendingDeleteView(v);
                              }}
                            >
                              <Icon name="trash" size={12} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {!readOnly && onSaveCurrentView && (
                      <>
                        <div className="dropdown-divider" />
                        <button
                          type="button"
                          className="dropdown-item"
                          onClick={() => {
                            close();
                            setShowSaveModal(true);
                          }}
                        >
                          <span>Save Current View…</span>
                        </button>
                      </>
                    )}
                  </>
                )}
              </Dropdown>
            )}
          </div>

          <div className="services-toolbar-group">
            <button
              type="button"
              className={`filter-chip ${showHidden ? 'is-active' : ''}`}
              aria-pressed={showHidden}
              onClick={onToggleShowHidden}
              title="Toggle hidden services"
            >
              <Icon name="eye" size={13} />
              <span>Show Hidden</span>
              {hiddenCount > 0 && <span className="mono-num">({hiddenCount})</span>}
            </button>

            {!isBoard && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onChangeDensity(density === 'compact' ? 'comfy' : 'compact')}
                title={`Switch to ${density === 'compact' ? 'comfy' : 'compact'} density`}
                aria-label={`Density: ${density}`}
              >
                <span>{density === 'compact' ? 'Compact' : 'Comfy'}</span>
              </button>
            )}

            {showCustomize && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={onToggleCustomize}
                aria-label="Customize columns"
                title="Customize visible columns"
              >
                <span>Customize</span>
              </button>
            )}
          </div>
        </div>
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
            <form onSubmit={handleSaveSubmit}>
              <div className="modal-body">
                <p className="field-hint">
                  Save current filters, sort order, and column visibility as a preset.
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
