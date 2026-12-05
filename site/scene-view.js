// The batch controls and SVG plan are already usable when this module starts.
export function mountFloorViewer() {
  const plant = document.getElementById("plant-views");
  const canvas = document.getElementById("cleanroom-3d");
  const diagram = document.getElementById("floor-graphic");
  const controls = document.getElementById("floor-view-controls");
  const planButton = document.getElementById("floor-plan-toggle");
  const roomButton = document.getElementById("floor-dimension");
  const note = document.getElementById("floor-view-note");
  const small = matchMedia("(max-width: 899px)");
  const lowPower = navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4;
  let createRoom, room, wantsRoom = false, inViewport = true;

  function display(showRoom, message = "") {
    canvas.hidden = !showRoom;
    diagram.hidden = showRoom;
    planButton.setAttribute("aria-pressed", String(!showRoom));
    roomButton.setAttribute("aria-pressed", String(showRoom));
    note.hidden = !message;
    if (note.textContent !== message) note.textContent = message;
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

  function draw() {
    if (!wantsRoom || !createRoom || !inViewport || !plant.clientWidth || document.hidden) return;
    try {
      if (!room) {
        const light = small.matches || lowPower;
        const context = canvas.getContext("webgl2", {alpha: false, antialias: !light});
        if (!context || context.isContextLost()) {
          fallback("WebGL is unavailable. The 2D plan is ready.");
          return;
        }
        room = createRoom(canvas, context, light);
      }
      const width = plant.clientWidth;
      room.draw(width, Math.round(width * 2 / 3), plant.dataset.robotPosition, Number(plant.dataset.robotSlot));
      display(true);
    } catch {
      fallback("The 3D room could not render. The 2D plan is ready.");
    }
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
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    fallback("The WebGL connection was lost. The 2D plan is ready.");
  });
  new ResizeObserver(draw).observe(plant);
  new IntersectionObserver(([entry]) => {
    inViewport = entry.isIntersecting;
    if (inViewport) draw();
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
    }),
  };
  controls.hidden = false;
  const requested = new URLSearchParams(location.search).get("view");
  if (requested === "3d" || (requested !== "2d" && !small.matches && !lowPower)) selectRoom();
}
