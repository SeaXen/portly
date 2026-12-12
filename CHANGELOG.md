# Changelog ⚓

All notable changes to Portly are documented in this file.

## [2.0.0] - 2026-12-12

### ✨ Added
- **Scheduled backups & UI**: set `PORTLY_BACKUP_INTERVAL_HOURS` to write secret-masked JSON backups to `<data dir>/backups/` (`PORTLY_BACKUP_KEEP`, default 7), and list/download them from Settings (`GET /api/backups`).
- **TOTP 2FA & OIDC SSO**: RFC 6238 authenticator-app 2FA for user accounts (`/api/auth/totp/*`) and optional OIDC PKCE login (`PORTLY_OIDC_ISSUER`, `PORTLY_OIDC_CLIENT_ID`, `PORTLY_OIDC_CLIENT_SECRET`, `PORTLY_OIDC_AUTO_PROVISION`).
- **Long-term Telemetry History**: SQLite `telemetry_history` table storing 15-minute host samples with configurable `telemetry_retention_days` (default 30) and 24h/7d/30d trend charts in the System drawer (`/api/stats/history`).
- **Email (SMTP) Alerts, Quiet Hours & Muted Apps**: SMTP email alert delivery (`POST /api/alerts/test-email`), HH:MM quiet-hours suppression, and comma-separated per-app alert muting.
- **SSE Idle Optimization**: `stats` ticks omit redundant `history` arrays and skip identical idle broadcasts.
- **Multi-arch Docker Release**: `.github/workflows/docker-publish.yml` now builds `linux/amd64,linux/arm64` via QEMU + Buildx.

### 🎨 v3 Launcher Redesign & UX Overhaul
- **6 Switchable Home Layouts**: Added **Compact Dock (`d`, default)**, **App Store (`a`)**, **Dashboard (`b`)**, **Split Master-Detail (`c`)**, **Terminal (`e`, keyboard `j`/`k`/Enter/`/` navigation)**, and **Glass Bento (`f`)** in Settings and persisted via `settings.layout`.
- **10 Themes + System Auto + Accent Picker**: Expanded themes to **Light**, **Dark**, **OLED Black**, **Midnight Blue**, **Nord**, **Dracula**, **Solarized**, **Rosé**, **Forest**, **Sunset**, and **System Auto** (`loadThemeCss` code-splits optional theme stylesheets), plus instant `localStorage` flash prevention and fixed `settings.accent` persistence.
- **Friendly Launcher & System Port Filtering**: Added `identity.py` friendly app grouping and multi-port badges (`+N`), `webprobe.py` HTTP/HTTPS reachability detection (`Copy address` for non-web TCP listeners vs `Open ↗` for web apps, remote LAN URL host rewriting), and default hiding of 12 system ports (`22, 53, 67, 68, 111, 123, 137–139, 445, 631, 5353`) with an instant `Show system ports (N)` toggle and custom `system_ports_extra` setting.
- **Responsive Detail Drawer & Deep Links**: Clicking any app opens a right-hand drawer on desktop/tablet and a dedicated full-page route `/app/<id>` with sticky `‹ Back` navigation on phones (`<700px`), complete with `Copy link`, Web Share API `Share`, and inline 1-click Safe Mode unlock.
- **Mobile-First Phone Shell**: Added a 5-item `BottomNav` (`<700px`, ≥ 44px tap targets), `More` sheet, mobile `.svc-card` service cards, filter bottom sheets, pull-to-refresh gesture, and mobile toast offset clearance.
- **Activity, History, Custom Icon & PWA Enhancements**: Added `Recent` launcher filter chip, live custom icon URL preview & scheme validation (`http://`, `https://`, `/icons/`), once-per-session new-app toast with `Add to library`, grouped day sections + `"Since your last visit"` divider in Activity, empty conflict states with suggested free ports, and PWA manifest shortcuts (`sw.js` `portly-v6`).

### ⚡ Performance, Resource & Accessibility Fixes
- **Lower Idle CPU, RSS & SSE Churn**: Fixed false active-window polling at server boot (`_last_client_activity`), paused idle Docker stats condition wakeups at 0 clients, added startup WebProbe sweep, lazy-loaded `cryptography` in `tls_inspector.py`, added `ram_limit_mb`/`health_*` to `_SSE_VOLATILE_FIELDS`, paused SSE when browser tabs are hidden (`0` hidden updates/min), and code-split eager JS/CSS to `<= 100 KB` / `<= 10 KB` gzip.
- **WCAG 2.0 AA Accessibility**: Verified 0 serious/critical `axe-core` violations across all 6 layouts × `{light, dark, nord}` × `{1440, 390}`, improved accent contrast on Dark/OLED/Nord, added keyboard `tabIndex={0}` on scrollable `<pre>` code blocks, added status dot `role="img"` labels, and expanded `prefers-reduced-motion` support.
- **Themes**: Added System (follows OS colour scheme) and OLED (true-black) themes alongside Dark/Light, with a theme selector in the Customize drawer.
- **Custom Accent**: Added a custom accent colour picker; accent now recolours buttons, active states, rings and scrollbars instead of only the focus ring.
- **Bundled Fonts**: Inter and JetBrains Mono are self-hosted, so the designed typography works offline.
- **Overview Insights**: Added Top Memory Consumers and Recent Activity panels so the overview page uses the available space.
- **Cleaner Board & Ports**: Empty board columns are hidden until a drag starts, and port numbers no longer show a leading colon.

### 🩹 Fixes
- **Round-3 security & correctness pass (N-1 … N-12)**:
  - SSE subscribers are registered inside the stream generator, so failed or aborted `/api/stream` requests can no longer exhaust the 64-subscriber cap.
  - Host validation is no longer disabled by `PORTLY_ALLOW_INSECURE_BIND`; subdomains are accepted only with an explicit `*.example.com` entry in `PORTLY_ALLOWED_HOSTS`.
  - Login lockout is keyed by username (strict) *and* IP (looser), so one client behind a proxy can no longer lock out every user; setup attempts use a separate key.
  - First-run setup is atomic: concurrent requests create exactly one admin.
  - The dummy bcrypt hash used for constant-time checks on unknown users is generated at import, so it is always a valid digest.
  - Session tokens are no longer returned in browser login/setup response bodies; CLI clients opt in with `X-Portly-Client: cli`.
  - `public_host` is cached instead of hitting SQLite on every request, and early 400/403 responses now carry the security headers.
  - `index.html`, `sw.js` and the manifest are `no-cache`; hashed `/assets/*` are immutable.
  - Session cookies honour `X-Forwarded-Proto: https` from `PORTLY_TRUSTED_PROXIES`, and untrusted proxy headers are surfaced in the System drawer.
  - The default compose file no longer mounts `/` into the container; host disk stats are opt-in and the UI labels container-only disk numbers.
  - One version source of truth (`portly.__version__`), guarded by a test.
- **Coverage gate**: backend CI now fails under 70% coverage, and the committed `dist/` is verified against a fresh build.
- Accent and density now persist in settings and apply on load instead of resetting on reload.
- Serialized settings writes so rapid theme switching cannot save an older value last.
- **Security audit fixes**: CSRF now validates Origin/Referer instead of trusting a public header; CORS is restricted to configured origins; proxy-aware client IP is used for setup/admin checks; setup token is persisted and single-use; login lockout is 15 minutes and stored in SQLite; sessions are always checked against the DB so logout/demotion take effect immediately; the last admin cannot be demoted or deleted.
- **Data safety**: Backup import validates every section and applies all changes in one transaction; `safe_mode` values are normalized; stack names are path-safe; port changes preserve health settings and run availability preflight.
- **Frontend**: Live SSE no longer breaks Open links, detail modals track live app state, viewer controls are gated consistently, bulk actions respect safe mode, restore backup asks for confirmation, and log auto-follow resumes correctly.
- **Docker**: Image updates preserve privileges, capabilities, devices, healthchecks and resource limits; exec streams with a real deadline and bounded output; Dockerfile honors `PORTLY_PORT`/`PORTLY_HOST`/`PORTLY_MODE` in CMD and healthcheck.
- **Build**: CI uses `npm ci`; Docker `latest` is published only for GitHub Releases; service-worker cache bumped to v3; frontend lockfile regenerated so `npm ci` no longer fails in CI.

## [1.1.0] - 2026-11-18

### ⚡ Feature Enhancements
- **Unhide Support**: Added a `Hidden (N)` toggle in the toolbar to reveal hidden ports, plus an `Unhide` bulk action (`{"action":"unhide"}` on `POST /api/apps/bulk`). The dashboard now fetches with `include_hidden=true` and filters client-side so the toggle is instant.
- **Image Update Repair**: Image checks now compare registry digests with the image's `RepoDigests`, show an honest "Not checked"/"Unknown" state, and offer a working Apply button. Admin-configured `update_cmd` can now be run for custom apps via `POST /api/apps/{id}/update/custom`.
- **Webhook Settings**: `webhook_enabled` and the Telegram webhook type can now be saved from the Alerts drawer.
- **Backup Restore**: Added "Restore Backup" to the Export menu, wired to `POST /api/import`.
- **Viewer Role Gating**: Viewer accounts no longer see bulk/quick mutation controls; mutating modal actions are disabled.
- **Toolbar Filters & Sorting**: Added tag filtering and status, category and manual-order sorting.
- **Bulk Feedback**: Bulk actions now report succeeded/failed items in toasts instead of silently discarding failures.
- **Live Docker Status**: The Docker-unavailable banner now clears/updates from SSE events.

### 🩹 Fixes
- Corrected misleading "Tunnel URL" badges to use the app's actual URL override.
- `start_on_boot` and save-time custom-app starts now bypass the interactive safe-mode gate.
- Detail views read the last polled health snapshot instead of probing the network on every open; the poller honours per-app `health_interval` and checks due apps concurrently.
- Bumped the service-worker cache version so updated UI assets are picked up.
- Aligned `docs/API.md` with the implemented endpoints, exec allowlist and rate-limit window.

## [0.1.1] - 2026-11-17

### 🚨 Critical Fixes & Stability (P0)
- **First-Run Stability (P0-1)**: Fixed first-run crash on `0.0.0.0` in Docker by defaulting `PORTLY_MODE=server`, generating single-use setup token to `stderr`, and adding minimal `/api/health` healthcheck endpoint.
- **Port Remap Recreate Crash (P0-4)**: Fixed missing HostConfig parameters on container port remap recreation by preserving mounts, network mode, environment, and labels.
- **Compose Multi-Container Crash (P0-5)**: Fixed multi-container Compose down/start actions by inspecting `com.docker.compose.project` labels and managing the entire stack correctly.
- **Docker Client Reconnection (P0-6)**: Fixed thread lock and background reconnection runaway in `docker_src.py`; added testing guard to prevent mock memory exhaustion.
- **Degraded Status Bug (P0-7)**: Fixed HTTP health probes to correctly classify non-2xx/3xx responses as degraded/down rather than active.
- **Synthetic Metric Padding (P0-8)**: Removed fake synthetic CPU ramp telemetry; wired `PORTLY_HOSTFS` for true host filesystem metrics.

### 🛡️ Security Hardening (S)
- **Timing-Safe Auth & Dummy Verification (S-1)**: Replaced raw string password comparisons with timing-safe HMAC digests and executed dummy password verification to eliminate timing attacks on invalid usernames.
- **Rate Limiting (S-1)**: Added in-memory rate limiting locking out IPs/usernames after 5 failed attempts for 15 minutes (HTTP 429).
- **Session Token Hashing (S-2)**: Persisted session tokens as SHA-256 hashes; raw tokens are never saved to SQLite.
- **Password Strength Validation (S-3)**: Enforced minimum 10 characters for user passwords.
- **Host Filesystem Isolation (S-4)**: Updated Docker Compose mount to `/:/hostfs:ro` and configured `PORTLY_HOSTFS=/hostfs`.
- **Sensitive Environment Variable Masking (S-5)**: Redacted passwords, tokens, API keys, and secret values in container env displays; added admin-only audit-logged reveal endpoint (`/api/apps/{id}/inspect/reveal-env`).
- **Audit Logging Engine (S-6)**: Created structured audit logging tracking all administrative mutations.
- **DER x509 TLS Inspection (S-7)**: Rewrote TLS certificate parsing with `cryptography.x509` and SNI extension support.
- **SVG Sanitization (S-8)**: Stripped `<script>` tags, inline event handlers (`onload`, `onerror`), and `javascript:` URIs from SVG favicons.
- **Process Log Traversal Protection (S-10)**: Enforced strict directory allowlist on process log reading, blocking `/etc/passwd` and system files.
- **Command Injection Prevention (S-11)**: Enforced safe command allowlist for container `exec` with 256 KB output truncation and shell operator blocking.
- **CSRF & Security Headers (S-12)**: Required `X-Portly-Client: 1` header for mutating requests; injected CSP, HSTS, X-Frame-Options, and Referrer-Policy headers.

### ⚡ Feature Enhancements (F)
- **User & RBAC Management (F-1)**: Implemented full user CRUD (`GET/POST /api/users`, `DELETE /api/users/{id}`, `PATCH /api/users/{id}/role`, `POST /api/users/{id}/password`) and added User Management Drawer in UI.
- **CLI Subcommands (F-4, F-6)**: Added `portly open`, `portly check-port`, `portly suggest`, and `portly logs` subcommands.
- **Preflight Port Collision Engine (F-5)**: Added `POST /api/ports/preflight` and interactive UI tab in Add App modal to validate ports declared in `docker run` or `docker-compose.yml` before launching.
- **Safe Mode Auto-Relock (F-10)**: Added temporary 5-minute unlock timer with visible countdown banner and automatic re-locking.

### 🎨 Design & Accessibility Polish (D)
- **Accessible Dialogs & Toasts (D-1, D-2)**: Completely eliminated browser `alert()` and `confirm()` calls; replaced with accessible focus-trapped `ConfirmDialog` and `Toast` notifications.
- **Pinned Items Sort Order (D-4, P1-20)**: Memoized `displayedApps` to ensure pinned services stay pinned to the top across all views (Table, Grid, List, Board).
- **Zero External CDNs (D-5)**: Removed external Google Fonts links; converted to modern system typography stack.
- **Global Command Palette Shortcut (D-6)**: Fixed `Ctrl+K` / `Cmd+K` keydown listener to trigger from anywhere, including when text inputs have focus.
- **Saved Views Restoration (P1-15)**: Enhanced view tabs to load saved filters, sorting, grouping, and view type dynamically.

### 🧪 Test Coverage & Reliability (R, T)
- **Comprehensive Auth Matrix Tests (T-1)**: Created `tests/test_auth_matrix.py` testing RBAC enforcement across all endpoints.
- **Security Boundaries Tests (T-2, T-3, T-5, T-6)**: Created `tests/test_security_p0.py` verifying SSRF protections, command allowlists, log allowlists, and protocol disambiguation.
- **Concurrency & SQLite Stress Tests (T-4)**: Created `tests/test_store_concurrency.py` verifying multi-threaded concurrent writes and PRAGMA user_version migrations.
- **Total Tests Passing**: 136 tests passing (100% pass rate).
