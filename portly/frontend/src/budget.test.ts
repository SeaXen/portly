import { describe, expect, it } from 'vitest';

const fsSpecifier = 'node:fs';
const pathSpecifier = 'node:path';
const zlibSpecifier = 'node:zlib';
const urlSpecifier = 'node:url';

const fs = (await import(/* @vite-ignore */ fsSpecifier)) as {
  existsSync: (p: string) => boolean;
  readFileSync: (p: string, enc?: string) => string | Uint8Array;
};
const path = (await import(/* @vite-ignore */ pathSpecifier)) as {
  dirname: (p: string) => string;
  resolve: (...p: string[]) => string;
};
const zlib = (await import(/* @vite-ignore */ zlibSpecifier)) as {
  gzipSync: (buf: Uint8Array | string, opts?: { level?: number }) => Uint8Array;
};
const { fileURLToPath } = (await import(/* @vite-ignore */ urlSpecifier)) as {
  fileURLToPath: (u: string) => string;
};

const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const indexPath = path.resolve(distDir, 'index.html');

describe('Frontend initial bundle budget', () => {
  it('keeps eager JS <= 100 KB gzip and eager CSS <= 10 KB gzip', () => {
    if (!fs.existsSync(indexPath)) return;
    const html = fs.readFileSync(indexPath, 'utf8') as string;
    const jsMatches = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
    const cssMatches = [...html.matchAll(/href="(\/assets\/[^"]+\.css)"/g)].map((m) => m[1]);
    const uniqueJs = Array.from(new Set(jsMatches));
    const uniqueCss = Array.from(new Set(cssMatches));

    const sumGzipKb = (rels: string[]) =>
      rels.reduce((acc, rel) => {
        const fp = path.resolve(distDir, rel.replace(/^\//, ''));
        if (!fs.existsSync(fp)) return acc;
        const gz = zlib.gzipSync(fs.readFileSync(fp) as Uint8Array, { level: 9 });
        return acc + gz.length / 1024;
      }, 0);

    const jsKb = sumGzipKb(uniqueJs);
    const cssKb = sumGzipKb(uniqueCss);

    expect(jsKb).toBeLessThanOrEqual(100);
    expect(cssKb).toBeLessThanOrEqual(10);
  });
});
