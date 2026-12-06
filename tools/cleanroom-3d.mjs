import {
  ACESFilmicToneMapping, AmbientLight, Color, DirectionalLight, HemisphereLight,
  PCFShadowMap, PerspectiveCamera, PMREMGenerator, PointLight, Scene, SRGBColorSpace,
  Vector3, WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { LAYOUT, buildCleanroom, zoneColor } from "./cleanroom-model.js";

const ARM = {
  idle: {j1: -0.85, j2: -0.4, j3: 1.35, j4: -0.62, j5: 0.35, j6: 0, grip: 0},
  approach: {j1: 0.05, j2: 0.55, j3: -1.05, j4: 0.45, j5: 0, j6: 0, grip: 0},
  scan: {j1: 0, j2: 0.85, j3: -1.25, j4: 0.42, j5: 0, j6: 0, grip: 0},
  carry: {j1: 0.35, j2: -0.7, j3: 1.65, j4: -0.7, j5: 0, j6: 0, grip: 1},
  drive: {j1: 0, j2: -1.15, j3: 2.05, j4: -0.75, j5: 0, j6: 0, grip: 1},
  place: {j1: 0, j2: 0.7, j3: -1.05, j4: 0.38, j5: 0, j6: 0, grip: 1},
  placed: {j1: 0.1, j2: -0.4, j3: 1.1, j4: -0.45, j5: 0, j6: 0, grip: 0},
  stuck: {j1: 0, j2: -1.05, j3: 1.9, j4: -0.7, j5: 0, j6: 0, grip: 1},
};

const LOOK = new Vector3(0.45, 1.02, -0.72);
const HOME = {theta: 0.58, phi: 1.25, radius: 8.1};

function damp(current, target, dt, speed, snap) {
  if (snap) return target;
  const next = current + (target - current) * (1 - Math.exp(-dt * speed));
  return Math.abs(target - next) < 0.001 ? target : next;
}

function dampAngle(current, target, dt, speed, snap) {
  if (snap) return target;
  let delta = target - current;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  if (Math.abs(delta) < 0.001) return target;
  return current + delta * (1 - Math.exp(-dt * speed));
}

function normalize(stateOrStop, slot) {
  if (stateOrStop && typeof stateOrStop === "object") {
    return {
      stop: stateOrStop.stop || "rack",
      slot: Number(stateOrStop.slot) || 1,
      phase: stateOrStop.phase || "idle",
      payload: stateOrStop.payload || "shelf",
      faults: stateOrStop.faults || [],
      highlight: stateOrStop.highlight || "",
      tone: stateOrStop.tone || "verify",
      fast: Boolean(stateOrStop.fast),
      lot: stateOrStop.lot || "LOT-A1234",
      expiredKind: stateOrStop.expiredKind || "",
      subjectSlot: Number(stateOrStop.subjectSlot) || 1,
      wrongSlot: Number(stateOrStop.wrongSlot) || 0,
      expiredSlot: Number(stateOrStop.expiredSlot) || 0,
    };
  }
  return {
    stop: stateOrStop || "rack", slot: Number(slot) || 1, phase: "idle", payload: "shelf",
    faults: [], highlight: "", tone: "verify", fast: false, lot: "LOT-A1234", expiredKind: "",
    subjectSlot: Number(slot) || 1, wrongSlot: 0, expiredSlot: 0,
  };
}

function baseTarget(state) {
  if (state.stop === "dock") return {x: -1.25, z: 1.58, yaw: 0};
  if (state.stop === "quarantine") return {x: 1.2, z: 1.62, yaw: Math.PI / 2};
  if (state.stop === "airlock") return LAYOUT.airlock;
  if (state.stop === "corridor") return LAYOUT.corridor;
  const x = LAYOUT.slotX[state.slot] || LAYOUT.slotX[1];
  return {x, z: LAYOUT.rackZ, yaw: LAYOUT.rackYaw};
}

function panelLayout(width, height) {
  const w = Math.round(Math.min(300, Math.max(180, width * 0.4)));
  const h = Math.round(Math.min(220, Math.max(136, w * 0.72)));
  const margin = 12;
  const x = Math.max(8, width - w - margin);
  const y = Math.max(8, height - h - margin);
  const header = 28;
  const footer = 50;
  const inset = 8;
  return {
    x, y, w, h, header, footer,
    view: {
      x: x + inset, y: y + header, w: w - inset * 2,
      h: Math.max(40, h - header - footer),
    },
  };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

export function createRoom(canvas, context, light) {
  const renderer = new WebGLRenderer({canvas, context, antialias: Boolean(context.getContextAttributes?.().antialias)});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, light ? 1.25 : 1.75));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  scene.background = new Color(0xd5deda);
  const pmrem = new PMREMGenerator(renderer);
  try {
    const env = new RoomEnvironment();
    scene.environment = pmrem.fromScene(env, 0.045).texture;
    scene.environmentIntensity = 0.48;
    env.traverse(object => {
      object.geometry?.dispose();
      if (object.material) {
        const list = [].concat(object.material);
        list.forEach(material => material.dispose());
      }
    });
  } catch {
    scene.environment = null;
  }

  const camera = new PerspectiveCamera(34, 1.5, 0.08, 80);
  const robotCam = new PerspectiveCamera(28, 1.4, 0.04, 30);
  let theta = HOME.theta;
  let phi = HOME.phi;
  let radius = HOME.radius;
  let mode = "orbit";
  let dragging = false;

  scene.add(new HemisphereLight(0xf4f8ff, 0x9eaaa6, 0.28));
  scene.add(new AmbientLight(0xf7f4ee, 0.08));
  const key = new DirectionalLight(0xfff1dc, 3.35);
  key.position.set(-1.6, 5.4, 2.8);
  key.castShadow = true;
  key.shadow.mapSize.set(light ? 1024 : 2048, light ? 1024 : 2048);
  key.shadow.camera.left = -7.5;
  key.shadow.camera.right = 7.5;
  key.shadow.camera.top = 7.5;
  key.shadow.camera.bottom = -7.5;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 26;
  key.shadow.bias = -0.00035;
  key.shadow.normalBias = 0.028;
  key.shadow.radius = light ? 1.2 : 2;
  key.target.position.set(0.2, 0.4, -0.4);
  scene.add(key, key.target);
  const fill = new DirectionalLight(0xe5f2ff, 0.55);
  fill.position.set(6.5, 3.4, -2);
  scene.add(fill);

  const handles = buildCleanroom();
  scene.add(handles.root);
  scene.traverse(object => {
    const materials = object.material ? [].concat(object.material) : [];
    for (const material of materials) {
      if (material.isMeshBasicMaterial) material.toneMapped = false;
    }
  });
  scene.add(robotCam);
  const strobe = new PointLight(0xff7a18, 0, 3.4, 2);
  handles.lamp.add(strobe);

  const overlay = document.getElementById("scene-overlay");
  const overlayCtx = overlay?.getContext("2d") || null;
  const scratch = new Vector3();
  const desired = new Vector3();
  const forward = new Vector3();
  const right = new Vector3();
  let cssWidth = 1;
  let cssHeight = 1;
  let state = normalize("rack", 1);
  let hud = {summary: ""};
  let allow = true;
  let raf = 0;
  let last = performance.now();
  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  function instant() {
    return state.fast || reducedQuery.matches;
  }

  function poseOf(next) {
    return baseTarget(next);
  }

  function armOf(next) {
    return ARM[next.phase] || ARM.idle;
  }

  function applyMotion(dt, snap) {
    const pose = poseOf(state);
    const arm = armOf(state);
    const robot = handles.robot;
    const speed = 3.4;
    const before = robot.position.clone();
    robot.position.x = damp(robot.position.x, pose.x, dt, speed, snap);
    robot.position.z = damp(robot.position.z, pose.z, dt, speed, snap);
    robot.rotation.y = dampAngle(robot.rotation.y, pose.yaw, dt, 4.2, snap);
    const travel = before.distanceTo(robot.position);
    for (const wheel of handles.wheels) wheel.rotation.x -= travel / 0.105;
    const joints = handles.arm;
    joints.j1.rotation.y = dampAngle(joints.j1.rotation.y, arm.j1, dt, 5, snap);
    joints.j2.rotation.x = dampAngle(joints.j2.rotation.x, arm.j2, dt, 5, snap);
    joints.j3.rotation.x = dampAngle(joints.j3.rotation.x, arm.j3, dt, 5, snap);
    joints.j4.rotation.x = dampAngle(joints.j4.rotation.x, arm.j4, dt, 5, snap);
    joints.j5.rotation.y = dampAngle(joints.j5.rotation.y, arm.j5, dt, 5, snap);
    joints.j6.rotation.z = dampAngle(joints.j6.rotation.z, arm.j6, dt, 5, snap);
    const spread = 0.026 + (1 - arm.grip) * 0.026;
    joints.fingerL.position.x = damp(joints.fingerL.position.x, -spread, dt, 8, snap);
    joints.fingerR.position.x = damp(joints.fingerR.position.x, spread, dt, 8, snap);
    robot.updateWorldMatrix(true, true);
  }

  function showProps() {
    const subject = state.subjectSlot || 1;
    for (const [key, drum] of Object.entries(handles.drums)) {
      const slot = Number(key);
      const carryingThis = state.payload !== "shelf" && slot === subject && slot !== state.wrongSlot && slot !== state.expiredSlot;
      drum.visible = !carryingThis;
      const map = slot === state.wrongSlot ? (handles.maps.newerHold || handles.maps.wrong)
        : (handles.maps.slot && handles.maps.slot[slot]) || handles.maps.good;
      const label = drum.userData.label;
      if (label.material.map !== map) {
        label.material.map = map;
        label.material.needsUpdate = true;
      }
    }
    handles.carried.visible = state.payload === "gripper";
    handles.hatchDrum.visible = state.payload === "hatch";
    handles.boothDrum.visible = state.payload === "booth";
    if (state.wrongSlot && handles.drums[state.wrongSlot]) {
      const drum = handles.drums[state.wrongSlot];
      handles.wrong.visible = true;
      handles.wrong.position.set(drum.position.x, drum.position.y + 0.02, drum.position.z + 0.32);
    } else handles.wrong.visible = false;
    if (state.expiredSlot && handles.drums[state.expiredSlot]) {
      const drum = handles.drums[state.expiredSlot];
      handles.flag.visible = true;
      const pulse = state.faults.includes("expired") && !instant() ? 0.82 + 0.28 * Math.abs(Math.sin(performance.now() / 160)) : 1;
      handles.flag.scale.setScalar(pulse);
      handles.flag.position.set(drum.position.x + 0.02, drum.position.y + 0.18, drum.position.z);
    } else handles.flag.visible = false;
    const stuck = state.faults.includes("stuck") && state.phase === "stuck";
    const glow = stuck ? (instant() ? 1 : 0.72 + 0.28 * Math.abs(Math.sin(performance.now() / 160))) : 0;
    handles.lamp.material.color.setHex(stuck ? 0xff6a12 : 0x2a3338);
    handles.ring.visible = stuck;
    handles.glow.visible = stuck;
    handles.glow.material.opacity = 0.08 + glow * 0.22;
    strobe.intensity = stuck ? 18 + glow * 16 : 0;
    handles.clock.visible = state.faults.includes("clock");
    const tone = zoneColor(state.tone);
    for (const [name, zone] of Object.entries(handles.zones)) {
      const on = name === state.highlight;
      zone.visible = on;
      if (!on) continue;
      zone.traverse(object => {
        if (object.material?.color) object.material.color.copy(tone);
      });
    }
    const scanning = state.phase === "scan";
    handles.beam.visible = scanning;
    handles.beamGlow.visible = scanning;
    if (scanning) {
      handles.robot.updateWorldMatrix(true, true);
      const from = handles.arm.grip.getWorldPosition(new Vector3());
      const to = aimPoint();
      const span = to.clone().sub(from);
      const length = Math.max(0.2, span.length());
      const mid = from.clone().addScaledVector(span, 0.5);
      const aim = span.normalize();
      handles.beam.position.copy(mid);
      handles.beam.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), aim);
      handles.beam.scale.set(1, length, 1);
      handles.beamGlow.position.copy(mid);
      handles.beamGlow.quaternion.copy(handles.beam.quaternion);
      handles.beamGlow.scale.set(1, length, 1);
      const alert = state.faults.includes("wrong-lot") || state.faults.includes("expired");
      const color = alert ? 0xff5a4a : 0x7ef0d2;
      handles.beam.material.color.setHex(color);
      handles.beamGlow.material.color.setHex(alert ? 0xff8d7a : 0xb8fff0);
      const blink = instant() ? 0.9 : 0.45 + 0.4 * (0.5 + 0.5 * Math.sin(performance.now() / 90));
      handles.beam.material.opacity = blink;
    }
  }

  function aimPoint() {
    handles.robot.updateWorldMatrix(true, true);
    if (state.phase === "drive" || state.phase === "stuck") {
      const yaw = handles.robot.rotation.y;
      forward.set(Math.sin(yaw), 0, Math.cos(yaw));
      return handles.robot.getWorldPosition(new Vector3()).add(new Vector3(0, 0.42, 0)).addScaledVector(forward, 2.1);
    }
    if (state.payload === "gripper") return handles.carried.getWorldPosition(new Vector3());
    if (state.payload === "hatch") return handles.hatchDrum.getWorldPosition(new Vector3());
    if (state.payload === "booth") return handles.boothDrum.getWorldPosition(new Vector3());
    return handles.labelAnchor(state.subjectSlot || 1);
  }

  function motionSettled() {
    const pose = poseOf(state);
    const arm = armOf(state);
    const robot = handles.robot;
    if (Math.abs(robot.position.x - pose.x) > 0.004) return false;
    if (Math.abs(robot.position.z - pose.z) > 0.004) return false;
    let yawDelta = Math.abs(robot.rotation.y - pose.yaw);
    if (yawDelta > Math.PI) yawDelta = Math.PI * 2 - yawDelta;
    if (yawDelta > 0.01) return false;
    const joints = handles.arm;
    if (Math.abs(joints.j2.rotation.x - arm.j2) > 0.02) return false;
    if (Math.abs(joints.j3.rotation.x - arm.j3) > 0.02) return false;
    if (mode !== "orbit" && camera.position.distanceTo(desired) > 0.04) return false;
    if (!instant() && state.phase === "scan") return false;
    if (!instant() && state.faults.includes("expired") && state.phase === "scan") return false;
    if (!instant() && state.phase === "stuck") return false;
    return true;
  }

  function placeCamera(dt) {
    const snap = instant();
    if (mode === "orbit") {
      const sinPhi = Math.sin(phi);
      desired.set(
        LOOK.x + radius * sinPhi * Math.sin(theta),
        LOOK.y + radius * Math.cos(phi),
        LOOK.z + radius * sinPhi * Math.cos(theta),
      );
      camera.position.copy(desired);
      camera.lookAt(LOOK);
      if (handles.clock.visible) handles.clock.lookAt(camera.position);
      return;
    }
    {
      const yaw = handles.robot.rotation.y;
      forward.set(Math.sin(yaw), 0, Math.cos(yaw));
      right.set(forward.z, 0, -forward.x);
      const origin = handles.robot.position;
      if (mode === "follow") {
        desired.copy(origin).addScaledVector(forward, -3.1).add(new Vector3(0, 2.35, 0));
        scratch.copy(origin).add(new Vector3(0, 0.7, 0)).addScaledVector(forward, 0.4);
      } else {
        desired.copy(origin).addScaledVector(right, 0.72).addScaledVector(forward, -1.15).add(new Vector3(0, 1.45, 0));
        scratch.copy(origin).add(new Vector3(0, 0.75, 0)).addScaledVector(forward, 0.85);
      }
      if (snap) camera.position.copy(desired);
      else camera.position.lerp(desired, 1 - Math.exp(-Math.max(dt, 0.016) * 4));
      camera.lookAt(scratch);
      if (handles.clock.visible) handles.clock.lookAt(camera.position);
    }
  }

  function readHud() {
    const aiming = state.phase !== "drive" && state.phase !== "stuck";
    const mismatch = state.faults.includes("wrong-lot") && (state.phase === "scan" || state.lot === "LOT-W4302");
    const expired = state.faults.includes("expired") && (state.expiredSlot === (state.subjectSlot || 1) || state.phase === "scan" || state.expiredKind === "record");
    let status = "TRACKING";
    if (state.phase === "stuck") status = "HALTED";
    else if (state.phase === "drive") status = "AISLE";
    else if (mismatch) status = "MISMATCH";
    else if (expired) status = "EXPIRED";
    else if (state.phase === "scan") status = "DECODE";
    else if (state.payload === "gripper") status = "IN GRIP";
    const code = aiming ? state.lot : (state.phase === "stuck" ? "NO MOTION" : "NO CODE");
    let confidence = "97.2%";
    if (!aiming) confidence = state.phase === "stuck" ? "—" : "99.0%";
    else if (mismatch) confidence = "93.4%";
    else if (expired) confidence = "90.6%";
    else if (state.phase === "scan") confidence = "99.1%";
    else if (state.payload === "gripper") confidence = "98.4%";
    const yaw = Math.round(handles.robot.rotation.y * 180 / Math.PI);
    const pose = `x ${handles.robot.position.x.toFixed(2)}   z ${handles.robot.position.z.toFixed(2)}   ${yaw}°`;
    const clock = state.faults.includes("clock");
    const summary = `${status}. ${code}. Confidence ${confidence}. Pose ${pose}.${clock ? " Clock plus 7 minutes." : ""}`;
    hud = {aiming, mismatch, expired, status, code, confidence, pose, clock, summary, phase: state.phase};
    return hud;
  }

  function drawOverlay() {
    if (!overlayCtx || !overlay) return;
    const ratio = renderer.getPixelRatio();
    if (overlay.width !== Math.floor(cssWidth * ratio) || overlay.height !== Math.floor(cssHeight * ratio)) {
      overlay.width = Math.floor(cssWidth * ratio);
      overlay.height = Math.floor(cssHeight * ratio);
      overlay.style.width = `${cssWidth}px`;
      overlay.style.height = `${cssHeight}px`;
    }
    overlayCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
    overlayCtx.clearRect(0, 0, cssWidth, cssHeight);
    const panel = panelLayout(cssWidth, cssHeight);
    overlayCtx.fillStyle = "rgba(7, 22, 26, 0.9)";
    roundRect(overlayCtx, panel.x, panel.y, panel.w, panel.h, 8);
    overlayCtx.fill();
    overlayCtx.clearRect(panel.view.x, panel.view.y, panel.view.w, panel.view.h);
    overlayCtx.strokeStyle = "rgba(214, 236, 228, 0.9)";
    overlayCtx.lineWidth = 1.5;
    roundRect(overlayCtx, panel.x, panel.y, panel.w, panel.h, 8);
    overlayCtx.stroke();
    overlayCtx.strokeStyle = "rgba(150, 196, 184, 0.85)";
    overlayCtx.strokeRect(panel.view.x - 1, panel.view.y - 1, panel.view.w + 2, panel.view.h + 2);
    overlayCtx.fillStyle = "#f3fffb";
    overlayCtx.font = "700 12px Arial, sans-serif";
    overlayCtx.fillText("ROBOT CAMERA", panel.x + 10, panel.y + 18);
    overlayCtx.font = "700 12px Consolas, monospace";
    overlayCtx.fillStyle = hud.mismatch ? "#ffd0c8" : hud.expired ? "#ffe0ad" : "#b6f3cf";
    const conf = hud.confidence || "";
    overlayCtx.fillText(conf, panel.x + panel.w - overlayCtx.measureText(conf).width - 10, panel.y + 18);
    if (hud.aiming) {
      const flash = hud.expired && !instant() ? 0.55 + 0.45 * Math.abs(Math.sin(performance.now() / 160)) : 1;
      const color = hud.mismatch ? "#ff6a60" : hud.expired ? "#ff3b30" : "#9af0c8";
      overlayCtx.globalAlpha = flash;
      const boxW = panel.view.w * 0.56;
      const boxH = panel.view.h * 0.62;
      const boxX = panel.view.x + (panel.view.w - boxW) / 2;
      const boxY = panel.view.y + (panel.view.h - boxH) / 2;
      const tick = Math.max(10, boxW * 0.16);
      overlayCtx.strokeStyle = color;
      overlayCtx.lineWidth = 2.4;
      overlayCtx.beginPath();
      overlayCtx.moveTo(boxX, boxY + tick); overlayCtx.lineTo(boxX, boxY); overlayCtx.lineTo(boxX + tick, boxY);
      overlayCtx.moveTo(boxX + boxW - tick, boxY); overlayCtx.lineTo(boxX + boxW, boxY); overlayCtx.lineTo(boxX + boxW, boxY + tick);
      overlayCtx.moveTo(boxX, boxY + boxH - tick); overlayCtx.lineTo(boxX, boxY + boxH); overlayCtx.lineTo(boxX + tick, boxY + boxH);
      overlayCtx.moveTo(boxX + boxW - tick, boxY + boxH); overlayCtx.lineTo(boxX + boxW, boxY + boxH); overlayCtx.lineTo(boxX + boxW, boxY + boxH - tick);
      overlayCtx.stroke();
      overlayCtx.font = "700 11px Consolas, monospace";
      overlayCtx.fillStyle = color;
      overlayCtx.fillText(hud.status, boxX, boxY - 4);
      overlayCtx.globalAlpha = 1;
    }
    if (state.phase === "scan") {
      const travel = instant() ? 0.42 : (performance.now() / 850) % 1;
      const y = panel.view.y + 6 + travel * (panel.view.h - 12);
      overlayCtx.strokeStyle = hud.mismatch || hud.expired ? "rgba(255, 140, 120, 0.9)" : "rgba(150, 255, 220, 0.9)";
      overlayCtx.lineWidth = 1.4;
      overlayCtx.beginPath();
      overlayCtx.moveTo(panel.view.x + 6, y);
      overlayCtx.lineTo(panel.view.x + panel.view.w - 6, y);
      overlayCtx.stroke();
    }
    overlayCtx.fillStyle = "#d5ebe4";
    overlayCtx.font = "600 11px Arial, sans-serif";
    const footY = panel.y + panel.h - 30;
    overlayCtx.fillText(hud.code || "", panel.x + 10, footY);
    if (hud.clock) {
      overlayCtx.fillStyle = "#ffd7a1";
      overlayCtx.fillText("CLK +07:00", panel.x + panel.w - 86, footY);
    }
    overlayCtx.fillStyle = "#f7fffc";
    overlayCtx.font = "600 12px Consolas, monospace";
    overlayCtx.fillText(hud.pose || "", panel.x + 10, panel.y + panel.h - 12);
    hud.view = panel.view;
  }

  function renderRobotCam() {
    const view = hud.view;
    if (!view || view.w < 8 || view.h < 8) return;
    const ratio = renderer.getPixelRatio();
    const bufW = Math.floor(cssWidth * ratio);
    const bufH = Math.floor(cssHeight * ratio);
    let sx = Math.max(0, Math.floor(view.x * ratio));
    let sy = Math.max(0, Math.floor((cssHeight - view.y - view.h) * ratio));
    let sw = Math.floor(view.w * ratio);
    let sh = Math.floor(view.h * ratio);
    if (sx >= bufW || sy >= bufH) return;
    sw = Math.max(2, Math.min(sw, bufW - sx));
    sh = Math.max(2, Math.min(sh, bufH - sy));
    const target = aimPoint();
    if (state.phase === "drive" || state.phase === "stuck") {
      handles.perception.getWorldPosition(robotCam.position);
    } else {
      robotCam.position.set(target.x + 0.05, target.y + 0.01, target.z + 0.7);
    }
    robotCam.aspect = view.w / view.h;
    robotCam.updateProjectionMatrix();
    robotCam.up.set(0, 1, 0);
    robotCam.lookAt(target);
    renderer.setScissorTest(true);
    renderer.setViewport(sx, sy, sw, sh);
    renderer.setScissor(sx, sy, sw, sh);
    const previous = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(0x071416, 1);
    renderer.clear(true, true, false);
    renderer.render(scene, robotCam);
    renderer.autoClear = previous;
    renderer.setScissorTest(false);
  }

  function renderAll(dt) {
    const ratio = renderer.getPixelRatio();
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, Math.floor(cssWidth * ratio), Math.floor(cssHeight * ratio));
    renderer.setClearColor(0xd5deda, 1);
    showProps();
    placeCamera(dt);
    readHud();
    hud.view = panelLayout(cssWidth, cssHeight).view;
    renderer.render(scene, camera);
    renderRobotCam();
    drawOverlay();
  }

  function resize(width, height) {
    cssWidth = Math.max(1, width);
    cssHeight = Math.max(1, height);
    camera.aspect = cssWidth / cssHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(cssWidth, cssHeight, false);
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    applyMotion(dt, false);
    renderAll(dt);
    if (allow && !motionSettled()) raf = requestAnimationFrame(frame);
    else raf = 0;
  }

  function startLoop() {
    if (raf || !allow) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function stopLoop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  let primed = false;
  function draw(width, height, stateOrStop, slot) {
    if (!allow || !width || !height) return;
    resize(width, height);
    state = normalize(stateOrStop, slot);
    applyMotion(primed ? 0 : 1, !primed || instant());
    primed = true;
    renderAll(instant() ? 1 : 0);
    if (!motionSettled()) startLoop();
    else stopLoop();
  }

  function onPointerDown(event) {
    if (mode !== "orbit" || event.button !== 0) return;
    dragging = true;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.id = event.pointerId;
    canvas.setPointerCapture?.(event.pointerId);
  }
  function onPointerMove(event) {
    if (!dragging || event.pointerId !== pointer.id) return;
    theta -= (event.clientX - pointer.x) * 0.005;
    phi = Math.min(1.28, Math.max(0.42, phi + (event.clientY - pointer.y) * 0.0035));
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    renderAll(0);
  }
  function onPointerUp(event) {
    if (event.pointerId === pointer.id) dragging = false;
  }
  function onWheel(event) {
    if (mode !== "orbit") return;
    event.preventDefault();
    radius = Math.min(18, Math.max(4.2, radius * (event.deltaY > 0 ? 1.08 : 0.92)));
    renderAll(0);
  }
  const pointer = {x: 0, y: 0, id: 0};
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, {passive: false});

  function dispose() {
    stopLoop();
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerUp);
    canvas.removeEventListener("wheel", onWheel);
    const resources = new Set();
    scene.traverse(object => {
      if (object.geometry) resources.add(object.geometry);
      const materials = object.material ? [].concat(object.material) : [];
      for (const material of materials) {
        resources.add(material);
        for (const value of Object.values(material)) {
          if (value?.isTexture) resources.add(value);
        }
      }
    });
    if (scene.environment) resources.add(scene.environment);
    for (const resource of resources) resource.dispose?.();
    pmrem.dispose();
    key.shadow.dispose();
    renderer.dispose();
  }

  function robotPose() {
    return {x: handles.robot.position.x, z: handles.robot.position.z, yaw: handles.robot.rotation.y};
  }

  function setCamera(next) {
    if (next === "orbit" || next === "follow" || next === "shoulder") mode = next;
    if (allow) {
      renderAll(instant() ? 1 : 0);
      if (!motionSettled()) startLoop();
    }
  }

  function setRunning(on) {
    allow = on;
    if (!on) stopLoop();
  }

  function perception() {
    return hud;
  }

  return {draw, dispose, robotPose, setCamera, setRunning, perception};
}
