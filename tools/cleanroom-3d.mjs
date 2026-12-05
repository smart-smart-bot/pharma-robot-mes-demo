import {
  Color, DirectionalLight, HemisphereLight, Mesh, MeshStandardMaterial,
  OrthographicCamera, PCFShadowMap, PlaneGeometry, Scene, WebGLRenderer,
} from "../vendor-src/three/build/three.module.js";
import { buildCleanroom } from "./cleanroom-model.js";

export function createRoom(canvas, context, light) {
  const renderer = new WebGLRenderer({canvas, context});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, light ? 1 : 2));
  renderer.shadowMap.enabled = !light;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  scene.background = new Color(0xcbd8d5);
  const camera = new OrthographicCamera(-6, 6, 4, -4, .1, 50);
  camera.position.set(7.4, 6.50, 11.2);
  camera.lookAt(0, 1.16, 0);

  scene.add(new HemisphereLight(0xf7ffff, 0xc4cbd1, 2.0));
  const key = new DirectionalLight(0xfff4df, 2.15);
  key.position.set(-2.8, 9, 4.5);
  key.castShadow = !light;
  if (!light) {
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, {left: -6.2, right: 6.2, top: 5.2, bottom: -5.2, near: .4, far: 24});
    key.shadow.radius = 2.5;
    key.shadow.normalBias = .014;
    key.shadow.bias = -.00025;
  }
  scene.add(key);
  if (!light) {
    const fill = new DirectionalLight(0xe4f3ff, 1.05);
    fill.position.set(6, 3.5, 6);
    scene.add(fill);
  }
  const ground = new Mesh(new PlaneGeometry(80, 80), new MeshStandardMaterial({color: 0xa9bcbc, roughness: .92}));
  ground.position.y = -.278;
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const {robot} = buildCleanroom(scene);
  let oldWidth, oldHeight, oldStop, oldSlot;

  function draw(width, height, stop = "rack", slot = 1) {
    const resized = width !== oldWidth || height !== oldHeight;
    if (!resized && stop === oldStop && slot === oldSlot) return;
    if (resized) {
      // Preserve the whole cutaway and its wall signage on short or narrow panels.
      const aspect = width / height;
      const halfHeight = Math.max(3.55, 6.1 / aspect);
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    }
    if (stop === "airlock") {
      robot.position.set(2.85, 0, -.47);
      robot.rotation.y = Math.PI / 2;
    } else {
      const rackX = slot > 1 ? -3.25 : -2;
      robot.position.set(stop === "corridor" ? .4 : rackX, 0, .62);
      robot.rotation.y = 0;
    }
    renderer.render(scene, camera);
    oldWidth = width;
    oldHeight = height;
    oldStop = stop;
    oldSlot = slot;
  }

  function dispose() {
    const resources = new Set();
    scene.traverse(object => {
      if (object.isInstancedMesh) object.dispose();
      if (!object.isMesh) return;
      resources.add(object.geometry);
      resources.add(object.material);
      if (object.material.map) resources.add(object.material.map);
    });
    for (const resource of resources) resource.dispose();
    key.shadow.dispose();
    renderer.dispose();
  }

  function robotPose() {
    return {x: robot.position.x, z: robot.position.z, yaw: robot.rotation.y};
  }
  return {draw, dispose, robotPose};
}
