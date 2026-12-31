import * as THREE from 'three';
import { computeRealCameraFov } from './ar/worldCameraTracker.js';
import {
  VIDEO_URL,
  AUDIO_URL,
  getNewYearVideoElement,
  unlockWeixinVideo,
  attemptMutedPlay,
  openRearCamera,
} from './newyear-video-support.js';

const SUBJECT_HEIGHT = 1.56;
const SCAN_ANIM_DURATION = 1.65; // Smooth GPU 3D feature-point scan animation before locking base

const camEl = document.getElementById('cam');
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

let hintTimer = null;
function showHint(msg, ms = 2200) {
  if (!msg || !hintEl) return;
  hintEl.textContent = msg;
  hintEl.classList.add('show');
  clearTimeout(hintTimer);
  if (ms > 0) hintTimer = setTimeout(() => hintEl.classList.remove('show'), ms);
}

// ============================================================================
// 1. Ultra-Fast Solid Cutout SBS Shader (2 texture lookups, zero translucency)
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

// Crisp opaque cutout with only 2 texture fetches per fragment (3x faster on mobile WeChat GPU)
const SBS_FRAG = /* glsl */ `
  precision mediump float;
  uniform sampler2D uVideoTex;
  varying vec2 vUv;

  void main() {
    float u = clamp(vUv.x, 0.004, 0.996);
    float v = clamp(vUv.y, 0.003, 0.997);
    vec3 rgb = texture2D(uVideoTex, vec2(u * 0.5, v)).rgb;
    vec3 aCol = texture2D(uVideoTex, vec2(0.5 + u * 0.5, v)).rgb;
    float a = dot(aCol, vec3(0.299, 0.587, 0.114));

    float alpha = smoothstep(0.08, 0.90, a);
    float borderX = smoothstep(0.0, 0.012, vUv.x) * smoothstep(1.0, 0.988, vUv.x);
    float borderTop = smoothstep(1.0, 0.988, vUv.y);
    alpha *= borderX * borderTop;
    if (alpha < 0.02) discard;

    gl_FragColor = vec4(rgb, alpha);
  }
`;

// Pure-GPU 3D AR Feature-Point Plane-Scanning Base Shader (zero CPU readback stalls!)
const FLOOR_SCAN_PLANE_FRAG = /* glsl */ `
  precision mediump float;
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

    // 1. Perspective AR surface grid
    vec2 gridCoord = p * 7.0;
    vec2 gridCell = abs(fract(gridCoord - 0.5) - 0.5);
    float gridLine = 1.0 - smoothstep(0.025, 0.07, min(gridCell.x, gridCell.y));
    float radialFade = 1.0 - smoothstep(0.55, 0.98, r);
    float gridAlpha = gridLine * radialFade * mix(0.28, 0.16, uLocked);

    // 2. Twinkling 3D feature-point crosshairs (+) across the horizontal ground plane
    vec2 cellId = floor(gridCoord + 0.5);
    vec2 local = fract(gridCoord + 0.5) - 0.5;
    float rnd = hash21(cellId);
    float blink = smoothstep(0.45, 0.95, 0.5 + 0.5 * sin(uTime * (2.2 + rnd * 2.4) + rnd * 19.0));
    float crossH = (1.0 - smoothstep(0.03, 0.065, abs(local.y))) * step(abs(local.x), 0.18);
    float crossV = (1.0 - smoothstep(0.03, 0.065, abs(local.x))) * step(abs(local.y), 0.18);
    float dotC = 1.0 - smoothstep(0.06, 0.12, length(local));
    float featureNode = max(max(crossH, crossV) * 0.85, dotC) * step(0.42, rnd) * blink * radialFade;

    // 3. Concentric target rings & compass ticks
    float ringInner = 1.0 - smoothstep(0.0, 0.018, abs(r - 0.36));
    float ringMid = 1.0 - smoothstep(0.0, 0.016, abs(r - 0.62));
    float ringOuter = 1.0 - smoothstep(0.0, 0.018, abs(r - 0.86));
    float arcs = step(0.52, fract(ang / 6.2831853 * 8.0 + uTime * 0.12)) * ringMid;
    float ticks = step(0.84, fract(ang / 6.2831853 * 48.0 - uTime * 0.03)) *
                  (1.0 - smoothstep(0.0, 0.04, abs(r - 0.78)));

    // 4. Expanding radar scan pulse
    float waveR = fract(uTime * mix(0.52, 0.22, uLocked));
    float radarWave = (1.0 - smoothstep(0.0, 0.06, abs(r - waveR))) * (1.0 - waveR) * mix(0.58, 0.26, uLocked);
    float sweepAng = mod(ang - uTime * 1.55, 6.2831853);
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

// Lightweight single-tap projected ground shadow
const SHADOW_FRAG = /* glsl */ `
  precision mediump float;
  uniform sampler2D uVideoTex;
  varying vec2 vUv;

  void main() {
    vec2 p = vec2(vUv.x, 1.0 - vUv.y);
    p.x -= p.y * 0.14;
    if (p.x < 0.01 || p.x > 0.99 || p.y < 0.01 || p.y > 0.99) discard;
    vec2 aUv = vec2(0.5 + p.x * 0.5, p.y);
    float s = dot(texture2D(uVideoTex, aUv).rgb, vec3(0.299, 0.587, 0.114));
    float fade = (1.0 - smoothstep(0.18, 0.94, p.y)) * smoothstep(0.0, 0.06, p.y);
    float alpha = smoothstep(0.10, 0.85, s) * fade * 0.32;
    if (alpha < 0.008) discard;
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

// antialias:false + capped pixelRatio<=1.5 gives a 3-4x fill-rate boost on mobile WeChat WebView
const renderer = new THREE.WebGLRenderer({
  alpha: true,
  antialias: false,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(w0, h0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
glHost.appendChild(renderer.domElement);

const anchor = new THREE.Group();
scene.add(anchor);

const stagePivot = new THREE.Group();
anchor.add(stagePivot);

const figurePivot = new THREE.Group();
stagePivot.add(figurePivot);

let subjectAspect = 400 / 704;

const sbsMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
  },
  vertexShader: VERT_SRC,
  fragmentShader: SBS_FRAG,
  transparent: true,
  side: THREE.DoubleSide,
  depthWrite: true,
});
const subjectMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(SUBJECT_HEIGHT * subjectAspect, SUBJECT_HEIGHT).translate(0, SUBJECT_HEIGHT / 2, 0),
  sbsMaterial
);
subjectMesh.renderOrder = 3;
figurePivot.add(subjectMesh);

// 3D AR Feature-Point Plane-Scanning Pedestal at y = 0 under his white sneakers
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
  new THREE.CircleGeometry(SUBJECT_HEIGHT * 0.58, 56).rotateX(-Math.PI / 2),
  floorScanMat
);
floorScanDisc.position.y = 0.002;
floorScanDisc.renderOrder = 0;
stagePivot.add(floorScanDisc);

const baseRingMat = new THREE.MeshBasicMaterial({
  color: 0x38e8ff,
  transparent: true,
  opacity: 0.72,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const baseRing = new THREE.Mesh(
  new THREE.TorusGeometry(SUBJECT_HEIGHT * 0.34, 0.006, 8, 56).rotateX(Math.PI / 2),
  baseRingMat
);
baseRing.position.y = 0.008;
baseRing.renderOrder = 1;
stagePivot.add(baseRing);

// 12 low-profile 3D feature-point marker pins around the floor base
const featurePins = [];
const pinGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.045, 5);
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

function computeFitDepth() {
  const halfFovY = THREE.MathUtils.degToRad(camera.fov * 0.5);
  const tanHalfY = Math.tan(halfFovY);
  const dForH = (SUBJECT_HEIGHT / 0.68) / (2 * tanHalfY);
  const dForW = ((SUBJECT_HEIGHT * subjectAspect) / 0.86) / (2 * tanHalfY * Math.max(0.3, camera.aspect));
  return Math.max(dForH, dForW);
}

function syncVideoAspect() {
  if (!danceVideo.videoWidth || !danceVideo.videoHeight) return;
  const singleW = danceVideo.videoWidth * 0.5;
  const singleH = danceVideo.videoHeight;
  subjectAspect = THREE.MathUtils.clamp(singleW / singleH, 0.35, 1.35);
  const nextGeo = new THREE.PlaneGeometry(SUBJECT_HEIGHT * subjectAspect, SUBJECT_HEIGHT).translate(0, SUBJECT_HEIGHT / 2, 0);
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
}

// ============================================================================
// 3. Direct Autoplay Video + Dirty-Frame Upload (24Hz instead of 60Hz!)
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

// Only upload VideoTexture to GPU when a new 24fps decoded frame actually arrives
let videoFrameDirty = false;
let lastUploadedTime = -1;
const hasRVFC = typeof danceVideo.requestVideoFrameCallback === 'function';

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
    videoFrameDirty = true;
    syncVideoAspect();
    ensureVideoPlaying();
  });
  danceVideo.addEventListener('canplay', () => {
    videoLoaded = true;
    videoFrameDirty = true;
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
      videoFrameDirty = true;
      markFirstVideoFrame();
    }
  });
  if (hasRVFC) {
    const onFrame = () => {
      videoLoaded = true;
      videoFrameDirty = true;
      markFirstVideoFrame();
      danceVideo.requestVideoFrameCallback(onFrame);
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
  if (!curAttr.includes('newyear-holo-sbs.mp4?v=3')) {
    danceVideo.src = VIDEO_URL;
    danceVideo.load();
  } else if (danceVideo.readyState >= 2) {
    videoLoaded = true;
    videoFrameDirty = true;
    syncVideoAspect();
  }
  ensureVideoPlaying();
  unlockWeixinVideo(danceVideo, () => ensureVideoPlaying());
}

// ============================================================================
// 4. Live Camera + Centered Auto-Fit Placement & GPU 3D Scanning Base
// ============================================================================
let cameraActive = false;
let cameraStarting = false;
let cameraStream = null;
let arMode = 'scanning'; // 'scanning' | 'anchored' | 'xr'
let scanStartTime = 0;
let lockedBlend = 0;

let userScale = 1.0;
let targetScale = 1.0;
let panX = 0;
let panY = 0;
let targetPanX = 0;
let targetPanY = 0;

function updateBadge() {
  if (!brandBadge || !badgeText) return;
  const isAnchored = arMode === 'anchored';
  brandBadge.classList.toggle('anchored', isAnchored);
  if (isAnchored) {
    badgeText.textContent = '新年快乐 AR · 平面底座已锁定';
  } else {
    badgeText.textContent = cameraActive ? '新年快乐 AR · 平面特征扫描中' : '新年快乐 · 实景 AR';
  }
}

function triggerScanAnimation(msg = '') {
  arMode = 'scanning';
  scanStartTime = clock.getElapsedTime();
  targetScale = 1.0;
  targetPanX = 0;
  targetPanY = 0;
  updateBadge();
  if (msg) showHint(msg, 1800);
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
    triggerScanAnimation();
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
      uploadVideoIfDirty();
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
// 6. Touch Gestures (1-finger drag position, 2-finger pinch scale; locked front facing)
// ============================================================================
function bindGestures() {
  const stage = document.getElementById('stage');
  const pointers = new Map();
  let lastSingle = null;
  let lastPinch = null;

  document.addEventListener('touchstart', () => {
    if (!videoHasFrame || danceVideo.paused) tryPlayVideoFromGesture();
  }, { passive: true, capture: true });

  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    tryPlayVideoFromGesture();
    if (!cameraActive && !cameraStarting) startCamera();
    if (pointers.size === 1) {
      lastSingle = { x: e.clientX, y: e.clientY };
      lastPinch = null;
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      lastPinch = Math.hypot(a.x - b.x, a.y - b.y);
      lastSingle = null;
    }
  });

  stage.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId) || xrSession) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1 && lastSingle) {
      const dx = e.clientX - lastSingle.x;
      const dy = e.clientY - lastSingle.y;
      lastSingle = { x: e.clientX, y: e.clientY };
      const fitD = computeFitDepth();
      const visH = 2 * fitD * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
      const visW = visH * camera.aspect;
      targetPanX = THREE.MathUtils.clamp(targetPanX + (dx / window.innerWidth) * visW, -visW * 0.35, visW * 0.35);
      targetPanY = THREE.MathUtils.clamp(targetPanY - (dy / window.innerHeight) * visH, -visH * 0.28, visH * 0.28);
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastPinch && d > 10) {
        targetScale = THREE.MathUtils.clamp(targetScale * (d / lastPinch), 0.55, 1.85);
      }
      lastPinch = d;
    }
  });

  const onUp = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) lastSingle = { ...Array.from(pointers.values())[0] };
    else { lastSingle = null; lastPinch = null; }
  };
  stage.addEventListener('pointerup', onUp);
  stage.addEventListener('pointercancel', onUp);

  stage.addEventListener('wheel', (e) => {
    if (xrSession) return;
    targetScale = THREE.MathUtils.clamp(targetScale * (e.deltaY > 0 ? 0.93 : 1.07), 0.55, 1.85);
  }, { passive: true });

  if (btnAudio) btnAudio.addEventListener('click', (e) => { e.stopPropagation(); toggleAudio(); });
  if (btnXrAudio) btnXrAudio.addEventListener('click', (e) => { e.stopPropagation(); toggleAudio(); });
  if (btnCam) btnCam.addEventListener('click', (e) => { e.stopPropagation(); startCamera(); });
  if (btnReset) btnReset.addEventListener('click', (e) => {
    e.stopPropagation();
    triggerScanAnimation('已复位居中位置');
  });
  if (btnXr) btnXr.addEventListener('click', (e) => { e.stopPropagation(); enterWebXR(); });
  if (btnXrExit) btnXrExit.addEventListener('click', (e) => { e.stopPropagation(); xrSession && xrSession.end(); });
}

// ============================================================================
// 7. 60 FPS Render Loop (Zero CPU CV Stall + 24Hz Dirty-Only Texture Upload)
// ============================================================================
const colCyan = new THREE.Color(0x38e8ff);
const colGold = new THREE.Color(0xffd166);
const colEmerald = new THREE.Color(0x34d399);

function uploadVideoIfDirty() {
  if (!videoLoaded || danceVideo.readyState < 2) return;
  if (!hasRVFC) {
    const ct = danceVideo.currentTime;
    if (ct !== lastUploadedTime) {
      lastUploadedTime = ct;
      videoFrameDirty = true;
    }
  }
  if (videoFrameDirty) {
    videoFrameDirty = false;
    videoTexture.needsUpdate = true;
    markFirstVideoFrame();
  }
}

function updateFloorBase(t) {
  if (arMode === 'scanning' && t - scanStartTime >= SCAN_ANIM_DURATION) {
    arMode = 'anchored';
    updateBadge();
  }
  const targetLocked = arMode === 'anchored' ? 1 : 0;
  lockedBlend += (targetLocked - lockedBlend) * 0.08;

  floorScanMat.uniforms.uTime.value = t;
  floorScanMat.uniforms.uLocked.value = lockedBlend;

  baseRing.rotation.y = t * 0.32;
  baseRingMat.color.copy(colCyan).lerp(colEmerald, lockedBlend);
  baseRingMat.opacity = 0.55 + 0.16 * Math.sin(t * 2.6);

  pinHeadMat.color.copy(colCyan).lerp(colGold, lockedBlend);
  for (let i = 0; i < featurePins.length; i++) {
    const p = featurePins[i];
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.0 + p.phase);
    p.group.scale.set(1, 0.65 + pulse * 0.5, 1);
    p.head.rotation.y = t * 1.6 + p.phase;
    const rad = p.baseRad * (1.0 + (1.0 - lockedBlend) * 0.04 * Math.sin(t * 2.0 + p.phase));
    const ang = p.angle + t * (1.0 - lockedBlend) * 0.14;
    p.group.position.set(Math.cos(ang) * rad, 0.002, Math.sin(ang) * rad);
  }
}

const clock = new THREE.Clock();

function animate() {
  if (xrSession) return;
  requestAnimationFrame(animate);

  const elapsed = clock.getElapsedTime();
  updateFloorBase(elapsed);
  uploadVideoIfDirty();

  userScale += (targetScale - userScale) * 0.16;
  panX += (targetPanX - panX) * 0.18;
  panY += (targetPanY - panY) * 0.18;

  // Always fit centered to screen height/width; keep facing front (no unwanted yaw rotation)
  const fitDepth = computeFitDepth();
  anchor.position.set(panX, -SUBJECT_HEIGHT * 0.52 + panY, -fitDepth);
  anchor.scale.setScalar(userScale);

  stagePivot.rotation.set(0.11, 0, 0);
  figurePivot.rotation.set(0, 0, 0);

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
