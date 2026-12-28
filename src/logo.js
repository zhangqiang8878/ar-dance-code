import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { WorldCameraTracker, computeRealCameraFov } from './ar/worldCameraTracker.js';
import { VisualPlaneScanner } from './ar/planeScanner.js';
import { HorizontalHitWindow } from './ar/placement.js';

const LOGO_GLB = './models/jierun-logo.glb';
const EYE_HEIGHT = 1.42;

const camEl = document.getElementById('cam');
const scanCanvas = document.getElementById('scan-canvas');
const glHost = document.getElementById('gl');
const spinnerEl = document.getElementById('spinner');
const sensorTagEl = document.getElementById('sensor-tag');
const toastEl = document.getElementById('toast');
const scanHud = document.getElementById('scan-hud');
const scanTitle = document.getElementById('scan-title');
const scanFill = document.getElementById('scan-fill');
const scanSub = document.getElementById('scan-sub');
const offscreenRadar = document.getElementById('offscreen-radar');
const radarText = document.getElementById('radar-text');
const btnSummon = document.getElementById('btn-summon');
const btnRescan = document.getElementById('btn-rescan');
const btnSpin = document.getElementById('btn-spin');
const btnArSpace = document.getElementById('btn-ar-space');
const btnPhoto = document.getElementById('btn-photo');
const btnReset = document.getElementById('btn-reset');
const quickLookLink = document.getElementById('quicklook-link');
const launchGate = document.getElementById('launch-gate');
const launchBadge = document.getElementById('launch-badge');
const launchTitle = document.getElementById('launch-title');
const launchDesc = document.getElementById('launch-desc');
const btnLaunchPrimary = document.getElementById('btn-launch-primary');
const btnLaunchSecondary = document.getElementById('btn-launch-secondary');
const xrOverlay = document.getElementById('xr-overlay');
const xrStatus = document.getElementById('xr-status');
const btnXrExit = document.getElementById('btn-xr-exit');
const btnXrRescan = document.getElementById('btn-xr-rescan');
const btnXrSpin = document.getElementById('btn-xr-spin');
const photoModal = document.getElementById('photo-modal');
const photoImg = document.getElementById('photo-img');
const btnDownload = document.getElementById('btn-download');
const btnClosePhoto = document.getElementById('btn-close-photo');
const tipEl = document.getElementById('tip');

const isIos = /iPad|iPhone|iPod/i.test(navigator.userAgent || '');

let toastTimer = null;
function showToast(msg, ms = 2600) {
  if (!msg) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

// === Unified 3D World Scene (y = 0 physical table/floor plane, camera at eye height) ===
const scene = new THREE.Scene();
const w0 = glHost.clientWidth || window.innerWidth;
const h0 = glHost.clientHeight || window.innerHeight;
const camera = new THREE.PerspectiveCamera(computeRealCameraFov(w0, h0), w0 / h0, 0.04, 50);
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

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

scene.add(new THREE.HemisphereLight(0xfff5ec, 0x1a1d26, 1.05));

// Fixed World-Space Anchor Group (stays stationary at (X0, 0, Z0) on physical plane!)
const anchor = new THREE.Group();
anchor.position.set(0, 0, -2.1);
anchor.visible = false;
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

// Grounded soft contact shadow + subtle crimson-titanium anchor ring right on y = 0!
const shCanvas = document.createElement('canvas');
shCanvas.width = 128;
shCanvas.height = 128;
const shCtx = shCanvas.getContext('2d');
const grad = shCtx.createRadialGradient(64, 64, 8, 64, 64, 58);
grad.addColorStop(0, 'rgba(0, 0, 0, 0.48)');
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
  new THREE.RingGeometry(0.42, 0.455, 64).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({
    color: 0xdc2626,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
  })
);
baseRing.position.y = 0.006;
anchor.add(baseRing);

// True 3D Perspective Floor Plane Scanning Reticle (glides flat on physical plane y = 0!)
function createFloorReticle3D() {
  const g = new THREE.Group();
  const outer = new THREE.Mesh(
    new THREE.RingGeometry(0.36, 0.42, 64).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.9, side: THREE.DoubleSide })
  );
  outer.position.y = 0.008;
  g.add(outer);

  const inner = new THREE.Mesh(
    new THREE.RingGeometry(0.16, 0.21, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 0.9, side: THREE.DoubleSide })
  );
  inner.position.y = 0.01;
  g.add(inner);

  const grid = new THREE.GridHelper(1.25, 6, 0xef4444, 0x64748b);
  grid.position.y = 0.006;
  grid.material.transparent = true;
  grid.material.opacity = 0.48;
  g.add(grid);

  const dot = new THREE.Mesh(
    new THREE.CircleGeometry(0.045, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xef4444 })
  );
  dot.position.y = 0.012;
  g.add(dot);
  return g;
}

const floorReticle3D = createFloorReticle3D();
floorReticle3D.visible = false;
scene.add(floorReticle3D);

// === Tracking & Scanning Engines ===
const tracker = new WorldCameraTracker();
const scanner = new VisualPlaneScanner({ overlayCanvas: scanCanvas });
scanner.resize(w0, h0);
const viewDir = new THREE.Vector3();

let stream = null;
let cameraActive = false;
let cameraStarting = false;
let webXrSupported = false;
let xrSession = null;
let xrHits = new HorizontalHitWindow();
let xrPlaced = false;

// Placement state: 'idle' | 'scanning' | 'placed'
let placementState = 'idle';
let spawnProgress = 1.0;

let logoGroup = null;
let mixer = null;
let spinning = true;

// World-Space stationary anchor coordinates (NEVER move when phone rotates!)
const anchorPos = new THREE.Vector3(0, 0, -2.1);
const targetAnchorPos = new THREE.Vector3(0, 0, -2.1);
let baseFacingYaw = 0;
let userYawOffset = 0;
let currentYaw = 0;
let currentScale = 1.0;
let targetScale = 1.0;
let studioOrbitYaw = 0;
let lastRadarMs = 0;

function enterStudioPreview() {
  scanner.stop();
  placementState = 'placed';
  spawnProgress = 1.0;
  floorReticle3D.visible = false;
  scanHud.classList.add('hidden');
  offscreenRadar.classList.add('hidden');
  anchorPos.set(0, 0, -2.1);
  targetAnchorPos.copy(anchorPos);
  baseFacingYaw = 0;
  anchor.position.copy(anchorPos);
  anchor.visible = true;
  sensorTagEl.textContent = '3D 预览';
}

function startPlaneScan() {
  if (!cameraActive) {
    enterStudioPreview();
    return;
  }
  placementState = 'scanning';
  spawnProgress = 0;
  anchor.visible = false;
  floorReticle3D.visible = true;
  offscreenRadar.classList.add('hidden');
  toastEl.classList.remove('show');
  scanHud.classList.remove('hidden');
  scanFill.style.width = '4%';
  scanTitle.textContent = '正在扫描真实桌面/地面平面... 0%';
  sensorTagEl.textContent = '平面扫描中';
  scanner.startScan();
}

function placeAtWorldPoint(worldPoint, featureCount = 0, { animatePop = true } = {}) {
  targetAnchorPos.set(worldPoint.x, 0, worldPoint.z);
  anchorPos.copy(targetAnchorPos);
  baseFacingYaw = Math.atan2(
    camera.position.x - worldPoint.x,
    camera.position.z - worldPoint.z
  );
  userYawOffset = 0;
  currentYaw = baseFacingYaw;

  // Auto-scale nicely if user locked onto a close tabletop
  const dist = Math.hypot(worldPoint.x - camera.position.x, worldPoint.z - camera.position.z);
  targetScale = THREE.MathUtils.clamp(dist * 0.44, 0.45, 1.15);
  currentScale = animatePop ? 0.05 : targetScale;

  placementState = 'placed';
  floorReticle3D.visible = false;
  if (scanner.state === 'scanning') {
    scanner.state = 'locked';
    scanner.progress = 1;
    scanner.lockFlash = 1;
  }
  scanHud.classList.add('hidden');
  anchor.visible = true;
  spawnProgress = animatePop ? 0.02 : 1.0;

  try {
    navigator.vibrate?.(35);
  } catch {}

  const modeName = tracker.sensorMode === 'imu' ? '9轴空间坐标' : '视觉光流平面';
  sensorTagEl.textContent = tracker.sensorMode === 'imu' ? '9轴固定锁定' : '视觉固定锁定';
  showToast(
    featureCount > 0
      ? `✓ 已在${modeName}固定锚定捷润 3D 徽标（${featureCount} 个特征点）！`
      : `✓ 已在${modeName}固定锚定捷润 3D 徽标！转动手机查看静止效果`,
    3000
  );
}

function placeInFront() {
  camera.updateMatrixWorld();
  const hit = tracker.raycastFloorPlane(camera, 0, -0.18, 0);
  placeAtWorldPoint(hit.point, scanner.features.length, { animatePop: false });
}

async function startCameraAndScan({ fromUserGesture = false } = {}) {
  if (fromUserGesture) {
    await tracker.requestImuPermission();
  }
  tracker.start();

  if (cameraActive) {
    startPlaneScan();
    return true;
  }
  if (cameraStarting) return false;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    enterStudioPreview();
    return false;
  }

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
    tipEl.textContent = '未开启相机（轻点「重扫平面」可重试）· 单指旋转预览';
    enterStudioPreview();
    return false;
  }

  stream = nextStream;
  camEl.srcObject = stream;
  try {
    await camEl.play();
  } catch {}
  cameraActive = true;
  camEl.classList.add('live');
  camera.position.set(0, EYE_HEIGHT, 0);
  startPlaneScan();
  return true;
}

function stopCamera() {
  scanner.stop();
  tracker.stop();
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  camEl.srcObject = null;
  camEl.classList.remove('live');
  cameraActive = false;
}

// === True 6DoF WebXR `immersive-ar` + `hit-test` + `HorizontalHitWindow` ===
async function launchWebXr6DoF() {
  if (isIos) {
    quickLookLink.click();
    return;
  }
  if (!webXrSupported || !navigator.xr) {
    showToast('当前浏览器不支持 WebXR 6DoF，已使用平面特征空间锁定');
    return;
  }

  try {
    stopCamera();
    launchGate.classList.add('hidden');
    scanHud.classList.add('hidden');
    offscreenRadar.classList.add('hidden');

    const sessionInit = {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay'],
      domOverlay: { root: xrOverlay },
    };
    const session = await navigator.xr.requestSession('immersive-ar', sessionInit);
    xrSession = session;
    xrHits.reset();
    xrPlaced = false;
    anchor.visible = false;
    floorReticle3D.visible = false;
    xrOverlay.classList.remove('hidden');
    xrStatus.textContent = 'ARCore 6DoF 已开启：请缓慢对准真实桌面或地面...';

    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);

    let hitSource = null;
    const viewerSpace = await session.requestReferenceSpace('viewer');
    hitSource = await session.requestHitTestSource({ space: viewerSpace });

    const placeAtXrReticle = () => {
      if (!floorReticle3D.visible) return;
      anchor.position.copy(floorReticle3D.position);
      const xrCam = renderer.xr.getCamera();
      const camPos = new THREE.Vector3().setFromMatrixPosition(xrCam.matrixWorld);
      anchor.rotation.set(0, Math.atan2(camPos.x - anchor.position.x, camPos.z - anchor.position.z), 0);
      anchor.scale.setScalar(0.55);
      anchor.visible = true;
      floorReticle3D.visible = false;
      xrPlaced = true;
      try { navigator.vibrate?.(40); } catch {}
      xrStatus.textContent = '✓ 已在真实 6DoF 平面固定锚定！现在可 360° 走动绕行观看';
    };

    session.addEventListener('select', () => {
      if (!xrPlaced && floorReticle3D.visible) placeAtXrReticle();
    });

    session.addEventListener('end', () => {
      xrSession = null;
      renderer.xr.enabled = false;
      renderer.setAnimationLoop(null);
      xrOverlay.classList.add('hidden');
      startCameraAndScan({ fromUserGesture: false });
      requestAnimationFrame(animate);
    });

    const xrClock = new THREE.Clock();
    renderer.setAnimationLoop((now, frame) => {
      const dt = Math.min(xrClock.getDelta(), 0.05);
      if (frame && hitSource && !xrPlaced) {
        const refSpace = renderer.xr.getReferenceSpace();
        const hits = frame.getHitTestResults(hitSource);
        const pose = hits.length > 0 && refSpace ? hits[0].getPose(refSpace) : null;
        if (pose && xrHits.sample(pose.transform.matrix, now)) {
          const p = pose.transform.position;
          floorReticle3D.position.set(p.x, p.y, p.z);
          floorReticle3D.rotation.y += dt * 1.2;
          floorReticle3D.visible = true;
          if (xrHits.ready) placeAtXrReticle();
        } else {
          xrHits.sample(null, now);
          floorReticle3D.visible = false;
        }
      }
      if (mixer && spinning && anchor.visible) mixer.update(dt);
      renderer.render(scene, camera);
    });
  } catch (err) {
    console.error('[Logo WebXR] error:', err);
    xrOverlay.classList.add('hidden');
    await startCameraAndScan({ fromUserGesture: true });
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
  let downPos = null;
  let dragged = false;
  let lastSingle = null;
  let lastPinchDist = null;
  let lastPinchAngle = null;

  const screenToNdc = (clientX, clientY) => {
    const rect = el.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * 2 - 1,
      y: -((clientY - rect.top) / rect.height) * 2 + 1,
    };
  };

  el.addEventListener('pointerdown', (e) => {
    // Tap during plane scan locks the stationary 3D logo immediately at the tapped floor intersection!
    if (placementState === 'scanning') {
      const ndc = screenToNdc(e.clientX, e.clientY);
      const hit = tracker.raycastFloorPlane(camera, ndc.x, ndc.y, 0);
      placeAtWorldPoint(hit.point, scanner.features.length, { animatePop: true });
      return;
    }

    el.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      downPos = { x: e.clientX, y: e.clientY };
      lastSingle = { x: e.clientX, y: e.clientY };
      dragged = false;
    } else if (pointers.size === 2) {
      dragged = true;
      const [a, b] = Array.from(pointers.values());
      lastPinchDist = Math.hypot(b.x - a.x, b.y - a.y);
      lastPinchAngle = Math.atan2(b.y - a.y, b.x - a.x);
    }
  });

  el.addEventListener('pointermove', (e) => {
    if (placementState === 'scanning' || !pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1 && lastSingle) {
      const dx = e.clientX - lastSingle.x;
      lastSingle = { x: e.clientX, y: e.clientY };
      if (downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 8) {
        dragged = true;
      }
      if (!cameraActive) {
        studioOrbitYaw += dx * 0.012;
      } else if (dragged) {
        // Slide anchored logo smoothly across physical horizontal plane y = 0
        const ndc = screenToNdc(e.clientX, e.clientY);
        const hit = tracker.raycastFloorPlane(camera, ndc.x, ndc.y, 0);
        if (hit.hitFloor) {
          targetAnchorPos.set(hit.point.x, 0, hit.point.z);
        }
      }
    } else if (pointers.size >= 2) {
      const [a, b] = Array.from(pointers.values());
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      if (lastPinchDist && dist > 10) {
        targetScale = THREE.MathUtils.clamp(targetScale * (dist / lastPinchDist), 0.3, 2.2);
      }
      if (lastPinchAngle !== null) {
        let dA = angle - lastPinchAngle;
        if (dA > Math.PI) dA -= Math.PI * 2;
        if (dA < -Math.PI) dA += Math.PI * 2;
        userYawOffset += dA * 1.15;
      }
      lastPinchDist = dist;
      lastPinchAngle = angle;
    }
  });

  const release = (e) => {
    // Quick clean tap on the real table/floor relocates the stationary logo right there!
    if (cameraActive && placementState === 'placed' && pointers.size === 1 && !dragged && downPos) {
      const ndc = screenToNdc(e.clientX, e.clientY);
      const hit = tracker.raycastFloorPlane(camera, ndc.x, ndc.y, 0);
      if (hit.hitFloor) {
        targetAnchorPos.set(hit.point.x, 0, hit.point.z);
        baseFacingYaw = Math.atan2(camera.position.x - hit.point.x, camera.position.z - hit.point.z);
      }
    }
    pointers.delete(e.pointerId);
    if (pointers.size < 2) {
      lastPinchDist = null;
      lastPinchAngle = null;
    }
    if (pointers.size === 1) {
      lastSingle = Array.from(pointers.values())[0];
    } else {
      lastSingle = null;
      downPos = null;
    }
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('wheel', (e) => {
    if (placementState === 'scanning') return;
    e.preventDefault();
    targetScale = THREE.MathUtils.clamp(targetScale * (e.deltaY > 0 ? 0.92 : 1.08), 0.3, 2.2);
  }, { passive: false });

  btnRescan.addEventListener('click', () => {
    if (!cameraActive) {
      startCameraAndScan({ fromUserGesture: true });
    } else {
      startPlaneScan();
    }
  });
  btnSummon.addEventListener('click', () => {
    placeInFront();
    offscreenRadar.classList.add('hidden');
    showToast('已重新固定锚定到您眼前桌面/地面');
  });
  btnReset.addEventListener('click', () => {
    if (cameraActive) {
      placeInFront();
    } else {
      studioOrbitYaw = 0;
      targetScale = 1.0;
    }
    showToast('已复位到您眼前平面');
  });
  btnSpin.addEventListener('click', () => {
    spinning = !spinning;
    btnSpin.textContent = spinning ? '⏸ 暂停' : '▶ 旋转';
    btnXrSpin.textContent = spinning ? '⏸ 暂停旋转' : '▶ 继续旋转';
  });
  btnXrSpin.addEventListener('click', () => btnSpin.click());
  btnXrRescan.addEventListener('click', () => {
    xrHits.reset();
    xrPlaced = false;
    anchor.visible = false;
    xrStatus.textContent = '已重新扫描：请缓慢对准真实桌面或地面...';
  });
  btnXrExit.addEventListener('click', () => xrSession?.end?.().catch(() => {}));
  btnArSpace.addEventListener('click', launchWebXr6DoF);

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
  scanner.resize(w, h);
});

const clock = new THREE.Clock();
function animate() {
  if (renderer.xr.enabled) return;
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (cameraActive) {
    // 1. Update camera pose 1:1 in unified 3D world space (Hardware 9-axis IMU or Unbounded Visual Optical Flow!)
    camera.position.set(0, EYE_HEIGHT, 0);
    tracker.applyToCamera(camera, dt);
    camera.updateMatrixWorld();

    // 2. Run real-time CV corner feature & optical-flow plane scanner
    const allowAuto = !tracker.imuReceived || camera.getWorldDirection(viewDir).y < -0.1;
    const scan = scanner.update(camEl, { mirrored: false, allowAuto });

    // Feed real background optical flow into camera rotation whenever hardware IMU isn't active
    if (!tracker.imuReceived && (scan.flowDelta.dx || scan.flowDelta.dy)) {
      tracker.feedVisualFlow(scan.flowDelta.dx, scan.flowDelta.dy, camera.fov, camera.aspect);
    }

    // 3. During fixed-plane scanning: project 3D perspective floor reticle onto physical plane y = 0!
    if (placementState === 'scanning') {
      const ndcX = (scan.planeCentroid.x - 0.5) * 2;
      const ndcY = -(scan.planeCentroid.y - 0.5) * 2;
      const hit = tracker.raycastFloorPlane(camera, ndcX, ndcY, 0);
      floorReticle3D.position.copy(hit.point);
      floorReticle3D.rotation.y += dt * 1.1;
      floorReticle3D.visible = true;

      if (scan.justLocked) {
        placeAtWorldPoint(hit.point, scan.featureCount, { animatePop: true });
      } else {
        const pct = Math.min(99, Math.round(scan.progress * 100));
        scanFill.style.width = `${Math.max(5, pct)}%`;
        const tag = tracker.sensorMode === 'imu' ? '9轴平面特征' : '视觉平面特征';
        scanTitle.textContent =
          scan.featureCount > 0
            ? `${tag}扫描中... ${pct}%（${scan.featureCount} 个特征点）`
            : `请将镜头向下对准有纹理的桌面或地面... ${pct}%`;
        scanSub.textContent =
          allowAuto
            ? '保持手机平稳对准桌面/地面将自动固定 · 也可轻点画面立即放置'
            : '请略微向下倾斜手机对准桌面或地面（当前镜头偏水平/偏高）';
      }
    }
  } else {
    // Desktop/no-camera preview
    floorReticle3D.visible = false;
    camera.position.set(0, 0.85, 0.25);
    camera.lookAt(0, 0.56, -2.1);
    camera.updateMatrixWorld();
  }

  if (mixer && spinning && anchor.visible) {
    mixer.update(dt);
  }

  // Smooth elastic pop-in on lock + stationary world-space position
  if (placementState === 'placed' && spawnProgress < 1) {
    spawnProgress = Math.min(1, spawnProgress + dt * 2.9);
  }
  const easeOutBack = (x) => {
    const c1 = 1.35;
    return 1 + (c1 + 1) * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  };
  const pop = spawnProgress >= 1 ? 1 : Math.max(0.02, easeOutBack(spawnProgress));

  const lerp = Math.min(1, dt * 10);
  anchorPos.lerp(targetAnchorPos, lerp);
  currentScale = THREE.MathUtils.lerp(currentScale, targetScale, lerp);
  const targetYaw = cameraActive ? baseFacingYaw + userYawOffset : studioOrbitYaw + userYawOffset;
  currentYaw = THREE.MathUtils.lerp(currentYaw, targetYaw, lerp);

  anchor.position.copy(anchorPos);
  anchor.scale.setScalar(currentScale * pop);
  anchor.rotation.y = currentYaw;

  // Off-screen directional radar proves the 3D Logo stays stationary in real world space when you turn away!
  const now = performance.now();
  if (cameraActive && placementState === 'placed' && now - lastRadarMs > 90) {
    lastRadarMs = now;
    const centerWorld = new THREE.Vector3(anchorPos.x, 0.56 * currentScale, anchorPos.z);
    const guide = tracker.getOffscreenGuide(centerWorld, camera);
    sensorTagEl.textContent = tracker.sensorMode === 'imu' ? '9轴固定锁定' : '视觉固定锁定';
    if (guide.visible) {
      offscreenRadar.classList.add('hidden');
    } else {
      offscreenRadar.classList.remove('hidden', 'dir-left', 'dir-right', 'dir-up', 'dir-down');
      offscreenRadar.classList.add(`dir-${guide.direction}`);
      radarText.textContent = guide.label.replace('舞者', '徽标');
    }
  }

  renderer.render(scene, camera);
}

function showLaunchGate({ hasWebXr, needsImu }) {
  launchGate.classList.remove('hidden');
  if (hasWebXr) {
    launchBadge.textContent = 'ARCORE 6DoF 真实平面定位';
    launchTitle.textContent = '开启捷润 3D 空间平面 AR';
    launchDesc.textContent =
      '检测到手机支持硬件 ARCore 6DoF：扫描真实桌面/地面后将 3D 金属徽标牢固锁定在实地，可 360° 走动环绕查看！';
    btnLaunchPrimary.textContent = '🚀 启动真·6DoF 平面扫描（推荐）';
    btnLaunchSecondary.textContent = '使用通用 9 轴平面扫描模式';
    btnLaunchSecondary.classList.remove('hidden');
    btnLaunchPrimary.onclick = () => launchWebXr6DoF();
    btnLaunchSecondary.onclick = () => {
      launchGate.classList.add('hidden');
      startCameraAndScan({ fromUserGesture: true });
    };
  } else if (needsImu) {
    launchBadge.textContent = isIos ? 'IOS 9 轴空间平面锁定' : '9 轴空间平面锁定';
    launchTitle.textContent = '开启捷润 3D 固定平面 AR';
    launchDesc.textContent =
      '一次点击同时开启相机与 9 轴空间传感器：扫描桌面/地面后 3D 徽标将相对实景固定静止，不再随镜头乱跑！';
    btnLaunchPrimary.textContent = '🚀 开启实景平面扫描 AR';
    if (isIos) {
      btnLaunchSecondary.textContent = '或进入 Apple ARKit 6DoF 桌面绕行';
      btnLaunchSecondary.classList.remove('hidden');
      btnLaunchSecondary.onclick = () => {
        launchGate.classList.add('hidden');
        quickLookLink.click();
      };
    } else {
      btnLaunchSecondary.classList.add('hidden');
    }
    btnLaunchPrimary.onclick = () => {
      launchGate.classList.add('hidden');
      startCameraAndScan({ fromUserGesture: true });
    };
  }
}

async function init() {
  bindEvents();
  animate();

  // Check native 6DoF capability (iOS Quick Look USDZ / Android ARCore WebXR)
  if (isIos) {
    btnArSpace.classList.remove('hidden');
    btnArSpace.textContent = '🚀 ARKit 6DoF';
  } else if (navigator.xr?.isSessionSupported) {
    try {
      webXrSupported = await navigator.xr.isSessionSupported('immersive-ar');
      if (webXrSupported) btnArSpace.classList.remove('hidden');
    } catch {}
  }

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
    return;
  }

  const needsImu = WorldCameraTracker.needsExplicitPermission();
  if (webXrSupported || needsImu) {
    enterStudioPreview();
    showLaunchGate({ hasWebXr: webXrSupported, needsImu });
  } else {
    // Non-WebXR Android / WeChat / Desktop: start camera + fixed-plane scanning immediately!
    await startCameraAndScan({ fromUserGesture: false });
  }
}

init();
