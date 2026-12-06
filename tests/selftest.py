"""Exercise the material-staging run in Chromium. Run with python tests/selftest.py."""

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


def halt(page):
    page.evaluate("""() => {
        const button = document.getElementById("auto-play");
        if (button.getAttribute("aria-pressed") === "true") button.click();
        demo.reset();
    }""")


def advance(page):
    result = page.evaluate("demo.next()")
    check(result["ok"], f"demo.next failed: {result.get('error')}")
    return state(page)


def release_staging(page):
    button = page.locator("#release-staging")
    button.wait_for(state="visible", timeout=20000)
    current = state(page)
    check(current["pose"]["stop"] == "dock", "robot left the dock before release")
    check(not any(row["action"] == "Mission sent to fleet" for row in current["audit"]),
          "mission was sent before the staging order was released")
    check(page.locator("#release-user").input_value() == REVIEWER, "release user was not pre-filled")
    check(page.locator("#release-password").input_value() == PASSWORD, "release password was not pre-filled")
    check(page.locator("#release-password").get_attribute("type") == "password", "release password is not masked")
    check(page.locator("#release-meaning").input_value() == "Staging order released", "release meaning is wrong")
    button.click()
    released = state(page)
    check(released["pending"] is None, "staging release did not clear")
    check(any(row["action"] == "Staging order released" and row["meaning"] == "Staging order released"
              for row in released["audit"]), "staging release was not recorded")
    check(PASSWORD not in json.dumps(released), "release password retained in state")


def until(page, predicate, description):
    for _ in range(80):
        current = state(page)
        if predicate(current):
            return current
        check(current["status"] != "ready", f"finished before {description}")
        if current["pending"]:
            if current["pending"]["type"] == "release":
                release_staging(page)
                continue
            raise AssertionError(f"signature blocked {description}")
        advance(page)
    raise AssertionError(f"never reached {description}")


def scene_pixels(page):
    canvas = page.locator("#cleanroom-3d")
    canvas.wait_for(state="visible", timeout=30000)
    snapshot = page.evaluate("demo.scene3d()")
    check(snapshot["ready"] and snapshot["view"] == "3d", f"3D scene failed to become ready: {snapshot}")
    import base64
    png = base64.b64encode(canvas.screenshot(timeout=30000)).decode("ascii")
    deviation = page.evaluate("""png => {
        const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
        return createImageBitmap(new Blob([bytes], {type: "image/png"})).then(bitmap => {
            const sample = document.createElement("canvas");
            sample.width = 80; sample.height = 48;
            const context = sample.getContext("2d");
            const w = bitmap.width, h = bitmap.height;
            context.drawImage(bitmap, w * 0.1, h * 0.1, w * 0.8, h * 0.8, 0, 0, 80, 48);
            bitmap.close();
            const pixels = context.getImageData(0, 0, 80, 48).data;
            let sum = 0, squares = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                const luma = 0.2126*pixels[i] + 0.7152*pixels[i+1] + 0.0722*pixels[i+2];
                sum += luma; squares += luma * luma;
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
    halt(page)
    dock = page.evaluate("demo.scene3d().robotPose")
    until(page, lambda s: s["pose"]["stop"] == "rack", "warehouse approach")
    rack = page.evaluate("demo.scene3d().robotPose")
    until(page, lambda s: s["pose"]["stop"] == "airlock", "prep-room placement")
    staged = page.evaluate("demo.scene3d().robotPose")
    check(dock != rack and rack != staged and dock != staged, "3D robot did not move between dock, rack and prep room")
    page.locator("#reset").click()
    page.locator("#auto-play").click()
    restored = page.evaluate("demo.scene3d()")
    check(restored["ready"] and restored["robotPose"] == dock, "restart did not restore the dock pose")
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
    print(f"PASS desktop 3D pixels (luminance SD {deviation:.2f}), drive, mobile and file fallback")


def sign_expired(page):
    dialog = page.locator("#signature-dialog")
    dialog.wait_for(state="visible", timeout=20000)
    check(page.locator("#sig-title").inner_text() == "Human intervention required", "intervention modal missing")
    check(page.locator("#sig-user").input_value() == REVIEWER, "reviewer id was not pre-filled")
    check(page.locator("#sig-password").input_value() == PASSWORD, "demo password was not pre-filled")
    check(page.locator("#sig-password").get_attribute("type") == "password", "password is not masked")
    check("AI-suggested" in page.locator("#reason-button").inner_text(), "AI suggestion was not pre-selected")
    check("LOT-K1099" in page.locator("#sig-suggestion").inner_text()
          and "LOT-K3302" in page.locator("#sig-suggestion").inner_text(), "AI rationale is missing")
    check(not page.locator("#sign-submit").is_disabled(), "Sign was disabled for the AI-suggested reason")
    check(page.locator("#alarm").is_visible(), "expired alarm banner is hidden")
    panel = page.locator("#exceptions").inner_text()
    check("Open" in panel and "High" in panel and "Trip 3" in panel, "exceptions panel did not open the expiry")
    page.locator("#reason-button").click()
    page.locator("#reason-list").wait_for(state="visible")
    page.locator("[data-reason='OTHER']").click()
    check(page.locator("#other-field").is_visible(), "Other did not reveal a free-text box")
    check(page.locator("#sign-submit").is_disabled(), "Sign enabled for an empty Other reason")
    page.locator("#sig-text").fill("Label date does not match the drum stamp.")
    check(not page.locator("#sign-submit").is_disabled(), "Sign stayed disabled after the Other text")
    page.locator("#reason-button").click()
    page.locator("[data-reason='EXPIRED_REJECT']").click()
    check(page.locator("#other-field").is_hidden(), "free-text stayed open after leaving Other")
    check(not page.locator("#sign-submit").is_disabled(), "Sign stayed disabled after a listed reason")
    page.locator("#sign-submit").click()
    dialog.wait_for(state="hidden")
    after = state(page)
    check(after["pending"] is None, "signature still open")
    check(PASSWORD not in json.dumps(after), "password retained in state")
    closed = after["exceptions"][-1]
    check(closed["status"] == "Signed and closed" and closed["signer"] == REVIEWER, "exception was not signed and closed")
    signed = [row for row in after["audit"] if row["action"] == "Exception signed"]
    check(signed and "AI-suggested" in signed[-1]["newValue"] and "human-confirmed" in signed[-1]["newValue"],
          "the audit did not record an AI-suggested reason confirmed by the reviewer")


def full_run(page, origin):
    page.set_viewport_size({"width": 1440, "height": 960})
    page.goto(origin + "/?fast=1&view=2d")
    check(page.locator(".banner").count() == 0, "the prototype banner is still on the page")
    check("Prototype for illustration" not in page.locator("body").inner_text(), "prototype wording is still on the page")
    check("Fictional materials, people and records." in page.locator("footer").inner_text(), "fictional footer is missing")
    check("MES x Robotics: Material Staging" in page.locator("h1").inner_text(), "title was not updated")
    check("lights-out" not in page.locator("body").inner_text().lower(), "lights-out wording is still on the page")
    check(page.locator("#auto-play").get_attribute("aria-pressed") == "true", "the run did not start on load")
    release_staging(page)
    check(page.locator("#next").count() == 0 and page.locator("#lens-toggle").count() == 0, "Next or the ALCOA lens is still on the page")
    floor, story = (page.locator(selector).bounding_box() for selector in ("#floor-panel", "#mes-panel"))
    check(floor["x"] + floor["width"] <= story["x"] + 1, "desktop panels are not side by side")
    sign_expired(page)
    for _ in range(40):
        if state(page)["beat"] == "summary":
            break
        page.wait_for_timeout(200)
    current = state(page)
    check(current["beat"] == "summary" and current["status"] == "ready", "the run did not reach Batch ready")
    check(current["trips"] == 3 and current["staged"] == ["media", "buffer", "kit"], "three materials were not staged")
    check(not any(row["action"] == "FEFO check failed" for row in current["audit"]), "the FEFO miss is still on the main path")
    failed = [row for row in current["audit"] if row["action"] == "Expiry check failed"]
    check(len(failed) == 1 and "2026-11-15" in failed[0]["newValue"] and "LOT-K1099" in failed[0]["newValue"],
          "the third pick did not record the expired lot")
    check(any(row["action"] == "Expired container quarantined" for row in current["audit"]), "expired container was not quarantined")
    locations = [row["newValue"] for row in current["audit"] if row["action"] == "Location ID scanned"]
    check(any("STG-PT-01" in value for value in locations), "staging location STG-PT-01 was not scanned")
    check(any("REJ-01" in value for value in locations), "reject location REJ-01 was not scanned")
    check(any(row["action"] == "Destination check passed" for row in current["audit"]), "destination check was not recorded")
    check(any(row["action"] == "FEFO check passed" and "LOT-K3302" in row["newValue"] for row in current["audit"]),
          "the replacement lot was not scanned")
    passed = [row for row in current["audit"] if row["outcome"] == "pass"]
    shown = page.locator("#story-body").inner_text()
    check("Ready to start" in shown and str(len(passed)) in shown and "1" in shown, "summary counts are wrong")
    check(str(current["storyChecks"]) == str(len(passed)), "summary check count does not match the audit")
    check("SAP" not in page.locator("body").inner_text() and "GSK" not in page.locator("body").inner_text(),
          "a banned name appeared")
    panel = page.locator("#exceptions").inner_text()
    check("Signed and closed" in panel and REVIEWER in panel, "the closed exception is missing from the panel")
    check(page.locator("#alarm").is_hidden(), "the alarm stayed up after the signature")
    csv_text = page.evaluate("demo.auditCsv()")
    check(PASSWORD not in csv_text, "password leaked into CSV")
    rows = list(csv.reader(io.StringIO(csv_text, newline=""), strict=True))
    check(len(rows) == len(current["audit"]) + 1, "CSV row count is wrong")
    page.locator("#arch-toggle").click()
    arch = page.locator("#architecture-graphic").inner_text()
    check("Scheduler" in arch and "ERP" in arch and "ISA-95" in arch, "architecture view lost the upper layers")
    for width in (390, 320):
        page.set_viewport_size({"width": width, "height": 844})
        floor, story = (page.locator(selector).bounding_box() for selector in ("#floor-panel", "#mes-panel"))
        check(floor["y"] + floor["height"] <= story["y"] + 1, "mobile panels failed to stack")
        check(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"page overflows at {width}px")
    print("PASS automatic staging, expired third pick, signed exception and Batch ready")


def architecture_motion(page, origin):
    for preference in ("no-preference", "reduce"):
        page.emulate_media(reduced_motion=preference)
        page.goto(origin)
        halt(page)
        page.locator("#arch-toggle").click()
        result = page.evaluate("""() => {
            let text = "", count = 0;
            for (let i = 0; i < 8; i++) {
                demo.next();
                const diagram = document.querySelector("#architecture-graphic");
                text = diagram.querySelector(".pf-message").textContent;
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


def collision_audit(page, origin):
    page.set_viewport_size({"width": 1280, "height": 800})
    page.goto(origin + "/?fast=1&view=3d")
    page.locator("#cleanroom-3d").wait_for(state="visible", timeout=30000)
    report = page.evaluate("() => window.cleanroomView.collisionAudit()")
    check(report and report["ok"] and report["hits"] == 0,
          f"robot or container intersects static geometry: {report}")
    print(f"PASS collision audit: {report['samples']} samples, {report['hits']} hits, clearance {report['clearance']} m")
    return report


def run():
    with preview() as origin, chromium(origin) as page:
        collision_audit(page, origin)
        scene_views(page, origin)
        full_run(page, origin)
        architecture_motion(page, origin)
    with preview() as origin, chromium(origin, webgl=False) as page:
        page.goto(origin + "/?fast=1&view=3d")
        page.locator("#floor-view-note:text-matches('webgl', 'i')").wait_for(state="visible", timeout=30000)
        check_2d(page)
        release_staging(page)
        sign_expired(page)
        for _ in range(40):
            if state(page)["beat"] == "summary":
                break
            page.wait_for_timeout(200)
        final = state(page)
        check(final["trips"] == 3 and final["status"] == "ready", "story failed with WebGL disabled")
        print("PASS disabled WebGL fallback and automatic staging run")
    print("PASS mobile layout, zero external requests and zero browser exceptions")


if __name__ == "__main__":
    run()
