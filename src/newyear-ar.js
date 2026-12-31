/**
 * Boot dispatcher for the New Year 3D Hologram AR H5 page.
 * Feature-detects WebGL2 (required by Three.js r169) and seamlessly falls back
 * to a dependency-free WebGL1/2D renderer on older WeChat WebViews.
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
    if (status) status.textContent = '加载异常 · ' + String(message || '未知错误').slice(0, 120);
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
      window.__NY_RENDER_PATH__ = 'webgl2';
      await import('./newyear-ar-webgl.js');
      return;
    } catch (err) {
      console.warn('[newyear-ar] WebGL2 renderer failed, switching to lite fallback:', err);
      window.__NY_BOOT_ERROR__ = String(err && err.message ? err.message : err);
    }
  }
  try {
    window.__NY_RENDER_PATH__ = 'lite';
    await import('./newyear-ar-lite.js');
  } catch (err) {
    console.error('[newyear-ar] lite renderer failed:', err);
    showFatal(err && err.message ? err.message : err);
  }
}

boot();
