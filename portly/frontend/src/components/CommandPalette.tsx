import React, { useEffect, useState } from 'react';
import type { AppItem } from '../types';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { Icon } from './Icon';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  apps: AppItem[];
  onSelectApp: (app: AppItem) => void;
  onTriggerScan: () => void;
  onSwitchView: (vt: 'table' | 'grid' | 'list' | 'board') => void;
  onOpenAddApp: () => void;
  onToggleSafeMode: () => void;
  safeMode: boolean;
  readOnly?: boolean;
}

type PaletteAction = {
  id: string;
  title: string;
  category: string;
  adminOnly?: boolean;
  run: () => void;
};

type PaletteItem =
  | { type: 'action'; data: PaletteAction }
  | { type: 'app'; data: AppItem };

function isLaunchableHttpUrl(url?: string | null): url is string {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  apps,
  onSelectApp,
  onTriggerScan,
  onSwitchView,
  onOpenAddApp,
  onToggleSafeMode,
  safeMode,
  readOnly = false,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [confirmDisableSafeMode, setConfirmDisableSafeMode] = useState(false);

  const handleClose = () => {
    if (confirmDisableSafeMode) {
      setConfirmDisableSafeMode(false);
      return;
    }
    onClose();
  };

  const paletteRef = useFocusTrap<HTMLDivElement>(isOpen, handleClose);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDisableSafeMode(false);
      setQuery('');
      setSelectedIndex(0);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSafeModeAction = () => {
    if (readOnly) return;
    if (safeMode) {
      setConfirmDisableSafeMode(true);
    } else {
      onToggleSafeMode();
      onClose();
    }
  };

  const actions: PaletteAction[] = [
    {
      id: 'act_scan',
      title: 'Trigger Immediate Port Scan',
      category: 'Action',
      adminOnly: true,
      run: () => {
        onTriggerScan();
        onClose();
      },
    },
    {
      id: 'act_add',
      title: 'Add Custom App / Container',
      category: 'Action',
      adminOnly: true,
      run: () => {
        onOpenAddApp();
        onClose();
      },
    },
    {
      id: 'act_safe',
      title: safeMode ? 'Disable Safe Mode (Unlock mutations)' : 'Enable Safe Mode (Lock mutations)',
      category: 'Security',
      adminOnly: true,
      run: handleSafeModeAction,
    },
    {
      id: 'act_tbl',
      title: 'Switch to Table View',
      category: 'View',
      run: () => {
        onSwitchView('table');
        onClose();
      },
    },
    {
      id: 'act_grd',
      title: 'Switch to Grid View',
      category: 'View',
      run: () => {
        onSwitchView('grid');
        onClose();
      },
    },
    {
      id: 'act_brd',
      title: 'Switch to Board View',
      category: 'View',
      run: () => {
        onSwitchView('board');
        onClose();
      },
    },
    {
      id: 'act_lst',
      title: 'Switch to List View',
      category: 'View',
      run: () => {
        onSwitchView('list');
        onClose();
      },
    },
  ];

  const visibleActions = readOnly ? actions.filter((a) => !a.adminOnly) : actions;
  const normalizedQuery = query.toLowerCase();

  const filteredApps = apps
    .filter(
      (a) =>
        a.name.toLowerCase().includes(normalizedQuery) ||
        String(a.port).includes(normalizedQuery) ||
        a.source.toLowerCase().includes(normalizedQuery),
    )
    .slice(0, 8);

  const filteredActions = visibleActions.filter((act) =>
    act.title.toLowerCase().includes(normalizedQuery),
  );

  const allItems: PaletteItem[] = [
    ...filteredActions.map((act) => ({ type: 'action' as const, data: act })),
    ...filteredApps.map((a) => ({ type: 'app' as const, data: a })),
  ];

  const activateApp = (app: AppItem) => {
    if (isLaunchableHttpUrl(app.open_url)) {
      window.open(app.open_url, '_blank', 'noopener,noreferrer');
    } else {
      onSelectApp(app);
    }
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (confirmDisableSafeMode) {
      if (e.key === 'Enter') {
        e.preventDefault();
        onToggleSafeMode();
        setConfirmDisableSafeMode(false);
        onClose();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % Math.max(1, allItems.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + allItems.length) % Math.max(1, allItems.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const current = allItems[selectedIndex];
      if (!current) return;
      if (current.type === 'action') {
        current.data.run();
      } else if (e.shiftKey) {
        onSelectApp(current.data);
        onClose();
      } else {
        activateApp(current.data);
      }
    }
  };

  return (
    <div className="command-palette-backdrop" onClick={onClose}>
      <div
        ref={paletteRef}
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        onClick={(e) => e.stopPropagation()}
      >
        {confirmDisableSafeMode ? (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="Unlock Safe Mode?"
            className="modal-body"
            style={{ textAlign: 'center', padding: 'var(--space-6)' }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setConfirmDisableSafeMode(false);
              } else if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') {
                e.preventDefault();
                onToggleSafeMode();
                setConfirmDisableSafeMode(false);
                onClose();
              }
            }}
          >
            <div style={{ marginBottom: 'var(--space-3)', display: 'flex', justifyContent: 'center' }}>
              <Icon name="warning" size={32} color="var(--warning)" />
            </div>
            <div className="confirm-title" style={{ marginBottom: 'var(--space-2)' }}>
              Unlock Safe Mode?
            </div>
            <div className="confirm-message" style={{ margin: '0 auto var(--space-5)', maxWidth: 420 }}>
              Disabling Safe Mode allows mutating system actions including stopping, starting, restarting, killing host processes, and reassigning ports.
            </div>
            <div className="confirm-actions" style={{ justifyContent: 'center' }}>
              <button
                type="button"
                className="btn-secondary"
                autoFocus
                onClick={() => setConfirmDisableSafeMode(false)}
              >
                Cancel (Keep Safe Mode ON)
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => {
                  onToggleSafeMode();
                  setConfirmDisableSafeMode(false);
                  onClose();
                }}
              >
                Confirm Unlock (LIVE)
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="command-input-wrap">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ color: 'var(--muted)', flexShrink: 0 }}>
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input
                type="text"
                name="commandQuery"
                aria-label="Type a command, port, or service name"
                placeholder="Type a command, port, or service name…"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelectedIndex(0);
                }}
                onKeyDown={handleKeyDown}
                autoFocus
                autoComplete="off"
                spellCheck={false}
                className="command-input"
              />
              <kbd className="kbd">ESC</kbd>
            </div>

            <div className="command-results">
              {allItems.length === 0 ? (
                <div className="command-empty">No matching commands or services found.</div>
              ) : (
                allItems.map((item, idx) => {
                  const isSelected = idx === selectedIndex;
                  if (item.type === 'action') {
                    const act = item.data;
                    return (
                      <div
                        key={act.id}
                        className={`command-item${isSelected ? ' active is-active' : ''}`}
                        onClick={act.run}
                        onMouseEnter={() => setSelectedIndex(idx)}
                      >
                        <span>{act.title}</span>
                        <span className="command-badge">{act.category}</span>
                      </div>
                    );
                  }
                  const a = item.data;
                  const canLaunch = isLaunchableHttpUrl(a.open_url);
                  const statusTone =
                    a.status === 'unknown'
                      ? 'var(--muted)'
                      : a.status === 'up'
                        ? 'var(--success)'
                        : 'var(--danger)';

                  return (
                    <div
                      key={a.id}
                      className={`command-item${isSelected ? ' active is-active' : ''}`}
                      onClick={() => activateApp(a)}
                      onMouseEnter={() => setSelectedIndex(idx)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                        <span style={{ fontWeight: 600 }}>{a.name}</span>
                        <span className="mono-num" style={{ color: 'var(--accent-text)' }}>
                          {a.port || '—'}
                        </span>
                        <span className="drawer-subtitle">{a.source}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                        <span className="command-badge" style={{ color: statusTone }}>
                          {a.status}
                        </span>
                        {canLaunch && (
                          <button
                            type="button"
                            className="btn-ghost btn-xs"
                            aria-label={`Inspect ${a.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectApp(a);
                              onClose();
                            }}
                          >
                            Inspect
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
