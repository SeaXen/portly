import React, { useState } from 'react';
import { Category } from '../types';
import { Dropdown } from './Dropdown';
import { Icon } from './Icon';

interface BulkActionBarProps {
  selectedCount: number;
  readOnly?: boolean;
  categories: Category[];
  onMoveToCategory: (categoryId: string) => void;
  onAddTag: (tag: string) => void;
  onPin: () => void;
  onUnpin?: () => void;
  onHide: () => void;
  onUnhide: () => void;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onClear: () => void;
}

export const BulkActionBar: React.FC<BulkActionBarProps> = ({
  selectedCount,
  readOnly = false,
  categories,
  onMoveToCategory,
  onAddTag,
  onPin,
  onUnpin,
  onHide,
  onUnhide,
  onStart,
  onStop,
  onRestart,
  onClear,
}) => {
  const [moveOpen, setMoveOpen] = useState(false);
  const [showTagPrompt, setShowTagPrompt] = useState(false);
  const [tagInput, setTagInput] = useState('');

  if (readOnly || selectedCount === 0) return null;

  const handleTagSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (tagInput.trim()) {
      onAddTag(tagInput.trim());
    }
    setTagInput('');
    setShowTagPrompt(false);
  };

  return (
    <div className="bulk-action-bar" role="region" aria-label="Bulk actions">
      <span className="bulk-action-bar-count">
        <strong className="mono-num">{selectedCount}</strong> selected
      </span>

      <Dropdown
        open={moveOpen}
        onOpenChange={setMoveOpen}
        align="left"
        ariaLabel="Move to category"
        trigger={({ isOpen, toggle }) => (
          <button
            type="button"
            className="btn-secondary btn-sm"
            aria-expanded={isOpen}
            onClick={toggle}
          >
            <span>Move to Category</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        )}
      >
        {({ close }) =>
          categories.map((c) => (
            <button
              key={c.id}
              type="button"
              className="dropdown-item"
              onClick={() => {
                onMoveToCategory(c.id);
                close();
              }}
            >
              <span>{c.name}</span>
            </button>
          ))
        }
      </Dropdown>

      {showTagPrompt ? (
        <form onSubmit={handleTagSubmit} className="bulk-action-bar-tag-form">
          <input
            type="text"
            name="tagInput"
            aria-label="Tag name"
            autoComplete="off"
            placeholder="e.g. staging…"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            className="input input-sm"
            autoFocus
          />
          <button type="submit" className="btn-primary btn-sm">
            Add
          </button>
          <button
            type="button"
            className="btn-icon btn-sm is-ghost"
            aria-label="Cancel adding tag"
            onClick={() => setShowTagPrompt(false)}
          >
            <Icon name="x" size={13} />
          </button>
        </form>
      ) : (
        <button type="button" className="btn-secondary btn-sm" onClick={() => setShowTagPrompt(true)}>
          Add Tag
        </button>
      )}

      <button type="button" className="btn-secondary btn-sm" onClick={onPin}>
        Pin
      </button>

      {onUnpin && (
        <button type="button" className="btn-secondary btn-sm" onClick={onUnpin}>
          Unpin
        </button>
      )}

      <button type="button" className="btn-secondary btn-sm" onClick={onHide}>
        Hide
      </button>

      <button
        type="button"
        className="btn-secondary btn-sm"
        onClick={onUnhide}
        title="Show selected ports in the dashboard again"
      >
        Unhide
      </button>

      <button type="button" className="btn-secondary btn-sm" onClick={onStart}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M7 5v14l12-7z" />
        </svg>
        <span>Start</span>
      </button>

      <button type="button" className="btn-secondary btn-sm" onClick={onStop}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="6" y="6" width="12" height="12" rx="2" />
        </svg>
        <span>Stop</span>
      </button>

      <button type="button" className="btn-secondary btn-sm" onClick={onRestart}>
        <Icon name="refresh" size={13} />
        <span>Restart</span>
      </button>

      <button
        type="button"
        className="btn-icon btn-sm is-ghost"
        aria-label="Clear selection"
        title="Clear selection"
        onClick={onClear}
      >
        <Icon name="x" size={13} />
      </button>
    </div>
  );
};
