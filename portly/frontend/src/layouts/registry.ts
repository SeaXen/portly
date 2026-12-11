import React, { lazy } from 'react';
import type { LayoutId, LayoutProps } from './types';

export const DEFAULT_LAYOUT: LayoutId = 'd';

export interface LayoutMeta {
  id: LayoutId;
  label: string;
  description: string;
  component: React.LazyExoticComponent<React.ComponentType<LayoutProps>>;
}

export const LAYOUTS: Record<LayoutId, LayoutMeta> = {
  a: {
    id: 'a',
    label: 'App Store',
    description: 'Featured cards and calm store rows',
    component: lazy(() => import('./PlaceholderLayout')),
  },
  b: {
    id: 'b',
    label: 'Dashboard',
    description: 'Live telemetry widgets above category tiles',
    component: lazy(() => import('./PlaceholderLayout')),
  },
  c: {
    id: 'c',
    label: 'Split',
    description: 'App list paired with a permanent detail pane (desktop)',
    component: lazy(() => import('./PlaceholderLayout')),
  },
  d: {
    id: 'd',
    label: 'Compact Dock',
    description: 'Dense icon grid with quick dock navigation',
    component: lazy(() => import('./PlaceholderLayout')),
  },
  e: {
    id: 'e',
    label: 'Terminal',
    description: 'Keyboard-first monospace power view',
    component: lazy(() => import('./PlaceholderLayout')),
  },
  f: {
    id: 'f',
    label: 'Glass Bento',
    description: 'Clock, system meters, and frosted app tiles',
    component: lazy(() => import('./PlaceholderLayout')),
  },
};

const VALID_LAYOUTS = new Set<string>(['a', 'b', 'c', 'd', 'e', 'f']);

export function isLayoutId(v: unknown): v is LayoutId {
  return typeof v === 'string' && VALID_LAYOUTS.has(v);
}

export function resolveLayoutId(v: unknown): LayoutId {
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (isLayoutId(s)) return s;
  }
  return DEFAULT_LAYOUT;
}
