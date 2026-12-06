// The batch controls and SVG plan are already usable when this module starts.
export function mountFloorViewer() {
  const plant = document.getElementById("plant-views");
  const canvas = document.getElementById("cleanroom-3d");
  const overlay = document.getElementById("scene-overlay");
  const diagram = document.getElementById("floor-graphic");
  const controls = document.getElementById("floor-view-controls");
  const cameraModes = document.getElementById("camera-modes");
  const planButton = document.getElementById("floor-plan-toggle");
  const roomButton = document.getElementById("floor-dimension");
  const note = document.getElementById("floor-view-note");
  const status = document.getElementById("robot-cam-status");
  const small = matchMedia("(max-width: 899px)");
  const lowPower = navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4;
  const cameras = [["cam-orbit", "orbit"], ["cam-follow", "follow"], ["cam-shoulder", "shoulder"], ["cam-eye", "eye"]];
  let createRoom, room, wantsRoom = false, inViewport = true, cameraMode = "orbit", pinnedActivity = "";

  function sceneState() {
    const data = plant.dataset;
    return {
      stop: data.robotPosition || "rack",
      slot: Number(data.robotSlot) || 1,
      phase: data.phase || "idle",
      payload: data.payload || "shelf",
      faults: (data.faults || "").split(",").filter(Boolean),
      highlight: data.highlight || "",
      tone: data.tone || "verify",
      fast: data.fast === "1",
      lot: data.lot || "",
      locationId: data.locationId || "",
      stagedCount: Number(data.stagedCount) || 0,
      bayFull: data.bayFull === "1",
      expiredKind: data.expiredKind || "",
      subjectSlot: Number(data.subjectSlot) || 1,
      wrongSlot: Number(data.wrongSlot) || 0,
      expiredSlot: Number(data.expiredSlot) || 0,
    };
  }

  function publishStatus() {
    const summary = room?.perception?.().summary || "";
    if (status && status.textContent !== summary) status.textContent = summary;
  }

  function display(showRoom, message = "") {
    canvas.hidden = !showRoom;
    if (overlay) overlay.hidden = !showRoom;
    diagram.hidden = showRoom;
    if (cameraModes) cameraModes.hidden = !showRoom;
    planButton.setAttribute("aria-pressed", String(!showRoom));
    roomButton.setAttribute("aria-pressed", String(showRoom));
    note.hidden = !message;
    if (note.textContent !== message) note.textContent = message;
    if (!showRoom && status) status.textContent = "";
    room?.setRunning(showRoom && inViewport && !document.hidden);
  }

  function release() {
    room?.dispose();
    room = null;
  }

  function fallback(message) {
    wantsRoom = false;
    display(false, message);
    release();
  }

  function activityOf(phase) {
    if (phase === "drive" || phase === "approach") return "travel";
    if (phase === "scan" || phase === "scanLocation" || phase === "rescan" || phase === "pick" || phase === "place") return "work";
    return "idle";
  }

  function autoCamera(next) {
    const playing = document.getElementById("auto-play")?.getAttribute("aria-pressed") === "true";
    if (!playing) return;
    const activity = activityOf(next.phase);
    if (pinnedActivity === activity) return;
    const mode = activity === "travel" ? "follow" : activity === "work" ? "shoulder" : "orbit";
    if (cameraMode !== mode) selectCamera(mode, true);
  }

  function draw() {
    if (!wantsRoom || !createRoom || !inViewport || !plant.clientWidth || document.hidden) {
      room?.setRunning(false);
      return;
    }
    try {
      autoCamera(sceneState());
      if (!room) {
        const light = small.matches || lowPower;
        const context = canvas.getContext("webgl2", {
          alpha: false,
          antialias: !lowPower || navigator.hardwareConcurrency > 2,
        });
        if (!context || context.isContextLost()) {
          fallback("WebGL is unavailable. The 2D plan is ready.");
          return;
        }
        room = createRoom(canvas, context, light);
        room.setCamera(cameraMode);
      }
      const width = plant.clientWidth;
      room.setRunning(true);
      room.draw(width, Math.round(width * 2 / 3), sceneState());
      display(true);
      publishStatus();
    } catch {
      fallback("The 3D room could not render. The 2D plan is ready.");
    }
  }

  function selectCamera(next, automatic) {
    if (!automatic) pinnedActivity = activityOf(sceneState().phase);
    cameraMode = next;
    for (const [id, mode] of cameras) {
      document.getElementById(id)?.setAttribute("aria-pressed", String(mode === next));
    }
    room?.setCamera(next);
    publishStatus();
  }

  async function selectRoom() {
    wantsRoom = true;
    if (!createRoom) {
      display(false, "Loading the 3D room…");
      try {
        ({createRoom} = await import("./vendor/cleanroom-3d.js"));
      } catch {
        if (wantsRoom) fallback("The 3D room could not load. The 2D plan is ready.");
        return;
      }
    }
    draw();
  }

  planButton.addEventListener("click", () => {
    wantsRoom = false;
    display(false);
  });
  roomButton.addEventListener("click", selectRoom);
  for (const [id, mode] of cameras) {
    document.getElementById(id)?.addEventListener("click", () => selectCamera(mode));
  }
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    fallback("The WebGL connection was lost. The 2D plan is ready.");
  });
  new ResizeObserver(draw).observe(plant);
  new IntersectionObserver(([entry]) => {
    inViewport = entry.isIntersecting;
    if (inViewport) draw();
    else room?.setRunning(false);
  }).observe(plant);
  window.addEventListener("demochange", draw);
  window.addEventListener("demoreset", release);
  document.addEventListener("visibilitychange", draw);
  window.addEventListener("pagehide", release);
  window.addEventListener("pageshow", draw);
  window.cleanroomView = {
    snapshot: () => ({
      view: canvas.hidden ? "2d" : "3d",
      ready: !canvas.hidden && Boolean(room),
      robotPose: room?.robotPose() || null,
      motionSettled: room ? room.motionSettled() : true,
    }),
    motionSettled: () => (room ? room.motionSettled() : true),
    camDebug: () => (room ? room.camDebug() : null),
    motionDebug: () => (room ? room.motionDebug() : null),
    collisionAudit: () => (room ? room.collisionAudit() : {ok: false, hits: 1, samples: 0, detail: ["no room"]}),
    frameCarry: () => room?.frameCarry(),
  };
  controls.hidden = false;
  const requested = new URLSearchParams(location.search).get("view");
  if (requested === "3d" || (requested !== "2d" && !small.matches && !lowPower)) selectRoom();
}
