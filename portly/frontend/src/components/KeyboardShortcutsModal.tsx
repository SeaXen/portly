import React from 'react';
import { Icon } from './Icon';
import { useFocusTrap } from '../hooks/useFocusTrap';

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SHORTCUTS = [
  { key: '/', desc: 'Quick focus search input' },
  { key: 'Ctrl + K / ⌘ + K', desc: 'Open Command Palette' },
  { key: 'Shift + K', desc: 'Toggle Kiosk / Wall display mode' },
  { key: 'g then h', desc: 'Go to Home' },
  { key: 'g then s', desc: 'Go to Services' },
  { key: 'g then c', desc: 'Go to Conflicts' },
  { key: 'g then a', desc: 'Go to Activity' },
  { key: 'g then t', desc: 'Switch to Table view' },
  { key: 'g then g', desc: 'Switch to Grid view' },
  { key: 'g then b', desc: 'Switch to Board view' },
  { key: 'g then l', desc: 'Switch to List view' },
  { key: 'Esc', desc: 'Close any open modal, dialog, or drawer' },
  { key: '?', desc: 'Show this keyboard shortcuts cheatsheet' },
];

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({ isOpen, onClose }) => {
  const containerRef = useFocusTrap<HTMLDivElement>(isOpen, onClose);
  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        className="modal-content"
        style={{ maxWidth: 480 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h3 id="shortcuts-title" className="drawer-title">
            Keyboard Shortcuts
          </h3>
          <button type="button" className="btn-icon btn-sm" onClick={onClose} aria-label="Close">
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="modal-body">
          <div className="inspector-kv-list">
            {SHORTCUTS.map((s) => (
              <div key={s.key} className="inspector-kv-row">
                <span className="inspector-kv-key">{s.desc}</span>
                <kbd className="kbd">{s.key}</kbd>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
