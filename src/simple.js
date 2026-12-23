import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { loadDancerModel, MOBILE_MODEL } from './ar/dancerLoader.js';
import { WorldCameraTracker, computeRealCameraFov } from './ar/worldCameraTracker.js';

const EYE_HEIGHT = 1.48;
const DEFAULT_DIST = 2.65;
const DANCE_SWITCH_SECONDS = 15;

const camEl = document.getElementById('cam');
const glHost = document.getElementById('gl');
const spinnerEl = document.getElementById('spinner');
const hintEl = document.getElementById('hint');

const lowPower =
  (typeof navigator !== 'undefined' && navigator.deviceMemory <= 4) ||
  (typeof navigator !== 'undefined' && navigator.hardwareConcurrency <= 4);

const scene = new THREE.Scene();
const w0 = glHost.clientWidth || window.innerWidth;
const h0 = glHost.clientHeight || window.innerHeight;
const camera = new THREE.PerspectiveCamera(computeRealCameraFov(w0, h0), w0 / h0, 0.05, 60);
camera.position.set(0, EYE_HEIGHT, 0);

const renderer = new THREE.WebGLRenderer({
  alpha: true,
  antialias: !lowPower,
  powerPreference: 'default',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.1 : 1.75));
renderer.setSize(w0, h0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
glHost.appendChild(renderer.domElement);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

scene.add(new THREE.HemisphereLight(0xfff6fa, 0x2e254c, 1.2));

const anchor = new THREE.Group();
anchor.position.set(0, 0, -DEFAULT_DIST);
scene.add(anchor);

const keyLight = new THREE.DirectionalLight(0xfff5ea, 1.9);
keyLight.position.set(2.0, 4.4, 2.6);
keyLight.target = anchor;
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 12;
const d = 2.2;
keyLight.shadow.camera.left = -d;
keyLight.shadow.camera.right = d;
keyLight.shadow.camera.top = d;
keyLight.shadow.camera.bottom = -d;
keyLight.shadow.bias = -0.0005;
anchor.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xfde8ff, 0.52);
fillLight.position.set(-1.8, 1.8, 2.2);
anchor.add(fillLight);

const shadowPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(5, 5),
  new THREE.ShadowMaterial({ opacity: 0.36 })
);
shadowPlane.rotation.x = -Math.PI / 2;
shadowPlane.receiveShadow = true;
anchor.add(shadowPlane);

const tracker = new WorldCameraTracker();
let stream = null;
let cameraActive = false;
let cameraStarting = false;
let imuRequested = false;
let placedWithImu = false;

let dancer = null;
let danceTimer = 0;
let danceIdx = 0;

let baseYaw = 0;
let userYaw = 0;
let currentYaw = 0;
let currentScale = 1;
let targetScale = 1;
const targetPos = new THREE.Vector3(0, 0, -DEFAULT_DIST);

function placeInFront() {
  camera.updateMatrixWorld();
  const hit = tracker.raycastFloorPlane(camera, 0, -0.18, 0);
  targetPos.set(hit.point.x, 0, hit.point.z);
  anchor.position.copy(targetPos);
  baseYaw = Math.atan2(camera.position.x - hit.point.x, camera.position.z - hit.point.z);
  userYaw = 0;
  currentYaw = baseYaw;
}

async function startCamera() {
  if (cameraActive || cameraStarting) return cameraActive;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return false;
  }

  cameraStarting = true;
  const attempts = [
    {
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    },
    { audio: false, video: { facingMode: 'environment' } },
    { audio: false, video: true },
  ];

  let nextStream = null;
  for (const constraints of attempts) {
    try {
      nextStream = await navigator.mediaDevices.getUserMedia(constraints);
      break;
    } catch (err) {
      if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
        break;
      }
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
    // Retry on first screen tap if autoplay was deferred
    hintEl.classList.add('show');
  }

  cameraActive = true;
  camEl.classList.add('live');
  hintEl.classList.remove('show');
  tracker.start();
  return true;
}

function stopCamera() {
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  camEl.srcObject = null;
  camEl.classList.remove('live');
  cameraActive = false;
}

// Natural invisible gestures (no buttons): tap unlocks camera/IMU if needed, drag spins, pinch scales, double-tap recenters
function bindGestures() {
  const el = renderer.domElement;
  const pointers = new Map();
  let lastSingle = null;
  let lastPinch = null;
  let lastTapTime = 0;

  const unlockFromGesture = async () => {
    if (!imuRequested) {
      imuRequested = true;
      const granted = await tracker.requestImuPermission();
      if (granted) {
        tracker.start();
        placedWithImu = false;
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
      if (now - lastTapTime < 280) {
        targetScale = 1;
        placeInFront();
      }
      lastTapTime = now;
      lastSingle = { x: e.clientX, y: e.clientY };
    } else if (pointers.size === 2) {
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
      userYaw += dx * 0.011;
    } else if (pointers.size >= 2) {
      const [a, b] = Array.from(pointers.values());
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      if (lastPinch && dist > 10) {
        targetScale = THREE.MathUtils.clamp(targetScale * (dist / lastPinch), 0.4, 2.0);
      }
      lastPinch = dist;
    }
  });

  const release = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) lastPinch = null;
    if (pointers.size === 1) {
      const only = Array.from(pointers.values())[0];
      lastSingle = { x: only.x, y: only.y };
    } else {
      lastSingle = null;
    }
  };

  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
}

window.addEventListener('resize', () => {
  const w = glHost.clientWidth || window.innerWidth;
  const h = glHost.clientHeight || window.innerHeight;
  camera.fov = computeRealCameraFov(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopCamera();
    tracker.stop();
  } else {
    startCamera();
  }
});

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (cameraActive && tracker.imuReceived) {
    camera.position.set(0, EYE_HEIGHT, 0);
    tracker.applyToCamera(camera, dt);
    if (!placedWithImu) {
      placedWithImu = true;
      placeInFront();
    }
  } else {
    camera.position.set(0, 1.15, 0.15);
    camera.lookAt(0, 0.88, -DEFAULT_DIST);
  }

  if (dancer?.mixer) {
    dancer.mixer.update(dt);
    if (dancer.clips.length > 1) {
      danceTimer += dt;
      if (danceTimer >= DANCE_SWITCH_SECONDS) {
        danceTimer = 0;
        danceIdx = (danceIdx + 1) % dancer.clips.length;
        dancer.switchDance(danceIdx, 0.55);
      }
    }
  }

  const lerp = Math.min(1, dt * 10);
  anchor.position.lerp(targetPos, lerp);
  currentScale = THREE.MathUtils.lerp(currentScale, targetScale, lerp);
  currentYaw = THREE.MathUtils.lerp(currentYaw, baseYaw + userYaw, lerp);
  anchor.scale.setScalar(currentScale);
  anchor.rotation.y = currentYaw;

  renderer.render(scene, camera);
}

async function init() {
  bindGestures();
  animate();

  // Trigger camera permission IMMEDIATELY on page open, in parallel with dancer GLB download!
  const camPromise = startCamera();
  const modelPromise = loadDancerModel(MOBILE_MODEL, { targetHeight: 1.66 });

  try {
    dancer = await modelPromise;
    anchor.add(dancer.root);
    spinnerEl.classList.add('hide');
  } catch (err) {
    console.error('[Simple AR] Model load failed:', err);
  }

  await camPromise;
}

init();
