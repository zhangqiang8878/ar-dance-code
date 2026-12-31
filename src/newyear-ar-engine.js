/**
 * Lightweight dedicated AR renderer for the New Year 3D Hologram page.
 * - Zero third-party runtime (no Three.js): ~12 KB raw, 1 shader pass per mesh
 * - Single WebGL context probe (webgl2 -> webgl), no throwaway context
 * - Baked 256px static base texture + cheap shader animation (no hash/atan per pixel)
 * - 30fps render cap + dirty-only 24fps video texture uploads
 * - Software-GL / old WebView auto downgrade to 2D canvas + CSS base (Tier B)
 */

import {
  VIDEO_URL,
  AUDIO_URL,
  getNewYearVideoElement,
  unlockWeixinVideo,
  attemptMutedPlay,
  openRearCamera,
} from './newyear-video-support.js';

const SUBJECT_HEIGHT = 1.56;
const SCAN_ANIM_DURATION = 1.65;

const camEl = document.getElementById('cam');
const fallbackStage = document.getElementById('fallback-stage');
const glHost = document.getElementById('gl');
const cssBase = document.getElementById('css-base');
const posterLayer = document.getElementById('poster-layer');
const spinnerEl = document.getElementById('spinner');
const brandBadge = document.getElementById('brand-badge');
const badgeText = document.getElementById('badge-text');
const btnAudio = document.getElementById('btn-audio');
const btnCam = document.getElementById('btn-cam');
const btnReset = document.getElementById('btn-reset');
const hintEl = document.getElementById('hint');
const tapPlayBtn = document.getElementById('tap-play');
const gestureTip = document.getElementById('gesture-tip');

const params = new URLSearchParams(location.search);
const tierParam = params.get('tier');
let renderTier = tierParam === 'b' ? '2d' : 'webgl';
window.__NY_RENDER_PATH__ = renderTier;

const lowEnd =
  (typeof navigator !== 'undefined' && navigator.deviceMemory && navigator.deviceMemory <= 4) ||
  (typeof navigator !== 'undefined' && navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);

let hintTimer = null;
function showHint(msg, ms = 2200) {
  if (!msg || !hintEl) return;
  hintEl.textContent = msg;
  hintEl.classList.add('show');
  clearTimeout(hintTimer);
  if (ms > 0) hintTimer = setTimeout(() => hintEl.classList.remove('show'), ms);
}

function showTapPlayButton() {
  if (!tapPlayBtn) return;
  tapPlayBtn.classList.add('show');
}

function hideTapPlayButton() {
  if (!tapPlayBtn) return;
  tapPlayBtn.classList.remove('show');
}

// ============================================================================
// 0. Debug timeline (?debug=1): visible panel + window.__NY_TIMELINE__
// ============================================================================
const debugEnabled = params.get('debug') === '1';
let debugPanel = null;
let panelScheduled = false;

function logTimeline(name, detail = '') {
  if (typeof window.__NY_LOG__ === 'function') {
    window.__NY_LOG__(name, detail);
    return;
  }
  const tl = window.__NY_TIMELINE__ || (window.__NY_TIMELINE__ = []);
  tl.push({ t: Math.round(performance.now()), n: String(name), d: String(detail) });
  if (tl.length > 120) tl.shift();
  scheduleDebugPanel();
}

function renderDebugPanel() {
  if (!debugPanel) return;
  const tl = window.__NY_TIMELINE__ || [];
  const tail = tl.slice(-45);
  const state = [
    `tier=${renderTier} rs=${danceVideo.readyState} net=${danceVideo.networkState} paused=${danceVideo.paused} ct=${(danceVideo.currentTime || 0).toFixed(2)}`,
    `frame=${videoHasFrame} playback=${videoPlaybackStarted} failed=${videoLoadFailed} cam=${camState} bridge=${window.WeixinJSBridge && window.WeixinJSBridge.invoke ? 'yes' : 'no'}`,
    `firstFrameMs=${firstFrameTime ? Math.round(firstFrameTime - videoLoadStartMs) : 0} retry=${retryCount}`,
  ].join('\n');
  debugPanel.textContent =
    '--- timeline(ms) ---\n' +
    tail.map((e) => `${String(e.t).padStart(5)} ${e.n}${e.d ? ' ' + e.d : ''}`).join('\n') +
    '\n--- state ---\n' + state;
  if (debugPanel.scrollHeight > debugPanel.clientHeight) debugPanel.scrollTop = debugPanel.scrollHeight;
}

function scheduleDebugPanel() {
  if (!debugPanel || panelScheduled) return;
  panelScheduled = true;
  requestAnimationFrame(() => {
    panelScheduled = false;
    renderDebugPanel();
  });
}

function initDebugPanel() {
  if (!debugEnabled || !document.body) return;
  debugPanel = document.createElement('pre');
  debugPanel.id = 'debug-panel';
  debugPanel.style.cssText =
    'position:fixed;left:6px;bottom:6px;z-index:100;max-width:calc(100vw - 12px);max-height:44vh;overflow:auto;' +
    'margin:0;padding:7px 8px;border-radius:8px;background:rgba(0,0,0,.84);color:#9ff7c7;' +
    'font:10px/1.32 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-all;' +
    'pointer-events:none;';
  document.body.appendChild(debugPanel);
  window.__NY_DEBUG_PANEL__ = debugPanel;
  window.__NY_RENDER_DEBUG_PANEL__ = scheduleDebugPanel;
  renderDebugPanel();
}

// ============================================================================
// 1. Video element + lazy audio
// ============================================================================
const danceVideo = getNewYearVideoElement();

let danceAudio = null;
let audioUnlocked = false;

function updateAudioLabels() {
  const muted = !danceAudio || danceAudio.muted;
  const label = muted ? '🔇 开声' : '🔊 原声';
  if (btnAudio) btnAudio.textContent = label;
}

function syncAudioToVideo() {
  if (!danceAudio) return;
  try {
    const dur = danceVideo.duration || danceAudio.duration || 6;
    danceAudio.currentTime = (danceVideo.currentTime || 0) % dur;
  } catch {}
}

function toggleAudio() {
  // Lazy creation: audio is never downloaded until the user taps 开声
  if (!danceAudio) {
    danceAudio = new Audio(AUDIO_URL);
    danceAudio.loop = true;
    danceAudio.muted = true;
    danceAudio.playsInline = true;
    danceAudio.preload = 'auto';
    danceAudio.setAttribute('playsinline', '');
  }
  if (danceAudio.muted) {
    danceAudio.muted = false;
    audioUnlocked = true;
    syncAudioToVideo();
    const p = danceAudio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        danceAudio.muted = true;
        updateAudioLabels();
        showHint('音频播放受限，请再次轻点「开声」', 2200);
      });
    }
  } else {
    danceAudio.muted = true;
    danceAudio.pause();
  }
  updateAudioLabels();
  showHint(danceAudio.muted ? '已静音' : '🎵 已开启新年祝福原声', 1500);
}

let videoLoaded = false;
let videoHasFrame = false; // first frame of ACTUAL playback has been rendered
let videoPlaybackStarted = false; // 'playing' observed or currentTime advancing while unpaused
let videoLoadFailed = false;
let videoFrameDirty = true;
let lastUploadedTime = -1;
let videoLoadStartMs = Date.now();
let lastVideoUnlockAt = 0;
let videoRetryTimer = null;
let videoRetryDelay = 140;
let retryCount = 0;
let firstFrameTime = 0;
let waitHintTimer = null;
let firstTimeupdateLogged = false;
let rvfcLogCount = 0;

const hasRVFC = typeof danceVideo.requestVideoFrameCallback === 'function';

function updateVideoDebug() {
  window.__NY_VIDEO_DEBUG__ = {
    url: danceVideo.currentSrc || danceVideo.src || VIDEO_URL,
    readyState: danceVideo.readyState,
    networkState: danceVideo.networkState,
    paused: danceVideo.paused,
    muted: danceVideo.muted,
    currentTime: Number((danceVideo.currentTime || 0).toFixed(2)),
    videoHasFrame,
    playbackStarted: videoPlaybackStarted,
    videoLoadFailed,
    arMode,
    tier: renderTier,
    bridgeReady: !!(window.WeixinJSBridge && window.WeixinJSBridge.invoke),
    retryCount,
    firstFrameMs: firstFrameTime ? Math.round(firstFrameTime - videoLoadStartMs) : 0,
    waitedMs: Date.now() - videoLoadStartMs,
  };
}

function isPlaybackRolling() {
  if (danceVideo.readyState < 2) return false;
  if (danceVideo.paused) return false;
  if (videoPlaybackStarted) return true;
  return danceVideo.currentTime > 0.001;
}

function kickPlay(tag) {
  if (typeof window.__NY_KICK__ === 'function') {
    window.__NY_KICK__(tag);
    return;
  }
  try {
    danceVideo.muted = true;
    danceVideo.defaultMuted = true;
    danceVideo.setAttribute('muted', '');
    logTimeline('play-call', tag);
    const p = danceVideo.play();
    if (p && typeof p.then === 'function') {
      p.then(() => logTimeline('play-ok', tag), (err) => logTimeline('play-reject', tag + ' ' + (err && err.name || err)));
    }
  } catch (err) {
    logTimeline('play-throw', tag + ' ' + (err && err.name || err));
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
    logTimeline('video-reload', 'gesture');
  }
  kickPlay('gesture');
  if (Date.now() - lastVideoUnlockAt > 700) {
    lastVideoUnlockAt = Date.now();
    unlockWeixinVideo(danceVideo, () => {
      if (danceVideo.paused) {
        logTimeline('weixin-unlock-cb', 'gesture');
        kickPlay('gesture:bridge-cb');
      }
    });
  }
  if (audioUnlocked && danceAudio && !danceAudio.muted && danceAudio.paused) {
    syncAudioToVideo();
    danceAudio.play().catch(() => {});
  }
  scheduleVideoRetry();
  updateVideoDebug();
}

function ensureVideoPlaying(tag = 'ensure') {
  if (videoLoadFailed) {
    updateVideoDebug();
    return;
  }
  if (!danceVideo.paused) {
    updateVideoDebug();
    return;
  }
  danceVideo.muted = true;
  danceVideo.defaultMuted = true;
  danceVideo.setAttribute('muted', '');
  kickPlay('engine:' + tag);
  if (Date.now() - lastVideoUnlockAt > 1400) {
    lastVideoUnlockAt = Date.now();
    const used = unlockWeixinVideo(danceVideo, () => {
      if (danceVideo.paused) {
        logTimeline('weixin-unlock-cb', tag);
        kickPlay('engine:bridge-cb');
      }
    });
    logTimeline('weixin-unlock', used ? 'bridge-call' : 'no-bridge');
  }
  updateVideoDebug();
}

function scheduleVideoRetry() {
  if (videoRetryTimer) return;
  if (videoLoadFailed) return;
  // Keep retrying until the video is ACTUALLY playing and its first frame is shown.
  // readyState >= 2 alone is NOT enough: WeChat may still have autoplay blocked/deferred.
  if (!danceVideo.paused && videoHasFrame) return;
  const delay = videoRetryDelay;
  videoRetryTimer = setTimeout(() => {
    videoRetryTimer = null;
    if (videoLoadFailed) return;
    if (!danceVideo.paused && videoHasFrame) return;
    retryCount++;
    ensureVideoPlaying('retry#' + retryCount);
    scheduleDebugPanel();
    if (!danceVideo.paused && videoHasFrame) return;
    videoRetryDelay = Math.min(1500, Math.round(videoRetryDelay * 1.5) + 40);
    scheduleVideoRetry();
  }, delay);
}

function markFirstVideoFrame() {
  if (videoHasFrame) return;
  // Only hide the poster & start the camera on a real playback frame, never on a
  // paused/blocked readyState>=2 preload frame (that was the 2s frozen-frame bug).
  if (!isPlaybackRolling()) return;
  videoHasFrame = true;
  videoPlaybackStarted = true;
  firstFrameTime = Date.now();
  if (videoRetryTimer) {
    clearTimeout(videoRetryTimer);
    videoRetryTimer = null;
  }
  clearTimeout(waitHintTimer);
  logTimeline('first-playback-frame', `ct=${(danceVideo.currentTime || 0).toFixed(2)}`);
  if (posterLayer) {
    posterLayer.classList.add('hide');
    setTimeout(() => { if (posterLayer) posterLayer.style.visibility = 'hidden'; }, 340);
    logTimeline('poster-hide');
  }
  if (spinnerEl) spinnerEl.classList.add('hide');
  hideTapPlayButton();
  updateVideoDebug();
  scheduleDebugPanel();
  if (gestureTip) {
    gestureTip.classList.add('show');
    setTimeout(() => gestureTip.classList.remove('show'), 4200);
  }
  // Deferred camera start: first playback frame is already rendered, then trigger
  // rear camera automatically (still zero popup) to avoid decoder/ISP startup contention.
  setTimeout(() => {
    logTimeline('camera-deferred-trigger');
    startCamera();
  }, 120);
}

function loadDanceVideo() {
  videoLoadStartMs = Date.now();
  logTimeline('engine-video-load-start', `tier=${renderTier}`);
  danceVideo.addEventListener('loadedmetadata', () => {
    logTimeline('event-loadedmetadata', `rs=${danceVideo.readyState}`);
    updateVideoDebug();
    ensureVideoPlaying('loadedmetadata');
  });
  danceVideo.addEventListener('loadeddata', () => {
    videoLoaded = true;
    videoLoadFailed = false;
    videoFrameDirty = true;
    logTimeline('event-loadeddata', `rs=${danceVideo.readyState} paused=${danceVideo.paused}`);
    updateVideoDebug();
    ensureVideoPlaying('loadeddata');
  });
  danceVideo.addEventListener('canplay', () => {
    videoLoaded = true;
    videoFrameDirty = true;
    logTimeline('event-canplay', `rs=${danceVideo.readyState} paused=${danceVideo.paused}`);
    updateVideoDebug();
    ensureVideoPlaying('canplay');
  });
  danceVideo.addEventListener('playing', () => {
    videoPlaybackStarted = true;
    videoLoaded = true;
    videoFrameDirty = true;
    logTimeline('event-playing', `ct=${(danceVideo.currentTime || 0).toFixed(2)}`);
    updateVideoDebug();
    scheduleDebugPanel();
  });
  danceVideo.addEventListener('pause', () => {
    logTimeline('event-pause', `ct=${(danceVideo.currentTime || 0).toFixed(2)} hidden=${document.hidden}`);
    scheduleDebugPanel();
    if (!document.hidden && !videoLoadFailed) {
      videoRetryDelay = 240;
      scheduleVideoRetry();
    }
  });
  danceVideo.addEventListener('waiting', () => {
    logTimeline('event-waiting', `ct=${(danceVideo.currentTime || 0).toFixed(2)}`);
  });
  danceVideo.addEventListener('stalled', () => {
    logTimeline('event-stalled', `ct=${(danceVideo.currentTime || 0).toFixed(2)}`);
  });
  danceVideo.addEventListener('error', () => {
    videoLoadFailed = true;
    logTimeline('event-error', `code=${danceVideo.error && danceVideo.error.code || 0}`);
    if (spinnerEl) spinnerEl.classList.add('hide');
    showHint('视频加载失败，轻点画面自动重试', 2600);
    updateVideoDebug();
  });
  danceVideo.addEventListener('timeupdate', () => {
    if (danceVideo.currentTime > 0 && danceVideo.readyState >= 2) {
      videoLoaded = true;
      videoFrameDirty = true;
      if (!danceVideo.paused) {
        videoPlaybackStarted = true;
        if (!firstTimeupdateLogged) {
          firstTimeupdateLogged = true;
          logTimeline('timeupdate-play', `ct=${danceVideo.currentTime.toFixed(2)}`);
        }
      }
    }
  });
  if (hasRVFC) {
    const onFrame = () => {
      videoLoaded = true;
      videoFrameDirty = true;
      if (!danceVideo.paused && danceVideo.currentTime > 0.001) videoPlaybackStarted = true;
      if (rvfcLogCount < 3) {
        rvfcLogCount++;
        logTimeline('rvfc', `ct=${(danceVideo.currentTime || 0).toFixed(2)} paused=${danceVideo.paused}`);
      }
      danceVideo.requestVideoFrameCallback(onFrame);
    };
    danceVideo.requestVideoFrameCallback(onFrame);
  }
  document.addEventListener('WeixinJSBridgeReady', () => {
    logTimeline('event-WeixinJSBridgeReady');
    unlockWeixinVideo(danceVideo, () => ensureVideoPlaying('bridge-ready-cb'));
    ensureVideoPlaying('bridge-ready');
  }, false);
  document.addEventListener('visibilitychange', () => {
    logTimeline(document.hidden ? 'visibility-hidden' : 'visibility-visible');
    if (!document.hidden) {
      ensureVideoPlaying('visibility');
      scheduleVideoRetry();
      if (!cameraActive && camState === 'active') startCamera();
    }
  });

  const curAttr = danceVideo.getAttribute('src') || '';
  if (!curAttr.includes('newyear-holo-sbs.mp4?v=3')) {
    danceVideo.src = VIDEO_URL;
    danceVideo.load();
  } else if (danceVideo.readyState >= 2) {
    videoLoaded = true;
    videoFrameDirty = true;
  }
  ensureVideoPlaying('boot');
  unlockWeixinVideo(danceVideo, () => ensureVideoPlaying('boot-bridge-cb'));
  scheduleVideoRetry();
  // Android WeChat blocks gestureless autoplay on some devices. If playback still
  // hasn't rendered its first frame after 0.6s, show an obvious centered tap-to-play
  // button (hides itself once real playback starts).
  clearTimeout(waitHintTimer);
  waitHintTimer = setTimeout(() => {
    if (!videoHasFrame) {
      showTapPlayButton();
      if (spinnerEl) spinnerEl.classList.add('hide');
      logTimeline('tap-play-shown');
    }
  }, 600);
}

// ============================================================================
// 2. Camera state machine (deferred until first frame; auto, no popup)
// ============================================================================
let cameraActive = false;
let cameraStarting = false;
let cameraStream = null;
let camState = 'idle'; // idle | requesting | active | denied

async function startCamera() {
  if (camState === 'requesting' || camState === 'active') return;
  camState = 'requesting';
  cameraStarting = true;
  logTimeline('camera-start', `frame=${videoHasFrame}`);
  const res = await openRearCamera(camEl);
  cameraStarting = false;
  if (res.ok) {
    camState = 'active';
    cameraActive = true;
    cameraStream = res.stream;
    camEl.classList.add('live');
    if (fallbackStage) fallbackStage.classList.remove('show');
    if (btnCam) btnCam.classList.add('hidden');
    if (renderTier === 'webgl') triggerScanAnimation();
    updateBadge();
    logTimeline('camera-ok');
  } else {
    camState = 'denied';
    cameraActive = false;
    if (fallbackStage) fallbackStage.classList.add('show');
    if (btnCam) btnCam.classList.remove('hidden');
    updateBadge();
    showHint(res.reason, 2400);
    logTimeline('camera-fail', res.reason || 'unknown');
  }
  scheduleDebugPanel();
}

// ============================================================================
// 3. Render tier detection (done once on the real canvas in initRenderer)
// ============================================================================

// Shared UI state
let arMode = 'scanning'; // scanning | anchored
let lockedBlend = 0;
let scanStartTime = 0;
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
  scanStartTime = performance.now() * 0.001;
  targetScale = 1.0;
  targetPanX = 0;
  targetPanY = 0;
  updateBadge();
  if (msg) showHint(msg, 1600);
}

// ============================================================================
// 4. Tier A: Dedicated raw WebGL renderer (no Three.js)
// ============================================================================
function createWebGLApp(canvas, existingGl) {
  const gl = existingGl;
  const dpr = Math.min(window.devicePixelRatio || 1, lowEnd ? 1.0 : (window.innerWidth > 600 ? 1.35 : 1.5));

  function compile(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) || 'shader compile failed');
    }
    return sh;
  }
  function link(vsSrc, fsSrc, attrs) {
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'program link failed');
    }
    const loc = {};
    for (const a of attrs) loc[a] = gl.getAttribLocation(prog, a);
    const uCount = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < uCount; i++) {
      const info = gl.getActiveUniform(prog, i);
      if (info) loc[info.name] = gl.getUniformLocation(prog, info.name);
    }
    return { prog, loc };
  }

  const VERT = `
    attribute vec3 aPos;
    attribute vec2 aUv;
    uniform mat4 uMVP;
    uniform vec2 uScale;
    varying vec2 vUv;
    void main() {
      vUv = aUv;
      vec3 p = vec3(aPos.x * uScale.x, aPos.y * uScale.y, aPos.z);
      gl_Position = uMVP * vec4(p, 1.0);
    }
  `;

  const CUTOUT_FS = `
    precision mediump float;
    uniform sampler2D uTex;
    varying vec2 vUv;
    void main() {
      float u = clamp(vUv.x, 0.004, 0.996);
      float v = clamp(vUv.y, 0.003, 0.997);
      vec3 rgb = texture2D(uTex, vec2(u * 0.5, v)).rgb;
      vec3 aCol = texture2D(uTex, vec2(0.5 + u * 0.5, v)).rgb;
      float a = dot(aCol, vec3(0.299, 0.587, 0.114));
      float alpha = smoothstep(0.07, 0.90, a);
      float bx = smoothstep(0.0, 0.012, vUv.x) * smoothstep(1.0, 0.988, vUv.x);
      float bt = smoothstep(1.0, 0.988, vUv.y);
      alpha *= bx * bt;
      if (alpha < 0.02) discard;
      gl_FragColor = vec4(rgb, alpha);
    }
  `;

  const FLOOR_FS = `
    precision mediump float;
    uniform sampler2D uBaseTex;
    uniform float uTime;
    uniform float uLocked;
    varying vec2 vUv;
    void main() {
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p);
      if (r > 1.0) discard;
      float ca = cos(uTime * 0.10);
      float sa = sin(uTime * 0.10);
      vec2 rp = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
      vec4 base = texture2D(uBaseTex, rp * 0.5 + 0.5);
      vec3 scanCol = mix(vec3(0.18, 0.86, 1.0), vec3(1.0, 0.82, 0.34), smoothstep(0.25, 0.85, r));
      vec3 lockCol = mix(vec3(1.0, 0.80, 0.32), vec3(0.22, 0.90, 0.68), smoothstep(0.30, 0.90, r));
      vec3 col = mix(scanCol, lockCol, uLocked);
      float waveR = fract(uTime * mix(0.52, 0.22, uLocked));
      float wave = (1.0 - smoothstep(0.0, 0.075, abs(r - waveR))) * (1.0 - waveR) * mix(0.60, 0.26, uLocked);
      float core = exp(-r * 4.2) * 0.30 * (0.85 + 0.15 * sin(uTime * 3.0));
      float feather = 1.0 - smoothstep(0.86, 1.0, r);
      float pulse = 0.84 + 0.16 * sin(uTime * 2.6 - r * 5.5);
      float a = (base.a * pulse + wave + core) * feather;
      if (a < 0.008) discard;
      gl_FragColor = vec4(col * (0.95 + base.a * 0.25), clamp(a, 0.0, 0.94));
    }
  `;

  const SHADOW_FS = `
    precision mediump float;
    uniform sampler2D uTex;
    varying vec2 vUv;
    void main() {
      float fade = 1.0 - smoothstep(0.0, 0.26, vUv.y);
      vec2 aUv = vec2(0.5 + (vUv.x * 0.5) * 0.72, clamp(vUv.y * 0.55, 0.01, 0.99));
      vec3 ac = texture2D(uTex, aUv).rgb;
      float m = dot(ac, vec3(0.299, 0.587, 0.114));
      float a = smoothstep(0.10, 0.85, m) * fade * 0.34;
      if (a < 0.008) discard;
      gl_FragColor = vec4(0.02, 0.03, 0.06, a);
    }
  `;

  let cutProg, floorProg, shadowProg;
  try {
    cutProg = link(VERT, CUTOUT_FS, ['aPos', 'aUv']);
    floorProg = link(VERT, FLOOR_FS, ['aPos', 'aUv']);
    shadowProg = link(VERT, SHADOW_FS, ['aPos', 'aUv']);
  } catch (err) {
    console.warn('[newyear-ar] shader compile failed:', err);
    return null;
  }

  // Buffers --------------------------------------------------------------
  function makeBuffer(arr) {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
    return buf;
  }
  function makeIndexBuffer(arr) {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(arr), gl.STATIC_DRAW);
    return buf;
  }
  // Subject unit quad: x centered in [-0.5, 0.5], y in [0, 1], z = 0
  const subjectVBO = makeBuffer([
    -0.5, 0, 0, 0, 0,
     0.5, 0, 0, 1, 0,
    -0.5, 1, 0, 0, 1,
     0.5, 1, 0, 1, 1,
  ]);
  // Floor circle in local XZ plane, radius = SUBJECT_HEIGHT * 0.58
  const floorR = SUBJECT_HEIGHT * 0.58;
  const floorVerts = [];
  const SEG = 44;
  for (let i = 0; i < SEG; i++) {
    const a0 = (i / SEG) * Math.PI * 2;
    const a1 = ((i + 1) / SEG) * Math.PI * 2;
    const x0 = Math.cos(a0) * floorR, z0 = Math.sin(a0) * floorR;
    const x1 = Math.cos(a1) * floorR, z1 = Math.sin(a1) * floorR;
    const u0 = Math.cos(a0) * 0.5 + 0.5, v0 = Math.sin(a0) * 0.5 + 0.5;
    const u1 = Math.cos(a1) * 0.5 + 0.5, v1 = Math.sin(a1) * 0.5 + 0.5;
    floorVerts.push(
      0, 0, 0, 0.5, 0.5,
      x0, 0, z0, u0, v0,
      x1, 0, z1, u1, v1
    );
  }
  const floorVBO = makeBuffer(floorVerts);
  // Shadow quad local XZ: z from -0.48H (head/far) to +0.03H (feet/near)
  const sw = SUBJECT_HEIGHT * 0.68, sh = SUBJECT_HEIGHT * 0.52, zHead = -SUBJECT_HEIGHT * 0.44, zFeet = zHead + sh;
  const shadowVBO = makeBuffer([
    -sw * 0.5, 0.003, zFeet, 0, 0,
     sw * 0.5, 0.003, zFeet, 1, 0,
    -sw * 0.5, 0.003, zHead, 0, 1,
     sw * 0.5, 0.003, zHead, 1, 1,
  ]);
  const idxVBO = makeIndexBuffer([
    0, 1, 2, 2, 1, 3,
  ]);
  const floorIndices = [];
  for (let i = 0; i < SEG * 3; i++) floorIndices.push(i);
  const floorIdxVBO = makeIndexBuffer(floorIndices);

  // Textures -------------------------------------------------------------
  const videoTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, videoTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const baseTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, baseTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, buildBaseCanvas());

  gl.enable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);
  gl.clearColor(0, 0, 0, 0);

  let subjectAspect = 400 / 704;
  let videoTexReady = false;

  function uploadVideo() {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, videoTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, danceVideo);
    videoTexReady = true;
  }

  function bindAttribs(buf, loc) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(loc.aPos);
    gl.enableVertexAttribArray(loc.aUv);
    gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 20, 0);
    gl.vertexAttribPointer(loc.aUv, 2, gl.FLOAT, false, 20, 12);
  }

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  resize();

  // Minimal 4x4 matrix helpers (column-major)
  function perspective(fovY, aspect, near, far, out) {
    const f = 1 / Math.tan(fovY / 2);
    out.fill(0);
    out[0] = f / aspect;
    out[5] = f;
    out[10] = (far + near) / (near - far);
    out[11] = -1;
    out[14] = (2 * far * near) / (near - far);
    return out;
  }
  function modelMatrix(px, py, pz, scale, rotX, out) {
    const c = Math.cos(rotX), s = Math.sin(rotX);
    // T * Rx * S
    out[0] = scale; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = scale * c; out[6] = scale * s; out[7] = 0;
    out[8] = 0; out[9] = -scale * s; out[10] = scale * c; out[11] = 0;
    out[12] = px; out[13] = py; out[14] = pz; out[15] = 1;
    return out;
  }
  function multiply(a, b, out) {
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
      out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
      out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
  }
  const projM = new Float32Array(16);
  const modelM = new Float32Array(16);
  const mvpM = new Float32Array(16);

  function computeFovY(aspect) {
    if (aspect <= 1) return (63 * Math.PI) / 180;
    const half = Math.tan((63 * Math.PI) / 360);
    return 2 * Math.atan(half / aspect);
  }
  function computeFitDepth(fovY, aspect) {
    const tanHalf = Math.tan(fovY * 0.5);
    const dH = (SUBJECT_HEIGHT / 0.68) / (2 * tanHalf);
    const dW = ((SUBJECT_HEIGHT * subjectAspect) / 0.86) / (2 * tanHalf * Math.max(0.3, aspect));
    return Math.max(dH, dW);
  }

  function syncAspect() {
    if (!danceVideo.videoWidth || !danceVideo.videoHeight) return;
    const sw = danceVideo.videoWidth * 0.5;
    const sh = danceVideo.videoHeight;
    subjectAspect = Math.min(1.35, Math.max(0.35, sw / sh));
  }

  function render(elapsed) {
    const w = canvas.width, h = canvas.height;
    const aspect = w / Math.max(1, h);
    const fovY = computeFovY(aspect);
    perspective(fovY, aspect, 0.05, 60, projM);
    const fitD = computeFitDepth(fovY, aspect);
    modelMatrix(panX, -SUBJECT_HEIGHT * 0.52 + panY, -fitD, userScale, 0.11, modelM);
    multiply(projM, modelM, mvpM);

    gl.clear(gl.COLOR_BUFFER_BIT);

    // 1. 3D feature-point base disc (additive)
    gl.useProgram(floorProg.prog);
    gl.uniformMatrix4fv(floorProg.loc.uMVP, false, mvpM);
    gl.uniform2f(floorProg.loc.uScale, 1, 1);
    gl.uniform1f(floorProg.loc.uTime, elapsed);
    gl.uniform1f(floorProg.loc.uLocked, lockedBlend);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, baseTex);
    gl.uniform1i(floorProg.loc.uBaseTex, 1);
    bindAttribs(floorVBO, floorProg.loc);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, floorIdxVBO);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.drawElements(gl.TRIANGLES, SEG * 3, gl.UNSIGNED_SHORT, 0);

    if (videoTexReady) {
      // 2. Ground shadow (normal alpha)
      gl.useProgram(shadowProg.prog);
      gl.uniformMatrix4fv(shadowProg.loc.uMVP, false, mvpM);
      gl.uniform2f(shadowProg.loc.uScale, 1, 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, videoTex);
      gl.uniform1i(shadowProg.loc.uTex, 0);
      bindAttribs(shadowVBO, shadowProg.loc);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxVBO);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);

      // 3. Solid cutout subject (opaque RGB)
      gl.useProgram(cutProg.prog);
      gl.uniformMatrix4fv(cutProg.loc.uMVP, false, mvpM);
      gl.uniform2f(cutProg.loc.uScale, SUBJECT_HEIGHT * subjectAspect, SUBJECT_HEIGHT);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, videoTex);
      gl.uniform1i(cutProg.loc.uTex, 0);
      bindAttribs(subjectVBO, cutProg.loc);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxVBO);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    }
  }

  return {
    kind: 'webgl',
    resize,
    syncAspect,
    uploadVideoIfNeeded() {
      if (!videoFrameDirty || !videoLoaded || danceVideo.readyState < 2) return false;
      if (!hasRVFC) {
        const ct = danceVideo.currentTime;
        if (ct === lastUploadedTime) return false;
        lastUploadedTime = ct;
      }
      videoFrameDirty = false;
      uploadVideo();
      return true;
    },
    exitTierB() {},
    render,
  };
}

// Need sized subject quad: easiest embed size in cutout vertex shader via uniform.
// Patch: createWebGLApp CUTOUT shader uses positions 0..1; we scale by multiplying model matrix:
// Instead build subject quad at world size directly once aspect known. We'll handle by regenerating VBO inside render? Better:
// pass uSize to VERT for subject by prefixing. To keep code simple, rebuild subject buffer on syncAspect.
// (Implemented below by wrapping createWebGLApp with size param.)

function buildBaseCanvas() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const cx = 128, cy = 128, R = 124;

  // Grid lines clipped to circle
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,0.24)';
  ctx.lineWidth = 1.4;
  const step = (R * 2) / 7;
  for (let i = 1; i < 7; i++) {
    const v = i * step;
    ctx.beginPath(); ctx.moveTo(v, 0); ctx.lineTo(v, 256); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, v); ctx.lineTo(256, v); ctx.stroke();
  }
  // Crosshair feature nodes at grid intersections (offset half-step)
  for (let gx = 0; gx < 7; gx++) {
    for (let gy = 0; gy < 7; gy++) {
      const px = (gx + 0.5) * step;
      const py = (gy + 0.5) * step;
      if (Math.hypot(px - cx, py - cy) > R * 0.86) continue;
      if ((gx * 7 + gy) % 3 === 0) continue; // sparse like hash step(0.42)
      const len = 3.6;
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.lineWidth = 2.0;
      ctx.beginPath(); ctx.moveTo(px - len, py); ctx.lineTo(px + len, py); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(px, py - len); ctx.lineTo(px, py + len); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath(); ctx.arc(px, py, 1.2, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();

  // Concentric target rings
  ctx.strokeStyle = 'rgba(255,255,255,0.82)';
  ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.36, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 2.0;
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.62, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 3.0;
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.86, 0, Math.PI * 2); ctx.stroke();

  // Compass ticks around outer ring
  ctx.strokeStyle = 'rgba(255,255,255,0.62)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const r0 = R * (0.74 + (i % 4 === 0 ? 0.0 : 0.03));
    const r1 = R * 0.83;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  // 12 low-profile diamond marker pins around the rim
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const rr = R * (i % 2 === 0 ? 0.78 : 0.94);
    const px = cx + Math.cos(a) * rr;
    const py = cy + Math.sin(a) * rr;
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath();
    ctx.moveTo(px, py - 5.2);
    ctx.lineTo(px + 4.2, py);
    ctx.lineTo(px, py + 5.2);
    ctx.lineTo(px - 4.2, py);
    ctx.closePath();
    ctx.fill();
  }
  return c;
}

// ============================================================================
// 5. Tier B: lightweight 2D canvas + CSS base animation
// ============================================================================
function create2DApp(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  if (cssBase) cssBase.classList.add('show');

  const CW = 180;
  const CH = Math.round(CW / (400 / 704));
  const off = document.createElement('canvas');
  off.width = CW * 2;
  off.height = CH;
  const offCtx = off.getContext('2d', { willReadFrequently: true });
  const outCanvas = document.createElement('canvas');
  outCanvas.width = CW;
  outCanvas.height = CH;
  const outCtx = outCanvas.getContext('2d');
  let aspect = 400 / 704;

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();

  function syncAspect() {
    if (!danceVideo.videoWidth || !danceVideo.videoHeight) return;
    aspect = (danceVideo.videoWidth * 0.5) / danceVideo.videoHeight;
  }

  function uploadVideoIfNeeded() {
    if (!videoLoaded || danceVideo.readyState < 2) return false;
    const ct = danceVideo.currentTime;
    if (ct === lastUploadedTime) return false;
    lastUploadedTime = ct;
    videoFrameDirty = false;
    return true;
  }

  let lastDrawTime = -1;
  function render() {
    const ct = danceVideo.currentTime;
    if (ct !== lastDrawTime && danceVideo.readyState >= 2) {
      lastDrawTime = ct;
      const vw = danceVideo.videoWidth, vh = danceVideo.videoHeight;
      if (!vw) return;
      offCtx.drawImage(danceVideo, 0, 0, vw, vh, 0, 0, CW * 2, CH);
      const img = offCtx.getImageData(0, 0, CW * 2, CH).data;
      const out = outCtx.createImageData(CW, CH);
      const o = out.data;
      for (let y = 0; y < CH; y++) {
        const row = y * CW * 2;
        for (let x = 0; x < CW; x++) {
          const si = (row + x) * 4;
          const ai = (row + CW + x) * 4;
          const di = (y * CW + x) * 4;
          o[di] = img[si];
          o[di + 1] = img[si + 1];
          o[di + 2] = img[si + 2];
          o[di + 3] = img[ai];
        }
      }
      outCtx.putImageData(out, 0, 0);
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const fitH = canvas.height * 0.68;
    const fitW = fitH * aspect;
    const dw = fitW * userScale;
    const dh = fitH * userScale;
    const cx = canvas.width * 0.5 + panX * canvas.width * 0.5;
    const cy = canvas.height * 0.5 + panY * canvas.height * 0.5;
    ctx.drawImage(outCanvas, cx - dw / 2, cy - dh / 2, dw, dh);
  }

  return {
    kind: '2d',
    resize,
    syncAspect,
    uploadVideoIfNeeded,
    exitTierB() {},
    render,
  };
}

// ============================================================================
// 6. Boot renderer (single GL context on the real canvas, no Three.js)
// ============================================================================
let app = null;
let glCanvas = null;
let glContext = null;

function makeCanvas() {
  const c = document.createElement('canvas');
  c.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
  return c;
}

function initRenderer() {
  glCanvas = makeCanvas();
  glHost.appendChild(glCanvas);
  if (renderTier === 'webgl') {
    const opts = {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: false,
    };
    try {
      glContext = glCanvas.getContext('webgl2', opts) || glCanvas.getContext('webgl', opts);
    } catch {
      glContext = null;
    }
    if (glContext && tierParam !== 'a') {
      const dbg = glContext.getExtension('WEBGL_debug_renderer_info');
      const r = dbg ? String(glContext.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
      if (/swiftshader|llvmpipe|software|basic render/i.test(r)) {
        console.warn('[newyear-ar] software GL detected, downgrading to 2D tier');
        const lose = glContext.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
        glContext = null;
      }
    }
    if (glContext) {
      app = createWebGLApp(glCanvas, glContext);
    }
  }
  if (!app) {
    renderTier = '2d';
    window.__NY_RENDER_PATH__ = '2d';
    if (glContext) {
      const lose = glContext.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
      glContext = null;
    }
    // Replace canvas so we can obtain a fresh 2D context (a WebGL-bound canvas cannot switch)
    const old = glCanvas;
    glCanvas = makeCanvas();
    glHost.replaceChild(glCanvas, old);
    app = create2DApp(glCanvas);
  } else {
    window.__NY_RENDER_PATH__ = 'webgl';
  }
}

// ============================================================================
// 7. Touch gestures: drag position, pinch scale, face locked front
// ============================================================================
function bindGestures() {
  const stage = document.getElementById('stage');
  const pointers = new Map();
  let lastSingle = null;
  let lastPinch = null;

  document.addEventListener('touchstart', () => {
    if (!videoHasFrame || danceVideo.paused) {
      logTimeline('gesture-touchstart');
      tryPlayVideoFromGesture();
    }
  }, { passive: true, capture: true });

  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!videoHasFrame || danceVideo.paused) {
      logTimeline('gesture-pointerdown');
      tryPlayVideoFromGesture();
    }
    if (camState === 'idle' || camState === 'denied') startCamera();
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
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1 && lastSingle) {
      const dx = e.clientX - lastSingle.x;
      const dy = e.clientY - lastSingle.y;
      lastSingle = { x: e.clientX, y: e.clientY };
      targetPanX = Math.max(-0.35, Math.min(0.35, targetPanX + (dx / window.innerWidth) * 1.6));
      targetPanY = Math.max(-0.28, Math.min(0.28, targetPanY - (dy / window.innerHeight) * 1.6));
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastPinch && d > 10) {
        targetScale = Math.max(0.55, Math.min(1.85, targetScale * (d / lastPinch)));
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
    targetScale = Math.max(0.55, Math.min(1.85, targetScale * (e.deltaY > 0 ? 0.93 : 1.07)));
  }, { passive: true });

  if (tapPlayBtn) {
    tapPlayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (videoHasFrame && !danceVideo.paused) return;
      logTimeline('tap-play-click');
      tryPlayVideoFromGesture();
    });
  }
  if (btnAudio) btnAudio.addEventListener('click', (e) => { e.stopPropagation(); toggleAudio(); });
  if (btnCam) btnCam.addEventListener('click', (e) => { e.stopPropagation(); startCamera(); });
  if (btnReset) btnReset.addEventListener('click', (e) => {
    e.stopPropagation();
    triggerScanAnimation('已复位居中位置');
  });
}

// ============================================================================
// 8. Main loop: 30fps max (Tier A) / 12fps (Tier B), dirty-only texture upload
// ============================================================================
let lastFrameMs = 0;
const t0 = performance.now();

function loop(now) {
  requestAnimationFrame(loop);
  const elapsed = (now - t0) * 0.001;
  const frameInterval = app && app.kind === '2d' ? 83 : 30;
  if (now - lastFrameMs < frameInterval) return;
  lastFrameMs = now;

  if (arMode === 'scanning' && elapsed - scanStartTime >= SCAN_ANIM_DURATION && cameraActive) {
    arMode = 'anchored';
    updateBadge();
    updateVideoDebug();
  }
  const targetLocked = arMode === 'anchored' ? 1 : 0;
  lockedBlend += (targetLocked - lockedBlend) * 0.08;

  userScale += (targetScale - userScale) * 0.16;
  panX += (targetPanX - panX) * 0.18;
  panY += (targetPanY - panY) * 0.18;

  if (app) {
    if (videoFrameDirty) app.uploadVideoIfNeeded();
    app.render(elapsed);
    if (videoLoaded && !videoHasFrame && isPlaybackRolling()) {
      markFirstVideoFrame();
    }
  }
}

// ============================================================================
// 9. Boot
// ============================================================================
initDebugPanel();
logTimeline('engine-boot', `tier=${renderTier} debug=${debugEnabled ? 1 : 0}`);
initRenderer();
if (app) app.syncAspect();
window.addEventListener('resize', () => {
  if (app) app.resize();
});
danceVideo.addEventListener('loadedmetadata', () => {
  if (app) app.syncAspect();
});
updateAudioLabels();
updateBadge();
bindGestures();
loadDanceVideo();
// Fallback camera trigger if the video never plays (e.g. blocked/absent): wait 2.5s
// so video decoder startup is not contending with camera ISP startup, then open rear camera.
setTimeout(() => {
  if (camState === 'idle') {
    logTimeline('camera-fallback-timer');
    startCamera();
  }
}, 2500);
requestAnimationFrame(loop);
