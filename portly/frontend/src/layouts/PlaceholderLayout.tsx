import React from 'react';
import { AppTile } from './AppTile';
import type { LayoutProps } from './types';

export const PlaceholderLayout: React.FC<LayoutProps> = ({
  groups,
  onOpen,
  onSelect,
  onTogglePin,
}) => (
  <div className="app-grid-fallback" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 'var(--space-3)' }}>
    {groups.map((g) => (
      <AppTile
        key={g.id}
        group={g}
        onOpen={onOpen}
        onSelect={onSelect}
        onTogglePin={onTogglePin}
      />
    ))}
  </div>
);

export default PlaceholderLayout;
