import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { loadDancerModel, createStageFX } from './dancerLoader.js';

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
    this.hitTestSourceRequested = false;
    this.referenceSpace = null;

    this.placed = false;
    this.stableHitFrames = 0;
    this.lastHitPos = new THREE.Vector3();
    this.autoPlaceEnabled = true;
    this.scaleMode = 'tabletop'; // 'tabletop' (0.65m) | 'lifesize' (1.65m)
    this.paused = false;
    this.speed = 1.0;

    this.dancer = null;
    this.currentModelUrl = './models/dancer.glb';
    this.activeDanceIdx = 0;
    this.clock = new THREE.Clock();

    this._initScene();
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
    this.stableHitFrames = 0;
    this.autoPlaceEnabled = true;
    this.worldAnchor.visible = false;
    this.onStatus('正在使用 ARCore 6DoF 扫描真实平面，请缓慢移动手机对准桌面或地面...');
  }

  async start() {
    if (this.session) return true;
    const supported = await checkWebXrArSupport();
    if (!supported) {
      this.onStatus('当前浏览器不支持原生 WebXR 6DoF，已使用通用空间传感器 AR');
      return false;
    }

    this.onStatus('正在准备 6DoF 空间定位模型...');
    await this._ensureDancerLoaded();

    const sessionInit = {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay'],
    };
    if (this.overlayRoot) {
      sessionInit.domOverlay = { root: this.overlayRoot };
    }

    try {
      const session = await navigator.xr.requestSession('immersive-ar', sessionInit);
      this.session = session;
      this.placed = false;
      this.stableHitFrames = 0;
      this.autoPlaceEnabled = true;
      this.hitTestSource = null;
      this.hitTestSourceRequested = false;
      this.worldAnchor.visible = false;
      this.reticle.visible = false;

      // Tap screen in WebXR relocates the stationary dancer to the current ARCore hit surface
      session.addEventListener('select', () => {
        if (this.reticle.visible) {
          this._placeAtReticle();
        }
      });

      session.addEventListener('end', () => {
        this.hitTestSource = null;
        this.hitTestSourceRequested = false;
        this.session = null;
        this.renderer.setAnimationLoop(null);
        this.onSessionEnd();
      });

      this.renderer.xr.setReferenceSpaceType('local');
      await this.renderer.xr.setSession(session);
      this.referenceSpace = this.renderer.xr.getReferenceSpace();

      this.clock.getDelta();
      this.onSessionStart();
      this.onStatus('ARCore 6DoF 已开启！请缓慢移动手机扫描桌面或地面...');

      this.renderer.setAnimationLoop((timestamp, frame) => {
        this._renderFrame(frame);
      });

      return true;
    } catch (err) {
      console.error('[WebXrWorldEngine] Failed to start immersive-ar:', err);
      this.onStatus('WebXR 6DoF 启动取消或受限，已自动回退到通用空间 AR');
      return false;
    }
  }

  async stop() {
    if (this.session) {
      try {
        await this.session.end();
      } catch {}
    }
  }

  _placeAtReticle() {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    this.reticle.matrix.decompose(pos, quat, scl);

    this.worldAnchor.position.copy(pos);

    // Orient dancer upright on world Y, facing the physical user's current position!
    const xrCam = this.renderer.xr.getCamera();
    const camPos = new THREE.Vector3().setFromMatrixPosition(xrCam.matrixWorld);
    const yaw = Math.atan2(camPos.x - pos.x, camPos.z - pos.z);
    this.worldAnchor.rotation.set(0, yaw, 0);

    this._applyScaleMode();
    this.worldAnchor.visible = true;
    this.placed = true;
    this.autoPlaceEnabled = false;
    this.reticle.visible = false;

    try {
      navigator.vibrate?.(40);
    } catch {}
    this.onStatus('✓ 已在真实 6DoF 空间锚定！现在可以自由走动 360° 环绕观看');
  }

  _renderFrame(frame) {
    const dt = Math.min(this.clock.getDelta(), 0.05);

    if (frame && this.session) {
      if (!this.hitTestSourceRequested) {
        this.hitTestSourceRequested = true;
        this.session
          .requestReferenceSpace('viewer')
          .then((viewerSpace) => this.session.requestHitTestSource({ space: viewerSpace }))
          .then((source) => {
            this.hitTestSource = source;
          })
          .catch(() => {});
      }

      if (this.hitTestSource && !this.placed) {
        const refSpace = this.renderer.xr.getReferenceSpace();
        const hits = frame.getHitTestResults(this.hitTestSource);
        if (hits.length > 0 && refSpace) {
          const pose = hits[0].getPose(refSpace);
          if (pose) {
            this.reticle.visible = true;
            this.reticle.matrix.fromArray(pose.transform.matrix);

            // Auto-place once ARCore detects a steady physical horizontal surface (~24 frames)
            if (this.autoPlaceEnabled) {
              const p = pose.transform.position;
              const distDelta = Math.hypot(
                p.x - this.lastHitPos.x,
                p.y - this.lastHitPos.y,
                p.z - this.lastHitPos.z
              );
              this.lastHitPos.set(p.x, p.y, p.z);
              if (distDelta < 0.08) {
                this.stableHitFrames++;
              } else {
                this.stableHitFrames = Math.max(0, this.stableHitFrames - 2);
              }
              if (this.stableHitFrames >= 22) {
                this._placeAtReticle();
              }
            }
          }
        } else {
          this.reticle.visible = false;
        }
      }
    }

    if (this.dancer?.mixer && !this.paused && this.worldAnchor.visible) {
      this.dancer.mixer.update(dt * this.speed);
    }
    if (this.stageFX && this.worldAnchor.visible) {
      const pulse = this.audio ? this.audio.getBeatPulse() : 0;
      this.stageFX.update(dt, pulse);
    }

    this.renderer.render(this.scene, this.camera);
  }
}
