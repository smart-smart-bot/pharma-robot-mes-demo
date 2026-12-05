(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const demo = window.demo;
  const dialog = $("signature-dialog");
  const fast = new URLSearchParams(location.search).get("fast") === "1";
  const stages = ["schedule", "erp", "mes", "robot", "ready"];
  const stageLabels = {schedule: "Schedule", erp: "ERP", mes: "MES", robot: "Robot", ready: "Batch ready"};
  const reasonLabels = {
    FEFO_REQUIRED: "Enforce the FEFO lot",
    LOT_MISPICK: "Wrong container presented",
    QUARANTINE: "Quarantine the container",
    MATERIAL_DISCREPANCY: "Material discrepancy",
    MANUAL_RECOVERY: "Manual recovery",
    ROBOT_CLEARED: "Robot cleared",
    SERVER_TIME: "Keep server time",
    CLOCK_CORRECTED: "Clock corrected",
  };
  const locations = {dock: "Fleet dock", rack: "Warehouse rack", corridor: "Corridor", airlock: "Prep room pass-through"};
  let lens = false;
  let architecture = false;
  let shownSignature = null;
  let playing = false;
  let timer = 0;
  let renderedAudit = [];

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function showError(message = "") {
    const node = $("interaction-error");
    node.textContent = message;
    node.hidden = !message;
  }

  function facts(parent, pairs) {
    const fragment = document.createDocumentFragment();
    for (const [label, value] of pairs) fragment.append(element("dt", label), element("dd", value));
    parent.replaceChildren(fragment);
  }

  function delay() {
    const speed = Number($("play-speed").value) || 1;
    return (fast ? 240 : 1300) / speed;
  }

  function stopPlay() {
    playing = false;
    clearTimeout(timer);
    $("auto-play").setAttribute("aria-pressed", "false");
    $("auto-play").textContent = "Auto-play";
  }

  function queuePlay() {
    clearTimeout(timer);
    if (!playing) return;
    const current = demo.state();
    if (current.pending) return;
    if (current.status === "ready") {
      stopPlay();
      return;
    }
    timer = setTimeout(() => {
      const result = demo.next();
      if (!result.ok) {
        stopPlay();
        showError(result.error);
      }
    }, delay());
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
    const tags = element("div", undefined, "tag-cell");
    for (const tag of row.tags) tags.append(element("span", tag, "principle"));
    tags.hidden = !lens;
    action.append(tags);
    tr.append(identity, action);
    return tr;
  }

  function renderAudit(s) {
    const body = $("audit-body");
    if (!s.audit.length || s.audit[0] !== renderedAudit[0]) {
      body.replaceChildren();
      renderedAudit = [];
    }
    const fragment = document.createDocumentFragment();
    s.audit.slice(renderedAudit.length).forEach(row => fragment.append(buildRow(row)));
    body.append(fragment);
    renderedAudit = s.audit;
    $("event-count").textContent = s.audit.length + (s.audit.length === 1 ? " event" : " events");
    $("audit-empty").hidden = !!s.audit.length;
    $("audit-scroll").classList.toggle("has-events", !!s.audit.length);
  }

  function weekBoard(s) {
    const wrap = element("div", undefined, "week");
    const days = [
      ["Mon", "Line hold", "Cleaning"],
      ["Tue", "08:00 · Line 1", s.proposal ? "B-001 · Product X" : "Open"],
      ["Wed", "Line 1 free", "Open"],
      ["Thu", "Line 2 only", "Other order"],
      ["Fri", "Roster thin", "No new batch"],
    ];
    for (const [day, line, label] of days) {
      const card = element("article");
      if (day === "Tue" && s.proposal) card.className = "proposed";
      card.append(element("h3", day), element("p", line), element("strong", label));
      wrap.append(card);
    }
    return wrap;
  }

  function renderStory(s) {
    const host = $("story-body");
    const view = s.stage === "ready" && s.beat === "summary" ? "summary"
      : s.stage === "ready" ? "reconcile"
      : s.stage;
    host.replaceChildren();
    if (view === "schedule") {
      host.append(element("p", "The optimiser balances equipment, material availability and the people roster."));
      host.append(weekBoard(s));
      host.append(element("p", s.proposal
        ? "Proposed: Batch B-001 · Tue 08:00 · Line 1 · Product X drug substance · 200 L. Prep room is clear and three FEFO lots are on hand."
        : "Tue early shift has two staging operators. Line 1 and the prep room are free. Run the scheduler.", "story-note"));
    } else if (view === "erp") {
      const order = s.order;
      host.append(element("p", "Generic ERP process order. No vendor system is connected."));
      const info = element("dl", undefined, "facts");
      facts(info, [["Order no.", order.number], ["Product", order.product], ["Batch", order.batch], ["Batch size", order.size],
        ["Recipe", order.recipe + " version " + order.recipeVersion], ["Status", order.status], ["Start", order.due]]);
      host.append(info);
      const bom = element("ul", undefined, "bom");
      for (const line of order.bom) {
        const item = element("li");
        item.append(element("strong", line.name), element("span", line.quantity + " · " + line.pack));
        bom.append(item);
      }
      host.append(element("h3", "Bill of materials"), bom);
    } else if (view === "mes") {
      host.append(element("p", "ISA-95 message arrived from ERP. MES built the batch from the approved, version-locked recipe.", "story-note"));
      host.append(element("p", s.batchStatus, "status-chip"));
      const list = element("ul", undefined, "bom");
      for (const row of s.pickList) {
        const item = element("li");
        item.append(element("strong", row.name), element("span", row.quantity + " · FEFO " + row.lot + " · exp " + row.expiry + " · " + row.state));
        list.append(item);
      }
      host.append(element("h3", "Material pick list"), list);
    } else if (view === "robot" || view === "reconcile") {
      host.append(element("p", "Trip " + s.trips + " of 3 · " + (s.staged.length) + " staged", "story-note"));
      const list = element("ul", undefined, "bom");
      for (const row of s.pickList) {
        const item = element("li");
        item.append(element("strong", row.name), element("span", row.lot + " · " + row.state));
        list.append(item);
      }
      host.append(list);
      if (view === "reconcile") host.append(element("p", "3/3 staged. Quantities and lots match. No open deviations.", "status-chip"));
    } else {
      const passed = s.storyChecks || s.checksPassed;
      const exceptions = s.storyExceptions || 1;
      host.append(element("p", "Batch status", "eyebrow"), element("p", "Ready to start", "status-chip"));
      const info = element("dl", undefined, "facts");
      facts(info, [
        ["Automated checks passed", String(passed)],
        ["Exceptions reviewed and signed", String(exceptions)],
        ["Open deviations", "0"],
        ["Staged", s.staged.length + " / 3"],
      ]);
      host.append(info);
      const jump = element("a", "Open the full audit trail", "text-button");
      jump.href = "#audit-section";
      jump.id = "show-audit";
      host.append(jump);
    }
    $("step-title").textContent = view === "summary" ? "Review by exception" : stageLabels[s.stage];
    $("step-description").textContent = s.summary;
    $("next").hidden = s.status === "ready";
    $("next-label").textContent = s.status === "signature" ? "Review exception"
      : s.cursor < 0 ? "Run scheduler" : s.beat === "reconciled" ? "Show summary" : "Next";
  }

  function renderFlow(s) {
    const order = stages;
    const current = s.stage;
    for (const node of $("flow-bar").querySelectorAll("[data-stage]")) {
      const stage = node.dataset.stage;
      const done = order.indexOf(stage) < order.indexOf(current);
      node.classList.toggle("done", done);
      if (stage === current) node.setAttribute("aria-current", "step");
      else node.removeAttribute("aria-current");
    }
  }

  function renderPlant(s) {
    $("map-toggle").setAttribute("aria-pressed", String(!architecture));
    $("arch-toggle").setAttribute("aria-pressed", String(architecture));
    $("plant-views").hidden = architecture;
    $("architecture-graphic").hidden = !architecture;
    const pose = s.pose;
    const plant = $("plant-views");
    plant.dataset.robotPosition = pose.stop;
    plant.dataset.robotSlot = String(pose.slot || 1);
    plant.dataset.phase = pose.phase;
    plant.dataset.payload = pose.payload;
    plant.dataset.faults = (pose.faults || []).join(",");
    plant.dataset.highlight = pose.highlight || "";
    plant.dataset.tone = pose.tone || "verify";
    plant.dataset.fast = fast ? "1" : "0";
    plant.dataset.lot = pose.lot || "";
    plant.dataset.expiredKind = pose.expiredKind || "";
    plant.dataset.subjectSlot = String(pose.subjectSlot || pose.slot || 1);
    plant.dataset.wrongSlot = String(pose.wrongSlot || 0);
    plant.dataset.expiredSlot = String(pose.expiredSlot || 0);
    const latest = s.audit.at(-1);
    window.renderPlant({
      position: pose.stop, slot: pose.slot, payload: pose.payload, status: s.status,
      fast, architecture, sequence: latest?.seq || 0, audit: s.audit,
    });
    $("location").textContent = pose.stop === "rack" ? "Warehouse slot " + pose.slot : locations[pose.stop] || pose.stop;
    $("custody").textContent = pose.payload === "gripper" ? "AMR-01" : pose.payload === "hatch" ? "Prep room" : s.staged.length ? "Prep room / dock" : "Warehouse";
    $("trip-count").textContent = s.trips + " / 3";
  }

  function openSignature(s) {
    const pending = s.pending;
    if (!pending || shownSignature === pending) {
      if (pending && !dialog.open) dialog.showModal();
      return;
    }
    $("sig-user").value = "demo.reviewer";
    $("sig-password").value = "demo-only";
    $("sig-meaning").value = pending.meaning;
    $("sig-reason").replaceChildren(new Option("Choose a reason code", ""));
    for (const reason of pending.reasons) $("sig-reason").add(new Option((reasonLabels[reason] || reason) + " · " + reason, reason));
    $("sig-error").hidden = true;
    const evidence = s.issues.at(-1);
    const box = $("sig-evidence");
    if (evidence) {
      box.hidden = false;
      box.replaceChildren(element("strong", "Expected " + evidence.expected), element("p", "Observed " + evidence.observed));
    } else box.hidden = true;
    shownSignature = pending;
    if (!dialog.open) dialog.showModal();
    $("sig-reason").focus();
  }

  function closeSignature() {
    if (dialog.open) dialog.close();
  }

  function render() {
    const s = demo.state();
    if (s.cursor < 0 && s.audit.length === 0) {
      lens = architecture = false;
      $("lens-toggle").setAttribute("aria-pressed", "false");
      shownSignature = null;
      closeSignature();
    }
    $("run-status").textContent = s.status === "ready" ? "Ready to start" : s.status === "signature" ? "Review required" : s.batchStatus || "Scheduling";
    $("run-status").dataset.status = s.status === "ready" ? "complete" : s.status === "signature" ? "signature" : "active";
    renderFlow(s);
    renderStory(s);
    renderAudit(s);
    renderPlant(s);
    $("material-result").textContent = s.summary;
    for (const node of document.querySelectorAll("[data-fault]")) {
      const name = node.dataset.fault;
      const armed = s.pending && ((name === "expired-material" && s.pending.type === "expired") || (name === "robot-stuck" && s.pending.type === "stuck") || (name === "clock-drift" && s.pending.type === "clock"));
      node.disabled = !s.availableFaults.includes(name);
      node.setAttribute("aria-pressed", String(!!armed || s.usedFaults.includes(name)));
    }
    $("more-exceptions").hidden = s.status !== "ready" && s.beat !== "summary";
    if (!s.pending) {
      shownSignature = null;
      closeSignature();
    } else openSignature(s);
    showError();
  }

  $("next").addEventListener("click", () => {
    const s = demo.state();
    if (s.pending) {
      openSignature(s);
      return;
    }
    const result = demo.next();
    if (!result.ok) showError(result.error);
  });
  $("auto-play").addEventListener("click", () => {
    playing = !playing;
    $("auto-play").setAttribute("aria-pressed", String(playing));
    $("auto-play").textContent = playing ? "Pause" : "Auto-play";
    if (!playing) {
      clearTimeout(timer);
      return;
    }
    const current = demo.state();
    if (!current.pending && current.status !== "ready") {
      const result = demo.next();
      if (!result.ok) stopPlay();
    } else queuePlay();
  });
  $("play-speed").addEventListener("change", () => {
    if (playing) queuePlay();
  });
  $("reset").addEventListener("click", () => {
    stopPlay();
    renderedAudit = [];
    demo.reset();
    $("next").focus();
  });
  $("arch-toggle").addEventListener("click", () => { architecture = !architecture; renderPlant(demo.state()); });
  $("map-toggle").addEventListener("click", () => { architecture = false; renderPlant(demo.state()); });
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
  for (const node of document.querySelectorAll("[data-fault]")) {
    node.addEventListener("click", () => {
      const result = demo.injectFault(node.dataset.fault);
      if (!result.ok) showError(result.error);
    });
  }
  $("sig-close").addEventListener("click", closeSignature);
  $("sig-cancel").addEventListener("click", closeSignature);
  dialog.addEventListener("close", () => {
    if (!$("next").hidden) $("next").focus();
  });
  dialog.addEventListener("keydown", event => {
    if (event.key !== "Tab") return;
    const controls = Array.from(dialog.querySelectorAll("button, input, select")).filter(node => !node.disabled && node.getClientRects().length);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  $("signature-form").addEventListener("submit", event => {
    event.preventDefault();
    const result = demo.sign({
      userId: $("sig-user").value.trim(),
      password: $("sig-password").value,
      reason: $("sig-reason").value,
      meaning: $("sig-meaning").value,
    });
    if (!result.ok) {
      $("sig-error").hidden = false;
      $("sig-error").textContent = result.error;
      return;
    }
    $("sig-error").hidden = true;
  });
  window.addEventListener("demochange", () => {
    render();
    if (playing) queuePlay();
  });
  render();
})();
