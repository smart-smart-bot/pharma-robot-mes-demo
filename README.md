# Pharma robot + MES walkthrough

Interactive portfolio demo. A mobile manipulator carries a fictional powder lot through a dispensing step while a mock MES keeps an ALCOA+ electronic batch record. On a capable desktop the plant opens as a 3D cleanroom, with orbit, follow, and over-the-shoulder cameras plus the robot’s own camera. A 2D plan remains available, and it is the fallback on small screens, weak devices, and when WebGL is missing.

**Prototype for illustration, not a validated system.**

## Live demo

https://smart-smart-bot.github.io/pharma-robot-mes-demo/

## Run locally

From the project root:

```powershell
python -m http.server 8731 --bind 127.0.0.1 --directory site
```

Open http://127.0.0.1:8731/. Add `?view=3d` or `?view=2d` to choose the plant view, and `?fast=1` to skip motion. The page does not call any external service. Product names, lots, people, and signatures are fictional.

Follow the nine batch steps, queue a fault before its checkpoint, sign the fictional checkpoints, turn on the ALCOA+ lens, and export the audit trail as CSV.

## Check

```powershell
python tests\selftest.py
python tests\guardrails.py
```

The self-test drives the walkthrough in Chromium. The guardrail scan checks the files served from `site/` for prohibited names, external URLs, and tracking code.
