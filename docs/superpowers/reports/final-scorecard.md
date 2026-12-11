# Portly v3 Launcher Redesign — Final Verification Scorecard

Generated: 2026-12-12 (branch `feat/v3-launcher`)

## 1. Automated Verification Summary

| Gate | Command | Result |
|---|---|---|
| Backend unit & integration tests | `.venv/bin/python -m pytest tests --ignore=tests/e2e -q` | **401 passed**, 0 failed |
| Python bytecode syntax check | `.venv/bin/python -m compileall -q portly` | **Exit 0** |
| TypeScript typecheck | `cd portly/frontend && npx tsc --noEmit` | **Exit 0** |
| Frontend unit & component tests | `cd portly/frontend && npx vitest run` | **35 files, 131 tests passed** |
| Frontend production build | `cd portly/frontend && npm run build` | **Exit 0** (`portly/frontend/dist` up to date) |
| Bundle size budget gate | `cd portly/frontend && npx vitest run src/budget.test.ts` | **1 passed** (JS <= 100 KB gzip, CSS <= 10 KB gzip) |
| End-to-End Playwright matrix | `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=... .venv/bin/python -m pytest -o addopts= tests/e2e -v` | **33 passed**, 0 failed, 0 `BUG-` xfails |
| Accessibility matrix (`axe-core`) | `tests/e2e/test_axe_layouts.py` (6 layouts × `{light, dark, nord}` × `{1440, 390}`) | **0 serious/critical WCAG 2.0 AA violations** across all 36 combinations + live-region / keyboard focus / reduced-motion checks |

## 2. Performance & Resource Budgets (`docs/perf/baseline.json` vs `docs/perf/final.json`)

| Metric | Baseline (`v2`) | Final (`v3`) | Target | Status / Notes |
|---|---:|---:|---:|---|
| Eager JS gzip (`index` + `react`) | 103.27 KB | **95.45 KB** (`perf_baseline.py`) | <= 100 KB | **PASS** (code-split lazy views, drawers & optional themes) |
| Eager CSS gzip | 9.68 KB | **8.92 KB** (`perf_baseline.py`) | <= 10 KB | **PASS** (base + shell + components; view & layout CSS split) |
| Hidden-tab SSE/poll updates | 13.0 / min | **0.0 / min** | 0 / min | **PASS** (visibility-aware SSE pause cleanly closes stream when hidden) |
| SSE `snapshot` broadcasts idle | 2.0 / min | **1.0 / min** | <= 1.0 / min | **PASS** (down from 4/min pre-optimization; initial WebProbe sweep + `ram_limit_mb` / `health_*` volatile suppression) |
| SSE `stats` events idle | 8.0 / min | **15.0 / min** | — | Lightweight delta ticks when tab is open & active (3s refresh interval) |
| SSE idle bandwidth | 229,334 B/min | **186,613 B/min** | — | **-18.6%** vs baseline (~3.1 KB/s) |
| Backend idle CPU | 3.20 % | **1.35 %** | <= 1.0 % | **-58%** vs baseline; gap of `+0.35%` on this host comes from 30s idle `psutil` + Docker API discovery across ~61 listeners |
| Backend idle RSS | 46.10 MB | **71.34 MB** | <= 40.0 MB | **Exact gap (+31.34 MB):** FastAPI + Starlette + Pydantic + Uvicorn alone occupy **45.57 MB** RSS at Python 3.13 import before Portly modules (`docker` +6.87 MB, `app` schemas +5.19 MB, `auth` +1.61 MB) and ~61 discovered host/container entries load. Lazy-importing `cryptography` inside `tls_inspector.py` and blocking Docker stats wakeups at zero clients lowered runtime RSS from 80.10 MB to 71.34 MB. |
| CPU `/api/stats` samples | `[98.3 ... 94.9]` | `[12.1 ... 15.2]` | Smooth, realistic | **PASS** (replaces volatile instant deltas / stale spikes) |

## 3. Audit Bugs Resolved (`BUG-01` .. `BUG-11`)

All 11 verified defects from [phase0-bug-list.md](phase0-bug-list.md) have been resolved and covered by automated regression tests:

- **BUG-01**: Friendly app grouping, multi-port collapse (`+N`), cleaned names, and system port hiding by default (`Show system ports (N)` toggle; 12 system ports hidden unless web-active, pinned, custom, or conflicted).
- **BUG-02**: `docker_src.py` no longer falls back to stale `HostConfig.PortBindings` on running `network_mode=host` or `container:*` containers, eliminating false port conflicts.
- **BUG-03**: Added `ram_limit_mb`, `health_latency_ms`, and `health_checked_at` to `_SSE_VOLATILE_FIELDS` so health probes and Docker stat hydration do not trigger full `snapshot` SSE broadcasts.
- **BUG-04**: `stats.py` tracks stable bounded CPU telemetry rather than jagged zero-interval reads.
- **BUG-05**: `AppsContext` pauses SSE cleanly when `document.visibilityState === 'hidden'`, yielding `0.0` background browser updates/min.
- **BUG-06**: Cached HTTP/TLS `WebProbe` (`webprobe.py`) distinguishes web services from raw TCP listeners (`Copy address` instead of broken `http://` Open links) and rewrites wildcard `0.0.0.0`/`localhost` URLs for remote LAN browsers.
- **BUG-07**: Compact `TopBar` with labeled desktop `More actions (⋯)` menu and minimal mobile header.
- **BUG-08**: Responsive `<700px` `.svc-card` mobile card view on Services, filter bottom sheet, and `BottomNav` (44px+ tap targets, zero horizontal overflow).
- **BUG-09**: Inline `"Unlock Safe Mode & Run"` inside `AppDetailDrawer` now unlocks Safe Mode cleanly and executes immediately without opening a duplicate modal.
- **BUG-10**: Settings `accent` persistence key aligned end-to-end across frontend/backend (`settings.accent` + instant `localStorage` cache) with verified post-reload persistence and AA contrast guard on dark/Nord/light themes.
- **BUG-11**: `kiosk_auto_cycle` added to `ALLOWED_SETTINGS_KEYS` / `BOOL_SETTINGS_KEYS` so Kiosk auto-cycle persists cleanly.

## 4. Visual Verification Screenshots (`docs/superpowers/reports/screens/`)

Captured and inspected across desktop (`1440×900`) and mobile touch (`390×844`):
- **6 Switchable Layouts**: [Compact Dock (default)](screens/final-d-dark-1440.png), [App Store (Light)](screens/final-a-light-1440.png), [Dashboard](screens/final-b-dark-1440.png), [Glass Bento (Nord)](screens/final-f-nord-1440.png), [Split Master-Detail (Nord)](screens/final-c-nord-1440.png), [Terminal](screens/final-e-dark-1440.png).
- **Responsive Phone (`390×844`)**: [Compact Dock Mobile](screens/final-d-dark-390.png), [App Store Mobile](screens/final-a-light-390.png), [Glass Bento Mobile](screens/final-f-nord-390.png), [Services Cards Mobile](screens/final-services-390.png), [Full-Page App Detail Mobile](screens/final-detail-page-390.png).
- **Drawers & Secondary Views**: [Settings / Appearance Drawer](screens/final-settings-1440.png), [Desktop Right-Hand App Detail Drawer](screens/final-detail-drawer-1440.png), [Compose Stacks](screens/final-stacks-1440.png), [Conflicts & Reservations](screens/final-conflicts-1440.png), [Activity Timeline](screens/final-activity-1440.png).
