import React, { useEffect } from 'react';
import type { AppGroup } from '../layouts/types';

export interface QuickActionsMenuProps {
  group: AppGroup | null;
  onClose: () => void;
  onOpen: (group: AppGroup) => void;
  onSelect: (group: AppGroup) => void;
  onTogglePin: (group: AppGroup) => void;
  onStart?: (group: AppGroup) => void;
  onStop?: (group: AppGroup) => void;
  onRestart?: (group: AppGroup) => void;
  readOnly?: boolean;
}

export const QuickActionsMenu: React.FC<QuickActionsMenuProps> = ({
  group,
  onClose,
  onOpen,
  onSelect,
  onTogglePin,
  onStart,
  onStop,
  onRestart,
  readOnly = false,
}) => {
  useEffect(() => {
    if (!group) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [group, onClose]);

  if (!group) return null;
  const { primary, status } = group;
  const isWeb = primary.is_web !== false && Boolean(primary.open_url);
  const isPinned = group.apps.some((a) => a.pinned);
  const controllable = primary.source === 'docker' || Boolean(primary.start_cmd);

  return (
    <div className="quick-actions-backdrop" onClick={onClose} role="presentation">
      <div
        className="quick-actions-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`Actions for ${group.name}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="quick-actions-header">
          <strong>{group.name}</strong>
          <span className="mono-num">
            {primary.port > 0 ? `:${primary.port}` : 'No port'}
          </span>
        </div>

        <div className="quick-actions-list">
          {isWeb && (
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                onOpen(group);
                onClose();
              }}
            >
              Open in browser
            </button>
          )}
          <button
            type="button"
            className="dropdown-item"
            onClick={() => {
              onSelect(group);
              onClose();
            }}
          >
            App details &amp; logs
          </button>
          {!readOnly && (
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                onTogglePin(group);
                onClose();
              }}
            >
              {isPinned ? 'Unpin from favorites' : 'Pin to favorites'}
            </button>
          )}
          {!readOnly && controllable && status === 'down' && onStart && (
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                onStart(group);
                onClose();
              }}
            >
              Start
            </button>
          )}
          {!readOnly && controllable && status !== 'down' && onStop && (
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                onStop(group);
                onClose();
              }}
            >
              Stop
            </button>
          )}
          {!readOnly && controllable && status !== 'down' && onRestart && (
            <button
              type="button"
              className="dropdown-item"
              onClick={() => {
                onRestart(group);
                onClose();
              }}
            >
              Restart
            </button>
          )}
          <button type="button" className="dropdown-item" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
