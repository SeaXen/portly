import React from 'react';
import { Icon } from './Icon';

export type EmptyStateVariant = 'loading' | 'filtered' | 'empty';

interface EmptyStateProps {
  variant?: EmptyStateVariant;
  title?: string;
  message?: string;
  onResetFilters?: () => void;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  variant = 'empty',
  title,
  message,
  onResetFilters,
  actionLabel,
  onAction,
}) => {
  if (variant === 'loading') {
    return (
      <div className="empty-state" role="status" aria-busy="true">
        <div className="empty-state-icon">
          <Icon name="refresh" size={18} className="spin" />
        </div>
        <div className="empty-state-title">{title ?? 'Discovering services…'}</div>
        <p className="empty-state-desc">
          {message ?? 'Scanning listening ports and Docker containers on this host.'}
        </p>
        <div className="empty-state-desc" aria-hidden="true">
          <div className="skeleton skeleton-line" />
        </div>
      </div>
    );
  }

  if (variant === 'filtered') {
    return (
      <div className="empty-state">
        <div className="empty-state-icon">
          <Icon name="info" size={18} />
        </div>
        <div className="empty-state-title">{title ?? 'No matching services'}</div>
        <p className="empty-state-desc">
          {message ?? 'No listening ports or applications match the current search and filters.'}
        </p>
        <div className="empty-state-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={onResetFilters}
          >
            Reset filters
          </button>
        </div>
      </div>
    );
  }

  const resolvedActionLabel = actionLabel ?? (onAction ? 'Add your first app' : undefined);

  return (
    <div className="empty-state">
      <div className="empty-state-icon">
        <Icon name="anchor" size={18} />
      </div>
      <div className="empty-state-title">{title ?? 'Nothing to show'}</div>
      <p className="empty-state-desc">
        {message ?? 'No listening ports or applications have been discovered yet.'}
      </p>
      {resolvedActionLabel && onAction && (
        <div className="empty-state-actions">
          <button type="button" className="btn-secondary" onClick={onAction}>
            {resolvedActionLabel}
          </button>
        </div>
      )}
    </div>
  );
};
