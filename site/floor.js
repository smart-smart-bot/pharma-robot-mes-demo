(() => {
  "use strict";

  const waypoints = {
    corridor: { x: 276, y: 263, path: "V249Q144 263 158 263H276", name: "corridor" },
    airlock: { x: 477, y: 240, path: "H463Q477 263 477 249V240", name: "airlock" },
    passthrough: { x: 477, y: 212, path: "V212", name: "pass-through" },
    booth: { x: 477, y: 165, path: "V165", name: "dispensing booth" }
  };
  const rackPositions = [144, 222, 76, 181];
  function rackStop(slot) {
    return {x: rackPositions[(slot - 1) % rackPositions.length], y: 169, offset: 0, name: "Rack A / pick slot " + slot};
  }

  const floorMarkup = `
    <svg class="pf-map" viewBox="0 0 620 368" role="img" aria-labelledby="pf-title pf-description" focusable="false">
      <title id="pf-title">Fictional material transport floor</title>
      <desc id="pf-description">The robot carries the container from the staging racks along the corridor to the airlock. The container passes through the hatch to the dispensing booth.</desc>
      <defs>
        <pattern id="pf-blueprint" width="18" height="18" patternUnits="userSpaceOnUse">
          <path d="M18 0H0V18" fill="none" stroke="#36545a" stroke-opacity=".40" stroke-width=".9"/>
        </pattern>
        <pattern id="pf-air-hatch" width="8" height="8" patternUnits="userSpaceOnUse">
          <path d="M-2 2L2 -2M0 8L8 0M6 10L10 6" fill="none" stroke="#5a807c" stroke-opacity=".23"/>
        </pattern>
        <pattern id="pf-door" width="8" height="8" patternUnits="userSpaceOnUse">
          <path d="M0 8L8 0" fill="none" stroke="#abccbd" stroke-width="2"/>
        </pattern>
        <g id="pf-crate">
          <path d="M0 1L5 -3H21L17 1Z" fill="#71837c"/>
          <path d="M17 1L21 -3V13L17 17Z" fill="#344a4b"/>
          <rect y="1" width="17" height="16" rx="1" fill="#506967" stroke="#9fb3a9" stroke-width=".9"/>
          <path d="M2.5 5H14.5M6 13H11" fill="none" stroke="#bdc6ac" stroke-width="1.3"/>
        </g>
        <g id="pf-racking">
          <path d="M-3 5L3 -1H117V60L113 65H-3Z" fill="#0e252c"/>
          <path d="M0 4L6 -1H116L111 4Z" fill="#91aaa1"/>
          <rect y="4" width="112" height="55" fill="#304b4d" stroke="#77968c" stroke-width="1.2"/>
          <use href="#pf-crate" x="8" y="11"/><use href="#pf-crate" x="36" y="11"/>
          <use href="#pf-crate" x="64" y="11"/><use href="#pf-crate" x="87" y="11"/>
          <use href="#pf-crate" x="8" y="35"/><use href="#pf-crate" x="36" y="35"/>
          <use href="#pf-crate" x="64" y="35"/><use href="#pf-crate" x="87" y="35"/>
          <path d="M0 31H112M0 57H112" stroke="#97aba2" stroke-width="2.1"/>
          <path d="M2 2V61M56 4V61M110 2V61" stroke="#b0c3b4" stroke-width="2.3"/>
        </g>
      </defs>

      <rect width="620" height="368" fill="#10252c"/>
      <path d="M0 0H620V368H0Z" fill="url(#pf-blueprint)"/>
      <g stroke="#72958e" opacity=".6" fill="none" stroke-width="1">
        <path d="M12 20H22M17 15V25M598 20H608M603 15V25M12 348H22M17 343V353M598 348H608M603 343V353"/>
        <path d="M27 16H593M27 13V19M284 13V19M593 13V19M27 352H593M27 349V355M384 349V355M593 349V355" stroke-dasharray="2 4"/>
      </g>
      <rect x="28" y="30" width="565" height="306" fill="#284348"/>
      <path d="M29 212H383V334H29Z" fill="#20373e"/>
      <path d="M285 31H592V211H285Z" fill="#29494a"/>
      <path d="M384 212H592V335H384Z" fill="#2c4b4b"/>
      <path d="M384 212H592V335H384Z" fill="url(#pf-air-hatch)"/>
      <rect x="28" y="30" width="565" height="306" fill="url(#pf-blueprint)"/>

      <!-- Fixed equipment inside each material-handling zone. -->
      <use href="#pf-racking" transform="translate(53 89) scale(.90)"/>
      <use href="#pf-racking" transform="translate(169 89) scale(.72 .90)"/>
      <g fill="none" stroke-linejoin="round">
        <path d="M323 78L333 69H561V135L554 142H322Z" fill="#192e33"/>
        <path d="M322 78L332 71H558L550 78Z" fill="#819b91" stroke="#9eb4a7"/>
        <path d="M322 78H550V136H322Z" fill="#466368" stroke="#9bb4a9" stroke-width="1.6"/>
        <path d="M550 78L558 71V129L550 136Z" fill="#314d50" stroke="#79958c"/>
        <path d="M330 85H389V122H330Z" fill="#2b484c" stroke="#819d94"/>
        <path d="M336 90H383M336 96H383M336 102H383M336 108H383M336 114H383" stroke="#77978f" stroke-width="2"/>
        <path d="M401 84H541V121H401Z" fill="#2d494d" stroke="#829f95"/>
        <path d="M411 85V113H532V85" stroke="#66827d"/>
        <path d="M322 124H550V135H322Z" fill="#748f86" stroke="#afc1b1"/>
        <rect x="446" y="114" width="58" height="11" rx="2" fill="#3d5b59" stroke="#a6b8a8"/>
        <ellipse cx="475" cy="114" rx="23" ry="4.7" fill="#c0c6aa" stroke="#92a697"/>
        <path d="M466 94V110Q475 115 484 110V94" fill="#87a29b" stroke="#c5d3bb"/>
        <ellipse cx="475" cy="94" rx="9" ry="3.3" fill="#b7c6ae" stroke="#d6dcc1"/>
        <rect x="516" y="102" width="15" height="13" rx="1.5" fill="#21403f" stroke="#95b4a3"/>
        <path d="M519 108H528" stroke="#8fd8b4" stroke-width="2"/>
      </g>
      <g stroke-linejoin="miter" fill="none">
        <path d="M28 30H593V336H28ZM284 30V212M28 212H105M181 212H445M509 212H593M384 212V237M384 287V336" stroke="#0f252c" stroke-width="9"/>
        <path d="M28 30H593V336H28ZM284 30V212M28 212H105M181 212H445M509 212H593M384 212V237M384 287V336" stroke="#90a9a0" stroke-width="3"/>
        <path d="M33 35H279M289 35H588M33 331H379M389 331H588" stroke="#66817d" stroke-width="1"/>
      </g>
      <g stroke="#95aea1" fill="none" stroke-width="1.2">
        <path d="M105 212V174M105 174A38 38 0 0 1 143 212M181 212V174M181 174A38 38 0 0 0 143 212" opacity=".57"/>
        <path d="M378 237H389V286H378ZM445 206H509V218H445Z" fill="url(#pf-door)"/>
        <path d="M441 197H513M441 227H513" stroke-width="2"/>
      </g>
      <path class="pf-route" fill="none" stroke="#142e35" stroke-width="8"/>
      <path class="pf-route" fill="none" stroke="#81c6b2" stroke-width="2.7" stroke-dasharray="6 6" stroke-linecap="round"/>
      <path id="pf-progress" fill="none" stroke="#69dfb8" stroke-width="3.4" pathLength="100" stroke-dasharray="0 100" stroke-linecap="round"/>
      <g fill="#1c373d" stroke="#b9ddc9" stroke-width="2">
        <circle id="pf-route-start" cx="144" cy="169" r="4.5"/><circle cx="276" cy="263" r="4.5"/>
        <circle cx="477" cy="240" r="4.5"/><circle cx="477" cy="165" r="4.5"/>
      </g>
      <g class="pf-room-label" fill="#e6eee2">
        <text x="48" y="61">Staging racks</text><text x="307" y="61">Dispensing booth</text>
        <text x="48" y="312">Corridor</text><text x="405" y="312">Airlock</text>
      </g>
      <g class="pf-detail-label" fill="#cae1d3">
        <text id="pf-rack-slot" x="48" y="80">Pick slot 1</text>
        <text x="398" y="186" text-anchor="end">Pass-through</text>
        <path d="M406 182H419L441 204" stroke="#96b8a8" stroke-width="1.3" fill="none"/>
      </g>
      <g id="pf-robot" transform="translate(144 169)">
        <circle class="pf-robot-ring" r="24" fill="#8ae6b4" fill-opacity=".09" stroke="#9ce5c8" stroke-opacity=".6" stroke-width="1.1" stroke-dasharray="3 4"/>
        <ellipse cx="1.5" cy="6" rx="20" ry="14" fill="#10232b" opacity=".63"/>
        <g stroke-linejoin="round">
          <path d="M-15 -8H14L17 -4V11L13 15H-12L-16 11Z" fill="#314a4e" stroke="#e5eee1" stroke-width="1.5"/>
          <path d="M-16 -10L-11 -14H10L16 -9V7L12 11H-12L-16 7Z" fill="#e4e9d5" stroke="#263b40" stroke-width="1.5"/>
          <rect x="-18" y="-6" width="3.8" height="12" rx="1.3" fill="#172d33"/>
          <rect x="14" y="-6" width="3.8" height="12" rx="1.3" fill="#172d33"/>
          <path d="M-11 6H-5M6 6H12" stroke="#158473" stroke-width="2.6" stroke-linecap="round"/>
          <circle cx="-4.5" cy="-.3" r="5" fill="#738c83" stroke="#3b504f" stroke-width="1.4"/>
          <path d="M-4.5 -1L2 -15L13 -10L19 -16" fill="none" stroke="#283e42" stroke-width="7.7" stroke-linecap="round"/>
          <path d="M-4.5 -1L2 -15L13 -10" fill="none" stroke="#eba958" stroke-width="5" stroke-linecap="round"/>
          <path d="M13 -10L19 -16" fill="none" stroke="#dadfca" stroke-width="3.4" stroke-linecap="round"/>
          <circle cx="2" cy="-15" r="2.4" fill="#fff2ce" stroke="#60513c" stroke-width=".8"/>
          <path d="M17 -19L21 -18L23 -14" stroke="#e8e9d3" stroke-width="2.2" fill="none"/>
        </g>
      </g>
      <g id="pf-manual-load" display="none">
        <circle r="16" fill="#152d33" stroke="#ffe4a6" stroke-dasharray="3 3"/>
        <path d="M-8 -5L0 -9L8 -5V6L0 10L-8 6Z" fill="#ebb362" stroke="#fff2c9" stroke-width="1.3"/>
        <path d="M-8 -5L0 -1L8 -5M0 -1V9" fill="none" stroke="#765526" stroke-width="1.6"/>
      </g>
    </svg>
    <div class="pf-legend"><span><i class="pf-robot-key" aria-hidden="true"></i>Mobile manipulator<span id="pf-position"></span></span><span><i class="pf-route-key" aria-hidden="true"></i>Transport route</span><span id="pf-manual-key" hidden></span></div>`;

  const architectureMarkup = `
    <div class="pf-arch">
      <div class="pf-arch-head"><h3>Message flow</h3><span>ISA-95</span></div>
      <div class="pf-topology" role="group" aria-label="MES exchanges batch events with the fleet manager, which sends transport orders to the robot.">
        <div class="pf-node">
          <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="15" rx="2"/><path d="M8 7h8m-8 4h5m-4 10h6m-3-3v3"/></svg>
          <small>Level 3</small><strong>MES</strong></div>
        <div class="pf-wire" data-link="mes" aria-hidden="true"><i></i></div>
        <div class="pf-node">
          <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="5" cy="17" r="2.5"/><circle cx="18.5" cy="5" r="2.5"/><path d="M7.5 17h7a3 3 0 0 0 0-6h-5a3 3 0 0 1 0-6H16"/></svg>
          <small>Dispatch</small><strong>Fleet manager</strong></div>
        <div class="pf-wire" data-link="robot" aria-hidden="true"><i></i></div>
        <div class="pf-node">
          <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="14" width="16" height="6" rx="2"/><path d="M6 20v1m10-1v1m-7-7 3-9 5 4 3-3m-1-2 3 2-1 2"/><circle cx="12" cy="5" r="1.8"/></svg>
          <small>Level 2 / 1</small><strong>Robot</strong></div>
      </div>
      <div class="pf-protocols"><span>OPC UA · MES events</span><span>MQTT · VDA 5050-style orders</span></div>
      <p class="pf-message" aria-live="polite"></p>
    </div>`;

  function isTransmission(entry) {
    return entry.protocol === "OPC UA" || entry.protocol.includes("MQTT");
  }

  let lastSequence = 0;
  let lastMessage = "";
  let previousStop = null;
  let currentSlot = 0;
  let stops;
  let activePulses = [];
  let motion = null;

  function pulseMessage(container, entry, index) {
    const outbound = entry.actor === "MES-01" || entry.actor === "FLEET-01";
    const path = entry.protocol === "OPC UA" || entry.actor === "MES-01" ? "mes" : "robot";
    const pulse = container.querySelector('[data-link="' + path + '"] i');
    if (!pulse.animate) return;
    const frames = outbound ? ["0%", "100%"] : ["100%", "0%"];
    const animation = pulse.animate([
      { left: frames[0], opacity: 0 },
      { opacity: 1, offset: .18 },
      { opacity: 1, offset: .82 },
      { left: frames[1], opacity: 0 }
    ], { duration: 540, delay: 550 * index, easing: "ease-in-out" });
    activePulses.push(animation);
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
      if (event.architecture && !reduced) {
        messages.forEach((entry, index) => pulseMessage(container, entry, index));
      }
    }
    const line = container.querySelector(".pf-message");
    const summary = lastMessage || "Awaiting the first transport message.";
    if (line.textContent !== summary) line.textContent = summary;
    lastSequence = sequence;
  }

  function routeFromSlot(floor, slot) {
    const rack = rackStop(slot);
    const result = {rack};
    const track = floor.querySelector("#pf-progress");
    let route = "M" + rack.x + " 169H144";
    for (const [name, point] of Object.entries(waypoints)) {
      route += point.path;
      track.setAttribute("d", route);
      result[name] = {...point, offset: track.getTotalLength()};
    }
    const total = result.booth.offset;
    for (const point of Object.values(result)) point.offset *= 100 / total;
    floor.querySelectorAll(".pf-route").forEach(line => line.setAttribute("d", route));
    floor.querySelector("#pf-route-start").setAttribute("cx", rack.x);
    return result;
  }

  function moveRobot(svg, from, to, reduced) {
    const robot = svg.querySelector("#pf-robot");
    const track = svg.querySelector("#pf-progress");
    if (motion) cancelAnimationFrame(motion);
    motion = null;
    robot.setAttribute("transform", "translate(" + to.x + " " + to.y + ")");
    track.setAttribute("stroke-dasharray", to.offset + " 100");
    if (!from || reduced) return;
    const withinRack = from.offset === 0 && to.offset === 0 && from.x !== to.x;
    if (!withinRack && from.offset >= to.offset) return;
    const total = track.getTotalLength();
    const started = performance.now();
    function animate(now) {
      const ratio = Math.min((now - started) / 650, 1);
      const eased = ratio * ratio * (3 - 2 * ratio);
      const percent = from.offset + (to.offset - from.offset) * eased;
      const point = withinRack ? {x: from.x + (to.x - from.x) * eased, y: to.y} :
        track.getPointAtLength(total * percent / 100);
      robot.setAttribute("transform", "translate(" + point.x + " " + point.y + ")");
      track.setAttribute("stroke-dasharray", percent + " 100");
      if (ratio < 1) motion = requestAnimationFrame(animate);
      else {
        robot.setAttribute("transform", "translate(" + to.x + " " + to.y + ")");
        motion = null;
      }
    }
    animate(started);
  }

  window.renderPlant = function renderPlant(event) {
    const floor = document.getElementById("floor-graphic");
    const architecture = document.getElementById("architecture-graphic");
    if (!floor || !architecture) return;
    if (!floor.firstElementChild) floor.innerHTML = floorMarkup;
    if (currentSlot !== event.robotSlot) {
      stops = routeFromSlot(floor, event.robotSlot);
      currentSlot = event.robotSlot;
    }
    const stop = Object.hasOwn(stops, event.position) ? stops[event.position] : stops.rack;
    const reduced = Boolean(event.fast) || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (previousStop !== stop) moveRobot(floor, previousStop, stop, reduced || event.status === "idle");
    previousStop = stop;
    const position = floor.querySelector("#pf-position");
    const label = "At " + stop.name;
    if (position.textContent !== label) position.textContent = label;
    floor.querySelector("#pf-rack-slot").textContent = "Pick slot " + event.pickSlot;
    const materialStop = event.materialPosition === "rack" && event.containerSlot !== currentSlot ?
      rackStop(event.containerSlot) : stops[event.materialPosition] || stop;
    const load = floor.querySelector("#pf-manual-load");
    const loadKey = floor.querySelector("#pf-manual-key");
    load.setAttribute("display", materialStop === stop ? "none" : "inline");
    load.setAttribute("transform", "translate(" + materialStop.x + " " + materialStop.y + ")");
    loadKey.hidden = materialStop === stop;
    const received = materialStop === stops.booth;
    const loadCaption = received ? "Container received in dispensing booth" : "Container at " + materialStop.name;
    if (!loadKey.hidden) loadKey.textContent = loadCaption;
    floor.querySelector("#pf-description").textContent = "Staging racks connect to the corridor and airlock. Only the container crosses the pass-through to the dispensing booth. Robot at " + stop.name + ". " + loadCaption + ".";
    updateArchitecture(architecture, event, reduced);
  };
})();
