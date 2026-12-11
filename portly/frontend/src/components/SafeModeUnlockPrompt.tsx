import React, { useState } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { PendingSafeModeAction } from '../hooks/useSafeMode';
import { Icon } from './Icon';

export interface SafeModeUnlockPromptProps {
  pendingAction: PendingSafeModeAction | null;
  onUnlockAndProceed: (autoRelockSec?: number) => void | Promise<void>;
  onCancel: () => void;
  isOpen?: boolean;
}

export const SafeModeUnlockPrompt: React.FC<SafeModeUnlockPromptProps> = ({
  pendingAction,
  onUnlockAndProceed,
  onCancel,
  isOpen,
}) => {
  const open = isOpen !== undefined ? isOpen : Boolean(pendingAction);
  const [submitting, setSubmitting] = useState(false);
  const dialogRef = useFocusTrap<HTMLDivElement>(open, onCancel);

  if (!open || !pendingAction) return null;

  const handleProceed = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onUnlockAndProceed(300);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="confirm-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="safe-unlock-title"
        aria-describedby="safe-unlock-desc"
        className="confirm-dialog"
      >
        <div className="sidebar-safe-meta">
          <span className="badge badge-warning">
            <Icon name="lock" size={12} />
            Safe Mode
          </span>
          <h3 id="safe-unlock-title" className="confirm-title">
            Safe Mode is Locked
          </h3>
        </div>
        <p id="safe-unlock-desc" className="confirm-message">
          Unlock Safe Mode temporarily for 5 minutes to proceed with{' '}
          <strong>{pendingAction.label}</strong>? It will automatically re-lock afterward.
        </p>
        <div className="confirm-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={onCancel}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`btn-primary${submitting ? ' is-loading' : ''}`}
            onClick={handleProceed}
            disabled={submitting}
          >
            {submitting ? 'Unlocking…' : 'Unlock Safe Mode (5 min) & Proceed'}
          </button>
        </div>
      </div>
    </div>
  );
};
