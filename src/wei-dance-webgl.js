import * as THREE from 'three';
import { computeRealCameraFov } from './ar/worldCameraTracker.js';
import { PhysicalAnchorTracker } from './ar/physicalAnchorTracker.js';
import {
  VIDEO_URL,
  AUDIO_URL,
  getWeiVideoElement,
  unlockWeixinVideo,
  attemptMutedPlay,
} from './wei-video-support.js';

const SUBJECT_HEIGHT = 1.5; // World units of hologram figure height

const camEl = document.getElementById('cam');
const scanCanvas = document.getElementById('scan-canvas');
const fallbackGrid = document.getElementById('fallback-grid');
const glHost = document.getElementById('gl');
const spinnerEl = document.getElementById('spinner');
const posterLoader = document.getElementById('poster-loader');
const posterStatus = document.getElementById('poster-status');
const btnTapPlay = document.getElementById('btn-tap-play');
const lockBadge = document.getElementById('lock-badge');
const lockText = document.getElementById('lock-text');
const btnAudio = document.getElementById('btn-audio');
const btnRescan = document.getElementById('btn-rescan');
const btnXr = document.getElementById('btn-xr');
const scanHud = document.getElementById('scan-hud');
const scanTitle = document.getElementById('scan-title');
const scanFill = document.getElementById('scan-fill');
const scanSub = document.getElementById('scan-sub');
const hintEl = document.getElementById('hint');

const xrOverlay = document.getElementById('xr-overlay');
const xrStatus = document.getElementById('xr-status');
const btnXrExit = document.getElementById('btn-xr-exit');
const btnXrAudio = document.getElementById('btn-xr-audio');
const btnXrRescan = document.getElementById('btn-xr-rescan');

const lowPower =
  (typeof navigator !== 'undefined' && navigator.deviceMemory <= 4) ||
  (typeof navigator !== 'undefined' && navigator.hardwareConcurrency <= 4);

let hintTimer = null;
function showHint(msg, ms = 2400) {
  if (!msg) return;
  hintEl.textContent = msg;
  hintEl.classList.add('show');
  clearTimeout(hintTimer);
  if (ms > 0) hintTimer = setTimeout(() => hintEl.classList.remove('show'), ms);
}

// ============================================================================
// 1. SBS Alpha-Split Hologram Video & Shaders
// ============================================================================
const danceVideo = getWeiVideoElement();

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

const SBS_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uVideoTex;
  uniform vec2 uTexelSize;
  uniform float uTime;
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
    alpha *= borderX * borderTop;
    if (alpha < 0.015) discard;

    // Cyan hologram rim + subtle scanlines; face/clothing RGB stays natural so he still looks like himself
    float o1 = sampleAlpha(vUv + vec2(0.0075, 0.0));
    float o2 = sampleAlpha(vUv - vec2(0.0075, 0.0));
    float o3 = sampleAlpha(vUv + vec2(0.0, 0.0075));
    float o4 = sampleAlpha(vUv - vec2(0.0, 0.0075));
    float aOuter = (o1 + o2 + o3 + o4) * 0.25;
    float rim = smoothstep(0.02, 0.42, aAvg - aOuter);
    vec3 holo = vec3(0.18, 0.88, 1.0);
    float scan = sin(vUv.y * 620.0);
    float sweepPos = 1.0 - fract(uTime * 0.11);
    float band = smoothstep(0.05, 0.0, abs(vUv.y - sweepPos));
    vec3 col = rgb;
    col += holo * rim * 0.34;
    col += holo * scan * 0.018;
    col += holo * band * 0.075;
    col *= 1.0 + band * 0.05;

    gl_FragColor = vec4(col, alpha);
  }
`;

const AURA_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uVideoTex;
  uniform float uTime;
  varying vec2 vUv;

  float sampleAlpha(vec2 uv) {
    vec2 aUv = vec2(0.5 + clamp(uv.x, 0.003, 0.997) * 0.5, clamp(uv.y, 0.002, 0.998));
    vec3 c = texture2D(uVideoTex, aUv).rgb;
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    float sum = sampleAlpha(vUv) * 1.5;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      vec2 dir = vec2(cos(a), sin(a) * 1.55);
      sum += sampleAlpha(vUv + dir * 0.018) * 0.8;
      sum += sampleAlpha(vUv + dir * 0.034) * 0.35;
    }
    float glow = smoothstep(0.045, 0.55, sum / 10.7);
    float shimmer = 0.82 + 0.18 * sin(uTime * 3.1 + vUv.y * 14.0);
    vec3 col = mix(vec3(0.06, 0.62, 1.0), vec3(0.35, 1.0, 0.92), clamp(vUv.y * 1.1, 0.0, 1.0));
    gl_FragColor = vec4(col, glow * 0.5 * shimmer);
  }
`;

const FLOOR_GLOW_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float ang = atan(p.y, p.x);
    float disc = exp(-r * 3.4) * 0.3;
    float ring1 = 1.0 - smoothstep(0.0, 0.018, abs(r - 0.58));
    float ring2 = 1.0 - smoothstep(0.0, 0.012, abs(r - 0.78));
    float ring3 = 1.0 - smoothstep(0.0, 0.02, abs(r - 0.38));
    float arcs1 = step(0.55, fract(ang / 6.2831853 * 12.0 + uTime * 0.06)) * ring1;
    float arcs2 = step(0.6, fract(ang / 6.2831853 * 24.0 - uTime * 0.11)) * ring2;
    float ticks = step(0.86, fract(ang / 6.2831853 * 48.0)) * (1.0 - smoothstep(0.0, 0.05, abs(r - 0.92)));
    float glow = disc + ring1 * 0.12 + ring2 * 0.16 + ring3 * 0.2 + arcs1 * 0.28 + arcs2 * 0.3 + ticks * 0.25;
    vec3 col = mix(vec3(0.10, 0.72, 1.0), vec3(0.35, 1.0, 0.86), 0.5 + 0.5 * sin(ang * 2.0 + uTime));
    float pulse = 0.88 + 0.12 * sin(uTime * 2.6);
    gl_FragColor = vec4(col, glow * pulse * 0.95);
  }
`;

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
    float fade = (1.0 - smoothstep(0.18, 0.98, p.y)) * smoothstep(0.0, 0.05, p.y);
    float alpha = smoothstep(0.08, 0.85, s) * fade * 0.32;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(0.02, 0.03, 0.06, alpha);
  }
`;

// ============================================================================
// 2. Scene & Hologram Anchor (camera at origin; anchor placed on ray of tracked pixel)
// ============================================================================
const scene = new THREE.Scene();
const w0 = window.innerWidth, h0 = window.innerHeight;
const camera = new THREE.PerspectiveCamera(computeRealCameraFov(w0, h0), w0 / h0, 0.05, 60);
camera.position.set(0, 0, 0);
camera.quaternion.identity();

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

const anchor = new THREE.Group();
anchor.visible = true;
scene.add(anchor);

const figurePivot = new THREE.Group();
anchor.add(figurePivot);

const texelSize = { value: new THREE.Vector2(1 / 656, 1 / 1024) };
const sbsMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
    uTexelSize: texelSize,
    uTime: { value: 0 },
  },
  vertexShader: VERT_SRC,
  fragmentShader: SBS_FRAG,
  transparent: true,
  side: THREE.DoubleSide,
  depthWrite: true,
});
const subjectMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(SUBJECT_HEIGHT * (656 / 1024), SUBJECT_HEIGHT).translate(0, SUBJECT_HEIGHT / 2, 0),
  sbsMaterial
);
subjectMesh.renderOrder = 3;
figurePivot.add(subjectMesh);

const auraMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
    uTime: { value: 0 },
  },
  vertexShader: VERT_SRC,
  fragmentShader: AURA_FRAG,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const auraMesh = new THREE.Mesh(subjectMesh.geometry.clone(), auraMaterial);
auraMesh.position.z = -0.006;
auraMesh.renderOrder = 2;
figurePivot.add(auraMesh);

const floorGlowMat = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 } },
  vertexShader: VERT_SRC,
  fragmentShader: FLOOR_GLOW_FRAG,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const floorGlow = new THREE.Mesh(
  new THREE.CircleGeometry(SUBJECT_HEIGHT * 0.52, 64).rotateX(-Math.PI / 2),
  floorGlowMat
);
floorGlow.position.y = 0.002;
floorGlow.renderOrder = 0;
anchor.add(floorGlow);

const floorRingMat = new THREE.MeshBasicMaterial({
  color: 0x38e8ff, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false,
});
const floorRing = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.375, 64).rotateX(-Math.PI / 2), floorRingMat);
floorRing.position.y = 0.004;
floorRing.renderOrder = 1;
anchor.add(floorRing);

const PARTICLE_COUNT = 36;
const particlePositions = new Float32Array(PARTICLE_COUNT * 3);
const particleSeeds = [];
for (let i = 0; i < PARTICLE_COUNT; i++) {
  particleSeeds.push({
    angle: (i / PARTICLE_COUNT) * Math.PI * 2 + (i % 5) * 0.13,
    radius: 0.18 + (((i * 37) % 100) / 100) * 0.52,
    phase: ((i * 53) % 100) / 100,
    speed: 0.08 + (((i * 29) % 100) / 100) * 0.14,
    swirl: 0.15 + (((i * 17) % 100) / 100) * 0.35,
  });
}
function createParticleTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.3, 'rgba(255,255,255,0.75)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
const particleGeo = new THREE.BufferGeometry();
particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
const particleMat = new THREE.PointsMaterial({
  color: 0x7ff3ff, map: createParticleTexture(), size: 0.024, sizeAttenuation: true, transparent: true,
  opacity: 0.85, alphaTest: 0.02, depthWrite: false, blending: THREE.AdditiveBlending,
});
const particles = new THREE.Points(particleGeo, particleMat);
particles.frustumCulled = false;
particles.renderOrder = 4;
anchor.add(particles);

function updateHoloEffects(t) {
  sbsMaterial.uniforms.uTime.value = t;
  auraMaterial.uniforms.uTime.value = t;
  floorGlowMat.uniforms.uTime.value = t;
  const pos = particleGeo.attributes.position;
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const s = particleSeeds[i];
    const life = (s.phase + t * s.speed) % 1;
    const ang = s.angle + t * s.swirl;
    const rad = s.radius * (0.55 + 0.45 * (1 - life));
    pos.setXYZ(i, Math.cos(ang) * rad, 0.04 + life * 1.35, Math.sin(ang) * rad * 0.55);
  }
  pos.needsUpdate = true;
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
shadowMesh.position.set(0, 0.003, -SUBJECT_HEIGHT * 0.24);
shadowMesh.renderOrder = 1;
anchor.add(shadowMesh);

// Scan reticle in 3D overlay (drawn on 2D canvas as well for crisp HUD ring)
const scanCtx = scanCanvas.getContext('2d');

function syncVideoAspect() {
  if (!danceVideo.videoWidth || !danceVideo.videoHeight) return;
  const singleW = danceVideo.videoWidth * 0.5;
  const singleH = danceVideo.videoHeight;
  const aspect = THREE.MathUtils.clamp(singleW / singleH, 0.35, 1.4);
  texelSize.value.set(1 / singleW, 1 / singleH);
  const nextGeo = new THREE.PlaneGeometry(SUBJECT_HEIGHT * aspect, SUBJECT_HEIGHT).translate(0, SUBJECT_HEIGHT / 2, 0);
  subjectMesh.geometry.dispose();
  subjectMesh.geometry = nextGeo;
  auraMesh.geometry.dispose();
  auraMesh.geometry = nextGeo.clone();
}

function resizeAll() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.fov = computeRealCameraFov(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  scanCanvas.width = Math.round(w * dpr);
  scanCanvas.height = Math.round(h * dpr);
}

// ============================================================================
// 3. Video Texture Playback (pure video, muted autoplay) + Separate Original Audio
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
  const isMuted = danceAudio.muted;
  const label = isMuted ? '🔇 开声' : '🔊 静音';
  btnAudio.textContent = label;
  btnXrAudio.textContent = label;
}

function syncAudioToVideo() {
  try {
    const dur = danceVideo.duration || danceAudio.duration || 10;
    danceAudio.currentTime = (danceVideo.currentTime || 0) % dur;
  } catch {}
}

function updateVideoDebug() {
  window.__WEI_VIDEO_DEBUG__ = {
    url: danceVideo.currentSrc || danceVideo.src || VIDEO_URL,
    readyState: danceVideo.readyState,
    networkState: danceVideo.networkState,
    paused: danceVideo.paused,
    muted: danceVideo.muted,
    currentTime: Number((danceVideo.currentTime || 0).toFixed(2)),
    errorCode: danceVideo.error ? danceVideo.error.code : 0,
    errorMessage: danceVideo.error && danceVideo.error.message ? danceVideo.error.message : '',
    videoHasFrame,
    videoLoadFailed,
    waitedMs: Date.now() - videoLoadStartMs,
  };
}

function markFirstVideoFrame() {
  if (videoHasFrame) return;
  videoHasFrame = true;
  subjectMesh.visible = true;
  shadowMesh.visible = true;
  spinnerEl.classList.add('hide');
  posterLoader.classList.add('hide');
  updateVideoDebug();
}

function tryPlayVideoFromGesture() {
  danceVideo.muted = true;
  danceVideo.defaultMuted = true;
  danceVideo.setAttribute('muted', '');
  const p = danceVideo.play();
  if (p && typeof p.catch === 'function') {
    p.catch(() => { refreshPosterOverlay(); });
  }
  // WeChat's inline video engine may only honour play() from a bridge callback
  if (Date.now() - lastVideoUnlockAt > 700) {
    lastVideoUnlockAt = Date.now();
    unlockWeixinVideo(danceVideo, () => {
      if (danceVideo.paused) attemptMutedPlay(danceVideo);
    });
  }
  if (audioUnlocked && danceAudio.muted === false && danceAudio.paused) {
    syncAudioToVideo();
    danceAudio.play().catch(() => {});
  }
  refreshPosterOverlay();
}

async function ensureVideoPlaying() {
  if (videoLoadFailed) return;
  if (danceVideo.paused) {
    danceVideo.muted = true;
    danceVideo.setAttribute('muted', '');
    await attemptMutedPlay(danceVideo);
  }
  refreshPosterOverlay();
}

function refreshPosterOverlay() {
  updateVideoDebug();
  if (videoHasFrame) {
    posterLoader.classList.add('hide');
    return;
  }
  posterLoader.classList.remove('hide');
  // The tap button is always available so a blocked autoplay can never look
  // like an endless loading screen (important in WeChat).
  if (videoLoadFailed || danceVideo.error) {
    spinnerEl.classList.add('hide');
    posterStatus.textContent = '视频加载失败 · 轻点下方按钮重试（请检查网络）';
    btnTapPlay.textContent = '重新加载视频';
    btnTapPlay.classList.add('show');
    return;
  }
  const waitedMs = Date.now() - videoLoadStartMs;
  if (!danceVideo.paused && danceVideo.readyState >= 2) {
    posterStatus.textContent = '首帧解码中…';
    btnTapPlay.textContent = '轻点播放全息视频';
    btnTapPlay.classList.add('show');
  } else if (danceVideo.readyState >= 2) {
    spinnerEl.classList.add('hide');
    posterStatus.textContent = '视频已就绪 · 轻点开始播放全息视频';
    btnTapPlay.textContent = '▶ 轻点播放全息视频';
    btnTapPlay.classList.add('show');
  } else if (waitedMs > 4500) {
    posterStatus.textContent = '仍在加载视频 · 可轻点重试或检查网络';
    btnTapPlay.textContent = '▶ 轻点播放 / 重新加载';
    btnTapPlay.classList.add('show');
  } else {
    posterStatus.textContent = '正在加载全息视频 · 可轻点立即播放';
    btnTapPlay.textContent = '▶ 轻点播放全息视频';
    btnTapPlay.classList.add('show');
  }
}

function toggleAudio() {
  if (danceAudio.muted) {
    danceAudio.muted = false;
    audioUnlocked = true;
    syncAudioToVideo();
    danceAudio.play().catch(() => {
      danceAudio.muted = true;
      updateAudioLabels();
      showHint('音频播放受限，请再次轻点开声', 2200);
    });
  } else {
    danceAudio.muted = true;
    danceAudio.pause();
  }
  updateAudioLabels();
  showHint(danceAudio.muted ? '已静音' : '已开启原声音乐', 1400);
}

function loadDanceVideo() {
  videoLoadStartMs = Date.now();
  danceVideo.addEventListener('loadedmetadata', () => {
    syncVideoAspect();
    refreshPosterOverlay();
  });
  danceVideo.addEventListener('loadeddata', () => {
    videoLoaded = true;
    videoLoadFailed = false;
    syncVideoAspect();
    refreshPosterOverlay();
    ensureVideoPlaying();
  });
  danceVideo.addEventListener('error', () => {
    videoLoadFailed = true;
    spinnerEl.classList.add('hide');
    updateVideoDebug();
    console.warn('[wei-dance] video error', danceVideo.error && danceVideo.error.code, danceVideo.error && danceVideo.error.message);
    refreshPosterOverlay();
  });
  for (const evt of ['playing', 'waiting', 'stalled', 'abort', 'emptied', 'pause']) {
    danceVideo.addEventListener(evt, () => refreshPosterOverlay());
  }
  danceVideo.addEventListener('playing', () => {
    // playing can fire before currentTime advances; animate() checks the rest
    refreshPosterOverlay();
  });
  if (typeof danceVideo.requestVideoFrameCallback === 'function') {
    const onFrame = () => {
      if (!danceVideo.paused && danceVideo.currentTime > 0.02) {
        markFirstVideoFrame();
      } else if (!videoHasFrame) {
        danceVideo.requestVideoFrameCallback(onFrame);
      }
    };
    danceVideo.addEventListener('loadeddata', () => danceVideo.requestVideoFrameCallback(onFrame));
  }

  danceVideo.src = VIDEO_URL;
  danceVideo.load();
  refreshPosterOverlay();
  // Autoplay muted pure-video as soon as enough data exists
  danceVideo.addEventListener('canplay', () => { ensureVideoPlaying(); }, { once: true });
}

function retryVideoLoad() {
  videoLoadFailed = false;
  videoHasFrame = false;
  subjectMesh.visible = false;
  shadowMesh.visible = false;
  videoLoadStartMs = Date.now();
  posterStatus.textContent = '正在重新加载视频…';
  btnTapPlay.textContent = '▶ 轻点播放全息视频';
  spinnerEl.classList.remove('hide');
  try { danceVideo.pause(); } catch {}
  danceVideo.muted = true;
  danceVideo.setAttribute('muted', '');
  // Cache-busting query avoids a stalled/CDN-cached response in WeChat webview
  danceVideo.src = VIDEO_URL + '&retry=' + Date.now();
  danceVideo.load();
  refreshPosterOverlay();
  attemptMutedPlay(danceVideo);
  unlockWeixinVideo(danceVideo, () => attemptMutedPlay(danceVideo));
}

// ============================================================================
// 4. Camera & Physical Feature Anchor State Machine
// ============================================================================
const tracker = new PhysicalAnchorTracker({ cw: 112, ch: 240 });
let cameraStream = null;
let cameraStarting = false;
let cameraActive = false;

// arMode: 'scanning' | 'anchored' | 'xr'
let arMode = 'scanning';
let baseDepth = 2.5; // anchor depth along tracked pixel ray (meters-ish scale)
let userScale = 1.0;
let currentScale = 1.0;
let curScreenX = 0.5;
let curScreenY = 0.6;
let targetScreenX = 0.5;
let targetScreenY = 0.6;
let targetDepthScale = 1;
let curDepthScale = 1;
let lastCvMs = 0;
let lastCornersForDraw = [];
let lastCandidateScreen = { x: 0.5, y: 0.62 };
let lastScanProgress = 0;

const raycaster = new THREE.Raycaster();
const tmpNdc = new THREE.Vector2();
const targetAnchorPos = new THREE.Vector3();

function pointToAnchorWorld(screenX01, screenY01, depth, out) {
  tmpNdc.set(screenX01 * 2 - 1, -(screenY01 * 2 - 1));
  raycaster.setFromCamera(tmpNdc, camera);
  return out.copy(raycaster.ray.origin).addScaledVector(raycaster.ray.direction, depth);
}

function computeBaseDepth(screenX01, screenY01) {
  // Intersect camera ray with an assumed floor plane y = -1.25 below camera origin for natural perspective scale
  pointToAnchorWorld(screenX01, screenY01, 1, targetAnchorPos);
  const dir = targetAnchorPos.clone().normalize();
  if (dir.y < -0.06) {
    const t = -1.25 / dir.y;
    if (t > 1.4 && t < 4.6) return t;
  }
  return 2.6;
}

function setBadge(mode) {
  lockBadge.classList.toggle('anchored', mode === 'anchored');
  if (mode === 'anchored') {
    lockText.textContent = '已固定在实景物理位置';
    scanHud.classList.add('hidden');
    scanCtx.clearRect(0, 0, scanCanvas.width, scanCanvas.height);
  } else if (mode === 'scanning') {
    lockText.textContent = cameraActive ? '未固定 · 正在寻找物理位置' : '未固定 · 请开启相机';
    scanHud.classList.remove('hidden');
  }
}

function enterAnchored(result) {
  arMode = 'anchored';
  targetScreenX = curScreenX = result.screenX;
  targetScreenY = curScreenY = result.screenY;
  targetDepthScale = curDepthScale = 1;
  baseDepth = computeBaseDepth(result.screenX, result.screenY);
  pointToAnchorWorld(curScreenX, curScreenY, baseDepth, anchor.position);
  setBadge('anchored');
  ensureVideoPlaying();
  showHint(
    result.snapped
      ? '已吸附到附近物理特征点固定'
      : '已固定到物理位置 · 轻点换位置 · 右上角开声',
    2600
  );
}

function enterScanning(hintMsg = '') {
  arMode = 'scanning';
  tracker.startScan();
  setBadge('scanning');
  scanFill.style.width = '0%';
  if (hintMsg) showHint(hintMsg, 2800);
}

function drawScanOverlay(scanRes, nowMs) {
  const W = scanCanvas.width, H = scanCanvas.height;
  scanCtx.clearRect(0, 0, W, H);
  if (!cameraActive || arMode !== 'scanning') return;

  // Draw subtle feature lines & dots from REAL detected corners
  const corners = (scanRes.corners || lastCornersForDraw).slice(0, 60).map((c) => ({
    x: (c.x / tracker.cw) * W,
    y: (c.y / tracker.ch) * H,
  }));
  scanCtx.lineWidth = Math.max(1.2, W * 0.002);
  const maxDist = Math.min(W, H) * 0.18;
  for (let i = 0; i < corners.length; i++) {
    for (let j = i + 1; j < corners.length; j++) {
      const d = Math.hypot(corners[i].x - corners[j].x, corners[i].y - corners[j].y);
      if (d < maxDist && d > 8) {
        scanCtx.strokeStyle = `rgba(56,232,255,${((1 - d / maxDist) * 0.28).toFixed(2)})`;
        scanCtx.beginPath();
        scanCtx.moveTo(corners[i].x, corners[i].y);
        scanCtx.lineTo(corners[j].x, corners[j].y);
        scanCtx.stroke();
      }
    }
  }
  for (const p of corners) {
    scanCtx.fillStyle = 'rgba(56,232,255,0.85)';
    scanCtx.beginPath();
    scanCtx.arc(p.x, p.y, Math.max(2.5, W * 0.006), 0, Math.PI * 2);
    scanCtx.fill();
  }

  // Candidate ring at cluster position + progress arc
  const cx = (scanRes.candidateScreen?.x ?? lastCandidateScreen.x) * W;
  const cy = (scanRes.candidateScreen?.y ?? lastCandidateScreen.y) * H;
  const r = Math.min(W, H) * 0.075;
  scanCtx.strokeStyle = 'rgba(255,209,102,0.55)';
  scanCtx.lineWidth = Math.max(2, W * 0.005);
  scanCtx.beginPath();
  scanCtx.arc(cx, cy, r, 0, Math.PI * 2);
  scanCtx.stroke();

  const prog = scanRes.progress ?? lastScanProgress;
  scanCtx.strokeStyle = 'rgba(52,211,153,0.95)';
  scanCtx.beginPath();
  scanCtx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
  scanCtx.stroke();

  scanCtx.fillStyle = 'rgba(253,230,138,0.95)';
  scanCtx.font = `600 ${Math.round(Math.max(11, W * 0.03))}px sans-serif`;
  scanCtx.textAlign = 'center';
  scanCtx.fillText('物理特征候选点', cx, cy - r - 10);
}

function tryLockAtScreen(sx, sy, { manual = true } = {}) {
  if (!cameraActive) {
    startCamera();
    return;
  }
  const okCapture = tracker.captureFromVideo(camEl, window.innerWidth, window.innerHeight);
  if (!okCapture) {
    showHint('相机画面尚未就绪，请稍后再试', 1800);
    return;
  }
  const res = tracker.lockWithGray(tracker.gray, manual ? sx : null, manual ? sy : null, performance.now());
  if (res.ok) {
    enterAnchored(res);
  } else if (manual) {
    showHint('该位置缺少可跟踪的物理纹理，未做固定 · 请对准有纹理的桌面/地面', 2800);
  }
}

function processVisionTick(nowMs) {
  if (!cameraActive || xrSession) return;
  if (nowMs - lastCvMs < 45) return; // ~22Hz CV cadence; render loop runs at full FPS
  lastCvMs = nowMs;

  const ok = tracker.captureFromVideo(camEl, window.innerWidth, window.innerHeight);
  if (!ok) return;

  if (arMode === 'scanning') {
    const res = tracker.updateScanWithGray(tracker.gray, performance.now());
    lastCornersForDraw = res.corners;
    lastCandidateScreen = res.candidateScreen;
    lastScanProgress = res.progress;
    scanFill.style.width = `${Math.round(res.progress * 100)}%`;

    if (res.featureCount < 10) {
      scanTitle.textContent = '未找到可固定的物理纹理';
      scanSub.textContent = '当前画面偏空白（如白墙/纯色面）· 对准有纹理的桌面或地面移动';
    } else if (res.progress < 0.45) {
      scanTitle.textContent = '正在扫描物理特征点…';
      scanSub.textContent = `已识别 ${res.featureCount} 个纹理特征 · 正在验证跟踪稳定性`;
    } else {
      scanTitle.textContent = '物理位置跟踪稳定，即将固定…';
      scanSub.textContent = '即将自动固定在实景特征上 · 也可直接轻点屏幕选点';
    }

    drawScanOverlay(res, nowMs);

    if (res.ready) {
      const lockRes = tracker.lockWithGray(tracker.gray, null, null, performance.now());
      if (lockRes.ok) enterAnchored(lockRes);
    }
  } else if (arMode === 'anchored') {
    const res = tracker.updateAnchorWithGray(tracker.gray, performance.now());
    if (res.state === 'lost') {
      enterScanning('原物理位置已丢失，未保持固定 · 正在重新寻找物理位置');
    } else {
      targetScreenX = res.screenX;
      targetScreenY = res.screenY;
      targetDepthScale = res.depthScale;
      if (res.degraded) {
        lockText.textContent = '特征点遮挡中 · 尝试保持跟踪…';
      } else {
        lockText.textContent = `已固定在实景物理位置`;
      }
    }
  }
}

async function startCamera() {
  if (cameraActive || cameraStarting) return true;
  if (!navigator.mediaDevices?.getUserMedia) {
    setBadge('scanning');
    scanTitle.textContent = '当前环境不支持摄像头';
    scanSub.textContent = '请在支持摄像头访问的浏览器或微信中通过 HTTPS 打开';
    fallbackGrid.classList.add('show');
    lockText.textContent = '预览模式 · 无摄像头';
    return false;
  }

  cameraStarting = true;
  const attempts = [
    { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
    { audio: false, video: { facingMode: 'environment' } },
    { audio: false, video: true },
  ];
  let nextStream = null, lastErr = '';
  for (const c of attempts) {
    try {
      nextStream = await navigator.mediaDevices.getUserMedia(c);
      break;
    } catch (err) {
      lastErr = err?.name || '';
      if (lastErr === 'NotAllowedError' || lastErr === 'PermissionDeniedError') break;
    }
  }
  cameraStarting = false;

  if (!nextStream) {
    fallbackGrid.classList.add('show');
    setBadge('scanning');
    lockText.textContent = '未固定 · 待开启相机';
    scanTitle.textContent = '相机未授权或未开启';
    scanSub.textContent = '轻点屏幕授权摄像头后，全息视频将在实景中展示';
    return false;
  }

  cameraStream = nextStream;
  camEl.srcObject = cameraStream;
  try { await camEl.play(); } catch {}
  cameraActive = true;
  camEl.classList.add('live');
  fallbackGrid.classList.remove('show');
  enterScanning();
  return true;
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => t.stop());
    cameraStream = null;
  }
  cameraActive = false;
  camEl.srcObject = null;
  camEl.classList.remove('live');
}

// ============================================================================
// 5. Optional Native WebXR SLAM (only offered on supporting browsers, e.g. Chrome)
// ============================================================================
let xrSession = null;
let xrHitSource = null;
let xrRefSpace = null;
let xrPlaced = false;
let xrScanStart = 0;
let xrLastHitPos = null;
let xrLastHitTime = 0;
let xrFirstHitSeenTime = null;
let xrViewerMatrix = new THREE.Matrix4();
let xrCamPos = new THREE.Vector3();
let xrYaw = 0;

async function detectWebXr() {
  if (!navigator.xr?.isSessionSupported) return false;
  try { return await navigator.xr.isSessionSupported('immersive-ar'); } catch { return false; }
}

function computeXrDefaultPoint() {
  const m = xrViewerMatrix.elements;
  const px = m[12], py = m[13], pz = m[14];
  let fx = -m[8], fz = -m[10];
  const len = Math.hypot(fx, fz);
  if (len > 1e-6) { fx /= len; fz /= len; } else { fx = 0; fz = -1; }
  return new THREE.Vector3(px + fx * 2.2, py - 1.35, pz + fz * 2.2);
}

function placeInXr(point) {
  anchor.position.copy(point);
  const xrCam = renderer.xr.getCamera();
  xrCam.getWorldPosition(xrCamPos);
  xrYaw = Math.atan2(xrCamPos.x - point.x, xrCamPos.z - point.z);
  figurePivot.rotation.y = xrYaw;
  anchor.scale.setScalar(1);
  anchor.visible = true;
  xrPlaced = true;
  xrStatus.textContent = '已 6DoF 固定在真实平面空间 · 可走近绕行';
  ensureVideoPlaying();
}

function resetXrPlacement() {
  xrPlaced = false;
  xrLastHitPos = null;
  xrFirstHitSeenTime = null;
  xrScanStart = 0;
  xrStatus.textContent = '移动手机扫描地面/桌面… 轻点屏幕立即放置';
}

async function startWebXr() {
  if (xrSession || !navigator.xr) return;
  try {
    stopCamera();
    scanHud.classList.add('hidden');
    scanCtx.clearRect(0, 0, scanCanvas.width, scanCanvas.height);
    lockBadge.style.display = 'none';
    document.getElementById('top-bar').style.display = 'none';

    const session = await navigator.xr.requestSession('immersive-ar', {
      optionalFeatures: ['hit-test', 'local-floor', 'dom-overlay'],
      domOverlay: { root: xrOverlay },
    });
    xrSession = session;
    arMode = 'xr';
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);
    xrRefSpace = await session.requestReferenceSpace('local');
    try {
      const viewerSpace = await session.requestReferenceSpace('viewer');
      xrHitSource = await session.requestHitTestSource({ space: viewerSpace });
    } catch { xrHitSource = null; }

    // Dedicated scan reticle in world space for XR
    const xrReticle = new THREE.Group();
    const rr = new THREE.Mesh(
      new THREE.RingGeometry(0.13, 0.17, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthWrite: false })
    );
    xrReticle.add(rr);
    xrReticle.matrixAutoUpdate = false;
    xrReticle.visible = false;
    scene.add(xrReticle);

    xrOverlay.classList.add('active');
    resetXrPlacement();
    ensureVideoPlaying();

    session.addEventListener('select', () => {
      if (xrPlaced) return;
      if (xrReticle.visible) {
        const p = new THREE.Vector3().setFromMatrixPosition(xrReticle.matrix);
        placeInXr(p);
      } else placeInXr(computeXrDefaultPoint());
    });

    session.addEventListener('end', () => {
      xrHitSource?.cancel?.();
      xrHitSource = null;
      xrSession = null;
      xrPlaced = false;
      renderer.xr.enabled = false;
      renderer.setAnimationLoop(null);
      xrOverlay.classList.remove('active');
      xrReticle.visible = false;
      scene.remove(xrReticle);
      figurePivot.rotation.y = 0;
      anchor.scale.setScalar(userScale);
      lockBadge.style.display = '';
      document.getElementById('top-bar').style.display = '';
      startCamera();
      requestAnimationFrame(animate);
    });

    renderer.setAnimationLoop((time, frame) => {
      if (!frame || !xrSession) return;
      updateHoloEffects(time * 0.001);
      const viewerPose = frame.getViewerPose(xrRefSpace);
      if (!viewerPose) return;
      xrViewerMatrix.fromArray(viewerPose.transform.matrix);
      if (!xrScanStart) xrScanStart = time;

      if (!xrPlaced) {
        let hitNow = false;
        if (xrHitSource) {
          const results = frame.getHitTestResults(xrHitSource);
          const pose = results.length ? results[0].getPose(xrRefSpace) : null;
          if (pose) {
            hitNow = true;
            xrReticle.visible = true;
            xrReticle.matrix.fromArray(pose.transform.matrix);
            if (!xrLastHitPos) xrLastHitPos = new THREE.Vector3();
            xrLastHitPos.setFromMatrixPosition(xrReticle.matrix);
            xrLastHitTime = time;
            if (xrFirstHitSeenTime === null) xrFirstHitSeenTime = time;
          }
        }
        if (!hitNow) { xrReticle.visible = false; xrFirstHitSeenTime = null; }

        if (xrFirstHitSeenTime !== null && time - xrFirstHitSeenTime >= 350 && xrLastHitPos) {
          placeInXr(xrLastHitPos.clone());
          xrReticle.visible = false;
        } else if (time - xrScanStart >= 2000) {
          placeInXr(xrLastHitPos && time - xrLastHitTime < 800 ? xrLastHitPos.clone() : computeXrDefaultPoint());
          xrReticle.visible = false;
        }
      } else {
        anchor.visible = true;
        const xrCam = renderer.xr.getCamera();
        xrCam.getWorldPosition(xrCamPos);
        const desired = Math.atan2(xrCamPos.x - anchor.position.x, xrCamPos.z - anchor.position.z);
        let dy = desired - xrYaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        xrYaw += dy * 0.12;
        figurePivot.rotation.y = xrYaw;
      }
      renderer.render(scene, camera);
    });
  } catch (err) {
    xrSession = null;
    arMode = 'scanning';
    renderer.setAnimationLoop(null);
    renderer.xr.enabled = false;
    xrOverlay.classList.remove('active');
    lockBadge.style.display = '';
    document.getElementById('top-bar').style.display = '';
    showHint('WebXR SLAM 不可用：' + (err?.message || '设备不支持'), 3200);
    startCamera();
    requestAnimationFrame(animate);
  }
}

// ============================================================================
// 6. Touch Gestures (tap to select physical anchor point; pinch scale; drag yaw)
// ============================================================================
function bindGestures() {
  const stage = document.getElementById('stage');
  const pointers = new Map();
  let downPos = null, dragged = false, lastSingle = null, lastPinch = null;

  // Catch the very first touch anywhere on the page (WeChat requires a gesture
  // inside the document for inline video playback on some builds).
  document.addEventListener('touchstart', () => {
    if (!videoHasFrame || danceVideo.paused) tryPlayVideoFromGesture();
  }, { passive: true, capture: true });

  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button') || e.target.closest('#poster-loader')) return;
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
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1 && lastSingle) {
      const dx = e.clientX - lastSingle.x;
      lastSingle = { x: e.clientX, y: e.clientY };
      if (downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 12) dragged = true;
      if (dragged && arMode === 'anchored' && !xrSession) {
        figurePivot.rotation.y = THREE.MathUtils.clamp(figurePivot.rotation.y + dx * 0.008, -1.0, 1.0);
      }
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastPinch && d > 10 && !xrSession) {
        userScale = THREE.MathUtils.clamp(userScale * (d / lastPinch), 0.45, 2.4);
      }
      lastPinch = d;
    }
  });

  const onUp = (e) => {
    const isTap = pointers.size === 1 && !dragged && arMode !== 'xr' && !(e.target && e.target.closest && e.target.closest('#poster-loader'));
    pointers.delete(e.pointerId);
    if (isTap) {
      if (!cameraActive) {
        startCamera();
      } else {
        const sx = Math.min(0.96, Math.max(0.04, e.clientX / window.innerWidth));
        const sy = Math.min(0.94, Math.max(0.06, e.clientY / window.innerHeight));
        tryLockAtScreen(sx, sy, { manual: true });
      }
    }
    if (pointers.size === 1) lastSingle = Array.from(pointers.values())[0];
    else { lastSingle = null; lastPinch = null; downPos = null; }
  };
  stage.addEventListener('pointerup', onUp);
  stage.addEventListener('pointercancel', onUp);

  btnAudio.addEventListener('click', (e) => { e.stopPropagation(); toggleAudio(); });
  btnTapPlay.addEventListener('click', (e) => {
    e.stopPropagation();
    if (videoLoadFailed || danceVideo.error) retryVideoLoad();
    else tryPlayVideoFromGesture();
  });
  posterLoader.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target === btnTapPlay) return;
    if (videoLoadFailed || danceVideo.error) retryVideoLoad();
    else tryPlayVideoFromGesture();
  });
  btnXrAudio.addEventListener('click', (e) => { e.stopPropagation(); toggleAudio(); });
  btnRescan.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!cameraActive) startCamera();
    else enterScanning('已重新进入物理位置扫描');
  });
  btnXr.addEventListener('click', (e) => { e.stopPropagation(); startWebXr(); });
  btnXrExit.addEventListener('click', () => xrSession?.end());
  btnXrRescan.addEventListener('click', resetXrPlacement);
}

// ============================================================================
// 7. Render Loop & Bootstrap
// ============================================================================
const clock = new THREE.Clock();
let lastPosterRefreshMs = 0;
let lastAudioSyncMs = 0;

function animate() {
  if (xrSession) return;
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;
  const nowMs = performance.now();

  updateHoloEffects(elapsed);
  processVisionTick(nowMs);

  if (!videoHasFrame && danceVideo.readyState >= 2 && !danceVideo.paused && danceVideo.currentTime > 0.02) {
    markFirstVideoFrame();
  }
  if (!videoHasFrame && nowMs - lastPosterRefreshMs > 300) {
    lastPosterRefreshMs = nowMs;
    refreshPosterOverlay();
    if (danceVideo.paused && !videoLoadFailed) ensureVideoPlaying();
  }
  if (!danceAudio.muted && !danceAudio.paused && nowMs - lastAudioSyncMs > 800) {
    lastAudioSyncMs = nowMs;
    const dur = danceVideo.duration || 10;
    const aPos = danceAudio.currentTime % dur, vPos = danceVideo.currentTime % dur;
    let drift = aPos - vPos;
    if (drift > dur / 2) drift -= dur;
    if (drift < -dur / 2) drift += dur;
    if (Math.abs(drift) > 0.3) syncAudioToVideo();
  }

  if (arMode === 'anchored') {
    pointToAnchorWorld(targetScreenX, targetScreenY, baseDepth * targetDepthScale, targetAnchorPos);
    const alpha = 1 - Math.exp(-dt * 26);
    anchor.position.lerp(targetAnchorPos, alpha);
    curDepthScale += (targetDepthScale - curDepthScale) * alpha;
    currentScale += (userScale - currentScale) * (1 - Math.exp(-dt * 14));
    anchor.scale.setScalar(currentScale);
    floorRingMat.opacity = 0.34 + 0.12 * Math.sin(elapsed * 3.4);
  } else {
    // Unanchored floating hologram in scene (explicitly labeled 未固定)
    pointToAnchorWorld(0.5, 0.64, 2.8, targetAnchorPos);
    const alpha = 1 - Math.exp(-dt * 5);
    anchor.position.lerp(targetAnchorPos, alpha);
    currentScale += (userScale * 0.92 - currentScale) * alpha;
    anchor.scale.setScalar(currentScale);
    floorRingMat.opacity = 0.14 + 0.06 * Math.sin(elapsed * 2.2);
  }

  renderer.render(scene, camera);

  // Expose state for automated verification / diagnostics
  const anchorNdc = anchor.visible ? anchor.position.clone().project(camera) : null;
  window.__WEI_ANCHOR_STATE__ = {
    arMode,
    cameraActive,
    anchorVisible: anchor.visible,
    screenNdc: anchorNdc ? [Number(anchorNdc.x.toFixed(4)), Number(anchorNdc.y.toFixed(4))] : null,
    userScale: Number(userScale.toFixed(3)),
    trackerState: tracker.state,
    trackedCount: tracker.lastFeatureCount,
    videoHasFrame,
    videoPaused: danceVideo.paused,
    videoReadyState: danceVideo.readyState,
    videoTime: Number((danceVideo.currentTime || 0).toFixed(2)),
  };
}

window.addEventListener('resize', resizeAll);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { danceVideo.pause(); danceAudio.pause(); }
  else {
    ensureVideoPlaying();
    if (audioUnlocked && !danceAudio.muted) danceAudio.play().catch(() => {});
    if (cameraActive && camEl.paused) camEl.play().catch(() => {});
  }
});
document.addEventListener('WeixinJSBridgeReady', () => {
  unlockWeixinVideo(danceVideo, () => attemptMutedPlay(danceVideo));
  ensureVideoPlaying();
  if (cameraActive && camEl.paused) camEl.play().catch(() => {});
}, false);
window.addEventListener('pagehide', () => {
  stopCamera();
  danceVideo.pause();
  danceAudio.pause();
});

window.__WEI_DEBUG__ = { tracker, anchor, camera };

resizeAll();
bindGestures();
updateAudioLabels();
loadDanceVideo();
refreshPosterOverlay();
placeInitialAnchor();
requestAnimationFrame(animate);
startCamera();

// Independent watchdog: even if animation frames are throttled, the poster
// overlay must expose a tap-to-play button and keep retrying muted autoplay.
setInterval(() => {
  if (videoHasFrame) return;
  refreshPosterOverlay();
  if (danceVideo.paused && !videoLoadFailed) ensureVideoPlaying();
}, 650);
detectWebXr().then((ok) => {
  if (ok) btnXr.classList.remove('hidden');
});

function placeInitialAnchor() {
  pointToAnchorWorld(0.5, 0.64, 2.8, anchor.position);
  anchor.scale.setScalar(userScale * 0.92);
  setBadge('scanning');
}
