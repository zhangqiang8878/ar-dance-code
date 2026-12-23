import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { AnimationMixer, Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const models = new URL('../public/models/', import.meta.url);
const names = ['SambaDance', 'WaveHipHop', 'SnakeHipHop'];
async function load(name) {
  const bytes = await readFile(new URL(name + '.glb', models));
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  const length = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, 20 + length));
  return { doc, bytes, length };
}

test('native resources contain one selected dance and a matching Quick Look package', async () => {
  for (const name of names) {
    const { doc } = await load(name);
    assert.deepEqual(doc.animations.map(a => a.name), [name]);
    const archive = await readFile(new URL(name + '.usdz', models));
    assert.equal(archive.subarray(0, 2).toString(), 'PK');
    assert.ok(archive.includes('dance.usdc'));
  }
});

test('mobile asset size, animation tracks and skinned shoe heights', async t => {
  const { doc, bytes, length } = await load('dancer-mobile');
  assert.ok(bytes.length < 3 * 1024 * 1024);
  for (const mesh of doc.meshes) for (const p of mesh.primitives) delete p.material;
  delete doc.materials;
  delete doc.images;
  delete doc.textures;
  doc.buffers[0].uri = 'data:application/octet-stream;base64,' + bytes.subarray(28 + length).toString('base64');
  globalThis.ProgressEvent ??= class {};
  const { scene, animations } = await new GLTFLoader().parseAsync(JSON.stringify(doc), '');
  assert.deepEqual(animations.map(a => a.name), names);
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(animations[0]).play();
  mixer.update(0.05);
  scene.updateMatrixWorld(true);
  scene.scale.multiplyScalar(1.66 / new Box3().setFromObject(scene).getSize(new Vector3()).y);
  scene.updateMatrixWorld(true);
  scene.position.y -= new Box3().setFromObject(scene).min.y;
  const shoes = scene.getObjectByName('avaturn_shoes_0');
  const vertex = new Vector3();
  for (const clip of animations) {
    mixer.stopAllAction();
    mixer.clipAction(clip).reset().play();
    let count = 0, above = 0, below = 0;
    for (let time = 0; time < clip.duration; time += 1 / 15) {
      mixer.setTime(time);
      scene.updateMatrixWorld(true);
      let lowest = Infinity;
      for (let i = 0; i < shoes.geometry.attributes.position.count; i++) {
        shoes.getVertexPosition(i, vertex).applyMatrix4(shoes.matrixWorld);
        lowest = Math.min(lowest, vertex.y);
      }
      assert.ok(Number.isFinite(lowest));
      count++;
      if (lowest > 0.02) above++;
      if (lowest < -0.02) below++;
    }
    t.diagnostic(clip.name + ' above 2cm ' + above + '/' + count + ', below -2cm ' + below);
    assert.ok(above / count < 0.15);
    assert.equal(below, 0);
  }
});

test('all dance variants carry the same portrait, hair, and joint-bound outfit', async () => {
  const { doc: mobile } = await load('dancer-mobile');
  if (!mobile.asset.extras?.character) return; // Original rig can also be prepared explicitly.
  for (const model of ['dancer-mobile', ...names]) {
    const { doc, bytes, length } = await load(model);
    assert.equal(doc.asset.extras.character, 'Fuchsia');
    for (const name of ['Portrait','HairPart','HairBun','FuchsiaTrackJacket','RacingSleeves']) {
      const node = doc.nodes.find(n => n.name === name);
      const mesh = doc.meshes[node.mesh].primitives[0];
      assert.equal(doc.materials[mesh.material].name, name);
      const attrs = mesh.attributes;
      const size = doc.accessors[attrs.POSITION].count;
      assert.ok(size > 500);
      for (const key of ['TEXCOORD_0','NORMAL','JOINTS_0','WEIGHTS_0']) {
        assert.equal(doc.accessors[attrs[key]].count, size);
      }
      const weights = doc.accessors[attrs.WEIGHTS_0];
      const offset = 28 + length + doc.bufferViews[weights.bufferView].byteOffset;
      for (let i = 0; i < size; i++) {
        const sum = [0,1,2,3].reduce((total,k) => total+bytes.readFloatLE(offset+16*i+4*k),0);
        assert.ok(Math.abs(sum-1) < .0001);
      }
    }
  }
});
