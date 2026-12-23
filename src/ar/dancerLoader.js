import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const loader = new GLTFLoader();

/**
 * Pick the best dance / motion animation clip from a GLTF asset.
 * Avoids static T-Pose clips whenever a dance or motion clip exists.
 */
export function selectDanceClip(animations = []) {
  if (!animations.length) return null;

  const preferred = animations.find((clip) =>
    /samba|dance|hip|ballet|groove|salsa|rumba|tango|jazz|wave|cheer/i.test(clip.name)
  );
  if (preferred) return preferred;

  const nonTPose = animations.find((clip) => !/t[\s_-]?pose|bind|rest|static/i.test(clip.name));
  if (nonTPose) return nonTPose;

  return animations[0];
}

/**
 * Loads a GLB/GLTF character model, normalizes height and bottom grounding to y=0,
 * sets up PBR shadows/materials, and starts the best dancing animation.
 */
export async function loadDancerModel(url, { targetHeight = 1.65, onProgress } = {}) {
  const gltf = await new Promise((resolve, reject) => {
    loader.load(
      url,
      resolve,
      (xhr) => {
        if (onProgress && xhr.lengthComputable) {
          onProgress(Math.min(100, Math.round((xhr.loaded / xhr.total) * 100)));
        }
      },
      reject
    );
  });

  const model = gltf.scene;
  const animations = gltf.animations || [];

  // Enhance materials and disable frustum culling on skinned meshes so limbs never pop out
  model.traverse((node) => {
    if (node.isMesh || node.isSkinnedMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
      node.frustumCulled = false;

      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial) {
          // Mixamo GLBs exported from Blender sometimes carry high default metalness (0.5),
          // making skin and clothing look dark without strong IBL. Keep it warm & natural.
          if (typeof mat.metalness === 'number' && mat.metalness > 0.25) {
            mat.metalness = 0.14;
          }
          if (typeof mat.roughness === 'number' && mat.roughness < 0.35) {
            mat.roughness = 0.48;
          }
          mat.envMapIntensity = 1.05;
          mat.needsUpdate = true;
        }
      }
    }
  });

  // Set up animation mixer and apply frame 0 before measuring bounds
  const mixer = new THREE.AnimationMixer(model);
  const clip = selectDanceClip(animations);
  let action = null;
  if (clip) {
    action = mixer.clipAction(clip);
    action.reset();
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.play();
    mixer.update(0.05);
  }

  model.updateMatrixWorld(true);

  // Compute bounding box from animated pose to scale & ground feet accurately at y = 0
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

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

  return {
    root,
    model,
    mixer,
    action,
    clip,
    animations,
    dispose() {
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

/**
 * Creates a glowing holographic AR dance stage ring beneath the dancer's feet
 * with animated neon rings and floating light particles.
 */
export function createStageFX({ radius = 0.62 } = {}) {
  const group = new THREE.Group();
  group.name = 'ARStageFX';

  // Soft radial floor aura (canvas texture)
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 124);
  grad.addColorStop(0, 'rgba(255, 79, 216, 0.34)');
  grad.addColorStop(0.55, 'rgba(56, 232, 255, 0.16)');
  grad.addColorStop(0.85, 'rgba(168, 85, 247, 0.08)');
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

  // Outer crisp neon ring
  const outerRingMat = new THREE.MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const outerRing = new THREE.Mesh(new THREE.RingGeometry(radius * 0.94, radius, 64), outerRingMat);
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.position.y = 0.007;
  group.add(outerRing);

  // Inner magenta dashed-feel ring
  const innerRingMat = new THREE.MeshBasicMaterial({
    color: 0xff4fd8,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const innerRing = new THREE.Mesh(new THREE.RingGeometry(radius * 0.68, radius * 0.72, 48), innerRingMat);
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.y = 0.008;
  group.add(innerRing);

  // Floating subtle stage sparkles
  const particleCount = 32;
  const positions = new Float32Array(particleCount * 3);
  const speeds = new Float32Array(particleCount);
  const angles = new Float32Array(particleCount);
  const radii = new Float32Array(particleCount);

  for (let i = 0; i < particleCount; i++) {
    angles[i] = Math.random() * Math.PI * 2;
    radii[i] = radius * (0.45 + Math.random() * 0.75);
    speeds[i] = 0.25 + Math.random() * 0.45;
    positions[i * 3] = Math.cos(angles[i]) * radii[i];
    positions[i * 3 + 1] = Math.random() * radius * 2.4;
    positions[i * 3 + 2] = Math.sin(angles[i]) * radii[i];
  }

  // Soft circular glow texture so WebGL Points render as bokeh orbs instead of squares
  const spCanvas = document.createElement('canvas');
  spCanvas.width = 64;
  spCanvas.height = 64;
  const spCtx = spCanvas.getContext('2d');
  const spGrad = spCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
  spGrad.addColorStop(0, 'rgba(255, 250, 220, 1)');
  spGrad.addColorStop(0.35, 'rgba(255, 209, 102, 0.85)');
  spGrad.addColorStop(0.7, 'rgba(255, 79, 216, 0.35)');
  spGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  spCtx.fillStyle = spGrad;
  spCtx.fillRect(0, 0, 64, 64);
  const sparkleTex = new THREE.CanvasTexture(spCanvas);

  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const pMat = new THREE.PointsMaterial({
    color: 0xffffff,
    map: sparkleTex,
    size: radius * 0.14,
    transparent: true,
    opacity: 0.9,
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
        angles[i] += dt * (0.45 + speeds[i] * 0.5);
        let y = posAttr.getY(i) + dt * speeds[i] * radius * 0.9;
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
