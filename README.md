# Material staging before batch start

Interactive portfolio demo. A scheduler proposes a fictional batch, a generic ERP releases the process order, and MES refuses to start until a mobile robot has staged every FEFO lot at the prep room. On a capable desktop the plant opens as a 3D cleanroom, with orbit, follow, and over-the-shoulder cameras plus the robot’s own camera. A 2D plan remains available, and it is the fallback on small screens, weak devices, and when WebGL is missing.

**Prototype for illustration, not a validated system.**

## Live demo

https://smart-smart-bot.github.io/pharma-robot-mes-demo/

## Run locally

From the project root:

```powershell
python -m http.server 8731 --bind 127.0.0.1 --directory site
```

Open http://127.0.0.1:8731/. Use **Next** or **Auto-play** (with a speed control). Add `?view=3d` or `?view=2d` to choose the plant view, and `?fast=1` to skip motion. The page does not call any external service. Product names, lots, people, and the pre-filled review password are fictional.

The walkthrough is eight stages: schedule, ERP order, MES receipt, pre-checks, three robot round trips (the second trip scans a newer lot and needs one review signature), reconciliation, and a ready-to-start summary. After that, optional exception buttons cover an expired container, a stuck robot, and clock drift.

## Check

```powershell
python tests\selftest.py
python tests\guardrails.py
```

The self-test drives the staging run in Chromium. The guardrail scan checks the files served from `site/` for prohibited names, external URLs, and tracking code.
