import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

test('newyear-ar H5 supports WeChat inline video, direct camera trigger, and dedicated WebGL->2D tier fallback', () => {
  const html = fs.readFileSync(path.join(ROOT, 'newyear-ar.html'), 'utf8');
  const bootJs = fs.readFileSync(path.join(ROOT, 'src', 'newyear-ar.js'), 'utf8');
  const engineJs = fs.readFileSync(path.join(ROOT, 'src', 'newyear-ar-engine.js'), 'utf8');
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
  assert.match(html, /id="poster-layer"/);
  assert.match(html, /newyear-poster-sm\.jpg/);
  assert.match(html, /id="css-base"/);
  assert.match(html, /WeixinJSBridge/);
  assert.match(html, /WeixinJSBridgeReady/);
  assert.match(html, /window\.__NY_KICK__/);
  assert.match(html, /setInterval\(/);
  assert.match(html, /posterScan/);
  // Centered fallback tap-to-play button for Android WeChat autoplay blocking
  assert.match(html, /id="tap-play"/);
  assert.match(html, /轻触播放/);
  assert.match(html, /#tap-play \{[\s\S]*?top: 50%;/);
  // Direct autoplay without any modal startup dialog, and no legacy WebXR overlay
  assert.doesNotMatch(html, /id="poster-loader"|id="btn-tap-play"|id="xr-overlay"|id="btn-xr"/);

  // Boot simply imports the dedicated zero-dependency engine; old Three.js / lite files are gone
  assert.match(bootJs, /import '\.\/newyear-ar-engine\.js'/);
  assert.equal(fs.existsSync(path.join(ROOT, 'src', 'newyear-ar-webgl.js')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'src', 'newyear-ar-lite.js')), false);

  assert.match(supportJs, /newyear-holo-sbs\.mp4\?v=3/);
  assert.match(supportJs, /newyear-dance\.m4a\?v=2/);
  assert.match(supportJs, /WeixinJSBridge/);
  assert.match(supportJs, /getUserMedia/);
  assert.match(supportJs, /environment/);
  assert.match(supportJs, /CAMERA_TIERS/);
  assert.match(supportJs, /getNewYearVideoElement/);

  // Dedicated raw WebGL engine: no Three.js, single context, solid cutout + baked 3D base
  assert.doesNotMatch(engineJs, /from ['"]three|import\(['"]three/);
  assert.match(engineJs, /gl_FragColor = vec4\(rgb, alpha\);/);
  assert.match(engineJs, /uniform vec2 uScale/);
  assert.match(engineJs, /SUBJECT_HEIGHT \* subjectAspect, SUBJECT_HEIGHT/);
  assert.match(engineJs, /buildBaseCanvas/);
  assert.match(engineJs, /uploadVideoIfNeeded/);
  assert.match(engineJs, /requestVideoFrameCallback/);
  assert.match(engineJs, /computeFitDepth/);
  assert.match(engineJs, /ELEMENT_ARRAY_BUFFER/);
  assert.match(engineJs, /Uint16Array/);
  assert.match(engineJs, /startCamera\(\)/);
  assert.match(engineJs, /newyear-video-support\.js/);
  // Playback-start gating: poster/camera wait for REAL playback, not readyState>=2 preload,
  // retries keep running while autoplay is blocked, and ?debug=1 exposes a timeline panel
  assert.match(engineJs, /videoPlaybackStarted/);
  assert.match(engineJs, /function isPlaybackRolling\(\)/);
  assert.match(engineJs, /if \(!isPlaybackRolling\(\)\) return;/);
  assert.match(engineJs, /addEventListener\('playing'/);
  assert.match(engineJs, /if \(!danceVideo\.paused && videoHasFrame\) return;/);
  assert.match(engineJs, /showTapPlayButton\(\)/);
  assert.match(engineJs, /tap-play-shown/);
  assert.match(engineJs, /tap-play-click/);
  assert.match(engineJs, /debug-panel/);
  assert.match(engineJs, /__NY_TIMELINE__/);
  // Single GL context on the real canvas; software renderers downgrade to 2D tier
  assert.match(engineJs, /glCanvas\.getContext\('webgl2'/);
  assert.match(engineJs, /swiftshader\|llvmpipe\|software/);
  assert.match(engineJs, /replaceChild\(glCanvas, old\)/);
  // Frame pacing + lazy audio + no full-screen camera readback
  assert.match(engineJs, /frameInterval/);
  assert.match(engineJs, /new Audio\(AUDIO_URL\)/);
  assert.doesNotMatch(engineJs, /DEPTH_ECHO_FRAG|BEAM_CONE_FRAG|AURA_FRAG|PhysicalAnchorTracker/);
});

test('New Year 3D Hologram SBS video, audio, poster and festive AR QR code outputs exist', () => {
  const videoPath = path.join(ROOT, 'public', 'videos', 'newyear-holo-sbs.mp4');
  assert.ok(fs.statSync(videoPath).size > 500_000);
  assert.ok(fs.statSync(videoPath).size < 1_200_000);
  const head = Buffer.alloc(12);
  const fd = fs.openSync(videoPath, 'r');
  fs.readSync(fd, head, 0, 12, 0);
  fs.closeSync(fd);
  assert.equal(head.subarray(4, 8).toString('ascii'), 'ftyp');

  assert.ok(fs.statSync(path.join(ROOT, 'public/audio/newyear-dance.m4a')).size > 50_000);
  const smallPoster = fs.statSync(path.join(ROOT, 'public/videos/newyear-poster-sm.jpg')).size;
  assert.ok(smallPoster > 8_000 && smallPoster < 45_000);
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
