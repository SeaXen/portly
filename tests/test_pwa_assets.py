"""Tests for PWA manifest.webmanifest and sw.js (Task 6.2)."""

import json
from pathlib import Path

PUBLIC_DIR = Path(__file__).resolve().parents[1] / "portly" / "frontend" / "public"


def test_manifest_and_sw_assets():
    manifest = json.loads((PUBLIC_DIR / "manifest.webmanifest").read_text(encoding="utf-8"))
    assert manifest["display"] == "standalone"
    assert manifest.get("theme_color")
    assert manifest.get("background_color")
    assert isinstance(manifest.get("shortcuts"), list) and len(manifest["shortcuts"]) >= 2

    sw_text = (PUBLIC_DIR / "sw.js").read_text(encoding="utf-8")
    assert '"/api/"' in sw_text or "'/api/'" in sw_text
    assert "CACHE_NAME" in sw_text
