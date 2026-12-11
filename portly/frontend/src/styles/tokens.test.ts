import { describe, expect, it } from 'vitest';

const fsSpecifier = 'node:fs';
const pathSpecifier = 'node:path';
const urlSpecifier = 'node:url';

const fs = (await import(/* @vite-ignore */ fsSpecifier)) as {
  existsSync: (path: string) => boolean;
  readFileSync: (path: string, encoding: string) => string;
};
const path = (await import(/* @vite-ignore */ pathSpecifier)) as {
  dirname: (p: string) => string;
  resolve: (...paths: string[]) => string;
};
const { fileURLToPath } = (await import(/* @vite-ignore */ urlSpecifier)) as {
  fileURLToPath: (url: string) => string;
};

const stylesDir = path.dirname(fileURLToPath(import.meta.url));

function readStyle(file: string): string | null {
  const fullPath = path.resolve(stylesDir, file);
  return fs.existsSync(fullPath) ? fs.readFileSync(fullPath, 'utf8') : null;
}

function extractRuleBlock(css: string, selectorStart: string): string {
  const idx = css.indexOf(selectorStart);
  if (idx === -1) return '';
  const openBrace = css.indexOf('{', idx);
  if (openBrace === -1) return '';
  let depth = 0;
  for (let i = openBrace; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(openBrace + 1, i);
    }
  }
  return '';
}

const NEW_STYLESHEETS = [
  'tokens.css',
  'base.css',
  'shell.css',
  'components.css',
  'views.css',
  'overlays.css',
] as const;

const COMPONENT_STYLESHEETS = [
  'base.css',
  'shell.css',
  'components.css',
  'views.css',
  'overlays.css',
] as const;

const REQUIRED_PALETTE_TOKENS = [
  '--bg',
  '--surface-rail',
  '--surface-1',
  '--surface-2',
  '--surface-3',
  '--border',
  '--border-strong',
  '--text',
  '--text-secondary',
  '--muted',
  '--accent',
  '--accent-soft',
  '--on-accent',
  '--success',
  '--warning',
  '--danger',
  '--surface-code',
] as const;

describe('Portly Studio CSS tokens and modular stylesheet architecture', () => {
  it('provides all six modular stylesheet files', () => {
    for (const file of NEW_STYLESHEETS) {
      const content = readStyle(file);
      expect(content, `Missing stylesheet ${file}`).not.toBeNull();
      expect(content!.trim().length, `Empty stylesheet ${file}`).toBeGreaterThan(0);
    }
  });

  it('defines all required semantic tokens inside dark (:root/[data-theme="dark"]), light, and oled blocks in tokens.css', () => {
    const tokens = readStyle('tokens.css') ?? '';

    const darkBlock = extractRuleBlock(tokens, ':root,\n[data-theme="dark"]');
    const lightBlock = extractRuleBlock(tokens, '[data-theme="light"]');
    const oledBlock = extractRuleBlock(tokens, '[data-theme="oled"]');

    expect(darkBlock.length).toBeGreaterThan(0);
    expect(lightBlock.length).toBeGreaterThan(0);
    expect(oledBlock.length).toBeGreaterThan(0);

    for (const token of REQUIRED_PALETTE_TOKENS) {
      expect(darkBlock, `Dark theme missing ${token}`).toContain(`${token}:`);
      expect(lightBlock, `Light theme missing ${token}`).toContain(`${token}:`);
      expect(oledBlock, `OLED theme missing ${token}`).toContain(`${token}:`);
    }
  });

  it('derives Light-mode --accent from --user-accent via color-mix for guaranteed contrast', () => {
    const tokens = readStyle('tokens.css') ?? '';
    const lightBlock = extractRuleBlock(tokens, '[data-theme="light"]');
    expect(lightBlock).toContain('color-mix(in srgb, var(--user-accent, #4355DB) 72%, #0F172A)');
  });

  it('keeps vendored @font-face Inter and JetBrains Mono from /fonts/ with zero external CDNs', () => {
    const tokens = readStyle('tokens.css') ?? '';
    expect(tokens).toContain("url('/fonts/inter-latin.woff2')");
    expect(tokens).toContain("url('/fonts/jetbrains-mono-latin.woff2')");

    for (const file of NEW_STYLESHEETS) {
      const css = readStyle(file) ?? '';
      expect(css).not.toMatch(/https?:\/\//i);
    }
  });

  it('defines @keyframes spin, theme-aware scrollbars, :focus-visible ring, .mono-num, and reduced motion in base.css', () => {
    const base = readStyle('base.css') ?? '';

    expect(base).toMatch(/@keyframes\s+spin\b/);
    expect(base).toContain('::-webkit-scrollbar');
    expect(base).toContain('scrollbar-color');
    expect(base).toContain(':focus-visible');
    expect(base).toMatch(/\.mono-num\b[\s\S]*font-variant-numeric:\s*tabular-nums/);
    expect(base).toContain('prefers-reduced-motion: reduce');
    expect(base).toContain('--duration-fast: 0.01ms');
  });

  it('scopes desktop sidebar collapse to min-width: 721px in shell.css', () => {
    const shell = readStyle('shell.css') ?? '';
    const desktopMediaBlock = extractRuleBlock(shell, '@media (min-width: 721px)');
    expect(desktopMediaBlock).toContain('.app-sidebar.is-collapsed');
  });

  it('contains zero legacy .c0* selectors, zero !important declarations, and zero hardcoded hex/rgba outside tokens.css', () => {
    for (const file of NEW_STYLESHEETS) {
      const css = readStyle(file) ?? '';
      expect(css, `${file} must not contain legacy .c0* selectors`).not.toMatch(/\.c0\d+/);
      expect(css, `${file} must not contain !important`).not.toMatch(/!important/i);
    }

    for (const file of COMPONENT_STYLESHEETS) {
      const css = readStyle(file) ?? '';
      expect(css, `${file} must not hardcode hex colors`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css, `${file} must not hardcode rgb()/rgba()`).not.toMatch(/\brgba?\s*\(/i);
    }
  });

  it('defines complete token parity and >= 4.5:1 contrast across all 10 themes', () => {
    const tokens = readStyle('tokens.css') ?? '';
    const darkBlock = extractRuleBlock(tokens, ':root,\n[data-theme="dark"]');
    const lightBlock = extractRuleBlock(tokens, '[data-theme="light"]');
    const oledBlock = extractRuleBlock(tokens, '[data-theme="oled"]');

    const parseVars = (block: string): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const line of block.split('\n')) {
        const m = line.match(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/i);
        if (m) out[m[1]] = m[2].trim();
      }
      return out;
    };

    const parseHex = (hex: string): [number, number, number] => {
      const h = hex.replace('#', '');
      return [
        parseInt(h.slice(0, 2), 16),
        parseInt(h.slice(2, 4), 16),
        parseInt(h.slice(4, 6), 16),
      ];
    };

    const resolveColor = (val: string, vars: Record<string, string>, depth = 0): [number, number, number] | null => {
      if (depth > 6) return null;
      const v = val.trim();
      if (/^#[0-9a-f]{6}$/i.test(v)) return parseHex(v);
      const varMatch = v.match(/^var\(\s*(--[a-z0-9-]+)(?:\s*,\s*([^)]+))?\s*\)$/i);
      if (varMatch) {
        const ref = vars[varMatch[1]];
        if (ref) return resolveColor(ref, vars, depth + 1);
        if (varMatch[2]) return resolveColor(varMatch[2], vars, depth + 1);
        return null;
      }
      const mixMatch = v.match(/^color-mix\(\s*in\s+srgb\s*,\s*(.+?)\s+(\d+(?:\.\d+)?)%\s*,\s*([^)]+)\s*\)$/i);
      if (mixMatch) {
        const c1 = resolveColor(mixMatch[1], vars, depth + 1);
        const c2 = resolveColor(mixMatch[3], vars, depth + 1);
        const pct = parseFloat(mixMatch[2]) / 100;
        if (c1 && c2) {
          return [
            Math.round(c1[0] * pct + c2[0] * (1 - pct)),
            Math.round(c1[1] * pct + c2[1] * (1 - pct)),
            Math.round(c1[2] * pct + c2[2] * (1 - pct)),
          ];
        }
      }
      return null;
    };

    const lum = ([r, g, b]: [number, number, number]) => {
      const f = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };

    const contrast = (a: [number, number, number], b: [number, number, number]) => {
      const la = lum(a);
      const lb = lum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };

    const darkVars = parseVars(darkBlock);
    const darkKeys = Object.keys(darkVars).sort();

    const themeBlocks: Record<string, string> = {
      dark: darkBlock,
      light: lightBlock,
      oled: oledBlock,
    };

    for (const id of ['midnight', 'nord', 'dracula', 'solarized', 'rose', 'forest', 'sunset']) {
      const css = readStyle(`themes/${id}.css`);
      expect(css, `Missing themes/${id}.css`).not.toBeNull();
      themeBlocks[id] = extractRuleBlock(css!, `[data-theme="${id}"]`);
    }

    for (const [id, block] of Object.entries(themeBlocks)) {
      const vars = parseVars(block);
      for (const k of darkKeys) {
        expect(vars[k], `Theme ${id} missing ${k}`).toBeDefined();
      }
      const bg = resolveColor(vars['--bg'], vars)!;
      const s1 = resolveColor(vars['--surface-1'], vars)!;
      const text = resolveColor(vars['--text'], vars)!;
      const muted = resolveColor(vars['--muted'], vars)!;
      const accentText = resolveColor(vars['--accent-text'], vars)!;

      expect(contrast(text, bg), `${id} --text on --bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(text, s1), `${id} --text on --surface-1`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(muted, s1), `${id} --muted on --surface-1`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accentText, s1), `${id} --accent-text on --surface-1`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
