import * as THREE from 'three';

const ZEE = new THREE.Vector3(0, 0, 1);
const EULER_TMP = new THREE.Euler();
const Q0_TMP = new THREE.Quaternion();
const Q1_BACK_CAM = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -90 deg around X
const FORWARD_LOCAL = new THREE.Vector3(0, 0, -1);

// Approximate projection for the camera overlay. Device intrinsics can vary.
export function computeRealCameraFov(width, height) {
  // Standard smartphone rear main wide lens (~24-26mm eq.): ~63 deg long-edge FOV
  const longEdgeFovDeg = 63;
  const aspect = Math.max(0.35, width / Math.max(1, height));
  if (aspect <= 1) {
    // Portrait: vertical is the long edge
    return longEdgeFovDeg;
  }
  // Landscape: horizontal is the long edge -> derive vertical FOV
  const halfH = Math.tan(THREE.MathUtils.degToRad(longEdgeFovDeg) / 2);
  return THREE.MathUtils.radToDeg(2 * Math.atan(halfH / aspect));
}

// Orientation-only fallback. This cannot measure translation or real floor height.
export class WorldCameraTracker {
  constructor() {
    this.active = false;
    this.sensorMode = 'none'; // 'imu' | 'visual' | 'none'

    // Hardware IMU state
    this.imuReceived = false;
    this.imuQuatRaw = new THREE.Quaternion();
    this.imuQuatFiltered = new THREE.Quaternion();
    this.imuInitialized = false;
    this.screenOrientationRad = 0;

    // Visual optical-flow camera orientation fallback (unbounded, NEVER decays to center!)
    this.visualYaw = 0;
    this.visualPitch = -0.22; // Slight natural downward look toward floor
    this.visualQuat = new THREE.Quaternion();
    this.visualEuler = new THREE.Euler(this.visualPitch, this.visualYaw, 0, 'YXZ');

    // Optional relative-heading mode: world-frame delta from the sync orientation,
    // so late IMU permission / compass heading never snaps the camera to magnetic north.
    this.relativeHeading = false;
    this.relativeSynced = false;
    this.imuRefQuatInv = new THREE.Quaternion();
    this.imuBaseQuat = new THREE.Quaternion();
    this._relDeltaQuat = new THREE.Quaternion();
    this._relTargetQuat = new THREE.Quaternion();

    // Public unified world camera quaternion
    this.cameraQuat = new THREE.Quaternion().setFromEuler(this.visualEuler);

    this._onOrientation = this._handleOrientation.bind(this);
    this._onScreenChange = this._updateScreenOrientation.bind(this);
  }

  static needsExplicitPermission() {
    return (
      typeof window !== 'undefined' &&
      typeof window.DeviceOrientationEvent !== 'undefined' &&
      typeof window.DeviceOrientationEvent.requestPermission === 'function'
    );
  }

  /**
   * Must be called inside a user gesture on iOS 13+ Safari.
   * Returns true if hardware orientation permission is granted (or not needed).
   */
  async requestImuPermission() {
    if (typeof window === 'undefined' || typeof window.DeviceOrientationEvent === 'undefined') {
      return false;
    }
    try {
      if (typeof window.DeviceOrientationEvent.requestPermission === 'function') {
        const res = await window.DeviceOrientationEvent.requestPermission();
        return res === 'granted';
      }
      return true;
    } catch {
      return false;
    }
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.sensorMode = 'none';
    this.resetVisualOrientation();
    this.cameraQuat.setFromEuler(this.visualEuler.set(this.visualPitch, this.visualYaw, 0, 'YXZ'));
    this.imuReceived = false;
    this.imuInitialized = false;
    this.relativeSynced = false;
    this._updateScreenOrientation();

    window.addEventListener('deviceorientation', this._onOrientation, true);
    window.addEventListener('orientationchange', this._onScreenChange, false);
    screen.orientation?.addEventListener?.('change', this._onScreenChange);
  }

  enableRelativeHeading(enabled = true) {
    this.relativeHeading = Boolean(enabled);
    this.relativeSynced = false;
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.sensorMode = 'none';
    this.imuReceived = false;
    this.relativeSynced = false;
    window.removeEventListener('deviceorientation', this._onOrientation, true);
    window.removeEventListener('orientationchange', this._onScreenChange, false);
    screen.orientation?.removeEventListener?.('change', this._onScreenChange);
  }

  _updateScreenOrientation() {
    const angle =
      typeof screen?.orientation?.angle === 'number'
        ? screen.orientation.angle
        : typeof window.orientation === 'number'
        ? window.orientation
        : 0;
    this.screenOrientationRad = THREE.MathUtils.degToRad(angle);
  }

  _handleOrientation(e) {
    if (![e.alpha, e.beta, e.gamma].every(Number.isFinite)) return;

    // Exact W3C DeviceOrientation -> Three.js Y-up Back-Camera World Quaternion
    const alpha = THREE.MathUtils.degToRad(e.alpha); // Z yaw
    const beta = THREE.MathUtils.degToRad(e.beta); // X' pitch
    const gamma = THREE.MathUtils.degToRad(e.gamma); // Y'' roll

    EULER_TMP.set(beta, alpha, -gamma, 'YXZ');
    this.imuQuatRaw.setFromEuler(EULER_TMP);
    this.imuQuatRaw.multiply(Q1_BACK_CAM);
    this.imuQuatRaw.multiply(Q0_TMP.setFromAxisAngle(ZEE, -this.screenOrientationRad));

    if (!this.imuInitialized) {
      this.imuQuatFiltered.copy(this.imuQuatRaw);
      this.imuInitialized = true;
    }
    this.imuReceived = true;
    this.lastOrientation = performance.now();
    this.sensorMode = 'imu';
  }

  /**
   * Feeds sparse optical-flow frame deltas (normalized screen coords) when hardware IMU
   * is unavailable, approximating angular movement from image displacement.
   */
  feedVisualFlow(dxNorm, dyNorm, fovDeg, aspect) {
    if (this.imuReceived) return;
    if (!dxNorm && !dyNorm) return;

    this.sensorMode = 'visual';
    const vFovRad = THREE.MathUtils.degToRad(fovDeg);
    const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * aspect);

    // If real background pixels move RIGHT (+dxNorm), physical camera rotated LEFT (+yaw around +Y)
    // If real background pixels move DOWN (+dyNorm), physical camera pitched UP (+pitch around +X)
    this.visualYaw += dxNorm * hFovRad * 0.96;
    this.visualPitch = THREE.MathUtils.clamp(
      this.visualPitch + dyNorm * vFovRad * 0.96,
      -Math.PI * 0.44,
      Math.PI * 0.44
    );
  }

  /**
   * Resets visual fallback camera angles cleanly (only used when no IMU exists).
   */
  resetVisualOrientation() {
    this.visualYaw = 0;
    this.visualPitch = -0.22;
  }

  /**
   * Updates `camera.quaternion` in unified 3D world space.
   */
  applyToCamera(camera, dt) {
    if (this.imuReceived && performance.now() - this.lastOrientation > 1500) {
      this.visualEuler.setFromQuaternion(this.cameraQuat, 'YXZ');
      this.visualPitch = this.visualEuler.x;
      this.visualYaw = this.visualEuler.y;
      this.imuReceived = this.imuInitialized = false;
      this.relativeSynced = false;
      this.sensorMode = 'none';
    }
    if (this.imuReceived && this.imuInitialized) {
      const alpha = 1 - Math.exp(-dt * 28);
      if (this.relativeHeading) {
        if (!this.relativeSynced) {
          this.imuRefQuatInv.copy(this.imuQuatRaw).invert();
          this.imuBaseQuat.copy(this.cameraQuat);
          this.relativeSynced = true;
        }
        // World-space delta qRaw(t) * qRaw(t0)^-1 applied to the sync camera orientation
        this._relDeltaQuat.copy(this.imuQuatRaw).multiply(this.imuRefQuatInv);
        this._relTargetQuat.copy(this._relDeltaQuat).multiply(this.imuBaseQuat);
        this.cameraQuat.slerp(this._relTargetQuat, Math.min(1, alpha));
      } else {
        // Crisp SLERP removes micro hand tremor without introducing noticeable lag
        this.imuQuatFiltered.slerp(this.imuQuatRaw, Math.min(1, alpha));
        this.cameraQuat.copy(this.imuQuatFiltered);
      }
    } else {
      this.visualEuler.set(this.visualPitch, this.visualYaw, 0, 'YXZ');
      this.visualQuat.setFromEuler(this.visualEuler);
      const alpha = 1 - Math.exp(-dt * 18);
      this.cameraQuat.slerp(this.visualQuat, Math.min(1, alpha));
    }

    camera.quaternion.copy(this.cameraQuat);
  }

  /**
   * Casts a genuine 3D ray from `camera` through normalized device coords (ndcX, ndcY)
   * onto the horizontal physical floor plane `y = floorY`.
   * Always returns a sensible world-space point on `y = floorY` in front of the camera.
   */
  raycastFloorPlane(camera, ndcX = 0, ndcY = -0.18, floorY = 0) {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);

    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -floorY);
    const hit = new THREE.Vector3();
    const intersected = raycaster.ray.intersectPlane(floorPlane, hit);

    if (intersected) {
      const dist = Math.hypot(hit.x - camera.position.x, hit.z - camera.position.z);
      if (dist >= 1.1 && dist <= 5.5) {
        return { point: hit, hitFloor: true, distance: dist };
      }
      // Clamp extreme far/near intersection cleanly along horizontal ray direction
      const clampedDist = THREE.MathUtils.clamp(dist, 1.35, 3.8);
      const dirH = new THREE.Vector3(hit.x - camera.position.x, 0, hit.z - camera.position.z);
      if (dirH.lengthSq() > 1e-6) {
        dirH.normalize().multiplyScalar(clampedDist);
        return {
          point: new THREE.Vector3(camera.position.x + dirH.x, floorY, camera.position.z + dirH.z),
          hitFloor: true,
          distance: clampedDist,
        };
      }
    }

    // Camera is looking horizontal or upward: place 2.5m ahead along camera's horizontal yaw direction!
    const forward = FORWARD_LOCAL.clone().applyQuaternion(camera.quaternion);
    forward.y = 0;
    if (forward.lengthSq() < 1e-5) {
      forward.set(0, 0, -1);
    }
    forward.normalize();
    const defaultDist = 2.55;
    return {
      point: new THREE.Vector3(
        camera.position.x + forward.x * defaultDist,
        floorY,
        camera.position.z + forward.z * defaultDist
      ),
      hitFloor: false,
      distance: defaultDist,
    };
  }

  /**
   * Computes whether a world-space anchored subject is visible on screen or off-screen,
   * returning exact directional cues (left / right / up / down) when user looks away.
   */
  getOffscreenGuide(worldPoint, camera) {
    // Transform world point into camera local space
    const local = worldPoint.clone().applyMatrix4(camera.matrixWorldInverse);
    const distance = local.length();
    const inFront = local.z < -0.15;

    const proj = worldPoint.clone().project(camera);
    const onScreen = inFront && Math.abs(proj.x) <= 1.08 && Math.abs(proj.y) <= 1.08;
    if (onScreen) {
      return { visible: true, direction: 'center', label: '', distance };
    }

    // Determine primary direction in camera-local coordinates (+X right, +Y up, -Z forward)
    let direction = 'right';
    let label = '舞者在右侧 ▶';

    if (Math.abs(local.x) >= Math.abs(local.y) * 0.85 || !inFront) {
      if (local.x < 0) {
        direction = 'left';
        label = `◀ 舞者在左侧`;
      } else {
        direction = 'right';
        label = `舞者在右侧 ▶`;
      }
    } else if (local.y > 0) {
      direction = 'up';
      label = `▲ 舞者在上方`;
    } else {
      direction = 'down';
      label = `▼ 舞者在下方`;
    }

    return { visible: false, direction, label, distance };
  }
}
