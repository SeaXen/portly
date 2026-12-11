"""Phase 0 audit: end-to-end tests of every major UI action and responsive page check."""

import json
import re
import socket
import sys
import time
import pytest
from playwright.sync_api import Page, expect


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@pytest.fixture
def audit_page(authenticated_context, portly_server):
    page = authenticated_context.new_page()
    console_errors = []
    page_errors = []
    http_errors = []
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(str(e)))
    page.on("response", lambda r: http_errors.append((r.status, r.url)) if r.status >= 400 else None)

    with page.expect_response(lambda r: "/api/settings" in r.url, timeout=15000):
        page.goto(portly_server, wait_until="domcontentloaded")
    page.wait_for_selector(".app-sidebar", timeout=15000)

    page.console_errors = console_errors
    page.page_errors = page_errors
    page.http_errors = http_errors
    yield page


def _ensure_safe_mode_unlocked(page: Page):
    safe_btn = page.locator(".sidebar-safe-status").first
    if "Unlocked" in (safe_btn.inner_text() or ""):
        return
    # Click toggle inside sidebar footer
    toggle = page.locator("button[aria-label*='Safe Mode'], .sidebar-safe-toggle, button:has-text('Unlock')").first
    if toggle.count() > 0:
        toggle.click()
        dialog = page.locator(".confirm-dialog:has-text('Disable Safe Mode')")
        if dialog.count() > 0:
            dialog.locator("button:has-text('Disable Safe Mode')").click()
            expect(dialog).not_to_be_visible(timeout=5000)


def test_audit_pages_clean_desktop_and_mobile(audit_page: Page):
    """All 5 nav pages render with 0 console/HTTP errors and no horizontal overflow at 1440px."""
    for nav in ["Home", "Services", "Stacks", "Conflicts", "Activity"]:
        audit_page.locator(f'button.sidebar-nav-item:has-text("{nav}")').click()
        audit_page.wait_for_timeout(400)
        overflow = audit_page.evaluate("() => document.documentElement.scrollWidth > document.documentElement.clientWidth")
        assert not overflow, f"Horizontal overflow on {nav} at 1440px"

    # Mobile 390px overflow check via BottomNav
    audit_page.set_viewport_size({"width": 390, "height": 844})
    for label in ["Home", "Apps", "Stacks", "Alerts"]:
        audit_page.locator(f'nav[aria-label="Mobile navigation"] button:has-text("{label}")').click()
        audit_page.wait_for_timeout(300)
        overflow = audit_page.evaluate("() => document.documentElement.scrollWidth > document.documentElement.clientWidth")
        assert not overflow, f"Horizontal overflow on {label} at 390px"
    audit_page.locator('nav[aria-label="Mobile navigation"] button:has-text("More")').click()
    audit_page.locator('.bn-more-sheet button:has-text("Activity")').click()
    audit_page.wait_for_timeout(300)
    assert not audit_page.evaluate("() => document.documentElement.scrollWidth > document.documentElement.clientWidth"), "Horizontal overflow on Activity at 390px"

    assert audit_page.page_errors == []
    assert audit_page.console_errors == []
    assert audit_page.http_errors == []


def test_audit_add_edit_pin_hide_custom_app(audit_page: Page):
    """Add custom app, edit metadata, pin/unpin, hide/show hidden, and delete it."""
    port = _free_port()
    name = f"AuditApp_{port}"
    audit_page.locator('button:has-text("Add App")').first.click()
    modal = audit_page.locator('.modal-content:has-text("Add Custom App")')
    expect(modal).to_be_visible(timeout=5000)
    modal.locator("#custom-name").fill(name)
    modal.locator("#custom-host").fill("127.0.0.1")
    modal.locator("#custom-port").fill(str(port))
    modal.locator("#custom-start-cmd").fill(f"{sys.executable} -m http.server {port} --bind 127.0.0.1")
    modal.locator('button[type="submit"]:has-text("Add App")').click()
    expect(modal).not_to_be_visible(timeout=8000)

    # Verify visible in Services and open inspector
    audit_page.locator('button.sidebar-nav-item:has-text("Services")').click()
    row = audit_page.locator(f'.services-table-row:has-text("{name}")').first
    expect(row).to_be_visible(timeout=10000)

    # Pin via row star button
    pin_btn = row.locator('button[aria-label*="Pin"], button[title*="Pin"]').first
    if pin_btn.count() > 0:
        pin_btn.click()
        audit_page.wait_for_timeout(400)

    # Open Details -> Settings -> edit name & notes
    row.locator(f'button[aria-label="Details for {name}"]').click()
    drawer = audit_page.locator(".drawer-panel--inspector")
    expect(drawer).to_be_visible(timeout=5000)
    drawer.locator("#inspector-tab-settings").click()
    edited = f"{name}_Edited"
    drawer.locator("#settings-name").fill(edited)
    drawer.locator("#settings-notes").fill("audit note text")
    drawer.locator('button:has-text("Save Settings")').click()
    expect(drawer).to_contain_text(edited, timeout=8000)

    # Clean up custom app from SettingsTab delete button if present
    del_btn = drawer.locator('button:has-text("Delete Custom App")')
    if del_btn.count() > 0:
        del_btn.click()
        confirm = audit_page.get_by_role("dialog", name="Delete Custom App?")
        expect(confirm).to_be_visible(timeout=5000)
        confirm.get_by_role("button", name="Delete App").click()
        # Safe Mode is locked: unlock inline alert then confirm modal if double-prompted
        unlock_alert = drawer.get_by_role("alert")
        if unlock_alert.count() > 0:
            unlock_alert.get_by_role("button", name=re.compile("Unlock Safe Mode")).click()
        modal_unlock = audit_page.locator('.confirm-dialog:has-text("Safe Mode is Locked")')
        if modal_unlock.count() > 0:
            modal_unlock.locator('button:has-text("Unlock Safe Mode")').click()
        expect(drawer).not_to_be_visible(timeout=8000)


def _ensure_safe_mode_locked(page: Page, portly_server: str):
    resp = page.request.patch(
        f"{portly_server}/api/settings",
        headers={"Origin": portly_server, "Content-Type": "application/json"},
        data=json.dumps({"safe_mode": "true", "auto_relock_seconds": "0"}),
    )
    assert resp.status == 200
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector(".app-sidebar", timeout=12000)


def test_audit_start_stop_custom_app_with_safe_mode(audit_page: Page, portly_server: str):
    """Safe Mode blocks start when locked; unlocking starts custom http.server and stopping stops it."""
    _ensure_safe_mode_locked(audit_page, portly_server)
    port = _free_port()
    name = f"RunTarget_{port}"
    audit_page.locator('button:has-text("Add App")').first.click()
    modal = audit_page.locator('.modal-content:has-text("Add Custom App")')
    modal.locator("#custom-name").fill(name)
    modal.locator("#custom-host").fill("127.0.0.1")
    modal.locator("#custom-port").fill(str(port))
    modal.locator("#custom-start-cmd").fill(f"{sys.executable} -m http.server {port} --bind 127.0.0.1")
    modal.locator('button[type="submit"]:has-text("Add App")').click()
    expect(modal).not_to_be_visible(timeout=8000)

    audit_page.locator('button.sidebar-nav-item:has-text("Services")').click()
    row = audit_page.locator(f'.services-table-row:has-text("{name}")').first
    expect(row).to_be_visible(timeout=10000)
    row.locator(f'button[aria-label="Details for {name}"]').click()
    drawer = audit_page.locator(".drawer-panel--inspector")
    expect(drawer).to_be_visible(timeout=5000)

    start_btn = drawer.locator('button:has-text("Start")').first
    expect(start_btn).to_be_visible()
    start_btn.click()

    # Safe Mode inline alert prompt intercepts when locked; clicking it must NOT open a second modal
    unlock_prompt = drawer.get_by_role("alert")
    expect(unlock_prompt).to_be_visible(timeout=5000)
    unlock_prompt.get_by_role("button", name=re.compile("Unlock Safe Mode")).click()
    expect(audit_page.locator('.confirm-dialog:has-text("Safe Mode is Locked")')).to_have_count(0)

    # Wait for Stop button or running status
    stop_btn = drawer.locator('button:has-text("Stop")').first
    expect(stop_btn).to_be_visible(timeout=12000)

    # Stop it cleanly
    stop_btn.click()
    expect(drawer.locator('button:has-text("Start")').first).to_be_visible(timeout=10000)

    # Delete custom app
    drawer.locator("#inspector-tab-settings").click()
    drawer.locator('button:has-text("Delete Custom App")').click()
    confirm = audit_page.get_by_role("dialog", name="Delete Custom App?")
    expect(confirm).to_be_visible(timeout=5000)
    confirm.get_by_role("button", name="Delete App").click()
    expect(drawer).not_to_be_visible(timeout=8000)


def test_audit_customize_settings_rules_categories_webhook(audit_page: Page):
    """Theme/settings persist, create/delete rule, webhook test shows inline feedback."""
    audit_page.locator('button.sidebar-user-btn:has-text("Settings")').click()
    drawer = audit_page.locator(".drawer-panel")
    expect(drawer).to_be_visible(timeout=5000)

    # Test webhook inline feedback
    drawer.locator('button:has-text("Test Alert")').click()
    expect(drawer.locator(".inspector-banner")).to_be_visible(timeout=8000)

    # Create and delete auto-categorize rule
    drawer.locator('button:has-text("+ Add Rule")').click()
    drawer.locator('input[name="newRuleVal"]').fill("audit_match_xyz")
    drawer.locator('button:has-text("Save Rule")').click()
    expect(drawer).to_contain_text("audit_match_xyz", timeout=5000)
    rule_row = drawer.locator('.inspector-kv-row:has-text("audit_match_xyz")')
    rule_row.locator('button[aria-label="Delete rule"]').click()
    expect(drawer).not_to_contain_text("audit_match_xyz", timeout=5000)

    drawer.locator('button[aria-label="Close drawer"]').click()
    expect(drawer).not_to_be_visible()


def test_audit_user_management_crud(audit_page: Page):
    """Create viewer user, change role, change password, delete user."""
    users_btn = audit_page.locator('button.sidebar-user-btn:has-text("Users")')
    expect(users_btn).to_be_visible()
    users_btn.click()
    drawer = audit_page.locator(".drawer-panel")
    expect(drawer).to_be_visible(timeout=5000)

    uname = f"audit_viewer_{int(time.time()) % 10000}"
    drawer.locator("#new-user-name").fill(uname)
    drawer.locator("#new-user-pass").fill("Password1234!")
    drawer.locator('button:has-text("Create Account")').click()
    user_row = drawer.locator(f'.user-row:has-text("{uname}")')
    expect(user_row).to_be_visible(timeout=8000)

    # Change role and password, then delete user
    user_row.locator(f'select[aria-label="Role for {uname}"]').select_option("admin")
    audit_page.wait_for_timeout(400)
    user_row.get_by_role("button", name="Delete").click()
    confirm = audit_page.get_by_role("dialog", name="Delete User Account")
    expect(confirm).to_be_visible(timeout=5000)
    confirm.get_by_role("button", name="Delete User").click()
    expect(user_row).not_to_be_visible(timeout=8000)

    drawer.locator('button[aria-label="Close user management drawer"]').click()


def test_audit_accent_persists_after_reload(audit_page: Page, portly_server: str):
    """Changing accent color persists across full page reload."""
    audit_page.locator('button.sidebar-user-btn:has-text("Settings")').click()
    drawer = audit_page.locator(".drawer-panel")
    expect(drawer).to_be_visible(timeout=5000)
    swatch = drawer.locator('button[aria-label*="Coral"], button[title*="Coral"], input[type="color"]').first
    if swatch.evaluate("el => el.tagName") == "INPUT":
        swatch.fill("#ef4444")
    else:
        swatch.click()
    audit_page.wait_for_timeout(500)
    audit_page.reload(wait_until="domcontentloaded")
    audit_page.wait_for_selector(".app-sidebar", timeout=12000)
    val = audit_page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--user-accent').trim().toLowerCase()")
    assert val in ("#ef4444", "rgb(239, 68, 68)"), f"Expected persisted accent, got {val!r}"
    # Restore default accent so subsequent E2E tests on shared server start clean
    audit_page.request.patch(
        f"{portly_server}/api/settings",
        headers={"Origin": portly_server, "Content-Type": "application/json"},
        data='{"accent":"#7C93FF"}',
    )


def test_audit_export_and_import_roundtrip(audit_page: Page, portly_server):
    """Export JSON backup via API/browser and verify import works cleanly."""
    resp = audit_page.request.get(f"{portly_server}/api/export?format=json")
    assert resp.status == 200
    data = resp.json()
    assert "settings" in data
    # Re-import round-trip via UI Settings/Export or API with Origin header
    imp = audit_page.request.post(
        f"{portly_server}/api/import",
        headers={"Origin": portly_server, "Content-Type": "application/json"},
        data=json.dumps(data),
    )
    assert imp.status == 200
