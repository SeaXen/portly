// Local-first WCAG audit of the built frontend. No CDN/network assets.
// Start the backend, then: npm run axe
// Optional: PORTLY_AXE_URL=http://127.0.0.1:5533 PORTLY_AXE_COOKIE="session=..." npm run axe
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const baseUrl = process.env.PORTLY_AXE_URL || 'http://127.0.0.1:5533';
const cookieHeader = process.env.PORTLY_AXE_COOKIE || '';
const themes = ['dark', 'light'];

const targets = [
  {
    name: 'home',
    open: async (p) => {
      await p.locator('.home-view').waitFor({ state: 'visible', timeout: 5000 });
    },
  },
  {
    name: 'services',
    open: async (p) => {
      await p.getByRole('button', { name: 'Services', exact: true }).first().click();
      await p.locator('.services-view').waitFor({ state: 'visible', timeout: 5000 });
    },
  },
  {
    name: 'table',
    open: async (p) => {
      await p.getByRole('button', { name: 'Table', exact: true }).first().click();
      await p.locator('.services-table-wrap, .empty-state').first().waitFor({ state: 'visible', timeout: 5000 });
    },
  },
  {
    name: 'grid',
    open: async (p) => {
      await p.getByRole('button', { name: 'Grid', exact: true }).first().click();
      await p.locator('.services-grid, .empty-state').first().waitFor({ state: 'visible', timeout: 5000 });
    },
  },
  {
    name: 'list',
    open: async (p) => {
      await p.getByRole('button', { name: 'List', exact: true }).first().click();
      await p.locator('.services-list, .empty-state').first().waitFor({ state: 'visible', timeout: 5000 });
    },
  },
  {
    name: 'board',
    open: async (p) => {
      await p.getByRole('button', { name: 'Board', exact: true }).first().click();
      await p.locator('.services-board, .empty-state').first().waitFor({ state: 'visible', timeout: 5000 });
    },
  },
  {
    name: 'inspector',
    open: async (p) => {
      await p
        .locator('button[aria-label^="Details for "], button[aria-label^="Inspect "]')
        .first()
        .click({ timeout: 5000 });
      await p.locator('.drawer-panel--inspector').waitFor({ state: 'visible', timeout: 5000 });
    },
    close: async (p) => {
      await p.getByRole('button', { name: 'Close inspector' }).click();
      await p.locator('.drawer-panel--inspector').waitFor({ state: 'hidden', timeout: 5000 });
    },
  },
  {
    name: 'add-app modal',
    open: async (p) => {
      await p.getByRole('button', { name: 'Add App' }).first().click();
      await p.locator('.modal-content').waitFor({ state: 'visible', timeout: 5000 });
    },
    close: async (p) => {
      await p.locator('.modal-content button[aria-label="Close"]').click();
      await p.locator('.modal-content').waitFor({ state: 'hidden', timeout: 5000 });
    },
  },
];

const launchOptions = { headless: true };
const envExe = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
if (envExe && fs.existsSync(envExe)) {
  launchOptions.executablePath = envExe;
} else if (!fs.existsSync(chromium.executablePath())) {
  for (const candidate of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (fs.existsSync(candidate)) {
      launchOptions.executablePath = candidate;
      break;
    }
  }
}
const browser = await chromium.launch(launchOptions);
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (cookieHeader) {
    const cookies = cookieHeader.split(';').map((part) => {
      const [name, ...rest] = part.trim().split('=');
      return { name, value: rest.join('='), url: baseUrl };
    });
    await context.addCookies(cookies);
  }

  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('.app-sidebar, .auth-card').first().waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(800);

  let totalSerious = 0;
  for (const target of targets) {
    try {
      await target.open(page);
      await page.waitForTimeout(400);
    } catch {
      console.log(`- skip ${target.name}: not present on this screen`);
      continue;
    }

    try {
      for (const theme of themes) {
        await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
        // Sidebar/toolbar color transitions run 150ms; measuring sooner reads
        // mid-transition colors and reports phantom contrast violations.
        await page.waitForTimeout(400);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        console.log(`${target.name} [${theme}]: ${bad.length} serious/critical violation(s)`);
        for (const v of bad) {
          console.log(`  ${v.impact.toUpperCase()} ${v.id}: ${v.help} (${v.nodes.length} node(s))`);
          for (const node of v.nodes.slice(0, 3)) {
            console.log(`    - ${node.target.join(' ')} :: ${(node.failureSummary || '').split('\n')[0]}`);
          }
          totalSerious += v.nodes.length;
        }
      }
    } finally {
      if (target.close) {
        await target.close(page).catch(() => {});
      }
    }
  }

  if (totalSerious > 0) {
    console.error(`\n${totalSerious} serious/critical node(s) found.`);
    process.exitCode = 1;
  } else {
    console.log('\nNo serious/critical axe violations detected.');
  }
} finally {
  await browser.close();
}
