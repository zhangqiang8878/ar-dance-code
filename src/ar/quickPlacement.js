import * as THREE from 'three';

export const SCAN_TIMEOUT_MS = 2000;

const FLOOR_PLANE_NORMAL = new THREE.Vector3(0, 1, 0);
const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1);

export function scanProgressAt(elapsedMs, timeoutMs = SCAN_TIMEOUT_MS) {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  return Math.min(1, elapsedMs / timeoutMs);
}

export function shouldTimeoutPlace(elapsedMs, timeoutMs = SCAN_TIMEOUT_MS) {
  return Number.isFinite(elapsedMs) && elapsedMs >= timeoutMs;
}

export function computeCameraAnchorScale(distance, { factor = 0.4, min = 0.42, max = 1.05 } = {}) {
  return THREE.MathUtils.clamp(distance * factor, min, max);
}

export function computeFacingYaw(anchorPoint, cameraPosition) {
  return Math.atan2(
    cameraPosition.x - anchorPoint.x,
    cameraPosition.z - anchorPoint.z
  );
}

export function computeFloorHitFromCamera(
  camera,
  { ndcX = 0, ndcY = -0.16, floorY = 0, minDistance = 1.35, maxDistance = 3.8, fallbackDistance = 2.4 } = {}
) {
  camera.updateMatrixWorld();
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);

  const plane = new THREE.Plane(FLOOR_PLANE_NORMAL, -floorY);
  const hit = new THREE.Vector3();
  const intersected = raycaster.ray.intersectPlane(plane, hit);

  if (intersected) {
    const dist = Math.hypot(hit.x - camera.position.x, hit.z - camera.position.z);
    const dirH = new THREE.Vector3(hit.x - camera.position.x, 0, hit.z - camera.position.z);
    if (dirH.lengthSq() > 1e-6) {
      const clampedDist = THREE.MathUtils.clamp(dist, minDistance, maxDistance);
      dirH.normalize().multiplyScalar(clampedDist);
      return {
        point: new THREE.Vector3(camera.position.x + dirH.x, floorY, camera.position.z + dirH.z),
        hitFloor: true,
        distance: clampedDist,
      };
    }
  }

  const forward = LOCAL_FORWARD.clone().applyQuaternion(camera.quaternion);
  forward.y = 0;
  if (forward.lengthSq() < 1e-5) {
    forward.set(0, 0, -1);
  }
  forward.normalize();

  return {
    point: new THREE.Vector3(
      camera.position.x + forward.x * fallbackDistance,
      floorY,
      camera.position.z + forward.z * fallbackDistance
    ),
    hitFloor: false,
    distance: fallbackDistance,
  };
}

export function computeXrViewerFallbackAnchor(
  viewerMatrix,
  { forwardDistance = 2.2, eyeToFloor = 1.42 } = {}
) {
  const m = viewerMatrix.elements ? viewerMatrix.elements : viewerMatrix;
  const pos = new THREE.Vector3(m[12], m[13], m[14]);
  const forward = new THREE.Vector3(-m[8], 0, -m[10]);
  if (forward.lengthSq() < 1e-6) {
    const q = new THREE.Quaternion().fromRotationMatrix(viewerMatrix.isMatrix4 ? viewerMatrix : new THREE.Matrix4().fromArray(m));
    forward.set(0, 0, -1).applyQuaternion(q);
    forward.y = 0;
  }
  if (forward.lengthSq() < 1e-6) {
    forward.set(0, 0, -1);
  }
  forward.normalize();

  const floorY = pos.y - eyeToFloor;
  return {
    point: new THREE.Vector3(pos.x + forward.x * forwardDistance, floorY, pos.z + forward.z * forwardDistance),
    distance: forwardDistance,
    floorY,
  };
}
