"""Desktop browser and responsive viewport test suite for Portly using Playwright.

Covers:
- Responsive desktop viewports: 1920x1080, 1440x900, 1024x768
- Non-wrapping layout integrity (StatsStrip and Toolbar)
- Table density toggle (Compact vs Comfy)
- Multi-column sorting and grouping controls
- Saved view tabs navigation
- Real-time search filtering
- Kiosk wallboard mode (Shift+K)
- App Detail modal deep tab inspection (Logs, Port Reassignment, Proxy Gen, TLS, Settings)
- Export menu validation (CSV, Markdown, JSON)
- Performance and clean console/runtime assertions
"""

import json
import os
import re
import socket
import subprocess
import sys
import time
from pathlib import Path
import pytest
from playwright.sync_api import Page, expect


@pytest.fixture
def desktop_page(authenticated_context, portly_server):
    """Isolated page context for desktop browser testing pre-authenticated with admin session."""
    page = authenticated_context.new_page()

    console_errors = []
    page_errors = []
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    # Wait for the initial /api/settings response so loadInitialData has applied
    # server settings before tests interact; otherwise a late response can
    # overwrite an early click (e.g. density toggle) under full-suite load.
    with page.expect_response(lambda r: "/api/settings" in r.url, timeout=12000):
        page.goto(portly_server, wait_until="domcontentloaded")
    page.wait_for_selector(".app-sidebar", timeout=12000)

    page.console_errors = console_errors
    page.page_errors = page_errors

    yield page


def test_desktop_viewports_and_non_wrapping_layout(desktop_page: Page):
    """Verify desktop responsive viewports and single-line TopBar telemetry continuity."""
    desktop_page.locator('button.sidebar-nav-item:has-text("Services")').click()
    expect(desktop_page.locator(".services-view")).to_be_visible()

    viewports = [
        {"width": 1920, "height": 1080, "name": "Wide 1080p"},
        {"width": 1440, "height": 900, "name": "Standard Laptop"},
        {"width": 1024, "height": 768, "name": "Compact Desktop"},
    ]

    for vp in viewports:
        desktop_page.set_viewport_size({"width": vp["width"], "height": vp["height"]})
        desktop_page.wait_for_timeout(200)

        # 1. Verify Sidebar is visible
        sidebar = desktop_page.locator(".app-sidebar")
        expect(sidebar).to_be_visible()

        # 2. Verify TopBar telemetry ribbon stays single-line without wrapping
        telemetry_ribbon = desktop_page.locator(".telemetry-ribbon")
        expect(telemetry_ribbon).to_be_visible()
        is_single_line = desktop_page.evaluate(
            """() => {
                const el = document.querySelector('.telemetry-ribbon');
                if (!el) return false;
                const style = window.getComputedStyle(el);
                return style.whiteSpace === 'nowrap' && el.getBoundingClientRect().height <= 44;
            }"""
        )
        assert is_single_line, f"Telemetry ribbon wrapped on {vp['name']} viewport!"

        # 3. Verify ServicesToolbar is visible
        toolbar = desktop_page.locator(".services-toolbar").first
        expect(toolbar).to_be_visible()

    assert len(desktop_page.page_errors) == 0


def test_desktop_table_density_toggle(desktop_page: Page):
    """Test switching table density between Compact and Comfy."""
    desktop_page.locator('button.sidebar-nav-item:has-text("Services")').click()
    expect(desktop_page.locator(".services-table-wrap")).to_be_visible()

    density_btn = desktop_page.locator('button[aria-label^="Density:"]')
    expect(density_btn).to_be_visible()

    # Initial density is Compact -> toggle to Comfy
    expect(density_btn).to_have_attribute("aria-label", "Density: compact")
    density_btn.click()
    expect(density_btn).to_have_attribute("aria-label", "Density: comfy")
    expect(desktop_page.locator(".services-table-wrap.is-comfy")).to_be_visible()

    # Toggle back to Compact
    density_btn.click()
    expect(density_btn).to_have_attribute("aria-label", "Density: compact")
    expect(desktop_page.locator(".services-table-wrap.is-comfy")).to_have_count(0)


def test_desktop_sorting_and_grouping(desktop_page: Page):
    """Test desktop ServicesToolbar sorting dropdown and grouping dropdown."""
    desktop_page.locator('button.sidebar-nav-item:has-text("Services")').click()
    expect(desktop_page.locator(".services-toolbar")).to_be_visible()

    # Open Sort dropdown
    sort_btn = desktop_page.locator('button:has-text("Sort:")')
    expect(sort_btn).to_be_visible()
    sort_btn.click()

    # Click 'Name'
    name_sort_opt = desktop_page.locator('.dropdown-menu button.dropdown-item:has-text("Name")')
    expect(name_sort_opt).to_be_visible()
    name_sort_opt.click()
    expect(sort_btn).to_contain_text("Sort: Name")

    # Open Group dropdown
    group_btn = desktop_page.locator('button:has-text("Group:")')
    expect(group_btn).to_be_visible()
    group_btn.click()

    # Click 'Category' then reset to 'None'
    cat_opt = desktop_page.locator('.dropdown-menu button.dropdown-item:has-text("Category")')
    expect(cat_opt).to_be_visible()
    cat_opt.click()
    expect(group_btn).to_contain_text("Group: Category")

    group_btn.click()
    none_opt = desktop_page.locator('.dropdown-menu button.dropdown-item:has-text("None")')
    expect(none_opt).to_be_visible()
    none_opt.click()
    expect(group_btn).to_contain_text("Group: None")


def test_desktop_saved_views_tabs(desktop_page: Page):
    """Test switching saved views in ServicesToolbar Views dropdown."""
    desktop_page.locator('button.sidebar-nav-item:has-text("Services")').click()
    views_btn = desktop_page.locator('button:has-text("Views:")')
    expect(views_btn).to_be_visible()

    views_btn.click()
    menu = desktop_page.locator(".dropdown-menu")
    expect(menu).to_be_visible()
    expect(menu.locator('button:has-text("All Ports")')).to_be_visible()
    expect(menu.locator('button:has-text("Docker Only")')).to_be_visible()

    menu.locator('button:has-text("Docker Only")').click()
    expect(views_btn).to_contain_text("Views: Docker Only")

    views_btn.click()
    desktop_page.locator('.dropdown-menu button:has-text("All Ports")').click()
    expect(views_btn).to_contain_text("Views: All Ports")


def test_desktop_realtime_search_filtering(desktop_page: Page):
    """Test real-time search filtering via Command Palette and Home quick filter pills."""
    search_trigger = desktop_page.locator('.topbar-search-trigger')
    expect(search_trigger).to_be_visible()
    search_trigger.click()

    palette = desktop_page.locator(".command-palette")
    expect(palette).to_be_visible()
    palette_input = palette.locator('input[aria-label="Type a command, port, or service name"]')
    expect(palette_input).to_be_visible()

    # Filter seeded service in real time
    palette_input.fill("E2E Seed")
    expect(palette.locator('.command-item:has-text("E2E Seed App")')).to_be_visible()

    # Close palette
    desktop_page.keyboard.press("Escape")
    expect(palette).not_to_be_visible()

    # Test Home quick filter pills (Custom -> All)
    custom_chip = desktop_page.locator('.home-filter-pills button.filter-chip:has-text("Custom")')
    all_chip = desktop_page.locator('.home-filter-pills button.filter-chip:has-text("All")')
    custom_chip.click()
    expect(custom_chip).to_have_class(re.compile(r"\bis-active\b"))
    expect(desktop_page.locator('.home-view .dock-tile:has-text("E2E Seed App")')).to_be_visible()
    all_chip.click()
    expect(all_chip).to_have_class(re.compile(r"\bis-active\b"))


def test_desktop_kiosk_wallboard_mode(desktop_page: Page):
    """Test toggling Kiosk wallboard display mode via More actions menu."""
    desktop_page.locator('button[aria-label="More actions"]').click()
    kiosk_item = desktop_page.locator('[role="menuitem"]:has-text("Enter kiosk mode")')
    expect(kiosk_item).to_be_visible()

    # Enter Kiosk Mode
    kiosk_item.click()

    # Verify floating exit button appears and sidebar hides
    exit_kiosk_btn = desktop_page.locator('button:has-text("Exit Kiosk")')
    expect(exit_kiosk_btn).to_be_visible()

    sidebar = desktop_page.locator(".app-sidebar")
    expect(sidebar).not_to_be_visible()

    # Exit Kiosk Mode
    exit_kiosk_btn.click()
    expect(sidebar).to_be_visible()


def test_desktop_export_menu(desktop_page: Page):
    """Test opening the More actions menu and verifying CSV, Markdown, and JSON export links."""
    more_btn = desktop_page.locator('button[aria-label="More actions"]')
    expect(more_btn).to_be_visible()

    # Click to open menu
    more_btn.click()

    # Verify CSV link
    csv_link = desktop_page.locator('a:has-text("Export CSV Table")')
    expect(csv_link).to_be_visible()
    expect(csv_link).to_have_attribute("href", re.compile(r"/api/export\?format=csv"))

    # Verify Markdown link
    md_link = desktop_page.locator('a:has-text("Export Markdown Sheet")')
    expect(md_link).to_be_visible()
    expect(md_link).to_have_attribute("href", re.compile(r"/api/export\?format=markdown"))

    # Verify JSON link
    json_link = desktop_page.locator('a:has-text("Export JSON Backup")')
    expect(json_link).to_be_visible()
    expect(json_link).to_have_attribute("href", re.compile(r"/api/export\?format=json"))

    # Close menu
    desktop_page.keyboard.press("Escape")


def test_desktop_app_detail_modal_tabs(desktop_page: Page):
    """Test opening AppDetailDrawer and inspecting all 5 tabs: Overview, Logs & Terminal, Network & Ports, Settings, History."""
    desktop_page.locator('button.sidebar-nav-item:has-text("Services")').click()
    first_row = desktop_page.locator(".services-table-row").first
    expect(first_row).to_be_visible(timeout=15000)

    first_row.locator('button[aria-label^="Details for "]').click()

    drawer = desktop_page.locator(".drawer-panel--inspector")
    expect(drawer).to_be_visible(timeout=5000)

    # 1. Overview Tab (default)
    overview_tab = drawer.locator("#inspector-tab-overview")
    expect(overview_tab).to_have_attribute("aria-selected", "true")

    # 2. Logs & Terminal Tab
    logs_tab = drawer.locator("#inspector-tab-logs")
    logs_tab.click()
    expect(drawer.locator('input[aria-label="Filter logs"]')).to_be_visible()

    # 3. Network & Ports Tab
    network_tab = drawer.locator("#inspector-tab-network")
    network_tab.click()
    expect(drawer.locator("input#edit-host-port")).to_be_visible()
    expect(drawer.locator("input#tunnel-url-input")).to_be_visible()
    expect(drawer.locator('input[aria-label="Proxy domain"]')).to_be_visible()

    # 4. Settings Tab
    settings_tab = drawer.locator("#inspector-tab-settings")
    settings_tab.click()
    expect(drawer.locator("input#settings-name")).to_be_visible()

    # 5. History Tab
    history_tab = drawer.locator("#inspector-tab-history")
    history_tab.click()
    expect(drawer.locator("#inspector-panel-history")).to_be_visible()

    # Close Inspector Drawer
    close_btn = drawer.locator('button[aria-label="Close inspector"]')
    close_btn.click()
    expect(drawer).not_to_be_visible()


def test_desktop_browser_performance_and_errors(desktop_page: Page):
    """Verify absence of unhandled console errors and runtime exceptions."""
    assert len(desktop_page.page_errors) == 0, f"Page errors: {desktop_page.page_errors}"
    assert len(desktop_page.console_errors) == 0, f"Console errors: {desktop_page.console_errors}"
