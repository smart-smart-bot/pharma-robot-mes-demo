import {
  ACESFilmicToneMapping, AmbientLight, Color, DirectionalLight, HemisphereLight,
  PCFShadowMap, PerspectiveCamera, PMREMGenerator, PointLight, Scene, SRGBColorSpace,
  Vector3, WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  CARRY, CLEARANCE, FOOTPRINT, LAYOUT, SOLIDS, buildCleanroom, footprintHits, planRoute, zoneColor,
} from "./cleanroom-model.js";

const DEG = Math.PI / 180;
const MOTION = {
  cruise: 0.8,
  creep: 0.35,
  align: 0.25,
  creepDist: 0.6,
  alignDist: 0.22,
  accel: 0.4,
  turnRate: 40 * DEG,
  turnAccel: 70 * DEG,
  jointRate: 55 * DEG,
  jointAccel: 90 * DEG,
  pitch: 1.6 * DEG,
  backup: 0.3,
  backupSpeed: 0.25,
  wheelR: 0.105,
  track: 0.32,
};
const L1 = 0.44;
const L2_CAM = 0.56;
const L2_FINGER = 0.68;
const SHOULDER = {x: 0, y: 0.68, z: 0.02};
const EXTEND = [["j1"], ["j2"], ["j3"], ["j4", "j5", "j6"]];
const RETRACT = [["j6", "j5", "j4"], ["j3"], ["j2"], ["j1"]];
const JOINT_AXIS = {j1: "y", j2: "x", j3: "x", j4: "x", j5: "y", j6: "z"};

const LOOK = new Vector3(-0.15, 0.85, 0.35);
const HOME = {theta: 0.85, phi: 1.07, radius: 11.6};
const ORBIT_RADIUS = {min: 7.4, max: 16.5};
const ORBIT_PHI = {min: 0.46, max: 1.18};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function wrapPi(delta) {
  let value = delta;
  while (value > Math.PI) value -= Math.PI * 2;
  while (value < -Math.PI) value += Math.PI * 2;
  return value;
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
      lot: stateOrStop.lot || "",
      locationId: stateOrStop.locationId || "",
      stagedCount: Number(stateOrStop.stagedCount) || 0,
      bayFull: Boolean(stateOrStop.bayFull),
      expiredKind: stateOrStop.expiredKind || "",
      subjectSlot: Number(stateOrStop.subjectSlot) || 1,
      wrongSlot: Number(stateOrStop.wrongSlot) || 0,
      expiredSlot: Number(stateOrStop.expiredSlot) || 0,
    };
  }
  return {
    stop: stateOrStop || "dock", slot: Number(slot) || 1, phase: "idle", payload: "shelf",
    faults: [], highlight: "", tone: "verify", fast: false, lot: "", locationId: "",
    stagedCount: 0, bayFull: false, expiredKind: "",
    subjectSlot: Number(slot) || 1, wrongSlot: 0, expiredSlot: 0,
  };
}

function baseTarget(state) {
  if (state.stop === "dock") return {...LAYOUT.dock};
  if (state.stop === "quarantine") return {...LAYOUT.quarantine};
  if (state.stop === "airlock") return {...LAYOUT.airlock};
  if (state.stop === "corridor") return {...LAYOUT.corridor};
  const slot = state.slot || 1;
  return {
    x: LAYOUT.slotX[slot] || LAYOUT.slotX[1],
    z: LAYOUT.rackStopZ[slot] || LAYOUT.rackStopZ[1],
    yaw: LAYOUT.rackYaw,
  };
}

function panelLayout(width, height) {
  const w = Math.round(Math.min(300, Math.max(200, width * 0.34)));
  const h = Math.round(w * 0.78);
  const x = 12;
  const y = Math.max(8, height - h - 12);
  const header = 26;
  const footer = 34;
  const inset = 8;
  const view = {
    x: x + inset,
    y: y + header,
    w: w - inset * 2,
    h: Math.max(48, h - header - footer),
  };
  return {x, y, w, h, header, footer, view};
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
  const orbitGoal = {theta: HOME.theta, phi: HOME.phi, radius: HOME.radius};
  let mode = "orbit";
  let holdFrame = false;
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

  let holding = false;
  let grip = 0;
  let flashUntil = 0;
  const jointVel = {j1: 0, j2: 0, j3: 0, j4: 0, j5: 0, j6: 0};
  const base = {mode: "hold", path: [], lin: 0, yawRate: 0, reverseLeft: 0, forwardLeft: 0, advance: 0, faceYaw: 0, lastSigned: 0, hot: false};
  let job = {key: "", steps: [], index: 0, done: true};
  let armPlay = null;

  function sceneKey(next) {
    return [next.stop, next.slot, next.phase, next.lot, next.locationId].join("|");
  }

  function travelPose() {
    const pose = solveArm({x: 0, y: 0.72, z: 0.28}, L2_FINGER);
    pose.j1 = 0;
    pose.grip = holding ? 1 : 0;
    return pose;
  }

  function applyFingers() {
    const closed = CARRY.radius + 0.02;
    const open = closed + 0.12;
    const x = closed + (1 - grip) * (open - closed);
    handles.arm.fingerL.position.x = -x;
    handles.arm.fingerR.position.x = x;
  }

  function rescanPose() {
    return {j1: 0.35, j2: -0.2, j3: 1.05, j4: 0.45, j5: -0.35, j6: 0, grip: 1};
  }

  function routeBetween(from, dest) {
    return planRoute(from, dest).slice(1);
  }

  function solveArm(target, reach) {
    const dx = target.x - SHOULDER.x;
    const dy = target.y - SHOULDER.y;
    const dz = target.z - SHOULDER.z;
    const j1 = Math.atan2(dx, dz);
    const horizontal = Math.hypot(dx, dz);
    let best = null;
    for (let j2 = -2.8; j2 <= 2.2; j2 += 0.05) {
      for (let j3 = -3.05; j3 <= 3.05; j3 += 0.05) {
        const y = -L1 * Math.sin(j2) - reach * Math.sin(j2 + j3);
        const z = L1 * Math.cos(j2) + reach * Math.cos(j2 + j3);
        const pos = (y - dy) ** 2 + (z - horizontal) ** 2;
        const psi = j2 + j3;
        const want = Math.hypot(horizontal, dy) || 1;
        const align = Math.cos(psi) * (horizontal / want) + (-Math.sin(psi)) * (dy / want);
        const score = pos + (1 - align) * 0.05;
        if (!best || score < best.score) best = {j2, j3, score};
      }
    }
    let j2 = best.j2;
    let j3 = best.j3;
    for (let n = 0; n < 2; n++) {
      let refined = best;
      for (let a = j2 - 0.06; a <= j2 + 0.06; a += 0.015) {
        for (let b = j3 - 0.06; b <= j3 + 0.06; b += 0.015) {
          const y = -L1 * Math.sin(a) - reach * Math.sin(a + b);
          const z = L1 * Math.cos(a) + reach * Math.cos(a + b);
          const pos = (y - dy) ** 2 + (z - horizontal) ** 2;
          const psi = a + b;
          const want = Math.hypot(horizontal, dy) || 1;
          const align = Math.cos(psi) * (horizontal / want) + (-Math.sin(psi)) * (dy / want);
          const score = pos + (1 - align) * 0.05;
          if (score < refined.score) refined = {j2: a, j3: b, score};
        }
      }
      j2 = refined.j2;
      j3 = refined.j3;
      best = refined;
    }
    return {j1, j2, j3, j4: 0, j5: 0, j6: 0, grip: holding ? 1 : 0};
  }

  function workAnchor() {
    handles.robot.updateWorldMatrix(true, true);
    if (state.phase === "scanLocation") {
      const plate = handles.plates[state.locationId] || handles.plates["STG-PT-01"];
      return plate.getWorldPosition(new Vector3());
    }
    if (state.phase === "place" || state.phase === "rescan") {
      if (holding) return handles.carried.userData.label.getWorldPosition(new Vector3());
      if (state.stop === "quarantine") return handles.plates["REJ-01"].getWorldPosition(new Vector3());
      return handles.plates["STG-PT-01"].getWorldPosition(new Vector3());
    }
    return handles.labelAnchor(state.subjectSlot || state.slot || 1);
  }

  function computeReach(standoff, reach, place) {
    const anchor = place
      ? (state.stop === "quarantine"
        ? new Vector3(LAYOUT.rejDrop.x, LAYOUT.rejDrop.y, LAYOUT.rejDrop.z)
        : new Vector3(LAYOUT.hatch.x, 0.92, -0.28))
      : workAnchor();
    const local = handles.robot.worldToLocal(anchor.clone());
    let spot = local;
    if (!place) {
      const dir = new Vector3(local.x, 0, local.z);
      const dist = dir.length();
      if (dist < 1e-4) dir.set(0, 0, 1);
      else dir.multiplyScalar(1 / dist);
      // Keep the wrist beyond the bumper so the lens is not inside the chassis.
      let back = dist - standoff;
      const minOut = FOOTPRINT.hz + 0.22;
      if (back < minOut) back = Math.min(Math.max(dist - 0.28, 0.2), Math.max(minOut, back));
      spot = new Vector3(dir.x * back, local.y, dir.z * back);
    }
    const pose = solveArm(spot, reach);
    if (!place && (state.phase === "scan" || state.phase === "scanLocation")) pose.j4 = -(pose.j2 + pose.j3);
    pose.grip = place || holding ? 1 : 0;
    return pose;
  }

  function applyPose(pose) {
    const arm = handles.arm;
    arm.j1.rotation.y = pose.j1 || 0;
    arm.j2.rotation.x = pose.j2 || 0;
    arm.j3.rotation.x = pose.j3 || 0;
    arm.j4.rotation.x = pose.j4 || 0;
    arm.j5.rotation.y = pose.j5 || 0;
    arm.j6.rotation.z = pose.j6 || 0;
    for (const name of Object.keys(jointVel)) jointVel[name] = 0;
    grip = pose.grip || 0;
  }

  function stepJoint(name, target, dt) {
    const axis = JOINT_AXIS[name];
    const joint = handles.arm[name];
    const current = joint.rotation[axis];
    const err = name === "j1" || name === "j5" ? wrapPi(target - current) : target - current;
    if (Math.abs(err) < 0.01 && Math.abs(jointVel[name]) < 0.04) {
      joint.rotation[axis] = target;
      jointVel[name] = 0;
      return true;
    }
    const dist = Math.abs(err);
    const dir = Math.sign(err) || 1;
    const stop = (jointVel[name] ** 2) / (2 * MOTION.jointAccel);
    let desired = dir * MOTION.jointRate;
    if (dist <= stop) desired = 0;
    desired = dir * Math.min(Math.abs(desired), Math.sqrt(2 * MOTION.jointAccel * dist));
    jointVel[name] += clamp(desired - jointVel[name], -MOTION.jointAccel * dt, MOTION.jointAccel * dt);
    const next = current + jointVel[name] * dt;
    if ((target - current) * (target - next) <= 0 && name !== "j1" && name !== "j5") {
      joint.rotation[axis] = target;
      jointVel[name] = 0;
      return true;
    }
    if (name === "j1" || name === "j5") {
      if (Math.abs(err) <= Math.abs(jointVel[name] * dt)) {
        joint.rotation[axis] = target;
        jointVel[name] = 0;
        return true;
      }
    }
    joint.rotation[axis] = next;
    return false;
  }

  function playArm(pose, groups, dt) {
    if (!armPlay || armPlay.pose !== pose) armPlay = {pose, groups, index: 0};
    const group = groups[armPlay.index];
    let done = true;
    for (const name of group) if (!stepJoint(name, pose[name] || 0, dt)) done = false;
    if (!done) return false;
    armPlay.index += 1;
    if (armPlay.index >= groups.length) {
      armPlay = null;
      return true;
    }
    return false;
  }

  function turnToward(yaw, dt) {
    const err = wrapPi(yaw - handles.robot.rotation.y);
    if (Math.abs(err) < 0.02 && Math.abs(base.yawRate) < 0.05) {
      handles.robot.rotation.y = yaw;
      base.yawRate = 0;
      return true;
    }
    const dist = Math.abs(err);
    const dir = Math.sign(err) || 1;
    const stop = (base.yawRate ** 2) / (2 * MOTION.turnAccel);
    let desired = dir * MOTION.turnRate;
    if (dist <= stop) desired = 0;
    desired = dir * Math.min(Math.abs(desired), Math.sqrt(Math.max(0, 2 * MOTION.turnAccel * dist)));
    base.yawRate += clamp(desired - base.yawRate, -MOTION.turnAccel * dt, MOTION.turnAccel * dt);
    if (Math.abs(err) <= Math.abs(base.yawRate * dt)) {
      handles.robot.rotation.y = yaw;
      base.yawRate = 0;
      return true;
    }
    handles.robot.rotation.y += base.yawRate * dt;
    return false;
  }

  function spinWheels(moved, yawDelta) {
    for (const wheel of handles.wheels) {
      const side = wheel.position.x >= 0 ? 1 : -1;
      const arc = moved - side * yawDelta * MOTION.track;
      wheel.rotation.x -= arc / MOTION.wheelR;
    }
  }

  function updateBase(dt) {
    const robot = handles.robot;
    const prevYaw = robot.rotation.y;
    const prevSigned = base.mode === "reverse" ? -base.lin : base.lin;
    let moved = 0;
    if (base.mode === "reverse") {
      base.lin = Math.min(MOTION.backupSpeed, base.lin + MOTION.accel * dt);
      const use = Math.min(base.reverseLeft, base.lin * dt);
      robot.position.x -= Math.sin(prevYaw) * use;
      robot.position.z -= Math.cos(prevYaw) * use;
      base.reverseLeft -= use;
      moved = -use;
      if (base.reverseLeft <= 0.001) {
        base.reverseLeft = 0;
        base.lin = 0;
        base.mode = "hold";
      }
    } else if (base.mode === "forward") {
      base.lin = Math.min(MOTION.align, base.lin + MOTION.accel * dt);
      const use = Math.min(base.forwardLeft, base.lin * dt);
      robot.position.x += Math.sin(prevYaw) * use;
      robot.position.z += Math.cos(prevYaw) * use;
      base.forwardLeft -= use;
      moved = use;
      if (base.forwardLeft <= 0.001) {
        base.forwardLeft = 0;
        base.lin = 0;
        base.mode = "hold";
      }
    } else if (base.mode === "drive" && base.path.length) {
      const target = base.path[0];
      const dx = target.x - robot.position.x;
      const dz = target.z - robot.position.z;
      const dist = Math.hypot(dx, dz);
      const face = dist > 0.03 ? Math.atan2(dx, dz) : prevYaw;
      const err = wrapPi(face - prevYaw);
      if (Math.abs(err) > 0.16 && dist > 0.04) {
        base.lin = Math.max(0, base.lin - MOTION.accel * dt);
        if (base.lin <= 0.02) {
          base.lin = 0;
          turnToward(face, dt);
        }
      } else {
        base.yawRate = 0;
        const finalSeg = base.path.length === 1;
        const cap = finalSeg && dist < MOTION.alignDist ? MOTION.align
          : finalSeg && dist < MOTION.creepDist ? MOTION.creep
          : MOTION.cruise;
        const stopDist = (base.lin * base.lin) / (2 * MOTION.accel);
        const desired = dist <= stopDist + 0.005 ? 0 : cap;
        base.lin += clamp(desired - base.lin, -MOTION.accel * dt, MOTION.accel * dt);
        base.lin = Math.min(base.lin, Math.sqrt(Math.max(0, 2 * MOTION.accel * dist)));
        const step = Math.min(dist, base.lin * dt);
        const corrected = prevYaw + clamp(err, -dt * 0.9, dt * 0.9);
        robot.rotation.y = corrected;
        robot.position.x += Math.sin(corrected) * step;
        robot.position.z += Math.cos(corrected) * step;
        moved = step;
        const left = Math.hypot(target.x - robot.position.x, target.z - robot.position.z);
        if (left < 0.03) {
          robot.position.x = target.x;
          robot.position.z = target.z;
          base.path.shift();
          if (!base.path.length) {
            base.lin = 0;
            base.mode = "hold";
          }
        }
      }
    } else if (base.mode === "face") {
      base.lin = 0;
      if (turnToward(base.faceYaw, dt)) base.mode = "hold";
    } else {
      base.lin = 0;
      base.yawRate = 0;
      base.mode = "hold";
    }
    const yawDelta = wrapPi(robot.rotation.y - prevYaw);
    spinWheels(moved, yawDelta);
    const signed = base.mode === "reverse" ? -base.lin : (moved < 0 ? -base.lin : base.lin);
    const accelF = (signed - prevSigned) / Math.max(dt, 0.001);
    const pitchTarget = Math.abs(signed) < 0.03 && Math.abs(accelF) < 0.05 ? 0
      : clamp(-accelF / MOTION.accel, -1, 1) * MOTION.pitch;
    const blend = 1 - Math.exp(-dt * 6);
    robot.rotation.x += (pitchTarget - robot.rotation.x) * blend;
    const moving = Math.abs(moved) > 0.0004 || Math.abs(yawDelta) > 0.004;
    if (moving && !base.hot) flashUntil = performance.now() + 900;
    base.hot = moving || base.mode !== "hold";
    if (moving || base.mode === "drive") handles.lidarSpin.rotation.y += dt * 8;
  }

  function levelPose(height, reachZ) {
    const pose = solveArm({x: 0, y: height, z: reachZ}, L2_FINGER);
    pose.j4 = -(pose.j2 + pose.j3);
    pose.j5 = 0;
    pose.j6 = 0;
    pose.grip = 1;
    return pose;
  }

  function shelfAdvance() {
    const yaw = handles.robot.rotation.y;
    const face = state.stop === "quarantine" ? LAYOUT.rejFaceZ : LAYOUT.hatchFaceZ;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const origin = handles.robot.position;
    let along = 0.28;
    if (Math.abs(fz) >= Math.abs(fx) && Math.abs(fz) > 0.25) along = (face - origin.z) / fz;
    else if (Math.abs(fx) > 0.25) along = (face - origin.x) / fx;
    return clamp(along - FOOTPRINT.hz - 0.1, 0.16, 0.72);
  }

  function planSteps() {
    const dest = baseTarget(state);
    const dist = Math.hypot(handles.robot.position.x - dest.x, handles.robot.position.z - dest.z);
    const steps = [];
    if (dist > 0.06) {
      steps.push({type: "tuck"});
      steps.push({type: "drive", dest});
    }
    if (state.phase === "scan" || state.phase === "scanLocation") steps.push({type: "reach", standoff: 0.52, reach: L2_CAM});
    else if (state.phase === "rescan") steps.push({type: "pose", pose: rescanPose()});
    else if (state.phase === "pick") {
      steps.push({type: "reach", standoff: 0.36, reach: L2_CAM});
      steps.push({type: "grip", closed: true});
      steps.push({type: "pause", seconds: 0.5});
      steps.push({type: "extract", distance: 0.95});
      steps.push({type: "tuck"});
    } else if (state.phase === "place") {
      const dropY = state.stop === "quarantine" ? LAYOUT.rejDrop.y : 0.98;
      steps.push({type: "pose", pose: levelPose(dropY, 0.62)});
      steps.push({type: "forward"});
      steps.push({type: "lower"});
      steps.push({type: "grip", closed: false});
      steps.push({type: "pause", seconds: 0.35});
      steps.push({type: "reverse"});
      steps.push({type: "tuck"});
    } else if (!steps.length) steps.push({type: "tuck"});
    if (state.phase === "idle" && state.stop === "dock") steps.push({type: "face", yaw: LAYOUT.dock.yaw});
    return steps;
  }

  function startStep(step) {
    if (step.type === "drive") {
      base.path = routeBetween(
        {x: handles.robot.position.x, z: handles.robot.position.z},
        step.dest,
      );
      base.mode = base.path.length ? "drive" : "hold";
      base.lin = 0;
      base.yawRate = 0;
    } else if (step.type === "extract") {
      base.mode = "reverse";
      base.reverseLeft = step.distance || 0.95;
      base.lin = 0;
      base.yawRate = 0;
    } else if (step.type === "forward") {
      base.mode = "forward";
      base.advance = shelfAdvance();
      base.forwardLeft = base.advance;
      base.lin = 0;
      base.yawRate = 0;
    } else if (step.type === "reverse") {
      base.mode = "reverse";
      base.reverseLeft = step.distance || base.advance || MOTION.backup;
      base.lin = 0;
    } else if (step.type === "face") {
      base.mode = "face";
      base.faceYaw = step.yaw;
      base.yawRate = 0;
      base.lin = 0;
    } else if (step.type === "pause") step.left = step.seconds;
    else if (step.type === "lift" || step.type === "lower") {
      step.baseJ2 = handles.arm.j2.rotation.x;
      step.t = 0;
    } else if (step.type === "tuck") step.pose = travelPose();
    else if (step.type === "reach") step.pose = computeReach(step.standoff || 0.33, step.reach || L2_CAM, Boolean(step.place));
    armPlay = null;
    step.started = true;
  }

  function stepDone(step, dt) {
    if (!step.started) startStep(step);
    if (step.type === "tuck" || step.type === "pose") return playArm(step.pose, step.type === "tuck" ? RETRACT : EXTEND, dt);
    if (step.type === "reach") return playArm(step.pose, EXTEND, dt);
    if (step.type === "grip") {
      const target = step.closed ? 1 : 0;
      const rate = dt / 0.45;
      if (grip < target) grip = Math.min(target, grip + rate);
      else grip = Math.max(target, grip - rate);
      if (step.closed && grip > 0.62) holding = true;
      if (!step.closed && grip < 0.35) holding = false;
      return Math.abs(grip - target) < 0.03;
    }
    if (step.type === "pause") {
      step.left -= dt;
      return step.left <= 0;
    }
    if (step.type === "lift" || step.type === "lower") {
      step.t += dt / 0.7;
      const eased = Math.min(1, step.t);
      const shaped = eased * eased * (3 - 2 * eased);
      const drop = step.type === "lower" ? 0.16 : -0.2;
      handles.arm.j2.rotation.x = step.baseJ2 + drop * shaped;
      return eased >= 1;
    }
    if (step.type === "drive" || step.type === "reverse" || step.type === "extract" || step.type === "forward" || step.type === "face") return base.mode === "hold";
    return true;
  }

  function beginJob(key) {
    const steps = planSteps();
    job = {key, steps, index: 0, done: steps.length === 0};
    armPlay = null;
    if (!job.done) startStep(steps[0]);
  }

  function snapMotion() {
    const dest = baseTarget(state);
    const robot = handles.robot;
    robot.position.x = dest.x;
    robot.position.z = dest.z;
    robot.rotation.y = dest.yaw;
    robot.rotation.x = 0;
    holding = state.phase === "pick" || state.phase === "drive" || state.phase === "rescan" || state.payload === "gripper";
    if (state.phase === "place") holding = false;
    robot.updateWorldMatrix(true, true);
    let pose = travelPose();
    if (state.phase === "scan" || state.phase === "scanLocation") pose = computeReach(0.52, L2_CAM, false);
    else if (state.phase === "rescan") pose = rescanPose();
    else if (state.phase === "place") pose = travelPose();
    applyPose(pose);
    applyFingers();
    base.mode = "hold";
    base.path = [];
    base.lin = 0;
    base.yawRate = 0;
    job = {key: sceneKey(state), steps: [], index: 0, done: true};
  }

  function updateMotion(dt) {
    if (instant()) {
      snapMotion();
      return;
    }
    if (!job.done) {
      const step = job.steps[job.index];
      if (stepDone(step, dt)) {
        job.index += 1;
        armPlay = null;
        if (job.index >= job.steps.length) job.done = true;
        else startStep(job.steps[job.index]);
      }
    }
    updateBase(dt);
    applyFingers();
    handles.robot.updateWorldMatrix(true, true);
  }

  function motionSettled() {
    return Boolean(job.done) && base.mode === "hold" && Math.abs(base.lin) < 0.02 && Math.abs(base.yawRate) < 0.03;
  }

  function motionDebug() {
    const step = job.done ? null : job.steps[job.index];
    return {
      settled: motionSettled(),
      mode: base.mode,
      path: base.path.length,
      done: job.done,
      step: step ? step.type : "done",
      lin: Number(base.lin.toFixed(3)),
      x: Number(handles.robot.position.x.toFixed(2)),
      z: Number(handles.robot.position.z.toFixed(2)),
    };
  }

  function showProps() {
    const subject = state.subjectSlot || 1;
    for (const [key, drum] of Object.entries(handles.drums)) {
      const slot = Number(key);
      const carryingThis = holding && slot === subject;
      drum.visible = !carryingThis;
      const map = slot === state.wrongSlot ? (handles.maps.newerHold || handles.maps.wrong)
        : (handles.maps.slot && handles.maps.slot[slot]) || handles.maps.good;
      const label = drum.userData.label;
      if (label.material.map !== map) {
        label.material.map = map;
        label.material.needsUpdate = true;
      }
    }
    const lotMap = state.lot === "LOT-K1099" || (state.faults.includes("expired") && !state.bayFull)
      ? handles.maps.slot[3]
      : (handles.maps.slot && handles.maps.slot[subject]) || handles.maps.good;
    const carriedLabel = handles.carried.userData.label;
    if (carriedLabel.material.map !== lotMap) {
      carriedLabel.material.map = lotMap;
      carriedLabel.material.needsUpdate = true;
    }
    handles.carried.visible = holding;
    const showHatch = state.stagedCount > (state.phase === "place" && holding ? 1 : 0);
    handles.hatchDrum.visible = showHatch;
    if (showHatch && handles.hatchDrum.userData.label.material.map !== (handles.maps.slot[state.slot] || lotMap)) {
      const stagedMap = handles.maps.slot[state.slot] || lotMap;
      handles.hatchDrum.userData.label.material.map = stagedMap;
      handles.hatchDrum.userData.label.material.needsUpdate = true;
    }
    handles.bayDrum.visible = state.bayFull && !(state.phase === "place" && state.stop === "quarantine" && holding);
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
    const held = state.faults.includes("expired") && (state.phase === "scan" || state.phase === "pick");
    const working = state.phase === "scan" || state.phase === "scanLocation" || state.phase === "rescan" || state.phase === "pick" || state.phase === "place";
    const driving = base.mode !== "hold" || Math.abs(base.lin) > 0.02;
    const flashing = performance.now() < flashUntil && Math.sin(performance.now() / 80) > 0;
    let lampColor = 0x3aa0ff;
    if (stuck) lampColor = 0xff6a12;
    else if (held) lampColor = 0xff2430;
    else if (working && !driving) lampColor = 0xffb020;
    else if (driving) lampColor = 0x3ddc6e;
    handles.lamp.material.color.setHex(flashing ? 0xf4fff8 : lampColor);
    const glow = stuck ? (instant() ? 1 : 0.72 + 0.28 * Math.abs(Math.sin(performance.now() / 160))) : flashing ? 1 : driving ? 0.35 : 0;
    handles.ring.visible = stuck || flashing;
    handles.glow.visible = stuck || flashing || driving;
    handles.glow.material.color.setHex(lampColor);
    handles.glow.material.opacity = stuck ? 0.08 + glow * 0.22 : flashing ? 0.45 : 0.12;
    strobe.color.setHex(lampColor);
    strobe.intensity = stuck ? 18 + glow * 16 : flashing ? 14 : 0;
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
    const scanning = state.phase === "scan" || state.phase === "scanLocation" || state.phase === "rescan";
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

  function wristView() {
    return state.phase === "scan" || state.phase === "scanLocation" || state.phase === "rescan"
      || state.phase === "pick" || state.phase === "place";
  }

  function aisleAim(out) {
    const origin = handles.perception.getWorldPosition(new Vector3());
    const yaw = handles.robot.rotation.y;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    let limit = 4;
    if (fz < -0.05) limit = Math.min(limit, (-2.55 - origin.z) / fz);
    if (fx < -0.05) limit = Math.min(limit, (-4.5 - origin.x) / fx);
    if (fx > 0.05) limit = Math.min(limit, (4.5 - origin.x) / fx);
    if (limit < 1.15) {
      const along = Math.abs(fz) > Math.abs(fx) ? 0 : -Math.sign(fx || 1);
      if (along === 0) out.set(handles.robot.position.x, origin.y, LAYOUT.corridorZ + 2.2);
      else out.set(origin.x + along * 2.8, origin.y, LAYOUT.corridorZ);
      return out;
    }
    const look = Math.min(2.8, Math.max(1.4, limit * 0.75));
    out.set(origin.x + fx * look, origin.y, origin.z + fz * look);
    return out;
  }

  function frameSensor(cam, aspect) {
    const scanning = wristView();
    const target = scanning ? aimPoint() : aisleAim(new Vector3());
    const eye = new Vector3();
    const mount = scanning ? handles.arm.cameraMount : handles.perception;
    mount.updateWorldMatrix(true, true);
    mount.getWorldPosition(eye);
    if (scanning) {
      const yaw = handles.robot.rotation.y;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const origin = handles.robot.position;
      const along = (eye.x - origin.x) * fx + (eye.z - origin.z) * fz;
      const minOut = FOOTPRINT.hz + 0.16;
      if (along < minOut) {
        const gap = Math.hypot(target.x - origin.x, target.z - origin.z);
        const stand = clamp(gap - minOut, 0.34, 0.52);
        eye.set(target.x - fx * stand, target.y, target.z - fz * stand);
      } else {
        const axis = new Vector3(0, 0, 1).transformDirection(mount.matrixWorld);
        eye.addScaledVector(axis, 0.1);
      }
    }
    if (cam.parent !== scene) {
      if (cam.parent) cam.removeFromParent();
      scene.add(cam);
    }
    cam.position.copy(eye);
    cam.up.set(0, 1, 0);
    cam.lookAt(target);
    const dist = Math.max(0.28, eye.distanceTo(target));
    const plate = state.phase === "scanLocation" || (state.phase === "place" && !holding);
    const halfWidth = !scanning ? 1.05 : plate ? 0.22 : 0.26;
    const hFov = 2 * Math.atan(halfWidth / dist);
    const vFov = 2 * Math.atan(Math.tan(hFov / 2) / Math.max(0.5, aspect));
    cam.fov = clamp((vFov * 180) / Math.PI, scanning ? 18 : 40, scanning ? 46 : 72);
    cam.near = 0.02;
    cam.far = 40;
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  function aimPoint() {
    handles.robot.updateWorldMatrix(true, true);
    if (!wristView()) return aisleAim(new Vector3());
    if ((state.phase === "rescan" || state.phase === "pick" || state.phase === "place") && holding) {
      return handles.carried.userData.label.getWorldPosition(new Vector3());
    }
    if (state.phase === "scanLocation" || state.phase === "place") {
      const id = state.locationId || (state.stop === "quarantine" ? "REJ-01" : "STG-PT-01");
      const plate = handles.plates[id] || handles.plates["STG-PT-01"];
      return plate.getWorldPosition(new Vector3());
    }
    return handles.labelAnchor(state.subjectSlot || state.slot || 1);
  }

  function phiCap(distance) {
    const cosFloor = (0.7 - LOOK.y) / Math.max(0.5, distance);
    return clamp(Math.acos(clamp(cosFloor, -1, 1)), ORBIT_PHI.min, ORBIT_PHI.max);
  }

  function orbitPoint(distance, ang, polar, out) {
    const sinPhi = Math.sin(polar);
    out.set(
      LOOK.x + distance * sinPhi * Math.sin(ang),
      LOOK.y + distance * Math.cos(polar),
      LOOK.z + distance * sinPhi * Math.cos(ang),
    );
    return out;
  }

  function orbitBlocked(point) {
    if (point.y < 0.65) return true;
    if (point.y > 2.6) return false;
    return SOLIDS.some(solid => point.x > solid.minX - 0.55 && point.x < solid.maxX + 0.55
      && point.z > solid.minZ - 0.55 && point.z < solid.maxZ + 0.55);
  }

  function dampOrbit(dt) {
    const step = Math.max(dt, 0.016);
    const k = instant() ? 1 : 1 - Math.exp(-step * 8);
    orbitGoal.radius = clamp(orbitGoal.radius, ORBIT_RADIUS.min, ORBIT_RADIUS.max);
    orbitGoal.phi = clamp(orbitGoal.phi, ORBIT_PHI.min, phiCap(orbitGoal.radius));
    theta += wrapPi(orbitGoal.theta - theta) * k;
    phi += (orbitGoal.phi - phi) * k;
    radius += (orbitGoal.radius - radius) * k;
    phi = clamp(phi, ORBIT_PHI.min, phiCap(radius));
    radius = clamp(radius, ORBIT_RADIUS.min, ORBIT_RADIUS.max);
    orbitPoint(radius, theta, phi, desired);
    if (orbitBlocked(desired) || desired.y < 0.7) {
      radius = Math.min(ORBIT_RADIUS.max, radius + 0.6);
      orbitGoal.radius = Math.max(orbitGoal.radius, radius);
      phi = Math.min(phi, phiCap(radius));
      orbitPoint(radius, theta, phi, desired);
    }
  }

  function orbitCatchingUp() {
    return Math.abs(wrapPi(orbitGoal.theta - theta)) > 0.004
      || Math.abs(orbitGoal.phi - phi) > 0.004
      || Math.abs(orbitGoal.radius - radius) > 0.03;
  }

  function placeCamera(dt) {
    if (holdFrame) return;
    if (camera.fov !== 34) {
      camera.fov = 34;
      camera.near = 0.08;
      camera.far = 80;
      camera.updateProjectionMatrix();
    }
    dampOrbit(dt);
    camera.position.copy(desired);
    camera.lookAt(LOOK);
    if (handles.clock.visible) handles.clock.lookAt(camera.position);
  }

  function readHud() {
    const mismatch = state.faults.includes("wrong-lot") && state.phase === "scan";
    const expired = state.faults.includes("expired") && (state.phase === "scan" || state.phase === "pick");
    const decoding = state.phase === "scan" || state.phase === "rescan" || state.phase === "scanLocation";
    let status = "IDLE";
    let code = "NO CODE";
    if (state.phase === "stuck") status = "HALTED";
    else if (state.phase === "drive" || state.phase === "approach" || base.mode === "drive" || base.mode === "reverse" || base.mode === "forward" || base.mode === "face") {
      status = "AISLE";
      code = "NO CODE";
    } else if (mismatch) {
      status = "MISMATCH";
      code = state.lot || "NO CODE";
    } else if (expired && state.phase === "scan") {
      status = "EXPIRED";
      code = state.lot || "NO CODE";
    } else if (state.phase === "scanLocation") {
      status = "DECODE";
      code = state.locationId || "NO CODE";
    } else if (state.phase === "scan" || state.phase === "rescan") {
      status = "DECODE";
      code = state.lot || "NO CODE";
    } else if (state.phase === "pick" || state.phase === "place") {
      status = state.phase === "place" ? "PLACE" : "PICK";
      code = state.lot || "NO CODE";
    }
    const aiming = decoding || expired;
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

  function pipRect() {
    const ratio = renderer.getPixelRatio();
    const bufW = renderer.domElement.width;
    const bufH = renderer.domElement.height;
    const panel = panelLayout(cssWidth, cssHeight);
    const view = panel.view;
    const sx = Math.max(0, Math.round(view.x * ratio));
    const top = Math.max(0, Math.round(view.y * ratio));
    const sw = Math.max(2, Math.min(Math.round(view.w * ratio), bufW - sx));
    const sh = Math.max(2, Math.min(Math.round(view.h * ratio), bufH - top));
    const sy = Math.max(0, bufH - top - sh);
    return {panel, view, sx, sy, sw, sh, top, bufW, bufH, ratio};
  }

  function drawOverlay() {
    if (!overlayCtx || !overlay) return;
    const pip = pipRect();
    if (overlay.width !== pip.bufW || overlay.height !== pip.bufH) {
      overlay.width = pip.bufW;
      overlay.height = pip.bufH;
      overlay.style.width = `${cssWidth}px`;
      overlay.style.height = `${cssHeight}px`;
    }
    const {ratio, panel} = pip;
    overlayCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
    overlayCtx.clearRect(0, 0, cssWidth, cssHeight);
    overlayCtx.fillStyle = "rgba(7, 22, 26, 0.9)";
    roundRect(overlayCtx, panel.x, panel.y, panel.w, panel.h, 8);
    overlayCtx.fill();
    overlayCtx.clearRect(pip.sx / ratio, pip.top / ratio, pip.sw / ratio, pip.sh / ratio);
    overlayCtx.strokeStyle = "rgba(214, 236, 228, 0.9)";
    overlayCtx.lineWidth = 1.5;
    roundRect(overlayCtx, panel.x, panel.y, panel.w, panel.h, 8);
    overlayCtx.stroke();
    overlayCtx.strokeStyle = "rgba(150, 196, 184, 0.85)";
    overlayCtx.strokeRect(panel.view.x - 1, panel.view.y - 1, panel.view.w + 2, panel.view.h + 2);
    overlayCtx.fillStyle = "#f3fffb";
    overlayCtx.font = "700 12px Arial, sans-serif";
    overlayCtx.fillText("ROBOT CAMERA", panel.x + 10, panel.y + 17);
    overlayCtx.font = "700 11px Consolas, monospace";
    overlayCtx.fillStyle = hud.mismatch ? "#ffd0c8" : hud.expired ? "#ffe0ad" : "#b6f3cf";
    const status = hud.status || "";
    overlayCtx.fillText(status, panel.x + 118, panel.y + 17);
    const conf = hud.confidence || "";
    overlayCtx.fillText(conf, panel.x + panel.w - overlayCtx.measureText(conf).width - 10, panel.y + 17);
    if (hud.aiming) {
      const color = hud.mismatch ? "#ff6a60" : hud.expired ? "#ff3b30" : "#9af0c8";
      const boxW = panel.view.w * 0.9;
      const boxH = panel.view.h * 0.9;
      const boxX = panel.view.x + (panel.view.w - boxW) / 2;
      const boxY = panel.view.y + (panel.view.h - boxH) / 2;
      const tick = Math.max(8, boxW * 0.12);
      overlayCtx.strokeStyle = color;
      overlayCtx.lineWidth = 2;
      overlayCtx.beginPath();
      overlayCtx.moveTo(boxX, boxY + tick); overlayCtx.lineTo(boxX, boxY); overlayCtx.lineTo(boxX + tick, boxY);
      overlayCtx.moveTo(boxX + boxW - tick, boxY); overlayCtx.lineTo(boxX + boxW, boxY); overlayCtx.lineTo(boxX + boxW, boxY + tick);
      overlayCtx.moveTo(boxX, boxY + boxH - tick); overlayCtx.lineTo(boxX, boxY + boxH); overlayCtx.lineTo(boxX + tick, boxY + boxH);
      overlayCtx.moveTo(boxX + boxW - tick, boxY + boxH); overlayCtx.lineTo(boxX + boxW, boxY + boxH); overlayCtx.lineTo(boxX + boxW, boxY + boxH - tick);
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
    const pip = pipRect();
    if (pip.sw < 8 || pip.sh < 8) return;
    const beamOn = handles.beam.visible;
    const glowOn = handles.beamGlow.visible;
    handles.beam.visible = false;
    handles.beamGlow.visible = false;
    const hideBody = state.phase === "scanLocation";
    if (hideBody) handles.robot.visible = false;
    frameSensor(robotCam, pip.sw / pip.sh);
    renderer.setScissorTest(true);
    renderer.setViewport(pip.sx, pip.sy, pip.sw, pip.sh);
    renderer.setScissor(pip.sx, pip.sy, pip.sw, pip.sh);
    const previous = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(0x071416, 1);
    renderer.clear(true, true, false);
    renderer.render(scene, robotCam);
    renderer.autoClear = previous;
    renderer.setScissorTest(false);
    handles.beam.visible = beamOn;
    handles.beamGlow.visible = glowOn;
    handles.robot.visible = true;
    hud.view = {
      x: pip.sx / pip.ratio,
      y: pip.top / pip.ratio,
      w: pip.sw / pip.ratio,
      h: pip.sh / pip.ratio,
    };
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
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    if (overlay) {
      overlay.style.width = `${cssWidth}px`;
      overlay.style.height = `${cssHeight}px`;
    }
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    updateMotion(dt);
    renderAll(dt);
    if (allow && (!motionSettled() || wristView() || orbitCatchingUp() || performance.now() < flashUntil)) {
      raf = requestAnimationFrame(frame);
    } else raf = 0;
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
    const next = normalize(stateOrStop, slot);
    state = next;
    if (!primed || instant()) snapMotion();
    else if (sceneKey(next) !== job.key) beginJob(sceneKey(next));
    primed = true;
    renderAll(0);
    startLoop();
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
    orbitGoal.theta -= (event.clientX - pointer.x) * 0.005;
    orbitGoal.phi = clamp(orbitGoal.phi + (event.clientY - pointer.y) * 0.004, ORBIT_PHI.min, ORBIT_PHI.max);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    startLoop();
  }
  function onPointerUp(event) {
    if (event.pointerId === pointer.id) dragging = false;
  }
  function onWheel(event) {
    event.preventDefault();
    const scale = event.deltaY > 0 ? 1.06 : 0.94;
    orbitGoal.radius = clamp(orbitGoal.radius * scale, ORBIT_RADIUS.min, ORBIT_RADIUS.max);
    startLoop();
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

  function camDebug() {
    handles.robot.updateWorldMatrix(true, true);
    const pos = new Vector3();
    const dir = new Vector3();
    const mount = (state.phase === "scan" || state.phase === "scanLocation" || state.phase === "rescan" || state.phase === "pick" || state.phase === "place")
      ? handles.arm.cameraMount : handles.perception;
    mount.getWorldPosition(pos);
    const target = aimPoint();
    robotCam.getWorldDirection(dir);
    const eye = new Vector3();
    robotCam.getWorldPosition(eye);
    const joints = handles.arm;
    return {
      mount: {x: pos.x, y: pos.y, z: pos.z},
      eye: {x: eye.x, y: eye.y, z: eye.z},
      fov: robotCam.fov,
      target: {x: target.x, y: target.y, z: target.z},
      dir: {x: dir.x, y: dir.y, z: dir.z},
      parent: robotCam.parent?.name || robotCam.parent?.type || "",
      joints: {
        j1: joints.j1.rotation.y, j2: joints.j2.rotation.x, j3: joints.j3.rotation.x, j4: joints.j4.rotation.x,
      },
    };
  }

  function setCamera() {
    holdFrame = false;
    mode = "orbit";
    if (allow) {
      renderAll(instant() ? 1 : 0);
      startLoop();
    }
  }

  function setRunning(on) {
    allow = on;
    if (!on) stopLoop();
  }

  function perception() {
    return hud;
  }

  function frameCarry() {
    handles.robot.updateWorldMatrix(true, true);
    const drum = handles.carried.getWorldPosition(new Vector3());
    const side = new Vector3(1, 0.15, 0.35).applyQuaternion(handles.robot.quaternion).normalize();
    holdFrame = true;
    camera.position.copy(drum).addScaledVector(side, 0.9);
    camera.up.set(0, 1, 0);
    camera.lookAt(drum);
    camera.updateMatrixWorld();
  }

  return {draw, dispose, robotPose, setCamera, setRunning, perception, motionSettled, camDebug, motionDebug, collisionAudit, frameCarry};
}

function circleHits(x, z, radius, solid) {
  const closestX = Math.max(solid.minX, Math.min(x, solid.maxX));
  const closestZ = Math.max(solid.minZ, Math.min(z, solid.maxZ));
  return Math.hypot(x - closestX, z - closestZ) < radius;
}

function collisionAudit() {
  const stops = [
    LAYOUT.dock,
    {x: LAYOUT.slotX[1], z: LAYOUT.rackStopZ[1]},
    LAYOUT.airlock,
    {x: LAYOUT.slotX[2], z: LAYOUT.rackStopZ[2]},
    LAYOUT.airlock,
    {x: LAYOUT.slotX[3], z: LAYOUT.rackStopZ[3]},
    LAYOUT.quarantine,
    {x: LAYOUT.slotX[4], z: LAYOUT.rackStopZ[4]},
    LAYOUT.airlock,
    LAYOUT.dock,
  ];
  const hits = [];
  let samples = 0;
  const tucked = {x: 0, z: 0.28, radius: CARRY.radius};
  const tuckedInside = Math.abs(tucked.x) + tucked.radius <= FOOTPRINT.hx + 0.001
    && Math.abs(tucked.z) + tucked.radius <= FOOTPRINT.hz + 0.001;
  if (!tuckedInside) hits.push({kind: "tuck", detail: "carried drum outside the footprint"});
  for (let leg = 0; leg < stops.length - 1; leg++) {
    const path = planRoute(stops[leg], stops[leg + 1]);
    for (let i = 0; i < path.length - 1; i++) {
      const from = path[i];
      const to = path[i + 1];
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      const steps = Math.max(1, Math.ceil(length / 0.12));
      for (let step = 0; step <= steps; step++) {
        const t = step / steps;
        const x = from.x + (to.x - from.x) * t;
        const z = from.z + (to.z - from.z) * t;
        const yaw = Math.atan2(to.x - from.x, to.z - from.z);
        samples += 1;
        const body = footprintHits(x, z, yaw);
        if (body.length) hits.push({kind: "body", x, z, yaw, solids: body, leg});
        const cos = Math.cos(yaw);
        const sin = Math.sin(yaw);
        const loadX = x + tucked.x * cos + tucked.z * sin;
        const loadZ = z - tucked.x * sin + tucked.z * cos;
        for (const solid of SOLIDS) {
          if (circleHits(loadX, loadZ, tucked.radius, solid)) {
            hits.push({kind: "load", x: loadX, z: loadZ, solid: solid.id, leg});
          }
        }
      }
    }
  }
  return {
    ok: hits.length === 0,
    hits: hits.length,
    samples,
    clearance: CLEARANCE,
    detail: hits.slice(0, 6),
  };
}
