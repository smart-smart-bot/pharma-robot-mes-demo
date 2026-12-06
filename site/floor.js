(() => {
  "use strict";

  const points = {
    dock: {x: 118, y: 286},
    corridor: {x: 300, y: 286},
    airlock: {x: 486, y: 168},
    quarantine: {x: 200, y: 268},
  };
  const slotX = {1: 118, 2: 176, 3: 78, 4: 210};

  const floorMarkup = `
    <svg class="pf-map" viewBox="0 0 620 360" role="img" aria-labelledby="pf-title pf-description" focusable="false">
      <title id="pf-title">Warehouse to prep-room staging</title>
      <desc id="pf-description">The robot carries each material from the warehouse rack through the corridor to the prep-room pass-through.</desc>
      <rect width="620" height="360" fill="#10252c"/>
      <rect x="28" y="36" width="250" height="168" fill="#243f46"/>
      <rect x="28" y="220" width="564" height="104" fill="#1c3338"/>
      <rect x="392" y="36" width="200" height="168" fill="#274648"/>
      <g fill="none" stroke="#8eaea4" stroke-width="3">
        <path d="M28 36h564v288H28z"/>
        <path d="M278 36v168M392 36v184"/>
      </g>
      <g fill="#8fb3a4" font-size="18" font-family="Segoe UI, Arial, sans-serif">
        <text x="44" y="62">Warehouse rack</text>
        <text x="44" y="248">Corridor</text>
        <text x="408" y="62">Prep room</text>
        <text x="408" y="150">Pass-through</text>
      </g>
      <g>
        <rect x="150" y="292" width="100" height="28" fill="#8a3428" stroke="#f0c2b4"/>
        <text x="162" y="311" fill="#fff6f2" font-size="14" font-family="Segoe UI, Arial, sans-serif">REJ-01</text>
      </g>
      <g id="pf-robot" transform="translate(118 286)">
        <rect x="-16" y="-12" width="32" height="22" rx="4" fill="#e7eee4" stroke="#143038"/>
        <circle cx="0" cy="-2" r="4" fill="#0e7c74"/>
      </g>
      <g id="pf-load" display="none">
        <rect x="-8" y="-8" width="16" height="14" fill="#e7b15a" stroke="#fff2c9"/>
      </g>
    </svg>
    <div class="pf-legend"><span><i class="pf-robot-key" aria-hidden="true"></i>Mobile manipulator<span id="pf-position"></span></span><span><i class="pf-route-key" aria-hidden="true"></i>Staging route</span></div>`;

  const architectureMarkup = `
    <div class="pf-arch">
      <div class="pf-arch-head"><h3>Message flow</h3><span>ISA-95 L4 to L3</span></div>
      <div class="pf-topology" role="group" aria-label="Scheduler and ERP at Level 4 send an ISA-95 order to MES, which dispatches the robot through the fleet manager.">
        <div class="pf-node"><small>Level 4</small><strong>Scheduler</strong></div>
        <div class="pf-wire" data-link="plan" aria-hidden="true"><i></i></div>
        <div class="pf-node"><small>Level 4</small><strong>ERP</strong></div>
        <div class="pf-wire" data-link="isa" aria-hidden="true"><i></i></div>
        <div class="pf-node"><small>Level 3</small><strong>MES</strong></div>
        <div class="pf-wire" data-link="mes" aria-hidden="true"><i></i></div>
        <div class="pf-node"><small>Dispatch</small><strong>Fleet manager</strong></div>
        <div class="pf-wire" data-link="robot" aria-hidden="true"><i></i></div>
        <div class="pf-node"><small>Level 2 / 1</small><strong>Robot</strong></div>
      </div>
      <div class="pf-protocols"><span>ISA-95 · order</span><span>MQTT · VDA 5050-style mission</span><span>OPC UA · scan</span></div>
      <p class="pf-message" aria-live="polite"></p>
    </div>`;

  let lastSequence = 0;
  let lastMessage = "";
  let motion = null;
  let moving = false;
  let activePulses = [];
  const PX_PER_M = 90;

  function route(from, to) {
    const spine = points.corridor.y;
    const onSpine = point => Math.abs(point.y - spine) < 22;
    const pts = [{x: from.x, y: from.y}];
    const push = point => {
      const last = pts[pts.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) > 4) pts.push(point);
    };
    if (!onSpine(from)) push({x: from.x, y: spine});
    if (!onSpine(to)) {
      push({x: to.x, y: spine});
      push(to);
    } else push(to);
    return pts;
  }

  window.plantMotionSettled = function plantMotionSettled() {
    return !moving;
  };

  function targetPoint(event) {
    if (event.position === "rack") return {x: slotX[event.slot] || slotX[1], y: 110};
    return points[event.position] || points.dock;
  }

  function moveRobot(svg, from, to, reduced) {
    const robot = svg.querySelector("#pf-robot");
    if (motion) cancelAnimationFrame(motion);
    motion = null;
    const place = (point, heading) => {
      const turn = heading === undefined ? "" : " rotate(" + heading.toFixed(1) + ")";
      robot.setAttribute("transform", "translate(" + point.x + " " + point.y + ")" + turn);
    };
    if (!from || reduced) {
      moving = false;
      place(to);
      return;
    }
    const pointsOnPath = route(from, to);
    let heading = 0;
    let seg = 0;
    let along = 0;
    let turning = 0;
    let turnFrom = 0;
    let turnTo = 0;
    let speed = 0;
    const cruise = 0.8 * PX_PER_M;
    const accel = 0.4 * PX_PER_M;
    let last = performance.now();
    moving = true;
    function segmentLength(index) {
      const a = pointsOnPath[index];
      const b = pointsOnPath[index + 1];
      return Math.hypot(b.x - a.x, b.y - a.y);
    }
    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (turning > 0) {
        turning = Math.max(0, turning - dt);
        const ratio = turning === 0 ? 1 : 1 - turning / Math.max(0.001, turnFrom);
        heading = turnTo;
        const start = pointsOnPath[seg];
        place(start, heading);
        motion = requestAnimationFrame(frame);
        return;
      }
      if (seg >= pointsOnPath.length - 1) {
        moving = false;
        motion = null;
        place(pointsOnPath[pointsOnPath.length - 1], heading);
        return;
      }
      const length = segmentLength(seg);
      const remain = length - along;
      const finalSeg = seg === pointsOnPath.length - 2;
      const cap = finalSeg && remain < 0.6 * PX_PER_M ? 0.35 * PX_PER_M : cruise;
      const stopDist = speed * speed / (2 * accel);
      const desired = remain <= stopDist ? 0 : cap;
      speed += Math.max(-accel * dt, Math.min(accel * dt, desired - speed));
      const step = Math.min(remain, Math.max(0, speed) * dt);
      along += step;
      const a = pointsOnPath[seg];
      const b = pointsOnPath[seg + 1];
      const ratio = length ? along / length : 1;
      const point = {x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio};
      heading = Math.atan2(b.x - a.x, b.y - a.y) * 180 / Math.PI;
      place(point, heading);
      if (along >= length - 0.5) {
        seg += 1;
        along = 0;
        speed = 0;
        if (seg < pointsOnPath.length - 1) {
          const c = pointsOnPath[seg + 1];
          const nextHeading = Math.atan2(c.x - b.x, c.y - b.y) * 180 / Math.PI;
          let delta = nextHeading - heading;
          while (delta > 180) delta -= 360;
          while (delta < -180) delta += 360;
          turning = Math.abs(delta) / 40;
          turnFrom = turning;
          turnTo = nextHeading;
        }
      }
      motion = requestAnimationFrame(frame);
    }
    frame(last);
  }

  function isTransmission(entry) {
    return entry.protocol === "ISA-95" || entry.protocol === "OPC UA" || String(entry.protocol).includes("MQTT");
  }

  function linkFor(entry) {
    if (entry.protocol === "ISA-95") return "isa";
    if (entry.actor === "SCHED-01" || entry.actor === "ERP-01") return "plan";
    if (entry.protocol === "OPC UA" || entry.actor === "MES-01") return "mes";
    return "robot";
  }

  function pulseMessage(container, entry, index) {
    const pulse = container.querySelector('[data-link="' + linkFor(entry) + '"] i');
    if (!pulse || !pulse.animate) return;
    activePulses.push(pulse.animate([
      {offset: 0, opacity: 0},
      {offset: .2, opacity: 1},
      {offset: .8, opacity: 1},
      {offset: 1, opacity: 0},
    ], {duration: 540, delay: 420 * index, easing: "ease-in-out"}));
  }

  function updateArchitecture(container, event, reduced) {
    container.hidden = !event.architecture;
    if (!container.firstElementChild) container.innerHTML = architectureMarkup;
    const audit = event.audit || [];
    const sequence = Number(event.sequence) || audit.length;
    const changed = sequence !== lastSequence;
    if (changed || !event.architecture || reduced) {
      activePulses.forEach(animation => animation.cancel());
      activePulses = [];
    }
    if (!sequence || sequence < lastSequence) lastMessage = "";
    if (changed && sequence > lastSequence) {
      const messages = audit.slice(lastSequence, sequence).filter(isTransmission);
      const latest = messages.at(-1);
      if (latest) lastMessage = latest.id + " · " + latest.protocol + " — " + latest.action;
      if (event.architecture && !reduced) messages.forEach((entry, index) => pulseMessage(container, entry, index));
    }
    const line = container.querySelector(".pf-message");
    const summary = lastMessage || "Awaiting the schedule.";
    if (line && line.textContent !== summary) line.textContent = summary;
    lastSequence = sequence;
  }

  let previous = null;

  window.renderPlant = function renderPlant(event) {
    const floor = document.getElementById("floor-graphic");
    const architecture = document.getElementById("architecture-graphic");
    if (!floor || !architecture) return;
    if (!floor.firstElementChild) floor.innerHTML = floorMarkup;
    const next = targetPoint(event);
    const reduced = Boolean(event.fast) || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!previous || previous.x !== next.x || previous.y !== next.y) moveRobot(floor, previous, next, reduced || event.status === "idle");
    previous = next;
    const position = floor.querySelector("#pf-position");
    const label = event.position === "rack" ? "At warehouse slot " + event.slot : "At " + (event.position || "dock");
    if (position && position.textContent !== label) position.textContent = label;
    const load = floor.querySelector("#pf-load");
    if (load) {
      const carried = event.payload === "gripper";
      load.setAttribute("display", carried ? "inline" : "none");
      load.setAttribute("transform", "translate(" + (next.x + 18) + " " + (next.y - 6) + ")");
    }
    updateArchitecture(architecture, event, reduced);
  };
})();
