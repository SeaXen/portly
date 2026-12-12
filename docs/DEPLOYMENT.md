# Deployment & Production Guide ⚓

This guide covers deployment strategies for Portly on bare metal, virtual machines, home servers, and NAS appliances (Synology, TrueNAS, Unraid).

---

## 1. Docker Compose Deployment (Recommended)

Docker Compose is the standard production deployment method for Portly.

### Production `docker-compose.yml`

Use the maintained root [`docker-compose.yml`](../docker-compose.yml) as-is and run `docker compose up -d` from the repository root.

Key points in that file:

- Data (SQLite database, snapshots, icons, certs) lives in the named **`portly-data`** volume mounted at `/app/data`, so it survives container recreation. Back up the volume rather than a host `./data` folder.
- `build: .` builds the image locally; the `image:` tag is the published image. Use whichever your workflow needs.
- `PORTLY_ALLOWED_HOSTS` is offered as a commented example. Uncomment it and set a comma-separated list of hostnames (e.g. `portly.example.com,192.168.1.10`) when Portly is reached via a DNS name or reverse proxy: it controls Host-header validation and the allowed CORS origins. IP literals are allowed automatically; domain names must be listed.

### Non-Root User & Docker Socket Permissions (`DOCKER_GID`)
Portly runs inside the container as the non-privileged user `portly` (UID/GID 1000/1000). On Linux hosts, `/var/run/docker.sock` is owned by `root:docker`.
To allow Portly to read Docker metrics without running as root, find your host's docker group GID:
```bash
getent group docker | cut -d: -f3
# e.g., 998 or 999
```
Then supply it in your `.env` or compose environment:
```bash
DOCKER_GID=998 docker compose up -d
```

### Hardened Socket Alternative (`docker-socket-proxy`)
If you prefer not to mount `/var/run/docker.sock` directly into Portly, you can deploy Portly alongside `tecnativa/docker-socket-proxy`, exposing only the read-only endpoints:
```yaml
services:
  docker-proxy:
    image: tecnativa/docker-socket-proxy:latest
    container_name: docker-proxy
    environment:
      - CONTAINERS=1
      - INFO=1
      - NETWORKS=1
      - IMAGES=1
      - VOLUMES=1
      - SYSTEM=1
      - EVENTS=1   # required for live Docker event streaming
      - POST=0
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    ports:
      - "127.0.0.1:2375:2375"
```
And point `DOCKER_HOST=tcp://127.0.0.1:2375` in Portly's environment.

### Why `network_mode: host`, `pid: host`, and `PORTLY_HOSTFS`?
- **Host Socket Discovery:** In bridge network mode, containers only see network namespaces isolated to that bridge. `network_mode: host` allows `psutil` and `netstat` to monitor the physical host's listening ports.
- **Process Inspection:** `pid: host` allows Portly to resolve process names, command lines, memory RSS, and CPU utilization for listening host processes.
- **Docker Socket Mount:** `/var/run/docker.sock` allows Portly to query the Docker Engine API and receive real-time container lifecycle events.
- **Host Filesystem Mount (opt-in):** Mounting the host root at `/hostfs:ro` and setting `PORTLY_HOSTFS=/hostfs` makes the Disk card report host usage instead of the container overlay. It is **commented out by default** because it exposes every host file read-only. Without it, Portly still runs and the UI flags the disk figure as container-only.

### Security Notes on Host Access

- **The Docker socket is root-equivalent even with `:ro`.** The flag makes the socket file read-only, not the API behind it; that API can create privileged containers and mount host paths. See [`SECURITY.md`](../SECURITY.md).
- `network_mode: host` and `pid: host` are deliberately broad because host socket/process discovery depends on them. Narrowing these mounts breaks those features.
- `/:/hostfs:ro` is opt-in. `:ro` limits writes but not visibility of sensitive host files, so enable it only when you need host disk numbers.
- The `docker-socket-proxy` example above is the lower-privilege option for monitoring. Read-only endpoints (`POST=0`) do not support Portly's start/stop/recreate actions; enabling those write endpoints restores the root-equivalent risk.
- Keep Portly behind authentication and a reverse proxy; set `PORTLY_ALLOWED_HOSTS` to the hostnames it is served under. Subdomains require an explicit wildcard entry (`*.example.com`).

---

## Operator Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `PORTLY_PORT` / `PORTLY_HOST` | `5533` / `127.0.0.1` | Bind address. Non-loopback binds require server mode or `PORTLY_ALLOW_INSECURE_BIND=1`. |
| `PORTLY_MODE` | `desktop` | `server` requires a setup token on first run (printed to stderr). |
| `PORTLY_DATA_DIR` | repo `data/` | SQLite DB, snapshots, icons, certs, stack files. |
| `PORTLY_SETUP_TOKEN` | generated | Fixed first-run setup token (otherwise single-use, printed to stderr in server mode). |
| `PORTLY_TRUSTED_PROXIES` | unset | Comma-separated proxy IPs allowed to set `X-Forwarded-For` and `X-Forwarded-Proto`. Without it, XFF is ignored (all clients behind a proxy share one rate-limit bucket) and `Secure` cookies need `PORTLY_COOKIE_SECURE=1`. |
| `PORTLY_ALLOWED_HOSTS` | unset | Extra hostnames accepted in Host header / CORS (reverse proxy, DNS names). Subdomains need an explicit `*.example.com` entry. |
| `PORTLY_CORS_ORIGINS` | derived | Explicit CORS origin allow-list (overrides derivation). |
| `PORTLY_COOKIE_SECURE` | unset | `1` forces the Secure flag on session cookies (HTTPS deployments). |
| `PORTLY_METRICS_TOKEN` | unset | Bearer/query token for `/api/metrics` scraping. Prefer the `Authorization: Bearer` header; query strings leak into proxy logs. |
| `PORTLY_BACKUP_INTERVAL_HOURS` | `0` (off) | Write a secret-masked JSON backup to `<data dir>/backups/` every N hours (checked every 5 min). |
| `PORTLY_BACKUP_KEEP` | `7` | How many scheduled backups to keep. |
| `PORTLY_OIDC_ISSUER` | unset | OpenID Connect issuer URL (enables SSO login when set with client ID and secret). |
| `PORTLY_OIDC_CLIENT_ID` | unset | OIDC client ID. |
| `PORTLY_OIDC_CLIENT_SECRET` | unset | OIDC client secret. |
| `PORTLY_OIDC_REDIRECT_URI` | auto | Override OIDC callback URL (defaults to `<scheme>://<host>/api/auth/oidc/callback`). |
| `PORTLY_OIDC_AUTO_PROVISION` | `false` | Auto-create OIDC users with role `viewer` or `admin` if not already in Portly. |
| `PORTLY_OIDC_PROVIDER_NAME` | `SSO` | Label shown on the OIDC login button. |
| `PORTLY_LOG_DIRS` | unset | Extra directories allowed for custom-app log files. |
| `PORTLY_HOSTFS` | unset | Host root mount inside Docker (e.g. `/hostfs`) for accurate disk stats. |
| `PORTLY_ALLOW_INSECURE_BIND` | `false` | `1` skips the setup-token requirement on non-loopback binds — trusted single-user machines only. |
| `PORTLY_ALLOW_INTERNAL_WEBHOOKS` | unset | `1` permits webhooks to private/loopback hosts. |

---

## 2. Systemd Service (Linux Bare-Metal)

For running Portly as a background system service on Ubuntu, Debian, or Rocky Linux:

1. Clone and install dependencies into a dedicated virtual environment:
   ```bash
   sudo mkdir -p /opt/portly
   sudo git clone https://github.com/SeaXen/portly.git /opt/portly
   cd /opt/portly
   python3 -m venv venv
   ./venv/bin/pip install -r requirements.txt
   ```

2. Create `/etc/systemd/system/portly.service`:
   ```ini
   [Unit]
   Description=Portly Dashboard Service
   After=network.target docker.service
   Wants=docker.service

   [Service]
   Type=simple
   User=root
   WorkingDirectory=/opt/portly
   ExecStart=/opt/portly/venv/bin/python -m portly run --port 5533 --host 0.0.0.0 --mode server
   Restart=always
   RestartSec=3
   Environment="PORTLY_DATA_DIR=/var/lib/portly"

   [Install]
   WantedBy=multi-user.target
   ```

3. Enable and start:
   ```bash
   sudo mkdir -p /var/lib/portly
   sudo systemctl daemon-reload
   sudo systemctl enable --now portly
   ```

---

## 3. Reverse Proxy Configuration

When exposing Portly behind an edge reverse proxy:

### Caddy
```caddy
portly.yourdomain.com {
    reverse_proxy 127.0.0.1:5533
}
```

### Nginx
```nginx
server {
    listen 80;
    server_name portly.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:5533;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### Cloudflare Tunnel (`cloudflared`)
Add to your `~/.cloudflared/config.yml`:
```yaml
ingress:
  - hostname: portly.yourdomain.com
    service: http://127.0.0.1:5533
  - service: http_status:404
```

---

## 4. Security Checklist

- [ ] Run with `--mode server` when exposed beyond `localhost` (`127.0.0.1`).
- [ ] On first launch in server mode, copy the **Setup Token** printed to `stderr` and create the initial admin password.
- [ ] Keep **Safe Mode** enabled by default in settings to guard against accidental container termination.
- [ ] Set `PORTLY_CORS_ORIGINS` to trusted domains if accessing Portly via custom cross-origin web clients.
- [ ] Set `PORTLY_ALLOWED_HOSTS` to the hostnames Portly is served under (comma-separated) so Host-header checks and CORS allow them.
- [ ] Review the host-access tradeoffs in [Security Notes on Host Access](#security-notes-on-host-access) before exposing Portly beyond a trusted network.
