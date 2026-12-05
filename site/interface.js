(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const demo = window.demo;
  const dialog = $("signature-dialog");
  const fast = new URLSearchParams(location.search).get("fast") === "1";
  const stages = [
    ["Login & material check", "Start the dispense order. Verify that the lot is released, in date and assigned to this batch.", "Recheck replacement material"],
    ["Create transport order", "Issue a source, destination, quantity and due time using the simulated MES server clock.", "Create transport order"],
    ["Qualify & dispatch robot", "Check charge, calibration and maintenance status before assigning the zoned route.", "Qualify and dispatch"],
    ["Verify container at pick", "Read the 2D label and compare its lot, expiry and release status with the transport order.", "Scan material label"],
    ["Transit to airlock", "Follow the container through the corridor. Each waypoint adds a time-stamped entry.", "Depart staging rack"],
    ["Acknowledge handover", "Check the pass-through scan and measured weight. The operator signs for booth custody.", "Check scan and weight"],
    ["Reconcile exceptions", "Review deviations and their linked evidence before submitting the register for batch review.", "Reconcile register"],
    ["Review & lock batch", "Review the batch by exception. A QA signature locks the original record for retrieval.", "Review batch record"],
    ["Review optional AI draft", "A simulated agent drafts a summary from the recorded evidence. Review or edit it, then sign the addendum.", "Generate summary draft"]
  ];
  const signatures = {
    handover: ["Acknowledge custody", "Confirm receipt of the verified container at Booth 01."],
    exception: ["Sign QA disposition", "Review the evidence and choose how the held order should proceed."],
    review: ["Approve and lock batch", "Review the exception register and sign to lock the batch record."],
    draft: ["Review summary addendum", "Edit the draft as needed. Signing retains the original draft and the reviewed text."]
  };
  const locations = {rack: "Staging rack", corridor: "Corridor", airlock: "Airlock", booth: "Booth 01"};
  const statuses = {idle: "Awaiting start", active: "In progress", signature: "Signature required", rejected: "Order rejected", complete: "Complete"};
  const reasonLabels = {
    EVIDENCE_REVIEW: "Evidence reviewed", MATERIAL_DISCREPANCY: "Material discrepancy",
    CUSTODY_RECEIPT: "Custody receipt", HANDOVER_VERIFIED: "Handover verified",
    BATCH_REVIEW: "Batch review", EXCEPTIONS_RECONCILED: "Exceptions reconciled",
    SUMMARY_REVIEW: "Summary reviewed", SUMMARY_AMENDED: "Summary amended"
  };
  let lens = false;
  let architecture = false;
  let shownSignature = null;
  let previousState;
  let renderedAudit = [];

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function showError(id, message = "") {
    const node = $(id);
    node.textContent = message;
    node.hidden = !message;
  }

  function showResult(result) {
    if (!result.ok) showError("interaction-error", result.error);
  }

  function facts(parent, pairs) {
    const fragment = document.createDocumentFragment();
    for (const [label, value] of pairs) {
      fragment.append(element("dt", label), element("dd", value));
    }
    parent.replaceChildren(fragment);
  }

  function evidenceLink(id) {
    const link = element("a", id, "event-ref");
    link.href = "#audit-" + id;
    link.setAttribute("aria-label", "View audit entry " + id);
    return link;
  }

  function buildRow(row) {
    const tr = element("tr");
    tr.id = "audit-" + row.id;
    tr.dataset.seq = row.seq;
    tr.tabIndex = -1;
    const identity = element("td", undefined, "audit-identity");
    identity.append(element("strong", row.id));
    for (const [stamp, zone] of [[row.utc, "UTC"], [row.local, row.local.slice(-6)]]) {
      const time = element("time", stamp.slice(0, 10) + " " + stamp.slice(11, 19) + " " + zone);
      time.dateTime = stamp;
      identity.append(time);
    }
    const action = element("td");
    action.append(element("strong", row.action), element("small", "Actor · " + row.actor, "audit-actor"));
    if (row.oldValue) action.append(element("small", "Before · " + row.oldValue, "evidence-value"));
    if (row.newValue) action.append(element("small", "Recorded · " + row.newValue, "evidence-value"));
    if (row.meaning) action.append(element("small", "Signed · " + row.meaning));
    if (row.reason) action.append(element("small", "Reason · " + row.reason));
    if (row.protocol) action.append(element("small", "Channel · " + row.protocol));
    if (row.link) {
      const source = element("small", "Linked entry · ");
      source.append(evidenceLink(row.link));
      action.append(source);
    }
    const tags = element("div", undefined, "tag-cell");
    for (const tag of row.tags) tags.append(element("span", tag, "principle"));
    tags.hidden = !lens;
    action.append(tags);
    tr.append(identity, action);
    return tr;
  }

  function renderAudit(s) {
    const body = $("audit-body");
    const scroller = $("audit-scroll");
    const followsLatest = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 6;
    if (!s.audit.length || s.audit[0] !== renderedAudit[0]) {
      body.replaceChildren();
      renderedAudit = [];
    }
    const newRows = s.audit.slice(renderedAudit.length);
    const fragment = document.createDocumentFragment();
    newRows.forEach(row => fragment.append(buildRow(row)));
    body.append(fragment);
    for (const issue of s.issues) {
      const cell = $("audit-" + issue.entryId).lastElementChild;
      let details = cell.querySelector(".audit-evidence");
      if (!details) {
        details = issueDetails(issue, "audit");
        cell.append(details);
      } else if (details.open) {
        updateLinkedActions(details, issue, false);
      }
    }
    renderedAudit = s.audit;
    $("event-count").textContent = s.audit.length + (s.audit.length === 1 ? " event" : " events");
    $("audit-empty").hidden = !!s.audit.length;
    scroller.classList.toggle("has-events", !!s.audit.length);
    if (newRows.length && followsLatest) scroller.scrollTop = scroller.scrollHeight;
  }

  function scanImage(issue) {
    const figure = element("figure", undefined, "scanframe");
    const canvas = element("canvas");
    canvas.width = canvas.height = 25;
    canvas.setAttribute("aria-hidden", "true");
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fffefa";
    ctx.fillRect(0, 0, 25, 25);
    ctx.fillStyle = "#102e2b";
    const key = issue.imageRef + issue.observed;
    for (let y = 2; y < 23; y++) {
      for (let x = 2; x < 23; x++) {
        const bit = key.charCodeAt((y * 21 + x) % key.length) >> ((x + y) % 6);
        if (x === 2 || y === 22 || (bit & 1)) ctx.fillRect(x, y, 1, 1);
      }
    }
    figure.append(canvas, element("figcaption", "Simulated scan image · " + issue.imageRef + " · " + issue.observed.split(" · ")[0]));
    return figure;
  }

  function showEvidence(parent, issue) {
    parent.replaceChildren();
    parent.hidden = !issue;
    if (!issue) return;
    const heading = element("h4", "Original evidence · " + issue.entryId);
    const list = element("dl", undefined, "facts");
    facts(list, [["Expected", issue.expected], ["Observed", issue.observed]]);
    parent.append(heading, list);
    if (issue.imageRef) parent.append(scanImage(issue));
  }

  function updateLinkedActions(details, issue, inDialog) {
    const list = details.querySelector(".review-links");
    const linked = demo.relatedEntries(issue.entryId);
    for (const row of linked.slice(list.childElementCount)) {
      const item = element("li");
      item.append(inDialog ? element("strong", row.id) : evidenceLink(row.id),
        document.createTextNode(" · " + row.action + " · " + row.actor));
      if (row.reason) item.append(element("small", "Reason · " + row.reason));
      if (inDialog) {
        if (row.oldValue) item.append(element("small", "Before · " + row.oldValue));
        if (row.newValue) item.append(element("small", "Recorded · " + row.newValue));
        if (row.meaning) item.append(element("small", "Signed · " + row.meaning));
      }
      list.append(item);
    }
    list.parentElement.hidden = !linked.length;
  }

  function issueDetails(issue, context) {
    const audit = context === "audit";
    const inDialog = context === "dialog";
    const entry = element("details", undefined, audit ? "audit-evidence" : "issue-review");
    const kind = issue.kind.replaceAll("-", " ");
    entry.append(element("summary", audit ? "Inspect " + kind + " evidence" : kind + " · " + issue.entryId));
    const evidence = element("div");
    showEvidence(evidence, issue);
    if (!audit && !inDialog) evidence.append(evidenceLink(issue.entryId));
    const linked = element("div");
    linked.append(element("h4", "Linked entries"), element("ul", undefined, "review-links"));
    entry.append(evidence, linked);
    entry.addEventListener("toggle", () => {
      if (entry.open) updateLinkedActions(entry, issue, inDialog);
    });
    return entry;
  }

  function reviewList(parent, s) {
    parent.replaceChildren(element("h4", "Exception register · " + s.issues.length));
    if (!s.issues.length) {
      parent.append(element("p", "No exceptions recorded.", "issue-review"));
      return;
    }
    for (const issue of s.issues) {
      parent.append(issueDetails(issue, dialog.contains(parent) ? "dialog" : "register"));
    }
  }

  function archiveView() {
    const record = demo.retrieve();
    const parent = $("archive-content");
    parent.replaceChildren();
    if (!record) return;
    const info = element("dl", undefined, "facts");
    const a = record.archive;
    facts(info, [["Record", a.id], ["Locked (UTC)", a.lockedUtc], ["Reviewed by", a.reviewer],
      ["Evidence", record.entries.length + " entries · " + a.exceptions.length + " exceptions"],
      ["Retention", demo.state().retention === "tab" ? "Available in this tab after reload, until reset or tab closure" : "Available in this open page until reset"]]);
    parent.append(info);
    if (a.exceptions.length) {
      const register = element("div", undefined, "archive-register");
      reviewList(register, demo.state());
      parent.append(register);
    }
    const details = element("details");
    details.append(element("summary", "View locked entries"));
    const list = element("ol");
    for (const row of record.entries) {
      const item = element("li");
      item.append(evidenceLink(row.id), document.createTextNode(" · " + row.action + " · " + row.actor));
      list.append(item);
    }
    details.append(list);
    parent.append(details);
    if (record.addendum) {
      const {draft, final, reviewer} = record.addendum;
      parent.append(element("p", "Original draft · " + draft), element("p", "Signed by " + reviewer + " · " + final));
    }
  }

  function openSignature(s) {
    const pending = s.pending;
    if (!pending) return;
    const [title, hint] = signatures[pending.type];
    $("signature-form").reset();
    $("sig-title").textContent = title;
    $("sig-hint").textContent = hint;
    $("sig-user").value = pending.role === "qa" ? "qa.mlee" : s.operator;
    $("sig-password").value = "";
    $("sig-meaning").value = pending.meaning;
    $("decision-field").hidden = pending.type !== "exception";
    $("sig-decision").required = pending.type === "exception";
    $("draft-field").hidden = pending.type !== "draft";
    $("sig-text").value = pending.type === "draft" ? s.draft : "";
    $("sig-text").required = pending.type === "draft";
    $("sig-reason").replaceChildren(new Option("Choose a reason code", ""));
    for (const reason of pending.reasons) $("sig-reason").add(new Option((reasonLabels[reason] || reason) + " · " + reason, reason));
    showError("sig-error");
    const evidence = $("sig-evidence");
    showEvidence(evidence, s.exception);
    if (pending.type === "review") {
      evidence.hidden = false;
      reviewList(evidence, s);
    } else if (pending.type === "handover") {
      evidence.hidden = false;
      const check = s.audit.find(row => row.id === s.recovery);
      if (check) evidence.append(element("strong", check.id + " · " + check.action), element("p", check.newValue));
    }
    shownSignature = pending;
    if (!dialog.open) dialog.showModal();
    $("sig-title").tabIndex = -1;
    $("sig-title").focus();
  }

  function closeSignature() {
    $("sig-password").value = "";
    if (dialog.open) dialog.close();
  }

  function sceneCues(s) {
    const position = s.manualTransit ? "corridor" : s.location === "booth" ? "airlock" : s.location;
    const faults = [];
    if (s.usedFaults.includes("wrong-lot") || s.exception?.kind === "wrong-lot") faults.push("wrong-lot");
    if (s.materialRecord === "expired" || s.usedFaults.includes("expired-material") || s.exception?.kind === "expired-material") faults.push("expired");
    if (s.manual || s.usedFaults.includes("robot-stuck")) faults.push("stuck");
    if (s.usedFaults.includes("clock-drift")) faults.push("clock");
    let phase = "idle";
    if (s.manual && position === "corridor") phase = "stuck";
    else if (s.pending?.type === "handover" || s.location === "booth") phase = "placed";
    else if (position === "airlock") phase = "place";
    else if (position === "corridor") phase = "drive";
    else if (s.completed.includes(4)) phase = "carry";
    else if (s.step === 4) phase = "scan";
    else if (s.step === 3) phase = "approach";
    const handed = s.location === "booth" || s.pending?.type === "handover" ||
      (s.manualTransit && (s.location === "airlock" || s.location === "booth"));
    let payload = "shelf";
    if (s.location === "booth") payload = "booth";
    else if (handed) payload = "hatch";
    else if (s.completed.includes(4)) payload = "gripper";
    const action = s.audit.at(-1)?.action || "";
    let highlight = "";
    const tone = s.status === "signature" ? "sign" : "verify";
    if (s.status === "signature") {
      if (s.pending?.type === "exception" && s.step <= 4) highlight = "rack";
      else if (s.pending?.type === "exception" && position === "corridor") highlight = "corridor";
      else highlight = "booth";
    } else if (phase === "scan" || phase === "approach") highlight = "rack";
    else if (phase === "stuck") highlight = "corridor";
    else if (phase === "place" || phase === "placed") highlight = "booth";
    else if (/eligibility verified|Material check blocked|Replacement presented/.test(action)) highlight = "rack";
    else if (/Clock skew|Robot clock reported|Server time confirmed/.test(action)) highlight = "rack";
    const subject = s.pickSlot || 1;
    let lot = "LOT-A1234";
    let expiredKind = "";
    if (s.exception?.kind === "wrong-lot") lot = "LOT-W4302";
    else if (s.materialRecord === "expired") {
      lot = "LOT-E1379";
      expiredKind = "record";
    } else if (faults.includes("expired")) expiredKind = "scan";
    let wrongSlot = 0;
    if (faults.includes("wrong-lot")) {
      wrongSlot = s.exception?.kind === "wrong-lot" || s.status === "rejected" || subject === 1 ? subject : subject - 1;
    }
    let expiredSlot = 0;
    if (faults.includes("expired")) {
      expiredSlot = s.exception?.kind === "expired-material" || expiredKind === "record" || subject === 1 ? subject : subject - 1;
    }
    return {position, faults, phase, payload, highlight, tone, lot, expiredKind, subject, wrongSlot, expiredSlot};
  }

  function renderPlantView(s) {
    $("map-toggle").setAttribute("aria-pressed", String(!architecture));
    $("arch-toggle").setAttribute("aria-pressed", String(architecture));
    $("plant-views").hidden = architecture;
    $("architecture-graphic").hidden = !architecture;
    const cues = sceneCues(s);
    const position = cues.position;
    const materialPosition = s.pending?.type === "handover" ? "passthrough" : s.location;
    const robotSlot = s.robotSlot || 1;
    const plant = $("plant-views");
    plant.dataset.robotPosition = position;
    plant.dataset.robotSlot = robotSlot;
    plant.dataset.phase = cues.phase;
    plant.dataset.payload = cues.payload;
    plant.dataset.faults = cues.faults.join(",");
    plant.dataset.highlight = cues.highlight;
    plant.dataset.tone = cues.tone;
    plant.dataset.fast = fast ? "1" : "0";
    plant.dataset.lot = cues.lot;
    plant.dataset.expiredKind = cues.expiredKind;
    plant.dataset.subjectSlot = String(cues.subject);
    plant.dataset.wrongSlot = String(cues.wrongSlot);
    plant.dataset.expiredSlot = String(cues.expiredSlot);
    const containerSlot = s.completed.includes(4) ? robotSlot : s.pickSlot;
    const latest = s.audit.at(-1);
    window.renderPlant({step: s.step, position, materialPosition, robotSlot, containerSlot, pickSlot: s.pickSlot, status: s.status,
      faults: s.armed, architecture, fast, sequence: latest?.seq || 0, action: latest?.action || "", audit: s.audit});
    $("location").textContent = position === "rack" ? "Rack A / pick slot " + robotSlot : locations[position];
    $("custody").textContent = s.location === "booth" ? "Booth 01" : s.manualTransit && s.location === "airlock" ? s.operator :
      s.completed.includes(4) ? "AMR-01" : "Staging";
  }

  function render() {
    const s = demo.state();
    if (s.status === "idle" && s.armed.length === 0) {
      $("start-order").reset();
      $("order-details").open = $("archive-details").open = false;
      $("order-values").replaceChildren();
      $("archive-content").replaceChildren();
      $("review-summary").replaceChildren();
      lens = architecture = false;
      $("lens-toggle").setAttribute("aria-pressed", "false");
    }
    showError("interaction-error");
    const stage = stages[s.step - 1];
    $("run-status").textContent = s.exception && s.pending ? "Quality hold" : s.locked && s.status === "active" ? "Batch locked" : statuses[s.status];
    $("run-status").dataset.status = s.status;
    $("progress-count").textContent = s.completed.length + " / 9 complete";
    const track = $("step-track");
    if (!track.children.length) {
      stages.forEach((_, index) => track.append(element("li", String(index + 1), "step-marker")));
    }
    Array.from(track.children).forEach((node, index) => {
      const step = index + 1;
      const done = s.completed.includes(step);
      const current = step === s.step && !done;
      node.classList.toggle("finished", done);
      node.classList.toggle("current", current);
      if (current) node.setAttribute("aria-current", "step");
      else node.removeAttribute("aria-current");
      const label = step + ". " + stages[index][0] + " · " + (done ? "complete" : current ? "current" : "upcoming");
      node.title = label;
      node.setAttribute("aria-label", label);
    });
    $("step-number").textContent = "STEP " + String(s.step).padStart(2, "0") + " / 09";
    $("step-title").textContent = s.status === "complete" ? "Batch walkthrough complete" : s.status === "rejected" ? "Order rejected" : stage[0];
    $("step-description").textContent = s.status === "complete" ? "Retrieve the locked batch record below or export the full trail as CSV." :
      s.status === "rejected" ? "The held material cannot proceed. The decision and supporting evidence are available in the audit trail." : stage[1];
    $("start-order").hidden = s.status !== "idle";
    $("stage-controls").hidden = s.status === "idle";
    $("material-result").textContent = s.summary;
    const button = $("step-button");
    button.hidden = s.status === "complete" || s.status === "rejected";
    button.firstElementChild.textContent = s.pending ? signatures[s.pending.type][0] :
      s.step === 4 && s.recoveryMode === "approve" ? "Verify replacement as operator" :
      s.step === 4 && s.recoveryMode === "reroute" ? "Scan replacement at slot " + s.pickSlot :
      s.step === 5 && s.transit ? (s.manualTransit ? "Complete manual transfer" : "Continue to airlock") : stage[2];
    $("skip-draft").hidden = !(s.step === 9 && s.status === "active");
    showEvidence($("exception-evidence"), s.exception);
    const review = $("review-summary");
    review.hidden = ![7, 8].includes(s.step);
    if (!review.hidden) reviewList(review, s);
    $("order-details").hidden = !s.order;
    if (s.order && s.order !== previousState?.order) {
      const o = s.order;
      facts($("order-values"), [["Order", o.id], ["Revision", o.revision || 1], ["Material", o.material], ["Lot", o.lot], ["Quantity", o.quantity],
        ["Source", o.source], ["Destination", o.destination], ["Created (UTC)", o.createdUtc], ["Due (UTC)", o.dueUtc], ["Route", o.route]]);
    }
    $("archive-details").hidden = !s.locked;
    if (s.locked && $("archive-details").open) archiveView();
    for (const node of document.querySelectorAll("[data-fault]")) {
      const fault = node.dataset.fault;
      const armed = s.armed.includes(fault);
      const used = s.usedFaults.includes(fault);
      node.disabled = !s.availableFaults.includes(fault);
      node.dataset.armed = String(armed);
      const label = node.firstElementChild.textContent;
      const hint = armed ? "Queued" : used ? "Triggered" : node.disabled ? "Unavailable" : "Queue fault";
      node.title = hint;
      node.setAttribute("aria-label", label + " · " + hint);
      node.lastElementChild.textContent = armed ? "Queued" : used ? "✓" : node.disabled ? "—" : "+";
    }
    renderAudit(s);
    renderPlantView(s);
    if (!s.pending) {
      shownSignature = null;
      closeSignature();
    } else if (s.pending !== shownSignature) {
      openSignature(s);
    }
    if (previousState?.status === "idle" && s.status === "active" && !s.pending) button.focus({preventScroll: true});
    previousState = s;
  }

  $("start-order").addEventListener("submit", event => {
    event.preventDefault();
    showResult(demo.start($("operator").value.trim(), $("material").value));
  });
  $("step-button").addEventListener("click", () => {
    const s = demo.state();
    if (s.pending) openSignature(s);
    else showResult(demo.step());
  });
  $("skip-draft").addEventListener("click", () => showResult(demo.skipDraft()));
  for (const node of document.querySelectorAll("[data-fault]")) {
    node.addEventListener("click", () => showResult(demo.injectFault(node.dataset.fault)));
  }
  $("reset").addEventListener("click", () => {
    showResult(demo.reset());
    $("operator").focus({preventScroll: true});
  });
  $("arch-toggle").addEventListener("click", () => { architecture = !architecture; renderPlantView(demo.state()); });
  $("map-toggle").addEventListener("click", () => { architecture = false; renderPlantView(demo.state()); });
  $("lens-toggle").addEventListener("click", () => {
    lens = !lens;
    $("lens-toggle").setAttribute("aria-pressed", String(lens));
    document.querySelectorAll(".tag-cell").forEach(cell => { cell.hidden = !lens; });
  });
  $("export").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([demo.auditCsv()], {type: "text/csv;charset=utf-8"}));
    const link = element("a");
    link.href = url;
    link.download = "B-001-audit-trail.csv";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $("archive-details").addEventListener("toggle", () => { if ($("archive-details").open) archiveView(); });
  $("sig-close").addEventListener("click", closeSignature);
  $("sig-cancel").addEventListener("click", closeSignature);
  dialog.addEventListener("close", () => {
    $("sig-password").value = "";
    const {status} = demo.state();
    if (status === "complete") $("archive-details").querySelector("summary").focus({preventScroll: true});
    else if (status === "rejected") $("audit-scroll").focus();
    else if (!$("stage-controls").hidden && !$("step-button").hidden) $("step-button").focus({preventScroll: true});
  });
  dialog.addEventListener("keydown", event => {
    if (event.key !== "Tab") return;
    const controls = Array.from(dialog.querySelectorAll("button, input, select, textarea, summary")).filter(node => !node.disabled && node.getClientRects().length);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  $("signature-form").addEventListener("submit", event => {
    event.preventDefault();
    const result = demo.sign({userId: $("sig-user").value.trim(), password: $("sig-password").value,
      meaning: $("sig-meaning").value, reason: $("sig-reason").value, decision: $("sig-decision").value, text: $("sig-text").value});
    $("sig-password").value = "";
    if (!result.ok) showError("sig-error", result.error);
  });
  window.addEventListener("demochange", render);
  render();
})();
