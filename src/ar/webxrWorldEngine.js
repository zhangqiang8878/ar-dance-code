import { HorizontalHitWindow } from './placement.js';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MOBILE_MODEL, loadDancerModel, createStageFX } from './dancerLoader.js';

/**
 * Checks whether the current mobile browser supports true 6DoF hardware WebXR AR
 * (e.g. Android Chrome with Google Play Services for AR / ARCore, Meta Quest, Android XR).
 */
export async function checkWebXrArSupport() {
  if (typeof navigator === 'undefined' || !navigator.xr || !navigator.xr.isSessionSupported) {
    return false;
  }
  try {
    return await navigator.xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

/**
 * True 6DoF Hardware World-Space WebXR AR Engine (`immersive-ar` + `hit-test` + `dom-overlay`).
 * Unifies the physical phone 6DoF pose (position + rotation in real meters) with the Three.js
 * camera so users can literally walk 360 degrees around the stationary 3D dancing beauty!
 */
export class WebXrWorldEngine {
  constructor({ overlayRoot, audio, onSessionStart, onSessionEnd, onStatus }) {
    this.overlayRoot = overlayRoot;
    this.audio = audio;
    this.onSessionStart = onSessionStart || (() => {});
    this.onSessionEnd = onSessionEnd || (() => {});
    this.onStatus = onStatus || (() => {});

    this.session = null;
    this.hitTestSource = null;
    this.referenceSpace = null;

    this.placed = false;
    this.hits = new HorizontalHitWindow();
    this.scaleMode = 'tabletop'; // 'tabletop' (0.65m) | 'lifesize' (1.65m)
    this.paused = false;
    this.speed = 1.0;

    this.dancer = null;
    this.currentModelUrl = MOBILE_MODEL;
    this.activeDanceIdx = 0;
    this.clock = new THREE.Clock();

    this.placementId = 0;
    this.starting = false;
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.01, 30);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.xr.enabled = true;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.scene.add(new THREE.HemisphereLight(0xfff6fa, 0x2e254c, 1.2));
    const key = new THREE.DirectionalLight(0xfff6ec, 1.9);
    key.position.set(1.8, 3.8, 2.2);
    this.key = key;
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x38e8ff, 0.65);
    rim.position.set(-2.0, 1.8, -2.0);
    this.scene.add(rim);

    // 3D ARCore Hit-Test Floor Reticle
    this.reticle = new THREE.Group();
    this.reticle.matrixAutoUpdate = false;
    this.reticle.visible = false;

    const ringOuter = new THREE.Mesh(
      new THREE.RingGeometry(0.11, 0.145, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x38e8ff, side: THREE.DoubleSide })
    );
    const ringInner = new THREE.Mesh(
      new THREE.RingGeometry(0.03, 0.048, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xff4fd8, side: THREE.DoubleSide })
    );
    this.reticle.add(ringOuter, ringInner);
    this.scene.add(this.reticle);

    // World-Anchored Dancer Root (stationary in 6DoF physical world meters!)
    this.worldAnchor = new THREE.Group();
    this.worldAnchor.visible = false;
    this.scene.add(this.worldAnchor);

    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(4, 4),
      new THREE.ShadowMaterial({ opacity: 0.42 })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.receiveShadow = true;
    this.worldAnchor.add(shadowPlane);

    this.stageFX = createStageFX({ radius: 0.56 });
    this.stageFX.group.visible = false;
    this.worldAnchor.add(this.stageFX.group);
  }

  async _ensureDancerLoaded() {
    if (this.dancer) return;
    this.dancer = await loadDancerModel(this.currentModelUrl, { targetHeight: 1.65 });
    this.worldAnchor.add(this.dancer.root);
    if (this.activeDanceIdx > 0) {
      this.dancer.switchDance(this.activeDanceIdx, 0.05);
    }
    this._applyScaleMode();
  }

  _applyScaleMode() {
    const scale = this.scaleMode === 'lifesize' ? 1.0 : 0.42;
    this.worldAnchor.scale.setScalar(scale);
  }

  toggleScaleMode() {
    this.scaleMode = this.scaleMode === 'lifesize' ? 'tabletop' : 'lifesize';
    this._applyScaleMode();
    return this.scaleMode;
  }

  switchDance(index) {
    this.activeDanceIdx = index;
    if (this.dancer) {
      this.dancer.switchDance(index);
    }
  }

  setModelUrl(url) {
    this.currentModelUrl = url;
    if (this.dancer) {
      this.worldAnchor.remove(this.dancer.root);
      this.dancer.dispose();
      this.dancer = null;
    }
  }

  rescanPlane() {
    this.placed = false;
    this.hits.reset();
    this.reticle.visible = false;
    this.anchor?.delete();
    this.anchor = null;
    this.placementId++;
    this.worldAnchor.visible = false;
    this.scanStart = performance.now();
    this.onStatus('对准水平桌面或地面，保持平稳后自动放置');
  }

  async start() {
    if (this.session || this.starting) return true;
    this.starting = true;
    let session;
    try {
      // Request synchronously in the click handler, before model loading consumes user activation.
      session = await navigator.xr.requestSession('immersive-ar', {
        requiredFeatures: ['hit-test'],
        optionalFeatures: ['dom-overlay', 'anchors'],
        domOverlay: { root: this.overlayRoot },
      });
      this.session = session;
      session.addEventListener('end', () => {
        if (this.session !== session) return;
        this.anchor?.delete();
        this.anchor = null;
        this.placementId++;
        this.hitTestSource?.cancel();
        this.hitTestSource = null;
        this.session = null;
        this.renderer?.setAnimationLoop(null);
        if (this.running) this.onSessionEnd();
        this.running = false;
      }, { once: true });
      if (!this.renderer) this._initScene();
      this.renderer.xr.setReferenceSpaceType('local');
      await this.renderer.xr.setSession(session);
      this.referenceSpace = this.renderer.xr.getReferenceSpace();
      const viewer = await session.requestReferenceSpace('viewer');
      this.hitTestSource = await session.requestHitTestSource({ space: viewer });
      if (!this.hitTestSource) throw new Error('Missing XR hit-test source');
      await this._ensureDancerLoaded();
      if (this.session !== session) return false;
      this.referenceSpace.addEventListener('reset', () => {
        if (this.session === session && !this.anchor) this.rescanPlane();
      });
      this.running = true;
      this.onSessionStart();
      this.rescanPlane();
      this.clock.getDelta();
      this.renderer.setAnimationLoop((timestamp, frame) => this._renderFrame(frame, timestamp));
      return true;
    } catch (err) {
      console.warn('WebXR session unavailable', err);
      if (session && this.session === session) await session.end().catch(() => {});
      this.onStatus('空间 AR 未启动，可改用相机模拟或卡片追踪');
      return false;
    } finally {
      this.starting = false;
    }
  }

  async stop() {
    if (this.session) {
      try {
        await this.session.end();
      } catch {}
    }
  }

  _placeAtReticle(hit) {
    if (hit.createAnchor && this.session.enabledFeatures?.includes('anchors')) {
      const id = this.placementId;
      hit.createAnchor().then(anchor => {
        if (id !== this.placementId || !this.session) anchor.delete();
        else this.anchor = anchor;
      }).catch(() => { /* Local pose remains usable without optional anchors. */ });
    }
    const pos = new THREE.Vector3().setFromMatrixPosition(this.reticle.matrix);

    this.worldAnchor.position.copy(pos);
    this.key.target = this.worldAnchor;
    this.key.position.copy(pos).add(new THREE.Vector3(1.8, 3.8, 2.2));

    // Orient dancer upright on world Y, facing the physical user's current position!
    const xrCam = this.renderer.xr.getCamera();
    const camPos = new THREE.Vector3().setFromMatrixPosition(xrCam.matrixWorld);
    const yaw = Math.atan2(camPos.x - pos.x, camPos.z - pos.z);
    this.worldAnchor.rotation.set(0, yaw, 0);

    this._applyScaleMode();
    this.worldAnchor.visible = true;
    this.placed = true;
    this.reticle.visible = false;

    try {
      navigator.vibrate?.(40);
    } catch {}
    this.onStatus('舞者已放置，可移动手机查看');
  }

  _renderFrame(frame, now = performance.now()) {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (frame && this.session) {
      const ref = this.referenceSpace;
      const viewer = frame.getViewerPose(ref);
      const tracked = viewer && !viewer.emulatedPosition;
      if (this.placed) {
        const pose = tracked && this.anchor ? frame.getPose(this.anchor.anchorSpace, ref) : null;
        const visible = !!tracked && (!this.anchor || !!pose);
        if (visible !== this.worldAnchor.visible) {
          this.onStatus(visible ? '追踪已恢复' : '追踪中断，请返回原位置或重扫');
        }
        this.worldAnchor.visible = visible;
        if (pose) this.worldAnchor.position.setFromMatrixPosition(
          this.reticle.matrix.fromArray(pose.transform.matrix));
      } else {
        const hit = tracked && this.hitTestSource && frame.getHitTestResults(this.hitTestSource)[0];
        const matrix = hit ? hit.getPose(ref)?.transform.matrix : null;
        this.reticle.visible = this.hits.sample(matrix, now);
        if (this.reticle.visible) {
          this.reticle.matrix.fromArray(matrix);
          this.reticle.matrixWorldNeedsUpdate = true;
          if (this.hits.ready) this._placeAtReticle(hit);
        }
        if (!this.placed && performance.now() - this.scanStart > 6000) {
          this.onStatus('尚未找到稳定的水平面，请换到明亮、有纹理的区域');
          this.scanStart = performance.now();
        }
      }
    }

    if (this.dancer?.mixer && !this.paused && this.worldAnchor.visible) {
      this.dancer.update(dt * this.speed);
    }
    if (this.stageFX?.group.visible && this.worldAnchor.visible) {
      const pulse = this.audio ? this.audio.getBeatPulse() : 0;
      this.stageFX.update(dt, pulse);
    }

    this.renderer.render(this.scene, this.camera);
  }
}
