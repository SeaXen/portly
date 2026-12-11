"""Mobile phone (390x844 touch) E2E suite: BottomNav, 44px tap targets, no overflow, full-page detail (Task 7.1)."""

import re
from playwright.sync_api import expect


def test_mobile_bottom_nav_overflow_and_fullpage_detail(browser_instance, portly_server_info):
    ctx = browser_instance.new_context(
        viewport={"width": 390, "height": 844},
        has_touch=True,
        is_mobile=True,
    )
    ctx.add_cookies([{
        "name": "portly_session",
        "value": portly_server_info["token"],
        "domain": "127.0.0.1",
        "path": "/",
    }])
    page = ctx.new_page()
    try:
        page.goto(portly_server_info["url"], wait_until="domcontentloaded")
        nav = page.locator('nav[aria-label="Mobile navigation"]')
        expect(nav).to_be_visible(timeout=10000)

        # Tap targets >= 44px on every BottomNav item
        heights = page.evaluate(
            "() => [...document.querySelectorAll('.bn-item')].map(el => el.getBoundingClientRect().height)"
        )
        assert len(heights) == 5
        assert all(h >= 44 for h in heights), f"Found tap target < 44px: {heights}"

        # No horizontal overflow on Home, Apps (Services), Stacks, Alerts, Activity
        for label in ("Home", "Apps", "Stacks", "Alerts"):
            nav.locator(f'button:has-text("{label}")').click()
            page.wait_for_timeout(250)
            overflow = page.evaluate("() => document.documentElement.scrollWidth > document.documentElement.clientWidth")
            assert not overflow, f"Horizontal overflow on mobile {label}"

        nav.locator('button:has-text("More")').click()
        page.locator('.bn-more-sheet button:has-text("Activity")').click()
        page.wait_for_timeout(250)
        assert not page.evaluate("() => document.documentElement.scrollWidth > document.documentElement.clientWidth")

        # Return to Home -> open detail as full page (no .drawer-backdrop)
        nav.locator('button:has-text("Home")').click()
        page.wait_for_selector('.home-view button[aria-label^="Details for "]', timeout=10000)
        page.locator('.home-view button[aria-label^="Details for "]').first.click()

        expect(page).to_have_url(re.compile(r"/app/"), timeout=5000)
        detail_page = page.locator(".app-detail-page")
        expect(detail_page).to_be_visible(timeout=5000)
        expect(page.locator(".drawer-backdrop")).to_have_count(0)

        detail_page.get_by_role("button", name="‹ Back").click()
        expect(detail_page).not_to_be_visible(timeout=5000)
        expect(page).to_have_url(re.compile(r"/$"), timeout=5000)
    finally:
        ctx.close()
