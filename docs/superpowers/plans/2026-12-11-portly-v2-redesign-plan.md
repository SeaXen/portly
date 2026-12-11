# Portly v2 Redesign, Performance & Reliability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild Portly into a fast, polished, homepage-first self-hosted app launcher and service control center with zero legacy CSS clutter, non-blocking backend telemetry, and complete day-to-day feature reliability.

**Architecture:** Fix backend data integrity, API gaps, and event-loop/SSE/SQLite performance bottlenecks first so the UI builds on a fast, truthful foundation. Then replace Portly's legacy `.c0xx` CSS and monolithic `App.tsx`/`AppDetailModal.tsx` with semantic theme tokens (`dark`, `light`, `oled`), decoupled telemetry vs. apps React contexts, a new `HomeView` launcher default, a slim 56px top bar with inline telemetry pill, and a 5-tab slide-over `AppDetailDrawer`.

**Tech Stack:** Python 3.10+, FastAPI, SQLite (WAL), psutil, docker-py, pytest; React 19, TypeScript (strict), Vite 6, Vitest, Playwright, `@axe-core/playwright`.

**Spec:** `docs/superpowers/specs/2026-12-11-portly-v2-redesign-design.md`

---

## Global Constraints

- **Zero external runtime dependencies:** No CDN fonts, styles, icon CDNs, or new frontend UI/state libraries; fonts stay vendored in `portly/frontend/public/fonts`.
- **Safe Mode default:** Safe Mode remains enabled by default; every mutating endpoint must enforce it, and UI mutations must surface an explicit unlock path when locked.
- **Role-free interactive containers:** Rows and cards never carry `role="button"` when nesting links, checkboxes, or action buttons; primary keyboard target is the card's launch `<a>` or `.app-name-btn`.
- **No `alert()`/`confirm()`:** All confirmations use `ConfirmDialog` and feedback uses `Toast` with ARIA roles and `useFocusTrap` scoped to `#portly-app-root` siblings.
- **No hardcoded palette hexes or white-alpha borders in components:** Every color and border uses semantic tokens from `portly/frontend/src/styles/tokens.css`.
- **Committed built frontend:** Any frontend edit must finish with `npm --prefix portly/frontend run build` so `portly/frontend/dist` stays synchronized.
- **CI alignment:** Keep `python -m compileall -q portly`, unit tests, frontend build/tests, E2E tests, and `npm run axe` (0 serious/critical WCAG 2.1 AA violations in Dark & Light) green.
- **Hardware thermal pacing:** Run heavy builds/Playwright suites with `nice -n 19` and watch thermal limits (`< 83 °C`).

---

## Review Focus

1. **Remote/IPv6 & HTTPS custom apps (`http://[::1]:8443`, LAN `192.168.1.50`):** Must open the exact remote/HTTPS URL, never rewrite to `localhost`, never false-conflict with local sockets, and handle `tls_days_remaining: null` without showing false expiry warnings. *(Pinned in Tasks 1 & 3)*
2. **Custom app secret preservation on partial/full edits:** Editing a custom app's name, port, or tags while env fields display `"********"` must never overwrite stored secret values in SQLite. *(Pinned in Task 1)*
3. **SSE backward compatibility + zero 3s UI re-render churn:** Legacy SSE clients/tests expecting initial `snapshot` + `apps` stay compatible while steady-state 3s `stats` ticks do not trigger `HomeView`/`TableView` re-renders. *(Pinned in Tasks 6 & 9)*
4. **Viewer RBAC & Safe Mode boundary enforcement:** A `viewer` user sees zero actionable mutation controls (and API still returns `403`); an `admin` in locked Safe Mode gets an inline 1-click unlock confirmation rather than silent errors, and auto-relock updates the UI immediately via SSE. *(Pinned in Tasks 5, 10 & 14)*
5. **Filter/empty-state honesty & Light-mode contrast:** Filtering to 0 matches displays `"No matching services"` with a Reset button (never `"discovery is running…"`), custom user accents remain ≥4.5:1 legible in Light mode, and Command Palette + hover action icons remain readable in Dark, Light, and OLED. *(Pinned in Tasks 8, 10 & 12)*

---

## File Structure Map

### Backend (`portly/backend/`)
- Modify `discovery/merge.py` — Local custom/host reconciliation, remote host preservation, HTTPS/IPv6 `open_url`, stable ID disambiguation.
- Modify `discovery/host.py`, `discovery/docker_src.py` — Unique stable IDs for multi-bind/multi-port listeners, adaptive `stats_worker` polling gated on active SSE clients.
- Modify `store.py` — Preserve masked `env` secrets on upsert, `sessions(user_id)` index, `health_history` status/code/error columns + batch insert, throttled `log_event` pruning, bulk transaction helper, `reorder_apps(ids)` persistence.
- Modify `actions/docker_actions.py` — Copy `NetworkMode` on port change & rollback, newest-snapshot selection, rollback `Running` check, dedicated timeout client for `exec`, host Compose project discovery.
- Modify `actions/process_actions.py` — Reap exited child `Popen` processes, accept `workdir` in `_is_safe_log_path`.
- Modify `ports.py` — Single-snapshot `check_preflight_collisions`, exempt app's own binding in `plan_port_change`, pass `store` to `suggest_free_ports`, bind-aware socket check, safer Compose YAML port parser.
- Modify `health.py`, `favicon.py` — HTTPS + bracketed IPv6 probing, `<link rel="icon">` HTML parsing, `url_override`/`icon` support, bounded executor + per-app singleflight + refresh bust.
- Modify `auth.py` — Lazy `DUMMY_BCRYPT_HASH`, thread-safe 30s session validation cache with explicit invalidation.
- Modify `categories.py`, `notifications.py`, `cli.py` — Fix `label` rule operator & blank value guard, deduplicate multi-port container alerts, fix `cli.py` host start/stop.
- Modify `app.py` — Split SSE `stats` vs structural `snapshot` events, offload sync work with `asyncio.to_thread`, Bearer auth CSRF exemption, dynamic `public_host` CORS/CSRF, `unpin` bulk action, `POST /api/apps/reorder`, `POST /api/apps/{id}/favicon/refresh`, Safe Mode auto-relock SSE push, audit `actor` propagation, accurate HTTP error statuses.

### Frontend (`portly/frontend/src/`)
- Replace `styles/tokens.css`, delete `styles/style.css` & `styles/app.css`, create `styles/{base,shell,components,views,overlays}.css`.
- Create `state/TelemetryContext.tsx`, `state/AppsContext.tsx`, `hooks/usePortlyFilters.ts`, `hooks/useSafeMode.ts`, `hooks/useKeyboardShortcuts.ts`.
- Modify `api.ts`, `types.ts` — Add `reorderApps`, `refreshFavicon`, `unpin` bulk action, fix `checkPreflight` types, expose `host` and `health_code`/`health_error`.
- Create `components/Dropdown.tsx`, `components/HomeView.tsx`, `components/AppCard.tsx`, `components/ServicesToolbar.tsx`, `components/SafeModeUnlockPrompt.tsx`.
- Replace `components/AppDetailModal.tsx` with modular `components/inspector/{AppDetailDrawer,OverviewTab,LogsTerminalTab,NetworkPortsTab,SettingsTab,HistoryTab}.tsx`.
- Refactor `App.tsx`, `components/{Sidebar,TopBar,StatsStrip,TableView,GridView,ListView,BoardView,BulkActionBar,EmptyState,AddAppModal,StacksView,ConflictsView,HistoryView,SystemDrawer,CustomizeDrawer,CommandPalette,LoginScreen,SetupScreen}.tsx`.

---

## Phase 1: Backend Reliability & Correctness

### Task 1: Custom App Reconciliation, Remote Host Preservation & Masked Env Protection

**Files:**
- Modify: `portly/backend/discovery/merge.py`
- Modify: `portly/backend/store.py`
- Modify: `portly/backend/app.py`
- Test: `tests/test_custom_app_reconciliation.py`

**Interfaces:**
- Consumes: `store.get_custom_apps()`, `store.upsert_custom_app()`, `merge_discoveries()`
- Produces: `merge_discoveries()` reconciles local `custom:<id>` with matching `host:` socket on `(port, proto)` (inheriting PID/CPU/RAM/status without emitting a conflict), preserves remote `host` on `AppItem["host"]` and `open_url`; `store.upsert_custom_app()` preserves stored `env` secrets when incoming value equals `"********"`.

- [ ] **Step 1: Write failing tests in `tests/test_custom_app_reconciliation.py`**

```python
def test_local_custom_app_reconciles_with_host_listener_no_conflict():
    merged, conflicts = merge_discoveries(
        host_items=[{"id": "host:node:8000/tcp", "source": "host", "name": "node", "port": 8000, "proto": "tcp", "bind": "127.0.0.1", "status": "up", "pid": 4242, "cpu_percent": 1.5, "ram_mb": 64.0}],
        docker_items=[],
        custom_apps=[{"id": "myapp", "name": "My App", "host": "127.0.0.1", "port": 8000, "proto": "tcp"}],
        overrides={},
        categories=[],
        rules=[],
    )
    assert len(conflicts) == 0
    assert [a["id"] for a in merged] == ["custom:myapp"]
    assert merged[0]["status"] == "up"
    assert merged[0]["pid"] == 4242

def test_remote_custom_app_keeps_remote_host_and_does_not_conflict_local():
    merged, conflicts = merge_discoveries(
        host_items=[{"id": "host:caddy:8080/tcp", "source": "host", "name": "caddy", "port": 8080, "proto": "tcp", "bind": "0.0.0.0", "status": "up"}],
        docker_items=[],
        custom_apps=[{"id": "nas", "name": "NAS UI", "host": "192.168.1.50", "port": 8080, "proto": "tcp"}],
        overrides={},
        categories=[],
        rules=[],
    )
    assert len(conflicts) == 0
    nas = next(a for a in merged if a["id"] == "custom:nas")
    assert nas["open_url"] == "http://192.168.1.50:8080"
    assert nas["host"] == "192.168.1.50"

def test_upsert_custom_app_preserves_masked_env_secrets(tmp_path):
    s = Store(str(tmp_path / "t.db"))
    s.upsert_custom_app({"id": "svc", "name": "Svc", "port": 9000, "env": {"API_KEY": "super-secret-value", "PUBLIC": "1"}})
    s.upsert_custom_app({"id": "svc", "name": "Svc Renamed", "port": 9000, "env": {"API_KEY": "********", "PUBLIC": "2"}})
    saved = s.get_custom_app("svc")
    assert saved["env"] == {"API_KEY": "super-secret-value", "PUBLIC": "2"}
```

- [ ] **Step 2: Run test to verify failure**
Run: `python -m pytest tests/test_custom_app_reconciliation.py -v`
Expected: FAIL on all 3 tests.

- [ ] **Step 3: Implement reconciliation in `portly/backend/discovery/merge.py` and secret preservation in `portly/backend/store.py` + `portly/backend/app.py`**
In `merge.py`: detect local vs remote `custom_app["host"]` (`localhost`, `127.0.0.1`, `::1`, `0.0.0.0`, `""`); for local custom apps matching a `host:` listener on `(port, proto)`, merge `pid`/`cpu_percent`/`ram_mb`/`uptime_sec`/`status="up"` into the custom entry and drop the duplicate `host:` entry; for remote custom apps, set `host` explicitly, skip local conflict grouping, and generate `open_url`, `/proxy-config`, and `/tls` upstream host from `host` before falling back to `bind`. In `store.py:upsert_custom_app()`, fetch existing `env` dict and preserve any key whose incoming value is `"********"`.

- [ ] **Step 4: Run unit tests to verify pass**
Run: `python -m pytest tests/test_custom_app_reconciliation.py tests/test_discovery.py tests/test_custom_app_port.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/backend/discovery/merge.py portly/backend/store.py portly/backend/app.py tests/test_custom_app_reconciliation.py
git commit -m "fix(backend): reconcile local/remote custom apps and preserve masked env secrets"
```

---

### Task 2: Docker Port Change, Rollback & Bind-Only Fix

**Files:**
- Modify: `portly/backend/actions/docker_actions.py`
- Modify: `portly/backend/ports.py`
- Modify: `portly/backend/app.py`
- Test: `tests/test_docker_port_safety.py`

**Interfaces:**
- Consumes: `plan_port_change()`, `apply_port_change_docker()`, `apply_multi_port_change_docker()`, `rollback_port_change_docker()`
- Produces: `plan_port_change(..., current_port: int | None = None)` exempting the app's own bound port for bind-only edits; Docker recreate/rollback preserving `NetworkMode`, choosing newest snapshot by `created_at`, and verifying `Running` after rollback; custom app port change persisting `bind` and rolling back DB on restart error.

- [ ] **Step 1: Write failing tests in `tests/test_docker_port_safety.py`**
Assert: (a) `plan_port_change` allows changing `0.0.0.0:8080` → `127.0.0.1:8080` on the same port when owned by target app; (b) `apply_port_change_docker` passes `network_mode` from original `HostConfig.NetworkMode`; (c) `rollback_port_change_docker` selects the most recent snapshot between single and `:multi` keys and checks `container.attrs["State"]["Running"]`; (d) custom app port change updates `bind` and restores old port/bind if restart raises.

- [ ] **Step 2: Run test to verify failure**
Run: `python -m pytest tests/test_docker_port_safety.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement fixes in `docker_actions.py`, `ports.py`, and `app.py`**
Copy `network_mode = host_cfg.get("NetworkMode")` in single-port, multi-port, and rollback container creation; sort candidate rollback snapshots by `created_at` descending; reload and assert `Running` after rollback start; allow same-port bind change in `plan_port_change`; save `bind` for custom apps with rollback on failed restart.

- [ ] **Step 4: Run tests to verify pass**
Run: `python -m pytest tests/test_docker_port_safety.py tests/test_docker_actions.py tests/test_multi_port_change.py tests/test_ports.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/backend/actions/docker_actions.py portly/backend/ports.py portly/backend/app.py tests/test_docker_port_safety.py
git commit -m "fix(docker): preserve NetworkMode on port edits, verify rollback, allow bind-only changes"
```

---

### Task 3: HTTPS/IPv6 Probing, Smart Favicons & TLS Integrity

**Files:**
- Modify: `portly/backend/health.py`
- Modify: `portly/backend/favicon.py`
- Modify: `portly/backend/discovery/merge.py`
- Modify: `portly/backend/app.py`
- Test: `tests/test_https_favicon_tls.py`

**Interfaces:**
- Produces: `format_host_for_url(host: str) -> str` (brackets bare IPv6); `health.py` supporting `https://` when `has_tls` or `url_override` starts with `https://`; `favicon.py` probing `url_override` / HTTPS / HTML `<link rel="icon">` and exposing `invalidate_favicon_cache(app_id: str)` wired to `POST /api/apps/{app_id}/favicon/refresh`; `merge.py` emitting `https://` for TLS ports and omitting bogus `null` TLS expiry flags until inspected.

- [ ] **Step 1: Write failing tests in `tests/test_https_favicon_tls.py`**
Assert: (a) IPv6 `::1` builds `http://[::1]:5533` in `open_url` and health checks; (b) `has_tls=True` generates `https://` `open_url` and probes HTTPS in `health.py`; (c) `favicon.py` extracts `<link rel="icon" href="/assets/logo.png">` from HTML and `invalidate_favicon_cache(app_id)` removes `.none` negative cache; (d) `POST /api/apps/{id}/favicon/refresh` returns 200 and clears cache.

- [ ] **Step 2: Run test to verify failure**
Run: `python -m pytest tests/test_https_favicon_tls.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement HTTPS/IPv6, HTML icon discovery, and refresh endpoint**
Update `merge.py`, `health.py`, `favicon.py`, and add `POST /api/apps/{app_id}/favicon/refresh` in `app.py` (admin/authenticated, CSRF-protected). Also populate cached TLS status in `background_health_poller` for `has_tls` apps without blocking discovery.

- [ ] **Step 4: Run tests to verify pass**
Run: `python -m pytest tests/test_https_favicon_tls.py tests/test_health.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/backend/health.py portly/backend/favicon.py portly/backend/discovery/merge.py portly/backend/app.py tests/test_https_favicon_tls.py
git commit -m "fix(network): support HTTPS/IPv6 health and favicons, HTML icon discovery, and cache refresh"
```

---

### Task 4: Health History Fidelity, Container Exec Timeout & Custom Process Cleanup

**Files:**
- Modify: `portly/backend/store.py`
- Modify: `portly/backend/app.py`
- Modify: `portly/backend/actions/docker_actions.py`
- Modify: `portly/backend/actions/process_actions.py`
- Test: `tests/test_health_exec_process.py`

**Interfaces:**
- Produces: `store.record_health_batch(entries: list[dict])` storing `status` (`up`/`degraded`/`down`), `http_code`, `error`; `get_app_detail` mapping Docker `healthy` → `ok=True`; `exec_in_container` using a dedicated `timeout=exec_timeout + 5` client without calling invalid `/exec/{id}/kill`; `_is_safe_log_path(log_file, workdir=...)` consistently applied on save/import/stream; background reaping of exited custom `Popen` processes.

- [ ] **Step 1: Write failing tests in `tests/test_health_exec_process.py`**
Assert: (a) `degraded` health result + HTTP code `503` persists and is returned in `get_app_detail`; (b) Docker app with `health="healthy"` and no custom `health_history` returns `health.ok is True`; (c) saving a custom app with `log_file` inside its `workdir` succeeds; (d) exited `Popen` handles are reaped from `_running_processes`.

- [ ] **Step 2: Run test to verify failure**
Run: `python -m pytest tests/test_health_exec_process.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement schema migration (additive `ALTER TABLE` guarded with `PRAGMA table_info`), exec timeout client, and process reaping**

- [ ] **Step 4: Run tests to verify pass**
Run: `python -m pytest tests/test_health_exec_process.py tests/test_process_actions.py tests/test_health.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/backend/store.py portly/backend/app.py portly/backend/actions/docker_actions.py portly/backend/actions/process_actions.py tests/test_health_exec_process.py
git commit -m "fix(runtime): preserve degraded health, fix container exec timeouts, allow workdir log files"
```

---

### Task 5: API Completeness, Bulk Unpin/Reorder, Rules, Stacks & Auth/CLI Ergonomics

**Files:**
- Modify: `portly/backend/app.py`
- Modify: `portly/backend/store.py`
- Modify: `portly/backend/categories.py`
- Modify: `portly/backend/notifications.py`
- Modify: `portly/backend/discovery/docker_src.py`
- Modify: `portly/backend/discovery/host.py`
- Modify: `portly/backend/cli.py`
- Test: `tests/test_api_completeness.py`

**Interfaces:**
- Produces:
  - `POST /api/apps/bulk` supports `"unpin"` and returns `400` on invalid action or missing required params.
  - `POST /api/apps/reorder` accepts `{"app_ids": list[str]}` (admin + Safe Mode aware? Reordering is a non-destructive UI layout preference — admin-only, allowed in Safe Mode!) and persists `sort_order` in `app_overrides`.
  - `GET /api/stacks` merges Portly-managed stacks with discovered host Docker Compose projects (`source: "portly" | "discovered"`).
  - `POST /api/stacks/{name}/action` and `POST /api/apps/{id}/update/apply` return `503`/`500` on Docker unavailable or execution errors instead of `200`.
  - `categories.py` respects `operator` on `field == "label"` and ignores blank `value`.
  - Stable IDs disambiguate multi-host-port mappings (`docker:{name}:{h_port}->{c_port}/{proto}` only when colliding, keeping existing `docker:{name}:{c_port}/{proto}` for single-port containers to preserve overrides) and multi-bind host listeners.
  - Multi-port container notifications deduplicate by `container_id`.
  - Safe Mode auto-relock broadcasts an SSE state update.
  - Audit logs record `user["username"]` on `exec`, `apply_port_change_docker`, and `deploy_container`.
  - CSRF middleware permits `Authorization: Bearer <token>` requests without `Origin` and dynamically includes current `settings.public_host`.
  - `cli.py` handles host `stop` properly via process actions instead of routing to custom app stop.

- [ ] **Step 1: Write failing tests in `tests/test_api_completeness.py`**
Cover bulk `unpin` + invalid action `400`, `POST /api/apps/reorder` persistence, category `label` rule `equals` vs blank value, multi-port notification deduplication, Bearer CSRF exemption without `Origin`, and audit `actor` propagation.

- [ ] **Step 2: Run test to verify failure**
Run: `python -m pytest tests/test_api_completeness.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement all fixes cleanly across the listed files**

- [ ] **Step 4: Run tests to verify pass**
Run: `python -m pytest tests/test_api_completeness.py tests/test_categories.py tests/test_notifications.py tests/test_compose_stacks.py tests/test_auth_matrix.py tests/test_cli.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/backend/app.py portly/backend/store.py portly/backend/categories.py portly/backend/notifications.py portly/backend/discovery/docker_src.py portly/backend/discovery/host.py portly/backend/cli.py tests/test_api_completeness.py
git commit -m "fix(api): add unpin/reorder endpoints, fix rules/stacks/audit/CSRF ergonomics"
```

---

## Phase 2: Backend Performance Overhaul

### Task 6: Split SSE Stream (`stats` vs `snapshot`), Non-Blocking Event Loop & Single-Snapshot Preflight

**Files:**
- Modify: `portly/backend/app.py`
- Modify: `portly/backend/ports.py`
- Test: `tests/test_sse_diff.py`
- Test: `tests/test_preflight_perf.py`

**Interfaces:**
- Produces:
  - `_sse_snapshot_fingerprint(apps, conflicts)` ignoring volatile tick fields (`uptime_sec`, `stats_age_sec`, `cpu_percent`, `ram_mb`, IO counters) so structural `snapshot` events emit **only** when apps/status/ports/conflicts/categories change.
  - Steady-state 3s SSE tick emits lightweight `event: stats` JSON containing `{ stats, last_scan, safe_mode, unlock_remaining_sec, app_metrics }` (and initial connect always emits `event: snapshot` with full state).
  - `check_preflight_collisions(..., snapshot=...)` scans host sockets and Docker containers **once** per preflight call and passes `store=store` to `suggest_free_ports()`.
  - Sync I/O in `/api/ports/*`, `/api/apps/*/port*`, `/api/stacks`, and `collect_snapshot()` wrapped in `asyncio.to_thread()`.

- [ ] **Step 1: Write failing tests in `tests/test_sse_diff.py` and `tests/test_preflight_perf.py`**
Assert: (a) changing only `uptime_sec` / `cpu_percent` / `ram_mb` produces the **same** `_sse_snapshot_fingerprint`; (b) changing `status` or `port` produces a **different** fingerprint; (c) `check_preflight_collisions` with 8 ports calls `discover_host_ports` at most **once** and respects reserved ports when suggesting alternatives.

- [ ] **Step 2: Run tests to verify failure**
Run: `python -m pytest tests/test_sse_diff.py tests/test_preflight_perf.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement SSE fingerprint split, `asyncio.to_thread` wrappers, and single-snapshot preflight**

- [ ] **Step 4: Run tests to verify pass**
Run: `python -m pytest tests/test_sse_diff.py tests/test_preflight_perf.py tests/test_phase3_telemetry.py tests/test_ports.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/backend/app.py portly/backend/ports.py tests/test_sse_diff.py tests/test_preflight_perf.py
git commit -m "perf(backend): fix SSE structural fingerprinting, offload blocking I/O, single-scan preflight"
```

---

### Task 7: Auth Session TTL Cache, SQLite Batching/Indexes, Adaptive Docker Stats & Bounded Favicon Pool

**Files:**
- Modify: `portly/backend/auth.py`
- Modify: `portly/backend/store.py`
- Modify: `portly/backend/discovery/docker_src.py`
- Modify: `portly/backend/favicon.py`
- Modify: `portly/backend/app.py`
- Test: `tests/test_backend_perf.py`

**Interfaces:**
- Produces:
  - `AuthManager.validate_session(token)` served from thread-safe 30s TTL cache (0 SQLite reads on hit), invalidated on `logout`, `revoke_user_sessions`, `delete_user`, and role/password change; `DUMMY_BCRYPT_HASH` initialized lazily on first failed login.
  - `idx_sessions_user_id` index in `store.py`; `log_event` prunes every 50 writes + `background_maintenance` instead of 2 table scans per insert; `bulk_update_overrides()` executes in one SQLite transaction.
  - `docker_src.set_active_clients(count: int)` pauses `stats_worker` when `count == 0` and polls every 6s when active.
  - `favicon.py` deduplicates concurrent probes per `app_id` with a singleflight lock on a dedicated `ThreadPoolExecutor(max_workers=4)`.

- [ ] **Step 1: Write failing tests in `tests/test_backend_perf.py`**
Assert: (a) calling `validate_session` twice hits `store.get_session` once, and `logout` invalidates the cache immediately; (b) `sessions` table has `idx_sessions_user_id`; (c) concurrent `fetch_favicon` calls for the same `app_id` invoke network probe only once.

- [ ] **Step 2: Run tests to verify failure**
Run: `python -m pytest tests/test_backend_perf.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement session cache, lazy bcrypt hash, SQLite index/batching, adaptive Docker stats, and singleflight favicon executor**

- [ ] **Step 4: Run full backend test suite**
Run: `nice -n 19 python -m pytest tests --ignore=tests/e2e -q`
Expected: 100% PASS, zero regressions.

- [ ] **Step 5: Commit**
```bash
git add portly/backend/auth.py portly/backend/store.py portly/backend/discovery/docker_src.py portly/backend/favicon.py portly/backend/app.py tests/test_backend_perf.py
git commit -m "perf(backend): add auth session cache, SQLite batching/indexes, adaptive Docker stats, singleflight favicons"
```

---

## Phase 3: Frontend Design System & State Architecture

### Task 8: Portly Studio Semantic CSS Token & Stylesheet Architecture

**Files:**
- Modify: `portly/frontend/src/styles/tokens.css`
- Create: `portly/frontend/src/styles/base.css`
- Create: `portly/frontend/src/styles/shell.css`
- Create: `portly/frontend/src/styles/components.css`
- Create: `portly/frontend/src/styles/views.css`
- Create: `portly/frontend/src/styles/overlays.css`
- Modify: `portly/frontend/src/main.tsx`
- Test: `portly/frontend/src/styles/tokens.test.ts`

**Interfaces:**
- Produces: Complete semantic token vocabulary (`--bg`, `--surface-rail`, `--surface-1..3`, `--border`, `--border-strong`, `--text`, `--text-secondary`, `--muted`, `--accent`, `--accent-soft`, `--on-accent`, `--success`, `--warning`, `--danger`, `--surface-code`) for `[data-theme="dark"]`, `[data-theme="light"]`, and `[data-theme="oled"]`, with contrast-safe `--user-accent` darkening in Light mode (`color-mix(in srgb, var(--user-accent, #4355DB) 72%, #0F172A)`), `@keyframes spin`, theme-aware scrollbars, and zero `!important` overrides.

- [ ] **Step 1: Write failing test `portly/frontend/src/styles/tokens.test.ts`**
Assert `tokens.css` defines `dark`, `light`, `oled` themes and `--user-accent` light-mode `color-mix`, `base.css` defines `@keyframes spin`, and none of the new CSS files contain legacy `.c0` selectors or `!important`.

- [ ] **Step 2: Run test to verify failure**
Run: `npm --prefix portly/frontend run test -- src/styles/tokens.test.ts`
Expected: FAIL.

- [ ] **Step 3: Author `tokens.css`, `base.css`, `shell.css`, `components.css`, `views.css`, and `overlays.css` per Spec §4**
Keep legacy `style.css` and `app.css` temporarily imported *before* the new stylesheets only until Task 15 removes them, ensuring intermediate commits stay buildable.

- [ ] **Step 4: Run test & typecheck**
Run: `npm --prefix portly/frontend run test -- src/styles/tokens.test.ts && npm --prefix portly/frontend run build`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/frontend/src/styles portly/frontend/src/main.tsx
git commit -m "feat(ui): add Portly Studio semantic token system and modular CSS layers"
```

---

### Task 9: Decoupled Frontend State (`TelemetryContext`, `AppsContext`, Unified Filter Hook, Safe Mode) & API Updates

**Files:**
- Modify: `portly/frontend/src/types.ts`
- Modify: `portly/frontend/src/api.ts`
- Create: `portly/frontend/src/state/TelemetryContext.tsx`
- Create: `portly/frontend/src/state/AppsContext.tsx`
- Create: `portly/frontend/src/hooks/usePortlyFilters.ts`
- Create: `portly/frontend/src/hooks/useSafeMode.ts`
- Create: `portly/frontend/src/hooks/useKeyboardShortcuts.ts`
- Test: `portly/frontend/src/state/state.test.tsx`

**Interfaces:**
- Consumes: `/api/stream` (`snapshot` and `stats` SSE events), `/api/apps/reorder`, `/api/apps/{id}/favicon/refresh`, `/api/apps/bulk` (`unpin`).
- Produces:
  - `useTelemetry()` → `{ stats, lastScanTime, streamDown, appMetrics }` (updates on 3s `stats` ticks without re-rendering `useApps()` consumers).
  - `useApps()` → `{ apps, conflicts, categories, views, rules, events, dockerAvailable, initialLoading, initialLoadError, refresh, optimisticPin, reorderApps }`.
  - `usePortlyFilters(apps, activeNav)` → single unified `categoryFilter`, `sourceFilter`, `statusFilter`, `tagFilter`, `search`, `sortBy`, `sortDir`, `groupBy`, `showHidden`, `hasActiveFilters`, `resetFilters()`, persisting preferences (`default_nav`, `view_type`, `visible_fields`, `group_by`, `sort_by`) via `api.updateSettings`.
  - `useSafeMode()` → `{ safeMode, unlockCountdown, requestAction(label, fn) }` (when locked, triggers inline `SafeModeUnlockPrompt` instead of a dead toast).

- [ ] **Step 1: Write failing tests in `portly/frontend/src/state/state.test.tsx`**
Assert: (a) updating `TelemetryContext` does **not** increment render count of a `useApps()` consumer; (b) `usePortlyFilters` uses a single `categoryFilter` (no AND-to-zero conflict) and matches IPv6 `::` in Exposed preset; (c) `api.ts` exposes `reorderApps`, `refreshFavicon`, and typed `checkPreflight` with `ports?: number[]`.

- [ ] **Step 2: Run test to verify failure**
Run: `npm --prefix portly/frontend run test -- src/state/state.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `api.ts`, `types.ts`, contexts, and hooks**

- [ ] **Step 4: Run test to verify pass**
Run: `npm --prefix portly/frontend run test -- src/state/state.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/frontend/src/types.ts portly/frontend/src/api.ts portly/frontend/src/state portly/frontend/src/hooks
git commit -m "perf(ui): decouple SSE telemetry from apps state and unify filters/persistence"
```

---

### Task 10: App Shell (`Sidebar`, `TopBar` + Inline Telemetry Ribbon, `Dropdown`, `EmptyState`, Auth/Setup Restyle)

**Files:**
- Create: `portly/frontend/src/components/Dropdown.tsx`
- Create: `portly/frontend/src/components/SafeModeUnlockPrompt.tsx`
- Modify: `portly/frontend/src/components/Sidebar.tsx`
- Modify: `portly/frontend/src/components/TopBar.tsx`
- Modify: `portly/frontend/src/components/EmptyState.tsx`
- Modify: `portly/frontend/src/components/LoginScreen.tsx`
- Modify: `portly/frontend/src/components/SetupScreen.tsx`
- Test: `portly/frontend/src/components/Shell.test.tsx`

**Interfaces:**
- Produces:
  - `Dropdown`: accessible popover closing on outside click and `Escape`, escaping overflow containers via fixed/portal positioning.
  - `Sidebar`: 5 nav items (`Home`, `Services`, `Stacks`, `Conflicts`, `Activity`), collapsible Categories with single `+` button and hover edit/delete (`ConfirmDialog`), persistent footer with Safe Mode pill, Settings button, Users button. Hides admin-only actions when `readOnly`.
  - `TopBar`: single 56px bar with page title + Live dot, prominent `Search or jump… ⌘K` trigger/input, compact clickable **Inline Telemetry Ribbon** (`CPU · RAM · Disk · Up` subscribing to `useTelemetry()`), Theme cycle button (proper icon for `dark`/`light`/`oled`/`system`), Scan button with working `@keyframes spin`, and `+ Add App` CTA (hidden for viewers).
  - `EmptyState`: distinguishes `loading` (skeletons), `noMatches` (`"No matching services"` + `"Reset filters"` button), and `empty` (actionable `"Add your first app"` CTA).

- [ ] **Step 1: Write failing tests in `portly/frontend/src/components/Shell.test.tsx`**
Assert: (a) `Dropdown` closes on outside click and `Escape`; (b) `Sidebar` renders 5 primary nav items, single `+` category button, delete category action, and hides mutating buttons when `readOnly={true}`; (c) `EmptyState` renders `"Reset filters"` when `variant="filtered"`.

- [ ] **Step 2: Run test to verify failure**
Run: `npm --prefix portly/frontend run test -- src/components/Shell.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `Dropdown`, `SafeModeUnlockPrompt`, and refactored shell/auth components**

- [ ] **Step 4: Run test to verify pass**
Run: `npm --prefix portly/frontend run test -- src/components/Shell.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/frontend/src/components/Dropdown.tsx portly/frontend/src/components/SafeModeUnlockPrompt.tsx portly/frontend/src/components/Sidebar.tsx portly/frontend/src/components/TopBar.tsx portly/frontend/src/components/EmptyState.tsx portly/frontend/src/components/LoginScreen.tsx portly/frontend/src/components/SetupScreen.tsx portly/frontend/src/components/Shell.test.tsx
git commit -m "feat(ui): redesign slim sidebar, 56px topbar with telemetry ribbon, dropdowns, and auth screens"
```

---

## Phase 4: Homepage-First Views & Modular Overlays

### Task 11: New `HomeView` (Homepage-First App Launcher) & `AppCard`

**Files:**
- Create: `portly/frontend/src/components/AppCard.tsx`
- Create: `portly/frontend/src/components/HomeView.tsx`
- Test: `portly/frontend/src/components/HomeView.test.tsx`

**Interfaces:**
- Consumes: `useApps()`, `useTelemetry()` (scoped inside metric badge subcomponent so cards don't thrash), `AppIcon`, `EmptyState`.
- Produces:
  - `HomeView` (new default landing screen!):
    1. Conditional **Attention Strip** (0px when healthy; surfaces conflicts, expired/expiring TLS with strict `typeof tls_days_remaining === 'number'`, stopped pinned apps, or Docker warning with 1-click Fix action).
    2. Quick source/status filter pills (`All`, `Running`, `Docker`, `Host`, `Custom`) + clean inline layout toggle.
    3. **Pinned Favorites** row (drag-to-reorder persisted via `reorderApps`, 1-click launch).
    4. **Category-Grouped App Grid** (collapsible sections, drag-to-reorder within category & drag across categories, includes Uncategorized group so no app ever vanishes).
  - `AppCard`: role-free container; clicking web app launches `open_url` in new tab (`target="_blank" rel="noopener noreferrer"`), non-web service opens Inspector Drawer; hover/focus action strip with **Pin/Unpin**, **Start/Stop** (Safe Mode inline unlock), **Logs** (`initialTab="logs"`), and **Inspect** (`initialTab="overview"`).

- [ ] **Step 1: Write failing tests in `portly/frontend/src/components/HomeView.test.tsx`**
Assert: (a) clicking a web app card renders/triggers an `<a href="http://..." target="_blank">` launch link while non-web services open Inspector; (b) Pin/Unpin button toggles pinned state both ways; (c) Attention Strip is absent when all apps are healthy and `tls_days_remaining` is `null`; (d) Attention Strip renders when a conflict exists and clicking Fix navigates/opens Ports tab; (e) filtered-to-zero renders `"Reset filters"` empty state.

- [ ] **Step 2: Run test to verify failure**
Run: `npm --prefix portly/frontend run test -- src/components/HomeView.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `AppCard.tsx` and `HomeView.tsx`**

- [ ] **Step 4: Run test to verify pass**
Run: `npm --prefix portly/frontend run test -- src/components/HomeView.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/frontend/src/components/AppCard.tsx portly/frontend/src/components/HomeView.tsx portly/frontend/src/components/HomeView.test.tsx
git commit -m "feat(ui): build homepage-first HomeView launcher with 1-click launch, pin/unpin, and drag reorder"
```

---

### Task 12: Upgraded `ServicesView` (`TableView`, `GridView`, `ListView`, `BoardView`, Unified Toolbar & Bulk Actions)

**Files:**
- Create: `portly/frontend/src/components/ServicesToolbar.tsx`
- Modify: `portly/frontend/src/components/TableView.tsx`
- Modify: `portly/frontend/src/components/GridView.tsx`
- Modify: `portly/frontend/src/components/ListView.tsx`
- Modify: `portly/frontend/src/components/BoardView.tsx`
- Modify: `portly/frontend/src/components/BulkActionBar.tsx`
- Modify: `portly/frontend/src/components/SavedViewTabs.tsx`
- Test: `portly/frontend/src/components/ServicesViews.test.tsx`

**Interfaces:**
- Produces:
  - `ServicesToolbar`: single compact bar with View Switcher (`Table`, `Grid`, `List`, `Board`), unified Dropdown filters (`Source`, `Status`, `Tag`, `Sort`, `Group`), Saved Views dropdown (with **Delete View** + saving actual `columns`/`tagFilter`/`search`), `Show Hidden`, `Density`. Only shows controls relevant to active view (e.g., density/group works across Table/Grid/List).
  - `TableView`: clean CSS-grid columns matching header & rows, real HTML5 drag-to-reorder on the grip handle persisting `sort_order`, 1-click `Open ↗` icon, Pin/Unpin toggle, Logs button (`initialTab="logs"`), `unknown` status included when grouping by status, light-mode-safe hover icons.
  - `GridView` & `ListView`: reuse `AppCard` / semantic list rows with 1-click launch, Pin/Unpin, density support, and grouping support.
  - `BoardView`: fixes missing `onDragEnd` cleanup & child `onDragLeave` flicker; includes fallback `Uncategorized` column so apps with unrecognized `category_id` never disappear.
  - `BulkActionBar`: adds `Unpin` alongside `Pin`, hidden when `readOnly`.

- [ ] **Step 1: Write failing tests in `portly/frontend/src/components/ServicesViews.test.tsx`**
Assert: (a) `TableView` includes `status: 'unknown'` when `groupBy="status"` and renders a 1-click `Open` link; (b) `BoardView` clears `draggedAppId` on `dragEnd` and renders apps with unknown `category_id`; (c) `BulkActionBar` exposes both Pin and Unpin; (d) `SavedViewTabs` supports deleting a custom saved view.

- [ ] **Step 2: Run test to verify failure**
Run: `npm --prefix portly/frontend run test -- src/components/ServicesViews.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `ServicesToolbar` and upgrade all 4 service views + `BulkActionBar` + `SavedViewTabs`**

- [ ] **Step 4: Run test to verify pass**
Run: `npm --prefix portly/frontend run test -- src/components/ServicesViews.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/frontend/src/components/ServicesToolbar.tsx portly/frontend/src/components/TableView.tsx portly/frontend/src/components/GridView.tsx portly/frontend/src/components/ListView.tsx portly/frontend/src/components/BoardView.tsx portly/frontend/src/components/BulkActionBar.tsx portly/frontend/src/components/SavedViewTabs.tsx portly/frontend/src/components/ServicesViews.test.tsx
git commit -m "feat(ui): redesign Services views with real drag-reorder, bulk unpin, and honest grouping"
```

---

### Task 13: Modular Slide-Over `AppDetailDrawer` (5 Tabs) & Fixed `AddAppModal`

**Files:**
- Create: `portly/frontend/src/components/inspector/AppDetailDrawer.tsx`
- Create: `portly/frontend/src/components/inspector/OverviewTab.tsx`
- Create: `portly/frontend/src/components/inspector/LogsTerminalTab.tsx`
- Create: `portly/frontend/src/components/inspector/NetworkPortsTab.tsx`
- Create: `portly/frontend/src/components/inspector/SettingsTab.tsx`
- Create: `portly/frontend/src/components/inspector/HistoryTab.tsx`
- Modify: `portly/frontend/src/components/AddAppModal.tsx`
- Test: `portly/frontend/src/components/inspector/AppDetailDrawer.test.tsx`

**Interfaces:**
- Produces:
  - `AppDetailDrawer({ appId, initialTab, onClose, ... })`: 620px right slide-over drawer using `useFocusTrap`, rendering real `<AppIcon>` with refresh-favicon button, Pin/Unpin, Start/Stop/Restart, Launch link, and 5 lazy-loaded tabs (`overview`, `logs`, `network`, `settings`, `history`).
  - `OverviewTab`: real CPU/RAM data (zero hardcoded fake SVG sparkline coordinates), accurate health status + latency + error, Adopt button fetching full `api.getAppDetail`.
  - `LogsTerminalTab`: `useMemo` filtered logs with single regex compilation per query, `AbortController` + in-flight guard on auto-follow polling, plus Container Exec terminal.
  - `NetworkPortsTab`: 250ms debounced port check with sequence guard, bind-only edit, rollback snapshots, TLS cert inspector, Reverse Proxy generator, single unified `url_override` / Tunnel editor.
  - `SettingsTab`: full Custom App editing (`start_cmd`, `stop_cmd`, `workdir`, `log_file`, `health_path`, `env` with masked-secret hint) + **Delete Custom App** (`ConfirmDialog`).
  - `AddAppModal`: wrapping/scrollable tab strip (no overflow clipping), fetches `api.getAppDetail` when `initialAdoptApp` is passed, removes duplicate `checkDeployPort` call on host port change, clarifies `"All running containers already have published ports"` empty message.

- [ ] **Step 1: Write failing tests in `portly/frontend/src/components/inspector/AppDetailDrawer.test.tsx`**
Assert: (a) passing `initialTab="network"` opens directly on Network & Ports tab; (b) `SettingsTab` renders Delete Custom App button and calls `api.deleteCustomApp` after confirm; (c) `LogsTerminalTab` handles invalid regex gracefully without crashing; (d) `AddAppModal` fetches unredacted `cmdline`/`cwd` when adopting a host app.

- [ ] **Step 2: Run test to verify failure**
Run: `npm --prefix portly/frontend run test -- src/components/inspector/AppDetailDrawer.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement modular `inspector/` drawer tabs and fix `AddAppModal.tsx`**

- [ ] **Step 4: Run test to verify pass**
Run: `npm --prefix portly/frontend run test -- src/components/inspector/AppDetailDrawer.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add portly/frontend/src/components/inspector portly/frontend/src/components/AddAppModal.tsx
git commit -m "feat(ui): replace 11-tab modal with 5-tab slide-over AppDetailDrawer and fix AddAppModal"
```

---

### Task 14: Upgraded `StacksView`, `ConflictsView`, `HistoryView`, `SystemDrawer`, `CustomizeDrawer`, `CommandPalette` & Root `App.tsx` Wiring

**Files:**
- Modify: `portly/frontend/src/App.tsx`
- Modify: `portly/frontend/src/components/StacksView.tsx`
- Modify: `portly/frontend/src/components/ConflictsView.tsx`
- Modify: `portly/frontend/src/components/HistoryView.tsx`
- Modify: `portly/frontend/src/components/SystemDrawer.tsx`
- Modify: `portly/frontend/src/components/CustomizeDrawer.tsx`
- Modify: `portly/frontend/src/components/CommandPalette.tsx`
- Modify: `portly/frontend/src/components/StatsStrip.tsx`
- Modify: `portly/frontend/src/components/UserManagementDrawer.tsx`
- Modify: `portly/frontend/src/components/KeyboardShortcutsModal.tsx`
- Test: `portly/frontend/src/components/FinalReviewRegression.test.tsx`

**Interfaces:**
- Produces:
  - Thin `App.tsx` (~250 LOC) wrapping `AppsProvider` + `TelemetryProvider`, defaulting to `activeNav = 'home'`, wiring all views and overlays cleanly with zero `.c0xx` classes.
  - `CommandPalette`: theme-aware in Dark/Light/OLED, Enter **launches** web app (with `Shift+Enter` or secondary button to Inspect), hides admin commands for `viewer`, single global `⌘K` listener (no duplicate listener leak).
  - `StacksView`: explicit `Cancel` button when editing/creating, fixed `Clear` button sizing, displays both Portly and discovered Compose stacks, respects `readOnly`.
  - `ConflictsView`: `"Fix Port"` opens `AppDetailDrawer` on `initialTab="network"`, hides reservation creation/deletion when `readOnly`.
  - `HistoryView`: valid `color-mix()` status badges (no invalid `'var(--success)15'`), live SSE updates.
  - `SystemDrawer`: full 60-point sparklines, per-core CPU, disks, interfaces, Docker `df` & Prune (hidden for `viewer`).
  - `CustomizeDrawer`: reachable from Sidebar footer on every page, live Light/Dark/OLED accent customization with contrast preview, default landing view (`Home` vs `Services`), Rules & Webhooks management.

- [ ] **Step 1: Update & extend `portly/frontend/src/components/FinalReviewRegression.test.tsx` and `CommandPalette.test.tsx`**
Assert: (a) default landing view renders `HomeView` launcher; (b) `CommandPalette` hides admin actions when `readOnly` and exposes direct launch URL; (c) `ConflictsView` `"Fix Port"` passes `initialTab="network"`; (d) `StacksView` has a working `Cancel` button.

- [ ] **Step 2: Run tests to verify failure**
Run: `npm --prefix portly/frontend run test`
Expected: FAIL on new assertions.

- [ ] **Step 3: Refactor `App.tsx` and remaining views/drawers onto the new CSS system & contexts**

- [ ] **Step 4: Run frontend unit tests & build**
Run: `npm --prefix portly/frontend run test && npm --prefix portly/frontend run build`
Expected: PASS with 0 TS/Vite errors.

- [ ] **Step 5: Commit**
```bash
git add portly/frontend/src/App.tsx portly/frontend/src/components
git commit -m "feat(ui): wire Portly v2 App shell, CommandPalette launcher, and upgraded secondary views"
```

---

## Phase 5: Cleanup, E2E, Accessibility & Visual QA

### Task 15: Delete Legacy CSS, Rebuild `dist/`, Update E2E/Axe/DESIGN.md & Full Verification

**Files:**
- Delete: `portly/frontend/src/styles/style.css`
- Delete: `portly/frontend/src/styles/app.css`
- Delete: `portly/frontend/src/components/AppDetailModal.tsx`
- Modify: `portly/frontend/src/main.tsx`
- Modify: `portly/frontend/scripts/axe-audit.mjs` (add `home` target + Inspector drawer target in dark & light)
- Modify: `tests/e2e/test_webapp_e2e.py`, `tests/e2e/test_all_in_one_features_e2e.py`, `tests/e2e/test_desktop_browser.py` (align navigation assertions with `Home` default + `Services` ops view while testing every flow)
- Modify: `DESIGN.md` (document Portly Studio v2 tokens, Home launcher, and 5-tab Inspector)

- [ ] **Step 1: Remove legacy `style.css`, `app.css`, and `AppDetailModal.tsx`, and verify zero leftover `.c0` references**
Run: `grep -rnE "className=\"[^\"]*c[0-9]{3}" portly/frontend/src/`
Expected: 0 matches.

- [ ] **Step 2: Rebuild production frontend bundle**
Run: `nice -n 19 npm --prefix portly/frontend run build`
Expected: Clean `tsc && vite build` to `portly/frontend/dist` with zero warnings.

- [ ] **Step 3: Run syntax gate, backend unit suite, and frontend Vitest suite**
Run: `python -m compileall -q portly && nice -n 19 python -m pytest tests --ignore=tests/e2e -q && npm --prefix portly/frontend run test`
Expected: 100% PASS.

- [ ] **Step 4: Run Playwright E2E suite & WCAG 2.1 AA axe audit (Dark & Light)**
Run: `nice -n 19 python -m pytest -o addopts= tests/e2e -q`
And start a local temp-DB instance to run `npm --prefix portly/frontend run axe`.
Expected: 100% E2E PASS, 0 serious/critical axe violations across Dark & Light on every screen.

- [ ] **Step 5: Visual Screenshot QA & `DESIGN.md` update**
Capture screenshots at `1440×900`, `1280×800`, `768×1024`, and `390×844` across Dark, Light, and OLED themes (Home, Services Table/Grid/Board, Inspector Drawer, Command Palette, Stacks, Conflicts), inspect and fix any visual misalignment, update `DESIGN.md`, and rebuild `dist/` if tweaked.

- [ ] **Step 6: Final Commit**
```bash
git add -A
git commit -m "chore(v2): remove legacy CSS, rebuild dist, pass E2E/axe QA, and update DESIGN.md"
```

---

## Self-Review Notes
- **Spec coverage:** Every visual system rule (§4), layout/IA requirement (§5), performance item (§6), backend bug B1–B10 (§7), and frontend bug F1–F8 (§7) maps to a specific task (Tasks 1–15).
- **Review Focus coverage:** All 5 high-risk failure modes are explicitly pinned to test steps in Tasks 1, 3, 5, 6, 8, 9, 10, 12, and 14.
- **Type & interface consistency:** `reorderApps`, `refreshFavicon`, `useTelemetry`, `useApps`, `usePortlyFilters`, `useSafeMode`, and `initialTab` match across backend endpoints, `api.ts`, hooks, and component props.
