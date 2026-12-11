# Phase 0 Audit — Bug List & Verified Hypotheses

Generated: 2026-12-12 (against commit `69711e4`).

## Baseline Metrics (`docs/perf/baseline.json`)

| Metric | Baseline (v2) | Target (v3) | Gap |
|---|---:|---:|---|
| `backend_idle_rss_mb` | 46.10 MB | <= 40 MB | +6.10 MB |
| `backend_idle_cpu_pct` | 3.20 % | <= 1 % | +2.20 % |
| `js_gzip_kb` | 103.27 KB | <= 100 KB | +3.27 KB |
| `css_gzip_kb` | 9.68 KB | <= 10 KB | Pass (must stay <= 10 KB after new layouts/themes) |
| `sse_snapshot_events_per_min_idle` | 2.0 / min | <= 0.5 / min | Health/volatile diffs trigger snapshots |
| `sse_stats_events_per_min_idle` | 8.0 / min | — | — |
| `sse_bytes_per_min_idle` | 229,334 B/min | — | — |
| `hidden_tab_updates_per_min` | 13.0 / min | 0 / min | Page keeps SSE open while hidden |

## Verified Data & Logic Findings (Task 0.3)

| ID | Page / Module | Steps / Cause | Expected | Actual | Severity | Owning Task |
|---|---|---|---|---|---|---|
| BUG-01 | Home / `discovery/merge.py` | Load `/` on real host (61 ports) | Friendly app tiles grouped by app; system ports hidden by default | 61 raw ports shown (`sshd:22`, `smbd:139/445`, `python3` x3, `hermes` x3, `forgejo-app-1` x2) | High | Task 2.1, 2.2 |
| BUG-02 | Conflicts / `discovery/docker_src.py:383-388` | Running `linuxserver-qbittorrent-app-1` (`network_mode=host`) has stale `HostConfig.PortBindings={"8080/tcp":...}` while `searxng` actually listens on `:8080` | `qbittorrent` reports its actual host sockets (not ignored `PortBindings`); no false conflict on `:8080` | `docker_src.py` falls back to `HostConfig.PortBindings` even for running `network_mode=host` containers -> false conflict `[qbittorrent, searxng]` on `:8080` and missing real web port | High | Task 2.6 |
| BUG-03 | SSE / `backend/app.py:97-107` | Watch `/api/stream` at idle | Only `stats` ticks when no app appears/disappears/changes status | `health_latency_ms` is absent from `_SSE_VOLATILE_FIELDS` (only `latency_ms` was listed), forcing full `snapshot` payloads on health probes | Medium | Task 1.2 |
| BUG-04 | Stats / `backend/stats.py:79` | Poll `/api/stats` 1 s apart (`psutil.cpu_percent(interval=None)`) | Smooth CPU percentage | Observed `CPU_SAMPLES: [0.0, 75.2, ..., 0.0, 63.1]` — whipsaws between 0% and 75%+ | Medium | Task 1.3 |
| BUG-05 | SSE / `AppsContext.tsx` | Hide browser tab (`visibilityState='hidden'`) | 0 SSE/polling updates while hidden | 13 updates/min continue while tab is hidden | High | Task 1.1 |
| BUG-06 | Home / `AppCard` / `TableView` | Non-web ports (`sshd:22`, `smbd:445`, DBs) and remote LAN browsers | Non-web ports offer Copy address instead of broken HTTP link; web links use browser hostname | Every port renders an HTTP `Open` link pointing to `localhost` or `127.0.0.1` | Medium | Task 2.3, 2.4 |
| BUG-07 | TopBar / Shell | Inspect 1440px and 390px TopBar | Labeled menu, clean mobile header | 5+ unlabeled icon buttons on desktop; mobile TopBar takes ~1/3 viewport height | Medium | Task 6.1 |
| BUG-08 | Services / Mobile | Narrow viewport / many columns | Clean responsive cards on phone, zero clipped actions | Desktop table overflows/clips on narrow widths; no card fallback on phone | Medium | Task 5.2 |
| BUG-09 | `AppDetailDrawer` / `App.tsx:737` | Click Start/Delete inside inspector when Safe Mode is locked, then click inline "Unlock Safe Mode" | Safe Mode unlocks and executes the action immediately | Opens a *second* `SafeModeUnlockPrompt` modal (`requestAction`) on top of the drawer | High | Task 5.1 |
| BUG-10 | Settings / `App.tsx:145,793` | Change accent color in Customize drawer and reload | Accent persists in `settings.accent` | Frontend reads/writes `accent_color` (rejected HTTP 400 by `app.py`, swallowed by `.catch`) | Medium | Task 3.3 |
| BUG-11 | Kiosk / `App.tsx:856` | Toggle Kiosk Auto-Cycle | Persists in settings | Sends `kiosk_auto_cycle` which is not in `ALLOWED_SETTINGS_KEYS` (silently fails HTTP 400) | Low | Task 2.5 |
