/**
 * Shared video helpers for the Wei hologram page.
 * Keeps the SBS video element visible to WeChat's inline video engine and
 * provides the WeixinJSBridge playback unlock used by both the WebGL2 path
 * and the lightweight WebGL1/2D fallback.
 */

export const VIDEO_URL = './videos/wei-holo-sbs-web.mp4?v=3';
export const AUDIO_URL = './audio/wei-dance.m4a';

export function getWeiVideoElement() {
  let video = document.getElementById('wei-video');
  if (!video) {
    video = document.createElement('video');
    video.id = 'wei-video';
    document.body.appendChild(video);
  }
  video.playsInline = true;
  video.muted = true;
  video.defaultMuted = true;
  video.loop = true;
  video.controls = false;
  video.preload = 'auto';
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
    'position:fixed;inset:0;width:100%;height:100%;object-fit:cover;opacity:0.001;pointer-events:none;z-index:0;background:transparent;';
  return video;
}

/**
 * WeChat iOS/Android sometimes ignores an autoplay request even for a muted
 * inline video. Calling play() from inside WeixinJSBridge's getNetworkType
 * callback (triggered by a user gesture) is a widely used unlock workaround.
 */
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

/**
 * Retry helper used by the watchdog. Never throws (all callers are UI or
 * timer driven). Returns the play() promise when one is available.
 */
export function attemptMutedPlay(video) {
  if (!video) return Promise.resolve();
  try {
    video.muted = true;
    video.setAttribute('muted', '');
    const p = video.play();
    return p && typeof p.catch === 'function' ? p.catch(() => {}) : Promise.resolve();
  } catch {
    return Promise.resolve();
  }
}
