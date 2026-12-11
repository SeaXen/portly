import React from 'react';
import { LAYOUTS } from '../layouts/registry';
import type { LayoutId } from '../layouts/types';
import { THEMES, type ThemeSetting } from '../theme/themes';

const LAYOUT_ORDER: LayoutId[] = ['a', 'b', 'c', 'd', 'e', 'f'];

const ACCENT_PRESETS = [
  { color: '#7C93FF', label: 'Indigo' },
  { color: '#34D399', label: 'Mint' },
  { color: '#F5B041', label: 'Amber' },
  { color: '#F87171', label: 'Coral' },
  { color: '#F5A3D0', label: 'Rose' },
  { color: '#88C0D0', label: 'Frost' },
];

export interface AppearancePatch {
  layout?: LayoutId;
  theme?: ThemeSetting;
  accent?: string;
  show_system_ports?: boolean;
}

export interface AppearanceSettingsProps {
  layout: LayoutId;
  theme: string;
  accent: string;
  showSystemPorts: boolean;
  onChange: (patch: AppearancePatch) => void;
  readOnly?: boolean;
}

function handleRadioArrows<T extends string>(
  e: React.KeyboardEvent,
  items: readonly T[],
  current: T,
  onSelect: (next: T) => void,
) {
  if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) return;
  e.preventDefault();
  const idx = items.indexOf(current);
  const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
  const next = items[(Math.max(0, idx) + delta + items.length) % items.length];
  onSelect(next);
}

export const AppearanceSettings: React.FC<AppearanceSettingsProps> = ({
  layout,
  theme,
  accent,
  showSystemPorts,
  onChange,
  readOnly = false,
}) => {
  const themeValues: ThemeSetting[] = [...THEMES.map((t) => t.id), 'system'];

  return (
    <div className="customize-section">
      <div className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
        Layout
      </div>
      <div
        role="radiogroup"
        aria-label="Layout style"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 'var(--space-2)',
          marginBottom: 'var(--space-4)',
        }}
      >
        {LAYOUT_ORDER.map((id) => {
          const meta = LAYOUTS[id];
          const active = layout === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={readOnly}
              className={`theme-swatch-btn${active ? ' is-active' : ''}`}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                gap: 6,
                padding: 8,
                textAlign: 'left',
                height: 'auto',
              }}
              onClick={() => onChange({ layout: id })}
              onKeyDown={(e) =>
                handleRadioArrows(e, LAYOUT_ORDER, layout, (next) => onChange({ layout: next }))
              }
            >
              <img
                src={`/layout-thumbs/${id}.svg`}
                alt=""
                width={80}
                height={52}
                style={{ width: '100%', height: 42, objectFit: 'cover', borderRadius: 4 }}
              />
              <span style={{ fontWeight: 600, fontSize: 12.5 }}>{meta.label}</span>
              <span style={{ fontSize: 11, color: 'var(--muted)', lineHeight: 1.25 }}>
                {meta.description}
              </span>
            </button>
          );
        })}
      </div>

      <div className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
        Theme
      </div>
      <div
        role="radiogroup"
        aria-label="Theme"
        className="theme-swatch-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 'var(--space-2)',
        }}
      >
        {THEMES.map((t) => {
          const active = theme === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={readOnly}
              className={`theme-swatch-btn${active ? ' is-active' : ''}`}
              style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-start' }}
              onClick={() => onChange({ theme: t.id })}
              onKeyDown={(e) =>
                handleRadioArrows(e, themeValues, theme as ThemeSetting, (next) =>
                  onChange({ theme: next }),
                )
              }
            >
              <span
                aria-hidden="true"
                style={{
                  display: 'inline-flex',
                  width: 24,
                  height: 16,
                  borderRadius: 4,
                  overflow: 'hidden',
                  border: '1px solid var(--border-strong)',
                  flexShrink: 0,
                }}
              >
                <span style={{ flex: 1, background: t.swatch[0] }} />
                <span style={{ flex: 1, background: t.swatch[1] }} />
                <span style={{ flex: 1, background: t.swatch[2] }} />
              </span>
              <span>{t.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          role="radio"
          aria-checked={theme === 'system'}
          disabled={readOnly}
          className={`theme-swatch-btn${theme === 'system' ? ' is-active' : ''}`}
          style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-start' }}
          onClick={() => onChange({ theme: 'system' })}
          onKeyDown={(e) =>
            handleRadioArrows(e, themeValues, theme as ThemeSetting, (next) =>
              onChange({ theme: next }),
            )
          }
        >
          <span>System Auto</span>
        </button>
      </div>

      <div
        className="inspector-section-title"
        style={{ marginTop: 'var(--space-4)', marginBottom: 'var(--space-2)' }}
      >
        Accent Color
      </div>
      <div className="accent-swatch-row">
        {ACCENT_PRESETS.map(({ color, label }) => (
          <button
            key={color}
            type="button"
            disabled={readOnly}
            aria-label={`Color ${label} (${color})`}
            onClick={() => onChange({ accent: color })}
            className={`accent-swatch-btn${accent.toLowerCase() === color.toLowerCase() ? ' is-active' : ''}`}
            style={{ backgroundColor: color }}
          />
        ))}
        <input
          type="color"
          aria-label="Custom accent color"
          title="Custom accent color"
          disabled={readOnly}
          value={/^#[0-9a-f]{6}$/i.test(accent) ? accent : ACCENT_PRESETS[0].color}
          onChange={(e) => onChange({ accent: e.target.value })}
          className="accent-swatch-btn"
          style={{ padding: 0, cursor: 'pointer' }}
        />
      </div>

      <label
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginTop: 'var(--space-4)',
          fontSize: 'var(--text-sm)',
          color: 'var(--text)',
          cursor: 'pointer',
          minHeight: 'var(--tap)',
        }}
      >
        <span>Show system ports (SSH, SMB, DNS)</span>
        <input
          type="checkbox"
          className="checkbox"
          disabled={readOnly}
          checked={showSystemPorts}
          onChange={(e) => onChange({ show_system_ports: e.target.checked })}
        />
      </label>
    </div>
  );
};
