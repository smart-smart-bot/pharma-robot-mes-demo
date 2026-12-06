# Lights-Out Material Staging: MES x Robotics

From schedule to batch-ready, no human in the loop until it matters. A scheduler, a generic ERP, and MES run a fictional batch on their own. A mobile robot stages each lot. The third pick is expired, the line stops, and one pre-filled review lets the robot quarantine that container and finish with a replacement.

**Prototype for illustration, not a validated system.**

## Live demo

https://smart-smart-bot.github.io/pharma-robot-mes-demo/

## Run locally

From the project root:

```powershell
python -m http.server 8731 --bind 127.0.0.1 --directory site
```

Open http://127.0.0.1:8731/. The story starts by itself. Pause and Restart sit in the record panel, with a speed control. Add `?view=3d` or `?view=2d` to choose the plant view, and `?fast=1` to skip motion. The page does not call any external service. Names, lots, and the review password are fictional.

## Check

```powershell
python tests\selftest.py
python tests\guardrails.py
```

The self-test drives Chromium through the automatic run, the expired-material stop, and the signed recovery. The guardrail scan checks `site/` for prohibited names, external URLs, and tracking code.
