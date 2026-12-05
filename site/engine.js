(() => {
  "use strict";

  const epoch = Date.UTC(2026, 11, 8, 0, 0, 0);
  const tick = 5000;
  const offset = 8 * 60 * 60 * 1000;
  const robot = "AMR-01";
  const materials = [
    {id: "media", name: "Media powder", need: "20 kg", pack: "2 × 10 kg drum", slot: 1, lot: "LOT-M1044", expiry: "2028-04-30"},
    {id: "buffer", name: "Buffer salt", need: "25 kg", pack: "1 × 25 kg drum", slot: 2, lot: "LOT-B2208", expiry: "2027-11-30",
      newer: {lot: "LOT-B2411", expiry: "2028-09-30", slot: 3}},
    {id: "kit", name: "Single-use bag kit", need: "1 kit", pack: "1 × kit", slot: 4, lot: "LOT-K3302", expiry: "2028-01-15"},
  ];
  const reviewer = "demo.reviewer";
  const reasons = {
    fefo: ["FEFO_REQUIRED", "LOT_MISPICK"],
    expired: ["QUARANTINE", "MATERIAL_DISCREPANCY"],
    stuck: ["MANUAL_RECOVERY", "ROBOT_CLEARED"],
    clock: ["SERVER_TIME", "CLOCK_CORRECTED"],
  };

  function freezeTree(value) {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.values(value).forEach(freezeTree);
      Object.freeze(value);
    }
    return value;
  }

  function fresh() {
    return {
      cursor: -1, beat: "board", status: "active", stage: "schedule",
      summary: "A week of line time is open. Run the scheduler.",
      proposal: null, order: null, batchStatus: "", pickList: [],
      staged: [], trips: 0, issues: [], pending: null, usedFaults: [],
      audit: [], pose: pose("dock", 1, "idle", "shelf", "", []),
      checksPassed: 0, storyChecks: 0, storyExceptions: 0, exceptionCount: 0,
    };
  }

  function pose(stop, slot, phase, payload, lot, faults, extra = {}) {
    return {
      stop, slot, phase, payload, lot, faults: [...faults],
      highlight: extra.highlight || "", tone: extra.tone || "verify",
      wrongSlot: extra.wrongSlot || 0, expiredSlot: extra.expiredSlot || 0,
      expiredKind: extra.expiredKind || "", subjectSlot: extra.subjectSlot || slot,
    };
  }

  let run = fresh();

  function timeAt(index) {
    return epoch + index * tick;
  }

  function utc(time) {
    return new Date(time).toISOString();
  }

  function append(actor, action, values, tags) {
    const seq = run.audit.length + 1;
    const time = timeAt(seq - 1);
    const entry = freezeTree({
      seq, id: "E-" + String(seq).padStart(3, "0"), utc: utc(time),
      local: utc(time + offset).slice(0, -1) + "+08:00", actor, action,
      oldValue: "", newValue: "", reason: "", link: "", protocol: "", meaning: "", outcome: "",
      ...values, tags: [...tags],
    });
    run.audit.push(entry);
    return entry;
  }

  function fail(error) {
    return {ok: false, error};
  }

  function change() {
    run.checksPassed = run.audit.filter(entry => entry.outcome === "pass").length;
    window.dispatchEvent(new Event("demochange"));
    return {ok: true};
  }

  function material(index) {
    return materials[index];
  }

  function setPose(next) {
    run.pose = next;
  }

  function propose() {
    run.stage = "schedule";
    run.beat = "proposed";
    run.proposal = freezeTree({
      batch: "B-001", when: "Tue 08:00", line: "Line 1",
      product: "Product X drug substance", size: "200 L",
    });
    append("SCHED-01", "Schedule optimised", {
      newValue: "Equipment free on Line 1 · materials on hand · Tue early roster staffed",
      protocol: "MES",
    }, ["Complete", "Consistent"]);
    append("SCHED-01", "Batch proposed", {
      newValue: "B-001 · Tue 08:00 · Line 1 · Product X drug substance · 200 L",
      protocol: "MES",
    }, ["Attributable", "Legible"]);
    run.summary = "The optimiser proposes Batch B-001 on Tuesday at 08:00, Line 1. Continue to create the process order.";
  }

  function releaseOrder() {
    run.stage = "erp";
    run.beat = "erp";
    const now = timeAt(run.audit.length);
    run.order = freezeTree({
      number: "PO-44021", product: "Product X drug substance", batch: "B-001",
      size: "200 L", recipe: "RCP-DS-04", recipeVersion: "3", status: "Released",
      due: "Tue 08:00", createdUtc: utc(now),
      bom: materials.map(item => ({name: item.name, quantity: item.need, pack: item.pack})),
    });
    append("ERP-01", "Process order created", {
      newValue: "PO-44021 · Product X drug substance · 200 L · recipe RCP-DS-04 version 3",
      protocol: "MES",
    }, ["Original", "Complete"]);
    append("ERP-01", "Process order released", {
      newValue: "PO-44021 status Released",
      protocol: "MES",
    }, ["Attributable", "Contemporaneous"]);
    run.summary = "ERP released process order PO-44021. Send it to MES.";
  }

  function receiveOrder() {
    run.stage = "mes";
    run.beat = "mes";
    run.batchStatus = "Materials not staged — cannot start";
    run.pickList = materials.map(item => freezeTree({
      name: item.name, quantity: item.need, pack: item.pack,
      lot: item.lot, expiry: item.expiry, slot: item.slot, state: "Suggested",
    }));
    append("ERP-01", "ISA-95 order sent", {
      newValue: "PO-44021 · B-001 · Product X drug substance",
      protocol: "ISA-95",
    }, ["Original", "Contemporaneous"]);
    append("MES-01", "ISA-95 order received", {
      newValue: "Process order PO-44021 accepted at Level 3",
      link: run.audit.at(-1).id, protocol: "ISA-95",
    }, ["Accurate", "Available"]);
    append("MES-01", "Master recipe locked", {
      newValue: "RCP-DS-04 version 3 · version-locked · approved",
      protocol: "MES",
    }, ["Enduring", "Original"]);
    append("MES-01", "Batch record created", {
      newValue: "B-001 from RCP-DS-04 version 3",
      protocol: "MES",
    }, ["Attributable", "Complete"]);
    append("MES-01", "Pick list generated", {
      newValue: materials.map(item => item.name + " · FEFO " + item.lot).join(" | "),
      protocol: "MES", outcome: "pass",
    }, ["Accurate", "Legible"]);
    append("MES-01", "Batch held for staging", {
      newValue: run.batchStatus,
      protocol: "MES",
    }, ["Consistent", "Complete"]);
    run.summary = "MES created the batch from the locked recipe. Materials are not staged, so the batch cannot start.";
  }

  function preflight() {
    run.stage = "robot";
    run.beat = "preflight";
    setPose(pose("dock", 1, "idle", "shelf", "", [], {highlight: "booth"}));
    append("MES-01", "Prep room check passed", {
      newValue: "Prep room clean and cleared",
      protocol: "MES", outcome: "pass",
    }, ["Accurate", "Contemporaneous"]);
    append("FLEET-01", "Robot health check passed", {
      newValue: robot + " · charge 86% · no faults · maintenance clear",
      protocol: "MQTT", outcome: "pass",
    }, ["Attributable", "Complete"]);
    append("MES-01", "Mission sent to fleet", {
      newValue: "Stage 3 materials to the prep-room pass-through · " + robot,
      protocol: "VDA 5050-style order / MQTT",
    }, ["Original", "Consistent"]);
    append(robot, "Mission acknowledged", {
      newValue: "B-001 staging mission",
      protocol: "MQTT",
    }, ["Attributable", "Contemporaneous"]);
    run.summary = "Prep room and " + robot + " are clear. The fleet manager has the mission. Start the first trip.";
  }

  function approach(index, newer) {
    const item = material(index);
    const slot = newer ? item.newer.slot : item.slot;
    const lot = newer ? item.newer.lot : item.lot;
    run.beat = "approach-" + item.id + (newer ? "-newer" : "");
    run.stage = "robot";
    setPose(pose("rack", slot, "approach", "shelf", lot, [], {subjectSlot: slot, highlight: "rack"}));
    append(robot, "Driving to warehouse rack", {
      newValue: item.name + " · rack slot " + slot,
      protocol: "MQTT",
    }, ["Contemporaneous", "Attributable"]);
    run.summary = robot + " is driving to the warehouse rack for " + item.name + ".";
  }

  function logChecks(item, scanned, fefoOk) {
    const image = "FRAME-" + String(run.audit.length + 1).padStart(3, "0");
    append(robot, "Label scanned", {
      newValue: scanned.lot + " · " + image + " · " + item.name,
      protocol: "OPC UA",
    }, ["Original", "Contemporaneous"]);
    const scanId = run.audit.at(-1).id;
    append("MES-01", "Identity check passed", {
      oldValue: item.name, newValue: item.name + " · " + scanned.lot,
      link: scanId, protocol: "MES", outcome: "pass",
    }, ["Accurate", "Consistent"]);
    append("MES-01", "QC release check passed", {
      newValue: scanned.lot + " · QC Released",
      link: scanId, protocol: "MES", outcome: "pass",
    }, ["Accurate", "Original"]);
    append("MES-01", "Expiry check passed", {
      newValue: scanned.lot + " · expiry " + scanned.expiry + " · retest in date",
      link: scanId, protocol: "MES", outcome: "pass",
    }, ["Contemporaneous", "Accurate"]);
    if (fefoOk) {
      append("MES-01", "FEFO check passed", {
        oldValue: "FEFO " + item.lot, newValue: scanned.lot + " is the FEFO lot",
        link: scanId, protocol: "MES", outcome: "pass",
      }, ["Accurate", "Consistent"]);
    } else {
      const failed = append("MES-01", "FEFO check failed", {
        oldValue: "FEFO " + item.lot, newValue: scanned.lot + " is a newer lot",
        reason: "NOT_FEFO", link: scanId, protocol: "MES", outcome: "fail",
      }, ["Original", "Accurate"]);
      run.issues.push(freezeTree({
        kind: "fefo", expected: item.lot, observed: scanned.lot, entryId: failed.id, image,
      }));
      append("MES-01", "Robot hold", {
        newValue: robot + " holding " + scanned.lot + " at rack slot " + item.newer.slot,
        reason: "NOT_FEFO", link: failed.id, protocol: "MQTT",
      }, ["Complete", "Contemporaneous"]);
      run.pending = freezeTree({
        type: "fefo", role: "reviewer", meaning: "Exception reviewed by", reasons: [...reasons.fefo],
      });
      run.status = "signature";
      run.exceptionCount += 1;
    }
    return scanId;
  }

  function scan(index, newer) {
    const item = material(index);
    const scanned = newer ? item.newer : {lot: item.lot, expiry: item.expiry, slot: item.slot};
    run.beat = "scan-" + item.id + (newer ? "-newer" : "");
    run.stage = "robot";
    const faults = newer ? ["wrong-lot"] : [];
    setPose(pose("rack", scanned.slot, "scan", "shelf", scanned.lot, faults, {
      subjectSlot: scanned.slot, highlight: "rack", tone: newer ? "sign" : "verify",
      wrongSlot: newer ? scanned.slot : 0,
    }));
    logChecks(item, scanned, !newer);
    run.summary = newer
      ? "Scan decoded " + scanned.lot + ", a newer lot than FEFO " + item.lot + ". The robot is holding for review."
      : "Scan of " + scanned.lot + " passed identity, QC release, expiry and FEFO.";
  }

  function pick(index) {
    const item = material(index);
    run.beat = "pick-" + item.id;
    setPose(pose("rack", item.slot, "carry", "gripper", item.lot, [], {subjectSlot: item.slot, highlight: "rack"}));
    append(robot, "Container picked", {
      newValue: item.lot + " · " + item.pack + " · slot " + item.slot,
      protocol: "OPC UA",
    }, ["Attributable", "Original"]);
    run.summary = robot + " picked " + item.name + " (" + item.lot + ").";
  }

  function drive(index) {
    const item = material(index);
    run.beat = "drive-" + item.id;
    setPose(pose("corridor", item.slot, "drive", "gripper", item.lot, [], {subjectSlot: item.slot, highlight: "corridor"}));
    append(robot, "Corridor entered", {
      oldValue: "Warehouse rack slot " + item.slot, newValue: "Corridor",
      protocol: "MQTT",
    }, ["Contemporaneous", "Attributable"]);
    run.summary = robot + " is in the corridor with " + item.name + ".";
  }

  function deliver(index) {
    const item = material(index);
    run.beat = "deliver-" + item.id;
    setPose(pose("airlock", item.slot, "place", "hatch", item.lot, [], {subjectSlot: item.slot, highlight: "airlock"}));
    const placed = append(robot, "Placed at pass-through", {
      newValue: item.lot + " · prep-room pass-through",
      protocol: "OPC UA",
    }, ["Original", "Contemporaneous"]);
    append("MES-01", "Location transfer recorded", {
      oldValue: "Warehouse rack slot " + item.slot,
      newValue: "Prep room pass-through · " + item.lot + " · " + item.need,
      link: placed.id, protocol: "MES",
    }, ["Complete", "Available"]);
    run.pickList = run.pickList.map(row => row.lot === item.lot ? {...row, state: "Staged"} : row);
    run.staged = [...run.staged, item.id];
    run.summary = item.name + " is staged at the prep-room pass-through.";
  }

  function home(index) {
    const item = material(index);
    run.beat = "home-" + item.id;
    run.trips += 1;
    setPose(pose("dock", 1, "idle", "shelf", "", [], {}));
    append(robot, "Returned to dock", {
      newValue: "Fleet dock · trip " + run.trips + " of 3",
      protocol: "MQTT",
    }, ["Contemporaneous"]);
    append("MES-01", "Round trip completed", {
      newValue: item.name + " · " + item.lot + " · trip " + run.trips,
      protocol: "MES", outcome: "pass",
    }, ["Complete", "Consistent"]);
    run.summary = "Trip " + run.trips + " of 3 is complete. " + item.name + " is at the prep room.";
  }

  function putBack() {
    const item = material(1);
    run.beat = "return-newer";
    run.stage = "robot";
    setPose(pose("rack", item.newer.slot, "placed", "shelf", item.newer.lot, [], {
      subjectSlot: item.newer.slot, highlight: "rack",
    }));
    append(robot, "Newer lot returned", {
      oldValue: item.newer.lot + " held by " + robot,
      newValue: item.newer.lot + " back on rack slot " + item.newer.slot,
      protocol: "OPC UA",
    }, ["Original", "Attributable"]);
    run.summary = "The newer lot is back on the rack. Drive to the FEFO lot " + item.lot + ".";
  }

  function reconcile() {
    run.stage = "ready";
    run.beat = "reconciled";
    setPose(pose("dock", 1, "idle", "shelf", "", [], {highlight: "booth"}));
    const lines = run.pickList.map(row => row.name + " " + row.lot + " " + row.state).join(" | ");
    append("MES-01", "Staging reconciled", {
      newValue: run.staged.length + "/3 staged · " + lines + " · open deviations 0",
      protocol: "MES", outcome: "pass",
    }, ["Complete", "Accurate", "Consistent"]);
    run.batchStatus = "Ready to start";
    append("MES-01", "Batch status updated", {
      oldValue: "Materials not staged — cannot start",
      newValue: "Ready to start",
      protocol: "MES",
    }, ["Contemporaneous", "Legible"]);
    run.summary = "3 of 3 materials are staged, quantities and lots match, and there is no open deviation.";
  }

  function summarise() {
    run.stage = "ready";
    run.beat = "summary";
    run.status = "ready";
    const passed = run.audit.filter(entry => entry.outcome === "pass").length;
    run.checksPassed = passed;
    run.storyChecks = passed;
    run.storyExceptions = run.issues.length;
    append("MES-01", "Review by exception prepared", {
      newValue: passed + " automated checks passed · " + run.issues.length + " exception reviewed and signed",
      protocol: "MES",
    }, ["Available", "Enduring", "Legible"]);
    run.summary = "Batch B-001 is ready to start. " + passed + " automated checks passed and the FEFO exception was signed.";
  }

  const script = [
    propose, releaseOrder, receiveOrder, preflight,
    () => approach(0), () => scan(0, false), () => pick(0), () => drive(0), () => deliver(0), () => home(0),
    () => approach(1, true), () => scan(1, true),
    putBack, () => approach(1, false), () => scan(1, false), () => pick(1), () => drive(1), () => deliver(1), () => home(1),
    () => approach(2), () => scan(2, false), () => pick(2), () => drive(2), () => deliver(2), () => home(2),
    reconcile, summarise,
  ];

  function next() {
    if (run.status === "signature") return fail("Sign the open exception before continuing.");
    if (run.cursor + 1 >= script.length) return fail("Staging is complete.");
    script[run.cursor + 1]();
    run.cursor += 1;
    return change();
  }

  function sign(input = {}) {
    if (run.status !== "signature" || !run.pending) return fail("There is no signature request.");
    const {userId, password, reason, meaning} = input;
    if (userId !== reviewer) return fail("Use the demo reviewer id already filled in.");
    if (typeof password !== "string" || !password.length) return fail("The demo password is already filled in.");
    if (!run.pending.reasons.includes(reason) || meaning !== run.pending.meaning) return fail("Choose a listed reason and confirm the signature meaning.");
    const pending = run.pending;
    const evidence = run.issues.at(-1);
    append(userId, "Exception signed", {
      oldValue: evidence ? evidence.observed : pending.type,
      newValue: pending.type === "fefo" ? "Return the newer lot and pick the FEFO lot" : "Exception reviewed · batch remains ready to start",
      reason, meaning, link: evidence ? evidence.entryId : "",
    }, ["Attributable", "Enduring", "Original"]);
    run.pending = null;
    if (pending.type !== "fefo") {
      run.status = "ready";
      run.usedFaults.push(pending.type === "expired" ? "expired-material" : pending.type === "stuck" ? "robot-stuck" : "clock-drift");
      setPose(pose("dock", 1, "idle", "shelf", "", [], {highlight: "booth"}));
      run.summary = "The extra exception is signed. Batch B-001 stays ready to start.";
    } else {
      run.status = "active";
      run.summary = "Review signed. The robot will return the newer lot and pick the FEFO lot.";
    }
    return change();
  }

  function availableFaults() {
    if (run.status !== "ready" || run.pending) return [];
    return ["expired-material", "robot-stuck", "clock-drift"].filter(name => !run.usedFaults.includes(name));
  }

  function holdFor(type) {
    run.pending = freezeTree({
      type, role: "reviewer", meaning: "Exception reviewed by", reasons: [...reasons[type]],
    });
    run.status = "signature";
    run.exceptionCount += 1;
  }

  function injectFault(name) {
    if (!availableFaults().includes(name)) return fail("This exception can be tried after the batch is ready to start.");
    if (name === "expired-material") {
      setPose(pose("rack", 3, "scan", "shelf", "LOT-E1379", ["expired"], {
        subjectSlot: 3, expiredSlot: 3, expiredKind: "record", highlight: "rack", tone: "sign",
      }));
      const scan = append(robot, "Label scanned", {
        newValue: "LOT-E1379 · extra container · expiry 2026-11-30",
        protocol: "OPC UA",
      }, ["Original"]);
      const failed = append("MES-01", "Expiry check failed", {
        oldValue: "In-date material", newValue: "LOT-E1379 expired 2026-11-30",
        reason: "MATERIAL_EXPIRED", link: scan.id, protocol: "MES", outcome: "fail",
      }, ["Accurate", "Original"]);
      run.issues.push(freezeTree({kind: "expired-material", expected: "In-date lot", observed: "LOT-E1379 expired", entryId: failed.id}));
      append("MES-01", "Robot hold", {newValue: robot + " holding expired container", link: failed.id, protocol: "MQTT"}, ["Complete"]);
      holdFor("expired");
      run.summary = "An extra container scanned as expired. Review it without changing the staged FEFO lots.";
    } else if (name === "robot-stuck") {
      setPose(pose("corridor", 1, "stuck", "shelf", "", ["stuck"], {highlight: "corridor", tone: "sign"}));
      const halt = append(robot, "Robot halted", {
        oldValue: "Moving", newValue: "Stationary in corridor",
        reason: "ROBOT_STUCK", protocol: "MQTT",
      }, ["Original", "Contemporaneous"]);
      run.issues.push(freezeTree({kind: "robot-stuck", expected: "Return to dock", observed: "Stopped in the corridor", entryId: halt.id}));
      holdFor("stuck");
      run.summary = robot + " stopped in the corridor on a confirmation lap. The staged materials stay at the prep room.";
    } else {
      setPose(pose("dock", 1, "idle", "shelf", "", ["clock"], {highlight: "rack", tone: "sign"}));
      const sample = append(robot, "Robot clock reported", {
        newValue: utc(timeAt(run.audit.length) + 7 * 60 * 1000),
        protocol: "MQTT",
      }, ["Original", "Attributable"]);
      const skew = append("MES-01", "Clock skew detected", {
        oldValue: "Server time " + sample.utc,
        newValue: "Robot clock " + sample.newValue + " (+420 s)",
        reason: "CLOCK_DRIFT", link: sample.id, protocol: "MES", outcome: "fail",
      }, ["Accurate", "Contemporaneous"]);
      run.issues.push(freezeTree({kind: "clock-drift", expected: sample.utc, observed: sample.newValue, entryId: skew.id}));
      holdFor("clock");
      run.summary = "The robot clock is seven minutes ahead. Server time stays authoritative until you sign the review.";
    }
    return change();
  }

  function state() {
    return freezeTree({
      ...run,
      audit: [...run.audit],
      pickList: [...run.pickList],
      staged: [...run.staged],
      issues: [...run.issues],
      usedFaults: [...run.usedFaults],
      availableFaults: availableFaults(),
      materials: materials.map(item => ({...item})),
      scriptLength: script.length,
    });
  }

  function reset() {
    run = fresh();
    window.dispatchEvent(new Event("demoreset"));
    return change();
  }

  function auditCsv() {
    const columns = ["seq", "id", "utc", "local", "actor", "action", "oldValue", "newValue", "reason", "link", "tags", "protocol", "meaning", "outcome"];
    const rows = run.audit.map(entry => columns.map(key => key === "tags" ? entry.tags.join(" | ") : entry[key]));
    const quote = value => '"' + String(value).replaceAll('"', '""') + '"';
    return [columns, ...rows].map(row => row.map(quote).join(",")).join("\r\n") + "\r\n";
  }

  function scene3d() {
    return window.cleanroomView?.snapshot() || {view: "2d", ready: false};
  }

  window.demo = Object.freeze({state, next, sign, injectFault, auditCsv, reset, scene3d});
})();
