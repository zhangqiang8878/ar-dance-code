import * as THREE from 'three';
import { computeRealCameraFov } from './ar/worldCameraTracker.js';
import { PhysicalAnchorTracker } from './ar/physicalAnchorTracker.js';
import {
  VIDEO_URL,
  AUDIO_URL,
  getNewYearVideoElement,
  unlockWeixinVideo,
  attemptMutedPlay,
  openRearCamera,
} from './newyear-video-support.js';

const SUBJECT_HEIGHT = 1.56;

const camEl = document.getElementById('cam');
const scanCanvas = document.getElementById('scan-canvas');
const scanCtx = scanCanvas ? scanCanvas.getContext('2d') : null;
const fallbackStage = document.getElementById('fallback-stage');
const glHost = document.getElementById('gl');
const spinnerEl = document.getElementById('spinner');
const brandBadge = document.getElementById('brand-badge');
const badgeText = document.getElementById('badge-text');
const btnAudio = document.getElementById('btn-audio');
const btnCam = document.getElementById('btn-cam');
const btnReset = document.getElementById('btn-reset');
const btnXr = document.getElementById('btn-xr');
const hintEl = document.getElementById('hint');
const gestureTip = document.getElementById('gesture-tip');

const xrOverlay = document.getElementById('xr-overlay');
const xrStatus = document.getElementById('xr-status');
const btnXrExit = document.getElementById('btn-xr-exit');
const btnXrAudio = document.getElementById('btn-xr-audio');

const lowPower =
  (typeof navigator !== 'undefined' && navigator.deviceMemory <= 4) ||
  (typeof navigator !== 'undefined' && navigator.hardwareConcurrency <= 4);

let hintTimer = null;
function showHint(msg, ms = 2400) {
  if (!msg || !hintEl) return;
  hintEl.textContent = msg;
  hintEl.classList.add('show');
  clearTimeout(hintTimer);
  if (ms > 0) hintTimer = setTimeout(() => hintEl.classList.remove('show'), ms);
}

// ============================================================================
// 1. Solid Cutout SBS Video Shader (100% opaque real person, zero translucency)
// ============================================================================
const danceVideo = getNewYearVideoElement();

const videoTexture = new THREE.VideoTexture(danceVideo);
videoTexture.minFilter = THREE.LinearFilter;
videoTexture.magFilter = THREE.LinearFilter;
videoTexture.colorSpace = THREE.SRGBColorSpace;
videoTexture.generateMipmaps = false;

const VERT_SRC = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Pure crisp solid cutout shader (same clean realism as Wei Dance 113c84e: no translucent ghosting or scanlines)
const SBS_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uVideoTex;
  uniform vec2 uTexelSize;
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

    float alpha = smoothstep(0.06, 0.92, aAvg);
    float borderX = smoothstep(0.0, 0.012, vUv.x) * smoothstep(1.0, 0.988, vUv.x);
    float borderTop = smoothstep(1.0, 0.988, vUv.y);
    alpha *= borderX * borderTop;
    if (alpha < 0.015) discard;

    gl_FragColor = vec4(rgb, alpha);
  }
`;

// 3D AR Feature-Point Plane-Scanning Base Shader on horizontal plane y = 0
const FLOOR_SCAN_PLANE_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uLocked;
  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float ang = atan(p.y, p.x);

    // 1. Perspective AR surface detection grid
    vec2 gridCoord = p * 7.0;
    vec2 gridCell = abs(fract(gridCoord - 0.5) - 0.5);
    float gridLine = 1.0 - smoothstep(0.02, 0.065, min(gridCell.x, gridCell.y));
    float radialFade = 1.0 - smoothstep(0.55, 0.98, r);
    float gridAlpha = gridLine * radialFade * mix(0.28, 0.16, uLocked);

    // 2. Twinkling 3D feature-point crosshairs (+) detected across the plane grid
    vec2 cellId = floor(gridCoord + 0.5);
    vec2 local = fract(gridCoord + 0.5) - 0.5;
    float rnd = hash21(cellId);
    float blink = smoothstep(0.45, 0.95, 0.5 + 0.5 * sin(uTime * (2.2 + rnd * 2.5) + rnd * 19.0));
    float crossH = (1.0 - smoothstep(0.025, 0.06, abs(local.y))) * step(abs(local.x), 0.18);
    float crossV = (1.0 - smoothstep(0.025, 0.06, abs(local.x))) * step(abs(local.y), 0.18);
    float dotC = 1.0 - smoothstep(0.06, 0.12, length(local));
    float featureNode = max(max(crossH, crossV) * 0.85, dotC) * step(0.42, rnd) * blink * radialFade;

    // 3. Concentric AR plane target rings & rotating compass ticks
    float ringInner = 1.0 - smoothstep(0.0, 0.016, abs(r - 0.36));
    float ringMid = 1.0 - smoothstep(0.0, 0.014, abs(r - 0.62));
    float ringOuter = 1.0 - smoothstep(0.0, 0.016, abs(r - 0.86));
    float arcs = step(0.52, fract(ang / 6.2831853 * 8.0 + uTime * 0.12)) * ringMid;
    float ticks = step(0.84, fract(ang / 6.2831853 * 48.0 - uTime * 0.03)) *
                  (1.0 - smoothstep(0.0, 0.038, abs(r - 0.78)));

    // 4. Radar sweep wave (active while scanning, calm breathing pulse once locked)
    float waveR = fract(uTime * mix(0.48, 0.22, uLocked));
    float radarWave = (1.0 - smoothstep(0.0, 0.055, abs(r - waveR))) * (1.0 - waveR) * mix(0.58, 0.26, uLocked);

    float sweepAng = mod(ang - uTime * 1.45, 6.2831853);
    float radarSector = smoothstep(1.2, 0.0, sweepAng) * radialFade * (1.0 - uLocked) * 0.22;

    float coreGlow = exp(-r * 3.8) * 0.22;

    vec3 scanCol = mix(vec3(0.18, 0.86, 1.0), vec3(1.0, 0.82, 0.34), smoothstep(0.25, 0.85, r));
    vec3 lockCol = mix(vec3(1.0, 0.80, 0.32), vec3(0.22, 0.90, 0.68), smoothstep(0.30, 0.90, r));
    vec3 baseCol = mix(scanCol, lockCol, uLocked);
    vec3 nodeCol = mix(vec3(0.95, 1.0, 1.0), vec3(1.0, 0.90, 0.45), rnd);

    float strength = coreGlow + gridAlpha + ringInner * 0.36 + ringMid * 0.18 + ringOuter * 0.28 +
                     arcs * 0.42 + ticks * 0.34 + radarWave + radarSector;
    vec3 finalCol = mix(baseCol, nodeCol, clamp(featureNode * 0.9, 0.0, 1.0));
    float alpha = clamp(strength + featureNode * 0.78, 0.0, 0.92);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(finalCol, alpha);
  }
`;

// Realistic projected ground shadow under white sneakers
const SHADOW_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uVideoTex;
  varying vec2 vUv;

  float sampleMask(vec2 uv) {
    if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99) return 0.0;
    vec2 aUv = vec2(0.5 + uv.x * 0.5, uv.y);
    return dot(texture2D(uVideoTex, aUv).rgb, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    vec2 p = vec2(vUv.x, 1.0 - vUv.y);
    p.x -= p.y * 0.14;
    float blur = mix(0.004, 0.02, p.y);
    float s = sampleMask(p) * 2.0;
    s += sampleMask(p + vec2(blur, 0.0)) + sampleMask(p - vec2(blur, 0.0));
    s += sampleMask(p + vec2(0.0, blur)) + sampleMask(p - vec2(0.0, blur));
    s /= 6.0;
    float fade = (1.0 - smoothstep(0.18, 0.96, p.y)) * smoothstep(0.0, 0.05, p.y);
    float alpha = smoothstep(0.08, 0.85, s) * fade * 0.34;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(0.02, 0.03, 0.06, alpha);
  }
`;

// ============================================================================
// 2. Scene, Solid Real-Person Cutout & 3D Feature-Point Plane Base
// ============================================================================
const scene = new THREE.Scene();
const w0 = window.innerWidth;
const h0 = window.innerHeight;
const camera = new THREE.PerspectiveCamera(computeRealCameraFov(w0, h0), w0 / h0, 0.05, 60);
camera.position.set(0, 0, 0);
camera.quaternion.identity();

const renderer = new THREE.WebGLRenderer({
  alpha: true,
  antialias: !lowPower,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.35 : 2));
renderer.setSize(w0, h0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
glHost.appendChild(renderer.domElement);

const anchor = new THREE.Group();
scene.add(anchor);

// Slight downward viewing tilt on the floor pedestal when unanchored so the 3D plane perspective is always clear
const stagePivot = new THREE.Group();
anchor.add(stagePivot);

const figurePivot = new THREE.Group();
stagePivot.add(figurePivot);

const initialAspect = 544 / 960;
const texelSize = { value: new THREE.Vector2(1 / 544, 1 / 960) };

// Solid opaque cutout plane (zero translucency / zero ghost overlays)
const sbsMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
    uTexelSize: texelSize,
  },
  vertexShader: VERT_SRC,
  fragmentShader: SBS_FRAG,
  transparent: true,
  side: THREE.DoubleSide,
  depthWrite: true,
});
const subjectMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(SUBJECT_HEIGHT * initialAspect, SUBJECT_HEIGHT).translate(0, SUBJECT_HEIGHT / 2, 0),
  sbsMaterial
);
subjectMesh.renderOrder = 3;
figurePivot.add(subjectMesh);

// 3D AR Feature-Point Plane-Scanning Pedestal at y = 0 under his sneakers
const floorScanMat = new THREE.ShaderMaterial({
  uniforms: {
    uTime: { value: 0 },
    uLocked: { value: 0 },
  },
  vertexShader: VERT_SRC,
  fragmentShader: FLOOR_SCAN_PLANE_FRAG,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const floorScanDisc = new THREE.Mesh(
  new THREE.CircleGeometry(SUBJECT_HEIGHT * 0.58, 72).rotateX(-Math.PI / 2),
  floorScanMat
);
floorScanDisc.position.y = 0.002;
floorScanDisc.renderOrder = 0;
stagePivot.add(floorScanDisc);

// Crisp 3D metallic perimeter ring sitting flat on the AR ground plane
const baseRingMat = new THREE.MeshBasicMaterial({
  color: 0x38e8ff,
  transparent: true,
  opacity: 0.72,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const baseRing = new THREE.Mesh(
  new THREE.TorusGeometry(SUBJECT_HEIGHT * 0.34, 0.006, 10, 72).rotateX(Math.PI / 2),
  baseRingMat
);
baseRing.position.y = 0.008;
baseRing.renderOrder = 1;
stagePivot.add(baseRing);

// Low-profile 3D feature-point marker pins around the horizontal ground base (strictly at floor level y = 0..0.05)
const featurePins = [];
const pinGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.045, 6);
const pinHeadGeo = new THREE.OctahedronGeometry(0.011, 0);
const pinMat = new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.85, depthWrite: false });
const pinHeadMat = new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.92, depthWrite: false });
const PIN_COUNT = 12;
for (let i = 0; i < PIN_COUNT; i++) {
  const g = new THREE.Group();
  const ang = (i / PIN_COUNT) * Math.PI * 2;
  const rad = SUBJECT_HEIGHT * (i % 2 === 0 ? 0.44 : 0.53);
  g.position.set(Math.cos(ang) * rad, 0.002, Math.sin(ang) * rad);
  const stem = new THREE.Mesh(pinGeo, pinMat);
  stem.position.y = 0.022;
  const head = new THREE.Mesh(pinHeadGeo, pinHeadMat);
  head.position.y = 0.05;
  g.add(stem, head);
  g.renderOrder = 1;
  stagePivot.add(g);
  featurePins.push({ group: g, head, phase: i * 0.52, baseRad: rad, angle: ang });
}

// Dynamic projected ground shadow
const shadowMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(SUBJECT_HEIGHT * 0.7, SUBJECT_HEIGHT * 0.5).rotateX(-Math.PI / 2),
  new THREE.ShaderMaterial({
    uniforms: { uVideoTex: { value: videoTexture } },
    vertexShader: VERT_SRC,
    fragmentShader: SHADOW_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
);
shadowMesh.position.set(0, 0.003, -SUBJECT_HEIGHT * 0.22);
shadowMesh.renderOrder = 1;
stagePivot.add(shadowMesh);

function syncVideoAspect() {
  if (!danceVideo.videoWidth || !danceVideo.videoHeight) return;
  const singleW = danceVideo.videoWidth * 0.5;
  const singleH = danceVideo.videoHeight;
  const aspect = THREE.MathUtils.clamp(singleW / singleH, 0.35, 1.35);
  texelSize.value.set(1 / singleW, 1 / singleH);
  const nextGeo = new THREE.PlaneGeometry(SUBJECT_HEIGHT * aspect, SUBJECT_HEIGHT).translate(0, SUBJECT_HEIGHT / 2, 0);
  subjectMesh.geometry.dispose();
  subjectMesh.geometry = nextGeo;
}

function resizeAll() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.fov = computeRealCameraFov(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  if (scanCanvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    scanCanvas.width = Math.round(w * dpr);
    scanCanvas.height = Math.round(h * dpr);
  }
}

// ============================================================================
// 3. Direct Autoplay Video + Separate Synced Audio (zero popup!)
// ============================================================================
const danceAudio = new Audio(AUDIO_URL);
danceAudio.preload = 'auto';
danceAudio.loop = true;
danceAudio.muted = true;
danceAudio.playsInline = true;
danceAudio.setAttribute('playsinline', '');

let videoLoaded = false;
let videoHasFrame = false;
let videoLoadFailed = false;
let audioUnlocked = false;
let videoLoadStartMs = Date.now();
let lastVideoUnlockAt = 0;

subjectMesh.visible = false;
shadowMesh.visible = false;

function updateAudioLabels() {
  const label = danceAudio.muted ? '🔇 开声' : '🔊 原声';
  if (btnAudio) btnAudio.textContent = label;
  if (btnXrAudio) btnXrAudio.textContent = label;
}

function syncAudioToVideo() {
  try {
    const dur = danceVideo.duration || danceAudio.duration || 6;
    danceAudio.currentTime = (danceVideo.currentTime || 0) % dur;
  } catch {}
}

function updateVideoDebug() {
  window.__NY_VIDEO_DEBUG__ = {
    renderPath: 'webgl2',
    url: danceVideo.currentSrc || danceVideo.src || VIDEO_URL,
    readyState: danceVideo.readyState,
    networkState: danceVideo.networkState,
    paused: danceVideo.paused,
    muted: danceVideo.muted,
    currentTime: Number((danceVideo.currentTime || 0).toFixed(2)),
    videoHasFrame,
    videoLoadFailed,
    arMode,
    waitedMs: Date.now() - videoLoadStartMs,
  };
}

function markFirstVideoFrame() {
  if (videoHasFrame) return;
  videoHasFrame = true;
  subjectMesh.visible = true;
  shadowMesh.visible = true;
  if (spinnerEl) spinnerEl.classList.add('hide');
  updateVideoDebug();
  if (gestureTip) {
    gestureTip.classList.add('show');
    setTimeout(() => gestureTip.classList.remove('show'), 4500);
  }
}

function tryPlayVideoFromGesture() {
  danceVideo.muted = true;
  danceVideo.defaultMuted = true;
  danceVideo.setAttribute('muted', '');
  if (videoLoadFailed) {
    videoLoadFailed = false;
    danceVideo.src = VIDEO_URL + '&r=' + Date.now();
    danceVideo.load();
  }
  const p = danceVideo.play();
  if (p && typeof p.catch === 'function') p.catch(() => {});
  if (Date.now() - lastVideoUnlockAt > 700) {
    lastVideoUnlockAt = Date.now();
    unlockWeixinVideo(danceVideo, () => {
      if (danceVideo.paused) attemptMutedPlay(danceVideo);
    });
  }
  if (audioUnlocked && !danceAudio.muted && danceAudio.paused) {
    syncAudioToVideo();
    danceAudio.play().catch(() => {});
  }
  updateVideoDebug();
}

async function ensureVideoPlaying() {
  if (videoLoadFailed) return;
  if (danceVideo.paused) {
    danceVideo.muted = true;
    danceVideo.setAttribute('muted', '');
    await attemptMutedPlay(danceVideo);
    if (danceVideo.paused) {
      unlockWeixinVideo(danceVideo, () => {
        if (danceVideo.paused) attemptMutedPlay(danceVideo);
      });
    }
  }
  updateVideoDebug();
}

function toggleAudio() {
  if (danceAudio.muted) {
    danceAudio.muted = false;
    audioUnlocked = true;
    syncAudioToVideo();
    danceAudio.play().catch(() => {
      danceAudio.muted = true;
      updateAudioLabels();
      showHint('音频播放受限，请再次轻点「开声」', 2200);
    });
  } else {
    danceAudio.muted = true;
    danceAudio.pause();
  }
  updateAudioLabels();
  showHint(danceAudio.muted ? '已静音' : '🎵 已开启新年祝福原声', 1600);
}

function loadDanceVideo() {
  videoLoadStartMs = Date.now();
  danceVideo.addEventListener('loadedmetadata', () => {
    syncVideoAspect();
    ensureVideoPlaying();
  });
  danceVideo.addEventListener('loadeddata', () => {
    videoLoaded = true;
    videoLoadFailed = false;
    syncVideoAspect();
    ensureVideoPlaying();
  });
  danceVideo.addEventListener('canplay', () => {
    videoLoaded = true;
    ensureVideoPlaying();
  });
  danceVideo.addEventListener('error', () => {
    videoLoadFailed = true;
    if (spinnerEl) spinnerEl.classList.add('hide');
    showHint('视频加载失败，轻点画面自动重试', 3000);
    updateVideoDebug();
  });
  for (const evt of ['playing', 'waiting', 'stalled', 'pause']) {
    danceVideo.addEventListener(evt, updateVideoDebug);
  }
  danceVideo.addEventListener('timeupdate', () => {
    if (danceVideo.currentTime > 0 && danceVideo.readyState >= 2) {
      videoLoaded = true;
      markFirstVideoFrame();
    }
  });
  if (typeof danceVideo.requestVideoFrameCallback === 'function') {
    const onFrame = () => {
      videoLoaded = true;
      markFirstVideoFrame();
      if (!videoHasFrame) danceVideo.requestVideoFrameCallback(onFrame);
    };
    danceVideo.requestVideoFrameCallback(onFrame);
  }
  document.addEventListener('WeixinJSBridgeReady', () => {
    unlockWeixinVideo(danceVideo, () => ensureVideoPlaying());
    ensureVideoPlaying();
    startCamera();
  }, false);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) ensureVideoPlaying();
  });

  const curAttr = danceVideo.getAttribute('src') || '';
  if (!curAttr.includes('newyear-holo-sbs.mp4?v=2')) {
    danceVideo.src = VIDEO_URL;
    danceVideo.load();
  } else if (danceVideo.readyState >= 2) {
    videoLoaded = true;
    syncVideoAspect();
  }
  ensureVideoPlaying();
  unlockWeixinVideo(danceVideo, () => ensureVideoPlaying());
}

// ============================================================================
// 4. Live Camera + Physical Feature-Point Plane Tracking (PhysicalAnchorTracker)
// ============================================================================
const tracker = new PhysicalAnchorTracker({ width: 160, height: 120 });
const raycaster = new THREE.Raycaster();
const tmpNdc = new THREE.Vector2();
const targetAnchorPos = new THREE.Vector3();

let cameraActive = false;
let cameraStarting = false;
let cameraStream = null;
let arMode = 'scanning'; // 'scanning' | 'anchored' | 'xr'
let lockedBlend = 0;

let userScale = 1.0;
let userYaw = 0;
let baseDepth = 2.6;
let curScreenX = 0.5;
let curScreenY = 0.78;
let targetScreenX = 0.5;
let targetScreenY = 0.78;
let curDepthScale = 1.0;
let targetDepthScale = 1.0;
let lastCvMs = 0;
let lastCornersForDraw = [];
let lastCandidateScreen = { x: 0.5, y: 0.76 };
let lastScanProgress = 0;

function pointToAnchorWorld(screenX01, screenY01, depth, out) {
  tmpNdc.set(screenX01 * 2 - 1, -(screenY01 * 2 - 1));
  raycaster.setFromCamera(tmpNdc, camera);
  return out.copy(raycaster.ray.origin).addScaledVector(raycaster.ray.direction, depth);
}

function computeBaseDepth(screenX01, screenY01) {
  pointToAnchorWorld(screenX01, screenY01, 1, targetAnchorPos);
  const dir = targetAnchorPos.clone().normalize();
  if (dir.y < -0.06) {
    const t = -1.25 / dir.y;
    if (t > 1.4 && t < 4.4) return t;
  }
  return 2.6;
}

function updateBadge() {
  if (!brandBadge || !badgeText) return;
  const isAnchored = arMode === 'anchored';
  brandBadge.classList.toggle('anchored', isAnchored);
  if (isAnchored) {
    badgeText.textContent = '新年快乐 AR · 已锁定实景平面';
    if (scanCtx) scanCtx.clearRect(0, 0, scanCanvas.width, scanCanvas.height);
  } else {
    badgeText.textContent = cameraActive ? '新年快乐 AR · 平面特征扫描中' : '新年快乐 · 实景 AR';
  }
}

function enterAnchored(result) {
  arMode = 'anchored';
  targetScreenX = curScreenX = result.screenX;
  targetScreenY = curScreenY = result.screenY;
  targetDepthScale = curDepthScale = 1;
  baseDepth = computeBaseDepth(result.screenX, result.screenY);
  pointToAnchorWorld(curScreenX, curScreenY, baseDepth, anchor.position);
  updateBadge();
  ensureVideoPlaying();
  showHint('已锁定实景平面特征 · 轻点可换位置', 2200);
}

function enterScanning(hintMsg = '') {
  arMode = 'scanning';
  tracker.startScan();
  updateBadge();
  if (hintMsg) showHint(hintMsg, 2400);
}

function drawFeatureOverlay(scanRes) {
  if (!scanCtx || !scanCanvas) return;
  const W = scanCanvas.width;
  const H = scanCanvas.height;
  scanCtx.clearRect(0, 0, W, H);
  if (!cameraActive || arMode !== 'scanning') return;

  // Focus feature-point visualization primarily in the lower 60% floor/table region so his face stays clean
  const corners = (scanRes.corners || lastCornersForDraw)
    .map((c) => ({ x: (c.x / tracker.cw) * W, y: (c.y / tracker.ch) * H }))
    .filter((p) => p.y > H * 0.42)
    .slice(0, 42);

  scanCtx.lineWidth = Math.max(1, W * 0.0018);
  const maxDist = Math.min(W, H) * 0.16;
  for (let i = 0; i < corners.length; i++) {
    for (let j = i + 1; j < corners.length; j++) {
      const d = Math.hypot(corners[i].x - corners[j].x, corners[i].y - corners[j].y);
      if (d < maxDist && d > 10) {
        scanCtx.strokeStyle = `rgba(56,232,255,${((1 - d / maxDist) * 0.24).toFixed(2)})`;
        scanCtx.beginPath();
        scanCtx.moveTo(corners[i].x, corners[i].y);
        scanCtx.lineTo(corners[j].x, corners[j].y);
        scanCtx.stroke();
      }
    }
  }
  for (const p of corners) {
    scanCtx.fillStyle = 'rgba(255,214,102,0.88)';
    scanCtx.beginPath();
    scanCtx.arc(p.x, p.y, Math.max(2.2, W * 0.0048), 0, Math.PI * 2);
    scanCtx.fill();
  }

  // Subtle scanning progress arc at candidate feature cluster
  const cx = (scanRes.candidateScreen?.x ?? lastCandidateScreen.x) * W;
  const cy = (scanRes.candidateScreen?.y ?? lastCandidateScreen.y) * H;
  const r = Math.min(W, H) * 0.058;
  const prog = scanRes.progress ?? lastScanProgress;
  if (prog > 0.05) {
    scanCtx.strokeStyle = 'rgba(56,232,255,0.45)';
    scanCtx.lineWidth = Math.max(1.8, W * 0.004);
    scanCtx.beginPath();
    scanCtx.arc(cx, cy, r, 0, Math.PI * 2);
    scanCtx.stroke();

    scanCtx.strokeStyle = 'rgba(52,211,153,0.92)';
    scanCtx.beginPath();
    scanCtx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
    scanCtx.stroke();
  }
}

function tryLockAtScreen(sx, sy, { manual = true } = {}) {
  if (!cameraActive) {
    startCamera();
    return;
  }
  const okCapture = tracker.captureFromVideo(camEl, window.innerWidth, window.innerHeight);
  if (!okCapture) return;
  const res = tracker.lockWithGray(tracker.gray, manual ? sx : null, manual ? sy : null, performance.now());
  if (res.ok) {
    enterAnchored(res);
  } else if (manual) {
    showHint('该区域纹理较弱，请对准桌面或地面图案轻点锚定', 2200);
  }
}

function processVisionTick(nowMs) {
  if (!cameraActive || xrSession) return;
  if (nowMs - lastCvMs < 48) return;
  lastCvMs = nowMs;

  const ok = tracker.captureFromVideo(camEl, window.innerWidth, window.innerHeight);
  if (!ok) return;

  if (arMode === 'scanning') {
    const res = tracker.updateScanWithGray(tracker.gray, performance.now());
    lastCornersForDraw = res.corners;
    lastCandidateScreen = res.candidateScreen;
    lastScanProgress = res.progress;
    drawFeatureOverlay(res);
    if (res.ready) {
      const lockRes = tracker.lockWithGray(tracker.gray, null, null, performance.now());
      if (lockRes.ok) enterAnchored(lockRes);
    }
  } else if (arMode === 'anchored') {
    const tr = tracker.trackWithGray(tracker.gray, performance.now());
    if (tr.state === 'lost') {
      enterScanning('原物理位置离开视野，重新扫描特征点…');
    } else if (tr.state === 'tracking') {
      targetScreenX = tr.screenX;
      targetScreenY = tr.screenY;
      targetDepthScale = tr.depthScale;
    }
  }
}

async function startCamera() {
  if (cameraActive || cameraStarting) return;
  cameraStarting = true;
  const res = await openRearCamera(camEl);
  cameraStarting = false;
  if (res.ok) {
    cameraActive = true;
    cameraStream = res.stream;
    camEl.classList.add('live');
    if (fallbackStage) fallbackStage.classList.remove('show');
    if (btnCam) btnCam.classList.add('hidden');
    enterScanning();
  } else {
    cameraActive = false;
    if (fallbackStage) fallbackStage.classList.add('show');
    if (btnCam) btnCam.classList.remove('hidden');
    updateBadge();
    showHint(res.reason, 2600);
  }
}

function stopCamera() {
  if (cameraStream) {
    for (const t of cameraStream.getTracks()) t.stop();
    cameraStream = null;
  }
  camEl.srcObject = null;
  camEl.classList.remove('live');
  cameraActive = false;
}

// ============================================================================
// 5. Optional Native WebXR SLAM
// ============================================================================
let xrSession = null;
async function checkWebXR() {
  if (!navigator.xr || !btnXr) return;
  try {
    const ok = await navigator.xr.isSessionSupported('immersive-ar');
    if (ok) btnXr.classList.remove('hidden');
  } catch {}
}

async function enterWebXR() {
  if (!navigator.xr || xrSession) return;
  try {
    stopCamera();
    const session = await navigator.xr.requestSession('immersive-ar', {
      optionalFeatures: ['dom-overlay', 'local-floor'],
      domOverlay: xrOverlay ? { root: xrOverlay } : undefined,
    });
    xrSession = session;
    arMode = 'xr';
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);
    if (xrOverlay) xrOverlay.classList.add('active');
    if (xrStatus) xrStatus.textContent = '真人新年祝福已置于实景空间';
    anchor.position.set(0, -0.75, -1.8);
    anchor.scale.setScalar(0.85);
    stagePivot.rotation.set(0, 0, 0);

    session.addEventListener('end', () => {
      xrSession = null;
      arMode = 'scanning';
      renderer.xr.enabled = false;
      renderer.setAnimationLoop(null);
      if (xrOverlay) xrOverlay.classList.remove('active');
      startCamera();
      requestAnimationFrame(animate);
    });

    renderer.setAnimationLoop((time) => {
      updateFloorBase(time * 0.001);
      if (videoLoaded && danceVideo.readyState >= 2) {
        videoTexture.needsUpdate = true;
        markFirstVideoFrame();
      }
      renderer.render(scene, camera);
    });
  } catch {
    xrSession = null;
    arMode = 'scanning';
    renderer.xr.enabled = false;
    if (xrOverlay) xrOverlay.classList.remove('active');
    startCamera();
  }
}

// ============================================================================
// 6. Touch Gestures (tap to anchor, 1-finger yaw rotate, 2-finger pinch scale)
// ============================================================================
function bindGestures() {
  const stage = document.getElementById('stage');
  const pointers = new Map();
  let downPos = null;
  let dragged = false;
  let lastSingle = null;
  let lastPinch = null;

  document.addEventListener('touchstart', () => {
    if (!videoHasFrame || danceVideo.paused) tryPlayVideoFromGesture();
  }, { passive: true, capture: true });

  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    tryPlayVideoFromGesture();
    if (pointers.size === 1) {
      downPos = { x: e.clientX, y: e.clientY };
      dragged = false;
      lastSingle = { x: e.clientX, y: e.clientY };
      lastPinch = null;
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      lastPinch = Math.hypot(a.x - b.x, a.y - b.y);
      dragged = true;
    }
  });

  stage.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId) || xrSession) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1 && lastSingle) {
      const dx = e.clientX - lastSingle.x;
      lastSingle = { x: e.clientX, y: e.clientY };
      if (downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 12) dragged = true;
      if (dragged) {
        userYaw = THREE.MathUtils.clamp(userYaw + dx * 0.0085, -1.0, 1.0);
      }
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastPinch && d > 10) {
        userScale = THREE.MathUtils.clamp(userScale * (d / lastPinch), 0.45, 2.2);
      }
      lastPinch = d;
    }
  });

  const onUp = (e) => {
    const isTap = pointers.size === 1 && !dragged && arMode !== 'xr';
    pointers.delete(e.pointerId);
    if (isTap) {
      if (!cameraActive) {
        startCamera();
      } else {
        const sx = Math.min(0.94, Math.max(0.06, e.clientX / window.innerWidth));
        const sy = Math.min(0.92, Math.max(0.18, e.clientY / window.innerHeight));
        tryLockAtScreen(sx, sy, { manual: true });
      }
    }
    if (pointers.size === 1) lastSingle = Array.from(pointers.values())[0];
    else { lastSingle = null; lastPinch = null; downPos = null; }
  };
  stage.addEventListener('pointerup', onUp);
  stage.addEventListener('pointercancel', onUp);

  stage.addEventListener('wheel', (e) => {
    if (xrSession) return;
    userScale = THREE.MathUtils.clamp(userScale * (e.deltaY > 0 ? 0.93 : 1.07), 0.45, 2.2);
  }, { passive: true });

  if (btnAudio) btnAudio.addEventListener('click', (e) => { e.stopPropagation(); toggleAudio(); });
  if (btnXrAudio) btnXrAudio.addEventListener('click', (e) => { e.stopPropagation(); toggleAudio(); });
  if (btnCam) btnCam.addEventListener('click', (e) => { e.stopPropagation(); startCamera(); });
  if (btnReset) btnReset.addEventListener('click', (e) => {
    e.stopPropagation();
    userYaw = 0;
    userScale = 1.0;
    enterScanning('已重置 · 正在重新扫描实景平面特征…');
  });
  if (btnXr) btnXr.addEventListener('click', (e) => { e.stopPropagation(); enterWebXR(); });
  if (btnXrExit) btnXrExit.addEventListener('click', (e) => { e.stopPropagation(); xrSession && xrSession.end(); });
}

// ============================================================================
// 7. 3D Floor Feature-Point Base Animation & Render Loop
// ============================================================================
const colCyan = new THREE.Color(0x38e8ff);
const colGold = new THREE.Color(0xffd166);
const colEmerald = new THREE.Color(0x34d399);

function updateFloorBase(t) {
  const targetLocked = arMode === 'anchored' ? 1 : 0;
  lockedBlend += (targetLocked - lockedBlend) * 0.1;

  floorScanMat.uniforms.uTime.value = t;
  floorScanMat.uniforms.uLocked.value = lockedBlend;

  baseRing.rotation.y = t * 0.32;
  baseRingMat.color.copy(colCyan).lerp(colEmerald, lockedBlend);
  baseRingMat.opacity = 0.55 + 0.18 * Math.sin(t * 2.8);

  // Subtle breathing scan pulse on the 12 low-profile 3D ground feature pins
  pinHeadMat.color.copy(colCyan).lerp(colGold, lockedBlend);
  for (let i = 0; i < featurePins.length; i++) {
    const p = featurePins[i];
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.1 + p.phase);
    const s = 0.65 + pulse * 0.55;
    p.group.scale.set(1, s, 1);
    p.head.rotation.y = t * 1.8 + p.phase;
    const rad = p.baseRad * (1.0 + (1.0 - lockedBlend) * 0.04 * Math.sin(t * 2.0 + p.phase));
    const ang = p.angle + t * (1.0 - lockedBlend) * 0.14;
    p.group.position.set(Math.cos(ang) * rad, 0.002, Math.sin(ang) * rad);
  }
}

const clock = new THREE.Clock();

function animate(nowMs) {
  if (xrSession) return;
  requestAnimationFrame(animate);

  const elapsed = clock.getElapsedTime();
  updateFloorBase(elapsed);
  processVisionTick(nowMs || performance.now());

  if (videoLoaded && danceVideo.readyState >= 2 && !danceVideo.paused) {
    videoTexture.needsUpdate = true;
    markFirstVideoFrame();
  }

  if (arMode === 'anchored') {
    curScreenX += (targetScreenX - curScreenX) * 0.28;
    curScreenY += (targetScreenY - curScreenY) * 0.28;
    curDepthScale += (targetDepthScale - curDepthScale) * 0.22;
    pointToAnchorWorld(curScreenX, curScreenY, baseDepth, targetAnchorPos);
    anchor.position.lerp(targetAnchorPos, 0.35);
    anchor.scale.setScalar(THREE.MathUtils.clamp(userScale * curDepthScale, 0.35, 3.2));
  } else {
    // Immediate natural standing placement in lower-center of camera frame while scanning floor features
    const isLandscape = window.innerWidth > window.innerHeight;
    const restY = isLandscape ? -0.82 : -0.88;
    const restZ = isLandscape ? -2.35 : -2.6;
    targetAnchorPos.set(0, restY, restZ);
    anchor.position.lerp(targetAnchorPos, 0.18);
    anchor.scale.setScalar(userScale);
  }

  // Slight tilt on the floor pedestal so 3D plane perspective is clearly visible beneath his shoes
  stagePivot.rotation.x = 0.12;
  figurePivot.rotation.y = userYaw;

  renderer.render(scene, camera);
}

window.addEventListener('resize', resizeAll);
resizeAll();
updateAudioLabels();
updateBadge();
bindGestures();
loadDanceVideo();
startCamera();
checkWebXR();
requestAnimationFrame(animate);

const watchdog = setInterval(() => {
  if (videoHasFrame) {
    clearInterval(watchdog);
    return;
  }
  updateVideoDebug();
  if (danceVideo.paused) ensureVideoPlaying();
}, 400);
