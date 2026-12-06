(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const demo = window.demo;
  const dialog = $("signature-dialog");
  const fast = new URLSearchParams(location.search).get("fast") === "1";
  const stages = ["schedule", "erp", "mes", "robot", "ready"];
  const stageLabels = {schedule: "Schedule", erp: "ERP", mes: "MES", robot: "Robot", ready: "Batch ready"};
  const locations = {
    dock: "Fleet dock", rack: "Warehouse rack", corridor: "Corridor",
    airlock: "Prep room pass-through", quarantine: "Reject rack",
  };
  let architecture = false;
  let shownSignature = null;
  let playing = false;
  let timer = 0;
  let renderedAudit = [];
  let chosenReason = "";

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

  const DWELL = {
    show: 1500,
    mes: 2000,
    dispatch: 800,
    ack: 600,
    align: 600,
    scan: 2000,
    location: 1800,
    brief: 1000,
    gap: 400,
    reconcile: 2000,
    summary: 1500,
  };

  function delayFor(current) {
    if (fast || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return 240;
    const speed = Number($("play-speed").value) || 1;
    return (DWELL[current.dwell] || 800) / speed;
  }

  function motionReady() {
    const floorReady = window.plantMotionSettled ? window.plantMotionSettled() : true;
    const view = window.cleanroomView;
    const roomReady = view && typeof view.motionSettled === "function" ? view.motionSettled() : true;
    return floorReady && roomReady;
  }

  function stopPlay() {
    playing = false;
    clearTimeout(timer);
    $("auto-play").setAttribute("aria-pressed", "false");
    $("auto-play").textContent = "Resume";
  }

  function queuePlay() {
    clearTimeout(timer);
    if (!playing) return;
    const current = demo.state();
    if (current.pending) return;
    if (current.status === "ready") {
      stopPlay();
      $("auto-play").textContent = "Pause";
      return;
    }
    const dwell = delayFor(current);
    const waitMotion = () => {
      if (!playing) return;
      if (!motionReady()) {
        timer = setTimeout(waitMotion, 80);
        return;
      }
      timer = setTimeout(() => {
        if (!playing) return;
        if (!motionReady()) {
          waitMotion();
          return;
        }
        const result = demo.next();
        if (!result.ok) {
          stopPlay();
          showError(result.error);
        }
      }, dwell);
    };
    waitMotion();
  }

  function kick() {
    playing = true;
    $("auto-play").setAttribute("aria-pressed", "true");
    $("auto-play").textContent = "Pause";
    const current = demo.state();
    if (current.pending || current.status === "ready") return;
    const result = demo.next();
    if (!result.ok) stopPlay();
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

  function renderExceptions(s) {
    const body = $("exceptions-body");
    body.replaceChildren();
    $("exceptions-empty").hidden = s.exceptions.length > 0;
    $("exception-count").textContent = String(s.exceptions.length);
    for (const row of s.exceptions) {
      const tr = element("tr");
      tr.className = row.status === "Open" ? "exception-open" : "exception-closed";
      const stamp = row.time ? row.time.slice(11, 19) : "";
      tr.append(
        element("td", stamp),
        element("td", row.step),
        element("td", row.severity),
        element("td", row.status),
        element("td", row.signer || "—"),
      );
      body.append(tr);
    }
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
      host.append(element("p", "The scheduler balances equipment, material availability and the roster, then proposes a slot. A person still releases the staging order."));
      host.append(weekBoard(s));
      if (s.proposal) host.append(element("p", "Scheduled: Batch B-001 · Tue 08:00 · Line 1 · Product X drug substance · 200 L.", "story-note"));
    } else if (view === "erp") {
      const order = s.order;
      host.append(element("p", "ERP created this process order and set the status to Released. That does not start the robot."));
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
      host.append(element("p", "ISA-95 handoff received. The batch record comes from the version-locked master recipe.", "story-note"));
      host.append(element("p", s.batchStatus, "status-chip"));
      const list = element("ul", undefined, "bom");
      for (const row of s.pickList) {
        const item = element("li");
        item.append(element("strong", row.name), element("span", row.quantity + " · FEFO " + row.lot + " · exp " + row.expiry + " · " + row.state));
        list.append(item);
      }
      host.append(element("h3", "Material pick list"), list);
    } else if (view === "robot" || view === "reconcile") {
      if (s.beat === "awaitRelease") {
        host.append(element("p", "The pick list is ready and the robot is still at the dock. Sign to release the staging order. Meaning: Staging order released."));
      }
      host.append(element("p", "Trip " + (s.activeTrip || Math.min(s.trips + 1, 3)) + " of 3 · " + s.staged.length + " staged", "story-note"));
      const list = element("ul", undefined, "bom");
      for (const row of s.pickList) {
        const item = element("li");
        item.append(element("strong", row.name), element("span", row.lot + " · exp " + row.expiry + " · " + row.state));
        list.append(item);
      }
      host.append(list);
      if (s.beat === "scan-kit-expired") host.append(element("p", "Robot stopped. LOT-K1099 expired 2026-11-15, before the server date 2026-12-08.", "status-chip"));
      if (view === "reconcile") host.append(element("p", "3/3 staged. The expired container is in quarantine and the replacement lot is in the prep room.", "status-chip"));
    } else {
      const passed = s.storyChecks || s.checksPassed;
      const exceptions = s.storyExceptions || s.exceptions.length || 1;
      host.append(element("p", "Batch status", "eyebrow"), element("p", "Ready to start", "status-chip"));
      const info = element("dl", undefined, "facts");
      facts(info, [
        ["Automated checks passed", String(passed)],
        ["Exceptions signed", String(exceptions)],
        ["Open deviations", "0"],
        ["Staged", s.staged.length + " / 3"],
      ]);
      host.append(info);
      const jump = element("a", "Open the full audit trail", "text-button");
      jump.href = "#audit-section";
      jump.id = "show-audit";
      host.append(jump);
    }
    const beatTitles = [
      ["awaitRelease", "Release staging order"],
      ["dispatch", "Mission sent"],
      ["ack", "Order acknowledged"],
      ["approach", "Driving to the rack"],
      ["scan-kit-expired", "Expired label"],
      ["scan-", "Label scan"],
      ["pick", "Pick"],
      ["drive-reject", "Driving to the reject bay"],
      ["drive-", "Driving to staging"],
      ["locate-reject", "Reject location"],
      ["locate-", "Location scan"],
      ["rescan", "Container re-scan"],
      ["deliver", "Place"],
      ["quarantine", "Quarantine"],
      ["home", "Return to dock"],
      ["reconciled", "Reconcile"],
    ];
    const beatTitle = beatTitles.find(([prefix]) => s.beat === prefix || s.beat.startsWith(prefix));
    $("step-title").textContent = view === "summary" ? "Batch ready" : (beatTitle ? beatTitle[1] : stageLabels[s.stage]);
    $("step-description").textContent = s.summary;
  }

  function renderFlow(s) {
    for (const node of $("flow-bar").querySelectorAll("[data-stage]")) {
      const stage = node.dataset.stage;
      const done = stages.indexOf(stage) < stages.indexOf(s.stage);
      node.classList.toggle("done", done);
      if (stage === s.stage) node.setAttribute("aria-current", "step");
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
    plant.dataset.locationId = pose.locationId || "";
    plant.dataset.stagedCount = String(pose.stagedCount || 0);
    plant.dataset.bayFull = pose.bayFull ? "1" : "0";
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
    $("alarm").hidden = !(s.pending && s.pending.type === "expired");
  }

  function refreshSign() {
    const other = chosenReason === "OTHER";
    $("other-field").hidden = !other;
    const textOk = !other || $("sig-text").value.trim().length > 0;
    $("sign-submit").disabled = !chosenReason || !textOk;
  }

  function chooseReason(reason, label) {
    chosenReason = reason;
    $("reason-button").textContent = label;
    $("reason-list").hidden = true;
    $("reason-button").setAttribute("aria-expanded", "false");
    for (const option of $("reason-list").querySelectorAll("[role=option]")) {
      option.setAttribute("aria-selected", String(option.dataset.reason === reason));
    }
    if (reason !== "OTHER") $("sig-text").value = "";
    refreshSign();
  }

  function openSignature(s) {
    const pending = s.pending;
    if (!pending) return;
    $("sig-user").value = "demo.reviewer";
    $("sig-password").value = "demo-only";
    $("sig-meaning").value = pending.meaning;
    const evidence = s.issues.at(-1);
    const box = $("sig-evidence");
    if (evidence) {
      box.hidden = false;
      box.replaceChildren(element("strong", "Expected " + evidence.expected), element("p", "Observed " + evidence.observed));
    } else box.hidden = true;
    const suggestion = $("sig-suggestion");
    if (pending.suggested) {
      suggestion.hidden = false;
      suggestion.textContent = "AI-suggested: " + pending.suggested.rationale;
    } else suggestion.hidden = true;
    if (shownSignature !== pending) {
      chosenReason = "";
      $("reason-button").textContent = "Choose a reason";
      $("sig-text").value = "";
      $("other-field").hidden = true;
      $("reason-list").hidden = true;
      $("reason-button").setAttribute("aria-expanded", "false");
      $("sign-submit").disabled = true;
      $("sig-error").hidden = true;
      shownSignature = pending;
      if (pending.suggested) chooseReason(pending.suggested.reason, pending.suggested.label);
    }
    if (!dialog.open) dialog.showModal();
  }

  function closeSignature() {
    $("reason-list").hidden = true;
    $("reason-button").setAttribute("aria-expanded", "false");
    if (dialog.open) dialog.close();
  }

  function render() {
    const s = demo.state();
    if (s.cursor < 0 && s.audit.length === 0) {
      architecture = false;
      shownSignature = null;
      closeSignature();
    }
    $("run-status").textContent = s.status === "ready" ? "Ready to start"
      : s.status === "signature" ? "Human intervention"
      : s.status === "release" ? "Awaiting release"
      : s.batchStatus || "Running";
    $("run-status").dataset.status = s.status === "ready" ? "complete" : s.status === "signature" || s.status === "release" ? "signature" : "active";
    renderFlow(s);
    renderStory(s);
    renderAudit(s);
    renderExceptions(s);
    renderPlant(s);
    $("material-result").textContent = s.summary;
    const release = s.pending && s.pending.type === "release";
    $("release-form").hidden = !release;
    if (!s.pending || release) {
      shownSignature = null;
      closeSignature();
    } else openSignature(s);
    showError();
  }

  $("auto-play").addEventListener("click", () => {
    if (playing) stopPlay();
    else kick();
  });
  $("play-speed").addEventListener("change", () => {
    if (playing) queuePlay();
  });
  $("reset").addEventListener("click", () => {
    stopPlay();
    renderedAudit = [];
    shownSignature = null;
    demo.reset();
    kick();
  });
  $("arch-toggle").addEventListener("click", () => { architecture = !architecture; renderPlant(demo.state()); });
  $("map-toggle").addEventListener("click", () => { architecture = false; renderPlant(demo.state()); });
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
  $("reason-button").addEventListener("click", () => {
    const open = $("reason-list").hidden;
    $("reason-list").hidden = !open;
    $("reason-button").setAttribute("aria-expanded", String(open));
  });
  $("reason-list").addEventListener("click", event => {
    const option = event.target.closest("[data-reason]");
    if (!option) return;
    chooseReason(option.dataset.reason, option.textContent);
  });
  $("sig-text").addEventListener("input", refreshSign);
  $("sig-close").addEventListener("click", closeSignature);
  $("sig-cancel").addEventListener("click", closeSignature);
  $("alarm").addEventListener("click", () => openSignature(demo.state()));
  $("release-form").addEventListener("submit", event => {
    event.preventDefault();
    const result = demo.releaseStaging({
      userId: $("release-user").value.trim(),
      password: $("release-password").value,
      meaning: "Staging order released",
    });
    if (!result.ok) {
      $("release-error").hidden = false;
      $("release-error").textContent = result.error;
      return;
    }
    $("release-error").hidden = true;
  });
  $("signature-form").addEventListener("submit", event => {
    event.preventDefault();
    if ($("sign-submit").disabled) return;
    const result = demo.sign({
      userId: $("sig-user").value.trim(),
      password: $("sig-password").value,
      reason: chosenReason,
      meaning: $("sig-meaning").value,
      text: $("sig-text").value,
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
  kick();
})();
