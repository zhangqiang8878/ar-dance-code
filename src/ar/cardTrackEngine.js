import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { loadDancerModel, createStageFX } from './dancerLoader.js';

const ZERO_MATRIX = new THREE.Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1);

export class CardTrackEngine {
  constructor({ container, audio, onStateChange }) {
    this.container = container;
    this.audio = audio;
    this.onStateChange = onStateChange || (() => {});

    this.isActive = false;
    this.isPaused = false;
    this.speed = 1.0;
    this.fxEnabled = true;
    this.poseMode = 'flat'; // 'flat' (card on table) | 'vertical' (card on PC monitor)

    this.videoEl = null;
    this.stream = null;
    this.controller = null;
    this.postMatrix = null;
    this.targetVisible = false;
    this.popProgress = 0;

    this.dancer = null;
    this.stageFX = null;
    this.currentModelUrl = './models/dancer.glb';
    this.rafId = null;
    this.clock = new THREE.Clock();

    this._initScene();
    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);

    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.domElement.className = 'card-ar-canvas';
    this.renderer.domElement.style.display = 'none';
    this.container.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.scene.add(new THREE.HemisphereLight(0xfff4f8, 0x2a224a, 1.15));

    const key = new THREE.DirectionalLight(0xfff6eb, 1.85);
    key.position.set(1.5, 3.0, 2.5);
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x38e8ff, 0.75);
    rim.position.set(-2.0, 1.5, -1.5);
    this.scene.add(rim);

    // MindAR anchor group driven directly by worldMatrix * postMatrix
    this.anchorGroup = new THREE.Group();
    this.anchorGroup.visible = false;
    this.anchorGroup.matrixAutoUpdate = false;
    this.scene.add(this.anchorGroup);

    // Pose adapter group handles flat-table vs vertical-screen orientation cleanly
    this.poseGroup = new THREE.Group();
    this.anchorGroup.add(this.poseGroup);

    this.stageFX = createStageFX({ radius: 0.44 });
    this.poseGroup.add(this.stageFX.group);

    this._applyPoseMode();
  }

  _applyPoseMode() {
    if (this.poseMode === 'flat') {
      // Card lying flat on table: +Z points UP, so rotate +90deg around X
      this.poseGroup.rotation.set(Math.PI / 2, 0, 0);
      this.poseGroup.position.set(0, 0, 0);
    } else {
      // Card standing upright on PC screen: +Y points UP, +Z points toward viewer
      this.poseGroup.rotation.set(0, 0, 0);
      this.poseGroup.position.set(0, -0.58, 0.12);
    }
  }

  setPoseMode(mode) {
    this.poseMode = mode === 'vertical' ? 'vertical' : 'flat';
    this._applyPoseMode();
    return this.poseMode;
  }

  setModelUrl(url) {
    this.currentModelUrl = url;
    if (this.isActive) {
      this._loadDancer(url).catch(() => {});
    }
  }

  switchDance(index) {
    if (!this.dancer) return -1;
    return this.dancer.switchDance(index);
  }

  async _loadDancer(url) {
    const loaded = await loadDancerModel(url, { targetHeight: 1.18 });
    if (this.dancer) {
      this.poseGroup.remove(this.dancer.root);
      this.dancer.dispose();
    }
    this.dancer = loaded;
    this.poseGroup.add(this.dancer.root);
  }

  async activate(modelUrl) {
    if (modelUrl) this.currentModelUrl = modelUrl;
    this.isActive = true;
    this.targetVisible = false;
    this.popProgress = 0;
    this.anchorGroup.visible = false;

    this.onStateChange('loading', '正在加载 AR 卡片识别引擎与追踪数据...');

    try {
      // Lazily load self-hosted MindAR image controller (zero external CDN!)
      const mindarModuleUrl = new URL('./vendor/mindar/mindar-image.prod.js', window.location.href).href;
      const [{ Controller }] = await Promise.all([
        import(/* @vite-ignore */ mindarModuleUrl),
        this.dancer ? Promise.resolve() : this._loadDancer(this.currentModelUrl),
      ]);

      if (!this.isActive) return;

      await this._startCamera();
      if (!this.isActive) {
        this._cleanupCamera();
        return;
      }

      const targetUrl = new URL('./targets/ar-card.mind', window.location.href).href;

      this.controller = new Controller({
        inputWidth: this.videoEl.videoWidth,
        inputHeight: this.videoEl.videoHeight,
        filterMinCF: 0.0008,
        filterBeta: 0.008,
        warmupTolerance: 3,
        missTolerance: 6,
        maxTrack: 1,
        onUpdate: (data) => {
          if (!this.isActive || data.type !== 'updateMatrix') return;
          const { targetIndex, worldMatrix } = data;
          if (targetIndex !== 0) return;

          if (worldMatrix !== null) {
            const mat = new THREE.Matrix4();
            mat.elements = [...worldMatrix];
            if (this.postMatrix) {
              mat.multiply(this.postMatrix);
            }
            this.anchorGroup.matrix.copy(mat);
            this.anchorGroup.visible = true;

            if (!this.targetVisible) {
              this.targetVisible = true;
              this.popProgress = 0.01;
              this.onStateChange('tracking', '已锁定 AR 追踪卡片！3D 舞者已就位');
            }
          } else {
            this.anchorGroup.visible = false;
            this.anchorGroup.matrix.copy(ZERO_MATRIX);
            if (this.targetVisible) {
              this.targetVisible = false;
              this.onStateChange('scanning', '请将镜头对准 AR 追踪卡片');
            }
          }
        },
      });

      const { dimensions } = await this.controller.addImageTargets(targetUrl);
      if (!this.isActive) {
        this.deactivate();
        return;
      }

      const [tw, th] = dimensions[0];
      const pos = new THREE.Vector3(tw / 2, tw / 2 + (th - tw) / 2, 0);
      const quat = new THREE.Quaternion();
      const scale = new THREE.Vector3(tw, tw, tw);
      this.postMatrix = new THREE.Matrix4().compose(pos, quat, scale);

      this.renderer.domElement.style.display = 'block';
      this.resize();

      await this.controller.dummyRun(this.videoEl);
      if (!this.isActive) {
        this.deactivate();
        return;
      }

      this.controller.processVideo(this.videoEl);
      this.clock.getDelta();
      this._startLoop();
      this.onStateChange('scanning', '请将镜头对准 AR 追踪卡片（支持打印版或电脑屏幕显示）');
    } catch (err) {
      console.error('[CardTrackEngine] Failed to start:', err);
      this.deactivate();
      this.onStateChange('error', '无法启动卡片追踪：请确认已开启摄像头权限并使用 HTTPS 访问');
    }
  }

  async _startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Camera API unsupported');
    }

    const video = document.createElement('video');
    video.setAttribute('autoplay', '');
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.muted = true;
    video.playsInline = true;
    video.className = 'card-ar-video';
    this.container.insertBefore(video, this.renderer.domElement);
    this.videoEl = video;

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    }

    this.stream = stream;
    video.srcObject = stream;

    await new Promise((resolve, reject) => {
      video.onloadedmetadata = () => {
        video.setAttribute('width', String(video.videoWidth));
        video.setAttribute('height', String(video.videoHeight));
        video.play().then(resolve).catch(resolve);
      };
      video.onerror = reject;
    });
  }

  _cleanupCamera() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
      this.videoEl.remove();
      this.videoEl = null;
    }
  }

  deactivate() {
    this.isActive = false;
    this.targetVisible = false;
    this._stopLoop();

    if (this.controller) {
      try {
        this.controller.stopProcessVideo();
      } catch {}
      this.controller = null;
    }

    this._cleanupCamera();
    this.anchorGroup.visible = false;
    this.renderer.domElement.style.display = 'none';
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

  resize() {
    if (!this.isActive || !this.videoEl || !this.controller) return;

    const cw = this.container.clientWidth || window.innerWidth;
    const ch = this.container.clientHeight || window.innerHeight;
    const vw = this.videoEl.videoWidth;
    const vh = this.videoEl.videoHeight;
    if (!vw || !vh) return;

    this.videoEl.setAttribute('width', String(vw));
    this.videoEl.setAttribute('height', String(vh));

    const videoRatio = vw / vh;
    const containerRatio = cw / ch;
    let dispW, dispH;
    if (videoRatio > containerRatio) {
      dispH = ch;
      dispW = dispH * videoRatio;
    } else {
      dispW = cw;
      dispH = dispW / videoRatio;
    }

    const proj = this.controller.getProjectionMatrix();
    const inputRatio = this.controller.inputWidth / this.controller.inputHeight;
    const scaleFactor =
      inputRatio > containerRatio ? vw / this.controller.inputWidth : vh / this.controller.inputHeight;

    let visibleH;
    if (inputRatio > containerRatio) {
      visibleH = ch * scaleFactor;
    } else {
      visibleH = (cw / this.controller.inputWidth) * this.controller.inputHeight * scaleFactor;
    }

    const fovScale = ch / visibleH;
    const fov = (2 * Math.atan((1 / proj[5]) * fovScale) * 180) / Math.PI;
    const near = proj[14] / (proj[10] - 1);
    const far = proj[14] / (proj[10] + 1);

    this.camera.fov = fov;
    this.camera.near = near;
    this.camera.far = far;
    this.camera.aspect = cw / ch;
    this.camera.updateProjectionMatrix();

    this.videoEl.style.top = `${-(dispH - ch) / 2}px`;
    this.videoEl.style.left = `${-(dispW - cw) / 2}px`;
    this.videoEl.style.width = `${dispW}px`;
    this.videoEl.style.height = `${dispH}px`;

    this.renderer.setSize(cw, ch);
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

      if (this.targetVisible && this.popProgress < 1) {
        this.popProgress = Math.min(1, this.popProgress + dt * 3.8);
        // Smooth elastic ease-out
        const ease = 1 - Math.pow(1 - this.popProgress, 3);
        this.poseGroup.scale.setScalar(Math.max(0.05, ease));
      }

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

  capturePhoto() {
    if (!this.isActive) return null;
    this.renderer.render(this.scene, this.camera);
    const glCanvas = this.renderer.domElement;
    const out = document.createElement('canvas');
    out.width = glCanvas.width;
    out.height = glCanvas.height;
    const ctx = out.getContext('2d');

    if (this.videoEl && this.videoEl.videoWidth > 0) {
      const vw = this.videoEl.videoWidth;
      const vh = this.videoEl.videoHeight;
      const vr = vw / vh;
      const cr = out.width / out.height;
      let sx = 0,
        sy = 0,
        sw = vw,
        sh = vh;
      if (vr > cr) {
        sw = vh * cr;
        sx = (vw - sw) / 2;
      } else {
        sh = vw / cr;
        sy = (vh - sh) / 2;
      }
      ctx.drawImage(this.videoEl, sx, sy, sw, sh, 0, 0, out.width, out.height);
    }

    ctx.drawImage(glCanvas, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  }
}
