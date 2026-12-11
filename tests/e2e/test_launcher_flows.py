"""E2E tests for v3 launcher flows: layouts, themes, system ports, deep-linked detail (Task 7.1)."""

import re
from playwright.sync_api import Page, expect


def test_launcher_layout_theme_and_deep_link_flows(authenticated_context, portly_server: str):
    page: Page = authenticated_context.new_page()
    try:
        with page.expect_response(lambda r: "/api/settings" in r.url, timeout=12000):
            page.goto(portly_server, wait_until="domcontentloaded")
        page.wait_for_selector(".home-view", timeout=10000)

        # Open Settings -> switch layout to App Store (a) and theme to Nord
        page.locator('button.sidebar-user-btn:has-text("Settings")').click()
        drawer = page.locator(".drawer-panel")
        expect(drawer).to_be_visible(timeout=5000)

        with page.expect_response(lambda r: "/api/settings" in r.url and r.request.method == "PATCH", timeout=8000):
            drawer.get_by_role("radio", name="App Store Featured cards and calm store rows").click()
        expect(page.locator('.home-view[data-layout="a"]')).to_be_visible(timeout=5000)

        with page.expect_response(lambda r: "/api/settings" in r.url and r.request.method == "PATCH", timeout=8000):
            drawer.get_by_role("radio", name="Nord", exact=True).click()
        expect(page.locator("html")).to_have_attribute("data-theme", "nord", timeout=5000)
        drawer.locator('button[aria-label="Close drawer"]').click()

        # Reload verifies layout & theme persistence
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector('.home-view[data-layout="a"]', timeout=10000)
        expect(page.locator("html")).to_have_attribute("data-theme", "nord")

        # Restore Dock (d) + Dark before opening tile detail
        page.locator('button.sidebar-user-btn:has-text("Settings")').click()
        drawer = page.locator(".drawer-panel")
        drawer.get_by_role("radio", name="Compact Dock Dense icon grid with quick dock navigation").click()
        drawer.get_by_role("radio", name="Dark", exact=True).click()
        drawer.locator('button[aria-label="Close drawer"]').click()
        expect(page.locator('.home-view[data-layout="d"]')).to_be_visible(timeout=5000)

        # Toggle system ports chip (if present)
        sys_chip = page.locator('button:has-text("Show system ports"), button:has-text("Hide system ports")')
        if sys_chip.count() > 0:
            before_pressed = sys_chip.first.get_attribute("aria-pressed")
            sys_chip.first.click()
            expect(sys_chip.first).not_to_have_attribute("aria-pressed", before_pressed or "")
            sys_chip.first.click()

        # Open E2E Seed App details -> deep-link URL /app/... and Back/Close returns to /
        page.locator('.home-view button[aria-label="Details for E2E Seed App"]').first.click()
        expect(page).to_have_url(re.compile(r"/app/"), timeout=5000)
        detail = page.locator(".drawer-panel--inspector")
        expect(detail).to_be_visible(timeout=5000)
        detail.locator('button[aria-label="Close inspector"]').click()
        expect(page).to_have_url(re.compile(r"/$"), timeout=5000)
    finally:
        page.close()
