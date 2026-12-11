import React from 'react';
import { useToast } from '../components/Toast';
import type { AppItem } from '../types';
import { AppGlyph } from './AppGlyph';
import type { AppGroup } from './types';

export function statusAriaLabel(status: AppItem['status'], latencyMs?: number): string {
  if (status === 'conflict') return 'Conflict';
  if (status === 'down') return 'Down';
  if (status === 'up') {
    if (typeof latencyMs === 'number' && latencyMs > 800) return `Running (slow ${Math.round(latencyMs)} ms)`;
    return 'Running';
  }
  return 'Unknown';
}

export interface AppTileProps {
  group: AppGroup;
  onOpen: (group: AppGroup) => void;
  onSelect: (group: AppGroup) => void;
  onTogglePin?: (group: AppGroup) => void;
  iconSize?: number;
  variant?: 'card' | 'row' | 'dock' | 'compact';
  className?: string;
}

export const AppTile: React.FC<AppTileProps> = ({
  group,
  onOpen,
  onSelect,
  iconSize = 48,
  variant = 'card',
  className = '',
}) => {
  const { success, error } = useToast();
  const { primary, apps, status } = group;
  const extraCount = apps.length - 1;
  const isWeb = primary.is_web !== false && Boolean(primary.open_url);
  const hostForCopy =
    primary.host ||
    (primary.bind && primary.bind !== '0.0.0.0' && primary.bind !== '::' ? primary.bind : 'localhost');
  const address = primary.port > 0 ? `${hostForCopy}:${primary.port}` : hostForCopy;
  const dotLabel = statusAriaLabel(status, primary.health_latency_ms);
  const isSlow = status === 'up' && typeof primary.health_latency_ms === 'number' && primary.health_latency_ms > 800;

  const handleActionClick = async () => {
    if (isWeb) {
      onOpen(group);
      return;
    }
    try {
      await navigator.clipboard?.writeText(address);
      success(`Copied ${address}`);
    } catch {
      error('Could not copy address');
    }
  };

  return (
    <article className={`app-tile app-tile--${variant} ${className}`.trim()}>
      <button
        type="button"
        className="app-tile-trigger"
        aria-label={`Details for ${group.name}`}
        onClick={() => onSelect(group)}
      >
        <AppGlyph
          name={group.name}
          icon={primary.icon}
          appId={primary.id}
          tryFavicon={primary.is_web === true}
          size={iconSize}
          radius={Math.max(8, Math.round(iconSize * 0.25))}
        />
        <div className="app-tile-meta">
          <div className="app-tile-title-row">
            <span
              className={`app-tile-dot is-${isSlow ? 'slow' : status}`}
              role="img"
              aria-label={dotLabel}
              title={dotLabel}
            />
            <span className="app-tile-name">{group.name}</span>
          </div>
          <div className="app-tile-sub mono-num">
            <span>{primary.port > 0 ? `:${primary.port}` : 'No port'}</span>
            {extraCount > 0 && <span className="app-tile-extra">+{extraCount}</span>}
          </div>
        </div>
      </button>
      <button
        type="button"
        className={isWeb ? 'app-tile-action is-open' : 'app-tile-action is-copy'}
        aria-label={isWeb ? `Open ${group.name}` : `Copy address for ${group.name}`}
        onClick={() => void handleActionClick()}
      >
        {isWeb ? 'OPEN' : 'Copy address'}
      </button>
    </article>
  );
};
