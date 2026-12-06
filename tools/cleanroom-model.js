import {
  BoxGeometry, BufferGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry,
  DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, RepeatWrapping, SphereGeometry, SRGBColorSpace, TorusGeometry,
} from "three";

// Shared layout for the room and the animator. Distances are metres.
export const LAYOUT = {
  slotX: {1: -3.16, 2: -2.38, 3: -3.9, 4: -2.72},
  rackZ: 0.42,
  rackStopZ: {1: 0.04, 2: 0.04, 3: 0.04, 4: -0.22},
  rackYaw: Math.PI,
  drumZ: -1.3,
  drumY: 0.74,
  upperDrumY: 1.52,
  corridorZ: 1.62,
  corridor: {x: 0.12, z: 1.62, yaw: Math.PI / 2},
  dock: {x: -1.25, z: 1.58, yaw: Math.PI / 2},
  airlock: {x: 2.62, z: 0.55, yaw: Math.PI},
  quarantine: {x: -2.4, z: 1.4, yaw: 0},
  hatch: {x: 2.62, y: 0.98, z: -0.46},
  boothDrum: {x: 2.72, y: 0.86, z: -1.42},
  rejFaceZ: 2.62,
  hatchFaceZ: -0.32,
  rejDrop: {x: -2.4, y: 0.96, z: 2.9},
  laneZ: 1.55,
};

// Carried drum is scaled to this. The parallel jaw closes on that radius.
export const CARRY = {scale: 0.8, radius: 0.176};
export const FOOTPRINT = {hx: 0.52, hz: 0.48};
export const CLEARANCE = 0.62;
export const SOLIDS = [
  {id: "rack", minX: -4.5, maxX: -1.72, minZ: -2.3, maxZ: -0.9},
  {id: "back-wall", minX: -5.2, maxX: 5.2, minZ: -3.3, maxZ: -2.62},
  {id: "left-wall", minX: -5.3, maxX: -4.62, minZ: -3, maxZ: 2.8},
  {id: "right-wall", minX: 4.58, maxX: 5.3, minZ: -3, maxZ: 2.8},
  {id: "booth", minX: 1.42, maxX: 4.75, minZ: -2.7, maxZ: -0.32},
  {id: "rej", minX: -3.35, maxX: -1.45, minZ: 2.62, maxZ: 3.4},
];

// Nine n/w symbols, bar first. Values used by the batch labels match Code 39.
const CODE39 = {
  "*": "nwnnwnwnn", "-": "nwnnnwnwn",
  0: "nnnwwnwnn", 1: "wnnwnnnwn", 2: "nnwwnnnwn", 3: "wnwwnnnnn",
  4: "nnnwwnnwn", 5: "wnnwwnnnn", 6: "nnwwwnnnn", 7: "nnnwnnwwn",
  8: "wnnwnnwwn", 9: "nnwwnnwwn",
  A: "wnnnnwnwn", B: "nnwnnwnwn", D: "nnnnwwnwn", E: "wnnwnwnnn",
  J: "nnnnwwwnn", K: "wnnnnnwwn", L: "nnwnnnwwn", M: "wnwnnnnwn", O: "wnnnwnnwn",
  R: "wnnnnnnww", T: "nnnnwnwwn",
  W: "wwwnnnnnn",
};

function codeValue(pattern) {
  let value = 0;
  for (const mark of pattern) value = (value << 1) | (mark === "w" ? 1 : 0);
  return value;
}

function paintBarcode(ctx, text, x, y, barHeight) {
  ctx.fillStyle = "#142226";
  let cursor = x;
  const full = `*${text}*`;
  for (const symbol of full) {
    const pattern = CODE39[symbol];
    if (!pattern) continue;
    const bits = codeValue(pattern);
    for (let bit = 8; bit >= 0; bit--) {
      const width = bits & (1 << bit) ? 2.4 : 1;
      if (bit % 2 === 0) ctx.fillRect(cursor, y, width, barHeight);
      cursor += width;
    }
    cursor += 1.2;
  }
  return cursor;
}

function makeTexture(width, height, paint) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d"), width, height);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function paintMatrix(ctx, seedText, x, y, size) {
  const n = 16;
  const cell = size / n;
  let seed = 2166136261;
  for (const ch of seedText) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  const rand = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  ctx.fillStyle = "#142226";
  ctx.fillRect(x - 6, y - 6, size + 12, size + 12);
  ctx.fillStyle = "#f7f4ea";
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = "#142226";
  const finder = (row, col) => {
    const rr = row < 6 ? row : row >= n - 6 ? row - (n - 6) : -1;
    const cc = col < 6 ? col : col >= n - 6 ? col - (n - 6) : -1;
    if (rr < 0 || cc < 0) return false;
    if (row >= n - 6 && col >= n - 6) return false;
    return rr === 0 || rr === 5 || cc === 0 || cc === 5 || (rr >= 2 && rr <= 3 && cc >= 2 && cc <= 3);
  };
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const on = finder(row, col) || (!(row < 6 && col < 6) && !(row < 6 && col >= n - 6) && !(row >= n - 6 && col < 6) && rand() > 0.46);
      if (on) ctx.fillRect(x + col * cell, y + row * cell, cell + 0.5, cell + 0.5);
    }
  }
}

function labelTexture({lot, title, titleColor, band, expiry = "2028-04-30"}) {
  const compact = expiry.replaceAll("-", "").slice(2);
  return makeTexture(512, 320, (ctx, w, h) => {
    ctx.fillStyle = "#f7f4ea";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = band;
    ctx.fillRect(0, 0, w, 48);
    ctx.fillStyle = titleColor;
    ctx.font = "700 28px Arial, sans-serif";
    ctx.fillText(title, 16, 34);
    ctx.fillStyle = "#17343a";
    ctx.font = "700 42px Arial, sans-serif";
    ctx.fillText(lot, 16, 100);
    ctx.font = "700 26px Arial, sans-serif";
    ctx.fillStyle = "#3d5552";
    ctx.fillText("EXP " + expiry, 16, 138);
    ctx.font = "600 18px Arial, sans-serif";
    ctx.fillText("(10) " + lot, 16, 176);
    ctx.fillText("(17) " + compact, 16, 202);
    paintMatrix(ctx, lot + expiry, 330, 64, 150);
    paintBarcode(ctx, lot, 16, 220, 62);
    ctx.fillStyle = "#5c706c";
    ctx.font = "600 16px Arial, sans-serif";
    ctx.fillText("FICTIONAL LOT", 16, 304);
  });
}

function plateTexture(id) {
  return makeTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = "#f4f1e4";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#14383a";
    ctx.fillRect(0, 0, w, 46);
    ctx.fillStyle = "#f4fffb";
    ctx.font = "700 26px Arial, sans-serif";
    ctx.fillText("LOCATION", 16, 32);
    ctx.fillStyle = "#17343a";
    ctx.font = "700 58px Arial, sans-serif";
    ctx.fillText(id, 16, 118);
    paintMatrix(ctx, id, 330, 62, 160);
    ctx.fillStyle = "#5c706c";
    ctx.font = "600 18px Arial, sans-serif";
    ctx.fillText("FICTIONAL ID", 16, 230);
  });
}

function signTexture(title) {
  return makeTexture(512, 96, (ctx, w, h) => {
    ctx.fillStyle = "#14383a";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#8ee0c8";
    ctx.fillRect(0, 0, 12, h);
    ctx.fillStyle = "#f4fffb";
    ctx.font = "700 54px Arial, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText(title, 28, h / 2 + 2);
  });
}

function floorTexture() {
  return makeTexture(1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = "#c5cfca";
    ctx.fillRect(0, 0, w, h);
    const image = ctx.getImageData(0, 0, w, h);
    const data = image.data;
    let seed = 7919;
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < data.length; i += 16) {
      const speck = (rand() - 0.48) * 22;
      data[i] = Math.max(0, Math.min(255, data[i] + speck));
      data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + speck + 2));
      data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + speck));
    }
    ctx.putImageData(image, 0, 0);
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 2;
    for (let x = 0; x <= w; x += 128) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += 128) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
  });
}

function wallTexture() {
  const texture = makeTexture(256, 256, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, "#f7faf8");
    gradient.addColorStop(1, "#e7eeea");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "rgba(120, 140, 136, 0.35)";
    ctx.fillRect(0, 0, 3, h);
    ctx.fillRect(w - 3, 0, 3, h);
    ctx.fillStyle = "rgba(255,255,255,0.65)";
    ctx.fillRect(3, 0, 2, h);
    ctx.fillStyle = "rgba(90, 110, 106, 0.28)";
    ctx.fillRect(0, h - 8, w, 8);
  });
  texture.wrapS = texture.wrapT = RepeatWrapping;
  return texture;
}

function screenTexture(text, sub) {
  return makeTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = "#10281f";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#b6f3c4";
    ctx.font = "700 42px Arial, sans-serif";
    ctx.fillText(text, 16, 58);
    ctx.fillStyle = "#8fb9a4";
    ctx.font = "600 20px Arial, sans-serif";
    ctx.fillText(sub, 16, 96);
  });
}

function clockTexture() {
  return makeTexture(640, 320, (ctx, w, h) => {
    ctx.fillStyle = "#3a2408";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#ffd27a";
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.fillStyle = "#ffe3a6";
    ctx.font = "700 64px Arial, sans-serif";
    ctx.fillText("CLOCK DRIFT", 36, 110);
    ctx.font = "700 72px Arial, sans-serif";
    ctx.fillText("ROBOT +07:00", 36, 210);
    ctx.font = "600 36px Arial, sans-serif";
    ctx.fillStyle = "#ffd9a0";
    ctx.fillText("Server time kept", 36, 270);
  });
}

function expiredFlagTexture() {
  return makeTexture(384, 160, (ctx, w, h) => {
    ctx.fillStyle = "#a32018";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#fff6f2";
    ctx.font = "800 64px Arial, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText("EXPIRED", 24, h / 2 + 2);
  });
}

function finish(color, roughness, metalness, map) {
  return new MeshStandardMaterial({
    color, roughness, metalness, map: map || null, envMapIntensity: metalness > 0.4 ? 1.05 : 0.72,
  });
}

function chassisGeometry() {
  const outline = [[-.46, -.58], [.46, -.58], [.56, -.42], [.56, .42],
    [.46, .58], [-.46, .58], [-.56, .42], [-.56, -.42]];
  const points = [];
  const put = ([x, z], y) => points.push(x, y, z);
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    put([0, 0], .5); put(b, .5); put(a, .5);
    put([0, 0], -.5); put(a, -.5); put(b, -.5);
    put(a, -.5); put(a, .5); put(b, -.5);
    put(a, .5); put(b, .5); put(b, -.5);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function zoneCage(width, depth, color) {
  const group = new Group();
  const material = new MeshBasicMaterial({color, transparent: true, opacity: 0.9});
  const postMat = new MeshBasicMaterial({color, transparent: true, opacity: 0.55});
  const pad = new Mesh(new PlaneGeometry(width, depth), new MeshBasicMaterial({
    color, transparent: true, opacity: 0.16, depthWrite: false,
  }));
  pad.rotation.x = -Math.PI / 2;
  pad.position.y = 0.012;
  group.add(pad);
  const bar = (x, y, z, w, h, d, mat) => {
    const mesh = new Mesh(new BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
  };
  const t = 0.03;
  bar(0, 0.02, -depth / 2, width, 0.012, t, material);
  bar(0, 0.02, depth / 2, width, 0.012, t, material);
  bar(-width / 2, 0.02, 0, t, 0.012, depth, material);
  bar(width / 2, 0.02, 0, t, 0.012, depth, material);
  for (const x of [-width / 2, width / 2]) {
    for (const z of [-depth / 2, depth / 2]) bar(x, 0.42, z, 0.02, 0.84, 0.02, postMat);
  }
  group.visible = false;
  return group;
}

function addMesh(parent, geometry, material, x, y, z, cast = true) {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = cast;
  parent.add(mesh);
  return mesh;
}

function buildDrum(materials, maps, lotMap) {
  const drum = new Group();
  const body = addMesh(drum, new CylinderGeometry(0.22, 0.22, 0.5, 24), materials.hdpe, 0, 0, 0);
  addMesh(drum, new CylinderGeometry(0.232, 0.232, 0.05, 24), materials.accent, 0, 0.24, 0);
  addMesh(drum, new CylinderGeometry(0.232, 0.232, 0.04, 24), materials.steel, 0, -0.24, 0);
  addMesh(drum, new CylinderGeometry(0.2, 0.2, 0.035, 20), materials.lid, 0, 0.28, 0);
  const label = addMesh(drum, new PlaneGeometry(0.38, 0.24), materials.label.clone(), 0, 0.02, 0.236, false);
  label.material.map = lotMap;
  label.castShadow = false;
  drum.userData.body = body;
  drum.userData.label = label;
  drum.userData.maps = maps;
  return drum;
}

function buildArm(parent, materials) {
  const mount = new Group();
  mount.position.set(0, 0.5, 0.02);
  parent.add(mount);
  const j1 = new Group();
  mount.add(j1);
  addMesh(j1, new CylinderGeometry(0.1, 0.12, 0.16, 20), materials.joint, 0, 0.08, 0);
  const j2 = new Group();
  j2.position.y = 0.18;
  j1.add(j2);
  addMesh(j2, new SphereGeometry(0.09, 18, 14), materials.joint, 0, 0, 0);
  const upper = addMesh(j2, new CylinderGeometry(0.07, 0.06, 0.42, 16), materials.shell, 0, 0, 0.21);
  upper.rotation.x = Math.PI / 2;
  upper.position.z = 0.22;
  const j3 = new Group();
  j3.position.z = 0.44;
  j2.add(j3);
  addMesh(j3, new SphereGeometry(0.075, 16, 12), materials.joint, 0, 0, 0);
  const fore = addMesh(j3, new CylinderGeometry(0.055, 0.046, 0.36, 16), materials.shell, 0, 0, 0.18);
  fore.rotation.x = Math.PI / 2;
  const j4 = new Group();
  j4.position.z = 0.36;
  j3.add(j4);
  addMesh(j4, new CylinderGeometry(0.048, 0.048, 0.09, 14), materials.joint, 0, 0, 0.045);
  const j5 = new Group();
  j5.position.z = 0.1;
  j4.add(j5);
  addMesh(j5, new SphereGeometry(0.055, 14, 12), materials.accent, 0, 0, 0);
  const j6 = new Group();
  j6.position.z = 0.08;
  j5.add(j6);
  const palm = addMesh(j6, new BoxGeometry(0.5, 0.08, 0.12), materials.joint, 0, 0.02, 0.06);
  palm.castShadow = true;
  const fingerGeo = new BoxGeometry(0.04, 0.28, 0.32);
  const fingerL = addMesh(j6, fingerGeo, materials.shell, -0.196, 0, 0.34);
  const fingerR = addMesh(j6, fingerGeo, materials.shell, 0.196, 0, 0.34);
  const padGeo = new BoxGeometry(0.012, 0.2, 0.22);
  const padMat = materials.rubber || materials.joint;
  addMesh(fingerL, padGeo, padMat, 0.022, 0, 0);
  addMesh(fingerR, padGeo, padMat, -0.022, 0, 0);
  const cameraMount = new Group();
  // Above and behind the palm so the lens looks over the fingers, not through them.
  cameraMount.position.set(0, 0.24, -0.08);
  j6.add(cameraMount);
  addMesh(cameraMount, new BoxGeometry(0.045, 0.03, 0.04), materials.lensBody, 0, 0, 0, false);
  addMesh(cameraMount, new CylinderGeometry(0.012, 0.012, 0.012, 12), materials.lens, 0, 0, 0.024, false)
    .rotation.x = Math.PI / 2;
  return {j1, j2, j3, j4, j5, j6, fingerL, fingerR, grip: j6, cameraMount};
}

function buildRobot(materials, maps) {
  const robot = new Group();
  robot.name = "AMR-01";
  const wheelGeo = new CylinderGeometry(0.105, 0.105, 0.06, 18);
  const wheels = [];
  for (const x of [-0.32, 0.32]) {
    for (const z of [-0.28, 0.3]) {
      const wheel = addMesh(robot, wheelGeo, materials.rubber, x, 0.105, z);
      wheel.rotation.z = Math.PI / 2;
      wheels.push(wheel);
    }
  }
  const shell = chassisGeometry();
  const base = addMesh(robot, shell, materials.rubber, 0, 0.2, 0.02);
  base.scale.set(0.92, 0.16, 0.78);
  const deck = addMesh(robot, shell, materials.shell, 0, 0.34, 0.02);
  deck.scale.set(0.86, 0.12, 0.72);
  const stripe = addMesh(robot, shell, materials.accent, 0, 0.4, 0.02);
  stripe.scale.set(0.84, 0.035, 0.7);
  addMesh(robot, new CylinderGeometry(0.11, 0.11, 0.035, 20), materials.joint, 0.02, 0.45, 0.16);
  addMesh(robot, new CylinderGeometry(0.07, 0.07, 0.02, 16), materials.lens, 0.02, 0.47, 0.16, false);
  const housing = addMesh(robot, new BoxGeometry(0.16, 0.08, 0.1), materials.lensBody, 0, 0.34, 0.48, false);
  housing.castShadow = true;
  const eye = addMesh(robot, new CylinderGeometry(0.028, 0.028, 0.02, 14), materials.lens, 0, 0.34, 0.535, false);
  eye.rotation.x = Math.PI / 2;
  const plate = addMesh(robot, new PlaneGeometry(0.34, 0.07), new MeshBasicMaterial({map: maps.amr}), 0.0, 0.33, 0.5, false);
  plate.castShadow = false;
  const arm = buildArm(robot, materials);
  const carried = buildDrum(materials, maps, maps.good);
  carried.scale.set(CARRY.scale, CARRY.scale, CARRY.scale);
  carried.position.set(0, 0, 0.34);
  carried.visible = false;
  arm.grip.add(carried);
  const beacon = new Group();
  beacon.position.set(0.24, 0.62, -0.34);
  robot.add(beacon);
  addMesh(beacon, new CylinderGeometry(0.02, 0.02, 0.28, 10), materials.joint, 0, 0.14, 0);
  const lamp = addMesh(beacon, new SphereGeometry(0.055, 16, 12), materials.beacon, 0, 0.32, 0, false);
  const glow = addMesh(beacon, ConeGeometrySafe(), materials.glow, 0, 0.46, 0, false);
  glow.scale.set(1.4, 1.6, 1.4);
  glow.visible = false;
  const ring = addMesh(robot, new TorusGeometry(0.62, 0.025, 8, 28), materials.beacon, 0, 0.025, 0.02, false);
  ring.rotation.x = Math.PI / 2;
  ring.visible = false;
  const clock = addMesh(robot, new PlaneGeometry(0.92, 0.46), new MeshBasicMaterial({
    map: maps.clock, transparent: true,
  }), 0, 1.48, -0.05, false);
  clock.visible = false;
  const shadowDisc = new Mesh(new CircleGeometry(0.62, 28), new MeshBasicMaterial({
    color: 0x14201e, transparent: true, opacity: 0.22, depthWrite: false,
  }));
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.set(0, 0.012, 0.02);
  shadowDisc.castShadow = false;
  robot.add(shadowDisc);
  const perception = new Group();
  perception.position.set(0, 0.82, 0.58);
  robot.add(perception);
  addMesh(robot, new CylinderGeometry(0.02, 0.026, 0.36, 12), materials.joint, 0, 0.62, 0.58);
  addMesh(perception, new BoxGeometry(0.08, 0.05, 0.06), materials.lensBody, 0, 0, 0, false);
  addMesh(perception, new CylinderGeometry(0.018, 0.018, 0.015, 12), materials.lens, 0, 0, 0.04, false).rotation.x = Math.PI / 2;
  const lidar = new Group();
  lidar.position.set(0.16, 0.47, -0.2);
  robot.add(lidar);
  addMesh(lidar, new CylinderGeometry(0.055, 0.055, 0.035, 18), materials.joint, 0, 0, 0, false);
  const lidarSpin = addMesh(lidar, new BoxGeometry(0.1, 0.012, 0.018), materials.lens, 0, 0.024, 0, false);
  return {robot, wheels, arm, carried, lamp, glow, ring, clock, perception, lidarSpin};
}

function ConeGeometrySafe() {
  return new CylinderGeometry(0.001, 0.16, 0.42, 12, 1, true);
}

function buildRoom(parent, materials, maps) {
  const floorMap = maps.floor;
  floorMap.wrapS = floorMap.wrapT = RepeatWrapping;
  floorMap.repeat.set(4, 4);
  const floorMat = finish(0xffffff, 0.22, 0.08, floorMap);
  const floor = addMesh(parent, new PlaneGeometry(16, 14), floorMat, 0, 0, 0.2, false);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const apron = (x, z, w, d, color, roughness = 0.34) => {
    const mesh = addMesh(parent, new PlaneGeometry(w, d), finish(color, roughness, 0.04), x, 0.006, z, false);
    mesh.rotation.x = -Math.PI / 2;
    mesh.receiveShadow = true;
    return mesh;
  };
  apron(-3.15, -1.55, 3.5, 2.15, 0xd5e2df, 0.4);
  apron(3.05, -1.5, 3.15, 2.35, 0xe7f0ea, 0.3);
  apron(0.2, 1.15, 6.4, 1.15, 0xd8e4c8, 0.45);

  const wallMat = finish(0xf4f7f5, 0.46, 0.02, maps.wall);
  const backWall = addMesh(parent, new BoxGeometry(9.5, 2.85, 0.08), wallMat, 0, 1.42, -2.78);
  backWall.material = wallMat.clone();
  backWall.material.map = maps.wall.clone();
  backWall.material.map.repeat.set(8, 2);
  const leftWall = addMesh(parent, new BoxGeometry(0.08, 2.85, 5.3), wallMat.clone(), -4.72, 1.42, -0.2);
  leftWall.material.map = maps.wall.clone();
  leftWall.material.map.wrapS = leftWall.material.map.wrapT = RepeatWrapping;
  leftWall.material.map.repeat.set(4, 2);
  const rightWall = addMesh(parent, new BoxGeometry(0.08, 2.55, 4.6), wallMat.clone(), 4.72, 1.28, -0.55);
  rightWall.material.map = maps.wall.clone();
  rightWall.material.map.wrapS = rightWall.material.map.wrapT = RepeatWrapping;
  rightWall.material.map.repeat.set(3.5, 2);
  addMesh(parent, new BoxGeometry(9.5, 0.1, 0.12), materials.cove, 0, 0.05, -2.7);
  addMesh(parent, new BoxGeometry(0.12, 0.1, 5.2), materials.cove, -4.64, 0.05, -0.2);
  addMesh(parent, new BoxGeometry(0.12, 0.1, 4.4), materials.cove, 4.64, 0.05, -0.6);

  const ceiling = addMesh(parent, new BoxGeometry(9.35, 0.06, 3.15), materials.ceiling, 0, 2.86, -1.25, false);
  ceiling.receiveShadow = true;
  for (const [x, z] of [[-3.1, -1.7], [-0.2, -2.15], [2.7, -1.55], [1.2, -0.35]]) {
    const fixture = addMesh(parent, new BoxGeometry(1.15, 0.04, 0.42), materials.lamp, x, 2.8, z, false);
    fixture.castShadow = false;
  }
  addMesh(parent, new BoxGeometry(9.35, 0.08, 0.08), materials.steel, 0, 2.78, 0.28, false);

  // Staging racks.
  for (const x of [-4.22, -1.95]) {
    for (const z of [-2.05, -1.05]) {
      addMesh(parent, new BoxGeometry(0.07, 2.15, 0.07), materials.steel, x, 1.08, z);
      addMesh(parent, new BoxGeometry(0.12, 0.06, 0.12), materials.joint, x, 0.03, z, false);
    }
  }
  for (const y of [0.48, 1.26, 2.02]) {
    addMesh(parent, new BoxGeometry(2.4, 0.045, 1.12), materials.steel, -3.08, y, -1.55);
  }
  const rackSign = addMesh(parent, new PlaneGeometry(1.15, 0.22), new MeshBasicMaterial({map: maps.rack}), -3.08, 2.08, -0.96, false);
  rackSign.castShadow = false;
  const plates = {};
  const addPlate = (id, x, y, z, rotY) => {
    const mesh = new Mesh(new PlaneGeometry(0.36, 0.18), new MeshBasicMaterial({map: maps.plates[id]}));
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    mesh.castShadow = false;
    parent.add(mesh);
    plates[id] = mesh;
  };
  addPlate("WH-A-01", LAYOUT.slotX[1] + 0.34, 0.52, -1.02, 0);
  addPlate("WH-A-02", LAYOUT.slotX[2] + 0.34, 0.52, -1.02, 0);
  addPlate("WH-A-03", LAYOUT.slotX[3] - 0.34, 0.52, -1.02, 0);
  addPlate("WH-A-04", LAYOUT.slotX[4] + 0.34, 1.22, -1.08, 0);
  addPlate("STG-PT-01", 2.62, 1.12, -0.4, 0);
  addPlate("REJ-01", -2.4, 1.02, LAYOUT.rejFaceZ - 0.02, Math.PI);

  const drums = {};
  const spots = [
    [1, LAYOUT.slotX[1], LAYOUT.drumY, LAYOUT.drumZ],
    [2, LAYOUT.slotX[2], LAYOUT.drumY, LAYOUT.drumZ],
    [3, LAYOUT.slotX[3], LAYOUT.drumY, LAYOUT.drumZ],
    [4, LAYOUT.slotX[4], LAYOUT.upperDrumY, LAYOUT.drumZ - 0.08],
  ];
  for (const [slot, x, y, z] of spots) {
    const drum = buildDrum(materials, maps, (maps.slot && maps.slot[slot]) || maps.good);
    drum.position.set(x, y, z);
    parent.add(drum);
    drums[slot] = drum;
  }
  const extras = [["LOT-B2201", -3.55, LAYOUT.upperDrumY, LAYOUT.drumZ - 0.02],
    ["LOT-D8810", -2.15, LAYOUT.drumY, LAYOUT.drumZ + 0.02]];
  for (const [lot, x, y, z] of extras) {
    const drum = buildDrum(materials, maps, maps.background[lot]);
    drum.position.set(x, y, z);
    parent.add(drum);
  }
  // Small totes on the end of the lower shelf.
  for (const x of [-4.0, -2.15]) {
    addMesh(parent, new BoxGeometry(0.28, 0.16, 0.2), materials.tote, x, 0.58, -1.85);
  }

  // Airlock door in the back wall.
  addMesh(parent, new BoxGeometry(1.35, 2.15, 0.08), materials.steel, -0.15, 1.12, -2.7);
  addMesh(parent, new BoxGeometry(1.12, 2.0, 0.04), materials.panel, -0.15, 1.1, -2.64);
  const window_ = addMesh(parent, new BoxGeometry(0.48, 0.62, 0.02), materials.glass, -0.15, 1.48, -2.61, false);
  window_.castShadow = false;
  addMesh(parent, new BoxGeometry(0.08, 0.22, 0.05), materials.steel, 0.28, 1.02, -2.6);
  const doorLamp = addMesh(parent, new BoxGeometry(0.08, 0.08, 0.02), materials.lens, 0.42, 2.05, -2.66, false);
  const airSign = addMesh(parent, new PlaneGeometry(1.05, 0.2), new MeshBasicMaterial({map: maps.airlock}), -0.15, 2.28, -2.64, false);
  airSign.castShadow = false;

  // Weigh booth enclosure and pass-through hatch.
  addMesh(parent, new BoxGeometry(3.2, 0.08, 2.3), materials.boothDeck, 3.05, 0.4, -1.55);
  addMesh(parent, new BoxGeometry(0.06, 1.7, 2.2), materials.panel, 1.48, 1.25, -1.55);
  addMesh(parent, new BoxGeometry(3.15, 0.08, 0.06), materials.steel, 3.05, 2.1, -1.55);
  addMesh(parent, new BoxGeometry(3.1, 1.55, 0.04), materials.glass, 3.05, 1.25, -2.55, false).castShadow = false;
  // Front glazing split around the hatch.
  addMesh(parent, new BoxGeometry(0.7, 1.35, 0.03), materials.glass, 1.9, 1.2, -0.48, false).castShadow = false;
  addMesh(parent, new BoxGeometry(0.85, 1.35, 0.03), materials.glass, 4.05, 1.2, -0.48, false).castShadow = false;
  addMesh(parent, new BoxGeometry(1.35, 0.38, 0.03), materials.glass, 2.62, 1.85, -0.48, false).castShadow = false;
  addMesh(parent, new BoxGeometry(1.55, 0.08, 0.1), materials.steel, 2.62, 0.62, -0.48);
  addMesh(parent, new BoxGeometry(1.55, 0.08, 0.1), materials.steel, 2.62, 1.48, -0.48);
  addMesh(parent, new BoxGeometry(0.08, 0.94, 0.1), materials.steel, 1.88, 1.05, -0.48);
  addMesh(parent, new BoxGeometry(0.08, 0.94, 0.1), materials.steel, 3.36, 1.05, -0.48);
  // Tray sticking into the aisle.
  addMesh(parent, new BoxGeometry(0.7, 0.04, 0.42), materials.steel, 2.62, 0.7, -0.22);
  for (const z of [-0.32, -0.22, -0.12]) {
    const roller = addMesh(parent, new CylinderGeometry(0.025, 0.025, 0.6, 10), materials.roller, 2.62, 0.745, z);
    roller.rotation.z = Math.PI / 2;
  }
  const hatchLamp = addMesh(parent, new BoxGeometry(0.16, 0.05, 0.02), materials.lens, 3.2, 1.58, -0.42, false);
  const boothSign = addMesh(parent, new PlaneGeometry(1.45, 0.26), new MeshBasicMaterial({map: maps.booth}), 3.15, 2.22, -0.4, false);
  boothSign.castShadow = false;
  // Scale inside the booth.
  addMesh(parent, new CylinderGeometry(0.28, 0.3, 0.08, 20), materials.joint, 2.72, 0.5, -1.42);
  addMesh(parent, new CylinderGeometry(0.34, 0.34, 0.03, 24), materials.steel, 2.72, 0.56, -1.42);
  addMesh(parent, new BoxGeometry(0.42, 0.5, 0.12), materials.joint, 3.55, 0.85, -1.42);
  const screen = addMesh(parent, new PlaneGeometry(0.28, 0.14), new MeshBasicMaterial({map: maps.screen}), 3.55, 0.98, -1.35, false);
  addMesh(parent, new BoxGeometry(0.7, 0.9, 0.4), materials.panel, 3.9, 0.9, -2.15);

  // Reject rack across the aisle from the warehouse, facing south. The aisle itself stays empty.
  const rejX = -2.4;
  const rejFace = LAYOUT.rejFaceZ;
  const rejBody = finish(0xb8432f, 0.5, 0.06);
  const rejShelf = finish(0x8a3428, 0.42, 0.1);
  for (const x of [rejX - 0.82, rejX + 0.82]) {
    addMesh(parent, new BoxGeometry(0.07, 1.65, 0.07), materials.steel, x, 0.84, rejFace + 0.42);
    addMesh(parent, new BoxGeometry(0.12, 0.05, 0.12), materials.joint, x, 0.03, rejFace + 0.42, false);
  }
  addMesh(parent, new BoxGeometry(1.76, 0.05, 0.7), rejShelf, rejX, 0.7, rejFace + 0.4);
  addMesh(parent, new BoxGeometry(1.76, 0.05, 0.7), rejShelf, rejX, 1.32, rejFace + 0.4);
  addMesh(parent, new BoxGeometry(1.76, 1.35, 0.04), rejBody, rejX, 1.02, rejFace + 0.76);
  const rejSign = addMesh(parent, new PlaneGeometry(0.78, 0.16), new MeshBasicMaterial({map: signTexture("REJ-01")}), rejX, 1.52, rejFace - 0.01, false);
  rejSign.rotation.y = Math.PI;
  rejSign.castShadow = false;

  const hatchDrum = buildDrum(materials, maps, maps.good);
  hatchDrum.position.set(LAYOUT.hatch.x, 0.98, -0.24);
  hatchDrum.scale.set(0.78, 0.78, 0.78);
  hatchDrum.visible = false;
  parent.add(hatchDrum);
  const boothDrum = buildDrum(materials, maps, maps.good);
  boothDrum.position.set(LAYOUT.boothDrum.x, LAYOUT.boothDrum.y, LAYOUT.boothDrum.z);
  boothDrum.scale.set(0.78, 0.78, 0.78);
  boothDrum.visible = false;
  parent.add(boothDrum);
  const bayDrum = buildDrum(materials, maps, maps.slot[3]);
  bayDrum.position.set(LAYOUT.rejDrop.x, LAYOUT.rejDrop.y, LAYOUT.rejDrop.z);
  bayDrum.scale.set(0.72, 0.72, 0.72);
  bayDrum.rotation.y = 0;
  bayDrum.visible = false;
  parent.add(bayDrum);

  const wrong = new Group();
  const barGeo = new BoxGeometry(0.64, 0.075, 0.03);
  const red = new MeshBasicMaterial({color: 0xff2c2c});
  const barA = new Mesh(barGeo, red);
  const barB = new Mesh(barGeo, red);
  barA.rotation.z = 0.78;
  barB.rotation.z = -0.78;
  const holdRing = new Mesh(new TorusGeometry(0.36, 0.018, 8, 28), red);
  holdRing.rotation.x = Math.PI / 2;
  holdRing.position.y = -0.7;
  wrong.add(barA, barB, holdRing);
  wrong.visible = false;
  parent.add(wrong);
  const flag = new Group();
  addMesh(flag, new CylinderGeometry(0.012, 0.012, 0.34, 8), materials.joint, 0, 0.2, 0);
  const banner = addMesh(flag, new PlaneGeometry(0.42, 0.16), new MeshBasicMaterial({map: maps.flag}), 0.18, 0.36, 0, false);
  flag.visible = false;
  parent.add(flag);

  const zones = {
    rack: zoneCage(3.4, 1.7, 0x14b8a6),
    corridor: zoneCage(6.2, 1.25, 0x14b8a6),
    airlock: zoneCage(1.7, 1.15, 0x14b8a6),
    booth: zoneCage(3.2, 2.15, 0x14b8a6),
  };
  zones.rack.position.set(-3.1, 0, -1.45);
  zones.corridor.position.set(0.15, 0, 1.2);
  zones.airlock.position.set(-0.15, 0, -2.15);
  zones.booth.position.set(3.05, 0, -1.5);
  for (const zone of Object.values(zones)) parent.add(zone);

  return {drums, wrong, flag, hatchDrum, boothDrum, bayDrum, plates, screen, hatchLamp, doorLamp, zones};
}

export function buildCleanroom() {
  const maps = {
    floor: floorTexture(),
    wall: wallTexture(),
    good: labelTexture({lot: "LOT-M1044", title: "RELEASED", titleColor: "#e7fff6", band: "#0e6e62"}),
    wrong: labelTexture({lot: "LOT-B2411", title: "HOLD  NOT FEFO", titleColor: "#fff1ef", band: "#a32018"}),
    newerHold: labelTexture({lot: "LOT-B2411", title: "HOLD  NOT FEFO", titleColor: "#fff1ef", band: "#a32018"}),
    slot: {
      1: labelTexture({lot: "LOT-M1044", title: "FEFO", titleColor: "#e7fff6", band: "#0e6e62", expiry: "2028-04-30"}),
      2: labelTexture({lot: "LOT-B2208", title: "FEFO", titleColor: "#e7fff6", band: "#0e6e62", expiry: "2027-11-30"}),
      3: labelTexture({lot: "LOT-K1099", title: "EXPIRED", titleColor: "#fff1ef", band: "#a32018", expiry: "2026-11-15"}),
      4: labelTexture({lot: "LOT-K3302", title: "FEFO", titleColor: "#e7fff6", band: "#0e6e62", expiry: "2028-01-15"}),
    },
    expiredA: labelTexture({lot: "LOT-A1234", title: "EXPIRED", titleColor: "#fff6e8", band: "#a15b00"}),
    expiredE: labelTexture({lot: "LOT-E1379", title: "EXPIRED", titleColor: "#fff6e8", band: "#a15b00"}),
    background: {
      "LOT-B2201": labelTexture({lot: "LOT-B2201", title: "RELEASED", titleColor: "#e7fff6", band: "#0e6e62"}),
      "LOT-D8810": labelTexture({lot: "LOT-D8810", title: "QUARANTINE", titleColor: "#fff8ea", band: "#8a6a12"}),
    },
    rack: signTexture("RACK A"),
    airlock: signTexture("AIRLOCK"),
    booth: signTexture("PREP ROOM"),
    amr: signTexture("AMR-01"),
    screen: screenTexture("STAGED", "PREP ROOM"),
    clock: clockTexture(),
    flag: expiredFlagTexture(),
    plates: {
      "WH-A-01": plateTexture("WH-A-01"),
      "WH-A-02": plateTexture("WH-A-02"),
      "WH-A-03": plateTexture("WH-A-03"),
      "WH-A-04": plateTexture("WH-A-04"),
      "STG-PT-01": plateTexture("STG-PT-01"),
      "REJ-01": plateTexture("REJ-01"),
    },
  };
  const materials = {
    shell: finish(0xf3f6f4, 0.34, 0.08),
    hdpe: finish(0xf6f7f2, 0.42, 0.02),
    lid: finish(0xd7e4df, 0.35, 0.08),
    steel: finish(0xc5d0d2, 0.28, 0.78),
    joint: finish(0x2c3438, 0.42, 0.45),
    rubber: finish(0x1d2428, 0.86, 0.02),
    accent: finish(0x0d7d74, 0.38, 0.22),
    panel: finish(0xe7eeea, 0.5, 0.04),
    glass: new MeshStandardMaterial({
      color: 0xd5ebe8, roughness: 0.05, metalness: 0.0, transparent: true, opacity: 0.16,
      depthWrite: false, side: DoubleSide, envMapIntensity: 1,
    }),
    lens: new MeshBasicMaterial({color: 0x9ff3dd}),
    lensBody: finish(0x1b2226, 0.35, 0.4),
    beacon: new MeshBasicMaterial({color: 0x2a3338}),
    glow: new MeshBasicMaterial({
      color: 0xff7a18, transparent: true, opacity: 0.2, depthWrite: false, side: DoubleSide,
    }),
    label: new MeshBasicMaterial({map: maps.good}),
    cove: finish(0xf7f8f6, 0.4, 0.15),
    ceiling: finish(0xfbfcfb, 0.55, 0.02),
    lamp: new MeshBasicMaterial({color: 0xfff6e8}),
    boothDeck: finish(0xf4f7f2, 0.32, 0.06),
    tote: finish(0xd5ddd4, 0.55, 0.02),
    roller: finish(0xb7c3c6, 0.3, 0.7),
  };
  const root = new Group();
  root.name = "Cleanroom";
  const room = buildRoom(root, materials, maps);
  const robot = buildRobot(materials, maps);
  root.add(robot.robot);
  robot.robot.position.set(LAYOUT.dock.x, 0, LAYOUT.dock.z);
  robot.robot.rotation.order = "YXZ";
  robot.robot.rotation.y = LAYOUT.dock.yaw;

  const beam = new Mesh(new CylinderGeometry(0.012, 0.012, 1, 8), new MeshBasicMaterial({
    color: 0x7ef0d2, transparent: true, opacity: 0.85, depthWrite: false,
  }));
  beam.visible = false;
  beam.castShadow = false;
  root.add(beam);
  const beamGlow = new Mesh(new CylinderGeometry(0.04, 0.04, 1, 8), new MeshBasicMaterial({
    color: 0x9fffea, transparent: true, opacity: 0.18, depthWrite: false, side: DoubleSide,
  }));
  beamGlow.visible = false;
  root.add(beamGlow);

  return {
    root, maps, materials, beam, beamGlow, ...room, ...robot,
    labelAnchor(slot) {
      const drum = room.drums[slot] || room.drums[1];
      return drum.localToWorld(drum.position.clone().set(0, 0.02, 0.25));
    },
    locationAnchor(id) {
      const plate = room.plates[id] || room.plates["STG-PT-01"];
      const point = plate.position.clone();
      point.z += Math.cos(plate.rotation.y) * 0.02;
      point.x += Math.sin(plate.rotation.y) * 0.02;
      return point;
    },
  };
}

export function zoneColor(tone) {
  return new Color(tone === "sign" ? 0xf0a202 : 0x14b8a6);
}

function hitsSolid(x, z, solid) {
  return x >= solid.minX && x <= solid.maxX && z >= solid.minZ && z <= solid.maxZ;
}

export function blockedCenter(x, z, pad = CLEARANCE) {
  if (x < -4.2 || x > 4.2 || z < 1.05 || z > 2.2) return true;
  return SOLIDS.some(solid => hitsSolid(x, z, {
    minX: solid.minX - pad, maxX: solid.maxX + pad,
    minZ: solid.minZ - pad, maxZ: solid.maxZ + pad,
  }));
}

function cellKey(ix, iz) {
  return ix + "," + iz;
}

export function planCruise(from, to) {
  const step = 0.28;
  const x0 = -4.15;
  const z0 = 1.08;
  const nx = Math.ceil((4.15 - x0) / step);
  const nz = Math.ceil((2.18 - z0) / step);
  const toIndex = point => ({
    ix: Math.max(0, Math.min(nx - 1, Math.round((point.x - x0) / step))),
    iz: Math.max(0, Math.min(nz - 1, Math.round((point.z - z0) / step))),
  });
  const toPoint = (ix, iz) => ({x: x0 + ix * step, z: z0 + iz * step});
  const start = toIndex(from);
  const goal = toIndex(to);
  const open = [{ix: start.ix, iz: start.iz, g: 0, f: 0}];
  const seen = new Map();
  const prev = new Map();
  const heuristic = (ix, iz) => Math.hypot(ix - goal.ix, iz - goal.iz);
  seen.set(cellKey(start.ix, start.iz), 0);
  while (open.length) {
    open.sort((a, b) => a.f - b.f);
    const node = open.shift();
    if (node.ix === goal.ix && node.iz === goal.iz) {
      const path = [];
      let cursor = cellKey(node.ix, node.iz);
      while (cursor) {
        const [ix, iz] = cursor.split(",").map(Number);
        path.push(toPoint(ix, iz));
        cursor = prev.get(cursor);
      }
      path.reverse();
      path[0] = {x: from.x, z: from.z};
      path[path.length - 1] = {x: to.x, z: to.z};
      return path.filter((point, index) => index === 0 || Math.hypot(point.x - path[index - 1].x, point.z - path[index - 1].z) > 0.08);
    }
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const ix = node.ix + dx;
      const iz = node.iz + dz;
      if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) continue;
      const point = toPoint(ix, iz);
      if (blockedCenter(point.x, point.z)) continue;
      if (dx !== 0 && dz !== 0 && (blockedCenter(toPoint(node.ix + dx, node.iz).x, toPoint(node.ix + dx, node.iz).z)
        || blockedCenter(toPoint(node.ix, node.iz + dz).x, toPoint(node.ix, node.iz + dz).z))) continue;
      const cost = node.g + Math.hypot(dx, dz);
      const key = cellKey(ix, iz);
      if (seen.has(key) && seen.get(key) <= cost) continue;
      seen.set(key, cost);
      prev.set(key, cellKey(node.ix, node.iz));
      open.push({ix, iz, g: cost, f: cost + heuristic(ix, iz)});
    }
  }
  return [from, to];
}

export function approachPoint(dest) {
  const lane = LAYOUT.laneZ;
  if (dest.z < 1.15) return {x: dest.x, z: lane};
  return {x: dest.x, z: dest.z};
}

export function planRoute(from, dest) {
  const depart = from.z < 1.2 ? {x: from.x, z: LAYOUT.laneZ} : {x: from.x, z: from.z};
  const gate = approachPoint(dest);
  const cruise = planCruise(depart, gate);
  const path = [];
  if (Math.hypot(depart.x - from.x, depart.z - from.z) > 0.05) path.push({x: from.x, z: from.z});
  path.push(...cruise);
  if (Math.hypot(dest.x - gate.x, dest.z - gate.z) > 0.08) path.push({x: dest.x, z: dest.z});
  return path.filter((point, index) => index === 0 || Math.hypot(point.x - path[index - 1].x, point.z - path[index - 1].z) > 0.05);
}

export function footprintHits(x, z, yaw, solids = SOLIDS) {
  const hits = [];
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (const solid of solids) {
    const corners = [
      [solid.minX, solid.minZ], [solid.maxX, solid.minZ],
      [solid.maxX, solid.maxZ], [solid.minX, solid.maxZ],
    ];
    const robot = [
      [FOOTPRINT.hx, FOOTPRINT.hz], [FOOTPRINT.hx, -FOOTPRINT.hz],
      [-FOOTPRINT.hx, FOOTPRINT.hz], [-FOOTPRINT.hx, -FOOTPRINT.hz],
    ].map(([lx, lz]) => [x + lx * c + lz * s, z - lx * s + lz * c]);
    if (rectsOverlap(robot, corners)) hits.push(solid.id);
  }
  return hits;
}

function rectsOverlap(a, b) {
  const axes = [];
  const addAxes = poly => {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const edgeX = q[0] - p[0];
      const edgeZ = q[1] - p[1];
      const length = Math.hypot(edgeX, edgeZ) || 1;
      axes.push([-edgeZ / length, edgeX / length]);
    }
  };
  addAxes(a);
  addAxes(b);
  const project = (poly, axis) => {
    let min = Infinity;
    let max = -Infinity;
    for (const point of poly) {
      const value = point[0] * axis[0] + point[1] * axis[1];
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    return [min, max];
  };
  return axes.every(axis => {
    const [amin, amax] = project(a, axis);
    const [bmin, bmax] = project(b, axis);
    return amax >= bmin && bmax >= amin;
  });
}
