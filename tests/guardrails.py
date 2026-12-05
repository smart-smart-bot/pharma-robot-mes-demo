"""Scan the static preview for branding, remote resources and tracking code."""

import re
import sys
from pathlib import Path


SITE = Path(__file__).resolve().parents[1] / "site"
VENDORS = (
    "GSK", "GlaxoSmithKline", "Novartis", "Emerson", "DeltaV", "Siemens",
    "Rockwell", "Allen-Bradley", "ABB", "Honeywell", "KUKA", "FANUC",
    "Universal Robots", "MiR", "Omron", "Werum", "Körber", "Koerber",
    "PAS-X", "Syncade", "Schneider Electric", "Yokogawa", "Mitsubishi",
    "Yaskawa", "Mobile Industrial Robots", "Boston Dynamics", "Festo",
    "SAP",
)
BRANDS = re.compile(r"(?<!\w)(?:" + "|".join(map(re.escape, VENDORS)) + r")(?!\w)", re.I)
URL = re.compile(r"""(?:https?|wss?):(?:/|\\/){2}|(?:["'`(=]|@import\s+)\s*//[a-z0-9]""", re.I)
TRACKERS = re.compile(
    r"google-analytics|googletagmanager|analytics\.js|gtag\s*\(|dataLayer\.push|"
    r"navigator\.sendBeacon|matomo|_paq\.push|plausible\.io|fbevents|fbq\s*\(|"
    r"mixpanel|hotjar|segment\.(?:com|io)|amplitude\.com|posthog|tracking[-_]pixel",
    re.I,
)
CONTROL_LAYER = re.compile(r"\bDCS\b|distributed control system", re.I)
RULES = {"vendor": BRANDS, "external URL": URL, "tracking": TRACKERS, "control layer": CONTROL_LAYER}

# Documentation URLs and XML namespace strings occur in the bundled library.
# Check literal URLs in executable loading positions, across line breaks as well.
REMOTE_LOAD = re.compile(
    r"""(?:
        \b(?:fetch|import|importScripts|Worker|SharedWorker|Request|WebSocket|EventSource)\s*\(\s*
        | \b(?:import|from)\s*
        | \.\s*open\s*\(\s*["'`][A-Z]+["'`]\s*,\s*
        | \bsrc\s*=\s*
        | \.\s*setAttribute\s*\(\s*["'`]src["'`]\s*,\s*
    )["'`]\s*(?:(?:https?|wss?):)?(?:/|\\/){2}""",
    re.I | re.X,
)
VENDOR_BUDGET = 700_000
SITE_TARGET = 1_500_000


def main():
    if not (SITE / "index.html").is_file():
        raise SystemExit("FAIL: missing site/index.html")
    errors = []
    files = sorted(path for path in SITE.rglob("*") if path.is_file())
    vendor = SITE / "vendor"
    license_file = vendor / "LICENSE"
    if not license_file.is_file():
        errors.append("vendor/LICENSE: missing three.js MIT license")
    if not any(vendor in path.parents and path.suffix in {".js", ".mjs"} and path.stat().st_size
               for path in files):
        errors.append("vendor: missing or empty JavaScript bundle")
    site_bytes = vendor_bytes = 0
    for path in files:
        data = path.read_bytes()
        site_bytes += len(data)
        # Scan textual chunks and embedded binary metadata alike. UTF-8 handles SVG
        # and HTML, and replacement characters keep unrelated binary bytes inert.
        source = data.decode("utf-8-sig", errors="replace")
        if vendor in path.parents:
            vendor_bytes += len(data)
            if path == license_file:
                for notice in ("MIT License", "three.js authors", "Permission is hereby granted",
                               'THE SOFTWARE IS PROVIDED "AS IS"'):
                    if notice not in source:
                        errors.append(f"vendor/LICENSE: missing notice {notice!r}")
            else:
                for match in REMOTE_LOAD.finditer(source):
                    number = source.count("\n", 0, match.start()) + 1
                    errors.append(f"{path.relative_to(SITE)}:{number}: external resource load ({match.group()!r})")
            continue
        for number, line in enumerate(source.splitlines(), start=1):
            for label, pattern in RULES.items():
                match = pattern.search(line)
                if match:
                    errors.append(f"{path.relative_to(SITE)}:{number}: {label} ({match.group()!r})")
    if vendor_bytes > VENDOR_BUDGET:
        errors.append(f"vendor: {vendor_bytes:,} bytes exceeds the {VENDOR_BUDGET:,}-byte budget")
    if errors:
        print("\n".join(errors), file=sys.stderr)
        raise SystemExit(1)
    print(f"PASS guardrails: {len(files)} site files, {site_bytes:,} bytes total. "
          f"Library with MIT license: {vendor_bytes:,} bytes. No forbidden content or remote loads found.")
    if site_bytes > SITE_TARGET:
        print(f"Size target exceeded: site exceeds {SITE_TARGET:,} bytes.")


if __name__ == "__main__":
    main()
