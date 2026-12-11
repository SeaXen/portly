import React, { useState } from 'react';
import { api } from '../api';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { Category } from '../types';
import { BrandMark } from './BrandMark';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { useToast } from './Toast';

export interface SidebarProps {
  activeNav: string;
  onSelectNav: (nav: string) => void;
  categories: Category[];
  selectedCategory: string | null;
  onSelectCategory: (catId: string | null) => void;
  onNewCategoryClick: () => void;
  onEditCategory?: (cat: Category) => void;
  onDeleteCategory?: (catId: string) => void | Promise<void>;
  conflictCount: number;
  safeMode: boolean;
  onToggleSafeMode: (newVal: boolean, autoRelockSec?: number) => void;
  unlockCountdown?: number | null;
  onOpenSettings?: () => void;
  onOpenUserManagement?: () => void;
  user?: { username?: string; role?: string } | null;
  readOnly?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

const PRIMARY_NAV_ITEMS = [
  { id: 'home', label: 'Home' },
  { id: 'services', label: 'Services' },
  { id: 'stacks', label: 'Stacks' },
  { id: 'conflicts', label: 'Conflicts' },
  { id: 'activity', label: 'Activity' },
] as const;

function NavGlyph({ id }: { id: (typeof PRIMARY_NAV_ITEMS)[number]['id'] }) {
  switch (id) {
    case 'home':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
      );
    case 'services':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 10h18M3 15h18M9 4v16" />
        </svg>
      );
    case 'stacks':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polygon points="12 2 2 7 12 12 22 7 12 2" />
          <polyline points="2 17 12 22 22 17" />
          <polyline points="2 12 12 17 22 12" />
        </svg>
      );
    case 'conflicts':
      return <Icon name="warning" size={16} />;
    case 'activity':
      return <Icon name="clock" size={16} />;
  }
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeNav,
  onSelectNav,
  categories,
  selectedCategory,
  onSelectCategory,
  onNewCategoryClick,
  onEditCategory,
  onDeleteCategory,
  conflictCount,
  safeMode,
  onToggleSafeMode,
  unlockCountdown,
  onOpenSettings,
  onOpenUserManagement,
  user,
  readOnly = false,
  collapsed: controlledCollapsed,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
}) => {
  const { error: toastError } = useToast();
  const [internalCollapsed, setInternalCollapsed] = useState(false);
  const [categoriesCollapsed, setCategoriesCollapsed] = useState(false);
  const [showSafeModeModal, setShowSafeModeModal] = useState(false);
  const [autoRelockDuration, setAutoRelockDuration] = useState<number>(300);
  const [pendingDeleteCat, setPendingDeleteCat] = useState<Category | null>(null);
  const [deletingCategory, setDeletingCategory] = useState(false);
  const safeModalRef = useFocusTrap<HTMLDivElement>(showSafeModeModal, () => setShowSafeModeModal(false));

  const isCollapsed = controlledCollapsed ?? internalCollapsed;
  const canManageUsers = !readOnly && (!user || user.role === 'admin');

  const handleToggleCollapse = () => {
    if (onToggleCollapse) {
      onToggleCollapse();
    } else {
      setInternalCollapsed((prev) => !prev);
    }
  };

  const handleSafeModeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (readOnly) return;
    const targetVal = e.target.checked;
    if (!targetVal) {
      setShowSafeModeModal(true);
    } else {
      onToggleSafeMode(true);
    }
  };

  const confirmUnlockSafeMode = () => {
    setShowSafeModeModal(false);
    onToggleSafeMode(false, autoRelockDuration > 0 ? autoRelockDuration : undefined);
  };

  const confirmDeleteCategory = async () => {
    if (!pendingDeleteCat || deletingCategory) return;
    const cat = pendingDeleteCat;
    setDeletingCategory(true);
    try {
      if (onDeleteCategory) {
        await onDeleteCategory(cat.id);
      } else {
        await api.deleteCategory(cat.id);
      }
      if (selectedCategory === cat.id) {
        onSelectCategory(null);
      }
      setPendingDeleteCat(null);
    } catch (err: any) {
      toastError(err?.message || `Failed to delete category "${cat.name}".`);
    } finally {
      setDeletingCategory(false);
    }
  };

  const handleNavClick = (navId: string) => {
    onSelectNav(navId);
    onSelectCategory(null);
    onCloseMobile?.();
  };

  const handleCategoryClick = (catId: string) => {
    const isServiceView = activeNav === 'home' || activeNav === 'services' || activeNav === 'ports';
    if (!isServiceView) {
      onSelectNav('services');
    }
    onSelectCategory(selectedCategory === catId ? null : catId);
    onCloseMobile?.();
  };

  const isNavActive = (id: string) => {
    if (selectedCategory !== null) return false;
    if (id === 'services') return activeNav === 'services' || activeNav === 'ports';
    if (id === 'activity') return activeNav === 'activity' || activeNav === 'history';
    return activeNav === id;
  };

  const sidebarClasses = [
    'app-sidebar',
    isCollapsed ? 'is-collapsed' : '',
    mobileOpen ? 'is-mobile-open' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      {mobileOpen && (
        <div
          className="sidebar-mobile-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside className={sidebarClasses} aria-label="Sidebar">
        {/* Top Row: Brand & Rail Toggle */}
        <div className="sidebar-top-row">
          <button
            type="button"
            className="sidebar-brand-btn"
            onClick={() => handleNavClick('home')}
            title="Portly Home"
          >
            <span className="sidebar-brand-mark">
              <BrandMark size={18} />
            </span>
            <span className="sidebar-brand-name sidebar-hide-collapsed">Portly</span>
          </button>

          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={handleToggleCollapse}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {isCollapsed ? (
                <polyline points="9 18 15 12 9 6" />
              ) : (
                <polyline points="15 18 9 12 15 6" />
              )}
            </svg>
          </button>
        </div>

        {/* 5 Primary Navigation Destinations */}
        <nav className="sidebar-nav-group" aria-label="Primary navigation">
          {PRIMARY_NAV_ITEMS.map((item) => {
            const active = isNavActive(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-label={isCollapsed ? item.label : undefined}
                aria-current={active ? 'page' : undefined}
                className={`sidebar-nav-item${active ? ' is-active' : ''}`}
                onClick={() => handleNavClick(item.id)}
                title={isCollapsed ? item.label : undefined}
              >
                <NavGlyph id={item.id} />
                <span className="sidebar-nav-label sidebar-hide-collapsed">{item.label}</span>
                {item.id === 'conflicts' && conflictCount > 0 && (
                  <span className="sidebar-nav-badge sidebar-hide-collapsed">{conflictCount}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Categories Section (Single + Category button) */}
        <div className="sidebar-section">
          <div className="sidebar-section-header">
            <button
              type="button"
              className="btn-ghost btn-xs sidebar-hide-collapsed"
              aria-expanded={!categoriesCollapsed}
              aria-label={categoriesCollapsed ? 'Expand categories' : 'Collapse categories'}
              onClick={() => setCategoriesCollapsed((prev) => !prev)}
            >
              <span>Categories</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {categoriesCollapsed ? (
                  <polyline points="9 18 15 12 9 6" />
                ) : (
                  <polyline points="6 9 12 15 18 9" />
                )}
              </svg>
            </button>
            {!readOnly && (
              <button
                type="button"
                className="btn-icon btn-xs is-ghost"
                onClick={onNewCategoryClick}
                title="Create new category"
                aria-label="Create new category"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
            )}
          </div>

          {!categoriesCollapsed && (
            <div className="sidebar-cat-scroll">
              {categories.map((cat) => {
                const isSelected = selectedCategory === cat.id;
                const catColor = cat.color || 'var(--accent)';
                const canDelete = !readOnly && cat.id !== 'uncategorized';
                const canEdit = !readOnly && Boolean(onEditCategory) && cat.id !== 'uncategorized';

                return (
                  <div
                    key={cat.id}
                    className={`sidebar-cat-row${isSelected ? ' is-active' : ''}`}
                  >
                    <button
                      type="button"
                      className="sidebar-cat-trigger"
                      onClick={() => handleCategoryClick(cat.id)}
                      title={cat.name}
                    >
                      <span
                        className="sidebar-cat-indicator"
                        style={{ backgroundColor: catColor }}
                      />
                      <span className="sidebar-cat-label sidebar-hide-collapsed">{cat.name}</span>
                      <span className="sidebar-cat-count sidebar-hide-collapsed">
                        {cat.count ?? 0}
                      </span>
                    </button>

                    {canEdit && (
                      <button
                        type="button"
                        className="sidebar-cat-edit-btn sidebar-hide-collapsed"
                        aria-label={`Edit category ${cat.name}`}
                        title={`Edit ${cat.name}`}
                        onClick={() => onEditCategory?.(cat)}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z" />
                        </svg>
                      </button>
                    )}

                    {canDelete && (
                      <button
                        type="button"
                        className="sidebar-cat-delete-btn sidebar-hide-collapsed"
                        aria-label={`Delete category ${cat.name}`}
                        title={`Delete ${cat.name}`}
                        onClick={() => setPendingDeleteCat(cat)}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Persistent Footer: Safe Mode pill, Settings, Users */}
        <div className="sidebar-footer">
          <div
            className={`sidebar-safe-status${!safeMode ? ' is-unlocked' : ''}`}
            title={safeMode ? 'Safe Mode: Mutations locked' : 'Safe Mode: Actions unlocked'}
          >
            <div className="sidebar-safe-meta">
              <Icon
                name="lock"
                size={14}
                color={safeMode ? 'var(--success)' : 'var(--warning)'}
              />
              <div className="sidebar-hide-collapsed">
                <div>Safe Mode</div>
                <div className="text-muted mono-num">
                  {safeMode
                    ? 'Locked'
                    : unlockCountdown != null
                      ? `${Math.floor(unlockCountdown / 60)}:${String(unlockCountdown % 60).padStart(2, '0')}`
                      : 'Unlocked'}
                </div>
              </div>
            </div>
            <label className="portly-toggle sidebar-hide-collapsed">
              <input
                type="checkbox"
                aria-label="Toggle Safe Mode"
                checked={safeMode}
                disabled={readOnly}
                onChange={handleSafeModeChange}
              />
              <span className="toggle-slider" />
            </label>
          </div>

          <button
            type="button"
            className="sidebar-user-btn"
            onClick={() => {
              onOpenSettings?.();
              onCloseMobile?.();
            }}
            aria-label={isCollapsed ? 'Settings' : undefined}
            title={isCollapsed ? 'Settings' : undefined}
          >
            <span className="sidebar-safe-meta">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              <span className="sidebar-hide-collapsed">Settings</span>
            </span>
          </button>

          {canManageUsers && (
            <button
              type="button"
              className="sidebar-user-btn"
              onClick={() => {
                onOpenUserManagement?.();
                onCloseMobile?.();
              }}
              aria-label={isCollapsed ? 'Users' : undefined}
              title={isCollapsed ? 'Users' : undefined}
            >
              <span className="sidebar-safe-meta">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
                <span className="sidebar-hide-collapsed">Users</span>
              </span>
              {user?.username && (
                <span className="badge badge-neutral sidebar-hide-collapsed">{user.username}</span>
              )}
            </button>
          )}
        </div>
      </aside>

      {/* Safe Mode Unlock Confirmation Modal */}
      {showSafeModeModal && (
        <div className="confirm-backdrop" onClick={() => setShowSafeModeModal(false)}>
          <div
            ref={safeModalRef}
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sidebar-safe-unlock-title"
            aria-describedby="sidebar-safe-unlock-desc"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="sidebar-safe-unlock-title" className="confirm-title">
              Disable Safe Mode?
            </h3>
            <p id="sidebar-safe-unlock-desc" className="confirm-message">
              Turning off Safe Mode allows starting/stopping services, killing processes, and
              recreating containers on your host machine.
            </p>

            <div className="panel panel-body">
              <fieldset className="field-group">
                <legend className="field-label">Auto-Relock Protection</legend>
                <label className="sidebar-safe-meta">
                  <input
                    type="radio"
                    name="relock"
                    checked={autoRelockDuration === 300}
                    onChange={() => setAutoRelockDuration(300)}
                  />
                  <span>Unlock for 5 minutes (Recommended)</span>
                </label>
                <label className="sidebar-safe-meta">
                  <input
                    type="radio"
                    name="relock"
                    checked={autoRelockDuration === 900}
                    onChange={() => setAutoRelockDuration(900)}
                  />
                  <span>Unlock for 15 minutes</span>
                </label>
                <label className="sidebar-safe-meta">
                  <input
                    type="radio"
                    name="relock"
                    checked={autoRelockDuration === 0}
                    onChange={() => setAutoRelockDuration(0)}
                  />
                  <span>Stay unlocked indefinitely</span>
                </label>
              </fieldset>
            </div>

            <div className="confirm-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowSafeModeModal(false)}
              >
                Keep Locked
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={confirmUnlockSafeMode}
              >
                Disable Safe Mode
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Category ConfirmDialog */}
      <ConfirmDialog
        isOpen={Boolean(pendingDeleteCat)}
        title="Delete Category?"
        message={
          pendingDeleteCat
            ? `Delete "${pendingDeleteCat.name}"? Services in this category will move to Uncategorized.`
            : ''
        }
        confirmLabel="Delete Category"
        isDanger={true}
        onConfirm={() => void confirmDeleteCategory()}
        onCancel={() => setPendingDeleteCat(null)}
      />
    </>
  );
};
