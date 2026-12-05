import {
  BoxGeometry, BufferGeometry, CanvasTexture, CylinderGeometry, Float32BufferAttribute,
  Group, InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D,
  PlaneGeometry, SRGBColorSpace
} from "../vendor-src/three/build/three.module.js";

function finish(color, roughness = 0.52, metalness = 0) {
  return new MeshStandardMaterial({ color, roughness, metalness });
}

function artwork(width, height, paint) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d"), width, height);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// The top of the drawing is the back of the room (negative Z).
function floorArtwork() {
  return artwork(960, 580, (ctx, w, h) => {
    ctx.fillStyle = "#c2d4d4";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#b4cecb";
    ctx.fillRect(14, 12, 300, 245);
    ctx.fillStyle = "#c4d9dd";
    ctx.fillRect(591, 12, 356, 245);
    ctx.strokeStyle = "#a9bfc0";
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    for (let x = 0; x < w; x += 120) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = 10; y < h; y += 116) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();

    ctx.lineWidth = 3;
    ctx.strokeStyle = "#4e8583";
    ctx.strokeRect(17, 14, 294, 240);
    ctx.strokeStyle = "#56878c";
    ctx.strokeRect(594, 14, 350, 240);
    ctx.strokeStyle = "#f2edcc";
    ctx.lineWidth = 5;
    for (const y of [297, 421]) {
      ctx.beginPath(); ctx.moveTo(28, y); ctx.lineTo(930, y); ctx.stroke();
    }
    // Directional arrows identify the open transport lane even in the static view.
    ctx.fillStyle = "#f4f3dc";
    for (const x of [100, 430, 710]) {
      ctx.beginPath();
      ctx.moveTo(x, 347); ctx.lineTo(x + 16, 359); ctx.lineTo(x, 371);
      ctx.lineTo(x + 6, 359); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = "#34666c";
    ctx.font = "bold 24px Arial, sans-serif";
    ctx.fillText("GMP  /  TRANSFER LANE", 40, 493);
  });
}

function stationSign(title) {
  return artwork(512, 88, (ctx, w, h) => {
    ctx.fillStyle = "#173c44"; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#47d3bf"; ctx.fillRect(0, 0, 12, h);
    ctx.fillStyle = "#ffffff"; ctx.font = "bold 50px Arial, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText(title, 30, h / 2 + 2, w - 54);
  });
}

function drumLabel() {
  return artwork(256, 150, (ctx, w, h) => {
    ctx.fillStyle = "#f4f6ec"; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#125853"; ctx.fillRect(0, 0, w, 14);
    ctx.fillStyle = "#152e35"; ctx.font = "bold 34px Arial, sans-serif";
    ctx.fillText("LOT-A1234", 17, 54);
    // Code 39. Each symbol alternates bars and spaces, starting with a bar.
    const codes = { "*": 0x094, L: 0x043, O: 0x112, T: 0x016, "-": 0x085,
      A: 0x109, 1: 0x121, 2: 0x061, 3: 0x160, 4: 0x031 };
    let x = 19;
    for (const symbol of "*LOT-A1234*") {
      for (let bit = 8; bit >= 0; bit--) {
        const width = codes[symbol] & (1 << bit) ? 3 : 1;
        if (bit % 2 === 0) ctx.fillRect(x, 68, width, 63);
        x += width;
      }
      x++;
    }
  });
}

// A shared, chamfered shell gives the vehicle a bumper profile in plan view.
function chassisGeometry() {
  const outline = [[-.41, -.5], [.41, -.5], [.5, -.36], [.5, .36],
    [.41, .5], [-.41, .5], [-.5, .36], [-.5, -.36]];
  const points = [];
  const put = ([x, z], y) => points.push(x, y, z);
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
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

export function buildCleanroom(scene) {
  const cube = new BoxGeometry(1, 1, 1);
  const round = new CylinderGeometry(0.5, 0.5, 1, 24);
  const plane = new PlaneGeometry(1, 1);
  const shell = chassisGeometry();
  const white = finish(0xe4eeeb);
  const panel = finish(0xabbfbe);
  const steel = finish(0x829ba0, .34, .36);
  const dark = finish(0x263e46, .52, .12);
  const teal = finish(0x087d7c, .36, .16);
  const glass = finish(0x477784, .19, .16);
  const rubber = finish(0x263038, .82);
  const warm = finish(0xe7b74b);
  const lens = new MeshBasicMaterial({ color: 0x77efd9 });
  const strip = new MeshBasicMaterial({ color: 0xf5fffb });
  const printed = (map) => new MeshBasicMaterial({ map });
  const drumPrint = printed(drumLabel());
  const floor = finish(0xffffff, .27, .06);
  floor.map = floorArtwork();

  const room = new Group();
  room.name = "Cleanroom";
  scene.add(room);
  // Combine the many repeated shelf, cabinet and drum parts into one draw
  // call per geometry/material pair. The AMR stays independent for animation.
  const pieces = new Map();
  const pose = new Object3D();
  function part(geometry, material, x, y, z, w, h, d, rx = 0, ry = 0) {
    let materials = pieces.get(geometry);
    if (!materials) pieces.set(geometry, materials = new Map());
    let transforms = materials.get(material);
    if (!transforms) materials.set(material, transforms = []);
    pose.position.set(x, y, z);
    pose.rotation.set(rx, ry, 0);
    pose.scale.set(w, h, d);
    pose.updateMatrix();
    transforms.push(pose.matrix.clone());
  }
  const box = (mat, x, y, z, w, h, d) => part(cube, mat, x, y, z, w, h, d);
  const cylinder = (mat, x, y, z, diameter, h) =>
    part(round, mat, x, y, z, diameter, h, diameter);
  const decal = (mat, x, y, z, w, h) => part(plane, mat, x, y, z, w, h, 1);
  function sign(title, x, y, z, width) {
    decal(printed(stationSign(title)), x, y, z, width, width * 88 / 512);
  }

  box(dark, 0, -.15, 0, 9.68, .24, 5.88);
  box(steel, 0, -.045, 0, 9.6, .09, 5.8);
  part(plane, floor, 0, .002, 0, 9.6, 5.8, 1, -Math.PI / 2);
  box(white, 0, 1.35, -2.9, 9.65, 2.7, .13);
  box(white, -4.8, .91, -.75, .13, 1.82, 4.32);
  box(panel, 0, .12, -2.81, 9.6, .24, .08);
  box(panel, -4.71, .12, -.75, .08, .24, 4.32);
  for (let x = -4.12; x < 4.8; x += 1.2) box(panel, x, 1.44, -2.828, .014, 2.4, .016);
  box(steel, 0, 2.68, -2.83, 9.68, .085, .28);
  for (const x of [-3.15, 0, 3.15]) {
    box(panel, x, 2.61, -2.67, 1.94, .09, .26);
    box(strip, x, 2.6, -2.526, 1.78, .052, .02);
  }

  // Material rack with stainless uprights and two inventory shelves.
  for (const x of [-4.3, -1.76]) {
    for (const z of [-2.38, -1.45]) {
      box(steel, x, 1.05, z, .085, 2.1, .085);
      box(dark, x, .06, z, .15, .12, .15);
    }
  }
  for (const y of [.28, 1.12, 2.04]) {
    box(steel, -3.03, y, -1.91, 2.66, .095, 1.06);
    box(dark, -3.03, y, -1.367, 2.65, .107, .045);
  }
  sign("RACK A", -3.03, 2.055, -1.332, 1.32);
  function addDrum(x, bottom, z) {
    cylinder(white, x, bottom + .31, z, .55, .58);
    for (const y of [.035, .55]) cylinder(steel, x, bottom + y, z, .57, .04);
    cylinder(teal, x, bottom + .611, z, .58, .066);
    cylinder(panel, x, bottom + .649, z, .35, .017);
    decal(drumPrint, x, bottom + .31, z + .28, .35, .215);
  }
  for (const x of [-3.86, -3.04, -2.22]) addDrum(x, .335, -1.82);
  for (const x of [-3.86, -2.22]) addDrum(x, 1.17, -1.82);

  // Closed airlock door with a vision panel and occupancy lamp.
  box(steel, -.05, 1.055, -2.76, 1.44, 2.11, .18);
  box(panel, -.05, 1.035, -2.647, 1.28, 2.07, .062);
  box(dark, -.05, 1.53, -2.605, .72, .63, .05);
  box(glass, -.05, 1.53, -2.571, .625, .532, .03);
  box(steel, .41, .96, -2.56, .08, .31, .10);
  box(dark, .89, 1.22, -2.78, .19, .34, .08);
  box(lens, .89, 1.29, -2.732, .115, .075, .023);
  sign("AIRLOCK", -.05, 2.32, -2.81, 1.28);

  // A recessed pass-through sits over the weigh bench, flanked by its frame.
  box(white, 2.91, .51, -1.98, 3.0, .98, 1.11);
  box(dark, 2.91, .07, -1.99, 2.92, .14, 1.08);
  for (const x of [1.95, 2.91, 3.87]) {
    box(panel, x, .54, -1.412, .91, .75, .044);
    box(steel, x, .79, -1.373, .26, .036, .05);
  }
  box(steel, 2.91, 1.035, -1.95, 3.15, .12, 1.26);
  box(panel, 2.92, 1.69, -2.65, 2.75, 1.34, .30);
  box(dark, 2.92, 1.71, -2.48, 2.47, .94, .06);
  box(glass, 2.92, 1.71, -2.432, 2.29, .78, .043);
  box(steel, 2.92, 1.71, -2.397, .046, .80, .04);
  for (const x of [1.46, 4.36]) box(white, x, 1.67, -2.02, .11, 1.22, .98);
  box(white, 2.91, 2.30, -2.02, 3.15, .24, 1.10);
  box(strip, 2.91, 2.163, -1.62, 2.70, .025, .10);
  sign("WEIGH BOOTH", 2.91, 2.305, -1.456, 1.77);
  cylinder(dark, 2.71, 1.118, -1.81, .77, .047);
  cylinder(steel, 2.71, 1.154, -1.81, .70, .032);
  box(dark, 3.55, 1.27, -1.81, .43, .29, .16);
  box(lens, 3.55, 1.29, -1.71, .32, .12, .01);

  for (const [geometry, materials] of pieces) {
    for (const [material, transforms] of materials) {
      const mesh = new InstancedMesh(geometry, material, transforms.length);
      transforms.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
      mesh.castShadow = geometry !== plane;
      mesh.receiveShadow = !material.isMeshBasicMaterial;
      room.add(mesh);
    }
  }

  const robot = new Group();
  robot.name = "AMR-01";
  robot.position.set(-2, 0, .62);
  room.add(robot);
  function robotPart(geometry, mat, x, y, z, w, h, d) {
    const mesh = new Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.castShadow = geometry !== plane;
    mesh.receiveShadow = geometry !== plane;
    robot.add(mesh);
    return mesh;
  }
  for (const x of [-.48, .46]) {
    for (const z of [-.42, .42]) {
      robotPart(round, rubber, x, .18, z, .34, .13, .34).rotation.x = Math.PI / 2;
    }
  }
  robotPart(shell, rubber, 0, .245, 0, 1.65, .20, .99);
  robotPart(shell, teal, 0, .393, 0, 1.60, .14, .96);
  robotPart(shell, white, -.015, .538, 0, 1.59, .16, .94);
  robotPart(shell, panel, -.02, .635, 0, 1.47, .05, .86);
  robotPart(round, steel, -.23, .707, 0, .54, .11, .54);
  robotPart(round, dark, -.23, .770, 0, .41, .025, .41);
  robotPart(round, warm, .27, .677, -.29, .10, .041, .10);
  robotPart(round, dark, .50, .736, 0, .23, .15, .23);
  robotPart(round, lens, .50, .778, 0, .238, .029, .238);
  robotPart(cube, lens, .805, .40, 0, .018, .042, .47);
  robotPart(plane, printed(stationSign("AMR-01")), -.25, .517, .477, .61, .105, 1);
  return { robot };
}
