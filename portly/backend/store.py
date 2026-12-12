"""SQLite data store and persistence for Portly."""

from contextlib import contextmanager
import hashlib
import json
import logging
import os
import sqlite3
import threading
import time
from typing import Any, Dict, List, Optional, Set, Tuple

logger = logging.getLogger("portly.store")

DEFAULT_DATA_DIR = os.getenv("PORTLY_DATA_DIR", os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data"))
DEFAULT_DB_PATH = os.path.join(DEFAULT_DATA_DIR, "portly.db")

_store_instances: Dict[str, "Store"] = {}
_store_lock = threading.Lock()
_local_db = threading.local()


def _hash_token(token: str) -> str:
    """Return SHA-256 hash of a session token for secure storage at rest."""
    if not token:
        return ""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _source_from_app_id(app_id: str) -> str:
    if app_id.startswith("host:"):
        return "host"
    if app_id.startswith("docker:"):
        return "docker"
    return "custom"


class Store:
    def __new__(cls, db_path: str = DEFAULT_DB_PATH):
        norm_path = os.path.abspath(db_path)
        with _store_lock:
            if norm_path not in _store_instances:
                instance = super(Store, cls).__new__(cls)
                _store_instances[norm_path] = instance
                instance._initialized = False
            return _store_instances[norm_path]

    def __init__(self, db_path: str = DEFAULT_DB_PATH):
        if getattr(self, "_initialized", False):
            return
        self.db_path = os.path.abspath(db_path)
        self._event_insert_count = 0
        self._event_prune_lock = threading.Lock()
        db_dir = os.path.dirname(self.db_path)
        if db_dir:
            os.makedirs(db_dir, exist_ok=True)
        self._init_db()
        self._run_migrations()
        self._initialized = True

    @contextmanager
    def _get_connection(self):
        connections = getattr(_local_db, "connections", None)
        if connections is None:
            connections = {}
            _local_db.connections = connections

        conn = connections.get(self.db_path)
        if conn is None:
            conn = sqlite3.connect(self.db_path, timeout=10.0, check_same_thread=False)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA synchronous=NORMAL;")
            conn.execute("PRAGMA foreign_keys=ON;")
            conn.execute("PRAGMA busy_timeout=5000;")
            connections[self.db_path] = conn

        with conn:
            yield conn

    def _init_db(self):
        with self._get_connection() as conn:
            # apps override table
            conn.execute("""
            CREATE TABLE IF NOT EXISTS apps (
                id TEXT PRIMARY KEY,
                source TEXT NOT NULL,
                name TEXT,
                icon TEXT,
                category_id TEXT,
                tags TEXT DEFAULT '[]',
                notes TEXT DEFAULT '',
                pinned INTEGER DEFAULT NULL,
                hidden INTEGER DEFAULT NULL,
                sort_order INTEGER DEFAULT 0,
                url_override TEXT,
                created_at REAL NOT NULL
            );
            """)

            # categories
            conn.execute("""
            CREATE TABLE IF NOT EXISTS categories (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                color TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT 'auto',
                sort_order INTEGER DEFAULT 0
            );
            """)

            # auto categorization rules
            conn.execute("""
            CREATE TABLE IF NOT EXISTS rules (
                id TEXT PRIMARY KEY,
                category_id TEXT NOT NULL,
                field TEXT NOT NULL,
                operator TEXT NOT NULL,
                value TEXT NOT NULL,
                priority INTEGER DEFAULT 10
            );
            """)

            # custom apps
            conn.execute("""
            CREATE TABLE IF NOT EXISTS custom_apps (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                host TEXT NOT NULL DEFAULT 'localhost',
                port INTEGER NOT NULL,
                health_path TEXT DEFAULT '/health',
                health_interval INTEGER DEFAULT 30,
                start_cmd TEXT,
                stop_cmd TEXT,
                workdir TEXT,
                log_file TEXT,
                start_on_boot INTEGER DEFAULT 0,
                env_json TEXT DEFAULT '{}',
                update_cmd TEXT,
                expected_status TEXT DEFAULT '200,204,301,302',
                custom_headers TEXT DEFAULT '{}',
                managed_pid INTEGER,
                managed_pid_started REAL,
                created_at REAL NOT NULL
            );
            """)

            # views
            conn.execute("""
            CREATE TABLE IF NOT EXISTS views (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                filters_json TEXT DEFAULT '{}',
                sort_json TEXT DEFAULT '{}',
                group_by TEXT DEFAULT 'none',
                view_type TEXT DEFAULT 'table',
                columns_json TEXT DEFAULT '[]'
            );
            """)

            # events
            conn.execute("""
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts REAL NOT NULL,
                type TEXT NOT NULL,
                app_id TEXT,
                message TEXT NOT NULL,
                actor TEXT DEFAULT 'system'
            );
            """)

            # health history
            conn.execute("""
            CREATE TABLE IF NOT EXISTS health_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                app_id TEXT NOT NULL,
                ts REAL NOT NULL,
                ok INTEGER NOT NULL,
                latency_ms REAL NOT NULL,
                status TEXT DEFAULT 'up',
                http_code INTEGER DEFAULT 0,
                error TEXT DEFAULT ''
            );
            """)

            # settings
            conn.execute("""
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """)

            # users
            conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'admin',
                created_at REAL NOT NULL,
                totp_secret TEXT,
                totp_enabled INTEGER NOT NULL DEFAULT 0
            );
            """)

            # sessions
            conn.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                username TEXT NOT NULL,
                role TEXT NOT NULL,
                created_at REAL NOT NULL,
                expires_at REAL NOT NULL
            );
            """)

            # port change snapshots for rollback
            conn.execute("""
            CREATE TABLE IF NOT EXISTS port_snapshots (
                app_id TEXT PRIMARY KEY,
                original_port INTEGER NOT NULL,
                new_port INTEGER NOT NULL,
                config_json TEXT NOT NULL,
                created_at REAL NOT NULL
            );
            """)

            # port reservations & intent registry
            conn.execute("""
            CREATE TABLE IF NOT EXISTS port_reservations (
                id TEXT PRIMARY KEY,
                port INTEGER NOT NULL,
                proto TEXT NOT NULL DEFAULT 'tcp',
                name TEXT NOT NULL,
                service TEXT DEFAULT '',
                description TEXT DEFAULT '',
                created_by TEXT DEFAULT 'admin',
                created_at REAL NOT NULL
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_reservations_port ON port_reservations(port, proto);")

            # compose stacks
            conn.execute("""
            CREATE TABLE IF NOT EXISTS compose_stacks (
                name TEXT PRIMARY KEY,
                compose_yaml TEXT NOT NULL,
                status TEXT DEFAULT 'stopped',
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            );
            """)

            # Hot-path indexes for discovery polling, history queries, and session pruning
            conn.execute("CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts DESC);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_events_type_id ON events(type, id DESC);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_health_app_ts ON health_history(app_id, ts DESC);")

            # long-term telemetry samples (hourly/periodic)
            conn.execute("""
            CREATE TABLE IF NOT EXISTS telemetry_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts REAL NOT NULL,
                cpu_pct REAL NOT NULL,
                mem_pct REAL NOT NULL,
                disk_pct REAL NOT NULL,
                net_down_bps REAL NOT NULL,
                net_up_bps REAL NOT NULL,
                containers_running INTEGER NOT NULL DEFAULT 0,
                listening_count INTEGER NOT NULL DEFAULT 0
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_telemetry_history_ts ON telemetry_history(ts);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_health_app_id ON health_history(app_id, id DESC);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);")

            conn.commit()

            # Seed defaults only for a freshly created database; re-seeding on
            # every startup would resurrect categories/rules the user deleted.
            fresh_db = conn.execute("PRAGMA user_version").fetchone()[0] == 0

            # Seed default categories if empty
            cur = conn.execute("SELECT COUNT(*) as cnt FROM categories")
            if fresh_db and cur.fetchone()["cnt"] == 0:
                defaults = [
                    ("development", "Development", "#8C9EFF", "auto", 1),
                    ("databases", "Databases", "#5EEAD4", "auto", 2),
                    ("monitoring", "Monitoring", "#FBBF77", "auto", 3),
                    ("automation", "Automation", "#F5A3D0", "manual", 4),
                    ("infrastructure", "Infrastructure", "#B6E36B", "manual", 5),
                    ("uncategorized", "Uncategorized", "#8D95A5", "auto", 6),
                ]
                conn.executemany(
                    "INSERT INTO categories (id, name, color, mode, sort_order) VALUES (?, ?, ?, ?, ?)",
                    defaults
                )

            # Seed default rules if empty
            cur = conn.execute("SELECT COUNT(*) as cnt FROM rules")
            if fresh_db and cur.fetchone()["cnt"] == 0:
                rule_defaults = [
                    ("r1", "databases", "image", "contains", "postgres", 10),
                    ("r2", "databases", "image", "contains", "redis", 10),
                    ("r3", "databases", "image", "contains", "mysql", 10),
                    ("r4", "databases", "image", "contains", "mongo", 10),
                    ("r5", "databases", "process", "contains", "postgres", 10),
                    ("r6", "databases", "process", "contains", "redis", 10),
                    ("r7", "databases", "process", "contains", "mysql", 10),
                    ("r8", "databases", "process", "contains", "mongod", 10),
                    ("r9", "monitoring", "image", "contains", "grafana", 10),
                    ("r10", "monitoring", "image", "contains", "prometheus", 10),
                    ("r11", "monitoring", "image", "contains", "influx", 10),
                    ("r12", "infrastructure", "image", "contains", "traefik", 10),
                    ("r13", "infrastructure", "image", "contains", "nginx", 10),
                    ("r14", "infrastructure", "image", "contains", "caddy", 10),
                    ("r15", "development", "cmdline", "contains", "vite", 20),
                    ("r16", "development", "cmdline", "contains", "webpack", 20),
                    ("r17", "development", "cmdline", "contains", "next", 20),
                ]
                conn.executemany(
                    "INSERT INTO rules (id, category_id, field, operator, value, priority) VALUES (?, ?, ?, ?, ?, ?)",
                    rule_defaults
                )

            # Seed default settings
            default_settings = {
                "safe_mode": "true",
                "refresh_interval": "3",
                "theme": "dark",
                "layout": "d",
                "accent": "#8C9EFF",
                "density": "compact",
                "default_view": "table",
                "show_system_ports": "false",
                "system_ports_extra": "",
                "notify_new_ports": "true",
                "auto_refresh": "true",
                "public_host": "",
                "auto_relock_seconds": "300",
                "webhook_enabled": "false",
                "webhook_url": "",
                "webhook_type": "generic",
                "webhook_events": "port_opened,port_closed,container_state,port_conflict",
            }
            for k, v in default_settings.items():
                conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v))

            conn.commit()

    def _run_migrations(self):
        """Applies ordered schema migrations via PRAGMA user_version."""
        with self._get_connection() as conn:
            cur = conn.execute("PRAGMA user_version;")
            ver_row = cur.fetchone()
            current_ver = ver_row[0] if ver_row else 0

            if current_ver < 1:
                # Add indexes
                conn.execute("CREATE INDEX IF NOT EXISTS idx_health_app_ts ON health_history(app_id, ts);")
                conn.execute("CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);")
                conn.execute("CREATE INDEX IF NOT EXISTS idx_apps_category ON apps(category_id);")

                # Verify actor column in events
                cur = conn.execute("PRAGMA table_info(events);")
                cols = [c["name"] for c in cur.fetchall()]
                if "actor" not in cols:
                    conn.execute("ALTER TABLE events ADD COLUMN actor TEXT DEFAULT 'system';")

                conn.execute("PRAGMA user_version = 1;")
                conn.commit()

            if current_ver < 2:
                # 1. port_reservations table
                conn.execute("""
                CREATE TABLE IF NOT EXISTS port_reservations (
                    id TEXT PRIMARY KEY,
                    port INTEGER NOT NULL,
                    proto TEXT NOT NULL DEFAULT 'tcp',
                    name TEXT NOT NULL,
                    service TEXT DEFAULT '',
                    description TEXT DEFAULT '',
                    created_by TEXT DEFAULT 'admin',
                    created_at REAL NOT NULL
                );
                """)
                conn.execute("CREATE INDEX IF NOT EXISTS idx_reservations_port ON port_reservations(port, proto);")

                # 2. compose_stacks table
                conn.execute("""
                CREATE TABLE IF NOT EXISTS compose_stacks (
                    name TEXT PRIMARY KEY,
                    compose_yaml TEXT NOT NULL,
                    status TEXT DEFAULT 'stopped',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                """)

                # 3. Add expected_status & custom_headers to custom_apps if missing
                cur = conn.execute("PRAGMA table_info(custom_apps);")
                ca_cols = [c["name"] for c in cur.fetchall()]
                if "expected_status" not in ca_cols:
                    conn.execute("ALTER TABLE custom_apps ADD COLUMN expected_status TEXT DEFAULT '200,204,301,302';")
                if "custom_headers" not in ca_cols:
                    conn.execute("ALTER TABLE custom_apps ADD COLUMN custom_headers TEXT DEFAULT '{}';")

                conn.execute("PRAGMA user_version = 2;")
                conn.commit()

            if current_ver < 3:
                # Cross-worker login lockout and single-use setup token
                conn.execute("""
                CREATE TABLE IF NOT EXISTS login_attempts (
                    key TEXT NOT NULL,
                    ts REAL NOT NULL
                );
                """)
                conn.execute("CREATE INDEX IF NOT EXISTS idx_login_attempts_key_ts ON login_attempts(key, ts);")
                conn.execute("""
                CREATE TABLE IF NOT EXISTS setup_token (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    token_hash TEXT NOT NULL,
                    token_plain TEXT NOT NULL
                );
                """)
                conn.execute("PRAGMA user_version = 3;")
                conn.commit()

            if current_ver < 4:
                # S-4: the setup token must never be stored in plaintext. Rebuild
                # the table without token_plain (portable across SQLite versions).
                cur = conn.execute("PRAGMA table_info(setup_token);")
                if any(c["name"] == "token_plain" for c in cur.fetchall()):
                    conn.execute("""
                    CREATE TABLE setup_token_v4 (
                        id INTEGER PRIMARY KEY CHECK (id = 1),
                        token_hash TEXT NOT NULL
                    );
                    """)
                    conn.execute("INSERT INTO setup_token_v4 (id, token_hash) SELECT id, token_hash FROM setup_token;")
                    conn.execute("DROP TABLE setup_token;")
                    conn.execute("ALTER TABLE setup_token_v4 RENAME TO setup_token;")
                conn.execute("PRAGMA user_version = 4;")
                conn.commit()

            if current_ver < 5:
                # Persist custom-app process ownership across Portly restarts.
                cur = conn.execute("PRAGMA table_info(custom_apps);")
                ca_cols = [c["name"] for c in cur.fetchall()]
                if "managed_pid" not in ca_cols:
                    conn.execute("ALTER TABLE custom_apps ADD COLUMN managed_pid INTEGER;")
                if "managed_pid_started" not in ca_cols:
                    conn.execute("ALTER TABLE custom_apps ADD COLUMN managed_pid_started REAL;")
                conn.execute("PRAGMA user_version = 5;")
                conn.commit()

            if current_ver < 6:
                cur = conn.execute("PRAGMA table_info(health_history);")
                hh_cols = [c["name"] for c in cur.fetchall()]
                if "status" not in hh_cols:
                    conn.execute("ALTER TABLE health_history ADD COLUMN status TEXT DEFAULT 'up';")
                    conn.execute("UPDATE health_history SET status = 'down' WHERE ok = 0 AND (status IS NULL OR status = 'up');")
                if "http_code" not in hh_cols:
                    conn.execute("ALTER TABLE health_history ADD COLUMN http_code INTEGER DEFAULT 0;")
                if "error" not in hh_cols:
                    conn.execute("ALTER TABLE health_history ADD COLUMN error TEXT DEFAULT '';")
                conn.execute("PRAGMA user_version = 6;")
                conn.commit()

            if current_ver < 7:
                cur = conn.execute("PRAGMA table_info(users);")
                u_cols = [c["name"] for c in cur.fetchall()]
                if "totp_secret" not in u_cols:
                    conn.execute("ALTER TABLE users ADD COLUMN totp_secret TEXT;")
                if "totp_enabled" not in u_cols:
                    conn.execute("ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;")
                conn.execute("PRAGMA user_version = 7;")
                conn.commit()

            if current_ver < 8:
                conn.execute("""
                CREATE TABLE IF NOT EXISTS telemetry_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts REAL NOT NULL,
                    cpu_pct REAL NOT NULL,
                    mem_pct REAL NOT NULL,
                    disk_pct REAL NOT NULL,
                    net_down_bps REAL NOT NULL,
                    net_up_bps REAL NOT NULL,
                    containers_running INTEGER NOT NULL DEFAULT 0,
                    listening_count INTEGER NOT NULL DEFAULT 0
                );
                """)
                conn.execute("CREATE INDEX IF NOT EXISTS idx_telemetry_history_ts ON telemetry_history(ts);")
                conn.execute("PRAGMA user_version = 8;")
                conn.commit()

    def set_custom_app_pid(self, app_id: str, pid, started):
        with self._get_connection() as conn:
            conn.execute(
                "UPDATE custom_apps SET managed_pid = ?, managed_pid_started = ? WHERE id = ?",
                (pid, started, app_id),
            )
            conn.commit()

    # App overrides
    def get_app(self, app_id: str) -> Optional[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM apps WHERE id = ?", (app_id,))
            row = cur.fetchone()
            if not row:
                return None
            res = dict(row)
            res["tags"] = json.loads(res.get("tags") or "[]")
            res["pinned"] = bool(res["pinned"]) if res.get("pinned") is not None else None
            res["hidden"] = bool(res["hidden"]) if res.get("hidden") is not None else None
            return res

    def get_all_app_overrides(self) -> Dict[str, Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM apps")
            res = {}
            for row in cur.fetchall():
                d = dict(row)
                d["tags"] = json.loads(d.get("tags") or "[]")
                d["pinned"] = bool(d["pinned"]) if d.get("pinned") is not None else None
                d["hidden"] = bool(d["hidden"]) if d.get("hidden") is not None else None
                res[d["id"]] = d
            return res

    def upsert_app_override(self, app_id: str, **kwargs) -> Dict[str, Any]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM apps WHERE id = ?", (app_id,))
            row = cur.fetchone()
            now = time.time()
            if row:
                d = dict(row)
                for k, v in kwargs.items():
                    if k in d or k in ("pinned", "hidden", "sort_order", "category_id", "name", "icon", "tags", "notes", "url_override"):
                        d[k] = v
                tags_str = json.dumps(d.get("tags") or []) if isinstance(d.get("tags"), list) else str(d.get("tags") or "[]")
                pinned_val = 1 if d.get("pinned") is True else (0 if d.get("pinned") is False else None)
                hidden_val = 1 if d.get("hidden") is True else (0 if d.get("hidden") is False else None)
                conn.execute("""
                    UPDATE apps SET
                        name = ?,
                        icon = ?,
                        category_id = ?,
                        tags = ?,
                        notes = ?,
                        pinned = ?,
                        hidden = ?,
                        sort_order = ?,
                        url_override = ?
                    WHERE id = ?
                """, (
                    d.get("name"),
                    d.get("icon"),
                    d.get("category_id"),
                    tags_str,
                    d.get("notes", ""),
                    pinned_val,
                    hidden_val,
                    d.get("sort_order", 0),
                    d.get("url_override"),
                    app_id
                ))
            else:
                source = kwargs.get("source", _source_from_app_id(app_id))
                tags = kwargs.get("tags", [])
                tags_str = json.dumps(tags) if isinstance(tags, list) else str(tags)
                pinned_val = 1 if kwargs.get("pinned") is True else (0 if kwargs.get("pinned") is False else None)
                hidden_val = 1 if kwargs.get("hidden") is True else (0 if kwargs.get("hidden") is False else None)
                conn.execute("""
                    INSERT INTO apps (id, source, name, icon, category_id, tags, notes, pinned, hidden, sort_order, url_override, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (
                    app_id,
                    source,
                    kwargs.get("name"),
                    kwargs.get("icon"),
                    kwargs.get("category_id"),
                    tags_str,
                    kwargs.get("notes", ""),
                    pinned_val,
                    hidden_val,
                    kwargs.get("sort_order", 0),
                    kwargs.get("url_override"),
                    now
                ))
            conn.commit()
            return self.get_app(app_id) or {}

    def reorder_apps(self, app_ids: List[str]) -> int:
        """Persist sequential sort_order preferences for app IDs in a single transaction."""
        if not app_ids:
            return 0
        now = time.time()
        updated = 0
        seen: Set[str] = set()
        with self._get_connection() as conn:
            for app_id in app_ids:
                if not isinstance(app_id, str) or not app_id or app_id in seen:
                    continue
                seen.add(app_id)
                cur = conn.execute(
                    "UPDATE apps SET sort_order = ? WHERE id = ?",
                    (updated, app_id),
                )
                if cur.rowcount == 0:
                    source = _source_from_app_id(app_id)
                    conn.execute(
                        "INSERT INTO apps (id, source, sort_order, created_at) VALUES (?, ?, ?, ?)",
                        (app_id, source, updated, now),
                    )
                updated += 1
            conn.commit()
        return updated

    def bulk_update_overrides(
        self,
        app_ids: List[str],
        action: str,
        category_id: Optional[str] = None,
        tag: Optional[str] = None,
    ) -> List[str]:
        """Apply bulk app override updates (move, tag, pin, unpin, hide, unhide) in a single transaction."""
        act = (action or "").strip().lower()
        clean_ids = [aid for aid in app_ids if isinstance(aid, str) and aid]
        if act not in ("move", "tag", "pin", "unpin", "hide", "unhide"):
            raise ValueError(f"Unsupported bulk override action: {action}")
        clean_cat = (category_id or "").strip()
        clean_tag = (tag or "").strip()
        if act == "move" and not clean_cat:
            raise ValueError("category_id is required for 'move' action.")
        if act == "tag" and not clean_tag:
            raise ValueError("tag is required for 'tag' action.")
        if not clean_ids:
            return []

        now = time.time()
        unique_ids = list(dict.fromkeys(clean_ids))
        with self._get_connection() as conn:
            if act == "tag":
                existing_tags: Dict[str, List[str]] = {}
                for i in range(0, len(unique_ids), 500):
                    chunk = unique_ids[i:i + 500]
                    placeholders = ",".join("?" for _ in chunk)
                    cur = conn.execute(
                        f"SELECT id, tags FROM apps WHERE id IN ({placeholders})",
                        chunk,
                    )
                    for row in cur.fetchall():
                        existing_tags[row["id"]] = json.loads(row["tags"] or "[]")
                rows = []
                for aid in unique_ids:
                    tags = list(existing_tags.get(aid) or [])
                    if clean_tag not in tags:
                        tags.append(clean_tag)
                        rows.append((aid, _source_from_app_id(aid), json.dumps(tags), now))
                if rows:
                    conn.executemany("""
                        INSERT INTO apps (id, source, tags, created_at)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT(id) DO UPDATE SET tags = excluded.tags
                    """, rows)
            else:
                col_map: Dict[str, Tuple[str, Any]] = {
                    "move": ("category_id", clean_cat),
                    "pin": ("pinned", 1),
                    "unpin": ("pinned", 0),
                    "hide": ("hidden", 1),
                    "unhide": ("hidden", 0),
                }
                col, val = col_map[act]
                rows = [(aid, _source_from_app_id(aid), val, now) for aid in unique_ids]
                conn.executemany(f"""
                    INSERT INTO apps (id, source, {col}, created_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET {col} = excluded.{col}
                """, rows)
            conn.commit()
        return clean_ids

    # Categories
    def get_categories(self) -> List[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM categories ORDER BY sort_order ASC, name ASC")
            return [dict(r) for r in cur.fetchall()]

    def upsert_category(self, cat_id: str, name: str, color: str, mode: str = "manual", sort_order: int = 0) -> Dict[str, Any]:
        with self._get_connection() as conn:
            conn.execute("""
                INSERT INTO categories (id, name, color, mode, sort_order)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    color = excluded.color,
                    mode = excluded.mode,
                    sort_order = excluded.sort_order
            """, (cat_id, name, color, mode, sort_order))
            conn.commit()
        return {"id": cat_id, "name": name, "color": color, "mode": mode, "sort_order": sort_order}

    def delete_category(self, cat_id: str):
        if cat_id == "uncategorized":
            raise ValueError("Cannot delete default 'uncategorized' category.")
        with self._get_connection() as conn:
            conn.execute("DELETE FROM categories WHERE id = ?", (cat_id,))
            conn.execute("DELETE FROM rules WHERE category_id = ?", (cat_id,))
            conn.execute("UPDATE apps SET category_id = 'uncategorized' WHERE category_id = ?", (cat_id,))
            conn.commit()

    # Rules
    def get_rules(self) -> List[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM rules ORDER BY priority ASC, id ASC")
            return [dict(r) for r in cur.fetchall()]

    def add_rule(self, rule_id: str, category_id: str, field: str, operator: str, value: str, priority: int = 10) -> Dict[str, Any]:
        with self._get_connection() as conn:
            conn.execute("""
                INSERT OR REPLACE INTO rules (id, category_id, field, operator, value, priority)
                VALUES (?, ?, ?, ?, ?, ?)
            """, (rule_id, category_id, field, operator, value, priority))
            conn.commit()
        return {"id": rule_id, "category_id": category_id, "field": field, "operator": operator, "value": value, "priority": priority}

    def delete_rule(self, rule_id: str):
        with self._get_connection() as conn:
            conn.execute("DELETE FROM rules WHERE id = ?", (rule_id,))
            conn.commit()

    # Custom Apps
    def get_custom_apps(self) -> List[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM custom_apps ORDER BY created_at DESC")
            res = []
            for r in cur.fetchall():
                d = dict(r)
                d["env"] = json.loads(d.pop("env_json", None) or "{}")
                d["custom_headers"] = json.loads(d.get("custom_headers") or "{}")
                d["expected_status"] = d.get("expected_status") or "200,204,301,302"
                d["start_on_boot"] = bool(d.get("start_on_boot"))
                res.append(d)
            return res

    def get_custom_app(self, app_id: str) -> Optional[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM custom_apps WHERE id = ?", (app_id,))
            r = cur.fetchone()
            if not r:
                return None
            d = dict(r)
            d["env"] = json.loads(d.pop("env_json", None) or "{}")
            d["custom_headers"] = json.loads(d.get("custom_headers") or "{}")
            d["expected_status"] = d.get("expected_status") or "200,204,301,302"
            d["start_on_boot"] = bool(d.get("start_on_boot"))
            return d

    def _resolve_masked_custom_app_secrets(
        self,
        conn: sqlite3.Connection,
        app_id: str,
        env_in: Dict[str, Any],
        headers_in: Dict[str, Any],
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """Preserve stored env/custom_headers values when incoming entries are masked as '********'."""
        if any(v == "********" for v in env_in.values()) or any(v == "********" for v in headers_in.values()):
            cur = conn.execute("SELECT env_json, custom_headers FROM custom_apps WHERE id = ?", (app_id,))
            row = cur.fetchone()
            old_env = json.loads(row["env_json"] or "{}") if row else {}
            old_hdr = json.loads(row["custom_headers"] or "{}") if row else {}
            env_in = {k: (old_env.get(k, v) if v == "********" else v) for k, v in env_in.items()}
            headers_in = {k: (old_hdr.get(k, v) if v == "********" else v) for k, v in headers_in.items()}
        return env_in, headers_in

    def upsert_custom_app(self, app_id: str, name: str, host: str, port: int, **kwargs) -> Dict[str, Any]:
        with self._get_connection() as conn:
            now = time.time()
            env_in = dict(kwargs.get("env") or {})
            headers_in = dict(kwargs.get("custom_headers") or {})
            env_in, headers_in = self._resolve_masked_custom_app_secrets(conn, app_id, env_in, headers_in)
            env_json = json.dumps(env_in)
            headers_json = json.dumps(headers_in)
            expected_status = kwargs.get("expected_status", "200,204,301,302")
            conn.execute("""
                INSERT INTO custom_apps (
                    id, name, host, port, health_path, health_interval,
                    start_cmd, stop_cmd, workdir, log_file, start_on_boot,
                    env_json, update_cmd, expected_status, custom_headers, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    host = excluded.host,
                    port = excluded.port,
                    health_path = excluded.health_path,
                    health_interval = excluded.health_interval,
                    start_cmd = excluded.start_cmd,
                    stop_cmd = excluded.stop_cmd,
                    workdir = excluded.workdir,
                    log_file = excluded.log_file,
                    start_on_boot = excluded.start_on_boot,
                    env_json = excluded.env_json,
                    update_cmd = excluded.update_cmd,
                    expected_status = excluded.expected_status,
                    custom_headers = excluded.custom_headers
            """, (
                app_id,
                name,
                host,
                port,
                kwargs.get("health_path", "/health"),
                kwargs.get("health_interval", 30),
                kwargs.get("start_cmd"),
                kwargs.get("stop_cmd"),
                kwargs.get("workdir"),
                kwargs.get("log_file"),
                1 if kwargs.get("start_on_boot") else 0,
                env_json,
                kwargs.get("update_cmd"),
                expected_status,
                headers_json,
                now
            ))
            conn.commit()
        return self.get_custom_app(app_id) or {}

    def create_custom_app(self, app_id: str, name: str, port: int, host: str = "localhost", **kwargs) -> Dict[str, Any]:
        return self.upsert_custom_app(app_id=app_id, name=name, host=host, port=port, **kwargs)

    def delete_custom_app(self, app_id: str):
        with self._get_connection() as conn:
            conn.execute("DELETE FROM custom_apps WHERE id = ?", (app_id,))
            conn.execute("DELETE FROM apps WHERE id = ? OR id = ?", (app_id, f"custom:{app_id}"))
            conn.commit()

    # Views
    def get_views(self) -> List[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM views")
            res = []
            for r in cur.fetchall():
                d = dict(r)
                d["filters"] = json.loads(d.get("filters_json") or "{}")
                d["sort"] = json.loads(d.get("sort_json") or "{}")
                d["columns"] = json.loads(d.get("columns_json") or "[]")
                res.append(d)
            return res

    def save_view(self, view_id: str, name: str, filters: Dict[str, Any], sort: Dict[str, Any], group_by: str, view_type: str, columns: List[str]) -> Dict[str, Any]:
        with self._get_connection() as conn:
            conn.execute("""
                INSERT INTO views (id, name, filters_json, sort_json, group_by, view_type, columns_json)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    filters_json = excluded.filters_json,
                    sort_json = excluded.sort_json,
                    group_by = excluded.group_by,
                    view_type = excluded.view_type,
                    columns_json = excluded.columns_json
            """, (
                view_id,
                name,
                json.dumps(filters),
                json.dumps(sort),
                group_by,
                view_type,
                json.dumps(columns)
            ))
            conn.commit()
        return {"id": view_id, "name": name, "filters": filters, "sort": sort, "group_by": group_by, "view_type": view_type, "columns": columns}

    def delete_view(self, view_id: str):
        with self._get_connection() as conn:
            conn.execute("DELETE FROM views WHERE id = ?", (view_id,))
            conn.commit()

    # Events
    def _prune_events_on_conn(
        self,
        conn: sqlite3.Connection,
        max_events: int = 1000,
        max_audit_events: int = 5000,
    ) -> None:
        # Prune discovery noise and audit trails separately so busy-host
        # port churn cannot evict human audit records.
        conn.execute("""
            DELETE FROM events WHERE type IN ('port_opened','port_closed','container_state','port_conflict')
            AND id NOT IN (
                SELECT id FROM events WHERE type IN ('port_opened','port_closed','container_state','port_conflict')
                ORDER BY id DESC LIMIT ?
            )
        """, (max_events,))
        conn.execute("""
            DELETE FROM events WHERE type NOT IN ('port_opened','port_closed','container_state','port_conflict')
            AND id NOT IN (
                SELECT id FROM events WHERE type NOT IN ('port_opened','port_closed','container_state','port_conflict')
                ORDER BY id DESC LIMIT ?
            )
        """, (max_audit_events,))

    def prune_events(self, max_events: int = 1000, max_audit_events: int = 5000) -> None:
        """Prune old discovery noise and audit events outside the hot insert path."""
        with self._get_connection() as conn:
            self._prune_events_on_conn(conn, max_events=max_events, max_audit_events=max_audit_events)
            conn.commit()

    def log_event(self, event_type: str, message: str, app_id: Optional[str] = None, actor: str = "system", max_events: int = 1000) -> Dict[str, Any]:
        now = time.time()
        with self._event_prune_lock:
            self._event_insert_count += 1
            should_prune = (self._event_insert_count % 50) == 0
        with self._get_connection() as conn:
            cur = conn.execute("""
                INSERT INTO events (ts, type, app_id, message, actor)
                VALUES (?, ?, ?, ?, ?)
            """, (now, event_type, app_id, message, actor))
            if should_prune:
                self._prune_events_on_conn(conn, max_events=max_events)
            conn.commit()
            return {"id": cur.lastrowid, "ts": now, "type": event_type, "app_id": app_id, "message": message, "actor": actor}

    def get_events(self, limit: int = 100, event_type: Optional[str] = None) -> List[Dict[str, Any]]:
        with self._get_connection() as conn:
            if event_type:
                cur = conn.execute("SELECT * FROM events WHERE type = ? ORDER BY ts DESC LIMIT ?", (event_type, limit))
            else:
                cur = conn.execute("SELECT * FROM events ORDER BY ts DESC LIMIT ?", (limit,))
            return [dict(r) for r in cur.fetchall()]

    def get_audit_logs(self, limit: int = 100, event_type: Optional[str] = None) -> List[Dict[str, Any]]:
        return self.get_events(limit=limit, event_type=event_type)

    def log_audit_event(self, user: str, action: str, target: str, details: Any = None, success: bool = True):
        desc = f"{action} on {target}"
        if details:
            desc += f" ({details})"
        return self.log_event(action, desc, actor=user)

    def save_app_override(self, app_id: str, **kwargs):
        return self.upsert_app_override(app_id, **kwargs)

    # Health history
    @staticmethod
    def _normalize_health_entry(
        app_id: str,
        ok: bool,
        latency_ms: float,
        status: Optional[str] = None,
        http_code: int = 0,
        error: str = "",
    ) -> Tuple[str, int, float, str, int, str]:
        ok_bool = bool(ok)
        norm_status = str(status).strip().lower() if status else ("up" if ok_bool else "down")
        if norm_status not in ("up", "degraded", "down"):
            norm_status = "up" if ok_bool else "down"
        try:
            norm_code = int(http_code or 0)
        except (TypeError, ValueError):
            norm_code = 0
        norm_error = str(error or "")
        return (app_id, 1 if ok_bool else 0, float(latency_ms or 0.0), norm_status, norm_code, norm_error)

    @staticmethod
    def _row_to_health_dict(row: sqlite3.Row) -> Dict[str, Any]:
        ok = bool(row["ok"])
        status = row["status"] or ("up" if ok else "down")
        return {
            "ts": row["ts"],
            "ok": ok,
            "latency_ms": row["latency_ms"],
            "status": status,
            "http_code": row["http_code"] if row["http_code"] is not None else 0,
            "error": row["error"] or "",
        }

    def record_health(
        self,
        app_id: str,
        ok: bool,
        latency_ms: float,
        max_history: int = 200,
        status: Optional[str] = None,
        http_code: int = 0,
        error: str = "",
    ):
        self.record_health_batch(
            [{
                "app_id": app_id,
                "ok": ok,
                "latency_ms": latency_ms,
                "status": status,
                "http_code": http_code,
                "error": error,
            }],
            max_history=max_history,
        )

    def record_health_batch(self, entries: List[Dict[str, Any]], max_history: int = 200):
        """Record multiple health snapshots and prune bounded history in one SQLite transaction."""
        if not entries:
            return
        now = time.time()
        rows_to_insert = []
        app_limits: Dict[str, int] = {}
        for entry in entries:
            app_id = entry["app_id"]
            ok = entry.get("ok")
            if ok is None:
                ok = entry.get("status") == "up"
            norm_app_id, ok_int, lat, norm_status, norm_code, norm_error = self._normalize_health_entry(
                app_id=app_id,
                ok=bool(ok),
                latency_ms=entry.get("latency_ms", 0.0),
                status=entry.get("status"),
                http_code=entry["http_code"] if "http_code" in entry else entry.get("code", 0),
                error=entry.get("error") or entry.get("message") or "",
            )
            ts = float(entry.get("ts") or now)
            rows_to_insert.append((norm_app_id, ts, ok_int, lat, norm_status, norm_code, norm_error))
            limit = int(entry.get("max_history", max_history))
            app_limits[norm_app_id] = min(app_limits[norm_app_id], limit) if norm_app_id in app_limits else limit

        with self._get_connection() as conn:
            conn.executemany("""
                INSERT INTO health_history (app_id, ts, ok, latency_ms, status, http_code, error)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, rows_to_insert)
            for aid, limit in app_limits.items():
                conn.execute("""
                    DELETE FROM health_history WHERE app_id = ? AND id NOT IN (
                        SELECT id FROM health_history WHERE app_id = ? ORDER BY id DESC LIMIT ?
                    )
                """, (aid, aid, limit))
            conn.commit()

    def get_health_history(self, app_id: str, limit: int = 30) -> List[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("""
                SELECT ts, ok, latency_ms, status, http_code, error FROM health_history
                WHERE app_id = ? ORDER BY ts DESC, id DESC LIMIT ?
            """, (app_id, limit))
            rows = [self._row_to_health_dict(r) for r in cur.fetchall()]
            rows.reverse()
            return rows

    def get_latest_health(self, app_id: str) -> Optional[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("""
                SELECT ts, ok, latency_ms, status, http_code, error FROM health_history
                WHERE app_id = ? ORDER BY ts DESC, id DESC LIMIT 1
            """, (app_id,))
            row = cur.fetchone()
            if not row:
                return None
            return self._row_to_health_dict(row)

    def get_all_latest_health(self) -> Dict[str, Dict[str, Any]]:
        """Batch-fetch latest health snapshot for every app in a single query."""
        with self._get_connection() as conn:
            cur = conn.execute("""
                SELECT h.app_id, h.ts, h.ok, h.latency_ms, h.status, h.http_code, h.error
                FROM health_history h
                INNER JOIN (
                    SELECT app_id, MAX(id) AS max_id
                    FROM health_history
                    GROUP BY app_id
                ) latest ON h.id = latest.max_id
            """)
            return {
                row["app_id"]: self._row_to_health_dict(row)
                for row in cur.fetchall()
            }

    # Port snapshots for rollback
    def save_port_snapshot(self, app_id: str, original_port: int, new_port: int, config: Dict[str, Any]):
        with self._get_connection() as conn:
            conn.execute("""
                INSERT OR REPLACE INTO port_snapshots (app_id, original_port, new_port, config_json, created_at)
                VALUES (?, ?, ?, ?, ?)
            """, (app_id, original_port, new_port, json.dumps(config), time.time()))
            conn.commit()

    def get_port_snapshot(self, app_id: str) -> Optional[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM port_snapshots WHERE app_id = ?", (app_id,))
            r = cur.fetchone()
            if not r:
                return None
            d = dict(r)
            d["config"] = json.loads(d.get("config_json") or "{}")
            return d

    def clear_port_snapshot(self, app_id: str):
        with self._get_connection() as conn:
            conn.execute("DELETE FROM port_snapshots WHERE app_id = ?", (app_id,))
            conn.commit()

    # Settings
    def get_settings(self) -> Dict[str, str]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT key, value FROM settings")
            return {r["key"]: r["value"] for r in cur.fetchall()}

    def get_setting(self, key: str, default: str = "") -> str:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT value FROM settings WHERE key = ?", (key,))
            r = cur.fetchone()
            return r["value"] if r else default

    def set_setting(self, key: str, value: str):
        with self._get_connection() as conn:
            conn.execute("""
                INSERT INTO settings (key, value) VALUES (?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """, (key, value))
            conn.commit()

    # Users
    def get_user(self, username: str) -> Optional[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM users WHERE username = ?", (username,))
            r = cur.fetchone()
            return dict(r) if r else None

    def get_user_by_id(self, user_id: str) -> Optional[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,))
            r = cur.fetchone()
            return dict(r) if r else None

    def get_user_count(self) -> int:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT COUNT(*) as cnt FROM users")
            return cur.fetchone()["cnt"]

    def list_users(self) -> List[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute(
                "SELECT id, username, role, created_at, COALESCE(totp_enabled, 0) AS totp_enabled FROM users ORDER BY created_at ASC"
            )
            return [dict(r) for r in cur.fetchall()]

    def create_user(self, user_id: str, username: str, password_hash: str, role: str = "admin") -> Dict[str, Any]:
        with self._get_connection() as conn:
            now = time.time()
            conn.execute("""
                INSERT INTO users (id, username, password_hash, role, created_at)
                VALUES (?, ?, ?, ?, ?)
            """, (user_id, username, password_hash, role, now))
            conn.commit()
            return {"id": user_id, "username": username, "role": role, "created_at": now}

    def delete_user(self, user_id: str):
        with self._get_connection() as conn:
            conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            conn.commit()

    def update_user_password(self, user_id: str, new_password_hash: str):
        with self._get_connection() as conn:
            conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (new_password_hash, user_id))
            conn.commit()

    def update_user_role(self, user_id: str, role: str):
        with self._get_connection() as conn:
            conn.execute("UPDATE users SET role = ? WHERE id = ?", (role, user_id))
            conn.commit()

    def set_user_totp(self, user_id: str, secret: Optional[str], enabled: bool):
        with self._get_connection() as conn:
            conn.execute(
                "UPDATE users SET totp_secret = ?, totp_enabled = ? WHERE id = ?",
                (secret, 1 if enabled else 0, user_id),
            )
            conn.commit()

    # Sessions
    def save_session(self, token: str, user_id: str, username: str, role: str, expires_at: float):
        now = time.time()
        token_hash = _hash_token(token)
        with self._get_connection() as conn:
            conn.execute("""
                INSERT OR REPLACE INTO sessions (token, user_id, username, role, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?, ?)
            """, (token_hash, user_id, username, role, now, expires_at))
            conn.commit()

    def get_session(self, token: str) -> Optional[Dict[str, Any]]:
        token_hash = _hash_token(token)
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM sessions WHERE token = ? OR token = ?", (token_hash, token))
            row = cur.fetchone()
            if not row:
                return None
            d = dict(row)
            d.pop("token", None)  # stored hash is credential-equivalent; never expose
            return d

    def delete_session(self, token: str):
        token_hash = _hash_token(token)
        with self._get_connection() as conn:
            conn.execute("DELETE FROM sessions WHERE token = ? OR token = ?", (token_hash, token))
            conn.commit()

    def delete_user_sessions(self, user_id: str):
        with self._get_connection() as conn:
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            conn.commit()

    def prune_expired_sessions(self):
        now = time.time()
        with self._get_connection() as conn:
            conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
            conn.commit()

    # Long-term telemetry history
    def record_telemetry_sample(self, sample: Dict[str, Any], retention_days: int = 30) -> None:
        ts = float(sample.get("ts") or time.time())
        cutoff = ts - max(1, int(retention_days)) * 86400
        with self._get_connection() as conn:
            conn.execute(
                """
                INSERT INTO telemetry_history
                    (ts, cpu_pct, mem_pct, disk_pct, net_down_bps, net_up_bps, containers_running, listening_count)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ts,
                    float(sample.get("cpu_pct", 0.0)),
                    float(sample.get("mem_pct", 0.0)),
                    float(sample.get("disk_pct", 0.0)),
                    float(sample.get("net_down_bps", 0.0)),
                    float(sample.get("net_up_bps", 0.0)),
                    int(sample.get("containers_running", 0)),
                    int(sample.get("listening_count", 0)),
                ),
            )
            conn.execute("DELETE FROM telemetry_history WHERE ts < ?", (cutoff,))
            conn.commit()

    def get_latest_telemetry_ts(self) -> float:
        with self._get_connection() as conn:
            row = conn.execute("SELECT MAX(ts) AS max_ts FROM telemetry_history").fetchone()
            return float(row["max_ts"]) if row and row["max_ts"] is not None else 0.0

    def get_telemetry_history(self, hours: int = 24, limit: int = 720) -> List[Dict[str, Any]]:
        cutoff = time.time() - max(1, int(hours)) * 3600
        with self._get_connection() as conn:
            rows = conn.execute(
                """
                SELECT ts, cpu_pct, mem_pct, disk_pct, net_down_bps, net_up_bps,
                       containers_running, listening_count
                FROM telemetry_history
                WHERE ts >= ?
                ORDER BY ts ASC
                LIMIT ?
                """,
                (cutoff, max(1, int(limit))),
            ).fetchall()
            return [dict(r) for r in rows]

    # Login lockout (DB-backed so all workers share the counter)
    def get_login_attempts(self, key: str, since: float) -> List[float]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT ts FROM login_attempts WHERE key = ? AND ts >= ?", (key, since))
            return [r["ts"] for r in cur.fetchall()]

    def add_login_attempt(self, key: str, ts: float):
        with self._get_connection() as conn:
            conn.execute("INSERT INTO login_attempts (key, ts) VALUES (?, ?)", (key, ts))
            conn.execute("DELETE FROM login_attempts WHERE ts < ?", (ts - 86400,))
            conn.commit()

    def clear_login_attempts(self, key: str):
        with self._get_connection() as conn:
            conn.execute("DELETE FROM login_attempts WHERE key = ?", (key,))
            conn.commit()

    def clear_all_login_attempts(self):
        with self._get_connection() as conn:
            conn.execute("DELETE FROM login_attempts")
            conn.commit()

    # Single-use setup token (hash only — plaintext is printed once and never stored)
    def get_setup_token_record(self) -> Optional[Dict[str, str]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT token_hash FROM setup_token WHERE id = 1")
            row = cur.fetchone()
            return dict(row) if row else None

    def save_setup_token(self, token_hash: str):
        with self._get_connection() as conn:
            conn.execute(
                "INSERT INTO setup_token (id, token_hash) VALUES (1, ?) "
                "ON CONFLICT(id) DO UPDATE SET token_hash = excluded.token_hash",
                (token_hash,),
            )
            conn.commit()

    def delete_setup_token(self):
        with self._get_connection() as conn:
            conn.execute("DELETE FROM setup_token WHERE id = 1")
            conn.commit()

    # Port Reservations
    def get_port_reservations(self) -> List[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM port_reservations ORDER BY port ASC")
            return [dict(r) for r in cur.fetchall()]

    def get_port_reservation(self, res_id: str) -> Optional[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM port_reservations WHERE id = ?", (res_id,))
            r = cur.fetchone()
            return dict(r) if r else None

    def create_port_reservation(self, data: Dict[str, Any]) -> Dict[str, Any]:
        res_id = data.get("id") or f"res_{int(time.time()*1000)}"
        port = int(data.get("port", 0))
        proto = data.get("proto", "tcp").lower()
        name = data.get("name", f"Reserved {port}")
        service = data.get("service", "")
        description = data.get("description", "")
        created_by = data.get("created_by", "admin")
        now = time.time()
        with self._get_connection() as conn:
            conn.execute("""
                INSERT OR REPLACE INTO port_reservations (id, port, proto, name, service, description, created_by, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """, (res_id, port, proto, name, service, description, created_by, now))
            conn.commit()
        return self.get_port_reservation(res_id) or {}

    def delete_port_reservation(self, res_id: str) -> bool:
        with self._get_connection() as conn:
            cur = conn.execute("DELETE FROM port_reservations WHERE id = ?", (res_id,))
            conn.commit()
            return cur.rowcount > 0

    # Compose Stacks
    def get_compose_stacks(self) -> List[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM compose_stacks ORDER BY name ASC")
            return [dict(r) for r in cur.fetchall()]

    def get_compose_stack(self, name: str) -> Optional[Dict[str, Any]]:
        with self._get_connection() as conn:
            cur = conn.execute("SELECT * FROM compose_stacks WHERE name = ?", (name,))
            r = cur.fetchone()
            return dict(r) if r else None

    def save_compose_stack(self, name: str, compose_yaml: str, status: str = "stopped") -> Dict[str, Any]:
        now = time.time()
        with self._get_connection() as conn:
            conn.execute("""
                INSERT INTO compose_stacks (name, compose_yaml, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(name) DO UPDATE SET
                    compose_yaml = excluded.compose_yaml,
                    status = excluded.status,
                    updated_at = excluded.updated_at
            """, (name, compose_yaml, status, now, now))
            conn.commit()
        return self.get_compose_stack(name) or {}

    def delete_compose_stack(self, name: str) -> bool:
        with self._get_connection() as conn:
            cur = conn.execute("DELETE FROM compose_stacks WHERE name = ?", (name,))
            conn.commit()
            return cur.rowcount > 0

    def apply_import(self, data: Dict[str, Any]):
        """Apply a fully-validated backup in a single transaction (all-or-nothing)."""
        with self._get_connection() as conn:
            now = time.time()
            for c in data.get("categories", []):
                conn.execute("""
                    INSERT INTO categories (id, name, color, mode, sort_order) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color,
                        mode = excluded.mode, sort_order = excluded.sort_order
                """, (c["id"], c["name"], c["color"], c.get("mode", "manual"), c.get("sort_order", 0)))
            for r in data.get("rules", []):
                conn.execute("""
                    INSERT INTO rules (id, category_id, field, operator, value, priority)
                    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
                        category_id = excluded.category_id, field = excluded.field,
                        operator = excluded.operator, value = excluded.value, priority = excluded.priority
                """, (r["id"], r["category_id"], r["field"], r["operator"], r["value"], r.get("priority", 10)))
            for ca in data.get("custom_apps", []):
                env_in = ca.get("env") or {}
                headers_in = ca.get("custom_headers") or {}
                # Masked backups ("********") keep the existing secret on restore.
                env_in, headers_in = self._resolve_masked_custom_app_secrets(conn, ca["id"], env_in, headers_in)
                env_json = json.dumps(env_in)
                headers_json = json.dumps(headers_in)
                log_file = ca.get("log_file")
                if log_file:
                    from portly.backend.actions import process_actions
                    if not process_actions._is_safe_log_path(log_file, workdir=ca.get("workdir")):
                        log_file = None
                conn.execute("""
                    INSERT INTO custom_apps (
                        id, name, host, port, health_path, health_interval, start_cmd, stop_cmd,
                        workdir, log_file, start_on_boot, env_json, update_cmd, expected_status,
                        custom_headers, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name, host = excluded.host, port = excluded.port,
                        health_path = excluded.health_path, health_interval = excluded.health_interval,
                        start_cmd = excluded.start_cmd, stop_cmd = excluded.stop_cmd,
                        workdir = excluded.workdir, log_file = excluded.log_file,
                        start_on_boot = excluded.start_on_boot, env_json = excluded.env_json,
                        update_cmd = excluded.update_cmd, expected_status = excluded.expected_status,
                        custom_headers = excluded.custom_headers
                """, (
                    ca["id"], ca["name"], ca.get("host", "localhost"), int(ca["port"]),
                    ca.get("health_path", "/health"), ca.get("health_interval", 30),
                    ca.get("start_cmd"), ca.get("stop_cmd"), ca.get("workdir"), log_file,
                    1 if ca.get("start_on_boot") else 0, env_json, ca.get("update_cmd"),
                    ca.get("expected_status", "200,204,301,302"), headers_json, now,
                ))
            for v in data.get("views", []):
                conn.execute("""
                    INSERT INTO views (id, name, filters_json, sort_json, group_by, view_type, columns_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name, filters_json = excluded.filters_json,
                        sort_json = excluded.sort_json, group_by = excluded.group_by,
                        view_type = excluded.view_type, columns_json = excluded.columns_json
                """, (v["id"], v["name"], json.dumps(v.get("filters") or {}),
                      json.dumps(v.get("sort") or {}), v.get("group_by", "none"),
                      v.get("view_type", "table"), json.dumps(v.get("columns") or [])))
            for app_id, ov in data.get("app_overrides", {}).items():
                cur = conn.execute("SELECT source FROM apps WHERE id = ?", (app_id,))
                row = cur.fetchone()
                if row:
                    cur = conn.execute("SELECT * FROM apps WHERE id = ?", (app_id,))
                    d = dict(cur.fetchone())
                    d.update(ov)
                    tags_str = json.dumps(d.get("tags") or []) if isinstance(d.get("tags"), list) else str(d.get("tags") or "[]")
                    conn.execute("""
                        UPDATE apps SET name = ?, icon = ?, category_id = ?, tags = ?, notes = ?,
                            pinned = ?, hidden = ?, sort_order = ?, url_override = ? WHERE id = ?
                    """, (d.get("name"), d.get("icon"), d.get("category_id"), tags_str,
                          d.get("notes", ""),
                          1 if d.get("pinned") is True else (0 if d.get("pinned") is False else None),
                          1 if d.get("hidden") is True else (0 if d.get("hidden") is False else None),
                          d.get("sort_order", 0), d.get("url_override"), app_id))
                else:
                    source = ov.get("source", "host" if app_id.startswith("host:") else ("docker" if app_id.startswith("docker:") else "custom"))
                    tags = ov.get("tags", [])
                    tags_str = json.dumps(tags) if isinstance(tags, list) else str(tags)
                    conn.execute("""
                        INSERT INTO apps (id, source, name, icon, category_id, tags, notes, pinned,
                            hidden, sort_order, url_override, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, (app_id, source, ov.get("name"), ov.get("icon"), ov.get("category_id"),
                          tags_str, ov.get("notes", ""),
                          1 if ov.get("pinned") is True else (0 if ov.get("pinned") is False else None),
                          1 if ov.get("hidden") is True else (0 if ov.get("hidden") is False else None),
                          ov.get("sort_order", 0), ov.get("url_override"), now))
            for pr in data.get("port_reservations", []):
                conn.execute("""
                    INSERT INTO port_reservations (id, port, proto, name, service, description, created_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET port = excluded.port, proto = excluded.proto,
                        name = excluded.name, service = excluded.service, description = excluded.description
                """, (pr["id"], int(pr["port"]), pr.get("proto", "tcp"), pr["name"],
                      pr.get("service", ""), pr.get("description", ""), pr.get("created_by", "admin"),
                      pr.get("created_at", now)))
            for cs in data.get("compose_stacks", []):
                conn.execute("""
                    INSERT INTO compose_stacks (name, compose_yaml, status, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(name) DO UPDATE SET compose_yaml = excluded.compose_yaml,
                        status = excluded.status, updated_at = excluded.updated_at
                """, (cs["name"], cs["compose_yaml"], cs.get("status", "stopped"), cs.get("created_at", now), now))
            for k, val in data.get("settings", {}).items():
                if k == "webhook_url" and isinstance(val, str) and "********" in val:
                    continue  # masked export value: keep the configured URL
                conn.execute("""
                    INSERT INTO settings (key, value) VALUES (?, ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value
                """, (k, val))
