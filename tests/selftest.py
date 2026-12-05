"""Exercise the static walkthrough in Chromium. Run with python tests/selftest.py."""

import base64
import csv
import io
import json
import sys
from contextlib import contextmanager
from datetime import datetime, timedelta
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit


SITE = Path(__file__).resolve().parents[1] / "site"
OPERATOR = "op.visitor"
QA = "qa.reviewer"
PASSWORD = "only-for-this-selftest"
FINAL_TEXT = 'Reviewed the evidence, marked "accepted".\nRetained the original entry.'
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


def call(page, name, *args):
    result = page.evaluate("([name, args]) => demo[name](...args)", [name, args])
    check(result["ok"], f"demo.{name} failed: {result.get('error')}")
    return state(page)


def evidence(current, action):
    rows = [row for row in current["audit"] if row["action"] == action]
    check(rows, f"no audit entry for {action!r}")
    return rows[-1]


def signature_data(current, decision="approve"):
    pending = current["pending"]
    return {
        "userId": QA if pending["role"] == "qa" else OPERATOR,
        "reason": pending["reasons"][0],
        "meaning": pending["meaning"],
        "password": PASSWORD,
        "decision": decision,
        "text": FINAL_TEXT,
    }


def sign_in_ui(page, current, test_keyboard=False, decision="approve"):
    dialog = page.locator("#signature-dialog")
    dialog.wait_for(state="visible")
    if test_keyboard:
        for key in ["Shift+Tab"] * 12 + ["Tab"] * 12:
            page.keyboard.press(key)
            check(dialog.evaluate("el => el.contains(document.activeElement)"), "focus escaped modal")
        before = current["audit"]
        page.keyboard.press("Escape")
        dialog.wait_for(state="hidden")
        check(state(page)["audit"] == before, "dismissal altered evidence")
        check(page.locator("#step-button").evaluate("el => el === document.activeElement"),
              "Escape did not return focus to the step action")
        page.keyboard.press("Enter")
        dialog.wait_for(state="visible")
    values = signature_data(current, decision)
    page.locator("#sig-user").fill(values["userId"])
    page.locator("#sig-reason").select_option(values["reason"])
    check(page.locator("#sig-meaning").input_value() == values["meaning"], "wrong signature meaning displayed")
    if current["pending"]["type"] == "exception":
        page.locator("#sig-decision").select_option(decision)
    if current["pending"]["type"] == "draft":
        page.locator("#sig-text").fill(FINAL_TEXT)
    check(page.locator("#sig-password").get_attribute("type") == "password", "unmasked password")
    page.locator("#sig-password").fill(PASSWORD)
    page.locator("#sig-password").press("Enter")
    dialog.wait_for(state="hidden")
    after = state(page)
    check(after["pending"] is None, "signature remained outstanding")
    check(PASSWORD not in json.dumps(after), "password retained in state")
    check(PASSWORD not in page.evaluate("JSON.stringify(sessionStorage)"), "password retained in tab storage")
    return after


def happy_path(page):
    banner = page.locator(".banner")
    check(banner.is_visible() and "Prototype for illustration, not a validated system" in banner.inner_text(),
          "prototype banner is missing")
    floor, mes = (page.locator(selector).bounding_box() for selector in ("#floor-panel", "#mes-panel"))
    check(floor["x"] + floor["width"] <= mes["x"] + 1, "desktop panels are not side by side")
    page.locator("#operator").fill(OPERATOR)
    page.locator("#start-order button[type=submit]").click()
    check(state(page)["completed"] == [1], "material check did not complete")
    page.locator("#lens-toggle").click()
    check(page.locator("#audit-body .principle:visible").count() > 0, "lens failed to show principles")
    page.locator("#lens-toggle").click()
    check(page.locator("#audit-body .principle:visible").count() == 0, "lens failed to hide principles")
    page.locator("#arch-toggle").click()
    architecture = page.locator("#architecture-graphic")
    check(architecture.is_visible(), "architecture diagram missing")
    seen = {1}
    keyboard_tested = False
    for _ in range(32):
        current = state(page)
        seen.add(current["step"])
        if current["status"] == "complete":
            break
        if current["pending"]:
            sign_in_ui(page, current, test_keyboard=not keyboard_tested)
            keyboard_tested = True
        else:
            page.locator("#step-button").click()
    current = state(page)
    check(current["status"] == "complete" and seen == set(range(1, 10)), "all nine steps must be visited")
    check(set(current["completed"]) == set(range(1, 10)), "incomplete happy-path steps")
    check(current["locked"] and page.evaluate("!!demo.retrieve()"), "locked record cannot be retrieved")
    check(current["draft"] and current["finalSummary"] == FINAL_TEXT, "draft/final evidence missing")
    order = current["order"]
    issued = evidence(current, "Transport order created")
    check(issued["utc"] == order["createdUtc"] and issued["actor"] == "MES-01"
          and datetime.fromisoformat(order["dueUtc"]) > datetime.fromisoformat(order["createdUtc"]),
          "transport order lacks an authoritative issue time or a future deadline")
    for field in ("material", "lot", "quantity", "source", "destination", "dueUtc"):
        check(order[field] and order[field] in issued["newValue"], f"issued order omitted {field}")
    eligibility = evidence(current, "Robot eligibility verified")
    check(eligibility["actor"] == "FLEET-01"
          and all(term in eligibility["newValue"].lower() for term in ("battery", "calibration", "maintenance")),
          "fleet qualification omitted a required check")
    receipt = evidence(current, "Custody acknowledged")
    handover = evidence(current, "Pass-through checks recorded")
    check(order["lot"] in handover["newValue"] and "kg" in handover["newValue"]
          and receipt["actor"] == OPERATOR and receipt["oldValue"] == "AMR-01" and receipt["link"] == handover["id"],
          "signed booth handover lost lot, weight, custody or its linked check")
    verify_handover_position(page, "Airlock")
    verify_audit(page, current)
    page.locator("#arch-toggle").click()
    check(not architecture.is_visible(), "architecture control did not hide its diagram")
    verify_retention(page, current)
    print("PASS nine-step walkthrough, release check, e-signatures, keyboard focus, architecture and ALCOA+ lens")


def verify_audit(page, current):
    entries = current["audit"]
    sequences = [row["seq"] for row in entries]
    check(sequences == list(range(1, len(entries) + 1)), "audit sequence gap")
    check(all(row["actor"] and row["utc"] and row["local"] and row["tags"] for row in entries),
          "incomplete audit record")
    check(all(set(row["tags"]) <= PRINCIPLES for row in entries), "unknown ALCOA+ principle")
    check({tag for row in entries for tag in row["tags"]} == PRINCIPLES, "missing ALCOA+ principle")
    utc_times = [datetime.fromisoformat(row["utc"]) for row in entries]
    local_times = [datetime.fromisoformat(row["local"]) for row in entries]
    check(all(utc.utcoffset() == timedelta(0) and local.utcoffset() == timedelta(hours=8)
              and utc == local for utc, local in zip(utc_times, local_times)),
          "local and UTC timestamps do not describe the same server instant")
    check(utc_times == sorted(utc_times), "authoritative timestamps moved backwards")
    check(page.evaluate("demo.state().audit.every(e => Object.isFrozen(e) && Object.isFrozen(e.tags))"),
          "audit entry or its principle tags can be modified")
    dom_rows = page.locator("#audit-body tr[data-seq]")
    table_rows = dom_rows.evaluate_all("""rows => rows.map(row => ({
        seq: Number(row.dataset.seq), text: row.textContent,
        timestamps: Array.from(row.querySelectorAll('time'), t => t.dateTime),
        tags: Array.from(row.querySelectorAll('.principle'), e => e.textContent)
    }))""")
    check([row["seq"] for row in table_rows] == sequences, "audit table and engine have different sequences")
    for rendered, entry in zip(table_rows, entries):
        check(rendered["timestamps"] == [entry["utc"], entry["local"]] and rendered["tags"] == entry["tags"],
              f"rendered times or principles differ for {entry['id']}")
        fields = ("id", "actor", "action", "oldValue", "newValue", "reason", "meaning", "link")
        check(all(entry[key] in rendered["text"] for key in fields if entry[key]),
              f"missing audit evidence in the table for {entry['id']}")
    csv_text = page.evaluate("demo.auditCsv()")
    check(PASSWORD not in csv_text, "password leaked into CSV")
    rows = list(csv.reader(io.StringIO(csv_text, newline=""), strict=True))
    check(len(rows) == len(entries) + 1 and len(set(rows[0])) == len(rows[0]), "CSV header/row count invalid")
    check(set(rows[0]) == set(entries[0]), "CSV header omits audit fields")
    for cells, entry in zip(rows[1:], entries):
        expected = [" | ".join(entry[key]) if key == "tags" else str(entry[key]) for key in rows[0]]
        check(cells == expected, f"CSV values differ from audit entry {entry['id']}")
    check(any(FINAL_TEXT in cell for row in rows for cell in row), "quoted multiline review failed CSV round-trip")
    if hasattr(page, "expect_download"):
        with page.expect_download() as incoming:
            page.locator("#export").click()
        download = incoming.value
        name, content = download.suggested_filename, download.path().read_bytes().decode("utf-8-sig")
    else:
        name, content = page.request("downloadCsv")
    check(name.lower().endswith(".csv"), "unexpected download name")
    check(content.removeprefix("\ufeff") == csv_text, "CSV download differs from API")
    print(f"PASS frozen audit entries, {len(entries)} CSV rows, full download and multiline quoting")


def verify_retention(page, current):
    record = page.evaluate("demo.retrieve()")
    lock = evidence(current, "Batch record locked")
    draft = evidence(current, "Draft summary retained")
    final = evidence(current, "Final summary signed")
    check(record["entries"] == current["audit"][:lock["seq"]], "draft changed the locked batch snapshot")
    check(record["archive"]["entryIds"] == [e["id"] for e in record["entries"]], "archive index mismatch")
    check(record["addendum"]["draft"] == draft["newValue"] and record["addendum"]["final"] == FINAL_TEXT
          and final["link"] == draft["id"], "reviewed addendum lost its original draft")
    page.reload()
    check(page.evaluate("demo.retrieve()") == record and state(page)["audit"] == current["audit"],
          "reloading the tab lost locked evidence or its signed addendum")
    page.locator("#archive-details > summary").click()
    page.locator("#archive-content dl").wait_for(state="visible")
    check(FINAL_TEXT in page.locator("#archive-content").text_content(), "retrieved addendum missing in UI")
    print("PASS retrieval after reload, unchanged locked batch and linked signed addendum")


def until(page, condition, description):
    for _ in range(32):
        current = state(page)
        if condition(current):
            return current
        check(current["status"] not in {"complete", "rejected"}, f"terminated before {description}")
        if current["pending"]:
            call(page, "sign", signature_data(current))
        else:
            call(page, "step")
    raise AssertionError(f"never reached {description}")


def clear(page):
    page.locator("#reset").click()
    current = state(page)
    check(current["status"] == "idle" and current["step"] == 1 and not current["audit"]
          and not current["completed"] and not current["armed"] and not current["locked"],
          "reset left stale state")
    check(page.locator("#audit-body tr[data-seq]").count() == 0, "reset left audit rows")
    check(page.evaluate("demo.retrieve() === null"), "reset left a retrievable archive")


def material_guards(page):
    for record, reason in (("unreleased", "RELEASE_PENDING"), ("unassigned", "BATCH_MISMATCH")):
        clear(page)
        page.locator("#material").select_option(record)
        page.locator("#start-order button[type=submit]").click()
        current = state(page)
        check(current["pending"]["type"] == "exception" and not current["completed"] and not current["order"],
              f"{record} material progressed past initial check")
        check(evidence(current, "Material check blocked")["reason"] == reason, f"missing {record} reason")
        sign_in_ui(page, current, decision="reject")
    print("PASS unreleased and unassigned material blocked before dispatch")


def inspect_issue_in_audit(page, issue, linked_entry):
    selector = f"#audit-{issue['entryId']} details.audit-evidence"
    summary = page.locator(selector + " > summary")
    summary.press("Enter")
    panel = page.locator(selector)
    check(panel.evaluate("el => el.open"), "original evidence did not open with the keyboard")
    text = panel.inner_text()
    check(issue["expected"] in text and issue["observed"] in text, "audit lost the original comparison")
    if issue["imageRef"]:
        check(issue["imageRef"] in text and page.locator(selector + " canvas").is_visible(),
              "audit lost the original scan image or reference")
    link = page.locator(selector + f' a[href="#audit-{linked_entry["id"]}"]')
    link.press("Enter")
    check(page.locator("#audit-" + linked_entry["id"]).evaluate("el => el === document.activeElement"),
          "following a linked action did not focus its audit row")
    summary.press("Enter")


def verify_replacement(page, held, signed, disposition, decision):
    original, revised = held["order"], signed["order"]
    check(signed["step"] == 4 and 4 not in signed["completed"],
          "QA disposition bypassed the fresh pick check")
    check(revised["id"] == original["id"] and revised["revision"] == original["revision"] + 1
          and revised["source"] != original["source"], "replacement did not revise the current pickup source")
    check(original["source"] in evidence(signed, "Transport order created")["newValue"],
          "replacement lost the originally ordered pickup source")
    rerouted = decision == "reroute"
    amendment = evidence(signed, "Transport order revised")
    assignment = evidence(signed, "Replacement pick routed" if rerouted else "Replacement task assigned")
    check(amendment["link"] == disposition["id"] and amendment["actor"] == "MES-01"
          and assignment["link"] == amendment["id"] and original["source"] in assignment["oldValue"]
          and revised["source"] in assignment["newValue"], "replacement source change is missing from the trail")
    check(assignment["actor"] == ("FLEET-01" if rerouted else "MES-01"),
          "replacement assignment attributed to the wrong system")
    check(page.locator("#location").inner_text() == (revised["source"] if rerouted else original["source"]),
          "floor moved the robot to the wrong slot during recovery")
    page.locator("#order-details > summary").press("Enter")
    order_text = page.locator("#order-values").inner_text()
    check(revised["source"] in order_text, "displayed transport order still uses the held source")
    page.locator("#order-details > summary").press("Enter")
    page.locator("#step-button").click()
    checked = state(page)
    fresh = evidence(checked, "2D scan verified")
    check(fresh["actor"] == ("AMR-01" if rerouted else OPERATOR)
          and fresh["link"] == assignment["id"] and revised["source"] in fresh["newValue"]
          and held["exception"]["imageRef"] not in fresh["newValue"]
          and checked["step"] == 5, "fresh scan did not verify the replacement at the revised source")
    if not rerouted:
        custody = evidence(checked, "Verified container released to robot")
        check(custody["link"] == fresh["id"] and custody["actor"] == OPERATOR and "AMR-01" in custody["newValue"],
              "operator-assisted recovery lost its handoff to the robot")


def exception_path(page, fault, decision, at_scan=False):
    clear(page)
    if at_scan:
        call(page, "start", OPERATOR)
    page.locator(f"#fault-{fault}").click()
    if not at_scan:
        call(page, "start", OPERATOR)
    current = until(page, lambda s: s["pending"] and s["pending"]["type"] == "exception", "QA decision")
    original = evidence(current, "Scan mismatch" if fault == "wrong-lot" else
                        ("Scan expiry failure" if at_scan else "Material check blocked"))
    detail = current["exception"]
    check(detail["expected"] != detail["observed"], "exception lacks differing evidence")
    if at_scan or fault == "wrong-lot":
        check(detail["imageRef"], "scan exception is missing its image reference")
        check(page.locator("#sig-evidence canvas").is_visible() and
              detail["imageRef"] in page.locator("#sig-evidence").inner_text(), "original scan is absent from QA dialog")
    observed = page.locator("#sig-evidence").inner_text()
    check(detail["expected"] in observed and detail["observed"] in observed, "QA cannot see the original comparison")
    before = current["audit"]
    check(not page.evaluate("demo.step().ok") and state(page)["audit"] == before,
          "a held order progressed without a QA disposition")
    values = signature_data(current, decision)
    for changed in ({"password": ""}, {"userId": OPERATOR}, {"reason": ""}, {"meaning": ""}, {"decision": ""}):
        result = page.evaluate("args => demo.sign(args)", values | changed)
        check(not result["ok"] and state(page)["audit"] == before, "invalid signature changed evidence")
    signed = sign_in_ui(page, current, decision=decision)
    label = {"approve": "Exception approved", "reject": "Exception rejected", "reroute": "Exception rerouted"}
    disposition = evidence(signed, label[decision])
    check(signed["audit"][:len(before)] == before, "original exception evidence was changed")
    check(disposition["link"] == detail["entryId"] and disposition["reason"] == values["reason"]
          and disposition["actor"] == QA, "QA decision lacks linked evidence, signer or reason")
    check(original in signed["audit"], "original check disappeared")
    inspect_issue_in_audit(page, detail, disposition)
    if decision == "reject":
        check(signed["status"] == "rejected", "rejected record continued")
    else:
        if current["step"] == 4:
            verify_replacement(page, current, signed, disposition, decision)
        final = until(page, lambda s: s["status"] == "complete", "completion after QA decision")
        recheck = evidence(final, "2D scan verified" if at_scan or fault == "wrong-lot" else
                           "Material eligibility verified")
        # Recovery may include a replacement assignment and a second presentation
        # between the signed decision and the new material or scanner result.
        by_id = {row["id"]: row for row in final["audit"]}
        row = recheck
        while row["seq"] > disposition["seq"]:
            parent = by_id.get(row["link"])
            check(parent and parent["seq"] < row["seq"], "broken recovery evidence chain")
            row = parent
        check(row == disposition, "recheck does not trace back to the signed decision")
        if decision == "reroute":
            page.reload()
            inspect_issue_in_audit(page, detail, disposition)
            check(state(page)["order"] == final["order"], "reload restored the original pickup source")
    print(f"PASS {fault} at step {current['step']}: signed {decision}, original evidence reachable by keyboard")


def transit_fault(page, fault):
    clear(page)
    page.locator(f"#fault-{fault}").click()
    call(page, "start", OPERATOR)
    final = until(page, lambda s: s["status"] == "complete", f"completion after {fault}")
    if fault == "robot-stuck":
        verify_handover_position(page, "Corridor")
        halt = evidence(final, "Robot halted")
        task = evidence(final, "Manual task assigned")
        transfer = evidence(final, "Manual transfer performed")
        check(task["seq"] > halt["seq"] and task["reason"] and task["link"] == halt["id"]
              and transfer["link"] == task["id"] and transfer["actor"] == OPERATOR,
              "robot halt did not become a linked manual task completed by the operator")
    else:
        sample = evidence(final, "Robot clock reported")
        skew = evidence(final, "Clock skew detected")
        correction = evidence(final, "Server time confirmed")
        check(correction["actor"] == "MES-01" and correction["link"] == skew["id"] and correction["seq"] > skew["seq"],
              "clock discrepancy did not produce a linked correction")
        check(skew["link"] == sample["id"] and skew["actor"] == "MES-01" and sample["actor"] == "AMR-01"
              and correction["newValue"] == sample["utc"] and correction["oldValue"] == sample["newValue"]
              and sample["newValue"] != sample["utc"], "clock correction did not restore authoritative server time")
        drift = datetime.fromisoformat(sample["newValue"]) - datetime.fromisoformat(sample["utc"])
        check(drift == timedelta(seconds=420) and "420" in skew["newValue"],
              "reported clock skew disagrees with the simulated device and server times")
        related = page.evaluate("id => demo.relatedEntries(id).map(row => row.id)", skew["id"])
        check(sample["id"] in related and correction["id"] in related,
              "exception review omitted the original robot sample or the authoritative correction")
    print(f"PASS {fault}: exception retained, batch completed")


def verify_handover_position(page, robot_location):
    check(page.locator("#location").inner_text() == robot_location, "robot moved beyond its last waypoint")
    check(page.locator("#custody").inner_text() == "Booth 01", "confirmed custody is missing from booth")
    check("booth" in page.locator("#pf-manual-key").text_content().lower(),
          "plant floor lost the container after custody transfer")


def reset_views(page):
    clear(page)
    call(page, "start", OPERATOR)
    page.locator("#lens-toggle").click()
    page.locator("#arch-toggle").click()
    check(page.locator("#audit-body .principle:visible").count() and page.locator("#architecture-graphic").is_visible(),
          "both optional views must be active before reset")
    call(page, "reset")
    check(page.locator("#map-toggle").get_attribute("aria-pressed") == "true"
          and page.locator("#arch-toggle").get_attribute("aria-pressed") == "false"
          and page.locator("#lens-toggle").get_attribute("aria-pressed") == "false"
          and not page.locator("#architecture-graphic").is_visible() and page.locator("#floor-graphic").is_visible(),
          "API reset failed to restore the floor and lens controls")
    check(not page.locator("#audit-body tr[data-seq]").count(), "API reset left previous evidence on screen")
    page.reload()
    check(state(page)["status"] == "idle" and page.evaluate("demo.retrieve() === null"), "reset restored stale archive")


def architecture_motion(page, origin):
    # Inspect each transport event in the same browser turn that emitted it so a
    # slow test runner cannot miss a short animation. Compare the normal and
    # reduced-motion experiences on the ordinary URL, without the fast switch.
    for preference in ("no-preference", "reduce"):
        page.emulate_media(reduced_motion=preference)
        page.goto(origin)
        clear(page)
        page.locator("#arch-toggle").click()
        call(page, "start", OPERATOR)
        for protocol in ("VDA 5050", "MQTT", "OPC UA"):
            result = page.evaluate("""() => {
                demo.step();
                const diagram = document.querySelector('#architecture-graphic');
                const line = diagram.querySelector('[aria-live]').textContent;
                return [line, diagram.getAnimations({subtree: true}).length];
            }""")
            line, count = result
            check(protocol in line, f"message exchange missing {protocol}: {line}")
            check((count > 0) == (preference == "no-preference"), f"packet animation ignored {preference}")
    locked = until(page, lambda s: s["locked"], "lock before an optional summary")
    page.locator("#skip-draft").click()
    current = state(page)
    check(current["status"] == "complete" and not current["draft"] and not current["addendum"]
          and current["archive"] == locked["archive"], "optional draft cannot be skipped with the lock preserved")
    print("PASS live protocol packets, reduced motion and optional summary skip")


def scene_pixels(page):
    canvas = page.locator("#cleanroom-3d")
    canvas.wait_for(state="visible", timeout=30000)
    snapshot = page.evaluate("demo.scene3d()")
    check(snapshot["ready"] and snapshot["view"] == "3d", f"3D scene failed to become ready: {snapshot}")
    check(canvas.get_attribute("role") == "img" and canvas.get_attribute("aria-label"),
          "3D canvas has no accessible image name")
    if hasattr(page, "expect_download"):
        png = base64.b64encode(canvas.screenshot(timeout=30000)).decode("ascii")
    else:
        png = page.request("png", selector="#cleanroom-3d")

    # Measure the interior of the composited screenshot so borders and nearby
    # labels cannot make a blank WebGL canvas pass. Decode in the browser to
    # avoid adding an image-processing dependency to the offline test runner.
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
    rack = page.evaluate("demo.scene3d().robotPose")
    call(page, "start", OPERATOR)
    until(page, lambda s: s["location"] == "corridor", "corridor arrival in the 3D room")
    corridor = page.evaluate("demo.scene3d().robotPose")
    until(page, lambda s: s["location"] == "airlock", "3D handover position")
    airlock = page.evaluate("demo.scene3d().robotPose")
    check(rack != corridor and corridor != airlock and rack != airlock, "3D robot missed a transit waypoint")
    call(page, "reset")
    restored = page.evaluate("demo.scene3d()")
    check(restored["ready"] and restored["robotPose"] == rack, "reset failed to restore the rack pose")
    plan = page.locator("#floor-plan-toggle")
    perspective = page.locator("#floor-dimension")
    check(perspective.get_attribute("aria-pressed") == "true", "3D control lacks selected state")
    plan.press("Enter")
    check_2d(page)
    check(plan.get_attribute("aria-pressed") == "true" and perspective.get_attribute("aria-pressed") == "false",
          "floor view controls do not expose the selected view")
    perspective.press("Enter")
    page.locator("#cleanroom-3d").wait_for(state="visible", timeout=30000)
    page.goto(origin + "/?fast=1")
    if page.evaluate("navigator.hardwareConcurrency") > 4:
        page.locator("#cleanroom-3d").wait_for(state="visible", timeout=30000)
    else:
        # A low-core desktop is eligible for the weak-device fallback.
        check(page.locator("#floor-graphic svg").is_visible() or page.locator("#cleanroom-3d").is_visible(),
              "weak-device default left the plant view blank")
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
    print(f"PASS desktop 3D pixels (luminance SD {deviation:.2f}), keyboard view switch, mobile and file fallback")


@contextmanager
def chromium(origin, *, webgl=True):
    launch_args = (["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
                   if webgl else ["--disable-gpu", "--disable-webgl"])
    try:
        from playwright.sync_api import sync_playwright
    except ModuleNotFoundError as error:
        if error.name != "playwright":
            raise
        sync_playwright = None
    if sync_playwright is None:
        sys.dont_write_bytecode = True
        from local_playwright import local_page

        with local_page(origin, launch_args) as page:
            yield page
            diagnostics = page.request("issues")
            check(not diagnostics["external"], f"unexpected network requests: {diagnostics['external']}")
            check(not diagnostics["errors"], f"uncaught browser errors: {diagnostics['errors']}")
        return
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
        page.set_default_timeout(5000)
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
        happy_path(page)
        material_guards(page)
        exception_path(page, "wrong-lot", "reject")
        exception_path(page, "wrong-lot", "reroute")
        exception_path(page, "expired-material", "approve")
        exception_path(page, "expired-material", "reject", at_scan=True)
        exception_path(page, "expired-material", "approve", at_scan=True)
        transit_fault(page, "robot-stuck")
        transit_fault(page, "clock-drift")
        reset_views(page)
        call(page, "start", OPERATOR)
        page.locator("#lens-toggle").click()
        for width in (320, 390):
            page.set_viewport_size({"width": width, "height": 844})
            floor, mes = (page.locator(selector).bounding_box() for selector in ("#floor-panel", "#mes-panel"))
            check(floor["y"] + floor["height"] <= mes["y"] + 1, "mobile panels failed to stack")
            check(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "mobile page overflows")
            check(page.locator("#audit-scroll").evaluate("el => el.scrollWidth <= el.clientWidth + 1"),
                  f"audit evidence requires horizontal scrolling at {width}px")
        architecture_motion(page, origin)
    with preview() as origin, chromium(origin, webgl=False) as page:
        page.goto(origin + "/?fast=1&view=3d")
        page.locator("#floor-view-note:text-matches('webgl', 'i')").wait_for(state="visible", timeout=30000)
        check_2d(page)
        call(page, "start", OPERATOR)
        final = until(page, lambda s: s["status"] == "complete", "nine-step completion with WebGL disabled")
        check(final["completed"] == list(range(1, 10)), "nine steps failed with WebGL disabled")
        print("PASS disabled WebGL fallback and nine-step completion")
    print("PASS reset, mobile layout, zero external requests and zero browser exceptions")


if __name__ == "__main__":
    run()
