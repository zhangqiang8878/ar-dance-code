import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { loadDancerModel, createStageFX } from './dancerLoader.js';

export class LiveArEngine {
  constructor({ container, videoEl, audio, onCameraStateChange, onModelProgress }) {
    this.container = container;
    this.videoEl = videoEl;
    this.audio = audio;
    this.onCameraStateChange = onCameraStateChange || (() => {});
    this.onModelProgress = onModelProgress || (() => {});

    this.facingMode = 'environment';
    this.stream = null;
    this.cameraActive = false;

    this.isActive = false;
    this.isPaused = false;
    this.speed = 1.0;
    this.fxEnabled = true;

    // Smooth transform targets for dancer placement in real-world view
    this.dancerPos = new THREE.Vector3(0, -0.68, 0);
    this.targetPos = new THREE.Vector3(0, -0.68, 0);
    this.currentScale = 1.0;
    this.targetScale = 1.0;
    this.currentRotY = 0;
    this.targetRotY = 0;

    // Gyroscope parallax state
    this.gyroEnabled = false;
    this.gyroBase = null;
    this.gyroOffset = { x: 0, y: 0 };
    this._onDeviceOrientation = this._handleDeviceOrientation.bind(this);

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
    this.camera.position.set(0, 0.18, 3.35);
    this.camera.lookAt(0, 0.08, 0);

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
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'ar-webgl-canvas';
    this.container.appendChild(this.renderer.domElement);

    // Natural studio IBL so skin, hair & outfit look bright and realistic
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    pmrem.dispose();

    // Lighting rig: warm key + soft sky fill + neon rim separation
    const hemi = new THREE.HemisphereLight(0xfff4f8, 0x2b244d, 1.05);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff6eb, 1.85);
    keyLight.position.set(2.2, 4.4, 2.8);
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

    const rimCyan = new THREE.DirectionalLight(0x38e8ff, 0.72);
    rimCyan.position.set(-2.6, 2.0, -2.0);
    this.scene.add(rimCyan);

    const rimPink = new THREE.DirectionalLight(0xff4fd8, 0.65);
    rimPink.position.set(2.4, 1.4, -2.2);
    this.scene.add(rimPink);

    // Anchor group holds dancer, real shadow catcher, and glowing AR stage ring
    this.anchorGroup = new THREE.Group();
    this.anchorGroup.position.copy(this.dancerPos);
    this.scene.add(this.anchorGroup);

    // Transparent shadow catcher so dancer casts soft grounded shadow onto real camera feed
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(5, 5),
      new THREE.ShadowMaterial({ opacity: 0.36 })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0;
    shadowPlane.receiveShadow = true;
    this.anchorGroup.add(shadowPlane);

    // Holographic AR stage ring FX
    this.stageFX = createStageFX({ radius: 0.62 });
    this.anchorGroup.add(this.stageFX.group);
  }

  async loadModel(url) {
    const loaded = await loadDancerModel(url, {
      targetHeight: 1.65,
      onProgress: this.onModelProgress,
    });

    if (this.dancer) {
      this.anchorGroup.remove(this.dancer.root);
      this.dancer.dispose();
    }

    this.dancer = loaded;
    this.anchorGroup.add(this.dancer.root);
    return loaded;
  }

  async activate({ autoCamera = true } = {}) {
    this.isActive = true;
    this.renderer.domElement.style.display = 'block';
    this.resize();
    this.clock.getDelta();
    this._startLoop();

    if (autoCamera) {
      await this.startCamera();
    }
  }

  deactivate() {
    this.isActive = false;
    this._stopLoop();
    this.stopCamera();
    this.disableGyro();
    this.renderer.domElement.style.display = 'none';
  }

  async startCamera() {
    this.stopCamera();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.cameraActive = false;
      this.onCameraStateChange('unsupported', '当前浏览器不支持调用摄像头，请使用 HTTPS 及手机自带浏览器或微信打开');
      return false;
    }

    this.onCameraStateChange('requesting', '正在请求手机实景相机权限...');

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
          ? '未授予相机权限，请点击下方按钮重试或检查浏览器相机设置'
          : '未检测到可用摄像头（您仍可在3D舞台模式观赏，或换用手机打开）';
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
      // iOS/WeChat sometimes requires a tap to resume video playback
    }

    this.cameraActive = true;
    this.onCameraStateChange('active', '');
    return true;
  }

  stopCamera() {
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
      await this.startCamera();
    }
    return this.facingMode;
  }

  setPaused(paused) {
    this.isPaused = paused;
  }

  setSpeed(speed) {
    this.speed = speed;
  }

  setFxEnabled(enabled) {
    this.fxEnabled = enabled;
    if (this.stageFX) {
      this.stageFX.group.visible = enabled;
    }
  }

  setRotationDegrees(deg) {
    this.targetRotY = THREE.MathUtils.degToRad(deg);
  }

  resetTransform() {
    this.targetPos.set(0, -0.68, 0);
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
    let pointers = new Map();
    let lastSingle = null;
    let lastPinchDist = null;
    let lastPinchAngle = null;
    let lastTapTime = 0;
    let isRightMouse = false;

    const getTwo = () => Array.from(pointers.values()).slice(0, 2);

    el.addEventListener('pointerdown', (e) => {
      if (!this.isActive) return;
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
      if (!this.isActive || !pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 1 && lastSingle) {
        const dx = e.clientX - lastSingle.x;
        const dy = e.clientY - lastSingle.y;
        lastSingle = { x: e.clientX, y: e.clientY };

        if (isRightMouse || e.shiftKey) {
          this.targetRotY += dx * 0.012;
        } else {
          // Move dancer smoothly in camera plane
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
        if (!this.isActive) return;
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
  }

  _startLoop() {
    if (this.rafId) return;
    const tick = () => {
      if (!this.isActive) return;
      this.rafId = requestAnimationFrame(tick);

      const dt = Math.min(this.clock.getDelta(), 0.05);

      if (this.dancer?.mixer && !this.isPaused) {
        this.dancer.mixer.update(dt * this.speed);
      }

      // Smooth damped transform updates
      const lerpFactor = Math.min(1, dt * 12);
      this.dancerPos.lerp(this.targetPos, lerpFactor);
      this.currentScale = THREE.MathUtils.lerp(this.currentScale, this.targetScale, lerpFactor);
      this.currentRotY = THREE.MathUtils.lerp(this.currentRotY, this.targetRotY, lerpFactor);

      this.anchorGroup.position.copy(this.dancerPos);
      this.anchorGroup.scale.setScalar(this.currentScale);
      this.anchorGroup.rotation.y = this.currentRotY;

      // Subtle gyroscope parallax
      const targetCamX = this.gyroEnabled ? Math.sin(this.gyroOffset.x) * 0.75 : 0;
      const targetCamY = 0.18 + (this.gyroEnabled ? this.gyroOffset.y * 0.45 : 0);
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetCamX, Math.min(1, dt * 7));
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, targetCamY, Math.min(1, dt * 7));
      this.camera.lookAt(0, 0.08, 0);

      if (this.stageFX) {
        const pulse = this.audio ? this.audio.getBeatPulse() : 0;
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

  /**
   * Captures a high-res composite AR photo (live camera + 3D dancer overlay).
   */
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
      // Cover-crop camera video frame cleanly to match CSS object-fit: cover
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

    // Subtle stylish watermark
    const pad = Math.round(outW * 0.035);
    const fontSize = Math.max(18, Math.round(outW * 0.026));
    ctx.save();
    ctx.font = `600 ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 8;
    ctx.textAlign = 'right';
    ctx.fillText('AR 实景三维热舞', outW - pad, outH - pad);
    ctx.restore();

    return out.toDataURL('image/png');
  }
}
