import json
import os

from portly.backend import app as app_module


def test_scheduled_backup_disabled_by_default(monkeypatch):
    monkeypatch.delenv("PORTLY_BACKUP_INTERVAL_HOURS", raising=False)
    assert app_module._write_scheduled_backup() is None


def test_scheduled_backup_writes_once_and_prunes(monkeypatch):
    monkeypatch.setenv("PORTLY_BACKUP_INTERVAL_HOURS", "1")
    monkeypatch.setenv("PORTLY_BACKUP_KEEP", "2")
    bdir = os.path.join(os.path.dirname(app_module.store.db_path), "backups")
    for f in os.listdir(bdir) if os.path.isdir(bdir) else []:
        os.remove(os.path.join(bdir, f))
    path = app_module._write_scheduled_backup()
    assert path and oct(os.stat(path).st_mode & 0o777) == "0o600"
    assert "settings" in json.load(open(path))
    assert app_module._write_scheduled_backup() is None  # interval not elapsed
    # pruning: fake older files, force interval elapsed
    for n in ("20000101-000000", "20000102-000000"):
        open(os.path.join(bdir, f"portly-backup-{n}.json"), "w").write("{}")
    old = os.path.join(bdir, "portly-backup-20010101-000000.json")
    os.rename(path, old)
    os.utime(old, (0, 0))
    open(os.path.join(bdir, "portly-backup-20000101-000000.json"), "w").write("{}")
    app_module._write_scheduled_backup()
    assert len(os.listdir(bdir)) == 2
