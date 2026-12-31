import * as THREE from 'three';

const VIDEO_URL = './videos/wei-dance-sbs.mp4';
const SUBJECT_HEIGHT = 1.6; // meters in WebXR world space

const camEl = document.getElementById('cam');
const glHost = document.getElementById('gl');
const spinnerEl = document.getElementById('spinner');
const btnAudio = document.getElementById('btn-audio');
const xrCta = document.getElementById('xr-cta');
const btnStartXr = document.getElementById('btn-start-xr');
const guideCard = document.getElementById('guide-card');
const guideTitle = document.getElementById('guide-title');
const guideDesc = document.getElementById('guide-desc');
const btnMini = document.getElementById('btn-mini');
const btnChrome = document.getElementById('btn-chrome');
const btnCopyLink = document.getElementById('btn-copy-link');
const hintEl = document.getElementById('hint');
const miniModal = document.getElementById('mini-modal');
const miniQrImg = document.getElementById('mini-qr-img');
const miniQrMissing = document.getElementById('mini-qr-missing');
const btnCloseMini = document.getElementById('btn-close-mini');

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
// 1. SBS Alpha-Split Hologram Video Texture & Shaders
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

    gl_FragColor = vec4(rgb, alpha);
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
// 2. Three Scene (WebXR mode reuses same scene with renderer.xr camera control)
// ============================================================================
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.05, 60);

const renderer = new THREE.WebGLRenderer({
  alpha: true,
  antialias: !lowPower,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.25 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
glHost.appendChild(renderer.domElement);

const anchor = new THREE.Group();
anchor.visible = false;
scene.add(anchor);

const figurePivot = new THREE.Group();
anchor.add(figurePivot);

const sbsMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
    uTexelSize: { value: new THREE.Vector2(1 / 560, 1 / 864) },
  },
  vertexShader: VERT_SRC,
  fragmentShader: SBS_FRAG,
  transparent: true,
  side: THREE.DoubleSide,
  depthWrite: true,
});
const subjectMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(SUBJECT_HEIGHT * (560 / 864), SUBJECT_HEIGHT).translate(0, SUBJECT_HEIGHT / 2, 0),
  sbsMaterial
);
subjectMesh.renderOrder = 3;
figurePivot.add(subjectMesh);

const floorRing = new THREE.Mesh(
  new THREE.RingGeometry(0.38, 0.415, 64).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({
    color: 0x38e8ff, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false,
  })
);
floorRing.position.y = 0.005;
anchor.add(floorRing);

const shadowMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(SUBJECT_HEIGHT * 0.75, SUBJECT_HEIGHT * 0.55).rotateX(-Math.PI / 2),
  new THREE.ShaderMaterial({
    uniforms: { uVideoTex: { value: videoTexture } },
    vertexShader: VERT_SRC,
    fragmentShader: SHADOW_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
);
shadowMesh.position.set(0, 0.003, -SUBJECT_HEIGHT * 0.26);
shadowMesh.renderOrder = 1;
anchor.add(shadowMesh);

// Scan reticle on real SLAM plane in WebXR
const reticle = new THREE.Group();
reticle.visible = false;
scene.add(reticle);
const reticleRing = new THREE.Mesh(
  new THREE.RingGeometry(0.14, 0.18, 48).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })
);
reticle.add(reticleRing);
const reticleInner = new THREE.Mesh(
  new THREE.RingGeometry(0.03, 0.05, 32).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, depthWrite: false, side: THREE.DoubleSide })
);
reticleInner.position.y = 0.002;
reticle.add(reticleInner);

function syncVideoAspect() {
  if (!danceVideo.videoWidth || !danceVideo.videoHeight) return;
  const singleW = danceVideo.videoWidth * 0.5;
  const singleH = danceVideo.videoHeight;
  const aspect = THREE.MathUtils.clamp(singleW / singleH, 0.35, 1.4);
  sbsMaterial.uniforms.uTexelSize.value.set(1 / singleW, 1 / singleH);
  subjectMesh.geometry.dispose();
  subjectMesh.geometry = new THREE.PlaneGeometry(SUBJECT_HEIGHT * aspect, SUBJECT_HEIGHT).translate(0, SUBJECT_HEIGHT / 2, 0);
}

// ============================================================================
// 3. Video & Audio Playback
// ============================================================================
let videoLoaded = false;

function updateAudioLabels() {
  const label = danceVideo.muted ? '🔇 开声' : '🔊 静音';
  btnAudio.textContent = label;
  btnXrAudio.textContent = label;
}

async function ensureVideoPlaying() {
  if (!videoLoaded) return;
  if (danceVideo.paused) {
    try {
      await danceVideo.play();
    } catch {
      danceVideo.muted = true;
      updateAudioLabels();
      await danceVideo.play().catch(() => {});
    }
  }
}

function unmuteFromGesture() {
  if (!videoLoaded) return;
  danceVideo.muted = false;
  updateAudioLabels();
  ensureVideoPlaying();
  showHint('已开启原声音乐', 1400);
}

function toggleAudio() {
  danceVideo.muted = !danceVideo.muted;
  updateAudioLabels();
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
// 4. Non-WebXR Preview (honest screen preview, never claims physical anchoring)
// ============================================================================
let previewStream = null;
let previewMode = true;
let previewScale = 1.0;

async function startPreviewCamera() {
  if (xrSession || previewStream || !navigator.mediaDevices?.getUserMedia) return;
  try {
    previewStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' } },
    });
    camEl.srcObject = previewStream;
    await camEl.play().catch(() => {});
    camEl.classList.add('live');
    document.getElementById('fallback-floor').style.display = 'none';
  } catch {
    // Stay on dark studio preview
  }
}

function stopPreviewCamera() {
  if (previewStream) {
    previewStream.getTracks().forEach((t) => t.stop());
    previewStream = null;
  }
  camEl.srcObject = null;
  camEl.classList.remove('live');
  document.getElementById('fallback-floor').style.display = '';
}

function placePreviewAnchor() {
  previewMode = true;
  camera.position.set(0, 1.25, 1.4);
  camera.lookAt(0, 0.78, -1.6);
  camera.updateMatrixWorld();
  anchor.position.set(0, 0, -1.6);
  anchor.scale.setScalar(previewScale);
  figurePivot.rotation.y = 0;
  anchor.visible = true;
}

// ============================================================================
// 5. True Markerless SLAM AR via WebXR (ARCore browsers, e.g. Android Chrome)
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
let xrCameraPos = new THREE.Vector3();
let currentXrYaw = 0;

async function detectWebXr() {
  if (!navigator.xr?.isSessionSupported) return false;
  try {
    return await navigator.xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

function computeXrDefaultPoint(viewerMatrix) {
  const m = viewerMatrix.elements;
  const px = m[12], py = m[13], pz = m[14];
  let fx = -m[8], fz = -m[10];
  const len = Math.hypot(fx, fz);
  if (len > 1e-6) { fx /= len; fz /= len; } else { fx = 0; fz = -1; }
  const dist = 2.2;
  return new THREE.Vector3(px + fx * dist, py - 1.35, pz + fz * dist);
}

function placeInXr(point) {
  anchor.position.copy(point);
  const xrCam = renderer.xr.getCamera();
  xrCam.getWorldPosition(xrCameraPos);
  currentXrYaw = Math.atan2(xrCameraPos.x - point.x, xrCameraPos.z - point.z);
  figurePivot.rotation.y = currentXrYaw;
  anchor.scale.setScalar(1.0);
  anchor.visible = true;
  reticle.visible = false;
  xrPlaced = true;
  xrStatus.textContent = '已 6DoF 固定在真实空间 · 可走近绕行观看';
  ensureVideoPlaying();
  unmuteFromGesture();
}

function resetXrPlacement() {
  xrPlaced = false;
  xrLastHitPos = null;
  xrFirstHitSeenTime = null;
  xrScanStart = performance.now();
  anchor.visible = false;
  xrStatus.textContent = '移动手机扫描地面/桌面… 对准即可自动固定，轻点立即放置';
}

async function startWebXr() {
  if (xrSession || !navigator.xr) return;
  btnStartXr.disabled = true;
  try {
    stopPreviewCamera();
    guideCard.classList.add('hidden');
    xrCta.classList.add('hidden');
    document.getElementById('preview-banner').style.display = 'none';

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
    reticle.matrixAutoUpdate = false;
    resetXrPlacement();
    ensureVideoPlaying();

    session.addEventListener('select', () => {
      if (xrPlaced) return;
      if (reticle.visible) {
        placeInXr(new THREE.Vector3().setFromMatrixPosition(reticle.matrix));
      } else {
        placeInXr(computeXrDefaultPoint(xrViewerMatrix));
      }
    });

    session.addEventListener('end', () => {
      xrHitSource?.cancel?.();
      xrHitSource = null;
      xrSession = null;
      xrPlaced = false;
      renderer.xr.enabled = false;
      reticle.matrixAutoUpdate = true;
      reticle.visible = false;
      xrOverlay.classList.remove('active');
      renderer.setAnimationLoop(null);
      previewMode = true;
      placePreviewAnchor();
      document.getElementById('preview-banner').style.display = '';
      refreshEntryCards(window.__xrSupported === true);
      startPreviewCamera();
      requestAnimationFrame(animatePreview);
    });

    renderer.setAnimationLoop((time, frame) => {
      if (!frame || !xrSession) return;
      const viewerPose = frame.getViewerPose(xrRefSpace);
      if (!viewerPose) return;
      xrViewerMatrix.fromArray(viewerPose.transform.matrix);
      if (!xrScanStart) xrScanStart = time;

      if (!xrPlaced) {
        let hasHitNow = false;
        if (xrHitSource) {
          const results = frame.getHitTestResults(xrHitSource);
          const pose = results.length ? results[0].getPose(xrRefSpace) : null;
          if (pose) {
            hasHitNow = true;
            reticle.visible = true;
            reticle.matrix.fromArray(pose.transform.matrix);
            if (!xrLastHitPos) xrLastHitPos = new THREE.Vector3();
            xrLastHitPos.setFromMatrixPosition(reticle.matrix);
            xrLastHitTime = time;
            if (xrFirstHitSeenTime === null) xrFirstHitSeenTime = time;
          }
        }
        if (!hasHitNow) {
          reticle.visible = false;
          xrFirstHitSeenTime = null;
        }

        // Place on a real detected plane quickly, or fallback to SLAM viewer-pose point within 2s
        const stableHit = xrFirstHitSeenTime !== null && time - xrFirstHitSeenTime >= 350;
        const timedOut = time - xrScanStart >= 2000;
        if (stableHit && xrLastHitPos) {
          placeInXr(xrLastHitPos.clone());
        } else if (timedOut) {
          if (xrLastHitPos && time - xrLastHitTime < 800) {
            placeInXr(xrLastHitPos.clone());
          } else {
            placeInXr(computeXrDefaultPoint(xrViewerMatrix));
          }
        }
      } else {
        anchor.visible = true;
        const xrCam = renderer.xr.getCamera();
        xrCam.getWorldPosition(xrCameraPos);
        const desiredYaw = Math.atan2(
          xrCameraPos.x - anchor.position.x,
          xrCameraPos.z - anchor.position.z
        );
        let dy = desiredYaw - currentXrYaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        currentXrYaw += dy * 0.12;
        figurePivot.rotation.y = currentXrYaw;
      }

      renderer.render(scene, camera);
    });
  } catch (err) {
    btnStartXr.disabled = false;
    xrSession = null;
    renderer.setAnimationLoop(null);
    renderer.xr.enabled = false;
    xrOverlay.classList.remove('active');
    previewMode = true;
    placePreviewAnchor();
    document.getElementById('preview-banner').style.display = '';
    refreshEntryCards(window.__xrSupported === true);
    startPreviewCamera();
    requestAnimationFrame(animatePreview);
    showHint('未能开启 WebXR 空间会话：' + (err?.message || '设备不支持或被拒绝'), 3600);
  }
}

// ============================================================================
// 6. Entry Guidance, Mini Program QR Modal, Preview Loop
// ============================================================================
function isWeChatUA() {
  return /MicroMessenger/i.test(navigator.userAgent || '');
}
function isAndroidUA() {
  return /Android/i.test(navigator.userAgent || '');
}

function buildChromeIntentUrl() {
  const u = new URL(window.location.href);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${u.protocol.replace(':', '')};package=com.android.chrome;end`;
}

function refreshEntryCards(xrSupported) {
  window.__xrSupported = xrSupported;
  if (xrSupported) {
    xrCta.classList.remove('hidden');
    guideCard.classList.add('hidden');
    guideTitle.textContent = '支持真 6DoF 空间定位';
  } else {
    xrCta.classList.add('hidden');
    guideCard.classList.remove('hidden');
    if (isWeChatUA()) {
      guideTitle.textContent = '微信内置网页无法做无标记空间固定';
      guideDesc.textContent = '当前只是全息预览。想直接对着地面/桌面固定人物（无需卡片），可进入微信原生 AR 小程序；安卓也可复制链接到 Chrome 开启 WebXR AR。';
    } else if (isAndroidUA()) {
      guideTitle.textContent = '当前浏览器不支持 WebXR AR';
      guideDesc.textContent = '安卓可点下方「在 Chrome 中打开」使用 ARCore 真空间定位；也可使用微信原生 AR 小程序。';
    } else if (/iPhone|iPad|iPod/i.test(navigator.userAgent || '')) {
      guideTitle.textContent = 'iPhone 网页端不支持无标记视频 AR';
      guideDesc.textContent = 'iOS Safari 未开放 WebXR AR。当前为预览画面；微信内做无卡片全息空间固定请使用下方原生小程序入口。';
    } else {
      guideTitle.textContent = '当前浏览器不支持网页空间定位（WebXR AR）';
      guideDesc.textContent = '当前画面仅为全息预览，未做空间固定。请用手机微信扫小程序码体验原生空间 AR，或在安卓 Chrome 中使用 WebXR AR。';
    }

    if (isAndroidUA()) {
      btnChrome.style.display = '';
      btnChrome.href = buildChromeIntentUrl();
    } else {
      btnChrome.style.display = 'none';
    }
  }
}

function probeMiniProgramQr() {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = './wei-mini-qrcode.png';
  });
}

const clock = new THREE.Clock();
function animatePreview() {
  if (xrSession) return;
  requestAnimationFrame(animatePreview);
  const elapsed = clock.getElapsedTime();
  anchor.visible = true;
  floorRing.material.opacity = 0.3 + 0.12 * Math.sin(elapsed * 3.0);
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    danceVideo.pause();
  } else {
    ensureVideoPlaying();
  }
});

window.addEventListener('pagehide', () => {
  stopPreviewCamera();
  danceVideo.pause();
});

btnAudio.addEventListener('click', toggleAudio);
btnXrAudio.addEventListener('click', toggleAudio);
btnStartXr.addEventListener('click', startWebXr);
btnXrExit.addEventListener('click', () => xrSession?.end());
btnXrRescan.addEventListener('click', resetXrPlacement);

btnMini.addEventListener('click', async () => {
  miniModal.classList.remove('hidden');
  const exists = await probeMiniProgramQr();
  miniQrImg.style.display = exists ? 'block' : 'none';
  miniQrMissing.style.display = exists ? 'none' : 'block';
  if (exists && !miniQrImg.src.endsWith('wei-mini-qrcode.png')) {
    miniQrImg.src = './wei-mini-qrcode.png';
  }
});
miniQrImg.src = './wei-mini-qrcode.png';
miniQrImg.style.display = 'none';
miniQrMissing.style.display = 'block';
miniQrImg.addEventListener('load', () => {
  miniQrImg.style.display = 'block';
  miniQrMissing.style.display = 'none';
});
miniQrImg.addEventListener('error', () => {
  miniQrImg.style.display = 'none';
  miniQrMissing.style.display = 'block';
});

btnCloseMini.addEventListener('click', () => miniModal.classList.add('hidden'));
miniModal.addEventListener('click', (e) => {
  if (e.target === miniModal) miniModal.classList.add('hidden');
});

btnCopyLink.addEventListener('click', async () => {
  const url = window.location.href;
  try {
    await navigator.clipboard.writeText(url);
    showHint('链接已复制，请用系统浏览器（安卓 Chrome）打开', 3200);
  } catch {
    showHint('请点右上角「···」选择用浏览器打开', 3200);
  }
});

// Preview gestures: pinch to resize hologram
(() => {
  const pointers = new Map();
  let lastPinch = null;
  renderer.domElement.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      lastPinch = Math.hypot(a.x - b.x, a.y - b.y);
    }
  });
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && lastPinch && previewMode) {
      const [a, b] = Array.from(pointers.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      previewScale = THREE.MathUtils.clamp(previewScale * (d / lastPinch), 0.5, 2.2);
      anchor.scale.setScalar(previewScale);
      lastPinch = d;
    }
  });
  const up = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) lastPinch = null;
  };
  renderer.domElement.addEventListener('pointerup', up);
  renderer.domElement.addEventListener('pointercancel', up);
})();

(async function bootstrap() {
  updateAudioLabels();
  loadDanceVideo();
  placePreviewAnchor();
  requestAnimationFrame(animatePreview);
  const xrOk = await detectWebXr();
  refreshEntryCards(xrOk);
  if (!xrOk) startPreviewCamera();
})();
