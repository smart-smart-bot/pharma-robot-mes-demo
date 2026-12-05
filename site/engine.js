(() => {
  "use strict";

  // One fictional server clock drives the exercise. No device clock or network is required.
  const epoch = Date.UTC(2026, 11, 5, 1, 0, 0);
  const tick = 5000;
  const offset = 8 * 60 * 60 * 1000;
  const storeKey = "mes-walkthrough.locked.v1";
  const mes = "MES-01";
  const robot = "AMR-01";
  const fleet = "FLEET-01";
  const batch = "B-001";
  const material = "API-X powder";
  const lot = "LOT-A1234";
  const faults = ["wrong-lot", "expired-material", "robot-stuck", "clock-drift"];
  const expectedMaterial = Object.freeze({lot, released: true, expiry: "2028-06-30", batch});
  const records = freezeTree({
    ready: expectedMaterial,
    unreleased: {...expectedMaterial, lot: "LOT-C5678", released: false},
    expired: {...expectedMaterial, lot: "LOT-E1379", expiry: "2026-11-30"},
    unassigned: {...expectedMaterial, lot: "LOT-U2468", batch: "B-002"}
  });
  const signatureTypes = {
    exception: ["qa", "Disposition recorded by", ["EVIDENCE_REVIEW", "MATERIAL_DISCREPANCY"]],
    handover: ["operator", "Performed by", ["CUSTODY_RECEIPT", "HANDOVER_VERIFIED"]],
    review: ["qa", "Approved by", ["BATCH_REVIEW", "EXCEPTIONS_RECONCILED"]],
    draft: ["qa", "Reviewed by", ["SUMMARY_REVIEW", "SUMMARY_AMENDED"]]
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
      step: 1, completed: [], status: "idle", operator: "", location: "rack",
      summary: "Awaiting operator login and material check.",
      materialRecord: "ready", pickSlot: 1, robotSlot: 1, order: null, exception: null, pending: null, issues: [],
      draft: "", finalSummary: "", locked: false, manual: false, manualTransit: false,
      armed: [], usedFaults: [], audit: [], archive: null, addendum: null,
      recovery: "", recoveryMode: "", transit: "", draftId: "", retention: "session"
    };
  }

  function restore() {
    try {
      const raw = window.sessionStorage.getItem(storeKey);
      if (!raw) return fresh();
      const saved = JSON.parse(raw);
      if (!saved.locked || saved.step !== 9 || !saved.archive ||
          !Array.isArray(saved.audit) || !Array.isArray(saved.archive.entryIds) ||
          !saved.archive.entryIds.length || saved.archive.entryIds.length > saved.audit.length ||
          !["active", "signature", "complete"].includes(saved.status)) return fresh();
      const restored = {...fresh(), ...saved};
      for (const key of ["audit", "issues"]) restored[key].forEach(freezeTree);
      for (const key of ["order", "archive", "addendum", "pending"]) freezeTree(restored[key]);
      return restored;
    } catch {
      return fresh();
    }
  }
  let run = restore();

  function saveLocked() {
    if (!run.locked) return;
    try {
      run.retention = "tab";
      window.sessionStorage.setItem(storeKey, JSON.stringify(run));
    } catch {
      run.retention = "session";
    }
  }

  function availableFaults() {
    if (!["idle", "active"].includes(run.status) || run.locked) return [];
    const lastStage = {"wrong-lot": 4, "expired-material": 4, "robot-stuck": 5, "clock-drift": 5};
    return faults.filter(name => run.step <= lastStage[name] &&
      !run.armed.includes(name) && !run.usedFaults.includes(name) &&
      !(run.manual && ["clock-drift", "robot-stuck"].includes(name)));
  }

  function state() {
    return Object.freeze({
      ...run, completed: Object.freeze([...run.completed]), armed: Object.freeze([...run.armed]),
      usedFaults: Object.freeze([...run.usedFaults]), issues: Object.freeze([...run.issues]),
      audit: Object.freeze([...run.audit]), availableFaults: Object.freeze(availableFaults())
    });
  }

  function change() {
    saveLocked();
    window.dispatchEvent(new Event("demochange"));
    return {ok: true};
  }

  function fail(error) {
    return {ok: false, error};
  }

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
      oldValue: "", newValue: "", reason: "", link: "", protocol: "", meaning: "",
      ...values, tags: [...tags]
    });
    run.audit.push(entry);
    return entry;
  }

  function advance(summary) {
    run.completed.push(run.step);
    if (run.step === 9) run.status = "complete";
    else {
      run.step += 1;
      run.status = "active";
    }
    run.summary = summary;
  }

  function requireSignature(type) {
    const [role, meaning, reasons] = signatureTypes[type];
    run.pending = freezeTree({type, role, meaning, reasons: [...reasons]});
    run.status = "signature";
  }

  function consume(name) {
    const index = run.armed.indexOf(name);
    if (index < 0) return false;
    run.armed.splice(index, 1);
    run.usedFaults.push(name);
    return true;
  }

  function issue(kind, expected, observed, imageRef, entry) {
    const evidence = freezeTree({kind, expected, observed, imageRef, entryId: entry.id});
    run.issues.push(evidence);
    return evidence;
  }

  function hold(kind, expected, observed, imageRef, entry) {
    run.exception = issue(kind, expected, observed, imageRef, entry);
    requireSignature("exception");
    run.summary = "Quality hold. Review the original evidence and sign a disposition before work resumes.";
  }

  function isExpired(record) {
    return record.expiry < utc(timeAt(run.audit.length)).slice(0, 10);
  }

  function eligibilityFailure(record) {
    if (!record.released) return "RELEASE_PENDING";
    if (isExpired(record)) return "MATERIAL_EXPIRED";
    if (record.batch !== batch) return "BATCH_MISMATCH";
    return "";
  }

  function describeMaterial(record) {
    return [record.lot, record.released ? "released" : "pending release",
      (isExpired(record) ? "expired " : "expires ") + record.expiry, "assigned " + record.batch].join(" · ");
  }

  function pickLocation(slot) {
    return "Rack A / pick slot " + slot;
  }

  function transportRoute(pickSlot, robotSlot) {
    const stops = [pickLocation(pickSlot)];
    if (robotSlot !== pickSlot) stops.push("operator handoff to " + robot + " at " + pickLocation(robotSlot));
    return [...stops, "corridor", "airlock", "Booth 01"].join(" → ");
  }

  function checkMaterial() {
    if (consume("expired-material")) run.materialRecord = "expired";
    const selected = run.materialRecord;
    const record = records[selected];
    const eligible = describeMaterial(expectedMaterial);
    const observed = describeMaterial(record);
    const reason = eligibilityFailure(record);
    if (reason) {
      const entry = append(mes, "Material check blocked", {
        oldValue: eligible, newValue: observed, reason, link: run.recovery, protocol: "MES"
      }, ["Accurate", "Original", "Complete"]);
      hold(selected === "expired" ? "expired-material" : selected, eligible, observed, "", entry);
      return;
    }
    if (run.recovery) {
      const presented = append(run.operator, "Replacement presented", {
        newValue: observed + " | " + pickLocation(run.pickSlot), link: run.recovery, protocol: "MES"
      }, ["Attributable", "Original"]);
      run.recovery = presented.id;
    }
    append(mes, "Material eligibility verified", {
      oldValue: run.recovery ? "Replacement presented for verification" : "Pending eligibility check",
      newValue: observed, link: run.recovery, protocol: "MES"
    }, ["Accurate", "Consistent"]);
    run.recovery = "";
    run.recoveryMode = "";
    advance("Release status, expiry and batch assignment verified. Create the transport order.");
  }

  function start(operator = "op.jtan", selection = "ready") {
    if (run.status !== "idle") return fail("An order is already open.");
    if (typeof operator !== "string" || !/^[a-z][a-z0-9._-]{1,39}$/i.test(operator) ||
        /^(qa[.]|MES-|AMR-|FLEET-|DRAFT-)/i.test(operator)) {
      return fail("Enter a unique demo operator ID such as op.jtan.");
    }
    if (typeof selection !== "string" || !Object.hasOwn(records, selection)) return fail("Choose a listed material record.");
    run.operator = operator;
    run.materialRecord = selection;
    run.status = "active";
    append(operator, "Operator signed in", {newValue: "Demo operator session opened"}, ["Attributable"]);
    append(operator, "Dispense order started", {newValue: "Dispense lot for Batch B-001"}, ["Attributable", "Contemporaneous"]);
    checkMaterial();
    return change();
  }

  function createOrder() {
    const now = timeAt(run.audit.length);
    run.order = freezeTree({
      id: "TR-001", revision: 1, batch, material, lot, quantity: "1 sealed container · 2.00 kg",
      source: pickLocation(run.pickSlot), destination: "Booth 01", createdUtc: utc(now),
      dueUtc: utc(now + 30 * 60 * 1000), route: transportRoute(run.pickSlot, run.pickSlot)
    });
    const o = run.order;
    append(mes, "Transport order created", {
      newValue: [o.id + " revision " + o.revision, o.material, o.lot, o.quantity, o.source + " → " + o.destination,
        "due " + o.dueUtc, "simulated NTP server time"].join(" | "),
      protocol: "VDA 5050-style order / MQTT"
    }, ["Original", "Contemporaneous", "Complete"]);
    advance("Transport order TR-001 issued. Select a qualified mobile manipulator.");
  }

  function checkClock() {
    if (!consume("clock-drift")) return;
    const sample = append(robot, "Robot clock reported", {
      newValue: utc(timeAt(run.audit.length) + 7 * 60 * 1000), protocol: "MQTT"
    }, ["Original", "Attributable"]);
    const expected = sample.utc;
    const observed = sample.newValue;
    const skewSeconds = (Date.parse(observed) - Date.parse(expected)) / 1000;
    const source = append(mes, "Clock skew detected", {
      oldValue: "Simulated NTP server at receipt " + expected, newValue: "Robot clock " + observed + " (+" + skewSeconds + " s)",
      reason: "CLOCK_DRIFT", link: sample.id, protocol: "MES"
    }, ["Accurate", "Contemporaneous"]);
    issue("clock-drift", expected, observed, "", source);
    append(mes, "Server time confirmed", {
      oldValue: observed, newValue: expected, reason: "NTP_AUTHORITATIVE",
      link: source.id, protocol: "MES"
    }, ["Accurate", "Consistent", "Contemporaneous"]);
  }

  function dispatchRobot() {
    checkClock();
    run.robotSlot = run.pickSlot;
    append(fleet, "Robot eligibility verified", {
      newValue: "AMR-01 · battery 86% · calibration current · maintenance clear",
      protocol: "MQTT"
    }, ["Accurate", "Complete"]);
    append(fleet, "Zoned route assigned", {
      newValue: run.order.id + " | " + run.order.route + " | controlled access via airlock",
      protocol: "VDA 5050-style order / MQTT"
    }, ["Consistent", "Legible"]);
    append(robot, "Route acknowledged", {newValue: run.order.id, protocol: "MQTT"}, ["Attributable", "Contemporaneous"]);
    advance("Robot dispatched to " + run.order.source + ". Read the container’s 2D label before picking.");
  }

  function scan() {
    if (!run.manual) checkClock();
    const actor = run.recoveryMode === "approve" ? run.operator : robot;
    const imageRef = "FRAME-" + String(run.audit.length + 1).padStart(3, "0");
    const scanned = {...expectedMaterial};
    if (consume("wrong-lot")) scanned.lot = "LOT-W4302";
    else if (consume("expired-material")) scanned.expiry = records.expired.expiry;
    const reason = scanned.lot !== run.order.lot ? "WRONG_LOT" : eligibilityFailure(scanned) ||
      (scanned.expiry !== expectedMaterial.expiry ? "EXPIRY_MISMATCH" : "");
    const eligible = describeMaterial(expectedMaterial);
    const result = describeMaterial(scanned);
    const action = reason === "MATERIAL_EXPIRED" ? "Scan expiry failure" : reason ? "Scan mismatch" : "2D scan verified";
    const entry = append(actor, action, {
      oldValue: eligible, newValue: result + " | " + imageRef + " | " + pickLocation(run.pickSlot), reason,
      link: run.recovery, protocol: "OPC UA"
    }, ["Original", "Accurate", "Contemporaneous"]);
    if (reason) {
      append(mes, "Pick inhibited", {
        newValue: "Container held at " + pickLocation(run.pickSlot) + ". Quality disposition required.", link: entry.id, protocol: "MQTT"
      }, ["Complete", "Consistent"]);
      const kind = reason === "WRONG_LOT" ? "wrong-lot" : reason === "MATERIAL_EXPIRED" ? "expired-material" : "label-mismatch";
      hold(kind, eligible, result, imageRef, entry);
      return;
    }
    if (run.recoveryMode === "approve") {
      append(run.operator, "Verified container released to robot", {
        oldValue: run.operator + " | " + pickLocation(run.pickSlot), newValue: robot + " | " + lot + " | " + pickLocation(run.robotSlot),
        link: entry.id, protocol: "OPC UA"
      }, ["Attributable", "Complete"]);
    }
    run.recovery = "";
    run.recoveryMode = "";
    advance("Scan matched. The verified container is ready for transit.");
  }

  function transit() {
    if (!run.manual) checkClock();
    if (!run.transit) {
      const actor = run.manual ? run.operator : robot;
      append(actor, "Departed rack", {oldValue: pickLocation(run.robotSlot), newValue: "Corridor", protocol: "MQTT"}, ["Contemporaneous"]);
      run.transit = "corridor";
      run.location = "corridor";
      append(actor, "Corridor entered", {newValue: "Approved corridor waypoint", protocol: "MQTT"}, ["Attributable", "Consistent"]);
    } else if (!run.armed.includes("robot-stuck")) {
      const actor = run.manual ? run.operator : robot;
      append(actor, run.manual ? "Manual transfer performed" : "Airlock reached", {
        oldValue: "Corridor", newValue: "Airlock / pass-through", link: run.recovery, protocol: run.manual ? "MES" : "MQTT"
      }, ["Attributable", "Contemporaneous"]);
      run.recovery = "";
      run.location = "airlock";
      advance("Container at the airlock. Verify the pass-through scan and weight, then acknowledge custody.");
      return;
    }
    if (consume("robot-stuck")) {
      const entry = append(robot, "Robot halted", {
        oldValue: "Moving", newValue: "Stationary in corridor", reason: "ROBOT_STUCK", protocol: "MQTT"
      }, ["Original", "Contemporaneous"]);
      issue("robot-stuck", "Transit to the airlock", "Robot stopped in the corridor", "", entry);
      const assignment = append(mes, "Manual task assigned", {
        oldValue: robot, newValue: run.operator + " · collect verified container in corridor",
        reason: "ROBOT_STUCK", link: entry.id, protocol: "OPC UA"
      }, ["Attributable", "Complete"]);
      run.manual = true;
      run.manualTransit = true;
      run.recovery = assignment.id;
      run.summary = "Robot halted in the corridor. The assigned operator can complete the manual transfer to the airlock.";
    } else {
      run.summary = "Container in the corridor. Continue along the approved route to the airlock.";
    }
  }

  function handover() {
    const ref = append(run.manual ? run.operator : robot, "Pass-through checks recorded", {
      oldValue: "Expected " + lot + " · 2.00 kg ± 0.05 kg",
      newValue: "Scanned " + lot + " · observed 2.01 kg · within tolerance · pass-through occupied",
      protocol: "OPC UA"
    }, ["Accurate", "Original", "Contemporaneous"]);
    run.recovery = ref.id;
    run.summary = "Lot and weight passed. The operator must acknowledge receipt at Booth 01.";
    requireSignature("handover");
  }

  function reconcile() {
    const reviewed = run.issues.map(item => item.entryId + " " + item.kind).join(" | ");
    append(mes, "Exception register reconciled", {
      newValue: reviewed || "No exceptions recorded", protocol: "MES"
    }, ["Complete", "Available"]);
    advance(run.issues.length ? "Exception evidence is linked in the roll-up. QA can review and lock the batch." :
      "No exceptions recorded. QA can review the batch roll-up and lock the record.");
  }

  function review() {
    const result = append(mes, "Batch roll-up prepared", {
      newValue: batch + " | " + run.issues.length + " exception(s) | evidence " +
        (run.issues.map(item => item.entryId).join(", ") || "no exceptions"),
      protocol: "MES"
    }, ["Complete", "Legible", "Available"]);
    run.recovery = result.id;
    run.summary = "Review the batch and its exceptions. QA signature locks this record.";
    requireSignature("review");
  }

  function relatedEntries(entryId) {
    const issueIds = new Set(run.issues.map(item => item.entryId));
    if (!issueIds.has(entryId)) return Object.freeze([]);
    const original = run.audit.find(entry => entry.id === entryId);
    const chain = new Set([entryId]);
    const related = [];
    for (const entry of run.audit) {
      if (entry.id === original.link) related.push(entry);
      if (chain.has(entry.link) && !issueIds.has(entry.id)) {
        chain.add(entry.id);
        related.push(entry);
      }
    }
    return Object.freeze(related);
  }

  function draft() {
    const findings = run.issues.map(item => {
      const finding = item.kind + " at " + item.entryId + " (" + item.observed + ").";
      const responses = relatedEntries(item.entryId).map(entry =>
        entry.action + " at " + entry.id + " by " + entry.actor + ".");
      return [finding, ...responses].join(" ");
    });
    run.draft = findings.length ? batch + " recorded " + findings.join(" ") +
      " Review the linked dispositions against the locked record." :
      batch + " completed with all original checks recorded. No deviation was observed.";
    const entry = append("DRAFT-01", "Draft summary retained", {
      newValue: run.draft, link: run.archive.entryIds.at(-1), protocol: "MES"
    }, ["Original", "Legible"]);
    run.draftId = entry.id;
    run.summary = "Read the retained draft, edit the wording if needed, and sign the final addendum.";
    requireSignature("draft");
  }

  const stages = [null, checkMaterial, createOrder, dispatchRobot, scan, transit, handover, reconcile, review, draft];
  function step() {
    if (run.status !== "active") return fail("Use the current order or signature control.");
    stages[run.step]();
    return change();
  }

  function disposition(decision, userId, reason, meaning) {
    const evidence = run.exception;
    const actions = {approve: "Exception approved", reject: "Exception rejected", reroute: "Exception rerouted"};
    const result = {
      approve: "Manual recovery authorised. Select and verify eligible replacement material.",
      reroute: "Reroute authorised. Present eligible replacement material for a fresh check.",
      reject: "Order rejected. Material held and dispatch prohibited."
    }[decision];
    const signed = append(userId, actions[decision], {
      oldValue: evidence.observed, newValue: result, reason, meaning, link: evidence.entryId
    }, ["Attributable", "Original", "Complete"]);
    run.summary = result;
    run.pending = null;
    if (decision === "reject") {
      run.status = "rejected";
      if (run.armed.length) {
        run.summary += " Scheduled fault injections cleared.";
        run.armed = [];
      }
      return;
    }
    const previousSlot = run.pickSlot;
    run.pickSlot += 1;
    const reroutedPick = decision === "reroute" && run.step === 4;
    let authority = signed;
    if (run.order) {
      const previous = run.order;
      if (reroutedPick) run.robotSlot = run.pickSlot;
      run.order = freezeTree({...previous, revision: previous.revision + 1, source: pickLocation(run.pickSlot),
        route: transportRoute(run.pickSlot, run.robotSlot)});
      authority = append(mes, "Transport order revised", {
        oldValue: previous.id + " revision " + previous.revision + " | " + previous.route,
        newValue: run.order.id + " revision " + run.order.revision + " | " + run.order.route,
        reason, link: signed.id, protocol: "VDA 5050-style order / MQTT"
      }, ["Original", "Attributable", "Consistent"]);
    }
    const assignment = append(reroutedPick ? fleet : mes,
      reroutedPick ? "Replacement pick routed" : "Replacement task assigned", {
        oldValue: pickLocation(previousSlot) + " · original container held",
        newValue: (reroutedPick ? robot : run.operator) + " · " + pickLocation(run.pickSlot) +
          " · fresh verification required", reason, link: authority.id,
        protocol: reroutedPick ? "VDA 5050-style order / MQTT" : "MES"
      }, ["Attributable", "Consistent", "Complete"]);
    run.recovery = assignment.id;
    run.recoveryMode = decision;
    run.status = "active";
    run.exception = null;
    if (run.step === 1) run.materialRecord = "ready";
  }

  function lock(userId, reason, meaning) {
    const entry = append(userId, "Batch record locked", {
      oldValue: "Open review", newValue: meaning + " | B-001 locked and retained",
      reason, meaning, link: run.recovery
    }, ["Attributable", "Enduring", "Available"]);
    run.archive = freezeTree({
      id: "EBR-B-001", batch, lockedUtc: entry.utc, entryIds: run.audit.map(row => row.id),
      exceptions: run.issues.map(item => item.entryId), reviewer: userId
    });
    run.locked = true;
    run.recovery = "";
    advance("Batch record locked. Retrieve the record or prepare an optional summary addendum.");
  }

  function sign(input = {}) {
    if (run.status !== "signature" || !run.pending) return fail("There is no signature request.");
    if (!input || typeof input !== "object") return fail("Complete the signature fields.");
    const {userId, password, reason, meaning, decision, text} = input;
    const pending = run.pending;
    const userValid = pending.role === "operator" ? userId === run.operator :
      typeof userId === "string" && /^qa[.][a-z0-9][a-z0-9._-]{0,35}$/i.test(userId);
    if (!userValid) return fail(pending.role === "operator" ? "Use the operator ID that started this order." :
      "Use a QA demo ID such as qa.mlee.");
    if (typeof password !== "string" || !password.length) return fail("Enter a demo password.");
    if (!pending.reasons.includes(reason) || meaning !== pending.meaning) return fail("Choose a listed reason and confirm the signature meaning.");
    if (pending.type === "exception") {
      if (!["approve", "reroute", "reject"].includes(decision)) return fail("Choose a disposition.");
      disposition(decision, userId, reason, meaning);
    } else {
      if (pending.type === "draft" && (typeof text !== "string" || !text.trim() || text.length > 4000)) {
        return fail("Enter a reviewed summary of 1 to 4000 characters.");
      }
      run.pending = null;
      if (pending.type === "handover") {
        append(userId, "Custody acknowledged", {
          oldValue: run.manual ? "Manual carrier " + run.operator : robot,
          newValue: "Booth 01", reason, meaning, link: run.recovery
        }, ["Attributable", "Accurate", "Contemporaneous"]);
        run.recovery = "";
        run.location = "booth";
        advance("Custody accepted at Booth 01. Reconcile the exception register.");
      } else if (pending.type === "review") {
        lock(userId, reason, meaning);
      } else {
        run.finalSummary = text.trim();
        const final = append(userId, "Final summary signed", {
          oldValue: run.draft, newValue: run.finalSummary, reason, meaning, link: run.draftId
        }, ["Attributable", "Complete", "Enduring"]);
        run.addendum = freezeTree({draft: run.draft, final: run.finalSummary, meaning,
          reviewer: userId, draftId: run.draftId, finalId: final.id});
        advance("Walkthrough complete. The locked batch and signed addendum are available for retrieval.");
      }
    }
    return change();
  }

  function skipDraft() {
    if (!run.locked || run.step !== 9 || run.status !== "active") return fail("An optional unsigned addendum can be skipped before drafting.");
    append(run.operator, "Summary addendum skipped", {newValue: "Optional draft declined", link: run.archive.entryIds.at(-1)}, ["Complete"]);
    advance("Walkthrough complete. The locked batch is available for retrieval.");
    return change();
  }

  function injectFault(name) {
    if (!availableFaults().includes(name)) return fail("This fault is unavailable at the current stage.");
    run.armed.push(name);
    return change();
  }

  function retrieve() {
    if (!run.locked) return null;
    return freezeTree({archive: run.archive, entries: run.audit.slice(0, run.archive.entryIds.length),
      addendum: run.addendum});
  }

  function reset() {
    try { window.sessionStorage.removeItem(storeKey); } catch { /* Disk-open sessions may lack storage. */ }
    run = fresh();
    window.dispatchEvent(new Event("demoreset"));
    return change();
  }

  function auditCsv() {
    const columns = ["seq", "id", "utc", "local", "actor", "action", "oldValue", "newValue", "reason", "link", "tags", "protocol", "meaning"];
    const rows = run.audit.map(entry => columns.map(key => key === "tags" ? entry.tags.join(" | ") : entry[key]));
    const quote = value => '"' + String(value).replaceAll('"', '""') + '"';
    return [columns, ...rows].map(row => row.map(quote).join(",")).join("\r\n") + "\r\n";
  }

  function scene3d() {
    return window.cleanroomView?.snapshot() || {view: "2d", ready: false};
  }

  window.demo = Object.freeze({state, start, step, sign, injectFault, auditCsv, relatedEntries, retrieve, skipDraft, reset, scene3d});
})();
