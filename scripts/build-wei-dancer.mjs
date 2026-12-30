// Build the Wei Zong 3D dancer asset:
//   1. sculpt Wei's look (short hair, glasses, black hooded puffer, sweatpants, sneakers)
//      on the supplied Avaturn skeleton;
//   2. bake the FlowHMR dance clip from motion_data.json onto that rig;
//   3. emit public/models/wei-dancer.glb + verification manifest.
//
// Usage: node scripts/build-wei-dancer.mjs [motion_data.json] [rig_out.glb]
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { applyWeiRig } from './wei-rig.mjs';
import { parseGlb, retargetMotion } from './retarget-motion.mjs';

const repo = new URL('../', import.meta.url);
const basePath = new URL('public/models/dancer.glb', repo);
const refPath = new URL('wei人物.jpg', repo);
const outPath = new URL('public/models/wei-dancer.glb', repo);
const motionPath = process.argv[2] || 'F:/AI_DigitalHuman/runs/wei-dance-001/run1/motion_data.json';
const rigOutPath = process.argv[3] || 'F:/AI_DigitalHuman/runs/wei-dance-001/wei-rig.glb';
const clipName = 'WeiDance';

function packViews(doc, source, views) {
  const out = structuredClone(doc);
  const parts = [];
  let offset = 0;
  const viewMap = new Map(), accessorMap = new Map();
  out.bufferViews = [];
  out.accessors = [];
  function view(i) {
    if (viewMap.has(i)) return viewMap.get(i);
    const data = views[i];
    const v = { buffer: 0, byteOffset: offset, byteLength: data.length };
    if (source.bufferViews[i]?.target) v.target = source.bufferViews[i].target;
    const pad = (4 - (data.length % 4)) % 4;
    parts.push(data, Buffer.alloc(pad));
    offset += data.length + pad;
    const id = out.bufferViews.push(v) - 1;
    viewMap.set(i, id);
    return id;
  }
  function accessor(i) {
    if (accessorMap.has(i)) return accessorMap.get(i);
    const a = { ...source.accessors[i] };
    a.bufferView = view(a.bufferView);
    const id = out.accessors.push(a) - 1;
    accessorMap.set(i, id);
    return id;
  }
  for (const mesh of out.meshes) for (const p of mesh.primitives) {
    p.indices = accessor(p.indices);
    for (const key in p.attributes) p.attributes[key] = accessor(p.attributes[key]);
  }
  for (const skin of out.skins) skin.inverseBindMatrices = accessor(skin.inverseBindMatrices);
  for (const image of out.images) image.bufferView = view(image.bufferView);
  delete out.animations;
  out.buffers = [{ byteLength: offset }];
  const json = Buffer.from(JSON.stringify(out));
  const size = Math.ceil(json.length / 4) * 4;
  const total = 28 + size + offset;
  const data = Buffer.concat([
    Buffer.from(new Uint32Array([0x46546c67, 2, total, size, 0x4e4f534a]).buffer),
    json, Buffer.alloc(size - json.length, 32),
    Buffer.from(new Uint32Array([offset, 0x004e4942]).buffer), ...parts,
  ]);
  assert.equal(data.length, total);
  return data;
}

const baseBytes = await fs.readFile(basePath);
const { doc, views } = parseGlb(baseBytes);
await applyWeiRig(doc, views, refPath);

// Keep the rig lean for mobile: strip inherited maps that are now unused.
const rigBytes = packViews(doc, doc, views);
await fs.writeFile(rigOutPath, rigBytes);
console.log(`[Rig] ${rigOutPath.slice(0, rigOutPath.lastIndexOf('/'))}/wei-rig.glb ${rigBytes.length} B (${(rigBytes.length / 1048576).toFixed(2)} MB)`);

const motion = JSON.parse(await fs.readFile(motionPath, 'utf8'));
const { glbBuf, summary } = await retargetMotion({ baseBytes: rigBytes, motion, clipName, sourceClip: 'wei_dance_10s.mp4' });
await fs.writeFile(outPath, glbBuf);
console.log(`[Wei] ${outPath.pathname} ${summary.mb} MB sha256=${summary.sha256.slice(0, 16)}…`);
await fs.mkdir(new URL('output/', repo), { recursive: true });
await fs.writeFile(new URL('output/wei-dancer-manifest.json', repo), JSON.stringify({
  schemaVersion: 1, assetId: 'wei-zong', type: 'skinned-mesh', units: 'm', upAxis: 'Y',
  webModel: 'wei-dancer.glb', ...summary, motionSource: motionPath,
}, null, 2));
console.log('[Manifest] output/wei-dancer-manifest.json');
