"""E2E browser tests for new All-in-One Docker, Tunnel & Port management features."""

import pytest
from playwright.sync_api import Page, expect


@pytest.fixture
def desktop_page(authenticated_context, portly_server):
    page = authenticated_context.new_page()
    with page.expect_response(lambda r: "/api/settings" in r.url, timeout=12000):
        page.goto(portly_server, wait_until="domcontentloaded")
    page.wait_for_selector(".app-sidebar", timeout=12000)
    yield page


def test_deploy_container_tab_and_templates(desktop_page: Page):
    """Verify Deploy Container tab in Add App modal with quick templates."""
    # Click "Add App"
    add_btn = desktop_page.locator("button:has-text('Add App')").first
    expect(add_btn).to_be_visible()
    add_btn.click()

    # Verify modal opened
    modal = desktop_page.locator(".modal-content")
    expect(modal).to_be_visible()

    # Click "Deploy Container" tab
    deploy_tab = modal.locator("button:has-text('Deploy Container')")
    expect(deploy_tab).to_be_visible()
    deploy_tab.click()

    # Click "+ Redis" preset template
    redis_preset = modal.locator("button:has-text('+ Redis')")
    expect(redis_preset).to_be_visible()
    redis_preset.click()

    # Verify fields populated
    image_input = modal.locator("#deploy-image")
    expect(image_input).to_have_value("redis:7-alpine")

    name_input = modal.locator("#deploy-name")
    expect(name_input).to_have_value("redis")

    # Close modal
    modal.locator("button:has-text('Cancel')").click()
    expect(modal).not_to_be_visible()


def test_system_drawer_docker_hygiene(desktop_page: Page):
    """Verify System Telemetry drawer opens from TopBar telemetry ribbon."""
    stat_ribbon = desktop_page.locator(".telemetry-ribbon").first
    expect(stat_ribbon).to_be_visible()
    stat_ribbon.click()

    drawer = desktop_page.locator(".drawer-panel")
    expect(drawer).to_be_visible()

    # Verify heading
    expect(drawer.locator("h2:has-text('System Telemetry & Hardware')")).to_be_visible()

    # Close drawer
    drawer.locator("button[aria-label='Close']").click()
    expect(drawer).not_to_be_visible()


def test_app_detail_tunnels_and_proxy(desktop_page: Page):
    """Verify Public/Tunnel URL and Cloudflared Ingress generator in AppDetailDrawer Network & Ports tab."""
    import re

    desktop_page.locator("button.sidebar-nav-item:has-text('Services')").click()
    rows = desktop_page.locator(".services-table-row")
    expect(rows.first).to_be_visible(timeout=15000)

    # Pick a row with a published port: proxy generation needs port > 0, and
    # the first row may be an unpublished container on Docker-heavy hosts.
    chosen = None
    for i in range(rows.count()):
        port_text = rows.nth(i).locator(".services-port").inner_text().strip()
        if re.fullmatch(r"[1-9]\d{0,4}", port_text):
            chosen = rows.nth(i)
            break
    assert chosen is not None, "No table row with a published port found"

    chosen.locator("button[aria-label^='Details for ']").click()

    detail_drawer = desktop_page.locator(".drawer-panel--inspector")
    expect(detail_drawer).to_be_visible(timeout=5000)

    # Switch to "Network & Ports" tab
    network_tab = detail_drawer.locator("#inspector-tab-network")
    expect(network_tab).to_be_visible()
    network_tab.click()

    # Verify Public / Tunnel URL input
    tunnel_input = detail_drawer.locator("#tunnel-url-input")
    expect(tunnel_input).to_be_visible()

    # Verify "Cloudflared" format button in Reverse Proxy Generator
    cf_format_btn = detail_drawer.locator("button:has-text('Cloudflared')")
    expect(cf_format_btn).to_be_visible()
    cf_format_btn.click()

    # Verify ingress YAML snippet rendered
    pre_snippet = detail_drawer.locator("pre.inspector-code-block")
    expect(pre_snippet).to_contain_text("ingress:")

    # Close drawer
    close_btn = detail_drawer.locator("button[aria-label='Close inspector']").first
    close_btn.click()
    expect(detail_drawer).not_to_be_visible()
