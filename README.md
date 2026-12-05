# Robot + MES walkthrough

Follow one fictional container of API-X powder from Rack A to Booth 01 for batch B-001. The plant view shows where the robot and material are. The electronic batch record (eBR) shows who acted, what they observed, and how each exception was resolved.

## Open the demo

Open [the local preview](site/index.html) directly in a modern browser. To serve it over HTTP, run this from the project root and open [the loopback preview](http://127.0.0.1:8731/).

```powershell
python -m http.server 8731 --bind 127.0.0.1 --directory site
```

The site includes its own drawings, styles and scripts. The clock, transport messages, barcode images and summary draft are simulated locally. Add `?fast=1` to the preview address to skip animations. The page also respects the browser's reduced-motion preference.

## Play a batch

1. Keep the demo operator `op.jtan` and the released lot, then select **Start order**. Try another material record on a later run to see the release, expiry or batch-assignment check hold an order.
2. Follow the MES controls to create the transport order, dispatch the robot, scan the lot and move it through the corridor and airlock. Switch to **Architecture** before dispatch to watch the messages between MES, the fleet manager and the robot.
3. Check the lot and weight at handover. Sign as the starting operator using any fictional password and a reason code. Each signature records the actor, reason and meaning. The password is discarded.
4. Reconcile the exceptions and sign as `qa.mlee` to lock the batch. At step 9, edit and sign the simulated agent's draft, or finish without a draft. **Retrieve locked batch record** opens the original evidence and any signed addendum.
5. Turn on **ALCOA+ lens** to inspect the data-integrity principles on each event. **Export CSV** downloads the full trail, including original observations, linked corrections, and both UTC and UTC+08:00 times.

### Try a fault

Queue a fault with its plant-floor button before the relevant check. **Reset** clears the run and its tab-local archive so you can try another outcome.

| Fault | When to queue it | What to look for |
| --- | --- | --- |
| Wrong lot | Before the pick scan | Compare the expected and observed lots against the simulated scan image. QA can reject the order, send the robot to another pick slot, or assign the operator to verify a replacement and bring it to the robot. |
| Expired material | Before start, or after start and before the pick scan | The first case blocks eligibility. The second reveals expiry on the container scan. The original failure remains in the trail after a QA decision. |
| Robot stuck | Before or during corridor transit | MES assigns a manual task with the halt reason. Complete the transfer and compare the robot's location with the container's custody. |
| Clock drift | Before a robot clock check, through transit | Compare **Robot clock reported** with **Clock skew detected**. The robot reports a time seven minutes ahead. **Server time confirmed** preserves the MES receipt time and links back to the discrepancy. |

### Trace a replacement pick

Start with **Wrong lot** queued and use the released material. At the pick scan, compare the expected `LOT-A1234` with the observed `LOT-W4302`. Choose **Reroute for replacement** in the QA dialog, select a reason code, and sign. Open **Transport order** to see revision 2 and its new pickup slot. The fresh scan must succeed before transit can start.

In **Audit trail**, expand **Inspect wrong lot evidence** on the original mismatch. Follow its linked entries to the signed decision, order revision and new scan. The same comparison and image are available during QA review and under **Retrieve locked batch record** after reload. Use Tab to reach a disclosure and Enter to open it. Escape dismisses a signature dialog and leaves the checkpoint pending.

Before lock, reloading starts a fresh run. A locked record survives reload in the same tab when session storage is available. Export the CSV before resetting or closing the tab if you want to keep the evidence.

## Verify locally

Run both commands from the project root.

```powershell
python tests\selftest.py
python tests\guardrails.py
```

The self-test opens a temporary loopback server and drives Chromium through the workflow. It uses Python Playwright when installed and can use locally installed Node Playwright bindings with a cached Chromium on this workstation. The guardrail scan checks the files served from `site/` for prohibited names, external URLs, tracking code and control-layer references.

For scripted replay, `window.demo` exposes `state()`, `start(operator, materialRecord)`, `step()`, `injectFault(name)`, `sign(fields)`, `retrieve()`, `skipDraft()`, `auditCsv()` and `reset()`. The four fault keys are `wrong-lot`, `expired-material`, `robot-stuck` and `clock-drift`. At a signature checkpoint, read `state().pending` for the required role, meaning and reason codes. The self-test contains runnable examples.
