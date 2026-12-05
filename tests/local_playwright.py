"""Adapter for the local Playwright Node bindings when Python cannot import Playwright."""

import json
import re
import subprocess
from contextlib import contextmanager
from pathlib import Path


class Locator:
    def __init__(self, page, selector):
        self.page = page
        self.selector = selector

    def __getattr__(self, name):
        method = re.sub(r"_([a-z])", lambda match: match[1].upper(), name)

        def invoke(*args, **options):
            return self.page.request(method, *args, *([options] if options else []), selector=self.selector)
        return invoke


class Keyboard:
    def __init__(self, page):
        self.page = page

    def press(self, key):
        self.page.request("pressKey", key)


class LocalPage:
    def __init__(self, process):
        self.process = process
        self.keyboard = Keyboard(self)

    def locator(self, selector):
        return Locator(self, selector)

    def evaluate(self, script, *args):
        return self.request("evaluate", script, *args)

    def set_viewport_size(self, size):
        self.request("setViewportSize", size)

    def reload(self):
        self.request("reload")

    def goto(self, url):
        self.request("goto", url)

    def emulate_media(self, *, reduced_motion):
        self.request("emulateMedia", {"reducedMotion": reduced_motion})

    def request(self, method, *args, selector=None):
        payload = {"method": method, "selector": selector, "args": args}
        self.process.stdin.write(json.dumps(payload) + "\n")
        self.process.stdin.flush()
        reply = self.process.stdout.readline()
        if not reply:
            raise RuntimeError(f"Local Playwright driver stopped during {method}")
        data = json.loads(reply)
        if "error" in data:
            raise RuntimeError(data["error"])
        return data["result"]


@contextmanager
def local_page(origin, launch_args):
    driver = Path(__file__).with_suffix(".cjs")
    with subprocess.Popen(["node", str(driver), origin], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          text=True, encoding="utf-8") as process:
        page = LocalPage(process)
        try:
            version = page.request("start", launch_args)
            print(f"Browser: Chromium {version} (local Node Playwright bindings)", flush=True)
            yield page
        finally:
            process.stdin.close()
