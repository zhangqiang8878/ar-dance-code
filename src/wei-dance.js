import * as THREE from 'three';
import { WorldCameraTracker, computeRealCameraFov } from './ar/worldCameraTracker.js';
import { VisualPlaneScanner } from './ar/planeScanner.js';
import {
  SCAN_TIMEOUT_MS,
  scanProgressAt,
  shouldTimeoutPlace,
  computeCameraAnchorScale,
  computeFloorHitFromCamera,
  computeXrViewerFallbackAnchor,
} from './ar/quickPlacement.js';

const VIDEO_URL = './videos/wei-dance-sbs.mp4';
const EYE_HEIGHT = 1.44;
const BASE_SUBJECT_HEIGHT = 1.62;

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
// 1. Side-by-Side Alpha-Split Video Texture & Hologram Shaders
// ============================================================================
const danceVideo = document.createElement('video');
danceVideo.crossOrigin = 'anonymous';
danceVideo.loop = true;
danceVideo.muted = true;
danceVideo.playsInline = true;
danceVideo.setAttribute('playsinline', '');
danceVideo.setAttribute('webkit-playsinline', '');
danceVideo.preload = 'auto';
danceVideo.style.cssText =
  'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;z-index:-1;';
document.body.appendChild(danceVideo);

const videoTexture = new THREE.VideoTexture(danceVideo);
videoTexture.minFilter = THREE.LinearFilter;
videoTexture.magFilter = THREE.LinearFilter;
videoTexture.colorSpace = THREE.SRGBColorSpace;
videoTexture.generateMipmaps = false;

const SBS_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SBS_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uVideoTex;
  uniform vec2 uTexelSize;
  uniform float uOpacity;

  varying vec2 vUv;

  float sampleAlpha(vec2 uv) {
    vec2 aUv = vec2(0.5 + clamp(uv.x, 0.003, 0.997) * 0.5, clamp(uv.y, 0.002, 0.998));
    vec3 c = texture2D(uVideoTex, aUv).rgb;
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    float u = clamp(vUv.x, 0.003, 0.997);
    vec2 rgbUv = vec2(u * 0.5, clamp(vUv.y, 0.002, 0.998));
    vec3 rgb = texture2D(uVideoTex, rgbUv).rgb;

    float a0 = sampleAlpha(vUv);
    float a1 = sampleAlpha(vUv + vec2(uTexelSize.x, 0.0));
    float a2 = sampleAlpha(vUv - vec2(uTexelSize.x, 0.0));
    float a3 = sampleAlpha(vUv + vec2(0.0, uTexelSize.y));
    float a4 = sampleAlpha(vUv - vec2(0.0, uTexelSize.y));
    float aAvg = (a0 * 2.5 + a1 + a2 + a3 + a4) / 6.5;

    float alpha = smoothstep(0.06, 0.94, aAvg);

    float borderX = smoothstep(0.0, 0.012, vUv.x) * smoothstep(1.0, 0.988, vUv.x);
    float borderTop = smoothstep(1.0, 0.988, vUv.y);
    alpha *= borderX * borderTop * uOpacity;

    if (alpha < 0.015) discard;

    float footContact = mix(0.92, 1.0, smoothstep(0.0, 0.035, vUv.y));
    rgb *= footContact;

    gl_FragColor = vec4(rgb, alpha);
  }
`;

const SHADOW_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uVideoTex;
  uniform float uShadowOpacity;

  varying vec2 vUv;

  float sampleMask(vec2 uv) {
    if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99) return 0.0;
    vec2 aUv = vec2(0.5 + uv.x * 0.5, uv.y);
    return dot(texture2D(uVideoTex, aUv).rgb, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    vec2 p = vec2(vUv.x, 1.0 - vUv.y);
    p.x -= p.y * 0.16;

    float blur = mix(0.004, 0.022, p.y);
    float s = sampleMask(p) * 2.0;
    s += sampleMask(p + vec2(blur, 0.0));
    s += sampleMask(p - vec2(blur, 0.0));
    s += sampleMask(p + vec2(0.0, blur));
    s += sampleMask(p - vec2(0.0, blur));
    s += sampleMask(p + vec2(blur, blur) * 0.7);
    s += sampleMask(p - vec2(blur, blur) * 0.7);
    s += sampleMask(p + vec2(blur, -blur) * 0.7);
    s += sampleMask(p - vec2(blur, -blur) * 0.7);
    s /= 10.0;

    float fade = (1.0 - smoothstep(0.18, 0.98, p.y)) * smoothstep(0.0, 0.05, p.y);
    float alpha = smoothstep(0.08, 0.85, s) * fade * uShadowOpacity;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(0.02, 0.03, 0.06, alpha);
  }
`;

// ============================================================================
// 2. Unified 3D World Scene (y = 0 floor plane in camera world coordinates)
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
renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
glHost.appendChild(renderer.domElement);

// --- 3D Floor Scanning Reticle FX (purely visual, never gates placement) ---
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

const reticleDisc = new THREE.GridHelper(1.3, 12, 0x38e8ff, 0x1d6f8c);
reticleDisc.position.y = 0.002;
reticleDisc.material.transparent = true;
reticleDisc.material.opacity = 0.22;
reticleDisc.material.depthWrite = false;

reticle.add(reticleOuter, reticleInner, reticleGrid, reticleDisc);

// --- Desktop Fallback Floor Grid (camera unavailable) ---
const fallbackFloor = new THREE.GridHelper(10, 20, 0x38e8ff, 0x1e293b);
fallbackFloor.material.opacity = 0.28;
fallbackFloor.material.transparent = true;
fallbackFloor.visible = false;
scene.add(fallbackFloor);

// --- World-Space Anchor: fixed position on the ground once placed ---
const anchor = new THREE.Group();
anchor.position.set(0, 0, -2.3);
anchor.visible = false;
scene.add(anchor);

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
  new THREE.PlaneGeometry(0.95, 0.55),
  new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(aoCanvas),
    transparent: true,
    depthWrite: false,
  })
);
contactShadow.rotation.x = -Math.PI / 2;
contactShadow.position.y = 0.002;
anchor.add(contactShadow);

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

const figurePivot = new THREE.Group();
anchor.add(figurePivot);

const sbsMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
    uTexelSize: { value: new THREE.Vector2(1 / 560, 1 / 864) },
    uOpacity: { value: 1.0 },
  },
  vertexShader: SBS_VERTEX_SHADER,
  fragmentShader: SBS_FRAGMENT_SHADER,
  transparent: true,
  side: THREE.DoubleSide,
  depthWrite: true,
});

const defaultAspect = 560 / 864;
const subjectGeo = new THREE.PlaneGeometry(BASE_SUBJECT_HEIGHT * defaultAspect, BASE_SUBJECT_HEIGHT);
subjectGeo.translate(0, BASE_SUBJECT_HEIGHT / 2, 0);
const subjectMesh = new THREE.Mesh(subjectGeo, sbsMaterial);
subjectMesh.renderOrder = 3;
figurePivot.add(subjectMesh);

const shadowMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
    uShadowOpacity: { value: 0.34 },
  },
  vertexShader: SBS_VERTEX_SHADER,
  fragmentShader: SHADOW_FRAGMENT_SHADER,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const castShadowGeo = new THREE.PlaneGeometry(
  BASE_SUBJECT_HEIGHT * defaultAspect * 1.08,
  BASE_SUBJECT_HEIGHT * 0.72
);
castShadowGeo.rotateX(-Math.PI / 2);
castShadowGeo.translate(0, 0.003, -BASE_SUBJECT_HEIGHT * 0.34);
const castShadowMesh = new THREE.Mesh(castShadowGeo, shadowMaterial);
castShadowMesh.renderOrder = 1;
figurePivot.add(castShadowMesh);

function syncVideoAspect() {
  if (!danceVideo.videoWidth || !danceVideo.videoHeight) return;
  const singleW = danceVideo.videoWidth * 0.5;
  const singleH = danceVideo.videoHeight;
  const aspect = THREE.MathUtils.clamp(singleW / singleH, 0.35, 1.4);

  sbsMaterial.uniforms.uTexelSize.value.set(1 / singleW, 1 / singleH);

  const newSubGeo = new THREE.PlaneGeometry(BASE_SUBJECT_HEIGHT * aspect, BASE_SUBJECT_HEIGHT);
  newSubGeo.translate(0, BASE_SUBJECT_HEIGHT / 2, 0);
  subjectMesh.geometry.dispose();
  subjectMesh.geometry = newSubGeo;

  const newShGeo = new THREE.PlaneGeometry(
    BASE_SUBJECT_HEIGHT * aspect * 1.08,
    BASE_SUBJECT_HEIGHT * 0.72
  );
  newShGeo.rotateX(-Math.PI / 2);
  newShGeo.translate(0, 0.003, -BASE_SUBJECT_HEIGHT * 0.34);
  castShadowMesh.geometry.dispose();
  castShadowMesh.geometry = newShGeo;
}

// ============================================================================
// 3. Video Loading & Original Soundtrack
// ============================================================================
let videoLoaded = false;
let audioUnlocked = false;

function updateAudioButtons() {
  const isMuted = danceVideo.muted;
  const label = isMuted ? '🔇 开声' : '🔊 静音';
  btnAudio.textContent = label;
  btnXrAudio.textContent = label;
  btnAudio.classList.toggle('accent', isMuted);
  btnXrAudio.classList.toggle('accent', isMuted);
}

async function ensureVideoPlaying() {
  if (!videoLoaded) return;
  if (danceVideo.paused) {
    try {
      await danceVideo.play();
    } catch {
      danceVideo.muted = true;
      updateAudioButtons();
      await danceVideo.play().catch(() => {});
    }
  }
}

function unmuteFromGesture(showFeedback = true) {
  if (!videoLoaded) return;
  danceVideo.muted = false;
  audioUnlocked = true;
  updateAudioButtons();
  ensureVideoPlaying();
  if (showFeedback) {
    showHint('已开启原声音乐', 1500);
  }
}

function toggleAudio() {
  danceVideo.muted = !danceVideo.muted;
  audioUnlocked = !danceVideo.muted;
  updateAudioButtons();
  ensureVideoPlaying();
}

function loadDanceVideo() {
  return new Promise((resolve) => {
    const onReady = () => {
      cleanup();
      videoLoaded = true;
      syncVideoAspect();
      spinnerEl.classList.add('hide');
      ensureVideoPlaying();
      resolve(true);
    };
    const onErr = () => {
      cleanup();
      spinnerEl.classList.add('hide');
      showHint('舞蹈视频加载失败，请刷新重试', 4000);
      resolve(false);
    };
    const cleanup = () => {
      danceVideo.removeEventListener('loadeddata', onReady);
      danceVideo.removeEventListener('error', onErr);
    };
    danceVideo.addEventListener('loadeddata', onReady);
    danceVideo.addEventListener('error', onErr);
    danceVideo.src = VIDEO_URL;
    danceVideo.load();
  });
}

// ============================================================================
// 4. Camera, 2s Visual Scan FX & Fixed Real-World Anchor
// ============================================================================
const tracker = new WorldCameraTracker();
tracker.enableRelativeHeading(true);
const scanner = new VisualPlaneScanner({ overlayCanvas: scanCanvas });
scanner.resize(w0, h0);

let stream = null;
let cameraActive = false;
let cameraStarting = false;
let imuRequested = false;

// State: 'idle' | 'scanning' | 'placed' | 'studio'
let arState = 'idle';
let scanStartedAt = 0;
let spawnProgress = 1;
let rippleProgress = 1;
let lastRadarMs = 0;

const reticleWorldPos = new THREE.Vector3(0, 0, -2.1);
const anchorPos = new THREE.Vector3(0, 0, -2.1);
const targetAnchorPos = new THREE.Vector3(0, 0, -2.1);
let currentScale = 0.85;
let targetScale = 0.85;
let currentYaw = 0;

let studioOrbitYaw = 0;
let studioOrbitPitch = 0.16;
let studioDist = 2.85;

function enterPlaneScan() {
  if (!cameraActive) return;
  arState = 'scanning';
  scanStartedAt = performance.now();
  anchor.visible = false;
  reticle.visible = true;
  radarEl.classList.add('hidden');
  topBarEl.classList.remove('show');
  hideHint();

  scanFill.style.width = '0%';
  scanTitle.textContent = '正在扫描平面…';
  scanSub.textContent = '2 秒内自动固定 · 轻点屏幕立即放置在实景中';
  scanHud.classList.add('show');

  camera.updateMatrixWorld();
  const initialHit = computeFloorHitFromCamera(camera, { ndcY: -0.22, floorY: 0 });
  reticleWorldPos.copy(initialHit.point);
  reticle.position.copy(reticleWorldPos);

  // Locked-mode optical flow keeps camera rotation tracking the real scene in both
  // scan and placed phases, while placement itself is driven by tap or the 2s timer.
  scanner.state = 'locked';
  scanner.lockFlash = 0;
  scanner.prevGray = null;
  scanner.prevFeatures = [];
  scanner.features = [];
  scanner.flowDelta = { dx: 0, dy: 0 };
  scanner.clearOverlay();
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
  targetScale = computeCameraAnchorScale(dist);
  currentScale = targetScale;

  currentYaw = Math.atan2(
    camera.position.x - worldPoint.x,
    camera.position.z - worldPoint.z
  );
  figurePivot.rotation.y = currentYaw;

  spawnProgress = 0;
  rippleProgress = 0;
  anchor.visible = true;
  fallbackFloor.visible = false;
  topBarEl.classList.add('show');

  scanner.state = 'locked';
  scanner.lockFlash = 0.55;
  ensureVideoPlaying();

  if (danceVideo.muted) {
    showHint('已固定在实景位置 · 轻点开声 · 拖动移位 · 双指缩放', 2800);
  } else if (fromTap) {
    showHint('已固定在点击位置 · 拖动移位 · 双指缩放', 2000);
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
  figurePivot.rotation.y = 0;
  spawnProgress = 1;
  rippleProgress = 1;
  anchor.visible = true;
  topBarEl.classList.add('show');
  showHint('未检测到摄像头 · 已进入 3D 预览（拖动旋转 / 滚轮缩放）', 3200);
  ensureVideoPlaying();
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
      showHint('轻点屏幕开启相机与平面扫描');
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
// 5. Optional WebXR 6DoF Mode (2s timeout fallback, non-required hit-test)
// ============================================================================
let xrSession = null;
let xrHitSource = null;
let xrRefSpace = null;
let xrPlaced = false;
let xrScanStartMs = null;
let xrLastHitPos = null;
let xrLastHitMs = 0;
const xrLastViewerMatrix = new THREE.Matrix4();
const xrCamWorldTmp = new THREE.Vector3();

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
  xrScanStartMs = null;
  xrLastHitPos = null;
  xrLastHitMs = 0;
  anchor.visible = false;
  reticle.visible = false;
  xrStatus.textContent = '扫描平面中… 2 秒内自动固定，轻点立即放置';
}

function placeInXr(p) {
  const xrCam = renderer.xr.getCamera();
  xrCam.getWorldPosition(xrCamWorldTmp);
  anchor.position.copy(p);
  const dist = Math.hypot(p.x - xrCamWorldTmp.x, p.z - xrCamWorldTmp.z);
  targetScale = computeCameraAnchorScale(dist, { factor: 0.42, min: 0.35, max: 1.0 });
  currentScale = targetScale;
  anchor.scale.setScalar(currentScale);
  currentYaw = Math.atan2(xrCamWorldTmp.x - p.x, xrCamWorldTmp.z - p.z);
  figurePivot.rotation.y = currentYaw;
  anchor.visible = true;
  reticle.visible = false;
  xrPlaced = true;
  xrStatus.textContent = '已固定在实景空间 · 可走动观看';
  ensureVideoPlaying();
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
      optionalFeatures: ['hit-test', 'local-floor', 'dom-overlay'],
      domOverlay: { root: xrOverlay },
    });

    xrSession = session;
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);

    xrRefSpace = await session.requestReferenceSpace('local');
    xrHitSource = null;
    try {
      const viewerSpace = await session.requestReferenceSpace('viewer');
      if (session.requestHitTestSource) {
        xrHitSource = await session.requestHitTestSource({ space: viewerSpace });
      }
    } catch {
      xrHitSource = null;
    }

    xrOverlay.classList.add('active');
    resetXrPlacement();
    ensureVideoPlaying();

    session.addEventListener('select', () => {
      if (!audioUnlocked) unmuteFromGesture(false);
      if (xrPlaced) return;
      if (reticle.visible) {
        const p = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
        placeInXr(p);
      } else {
        const { point } = computeXrViewerFallbackAnchor(xrLastViewerMatrix);
        placeInXr(point);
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

      xrLastViewerMatrix.fromArray(viewerPose.transform.matrix);
      if (xrScanStartMs === null) xrScanStartMs = time;

      if (!xrPlaced) {
        if (xrHitSource) {
          const results = frame.getHitTestResults(xrHitSource);
          const pose = results.length ? results[0].getPose(xrRefSpace) : null;
          if (pose) {
            reticle.visible = true;
            reticle.matrix.fromArray(pose.transform.matrix);
            if (!xrLastHitPos) xrLastHitPos = new THREE.Vector3();
            xrLastHitPos.setFromMatrixPosition(reticle.matrix);
            xrLastHitMs = time;
          } else {
            reticle.visible = false;
          }
        } else {
          reticle.visible = false;
        }

        if (shouldTimeoutPlace(time - xrScanStartMs)) {
          const target =
            xrLastHitPos && time - xrLastHitMs < 800
              ? xrLastHitPos
              : computeXrViewerFallbackAnchor(xrLastViewerMatrix).point;
          placeInXr(target);
        }
      }

      if (xrPlaced) {
        anchor.visible = true;
        const xrCam = renderer.xr.getCamera();
        xrCam.getWorldPosition(xrCamWorldTmp);
        const desiredYaw = Math.atan2(
          xrCamWorldTmp.x - anchor.position.x,
          xrCamWorldTmp.z - anchor.position.z
        );
        let deltaYaw = desiredYaw - currentYaw;
        while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
        while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
        currentYaw += deltaYaw * 0.12;
        figurePivot.rotation.y = currentYaw;
      }

      renderer.render(scene, camera);
    });
  } catch {
    showHint('当前设备暂不支持 6DoF WebXR，继续使用相机实景 AR', 2400);
    startCamera();
  }
}

// ============================================================================
// 6. Touch & Mouse Gestures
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
    ensureVideoPlaying();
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
        camera.updateMatrixWorld();
        const ndc = screenToNdc(e.clientX, e.clientY);
        const hit = tracker.raycastFloorPlane(camera, ndc.x, ndc.y, 0);
        if (hit.hitFloor) {
          targetAnchorPos.set(hit.point.x, 0, hit.point.z);
        }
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
        if (!audioUnlocked) unmuteFromGesture(false);
        camera.updateMatrixWorld();
        const ndc = screenToNdc(e.clientX, e.clientY);
        const hit = tracker.raycastFloorPlane(camera, ndc.x, ndc.y, 0);
        placeAtWorldPoint(hit.point, { distance: hit.distance, fromTap: true });
      } else if (arState === 'placed') {
        if (isDoubleTap) {
          enterPlaneScan();
        } else if (!audioUnlocked || danceVideo.muted) {
          unmuteFromGesture(true);
        } else {
          camera.updateMatrixWorld();
          const ndc = screenToNdc(e.clientX, e.clientY);
          const hit = tracker.raycastFloorPlane(camera, ndc.x, ndc.y, 0);
          if (hit.hitFloor) {
            targetAnchorPos.set(hit.point.x, 0, hit.point.z);
          }
        }
      } else if (arState === 'studio') {
        if (!audioUnlocked || danceVideo.muted) {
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
const centerTmp = new THREE.Vector3();

function animate() {
  if (xrSession) return;
  requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (arState === 'studio') {
    const camX = Math.sin(studioOrbitYaw) * Math.cos(studioOrbitPitch) * studioDist;
    const camY = Math.max(0.45, Math.sin(studioOrbitPitch) * studioDist + 0.72);
    const camZ = Math.cos(studioOrbitYaw) * Math.cos(studioOrbitPitch) * studioDist;
    camera.position.set(camX, camY, camZ);
    camera.lookAt(0, 0.82, 0);

    const smooth = 1 - Math.exp(-dt * 12);
    currentScale += (targetScale - currentScale) * smooth;
    anchor.scale.setScalar(currentScale);

    const desiredYaw = Math.atan2(camera.position.x - anchorPos.x, camera.position.z - anchorPos.z);
    figurePivot.rotation.y = desiredYaw;
    stageRingMat.opacity = 0.34 + 0.12 * Math.sin(elapsed * 2.8);
  } else if (cameraActive) {
    camera.position.set(0, EYE_HEIGHT, 0);
    tracker.applyToCamera(camera, dt);
    camera.updateMatrixWorld();

    // Visual-only optical flow mode: computes flowDelta continuously without
    // TextureStability gating, and keeps the 2D corner overlay clean.
    const scan = scanner.update(camEl, { mirrored: false, allowAuto: false });
    if (!tracker.imuReceived && scan.flowDelta && (scan.flowDelta.dx || scan.flowDelta.dy)) {
      tracker.feedVisualFlow(scan.flowDelta.dx, scan.flowDelta.dy, camera.fov, camera.aspect);
    }

    if (arState === 'scanning') {
      const elapsedMs = performance.now() - scanStartedAt;
      const pct = Math.round(scanProgressAt(elapsedMs) * 100);
      scanFill.style.width = `${pct}%`;
      scanTitle.textContent = elapsedMs < 800 ? '正在扫描平面…' : '正在锁定实景坐标…';

      const hit = computeFloorHitFromCamera(camera, { ndcY: -0.28, floorY: 0 });
      reticleWorldPos.lerp(hit.point, 1 - Math.exp(-dt * 14));
      reticle.position.set(reticleWorldPos.x, 0, reticleWorldPos.z);

      const pulse = 1 + 0.1 * Math.sin(elapsed * 6.5);
      reticleOuter.scale.setScalar(pulse);
      reticleGrid.scale.setScalar(1 + 0.16 * Math.sin(elapsed * 4.2));
      reticleDisc.rotation.y = elapsed * 1.1;
      reticleDisc.material.opacity = 0.16 + 0.1 * (0.5 + 0.5 * Math.sin(elapsed * 7.5));

      if (shouldTimeoutPlace(elapsedMs)) {
        // Hard 2s fallback: fix the dancer at a world-space point in front of the
        // camera's current real-world pose (never tracked to screen center).
        const defaultHit = computeFloorHitFromCamera(camera, { ndcY: -0.16, floorY: 0 });
        placeAtWorldPoint(defaultHit.point, { distance: defaultHit.distance });
      }
    } else if (arState === 'placed') {
      const smooth = 1 - Math.exp(-dt * 12);
      anchorPos.lerp(targetAnchorPos, smooth);
      anchor.position.copy(anchorPos);

      currentScale += (targetScale - currentScale) * smooth;

      if (spawnProgress < 1) {
        spawnProgress = Math.min(1, spawnProgress + dt * 2.9);
      }
      const easeOut = 1 - Math.pow(1 - spawnProgress, 3);
      anchor.scale.setScalar(Math.max(0.01, currentScale * easeOut));

      if (rippleProgress < 1) {
        rippleProgress = Math.min(1, rippleProgress + dt * 1.9);
        rippleRing.scale.setScalar(1 + rippleProgress * 1.45);
        rippleMat.opacity = (1 - rippleProgress) * 0.72;
      } else {
        rippleMat.opacity = 0;
      }

      stageRingMat.opacity = 0.34 + 0.12 * Math.sin(elapsed * 3.2);

      // Flat video faces viewer smoothly around its FIXED world anchor position.
      const desiredYaw = Math.atan2(
        camera.position.x - anchorPos.x,
        camera.position.z - anchorPos.z
      );
      let deltaYaw = desiredYaw - currentYaw;
      while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
      while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
      currentYaw += deltaYaw * (1 - Math.exp(-dt * 10));
      figurePivot.rotation.y = currentYaw;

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
    danceVideo.pause();
  } else {
    if (cameraActive && camEl.paused) camEl.play().catch(() => {});
    ensureVideoPlaying();
  }
});

window.addEventListener('pagehide', () => {
  stopCamera();
  danceVideo.pause();
});

bindControls();
updateAudioButtons();
detectWebXrSupport();
loadDanceVideo();
startCamera();
requestAnimationFrame(animate);
