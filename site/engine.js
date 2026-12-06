(() => {
  "use strict";

  const epoch = Date.UTC(2026, 11, 8, 0, 0, 0);
  const tick = 5000;
  const offset = 8 * 60 * 60 * 1000;
  const robot = "AMR-01";
  const materials = [
    {id: "media", name: "Media powder", need: "20 kg", pack: "2 × 10 kg drum", slot: 1, lot: "LOT-M1044", expiry: "2028-04-30"},
    {id: "buffer", name: "Buffer salt", need: "25 kg", pack: "1 × 25 kg drum", slot: 2, lot: "LOT-B2208", expiry: "2027-11-30"},
    {id: "kit", name: "Single-use bag kit", need: "1 kit", pack: "1 × kit", slot: 4, lot: "LOT-K3302", expiry: "2028-01-15",
      expired: {lot: "LOT-K1099", expiry: "2026-11-15", slot: 3}},
  ];
  const serverDay = "2026-12-08";
  const reviewer = "demo.reviewer";
  const expiryReasons = ["EXPIRED_REJECT", "EXPIRY_ENTRY_ERROR", "QUARANTINE", "OTHER"];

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
      summary: "The scheduler is balancing equipment, materials and the roster.",
      proposal: null, order: null, batchStatus: "", pickList: [],
      staged: [], trips: 0, issues: [], exceptions: [], pending: null, usedFaults: [],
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

  function approach(index, scanned) {
    const item = material(index);
    const slot = scanned ? scanned.slot : item.slot;
    const lot = scanned ? scanned.lot : item.lot;
    run.beat = "approach-" + item.id + (scanned ? "-expired" : "");
    run.stage = "robot";
    run.activeTrip = index + 1;
    setPose(pose("rack", slot, "approach", "shelf", lot, [], {subjectSlot: slot, highlight: "rack"}));
    append(robot, "Driving to warehouse rack", {
      newValue: item.name + " · rack slot " + slot,
      protocol: "MQTT",
    }, ["Contemporaneous", "Attributable"]);
    run.summary = robot + " is driving to the warehouse rack for " + item.name + ".";
  }

  function logPass(item, scanned) {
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
      newValue: scanned.lot + " · expiry " + scanned.expiry + " · after " + serverDay,
      link: scanId, protocol: "MES", outcome: "pass",
    }, ["Contemporaneous", "Accurate"]);
    append("MES-01", "FEFO check passed", {
      oldValue: "FEFO " + item.lot, newValue: scanned.lot + " is the FEFO lot",
      link: scanId, protocol: "MES", outcome: "pass",
    }, ["Accurate", "Consistent"]);
    return scanId;
  }

  function scan(index) {
    const item = material(index);
    const scanned = {lot: item.lot, expiry: item.expiry, slot: item.slot};
    run.beat = "scan-" + item.id;
    run.stage = "robot";
    setPose(pose("rack", scanned.slot, "scan", "shelf", scanned.lot, [], {
      subjectSlot: scanned.slot, highlight: "rack",
    }));
    logPass(item, scanned);
    run.summary = "Scan of " + scanned.lot + " passed identity, QC release, expiry and FEFO.";
  }

  function scanExpired() {
    const item = material(2);
    const scanned = item.expired;
    run.beat = "scan-kit-expired";
    run.stage = "robot";
    run.activeTrip = 3;
    setPose(pose("rack", scanned.slot, "scan", "shelf", scanned.lot, ["expired"], {
      subjectSlot: scanned.slot, highlight: "rack", tone: "sign",
      expiredSlot: scanned.slot, expiredKind: "record",
    }));
    const image = "FRAME-" + String(run.audit.length + 1).padStart(3, "0");
    const scan = append(robot, "Label scanned", {
      newValue: scanned.lot + " · " + image + " · " + item.name + " · expiry " + scanned.expiry,
      protocol: "OPC UA",
    }, ["Original", "Contemporaneous"]);
    append("MES-01", "Identity check passed", {
      oldValue: item.name, newValue: item.name + " · " + scanned.lot,
      link: scan.id, protocol: "MES", outcome: "pass",
    }, ["Accurate", "Consistent"]);
    const failed = append("MES-01", "Expiry check failed", {
      oldValue: "Expiry after " + serverDay,
      newValue: scanned.lot + " expired " + scanned.expiry,
      reason: "MATERIAL_EXPIRED", link: scan.id, protocol: "MES", outcome: "fail",
    }, ["Original", "Accurate"]);
    run.issues.push(freezeTree({
      kind: "expired", expected: "Expiry after " + serverDay,
      observed: scanned.lot + " expired " + scanned.expiry, entryId: failed.id, image,
    }));
    run.exceptions.push({
      id: failed.id, time: failed.local, step: "Trip 3 · " + item.name,
      severity: "High", status: "Open", signer: "",
      detail: scanned.lot + " expired " + scanned.expiry,
    });
    append("MES-01", "Robot hold", {
      newValue: robot + " stopped at rack slot " + scanned.slot + " · human intervention required",
      reason: "MATERIAL_EXPIRED", link: failed.id, protocol: "MQTT",
    }, ["Complete", "Contemporaneous"]);
    run.pending = freezeTree({
      type: "expired", role: "reviewer", meaning: "Exception reviewed by", reasons: [...expiryReasons],
    });
    run.status = "signature";
    run.exceptionCount += 1;
    run.summary = "Human intervention required. " + scanned.lot + " expired on " + scanned.expiry + ", before " + serverDay + ".";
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

  function quarantine() {
    const item = material(2);
    const scanned = item.expired;
    run.beat = "quarantine";
    run.stage = "robot";
    setPose(pose("quarantine", scanned.slot, "placed", "shelf", scanned.lot, ["expired"], {
      subjectSlot: scanned.slot, expiredSlot: scanned.slot, expiredKind: "record", highlight: "corridor",
    }));
    append(robot, "Expired container quarantined", {
      oldValue: scanned.lot + " held at rack slot " + scanned.slot,
      newValue: scanned.lot + " moved to the reject bay",
      reason: "MATERIAL_EXPIRED", protocol: "OPC UA",
    }, ["Original", "Attributable"]);
    run.summary = "The expired kit is in quarantine. " + robot + " will pick replacement " + item.lot + ".";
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
    run.summary = "Batch B-001 is ready to start. " + passed + " automated checks passed and 1 exception was signed.";
  }

  const script = [
    propose, releaseOrder, receiveOrder, preflight,
    () => approach(0), () => scan(0), () => pick(0), () => drive(0), () => deliver(0), () => home(0),
    () => approach(1), () => scan(1), () => pick(1), () => drive(1), () => deliver(1), () => home(1),
    () => approach(2, material(2).expired), scanExpired,
    quarantine,
    () => approach(2), () => scan(2), () => pick(2), () => drive(2), () => deliver(2), () => home(2),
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
    const {userId, password, reason, meaning, text} = input;
    const note = typeof text === "string" ? text.trim() : "";
    if (userId !== reviewer) return fail("Use the demo reviewer id already filled in.");
    if (typeof password !== "string" || !password.length) return fail("The demo password is already filled in.");
    if (!run.pending.reasons.includes(reason) || meaning !== run.pending.meaning) return fail("Choose a listed reason and confirm the signature meaning.");
    if (reason === "OTHER" && !note) return fail("Describe the other reason before signing.");
    const pending = run.pending;
    const evidence = run.issues.at(-1);
    append(userId, "Exception signed", {
      oldValue: evidence ? evidence.observed : pending.type,
      newValue: "Quarantine the expired container and stage the replacement lot" + (note ? " · " + note : ""),
      reason, meaning, link: evidence ? evidence.entryId : "",
    }, ["Attributable", "Enduring", "Original"]);
    const open = run.exceptions.find(row => row.status === "Open");
    if (open) {
      open.status = "Signed and closed";
      open.signer = userId;
    }
    run.pending = null;
    run.status = "active";
    run.summary = "Review signed by " + userId + ". The robot will quarantine the expired kit and pick a valid lot.";
    return change();
  }

  function state() {
    return freezeTree({
      ...run,
      audit: [...run.audit],
      pickList: [...run.pickList],
      staged: [...run.staged],
      issues: [...run.issues],
      exceptions: run.exceptions.map(row => ({...row})),
      usedFaults: [...run.usedFaults],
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

  window.demo = Object.freeze({state, next, sign, auditCsv, reset, scene3d});
})();
