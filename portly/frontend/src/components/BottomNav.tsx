import React, { useState } from 'react';
import { useBreakpoint } from '../hooks/useBreakpoint';
import { Icon } from './Icon';

export interface BottomNavProps {
  activeNav: string;
  onSelectNav: (nav: string) => void;
  conflictCount: number;
  onOpenSettings: () => void;
  onOpenSystem: () => void;
  onOpenUsers?: () => void;
  onOpenAddApp?: () => void;
  onToggleTheme: () => void;
  onLogout?: () => void;
  readOnly?: boolean;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeNav,
  onSelectNav,
  conflictCount,
  onOpenSettings,
  onOpenSystem,
  onOpenUsers,
  onOpenAddApp,
  onToggleTheme,
  onLogout,
  readOnly = false,
}) => {
  const bp = useBreakpoint();
  const [moreOpen, setMoreOpen] = useState(false);

  if (bp !== 'phone') {
    return null;
  }

  const goNav = (nav: string) => {
    setMoreOpen(false);
    onSelectNav(nav);
  };

  return (
    <>
      {moreOpen && (
        <div
          className="bn-more-backdrop"
          onClick={() => setMoreOpen(false)}
          role="presentation"
        >
          <div
            className="bn-more-sheet"
            role="dialog"
            aria-label="More navigation and tools"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bn-more-grid">
              <button type="button" className="bn-more-btn" onClick={() => goNav('activity')}>
                <Icon name="clock" size={16} />
                <span>Activity</span>
              </button>
              <button
                type="button"
                className="bn-more-btn"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenSettings();
                }}
              >
                <Icon name="bolt" size={16} />
                <span>Settings</span>
              </button>
              <button
                type="button"
                className="bn-more-btn"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenSystem();
                }}
              >
                <Icon name="cloud" size={16} />
                <span>System</span>
              </button>
              {!readOnly && onOpenUsers && (
                <button
                  type="button"
                  className="bn-more-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenUsers();
                  }}
                >
                  <Icon name="lock" size={16} />
                  <span>Users</span>
                </button>
              )}
              {!readOnly && onOpenAddApp && (
                <button
                  type="button"
                  className="bn-more-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenAddApp();
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  <span>Add App</span>
                </button>
              )}
              <button
                type="button"
                className="bn-more-btn"
                onClick={() => {
                  setMoreOpen(false);
                  onToggleTheme();
                }}
              >
                <Icon name="eye" size={16} />
                <span>Theme</span>
              </button>
              {onLogout && (
                <button
                  type="button"
                  className="bn-more-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    onLogout();
                  }}
                >
                  <Icon name="x" size={16} />
                  <span>Sign out</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <nav className="bottom-nav" aria-label="Mobile navigation">
        <button
          type="button"
          className={`bn-item${activeNav === 'home' ? ' is-active' : ''}`}
          aria-current={activeNav === 'home' ? 'page' : undefined}
          onClick={() => goNav('home')}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="3" y="14" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
          </svg>
          <span>Home</span>
        </button>

        <button
          type="button"
          className={`bn-item${activeNav === 'services' ? ' is-active' : ''}`}
          aria-current={activeNav === 'services' ? 'page' : undefined}
          onClick={() => goNav('services')}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="4" y1="6" x2="20" y2="6" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <line x1="4" y1="18" x2="20" y2="18" />
          </svg>
          <span>Apps</span>
        </button>

        <button
          type="button"
          className={`bn-item${activeNav === 'stacks' ? ' is-active' : ''}`}
          aria-current={activeNav === 'stacks' ? 'page' : undefined}
          onClick={() => goNav('stacks')}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polygon points="12 2 2 7 12 12 22 7 12 2" />
            <polyline points="2 12 12 17 22 12" />
            <polyline points="2 17 12 22 22 17" />
          </svg>
          <span>Stacks</span>
        </button>

        <button
          type="button"
          className={`bn-item${activeNav === 'conflicts' ? ' is-active' : ''}`}
          aria-current={activeNav === 'conflicts' ? 'page' : undefined}
          onClick={() => goNav('conflicts')}
        >
          <Icon name="warning" size={18} />
          <span>Alerts</span>
          {conflictCount > 0 && <span className="bn-badge mono-num">{conflictCount}</span>}
        </button>

        <button
          type="button"
          className={`bn-item${moreOpen ? ' is-active' : ''}`}
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((v) => !v)}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="5" cy="12" r="1.5" />
            <circle cx="12" cy="12" r="1.5" />
            <circle cx="19" cy="12" r="1.5" />
          </svg>
          <span>More</span>
        </button>
      </nav>
    </>
  );
};
