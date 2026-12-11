# Portly v2 — Homepage-First Redesign, Performance & Reliability Design Spec

**Date:** 2026-12-11  
**Status:** Proposed for Approval  
**Scope:** Full frontend visual redesign & information architecture overhaul, backend & frontend performance optimization, and resolution of all P0–P2 day-to-day reliability defects.

---

## 1. Intent & Why

Portly currently has strong under-the-hood capabilities (host socket discovery, Docker container reconciliation, live telemetry, safe port migration with rollback, RBAC, reverse proxy generation), but fails as an everyday self-hosted dashboard for three compounding reasons:

1. **Unwelcoming, cluttered UI:** Opening Portly drops the user onto a 12-column sysadmin table buried beneath 4–7 stacked bars. Clicking an app opens an 11-tab logs modal instead of launching the app. Styling is split across legacy auto-extracted `.c0xx` utility classes, 950+ inline style objects, and 69 `!important` overrides, leaving Light mode visibly broken.
2. **Sluggish runtime feel:** The backend pushes full uncompressed `apps` + telemetry snapshots every 3 seconds over SSE because volatile fields (`uptime_sec`, raw CPU/RAM jitter) defeat its change fingerprint, forcing full React root tree re-renders. Blocking synchronous I/O stalls FastAPI routes, and per-request auth queries hammer SQLite.
3. **Broken daily-driver workflows:** Core actions are incomplete or hazardous—pinned apps cannot be unpinned, custom apps/categories/views cannot be deleted in the UI, editing a custom app wipes masked secrets with `"********"`, local custom apps trigger false port conflicts while remote ones link to `localhost`, drag handles are non-functional, HTTPS services break health/favicons/TLS badges, and Docker port changes drop `NetworkMode`.

**Vision:** Transform Portly into a **10/10 daily-driver self-hosted Homepage & Service Control Center**—as calm, fast, and welcoming as **gethomepage.dev** for launching your apps, as crisp and keyboard-fluent as **Linear/Raycast**, and as honest and unobtrusive for host telemetry as **Beszel**, while keeping every power-user port/Docker/safety capability one click away.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Homepage-first default experience:** Land on a clean, icon-led, category-grouped **Home** launcher where clicking a web app immediately opens it, and operational controls (Start/Stop/Restart, Pin, Logs, Inspector) are one click or hover away.
- **Cohesive, maintainable design system:** Replace all `.c0xx` classes and inline-style sprawl with semantic CSS tokens and modular stylesheets that look genuinely crafted across **Obsidian Dark**, **Daylight Paper (Light)**, **Pure OLED**, and **System** themes.
- **Instantaneous responsiveness:** Sub-100ms interaction latency, zero unnecessary 3s full-tree React re-renders, non-blocking FastAPI routes, cached auth sessions, and fast preflight/discovery scans.
- **Complete day-to-day CRUD & reliability:** Every feature exposed in the UI works end-to-end (pin/unpin, drag-to-reorder, delete custom apps/categories/views, safe secret editing, HTTPS + remote custom apps, accurate TLS & health status, safe Docker network preservation).
- **Zero accessibility regressions:** Pass WCAG 2.1 AA (`npm run axe` = 0 serious/critical violations in Dark and Light across all views) and full keyboard navigation (`⌘K`, `/`, `g+h/s/t/c`, `Esc`).

### Non-Goals
- Adding external SaaS/CDN dependencies, telemetry beacons, or external icon CDNs (Portly stays 100% local-first and offline-capable).
- Introducing heavy CSS frameworks (Tailwind/MUI) or state libraries (Redux/Zustand) that bloat dependencies—React 19 + modular semantic CSS custom properties keep the bundle tiny and fast.
- Replacing SQLite or changing the single-package Python + embedded static React dist deployment model.
- Building third-party service-specific API widgets (e.g. Sonarr queue widgets) in this phase; keep cards grounded in Portly's real socket, container, health, TLS, and resource data.

### Anti-Goals (Failure even if code works)
- Stacked clutter: more than 2 chrome bars above the primary content area.
- Decorative noise: neon glow halos, rainbow cards, gratuitous entrance animations, or fake/hardcoded sparklines.
- Silent failures: buttons that appear enabled for `viewer` users or locked Safe Mode and only fail after clicking, or filters that silently hide apps without feedback.
- Regression in security boundaries: never weaken Safe Mode defaults, CSRF protection for browser sessions, SSRF guards, command allowlists, or RBAC enforcement.

---

## 3. Approaches Considered

| Approach | Summary | Trade-offs | Verdict |
|---|---|---|---|
| **A. Homepage-First Launcher *(Selected)*** | Default to a new `Home` view inspired by **gethomepage.dev + Linear/Raycast**: slim left rail, single 56px top bar with `⌘K` launcher & compact clickable telemetry pill, conditional attention banner, pinned favorites row, and category-grouped app cards with 1-click launch + hover actions. Power Ops (`Services` Table/Grid/List/Board, `Stacks`, `Conflicts`, `Activity`) sit cleanly in the sidebar. Slide-over 5-tab Inspector Drawer replaces the 11-tab modal. | Live CPU/RAM sparklines stay compact in the top telemetry pill until you open the System Drawer or Services view. Best possible balance of calm daily homepage + deep sysadmin control. | **Selected** — directly solves "apps show and enter like" while elevating Portly's unique ops power. |
| **B. Bento Command Center** | Inspired by **Homarr + Beszel**: open directly to a split bento layout with full-height CPU/RAM/Disk/Net chart widgets at top and dense service tiles with inline start/stop controls below. | Higher visual density on load; charts consume top 35% of laptop viewports and compete with app launching. | Declined as default, though all rich charts remain 1 click away in the System Drawer & Kiosk/Wall mode. |
| **C. Startpage Feed (Glance-style)** | Multi-column dense text feed mixing services, bookmarks, and event logs without traditional cards. | Sacrifices app icon scannability and makes complex Portly actions (port migration, stacks, bulk ops) awkward. | Declined — poor fit for interactive container/port management. |

---

## 4. Visual System & Theme Specification ("Portly Studio")

### Design Philosophy (Operate Mode)
- **Calm until wrong:** Neutral slate/paper surfaces and restrained monochrome typography at rest; semantic colors (emerald/amber/coral) appear strictly to communicate live status or problems requiring attention.
- **Hairline precision over heavy shadows:** 1px semantic borders (`--border`) separate surfaces; subtle elevation shadows apply only to floating popovers, command palette, and drawers.
- **Earned familiarity:** Standard navigation rail + top bar + slide-over inspector drawer + `⌘K` command launcher. Every interactive control implements all states (`default`, `hover`, `focus-visible`, `active`, `disabled`, `loading`).

### Color Tokens (`portly/frontend/src/styles/tokens.css`)
All components consume semantic CSS variables exclusively (zero hardcoded hexes or `rgba(255,255,255,...)` in TSX or component CSS).

| Token | Obsidian Dark (`dark`, default) | Daylight Paper (`light`) | Pure OLED (`oled`) | Role |
|---|---|---|---|---|
| `--bg` | `#090A0E` | `#F6F7F9` | `#000000` | Global app canvas |
| `--surface-rail` | `#0E1016` | `#EFEFF2` | `#06070A` | Sidebar & secondary chrome |
| `--surface-1` | `#12151E` | `#FFFFFF` | `#0B0C10` | Cards, panels, tables |
| `--surface-2` | `#181C28` | `#F1F3F6` | `#12141B` | Inputs, subtle hover fills, pills |
| `--surface-3` | `#212738` | `#E4E8F0` | `#1B1E28` | Active states, segmented tracks |
| `--border` | `rgba(255,255,255,0.08)` | `rgba(15,23,42,0.09)` | `rgba(255,255,255,0.12)` | Hairline dividers & card borders |
| `--border-strong` | `rgba(255,255,255,0.15)` | `rgba(15,23,42,0.18)` | `rgba(255,255,255,0.22)` | Focused inputs, active card hover |
| `--text` | `#F1F3F7` | `#111827` | `#F5F7FA` | Primary headings, names, values |
| `--text-secondary` | `#B8C0D0` | `#374151` | `#C2C9D6` | Secondary body, metadata |
| `--muted` | `#8892A6` | `#556072` | `#8A94A8` | Captions, column headers (≥4.5:1) |
| `--accent` | `#7C93FF` *(customizable)* | `color-mix(in srgb, var(--user-accent, #4355DB) 72%, #0F172A)` | `#7C93FF` *(customizable)* | Primary CTA, active nav, focus ring |
| `--accent-soft` | `color-mix(in srgb, var(--accent) 14%, transparent)` | `color-mix(in srgb, var(--accent) 11%, transparent)` | `color-mix(in srgb, var(--accent) 16%, transparent)` | Selected pills, active nav tint |
| `--on-accent` | `#090A0E` | `#FFFFFF` | `#000000` | Text on primary accent button |
| `--success` | `#34D399` | `#0E7A56` | `#34D399` | Running / Healthy status |
| `--warning` | `#F5B041` | `#B45309` | `#F5B041` | Degraded / Expiring / Unlocked Safe Mode |
| `--danger` | `#F87171` | `#C81E1E` | `#F87171` | Stopped / Conflict / Expired TLS / Destructive |
| `--surface-code` | `#07090D` | `#F3F5F8` | `#000000` | Logs, YAML editor, proxy snippets |

*User Accent Customization:* Setting `--user-accent` works in **all three themes**—Light theme automatically darkens the user's chosen hue via `color-mix()` so contrast always remains ≥4.5:1 on white cards.

### Typography & Spacing
- **Fonts:** Vendored `Inter` (UI) + `JetBrains Mono` (ports, IPs, PIDs, stats, logs, YAML). Zero external network calls.
- **Scale:** Page Title `20px / 600`, Section Heading `15px / 600`, Card Title `14.5px / 600`, Body `13.5px / 400`, Table/Meta `12.5px / 400`, Mono Badge `12px / 500`.
- **Tabular Figures:** Enforced via `.mono-num` (`font-variant-numeric: tabular-nums`) on every numeric metric, port, latency, and timestamp.
- **Radii:** Controls `8px`, Cards `12px`, Drawers/Modals `14px`, Pills `9999px`.
- **Motion:** `150ms cubic-bezier(0.2, 0, 0, 1)` for hover/focus/drawer transitions; `@keyframes spin` defined properly for scan indicator; `prefers-reduced-motion: reduce` disables transforms.

### CSS Architecture (Complete Replacement of `.c0xx`)
Delete `src/styles/style.css` and `src/styles/app.css` after migrating to clean, semantic BEM-like files imported in order:
1. `src/styles/tokens.css` — Fonts, color palettes (`dark`, `light`, `oled`), spacing, radii, shadows, z-index scale.
2. `src/styles/base.css` — Reset, scrollbars (theme-aware!), focus-visible rings, typography utilities, `@keyframes`.
3. `src/styles/shell.css` — App frame, collapsible sidebar rail, 56px top bar, inline telemetry ribbon, responsive mobile rail/bottom sheet.
4. `src/styles/components.css` — Buttons (`.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-danger`, `.btn-icon`), inputs, badges, status dots, dropdowns, tabs, empty states, skeletons, toasts, confirm dialog.
5. `src/styles/views.css` — Home Launcher cards & category sections, Services Table/Grid/List/Board, Stacks editor, Conflicts/Reservations, Activity log, Auth/Setup screens.
6. `src/styles/overlays.css` — Slide-over Service Inspector Drawer, System Hardware Drawer, Add App modal, Command Palette, Customize/Settings drawer, User Management drawer.

---

## 5. Information Architecture & Screen Arrangement

### Global Shell Layout (Desktop ≥1024px)
```
┌──────────────┬───────────────────────────────────────────────────────────────┐
│ ⚓ Portly    │  Home  ● Live   [ Search apps, ports... ⌘K ]  [CPU 14% · RAM 42% · 12 Up] ☀ ↻ [+ Add] │
├──────────────┼───────────────────────────────────────────────────────────────┤
│              │  [!] Conditional Attention Banner (only if conflicts/TLS/down)│
│  ● Home      │                                                               │
│  ≡ Services  │  ★ PINNED                                                     │
│  ❐ Stacks    │  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐           │
│  ⚠ Conflicts │  │ [ico] Grafana│ │ [ico] Gitea  │ │ [ico] Portly │           │
│  ◷ Activity  │  │ :3000 ● Up ↗ │ │ :3001 ● Up ↗ │ │ :5533 ● Up ↗ │           │
│              │  └──────────────┘ └──────────────┘ └──────────────┘           │
│  CATEGORIES  │                                                               │
│  • Dev (6)   │  ▾ DEVELOPMENT (6)                                  [Quick +] │
│  • DB (3)    │  ┌────────────────────┐ ┌────────────────────┐ ┌────────────┐ │
│  • Infra (4) │  │ [ico] App Name   ● │ │ [ico] App Name   ● │ │ ...        │ │
│  + Category  │  │ :8080 · Docker     │ │ :5173 · Host       │ │            │ │
│              │  │ 1.2% · 128 MB  ··· │ │ 0.4% · 64 MB   ··· │ │            │ │
│──────────────│  └────────────────────┘ └────────────────────┘ └────────────┘ │
│ 🔒 Safe Mode │                                                               │
│ ⚙ Settings   │  ▾ DATABASES (3)                                              │
│ 👤 Admin     │  ...                                                          │
└──────────────┴───────────────────────────────────────────────────────────────┘
```

### Navigation & View Consolidation
- **5 Sidebar Destinations:**
  1. **`Home` (Default landing):** Visual Homepage App Launcher. Displays optional Attention Strip → Pinned Favorites (drag-reorderable) → Category-grouped App Cards (collapsible groups, drag-to-reorder / drag across categories, instant filter pills for `All`, `Running`, `Docker`, `Host`, `Custom`, plus search).
  2. **`Services`:** Power-user operational workspace with a **single unified filter bar** (View Switcher: Table / Grid / List / Board, Source, Status, Tag, Sort, Group, Show Hidden, Saved Views dropdown, Density toggle, Bulk Selection bar).
  3. **`Stacks`:** Docker Compose manager listing both Portly-managed stacks and discovered host Compose projects, with YAML editor, explicit **Cancel** button, preflight port check, and Start/Stop/Restart/Down lifecycle controls.
  4. **`Conflicts`:** Split into Port Collisions (with 1-click **"Fix Port"** jumping straight to Inspector → Network & Ports tab), Preflight Checker (`docker run` / `compose` / port list), and Port Reservations.
  5. **`Activity`:** Real-time Event Feed & Audit Log with type/severity filter chips and live SSE updates.
- **Single Unified Filter Store:** Clicking a category in the Sidebar filters both `Home` and `Services` using one `categoryFilter` state (never two conflicting ANDed filters). Clicking any non-service nav item (`Stacks`, `Conflicts`, `Activity`) clears active category heading cleanly.
- **Header Telemetry Ribbon:** A compact pill (`CPU 14% · RAM 42% · Disk 61% · 12 Up`) in the 56px TopBar. Click opens the **System Hardware Drawer** containing the full 60-point sparklines, per-core CPU bars, memory/swap breakdown, disk mountpoints, network interfaces, and Docker `df`/Prune controls.
- **Settings & Customization Always Reachable:** Moving `Settings` (Theme, Accent, Default Home vs Services landing, Card fields, Safe Mode timeout, Rules, Webhooks, Export/Import) to the persistent Sidebar footer means it is reachable from every screen, never hidden behind a table toolbar icon.

### App Card Interaction Model (Home & Grid)
- **Primary Click:**
  - If the service has an HTTP/HTTPS `open_url` (or `url_override`), clicking the card **launches the app in a new tab** (`target="_blank" rel="noopener noreferrer"`). A subtle `↗` appears on hover.
  - Non-web services (e.g., raw TCP databases like Postgres `:5432`, Redis `:6379`) open the **Service Inspector Drawer** on click, with a clear `Inspect` hint on hover.
- **Quick Action Bar (on hover/focus on desktop; compact button on touch):**
  - `★` Pin / Unpin (instant optimistic toggle)
  - `▶` / `■` Start / Stop (when Safe Mode is locked, clicking opens a compact inline **"Unlock Safe Mode (5 min) & Proceed"** popover/confirm instead of a dead bounce toast)
  - `▤` Logs (opens Inspector Drawer directly on **Logs & Terminal** tab)
  - `···` Inspector (opens Inspector Drawer on **Overview** tab)
- **Keyboard Accessibility:** Follow the role-free container rule—card root has no `role="button"`; primary launch link / name button is the semantic focusable target, and action buttons are real `<button>` elements.

### Slide-Over Service Inspector Drawer (5 Focused Tabs)
Replaces the monolithic 11-tab `AppDetailModal` (`1953` LOC) with a clean `620px` right-hand slide-over drawer split into modular components:
1. **`Overview`:** `<AppIcon>` (with refresh-favicon button), Launch button, Pin/Unpin, Hide/Unhide, Start/Stop/Restart, live **real** CPU/RAM history sparklines (backed by backend per-app ring buffer or honest single-point readout—zero fake SVG coordinates!), Health status + latency + last error, Compose project badge, Adopt CTA for host processes (fetching unredacted `cmdline`/`cwd`).
2. **`Logs & Terminal`:** Memoized log viewer with debounced search/regex filter (regex compiled once per query), ANSI color renderer, Pause/Resume/Copy/Download, and Container Exec console (with proper timeout handling).
3. **`Network & Ports`:** Single-port & multi-port editor with 250ms debounced availability check + sequence guard, bind-only editing (`127.0.0.1` ↔ `0.0.0.0`), rollback snapshot history, live TLS cert inspector, Reverse Proxy generator (Caddy, Nginx, Traefik, Cloudflared), and unified **Public / Tunnel URL** editor (single source of truth for `url_override`).
4. **`Settings`:** Full editor for Name, Category, Tags, Notes, Icon override, and (for Custom Apps) `start_cmd`, `stop_cmd`, `workdir`, `log_file`, `health_path`, `health_interval`, `env` (masked secrets preserved when untouched), plus **Delete Custom App** with `ConfirmDialog`.
5. **`History`:** App-scoped audit events and health check history table (including `degraded` state & HTTP code).

### Auth & First-Run Screens
Restyle `LoginScreen` and `SetupScreen` using the exact same `tokens.css` and `components.css` primitives so first impressions match the studio aesthetic in both Dark and Light modes.

---

## 6. Performance Engineering Plan

### Backend Performance (`portly/backend/`)
1. **Structural SSE Fingerprinting & Split Events (`app.py`, `stats.py`):**
   - `_sse_snapshot_fingerprint()` strips volatile fields (`uptime_sec`, `stats_age_sec`, and rounds `cpu_percent` to 1% / `ram_mb` to 4MB buckets or separates them into a lightweight telemetry patch).
   - Emit two SSE event types on `/api/stream`:
     - `event: stats` (every 3s): `{ stats, last_scan, safe_mode, unlock_remaining_sec, app_metrics: { [id]: [cpu, ram, uptime, stats_age] } }` — tiny ~2 KB payload.
     - `event: snapshot` (on initial connect and **only** when app list, status, ports, conflicts, categories, or events structurally change): full `{ apps, conflicts, events_latest_ts }`.
   - Maintain backward compatibility for existing SSE listeners/tests expecting default `message` or `snapshot` payloads (verify against `tests/test_sse_diff.py` and `tests/test_phase3_telemetry.py`).
2. **Non-Blocking Event Loop (`app.py`, `ports.py`, `stats.py`):**
   - Wrap `collect_snapshot()`, `check_port_availability()`, `suggest_free_ports()`, `check_preflight_collisions()`, `plan_port_change()`, `get_docker_client()`, and SQLite writes inside `asyncio.to_thread()`.
   - Refactor `check_preflight_collisions()` in `ports.py` to accept/capture a single shared snapshot of `(reservations, host_ports, docker_containers)` once per call rather than re-scanning OS sockets and Docker on every port in the loop.
3. **Auth Session Read Cache & SQLite Hygiene (`auth.py`, `store.py`):**
   - Add an in-memory TTL cache (30s TTL, thread-safe lock) in `AuthManager.validate_session()`, invalidated immediately on `logout`, `delete_user`, `revoke_sessions`, and role/password updates.
   - Add `CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)`.
   - Batch `record_health_batch()` and `bulk_action()` into single SQLite transactions.
   - Prune `events` every 50 inserts and in `background_maintenance` instead of running 2 `DELETE NOT IN` table scans on every single `log_event()`.
4. **Adaptive Docker Stats & Bounded Favicon Pool (`discovery/docker_src.py`, `favicon.py`):**
   - Track active SSE client count; pause `stats_worker` when 0 clients are connected and poll every 6s while active.
   - Add per-`app_id` singleflight lock + dedicated bounded `ThreadPoolExecutor(max_workers=4)` for favicon probes so slow non-HTTP TCP ports never block discovery or API calls.
   - Lazy-initialize `DUMMY_BCRYPT_HASH` in `auth.py` so CLI commands avoid ~100ms bcrypt work at import time.

### Frontend Performance (`portly/frontend/`)
1. **Split Contexts / Store Subscriptions (`src/state/`):**
   - `TelemetryContext` holds `stats`, `lastScanTime`, and live per-app metrics (`cpu`, `ram`, `uptime`) updated on 3s `stats` SSE events.
   - `AppsContext` holds `apps`, `conflicts`, `categories`, `views`, `rules`, `events`, updated only on structural `snapshot` events or user mutations.
   - Result: `HomeView`, `TableView`, `Sidebar`, `Toolbar`, and open `AppDetailDrawer` tabs **do not re-render** every 3 seconds when only CPU/RAM ticks!
2. **Modular Code Splitting & Memoization:**
   - Break `App.tsx` (1379 LOC) into `AppShell` + custom hooks (`usePortlyStream`, `usePortlyFilters`, `useSafeMode`, `useKeyboardShortcuts`).
   - Split `AppDetailDrawer` (formerly 1953 LOC) into lazy-loaded tab modules (`OverviewTab`, `LogsTerminalTab`, `NetworkPortsTab`, `SettingsTab`, `HistoryTab`).
   - Memoize `filteredLogs` and compile `RegExp` once per query; add `AbortController` + in-flight guard on log polling.
   - Debounce port availability checks (`250ms`) with monotonic request sequence IDs; remove duplicate deploy port check in `AddAppModal`.

---

## 7. Complete Bug Fix & Feature Readiness Matrix

### Backend Fixes
| ID | Defect | Fix | Files |
|---|---|---|---|
| B1 | Local custom app duplicates host listener & triggers false port conflict | Reconcile running `custom:<id>` with matching `host:` socket on same port/proto (adopt runtime PID/CPU/RAM onto custom item; suppress duplicate `host:` entry) | `discovery/merge.py` |
| B2 | Remote/LAN custom app forces `bind=0.0.0.0` → opens `localhost` everywhere | Preserve explicit `host` field; build `open_url`, `/favicon`, `/tls`, and `/proxy-config` from `host` when non-local instead of rewriting `0.0.0.0` | `discovery/merge.py`, `app.py`, `favicon.py` |
| B3 | Editing custom app overwrites masked `env` secrets with `"********"` | In `upsert_custom_app`, merge against existing stored `env` and keep stored value whenever incoming value is `"********"` | `store.py`, `app.py` |
| B4 | Docker port change & rollback drop `NetworkMode`, stale snapshot order, block bind-only edit | Copy `NetworkMode` on recreate/rollback; verify `Running` after rollback; pick newest snapshot by timestamp; exempt app's own current binding in `plan_port_change`; persist custom app `bind` with rollback on restart failure | `actions/docker_actions.py`, `ports.py`, `app.py` |
| B5 | HTTPS services fail health/favicon/open_url; `tls_days_remaining: null` triggers false warning; IPv6 unbracketed | Support HTTPS probing in `health.py` & `favicon.py`; parse `<link rel="icon">`; honor `url_override` & `icon`; add `POST /api/apps/{id}/favicon/refresh`; bracket IPv6 literals; emit `https://` for TLS apps; populate TLS status in background poller & guard `null` in UI | `health.py`, `favicon.py`, `discovery/merge.py`, `app.py` |
| B6 | `degraded` health state discarded; Docker `healthy` misread as `ok=False` | Store `status` (`up`/`degraded`/`down`), `http_code`, and `error` in `health_history`; recognize `healthy` in `get_app_detail` | `store.py`, `health.py`, `app.py` |
| B7 | Container `exec` aborts after 3s silence; `/exec/{id}/kill` 404s | Use dedicated Docker client with `timeout=exec_timeout+5` for exec; cancel cleanly without invalid endpoint call | `actions/docker_actions.py`, `app.py` |
| B8 | `log_file` inside `workdir` rejected on save/import; custom app child zombies | Pass `workdir=` to `_is_safe_log_path` on save/import/stream; reap exited `Popen` handles | `app.py`, `store.py`, `actions/process_actions.py` |
| B9 | Missing `unpin` & `reorder` endpoints; silent 200 on bad bulk/stack/update actions | Add `unpin` to `/api/apps/bulk`; add `POST /api/apps/reorder`; return 400/503/500 on invalid action or failure; discover host Compose projects in `GET /api/stacks`; fix category rule `label` operator & blank value; fix stable ID collisions & multi-port notification spam; emit SSE on Safe Mode auto-relock; pass real `actor` to audit log | `app.py`, `store.py`, `categories.py`, `notifications.py`, `discovery/{docker_src,host,merge}.py` |
| B10 | Localhost/API/LAN ergonomics | Allow `Authorization: Bearer` requests without `Origin`; reload `public_host` dynamically in CSRF/CORS; fix `cli.py` start/stop for host apps; pass `store=store` to `suggest_free_ports` in preflight | `app.py`, `ports.py`, `cli.py` |

### Frontend Fixes
| ID | Defect | Fix | Files |
|---|---|---|---|
| F1 | Pinning is one-way permanent | Add Pin/Unpin toggle on every card, table row, inspector header, and `BulkActionBar` | `HomeView`, `TableView`, `AppDetailDrawer`, `BulkActionBar` |
| F2 | Cannot delete custom apps, categories, or saved views | Wire `api.deleteCustomApp`, `api.deleteCategory`, `api.deleteView` with accessible `ConfirmDialog` | `SettingsTab`, `Sidebar`, `ServicesToolbar` |
| F3 | Fake drag handles & dead Manual Order | Real HTML5 drag-and-drop reordering on Home cards and Table rows persisting `sort_order` via `POST /api/apps/reorder`; fix `BoardView` `onDragEnd` & drag highlight | `HomeView`, `TableView`, `BoardView` |
| F4 | Filter-to-zero shows "discovery is running…" | Separate `apps.length === 0 && initialLoading` from `filteredApps.length === 0` with one-click `"Reset filters"` | `EmptyState`, `HomeView`, `ServicesView` |
| F5 | Logs & Change Port buttons open wrong tab; Adopt loses `cmdline`/`cwd` | Support `initialTab` in `AppDetailDrawer`; fetch `api.getAppDetail` before opening Adopt form | `AppShell`, `AppDetailDrawer`, `ConflictsView`, `AddAppModal` |
| F6 | Preferences reset on reload; Settings hidden on non-Ports tabs | Persist `default_nav`, `view_type`, `visible_fields`, `group_by`, `sort_by` via `api.updateSettings`; move Settings entry to Sidebar footer | `AppShell`, `Sidebar`, `CustomizeDrawer` |
| F7 | Viewer & Safe Mode UX traps | Hide/disable mutating UI when `readOnly`; show lock indicator + inline 1-click **"Unlock for 5m"** flow when Safe Mode blocks an action | `Sidebar`, `HomeView`, `TableView`, `AppDetailDrawer`, `StacksView`, `ConflictsView`, `SystemDrawer`, `CommandPalette` |
| F8 | Grouped/Board/Exposed silent drops & dropdown bugs | Include `unknown` status and uncategorized items in groups/board; match IPv6 `::` in Exposed; close dropdowns on click-outside & Escape; add Cancel button in `StacksView`; fix `HistoryView` badges & `@keyframes spin`; refresh Activity live via SSE | `TableView`, `BoardView`, `StacksView`, `HistoryView`, `Dropdown` |

---

## 8. Constraints & Verification Gates

- **Local-first / zero external network calls:** All fonts/SVGs remain self-contained in `portly/frontend/public/fonts` and inline SVG.
- **Committed built frontend:** Rebuild `npm --prefix portly/frontend run build` after frontend edits so `portly/frontend/dist` stays in sync.
- **Test & Quality Gates:**
  - `python -m compileall -q portly`
  - `python -m pytest tests --ignore=tests/e2e -q` (all existing + new unit/integration tests pass)
  - `npm --prefix portly/frontend run test` (Vitest passes)
  - `npm --prefix portly/frontend run build` (0 TypeScript errors, 0 Vite warnings)
  - `python -m pytest -o addopts= tests/e2e -q` (Playwright E2E suite passes against redesigned UI)
  - `npm --prefix portly/frontend run axe` (0 serious/critical WCAG 2.1 AA violations in Dark & Light across Home, Services Table/Grid/List/Board, Inspector, Add App)
  - Visual screenshot QA at Desktop (`1440×900`), Laptop (`1280×800`), Tablet (`768×1024`), and Mobile (`390×844`) in Dark, Light, and OLED themes.
  - Update `DESIGN.md` to document the new Portly Studio v2 design system once shipped.
