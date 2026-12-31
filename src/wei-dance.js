/**
 * Boot dispatcher for the Wei hologram page.
 *
 * Three.js r169 requires WebGL2. Some older WeChat WebViews (iOS < 15 or older
 * Android X5 kernels) only expose WebGL1; constructing THREE.WebGLRenderer
 * there throws before the app can bind gestures or start the video, leaving
 * the poster frozen on "正在加载全息视频". Feature-detect first and fall back
 * to a dependency-free WebGL1/2D renderer in that case (and also if the main
 * module fails to evaluate for any reason).
 */

function supportsWebGL2() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch {
    return false;
  }
}

function showFatal(message) {
  try {
    const status = document.getElementById('poster-status');
    const btn = document.getElementById('btn-tap-play');
    const spinner = document.getElementById('spinner');
    if (status) status.textContent = '加载失败 · ' + String(message || '未知错误').slice(0, 120);
    if (btn) {
      btn.textContent = '重新加载页面';
      btn.classList.add('show');
      btn.onclick = () => window.location.reload();
    }
    if (spinner) spinner.classList.add('hide');
  } catch {}
}

async function boot() {
  if (supportsWebGL2()) {
    try {
      window.__WEI_RENDER_PATH__ = 'webgl2';
      await import('./wei-dance-webgl.js');
      return;
    } catch (err) {
      console.warn('[wei-dance] WebGL2 renderer failed, switching to lite fallback:', err);
      window.__WEI_BOOT_ERROR__ = String(err && err.message ? err.message : err);
    }
  }
  try {
    window.__WEI_RENDER_PATH__ = 'lite';
    await import('./wei-dance-lite.js');
  } catch (err) {
    console.error('[wei-dance] lite renderer failed:', err);
    showFatal(err && err.message ? err.message : err);
  }
}

boot();
