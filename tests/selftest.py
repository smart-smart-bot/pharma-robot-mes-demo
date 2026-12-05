"""Exercise the staging walkthrough in Chromium. Run with python tests/selftest.py."""

import base64
import csv
import io
import json
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit


SITE = Path(__file__).resolve().parents[1] / "site"
REVIEWER = "demo.reviewer"
PASSWORD = "demo-only"
PRINCIPLES = {
    "Attributable", "Legible", "Contemporaneous", "Original", "Accurate",
    "Complete", "Consistent", "Enduring", "Available",
}


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@contextmanager
def preview():
    handler = partial(QuietHandler, directory=str(SITE))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as httpd:
        thread = Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{httpd.server_port}"
        finally:
            httpd.shutdown()
            thread.join()


def check(condition, description):
    if not condition:
        raise AssertionError(description)


def state(page):
    return page.evaluate("demo.state()")


def advance(page):
    result = page.evaluate("demo.next()")
    check(result["ok"], f"demo.next failed: {result.get('error')}")
    return state(page)


def until(page, predicate, description):
    for _ in range(40):
        current = state(page)
        if predicate(current):
            return current
        check(current["status"] != "ready", f"finished before {description}")
        if current["pending"]:
            raise AssertionError(f"signature blocked {description}")
        advance(page)
    raise AssertionError(f"never reached {description}")


def sign_open(page, keyboard=False):
    dialog = page.locator("#signature-dialog")
    dialog.wait_for(state="visible")
    check(page.locator("#sig-user").input_value() == REVIEWER, "reviewer id was not pre-filled")
    check(page.locator("#sig-password").input_value() == PASSWORD, "demo password was not pre-filled")
    check(page.locator("#sig-password").get_attribute("type") == "password", "password is not masked")
    if keyboard:
        for key in ["Shift+Tab"] * 8 + ["Tab"] * 8:
            page.keyboard.press(key)
            check(dialog.evaluate("el => el.contains(document.activeElement)"), "focus escaped the review dialog")
        before = state(page)["audit"]
        page.keyboard.press("Escape")
        dialog.wait_for(state="hidden")
        check(state(page)["audit"] == before, "closing the dialog signed the exception")
        check(state(page)["pending"], "the exception closed without a signature")
        page.locator("#next").click()
        dialog.wait_for(state="visible")
    page.locator("#sig-reason").select_option(index=1)
    page.locator("#sign-submit").click()
    dialog.wait_for(state="hidden")
    after = state(page)
    check(after["pending"] is None, "signature still open")
    check(PASSWORD not in json.dumps(after), "password retained in state")
    check(PASSWORD not in page.evaluate("JSON.stringify(sessionStorage)"), "password retained in storage")
    return after


def play_to_ready(page, keyboard=False):
    signed = False
    for _ in range(40):
        current = state(page)
        if current["status"] == "ready" and current["beat"] == "summary":
            return current
        if current["pending"]:
            sign_open(page, keyboard=keyboard and not signed)
            signed = True
        else:
            advance(page)
    raise AssertionError("staging run did not become ready")


def scene_pixels(page):
    canvas = page.locator("#cleanroom-3d")
    canvas.wait_for(state="visible", timeout=30000)
    snapshot = page.evaluate("demo.scene3d()")
    check(snapshot["ready"] and snapshot["view"] == "3d", f"3D scene failed to become ready: {snapshot}")
    png = base64.b64encode(canvas.screenshot(timeout=30000)).decode("ascii")
    deviation = page.evaluate("""png => {
        const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
        return createImageBitmap(new Blob([bytes], {type: "image/png"})).then(bitmap => {
            const sample = document.createElement("canvas");
            sample.width = 80;
            sample.height = 48;
            const context = sample.getContext("2d");
            const w = bitmap.width, h = bitmap.height;
            context.drawImage(bitmap, w * 0.1, h * 0.1, w * 0.8, h * 0.8, 0, 0, 80, 48);
            bitmap.close();
            const pixels = context.getImageData(0, 0, 80, 48).data;
            let sum = 0, squares = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                const luma = 0.2126*pixels[i] + 0.7152*pixels[i+1] + 0.0722*pixels[i+2];
                sum += luma;
                squares += luma * luma;
            }
            const count = pixels.length / 4;
            return Math.sqrt(Math.max(0, squares/count - (sum/count)**2));
        });
    }""", png)
    check(deviation > 8, f"3D canvas looks blank (luminance standard deviation {deviation:.2f})")
    return deviation


def check_2d(page):
    check(page.locator("#floor-graphic svg").is_visible()
          and not page.locator("#cleanroom-3d").is_visible()
          and page.evaluate("demo.scene3d().view") == "2d", "2D fallback floor or state is missing")


def scene_views(page, origin):
    page.set_viewport_size({"width": 1280, "height": 800})
    page.goto(origin + "/?fast=1&view=3d")
    deviation = scene_pixels(page)
    dock = page.evaluate("demo.scene3d().robotPose")
    until(page, lambda s: s["pose"]["stop"] == "rack", "warehouse approach")
    rack = page.evaluate("demo.scene3d().robotPose")
    until(page, lambda s: s["pose"]["stop"] == "airlock", "prep-room placement")
    staged = page.evaluate("demo.scene3d().robotPose")
    check(dock != rack and rack != staged and dock != staged, "3D robot did not move between dock, rack and prep room")
    page.locator("#reset").click()
    restored = page.evaluate("demo.scene3d()")
    check(restored["ready"] and restored["robotPose"] == dock, "reset did not restore the dock pose")
    plan = page.locator("#floor-plan-toggle")
    perspective = page.locator("#floor-dimension")
    plan.press("Enter")
    check_2d(page)
    perspective.press("Enter")
    page.locator("#cleanroom-3d").wait_for(state="visible", timeout=30000)
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(origin + "/?fast=1")
    check_2d(page)
    check(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "mobile plant view overflows")
    page.goto((SITE / "index.html").as_uri())
    page.locator("#floor-view-note").wait_for(state="visible")
    check("server" in page.locator("#floor-view-note").inner_text().lower(), "file fallback lacks server note")
    check_2d(page)
    page.set_viewport_size({"width": 1440, "height": 960})
    page.goto(origin + "/?fast=1&view=2d")
    check_2d(page)
    print(f"PASS desktop 3D pixels (luminance SD {deviation:.2f}), three-stop drive, mobile and file fallback")


def assert_story(page, current):
    text = page.locator("#mes-panel").inner_text()
    check("PO-44021" in text and "Product X drug substance" in text, "ERP order is not on the summary path")
    check("Ready to start" in text, "batch did not become ready to start")
    check(current["trips"] == 3, f"expected 3 robot trips, saw {current['trips']}")
    check(current["staged"] == ["media", "buffer", "kit"], "staged materials are incomplete")
    check(len([row for row in current["audit"] if row["action"] == "Round trip completed"]) == 3, "trip records missing")
    failed = [row for row in current["audit"] if row["action"] == "FEFO check failed"]
    check(len(failed) == 1 and "LOT-B2411" in failed[0]["newValue"] and "LOT-B2208" in failed[0]["oldValue"],
          "trip 2 did not record the newer-lot FEFO miss")
    check(any(row["action"] == "FEFO check passed" and "LOT-B2208" in row["newValue"] for row in current["audit"]),
          "the FEFO lot was not scanned after the exception")
    check(any(row["action"] == "Exception signed" and row["actor"] == REVIEWER for row in current["audit"]),
          "the exception has no signature")
    passed = [row for row in current["audit"] if row["outcome"] == "pass"]
    shown = page.locator("#story-body").inner_text()
    check(str(len(passed)) in shown and str(current["storyChecks"]) == str(len(passed)),
          "summary check count does not match the audit")
    check("SAP" not in page.locator("body").inner_text(), "a vendor name appeared in the story")
    check(page.locator("#flow-bar [data-stage='ready']").get_attribute("aria-current") == "step",
          "flow bar did not reach Batch ready")
    principles = {tag for row in current["audit"] for tag in row["tags"]}
    check(principles == PRINCIPLES, f"ALCOA+ principles drifted: {principles ^ PRINCIPLES}")
    csv_text = page.evaluate("demo.auditCsv()")
    check(PASSWORD not in csv_text, "password leaked into CSV")
    rows = list(csv.reader(io.StringIO(csv_text, newline=""), strict=True))
    check(rows[0][-1] == "outcome" and len(rows) == len(current["audit"]) + 1, "CSV shape is wrong")
    page.locator("#lens-toggle").click()
    check(page.locator("#audit-body .principle:visible").count() > 0, "ALCOA+ lens showed nothing")
    page.locator("#lens-toggle").click()
    check(page.locator("#audit-body .principle:visible").count() == 0, "ALCOA+ lens stayed on")
    check(page.locator("#show-audit").get_attribute("href") == "#audit-section", "summary has no audit link")
    page.locator("#show-audit").click()
    check(page.evaluate("location.hash") == "#audit-section", "audit link did not target the trail")


def full_run(page, origin):
    page.set_viewport_size({"width": 1440, "height": 960})
    page.goto(origin + "/?fast=1&view=2d")
    banner = page.locator(".banner")
    check(banner.is_visible() and "Prototype for illustration, not a validated system" in banner.inner_text(),
          "prototype banner is missing")
    floor, story = (page.locator(selector).bounding_box() for selector in ("#floor-panel", "#mes-panel"))
    check(floor["x"] + floor["width"] <= story["x"] + 1, "desktop panels are not side by side")
    page.locator("#auto-play").click()
    page.locator("#signature-dialog").wait_for(state="visible", timeout=20000)
    check(page.locator("#auto-play").get_attribute("aria-pressed") == "true", "auto-play did not start")
    current = sign_open(page, keyboard=True)
    check(current["status"] == "active", "signing the FEFO exception did not resume the trips")
    # Auto-play continues after the signature and should reach the summary.
    page.locator("#run-status").wait_for(state="visible")
    for _ in range(40):
        if state(page)["beat"] == "summary":
            break
        page.wait_for_timeout(200)
    if page.locator("#auto-play").get_attribute("aria-pressed") == "true" and state(page)["beat"] != "summary":
        page.locator("#auto-play").click()
    current = state(page)
    if current["beat"] != "summary":
        current = play_to_ready(page)
    check(current["beat"] == "summary" and current["status"] == "ready", "auto-play did not finish the staging run")
    assert_story(page, current)
    page.locator("#arch-toggle").click()
    arch = page.locator("#architecture-graphic").inner_text()
    check("Scheduler" in arch and "ERP" in arch and "ISA-95" in arch, "architecture view lost the upper layers")
    page.locator("#map-toggle").click()
    page.locator("#fault-expired-material").click()
    sign_open(page)
    check(state(page)["status"] == "ready", "optional expired case left the batch unready")
    check(any(row["action"] == "Expiry check failed" for row in state(page)["audit"]), "expired case was not recorded")
    page.locator("#fault-robot-stuck").click()
    sign_open(page)
    page.locator("#fault-clock-drift").click()
    check(any("420" in row["newValue"] for row in state(page)["audit"]),
          "clock drift was not seven minutes")
    sign_open(page)
    check(state(page)["status"] == "ready", "optional cases cleared the ready state")
    for width in (390, 320):
        page.set_viewport_size({"width": width, "height": 844})
        floor, story = (page.locator(selector).bounding_box() for selector in ("#floor-panel", "#mes-panel"))
        check(floor["y"] + floor["height"] <= story["y"] + 1, "mobile panels failed to stack")
        check(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"page overflows at {width}px")
    print("PASS eight-stage staging run, 3 trips, FEFO sign-off, optional exceptions and CSV")


def architecture_motion(page, origin):
    for preference in ("no-preference", "reduce"):
        page.emulate_media(reduced_motion=preference)
        page.goto(origin)
        page.locator("#arch-toggle").click()
        result = page.evaluate("""() => {
            let text = "", count = 0;
            for (let i = 0; i < 8; i++) {
                demo.next();
                const diagram = document.querySelector('#architecture-graphic');
                text = diagram.querySelector('.pf-message').textContent;
                count = diagram.getAnimations({subtree: true}).length;
                if (text.includes("ISA-95")) break;
            }
            return [text, count];
        }""")
        text, count = result
        check("ISA-95" in text, f"architecture missed the ISA-95 message: {text}")
        check((count > 0) == (preference == "no-preference"), f"packet animation ignored {preference}")
    print("PASS architecture motion and reduced motion")


@contextmanager
def chromium(origin, *, webgl=True):
    launch_args = (["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
                   if webgl else ["--disable-gpu", "--disable-webgl"])
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=launch_args)
        print(f"Browser: Chromium {browser.version} (Python Playwright bindings)", flush=True)
        context = browser.new_context(viewport={"width": 1440, "height": 960},
                                      accept_downloads=True, service_workers="block")
        external, errors = [], []
        local = urlsplit(origin)

        def route(request_route):
            url = urlsplit(request_route.request.url)
            site_file = request_route.request.url.startswith(SITE.as_uri() + "/")
            if (url.scheme, url.netloc) != (local.scheme, local.netloc) and not site_file:
                external.append(request_route.request.url)
                request_route.abort()
            else:
                request_route.continue_()

        context.route("**/*", route)
        page = context.new_page()
        page.set_default_timeout(8000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
        page.on("websocket", lambda ws: external.append(ws.url))
        yield page
        check(not external, f"unexpected network requests: {external}")
        check(not errors, f"uncaught browser errors: {errors}")
        context.close()
        browser.close()


def run():
    with preview() as origin, chromium(origin) as page:
        scene_views(page, origin)
        full_run(page, origin)
        architecture_motion(page, origin)
    with preview() as origin, chromium(origin, webgl=False) as page:
        page.goto(origin + "/?fast=1&view=3d")
        page.locator("#floor-view-note:text-matches('webgl', 'i')").wait_for(state="visible", timeout=30000)
        check_2d(page)
        final = play_to_ready(page)
        check(final["trips"] == 3 and final["status"] == "ready", "story failed with WebGL disabled")
        print("PASS disabled WebGL fallback and full staging run")
    print("PASS reset, mobile layout, zero external requests and zero browser exceptions")


if __name__ == "__main__":
    run()
