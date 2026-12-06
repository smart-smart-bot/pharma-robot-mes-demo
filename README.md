# MES x Robotics: Material Staging

A scheduler proposes a batch and a generic ERP creates the process order. MES holds the batch until an operator reviews the pick list and signs to release the staging order. Only then does MES send one mission to the fleet manager. The mobile robot acknowledges that order, then stages each lot along the corridor: it scans the container, confirms staging location STG-PT-01, and places the pack. It goes on to the next pick without returning to the dock. The third pick is expired, the line stops, and one pre-filled review lets the robot quarantine that container at QTN-01 and finish with a replacement. The robot returns to the dock only at the end.

**Prototype for illustration, not a validated system.**

## Live demo

https://smart-smart-bot.github.io/pharma-robot-mes-demo/

## Run locally

From the project root:

```powershell
python -m http.server 8731 --bind 127.0.0.1 --directory site
```

Open http://127.0.0.1:8731/. The story starts by itself and pauses for the staging-order release, then again for the expired-lot review. Pause and Restart sit in the record panel, with a speed control. Add `?view=3d` or `?view=2d` to choose the plant view, and `?fast=1` to skip motion. The page does not call any external service. Names, lots, and the review password are fictional.

## Check

```powershell
python tests\selftest.py
python tests\guardrails.py
```

The self-test drives Chromium through the release signature, the expired-material stop, and the signed recovery. The guardrail scan checks `site/` for prohibited names, external URLs, and tracking code.
