import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

test('newyear-ar H5 supports WeChat inline video, direct camera trigger, and WebGL2->lite fallback', () => {
  const html = fs.readFileSync(path.join(ROOT, 'newyear-ar.html'), 'utf8');
  const bootJs = fs.readFileSync(path.join(ROOT, 'src', 'newyear-ar.js'), 'utf8');
  const webglJs = fs.readFileSync(path.join(ROOT, 'src', 'newyear-ar-webgl.js'), 'utf8');
  const liteJs = fs.readFileSync(path.join(ROOT, 'src', 'newyear-ar-lite.js'), 'utf8');
  const supportJs = fs.readFileSync(path.join(ROOT, 'src', 'newyear-video-support.js'), 'utf8');
  const viteConfig = fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8');

  assert.match(viteConfig, /newyearAr:\s*path\.resolve\(__dirname,\s*'newyear-ar\.html'\)/);

  assert.match(html, /src="\/src\/newyear-ar\.js"/);
  assert.match(html, /id="ny-video"/);
  assert.match(html, /newyear-holo-sbs\.mp4\?v=3/);
  assert.match(html, /autoplay muted playsinline/);
  assert.match(html, /id="cam"/);
  assert.match(html, /x5-playsinline="true"/);
  assert.match(html, /x5-video-player-type="h5"/);
  assert.match(html, /id="btn-audio"/);
  // Direct autoplay without any modal startup dialog or start button
  assert.doesNotMatch(html, /id="poster-loader"|id="btn-tap-play"/);

  assert.match(bootJs, /supportsWebGL2/);
  assert.match(bootJs, /import\('\.\/newyear-ar-webgl\.js'\)/);
  assert.match(bootJs, /import\('\.\/newyear-ar-lite\.js'\)/);

  assert.match(supportJs, /newyear-holo-sbs\.mp4\?v=3/);
  assert.match(supportJs, /newyear-dance\.m4a\?v=2/);
  assert.match(supportJs, /WeixinJSBridge/);
  assert.match(supportJs, /getUserMedia/);
  assert.match(supportJs, /environment/);

  // Solid non-translucent cutout video + pure-GPU 3D feature-point plane-scanning floor base
  // (no main-thread getImageData camera readback stalls in WeChat WebView)
  assert.match(webglJs, /gl_FragColor = vec4\(rgb, alpha\);/);
  assert.match(webglJs, /const FLOOR_SCAN_PLANE_FRAG/);
  assert.match(webglJs, /featurePins/);
  assert.match(webglJs, /uploadVideoIfDirty/);
  assert.match(webglJs, /computeFitDepth/);
  assert.match(webglJs, /figurePivot\.rotation\.set\(0, 0, 0\)/);
  assert.match(webglJs, /startCamera\(\)/);
  assert.doesNotMatch(webglJs, /DEPTH_ECHO_FRAG|BEAM_CONE_FRAG|AURA_FRAG|PhysicalAnchorTracker/);

  // WebGL1/2D fallback
  assert.match(liteJs, /getContext\('webgl'/);
  assert.match(liteJs, /UNPACK_FLIP_Y_WEBGL, true/);
  assert.match(liteJs, /startCamera\(\)/);
});

test('New Year 3D Hologram SBS video, audio, poster and festive AR QR code outputs exist', () => {
  const videoPath = path.join(ROOT, 'public', 'videos', 'newyear-holo-sbs.mp4');
  assert.ok(fs.statSync(videoPath).size > 500_000);
  const head = Buffer.alloc(12);
  const fd = fs.openSync(videoPath, 'r');
  fs.readSync(fd, head, 0, 12, 0);
  fs.closeSync(fd);
  assert.equal(head.subarray(4, 8).toString('ascii'), 'ftyp');

  assert.ok(fs.statSync(path.join(ROOT, 'public/audio/newyear-dance.m4a')).size > 50_000);
  assert.ok(fs.statSync(path.join(ROOT, 'public/videos/newyear-poster.jpg')).size > 20_000);

  for (const file of [
    'output/ar-code-newyear-card.png',
    'output/ar-code-newyear-square.png',
    'output/ar-code-newyear-pure.png',
    'output/ar-code-newyear.svg',
  ]) {
    assert.ok(fs.statSync(path.join(ROOT, file)).size > 1000);
  }
});
