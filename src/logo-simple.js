import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { WorldCameraTracker, computeRealCameraFov } from './ar/worldCameraTracker.js';
import { VisualPlaneScanner } from './ar/planeScanner.js';

const LOGO_GLB = './models/jierun-logo.glb';
const EYE_HEIGHT = 1.42;

const camEl = document.getElementById('cam');
const flowCanvas = document.getElementById('flow-canvas');
const glHost = document.getElementById('gl');
const spinnerEl = document.getElementById('spinner');
const hintEl = document.getElementById('hint');
const radarEl = document.getElementById('radar');
const radarText = document.getElementById('radar-text');
const btnBack = document.getElementById('btn-back');

const scene = new THREE.Scene();
const w0 = glHost.clientWidth || window.innerWidth;
const h0 = glHost.clientHeight || window.innerHeight;
const camera = new THREE.PerspectiveCamera(computeRealCameraFov(w0, h0), w0 / h0, 0.04, 50);
camera.position.set(0, EYE_HEIGHT, 0);

const renderer = new THREE.WebGLRenderer({
  alpha: true,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(w0, h0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.22;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
glHost.appendChild(renderer.domElement);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

scene.add(new THREE.HemisphereLight(0xfff5ec, 0x1a1d26, 1.05));

// Stationary World-Space Anchor placed automatically on the front plane on camera open!
const anchor = new THREE.Group();
anchor.position.set(0, 0, -2.1);
scene.add(anchor);

const keyLight = new THREE.DirectionalLight(0xfff5e4, 2.35);
keyLight.position.set(2.4, 3.8, 2.8);
keyLight.target = anchor;
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
anchor.add(keyLight);

const rimWarm = new THREE.DirectionalLight(0xffdfb8, 1.35);
rimWarm.position.set(-2.6, 1.6, -1.8);
anchor.add(rimWarm);

const rimRed = new THREE.DirectionalLight(0xef4444, 0.65);
rimRed.position.set(2.0, -1.0, -2.0);
anchor.add(rimRed);

// Soft grounded contact shadow + subtle crimson floor anchor ring on y = 0
const shCanvas = document.createElement('canvas');
shCanvas.width = 128;
shCanvas.height = 128;
const shCtx = shCanvas.getContext('2d');
const grad = shCtx.createRadialGradient(64, 64, 8, 64, 64, 58);
grad.addColorStop(0, 'rgba(0, 0, 0, 0.46)');
grad.addColorStop(0.58, 'rgba(0, 0, 0, 0.16)');
grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
shCtx.fillStyle = grad;
shCtx.fillRect(0, 0, 128, 128);
const shadowDisc = new THREE.Mesh(
  new THREE.PlaneGeometry(1.15, 0.95),
  new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shCanvas), transparent: true, depthWrite: false })
);
shadowDisc.rotation.x = -Math.PI / 2;
shadowDisc.position.y = 0.004;
anchor.add(shadowDisc);

const baseRing = new THREE.Mesh(
  new THREE.RingGeometry(0.42, 0.45, 64).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({
    color: 0xdc2626,
    transparent: true,
    opacity: 0.48,
    side: THREE.DoubleSide,
    depthWrite: false,
  })
);
baseRing.position.y = 0.006;
anchor.add(baseRing);

const tracker = new WorldCameraTracker();
const flowTracker = new VisualPlaneScanner({ overlayCanvas: flowCanvas });
flowTracker.resize(w0, h0);

let stream = null;
let cameraActive = false;
let cameraStarting = false;
let imuRequested = false;
let anchoredToImu = false;
let mixer = null;

const anchorPos = new THREE.Vector3(0, 0, -2.1);
const targetAnchorPos = new THREE.Vector3(0, 0, -2.1);
let baseFacingYaw = 0;
let userYawOffset = 0;
let currentYaw = 0;
let currentScale = 0.85;
let targetScale = 0.85;
let lastRadarMs = 0;

function anchorOnFrontPlane() {
  camera.updateMatrixWorld();
  const hit = tracker.raycastFloorPlane(camera, 0, -0.18, 0);
  targetAnchorPos.set(hit.point.x, 0, hit.point.z);
  anchorPos.copy(targetAnchorPos);
  baseFacingYaw = Math.atan2(
    camera.position.x - hit.point.x,
    camera.position.z - hit.point.z
  );
  userYawOffset = 0;
  currentYaw = baseFacingYaw;
  const dist = Math.hypot(hit.point.x - camera.position.x, hit.point.z - camera.position.z);
  targetScale = THREE.MathUtils.clamp(dist * 0.42, 0.48, 1.12);
  currentScale = targetScale;
  radarEl.classList.add('hidden');
}

async function startCamera() {
  if (cameraActive || cameraStarting) return cameraActive;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;

  cameraStarting = true;
  const attempts = [
    { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
    { audio: false, video: { facingMode: 'environment' } },
    { audio: false, video: true },
  ];

  let nextStream = null;
  for (const c of attempts) {
    try {
      nextStream = await navigator.mediaDevices.getUserMedia(c);
      break;
    } catch (err) {
      if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) break;
    }
  }

  cameraStarting = false;
  if (!nextStream) {
    hintEl.classList.add('show');
    return false;
  }

  stream = nextStream;
  camEl.srcObject = stream;
  try {
    await camEl.play();
  } catch {
    hintEl.classList.add('show');
  }

  cameraActive = true;
  camEl.classList.add('live');
  hintEl.classList.remove('show');

  // Immediately start unified world-space camera tracking AND optical-flow tracking in locked mode!
  camera.position.set(0, EYE_HEIGHT, 0);
  tracker.start();
  flowTracker.state = 'locked';
  flowTracker.lockFlash = 0;
  anchorOnFrontPlane();
  return true;
}

function stopCamera() {
  flowTracker.stop();
  tracker.stop();
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  camEl.srcObject = null;
  camEl.classList.remove('live');
  cameraActive = false;
}

function bindGestures() {
  const el = renderer.domElement;
  const pointers = new Map();
  let downPos = null;
  let dragged = false;
  let lastSingle = null;
  let lastPinch = null;
  let lastTap = 0;

  const screenToNdc = (clientX, clientY) => {
    const rect = el.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * 2 - 1,
      y: -((clientY - rect.top) / rect.height) * 2 + 1,
    };
  };

  const unlockFromGesture = async () => {
    if (!imuRequested) {
      imuRequested = true;
      const ok = await tracker.requestImuPermission();
      if (ok) {
        tracker.start();
        anchoredToImu = false;
      }
    }
    if (!cameraActive) {
      await startCamera();
    } else if (camEl.paused) {
      camEl.play().catch(() => {});
      hintEl.classList.remove('show');
    }
  };

  el.addEventListener('pointerdown', (e) => {
    unlockFromGesture();
    el.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      const now = performance.now();
      if (now - lastTap < 280) {
        anchorOnFrontPlane();
      }
      lastTap = now;
      downPos = { x: e.clientX, y: e.clientY };
      lastSingle = { x: e.clientX, y: e.clientY };
      dragged = false;
    } else if (pointers.size === 2) {
      dragged = true;
      const [a, b] = Array.from(pointers.values());
      lastPinch = Math.hypot(b.x - a.x, b.y - a.y);
    }
  });

  el.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1 && lastSingle) {
      const dx = e.clientX - lastSingle.x;
      lastSingle = { x: e.clientX, y: e.clientY };
      if (downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 8) {
        dragged = true;
      }
      if (dragged) {
        userYawOffset += dx * 0.012;
      }
    } else if (pointers.size >= 2) {
      const [a, b] = Array.from(pointers.values());
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      if (lastPinch && dist > 10) {
        targetScale = THREE.MathUtils.clamp(targetScale * (dist / lastPinch), 0.35, 2.2);
      }
      lastPinch = dist;
    }
  });

  const release = (e) => {
    // Quick clean tap on the floor relocates the stationary logo right where you tapped
    if (cameraActive && pointers.size === 1 && !dragged && downPos) {
      const ndc = screenToNdc(e.clientX, e.clientY);
      const hit = tracker.raycastFloorPlane(camera, ndc.x, ndc.y, 0);
      if (hit.hitFloor) {
        targetAnchorPos.set(hit.point.x, 0, hit.point.z);
        baseFacingYaw = Math.atan2(camera.position.x - hit.point.x, camera.position.z - hit.point.z);
      }
    }
    pointers.delete(e.pointerId);
    if (pointers.size < 2) lastPinch = null;
    if (pointers.size === 1) {
      lastSingle = Array.from(pointers.values())[0];
    } else {
      lastSingle = null;
      downPos = null;
    }
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);

  btnBack.addEventListener('click', (e) => {
    e.stopPropagation();
    anchorOnFrontPlane();
  });
}

window.addEventListener('resize', () => {
  const w = glHost.clientWidth || window.innerWidth;
  const h = glHost.clientHeight || window.innerHeight;
  camera.fov = computeRealCameraFov(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  flowTracker.resize(w, h);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopCamera();
  else startCamera();
});

const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (cameraActive) {
    camera.position.set(0, EYE_HEIGHT, 0);
    tracker.applyToCamera(camera, dt);
    camera.updateMatrixWorld();

    // Once hardware 9-axis IMU delivers its first real heading, snap anchor cleanly right onto front plane once!
    if (tracker.imuReceived && !anchoredToImu) {
      anchoredToImu = true;
      anchorOnFrontPlane();
    }

    // Fallback optical-flow camera rotation when hardware IMU isn't active (keeps logo stationary on real scene!)
    if (!tracker.imuReceived) {
      const flow = flowTracker.update(camEl, { mirrored: false, allowAuto: false });
      if (flow.flowDelta.dx || flow.flowDelta.dy) {
        tracker.feedVisualFlow(flow.flowDelta.dx, flow.flowDelta.dy, camera.fov, camera.aspect);
      }
    }
  } else {
    camera.position.set(0, 0.85, 0.25);
    camera.lookAt(0, 0.56, -2.1);
    camera.updateMatrixWorld();
  }

  if (mixer) mixer.update(dt);

  const lerp = Math.min(1, dt * 10);
  anchorPos.lerp(targetAnchorPos, lerp);
  currentScale = THREE.MathUtils.lerp(currentScale, targetScale, lerp);
  currentYaw = THREE.MathUtils.lerp(currentYaw, baseFacingYaw + userYawOffset, lerp);

  anchor.position.copy(anchorPos);
  anchor.scale.setScalar(currentScale);
  anchor.rotation.y = currentYaw;

  // Offscreen directional indicator ONLY when user looks away from stationary anchored logo
  const now = performance.now();
  if (cameraActive && now - lastRadarMs > 90) {
    lastRadarMs = now;
    const centerWorld = new THREE.Vector3(anchorPos.x, 0.56 * currentScale, anchorPos.z);
    const guide = tracker.getOffscreenGuide(centerWorld, camera);
    if (guide.visible) {
      radarEl.classList.add('hidden');
    } else {
      radarEl.classList.remove('hidden', 'dir-left', 'dir-right', 'dir-up', 'dir-down');
      radarEl.classList.add(`dir-${guide.direction}`);
      radarText.textContent = guide.label.replace('舞者', '徽标');
    }
  }

  renderer.render(scene, camera);
}

async function init() {
  bindGestures();
  animate();

  // Trigger camera permission IMMEDIATELY in parallel with fast 798 KB 3D logo load!
  const camPromise = startCamera();
  try {
    const gltf = await new GLTFLoader().loadAsync(LOGO_GLB);
    anchor.add(gltf.scene);
    if (gltf.animations.length > 0) {
      mixer = new THREE.AnimationMixer(gltf.scene);
      mixer.clipAction(gltf.animations[0]).reset().setLoop(THREE.LoopRepeat, Infinity).play();
    }
    spinnerEl.classList.add('hide');
  } catch (err) {
    console.error('[Simple Logo AR] Load failed:', err);
  }
  await camPromise;
}

init();
