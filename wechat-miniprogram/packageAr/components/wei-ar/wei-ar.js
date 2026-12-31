const { registerWeiXrAssets } = require('../../xr-custom/effects');

registerWeiXrAssets();

const SCAN_TIMEOUT_MS = 2000; // 2 秒平面识别超时 -> 兜底到当前 SLAM 世界坐标前方位置
const PLANE_STABLE_MS = 550; // 平面连续识别稳定 0.55s 提前固定

Component({
  lifetimes: {
    attached() {
      this.scene = null;
      this.xrSystem = null;
      this.arReady = false;
      this.planeVisible = false;
      this.planeFoundSince = 0;
      this.placed = false;
      this.placedFallback = false;
      this.arStartMs = Date.now();
      this.userScale = 1.0;
      this.yawRad = 0;
      this.lastTickMs = Date.now();
    },
    detached() {
      this.scene = null;
      this.arReady = false;
    }
  },

  methods: {
    handleReady({ detail }) {
      this.scene = detail.value;
      this.xrSystem = wx.getXrFrameSystem();
      const scene = this.scene;
      const sys = this.xrSystem;
      try {
        this.cameraTrs = scene.getElementById('camera').getComponent(sys.Transform);
        this.placedTrs = scene.getElementById('placedRoot').getComponent(sys.Transform);
        this.reticleGroupTrs = scene.getElementById('reticleGroup').getComponent(sys.Transform);
      } catch (e) {
        console.error('[WeiAR] Transform init error', e);
      }
    },

    handleARReady() {
      this.arReady = true;
      this.placed = false;
      this.placedFallback = false;
      this.planeVisible = false;
      this.planeFoundSince = 0;
      this.arStartMs = Date.now();
      this.userScale = 1.0;
      if (this.placedTrs) this.placedTrs.visible = false;
      if (this.reticleGroupTrs) this.reticleGroupTrs.visible = true;
      this.emitStatus('ar-ready');
    },

    handleARError({ detail }) {
      const val = detail && detail.value;
      const msg = (val && (val.errMsg || val.message)) || (typeof val === 'string' ? val : '') || 'AR 会话启动失败（可能是摄像头未授权或当前机型不支持 VisionKit 平面追踪）';
      this.arReady = false;
      this.triggerEvent('arstatus', { type: 'ar-error', error: msg });
    },

    handleTrackerSwitch({ detail }) {
      const active = !!detail.value;
      this.planeVisible = active;
      if (active && !this.planeFoundSince) {
        this.planeFoundSince = Date.now();
      } else if (!active) {
        this.planeFoundSince = 0;
      }
    },

    handleTick() {
      const now = Date.now();
      const dt = Math.min(0.1, (now - this.lastTickMs) / 1000);
      this.lastTickMs = now;
      if (!this.scene || !this.arReady || !this.placedTrs) return;

      if (!this.placed) {
        const elapsed = now - this.arStartMs;
        if (this.planeVisible && this.planeFoundSince && now - this.planeFoundSince >= PLANE_STABLE_MS) {
          this.placeAtReticle(false);
        } else if (elapsed >= SCAN_TIMEOUT_MS) {
          this.placeFallbackInWorld();
        }
        return;
      }

      // Smoothly turn flat hologram around its fixed vertical axis so it is never seen edge-on or mirrored;
      // anchor world position and scale never move.
      if (this.cameraTrs) {
        const p = this.placedTrs.worldPosition;
        const c = this.cameraTrs.worldPosition;
        const desired = Math.atan2(c.x - p.x, c.z - p.z);
        let delta = desired - this.yawRad;
        while (delta > Math.PI) delta -= Math.PI * 2;
        while (delta < -Math.PI) delta += Math.PI * 2;
        this.yawRad += delta * (1 - Math.exp(-dt * 10));
        this.placedTrs.rotation.setValue(0, this.yawRad, 0);
      }
    },

    placeAtReticle(fromTap = false) {
      if (!this.scene || !this.arReady || !this.placedTrs) return;
      try {
        this.scene.ar.placeHere('placedRoot', true);
      } catch (e) {
        this.placeFallbackInWorld();
        return;
      }

      if (this.cameraTrs) {
        const p = this.placedTrs.worldPosition;
        const c = this.cameraTrs.worldPosition;
        this.yawRad = Math.atan2(c.x - p.x, c.z - p.z);
      }
      this.placedTrs.rotation.setValue(0, this.yawRad, 0);
      this.placedTrs.scale.setValue(this.userScale, this.userScale, this.userScale);
      this.placedTrs.visible = true;
      this.placed = true;
      this.placedFallback = false;
      if (this.reticleGroupTrs) this.reticleGroupTrs.visible = false;
      this.emitStatus('placed', { fallback: false, fromTap });
    },

    placeFallbackInWorld() {
      if (!this.scene || !this.placedTrs || !this.cameraTrs) return;
      const cam = this.cameraTrs.worldPosition;
      const fwd = this.cameraTrs.worldForward;

      let fx = fwd ? fwd.x : 0;
      let fz = fwd ? fwd.z : -1;
      const len = Math.hypot(fx, fz);
      if (len > 1e-4) {
        fx /= len;
        fz /= len;
      } else {
        fx = 0;
        fz = -1;
      }

      const distance = 2.2;
      const x = cam.x + fx * distance;
      const z = cam.z + fz * distance;
      const y = cam.y - 1.25; // estimated floor height below current camera pose (in SLAM meters)

      this.placedTrs.position.setValue(x, y, z);
      this.yawRad = Math.atan2(cam.x - x, cam.z - z);
      this.placedTrs.rotation.setValue(0, this.yawRad, 0);
      this.placedTrs.scale.setValue(this.userScale, this.userScale, this.userScale);
      this.placedTrs.visible = true;
      this.placed = true;
      this.placedFallback = true;
      if (this.reticleGroupTrs) this.reticleGroupTrs.visible = false;
      this.emitStatus('placed', { fallback: true, fromTap: false });
    },

    tapPlace() {
      if (!this.arReady) return;
      if (this.planeVisible) {
        this.placeAtReticle(true);
      } else {
        this.placeFallbackInWorld();
      }
    },

    rescan() {
      if (!this.arReady) return;
      this.placed = false;
      this.placedFallback = false;
      this.planeFoundSince = 0;
      this.planeVisible = false;
      this.arStartMs = Date.now();
      this.userScale = 1.0;
      if (this.placedTrs) this.placedTrs.visible = false;
      if (this.reticleGroupTrs) this.reticleGroupTrs.visible = true;
      this.emitStatus('scanning');
    },

    adjustScale(factor) {
      this.userScale = Math.max(0.4, Math.min(2.2, this.userScale * factor));
      if (this.placedTrs && this.placed) {
        this.placedTrs.scale.setValue(this.userScale, this.userScale, this.userScale);
      }
    },

    getScanSnapshot() {
      const elapsed = this.arStartMs ? Date.now() - this.arStartMs : 0;
      return {
        arReady: this.arReady,
        planeVisible: this.planeVisible,
        placed: this.placed,
        progress: Math.max(0, Math.min(1, elapsed / SCAN_TIMEOUT_MS)),
      };
    },

    emitStatus(type, extra = {}) {
      this.triggerEvent('arstatus', Object.assign({ type, placed: this.placed }, extra));
    },
  },
});
