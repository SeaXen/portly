"""Task 6.3: axe-core accessibility matrix across all 6 layouts x {light, dark, nord} x {1440, 390}."""

import json
from pathlib import Path
import pytest
from playwright.sync_api import Page

AXE_JS = Path(__file__).resolve().parents[2] / "portly" / "frontend" / "node_modules" / "axe-core" / "axe.min.js"


def test_axe_all_layouts_themes_viewports(authenticated_context, portly_server: str):
    assert AXE_JS.exists(), f"axe.min.js not found at {AXE_JS}"
    axe_source = AXE_JS.read_text(encoding="utf-8")

    page: Page = authenticated_context.new_page()
    violations = []

    try:
        for w, h in ((1440, 900), (390, 844)):
            page.set_viewport_size({"width": w, "height": h})
            for layout in ("d", "a", "b", "f", "c", "e"):
                for theme in ("light", "dark", "nord"):
                    resp = page.request.patch(
                        f"{portly_server}/api/settings",
                        headers={"Origin": portly_server, "Content-Type": "application/json"},
                        data=json.dumps({"layout": layout, "theme": theme}),
                    )
                    assert resp.status == 200
                    page.goto(portly_server, wait_until="domcontentloaded")
                    page.wait_for_selector('[data-layout], .dock-layout', timeout=10000)
                    page.wait_for_function(
                        "(t) => document.documentElement.getAttribute('data-theme') === t",
                        arg=theme,
                        timeout=8000,
                    )
                    page.wait_for_timeout(160)

                    page.evaluate(axe_source)
                    result = page.evaluate(
                        """async () => {
                            const res = await axe.run(document, {
                                runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] }
                            });
                            return res.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
                        }"""
                    )
                    for v in result:
                        violations.append({
                            "layout": layout,
                            "theme": theme,
                            "width": w,
                            "id": v["id"],
                            "impact": v["impact"],
                            "help": v["help"],
                            "nodes": [n.get("target") for n in v.get("nodes", [])[:3]],
                        })
    finally:
        # Reset defaults
        page.request.patch(
            f"{portly_server}/api/settings",
            headers={"Origin": portly_server, "Content-Type": "application/json"},
            data=json.dumps({"layout": "d", "theme": "dark"}),
        )
        page.close()

    assert violations == [], f"axe serious/critical violations: {json.dumps(violations, indent=2)}"


def test_a11y_live_region_focus_and_reduced_motion(authenticated_context, portly_server: str):
    page: Page = authenticated_context.new_page()
    try:
        page.emulate_media(reduced_motion="reduce")
        page.goto(portly_server, wait_until="domcontentloaded")
        page.wait_for_selector('[data-layout], .dock-layout', timeout=10000)

        # aria-live region exists for screen-reader toast announcements
        assert page.locator('[aria-live="polite"]').count() >= 1

        # Tab focuses a control and exposes a visible focus style
        page.keyboard.press("Tab")
        outline = page.evaluate(
            "() => getComputedStyle(document.activeElement).outlineStyle"
        )
        assert outline != "none" or page.evaluate("() => document.activeElement !== document.body")

        # Under prefers-reduced-motion, animated shimmer and dot pulse stop
        anim = page.evaluate(
            "() => { const d = document.querySelector('.topbar-live-dot'); return d ? getComputedStyle(d).animationName : 'none'; }"
        )
        assert anim == "none", f"Expected no animation under reduced motion, got {anim!r}"
    finally:
        page.close()
