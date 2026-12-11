---
name: Portly Studio
description: High-performance, self-hosted port discovery, service launcher, and live telemetry dashboard
colors:
  primary: "#7C93FF"
  primary-hover: "color-mix(in srgb, var(--accent) 88%, #FFFFFF)"
  accent-teal: "#34D399"
  accent-amber: "#F5B041"
  accent-coral: "#F87171"
  accent-rose: "#F5A3D0"
  accent-lime: "#B6E36B"
  neutral-bg: "#090A0E"
  surface-rail: "#0E1016"
  surface-1: "#12151E"
  surface-2: "#181C28"
  surface-3: "#212738"
  surface-terminal: "#07090D"
  border: "rgba(255, 255, 255, 0.08)"
  border-subtle: "rgba(255, 255, 255, 0.05)"
  border-strong: "rgba(255, 255, 255, 0.15)"
  text-primary: "#F1F3F7"
  text-secondary: "#B8C0D0"
  text-muted: "#8892A6"
  light-bg: "#F6F7F9"
  light-surface-rail: "#EFEFF2"
  light-surface-1: "#FFFFFF"
  light-surface-2: "#F1F3F6"
  light-surface-3: "#E4E8F0"
  light-text: "#111827"
  light-text-secondary: "#374151"
  light-muted: "#556072"
  light-accent-base: "#4355DB"
  light-success: "#0B6B4A"
  light-warning: "#8F3F07"
  light-danger: "#B91C1C"
  oled-bg: "#000000"
  oled-surface-rail: "#06070A"
  oled-surface-1: "#0B0C10"
  oled-surface-2: "#12141B"
  oled-surface-3: "#1B1E28"
typography:
  title:
    fontFamily: "Inter, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  section:
    fontFamily: "Inter, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  card:
    fontFamily: "Inter, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "14.5px"
    fontWeight: 600
    lineHeight: 1.35
  body:
    fontFamily: "Inter, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "13.5px"
    fontWeight: 400
    lineHeight: 1.5
  meta:
    fontFamily: "Inter, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "12.5px"
    fontWeight: 500
  mono:
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "12.5px"
    fontWeight: 500
rounded:
  control: "8px"
  card: "12px"
  overlay: "14px"
  pill: "9999px"
spacing:
  unit: "8px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
layout:
  sidebarWidth: "220px"
  sidebarCollapsedWidth: "60px"
  topbarHeight: "56px"
  inspectorDrawerWidth: "620px"
  drawerWidth: "480px"
  controlHeight: "34px"
---

# Design System: Portly Studio v2

## Overview

**Creative North Star: "Portly Studio — Fast Launcher + Precision Telemetry"**

Portly Studio v2 pairs a clean, homepage-first service launcher (`HomeView`) with an industrial, high-density operations workspace (`Services`, `Stacks`, `Conflicts`, `Activity`) and a 5-tab slide-over `AppDetailDrawer`. Built for self-hosters and operators running local services and containers, it opens directly onto pinned favorites and categorized web-app cards with 1-click launch, while surfacing live CPU/RAM/Disk/Port telemetry in a single 56px top bar and conditional attention alerts only when something needs action.

Styles are authored in a clean 6-layer semantic architecture (`tokens.css` → `base.css` → `shell.css` → `components.css` → `views.css` → `overlays.css`) with zero external CDNs (vendored `Inter` and `JetBrains Mono` `.woff2` fonts), zero utility hash classes, and zero priority overrides.

## Themes & Color Tokens

Three curated themes remap the exact same semantic CSS custom properties in `portly/frontend/src/styles/tokens.css`, plus a `system` mode that tracks `(prefers-color-scheme: dark)`. WCAG 2.1 AA contrast is verified across Dark and Light themes via `portly/frontend/scripts/axe-audit.mjs` (0 serious/critical violations).

### 1. Obsidian Dark (`[data-theme="dark"]`, Default)
- **Canvas & Surfaces**: Void canvas `--bg: #090A0E`, rail `--surface-rail: #0E1016`, cards `--surface-1: #12151E`, elevated `--surface-2: #181C28`, hover/controls `--surface-3: #212738`, terminal/code `--surface-terminal: #07090D`.
- **Ink**: Primary `--text: #F1F3F7`, secondary `--text-secondary: #B8C0D0`, muted `--muted: #8892A6`.
- **Accent & Semantic**: `--accent: var(--user-accent, #7C93FF)` (`--on-accent: #090A0E`), `--success: #34D399`, `--warning: #F5B041`, `--danger: #F87171`.
- **Borders**: `--border: rgba(255, 255, 255, 0.08)`, `--border-subtle: rgba(255, 255, 255, 0.05)`, `--border-strong: rgba(255, 255, 255, 0.15)`.

### 2. Daylight Paper (`[data-theme="light"]`)
- **Canvas & Surfaces**: Paper canvas `--bg: #F6F7F9`, rail `--surface-rail: #EFEFF2`, cards `--surface-1: #FFFFFF`, secondary `--surface-2: #F1F3F6`, controls `--surface-3: #E4E8F0`, terminal/code `--surface-terminal: #F3F5F8`.
- **Ink**: Primary `--text: #111827`, secondary `--text-secondary: #374151`, muted `--muted: #556072`.
- **Auto-Contrast Accent**: `--accent: color-mix(in srgb, var(--user-accent, #4355DB) 72%, #0F172A)` (`--on-accent: #FFFFFF`), paired with `--accent-text` (`70%` mix with `#000000`) and `--accent-solid` (`82%` mix with `#000000`) so foreground links, active tabs/pills, and primary buttons preserve >= 4.5:1 WCAG AA contrast on white and tinted surfaces.
- **Semantic**: Deepened daylight status tones `--success: #0B6B4A`, `--warning: #8F3F07`, `--danger: #B91C1C`.

### 3. Pure OLED (`[data-theme="oled"]`)
- **Canvas & Surfaces**: True black `--bg: #000000`, rail `--surface-rail: #06070A`, cards `--surface-1: #0B0C10`, elevated `--surface-2: #12141B`, hover `--surface-3: #1B1E28`, terminal/code `--surface-terminal: #000000`.
- **Borders & Ink**: Stronger crisp hairlines (`--border: rgba(255, 255, 255, 0.12)`, `--border-strong: rgba(255, 255, 255, 0.22)`), `--text: #F5F7FA`, `--muted: #8A94A8`, `--on-accent: #000000`.

### Named Color Rules
- **The User-Accent Rule**: Custom accents set `--user-accent` on `:root`; never overwrite `--accent` inline so Light theme's `color-mix()` contrast guard always runs. `CustomizeDrawer` displays a live WCAG contrast ratio badge (`AA Pass` vs `Large / Border`) next to the swatches.
- **The Status Sovereignty Rule**: Teal (`--success`), Amber (`--warning`), and Coral (`--danger`) are reserved strictly for live health, degraded/TLS warnings, and down/conflict states.
- **The Theme-Aware Browser Surface Rule**: Each theme sets `color-scheme`, custom scrollbar thumbs, `::selection`, and `caret-color` via semantic tokens.

## Typography

- **UI Sans (`--font-ui`)**: `'Inter', system-ui, -apple-system, BlinkMacSystemFont, sans-serif` (preloaded vendored `.woff2`).
- **Monospace (`--font-mono`)**: `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace` (preloaded vendored `.woff2`).
- **Scale**: Title `20px` (600, `-0.02em`), Section `15px` (600, `-0.01em`), Card `14.5px` (600), Body `13.5px` (400, line-height `1.5`), Meta `12.5px`, Badge `12px`, Micro `11px`.
- **The Tabular Number Rule**: `.mono-num` and telemetry readouts enforce `font-variant-numeric: tabular-nums` for jitter-free SSE updates on ports, PIDs, CPU %, RAM MB, and uptime.

## App Shell & Spatial Architecture

### Collapsible Sidebar Rail (`.app-sidebar`) & Mobile BottomNav (`.bottom-nav`)
- **Desktop (`>= 700px`)**: `220px` expanded (`--sidebar-width`), `60px` icon rail collapsed (`--sidebar-collapsed-width`).
- **Phone (`< 700px`)**: Persistent 5-item `BottomNav` (`Home`, `Apps`, `Stacks`, `Alerts`, `More` bottom sheet, each `>= 44px` tap target) replaces the sidebar rail so single-handed navigation fits comfortably without horizontal overflow.
- **5 Primary Destinations**: `Home` (6-layout launcher), `Services` (`Apps`: Table/Mobile Cards/Grid/List/Board ops), `Stacks` (Compose YAML editor & lifecycle), `Conflicts` (collisions & port reservation registry), and `Activity` (grouped timeline with `"Since your last visit"` tracking).
- **Categories & Persistent Footer**: Collapsible category list with a single `+` create button and hover edit/delete icons; persistent footer holding the `Safe Mode` status pill/toggle (with auto-relock timer), `Settings` (`CustomizeDrawer`), and `Users` (`UserManagementDrawer`, admin-only).

### 56px Sticky TopBar (`.app-topbar`)
- **Left**: Current section `<h1>` title and pulsing live SSE badge (`Live · Xs` or `Reconnecting`, desktop).
- **Center**: `⌘K` Command Palette trigger (`.topbar-search-trigger`) opening instant app launch, view switching, and quick actions (collapsed to compact icon buttons on phones).
- **Right**:
  - **Inline Telemetry Ribbon** (`.telemetry-ribbon`): Single-line pill displaying `CPU · RAM · Disk · Up`. Clicking opens `SystemDrawer`.
  - **Utility Controls**: Labeled `More actions (⋯)` dropdown menu (Theme Cycle, Kiosk `Shift+K`, Rescan, System Telemetry, Keyboard Shortcuts, Settings, Sign Out) plus primary `+ Add App` button.

## Primary Views & Interaction Model

### Home Launcher (`HomeView` + 6 Layouts)
- **Conditional Attention Banner** (`.attention-banner`): Appears only when Docker is unreachable, port conflicts exist, TLS certs are expired/expiring (`<= 30d`), or a pinned service is down — with direct 1-click remediation buttons (`Fix conflicts`, `Fix TLS`, `Inspect <name>`, `Check Stacks`).
- **Quick Filter Bar**: Pill chips (`All`, `Recent`, `Running`, `Docker`, `Host`, `Custom`, `Show system ports (N)`), `Comfy`/`Compact` density toggle, and shortcut to `Services view`.
- **6 Switchable Layouts** (`d` **Compact Dock** default, `a` **App Store**, `b` **Dashboard**, `c` **Split Master-Detail**, `e` **Terminal**, `f` **Glass Bento**): Configured in `CustomizeDrawer` with SVG layout previews; optional `AppDetail` inline pane in Split (`c`).
- **Pinned & Category Sections**: Collapsible Favorites / pinned section with drag-and-drop card reordering (`reorderApps`), `WebProbe`-aware `Open` vs `Copy` actions, and clean grouped display names with `+N` multi-port badges.

### Services Workspace (`ServicesToolbar`, `TableView`, `GridView`, `ListView`, `BoardView`, `BulkActionBar`)
- **ServicesToolbar**: Segmented view switcher (`Table`, `Grid`, `List`, `Board`), dropdown filters (`Source`, `Status`, `Category`, `Tag` — collapsing cleanly into a `Filters` bottom sheet on `<700px`), `Sort`, `Group`, `Views`, `Show system ports (N)`, `Show Hidden`, Density toggle, and `Customize` columns button.
- **TableView / Mobile Cards**: Sticky header grid with multi-select checkboxes, drag-reorder handle, 1-click launch name, port, source + TLS badge, category pill, bind address, status pill, live `TableMetricsCells` (via `useTelemetry()`), and row actions; switches automatically to stacked `.svc-card` cards under `700px`.
- **GridView / ListView / BoardView**: Uniform grouped card/row/kanban views; `BoardView` supports drag-and-drop category columns and inline `+ Category`.

### 5-Tab Service Inspector (`AppDetailDrawer` — Drawer / Page / Pane)
- **Responsive Presentation**: `480px` right-anchored slide-over on desktop (`>=1024px`), `60vw` drawer on tablet (`700–1023px`), full routed `/app/<id>` page with sticky `‹ Back` header on phone (`<700px`), and embedded `'pane'` mode inside Split (`c`).
- **Persistent Header**: App icon with refresh-favicon action, source badge, status pill, 5-cell stat strip (`Status`, `Port`, `CPU`, `Memory`, `Uptime`), `Open ↗`, `Copy link`, `Share` (when supported), `Pin/Unpin`, `Start`/`Stop`/`Restart`/`Update` controls (with inline 1-click `Unlock Safe Mode (5m) & Run`), and `Close inspector`.
- **5 Tabs**:
  1. **Overview** (`OverviewTab`): Live CPU/RAM stat cards with observed-sample SVG sparklines (no fabricated history), Host/Container metadata, Compose stack controls, container image update check/apply, masked environment variables (with `ConfirmDialog` reveal), and host process `Adopt` action.
  2. **Logs & Terminal** (`LogsTerminalTab`): Streaming log tail with substring/regex (`.*`) filter, `ALL`/`INFO`/`WARN`/`ERROR` severity tabs, `Follow` switch, `Wrap`, `Copy All`, `Download`, `Clear`, auto-scroll resume pill, and `Container Exec Console` for Docker.
  3. **Network & Ports** (`NetworkPortsTab`): Port & bind editor (`127.0.0.1` vs `0.0.0.0`) with 250ms debounced collision check, `Suggest free port`, Docker snapshot rollback, multi-port remapper, unified `Public / Tunnel URL` (`url_override`), live `TLS / SSL Certificate` inspector, and `Reverse Proxy Generator` (`Caddy`, `Nginx`, `Traefik`, `Labels`, `Cloudflared`).
  4. **Settings** (`SettingsTab`): Display name, category, icon override, tags, runbook notes, custom app runtime/health/env configuration, and `Delete Custom App` (`ConfirmDialog`).
  5. **History** (`HistoryTab`): Health probe results and service audit timeline.

## Overlays, Motion & Accessibility

- **Focus Trapping & Sibling Inerting** (`useFocusTrap`): All modals (`AddAppModal`, `KeyboardShortcutsModal`, `ConfirmDialog`, Category Modal) and drawers (`AppDetailDrawer`, `SystemDrawer`, `CustomizeDrawer`, `UserManagementDrawer`) live inside `#portly-app-root` and trap keyboard focus while marking only sibling background subtrees `inert` + `aria-hidden="true"` synchronously via `useLayoutEffect`.
- **Motion & Reduced Motion**: Fast `150ms` (`--duration-fast`) and `200ms` drawer (`--duration-drawer`) transitions using `--ease-studio: cubic-bezier(0.2, 0, 0, 1)`. `@media (prefers-reduced-motion: reduce)` disables animations, pulse dots, shimmers, and button press transforms.
- **Touch & Mobile**: Coarse pointers enlarge buttons/icon controls (`min-height: 40px`) and bump form inputs to `16px` to prevent iOS auto-zoom; overlays honor `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)`.

## Do's and Don'ts

### Do:
- **Do** use semantic CSS variables (`var(--bg)`, `var(--surface-1..3)`, `var(--text)`, `var(--accent)`, `--on-accent`, `--success`, `--warning`, `--danger`) across all components.
- **Do** keep `HomeView` focused on 1-click launching and actionable anomalies (`attention-banner`), leaving dense table/bulk operations in `Services`.
- **Do** guard every mutating control with Safe Mode (`safeMode`) and `readOnly` viewer checks.
- **Do** keep interactive controls separate inside cards/rows (never put `role="button"` on containers holding links or buttons).

### Don't:
- **Don't** introduce `.c0xx` utility classes, `!important` overrides, or external font/script CDNs.
- **Don't** write inline dark-mode hex colors in components or override `--accent` inline (set `--user-accent` only).
- **Don't** use native `window.alert()` or `window.confirm()`; always use `Toast` and `ConfirmDialog`.
