import * as THREE from 'three';

const VIDEO_URL = './videos/wei-dance-sbs.mp4';
const CARD_IMG_URL = './ar-card-wei-dance.png';
const HOLO_HEIGHT_CARD = 0.9; // Hologram video height measured in card-width units

const camEl = document.getElementById('cam');
const glHost = document.getElementById('gl');
const spinnerEl = document.getElementById('spinner');
const btnAudio = document.getElementById('btn-audio');
const btnPose = document.getElementById('btn-pose');
const btnCard = document.getElementById('btn-card');
const trackHud = document.getElementById('track-hud');
const trackTitle = document.getElementById('track-title');
const trackSub = document.getElementById('track-sub');
const trackThumb = document.getElementById('track-thumb');
const btnViewCard = document.getElementById('btn-view-card');
const btnFreeHud = document.getElementById('btn-free-hud');
const lockBadge = document.getElementById('lock-badge');
const lockText = document.getElementById('lock-text');
const startCta = document.getElementById('start-cta');
const btnStartCam = document.getElementById('btn-start-cam');
const hintEl = document.getElementById('hint');
const previewBanner = document.getElementById('preview-banner');
const cardModal = document.getElementById('card-modal');
const btnCloseCard = document.getElementById('btn-close-card');

const lowPower =
  (typeof navigator !== 'undefined' && navigator.deviceMemory <= 4) ||
  (typeof navigator !== 'undefined' && navigator.hardwareConcurrency <= 4);

let hintTimer = null;
function showHint(msg, autoHideMs = 2400) {
  if (!msg) return;
  hintEl.textContent = msg;
  hintEl.classList.add('show');
  clearTimeout(hintTimer);
  if (autoHideMs > 0) {
    hintTimer = setTimeout(() => hintEl.classList.remove('show'), autoHideMs);
  }
}

// ============================================================================
// 1. SBS Alpha-Split Hologram Video & Projected Shadow Shaders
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

    rgb *= mix(0.92, 1.0, smoothstep(0.0, 0.035, vUv.y));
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
    p.x -= p.y * 0.14;
    float blur = mix(0.004, 0.02, p.y);
    float s = sampleMask(p) * 2.0;
    s += sampleMask(p + vec2(blur, 0.0)) + sampleMask(p - vec2(blur, 0.0));
    s += sampleMask(p + vec2(0.0, blur)) + sampleMask(p - vec2(0.0, blur));
    s += sampleMask(p + vec2(blur, blur) * 0.7) + sampleMask(p - vec2(blur, blur) * 0.7);
    s += sampleMask(p + vec2(blur, -blur) * 0.7) + sampleMask(p - vec2(blur, -blur) * 0.7);
    s /= 10.0;
    float fade = (1.0 - smoothstep(0.18, 0.98, p.y)) * smoothstep(0.0, 0.05, p.y);
    float alpha = smoothstep(0.08, 0.85, s) * fade * uShadowOpacity;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(0.02, 0.03, 0.06, alpha);
  }
`;

// ============================================================================
// 2. Three Scene (MindAR model-view space: camera fixed at origin, near 10 far 1e5)
// ============================================================================
const scene = new THREE.Scene();
const w0 = glHost.clientWidth || window.innerWidth;
const h0 = glHost.clientHeight || window.innerHeight;
const camera = new THREE.PerspectiveCamera(45, w0 / h0, 10, 100000);
camera.matrixAutoUpdate = false;
camera.matrix.identity();
camera.matrixWorld.identity();
camera.matrixWorldInverse.identity();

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

// Anchor driven directly by MindAR worldMatrix * targetPostMatrix
const anchor = new THREE.Group();
anchor.visible = false;
anchor.matrixAutoUpdate = false;
scene.add(anchor);

// Pose adapter: stands video upright relative to table card or vertical screen card
const poseGroup = new THREE.Group();
anchor.add(poseGroup);

const yawGroup = new THREE.Group();
poseGroup.add(yawGroup);

const scaleGroup = new THREE.Group();
yawGroup.add(scaleGroup);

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

const subjectMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(HOLO_HEIGHT_CARD * (560 / 864), HOLO_HEIGHT_CARD).translate(
    0,
    HOLO_HEIGHT_CARD / 2,
    0
  ),
  sbsMaterial
);
subjectMesh.renderOrder = 3;
scaleGroup.add(subjectMesh);

// Floor effects live on poseGroup's y=0 plane (card surface in flat mode)
const floorGroup = new THREE.Group();
poseGroup.add(floorGroup);

const aoCanvas = document.createElement('canvas');
aoCanvas.width = 128;
aoCanvas.height = 128;
const aoCtx = aoCanvas.getContext('2d');
const aoGrad = aoCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
aoGrad.addColorStop(0, 'rgba(0, 0, 0, 0.48)');
aoGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.2)');
aoGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
aoCtx.fillStyle = aoGrad;
aoCtx.fillRect(0, 0, 128, 128);

const contactShadow = new THREE.Mesh(
  new THREE.PlaneGeometry(0.72, 0.44),
  new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(aoCanvas),
    transparent: true,
    depthWrite: false,
  })
);
contactShadow.rotation.x = -Math.PI / 2;
contactShadow.position.y = 0.002;
floorGroup.add(contactShadow);

const stageRingMat = new THREE.MeshBasicMaterial({
  color: 0x38e8ff,
  transparent: true,
  opacity: 0.42,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const stageRing = new THREE.Mesh(
  new THREE.RingGeometry(0.31, 0.335, 64).rotateX(-Math.PI / 2),
  stageRingMat
);
stageRing.position.y = 0.004;
floorGroup.add(stageRing);

const rippleMat = new THREE.MeshBasicMaterial({
  color: 0x34d399,
  transparent: true,
  opacity: 0,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const rippleRing = new THREE.Mesh(
  new THREE.RingGeometry(0.32, 0.365, 64).rotateX(-Math.PI / 2),
  rippleMat
);
rippleRing.position.y = 0.005;
floorGroup.add(rippleRing);

const shadowMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
    uShadowOpacity: { value: 0.32 },
  },
  vertexShader: SBS_VERTEX_SHADER,
  fragmentShader: SHADOW_FRAGMENT_SHADER,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const castShadowMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(HOLO_HEIGHT_CARD * 0.72, HOLO_HEIGHT_CARD * 0.5).rotateX(-Math.PI / 2),
  shadowMaterial
);
castShadowMesh.position.set(0, 0.003, -HOLO_HEIGHT_CARD * 0.24);
castShadowMesh.renderOrder = 1;
floorGroup.add(castShadowMesh);

// Subtle grid shown only in explicit free preview mode
const freeGrid = new THREE.GridHelper(4, 16, 0x38e8ff, 0x1e293b);
freeGrid.position.y = -0.002;
freeGrid.material.transparent = true;
freeGrid.material.opacity = 0.25;
freeGrid.visible = false;
floorGroup.add(freeGrid);

function syncVideoAspect() {
  if (!danceVideo.videoWidth || !danceVideo.videoHeight) return;
  const singleW = danceVideo.videoWidth * 0.5;
  const singleH = danceVideo.videoHeight;
  const aspect = THREE.MathUtils.clamp(singleW / singleH, 0.3, 1.4);
  sbsMaterial.uniforms.uTexelSize.value.set(1 / singleW, 1 / singleH);

  const width = HOLO_HEIGHT_CARD * aspect;
  subjectMesh.geometry.dispose();
  subjectMesh.geometry = new THREE.PlaneGeometry(width, HOLO_HEIGHT_CARD).translate(0, HOLO_HEIGHT_CARD / 2, 0);
}

// ============================================================================
// 3. Video Playback & Audio
// ============================================================================
let videoLoaded = false;
let audioUnlocked = false;

function updateAudioButton() {
  const isMuted = danceVideo.muted;
  btnAudio.textContent = isMuted ? '🔇 开声' : '🔊 静音';
  btnAudio.classList.toggle('accent', isMuted);
}

async function ensureVideoPlaying() {
  if (!videoLoaded) return;
  if (danceVideo.paused) {
    try {
      await danceVideo.play();
    } catch {
      danceVideo.muted = true;
      updateAudioButton();
      await danceVideo.play().catch(() => {});
    }
  }
}

function unmuteFromGesture(showFeedback = true) {
  if (!videoLoaded) return;
  danceVideo.muted = false;
  audioUnlocked = true;
  updateAudioButton();
  ensureVideoPlaying();
  if (showFeedback) showHint('已开启原声音乐', 1400);
}

function toggleAudio() {
  danceVideo.muted = !danceVideo.muted;
  audioUnlocked = !danceVideo.muted;
  updateAudioButton();
  ensureVideoPlaying();
}

function loadDanceVideo() {
  return new Promise((resolve) => {
    const onReady = () => {
      cleanup();
      videoLoaded = true;
      syncVideoAspect();
      ensureVideoPlaying();
      resolve(true);
    };
    const onErr = () => {
      cleanup();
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
// 4. MindAR Image-Target Tracking (WeChat friendly: no WebXR / IMU required)
// ============================================================================
let controller = null;
let targetDimensions = [];
let postMatrices = [];
let isEngineActive = false;
let engineStarting = false;
let cameraStream = null;

// mode: 'card' (MindAR card tracking) | 'free' (explicit non-anchored preview)
let mode = 'card';
let poseMode = 'flat'; // 'flat' (card lying flat on table) | 'vertical' (card upright on screen/stand)
let hasLock = false;
let activeTargetIndex = -1;
let hRatio = 880 / 660;
let popProgress = 1;
let rippleProgress = 1;
let userScale = 1.0;
let currentScale = 1.0;
let targetYawOffset = 0;
let currentYawOffset = 0;
let autoYaw = 0;
const viewerLocalTmp = new THREE.Vector3();

function buildPostMatrices() {
  postMatrices = targetDimensions.map(([tw, th]) =>
    new THREE.Matrix4()
      .makeTranslation(tw / 2, th / 2, 0)
      .multiply(new THREE.Matrix4().makeScale(tw, tw, tw))
  );
}

function applyPoseMode() {
  btnPose.textContent = poseMode === 'flat' ? '平放模式' : '竖放模式';
  btnPose.classList.toggle('active-mode', poseMode === 'vertical');

  if (mode === 'free') {
    poseGroup.rotation.set(0, 0, 0);
    poseGroup.position.set(0, 0, 0);
    floorGroup.visible = true;
    freeGrid.visible = true;
    lockText.textContent = '自由预览';
    return;
  }

  freeGrid.visible = false;
  if (poseMode === 'flat') {
    // Card lying flat: card +Z points up out of table -> pose +Y rotated to +Z
    poseGroup.rotation.set(Math.PI / 2, 0, 0);
    poseGroup.position.set(0, 0, 0);
    floorGroup.visible = true;
  } else {
    // Card standing upright: card +Y is world up, feet near card bottom edge
    poseGroup.rotation.set(0, 0, 0);
    poseGroup.position.set(0, -hRatio / 2 + 0.04, 0.015);
    floorGroup.visible = false;
  }
  if (hasLock) {
    lockText.textContent = poseMode === 'flat' ? '已固定在卡片 · 平放' : '已固定在卡片 · 竖放';
  }
}

function showGuidance(title, sub) {
  trackTitle.textContent = title;
  trackSub.textContent = sub;
  trackHud.classList.remove('hidden');
  lockBadge.classList.remove('show');
}

function handleLock(targetIdx) {
  hasLock = true;
  popProgress = 0.02;
  rippleProgress = 0;
  anchor.visible = true;
  trackHud.classList.add('hidden');
  lockBadge.classList.add('show');
  applyPoseMode();
  ensureVideoPlaying();
  showHint(danceVideo.muted ? '已锁定卡片 · 点「开声」播放原声 · 双指缩放' : '已锁定卡片实景位置', 2200);
}

function handleLost() {
  if (!hasLock && !anchor.visible) return;
  hasLock = false;
  anchor.visible = false;
  rippleMat.opacity = 0;
  if (mode === 'card') {
    showGuidance('卡片已离开视野', '将镜头重新对准追踪卡片，人物会自动回到卡片原位');
  }
}

const tmpWorld = new THREE.Matrix4();
const tmpMvp = new THREE.Matrix4();

async function requestCameraStream() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('当前环境不支持调用摄像头');
  }
  const attempts = [
    { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
    { audio: false, video: { facingMode: 'environment' } },
    { audio: false, video: true },
  ];
  let lastErr = null;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (cameraStream) {
        cameraStream.getTracks().forEach((t) => t.stop());
      }
      cameraStream = stream;
      camEl.srcObject = stream;
      camEl.muted = true;
      await camEl.play();
      if (camEl.videoWidth && camEl.videoHeight) {
        camEl.setAttribute('width', String(camEl.videoWidth));
        camEl.setAttribute('height', String(camEl.videoHeight));
      }
      camEl.classList.add('live');
      return true;
    } catch (err) {
      lastErr = err;
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') break;
    }
  }
  throw lastErr || new Error('摄像头开启失败');
}

async function startCardTracking() {
  if (mode !== 'card') mode = 'card';
  previewBanner.classList.remove('show');
  startCta.classList.add('hidden');
  applyPoseMode();

  if (isEngineActive && controller) {
    if (hasLock) {
      anchor.visible = true;
      trackHud.classList.add('hidden');
      lockBadge.classList.add('show');
    } else {
      showGuidance('请将镜头对准追踪卡片', '对准你扫码的那张卡片，人物会自动固定在卡片上');
    }
    return true;
  }
  if (engineStarting) return false;

  engineStarting = true;
  showGuidance('正在初始化 AR 追踪…', '首次加载本地识别模型需几秒钟，请稍候');
  trackThumb.src = CARD_IMG_URL;

  try {
    if (!cameraStream) {
      try {
        await requestCameraStream();
      } catch (camErr) {
        spinnerEl.classList.add('hide');
        engineStarting = false;
        if (camErr?.name === 'NotAllowedError' || camErr?.name === 'PermissionDeniedError') {
          showGuidance('需要摄像头权限', '授权后对准追踪卡片即可固定全息人物');
        } else {
          showGuidance('相机暂未能自动开启', '点击下方按钮或轻点屏幕开启相机');
        }
        startCta.classList.remove('hidden');
        return false;
      }
    }

    if (!camEl.videoWidth || !camEl.videoHeight) {
      await new Promise((resolve) => {
        if (camEl.readyState >= 1 && camEl.videoWidth) return resolve();
        camEl.addEventListener('loadedmetadata', resolve, { once: true });
        setTimeout(resolve, 1500);
      });
    }

    const mindarUrl = new URL('./vendor/mindar/mindar-image.prod.js', window.location.href).href;
    const targetUrl = new URL('./targets/wei-card.mind', window.location.href).href;
    const [{ Controller }] = await Promise.all([
      import(/* @vite-ignore */ mindarUrl),
      videoLoaded ? Promise.resolve() : loadDanceVideo(),
    ]);

    if (!controller) {
      controller = new Controller({
        inputWidth: camEl.videoWidth || 1280,
        inputHeight: camEl.videoHeight || 720,
        filterMinCF: 0.0008,
        filterBeta: 0.008,
        warmupTolerance: 4,
        missTolerance: 10,
        maxTrack: 1,
        onUpdate: (data) => {
          if (data.type !== 'updateMatrix' || mode !== 'card' || !isEngineActive) return;
          if (data.worldMatrix) {
            const ti = data.targetIndex;
            const dims = targetDimensions[ti];
            if (!dims) return;
            if (activeTargetIndex !== ti) {
              activeTargetIndex = ti;
              hRatio = dims[1] / dims[0];
              applyPoseMode();
            }
            tmpWorld.fromArray(data.worldMatrix);
            tmpMvp.multiplyMatrices(tmpWorld, postMatrices[ti]);
            anchor.matrix.copy(tmpMvp);

            const wasLocked = hasLock;
            hasLock = true;
            anchor.visible = true;
            if (!wasLocked) {
              handleLock(ti);
            }
          } else {
            handleLost();
          }
        },
      });

      showGuidance('正在编译追踪目标…', '正在加载卡片特征数据');
      const info = await controller.addImageTargets(targetUrl);
      targetDimensions = info.dimensions || [];
      buildPostMatrices();
      if (targetDimensions[0]) hRatio = targetDimensions[0][1] / targetDimensions[0][0];
      applyPoseMode();

      resize();
      showGuidance('正在预热识别引擎…', '马上就能识别追踪卡片');
      await controller.dummyRun(camEl);
    }

    isEngineActive = true;
    engineStarting = false;
    spinnerEl.classList.add('hide');
    startCta.classList.add('hidden');
    hasLock = false;
    anchor.visible = false;
    controller.processVideo(camEl);
    resize();
    showGuidance('请将镜头对准追踪卡片', '对准你扫码的那张卡片（打印件或屏幕展示均可）');
    return true;
  } catch (err) {
    console.error('[Wei AR] Tracking init failed:', err);
    engineStarting = false;
    isEngineActive = false;
    spinnerEl.classList.add('hide');
    showHint('追踪引擎启动失败：' + (err?.message || '未知错误'), 4500);
    showGuidance('AR 追踪启动失败', '可检查网络后刷新重试，或先进入无卡预览');
    return false;
  }
}

function enterFreePreview() {
  mode = 'free';
  hasLock = false;
  previewBanner.classList.add('show');
  trackHud.classList.add('hidden');
  lockBadge.classList.remove('show');
  startCta.classList.add('hidden');
  ensureVideoPlaying();

  // Fixed in-view placement, clearly labeled as non-anchored preview
  poseMode = 'flat';
  applyPoseMode();
  freeGrid.visible = true;
  anchor.matrix
    .makeTranslation(0, -62, -300)
    .multiply(new THREE.Matrix4().makeScale(150, 150, 150));
  anchor.visible = true;
  popProgress = 1;
  userScale = 1.0;
  currentScale = 1.0;
}

function exitFreePreview() {
  mode = 'card';
  previewBanner.classList.remove('show');
  freeGrid.visible = false;
  hasLock = false;
  anchor.visible = false;
  applyPoseMode();
  startCardTracking();
}

function resize() {
  const cw = glHost.clientWidth || window.innerWidth;
  const ch = glHost.clientHeight || window.innerHeight;
  renderer.setSize(cw, ch);

  if (mode === 'free' || !controller || !camEl.videoWidth) {
    camera.fov = 45;
    camera.aspect = cw / ch;
    camera.updateProjectionMatrix();
    if (camEl.videoWidth) {
      camEl.style.top = '0px';
      camEl.style.left = '0px';
      camEl.style.width = `${cw}px`;
      camEl.style.height = `${ch}px`;
    }
    return;
  }

  const vw = camEl.videoWidth;
  const vh = camEl.videoHeight;
  camEl.setAttribute('width', String(vw));
  camEl.setAttribute('height', String(vh));
  const videoRatio = vw / vh;
  const containerRatio = cw / ch;
  let dispW, dispH;
  if (videoRatio > containerRatio) {
    dispH = ch;
    dispW = dispH * videoRatio;
  } else {
    dispW = cw;
    dispH = dispW / videoRatio;
  }

  const proj = controller.getProjectionMatrix();
  const inputRatio = controller.inputWidth / controller.inputHeight;
  const scaleFactor =
    inputRatio > containerRatio ? vw / controller.inputWidth : vh / controller.inputHeight;
  let visibleH;
  if (inputRatio > containerRatio) {
    visibleH = ch * scaleFactor;
  } else {
    visibleH = (cw / controller.inputWidth) * controller.inputHeight * scaleFactor;
  }

  const fovScale = ch / visibleH;
  const fov = (2 * Math.atan((1 / proj[5]) * fovScale) * 180) / Math.PI;

  camera.fov = fov;
  camera.near = 10;
  camera.far = 100000;
  camera.aspect = cw / ch;
  camera.updateProjectionMatrix();

  camEl.style.top = `${-(dispH - ch) / 2}px`;
  camEl.style.left = `${-(dispW - cw) / 2}px`;
  camEl.style.width = `${dispW}px`;
  camEl.style.height = `${dispH}px`;
}

// ============================================================================
// 5. Gestures & UI Bindings
// ============================================================================
function bindControls() {
  const el = renderer.domElement;
  const pointers = new Map();
  let lastPinchDist = null;
  let lastSingleX = null;
  let downPos = null;
  let dragged = false;

  const unlockAudioOnTouch = () => {
    ensureVideoPlaying();
  };

  el.addEventListener('pointerdown', (e) => {
    unlockAudioOnTouch();
    el.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      lastSingleX = e.clientX;
      downPos = { x: e.clientX, y: e.clientY };
      dragged = false;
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

    if (pointers.size === 1 && lastSingleX !== null) {
      const dx = e.clientX - lastSingleX;
      lastSingleX = e.clientX;
      if (downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 10) dragged = true;
      if (dragged && anchor.visible) {
        targetYawOffset = THREE.MathUtils.clamp(targetYawOffset + dx * 0.008, -1.1, 1.1);
      }
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastPinchDist && dist > 10) {
        userScale = THREE.MathUtils.clamp(userScale * (dist / lastPinchDist), 0.5, 2.2);
      }
      lastPinchDist = dist;
    }
  });

  const onUp = (e) => {
    const wasTap = pointers.size === 1 && !dragged;
    pointers.delete(e.pointerId);
    if (wasTap) {
      if (mode === 'free' || (mode === 'card' && hasLock)) {
        if (danceVideo.muted) unmuteFromGesture(true);
      } else if (!cameraStream) {
        startCardTracking();
      }
    }
    if (pointers.size === 1) {
      lastSingleX = Array.from(pointers.values())[0].x;
      lastPinchDist = null;
    } else if (pointers.size === 0) {
      lastSingleX = null;
      lastPinchDist = null;
      downPos = null;
    }
  };
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);

  btnAudio.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleAudio();
  });

  btnPose.addEventListener('click', (e) => {
    e.stopPropagation();
    if (mode === 'free') exitFreePreview();
    poseMode = poseMode === 'flat' ? 'vertical' : 'flat';
    applyPoseMode();
    showHint(poseMode === 'flat' ? '平放模式：卡片平放桌面，人物立于卡片中心' : '竖放模式：卡片竖直展示，人物立于卡片下沿', 2400);
  });

  const openCardModal = (e) => {
    e?.stopPropagation();
    cardModal.classList.remove('hidden');
  };
  btnCard.addEventListener('click', openCardModal);
  btnViewCard.addEventListener('click', openCardModal);
  trackThumb.addEventListener('click', openCardModal);
  btnCloseCard.addEventListener('click', (e) => {
    e.stopPropagation();
    cardModal.classList.add('hidden');
  });
  cardModal.addEventListener('click', (e) => {
    if (e.target === cardModal) cardModal.classList.add('hidden');
  });

  btnFreeHud.addEventListener('click', (e) => {
    e.stopPropagation();
    enterFreePreview();
  });
  previewBanner.addEventListener('click', () => exitFreePreview());
  btnStartCam.addEventListener('click', async (e) => {
    e.stopPropagation();
    startCta.classList.add('hidden');
    if (!videoLoaded) await loadDanceVideo();
    ensureVideoPlaying();
    startCardTracking();
  });
}

// ============================================================================
// 6. Render Loop & Lifecycle
// ============================================================================
const clock = new THREE.Clock();
let lastRadarMs = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (mode === 'card' && hasLock) {
    if (popProgress < 1) popProgress = Math.min(1, popProgress + dt * 3.2);
  }
  const easeOut = 1 - Math.pow(1 - popProgress, 3);

  const smooth = 1 - Math.exp(-dt * 14);
  currentScale += (userScale - currentScale) * smooth;
  scaleGroup.scale.setScalar(Math.max(0.01, currentScale * (mode === 'card' ? easeOut : 1)));

  currentYawOffset += (targetYawOffset - currentYawOffset) * smooth;

  // Keep base pinned to card center; smoothly turn flat video around vertical axis toward viewer
  // so user never sees a mirrored back-face or paper-thin edge while walking around the card.
  if (anchor.visible && mode === 'card' && hasLock) {
    anchor.updateMatrixWorld(true);
    viewerLocalTmp.set(0, 0, 0);
    poseGroup.worldToLocal(viewerLocalTmp);
    const desiredYaw = Math.atan2(viewerLocalTmp.x, viewerLocalTmp.z);
    let deltaYaw = desiredYaw - autoYaw;
    while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
    while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
    autoYaw += deltaYaw * (1 - Math.exp(-dt * 10));
    yawGroup.rotation.y = autoYaw + currentYawOffset;
  } else {
    yawGroup.rotation.y = currentYawOffset;
  }

  if (anchor.visible) {
    stageRingMat.opacity = 0.3 + 0.12 * Math.sin(elapsed * 3.2);
    if (rippleProgress < 1) {
      rippleProgress = Math.min(1, rippleProgress + dt * 2.0);
      rippleRing.scale.setScalar(1 + rippleProgress * 1.3);
      rippleMat.opacity = (1 - rippleProgress) * 0.7;
    } else {
      rippleMat.opacity = 0;
    }
  }

  renderer.render(scene, camera);

  const now = performance.now();
  if (now - lastRadarMs > 120) {
    lastRadarMs = now;
    window.__WEI_AR_STATE__ = {
      mode,
      poseMode,
      hasLock,
      targetIndex: activeTargetIndex,
      engineActive: isEngineActive,
      anchorVisible: anchor.visible,
      fov: camera.fov,
      videoReadyState: danceVideo.readyState,
      videoPaused: danceVideo.paused,
      anchorPos: anchor.visible ? [anchor.matrix.elements[12], anchor.matrix.elements[13], anchor.matrix.elements[14]] : null,
    };
  }
}

window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 200));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    danceVideo.pause();
  } else {
    if (camEl.paused && camEl.srcObject) camEl.play().catch(() => {});
    ensureVideoPlaying();
  }
});
window.addEventListener('pagehide', () => {
  if (controller) {
    try { controller.stopProcessVideo(); } catch {}
  }
  if (cameraStream) cameraStream.getTracks().forEach((t) => t.stop());
  danceVideo.pause();
});

window.__WEI_AR_DEBUG__ = { camera, anchor, poseGroup, scaleGroup, renderer };

bindControls();
updateAudioButton();
applyPoseMode();
resize();
loadDanceVideo();
startCardTracking();
animate();
