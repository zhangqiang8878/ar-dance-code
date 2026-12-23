// Offline preparation for the supplied Avaturn rig. Leave the source GLB untouched.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { AnimationMixer, Vector3, LoopOnce } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import sharp from 'sharp';

const directory = new URL('../public/models/', import.meta.url);
const bytes = await fs.readFile(new URL('dancer.glb', directory));
const length = bytes.readUInt32LE(12);
const source = JSON.parse(bytes.subarray(20, 20 + length));
const bin = bytes.subarray(28 + length);
const views = source.bufferViews.map(({ byteOffset = 0, byteLength }) =>
  bin.subarray(byteOffset, byteOffset + byteLength));
function floats(i) {
  const a = source.accessors[i], b = views[a.bufferView];
  assert.equal(a.componentType, 5126);
  return new Float32Array(b.buffer, b.byteOffset + (a.byteOffset || 0), b.length / 4);
}

// Measure actual skinned soles at each key. Smooth isolated contact noise and retain
// airborne motion above the correction envelope. Units are metres in this rig.
const rig = structuredClone(source);
for (const mesh of rig.meshes) for (const p of mesh.primitives) delete p.material;
delete rig.materials;
delete rig.images;
delete rig.textures;
rig.buffers[0].uri = 'data:application/octet-stream;base64,' + bin.toString('base64');
globalThis.ProgressEvent ??= class {};
const { scene, animations } = await new GLTFLoader().parseAsync(JSON.stringify(rig), '');
const shoes = scene.getObjectByName('avaturn_shoes_0');
const vertex = new Vector3();
const mixer = new AnimationMixer(scene);
for (const [i, clip] of animations.entries()) {
  mixer.stopAllAction();
  const action = mixer.clipAction(clip).reset().setLoop(LoopOnce, 1).play();
  action.clampWhenFinished = true;
  const animation = source.animations[i];
  const hip = animation.channels.find(c => c.target.path === 'translation' && source.nodes[c.target.node].name === 'Hips');
  const { input, output } = animation.samplers[hip.sampler];
  const times = floats(input), values = floats(output);
  const heights = times.map(t => {
    mixer.setTime(t);
    scene.updateMatrixWorld(true);
    let y = Infinity;
    for (let j = 0; j < shoes.geometry.attributes.position.count; j++) {
      shoes.getVertexPosition(j, vertex).applyMatrix4(shoes.matrixWorld);
      y = Math.min(y, vertex.y);
    }
    return y;
  });
  const residual = heights.map((h, k) => {
    const smooth = ((heights[k - 1] ?? h) + 2 * h + (heights[k + 1] ?? h)) / 4;
    const correction = Math.min(smooth, 0.055);
    values[k * 3 + 1] -= correction;
    return h - correction;
  });
  const ys = values.filter((_, k) => k % 3 === 1);
  source.accessors[output].min[1] = Math.min(...ys);
  source.accessors[output].max[1] = Math.max(...ys);
  console.log(clip.name, 'frames > 2 cm:', heights.filter(y => y > .02).length,
    '->', residual.filter(y => y > .02).length, '/', heights.length);
}

// Resize inherited maps. The fitted portrait supplies its own baked materials.
for (const [index, image] of source.images.entries()) {
  const size = index === source.textures[11].source ? 1024 : 512;
  const pixels = sharp(views[image.bufferView]).resize({ width: size, withoutEnlargement: true });
  views[image.bufferView] = await (image.mimeType === 'image/png'
    ? pixels.png({ palette: true, quality: 90, effort: 7 })
    : pixels.jpeg({ quality: 82, mozjpeg: true })).toBuffer();
}

if (!process.argv.includes('--original')) {
  const { applyPortrait } = await import('./portrait-rig.mjs');
  await applyPortrait(source, views, new URL('../ai人物.jpg', import.meta.url));
}

async function emit(filename, only = null) {
  const doc = structuredClone(source);
  if (only !== null) doc.animations = [doc.animations[only]];
  const parts = [];
  let offset = 0;
  const viewMap = new Map(), accessorMap = new Map();
  doc.bufferViews = [];
  doc.accessors = [];
  function view(i, data = views[i]) {
    if (viewMap.has(i)) return viewMap.get(i);
    const v = { ...source.bufferViews[i], byteOffset: offset, byteLength: data.length };
    const pad = (4 - data.length % 4) % 4;
    parts.push(data, Buffer.alloc(pad));
    offset += data.length + pad;
    const id = doc.bufferViews.push(v) - 1;
    viewMap.set(i, id);
    return id;
  }
  function accessor(i, rotation = false) {
    if (accessorMap.has(i)) return accessorMap.get(i);
    const a = { ...source.accessors[i] };
    if (rotation && only === null) {
      const q = Int16Array.from(floats(i), x => Math.round(Math.max(-1, Math.min(x, 1)) * 32767));
      a.bufferView = view(a.bufferView, Buffer.from(q.buffer));
      a.componentType = 5122;
      a.normalized = true;
      delete a.min;
      delete a.max;
    } else a.bufferView = view(a.bufferView);
    const id = doc.accessors.push(a) - 1;
    accessorMap.set(i, id);
    return id;
  }
  for (const mesh of doc.meshes) for (const p of mesh.primitives) {
    p.indices = accessor(p.indices);
    for (const key in p.attributes) p.attributes[key] = accessor(p.attributes[key]);
  }
  for (const skin of doc.skins) skin.inverseBindMatrices = accessor(skin.inverseBindMatrices);
  for (const animation of doc.animations) {
    const times = animation.samplers[0].input;
    for (const [i, sampler] of animation.samplers.entries()) {
      const path = animation.channels.find(c => c.sampler === i).target.path;
      const shared = views[source.accessors[times].bufferView].equals(views[source.accessors[sampler.input].bufferView]);
      sampler.input = accessor(shared ? times : sampler.input);
      sampler.output = accessor(sampler.output, path === 'rotation');
    }
  }
  for (const image of doc.images) image.bufferView = view(image.bufferView);
  doc.buffers = [{ byteLength: offset }];
  const json = Buffer.from(JSON.stringify(doc));
  const size = Math.ceil(json.length / 4) * 4;
  const total = 28 + size + offset;
  const data = Buffer.concat([Buffer.from(new Uint32Array([0x46546c67, 2, total, size, 0x4e4f534a]).buffer),
    json, Buffer.alloc(size - json.length, 32), Buffer.from(new Uint32Array([offset, 0x004e4942]).buffer), ...parts]);
  assert.equal(data.length, total);
  await fs.writeFile(new URL(filename, directory), data);
  console.log(filename, data.length);
}
await emit('dancer-mobile.glb');
for (const [i, clip] of animations.entries()) await emit(clip.name + '.glb', i);
