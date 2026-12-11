import type { AppItem, Category } from '../types';

export type LayoutId = 'a' | 'b' | 'c' | 'd' | 'e' | 'f';

export interface AppGroup {
  id: string;
  name: string;
  apps: AppItem[];
  primary: AppItem;
  category_id: string;
  status: AppItem['status'];
}

export interface LayoutTelemetry {
  cpu?: number;
  ram?: number;
  disk?: number;
  ports?: number;
  conflicts: number;
}

export interface LayoutProps {
  groups: AppGroup[];
  categories?: Category[];
  telemetry: LayoutTelemetry;
  onOpen: (group: AppGroup) => void;
  onSelect: (group: AppGroup) => void;
  onTogglePin: (group: AppGroup) => void;
  onStart?: (group: AppGroup) => void;
  onStop?: (group: AppGroup) => void;
  onRestart?: (group: AppGroup) => void;
  density: 'comfy' | 'compact';
  initialLoading?: boolean;
  onResetFilters?: () => void;
  safeMode?: boolean;
  readOnly?: boolean;
  onRefreshApps?: () => void;
  onUnlockAndRun?: (label: string, action: () => void | Promise<void>) => void | Promise<void>;
  onAdoptApp?: (app: AppItem) => void;
}
