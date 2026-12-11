# Portly v3 "Launcher" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Portly from a raw-port table into an app-store/Homepage-style launcher for every port, process and container on the laptop, with 6 switchable layouts (default D), 10 themes, full mobile support, lower resource use, and corrected discovery logic.

**Architecture:** Backend keeps its current discovery → merge → SSE pipeline. We add three small backend modules (identity, system ports, web probe) that *annotate* each existing app record with new fields (`display_name`, `group_id`, `is_web`, `is_system_port`), so no existing endpoint or action changes shape. The frontend gets a layout registry (`src/layouts/`) and a theme registry (`src/theme/`), both lazy-loaded; `HomeView` becomes a thin switch over the chosen layout. App details move into one shared `AppDetail` (drawer on desktop, routed full page on phone) that wraps the existing inspector tabs.

**Tech Stack:** Python 3.13 + FastAPI + SQLite (existing `.venv`), React 19 + Vite 6 + TypeScript 5.7 strict + vitest 5 + Playwright (e2e). **No new runtime dependencies** (ask the user before adding any).

**Spec / decisions:** `/root/.gemini/antigravity/brain/bd686fb6-55b8-4c6e-bd91-e1499f6119a2/portly_redesign_plan.md` (user-approved v3 + section 8) and mockups in `.../scratch/mock/{A..F,T}.html` + `option_*.png`, `themes.png`. Existing specs: `docs/superpowers/specs/2026-12-11-portly-v2-redesign-design.md`, `DESIGN.md`, `PRODUCT.md`, `AGENTS.md`.

## Global Constraints

Every task implicitly includes these. Values are exact.

- **Commands** (repo root `/mnt/sg/Sea/6Repo/portly`):
  - Backend tests: `nice -n 19 taskset -c 0-1 .venv/bin/python -m pytest tests --ignore=tests/e2e -q -p no:cacheprovider` (single file: append `tests/test_x.py -q`).
  - Frontend: `cd portly/frontend && nice -n 19 taskset -c 0-1 npx tsc --noEmit` / `npx vitest run [file]` / `npm run build`.
  - E2E: `.venv/bin/python -m pytest -o addopts= tests/e2e -q` (needs a built frontend).
  - Use `.venv/bin/python`, never system `python` (system has no pytest).
  - Long runs go in a background task, never a detached `setsid`/`nohup`.
- **Thermal rule:** heavy jobs run under `nice -n 19 taskset -c 0-1`; stop if any `/sys/class/thermal/thermal_zone*/temp` ≥ 83000, resume ≤ 77000.
- **Package managers:** `pip`/`.venv` for Python, `npm` for the frontend. No new deps without asking.
- **`portly/frontend/dist` is committed.** Run `npm run build` and commit `dist` at the end of every phase that touches `portly/frontend/src`.
- **Offline-only:** no CDN fonts/scripts/styles/images; all assets vendored under `portly/frontend/public`.
- **No `alert()`/`confirm()`:** use `Toast` / `ConfirmDialog` with ARIA and `useFocusTrap`.
- **Overlays** render inside `#portly-app-root`; `useFocusTrap` inerts only background siblings, never the root.
- **Safe Mode** gates every new mutating endpoint/action. CSRF + Host validation apply to all POST/PUT/PATCH/DELETE. Add a test per new mutating endpoint in the style of `tests/test_actions_safe_mode.py`.
- **Stable ID prefixes:** `docker:`, `host:`, `custom:`. Never change existing app ids.
- **API compatibility:** only *add* fields/settings keys. Never remove or rename fields in `/api/apps`, `/api/stream`, `/api/settings`.
- **Settings keys** (stored via `/api/settings`, validated in `app.py` `ALLOWED_SETTINGS_KEYS` / `_normalize_settings`): existing `theme, default_view, accent, density, ...`; new `layout` (`a|b|c|d|e|f`, default `d`), `show_system_ports` (`true|false`, default `false`), `system_ports_extra` (comma-separated ints, default empty).
- **Theme ids (exact):** `light, dark, oled, midnight, nord, dracula, solarized, rose, forest, sunset`, plus the pseudo-value `system`. Existing `dark|light|oled|system` stay valid.
- **Layout ids (exact):** `a` App Store, `b` Dashboard, `c` Split, `d` Compact Dock (default), `e` Terminal, `f` Glass Bento.
- **Breakpoints (exact):** phone `< 700px`, tablet `700–1023px`, desktop `>= 1024px`. Detail = full routed page on phone, drawer on tablet (60vw) and desktop (480px).
- **Touch targets** ≥ 44×44 CSS px on phone. No hover-only actions. Respect `prefers-reduced-motion`.
- **Resource budgets (must pass in Task 7.2):** backend idle RSS ≤ 40 MB; backend idle CPU ≤ 1 % with no browser tab; initial JS ≤ 100 KB gzip; initial CSS ≤ 10 KB gzip; Lighthouse mobile performance ≥ 95; **0** SSE/network updates while the tab is hidden.
- **Accessibility:** axe-core 0 serious/critical on every layout × theme checked; text contrast ≥ 4.5:1 for all 10 themes (extend `src/styles/tokens.test.ts`).
- **Commit style:** conventional commits (`feat(...)`, `fix(...)`, `perf(...)`, `test(...)`), one commit per task.

## Review Focus

Inputs the spec implies but no obvious task exercises; each has a pinned test in the owning task.

1. A web server listening on a system port (e.g. nginx on 22/53) must **not** be hidden (Task 2.2).
2. Hidden system ports must **still** participate in conflict detection (Task 2.2).
3. Container with two published ports → one tile, two ports, OPEN picks the first web port (Task 2.1, 4.1).
4. Page opened from a phone via `http://192.168.x.x:5533` → OPEN links must use that host, not `localhost` (Task 2.4).
5. Unknown/odd theme or layout value in settings or localStorage must fall back to default, never crash (Task 3.1, 3.2).
6. SSE reconnect after the tab becomes visible again must fetch fresh data once, not duplicate listeners (Task 1.1).
7. 500+ apps must not freeze scrolling (Task 1.4).
8. Direct load of `/app/<id>` for an id that no longer exists shows a "not found" state, not a blank page (Task 5.2).

## File Structure

**Backend (create):**
- `portly/backend/identity.py` — friendly names + grouping (`friendly_name`, `group_id_for`, `annotate_identity`).
- `portly/backend/system_ports.py` — `DEFAULT_SYSTEM_PORTS`, `is_system_port`.
- `portly/backend/webprobe.py` — cached HTTP probe (`WebProbe`).
- `tests/test_identity.py`, `tests/test_system_ports.py`, `tests/test_webprobe.py`, `tests/test_stream_diff.py`, `tests/test_settings_layout_theme.py`, `tests/test_merge_annotations.py`.

**Backend (modify):** `portly/backend/discovery/merge.py` (call annotators, conflict notes), `portly/backend/app.py` (settings keys, SSE apps-diff, probe wiring), `portly/backend/stats.py` (CPU smoothing).

**Frontend (create):**
- `src/theme/themes.ts` (registry), `src/theme/useTheme.ts`, `src/styles/themes/{midnight,nord,dracula,solarized,rose,forest,sunset}.css`.
- `src/layouts/registry.ts`, `src/layouts/types.ts`, `src/layouts/groupApps.ts`, `src/layouts/AppTile.tsx`, `src/layouts/AppGlyph.tsx`, `src/layouts/{DockLayout,StoreLayout,BentoLayout,DashboardLayout,SplitLayout,TerminalLayout}.tsx`, `src/styles/layouts/{dock,store,bento,dashboard,split,terminal}.css`.
- `src/hooks/usePageVisible.ts`, `src/hooks/useBreakpoint.ts`, `src/hooks/useAppRoute.ts`, `src/hooks/useVirtualList.ts`.
- `src/components/AppDetail.tsx`, `src/components/BottomNav.tsx`, `src/components/AppearanceSettings.tsx`, `src/components/SystemPortsChip.tsx`, `src/components/QuickActionsMenu.tsx`.
- Tests next to each (`*.test.ts(x)`), `tests/e2e/test_launcher_flows.py`, `tests/e2e/test_mobile.py`, `tests/e2e/test_audit_actions.py`.
- `scripts/perf_baseline.py`, `docs/perf/baseline.json`, `docs/perf/final.json`, `docs/superpowers/reports/phase0-bug-list.md`.

**Frontend (modify):** `src/types.ts` (new `AppItem` fields), `src/App.tsx` (theme/layout/route/BottomNav), `src/state/AppsContext.tsx` (visibility), `src/components/HomeView.tsx` (thin layout switch), `TopBar.tsx` (slim), `Sidebar.tsx` (hide on phone), `TableView.tsx` (cards on phone), `CustomizeDrawer.tsx` (mount `AppearanceSettings`), `src/styles/*.css`, `vite.config.ts` (chunking), `index.html` (theme-color).

## Interface Contracts (shared by many tasks)

```python
# portly/backend/identity.py
def friendly_name(app: dict) -> str: ...
def group_id_for(app: dict) -> str: ...
def annotate_identity(apps: list[dict]) -> None: ...   # mutates: sets display_name, group_id

# portly/backend/system_ports.py
DEFAULT_SYSTEM_PORTS: frozenset[int]
def is_system_port(app: dict, extra: frozenset[int] = frozenset()) -> bool: ...

# portly/backend/webprobe.py
class WebProbe:
    def __init__(self, ttl_sec: float = 300.0, timeout_sec: float = 0.6): ...
    def cached(self, host: str, port: int) -> bool | None: ...       # None = not probed yet
    async def probe(self, host: str, port: int) -> bool: ...          # HTTP(S) answers any HTTP status line
```

```ts
// src/types.ts additions to AppItem (all optional for backward compat)
display_name?: string;       // friendly name; UI falls back to name
group_id?: string;           // same group_id => one tile
is_web?: boolean | null;     // true web, false non-web, null unknown
is_system_port?: boolean;

// src/theme/themes.ts
export type ThemeId = 'light'|'dark'|'oled'|'midnight'|'nord'|'dracula'|'solarized'|'rose'|'forest'|'sunset';
export interface ThemeDef { id: ThemeId; label: string; scheme: 'light'|'dark'; swatch: [string,string,string]; }
export const THEMES: readonly ThemeDef[];
export const DEFAULT_THEME: ThemeId;                  // 'dark'
export function isThemeId(v: unknown): v is ThemeId;
export function loadThemeCss(id: ThemeId): Promise<void>; // dynamic import of the theme css (no-op for light|dark|oled)

// src/layouts/types.ts
export type LayoutId = 'a'|'b'|'c'|'d'|'e'|'f';
export interface AppGroup { id: string; name: string; apps: AppItem[]; primary: AppItem; category_id: string; status: AppItem['status']; }
export interface LayoutProps {
  groups: AppGroup[]; telemetry: { cpu?: number; ram?: number; disk?: number; ports?: number; conflicts: number };
  onOpen(group: AppGroup): void;       // opens primary.open_url in a new tab
  onSelect(group: AppGroup): void;     // opens AppDetail
  onTogglePin(group: AppGroup): void;
  density: 'comfy'|'compact';
}
// src/layouts/registry.ts
export const LAYOUTS: Record<LayoutId, { label: string; component: React.LazyExoticComponent<React.ComponentType<LayoutProps>> }>;
export const DEFAULT_LAYOUT: LayoutId;                // 'd'
export function isLayoutId(v: unknown): v is LayoutId;
```

---

# PHASE 0 — Baseline and deep audit (no product code changes)

### Task 0.1: Resource baseline script

**Files:**
- Create: `scripts/perf_baseline.py`, `docs/perf/baseline.json`

**Interfaces:**
- Produces: `docs/perf/baseline.json` with exactly these keys: `backend_idle_rss_mb`, `backend_idle_cpu_pct`, `js_gzip_kb`, `css_gzip_kb`, `sse_snapshot_events_per_min_idle`, `sse_stats_events_per_min_idle`, `sse_bytes_per_min_idle`, `hidden_tab_updates_per_min`, `lighthouse_mobile_perf` (number or `null` if Lighthouse is not installed), `cpu_reading_samples` (list of 20 `/api/stats` CPU values taken 1 s apart). Task 7.2 produces `docs/perf/final.json` with the same keys.

- [ ] **Step 1:** Write `scripts/perf_baseline.py` that starts a throwaway server like `tests/e2e/conftest.py` does (temp `PORTLY_DATA_DIR`, port from a free-port helper, seeded admin session cookie `portly_session`), waits 60 s with no client for RSS/CPU (use `psutil.Process(pid)`, `cpu_percent(interval=30)` twice), then opens Chromium (`/usr/bin/chromium`, `--no-sandbox`) with an init script that wraps `window.EventSource` to count `snapshot`/`stats` events and bytes; measure 60 s visible; then simulate hidden (override `document.visibilityState`/`document.hidden` and dispatch `visibilitychange`) and count events for 60 s. gzip sizes come from `gzip.compress` over `portly/frontend/dist/assets/*.js|css` that `dist/index.html` loads eagerly (not lazy chunks).
- [ ] **Step 2:** Run `nice -n 19 .venv/bin/python scripts/perf_baseline.py --out docs/perf/baseline.json`. Expected: file written, all keys present, exit 0.
- [ ] **Step 3:** Commit `docs(perf): record v2 baseline`.

### Task 0.2: Action-by-action audit as e2e tests

**Files:**
- Create: `tests/e2e/test_audit_actions.py`, `docs/superpowers/reports/phase0-bug-list.md`
- Reuse fixtures from `tests/e2e/conftest.py` (`authenticated_context`, `portly_server_info`).

**Interfaces:**
- Produces: bug list with ids `BUG-01…`; each failing flow is marked `@pytest.mark.xfail(strict=True, reason="BUG-NN")` so later tasks flip it green by deleting the marker.

- [ ] **Step 1:** Write one test per flow below, each asserting the visible result in the real UI (not only the API). Use a custom app that runs `python -m http.server <port>` as the safe target; never stop or restart real containers.
  - Flows: add custom app (host/port/name/icon); edit name + category + tags + notes; pin/unpin; hide/show hidden; reorder; start custom app, see status `up`, stop it, see `down`; change a custom app port with preflight collision warning; adopt a host process; bulk action on 3 apps; create/delete category, rule, saved view; Safe Mode lock → mutation blocked → unlock prompt → mutation allowed → auto-relock; export then import settings round-trip; create user, change role, change password, delete user (admin) and viewer cannot mutate; settings change (theme, refresh interval) persists after reload; webhook test shows inline result; command palette (⌘K) finds an app by port and opens it; keyboard shortcuts modal; logout then login; first-run setup screen on `fresh_portly_server_info`.
  - Also assert for each page (Home, Services, Stacks, Conflicts, Activity): no console error, no HTTP ≥ 400, no horizontal scrollbar at 1440 and at 390 px width.
- [ ] **Step 2:** Run `nice -n 19 .venv/bin/python -m pytest -o addopts= tests/e2e/test_audit_actions.py -q`. For each failure, add an entry to the bug list (`BUG-NN | page | steps | expected | actual | severity | owning task`), then mark that test xfail strict with the id. Do **not** fix anything in this task.
- [ ] **Step 3:** Commit `test(e2e): phase-0 audit flows and bug list`.

### Task 0.3: Verify the suspected data bugs before fixing them

**Files:**
- Modify: `docs/superpowers/reports/phase0-bug-list.md`

- [ ] **Step 1:** With the real host, dump `GET /api/apps` and `GET /api/stream` for 90 s (use the audit seed from Task 0.2 plus the live app at `127.0.0.1:5533` through an admin session you create in a *throwaway* data dir, never the user's DB). Record in the bug list, with evidence (counts and the offending records): (a) entries sharing a name (`python3`, `hermes`, `forgejo-app-1`), (b) the two `qbittorrent` rows on `:6881` and `:8080` and whether the reported conflict with `searxng :8080` is **real** (same host port, wildcard bind) or **false** (different bind IPs / protocols), (c) share of `snapshot` vs `stats` SSE events at idle (hypothesis: `health_latency_ms` is missing from `_SSE_VOLATILE_FIELDS` in `portly/backend/app.py:97` so every health probe forces a full snapshot), (d) the first `/api/stats` CPU readings (hypothesis: `psutil.cpu_percent(interval=None)` in `portly/backend/stats.py:79` returns meaningless values when called twice within ~1 s).
- [ ] **Step 2:** Commit `docs: phase-0 hypotheses verified`.

**Phase 0 gate:** show the user `docs/perf/baseline.json` and the bug list. Tasks in later phases that reference a hypothesis must be adjusted if Task 0.3 disproves it.

---

# PHASE 1 — Performance first

### Task 1.1: Pause live updates while the tab is hidden

**Files:**
- Create: `portly/frontend/src/hooks/usePageVisible.ts`, `portly/frontend/src/hooks/usePageVisible.test.ts`
- Modify: `portly/frontend/src/state/AppsContext.tsx:156-300` (the SSE `useEffect`), `portly/frontend/src/state/state.test.tsx`

**Interfaces:**
- Produces: `export function usePageVisible(): boolean` (true when `document.visibilityState === 'visible'`; updates on `visibilitychange`).

- [ ] **Step 1: Failing tests.** `usePageVisible.test.ts`: `returns true initially`, `returns false after visibilitychange with hidden`. In `state.test.tsx` add `closes the EventSource when hidden and reopens once, with one refresh, when visible` using a stub `EventSource` that counts constructions and `close()` calls; assert after hide→show: constructions == 2, closes == 1, `api.getApps` called exactly once more, and no listeners accumulate (the first stub's handlers are not invoked after close).
- [ ] **Step 2:** Run `npx vitest run src/hooks/usePageVisible.test.ts src/state/state.test.tsx`. Expected: FAIL (hook missing).
- [ ] **Step 3: Implement** the hook, then in `AppsProvider` make the SSE effect depend on `visible`: when hidden → close `es`, clear `fallbackInterval` and `reconnectTimeout`; when visible → run `refresh()` once, then `connectSSE()`. The 4 s polling fallback must also stop while hidden.
- [ ] **Step 4:** Run the same command. Expected: PASS. Run full `npx vitest run`: all pass.
- [ ] **Step 5:** Commit `perf(ui): pause SSE and polling while tab hidden`.

### Task 1.2: Stop health probes from forcing full snapshots

**Files:**
- Modify: `portly/backend/app.py:97-107` (`_SSE_VOLATILE_FIELDS`)
- Test: `tests/test_stream_diff.py` (create)

- [ ] **Step 1: Failing test** `test_health_latency_change_is_not_structural`: build two `safe_apps` lists differing only in `health_latency_ms`; assert `_sse_structural_fingerprint(a, [], True, "") == _sse_structural_fingerprint(b, [], True, "")`. Second test `test_status_change_is_structural`: differing `status` → fingerprints differ. (Skip this task if Task 0.3(c) disproved the hypothesis; instead record the real cause.)
- [ ] **Step 2:** Run `.venv/bin/python -m pytest tests/test_stream_diff.py -q`. Expected: first test FAILS.
- [ ] **Step 3:** Add `"health_latency_ms"` (and any other per-probe numeric found in 0.3, e.g. `health_checked_at`) to `_SSE_VOLATILE_FIELDS`; make sure `_build_app_metrics` carries latency if the UI shows it.
- [ ] **Step 4:** Run the test file + full backend suite. Expected: PASS.
- [ ] **Step 5:** Commit `perf(sse): exclude health latency from structural fingerprint`.

### Task 1.3: Cheaper idle polling and stable CPU reading

**Files:**
- Modify: `portly/backend/app.py:429-440` (`background_poller`), `portly/backend/stats.py:73-80`
- Test: `tests/test_poller_interval.py` (create), `tests/test_stats_cpu.py` (create)

**Interfaces:**
- Produces: `def poller_sleep_seconds(interval: float, dashboard_active: bool, wants_events: bool) -> float` in `app.py`; `def smoothed_cpu(raw: float, now: float) -> float` in `stats.py` (module state: last value + last timestamp).

- [ ] **Step 1: Failing tests.** `poller_sleep_seconds(3, True, False) == 3.0`; `(3, True, True) == 3.0`; `(3, False, False) == 30.0`; `(3, False, True) == 12.0` (webhooks or `notify_new_ports` enabled keep the old idle cadence); `(0.2, True, False) == 1.0` (floor). CPU: calling `smoothed_cpu` twice within 0.9 s returns the previous value (no 0 % spike); `smoothed_cpu(80, t)` after `smoothed_cpu(0, t-5)` returns a value between 0 and 80 (EMA with alpha 0.4).
- [ ] **Step 2:** Run `.venv/bin/python -m pytest tests/test_poller_interval.py tests/test_stats_cpu.py -q`. Expected: FAIL (names missing).
- [ ] **Step 3: Implement** both functions and use them: `background_poller` computes `wants_events` from settings `webhook_enabled` or `notify_new_ports`; `collect_snapshot` replaces `round(psutil.cpu_percent(interval=None), 1)` with `smoothed_cpu(...)`.
- [ ] **Step 4:** Run the two files plus full backend suite. Expected: PASS.
- [ ] **Step 5:** Commit `perf(backend): 30s idle polling without webhooks; smooth CPU reading`.

### Task 1.4: Virtualised lists for large app counts

**Files:**
- Create: `portly/frontend/src/hooks/useVirtualList.ts`, `portly/frontend/src/hooks/useVirtualList.test.ts`

**Interfaces:**
- Produces: `export function useVirtualList(opts: { count: number; itemHeight: number; overscan?: number; containerRef: React.RefObject<HTMLElement | null> }): { start: number; end: number; padTop: number; padBottom: number }` (renders items `[start, end)`; for grid layouts callers pass `count = ceil(items / columns)` rows).

- [ ] **Step 1: Failing tests:** with `count: 1000, itemHeight: 50`, container height 500, scrollTop 0 → `start === 0`, `end <= 12` (10 visible + overscan 2 default); after scrollTop 5000 → `start >= 98`; `padTop + (end-start)*50 + padBottom === 50000`.
- [ ] **Step 2:** Run `npx vitest run src/hooks/useVirtualList.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** with a passive `scroll` listener and `ResizeObserver` on the scroll container; no libraries. Used by Tasks 4.x (grid rows) and the Services list.
- [ ] **Step 4:** Run test. Expected: PASS.
- [ ] **Step 5:** Commit `perf(ui): add useVirtualList hook`.

### Task 1.5: Bundle and CSS budget guard

**Files:**
- Modify: `portly/frontend/vite.config.ts`
- Create: `portly/frontend/src/budget.test.ts`

- [ ] **Step 1: Failing test** `budget.test.ts` (runs after build, skipped when `dist` is missing): read `dist/index.html`, sum gzip size of eagerly referenced `.js` ≤ 100 KB and `.css` ≤ 10 KB.
- [ ] **Step 2:** `npm run build && npx vitest run src/budget.test.ts`. Record current numbers; expect FAIL on CSS (today ≈ 62 KB raw).
- [ ] **Step 3: Implement:** keep `react` manual chunk; set `build.cssCodeSplit: true`; move layout/theme CSS imports into lazy components (done properly in Phases 3–4; this task only adds the guard and moves existing heavy rule blocks — `CustomizeDrawer`, `SystemDrawer`, `UserManagementDrawer`, inspector tabs — into CSS imported by those lazy components). Re-run until the guard passes or document the remaining gap in the bug list with its owning later task (the guard may be marked `it.skip` until Task 7.2, but must exist).
- [ ] **Step 4:** Commit `perf(ui): split CSS by lazy surface and add bundle budget test`.

---

# PHASE 2 — Logic: identity, system ports, web probe, URLs, conflicts

### Task 2.1: Friendly names and grouping

**Files:**
- Create: `portly/backend/identity.py`, `tests/test_identity.py`
- Modify: `portly/backend/discovery/merge.py:285-392` (call `annotate_identity(final_apps)` once, after overrides)

**Interfaces:**
- Produces: `friendly_name(app) -> str`, `group_id_for(app) -> str`, `annotate_identity(apps) -> None` (sets `display_name`, `group_id` on every app dict; never mutates `id`/`name`).
- Rules (exact): precedence for `display_name`: user override (`name` set by user when `category_mode`/override exists — i.e. if the stored override has a name use it) → docker label `com.docker.compose.service` title-cased → image repo basename without registry/tag (`lscr.io/linuxserver/qbittorrent:latest` → `Qbittorrent`) → container name with trailing `-<digit>` removed → process name (`python3` + cmdline containing a script/module → that script/module basename, e.g. `python3 -m http.server` → `http.server`) → `name`. Title-case rule: split on `-`/`_`, capitalise words, keep known acronyms uppercase (`DNS`, `SSH`, `SMB`, `UI`, `API`). `group_id`: for docker → `docker:<compose_project or container_name>/<compose_service or container_name>`; for host → `host:<process_name>:<pid>`; for custom → its id. Two apps with equal `group_id` are one tile.

- [ ] **Step 1: Failing tests** (names exact): `test_image_basename_becomes_title`, `test_compose_service_label_wins_over_image`, `test_trailing_replica_digit_stripped`, `test_python_module_name_used`, `test_user_override_wins`, `test_same_container_two_ports_share_group_id` (qbittorrent 6881 and 8080 → same `group_id`), `test_different_containers_do_not_share_group_id`, `test_annotate_does_not_change_id_or_name`. Plus `tests/test_merge_annotations.py::test_merge_adds_fields` asserting `merge_discovered_apps` output records all contain `display_name` and `group_id`.
- [ ] **Step 2:** Run `.venv/bin/python -m pytest tests/test_identity.py tests/test_merge_annotations.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** per the rules above (pure functions, no I/O).
- [ ] **Step 4:** Run those files + full backend suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(discovery): friendly names and group ids`.

### Task 2.2: System ports (hidden by default, still conflict-checked)

**Files:**
- Create: `portly/backend/system_ports.py`, `tests/test_system_ports.py`
- Modify: `portly/backend/discovery/merge.py` (annotate `is_system_port` after conflict detection, using settings `system_ports_extra`), `portly/backend/app.py` settings keys (see Task 2.5)

**Interfaces:**
- `DEFAULT_SYSTEM_PORTS = frozenset({22, 53, 67, 68, 111, 123, 137, 138, 139, 445, 631, 5353})` (SSH, DNS, DHCP, rpcbind, NTP, NetBIOS, SMB, CUPS, mDNS).
- `is_system_port(app, extra=frozenset()) -> bool` is `True` only if `port in DEFAULT|extra` **and** app is `source == "host"` **and** `pinned` is false **and** `is_web` is not `True` (a web server on a system port stays visible) **and** it is not a custom app.

- [ ] **Step 1: Failing tests:** `test_sshd_22_is_system`, `test_smbd_445_is_system`, `test_web_on_port_22_is_not_system` (`is_web=True`), `test_pinned_system_port_is_visible`, `test_custom_app_never_system`, `test_docker_container_on_53_not_system` (source docker), `test_extra_ports_honoured` (`extra={9999}`), `test_system_ports_still_conflict` (merge two host listeners on 53 with wildcard bind → conflict list contains port 53 even though both are `is_system_port`).
- [ ] **Step 2:** Run `.venv/bin/python -m pytest tests/test_system_ports.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** the module and the single call in `merge_discovered_apps` (annotation only; do not filter apps server-side — filtering is a UI concern so counts and conflicts stay truthful).
- [ ] **Step 4:** Run file + full backend suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(discovery): flag system ports without hiding them from conflict detection`.

### Task 2.3: Cached web probe

**Files:**
- Create: `portly/backend/webprobe.py`, `tests/test_webprobe.py`
- Modify: `portly/backend/app.py` (instantiate `web_probe = WebProbe()`; in `background_health_poller` probe up to 8 un-probed listening host/docker ports per cycle; `merge` reads `web_probe.cached(host, port)` into `is_web`)

**Interfaces:** `WebProbe` as in the contracts. `probe` sends `HEAD / HTTP/1.0` over TCP (`asyncio.open_connection`, timeout `timeout_sec`), returns `True` if the reply starts with `HTTP/`; for ports 443/8443/9443 or when the plain probe fails with a TLS-looking reset, retry once with `ssl` unverified context; always closes the socket; never raises.

- [ ] **Step 1: Failing tests** using a local `asyncio.start_server` fixture: `test_http_server_detected` → True; `test_non_http_server_false` (server that writes `SSH-2.0-test`) → False; `test_closed_port_false`; `test_result_cached_for_ttl` (second `probe` within ttl doesn't reconnect: count server connections == 1); `test_cached_none_before_probe`; `test_timeout_returns_false` (server that never replies, `timeout_sec=0.2`, total time < 0.6 s).
- [ ] **Step 2:** Run `.venv/bin/python -m pytest tests/test_webprobe.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** Probe only loopback/own-host addresses (use `127.0.0.1` for wildcard binds); never probe `custom` apps with remote hosts (SSRF guard — test `test_remote_custom_host_not_probed`).
- [ ] **Step 4:** Run file + full backend suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(discovery): cached HTTP probe sets is_web`.

### Task 2.4: Correct OPEN URL for remote browsers (phone)

**Files:**
- Modify: `portly/frontend/src/state/AppsContext.tsx` (`resolveAppUrl`), `portly/backend/discovery/merge.py` (`open_url` when `public_host` empty)
- Test: `portly/frontend/src/state/state.test.tsx`, `tests/test_merge_annotations.py`

- [ ] **Step 1: Failing tests.** Frontend: with `window.location.hostname = '192.168.1.20'` and an app `{open_url: 'http://localhost:8096', is_web: true}` → `resolveAppUrl(app).open_url === 'http://192.168.1.20:8096'`; with hostname `localhost` unchanged; with `url_override` set → never rewritten; `is_web === false` → `open_url` becomes `''` (UI shows Copy address instead of OPEN). Backend: when `public_host` is set, `open_url` uses it (existing behaviour, pin with a test).
- [ ] **Step 2:** Run `npx vitest run src/state/state.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the hostname rewrite only for `localhost|127.0.0.1|0.0.0.0|::1` hosts and `https` scheme preserved for `has_tls`.
- [ ] **Step 4:** Run vitest + backend suite. Expected: PASS.
- [ ] **Step 5:** Commit `fix(ui): OPEN links use the browser's host so they work from a phone`.

### Task 2.5: Settings keys for layout, system ports and themes

**Files:**
- Modify: `portly/backend/app.py:2578-2640` (`ALLOWED_SETTINGS_KEYS`, `BOOL_SETTINGS_KEYS`, `_normalize_settings`)
- Test: `tests/test_settings_layout_theme.py` (create)

- [ ] **Step 1: Failing tests:** PATCH `/api/settings` accepts `layout` in `a..f` and rejects `z` (400); accepts each of the 10 theme ids + `system`, rejects `neon`; `show_system_ports` normalises `on`→`true`; `system_ports_extra` accepts `"8080, 9000"` → stored `"8080,9000"`, rejects `"abc"` and values outside 1–65535; defaults returned by GET `/api/settings` are `layout=d`, `show_system_ports=false`, `system_ports_extra=""`; viewer role cannot PATCH (403).
- [ ] **Step 2:** Run `.venv/bin/python -m pytest tests/test_settings_layout_theme.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** keys + validators; defaults live next to existing defaults.
- [ ] **Step 4:** Run file + full backend suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(settings): layout, theme list, system-port settings`.

### Task 2.6: Resolve the conflict question from Task 0.3

**Files:** `portly/backend/discovery/merge.py:246-283`, `tests/test_merge_annotations.py`

- [ ] **Step 1:** If 0.3 proved a *false* conflict (same container reported on multiple bind IPs, or IPv4+IPv6 pair), write the failing test reproducing the exact records; otherwise write a test pinning the *true* conflict and change only the UI text (Task 4.x) to explain it ("two apps publish port 8080").
- [ ] **Step 2–4:** Run → fail → fix in `_owner_key`/bind comparison (compare normalised owner and ignore `::` vs `0.0.0.0` duplicates of one owner) → run full backend suite → PASS.
- [ ] **Step 5:** Commit `fix(discovery): <specific cause> no longer reported as conflict` (or `test(discovery): pin true conflict`).

**Phase 1–2 gate:** run full backend + frontend suites and `scripts/perf_baseline.py --out /tmp/p12.json`; show the user the before/after numbers and the cleaned `/api/apps` sample (names, groups, system-port flags). Rebuild `dist` and commit.

---

# PHASE 3 — Theme system and layout engine

### Task 3.1: Theme registry and 7 new themes

**Files:**
- Create: `src/theme/themes.ts`, `src/theme/themes.test.ts`, `src/theme/useTheme.ts`, `src/styles/themes/{midnight,nord,dracula,solarized,rose,forest,sunset}.css`
- Modify: `src/App.tsx:47` (`Theme` type → `ThemeId | 'system'`), `src/App.tsx:160-180` (theme effect), `src/styles/tokens.test.ts`, `index.html` (`<meta name="theme-color">` kept in sync by `useTheme`)

**Interfaces:** `THEMES`, `ThemeId`, `isThemeId`, `loadThemeCss`, `DEFAULT_THEME` as in the contracts; `useTheme(setting: string, accent: string): { resolved: ThemeId; ready: boolean }` (resolves `system` via `prefers-color-scheme` → `dark|light`; falls back to `DEFAULT_THEME` for unknown values; awaits `loadThemeCss` before setting `data-theme` to avoid a flash; sets `<meta name="theme-color">` to the theme's `--bg`; sets `color-scheme`).

Theme palettes (exact seeds; derive the full token set by copying the `[data-theme="dark"]`/`"light"` block from `src/styles/tokens.css:84-204` and replacing these values; keep every variable name present in those blocks, including `--cat-*`, `--success/--warning/--danger` + soft/border, shadows, scrollbar, `--on-accent`):

| id | scheme | bg | surface-1 | surface-2 | text | accent |
|---|---|---|---|---|---|---|
| midnight | dark | `#0B1220` | `#131C30` | `#1A2640` | `#DBE6FF` | `#4DA3FF` |
| nord | dark | `#2E3440` | `#3B4252` | `#434C5E` | `#ECEFF4` | `#88C0D0` |
| dracula | dark | `#282A36` | `#343746` | `#3E4155` | `#F8F8F2` | `#BD93F9` |
| solarized | light | `#FDF6E3` | `#EEE8D5` | `#E6DFC8` | `#073642` | `#268BD2` (darkened via the same `color-mix` as light) |
| rose | dark | `#191724` | `#26233A` | `#2F2B48` | `#E0DEF4` | `#EB6F92` |
| forest | dark | `#0F1A14` | `#18271F` | `#203329` | `#D7EFE0` | `#3DDC84` |
| sunset | dark | `#1F1420` | `#2D1C2E` | `#38243A` | `#FFE8DC` | `#FF8A5C` |

- [ ] **Step 1: Failing tests.** `themes.test.ts`: `THEMES.length === 10`; ids unique and equal to the exact list in Global Constraints; `isThemeId('neon') === false`; `useTheme('neon', ...)` resolves `dark`; `useTheme('system')` resolves via mocked `matchMedia`. In `tokens.test.ts`, loop over all 10 themes: every theme CSS file defines every custom property that the `dark` block defines (set equality on variable names), and `--text` on `--bg`, `--text` on `--surface-1`, `--muted` on `--surface-1`, `--accent-text` on `--surface-1` each ≥ 4.5:1 (implement `contrastRatio(hex1, hex2)` helper in the test).
- [ ] **Step 2:** Run `npx vitest run src/theme src/styles/tokens.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** registry, hook, CSS files (each ≤ 4 KB; `loadThemeCss` uses `import('../styles/themes/<id>.css')` via a static map so Vite can split them; `light|dark|oled` stay in `tokens.css`). Adjust any palette value that fails contrast by the smallest change, never by lowering the threshold.
- [ ] **Step 4:** Run the same tests + full vitest. Expected: PASS.
- [ ] **Step 5:** Commit `feat(theme): 10-theme registry with lazy CSS`.

### Task 3.2: Layout registry, app grouping, tile, glyph

**Files:**
- Create: `src/layouts/{types.ts,registry.ts,groupApps.ts,AppTile.tsx,AppGlyph.tsx}` and tests `groupApps.test.ts`, `AppGlyph.test.tsx`, `AppTile.test.tsx`

**Interfaces:** `AppGroup`, `LayoutProps`, `LAYOUTS`, `DEFAULT_LAYOUT`, `isLayoutId` per contracts, plus
`export function groupApps(apps: AppItem[], opts: { showSystemPorts: boolean }): AppGroup[]` and
`export function glyphFor(name: string): { gradient: [string,string]; initial: string }`.

Rules (exact): `groupApps` groups by `group_id` (fallback `id`); drops groups whose every app has `is_system_port === true` unless `showSystemPorts`; also drops `hidden` apps; `primary` = first app with `is_web === true`, else first with `status === 'up'`, else first; `status` = `conflict` if any app conflicts, else `up` if any up, else the first app's status; `name` = `primary.display_name ?? primary.name`; stable order: `pinned` first, then `sort_order`, then name. `AppTile` renders the icon (`app.icon` URL if set, else `<AppGlyph>`), name, `:port` (+`+N` badge for extra ports), status dot (`aria-label` "Running/Down/Conflict/Unknown"), and a primary action: **OPEN** when `primary.is_web !== false && open_url`, else **Copy address** (`navigator.clipboard.writeText('host:port')` then `Toast`). Tile `onClick` → `onSelect`; the OPEN button `stopPropagation`s and calls `onOpen`. `glyphFor` is deterministic (same name → same gradient, hash into a fixed 12-gradient palette); initial = first alphanumeric uppercased.

- [ ] **Step 1: Failing tests:** `groupApps`: two apps same `group_id` → 1 group with `apps.length === 2`; all-system group hidden when `showSystemPorts=false`, visible when true; web app on a system port stays visible; hidden app dropped; pinned sorts first; primary prefers `is_web`; `conflict` status wins. `AppGlyph`: deterministic; initial of `"  jellyfin"` is `J`. `AppTile`: shows OPEN for web, Copy address for `is_web:false`, calls `onSelect` on tile click and `onOpen` (not `onSelect`) on OPEN click; status dot has the right `aria-label`; tile root has `min-height` of at least 44px (assert via class `tile` + CSS token `--tap` = `44px` defined in `base.css`).
- [ ] **Step 2:** Run `npx vitest run src/layouts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Registry uses `React.lazy(() => import('./DockLayout'))` etc. (files created in Phase 4; until then register all six with a `Placeholder` that renders `AppTile`s in a simple grid so the switcher is testable early).
- [ ] **Step 4:** Run tests + `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(ui): layout registry, grouping and shared app tile`.

### Task 3.3: Appearance settings (layout + theme + accent + system ports)

**Files:**
- Create: `src/components/AppearanceSettings.tsx`, `AppearanceSettings.test.tsx`, `src/components/SystemPortsChip.tsx`
- Modify: `src/components/CustomizeDrawer.tsx` (mount as first section "Appearance"), `src/App.tsx` (read `settings.layout`, `settings.show_system_ports`, pass to `HomeView`), `src/api.ts` (types for new keys)

**Interfaces:** `<AppearanceSettings layout theme accent showSystemPorts onChange(patch: Partial<{layout:LayoutId; theme:string; accent:string; show_system_ports:boolean}>) />` — layout picker = 6 radio cards with the mockup thumbnail (`public/layout-thumbs/{a..f}.svg`, hand-drawn simple SVGs ≤ 2 KB each), theme picker = 10 swatch buttons using `THEMES[].swatch` + "System", accent = existing colour input; every control persists immediately with `PATCH /api/settings` and applies instantly (optimistic, roll back + `Toast` on error). `<SystemPortsChip count shown onToggle />` shows "Show system ports (N)" / "Hide system ports" with `aria-pressed`.

- [ ] **Step 1: Failing tests:** radios are a labelled `radiogroup` with 6 options, `d` checked by default; selecting `a` calls `onChange({layout:'a'})`; theme swatches render 10 + System and mark the current one `aria-checked`; keyboard arrow navigation works; chip toggles `aria-pressed` and calls `onToggle`; failed save reverts the control and shows an error toast.
- [ ] **Step 2:** Run `npx vitest run src/components/AppearanceSettings.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement**; unknown stored values fall back to defaults (Review Focus #5).
- [ ] **Step 4:** Run + full vitest + `tsc`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(ui): Appearance settings for layout, theme, accent, system ports`.

---

# PHASE 4 — The six layouts (HomeView becomes a thin switch)

Common rules for every layout task: file under `src/layouts/`, CSS under `src/styles/layouts/` imported **only** by that layout file (so it is split into its own chunk); props are `LayoutProps`; uses `AppTile`/`AppGlyph`; a status dot never relies on colour alone (shape/label too); virtualised via `useVirtualList` when `groups.length > 60`; renders an `EmptyState` (existing component) when there are no groups and a skeleton while `initialLoading`; passes axe with 0 serious issues in 2 themes (one light, one dark) at 1440 and 390 px. Visual targets are the mockups in `.../scratch/mock/*.html` — match structure, spacing and hierarchy, but use the theme tokens (`var(--bg)`, `var(--surface-1)`, `var(--accent)`…) instead of the hard-coded mockup colours so every theme works.

### Task 4.1: HomeView → layout switch (+ Layout D, the default)

**Files:**
- Modify: `src/components/HomeView.tsx` (reduce to: build groups with `groupApps`, render conflict banner, filter chips, `SystemPortsChip`, density toggle, then `<Suspense><LayoutComponent …/></Suspense>`; keep drag-reorder helpers `reorderIdList` and move them to `src/layouts/reorder.ts`), `src/components/HomeView.test.tsx` (update to the new structure; keep every existing behavioural assertion that still applies)
- Create: `src/layouts/DockLayout.tsx`, `src/styles/layouts/dock.css`, `src/layouts/DockLayout.test.tsx`

**Layout D spec (from mockup `D.html`):** top: slim bar (logo wordmark, search field opening the command palette, 3 compact stat pills CPU / RAM / app count, settings button); chip row (All · ★ Favorites · Docker · Processes · one chip per category with ≥1 app · ⚠ N conflicts); sections "Favorites" (pinned) and "Everything"; each tile is a 58 px icon (`border-radius: 15px`) with name and `:port` underneath, 12 columns at ≥ 1400 px, `repeat(auto-fill, minmax(88px,1fr))` otherwise (phone: 4 columns); hover/focus shows a 2-button quick strip (OPEN, ⋯ menu); long-press (500 ms) on touch opens `QuickActionsMenu` (Start/Stop/Restart/Pin/Details). Bottom: floating dock (desktop) with Home · Services · Stacks · Conflicts · Activity · Add — on phone this same component is `BottomNav` (Task 6.1).

- [ ] **Step 1: Failing tests:** `DockLayout.test.tsx` — renders one tile per group; pinned groups appear under "Favorites"; a group with 2 ports shows `+1`; clicking a tile calls `onSelect`; OPEN calls `onOpen`; with `groups=[]` shows the empty state; with 120 groups only a windowed subset is in the DOM (`< 60` tiles). `HomeView.test.tsx` — default layout renders `DockLayout` (`data-layout="d"`); `settings.layout='a'` renders the Store placeholder; invalid value renders `d`; hiding system ports hides `sshd` group and the chip shows the correct count N; conflict banner still shows and its "Fix conflicts" button navigates to `conflicts`.
- [ ] **Step 2:** Run `npx vitest run src/layouts/DockLayout.test.tsx src/components/HomeView.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** per spec. Preserve existing drag-reorder and category-move behaviour for desktop pointer users.
- [ ] **Step 4:** Run tests + `tsc` + `npm run build`. Expected: PASS; then open the app with the Playwright script from the Phase-0 audit and save `screenshots/d-{light,dark}-{1440,390}.png` into `docs/superpowers/reports/screens/`.
- [ ] **Step 5:** Commit `feat(ui): layout switch and Compact Dock default layout`.

### Task 4.2: Layout A — App Store

**Files:** `src/layouts/StoreLayout.tsx`, `src/styles/layouts/store.css`, `StoreLayout.test.tsx`

**Spec (`A.html`):** left rail replaced by the global Sidebar (desktop) / BottomNav (phone). Header: date + "Discover" title + search. Hero row of 3 cards (3-column `2fr 1fr 1fr`; phone: horizontal scroll-snap) chosen by rule: **Featured** = first pinned else highest RAM web app; **Most used** = most recently opened (tracked in `localStorage` key `portly.recent`, array of up to 20 group ids, updated by `onOpen`); **Needs attention** = first group with status `down` or `conflict` (card hidden if none). Below: chip filters and a 3-column list (phone 1 column) of rows: 54 px icon, name, `status dot · description · :port`, pill button OPEN/START/Copy. START appears when status is `down` and the app is startable (`start_cmd` or docker container) and calls the existing start action through Safe Mode.

- [ ] **Step 1: Failing tests:** featured/most-used/attention selection rules (3 unit tests with fixtures), attention card hidden when all up, START shown only for startable down apps, `localStorage.portly.recent` updated and capped at 20 on open, phone render (`matchMedia` mocked) uses 1 column class.
- [ ] **Step 2–4:** run → fail → implement → run: PASS + `tsc`.
- [ ] **Step 5:** Commit `feat(ui): App Store layout`.

### Task 4.3: Layout F — Glass Bento

**Files:** `src/layouts/BentoLayout.tsx`, `src/styles/layouts/bento.css`, `BentoLayout.test.tsx`

**Spec (`F.html`):** 6-column grid, 92 px rows. Widgets: Clock (2×2, local time, updates each 30 s, paused when hidden), System (2×2: CPU/Memory/Disk meters from `telemetry`), Favorites (2×2 grid of 6 pinned icons; empty state "Pin apps to see them here"), then all tiles as 1×1 glass cards (`backdrop-filter: blur(14px)` only when `@supports` and not `prefers-reduced-transparency`; fallback solid `var(--surface-1)`). Phone: 2 columns, widgets stack full width. Background gradient comes from `--accent` mixed into `--bg` so it follows the theme.

- [ ] **Step 1: Failing tests:** clock renders `HH:MM` for a mocked `Date`; interval cleared on unmount and while hidden; meters show telemetry values with `role="meter"` and `aria-valuenow`; favorites empty state; fallback class applied when `CSS.supports('backdrop-filter','blur(1px)')` is false.
- [ ] **Step 2–4:** run → fail → implement → run: PASS.
- [ ] **Step 5:** Commit `feat(ui): Glass Bento layout`.

### Task 4.4: Layout B — Dashboard

**Files:** `src/layouts/DashboardLayout.tsx`, `src/styles/layouts/dashboard.css`, `DashboardLayout.test.tsx`

**Spec (`B.html`):** greeting bar (time-of-day greeting + counts "N apps · R running · A need attention"), 4 widgets (CPU sparkline using the last 30 `telemetry` samples kept in a ring buffer in `TelemetryContext` — add `cpuHistory: number[]` there; Memory; Disk; Ports listening + conflicts), then category sections: heading + hairline + tile grid (`repeat(auto-fill, minmax(220px,1fr))`; phone 1 column), each tile = icon 46 px, name, `host:port`, status dot with glow only in dark schemes.

- [ ] **Step 1: Failing tests:** greeting per hour (`05–11` morning, `12–16` afternoon, `17–21` evening, else night, mocked clock); counts correct; sparkline polyline has ≤ 30 points; sections ordered by `categories` order and omit empty categories; `TelemetryContext` keeps ≤ 30 samples (add test in `state.test.tsx`).
- [ ] **Step 2–4:** run → fail → implement → run: PASS.
- [ ] **Step 5:** Commit `feat(ui): Dashboard layout and CPU history`.

### Task 4.5: Layout C — Split (list + permanent detail pane)

**Files:** `src/layouts/SplitLayout.tsx`, `src/styles/layouts/split.css`, `SplitLayout.test.tsx`

**Spec (`C.html`):** desktop only two-pane: list (520 px; search, tabs All/Docker/Processes/Down, rows 40 px icon + name + status + mono port) and a right detail pane rendering `AppDetail` in `mode="pane"` for the selected group (first group preselected; selection remembered in `sessionStorage.portly.split.sel`). Below 1024 px this layout **degrades to Layout D** (documented in the picker with the note "Desktop only") because two panes do not fit.

- [ ] **Step 1: Failing tests:** first group preselected; clicking a row changes the pane title; selection persisted; at `matchMedia('(max-width: 1023px)')` the component renders `DockLayout` instead; keyboard ↑/↓ moves selection.
- [ ] **Step 2–4:** run → fail → implement (depends on Task 5.1's `AppDetail`; until then render a stub and finish integration in 5.1) → PASS.
- [ ] **Step 5:** Commit `feat(ui): Split layout`.

### Task 4.6: Layout E — Terminal

**Files:** `src/layouts/TerminalLayout.tsx`, `src/styles/layouts/terminal.css`, `TerminalLayout.test.tsx`

**Spec (`E.html`):** monospace (`ui-monospace`, no web font), header line `portly@<hostname>:~$ ports --live` plus right-aligned `cpu 18% · mem 59% · listening 27 · conflicts 1 · ● docker ok`; sections `// category`; 4-column (phone 1) bordered cells with 34 px icon, name, `source · ram · cpu%` and right-aligned `:port`; hover/focus border + glow use `--accent`. Keyboard: `j/k` or ↓/↑ move focus between tiles, `Enter` = OPEN, `d` = details, `/` focuses search (document-level handler only active when this layout is mounted; cleaned up on unmount).

- [ ] **Step 1: Failing tests:** `j` moves focus to next tile; `Enter` calls `onOpen`; `d` calls `onSelect`; handlers removed on unmount (dispatching `j` after unmount does nothing); header shows real telemetry numbers.
- [ ] **Step 2–4:** run → fail → implement → PASS.
- [ ] **Step 5:** Commit `feat(ui): Terminal layout`.

**Phase 4 gate:** produce a screenshot matrix (6 layouts × {light, dark, one extra theme} × {1440, 390}) in `docs/superpowers/reports/screens/` and show the user. Rebuild `dist`, commit.

---

# PHASE 5 — Detail, routing and remaining pages

### Task 5.1: AppDetail (drawer on desktop, routed page on phone) and deep links

**Files:**
- Create: `src/components/AppDetail.tsx`, `src/hooks/useAppRoute.ts`, `src/hooks/useBreakpoint.ts`, tests `AppDetail.test.tsx`, `useAppRoute.test.ts`, `useBreakpoint.test.ts`
- Modify: `src/components/inspector/AppDetailDrawer.tsx` (accept `mode: 'drawer'|'page'|'pane'`; reuse its Overview/Network/Logs/History/Settings tabs unchanged), `src/App.tsx` (render `AppDetail`; keep `VALID_NAVS`), backend SPA catch-all already serves `/app/<id>` (add a test only)

**Interfaces:**
- `useBreakpoint(): 'phone' | 'tablet' | 'desktop'` using the exact breakpoints in Global Constraints.
- `useAppRoute(): { appId: string | null; open(id: string): void; close(): void }` — `open` does `history.pushState({}, '', '/app/' + encodeURIComponent(id))`, `close` does `history.back()` when the previous entry is ours else `replaceState('/')`; listens to `popstate`.
- `<AppDetail group apps onClose />` chooses `drawer` (480 px; tablet `60vw`), `page` (phone, full-height with sticky back header "‹ Back", respects safe-area), or `pane`. Header: 64 px icon, name, status, primary buttons OPEN / Restart / Stop / Logs (existing start/stop/restart via Safe Mode), then stat strip (Status, Port, CPU, Memory, Uptime), then the existing tabs. Not-found id → "This app is no longer running" state with Back button (Review Focus #8).

- [ ] **Step 1: Failing tests:** breakpoint matrix at widths 390 / 800 / 1280; `open('x')` changes `location.pathname` to `/app/x` and `popstate` closes; drawer mode has `role="dialog"`, `aria-modal`, traps focus, closes on Esc and on backdrop click; page mode has a back button that calls `onClose`, no backdrop; unknown id renders the not-found state; id with `/` or `:` (`docker:abc/def`) round-trips through encode/decode.
- [ ] **Step 2:** Run `npx vitest run src/components/AppDetail.test.tsx src/hooks`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `tests/test_spa_routes.py::test_app_deep_link_serves_index` (GET `/app/docker%3Aabc` returns the index HTML, status 200).
- [ ] **Step 4:** Run frontend + backend suites. Expected: PASS. Update `src/components/inspector/AppDetailDrawer.test.tsx` only for the new prop.
- [ ] **Step 5:** Commit `feat(ui): responsive AppDetail with deep links`.

### Task 5.2: Services (Advanced) view fixes + phone cards

**Files:** `src/components/TableView.tsx`, `ServicesToolbar.tsx`, `GridView.tsx`, `ListView.tsx`, `src/styles/views.css`, tests `ServicesViews.test.tsx`

- [ ] **Step 1: Failing tests:** at phone width `TableView` renders cards (`.svc-card`) not `<table>`; Actions column never overflows at 1280 (assert `scrollWidth <= clientWidth` for the table wrapper in the e2e screenshot check); name column shows `display_name`; non-web rows show **Copy** not **Open**; system-port rows follow the chip; toolbar filters collapse into a single "Filters" sheet on phone; the existing flipped e2e xfails from Task 0.2 for Services turn green (remove their xfail markers).
- [ ] **Step 2–4:** run → fail → implement (CSS grid card layout under 700 px; sticky first column and `min-width: 0` fixes at desktop; row action buttons collapse into ⋯ when the row is < 520 px) → PASS.
- [ ] **Step 5:** Commit `fix(ui): Services view clipping, display names and phone cards`.

### Task 5.3: Stacks, Conflicts, Activity, Login/Setup, Settings drawer, System, Users, Add App

**Files:** `StacksView.tsx`, `ConflictsView.tsx`, `HistoryView.tsx`, `LoginScreen.tsx`, `SetupScreen.tsx`, `CustomizeDrawer.tsx`, `SystemDrawer.tsx`, `UserManagementDrawer.tsx`, `AddAppModal.tsx`, `EmptyState.tsx`, matching `styles/*.css` and tests

Per-surface requirements (each a separate commit, each with the tests listed):
- **Stacks:** one-tap Up/Down/Restart for a whole stack (existing `/api/stacks/{name}/action`), tiles show `display_name`, phone single column. Test: action button calls the endpoint through Safe Mode; disabled with tooltip when locked.
- **Conflicts:** card per conflict showing both owners (name, container/PID, bind), the text "Two apps use port N" and suggested free port from `/api/ports/suggest`; phone stacked. Test: suggestion rendered; no-conflict empty state "No port conflicts".
- **Activity:** filter chips (All / Opened / Closed / Actions), grouped by day, "since your last visit" divider using `localStorage.portly.lastVisit`. Test: divider position, filter counts.
- **Login/Setup:** centred card uses theme tokens; setup explains where the token is printed (`stderr` of the server). Test: renders under all 10 themes without contrast failures (shared helper from Task 3.1).
- **Settings drawer:** sections Appearance (Task 3.3), Discovery (refresh interval, system ports extra, show system ports), Safety, Notifications (webhook inline test result), Data (export/import). Phone: full-height bottom sheet. Test: each section reachable by keyboard; export→import round-trip keeps `layout`, `theme`, `system_ports_extra`.
- **System/Users drawers:** phone full-screen sheets; Users list becomes cards. Test: viewer role sees no mutation buttons.
- **Add App:** simplified two-step flow — step 1 a single field accepting `8080`, `host:8080`, or a URL (parsed client-side by `parseAddTarget(input): {host: string; port: number; path?: string; https: boolean} | null`), step 2 optional name/icon/category; phone bottom sheet. Test: `parseAddTarget` table (`"8080"`, `"localhost:3000"`, `"http://192.168.1.5:9000/ui"`, `"https://x.y:8443"`, `"abc"` → null, `"70000"` → null).
- **Everywhere:** replace blank states with skeletons (`.skeleton` shimmer disabled under `prefers-reduced-motion`) and helpful `EmptyState` text.
- [ ] After each surface: run its vitest file + `tsc`; commit `feat(ui): <surface> redesign`. Flip any related Task 0.2 xfail to passing.

---

# PHASE 6 — Mobile shell, features, polish

### Task 6.1: BottomNav, slim TopBar, safe areas, pull-to-refresh

**Files:** Create `src/components/BottomNav.tsx`, `BottomNav.test.tsx`, `src/hooks/usePullToRefresh.ts`; modify `Sidebar.tsx`, `TopBar.tsx`, `App.tsx`, `src/styles/shell.css`, `index.html`

**Spec:** phone (`< 700px`): Sidebar hidden; `BottomNav` fixed bottom with 5 items Home · Apps(Services) · Stacks · Alerts(Conflicts, badge with conflict count) · More (opens a sheet with Activity, Settings, System, Users, Theme quick toggle, Logout); each ≥ 44×44 px, `padding-bottom: env(safe-area-inset-bottom)`; page content gets matching bottom padding. TopBar on phone shows only logo, search button (opens command palette) and a refresh icon; desktop TopBar keeps search + stats pills but moves Download/Logout/Theme/Reload into one **⋯** menu with text labels (fixes unlabeled icons). `usePullToRefresh(onRefresh)` triggers on a downward touch drag ≥ 70 px at `scrollTop === 0`, shows a spinner, and calls `refresh()` once.

- [ ] **Step 1: Failing tests:** nav renders at phone width and not at desktop; item hit area ≥ 44 px (class `.bn-item` min-height token); conflict badge number; More sheet lists the secondary destinations; all TopBar icon buttons have accessible names; pull-to-refresh calls handler once past the threshold and not before.
- [ ] **Step 2–4:** run → fail → implement → PASS.
- [ ] **Step 5:** Commit `feat(ui): mobile bottom nav and slim top bar`.

### Task 6.2: Features (each independent, each with a test)

- **Favorites/Recent:** reuse `pinned`; add "Recent" chip using `localStorage.portly.recent` (Task 4.2). Test: opening three apps orders Recent newest-first.
- **Custom icon & name per app:** extend `PATCH /api/apps/{id}` (already accepts `icon`) to accept `name`; UI field in `SettingsTab`; icon URL validated `http(s)` or `/icons/…` only (reject `javascript:`/`data:` — backend test `test_icon_url_scheme_validated`, frontend test for the preview). 
- **Health badge:** tile dot gets state `slow` when `health_latency_ms > 800` (tooltip shows ms). Test: threshold boundaries 800/801.
- **"New app detected":** Activity event type `port opened` for a group not in the library shows a toast with **Add to library** (calls pin). Test: toast appears once per new group per session (`sessionStorage`).
- **Settings export/import:** extend existing `/api/export` + `/api/import` to include `layout`, `theme`, `system_ports_extra`, `show_system_ports`. Test: round-trip.
- **Copy address / share:** detail header **Copy link** copies `open_url`; on phones with `navigator.share` show **Share**. Test with a mocked `navigator`.
- **QR code to open on phone — OPTIONAL, needs user approval:** requires either a ~250-line pure-TS QR encoder or the Python `qrcode` package. Do **not** implement until the user approves; if declined, the feature is dropped (Copy link covers it).
- **PWA polish:** `public/manifest.webmanifest` gets `display: standalone`, `theme_color`, `background_color`, shortcuts (Services, Conflicts); `public/sw.js` caches only the app shell (`/`, `/assets/*`) with a versioned cache name and never caches `/api/*` (test in `tests/test_pwa_assets.py`: manifest keys present; `sw.js` text contains `"/api/"` bypass).
- Commit each as `feat(<area>): …`.

### Task 6.3: Accessibility and motion pass

- [ ] Run axe (existing e2e axe suite in `tests/e2e`) across all layouts × `{light, dark, nord}` × `{1440, 390}`; fix to 0 serious/critical. Check visible focus ring, `aria-live` for toasts, `prefers-reduced-motion` disables the shimmer and tile hover transforms. Add one e2e per fix class. Commit `fix(a11y): …`.

---

# PHASE 7 — Final verification and handoff

### Task 7.1: Full test matrix

- [ ] Run, in order, as background tasks (each under `nice`/`taskset`): backend `pytest tests --ignore=tests/e2e`; `python -m compileall -q portly`; frontend `tsc --noEmit`, `vitest run`, `npm run build`; e2e `pytest -o addopts= tests/e2e`. Expected: all green, **no remaining `xfail` with `BUG-` reasons** (grep must return nothing). Also add `tests/e2e/test_launcher_flows.py` (switch layout → persists after reload; switch theme → `data-theme` applied; hide/show system ports; open detail → URL `/app/…`; back closes) and `tests/e2e/test_mobile.py` at 390×844 with touch emulation (BottomNav present, no horizontal scroll on any page, detail opens as a page, tap targets ≥ 44 px measured via `getBoundingClientRect`).

### Task 7.2: Budgets and scorecard

- [ ] Run `scripts/perf_baseline.py --out docs/perf/final.json`; compare with `baseline.json`; every budget in Global Constraints must pass (otherwise fix or report the exact gap). Un-skip `src/budget.test.ts`.
- [ ] Create `docs/superpowers/reports/final-scorecard.md` with: test counts, axe results, budget table (before/after), screenshot matrix links, list of user-visible changes, known limitations. Update `CHANGELOG.md`, `README.md` (layouts, themes, Settings → Appearance), `docs/USER_GUIDE.md`, `AGENTS.md` (new files and commands), `DESIGN.md` (10 themes, tokens), and the three CI files only if commands changed (keep GitHub/Forgejo/GitLab aligned).
- [ ] Rebuild `portly/frontend/dist`, commit `chore: final build and docs`.

**Final gate:** present the scorecard and screenshots to the user. Do not push, force-push or tag without explicit approval.

---

## Self-Review (completed)

- **Spec coverage:** 6 layouts (4.1–4.6), 10 themes (3.1), default D (2.5, 3.2, 4.1), layout/theme settings (3.3), all pages (4.x, 5.x), performance-first (Phase 1, 7.2), mobile (6.1, 5.1–5.3, 7.1), logic (Phase 2), features (6.2), detail drawer/page (5.1), system ports hidden + toggle (2.2, 3.2, 3.3), audit-first (Phase 0), verification scorecard (Phase 7). Gap noted deliberately: QR code (6.2) awaits approval.
- **Type consistency:** `AppGroup`, `LayoutProps`, `LayoutId`, `ThemeId`, `groupApps`, `usePageVisible`, `useBreakpoint`, `useAppRoute`, `WebProbe`, `is_system_port` names are identical across all tasks.
- **Adjustments from reading the code:** SSE already splits `snapshot`/`stats` and only sends `apps` on structural change, so Task 1.2 targets the missing volatile field instead of building a diff protocol; an `AppDetailDrawer` already exists, so Task 5.1 extends it instead of writing a new inspector; `pinned` already exists, so favorites need no schema change.
