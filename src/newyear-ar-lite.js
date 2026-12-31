/**
 * Lightweight New Year 3D Hologram fallback renderer (WebGL1 / 2D Canvas, zero Three.js).
 * Automatically used if an older WeChat WebView lacks WebGL2.
 */

import {
  VIDEO_URL,
  AUDIO_URL,
  getNewYearVideoElement,
  unlockWeixinVideo,
  attemptMutedPlay,
  openRearCamera,
} from './newyear-video-support.js';

const camEl = document.getElementById('cam');
const fallbackStage = document.getElementById('fallback-stage');
const glHost = document.getElementById('gl');
const spinnerEl = document.getElementById('spinner');
const posterLoader = document.getElementById('poster-loader');
const posterStatus = document.getElementById('poster-status');
const btnTapPlay = document.getElementById('btn-tap-play');
const btnAudio = document.getElementById('btn-audio');
const btnCam = document.getElementById('btn-cam');
const btnReset = document.getElementById('btn-reset');
const btnXr = document.getElementById('btn-xr');
const hintEl = document.getElementById('hint');
const gestureTip = document.getElementById('gesture-tip');

if (btnXr) btnXr.classList.add('hidden');

let hintTimer = null;
function showHint(msg, ms = 2400) {
  if (!msg || !hintEl) return;
  hintEl.textContent = msg;
  hintEl.classList.add('show');
  clearTimeout(hintTimer);
  if (ms > 0) hintTimer = setTimeout(() => hintEl.classList.remove('show'), ms);
}

const danceVideo = getNewYearVideoElement();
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
  if (btnAudio) btnAudio.textContent = danceAudio.muted ? '🔇 开声' : '🔊 原声';
}

function syncAudioToVideo() {
  try {
    const dur = danceVideo.duration || danceAudio.duration || 10;
    danceAudio.currentTime = (danceVideo.currentTime || 0) % dur;
  } catch {}
}

function markFirstVideoFrame() {
  if (videoHasFrame) return;
  videoHasFrame = true;
  if (spinnerEl) spinnerEl.classList.add('hide');
  if (posterLoader) posterLoader.classList.add('hide');
  if (gestureTip) {
    gestureTip.classList.add('show');
    setTimeout(() => gestureTip.classList.remove('show'), 4000);
  }
}

function refreshPosterOverlay() {
  if (!posterLoader) return;
  if (videoHasFrame) {
    posterLoader.classList.add('hide');
    return;
  }
  posterLoader.classList.remove('hide');
  if (videoLoadFailed || danceVideo.error) {
    if (spinnerEl) spinnerEl.classList.add('hide');
    if (posterStatus) posterStatus.textContent = '视频加载失败 · 请轻点重试';
    if (btnTapPlay) {
      btnTapPlay.textContent = '重新加载视频';
      btnTapPlay.classList.add('show');
    }
    return;
  }
  if (danceVideo.readyState >= 2 && danceVideo.paused) {
    if (spinnerEl) spinnerEl.classList.add('hide');
    if (posterStatus) posterStatus.textContent = '全息祝福已就绪 · 轻点开启';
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
  if (audioUnlocked && !danceAudio.muted && danceAudio.paused) {
    syncAudioToVideo();
    danceAudio.play().catch(() => {});
  }
  refreshPosterOverlay();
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

// Canvas setup: WebGL1 SBS shader with 2D fallback
const canvas = document.createElement('canvas');
canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
glHost.appendChild(canvas);

let gl = null;
let ctx2d = null;
let glProg = null;
let glTex = null;
let glLoc = {};
let offCanvas = null;
let offCtx = null;
let outCanvas = null;
let outCtx = null;
const CUT_W = 240;
const CUT_H = 384;

function initWebGL1() {
  try {
    const ctx = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: true });
    if (!ctx) return false;
    const vsSrc = `
      attribute vec2 aPos;
      attribute vec2 aUv;
      varying vec2 vUv;
      void main() {
        vUv = aUv;
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;
    const fsSrc = `
      precision mediump float;
      uniform sampler2D uTex;
      uniform float uTime;
      uniform vec2 uCenter;
      uniform vec2 uSize;
      varying vec2 vUv;

      float sAlpha(vec2 p) {
        if (p.x < 0.004 || p.x > 0.996 || p.y < 0.004 || p.y > 0.996) return 0.0;
        vec3 c = texture2D(uTex, vec2(0.5 + p.x * 0.5, p.y)).rgb;
        return dot(c, vec3(0.299, 0.587, 0.114));
      }

      void main() {
        vec2 uv = (vUv - (uCenter - uSize * 0.5)) / uSize;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
        vec3 rgb = texture2D(uTex, vec2(clamp(uv.x, 0.004, 0.996) * 0.5, clamp(uv.y, 0.004, 0.996))).rgb;
        float a = smoothstep(0.06, 0.92, sAlpha(uv));
        float aEcho = sAlpha(uv + vec2(0.024 * sin(uTime * 0.9), 0.008));
        if (a < 0.02 && aEcho < 0.08) discard;
        float outA = (sAlpha(uv + vec2(0.01, 0.0)) + sAlpha(uv - vec2(0.01, 0.0)) + sAlpha(uv + vec2(0.0, 0.01)) + sAlpha(uv - vec2(0.0, 0.01))) * 0.25;
        float rim = smoothstep(0.02, 0.4, a - outA);
        vec3 gold = vec3(1.0, 0.80, 0.30);
        vec3 cyan = vec3(0.22, 0.90, 1.0);
        vec3 col = rgb + mix(cyan, gold, uv.y) * rim * 0.38;
        float scan = sin(uv.y * 420.0 + uTime * 2.0) * 0.015;
        col += cyan * scan;
        vec3 echoCol = mix(gold, cyan, 0.45);
        vec3 finalCol = mix(echoCol, col, smoothstep(0.04, 0.3, a));
        float finalA = max(a, aEcho * 0.28);
        gl_FragColor = vec4(finalCol, finalA);
      }
    `;
    const compile = (type, src) => {
      const sh = ctx.createShader(type);
      ctx.shaderSource(sh, src);
      ctx.compileShader(sh);
      if (!ctx.getShaderParameter(sh, ctx.COMPILE_STATUS)) throw new Error(ctx.getShaderInfoLog(sh));
      return sh;
    };
    const prog = ctx.createProgram();
    ctx.attachShader(prog, compile(ctx.VERTEX_SHADER, vsSrc));
    ctx.attachShader(prog, compile(ctx.FRAGMENT_SHADER, fsSrc));
    ctx.linkProgram(prog);
    if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) throw new Error(ctx.getProgramInfoLog(prog));
    ctx.useProgram(prog);

    const buf = ctx.createBuffer();
    ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
    ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([
      -1, -1, 0, 0,
       1, -1, 1, 0,
      -1,  1, 0, 1,
       1,  1, 1, 1,
    ]), ctx.STATIC_DRAW);

    const aPos = ctx.getAttribLocation(prog, 'aPos');
    const aUv = ctx.getAttribLocation(prog, 'aUv');
    ctx.enableVertexAttribArray(aPos);
    ctx.vertexAttribPointer(aPos, 2, ctx.FLOAT, false, 16, 0);
    ctx.enableVertexAttribArray(aUv);
    ctx.vertexAttribPointer(aUv, 2, ctx.FLOAT, false, 16, 8);

    const tex = ctx.createTexture();
    ctx.bindTexture(ctx.TEXTURE_2D, tex);
    ctx.pixelStorei(ctx.UNPACK_FLIP_Y_WEBGL, true);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.LINEAR);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.LINEAR);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.CLAMP_TO_EDGE);
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE);

    ctx.enable(ctx.BLEND);
    ctx.blendFunc(ctx.SRC_ALPHA, ctx.ONE_MINUS_SRC_ALPHA);

    gl = ctx;
    glProg = prog;
    glTex = tex;
    glLoc = {
      uTime: ctx.getUniformLocation(prog, 'uTime'),
      uCenter: ctx.getUniformLocation(prog, 'uCenter'),
      uSize: ctx.getUniformLocation(prog, 'uSize'),
    };
    return true;
  } catch {
    return false;
  }
}

if (!initWebGL1()) {
  ctx2d = canvas.getContext('2d');
  offCanvas = document.createElement('canvas');
  offCanvas.width = CUT_W * 2;
  offCanvas.height = CUT_H;
  offCtx = offCanvas.getContext('2d', { willReadFrequently: true });
  outCanvas = document.createElement('canvas');
  outCanvas.width = CUT_W;
  outCanvas.height = CUT_H;
  outCtx = outCanvas.getContext('2d');
}

let userScale = 1.0;
let panX = 0;
let panY = 0;
let cameraActive = false;
let cameraStarting = false;

async function startCamera() {
  if (cameraActive || cameraStarting) return;
  cameraStarting = true;
  const res = await openRearCamera(camEl);
  cameraStarting = false;
  if (res.ok) {
    cameraActive = true;
    camEl.classList.add('live');
    if (fallbackStage) fallbackStage.classList.remove('show');
    if (btnCam) btnCam.classList.add('hidden');
  } else {
    if (fallbackStage) fallbackStage.classList.add('show');
    if (btnCam) btnCam.classList.remove('hidden');
    showHint(res.reason, 2800);
  }
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
}

function loadVideo() {
  videoLoadStartMs = Date.now();
  danceVideo.addEventListener('loadeddata', () => {
    videoLoaded = true;
    attemptMutedPlay(danceVideo);
    refreshPosterOverlay();
  });
  danceVideo.addEventListener('error', () => {
    videoLoadFailed = true;
    refreshPosterOverlay();
  });
  danceVideo.addEventListener('timeupdate', () => {
    if (danceVideo.currentTime > 0 && danceVideo.readyState >= 2) {
      videoLoaded = true;
      markFirstVideoFrame();
    }
  });
  document.addEventListener('WeixinJSBridgeReady', () => {
    unlockWeixinVideo(danceVideo, () => attemptMutedPlay(danceVideo));
    startCamera();
  }, false);
  danceVideo.src = VIDEO_URL;
  danceVideo.load();
  attemptMutedPlay(danceVideo);
}

if (btnAudio) btnAudio.addEventListener('click', (e) => { e.stopPropagation(); toggleAudio(); });
if (btnCam) btnCam.addEventListener('click', (e) => { e.stopPropagation(); startCamera(); });
if (btnReset) btnReset.addEventListener('click', (e) => { e.stopPropagation(); userScale = 1; panX = 0; panY = 0; });
const onPosterTap = (e) => {
  e.stopPropagation();
  tryPlayVideoFromGesture();
  if (!cameraActive) startCamera();
};
if (btnTapPlay) btnTapPlay.addEventListener('click', onPosterTap);
if (posterLoader) posterLoader.addEventListener('click', onPosterTap);
document.addEventListener('touchstart', () => {
  if (!videoHasFrame || danceVideo.paused) tryPlayVideoFromGesture();
}, { passive: true, capture: true });

const t0 = performance.now();
function loop() {
  requestAnimationFrame(loop);
  const t = (performance.now() - t0) * 0.001;
  if (!videoLoaded || danceVideo.readyState < 2) return;
  markFirstVideoFrame();

  const aspect = (danceVideo.videoWidth * 0.5) / (danceVideo.videoHeight || 1) || 0.62;
  const viewAspect = window.innerWidth / Math.max(1, window.innerHeight);
  const hFrac = Math.min(0.84, 0.72 * userScale);
  const wFrac = (hFrac * aspect) / viewAspect;

  if (gl) {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(glProg);
    gl.bindTexture(gl.TEXTURE_2D, glTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, danceVideo);
    gl.uniform1f(glLoc.uTime, t);
    gl.uniform2f(glLoc.uCenter, 0.5 + panX, 0.48 + panY);
    gl.uniform2f(glLoc.uSize, wFrac, hFrac);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  } else if (ctx2d && offCtx && outCtx) {
    ctx2d.clearRect(0, 0, canvas.width, canvas.height);
    offCtx.drawImage(danceVideo, 0, 0, CUT_W * 2, CUT_H);
    const img = offCtx.getImageData(0, 0, CUT_W * 2, CUT_H);
    const out = outCtx.createImageData(CUT_W, CUT_H);
    const d = img.data;
    const o = out.data;
    for (let y = 0; y < CUT_H; y++) {
      for (let x = 0; x < CUT_W; x++) {
        const si = (y * CUT_W * 2 + x) * 4;
        const ai = (y * CUT_W * 2 + CUT_W + x) * 4;
        const di = (y * CUT_W + x) * 4;
        o[di] = d[si];
        o[di + 1] = d[si + 1];
        o[di + 2] = d[si + 2];
        o[di + 3] = d[ai];
      }
    }
    outCtx.putImageData(out, 0, 0);
    const dw = canvas.width * wFrac;
    const dh = canvas.height * hFrac;
    const dx = canvas.width * (0.5 + panX) - dw * 0.5;
    const dy = canvas.height * (0.52 - panY) - dh * 0.5;
    ctx2d.drawImage(outCanvas, dx, dy, dw, dh);
  }
}

window.addEventListener('resize', resize);
resize();
updateAudioLabels();
loadVideo();
startCamera();
requestAnimationFrame(loop);
