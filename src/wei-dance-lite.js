/**
 * Lightweight Wei hologram renderer (no Three.js).
 *
 * Used automatically when WebGL2 is unavailable (older WeChat / iOS WebViews)
 * or when the main WebGL2 module fails to initialise. The hologram is drawn
 * with a tiny raw WebGL1 quad shader (or a 2D canvas screen-blend fallback as
 * a last resort), while the camera preview, physical-feature anchor tracker,
 * audio toggle and poster/tap-to-play flow stay the same as the main page.
 */

import { PhysicalAnchorTracker } from './ar/physicalAnchorTracker.js';
import {
  VIDEO_URL,
  AUDIO_URL,
  getWeiVideoElement,
  unlockWeixinVideo,
  attemptMutedPlay,
} from './wei-video-support.js';

const SBS_W = 512;
const SBS_H = 400;

const camEl = document.getElementById('cam');
const scanCanvas = document.getElementById('scan-canvas');
const scanCtx = scanCanvas.getContext('2d');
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

if (btnXr) btnXr.classList.add('hidden');
const xrOverlay = document.getElementById('xr-overlay');
if (xrOverlay) xrOverlay.classList.remove('active');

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
// 1. SBS video + optional audio
// ============================================================================
const danceVideo = getWeiVideoElement();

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

function updateAudioLabels() {
  const label = danceAudio.muted ? '🔇 开声' : '🔊 静音';
  if (btnAudio) btnAudio.textContent = label;
}

function syncAudioToVideo() {
  try {
    const dur = danceVideo.duration || danceAudio.duration || 10;
    danceAudio.currentTime = (danceVideo.currentTime || 0) % dur;
  } catch {}
}

function updateVideoDebug() {
  window.__WEI_VIDEO_DEBUG__ = {
    renderPath: 'lite',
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
  if (spinnerEl) spinnerEl.classList.add('hide');
  if (posterLoader) posterLoader.classList.add('hide');
  updateVideoDebug();
}

function refreshPosterOverlay() {
  updateVideoDebug();
  if (!posterLoader) return;
  if (videoHasFrame) {
    posterLoader.classList.add('hide');
    return;
  }
  posterLoader.classList.remove('hide');
  if (videoLoadFailed || danceVideo.error) {
    if (spinnerEl) spinnerEl.classList.add('hide');
    if (posterStatus) posterStatus.textContent = '视频加载失败 · 轻点下方按钮重试（请检查网络）';
    if (btnTapPlay) {
      btnTapPlay.textContent = '重新加载视频';
      btnTapPlay.classList.add('show');
    }
    return;
  }
  const waitedMs = Date.now() - videoLoadStartMs;
  if (!danceVideo.paused && danceVideo.readyState >= 2) {
    if (posterStatus) posterStatus.textContent = '首帧解码中…';
    if (btnTapPlay) {
      btnTapPlay.textContent = '轻点播放全息视频';
      btnTapPlay.classList.add('show');
    }
  } else if (danceVideo.readyState >= 2) {
    if (spinnerEl) spinnerEl.classList.add('hide');
    if (posterStatus) posterStatus.textContent = '视频已就绪 · 轻点开始播放全息视频';
    if (btnTapPlay) {
      btnTapPlay.textContent = '▶ 轻点播放全息视频';
      btnTapPlay.classList.add('show');
    }
  } else if (waitedMs > 4500) {
    if (posterStatus) posterStatus.textContent = '仍在加载视频 · 可轻点重试或检查网络';
    if (btnTapPlay) {
      btnTapPlay.textContent = '▶ 轻点播放 / 重新加载';
      btnTapPlay.classList.add('show');
    }
  } else {
    if (posterStatus) posterStatus.textContent = '正在加载全息视频 · 可轻点立即播放';
    if (btnTapPlay) {
      btnTapPlay.textContent = '▶ 轻点播放全息视频';
      btnTapPlay.classList.add('show');
    }
  }
}

function tryPlayVideoFromGesture() {
  danceVideo.muted = true;
  danceVideo.defaultMuted = true;
  danceVideo.setAttribute('muted', '');
  const p = danceVideo.play();
  if (p && typeof p.catch === 'function') p.catch(() => refreshPosterOverlay());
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

function loadDanceVideo() {
  videoLoadStartMs = Date.now();
  danceVideo.addEventListener('loadedmetadata', () => refreshPosterOverlay());
  danceVideo.addEventListener('loadeddata', () => {
    videoLoaded = true;
    videoLoadFailed = false;
    refreshPosterOverlay();
    ensureVideoPlaying();
  });
  danceVideo.addEventListener('error', () => {
    videoLoadFailed = true;
    if (spinnerEl) spinnerEl.classList.add('hide');
    updateVideoDebug();
    refreshPosterOverlay();
  });
  for (const evt of ['playing', 'waiting', 'stalled', 'abort', 'emptied', 'pause']) {
    danceVideo.addEventListener(evt, () => refreshPosterOverlay());
  }
  if (typeof danceVideo.requestVideoFrameCallback === 'function') {
    const onFrame = () => {
      if (!danceVideo.paused && danceVideo.currentTime > 0.02) {
        // actual texture upload happens in animate() before this marks the frame
        videoFrameCallbackSeen = true;
      } else if (!videoHasFrame) {
        danceVideo.requestVideoFrameCallback(onFrame);
      }
    };
    danceVideo.addEventListener('loadeddata', () => danceVideo.requestVideoFrameCallback(onFrame));
  }
  danceVideo.src = VIDEO_URL;
  danceVideo.load();
  refreshPosterOverlay();
  danceVideo.addEventListener('canplay', () => ensureVideoPlaying(), { once: true });
}

let videoFrameCallbackSeen = false;

function retryVideoLoad() {
  videoLoadFailed = false;
  videoHasFrame = false;
  textureUploaded = false;
  videoLoadStartMs = Date.now();
  if (posterStatus) posterStatus.textContent = '正在重新加载视频…';
  if (btnTapPlay) {
    btnTapPlay.textContent = '▶ 轻点播放全息视频';
    btnTapPlay.classList.remove('show');
  }
  if (spinnerEl) spinnerEl.classList.remove('hide');
  try { danceVideo.pause(); } catch {}
  danceVideo.muted = true;
  danceVideo.setAttribute('muted', '');
  danceVideo.src = VIDEO_URL + '&retry=' + Date.now();
  danceVideo.load();
  refreshPosterOverlay();
  attemptMutedPlay(danceVideo);
  unlockWeixinVideo(danceVideo, () => attemptMutedPlay(danceVideo));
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

// ============================================================================
// 2. Raw WebGL1 SBS hologram shader (with 2D canvas last-resort fallback)
// ============================================================================
const VERT_SRC = `
  attribute vec2 aPos;
  uniform vec4 uRect; // x0, yTop, x1, yBottom in clip space
  varying vec2 vUv;
  void main() {
    float u = aPos.x * 0.5 + 0.5;
    float v = 0.5 - aPos.y * 0.5; // 0 at top, 1 at bottom
    vUv = vec2(u, v);
    float x = mix(uRect.x, uRect.z, u);
    float y = mix(uRect.w, uRect.y, v);
    gl_Position = vec4(x, y, 0.0, 1.0);
  }
`;

const FRAG_SRC = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform vec2 uTexel;
  uniform float uTime;
  varying vec2 vUv;

  float alphaAt(vec2 uv) {
    vec2 p = vec2(0.5 + clamp(uv.x, 0.004, 0.996) * 0.5, clamp(uv.y, 0.002, 0.998));
    vec3 c = texture2D(uTex, p).rgb;
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    float u = clamp(vUv.x, 0.003, 0.997);
    float v = clamp(vUv.y, 0.002, 0.998);
    vec3 rgb = texture2D(uTex, vec2(u * 0.5, v)).rgb;
    float a0 = alphaAt(vUv);
    float a1 = alphaAt(vUv + vec2(uTexel.x, 0.0));
    float a2 = alphaAt(vUv - vec2(uTexel.x, 0.0));
    float a3 = alphaAt(vUv + vec2(0.0, uTexel.y));
    float a4 = alphaAt(vUv - vec2(0.0, uTexel.y));
    float aAvg = (a0 * 2.5 + a1 + a2 + a3 + a4) / 6.5;
    float alpha = smoothstep(0.06, 0.94, aAvg);
    float borderX = smoothstep(0.0, 0.012, vUv.x) * smoothstep(1.0, 0.988, vUv.x);
    float borderTop = smoothstep(1.0, 0.988, vUv.y);
    alpha *= borderX * borderTop;
    if (alpha < 0.015) discard;

    float o1 = alphaAt(vUv + vec2(0.0075, 0.0));
    float o2 = alphaAt(vUv - vec2(0.0075, 0.0));
    float o3 = alphaAt(vUv + vec2(0.0, 0.0075));
    float o4 = alphaAt(vUv - vec2(0.0, 0.0075));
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
    // canvas is composited with premultiplied alpha
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

const quadBuffer = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);

const sbsCanvas = document.createElement('canvas');
sbsCanvas.width = SBS_W;
sbsCanvas.height = SBS_H;
const sbsCtx = sbsCanvas.getContext('2d');

let gl = null;
let glState = null;
let textureUploaded = false;

function setupWebGL1() {
  let canvas = null;
  let ctx = null;
  try {
    canvas = document.createElement('canvas');
    ctx = canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'default',
    }) || canvas.getContext('experimental-webgl');
  } catch {
    ctx = null;
  }
  if (!ctx) return null;
  try {
    const compile = (type, src) => {
      const sh = ctx.createShader(type);
      ctx.shaderSource(sh, src);
      ctx.compileShader(sh);
      if (!ctx.getShaderParameter(sh, ctx.COMPILE_STATUS)) {
        throw new Error(ctx.getShaderInfoLog(sh) || 'shader compile failed');
      }
      return sh;
    };
    const vs = compile(ctx.VERTEX_SHADER, VERT_SRC);
    const fs = compile(ctx.FRAGMENT_SHADER, FRAG_SRC);
    const program = ctx.createProgram();
    ctx.attachShader(program, vs);
    ctx.attachShader(program, fs);
    ctx.linkProgram(program);
    if (!ctx.getProgramParameter(program, ctx.LINK_STATUS)) {
      throw new Error(ctx.getProgramInfoLog(program) || 'program link failed');
    }
    const buffer = ctx.createBuffer();
    ctx.bindBuffer(ctx.ARRAY_BUFFER, buffer);
    ctx.bufferData(ctx.ARRAY_BUFFER, quadBuffer, ctx.STATIC_DRAW);
    const aPos = ctx.getAttribLocation(program, 'aPos');
    ctx.enableVertexAttribArray(aPos);
    ctx.vertexAttribPointer(aPos, 2, ctx.FLOAT, false, 0, 0);

    const texture = ctx.createTexture();
    ctx.bindTexture(ctx.TEXTURE_2D, texture);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.LINEAR);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.LINEAR);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.CLAMP_TO_EDGE);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE);
    // HTML video rows start at the top, while WebGL texture v=0 is the bottom
    // row; flip on upload so vUv.y=0 at the quad top shows the top of the video.
    ctx.pixelStorei(ctx.UNPACK_FLIP_Y_WEBGL, true);
    ctx.texImage2D(ctx.TEXTURE_2D, 0, ctx.RGBA, 1, 1, 0, ctx.RGBA, ctx.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));

    ctx.useProgram(program);
    ctx.uniform1i(ctx.getUniformLocation(program, 'uTex'), 0);
    ctx.disable(ctx.BLEND);
    ctx.disable(ctx.DEPTH_TEST);
    ctx.clearColor(0, 0, 0, 0);
    canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
    glHost.innerHTML = '';
    glHost.appendChild(canvas);
    glHost.style.filter = 'drop-shadow(0 0 10px rgba(56,232,255,0.45))';
    glHost.style.mixBlendMode = '';
    return {
      canvas,
      ctx,
      program,
      texture,
      uRect: ctx.getUniformLocation(program, 'uRect'),
      uTexel: ctx.getUniformLocation(program, 'uTexel'),
      uTime: ctx.getUniformLocation(program, 'uTime'),
    };
  } catch (err) {
    console.warn('[wei-dance-lite] WebGL1 init failed, using 2D fallback:', err);
    return null;
  }
}

glState = setupWebGL1();
gl = glState ? glState.ctx : null;

// Last-resort 2D canvas (CPU alpha-split matte from the SBS video, zero WebGL required)
let fallbackCanvas = null;
let fallbackCtx = null;
let cutCanvas = null;
let cutCtx = null;
let cutImageData = null;
let last2DProcessMs = 0;
const CUT_W = 200;
const CUT_H = 312;
if (!gl) {
  sbsCanvas.width = CUT_W * 2;
  sbsCanvas.height = CUT_H;
  cutCanvas = document.createElement('canvas');
  cutCanvas.width = CUT_W;
  cutCanvas.height = CUT_H;
  cutCtx = cutCanvas.getContext('2d');
  cutImageData = cutCtx.createImageData(CUT_W, CUT_H);
  fallbackCanvas = document.createElement('canvas');
  fallbackCanvas.width = Math.max(1, window.innerWidth);
  fallbackCanvas.height = Math.max(1, window.innerHeight);
  fallbackCanvas.style.cssText = 'display:block;width:100%;height:100%;';
  fallbackCtx = fallbackCanvas.getContext('2d');
  glHost.innerHTML = '';
  glHost.appendChild(fallbackCanvas);
  glHost.style.filter = 'drop-shadow(0 0 10px rgba(56,232,255,0.45))';
  glHost.style.mixBlendMode = '';
}

function resizeRenderer() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, lowPower ? 1.25 : 1.75);
  if (scanCanvas) {
    scanCanvas.width = Math.round(w * dpr);
    scanCanvas.height = Math.round(h * dpr);
  }
  if (gl && glState) {
    glState.canvas.width = Math.round(w * dpr);
    glState.canvas.height = Math.round(h * dpr);
    gl.viewport(0, 0, glState.canvas.width, glState.canvas.height);
  }
  if (fallbackCanvas) {
    fallbackCanvas.width = Math.max(1, Math.round(w));
    fallbackCanvas.height = Math.max(1, Math.round(h));
  }
}

function computeFigureRect() {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const cx = curScreenX * W;
  const bottom = Math.min(H - 4, Math.max(H * 0.18, curScreenY * H));
  let height = H * 0.56 * curUserScale * Math.max(0.55, curDepthScale);
  let width = height * (656 / 1024);
  if (width > W * 0.92) {
    width = W * 0.92;
    height = width / (656 / 1024);
  }
  if (height > H * 0.9) {
    height = H * 0.9;
    width = height * (656 / 1024);
  }
  let top = bottom - height;
  if (top < 4) top = 4;
  const left = Math.max(2, Math.min(W - width - 2, cx - width / 2));
  return { x: left, y: top, w: width, h: height, cx, bottom };
}

function uploadVideoFrame() {
  if (!gl || !glState) return false;
  if (danceVideo.readyState < 2 || !danceVideo.videoWidth) return false;
  try {
    sbsCtx.drawImage(danceVideo, 0, 0, SBS_W, SBS_H);
    gl.bindTexture(gl.TEXTURE_2D, glState.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sbsCanvas);
    textureUploaded = true;
    return true;
  } catch (err) {
    return false;
  }
}

function drawGL(elapsed) {
  if (!gl || !glState || !textureUploaded) return;
  const W = window.innerWidth;
  const H = window.innerHeight;
  const r = computeFigureRect();
  const x0 = (r.x / W) * 2 - 1;
  const x1 = ((r.x + r.w) / W) * 2 - 1;
  const yTop = 1 - (r.y / H) * 2;
  const yBottom = 1 - ((r.y + r.h) / H) * 2;

  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(glState.program);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, glState.texture);
  gl.uniform4f(glState.uRect, x0, yTop, x1, yBottom);
  gl.uniform2f(glState.uTexel, 1 / (SBS_W * 0.5), 1 / SBS_H);
  gl.uniform1f(glState.uTime, elapsed);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function draw2DFallback() {
  if (!fallbackCtx || !fallbackCanvas || !cutCanvas) return;
  const W = fallbackCanvas.width;
  const H = fallbackCanvas.height;
  if (danceVideo.readyState < 2 || !danceVideo.videoWidth) return;
  const nowMs = performance.now();
  if (nowMs - last2DProcessMs > 55) {
    last2DProcessMs = nowMs;
    try {
      sbsCtx.drawImage(danceVideo, 0, 0, CUT_W * 2, CUT_H);
      const src = sbsCtx.getImageData(0, 0, CUT_W * 2, CUT_H).data;
      const dst = cutImageData.data;
      const sw = CUT_W * 2;
      for (let y = 0; y < CUT_H; y++) {
        const row = y * sw * 4;
        for (let x = 0; x < CUT_W; x++) {
          const li = row + x * 4;
          const ri = row + (x + CUT_W) * 4;
          const oi = (y * CUT_W + x) * 4;
          dst[oi] = src[li];
          dst[oi + 1] = src[li + 1];
          dst[oi + 2] = src[li + 2];
          dst[oi + 3] = Math.round(src[ri] * 0.299 + src[ri + 1] * 0.587 + src[ri + 2] * 0.114);
        }
      }
      cutCtx.putImageData(cutImageData, 0, 0);
    } catch {}
  }
  fallbackCtx.clearRect(0, 0, W, H);
  const r = computeFigureRect();
  try {
    fallbackCtx.drawImage(cutCanvas, r.x, r.y, r.w, r.h);
  } catch {}
}

// ============================================================================
// 3. Camera & physical anchor state machine (mirrors main page behaviour)
// ============================================================================
const tracker = new PhysicalAnchorTracker({ cw: 112, ch: 240 });
let cameraStream = null;
let cameraStarting = false;
let cameraActive = false;

let arMode = 'scanning';
let userScale = 1.0;
let curUserScale = 1.0;
let curScreenX = 0.5;
let curScreenY = 0.64;
let targetScreenX = 0.5;
let targetScreenY = 0.64;
let targetDepthScale = 1;
let curDepthScale = 1;
let lastCvMs = 0;
let lastCornersForDraw = [];
let lastCandidateScreen = { x: 0.5, y: 0.62 };
let lastScanProgress = 0;

function setBadge(mode) {
  if (!lockBadge) return;
  lockBadge.classList.toggle('anchored', mode === 'anchored');
  if (!lockText) return;
  if (mode === 'anchored') {
    lockText.textContent = '已固定在实景物理位置';
    if (scanHud) scanHud.classList.add('hidden');
  } else if (mode === 'scanning') {
    lockText.textContent = cameraActive ? '未固定 · 正在寻找物理位置' : '未固定 · 请开启相机';
    if (scanHud) scanHud.classList.remove('hidden');
  }
}

function enterAnchored(result) {
  arMode = 'anchored';
  targetScreenX = curScreenX = result.screenX;
  targetScreenY = curScreenY = result.screenY;
  targetDepthScale = curDepthScale = 1;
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
  if (scanFill) scanFill.style.width = '0%';
  if (hintMsg) showHint(hintMsg, 2800);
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
  if (res.ok) enterAnchored(res);
  else if (manual) showHint('该位置缺少可跟踪的物理纹理，未做固定 · 请对准有纹理的桌面/地面', 2800);
}

function processVisionTick(nowMs) {
  if (!cameraActive) return;
  if (nowMs - lastCvMs < 45) return;
  lastCvMs = nowMs;
  const ok = tracker.captureFromVideo(camEl, window.innerWidth, window.innerHeight);
  if (!ok) return;

  if (arMode === 'scanning') {
    const res = tracker.updateScanWithGray(tracker.gray, performance.now());
    lastCornersForDraw = res.corners || [];
    lastCandidateScreen = res.candidateScreen || lastCandidateScreen;
    lastScanProgress = res.progress || 0;
    if (scanFill) scanFill.style.width = Math.round(lastScanProgress * 100) + '%';
    if (res.featureCount < 10) {
      if (scanTitle) scanTitle.textContent = '未找到可固定的物理纹理';
      if (scanSub) scanSub.textContent = '当前画面偏空白（如白墙/纯色面）· 对准有纹理的桌面或地面移动';
    } else if (res.progress < 0.45) {
      if (scanTitle) scanTitle.textContent = '正在扫描物理特征点…';
      if (scanSub) scanSub.textContent = '已识别 ' + res.featureCount + ' 个纹理特征 · 正在验证跟踪稳定性';
    } else {
      if (scanTitle) scanTitle.textContent = '物理位置跟踪稳定，即将固定…';
      if (scanSub) scanSub.textContent = '即将自动固定在实景特征上 · 也可直接轻点屏幕选点';
    }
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
      if (lockText) {
        lockText.textContent = res.degraded ? '特征点遮挡中 · 尝试保持跟踪…' : '已固定在实景物理位置';
      }
    }
  }
}

async function startCamera() {
  if (cameraActive || cameraStarting) return true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setBadge('scanning');
    if (scanTitle) scanTitle.textContent = '当前环境不支持摄像头';
    if (scanSub) scanSub.textContent = '请在支持摄像头访问的浏览器或微信中通过 HTTPS 打开';
    if (fallbackGrid) fallbackGrid.classList.add('show');
    if (lockText) lockText.textContent = '预览模式 · 无摄像头';
    return false;
  }
  cameraStarting = true;
  const attempts = [
    { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
    { audio: false, video: { facingMode: 'environment' } },
    { audio: false, video: true },
  ];
  let nextStream = null;
  let lastErr = '';
  for (const c of attempts) {
    try {
      nextStream = await navigator.mediaDevices.getUserMedia(c);
      break;
    } catch (err) {
      lastErr = err && err.name ? err.name : '';
      if (lastErr === 'NotAllowedError' || lastErr === 'PermissionDeniedError') break;
    }
  }
  cameraStarting = false;
  if (!nextStream) {
    if (fallbackGrid) fallbackGrid.classList.add('show');
    setBadge('scanning');
    if (lockText) lockText.textContent = '未固定 · 待开启相机';
    if (scanTitle) scanTitle.textContent = '相机未授权或未开启';
    if (scanSub) scanSub.textContent = '轻点屏幕授权摄像头后，全息视频将在实景中展示';
    return false;
  }
  cameraStream = nextStream;
  camEl.srcObject = cameraStream;
  try { await camEl.play(); } catch {}
  cameraActive = true;
  camEl.classList.add('live');
  if (fallbackGrid) fallbackGrid.classList.remove('show');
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
// 4. 2D overlay: scan hints + floor hologram ring
// ============================================================================
function drawOverlay(elapsed) {
  if (!scanCtx) return;
  const W = scanCanvas.width;
  const H = scanCanvas.height;
  scanCtx.clearRect(0, 0, W, H);

  if (cameraActive && arMode === 'scanning') {
    const corners = (lastCornersForDraw || []).slice(0, 60).map((c) => ({
      x: (c.x / tracker.cw) * W,
      y: (c.y / tracker.ch) * H,
    }));
    scanCtx.lineWidth = Math.max(1.2, W * 0.002);
    const maxDist = Math.min(W, H) * 0.18;
    for (let i = 0; i < corners.length; i++) {
      for (let j = i + 1; j < corners.length; j++) {
        const d = Math.hypot(corners[i].x - corners[j].x, corners[i].y - corners[j].y);
        if (d < maxDist && d > 8) {
          scanCtx.strokeStyle = 'rgba(56,232,255,' + ((1 - d / maxDist) * 0.28).toFixed(2) + ')';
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
    const cx = lastCandidateScreen.x * W;
    const cy = lastCandidateScreen.y * H;
    const r = Math.min(W, H) * 0.075;
    scanCtx.strokeStyle = 'rgba(255,209,102,0.55)';
    scanCtx.lineWidth = Math.max(2, W * 0.005);
    scanCtx.beginPath();
    scanCtx.arc(cx, cy, r, 0, Math.PI * 2);
    scanCtx.stroke();
    scanCtx.strokeStyle = 'rgba(52,211,153,0.95)';
    scanCtx.beginPath();
    scanCtx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lastScanProgress);
    scanCtx.stroke();
    scanCtx.fillStyle = 'rgba(253,230,138,0.95)';
    scanCtx.font = '600 ' + Math.round(Math.max(11, W * 0.03)) + 'px sans-serif';
    scanCtx.textAlign = 'center';
    scanCtx.fillText('物理特征候选点', cx, cy - r - 10);
  }

  // Floor holo ring under the figure (2D approximation of the WebGL2 floor glow)
  if (videoHasFrame || fallbackGrid?.classList.contains('show') || !cameraActive) {
    const rect = computeFigureRect();
    const cx = rect.cx;
    const cy = rect.bottom;
    const rx = rect.w * 0.62;
    const ry = rx * 0.28;
    scanCtx.save();
    scanCtx.translate(cx, cy);
    scanCtx.scale(1, ry / rx);
    const grad = scanCtx.createRadialGradient(0, 0, rx * 0.05, 0, 0, rx);
    grad.addColorStop(0, 'rgba(56,232,255,0.25)');
    grad.addColorStop(0.55, 'rgba(56,232,255,0.10)');
    grad.addColorStop(1, 'rgba(56,232,255,0)');
    scanCtx.fillStyle = grad;
    scanCtx.beginPath();
    scanCtx.arc(0, 0, rx, 0, Math.PI * 2);
    scanCtx.fill();

    scanCtx.lineWidth = Math.max(1.5, rx * 0.02);
    scanCtx.strokeStyle = 'rgba(56,232,255,0.55)';
    scanCtx.setLineDash([rx * 0.55, rx * 0.2]);
    scanCtx.lineDashOffset = -elapsed * rx * 0.35;
    scanCtx.beginPath();
    scanCtx.arc(0, 0, rx * 0.72, 0, Math.PI * 2);
    scanCtx.stroke();
    scanCtx.strokeStyle = 'rgba(52,211,153,0.4)';
    scanCtx.lineWidth = Math.max(1, rx * 0.014);
    scanCtx.setLineDash([rx * 0.18, rx * 0.14]);
    scanCtx.lineDashOffset = elapsed * rx * 0.22;
    scanCtx.beginPath();
    scanCtx.arc(0, 0, rx * 0.9, 0, Math.PI * 2);
    scanCtx.stroke();
    scanCtx.setLineDash([]);
    scanCtx.restore();
  }
}

// ============================================================================
// 5. Gestures & buttons
// ============================================================================
function bindGestures() {
  const stage = document.getElementById('stage');
  const pointers = new Map();
  let downPos = null;
  let dragged = false;
  let lastPinch = null;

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
      lastPinch = null;
    } else if (pointers.size === 2) {
      const vals = Array.from(pointers.values());
      lastPinch = Math.hypot(vals[0].x - vals[1].x, vals[0].y - vals[1].y);
      dragged = true;
    }
  });

  stage.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1 && downPos) {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 12) dragged = true;
    } else if (pointers.size === 2) {
      const vals = Array.from(pointers.values());
      const d = Math.hypot(vals[0].x - vals[1].x, vals[0].y - vals[1].y);
      if (lastPinch && d > 10) {
        userScale = Math.min(2.4, Math.max(0.45, userScale * (d / lastPinch)));
      }
      lastPinch = d;
    }
  });

  const onUp = (e) => {
    const isTap = pointers.size === 1 && !dragged && arMode !== 'xr' &&
      !(e.target && e.target.closest && e.target.closest('#poster-loader'));
    pointers.delete(e.pointerId);
    if (isTap) {
      if (!cameraActive) startCamera();
      else {
        const sx = Math.min(0.96, Math.max(0.04, e.clientX / window.innerWidth));
        const sy = Math.min(0.94, Math.max(0.06, e.clientY / window.innerHeight));
        tryLockAtScreen(sx, sy, { manual: true });
      }
    }
    if (pointers.size === 1) {
      const vals = Array.from(pointers.values());
      downPos = { x: vals[0].x, y: vals[0].y };
    } else {
      downPos = null;
      lastPinch = null;
    }
  };
  stage.addEventListener('pointerup', onUp);
  stage.addEventListener('pointercancel', onUp);

  if (btnAudio) btnAudio.addEventListener('click', (e) => { e.stopPropagation(); toggleAudio(); });
  if (btnTapPlay) {
    btnTapPlay.addEventListener('click', (e) => {
      e.stopPropagation();
      if (videoLoadFailed || danceVideo.error) retryVideoLoad();
      else tryPlayVideoFromGesture();
    });
  }
  if (posterLoader) {
    posterLoader.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === btnTapPlay) return;
      if (videoLoadFailed || danceVideo.error) retryVideoLoad();
      else tryPlayVideoFromGesture();
    });
  }
  if (btnRescan) {
    btnRescan.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!cameraActive) startCamera();
      else enterScanning('已重新进入物理位置扫描');
    });
  }
}

// ============================================================================
// 6. Render loop & bootstrap
// ============================================================================
let lastFrameMs = performance.now();
let elapsed = 0;
let lastPosterRefreshMs = 0;
let lastAudioSyncMs = 0;

function animate(nowMsArg) {
  requestAnimationFrame(animate);
  const nowMs = typeof nowMsArg === 'number' ? nowMsArg : performance.now();
  const dt = Math.min(Math.max(0, nowMs - lastFrameMs) / 1000, 0.05);
  lastFrameMs = nowMs;
  elapsed += dt;

  const aPos = 1 - Math.exp(-dt * 20);
  const aScale = 1 - Math.exp(-dt * 14);
  curScreenX += (targetScreenX - curScreenX) * aPos;
  curScreenY += (targetScreenY - curScreenY) * aPos;
  curDepthScale += (targetDepthScale - curDepthScale) * aPos;
  curUserScale += (userScale - curUserScale) * aScale;

  processVisionTick(nowMs);
  drawOverlay(elapsed);

  if (gl && glState) {
    if (danceVideo.readyState >= 2 && !danceVideo.paused) uploadVideoFrame();
    if (!videoHasFrame && textureUploaded && !danceVideo.paused && danceVideo.currentTime > 0.02) {
      markFirstVideoFrame();
    }
    if (textureUploaded) drawGL(elapsed);
  } else {
    if (danceVideo.readyState >= 2 && !danceVideo.paused && danceVideo.currentTime > 0.02) markFirstVideoFrame();
    if (videoHasFrame || fallbackGrid?.classList.contains('show')) draw2DFallback();
  }

  if (!videoHasFrame && nowMs - lastPosterRefreshMs > 300) {
    lastPosterRefreshMs = nowMs;
    refreshPosterOverlay();
    if (danceVideo.paused && !videoLoadFailed) ensureVideoPlaying();
  }
  if (!danceAudio.muted && !danceAudio.paused && nowMs - lastAudioSyncMs > 800) {
    lastAudioSyncMs = nowMs;
    const dur = danceVideo.duration || 10;
    const aPosT = danceAudio.currentTime % dur;
    const vPosT = danceVideo.currentTime % dur;
    let drift = aPosT - vPosT;
    if (drift > dur / 2) drift -= dur;
    if (drift < -dur / 2) drift += dur;
    if (Math.abs(drift) > 0.3) syncAudioToVideo();
  }

  window.__WEI_ANCHOR_STATE__ = {
    renderPath: 'lite',
    arMode,
    cameraActive,
    anchorVisible: true,
    screenNdc: [Number((curScreenX * 2 - 1).toFixed(4)), Number((1 - curScreenY * 2).toFixed(4))],
    userScale: Number(userScale.toFixed(3)),
    trackerState: tracker.state,
    trackedCount: tracker.lastFeatureCount,
    videoHasFrame,
    videoPaused: danceVideo.paused,
    videoReadyState: danceVideo.readyState,
    videoTime: Number((danceVideo.currentTime || 0).toFixed(2)),
  };
}

window.addEventListener('resize', resizeRenderer);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    danceVideo.pause();
    danceAudio.pause();
  } else {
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

window.__WEI_DEBUG__ = { tracker, video: danceVideo, renderPath: 'lite' };

resizeRenderer();
bindGestures();
updateAudioLabels();
loadDanceVideo();
refreshPosterOverlay();
setBadge('scanning');
requestAnimationFrame(animate);
startCamera();

setInterval(() => {
  if (videoHasFrame) return;
  refreshPosterOverlay();
  if (danceVideo.paused && !videoLoadFailed) ensureVideoPlaying();
}, 650);
