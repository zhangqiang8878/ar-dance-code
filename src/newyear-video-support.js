/**
 * Shared video & WeChat direct-autoplay helpers for the New Year 3D AR H5 page.
 * Tuned for ultra-smooth WeChat iOS WKWebView & Android X5 hardware decoding.
 */

export const VIDEO_URL = './videos/newyear-holo-sbs.mp4?v=3';
export const AUDIO_URL = './audio/newyear-dance.m4a?v=2';

export function getNewYearVideoElement() {
  let video = document.getElementById('ny-video');
  if (!video) {
    video = document.createElement('video');
    video.id = 'ny-video';
    document.body.appendChild(video);
  }
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;
  video.defaultMuted = true;
  video.loop = true;
  video.controls = false;
  video.preload = 'auto';
  video.setAttribute('autoplay', '');
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.setAttribute('x5-playsinline', 'true');
  video.setAttribute('x5-video-player-type', 'h5');
  video.setAttribute('x5-video-player-fullscreen', 'false');
  video.setAttribute('muted', '');
  video.setAttribute('disablepictureinpicture', '');
  try { video.disablePictureInPicture = true; } catch {}
  try { video.removeAttribute('crossorigin'); } catch {}
  video.style.cssText =
    'position:fixed;left:0;top:0;width:16px;height:16px;object-fit:cover;opacity:0.001;pointer-events:none;z-index:0;background:transparent;';
  return video;
}

export function unlockWeixinVideo(video, attemptPlay) {
  try {
    const bridge = window.WeixinJSBridge;
    if (!bridge || typeof bridge.invoke !== 'function') return false;
    bridge.invoke('getNetworkType', {}, () => {
      try {
        if (video) {
          video.muted = true;
          video.setAttribute('muted', '');
        }
        if (typeof attemptPlay === 'function') attemptPlay();
      } catch {}
    });
    return true;
  } catch {
    return false;
  }
}

export function attemptMutedPlay(video) {
  if (!video) return Promise.resolve();
  try {
    video.muted = true;
    video.defaultMuted = true;
    video.setAttribute('muted', '');
    const p = video.play();
    return p && typeof p.catch === 'function' ? p.catch(() => {}) : Promise.resolve();
  } catch {
    return Promise.resolve();
  }
}

export async function openRearCamera(camEl) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return { ok: false, reason: '当前浏览器不支持摄像头接口' };
  }
  // Prefer 960x540 @ 30fps so mobile ISP & video decoder have abundant headroom alongside H.264 playback
  const constraintsList = [
    {
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 960 },
        height: { ideal: 540 },
        frameRate: { ideal: 30, max: 30 },
      },
    },
    { audio: false, video: { facingMode: 'environment' } },
    { audio: false, video: true },
  ];
  let lastErr = null;
  for (const constraints of constraintsList) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      camEl.srcObject = stream;
      camEl.muted = true;
      camEl.playsInline = true;
      camEl.setAttribute('playsinline', '');
      camEl.setAttribute('webkit-playsinline', '');
      camEl.setAttribute('x5-playsinline', 'true');
      await camEl.play().catch(() => {});
      return { ok: true, stream };
    } catch (err) {
      lastErr = err;
    }
  }
  const name = lastErr && lastErr.name ? lastErr.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return { ok: false, reason: '未允许相机权限，可点右上角「开相机」重试' };
  }
  return { ok: false, reason: '未检测到可用摄像头，已切换全息夜景舞台' };
}
