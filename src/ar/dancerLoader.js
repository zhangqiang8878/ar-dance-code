import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
export const MOBILE_MODEL = './models/dancer-mobile.glb';
let modelBytes;

// Reuse the downloaded bytes across independent renderers, without sharing
// mutable animation/skeleton state or textures whose owner can be disposed.
async function fetchMobileModel(onProgress) {
  const controller = new AbortController();
  let timer;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), 18000);
  };
  arm();
  try {
    const response = await fetch(MOBILE_MODEL, { signal: controller.signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    if (!response.body?.getReader) return await response.arrayBuffer();
    const size = Number(response.headers.get('content-length'));
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      arm();
      chunks.push(value);
      bytes += value.byteLength;
      if (size) onProgress?.(Math.min(95, Math.round(95 * bytes / size)));
    }
    return new Blob(chunks).arrayBuffer();
  } finally {
    clearTimeout(timer);
  }
}

async function loadAsset(url, onProgress) {
  if (url !== MOBILE_MODEL) return loader.loadAsync(url);
  try {
    modelBytes ??= fetchMobileModel(onProgress);
    const data = await modelBytes;
    onProgress?.(98);
    return await loader.parseAsync(data, './models/');
  } catch (error) {
    modelBytes = undefined;
    throw error;
  }
}

const DANCE_LABELS = {
  SambaDance: '桑巴热舞',
  WaveHipHop: '潮流街舞',
  SnakeHipHop: '律动魅舞',
};

export function getDanceDisplayName(clipName, index = 0) {
  if (!clipName) return `舞蹈 ${index + 1}`;
  if (DANCE_LABELS[clipName]) return DANCE_LABELS[clipName];
  return clipName.replace(/[_-]+/g, ' ').slice(0, 12);
}

/**
 * Filter out static T-Pose clips whenever animated dance clips exist.
 */
export function getPlayableDanceClips(animations = []) {
  if (!animations.length) return [];
  const filtered = animations.filter((c) => !/t[\s_-]?pose|bind|rest|static/i.test(c.name));
  return filtered.length ? filtered : animations;
}

/**
 * Loads a realistic human GLB/GLTF character model, normalizes height and feet grounding to y=0,
 * tunes natural skin/hair/fabric PBR response, and provides smooth crossfade switching across dance clips.
 */
export async function loadDancerModel(url, { targetHeight = 1.68, onProgress } = {}) {
  const gltf = await loadAsset(url, onProgress);

  const model = gltf.scene;
  const danceClips = getPlayableDanceClips(gltf.animations || []);

  // Configure realistic shadows, frustum culling safety for SkinnedMeshes, and natural PBR balance
  model.traverse((node) => {
    if (node.isMesh || node.isSkinnedMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
      node.frustumCulled = false;

      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of mats) {
        if (!mat) continue;
        const name = `${node.name || ''} ${mat.name || ''}`.toLowerCase();
        if (mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial) {
          if (name.includes('hair') || name.includes('eyelash')) {
            mat.side = THREE.DoubleSide;
            mat.envMapIntensity = 0.7;
          } else if (name.includes('eye')) {
            mat.envMapIntensity = 1.15;
          } else {
            // Keep realistic human skin & tailored fabric warm without dark metallic tint
            if (typeof mat.metalness === 'number' && mat.metalness > 0.25) {
              mat.metalness = 0.12;
            }
            mat.envMapIntensity = 0.82;
          }
          mat.needsUpdate = true;
        }
      }
    }
  });

  // Setup AnimationMixer & actions for all dance clips
  const mixer = new THREE.AnimationMixer(model);
  const actions = danceClips.map((clip) => {
    const act = mixer.clipAction(clip);
    act.setLoop(THREE.LoopRepeat, Infinity);
    return act;
  });

  let activeIndex = 0;
  if (actions.length > 0) {
    actions[0].reset();
    actions[0].play();
    mixer.update(0.05);
  }

  model.updateMatrixWorld(true);

  // Measure bounds from rest/initial animated stance and normalize height + ground feet at y=0
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  box.getSize(size);

  const safeHeight = size.y > 0.001 ? size.y : 1.7;
  const scale = targetHeight / safeHeight;

  const root = new THREE.Group();
  root.name = 'DancerNormalizedRoot';

  model.scale.multiplyScalar(scale);
  model.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(model);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);

  model.position.x -= scaledCenter.x;
  model.position.z -= scaledCenter.z;
  model.position.y -= scaledBox.min.y;

  root.add(model);
  const contacts = createFootShadows(root, model, targetHeight);
  contacts.update();

  return {
    root,
    model,
    mixer,
    clips: danceClips,
    update(dt) {
      mixer.update(dt);
      contacts.update();
    },
    getActiveIndex() {
      return activeIndex;
    },
    getActiveClipName() {
      return danceClips[activeIndex]?.name || '';
    },
    /**
     * Smoothly crossfades to another full-body dance clip (e.g. Samba -> WaveHipHop -> SnakeHipHop).
     */
    switchDance(nextIndex, fadeSeconds = 0.45) {
      if (!actions.length) return -1;
      const idx = ((nextIndex % actions.length) + actions.length) % actions.length;
      if (idx === activeIndex) return idx;
      const prev = actions[activeIndex];
      const next = actions[idx];
      next.reset();
      next.enabled = true;
      next.setEffectiveTimeScale(1);
      next.setEffectiveWeight(1);
      next.play();
      prev.crossFadeTo(next, fadeSeconds, false);
      activeIndex = idx;
      return idx;
    },
    dispose() {
      contacts.dispose();
      mixer.stopAllAction();
      model.traverse((node) => {
        if (node.geometry) node.geometry.dispose();
        if (node.material) {
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          mats.forEach((m) => {
            if (!m) return;
            for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
              if (m[key]) m[key].dispose();
            }
            m.dispose();
          });
        }
      });
    },
  };
}

// Use the rig's ankle/toe positions to fade a small contact shadow as each foot lifts.
function createFootShadows(root, model, height) {
  const feet = ['Left', 'Right'].map(side => ({
    ankle: model.getObjectByName(side + 'Foot'),
    toe: model.getObjectByName(side + 'ToeBase'),
  })).filter(foot => foot.ankle?.isBone && foot.toe?.isBone);
  if (!feet.length) return { update() {}, dispose() {} };
  const geometry = new THREE.PlaneGeometry(height * 0.135, height * 0.25);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(0,0,0,0.8)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const map = new THREE.CanvasTexture(canvas);
  for (const foot of feet) {
    foot.shadow = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      map, transparent: true, depthWrite: false,
    }));
    root.add(foot.shadow);
  }
  const ankle = new THREE.Vector3(), toe = new THREE.Vector3();
  return {
    update() {
      for (const foot of feet) {
        root.worldToLocal(foot.ankle.getWorldPosition(ankle));
        root.worldToLocal(foot.toe.getWorldPosition(toe));
        const mesh = foot.shadow;
        mesh.position.lerpVectors(ankle, toe, 0.55);
        mesh.position.y = 0.002;
        mesh.rotation.set(-Math.PI / 2, Math.atan2(toe.x - ankle.x, toe.z - ankle.z), 0, 'YXZ');
        mesh.material.opacity = THREE.MathUtils.clamp(0.68 - toe.y * 4 / height, 0, 0.55);
      }
    },
    dispose() {
      map.dispose();
      geometry.dispose();
      for (const foot of feet) foot.shadow.material.dispose();
    },
  };
}

/**
 * Creates a glowing holographic AR dance stage ring beneath the dancer's feet
 * with animated neon rings and soft bokeh floating sparkles.
 */
export function createStageFX({ radius = 0.62 } = {}) {
  const group = new THREE.Group();
  group.name = 'ARStageFX';

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 124);
  grad.addColorStop(0, 'rgba(255, 79, 216, 0.30)');
  grad.addColorStop(0.55, 'rgba(56, 232, 255, 0.14)');
  grad.addColorStop(0.85, 'rgba(168, 85, 247, 0.06)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  const auraTex = new THREE.CanvasTexture(canvas);
  const auraMesh = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 1.25, 48),
    new THREE.MeshBasicMaterial({
      map: auraTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  auraMesh.rotation.x = -Math.PI / 2;
  auraMesh.position.y = 0.004;
  group.add(auraMesh);

  const outerRingMat = new THREE.MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const outerRing = new THREE.Mesh(new THREE.RingGeometry(radius * 0.94, radius, 64), outerRingMat);
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.position.y = 0.007;
  group.add(outerRing);

  const innerRingMat = new THREE.MeshBasicMaterial({
    color: 0xff4fd8,
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const innerRing = new THREE.Mesh(new THREE.RingGeometry(radius * 0.68, radius * 0.72, 48), innerRingMat);
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.y = 0.008;
  group.add(innerRing);

  // Soft circular bokeh texture so WebGL Points render as luminous orbs
  const spCanvas = document.createElement('canvas');
  spCanvas.width = 64;
  spCanvas.height = 64;
  const spCtx = spCanvas.getContext('2d');
  const spGrad = spCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
  spGrad.addColorStop(0, 'rgba(255, 250, 220, 1)');
  spGrad.addColorStop(0.35, 'rgba(255, 209, 102, 0.82)');
  spGrad.addColorStop(0.7, 'rgba(255, 79, 216, 0.3)');
  spGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  spCtx.fillStyle = spGrad;
  spCtx.fillRect(0, 0, 64, 64);
  const sparkleTex = new THREE.CanvasTexture(spCanvas);

  const particleCount = 28;
  const positions = new Float32Array(particleCount * 3);
  const speeds = new Float32Array(particleCount);
  const angles = new Float32Array(particleCount);
  const radii = new Float32Array(particleCount);

  for (let i = 0; i < particleCount; i++) {
    angles[i] = Math.random() * Math.PI * 2;
    radii[i] = radius * (0.48 + Math.random() * 0.75);
    speeds[i] = 0.22 + Math.random() * 0.42;
    positions[i * 3] = Math.cos(angles[i]) * radii[i];
    positions[i * 3 + 1] = Math.random() * radius * 2.5;
    positions[i * 3 + 2] = Math.sin(angles[i]) * radii[i];
  }

  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const pMat = new THREE.PointsMaterial({
    color: 0xffffff,
    map: sparkleTex,
    size: radius * 0.14,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const sparkles = new THREE.Points(pGeo, pMat);
  group.add(sparkles);

  let elapsed = 0;

  return {
    group,
    update(dt, beatPulse = 0) {
      if (!group.visible) return;
      elapsed += dt;

      const pulseScale = 1 + beatPulse * 0.09 + Math.sin(elapsed * 3.0) * 0.025;
      outerRing.scale.set(pulseScale, pulseScale, 1);
      innerRing.scale.set(1 + beatPulse * 0.05, 1 + beatPulse * 0.05, 1);
      outerRingMat.opacity = 0.55 + beatPulse * 0.35;
      innerRingMat.opacity = 0.48 + beatPulse * 0.32;

      const posAttr = pGeo.getAttribute('position');
      const maxH = radius * 2.6;
      for (let i = 0; i < particleCount; i++) {
        angles[i] += dt * (0.42 + speeds[i] * 0.45);
        let y = posAttr.getY(i) + dt * speeds[i] * radius * 0.85;
        if (y > maxH) y = 0.05;
        posAttr.setXYZ(i, Math.cos(angles[i]) * radii[i], y, Math.sin(angles[i]) * radii[i]);
      }
      posAttr.needsUpdate = true;
    },
    dispose() {
      auraTex.dispose();
      auraMesh.geometry.dispose();
      auraMesh.material.dispose();
      outerRing.geometry.dispose();
      outerRingMat.dispose();
      innerRing.geometry.dispose();
      innerRingMat.dispose();
      pGeo.dispose();
      pMat.dispose();
      sparkleTex.dispose();
    },
  };
}
