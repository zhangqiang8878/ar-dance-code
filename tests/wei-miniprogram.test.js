import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const MP_ROOT = path.join(process.cwd(), 'wechat-miniprogram');

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

test('WeChat mini program structure, JSON and CommonJS JS syntax are valid', () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(MP_ROOT, 'app.json'), 'utf8'));
  assert.deepEqual(appJson.pages, ['pages/index/index']);
  assert.ok(appJson.subPackages.some((s) => s.root === 'packageAr' && s.pages.includes('pages/ar/ar')));
  assert.ok(appJson.permission?.['scope.camera']?.desc, 'camera permission description required');
  assert.equal(appJson.lazyCodeLoading, 'requiredComponents');

  const allFiles = walk(MP_ROOT);
  for (const f of allFiles.filter((p) => p.endsWith('.json'))) {
    JSON.parse(fs.readFileSync(f, 'utf8'));
  }
  for (const f of allFiles.filter((p) => p.endsWith('.js'))) {
    new vm.Script(fs.readFileSync(f, 'utf8'), { filename: f });
  }

  const arPageJson = JSON.parse(fs.readFileSync(path.join(MP_ROOT, 'packageAr/pages/ar/ar.json'), 'utf8'));
  assert.equal(arPageJson.navigationStyle, 'custom');
  assert.ok(arPageJson.usingComponents['wei-ar']);

  const xrCompJson = JSON.parse(fs.readFileSync(path.join(MP_ROOT, 'packageAr/components/wei-ar/wei-ar.json'), 'utf8'));
  assert.equal(xrCompJson.component, true);
  assert.equal(xrCompJson.renderer, 'xr-frame');
});

test('Mini program main package and AR subpackage each stay under 2MB limit', () => {
  const subRoot = path.join(MP_ROOT, 'packageAr');
  const allFiles = walk(MP_ROOT);
  const sizeOf = (list) => list.reduce((sum, f) => sum + fs.statSync(f).size, 0);
  const mainFiles = allFiles.filter((f) => !f.startsWith(subRoot) && path.basename(f) !== 'project.config.json');
  const subFiles = walk(subRoot);

  const mainBytes = sizeOf(mainFiles);
  const subBytes = sizeOf(subFiles);
  assert.ok(mainBytes < 2 * 1024 * 1024, `main package too large: ${mainBytes}`);
  assert.ok(subBytes < 2 * 1024 * 1024, `subpackage too large: ${subBytes}`);

  const mp4Path = path.join(subRoot, 'assets/wei-dance-sbs.mp4');
  const head = Buffer.alloc(12);
  const fd = fs.openSync(mp4Path, 'r');
  fs.readSync(fd, head, 0, 12, 0);
  fs.closeSync(fd);
  assert.equal(head.subarray(4, 8).toString('ascii'), 'ftyp');
});

test('xr-frame scene wiring follows official Plane SLAM conventions and XR node purity', () => {
  const wxml = fs.readFileSync(path.join(MP_ROOT, 'packageAr/components/wei-ar/wei-ar.wxml'), 'utf8');
  const sceneMatch = wxml.match(/<xr-scene[\s\S]*<\/xr-scene>/);
  assert.ok(sceneMatch, 'must contain xr-scene');
  const sceneXml = sceneMatch[0];

  assert.match(sceneXml, /ar-system="modes:Plane/);
  assert.match(sceneXml, /planeMode:\s*1/);
  assert.match(sceneXml, /xr-ar-tracker[^>]+mode="Plane"/);
  assert.match(sceneXml, /background="ar"[^>]*is-ar-camera|is-ar-camera[^>]*background="ar"/s);
  assert.match(sceneXml, /type="video-texture"[^>]*src="\/packageAr\/assets\/wei-dance-sbs\.mp4"/s);
  assert.doesNotMatch(sceneXml, /<view[\s>]/, 'normal UI views must not be nested inside xr-scene');

  const compJs = fs.readFileSync(path.join(MP_ROOT, 'packageAr/components/wei-ar/wei-ar.js'), 'utf8');
  assert.match(compJs, /placeHere\('placedRoot', true\)/);
  assert.match(compJs, /SCAN_TIMEOUT_MS = 2000/);
  assert.doesNotMatch(compJs, /\.(position|rotation|scale)\.set\(/, 'Vector3 must use setValue(x,y,z), not set(x,y,z)');
});

test('Custom ring geometry and SBS hologram effect register and build valid buffers/shaders', () => {
  const code = fs.readFileSync(path.join(MP_ROOT, 'packageAr/xr-custom/effects.js'), 'utf8');
  let ringFactory = null;
  let effectFactory = null;
  const registered = {};

  class MockVector3 {
    constructor() { this.x = 0; this.y = 0; this.z = 0; }
  }
  const xrSystemMock = {
    EVertexFormat: { FLOAT3: 3, FLOAT2: 2 },
    EVertexLayoutUsage: { POSITION: 1, NORMAL: 2, UV0: 4 },
    EBlendFactor: { SRC_ALPHA: 1, ONE_MINUS_SRC_ALPHA: 2 },
    Vector3: MockVector3,
    registerGeometry(name, fn) { registered[name] = fn; ringFactory = fn; },
    registerEffect(name, fn) { effectFactory = fn; },
  };

  const sandbox = {
    wx: { getXrFrameSystem: () => xrSystemMock },
    module: { exports: {} },
    Float32Array,
    Uint16Array,
    Math,
  };
  vm.runInNewContext(code, sandbox);
  sandbox.module.exports.registerWeiXrAssets();
  assert.equal(typeof ringFactory, 'function');
  assert.equal(typeof effectFactory, 'function');

  let createdVb = null;
  let createdIb = null;
  let subMeshArgs = null;
  const mockScene = {
    createVertexLayout: (desc) => ({ desc }),
    createGeometry: (_vl, vb, ib) => {
      createdVb = vb; createdIb = ib;
      return {
        setBoundBall() {},
        addSubMesh(...args) { subMeshArgs = args; },
      };
    },
    createEffect: (desc) => desc,
  };

  const geo = registered.weiRing(mockScene);
  assert.ok(geo, 'ring geometry created');
  assert.ok(createdVb instanceof Float32Array && createdVb.length === 48 * 2 * 8);
  assert.ok(createdIb instanceof Uint16Array && createdIb.length === 48 * 6);
  assert.equal(subMeshArgs[0], 288);
  assert.ok(createdVb.every(Number.isFinite), 'all ring vertex floats finite');
  assert.ok(createdIb.every((idx) => idx >= 0 && idx < 96), 'all ring indices within vertex range');

  const effDesc = effectFactory(mockScene);
  assert.equal(effDesc.name, 'wei-sbs-holo');
  assert.equal(effDesc.shaders.length, 2);
  assert.deepEqual(Array.from(effDesc.passes[0].shaders), [0, 1]);
  assert.ok(effDesc.defaultRenderQueue > 2500, 'transparent renderQueue must exceed 2500');
  assert.equal(effDesc.passes[0].renderStates.blendOn, true);
  assert.equal(effDesc.images[0].key, 'u_videoMap');
  assert.match(effDesc.shaders[0], /attribute highp vec2 a_texCoord/);
  assert.match(effDesc.shaders[1], /u_videoMap/);
  assert.match(effDesc.shaders[1], /gl_FragData\[0\]/);
});
