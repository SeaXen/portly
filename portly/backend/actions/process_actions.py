"""Process lifecycle actions, subprocess management, and log tailing for custom and local apps."""

import collections
import logging
import os
import platform
import shlex
import subprocess
import tempfile
import threading
import time
from typing import Any, Dict, List, Optional

import psutil

from portly.backend.store import Store, DEFAULT_DATA_DIR

logger = logging.getLogger("portly.process_actions")

# In-memory registry of running processes started by Portly
_running_processes: Dict[str, subprocess.Popen] = {}
# Log buffer: app_id -> deque of lines
_log_buffers: Dict[str, collections.deque] = {}
_lock = threading.Lock()


CRITICAL_PROCESS_NAMES = {
    # Windows core & system processes
    "system", "system idle process", "smss.exe", "csrss.exe", "wininit.exe",
    "services.exe", "lsass.exe", "lsm.exe", "winlogon.exe", "svchost.exe",
    "fontdrvhost.exe", "dwm.exe", "registry", "memory compression",
    # Linux / Unix core & init processes
    "init", "systemd", "systemd-journald", "systemd-udevd", "systemd-logind",
    "kthreadd", "kworker", "launchd",
    # Infrastructure and critical daemons
    "sshd", "dockerd", "containerd", "docker-proxy", "docker", "portly"
}


def _get_allowed_log_roots(workdir: Optional[str] = None) -> List[str]:
    """Builds an allowlist of directories where log files are permitted."""
    roots = []
    # 1. Custom configured log roots from environment
    env_dirs = os.environ.get("PORTLY_LOG_DIRS", "")
    for p in env_dirs.split(","):
        p = p.strip()
        if p and os.path.isdir(p):
            roots.append(os.path.realpath(p))

    # 2. Portly data directory and logs subdir
    data_dir = os.environ.get("PORTLY_DATA_DIR", "")
    if not data_dir:
        data_dir = DEFAULT_DATA_DIR
    if os.path.isdir(data_dir):
        roots.append(os.path.realpath(data_dir))
        logs_dir = os.path.join(data_dir, "logs")
        if os.path.isdir(logs_dir):
            roots.append(os.path.realpath(logs_dir))

    # 3. Workdir of the app if valid and not a sensitive OS root
    if workdir and os.path.isdir(workdir):
        real_workdir = os.path.realpath(workdir)
        blocked_workdirs = ("/etc", "/root", "/bin", "/sbin", "/boot", "/proc", "/sys", "/dev", "/lib", "/lib64")
        norm_wd = real_workdir.lower().replace("\\", "/")
        if not any(norm_wd == b or norm_wd.startswith(b + "/") for b in blocked_workdirs):
            roots.append(real_workdir)

    # 4. Standard OS log directories
    if platform.system() != "Windows":
        if os.path.isdir("/var/log"):
            roots.append(os.path.realpath("/var/log"))
    else:
        system_drive = os.environ.get("SystemDrive", "C:")
        sys_logs = os.path.join(system_drive, "\\Logs")
        if os.path.isdir(sys_logs):
            roots.append(os.path.realpath(sys_logs))

    # 5. System temp directory (used for temporary logs and test suites)
    try:
        tmp_dir = tempfile.gettempdir()
        if os.path.isdir(tmp_dir):
            roots.append(os.path.realpath(tmp_dir))
    except Exception:
        pass

    return roots


def _resolve_log_path(path: str, workdir: Optional[str] = None) -> str:
    """Resolve relative log paths against workdir while leaving absolute/Windows-drive paths intact."""
    clean = path.replace("\\", os.sep)
    has_drive = len(clean) >= 2 and clean[1] == ":" and clean[0].isalpha()
    if workdir and not os.path.isabs(clean) and not has_drive and not clean.startswith(("/", "\\")):
        return os.path.join(workdir, clean)
    return clean


def _is_safe_log_path(path: str, workdir: Optional[str] = None) -> bool:
    """
    Validates log path using an allowlist of permitted directories,
    resolving symlinks and blocking sensitive files.
    """
    if not path or not isinstance(path, str):
        return False
    if "\0" in path:
        return False

    try:
        candidate = _resolve_log_path(path, workdir=workdir)
        norm_path = os.path.abspath(os.path.realpath(candidate))
        lower = norm_path.lower().replace("\\", "/")

        # Block credential & secret file patterns anywhere
        blocked_names = (
            ".bash_history", ".zsh_history", ".history", "shadow", "passwd",
            "id_rsa", "id_ed25519", "credentials", ".docker/config.json",
            "sam", "system32/config", "auth.log", "secure", "wtmp", "btmp",
            "lastlog", "audit.log", "tallylog", "faillog", ".bashrc", ".profile", ".zshrc",
            ".netrc", ".npmrc", ".git-credentials", ".pypirc", "kubeconfig", ".pgpass", ".my.cnf"
        )
        base_name = os.path.basename(lower)
        for b in blocked_names:
            if (
                lower.endswith(b)
                or f"/{b}" in lower
                or base_name == b
                or base_name.startswith(f"{b}.")
                or base_name.startswith(f"{b}-")
            ):
                return False

        # Block database and sensitive extensions
        blocked_extensions = (
            ".db", ".sqlite", ".sqlite3", ".db-wal", ".db-shm", ".sqlite-wal", ".sqlite-shm",
            ".key", ".pem", ".env", ".crt", ".pfx", ".p12", ".cer", ".token", ".secret"
        )
        for ext in blocked_extensions:
            if lower.endswith(ext):
                return False

        # Verify path falls under at least one allowed root directory
        allowed_roots = _get_allowed_log_roots(workdir)
        for root in allowed_roots:
            try:
                common = os.path.commonpath([norm_path, root])
                if common == root:
                    return True
            except ValueError:
                continue

        # If path is inside current working directory or relative to app dir
        cwd = os.path.realpath(os.getcwd())
        try:
            if os.path.commonpath([norm_path, cwd]) == cwd:
                return True
        except ValueError:
            pass

        return False
    except Exception:
        return False


def _check_safe_mode(store: Store):
    safe_mode = store.get_setting("safe_mode", "true").lower() == "true"
    if safe_mode:
        raise PermissionError("Safe mode is active. Mutating actions (start, stop, restart, kill) are locked.")


def _pid_alive(pid: int, started: Optional[float]) -> bool:
    """True if pid is a live process and (when known) the same one we started —
    guards against PID reuse after a restart."""
    try:
        p = psutil.Process(pid)
        if started and abs(p.create_time() - started) > 1.0:
            return False
        return p.is_running() and p.status() != psutil.STATUS_ZOMBIE
    except Exception:
        return False


def _reap_exited_locked() -> List[str]:
    """Poll and remove exited child Popen handles from _running_processes. Caller must hold _lock."""
    reaped: List[str] = []
    for aid, proc in list(_running_processes.items()):
        try:
            if proc.poll() is not None:
                _running_processes.pop(aid, None)
                stdout = getattr(proc, "stdout", None)
                if stdout:
                    try:
                        stdout.close()
                    except Exception:
                        pass
                reaped.append(aid)
        except Exception:
            pass
    return reaped


def reap_exited_processes() -> List[str]:
    """Reap all exited child Popen handles from _running_processes."""
    with _lock:
        return _reap_exited_locked()


def _read_output_stream(
    app_id: str,
    proc: subprocess.Popen,
    log_file: Optional[str] = None,
    workdir: Optional[str] = None,
):
    log_fp = None
    if log_file and _is_safe_log_path(log_file, workdir=workdir):
        try:
            resolved_log = _resolve_log_path(log_file, workdir=workdir)
            os.makedirs(os.path.dirname(os.path.abspath(resolved_log)), exist_ok=True)
            log_fp = open(resolved_log, "a", encoding="utf-8", errors="replace")
        except Exception as e:
            logger.warning(f"Failed to open log file {log_file}: {e}")

    with _lock:
        if app_id not in _log_buffers:
            _log_buffers[app_id] = collections.deque(maxlen=2000)

    try:
        for line in iter(proc.stdout.readline, ""):
            if not line:
                break
            line_str = line.rstrip("\r\n")
            with _lock:
                _log_buffers[app_id].append(line_str)
            if log_fp:
                log_fp.write(line_str + "\n")
                log_fp.flush()
    except Exception:
        pass
    finally:
        if log_fp:
            try:
                log_fp.close()
            except Exception:
                pass
        stdout = getattr(proc, "stdout", None)
        if stdout:
            try:
                stdout.close()
            except Exception:
                pass
        wait_fn = getattr(proc, "wait", None)
        try:
            if proc.poll() is None and callable(wait_fn):
                wait_fn(timeout=0.5)
        except Exception:
            pass
        try:
            if proc.poll() is not None:
                with _lock:
                    if _running_processes.get(app_id) is proc:
                        _running_processes.pop(app_id, None)
        except Exception:
            pass


def run_custom_update(app_id: str, store: Store, actor: str = "system") -> Dict[str, Any]:
    """Run the admin-configured update command for a custom app (no shell interpolation)."""
    _check_safe_mode(store)
    clean_id = app_id.replace("custom:", "")
    ca = store.get_custom_app(clean_id)
    if not ca:
        raise ValueError(f"Custom app '{clean_id}' not found")
    cmd = (ca.get("update_cmd") or "").replace("{port}", str(ca.get("port", 3000))).strip()
    if not cmd:
        raise ValueError("No update command is configured for this app")
    workdir = ca.get("workdir")
    if not workdir or not os.path.isdir(workdir):
        workdir = None
    try:
        parts = shlex.split(cmd)
        proc = subprocess.run(parts, cwd=workdir, capture_output=True, text=True, timeout=180)
    except Exception as e:
        raise ValueError(f"Update command failed: {e}")
    result = {
        "status": "ok" if proc.returncode == 0 else "failed",
        "returncode": proc.returncode,
        "stdout": proc.stdout[-8000:],
        "stderr": proc.stderr[-8000:],
    }
    log_app_id = app_id if app_id.startswith("custom:") else f"custom:{app_id}"
    store.log_event("app.update", f"Custom update for {app_id}: {result['status']} | command: {cmd}", app_id=log_app_id, actor=actor)
    return result


def start_custom_app(app_id: str, store: Store, actor: str = "system", internal: bool = False) -> Dict[str, Any]:
    # Boot/save-time starts are configured by an admin, so they bypass the interactive safe-mode gate.
    if not internal:
        _check_safe_mode(store)
    clean_id = app_id.replace("custom:", "")
    custom_app = store.get_custom_app(clean_id)
    if not custom_app:
        raise ValueError(f"Custom app '{clean_id}' not found.")

    start_cmd = custom_app.get("start_cmd")
    if not start_cmd:
        raise ValueError("No start command configured for this app.")

    # Substitute {port} placeholder if present
    port = custom_app.get("port", 3000)
    cmd = start_cmd.replace("{port}", str(port))

    # Environment variables
    env = os.environ.copy()
    env["PORT"] = str(port)
    for k, v in custom_app.get("env", {}).items():
        env[str(k)] = str(v)

    workdir = custom_app.get("workdir") or None
    if workdir and not os.path.isdir(workdir):
        workdir = None

    with _lock:
        _reap_exited_locked()
        # Check if already running
        existing = _running_processes.get(app_id)
        if existing and existing.poll() is None:
            return {"status": "already_running", "pid": existing.pid}
        # A previous Portly instance (or the CLI) may own a live process.
        persisted_pid = custom_app.get("managed_pid")
        if persisted_pid and _pid_alive(persisted_pid, custom_app.get("managed_pid_started")):
            return {"status": "already_running", "pid": persisted_pid}

        # Clear existing in-memory log buffer on fresh start
        if app_id in _log_buffers:
            _log_buffers[app_id].clear()

        # Start process with detached session / process group
        creationflags = 0
        start_new_session = False
        if platform.system() == "Windows":
            creationflags = subprocess.CREATE_NEW_PROCESS_GROUP
        else:
            start_new_session = True

        try:
            proc = subprocess.Popen(
                cmd,
                shell=True,
                cwd=workdir,
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
                creationflags=creationflags,
                start_new_session=start_new_session,
            )
            _running_processes[app_id] = proc
        except Exception as e:
            raise RuntimeError(f"Failed to start process: {e}")

    # Persist ownership so stop/restart work after a Portly restart or via CLI.
    try:
        started_at = psutil.Process(proc.pid).create_time()
    except Exception:
        started_at = None
    store.set_custom_app_pid(clean_id, proc.pid, started_at)

    # Launch log reader thread
    t = threading.Thread(
        target=_read_output_stream,
        args=(app_id, proc, custom_app.get("log_file"), workdir),
        daemon=True,
        name=f"log-reader-{clean_id}"
    )
    t.start()

    store.log_event("custom_app_start", f"Started app '{custom_app['name']}' (PID {proc.pid}) | command: {cmd}", app_id=app_id, actor=actor)
    return {"status": "started", "pid": proc.pid, "name": custom_app["name"]}


def stop_custom_app(app_id: str, store: Store, actor: str = "system") -> Dict[str, Any]:
    _check_safe_mode(store)
    clean_id = app_id.replace("custom:", "")
    custom_app = store.get_custom_app(clean_id)
    name = custom_app["name"] if custom_app else clean_id
    workdir = custom_app.get("workdir") if custom_app else None

    stop_cmd = custom_app.get("stop_cmd") if custom_app else None

    with _lock:
        _reap_exited_locked()
        proc = _running_processes.pop(app_id, None)

    kill_target = proc if (proc and proc.poll() is None) else None
    if kill_target is None and custom_app:
        persisted_pid = custom_app.get("managed_pid")
        if persisted_pid and _pid_alive(persisted_pid, custom_app.get("managed_pid_started")):
            try:
                kill_target = psutil.Process(persisted_pid)
            except Exception:
                kill_target = None

    if kill_target is not None:
        try:
            parent = psutil.Process(kill_target.pid)
            # Terminate entire process tree
            children = parent.children(recursive=True)
            for child in children:
                try:
                    child.terminate()
                except Exception:
                    pass
            parent.terminate()
            gone, alive = psutil.wait_procs(children + [parent], timeout=3.0)
            for p in alive:
                try:
                    p.kill()
                except Exception:
                    pass
        except Exception:
            try:
                kill_target.kill()
            except Exception:
                pass
        finally:
            try:
                stdout = getattr(kill_target, "stdout", None)
                if stdout:
                    stdout.close()
            except Exception:
                pass
    if custom_app:
        store.set_custom_app_pid(clean_id, None, None)

    if stop_cmd and stop_cmd.lower() != "auto":
        try:
            env = os.environ.copy()
            if custom_app and custom_app.get("port"):
                env["PORT"] = str(custom_app["port"])
            if custom_app and custom_app.get("env"):
                for k, v in custom_app["env"].items():
                    env[str(k)] = str(v)
            subprocess.run(stop_cmd, shell=True, timeout=5, cwd=workdir, env=env)
        except Exception as e:
            logger.warning(f"Custom stop command failed: {e}")

    stop_audit = f" | command: {stop_cmd}" if stop_cmd and stop_cmd.lower() != "auto" else ""
    store.log_event("custom_app_stop", f"Stopped app '{name}'{stop_audit}", app_id=app_id, actor=actor)
    return {"status": "stopped", "name": name}


def restart_custom_app(app_id: str, store: Store, actor: str = "system") -> Dict[str, Any]:
    _check_safe_mode(store)
    stop_custom_app(app_id, store, actor=actor)
    time.sleep(0.5)
    return start_custom_app(app_id, store, actor=actor)


def get_custom_app_logs(app_id: str, store: Store, tail: int = 500) -> List[str]:
    clean_id = app_id.replace("custom:", "")
    custom_app = store.get_custom_app(clean_id)

    # 1. Check in-memory log buffer first
    with _lock:
        buf = _log_buffers.get(app_id) or _log_buffers.get(clean_id)
        if buf and len(buf) > 0:
            lines = list(buf)
            return lines[-tail:]

    # 2. Check configured log_file safely with tail seek
    if custom_app and custom_app.get("log_file"):
        path = custom_app["log_file"]
        workdir = custom_app.get("workdir")
        if not _is_safe_log_path(path, workdir=workdir):
            return [f"Access denied: Log file path '{path}' is not within an allowed directory."]
        resolved_path = _resolve_log_path(path, workdir=workdir)
        if os.path.isfile(resolved_path):
            try:
                size = os.path.getsize(resolved_path)
                # Seek tail of file to avoid reading large files into memory
                read_size = min(size, 524288)  # Read up to last 512 KB
                with open(resolved_path, "rb") as f:
                    if size > read_size:
                        f.seek(size - read_size)
                    content = f.read().decode("utf-8", errors="replace")
                    lines = [l.rstrip("\r\n") for l in content.splitlines()]
                    return lines[-tail:]
            except Exception as e:
                return [f"Error reading log file {path}: {e}"]

    return [f"No logs recorded yet for {clean_id}."]


def kill_host_process(pid: int, store: Store, actor: str = "system") -> Dict[str, Any]:
    _check_safe_mode(store)
    if pid <= 4:
        raise ValueError("Cannot terminate system core process.")
    if pid == os.getpid():
        raise ValueError("Cannot terminate Portly process itself.")
    try:
        p = psutil.Process(pid)
        name = p.name()
        name_lower = name.lower()
        name_clean = name_lower.removesuffix(".exe")
        if (
            name_lower in CRITICAL_PROCESS_NAMES
            or name_clean in CRITICAL_PROCESS_NAMES
            or name_clean.startswith("systemd")
        ):
            raise ValueError(f"Cannot terminate critical system process '{name}' (PID {pid}).")

        # Escalate SIGTERM -> SIGKILL
        p.terminate()
        try:
            p.wait(timeout=3.0)
        except psutil.TimeoutExpired:
            p.kill()

        store.log_event("kill_process", f"Killed process {name} (PID {pid})", actor=actor)
        return {"status": "killed", "pid": pid, "name": name}
    except ValueError:
        raise
    except Exception as e:
        raise RuntimeError(f"Failed to kill process {pid}: {e}")
