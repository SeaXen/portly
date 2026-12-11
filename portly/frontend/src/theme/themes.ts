export type ThemeId =
  | 'light'
  | 'dark'
  | 'oled'
  | 'midnight'
  | 'nord'
  | 'dracula'
  | 'solarized'
  | 'rose'
  | 'forest'
  | 'sunset';

export type ThemeSetting = ThemeId | 'system';

export interface ThemeDef {
  id: ThemeId;
  label: string;
  scheme: 'light' | 'dark';
  swatch: [string, string, string];
}

export const DEFAULT_THEME: ThemeId = 'dark';

export const THEMES: readonly ThemeDef[] = [
  { id: 'light', label: 'Light', scheme: 'light', swatch: ['#F6F7F9', '#FFFFFF', '#4355DB'] },
  { id: 'dark', label: 'Dark', scheme: 'dark', swatch: ['#090A0E', '#12151E', '#7C93FF'] },
  { id: 'oled', label: 'OLED Black', scheme: 'dark', swatch: ['#000000', '#0B0C10', '#7C93FF'] },
  { id: 'midnight', label: 'Midnight Blue', scheme: 'dark', swatch: ['#0B1220', '#131C30', '#4DA3FF'] },
  { id: 'nord', label: 'Nord', scheme: 'dark', swatch: ['#2E3440', '#3B4252', '#88C0D0'] },
  { id: 'dracula', label: 'Dracula', scheme: 'dark', swatch: ['#282A36', '#343746', '#BD93F9'] },
  { id: 'solarized', label: 'Solarized', scheme: 'light', swatch: ['#FDF6E3', '#EEE8D5', '#268BD2'] },
  { id: 'rose', label: 'Rosé', scheme: 'dark', swatch: ['#191724', '#26233A', '#EB6F92'] },
  { id: 'forest', label: 'Forest', scheme: 'dark', swatch: ['#0F1A14', '#18271F', '#3DDC84'] },
  { id: 'sunset', label: 'Sunset', scheme: 'dark', swatch: ['#1F1420', '#2D1C2E', '#FF8A5C'] },
] as const;

const THEME_SET = new Set<string>(THEMES.map((t) => t.id));

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === 'string' && THEME_SET.has(v);
}

const LAZY_THEME_LOADERS: Partial<Record<ThemeId, () => Promise<unknown>>> = {
  midnight: () => import('../styles/themes/midnight.css'),
  nord: () => import('../styles/themes/nord.css'),
  dracula: () => import('../styles/themes/dracula.css'),
  solarized: () => import('../styles/themes/solarized.css'),
  rose: () => import('../styles/themes/rose.css'),
  forest: () => import('../styles/themes/forest.css'),
  sunset: () => import('../styles/themes/sunset.css'),
};

const loadedThemes = new Set<ThemeId>(['light', 'dark', 'oled']);

export async function loadThemeCss(id: ThemeId): Promise<void> {
  if (loadedThemes.has(id)) return;
  const loader = LAZY_THEME_LOADERS[id];
  if (!loader) return;
  await loader();
  loadedThemes.add(id);
}
