import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WorldCameraTracker, computeRealCameraFov } from './ar/worldCameraTracker.js';
import { VisualPlaneScanner } from './ar/planeScanner.js';
import { HorizontalHitWindow } from './ar/placement.js';

const MODEL_URL = './models/wei-dancer.glb';
const AUDIO_URL = './audio/wei-dance.m4a';
const EYE_HEIGHT = 1.44;
const BASE_SUBJECT_HEIGHT = 1.72; // Real-world scale reference (~1.72m full-body standing)

const camEl = document.getElementById('cam');
const scanCanvas = document.getElementById('scan-canvas');
const glHost = document.getElementById('gl');
const spinnerEl = document.getElementById('spinner');
const topBarEl = document.getElementById('top-bar');
const btnXr = document.getElementById('btn-xr');
const btnAudio = document.getElementById('btn-audio');
const btnRescan = document.getElementById('btn-rescan');
const scanHud = document.getElementById('scan-hud');
const scanTitle = document.getElementById('scan-title');
const scanFill = document.getElementById('scan-fill');
const scanSub = document.getElementById('scan-sub');
const hintEl = document.getElementById('hint');
const radarEl = document.getElementById('radar');
const radarText = document.getElementById('radar-text');
const btnBack = document.getElementById('btn-back');

const xrOverlay = document.getElementById('xr-overlay');
const xrStatus = document.getElementById('xr-status');
const btnXrExit = document.getElementById('btn-xr-exit');
const btnXrAudio = document.getElementById('btn-xr-audio');
const btnXrRescan = document.getElementById('btn-xr-rescan');

const lowPower =
  (typeof navigator !== 'undefined' && navigator.deviceMemory <= 4) ||
  (typeof navigator !== 'undefined' && navigator.hardwareConcurrency <= 4);

let hintTimer = null;
function showHint(msg, autoHideMs = 0) {
  if (!msg) return;
  hintEl.textContent = msg;
  hintEl.classList.add('show');
  clearTimeout(hintTimer);
  if (autoHideMs > 0) {
    hintTimer = setTimeout(() => hintEl.classList.remove('show'), autoHideMs);
  }
}
function hideHint() {
  clearTimeout(hintTimer);
  hintEl.classList.remove('show');
}

// ============================================================================
// 1. 3D Skeleton Dancer Model (Wei Zong GLB, baked FlowHMR motion)
// ============================================================================
const dancerRoot = new THREE.Group();
let dancerModel = null;
let mixer = null;
let danceAction = null;
let clipDuration = 10;
let modelReady = false;
let danceTime = 0;

function loadDancerModel() {
  return new Promise((resolve) => {
    const loader = new GLTFLoader();
    loader.load(
      MODEL_URL,
      (gltf) => {
        const model = gltf.scene;
        model.traverse((obj) => {
          if (!obj.isMesh) return;
          obj.frustumCulled = false;
          obj.castShadow = false;
          obj.receiveShadow = false;
        });

        const clip =
          gltf.animations.find((a) => a.name === 'WeiDance') || gltf.animations[0];
        if (!clip) {
          spinnerEl.classList.add('hide');
          showHint('3D 人物模型缺少舞蹈动画，请刷新重试', 4200);
          resolve(false);
          return;
        }
        clipDuration = clip.duration || 10;
        mixer = new THREE.AnimationMixer(model);
        danceAction = mixer.clipAction(clip);
        danceAction.setLoop(THREE.LoopRepeat, Infinity);
        danceAction.play();
        mixer.setTime(0);
        model.updateMatrixWorld(true);

        const bounds = new THREE.Box3().setFromObject(model);
        const rawHeight = Math.max(0.5, bounds.max.y - bounds.min.y);
        const scale = BASE_SUBJECT_HEIGHT / rawHeight;
        model.scale.setScalar(scale);
        model.position.y = -bounds.min.y * scale;
        dancerRoot.add(model);
        dancerModel = model;
        modelReady = true;
        spinnerEl.classList.add('hide');
        resolve(true);
      },
      undefined,
      () => {
        spinnerEl.classList.add('hide');
        showHint('3D 人物模型加载失败，请刷新重试', 4500);
        resolve(false);
      }
    );
  });
}

// ============================================================================
// 2. Master Timeline & Original Audio Track
// ============================================================================
const danceAudio = new Audio();
danceAudio.src = AUDIO_URL;
danceAudio.preload = 'auto';
danceAudio.loop = true;
danceAudio.muted = true;
danceAudio.playsInline = true;

let audioUnlocked = false;

function updateAudioButtons() {
  const isMuted = danceAudio.muted;
  const label = isMuted ? '🔇 开声' : '🔊 静音';
  btnAudio.textContent = label;
  btnXrAudio.textContent = label;
  btnAudio.classList.toggle('accent', isMuted);
  btnXrAudio.classList.toggle('accent', isMuted);
}

async function ensureAudioPlaying() {
  if (danceAudio.paused) {
    try {
      await danceAudio.play();
    } catch {
      danceAudio.muted = true;
      updateAudioButtons();
      await danceAudio.play().catch(() => {});
    }
  }
}

function unmuteFromGesture(showFeedback = true) {
  danceAudio.muted = false;
  audioUnlocked = true;
  updateAudioButtons();
  try {
    danceAudio.currentTime = danceTime % clipDuration;
  } catch {}
  ensureAudioPlaying();
  if (showFeedback) {
    showHint('已开启原声音乐', 1500);
  }
}

function toggleAudio() {
  danceAudio.muted = !danceAudio.muted;
  audioUnlocked = !danceAudio.muted;
  updateAudioButtons();
  if (!danceAudio.muted) {
    try {
      danceAudio.currentTime = danceTime % clipDuration;
    } catch {}
    ensureAudioPlaying();
  }
}

// ============================================================================
// 3. Unified 3D World Scene (y = 0 physical plane, camera at eye height)
// ============================================================================
const scene = new THREE.Scene();
const w0 = glHost.clientWidth || window.innerWidth;
const h0 = glHost.clientHeight || window.innerHeight;
const camera = new THREE.PerspectiveCamera(computeRealCameraFov(w0, h0), w0 / h0, 0.04, 60);
camera.position.set(0, EYE_HEIGHT, 0);

const renderer = new THREE.WebGLRenderer({
  alpha: true,
  antialias: !lowPower,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.25 : 2));
renderer.setSize(w0, h0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
glHost.appendChild(renderer.domElement);

// Lighting rig tuned for the PBR character (front key, cool fill, back rim).
scene.add(new THREE.HemisphereLight(0xffffff, 0x51565f, 1.1));
const keyLight = new THREE.DirectionalLight(0xffffff, 2.1);
keyLight.position.set(2.2, 4.2, 3.4);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0xdfe8ff, 0.75);
fillLight.position.set(-2.8, 2.6, 1.8);
scene.add(fillLight);
const rimLight = new THREE.DirectionalLight(0xffffff, 0.9);
rimLight.position.set(0.4, 3.0, -3.4);
scene.add(rimLight);

// --- 3D Floor Scanning Reticle (glides on real horizontal plane y = 0) ---
const reticle = new THREE.Group();
reticle.visible = false;
scene.add(reticle);

const reticleOuter = new THREE.Mesh(
  new THREE.RingGeometry(0.17, 0.215, 48).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
  })
);
reticleOuter.position.y = 0.004;

const reticleInner = new THREE.Mesh(
  new THREE.RingGeometry(0.045, 0.07, 32).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({
    color: 0x34d399,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
  })
);
reticleInner.position.y = 0.005;

const reticleGrid = new THREE.Mesh(
  new THREE.RingGeometry(0.28, 0.295, 48).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
    depthWrite: false,
  })
);
reticleGrid.position.y = 0.003;
reticle.add(reticleOuter, reticleInner, reticleGrid);

// --- Subtle Desktop Fallback Floor Grid (shown ONLY when camera is unavailable) ---
const fallbackFloor = new THREE.GridHelper(10, 20, 0x38e8ff, 0x1e293b);
fallbackFloor.material.opacity = 0.28;
fallbackFloor.material.transparent = true;
fallbackFloor.visible = false;
scene.add(fallbackFloor);

// --- Fixed World-Space Anchor on Real Horizontal Plane y = 0 ---
const anchor = new THREE.Group();
anchor.position.set(0, 0, -2.3);
anchor.visible = false;
scene.add(anchor);

// Soft elliptical ambient contact shadow right beneath his sneakers
const aoCanvas = document.createElement('canvas');
aoCanvas.width = 128;
aoCanvas.height = 128;
const aoCtx = aoCanvas.getContext('2d');
const aoGrad = aoCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
aoGrad.addColorStop(0, 'rgba(0, 0, 0, 0.50)');
aoGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
aoGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
aoCtx.fillStyle = aoGrad;
aoCtx.fillRect(0, 0, 128, 128);

const contactShadow = new THREE.Mesh(
  new THREE.PlaneGeometry(0.82, 0.5),
  new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(aoCanvas),
    transparent: true,
    depthWrite: false,
  })
);
contactShadow.rotation.x = -Math.PI / 2;
contactShadow.position.y = 0.002;
anchor.add(contactShadow);

// Subtle glowing 3D stage anchor ring right on y = 0 (grounds spatial placement)
const stageRingMat = new THREE.MeshBasicMaterial({
  color: 0x38e8ff,
  transparent: true,
  opacity: 0.45,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const stageRing = new THREE.Mesh(
  new THREE.RingGeometry(0.42, 0.455, 64).rotateX(-Math.PI / 2),
  stageRingMat
);
stageRing.position.y = 0.004;
anchor.add(stageRing);

// Lock ripple ring (expands & fades out once upon locking to plane)
const rippleMat = new THREE.MeshBasicMaterial({
  color: 0x34d399,
  transparent: true,
  opacity: 0,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const rippleRing = new THREE.Mesh(
  new THREE.RingGeometry(0.42, 0.48, 64).rotateX(-Math.PI / 2),
  rippleMat
);
rippleRing.position.y = 0.005;
anchor.add(rippleRing);

// Rotating Y-axis sub-group holding the 3D dancer model
const figurePivot = new THREE.Group();
figurePivot.add(dancerRoot);
anchor.add(figurePivot);

// ============================================================================
// 4. Camera, Plane Scanning & Fixed World-Space Anchoring
// ============================================================================
const tracker = new WorldCameraTracker();
const scanner = new VisualPlaneScanner({ overlayCanvas: scanCanvas });
scanner.resize(w0, h0);

let stream = null;
let cameraActive = false;
let cameraStarting = false;
let imuRequested = false;

// State: 'idle' | 'scanning' | 'placed' | 'studio'
let arState = 'idle';
let spawnProgress = 1;
let rippleProgress = 1;
let lastRadarMs = 0;

const reticleWorldPos = new THREE.Vector3(0, 0, -2.1);
const anchorPos = new THREE.Vector3(0, 0, -2.1);
const targetAnchorPos = new THREE.Vector3(0, 0, -2.1);
let currentScale = 0.85;
let targetScale = 0.85;
let currentYaw = 0;
let targetYaw = 0;

// Desktop studio fallback orbit state
let studioOrbitYaw = 0;
let studioOrbitPitch = 0.16;
let studioDist = 2.85;

function enterPlaneScan() {
  if (!cameraActive) return;
  arState = 'scanning';
  anchor.visible = false;
  reticle.visible = true;
  radarEl.classList.add('hidden');
  topBarEl.classList.remove('show');
  hideHint();

  scanFill.style.width = '0%';
  scanTitle.textContent = '正在扫描平面…';
  scanSub.textContent = '缓慢移动镜头对准桌面或地面 · 轻点也可立即固定';
  scanHud.classList.add('show');

  camera.updateMatrixWorld();
  const initialHit = tracker.raycastFloorPlane(camera, 0, -0.22, 0);
  reticleWorldPos.set(initialHit.point.x, 0, initialHit.point.z);
  reticle.position.copy(reticleWorldPos);

  scanner.startScan();
}

function placeAtWorldPoint(worldPoint, { distance = null, fromTap = false } = {}) {
  arState = 'placed';
  reticle.visible = false;
  scanHud.classList.remove('show');
  radarEl.classList.add('hidden');
  hideHint();

  targetAnchorPos.set(worldPoint.x, 0, worldPoint.z);
  anchorPos.copy(targetAnchorPos);
  anchor.position.copy(anchorPos);

  const dist =
    distance ??
    Math.hypot(worldPoint.x - camera.position.x, worldPoint.z - camera.position.z);
  // Tabletop (~1.2–1.8m) looks crisp around 0.65–0.85m; floor (~2.4–3.6m) approaches life-size
  targetScale = THREE.MathUtils.clamp(dist * 0.4, 0.42, 1.05);
  currentScale = targetScale;

  // Face the viewer at placement, then stay fixed in world space so walking
  // around (or dragging) reveals the full 360° 3D model.
  currentYaw = Math.atan2(
    camera.position.x - worldPoint.x,
    camera.position.z - worldPoint.z
  );
  targetYaw = currentYaw;
  figurePivot.rotation.y = currentYaw;

  spawnProgress = 0;
  rippleProgress = 0;
  anchor.visible = true;
  fallbackFloor.visible = false;
  topBarEl.classList.add('show');

  // Keep scanner in locked mode so optical flow tracks surface when IMU isn't available
  scanner.state = 'locked';
  scanner.lockFlash = 0.85;
  ensureAudioPlaying();

  if (fromTap) {
    showHint('已固定在平面 · 左右拖动 360° 旋转，双指缩放', 2600);
  } else if (danceAudio.muted) {
    showHint('人物已固定在平面 · 左右拖动旋转 360° · 轻点开启音乐', 2800);
  } else {
    showHint('人物已固定在平面 · 左右拖动旋转 360°', 2400);
  }
}

function enterStudioFallback() {
  arState = 'studio';
  reticle.visible = false;
  scanHud.classList.remove('show');
  radarEl.classList.add('hidden');
  fallbackFloor.visible = true;

  targetAnchorPos.set(0, 0, 0);
  anchorPos.set(0, 0, 0);
  anchor.position.set(0, 0, 0);
  targetScale = 1.0;
  currentScale = 1.0;
  currentYaw = 0;
  targetYaw = 0;
  figurePivot.rotation.y = 0;
  spawnProgress = 1;
  rippleProgress = 1;
  anchor.visible = true;
  topBarEl.classList.add('show');
  showHint('未检测到摄像头 · 已进入 3D 预览（拖动环绕 / 滚轮缩放）', 3200);
  ensureAudioPlaying();
}

async function startCamera() {
  if (cameraActive || cameraStarting) return cameraActive;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    enterStudioFallback();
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
  let lastErrName = '';
  for (const constraints of attempts) {
    try {
      nextStream = await navigator.mediaDevices.getUserMedia(constraints);
      break;
    } catch (err) {
      lastErrName = err?.name || '';
      if (lastErrName === 'NotAllowedError' || lastErrName === 'PermissionDeniedError') {
        break;
      }
    }
  }

  cameraStarting = false;
  if (!nextStream) {
    if (lastErrName === 'NotFoundError' || lastErrName === 'DevicesNotFoundError') {
      enterStudioFallback();
    } else {
      showHint('轻点屏幕开启相机扫描平面');
    }
    return false;
  }

  stream = nextStream;
  camEl.srcObject = stream;
  try {
    await camEl.play();
  } catch {
    showHint('轻点屏幕启动实景画面');
  }

  cameraActive = true;
  camEl.classList.add('live');
  fallbackFloor.visible = false;
  camera.position.set(0, EYE_HEIGHT, 0);
  tracker.start();
  enterPlaneScan();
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

// ============================================================================
// 5. Optional True 6DoF WebXR Mode (Android ARCore Chrome)
// ============================================================================
let xrSession = null;
let xrHitSource = null;
let xrRefSpace = null;
let xrPlaced = false;
const xrHits = new HorizontalHitWindow();

async function detectWebXrSupport() {
  if (!navigator.xr || !navigator.xr.isSessionSupported) return;
  try {
    const ok = await navigator.xr.isSessionSupported('immersive-ar');
    if (ok) btnXr.classList.remove('hidden');
  } catch {
    // Not supported
  }
}

function resetXrPlacement() {
  xrPlaced = false;
  xrHits.reset();
  anchor.visible = false;
  reticle.visible = false;
  xrStatus.textContent = '移动手机扫描真实桌面或地面…';
}

function placeInXr(p) {
  const xrCam = renderer.xr.getCamera();
  anchor.position.copy(p);
  const dist = Math.hypot(p.x - xrCam.position.x, p.z - xrCam.position.z);
  targetScale = THREE.MathUtils.clamp(dist * 0.42, 0.35, 1.0);
  currentScale = targetScale;
  anchor.scale.setScalar(currentScale);
  const faceYaw = Math.atan2(xrCam.position.x - p.x, xrCam.position.z - p.z);
  currentYaw = faceYaw;
  targetYaw = faceYaw;
  figurePivot.rotation.y = faceYaw;
  anchor.visible = true;
  reticle.visible = false;
  xrPlaced = true;
  xrStatus.textContent = '已 6DoF 固定在真实平面 · 可绕行 360° 观看';
}

async function startWebXr() {
  if (xrSession || !navigator.xr) return;
  try {
    stopCamera();
    scanHud.classList.remove('show');
    radarEl.classList.add('hidden');
    topBarEl.classList.remove('show');
    hideHint();

    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay', 'local-floor'],
      domOverlay: { root: xrOverlay },
    });

    xrSession = session;
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);

    xrRefSpace = await session.requestReferenceSpace('local');
    const viewerSpace = await session.requestReferenceSpace('viewer');
    xrHitSource = await session.requestHitTestSource({ space: viewerSpace });

    xrOverlay.classList.add('active');
    resetXrPlacement();
    ensureAudioPlaying();

    session.addEventListener('select', () => {
      if (!audioUnlocked) unmuteFromGesture(false);
      if (reticle.visible) {
        const p = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
        placeInXr(p);
      }
    });

    session.addEventListener('end', () => {
      xrHitSource?.cancel?.();
      xrHitSource = null;
      xrSession = null;
      xrPlaced = false;
      renderer.xr.enabled = false;
      reticle.matrixAutoUpdate = true;
      xrOverlay.classList.remove('active');
      renderer.setAnimationLoop(null);
      startCamera();
      requestAnimationFrame(animate);
    });

    reticle.matrixAutoUpdate = false;
    renderer.setAnimationLoop((time, frame) => {
      if (!frame || !xrSession) return;
      const viewerPose = frame.getViewerPose(xrRefSpace);
      if (!viewerPose || viewerPose.emulatedPosition) {
        anchor.visible = false;
        reticle.visible = false;
        return;
      }

      if (!xrPlaced && xrHitSource) {
        const results = frame.getHitTestResults(xrHitSource);
        const pose = results.length ? results[0].getPose(xrRefSpace) : null;
        if (pose) {
          const mat = pose.transform.matrix;
          reticle.visible = true;
          reticle.matrix.fromArray(mat);
          if (xrHits.sample(mat, time)) {
            const p = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
            placeInXr(p);
          }
        } else {
          xrHits.sample(null, time);
          reticle.visible = false;
        }
      }

      if (xrPlaced) {
        anchor.visible = true;
      }

      renderer.render(scene, camera);
    });
  } catch {
    showHint('当前设备暂不支持 6DoF WebXR，继续使用相机平面 AR', 2400);
    startCamera();
  }
}

// ============================================================================
// 6. Clean Touch & Mouse Gestures
// ============================================================================
function bindControls() {
  const el = renderer.domElement;
  const pointers = new Map();
  let downPos = null;
  let dragged = false;
  let lastSingle = null;
  let lastPinchDist = null;
  let lastTapMs = 0;

  const screenToNdc = (clientX, clientY) => {
    const rect = el.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * 2 - 1,
      y: -((clientY - rect.top) / rect.height) * 2 + 1,
    };
  };

  const unlockPermissionsFromGesture = async () => {
    if (!imuRequested) {
      imuRequested = true;
      const ok = await tracker.requestImuPermission();
      if (ok) tracker.start();
    }
    if (!cameraActive && arState !== 'studio') {
      await startCamera();
    } else if (cameraActive && camEl.paused) {
      camEl.play().catch(() => {});
    }
    ensureAudioPlaying();
  };

  el.addEventListener('pointerdown', (e) => {
    unlockPermissionsFromGesture();
    el.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      downPos = { x: e.clientX, y: e.clientY };
      dragged = false;
      lastSingle = { x: e.clientX, y: e.clientY };
      lastPinchDist = null;
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      lastPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      dragged = true;
    }
  });

  el.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1 && lastSingle) {
      const dx = e.clientX - lastSingle.x;
      const dy = e.clientY - lastSingle.y;
      lastSingle = { x: e.clientX, y: e.clientY };

      if (downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 10) {
        dragged = true;
      }

      if (arState === 'studio') {
        studioOrbitYaw -= dx * 0.008;
        studioOrbitPitch = THREE.MathUtils.clamp(studioOrbitPitch + dy * 0.006, 0.02, 0.72);
      } else if (arState === 'placed' && dragged) {
        // 1-finger horizontal drag turntables the 3D model to inspect the full 360°.
        targetYaw += dx * 0.011;
      }
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastPinchDist && dist > 10) {
        const ratio = dist / lastPinchDist;
        targetScale = THREE.MathUtils.clamp(targetScale * ratio, 0.32, 1.35);
      }
      lastPinchDist = dist;
    }
  });

  const onPointerUp = (e) => {
    const wasSingleTap = pointers.size === 1 && !dragged;
    pointers.delete(e.pointerId);

    if (wasSingleTap) {
      const now = performance.now();
      const isDoubleTap = now - lastTapMs < 290;
      lastTapMs = now;

      if (arState === 'scanning') {
        // Instant manual tap-to-place on the scanned plane!
        if (!audioUnlocked) unmuteFromGesture(false);
        camera.updateMatrixWorld();
        const ndc = screenToNdc(e.clientX, e.clientY);
        const hit = tracker.raycastFloorPlane(camera, ndc.x, ndc.y, 0);
        placeAtWorldPoint(hit.point, { distance: hit.distance, fromTap: true });
      } else if (arState === 'placed') {
        if (isDoubleTap) {
          enterPlaneScan();
        } else if (!audioUnlocked || danceAudio.muted) {
          unmuteFromGesture(true);
        }
      } else if (arState === 'studio') {
        if (!audioUnlocked || danceAudio.muted) {
          unmuteFromGesture(true);
        }
      }
    }

    if (pointers.size === 1) {
      const [rem] = Array.from(pointers.values());
      lastSingle = { x: rem.x, y: rem.y };
      lastPinchDist = null;
    } else if (pointers.size === 0) {
      lastSingle = null;
      lastPinchDist = null;
      downPos = null;
    }
  };

  el.addEventListener('pointerup', onPointerUp);
  el.addEventListener('pointercancel', onPointerUp);

  el.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (arState === 'studio') {
        studioDist = THREE.MathUtils.clamp(studioDist + e.deltaY * 0.002, 1.5, 5.2);
      } else {
        const factor = e.deltaY > 0 ? 0.94 : 1.06;
        targetScale = THREE.MathUtils.clamp(targetScale * factor, 0.32, 1.35);
      }
    },
    { passive: false }
  );

  btnAudio.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleAudio();
  });
  btnRescan.addEventListener('click', (e) => {
    e.stopPropagation();
    if (cameraActive) enterPlaneScan();
  });
  btnBack.addEventListener('click', (e) => {
    e.stopPropagation();
    if (cameraActive) enterPlaneScan();
  });
  btnXr.addEventListener('click', (e) => {
    e.stopPropagation();
    startWebXr();
  });

  btnXrExit.addEventListener('click', () => xrSession?.end());
  btnXrAudio.addEventListener('click', () => toggleAudio());
  btnXrRescan.addEventListener('click', () => resetXrPlacement());
}

// ============================================================================
// 7. Main Real-Time Render Loop
// ============================================================================
const clock = new THREE.Clock();
const forwardTmp = new THREE.Vector3();
const centerTmp = new THREE.Vector3();

function animate() {
  if (xrSession) return;
  requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  // Master dance timeline: drives skeletal animation and keeps audio in sync.
  if (modelReady) {
    danceTime += dt;
    if (danceTime >= clipDuration) {
      danceTime -= clipDuration;
      if (!danceAudio.paused) {
        try {
          danceAudio.currentTime = danceTime;
        } catch {}
      }
    }
    if (mixer) mixer.setTime(danceTime);
    if (!danceAudio.paused) {
      const drift = danceAudio.currentTime - danceTime;
      if (drift > 0.28 || drift < -0.28) {
        try {
          danceAudio.currentTime = danceTime;
        } catch {}
      }
    }
  }

  if (arState === 'studio') {
    const camX = Math.sin(studioOrbitYaw) * Math.cos(studioOrbitPitch) * studioDist;
    const camY = Math.max(0.45, Math.sin(studioOrbitPitch) * studioDist + 0.72);
    const camZ = Math.cos(studioOrbitYaw) * Math.cos(studioOrbitPitch) * studioDist;
    camera.position.set(camX, camY, camZ);
    camera.lookAt(0, 0.82, 0);

    const smooth = 1 - Math.exp(-dt * 12);
    currentScale += (targetScale - currentScale) * smooth;
    anchor.scale.setScalar(currentScale);

    stageRingMat.opacity = 0.34 + 0.12 * Math.sin(elapsed * 2.8);
  } else if (cameraActive) {
    camera.position.set(0, EYE_HEIGHT, 0);
    tracker.applyToCamera(camera, dt);
    camera.updateMatrixWorld();

    // Require slight downward view angle when hardware IMU is active so ceilings don't auto-lock
    let allowAuto = true;
    if (tracker.sensorMode === 'imu') {
      forwardTmp.set(0, 0, -1).applyQuaternion(camera.quaternion);
      allowAuto = forwardTmp.y < -0.05;
    }

    const scan = scanner.update(camEl, { mirrored: false, allowAuto });

    if (arState === 'scanning') {
      const pct = Math.round(scan.progress * 100);
      scanFill.style.width = `${pct}%`;

      if (!allowAuto) {
        scanTitle.textContent = '请将镜头微微向下对准桌面或地面';
      } else if (pct < 35) {
        scanTitle.textContent = '正在扫描平面特征…';
      } else if (pct < 85) {
        scanTitle.textContent = `已识别平面特征 (${pct}%)，请保持稳定…`;
      } else {
        scanTitle.textContent = '即将锁定平面…';
      }

      // Glide 3D floor reticle along real horizontal plane y = 0
      const ndcX = scan.planeCentroid.x * 2 - 1;
      const ndcY = -(scan.planeCentroid.y * 2 - 1);
      const hit = tracker.raycastFloorPlane(camera, ndcX, ndcY, 0);
      reticleWorldPos.lerp(hit.point, 1 - Math.exp(-dt * 14));
      reticle.position.set(reticleWorldPos.x, 0, reticleWorldPos.z);

      // Subtle scanning reticle pulse
      const pulse = 1 + 0.08 * Math.sin(elapsed * 5.2);
      reticleOuter.scale.setScalar(pulse);
      reticleGrid.scale.setScalar(1 + 0.14 * Math.sin(elapsed * 3.1));

      if (scan.justLocked) {
        placeAtWorldPoint(reticleWorldPos, { distance: hit.distance });
      }
    } else if (arState === 'placed') {
      // Optical-flow fallback keeps subject locked to physical plane when IMU is unavailable
      if (scan.flowDelta && (scan.flowDelta.dx || scan.flowDelta.dy)) {
        tracker.feedVisualFlow(scan.flowDelta.dx, scan.flowDelta.dy, camera.fov, camera.aspect);
      }

      const smooth = 1 - Math.exp(-dt * 12);
      anchorPos.lerp(targetAnchorPos, smooth);
      anchor.position.copy(anchorPos);

      currentScale += (targetScale - currentScale) * smooth;

      // Smooth spring-in spawn animation on lock
      if (spawnProgress < 1) {
        spawnProgress = Math.min(1, spawnProgress + dt * 2.9);
      }
      const easeOut = 1 - Math.pow(1 - spawnProgress, 3);
      anchor.scale.setScalar(Math.max(0.01, currentScale * easeOut));

      // Lock ripple feedback
      if (rippleProgress < 1) {
        rippleProgress = Math.min(1, rippleProgress + dt * 1.9);
        rippleRing.scale.setScalar(1 + rippleProgress * 1.45);
        rippleMat.opacity = (1 - rippleProgress) * 0.72;
      } else {
        rippleMat.opacity = 0;
      }

      // Subtle alive anchor ring pulse on y = 0
      stageRingMat.opacity = 0.34 + 0.12 * Math.sin(elapsed * 3.2);

      // World-space orientation stays fixed (no billboarding): walking around the
      // fixed anchor or dragging horizontally reveals every side of the 3D model.
      let deltaYaw = targetYaw - currentYaw;
      while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
      while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
      currentYaw += deltaYaw * (1 - Math.exp(-dt * 12));
      figurePivot.rotation.y = currentYaw;

      // Offscreen guidance pill ONLY when user turns away from the fixed spot
      const nowMs = performance.now();
      if (nowMs - lastRadarMs > 140) {
        lastRadarMs = nowMs;
        centerTmp.set(anchorPos.x, BASE_SUBJECT_HEIGHT * 0.48 * currentScale, anchorPos.z);
        const guide = tracker.getOffscreenGuide(centerTmp, camera);
        if (guide.visible) {
          radarEl.classList.add('hidden');
        } else {
          radarText.textContent = guide.label;
          radarEl.classList.remove('hidden');
        }
      }
    }
  }

  renderer.render(scene, camera);
}

// ============================================================================
// 8. Resize, Lifecycle & Bootstrap
// ============================================================================
window.addEventListener('resize', () => {
  const w = glHost.clientWidth || window.innerWidth;
  const h = glHost.clientHeight || window.innerHeight;
  camera.fov = computeRealCameraFov(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  scanner.resize(w, h);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    danceAudio.pause();
  } else {
    if (cameraActive && camEl.paused) camEl.play().catch(() => {});
    if (audioUnlocked && !danceAudio.muted) ensureAudioPlaying();
  }
});

window.addEventListener('pagehide', () => {
  stopCamera();
  danceAudio.pause();
});

bindControls();
updateAudioButtons();
detectWebXrSupport();
loadDancerModel();
startCamera();
requestAnimationFrame(animate);
