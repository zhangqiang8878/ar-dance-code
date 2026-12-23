import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { loadDancerModel, createStageFX } from './dancerLoader.js';
import { VisualPlaneScanner } from './planeScanner.js';
import { HoloVideoSubject } from './holoVideoSubject.js';

const DEFAULT_HOLO_VIDEO_URL = './videos/holo-dancer.mp4';

export class LiveArEngine {
  constructor({
    container,
    videoEl,
    scannerCanvas,
    audio,
    onCameraStateChange,
    onPlaneScanChange,
    onModelProgress,
    onHoloStatus,
  }) {
    this.container = container;
    this.videoEl = videoEl;
    this.audio = audio;
    this.onCameraStateChange = onCameraStateChange || (() => {});
    this.onPlaneScanChange = onPlaneScanChange || (() => {});
    this.onModelProgress = onModelProgress || (() => {});
    this.onHoloStatus = onHoloStatus || (() => {});

    this.subjectType = 'mesh3d'; // 'mesh3d' | 'holoVideo'

    this.facingMode = 'environment';
    this.stream = null;
    this.cameraActive = false;

    this.isActive = false;
    this.isPaused = false;
    this.speed = 1.0;
    this.fxEnabled = true;

    // Automatic plane scanning & placement state: 'idle' | 'scanning' | 'placed'
    this.placementState = 'idle';
    this.spawnProgress = 1.0;
    this.visualAnchorOffset = new THREE.Vector2(0, 0);

    // Smooth transform targets for dancer placement in real-world view
    this.dancerPos = new THREE.Vector3(0, -0.78, 0);
    this.targetPos = new THREE.Vector3(0, -0.78, 0);
    this.currentScale = 1.0;
    this.targetScale = 1.0;
    this.currentRotY = 0;
    this.targetRotY = 0;

    // Gyroscope parallax state (auto-enabled subtly on compatible devices or toggled)
    this.gyroEnabled = false;
    this.gyroBase = null;
    this.gyroOffset = { x: 0, y: 0 };
    this._onDeviceOrientation = this._handleDeviceOrientation.bind(this);

    this.scanner = new VisualPlaneScanner({ overlayCanvas: scannerCanvas });

    this.dancer = null;
    this.stageFX = null;
    this.rafId = null;
    this.clock = new THREE.Clock();

    this._initScene();
    this._bindGestures();
    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
  }

  _initScene() {
    this.scene = new THREE.Scene();

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(46, w / h, 0.1, 40);
    this.camera.position.set(0, 0.18, 3.65);
    this.camera.lookAt(0, 0.06, 0);

    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'ar-webgl-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.scanner.resize(w, h);

    // Warm studio IBL for natural skin, hair, eye catchlights & clothing
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xfff6fa, 0x2e254c, 1.15);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff5ea, 1.9);
    keyLight.position.set(2.2, 4.5, 3.0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 12;
    const d = 2.2;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const fillFront = new THREE.DirectionalLight(0xfde8ff, 0.52);
    fillFront.position.set(-1.8, 1.6, 2.4);
    this.scene.add(fillFront);

    const rimCyan = new THREE.DirectionalLight(0x38e8ff, 0.65);
    rimCyan.position.set(-2.6, 2.0, -2.2);
    this.scene.add(rimCyan);

    const rimPink = new THREE.DirectionalLight(0xff4fd8, 0.55);
    rimPink.position.set(2.4, 1.5, -2.2);
    this.scene.add(rimPink);

    // Anchor group holds dancer, real shadow catcher, and glowing AR stage ring
    this.anchorGroup = new THREE.Group();
    this.anchorGroup.position.copy(this.dancerPos);
    this.scene.add(this.anchorGroup);

    this.shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(5, 5),
      new THREE.ShadowMaterial({ opacity: 0.38 })
    );
    this.shadowPlane.rotation.x = -Math.PI / 2;
    this.shadowPlane.position.y = 0;
    this.shadowPlane.receiveShadow = true;
    this.anchorGroup.add(this.shadowPlane);

    this.stageFX = createStageFX({ radius: 0.62 });
    this.anchorGroup.add(this.stageFX.group);

    // WebGL Transparent Video Hologram Subject (Chroma-Key / Alpha-Split / On-Device AI Person Matte)
    this.holoVideo = new HoloVideoSubject({
      targetHeight: 1.66,
      onStatus: this.onHoloStatus,
    });
    this.anchorGroup.add(this.holoVideo.group);
  }

  async setSubjectType(type) {
    this.subjectType = type === 'holoVideo' ? 'holoVideo' : 'mesh3d';
    const isHolo = this.subjectType === 'holoVideo';

    if (this.dancer?.root) {
      this.dancer.root.visible = !isHolo;
    }
    if (this.shadowPlane) {
      this.shadowPlane.visible = !isHolo;
    }

    if (isHolo) {
      if (!this.holoVideo.loaded) {
        this.onHoloStatus('正在加载全息真人示范视频...');
        await this.holoVideo.loadVideo(DEFAULT_HOLO_VIDEO_URL, { isDefaultDemo: true });
      }
      this.holoVideo.setPaused(this.isPaused);
      this.holoVideo.setSpeed(this.speed);
      this.holoVideo.setFxEnabled(this.fxEnabled);
      this.holoVideo.setVisible(true);
    } else {
      this.holoVideo.setVisible(false);
    }
  }

  async loadHoloVideo(url, { isDefaultDemo = false } = {}) {
    await this.holoVideo.loadVideo(url, { isDefaultDemo });
    if (this.subjectType === 'holoVideo') {
      this.holoVideo.setVisible(true);
    }
  }

  async loadModel(url) {
    const loaded = await loadDancerModel(url, {
      targetHeight: 1.68,
      onProgress: this.onModelProgress,
    });

    if (this.dancer) {
      this.anchorGroup.remove(this.dancer.root);
      this.dancer.dispose();
    }

    this.dancer = loaded;
    this.dancer.root.visible = this.subjectType === 'mesh3d';
    this.anchorGroup.add(this.dancer.root);
    return loaded;
  }

  getDanceClips() {
    return this.dancer?.clips || [];
  }

  getActiveDanceIndex() {
    return this.dancer ? this.dancer.getActiveIndex() : 0;
  }

  switchDance(index) {
    if (!this.dancer) return -1;
    return this.dancer.switchDance(index);
  }

  async activate({ autoCamera = true, autoScanPlane = true } = {}) {
    this.isActive = true;
    this.renderer.domElement.style.display = 'block';
    this.resize();
    this.clock.getDelta();
    this._startLoop();

    if (autoCamera) {
      const ok = await this.startCamera({ autoScanPlane });
      if (!ok) {
        // Fallback: show dancer immediately on studio stage when no camera is available
        this._showImmediatelyWithoutScan();
      }
    } else {
      this._showImmediatelyWithoutScan();
    }
  }

  deactivate() {
    this.isActive = false;
    this._stopLoop();
    this.scanner.stop();
    this.holoVideo.setVisible(false);
    this.stopCamera();
    this.disableGyro();
    this.renderer.domElement.style.display = 'none';
  }

  _showImmediatelyWithoutScan() {
    this.scanner.stop();
    this.placementState = 'placed';
    this.spawnProgress = 1;
    this.anchorGroup.visible = true;
    this.onPlaneScanChange({ state: 'idle', progress: 1, featureCount: 0 });
  }

  /**
   * Begins automatic camera surface feature scanning and hides the dancer until
   * a horizontal plane is detected and auto-locked.
   */
  startAutoPlaneScan() {
    if (!this.cameraActive) {
      this._showImmediatelyWithoutScan();
      return;
    }
    this.placementState = 'scanning';
    this.spawnProgress = 0;
    this.visualAnchorOffset.set(0, 0);
    this.anchorGroup.visible = false;
    this.scanner.startScan();
    this.onPlaneScanChange({ state: 'scanning', progress: 0, featureCount: 0 });
  }

  /**
   * Immediately locks and places the dancer onto the current scanned surface centroid.
   */
  _autoPlaceOnPlane(centroid, featureCount) {
    // Convert normalized screen centroid [0..1] to 3D plane placement coordinates
    const ndcX = (centroid.x - 0.5) * 2;
    const ndcY = -(centroid.y - 0.5) * 2;

    // Project onto z = 0 plane at camera distance 3.35
    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const halfH = Math.tan(vFovRad / 2) * this.camera.position.z;
    const halfW = halfH * this.camera.aspect;

    const placeX = THREE.MathUtils.clamp(ndcX * halfW * 0.52, -0.48, 0.48);
    const placeY = THREE.MathUtils.clamp(ndcY * halfH * 0.65 - 0.34, -0.96, -0.70);

    this.targetPos.set(placeX, placeY, 0);
    this.dancerPos.copy(this.targetPos);
    this.targetScale = 1.0;
    this.currentScale = 0.05;
    this.targetRotY = 0;
    this.currentRotY = 0;
    this.visualAnchorOffset.set(0, 0);

    this.placementState = 'placed';
    this.spawnProgress = 0.02;
    this.anchorGroup.visible = true;

    try {
      navigator.vibrate?.(35);
    } catch {}

    this.onPlaneScanChange({
      state: 'locked',
      progress: 1,
      featureCount,
    });
  }

  async startCamera({ autoScanPlane = true } = {}) {
    this.stopCamera();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.cameraActive = false;
      this.onCameraStateChange('unsupported', '当前浏览器不支持调用摄像头，请使用 HTTPS 及手机自带浏览器或微信打开');
      return false;
    }

    this.onCameraStateChange('requesting', '正在开启手机实景相机并自动扫描平面特征...');

    const tryConstraints = [
      {
        audio: false,
        video: {
          facingMode: { ideal: this.facingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      },
      {
        audio: false,
        video: { facingMode: this.facingMode },
      },
      {
        audio: false,
        video: true,
      },
    ];

    let stream = null;
    let lastError = null;
    for (const constraints of tryConstraints) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        lastError = err;
        if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
          break;
        }
      }
    }

    if (!stream) {
      this.cameraActive = false;
      const msg =
        lastError?.name === 'NotAllowedError' || lastError?.name === 'PermissionDeniedError'
          ? '未授予相机权限，请点击上方按钮开启相机以扫描实景平面'
          : '未检测到可用摄像头（已切换为 3D 舞台模式，请用手机扫码体验实景平面扫描）';
      this.onCameraStateChange('denied', msg);
      return false;
    }

    this.stream = stream;
    this.videoEl.srcObject = stream;
    this.videoEl.classList.toggle('mirrored', this.facingMode === 'user');
    this.videoEl.classList.add('visible');

    try {
      await this.videoEl.play();
    } catch {}

    this.cameraActive = true;
    this.onCameraStateChange('active', '');

    // Automatically scan camera surface features & auto-place 3D dancer on default startup!
    if (autoScanPlane) {
      this.startAutoPlaneScan();
    } else {
      this._showImmediatelyWithoutScan();
    }

    return true;
  }

  stopCamera() {
    this.scanner.stop();
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.videoEl.srcObject = null;
    this.videoEl.classList.remove('visible', 'mirrored');
    this.cameraActive = false;
  }

  async flipCamera() {
    this.facingMode = this.facingMode === 'environment' ? 'user' : 'environment';
    if (this.isActive) {
      await this.startCamera({ autoScanPlane: this.facingMode === 'environment' });
    }
    return this.facingMode;
  }

  setPaused(paused) {
    this.isPaused = paused;
    this.holoVideo.setPaused(paused);
  }

  setSpeed(speed) {
    this.speed = speed;
    this.holoVideo.setSpeed(speed);
  }

  setFxEnabled(enabled) {
    this.fxEnabled = enabled;
    if (this.stageFX) {
      this.stageFX.group.visible = enabled;
    }
    this.holoVideo.setFxEnabled(enabled);
  }

  setRotationDegrees(deg) {
    this.targetRotY = THREE.MathUtils.degToRad(deg);
  }

  resetTransform() {
    this.targetPos.set(0, -0.78, 0);
    this.visualAnchorOffset.set(0, 0);
    this.targetScale = 1.0;
    this.targetRotY = 0;
    this.gyroBase = null;
  }

  async toggleGyro() {
    if (this.gyroEnabled) {
      this.disableGyro();
      return false;
    }
    return await this.enableGyro();
  }

  async enableGyro() {
    if (typeof window.DeviceOrientationEvent === 'undefined') {
      return false;
    }
    try {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        const perm = await DeviceOrientationEvent.requestPermission();
        if (perm !== 'granted') return false;
      }
      this.gyroBase = null;
      this.gyroEnabled = true;
      window.addEventListener('deviceorientation', this._onDeviceOrientation, true);
      return true;
    } catch {
      return false;
    }
  }

  disableGyro() {
    this.gyroEnabled = false;
    this.gyroBase = null;
    this.gyroOffset = { x: 0, y: 0 };
    window.removeEventListener('deviceorientation', this._onDeviceOrientation, true);
  }

  _handleDeviceOrientation(e) {
    if (e.beta == null || e.gamma == null) return;
    if (!this.gyroBase) {
      this.gyroBase = { beta: e.beta, gamma: e.gamma };
      return;
    }
    const dGamma = THREE.MathUtils.clamp(e.gamma - this.gyroBase.gamma, -35, 35);
    const dBeta = THREE.MathUtils.clamp(e.beta - this.gyroBase.beta, -30, 30);
    this.gyroOffset.x = THREE.MathUtils.degToRad(dGamma) * 0.72;
    this.gyroOffset.y = THREE.MathUtils.degToRad(dBeta) * 0.45;
  }

  _bindGestures() {
    const el = this.renderer.domElement;
    const pointers = new Map();
    let lastSingle = null;
    let lastPinchDist = null;
    let lastPinchAngle = null;
    let lastTapTime = 0;
    let isRightMouse = false;

    const getTwo = () => Array.from(pointers.values()).slice(0, 2);

    el.addEventListener('pointerdown', (e) => {
      if (!this.isActive) return;

      // Tap during plane scan lets the user manually confirm placement immediately at tapped point
      if (this.placementState === 'scanning') {
        const rect = el.getBoundingClientRect();
        const nx = THREE.MathUtils.clamp((e.clientX - rect.left) / rect.width, 0.2, 0.8);
        const ny = THREE.MathUtils.clamp((e.clientY - rect.top) / rect.height, 0.45, 0.82);
        this.scanner.state = 'locked';
        this.scanner.progress = 1;
        this.scanner.lockFlash = 1;
        this._autoPlaceOnPlane({ x: nx, y: ny }, this.scanner.features.length);
        return;
      }

      el.setPointerCapture?.(e.pointerId);
      isRightMouse = e.button === 2;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 1) {
        const now = performance.now();
        if (now - lastTapTime < 280) {
          this.resetTransform();
        }
        lastTapTime = now;
        lastSingle = { x: e.clientX, y: e.clientY };
      } else if (pointers.size === 2) {
        const [a, b] = getTwo();
        lastPinchDist = Math.hypot(b.x - a.x, b.y - a.y);
        lastPinchAngle = Math.atan2(b.y - a.y, b.x - a.x);
      }
    });

    el.addEventListener('pointermove', (e) => {
      if (!this.isActive || this.placementState === 'scanning' || !pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 1 && lastSingle) {
        const dx = e.clientX - lastSingle.x;
        const dy = e.clientY - lastSingle.y;
        lastSingle = { x: e.clientX, y: e.clientY };

        if (isRightMouse || e.shiftKey) {
          this.targetRotY += dx * 0.012;
        } else {
          const factor = 0.0042 / Math.max(0.55, Math.min(1.6, this.targetScale));
          this.targetPos.x = THREE.MathUtils.clamp(this.targetPos.x + dx * factor, -1.6, 1.6);
          this.targetPos.y = THREE.MathUtils.clamp(this.targetPos.y - dy * factor, -1.7, 0.55);
        }
      } else if (pointers.size >= 2) {
        const [a, b] = getTwo();
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        const angle = Math.atan2(b.y - a.y, b.x - a.x);

        if (lastPinchDist && dist > 10) {
          const ratio = dist / lastPinchDist;
          this.targetScale = THREE.MathUtils.clamp(this.targetScale * ratio, 0.35, 2.5);
        }
        if (lastPinchAngle !== null) {
          let dAngle = angle - lastPinchAngle;
          if (dAngle > Math.PI) dAngle -= Math.PI * 2;
          if (dAngle < -Math.PI) dAngle += Math.PI * 2;
          this.targetRotY += dAngle * 1.15;
        }
        lastPinchDist = dist;
        lastPinchAngle = angle;
      }
    });

    const release = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) {
        lastPinchDist = null;
        lastPinchAngle = null;
      }
      if (pointers.size === 1) {
        const only = Array.from(pointers.values())[0];
        lastSingle = { x: only.x, y: only.y };
      } else {
        lastSingle = null;
      }
    };

    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    el.addEventListener(
      'wheel',
      (e) => {
        if (!this.isActive || this.placementState === 'scanning') return;
        e.preventDefault();
        const delta = e.deltaY > 0 ? 0.92 : 1.08;
        this.targetScale = THREE.MathUtils.clamp(this.targetScale * delta, 0.35, 2.5);
      },
      { passive: false }
    );
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.scanner.resize(w, h);
  }

  _startLoop() {
    if (this.rafId) return;
    const tick = () => {
      if (!this.isActive) return;
      this.rafId = requestAnimationFrame(tick);

      const dt = Math.min(this.clock.getDelta(), 0.05);

      // Run low-power visual plane-feature scanning & surface anchoring when camera is live
      if (this.cameraActive) {
        const scan = this.scanner.update(this.videoEl, {
          mirrored: this.facingMode === 'user',
        });

        if (this.placementState === 'scanning') {
          if (scan.justLocked) {
            this._autoPlaceOnPlane(scan.planeCentroid, scan.featureCount);
          } else {
            this.onPlaneScanChange({
              state: 'scanning',
              progress: scan.progress,
              featureCount: scan.featureCount,
            });
          }
        } else if (this.placementState === 'placed' && (scan.flowDelta.dx || scan.flowDelta.dy)) {
          // Gentle visual-inertial surface anchoring against background optical flow
          this.visualAnchorOffset.x = THREE.MathUtils.clamp(
            this.visualAnchorOffset.x + scan.flowDelta.dx * 1.45,
            -0.55,
            0.55
          );
          this.visualAnchorOffset.y = THREE.MathUtils.clamp(
            this.visualAnchorOffset.y - scan.flowDelta.dy * 1.1,
            -0.35,
            0.35
          );
        }
      }

      // Gently relax accumulated optical-flow drift so dancer never wanders out of frame
      this.visualAnchorOffset.multiplyScalar(Math.pow(0.92, dt * 10));

      const pulse = this.audio ? this.audio.getBeatPulse() : 0;

      if (this.subjectType === 'mesh3d') {
        if (this.dancer?.mixer && !this.isPaused && this.anchorGroup.visible) {
          this.dancer.mixer.update(dt * this.speed);
        }
      } else if (this.anchorGroup.visible) {
        this.holoVideo.update(dt, pulse);
      }

      // Smooth elastic pop-in right after automatic plane lock
      if (this.placementState === 'placed' && this.spawnProgress < 1) {
        this.spawnProgress = Math.min(1, this.spawnProgress + dt * 2.8);
      }
      const easeOutBack = (x) => {
        const c1 = 1.35;
        const c3 = c1 + 1;
        return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
      };
      const spawnScale = this.spawnProgress >= 1 ? 1 : Math.max(0.02, easeOutBack(this.spawnProgress));

      const lerpFactor = Math.min(1, dt * 12);
      this.dancerPos.lerp(this.targetPos, lerpFactor);
      this.currentScale = THREE.MathUtils.lerp(this.currentScale, this.targetScale, lerpFactor);
      this.currentRotY = THREE.MathUtils.lerp(this.currentRotY, this.targetRotY, lerpFactor);

      this.anchorGroup.position.set(
        this.dancerPos.x + this.visualAnchorOffset.x,
        this.dancerPos.y + this.visualAnchorOffset.y,
        this.dancerPos.z
      );
      this.anchorGroup.scale.setScalar(this.currentScale * spawnScale);
      this.anchorGroup.rotation.y = this.currentRotY;

      const targetCamX = this.gyroEnabled ? Math.sin(this.gyroOffset.x) * 0.75 : 0;
      const targetCamY = 0.18 + (this.gyroEnabled ? this.gyroOffset.y * 0.45 : 0);
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetCamX, Math.min(1, dt * 7));
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, targetCamY, Math.min(1, dt * 7));
      this.camera.lookAt(0, 0.08, 0);

      if (this.stageFX) {
        this.stageFX.update(dt, pulse);
      }

      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _stopLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  capturePhoto() {
    this.renderer.render(this.scene, this.camera);
    const glCanvas = this.renderer.domElement;
    const outW = glCanvas.width;
    const outH = glCanvas.height;

    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext('2d');

    if (this.cameraActive && this.videoEl.videoWidth > 0 && this.videoEl.videoHeight > 0) {
      const vw = this.videoEl.videoWidth;
      const vh = this.videoEl.videoHeight;
      const videoRatio = vw / vh;
      const canvasRatio = outW / outH;

      let sx = 0,
        sy = 0,
        sw = vw,
        sh = vh;
      if (videoRatio > canvasRatio) {
        sw = vh * canvasRatio;
        sx = (vw - sw) / 2;
      } else {
        sh = vw / canvasRatio;
        sy = (vh - sh) / 2;
      }

      ctx.save();
      if (this.facingMode === 'user') {
        ctx.translate(outW, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(this.videoEl, sx, sy, sw, sh, 0, 0, outW, outH);
      ctx.restore();
    } else {
      const grad = ctx.createRadialGradient(outW * 0.5, outH * 0.35, 20, outW * 0.5, outH * 0.5, outH * 0.75);
      grad.addColorStop(0, '#2c1557');
      grad.addColorStop(0.6, '#140b2c');
      grad.addColorStop(1, '#080614');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, outW, outH);
    }

    ctx.drawImage(glCanvas, 0, 0, outW, outH);

    const pad = Math.round(outW * 0.035);
    const fontSize = Math.max(18, Math.round(outW * 0.026));
    ctx.save();
    ctx.font = `600 ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 8;
    ctx.textAlign = 'right';
    ctx.fillText('AR 实景三维真人热舞', outW - pad, outH - pad);
    ctx.restore();

    return out.toDataURL('image/png');
  }
}
