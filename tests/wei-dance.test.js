import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

test('wei-dance concise AR page and 3D skeletal model assets exist and are valid', () => {
  const htmlPath = path.join(ROOT, 'wei-dance.html');
  const jsPath = path.join(ROOT, 'src', 'wei-dance.js');
  const modelPath = path.join(ROOT, 'public', 'models', 'wei-dancer.glb');
  const audioPath = path.join(ROOT, 'public', 'audio', 'wei-dance.m4a');

  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.match(html, /src="\/src\/wei-dance\.js"/);
  assert.match(html, /id="cam"/);
  assert.match(html, /id="scan-canvas"/);

  const js = fs.readFileSync(jsPath, 'utf8');
  assert.match(js, /wei-dancer\.glb/);
  assert.match(js, /wei-dance\.m4a/);
  assert.match(js, /GLTFLoader/);
  assert.match(js, /AnimationMixer/);
  assert.match(js, /VisualPlaneScanner/);
  assert.match(js, /WorldCameraTracker/);
  assert.doesNotMatch(js, /wei-dance-sbs\.mp4/);

  const modelStat = fs.statSync(modelPath);
  assert.ok(modelStat.size > 500_000 && modelStat.size < 6_000_000, 'GLB model size should be mobile-friendly');
  const header = Buffer.alloc(12);
  const fd = fs.openSync(modelPath, 'r');
  fs.readSync(fd, header, 0, 12, 0);
  fs.closeSync(fd);
  assert.equal(header.subarray(0, 4).toString('ascii'), 'glTF');
  assert.match(header.subarray(4, 8).toString('ascii'), /^\u0002\u0000\u0000\u0000$/);

  const audioHeader = Buffer.alloc(12);
  const afd = fs.openSync(audioPath, 'r');
  fs.readSync(afd, audioHeader, 0, 12, 0);
  fs.closeSync(afd);
  assert.equal(audioHeader.subarray(4, 8).toString('ascii'), 'ftyp');
  assert.ok(fs.statSync(audioPath).size > 50_000, 'Original audio clip should exist');
});

test('wei-dance concise AR QR code outputs exist', () => {
  for (const file of [
    'output/ar-code-wei-dance.png',
    'output/ar-code-wei-dance-pure.png',
    'output/ar-code-wei-dance.svg',
  ]) {
    const stat = fs.statSync(path.join(ROOT, file));
    assert.ok(stat.size > 1000, `${file} should be non-empty`);
  }
});
