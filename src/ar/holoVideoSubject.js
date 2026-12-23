import * as THREE from 'three';
import { createHoloVideoMaterial, createHoloBaseFX } from './holoVideoShader.js';
import { AiPersonMatte } from './aiPersonMatte.js';

const KEY_MODE_IDS = {
  green: 0,
  blue: 1,
  black: 2,
  alphaSplit: 3,
  ai: 4,
};

const DEFAULT_KEY_PRESETS = {
  green: { color: [0.26, 0.96, 0.08], similarity: 0.36, smoothness: 0.11, spill: 0.72 },
  blue: { color: [0.08, 0.24, 0.92], similarity: 0.36, smoothness: 0.11, spill: 0.72 },
  black: { color: [0.0, 0.0, 0.0], similarity: 0.24, smoothness: 0.14, spill: 0.0 },
  alphaSplit: { color: [0.0, 0.0, 0.0], similarity: 0.35, smoothness: 0.08, spill: 0.0 },
  ai: { color: [0.0, 0.0, 0.0], similarity: 0.48, smoothness: 0.18, spill: 0.0 },
};

export class HoloVideoSubject {
  constructor({ targetHeight = 1.66, onStatus } = {}) {
    this.targetHeight = targetHeight;
    this.onStatus = onStatus || (() => {});

    this.group = new THREE.Group();
    this.group.name = 'HoloVideoSubject';
    this.group.visible = false;

    this.keyMode = 'green';
    this.paused = false;
    this.speed = 1.0;
    this.muted = true;
    this.fxEnabled = true;
    this.holoStyle = 0.0;
    this.bottomFade = 0.16;
    this.loaded = false;
    this.currentUrl = null;
    this.isDefaultDemo = true;

    // Hidden inline <video> attached to DOM (never display:none so iOS Safari decodes smoothly)
    this.videoEl = document.createElement('video');
    this.videoEl.crossOrigin = 'anonymous';
    this.videoEl.loop = true;
    this.videoEl.muted = true;
    this.videoEl.playsInline = true;
    this.videoEl.setAttribute('playsinline', '');
    this.videoEl.setAttribute('webkit-playsinline', '');
    this.videoEl.preload = 'auto';
    this.videoEl.style.cssText =
      'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0.001;pointer-events:none;';
    document.body.appendChild(this.videoEl);

    this.videoTexture = new THREE.VideoTexture(this.videoEl);
    this.videoTexture.minFilter = THREE.LinearFilter;
    this.videoTexture.magFilter = THREE.LinearFilter;
    this.videoTexture.colorSpace = THREE.SRGBColorSpace;
    this.videoTexture.generateMipmaps = false;

    this.aiMatte = new AiPersonMatte();
    this.material = createHoloVideoMaterial(this.videoTexture, this.aiMatte.texture);

    // Standing holographic video quad (bottom aligned cleanly to y = 0)
    const planeGeo = new THREE.PlaneGeometry(1.5, this.targetHeight);
    planeGeo.translate(0, this.targetHeight / 2, 0);
    this.videoMesh = new THREE.Mesh(planeGeo, this.material);
    this.videoMesh.renderOrder = 2;
    this.group.add(this.videoMesh);

    this.baseFX = createHoloBaseFX({ radius: 0.62 });
    this.group.add(this.baseFX.group);
    this.baseFX.setBeamVisible(true, 0.2);

    // Offscreen tiny canvas for auto-calibrating corner green/blue chroma color
    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = 32;
    this.sampleCanvas.height = 32;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
  }

  async loadVideo(url, { isDefaultDemo = false, autoDetectColor = true } = {}) {
    this.currentUrl = url;
    this.isDefaultDemo = isDefaultDemo;
    this.aiMatte.resetTemporalBuffer();

    // Default demo is waist-up (gentle bottom portal fade); user uploads default to full-body (no cut)
    this.setBottomFade(isDefaultDemo ? 0.16 : 0.04);

    return new Promise((resolve, reject) => {
      const v = this.videoEl;
      const cleanup = () => {
        v.removeEventListener('loadeddata', onReady);
        v.removeEventListener('error', onError);
      };

      const onReady = async () => {
        cleanup();
        this.loaded = true;
        this._syncAspect();
        v.playbackRate = this.speed;
        v.muted = this.muted;

        if (!this.paused) {
          try {
            await v.play();
          } catch {
            // If unmuted autoplay blocked, retry muted
            v.muted = true;
            this.muted = true;
            await v.play().catch(() => {});
          }
        }

        if (autoDetectColor && (this.keyMode === 'green' || this.keyMode === 'blue')) {
          setTimeout(() => this.autoSampleKeyColor(), 180);
        }
        resolve({ width: v.videoWidth, height: v.videoHeight, duration: v.duration });
      };

      const onError = () => {
        cleanup();
        reject(new Error('视频解码失败，请确认使用 MP4(H.264) / MOV / WebM 格式'));
      };

      v.addEventListener('loadeddata', onReady, { once: true });
      v.addEventListener('error', onError, { once: true });
      v.src = url;
      v.load();
    });
  }

  _syncAspect() {
    const vw = this.videoEl.videoWidth || 640;
    const vh = this.videoEl.videoHeight || 576;
    // Side-by-side alpha split videos store RGB in the left 50% width
    const effectiveW = this.keyMode === 'alphaSplit' ? vw * 0.5 : vw;
    const aspect = THREE.MathUtils.clamp(effectiveW / vh, 0.35, 2.2);
    const width = this.targetHeight * aspect;

    this.videoMesh.geometry.dispose();
    const geo = new THREE.PlaneGeometry(width, this.targetHeight);
    geo.translate(0, this.targetHeight / 2, 0);
    this.videoMesh.geometry = geo;
  }

  /**
   * Samples the top-left & top-right corners of the video to automatically lock onto
   * the exact green/blue screen backdrop color (handles lime, dark studio green, cyan-blue, etc.).
   */
  autoSampleKeyColor() {
    const v = this.videoEl;
    if (!v || v.readyState < 2 || !v.videoWidth) return;
    try {
      this.sampleCtx.drawImage(v, 0, 0, 32, 32);
      const data = this.sampleCtx.getImageData(0, 0, 32, 32).data;
      const samples = [
        [2, 2],
        [29, 2],
        [2, 10],
        [29, 10],
      ];
      let r = 0,
        g = 0,
        b = 0;
      for (const [x, y] of samples) {
        const idx = (y * 32 + x) * 4;
        r += data[idx];
        g += data[idx + 1];
        b += data[idx + 2];
      }
      r /= samples.length * 255;
      g /= samples.length * 255;
      b /= samples.length * 255;

      // Only apply auto-sampled color if corners genuinely look green/blue!
      if (this.keyMode === 'green' && g > r * 1.15 && g > b * 1.15) {
        this.material.uniforms.uKeyColor.value.setRGB(r, g, b);
      } else if (this.keyMode === 'blue' && b > r * 1.15 && b > g * 1.05) {
        this.material.uniforms.uKeyColor.value.setRGB(r, g, b);
      }
    } catch {}
  }

  async setKeyMode(mode) {
    if (!(mode in KEY_MODE_IDS)) return false;
    this.keyMode = mode;
    const preset = DEFAULT_KEY_PRESETS[mode];

    this.material.uniforms.uKeyMode.value = KEY_MODE_IDS[mode];
    this.material.uniforms.uKeyColor.value.setRGB(...preset.color);
    this.material.uniforms.uSimilarity.value = preset.similarity;
    this.material.uniforms.uSmoothness.value = preset.smoothness;
    this.material.uniforms.uSpill.value = preset.spill;

    this._syncAspect();

    if (mode === 'green' || mode === 'blue') {
      this.autoSampleKeyColor();
    } else if (mode === 'ai') {
      const ok = await this.aiMatte.ensureLoaded(this.onStatus);
      if (ok) {
        this.material.uniforms.uAiMask.value = this.aiMatte.texture;
      }
      return ok;
    }
    return true;
  }

  getShaderParams() {
    const u = this.material.uniforms;
    return {
      keyMode: this.keyMode,
      similarity: u.uSimilarity.value,
      smoothness: u.uSmoothness.value,
      spill: u.uSpill.value,
      bottomFade: u.uBottomFade.value,
      holoStyle: u.uHoloStyle.value,
    };
  }

  setSimilarity(v) {
    this.material.uniforms.uSimilarity.value = THREE.MathUtils.clamp(v, 0.05, 0.8);
  }

  setSmoothness(v) {
    this.material.uniforms.uSmoothness.value = THREE.MathUtils.clamp(v, 0.01, 0.35);
  }

  setSpill(v) {
    this.material.uniforms.uSpill.value = THREE.MathUtils.clamp(v, 0, 1);
  }

  setBottomFade(v) {
    this.bottomFade = THREE.MathUtils.clamp(v, 0, 0.32);
    this.material.uniforms.uBottomFade.value = this.bottomFade;
  }

  setHoloStyle(v) {
    this.holoStyle = THREE.MathUtils.clamp(v, 0, 1);
    this.material.uniforms.uHoloStyle.value = this.holoStyle;
    this.baseFX.setBeamVisible(this.fxEnabled && (this.holoStyle > 0.1 || this.bottomFade > 0.08));
  }

  setFxEnabled(enabled) {
    this.fxEnabled = enabled;
    this.baseFX.setBeamVisible(enabled && (this.holoStyle > 0.1 || this.bottomFade > 0.08));
  }

  setPaused(paused) {
    this.paused = paused;
    if (!this.loaded || !this.group.visible) return;
    if (paused) {
      this.videoEl.pause();
    } else {
      this.videoEl.play().catch(() => {});
    }
  }

  setSpeed(speed) {
    this.speed = speed;
    this.videoEl.playbackRate = speed;
  }

  setMuted(muted) {
    this.muted = muted;
    this.videoEl.muted = muted;
    if (!muted && !this.paused && this.loaded) {
      this.videoEl.play().catch(() => {});
    }
  }

  setVisible(visible) {
    this.group.visible = visible;
    if (!this.loaded) return;
    if (visible && !this.paused) {
      this.videoEl.play().catch(() => {});
    } else if (!visible) {
      this.videoEl.pause();
    }
  }

  update(dt, beatPulse = 0) {
    if (!this.group.visible || !this.loaded) return;

    const u = this.material.uniforms;
    u.uTime.value += dt;
    u.uBeatPulse.value = beatPulse;

    if (this.keyMode === 'ai' && this.aiMatte.ready) {
      this.aiMatte.update(this.videoEl);
      if (u.uAiMask.value !== this.aiMatte.texture) {
        u.uAiMask.value = this.aiMatte.texture;
      }
    }

    this.baseFX.update(dt, beatPulse);
  }
}
