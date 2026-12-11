"""End-to-End (E2E) web application test suite for Portly using Playwright.

Tests user flows, navigation, views, modals, drawer telemetry,
command palette, accessibility, and visual presentation.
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
def page(authenticated_context, portly_server):
    """Isolated page context for each test case pre-authenticated with admin session."""
    page = authenticated_context.new_page()

    console_errors = []
    page_errors = []
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    with page.expect_response(lambda r: "/api/settings" in r.url, timeout=12000):
        page.goto(portly_server, wait_until="domcontentloaded")
    # Wait for React app root and initial discovery layout
    page.wait_for_selector(".app-sidebar", timeout=12000)

    # Attach error trackers to page
    page.console_errors = console_errors
    page.page_errors = page_errors

    yield page


def test_webapp_shell_and_title(page: Page):
    """Priority 1: Web application shell loads on Home launcher with title, TopBar telemetry, and 1-click launch vs Inspect."""
    # Verify page title
    assert page.title() == "Portly – Port & Container Dashboard"

    # Verify Sidebar branding and default Home view
    brand = page.locator(".sidebar-brand-btn")
    expect(brand).to_be_visible()
    expect(brand).to_contain_text("Portly")
    expect(page.locator(".home-view")).to_be_visible()

    # Verify TopBar Telemetry Ribbon is rendered and contains CPU & RAM telemetry
    telemetry = page.locator(".telemetry-ribbon")
    expect(telemetry).to_be_visible()
    expect(telemetry).to_contain_text("CPU", ignore_case=True)
    expect(telemetry).to_contain_text(re.compile(r"Memory|RAM", re.I))

    # Verify 1-click launch anchor vs Inspect action on seeded Home app card
    launch_link = page.locator('.home-view a.app-card-launch:has-text("E2E Seed App")')
    expect(launch_link).to_be_visible()
    expect(launch_link).to_have_attribute("href", re.compile(r"^http://127\.0\.0\.1:59999/?$"))
    expect(launch_link).to_have_attribute("target", "_blank")

    inspect_btn = page.locator('.home-view button[aria-label="Inspect E2E Seed App"]')
    expect(inspect_btn).to_be_visible()
    inspect_btn.click()
    drawer = page.locator(".drawer-panel--inspector")
    expect(drawer).to_be_visible(timeout=5000)
    expect(drawer).to_contain_text("E2E Seed App")
    drawer.locator('button[aria-label="Close inspector"]').click()
    expect(drawer).not_to_be_visible()

    # Verify no unhandled JavaScript runtime crashes
    assert len(page.page_errors) == 0, f"Page errors: {page.page_errors}"


def test_view_switching(page: Page):
    """Test switching across Services views: Table, Grid, List, and Board."""
    page.locator('button.sidebar-nav-item:has-text("Services")').click()
    expect(page.locator(".services-view")).to_be_visible()

    table_btn = page.locator('button[aria-label="Table"]')
    grid_btn = page.locator('button[aria-label="Grid"]')
    list_btn = page.locator('button[aria-label="List"]')
    board_btn = page.locator('button[aria-label="Board"]')

    expect(table_btn).to_be_visible()
    expect(grid_btn).to_be_visible()
    expect(table_btn).to_have_class(re.compile(r"\bis-active\b"))

    # Switch to Grid view
    grid_btn.click()
    expect(grid_btn).to_have_class(re.compile(r"\bis-active\b"))
    expect(page.locator(".services-grid")).to_be_visible()

    # Switch to List view
    list_btn.click()
    expect(list_btn).to_have_class(re.compile(r"\bis-active\b"))
    expect(page.locator(".services-list")).to_be_visible()

    # Switch to Board view
    board_btn.click()
    expect(board_btn).to_have_class(re.compile(r"\bis-active\b"))
    expect(page.locator(".services-board")).to_be_visible()

    # Switch back to Table view
    table_btn.click()
    expect(table_btn).to_have_class(re.compile(r"\bis-active\b"))
    expect(page.locator(".services-table-wrap")).to_be_visible()


def test_sidebar_navigation(page: Page):
    """Test navigating through all 5 Sidebar pages: Home, Services, Stacks, Conflicts, Activity."""
    home_nav = page.locator('button.sidebar-nav-item:has-text("Home")')
    services_nav = page.locator('button.sidebar-nav-item:has-text("Services")')
    stacks_nav = page.locator('button.sidebar-nav-item:has-text("Stacks")')
    conflicts_nav = page.locator('button.sidebar-nav-item:has-text("Conflicts")')
    activity_nav = page.locator('button.sidebar-nav-item:has-text("Activity")')

    # Home is active by default
    expect(home_nav).to_have_class(re.compile(r"\bis-active\b"))
    expect(page.locator(".home-view")).to_be_visible()

    # Navigate to Services
    services_nav.click()
    expect(services_nav).to_have_class(re.compile(r"\bis-active\b"))
    expect(page.locator(".services-view")).to_be_visible()

    # Navigate to Stacks
    stacks_nav.click()
    expect(stacks_nav).to_have_class(re.compile(r"\bis-active\b"))
    expect(page.locator(".stacks-layout")).to_be_visible()

    # Navigate to Conflicts
    conflicts_nav.click()
    expect(conflicts_nav).to_have_class(re.compile(r"\bis-active\b"))
    expect(page.locator(".conflicts-layout")).to_be_visible()

    # Navigate to Activity
    activity_nav.click()
    expect(activity_nav).to_have_class(re.compile(r"\bis-active\b"))
    expect(page.locator(".activity-view")).to_be_visible()

    # Return to Home
    home_nav.click()
    expect(home_nav).to_have_class(re.compile(r"\bis-active\b"))
    expect(page.locator(".home-view")).to_be_visible()


def test_system_telemetry_drawer(page: Page):
    """Test opening the System Telemetry Drawer from TopBar telemetry ribbon."""
    telemetry_btn = page.locator(".telemetry-ribbon").first
    telemetry_btn.click()

    # Drawer panel should be visible
    drawer = page.locator('.drawer-panel')
    expect(drawer).to_be_visible(timeout=5000)
    expect(drawer).to_contain_text("System Telemetry & Hardware")

    # Check for close button and close it
    close_btn = drawer.locator('button[aria-label="Close"]')
    expect(close_btn).to_be_visible()
    close_btn.click()

    # Drawer should be hidden
    expect(drawer).not_to_be_visible()


def test_customize_settings_drawer(page: Page):
    """Test opening the Customize layout and settings drawer from Sidebar footer."""
    customize_btn = page.locator('button.sidebar-user-btn:has-text("Settings")')
    expect(customize_btn).to_be_visible()
    customize_btn.click()

    # Verify customize drawer panel opens
    drawer = page.locator('.drawer-panel')
    expect(drawer).to_be_visible(timeout=5000)
    expect(drawer).to_contain_text("Customize Dashboard")

    # Close drawer
    close_btn = drawer.locator('button[aria-label="Close drawer"]')
    close_btn.click()
    expect(drawer).not_to_be_visible()


def test_theme_toggle(page: Page):
    """Test cycling across dark, light, oled, and system themes."""
    theme_btn = page.locator('button[aria-label="Cycle theme"]')
    expect(theme_btn).to_be_visible()

    html_el = page.locator("html")
    expect(html_el).to_have_attribute("data-theme", "dark")

    # Cycle to light
    theme_btn.click()
    expect(html_el).to_have_attribute("data-theme", "light")

    # Cycle to oled
    theme_btn.click()
    expect(html_el).to_have_attribute("data-theme", "oled")

    # Cycle through system -> back to dark
    theme_btn.click()
    theme_btn.click()
    expect(html_el).to_have_attribute("data-theme", "dark")


def test_keyboard_shortcuts_and_command_palette(page: Page):
    """Test keyboard shortcuts cheatsheet (?) and Command Palette (Ctrl+K)."""
    # Press '?' to trigger Shortcuts Modal
    page.keyboard.press("?")
    shortcuts_modal = page.locator('.modal-content:has-text("Keyboard Shortcuts")')
    expect(shortcuts_modal).to_be_visible(timeout=3000)
    expect(shortcuts_modal).to_contain_text("Quick focus search input")

    # Close via Escape
    page.keyboard.press("Escape")
    expect(shortcuts_modal).not_to_be_visible()

    # Open Command Palette via Ctrl+K
    page.keyboard.press("Control+k")
    palette = page.locator('.command-palette')
    expect(palette).to_be_visible(timeout=3000)
    expect(palette.locator('input[type="text"]')).to_be_visible()

    # Close Command Palette via Escape
    page.keyboard.press("Escape")
    expect(palette).not_to_be_visible()


def test_add_app_modal_flow(page: Page):
    """Test opening the Add App modal and verifying form fields."""
    add_btn = page.locator('button:has-text("Add App")')
    expect(add_btn).to_be_visible()
    add_btn.click()

    # Modal opens
    modal = page.locator('.modal-content:has-text("Add Custom App")')
    expect(modal).to_be_visible(timeout=5000)

    # Verify input fields exist
    name_input = modal.locator('input[placeholder*="Billing API"]').first
    expect(name_input).to_be_visible()

    # Close modal
    close_btn = modal.locator('button:has-text("Cancel")')
    close_btn.click()
    expect(modal).not_to_be_visible()


def test_accessibility_audit(page: Page):
    """Perform lightweight automated accessibility audit."""
    a11y_result = page.evaluate(
        """() => {
            const text = (el) => (el.innerText || el.textContent || '').trim();
            return {
                images_without_alt: document.querySelectorAll('img:not([alt])').length,
                buttons_without_name: [...document.querySelectorAll('button')].filter(
                    el => !text(el) && !el.getAttribute('aria-label') && !el.getAttribute('title')
                ).length,
                inputs_without_label: [...document.querySelectorAll('input:not([type=hidden]), select, textarea')].filter(
                    el => !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby') && !el.getAttribute('placeholder') && !el.closest('label')
                ).length,
                h1_count: document.querySelectorAll('h1').length,
            };
        }"""
    )
    assert a11y_result["images_without_alt"] == 0, f"Images missing alt text: {a11y_result['images_without_alt']}"
    assert a11y_result["buttons_without_name"] == 0, f"Buttons missing accessible name: {a11y_result['buttons_without_name']}"
    assert a11y_result["inputs_without_label"] == 0, f"Inputs missing label: {a11y_result['inputs_without_label']}"
    assert a11y_result["h1_count"] >= 1, "Page must have at least one top-level h1 heading"
