// Retarget FlowHMR SMPL-H (52 joints) motion onto the Avaturn 54-bone rig.
// World-space bind-pose retarget, seamless tail crossfade, shoe-contact clamping
// and automated 3-loop 15Hz verification. Returns the new GLB bytes.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const SMPLH_TO_AVATURN = [
  'Hips',           // 0: Pelvis
  'LeftUpLeg',      // 1: L_Hip
  'RightUpLeg',     // 2: R_Hip
  'Spine',          // 3: Spine1
  'LeftLeg',        // 4: L_Knee
  'RightLeg',       // 5: R_Knee
  'Spine1',         // 6: Spine2
  'LeftFoot',       // 7: L_Ankle
  'RightFoot',      // 8: R_Ankle
  'Spine2',         // 9: Spine3
  'LeftToeBase',    // 10: L_Foot
  'RightToeBase',   // 11: R_Foot
  'Neck',           // 12: Neck
  'LeftShoulder',   // 13: L_Collar
  'RightShoulder',  // 14: R_Collar
  'Head',           // 15: Head
  'LeftArm',        // 16: L_Shoulder
  'RightArm',       // 17: R_Shoulder
  'LeftForeArm',    // 18: L_Elbow
  'RightForeArm',   // 19: R_Elbow
  'LeftHand',       // 20: L_Wrist
  'RightHand',      // 21: R_Wrist
  // Left hand fingers (22..36): Index, Middle, Pinky, Ring, Thumb
  'LeftHandIndex1', 'LeftHandIndex2', 'LeftHandIndex3',
  'LeftHandMiddle1', 'LeftHandMiddle2', 'LeftHandMiddle3',
  'LeftHandPinky1', 'LeftHandPinky2', 'LeftHandPinky3',
  'LeftHandRing1', 'LeftHandRing2', 'LeftHandRing3',
  'LeftHandThumb1', 'LeftHandThumb2', 'LeftHandThumb3',
  // Right hand fingers (37..51): Index, Middle, Pinky, Ring, Thumb
  'RightHandIndex1', 'RightHandIndex2', 'RightHandIndex3',
  'RightHandMiddle1', 'RightHandMiddle2', 'RightHandMiddle3',
  'RightHandPinky1', 'RightHandPinky2', 'RightHandPinky3',
  'RightHandRing1', 'RightHandRing2', 'RightHandRing3',
  'RightHandThumb1', 'RightHandThumb2', 'RightHandThumb3',
];

function axisAngleToQuat(rx, ry, rz) {
  const angle = Math.hypot(rx, ry, rz);
  if (angle < 1e-8) return new THREE.Quaternion();
  return new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(rx / angle, ry / angle, rz / angle), angle);
}

export function parseGlb(bytes) {
  const jsonLen = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, 20 + jsonLen).toString('utf8'));
  const bin = bytes.subarray(28 + jsonLen);
  const views = doc.bufferViews.map(({ byteOffset = 0, byteLength }) =>
    bin.subarray(byteOffset, byteOffset + byteLength));
  return { doc, bin, views };
}

async function loadGeometryScene(doc, bin) {
  const rig = structuredClone(doc);
  for (const mesh of rig.meshes) for (const p of mesh.primitives) delete p.material;
  delete rig.materials;
  delete rig.images;
  delete rig.textures;
  rig.buffers[0].uri = 'data:application/octet-stream;base64,' + bin.toString('base64');
  globalThis.ProgressEvent ??= class {};
  return await new GLTFLoader().parseAsync(JSON.stringify(rig), '');
}

export async function retargetMotion({ baseBytes, motion, clipName, sourceClip = 'wei_dance_10s.mp4' }) {
  const { doc: source, bin, views } = parseGlb(baseBytes);
  const T = motion.num_frames;
  const fps = motion.fps || 30;
  const parents = motion.parents;
  const poses = motion.poses;
  const trans = motion.trans;
  const srcLegH = motion.src_leg_h;

  const { scene } = await loadGeometryScene(source, bin);
  scene.updateMatrixWorld(true);

  const boneByName = new Map();
  scene.traverse((obj) => {
    if (obj.isBone || obj.type === 'Bone') boneByName.set(obj.name, obj);
  });

  const restWorldQ = new Map();
  const parentRestWorldQ = new Map();
  for (const name of SMPLH_TO_AVATURN) {
    const node = boneByName.get(name);
    assert.ok(node, `Missing target bone ${name}`);
    const wq = new THREE.Quaternion();
    node.getWorldQuaternion(wq);
    restWorldQ.set(name, wq);
    const pwq = new THREE.Quaternion();
    if (node.parent) node.parent.getWorldQuaternion(pwq);
    parentRestWorldQ.set(name, pwq);
  }

  const hipsBone = boneByName.get('Hips');
  const hipsRestWorldPos = new THREE.Vector3();
  hipsBone.getWorldPosition(hipsRestWorldPos);
  const hipsParentInvWorld = new THREE.Matrix4();
  if (hipsBone.parent) {
    hipsBone.parent.updateMatrixWorld(true);
    hipsParentInvWorld.copy(hipsBone.parent.matrixWorld).invert();
  }

  const shoes = scene.getObjectByName('avaturn_shoes_0');
  assert.ok(shoes, 'Missing avaturn_shoes_0 mesh');
  const tmpV = new THREE.Vector3();
  let restShoeMinY = Infinity;
  for (let i = 0; i < shoes.geometry.attributes.position.count; i++) {
    shoes.getVertexPosition(i, tmpV).applyMatrix4(shoes.matrixWorld);
    if (tmpV.y < restShoeMinY) restShoeMinY = tmpV.y;
  }
  const tgtLegH = Math.max(0.1, hipsRestWorldPos.y - restShoeMinY);
  const legRatio = tgtLegH / srcLegH;
  console.log(
    `[Retarget] rest hipsY=${hipsRestWorldPos.y.toFixed(4)}, shoeMinY=${restShoeMinY.toFixed(4)}, ` +
    `tgtLegH=${tgtLegH.toFixed(4)}, srcLegH=${srcLegH.toFixed(4)}, legRatio=${legRatio.toFixed(4)}`
  );

  // Align the average heading to +Z (front).
  const headingQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -motion.mean_yaw_rad);
  console.log(`[Retarget] Heading yaw alignment: ${(-motion.mean_yaw_rad * 180 / Math.PI).toFixed(1)} deg`);

  const transRot = trans.map((p) => new THREE.Vector3(p[0], p[1], p[2]).applyQuaternion(headingQ));
  const meanX = transRot.reduce((s, v) => s + v.x, 0) / T;
  const meanZ = transRot.reduce((s, v) => s + v.z, 0) / T;
  const baseY = transRot[0].y;

  const times = new Float32Array(T);
  const hipsPos = new Float32Array(T * 3);
  const boneQuats = new Map();
  for (const name of SMPLH_TO_AVATURN) boneQuats.set(name, new Float32Array(T * 4));

  const prevLocalQ = new Map();
  for (let f = 0; f < T; f++) {
    times[f] = f / fps;
    const srcWorldQ = new Array(52);
    for (let j = 0; j < 52; j++) {
      const [rx, ry, rz] = poses[f][j];
      const qLocal = axisAngleToQuat(rx, ry, rz);
      if (j === 0) srcWorldQ[0] = headingQ.clone().multiply(qLocal).normalize();
      else srcWorldQ[j] = srcWorldQ[parents[j]].clone().multiply(qLocal).normalize();
    }

    const tr = transRot[f];
    const worldHips = new THREE.Vector3(
      (tr.x - meanX) * legRatio,
      hipsRestWorldPos.y + (tr.y - baseY) * legRatio,
      (tr.z - meanZ) * legRatio
    );
    worldHips.applyMatrix4(hipsParentInvWorld);
    hipsPos[f * 3 + 0] = worldHips.x;
    hipsPos[f * 3 + 1] = worldHips.y;
    hipsPos[f * 3 + 2] = worldHips.z;

    const frameTgtWorldQ = new Map();
    for (let j = 0; j < 52; j++) {
      const name = SMPLH_TO_AVATURN[j];
      const tgtNode = boneByName.get(name);
      const tgtWorldQ = srcWorldQ[j].clone().multiply(restWorldQ.get(name)).normalize();
      const parentName = tgtNode.parent?.name;
      const parentWQ = parentName && frameTgtWorldQ.has(parentName)
        ? frameTgtWorldQ.get(parentName)
        : parentRestWorldQ.get(name);
      const localQ = parentWQ.clone().invert().multiply(tgtWorldQ).normalize();
      const prev = prevLocalQ.get(name);
      if (prev && prev.dot(localQ) < 0) localQ.set(-localQ.x, -localQ.y, -localQ.z, -localQ.w);
      prevLocalQ.set(name, localQ.clone());
      frameTgtWorldQ.set(name, tgtWorldQ);
      const arr = boneQuats.get(name);
      arr[f * 4 + 0] = localQ.x;
      arr[f * 4 + 1] = localQ.y;
      arr[f * 4 + 2] = localQ.z;
      arr[f * 4 + 3] = localQ.w;
    }
  }

  // Seamless loop crossfade on tail 14 frames (~0.47s).
  const blendN = 14;
  const qA = new THREE.Quaternion();
  const q0 = new THREE.Quaternion();
  for (let k = 0; k < blendN; k++) {
    const f = T - blendN + k;
    const u = (k + 1) / blendN;
    const w = u * u * (3 - 2 * u);
    for (let c = 0; c < 3; c++) hipsPos[f * 3 + c] = hipsPos[f * 3 + c] * (1 - w) + hipsPos[c] * w;
    for (const name of SMPLH_TO_AVATURN) {
      const arr = boneQuats.get(name);
      qA.set(arr[f * 4], arr[f * 4 + 1], arr[f * 4 + 2], arr[f * 4 + 3]);
      q0.set(arr[0], arr[1], arr[2], arr[3]);
      if (qA.dot(q0) < 0) q0.set(-q0.x, -q0.y, -q0.z, -q0.w);
      qA.slerp(q0, w).normalize();
      arr[f * 4 + 0] = qA.x; arr[f * 4 + 1] = qA.y; arr[f * 4 + 2] = qA.z; arr[f * 4 + 3] = qA.w;
    }
  }

  function buildClipFromArrays() {
    const tracks = [new THREE.VectorKeyframeTrack('Hips.position', times, hipsPos)];
    for (const name of SMPLH_TO_AVATURN) {
      tracks.push(new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, times, boneQuats.get(name)));
    }
    return new THREE.AnimationClip(clipName, times[T - 1], tracks);
  }

  const measureShoeHeights = (clip) => {
    const mixer = new THREE.AnimationMixer(scene);
    const act = mixer.clipAction(clip).reset().setLoop(THREE.LoopOnce, 1).play();
    act.clampWhenFinished = true;
    const heights = new Float32Array(T);
    for (let f = 0; f < T; f++) {
      mixer.setTime(times[f]);
      scene.updateMatrixWorld(true);
      let minY = Infinity;
      for (let i = 0; i < shoes.geometry.attributes.position.count; i++) {
        shoes.getVertexPosition(i, tmpV).applyMatrix4(shoes.matrixWorld);
        if (tmpV.y < minY) minY = tmpV.y;
      }
      heights[f] = minY;
    }
    mixer.stopAllAction();
    return heights;
  };

  const rawHeights = measureShoeHeights(buildClipFromArrays());
  const rawSorted = Array.from(rawHeights).sort((a, b) => a - b);
  const floorBaseline = rawSorted[Math.floor(T * 0.15)];
  console.log(
    `[Ground] Raw shoe minY: min=${rawSorted[0].toFixed(4)}m, p15=${floorBaseline.toFixed(4)}m, ` +
    `median=${rawSorted[Math.floor(T * 0.5)].toFixed(4)}m, max=${rawSorted[T - 1].toFixed(4)}m`
  );
  for (let f = 0; f < T; f++) hipsPos[f * 3 + 1] -= floorBaseline;

  const midHeights = measureShoeHeights(buildClipFromArrays());
  for (let f = 0; f < T; f++) {
    const hPrev = midHeights[(f - 1 + T) % T];
    const hCurr = midHeights[f];
    const hNext = midHeights[(f + 1) % T];
    const smooth = (hPrev + 2 * hCurr + hNext) / 4;
    if (hCurr < 0) hipsPos[f * 3 + 1] -= hCurr;
    else if (smooth < 0.09) hipsPos[f * 3 + 1] -= Math.min(smooth, hCurr);
  }
  hipsPos[(T - 1) * 3 + 1] = hipsPos[1];

  const outDoc = structuredClone(source);
  const nodeIndexByName = new Map();
  outDoc.nodes.forEach((n, idx) => { if (n.name && !nodeIndexByName.has(n.name)) nodeIndexByName.set(n.name, idx); });

  const parts = [];
  let offset = 0;
  const viewMap = new Map();
  const accessorMap = new Map();
  outDoc.bufferViews = [];
  outDoc.accessors = [];

  function copyView(oldIdx) {
    if (viewMap.has(oldIdx)) return viewMap.get(oldIdx);
    const data = views[oldIdx];
    const v = { ...source.bufferViews[oldIdx], byteOffset: offset, byteLength: data.length };
    const pad = (4 - (data.length % 4)) % 4;
    parts.push(data, Buffer.alloc(pad));
    offset += data.length + pad;
    const id = outDoc.bufferViews.push(v) - 1;
    viewMap.set(oldIdx, id);
    return id;
  }
  function copyAccessor(oldIdx) {
    if (accessorMap.has(oldIdx)) return accessorMap.get(oldIdx);
    const a = { ...source.accessors[oldIdx] };
    a.bufferView = copyView(a.bufferView);
    const id = outDoc.accessors.push(a) - 1;
    accessorMap.set(oldIdx, id);
    return id;
  }
  function addRawAccessor(typedArray, type, componentType, includeMinMax = false) {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = (4 - (raw.length % 4)) % 4;
    const bvIdx = outDoc.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: raw.length }) - 1;
    parts.push(raw, Buffer.alloc(pad));
    offset += raw.length + pad;
    const comps = type === 'SCALAR' ? 1 : type === 'VEC3' ? 3 : 4;
    const count = typedArray.length / comps;
    const acc = { bufferView: bvIdx, componentType, count, type };
    if (includeMinMax) {
      acc.min = new Array(comps).fill(Infinity);
      acc.max = new Array(comps).fill(-Infinity);
      for (let i = 0; i < count; i++) for (let c = 0; c < comps; c++) {
        const val = typedArray[i * comps + c];
        if (val < acc.min[c]) acc.min[c] = val;
        if (val > acc.max[c]) acc.max[c] = val;
      }
    }
    return outDoc.accessors.push(acc) - 1;
  }

  for (const mesh of outDoc.meshes) {
    for (const p of mesh.primitives) {
      p.indices = copyAccessor(p.indices);
      for (const k in p.attributes) p.attributes[k] = copyAccessor(p.attributes[k]);
    }
  }
  for (const skin of outDoc.skins) skin.inverseBindMatrices = copyAccessor(skin.inverseBindMatrices);
  for (const img of outDoc.images) img.bufferView = copyView(img.bufferView);

  const timeAcc = addRawAccessor(times, 'SCALAR', 5126, true);
  const hipsAcc = addRawAccessor(hipsPos, 'VEC3', 5126, true);
  const channels = [];
  const samplers = [];
  samplers.push({ input: timeAcc, interpolation: 'LINEAR', output: hipsAcc });
  channels.push({ sampler: 0, target: { node: nodeIndexByName.get('Hips'), path: 'translation' } });

  for (const name of SMPLH_TO_AVATURN) {
    const qArr = boneQuats.get(name);
    const qInt16 = Int16Array.from(qArr, (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767));
    const raw = Buffer.from(qInt16.buffer);
    const pad = (4 - (raw.length % 4)) % 4;
    const bvIdx = outDoc.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: raw.length }) - 1;
    parts.push(raw, Buffer.alloc(pad));
    offset += raw.length + pad;
    const accIdx = outDoc.accessors.push({
      bufferView: bvIdx, componentType: 5122, normalized: true, count: T, type: 'VEC4',
    }) - 1;
    const samplerIdx = samplers.push({ input: timeAcc, interpolation: 'LINEAR', output: accIdx }) - 1;
    channels.push({ sampler: samplerIdx, target: { node: nodeIndexByName.get(name), path: 'rotation' } });
  }

  outDoc.animations = [{ name: clipName, channels, samplers }];
  outDoc.asset = {
    ...(outDoc.asset || { version: '2.0' }),
    extras: { ...(outDoc.asset?.extras || {}), motionSource: 'FlowHMR-0.46B-latest', sourceClip },
  };
  outDoc.buffers = [{ byteLength: offset }];

  const jsonBuf = Buffer.from(JSON.stringify(outDoc));
  const jsonPadLen = Math.ceil(jsonBuf.length / 4) * 4;
  const totalLen = 28 + jsonPadLen + offset;
  const glbBuf = Buffer.concat([
    Buffer.from(new Uint32Array([0x46546c67, 2, totalLen, jsonPadLen, 0x4e4f534a]).buffer),
    jsonBuf,
    Buffer.alloc(jsonPadLen - jsonBuf.length, 32),
    Buffer.from(new Uint32Array([offset, 0x004e4942]).buffer),
    ...parts,
  ]);
  assert.equal(glbBuf.length, totalLen);

  // Automated verification: 3 continuous loops at 15 Hz shoe heights + seam jump.
  const verify = parseGlb(glbBuf);
  const { scene: vScene, animations: vAnims } = await loadGeometryScene(verify.doc, verify.bin);
  assert.equal(vAnims.length, 1);
  assert.equal(vAnims[0].name, clipName);
  const vMixer = new THREE.AnimationMixer(vScene);
  vMixer.clipAction(vAnims[0]).reset().setLoop(THREE.LoopRepeat, Infinity).play();
  vMixer.update(0.05);
  vScene.updateMatrixWorld(true);
  vScene.scale.multiplyScalar(1.66 / new THREE.Box3().setFromObject(vScene).getSize(new THREE.Vector3()).y);
  vScene.updateMatrixWorld(true);
  vScene.position.y -= new THREE.Box3().setFromObject(vScene).min.y;
  const vShoes = vScene.getObjectByName('avaturn_shoes_0');
  const clipDur = vAnims[0].duration;
  let totalSamples = 0, above2cm = 0, belowNeg2cm = 0, maxShoeY = -Infinity, minShoeY = Infinity;
  for (let t = 0; t < clipDur * 3; t += 1 / 15) {
    vMixer.setTime(t);
    vScene.updateMatrixWorld(true);
    let lowest = Infinity;
    for (let i = 0; i < vShoes.geometry.attributes.position.count; i++) {
      vShoes.getVertexPosition(i, tmpV).applyMatrix4(vShoes.matrixWorld);
      if (tmpV.y < lowest) lowest = tmpV.y;
    }
    assert.ok(Number.isFinite(lowest));
    if (lowest > maxShoeY) maxShoeY = lowest;
    if (lowest < minShoeY) minShoeY = lowest;
    totalSamples++;
    if (lowest > 0.02) above2cm++;
    if (lowest < -0.02) belowNeg2cm++;
  }
  const sampleHipsPos = (t) => {
    vMixer.setTime(t);
    vScene.updateMatrixWorld(true);
    const p = new THREE.Vector3();
    vScene.getObjectByName('Hips').getWorldPosition(p);
    return p;
  };
  const seamJumpM = sampleHipsPos(clipDur - 1 / fps).distanceTo(sampleHipsPos(clipDur));
  const summary = {
    bytes: glbBuf.length,
    mb: +(glbBuf.length / 1048576).toFixed(2),
    sha256: crypto.createHash('sha256').update(glbBuf).digest('hex'),
    clipName,
    durationSec: +clipDur.toFixed(3),
    frames: T,
    fps,
    threeLoopSamples15Hz: totalSamples,
    above2cm,
    above2cmRatio: +(above2cm / totalSamples).toFixed(4),
    belowNeg2cm,
    minShoeY_cm: +(minShoeY * 100).toFixed(2),
    maxShoeY_cm: +(maxShoeY * 100).toFixed(2),
    seamJump_cm: +(seamJumpM * 100).toFixed(2),
  };
  console.log('[Verify 3-Loop 15Hz]', summary);
  return { glbBuf, summary };
}
