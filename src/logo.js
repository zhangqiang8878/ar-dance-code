import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { WorldCameraTracker, computeRealCameraFov } from './ar/worldCameraTracker.js';

const LOGO_GLB = './models/jierun-logo.glb';
const EYE_HEIGHT = 1.42;
const DEFAULT_DIST = 1.85;

const camEl = document.getElementById('cam');
const glHost = document.getElementById('gl');
const spinnerEl = document.getElementById('spinner');
const tipEl = document.getElementById('tip');
const btnSpin = document.getElementById('btn-spin');
const btnArSpace = document.getElementById('btn-ar-space');
const btnPhoto = document.getElementById('btn-photo');
const btnReset = document.getElementById('btn-reset');
const quickLookLink = document.getElementById('quicklook-link');
const photoModal = document.getElementById('photo-modal');
const photoImg = document.getElementById('photo-img');
const btnDownload = document.getElementById('btn-download');
const btnClosePhoto = document.getElementById('btn-close-photo');

const isIos = /iPad|iPhone|iPod/i.test(navigator.userAgent || '');

const scene = new THREE.Scene();
const w0 = glHost.clientWidth || window.innerWidth;
const h0 = glHost.clientHeight || window.innerHeight;
const camera = new THREE.PerspectiveCamera(computeRealCameraFov(w0, h0), w0 / h0, 0.05, 50);
camera.position.set(0, EYE_HEIGHT, 0);

const renderer = new THREE.WebGLRenderer({
  alpha: true,
  antialias: true,
  preserveDrawingBuffer: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(w0, h0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
glHost.appendChild(renderer.domElement);

// Studio metallic reflection environment so titanium bevels & crimson R sparkle realistically
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

scene.add(new THREE.HemisphereLight(0xfff5ec, 0x1a1d26, 1.0));

const anchor = new THREE.Group();
anchor.position.set(0, 0.85, -DEFAULT_DIST);
scene.add(anchor);

const keyLight = new THREE.DirectionalLight(0xfff5e4, 2.35);
keyLight.position.set(2.4, 3.6, 2.8);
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

// Soft subtle floating shadow beneath emblem
const shCanvas = document.createElement('canvas');
shCanvas.width = 128;
shCanvas.height = 128;
const shCtx = shCanvas.getContext('2d');
const grad = shCtx.createRadialGradient(64, 64, 8, 64, 64, 58);
grad.addColorStop(0, 'rgba(0, 0, 0, 0.42)');
grad.addColorStop(0.6, 'rgba(0, 0, 0, 0.14)');
grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
shCtx.fillStyle = grad;
shCtx.fillRect(0, 0, 128, 128);
const shadowDisc = new THREE.Mesh(
  new THREE.PlaneGeometry(1.2, 0.8),
  new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shCanvas), transparent: true, depthWrite: false })
);
shadowDisc.rotation.x = -Math.PI / 2;
shadowDisc.position.y = 0.02;
anchor.add(shadowDisc);

const tracker = new WorldCameraTracker();
let stream = null;
let cameraActive = false;
let cameraStarting = false;
let imuRequested = false;
let placedWithImu = false;

let logoGroup = null;
let mixer = null;
let spinning = true;
let webXrSupported = false;

let baseYaw = 0;
let userYaw = 0;
let userPitch = 0;
let currentYaw = 0;
let currentPitch = 0;
let currentScale = 1.0;
let targetScale = 1.0;
const targetPos = new THREE.Vector3(0, 0.85, -DEFAULT_DIST);

function placeInFront() {
  camera.updateMatrixWorld();
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  fwd.y = THREE.MathUtils.clamp(fwd.y, -0.35, 0.25);
  fwd.normalize();
  targetPos.copy(camera.position).addScaledVector(fwd, DEFAULT_DIST);
  targetPos.y -= 0.56 * targetScale;
  anchor.position.copy(targetPos);
  baseYaw = Math.atan2(camera.position.x - targetPos.x, camera.position.z - targetPos.z);
  userYaw = 0;
  userPitch = 0;
  currentYaw = baseYaw;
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
    tipEl.textContent = '轻点画面开启实景相机 · 单指旋转 · 双指缩放';
    return false;
  }

  stream = nextStream;
  camEl.srcObject = stream;
  try {
    await camEl.play();
  } catch {}
  cameraActive = true;
  camEl.classList.add('live');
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

// Launch True 6DoF WebXR on ARCore Android OR Native Apple ARKit Quick Look (.usdz) on iOS!
async function launchNativeSpaceAr() {
  if (isIos) {
    quickLookLink.click();
    return;
  }
  if (webXrSupported && navigator.xr) {
    try {
      stopCamera();
      const session = await navigator.xr.requestSession('immersive-ar', {
        requiredFeatures: ['hit-test'],
      });
      renderer.xr.enabled = true;
      renderer.xr.setReferenceSpaceType('local');
      await renderer.xr.setSession(session);

      let hitSource = null;
      let placed = false;
      const viewerSpace = await session.requestReferenceSpace('viewer');
      hitSource = await session.requestHitTestSource({ space: viewerSpace });

      session.addEventListener('select', () => {
        placed = true;
      });
      session.addEventListener('end', () => {
        renderer.xr.enabled = false;
        renderer.setAnimationLoop(null);
        startCamera();
        requestAnimationFrame(animate);
      });

      const xrClock = new THREE.Clock();
      renderer.setAnimationLoop((_t, frame) => {
        const dt = Math.min(xrClock.getDelta(), 0.05);
        if (frame && hitSource && !placed) {
          const refSpace = renderer.xr.getReferenceSpace();
          const hits = frame.getHitTestResults(hitSource);
          if (hits.length > 0 && refSpace) {
            const pose = hits[0].getPose(refSpace);
            if (pose) {
              const p = pose.transform.position;
              anchor.position.set(p.x, p.y, p.z);
              anchor.scale.setScalar(0.55);
              placed = true;
            }
          }
        }
        if (mixer && spinning) mixer.update(dt);
        renderer.render(scene, camera);
      });
    } catch {
      startCamera();
    }
  }
}

function capturePhoto() {
  renderer.render(scene, camera);
  const glCanvas = renderer.domElement;
  const out = document.createElement('canvas');
  out.width = glCanvas.width;
  out.height = glCanvas.height;
  const ctx = out.getContext('2d');

  if (cameraActive && camEl.videoWidth > 0) {
    const vw = camEl.videoWidth;
    const vh = camEl.videoHeight;
    const vr = vw / vh;
    const cr = out.width / out.height;
    let sx = 0, sy = 0, sw = vw, sh = vh;
    if (vr > cr) { sw = vh * cr; sx = (vw - sw) / 2; }
    else { sh = vw / cr; sy = (vh - sh) / 2; }
    ctx.drawImage(camEl, sx, sy, sw, sh, 0, 0, out.width, out.height);
  } else {
    ctx.fillStyle = '#14161e';
    ctx.fillRect(0, 0, out.width, out.height);
  }

  ctx.drawImage(glCanvas, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

function bindEvents() {
  const el = renderer.domElement;
  const pointers = new Map();
  let lastSingle = null;
  let lastPinch = null;
  let lastTap = 0;

  const unlockFromGesture = async () => {
    if (!imuRequested) {
      imuRequested = true;
      const ok = await tracker.requestImuPermission();
      if (ok) {
        tracker.start();
        placedWithImu = false;
      }
    }
    if (!cameraActive) await startCamera();
  };

  el.addEventListener('pointerdown', (e) => {
    unlockFromGesture();
    el.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      const now = performance.now();
      if (now - lastTap < 280) {
        targetScale = 1.0;
        placeInFront();
      }
      lastTap = now;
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
      const dy = e.clientY - lastSingle.y;
      lastSingle = { x: e.clientX, y: e.clientY };
      userYaw += dx * 0.012;
      userPitch = THREE.MathUtils.clamp(userPitch + dy * 0.008, -0.65, 0.65);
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
    pointers.delete(e.pointerId);
    if (pointers.size < 2) lastPinch = null;
    lastSingle = pointers.size === 1 ? Array.from(pointers.values())[0] : null;
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    targetScale = THREE.MathUtils.clamp(targetScale * (e.deltaY > 0 ? 0.92 : 1.08), 0.35, 2.2);
  }, { passive: false });

  btnSpin.addEventListener('click', () => {
    spinning = !spinning;
    btnSpin.textContent = spinning ? '⏸ 暂停' : '▶ 旋转';
  });
  btnReset.addEventListener('click', () => {
    targetScale = 1.0;
    userYaw = 0;
    userPitch = 0;
    if (cameraActive && tracker.imuReceived) placeInFront();
  });
  btnArSpace.addEventListener('click', launchNativeSpaceAr);

  btnPhoto.addEventListener('click', () => {
    const url = capturePhoto();
    photoImg.src = url;
    btnDownload.href = url;
    photoModal.classList.remove('hidden');
  });
  btnClosePhoto.addEventListener('click', () => photoModal.classList.add('hidden'));
  photoModal.addEventListener('click', (e) => {
    if (e.target === photoModal) photoModal.classList.add('hidden');
  });
}

window.addEventListener('resize', () => {
  const w = glHost.clientWidth || window.innerWidth;
  const h = glHost.clientHeight || window.innerHeight;
  camera.fov = computeRealCameraFov(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
});

const clock = new THREE.Clock();
function animate() {
  if (renderer.xr.enabled) return;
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
    camera.position.set(0, 1.42, 0.25);
    camera.lookAt(0, 1.40, -DEFAULT_DIST);
  }

  if (mixer && spinning) {
    mixer.update(dt);
  }

  const lerp = Math.min(1, dt * 10);
  anchor.position.lerp(targetPos, lerp);
  currentScale = THREE.MathUtils.lerp(currentScale, targetScale, lerp);
  currentYaw = THREE.MathUtils.lerp(currentYaw, baseYaw + userYaw, lerp);
  currentPitch = THREE.MathUtils.lerp(currentPitch, userPitch, lerp);
  anchor.scale.setScalar(currentScale);
  anchor.rotation.set(currentPitch, currentYaw, 0);

  renderer.render(scene, camera);
}

async function init() {
  bindEvents();
  animate();

  // Check native 6DoF support (iOS Quick Look USDZ or Android ARCore WebXR)
  if (isIos) {
    btnArSpace.classList.remove('hidden');
    btnArSpace.textContent = '🚀 ARKit 6DoF';
  } else if (navigator.xr?.isSessionSupported) {
    navigator.xr.isSessionSupported('immersive-ar').then((ok) => {
      webXrSupported = ok;
      if (ok) btnArSpace.classList.remove('hidden');
    }).catch(() => {});
  }

  // Trigger camera permission immediately in parallel with fast 798 KB 3D logo download
  const camPromise = startCamera();
  try {
    const gltf = await new GLTFLoader().loadAsync(LOGO_GLB);
    logoGroup = gltf.scene;
    anchor.add(logoGroup);
    if (gltf.animations.length > 0) {
      mixer = new THREE.AnimationMixer(logoGroup);
      mixer.clipAction(gltf.animations[0]).reset().setLoop(THREE.LoopRepeat, Infinity).play();
    }
    spinnerEl.classList.add('hide');
  } catch (err) {
    console.error('[Logo AR] Load failed:', err);
  }
  await camPromise;
}

init();
