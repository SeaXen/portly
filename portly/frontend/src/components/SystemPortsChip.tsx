import React from 'react';

export interface SystemPortsChipProps {
  count: number;
  shown: boolean;
  onToggle: () => void;
}

export const SystemPortsChip: React.FC<SystemPortsChipProps> = ({ count, shown, onToggle }) => {
  if (count <= 0 && !shown) return null;
  const label = shown ? `Hide system ports (${count})` : `Show system ports (${count})`;
  return (
    <button
      type="button"
      className={`filter-chip system-ports-chip${shown ? ' is-active' : ''}`}
      aria-pressed={shown}
      onClick={onToggle}
    >
      {label}
    </button>
  );
};
