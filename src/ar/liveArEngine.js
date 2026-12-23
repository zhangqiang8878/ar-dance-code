import { PersonOcclusion } from './personOcclusion.js';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { loadDancerModel, createStageFX } from './dancerLoader.js';
import { VisualPlaneScanner } from './planeScanner.js';
import { HoloVideoSubject } from './holoVideoSubject.js';
import { WorldCameraTracker, computeRealCameraFov } from './worldCameraTracker.js';

const DEFAULT_HOLO_VIDEO_URL = './videos/holo-dancer.mp4';
const EYE_HEIGHT_METERS = 1.48;

export class LiveArEngine {
  constructor({
    container,
    videoEl,
    scannerCanvas,
    audio,
    onCameraStateChange,
    onPlaneScanChange,
    onWorldStateChange,
    onModelProgress,
    onHoloStatus,
  }) {
    this.container = container;
    this.videoEl = videoEl;
    this.audio = audio;
    this.onCameraStateChange = onCameraStateChange || (() => {});
    this.onPlaneScanChange = onPlaneScanChange || (() => {});
    this.onWorldStateChange = onWorldStateChange || (() => {});
    this.onModelProgress = onModelProgress || (() => {});
    this.onHoloStatus = onHoloStatus || (() => {});

    this.subjectType = 'mesh3d'; // 'mesh3d' | 'holoVideo'
    this.facingMode = 'environment';
    this.stream = null;
    this.cameraActive = false;

    this.isActive = false;
    this.isPaused = false;
    this.speed = 1.0;
    this.fxEnabled = false;
    this.cameraGeneration = 0;
    this.lowPower = navigator.deviceMemory <= 4 || navigator.hardwareConcurrency <= 4;

    // World-space anchoring state ('idle' | 'scanning' | 'placed')
    this.placementState = 'idle';
    this.spawnProgress = 1.0;

    // Fixed World-Space coordinates of the anchored dancer on physical floor y = 0!
    // NEVER follows the camera when the phone rotates/tilts!
    this.anchorWorldPos = new THREE.Vector3(0, 0, -2.55);
    this.targetAnchorPos = new THREE.Vector3(0, 0, -2.55);
    this.baseFacingYaw = 0; // Faces user at placement moment
    this.userYawOffset = 0; // Additional user spin from slider / 2-finger twist
    this.currentYaw = 0;
    this.currentScale = 1.0;
    this.targetScale = 1.0;

    // Studio fallback orbit yaw when camera is off (desktop without webcam)
    this.studioOrbitYaw = 0;
    this.closeup = false;
    this.portraitBlend = 0;
    this.portraitTarget = new THREE.Vector3();

    // Estimated camera rotation from device orientation or optical flow.
    this.worldTracker = new WorldCameraTracker();
    this.viewDirection = new THREE.Vector3();
    this.scanner = new VisualPlaneScanner({ overlayCanvas: scannerCanvas });

    this.dancer = null;
    this.stageFX = null;
    this.rafId = null;
    this.clock = new THREE.Clock();
    this.lastGuideEmitMs = 0;

    this._initScene();
    this._bindGestures();
    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
  }

  _initScene() {
    this.scene = new THREE.Scene();

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const realFov = computeRealCameraFov(w, h);
    this.camera = new THREE.PerspectiveCamera(realFov, w / h, 0.05, 60);
    // Unified World Space: Camera sits at physical handheld height above floor y = 0
    this.camera.position.set(0, EYE_HEIGHT_METERS, 0);

    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: !this.lowPower,
      preserveDrawingBuffer: false,
      powerPreference: 'default',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.lowPower ? 1 : 1.6));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'ar-webgl-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.scanner.resize(w, h);

    // Warm studio IBL for realistic skin, hair, eyes & clothing
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xfff6fa, 0x2e254c, 1.18);
    this.scene.add(hemi);

    // Shadow-casting key light attached to anchorGroup so shadow stays crisp anywhere in 360 deg world!
    this.anchorGroup = new THREE.Group();
    this.anchorGroup.position.copy(this.anchorWorldPos);
    this.scene.add(this.anchorGroup);

    const keyLight = new THREE.DirectionalLight(0xfff5ea, 1.9);
    keyLight.position.set(2.0, 4.4, 2.6);
    keyLight.target = this.anchorGroup;
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.setScalar(this.lowPower ? 512 : 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 12;
    const d = 2.2;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    this.anchorGroup.add(keyLight);

    const fillFront = new THREE.DirectionalLight(0xfde8ff, 0.52);
    fillFront.position.set(-1.8, 1.8, 2.2);
    this.anchorGroup.add(fillFront);

    const rimCyan = new THREE.DirectionalLight(0x38e8ff, 0.65);
    rimCyan.position.set(-2.4, 2.0, -2.0);
    this.anchorGroup.add(rimCyan);

    const rimPink = new THREE.DirectionalLight(0xff4fd8, 0.55);
    rimPink.position.set(2.2, 1.6, -2.2);
    this.anchorGroup.add(rimPink);
    this.rims = [rimCyan, rimPink];

    // Real floor shadow catcher at y = 0 beneath the anchored dancer
    this.shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(5, 5),
      new THREE.ShadowMaterial({ opacity: 0.28 })
    );
    this.shadowPlane.rotation.x = -Math.PI / 2;
    this.shadowPlane.position.y = 0;
    this.shadowPlane.receiveShadow = true;
    this.anchorGroup.add(this.shadowPlane);

    this.stageFX = createStageFX({ radius: 0.62 });
    this.anchorGroup.add(this.stageFX.group);

    // WebGL Transparent Video Hologram Subject (Chroma-Key / Alpha-Split / AI Portrait Matte)
    this.holoVideo = new HoloVideoSubject({
      targetHeight: 1.66,
      onStatus: this.onHoloStatus,
    });
    this.anchorGroup.add(this.holoVideo.group);
    this.setFxEnabled(false);

    // True 3D Floor Plane Scanning Reticle (slides along physical floor y = 0 in real perspective!)
    this.floorReticle3D = this._createFloorReticle3D();
    this.floorReticle3D.visible = false;
    this.scene.add(this.floorReticle3D);
  }

  _createFloorReticle3D() {
    const group = new THREE.Group();

    const outer = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.54, 64).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x38e8ff,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
      })
    );
    outer.position.y = 0.01;
    group.add(outer);

    const inner = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.24, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xff4fd8,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      })
    );
    inner.position.y = 0.012;
    group.add(inner);

    const grid = new THREE.GridHelper(1.5, 6, 0x38e8ff, 0x8b5cf6);
    grid.position.y = 0.008;
    grid.material.transparent = true;
    grid.material.opacity = 0.42;
    group.add(grid);

    const dot = new THREE.Mesh(
      new THREE.CircleGeometry(0.055, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffd166 })
    );
    dot.position.y = 0.015;
    group.add(dot);

    return group;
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
      targetHeight: 1.66,
      onProgress: this.onModelProgress,
    });

    if (this.dancer) {
      this.anchorGroup.remove(this.dancer.root);
      this.dancer.dispose();
    }

    this.dancer = loaded;
    this.portraitBone = loaded.model.getObjectByName('Head');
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

  /**
   * Requests iOS 13+ DeviceOrientation permission (must be invoked from a click/tap)
   * AND starts the real camera + world-space sensor fusion + automatic plane scan!
   */
  async startSpatialExperience({ fromUserGesture = false, autoScanPlane = true } = {}) {
    const generation = this.cameraGeneration;
    if (fromUserGesture) {
      await this.worldTracker.requestImuPermission();
    }
    if (!this.isActive || generation !== this.cameraGeneration) return false;
    this.worldTracker.start();
    const ok = await this.startCamera({ autoScanPlane });
    if (this.isActive && ok === false) {
      this._enterStudioFallback();
    }
    return ok;
  }

  async activate({ autoCamera = true, autoScanPlane = true, fromUserGesture = false } = {}) {
    this.isActive = true;
    this.renderer.domElement.style.display = 'block';
    this.resize();
    this.clock.getDelta();
    this._startLoop();

    if (autoCamera) {
      await this.startSpatialExperience({ fromUserGesture, autoScanPlane });
    } else {
      this._enterStudioFallback();
    }
  }

  deactivate() {
    this.isActive = false;
    this._stopLoop();
    this.scanner.stop();
    this.worldTracker.stop();
    this.holoVideo.setVisible(false);
    this.floorReticle3D.visible = false;
    this.stopCamera();
    this.renderer.domElement.style.display = 'none';
  }

  _enterStudioFallback() {
    this.worldTracker.stop();
    this.renderer.toneMappingExposure = 1.12;
    this.scanner.stop();
    this.placementState = 'placed';
    this.spawnProgress = 1;
    this.floorReticle3D.visible = false;
    this.currentScale = this.targetScale = 1;
    this.anchorWorldPos.set(0, 0, -2.85);
    this.targetAnchorPos.copy(this.anchorWorldPos);
    this.baseFacingYaw = 0;
    this.anchorGroup.position.copy(this.anchorWorldPos);
    this.anchorGroup.visible = true;
    this.onPlaneScanChange({ state: 'idle', progress: 1, featureCount: 0 });
    this.onWorldStateChange({
      visible: true,
      direction: 'center',
      label: '',
      sensorMode: 'studio',
    });
  }

  /**
   * Starts automatic camera floor plane scanning with a true 3D perspective floor reticle.
   */
  startAutoPlaneScan() {
    if (!this.cameraActive) {
      this._enterStudioFallback();
      return;
    }
    this.placementState = 'scanning';
    this.spawnProgress = 0;
    this.anchorGroup.visible = false;
    this.floorReticle3D.visible = true;
    this.scanner.startScan();
    this.onPlaneScanChange({ state: 'scanning', progress: 0, featureCount: 0 });
  }

  // Visual mode projects onto an estimated horizontal plane.
  placeAtWorldPoint(worldPoint, featureCount = 0, { animatePop = true } = {}) {
    this.targetAnchorPos.set(worldPoint.x, 0, worldPoint.z);
    this.anchorWorldPos.copy(this.targetAnchorPos);

    // Orient dancer upright on world Y, facing the camera's world position
    this.baseFacingYaw = Math.atan2(
      this.camera.position.x - worldPoint.x,
      this.camera.position.z - worldPoint.z
    );
    this.userYawOffset = 0;
    this.currentYaw = this.baseFacingYaw;
    if (this.placementState === 'scanning') {
      // Keep the top of the dancer below the HUD when looking steeply down at a table.
      const head = new THREE.Vector3();
      let scale = 1;
      while (scale > 0.4) {
        head.copy(worldPoint);
        head.y += 1.8 * scale;
        head.project(this.camera);
        if (head.z < 1 && head.y < 0.76 && Math.abs(head.x) < 0.85) break;
        scale -= 0.05;
      }
      this.targetScale = this.currentScale = scale;
    }

    this.placementState = 'placed';
    this.floorReticle3D.visible = false;
    if (this.scanner.state === 'scanning') {
      this.scanner.state = 'locked';
      this.scanner.progress = 1;
      this.scanner.lockFlash = 1;
    }
    this.anchorGroup.visible = true;
    this.spawnProgress = animatePop ? 0.02 : 1.0;

    try {
      navigator.vibrate?.(35);
    } catch {}

    this.onPlaneScanChange({
      state: 'locked',
      progress: 1,
      featureCount,
      sensorMode: this.worldTracker.sensorMode,
    });
  }

  /**
   * Relocates the anchored dancer cleanly onto the floor in front of wherever the user
   * is currently looking (handy after looking 180 deg away!).
   */
  placeInFrontOfCamera() {
    const hit = this.worldTracker.raycastFloorPlane(this.camera, 0, -0.18, 0);
    this.placeAtWorldPoint(hit.point, this.scanner.features.length, { animatePop: false });
  }

  async startCamera({ autoScanPlane = true } = {}) {
    this.stopCamera();
    const generation = this.cameraGeneration;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.cameraActive = false;
      this.onCameraStateChange('unsupported', '当前浏览器不支持调用摄像头，请使用 HTTPS 及手机自带浏览器或微信打开');
      return false;
    }

    this.onCameraStateChange('requesting', '正在开启手机实景相机与空间定位...');

    const tryConstraints = [
      {
        audio: false,
        video: {
          facingMode: { ideal: this.facingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      },
      { audio: false, video: { facingMode: this.facingMode } },
      { audio: false, video: true },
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

    if (generation !== this.cameraGeneration || !this.isActive) {
      stream?.getTracks().forEach(track => track.stop());
      return null;
    }
    if (!stream) {
      this.cameraActive = false;
      const msg =
        lastError?.name === 'NotAllowedError' || lastError?.name === 'PermissionDeniedError'
          ? '相机未授权。请在浏览器网站设置中允许相机后重试'
          : '相机不可用或正被占用，当前为预览模式';
      this.onCameraStateChange('denied', msg);
      return false;
    }

    this.stream = stream;
    this.videoEl.srcObject = stream;
    this.videoEl.classList.toggle('mirrored', this.facingMode === 'user');
    this.videoEl.classList.add('visible');

    try {
      await this.videoEl.play();
    } catch {
      if (this.stream !== stream) return null;
      this.stopCamera();
      this.onCameraStateChange('denied', '相机画面无法播放，请重新开启');
      return false;
    }
    if (this.stream !== stream) return null;
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (this.stream !== stream) return;
      this.stopCamera();
      this._enterStudioFallback();
      this.onCameraStateChange('denied', '相机已中断，请重新开启');
    }, { once: true });

    this.cameraActive = true;
    this.closeup = false;
    this.portraitBlend = 0;
    this.camera.position.set(0, EYE_HEIGHT_METERS, 0);
    this.worldTracker.start();
    this.onCameraStateChange('active', '');

    if (autoScanPlane) {
      this.startAutoPlaneScan();
    } else {
      this.placeInFrontOfCamera();
    }

    return true;
  }

  async setOcclusion(enabled) {
    this.occlusion ??= new PersonOcclusion(this.scene);
    this.occlusion.reset();
    this.occlusionEnabled = false;
    if (!enabled) return false;
    const ready = await this.occlusion.matte.ensureLoaded();
    this.occlusionEnabled = ready && this.cameraActive;
    return this.occlusionEnabled;
  }

  stopCamera() {
    this.occlusion?.reset();
    this.occlusionEnabled = false;
    this.cameraGeneration++;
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
      const ok = await this.startCamera({ autoScanPlane: this.facingMode === 'environment' });
      if (!ok) {
        if (this.isActive && ok === false) this._enterStudioFallback();
        return null;
      }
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
    for (const light of this.rims) light.visible = enabled;
    if (this.stageFX) {
      this.stageFX.group.visible = enabled;
    }
    this.holoVideo.setFxEnabled(enabled);
  }

  setRotationDegrees(deg) {
    this.userYawOffset = THREE.MathUtils.degToRad(deg);
  }

  resetTransform() {
    this.targetScale = 1.0;
    this.userYawOffset = 0;
    if (this.cameraActive) {
      this.placeInFrontOfCamera();
    } else {
      this.targetAnchorPos.set(0, 0, -2.85);
      this.studioOrbitYaw = 0;
    }
  }

  _bindGestures() {
    const el = this.renderer.domElement;
    const pointers = new Map();
    let downPos = null;
    let dragged = false;
    let lastPinchDist = null;
    let lastPinchAngle = null;
    let lastSingle = null;
    let isRightMouse = false;

    const getTwo = () => Array.from(pointers.values()).slice(0, 2);

    const screenToNdc = (clientX, clientY) => {
      const rect = el.getBoundingClientRect();
      return {
        x: ((clientX - rect.left) / rect.width) * 2 - 1,
        y: -((clientY - rect.top) / rect.height) * 2 + 1,
      };
    };

    el.addEventListener('pointerdown', (e) => {
      if (!this.isActive) return;

      // Tap during plane scan places immediately at the 3D floor intersection of the tapped pixel
      if (this.placementState === 'scanning') {
        const ndc = screenToNdc(e.clientX, e.clientY);
        const hit = this.worldTracker.raycastFloorPlane(this.camera, ndc.x, ndc.y, 0);
        this.scanner.state = 'locked';
        this.scanner.progress = 1;
        this.scanner.lockFlash = 1;
        this.placeAtWorldPoint(hit.point, this.scanner.features.length, { animatePop: true });
        return;
      }

      el.setPointerCapture?.(e.pointerId);
      isRightMouse = e.button === 2;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 1) {
        downPos = { x: e.clientX, y: e.clientY };
        lastSingle = { x: e.clientX, y: e.clientY };
        dragged = false;
      } else if (pointers.size === 2) {
        dragged = true;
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

        if (downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 8) {
          dragged = true;
        }

        if (!this.cameraActive) {
          // Studio fallback (no camera): drag rotates around the dancer cleanly
          this.studioOrbitYaw += dx * 0.01;
        } else if (isRightMouse || e.shiftKey) {
          this.userYawOffset += dx * 0.012;
        } else if (dragged) {
          // Slide anchored dancer smoothly along the physical 3D floor plane y = 0!
          const ndc = screenToNdc(e.clientX, e.clientY);
          const hit = this.worldTracker.raycastFloorPlane(this.camera, ndc.x, ndc.y, 0);
          if (hit.hitFloor) {
            this.targetAnchorPos.set(hit.point.x, 0, hit.point.z);
          }
        }
      } else if (pointers.size >= 2) {
        const [a, b] = getTwo();
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        const angle = Math.atan2(b.y - a.y, b.x - a.x);

        if (lastPinchDist && dist > 10) {
          const ratio = dist / lastPinchDist;
          this.targetScale = THREE.MathUtils.clamp(this.targetScale * ratio, 0.35, 2.2);
        }
        if (lastPinchAngle !== null) {
          let dAngle = angle - lastPinchAngle;
          if (dAngle > Math.PI) dAngle -= Math.PI * 2;
          if (dAngle < -Math.PI) dAngle += Math.PI * 2;
          this.userYawOffset += dAngle * 1.15;
        }
        lastPinchDist = dist;
        lastPinchAngle = angle;
      }
    });

    const release = (e) => {
      // Quick clean tap on the real floor relocates the world-anchored dancer right to that spot!
      if (
        this.cameraActive &&
        this.placementState === 'placed' &&
        pointers.size === 1 &&
        !dragged &&
        downPos
      ) {
        const ndc = screenToNdc(e.clientX, e.clientY);
        const hit = this.worldTracker.raycastFloorPlane(this.camera, ndc.x, ndc.y, 0);
        if (hit.hitFloor) {
          this.targetAnchorPos.set(hit.point.x, 0, hit.point.z);
          this.baseFacingYaw = Math.atan2(
            this.camera.position.x - hit.point.x,
            this.camera.position.z - hit.point.z
          );
        }
      }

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
        downPos = null;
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
        this.targetScale = THREE.MathUtils.clamp(this.targetScale * delta, 0.35, 2.2);
      },
      { passive: false }
    );
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.fov = computeRealCameraFov(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.scanner.resize(w, h);
  }

  _framePreview(dt) {
    const camera = this.camera;
    const distance = Math.max(2.84, 1.33 / camera.aspect);
    const close = this.closeup && this.portraitBone && this.subjectType === 'mesh3d';
    const rate = 1 - Math.exp(-dt * 8);
    if (this.portraitBone && (close || this.portraitBlend > .001)) {
      const head = this.portraitBone.getWorldPosition(this.viewDirection);
      head.y += .025 * this.currentScale;
      if (this.portraitBlend === 0) this.portraitTarget.copy(head);
      else this.portraitTarget.lerp(head, 1 - Math.exp(-dt * 21));
    }
    this.portraitBlend += ((close ? 1 : 0) - this.portraitBlend) * rate;
    if (this.portraitBlend < .001) this.portraitBlend = 0;
    const target = this.viewDirection.set(0,.88,-2.85).lerp(this.portraitTarget,this.portraitBlend);
    const closeDistance = Math.max(.48,.36 / camera.aspect) * this.currentScale;
    camera.position.copy(target);
    camera.position.z += THREE.MathUtils.lerp(distance,closeDistance,this.portraitBlend);
    camera.position.y += THREE.MathUtils.lerp(.27,.025*this.currentScale,this.portraitBlend);
    camera.lookAt(target);
    camera.updateMatrixWorld();
  }

  _startLoop() {
    if (this.rafId) return;
    let lastCheck = performance.now(), frames = 0;
    const tick = () => {
      if (!this.isActive) return;
      this.rafId = requestAnimationFrame(tick);
      frames++;
      const elapsed = performance.now() - lastCheck;
      if (elapsed > 3000) {
        const ratio = this.renderer.getPixelRatio();
        if (elapsed < 4000 && frames / elapsed < 0.024 && ratio > 1) {
          this.renderer.setPixelRatio(Math.max(1, ratio - 0.25));
        }
        frames = 0;
        lastCheck = performance.now();
      }

      const dt = Math.min(this.clock.getDelta(), 0.05);

      if (this.cameraActive) {
        // 1. Update visual corner/flow scanner on live rear camera frames
        const scan = this.scanner.update(this.videoEl, {
          mirrored: this.facingMode === 'user',
          allowAuto: !this.worldTracker.imuReceived ||
            this.camera.getWorldDirection(this.viewDirection).y < -0.1,
        });

        // Approximate exposure from the same low-resolution frame used by the scanner.
        if (this.scanner.brightness != null) {
          const exposure = THREE.MathUtils.clamp(0.71 + this.scanner.brightness / 320, 0.78, 1.30);
          this.renderer.toneMappingExposure += (exposure - this.renderer.toneMappingExposure) * dt * 2;
        }

        // 2. If hardware IMU is unavailable, integrate real background optical-flow into camera quaternion
        if (!this.worldTracker.imuReceived && (scan.flowDelta.dx || scan.flowDelta.dy)) {
          this.worldTracker.feedVisualFlow(
            scan.flowDelta.dx,
            scan.flowDelta.dy,
            this.camera.fov,
            this.camera.aspect
          );
        }

        // 3. Simulate rotation about a fixed viewpoint.
        this.camera.position.set(0, EYE_HEIGHT_METERS, 0);
        this.worldTracker.applyToCamera(this.camera, dt);
        this.camera.updateMatrixWorld();

        // 4. Place on the estimated plane after stable visual tracking.
        if (this.placementState === 'scanning') {
          const ndcX = (scan.planeCentroid.x - 0.5) * 2;
          const ndcY = -(scan.planeCentroid.y - 0.5) * 2;
          const hit = this.worldTracker.raycastFloorPlane(this.camera, ndcX, ndcY, 0);
          this.floorReticle3D.position.copy(hit.point);
          this.floorReticle3D.rotation.y += dt * 1.1;
          this.floorReticle3D.visible = hit.hitFloor;

          if (scan.justLocked && !hit.hitFloor) this.scanner.startScan();
          if (scan.justLocked && hit.hitFloor) {
            this.placeAtWorldPoint(hit.point, scan.featureCount, { animatePop: true });
          } else {
            this.onPlaneScanChange({
              state: 'scanning',
              progress: scan.progress,
              featureCount: scan.featureCount,
              sensorMode: this.worldTracker.sensorMode,
            });
          }
        }
      } else {
        // No-camera desktop studio preview mode
        this.floorReticle3D.visible = false;
      }

      // 5. Update dancer animation / hologram video
      const pulse = this.audio ? this.audio.getBeatPulse() : 0;
      if (this.subjectType === 'mesh3d') {
        if (this.dancer?.mixer && !this.isPaused && this.anchorGroup.visible) {
          this.dancer.update(dt * this.speed);
        }
      } else if (this.anchorGroup.visible) {
        this.holoVideo.update(dt, pulse);
      }

      // 6. Smooth elastic pop-in and floor relocation ONLY when user drags/taps (never follows camera!)
      if (this.placementState === 'placed' && this.spawnProgress < 1) {
        this.spawnProgress = Math.min(1, this.spawnProgress + dt * 2.8);
      }
      const easeOutBack = (x) => {
        const c1 = 1.35;
        const c3 = c1 + 1;
        return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
      };
      const spawnScale = this.spawnProgress >= 1 ? 1 : Math.max(0.02, easeOutBack(this.spawnProgress));

      const lerpFactor = Math.min(1, dt * 10);
      this.anchorWorldPos.lerp(this.targetAnchorPos, lerpFactor);
      this.currentScale = THREE.MathUtils.lerp(this.currentScale, this.targetScale, lerpFactor);

      const targetYaw = this.cameraActive
        ? this.baseFacingYaw + this.userYawOffset
        : this.studioOrbitYaw + this.userYawOffset;
      this.currentYaw = THREE.MathUtils.lerp(this.currentYaw, targetYaw, lerpFactor);

      this.anchorGroup.position.copy(this.anchorWorldPos);
      this.anchorGroup.scale.setScalar(this.currentScale * spawnScale);
      this.anchorGroup.rotation.y = this.currentYaw;

      if (!this.cameraActive) this._framePreview(dt);

      if (this.stageFX?.group.visible) {
        this.stageFX.update(dt, pulse);
      }

      // 7. Emit off-screen directional radar cue when user looks away from the anchored dancer!
      const now = performance.now();
      if (this.cameraActive && this.placementState === 'placed' && now - this.lastGuideEmitMs > 90) {
        this.lastGuideEmitMs = now;
        const chestWorld = new THREE.Vector3(
          this.anchorWorldPos.x,
          0.9 * this.currentScale,
          this.anchorWorldPos.z
        );
        const guide = this.worldTracker.getOffscreenGuide(chestWorld, this.camera);
        this.onWorldStateChange({
          ...guide,
          sensorMode: this.worldTracker.sensorMode,
        });
      }

      if (this.occlusionEnabled && this.cameraActive && this.placementState === 'placed') {
        this.occlusion.update(this.videoEl, this.camera.aspect, this.facingMode === 'user');
      } else if (this.occlusion) {
        this.occlusion.layer.visible = false;
      }
      this.renderer.render(this.scene, this.camera);
      this.captureFrame?.();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _stopLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
