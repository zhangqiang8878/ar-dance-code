import * as THREE from 'three';

/**
 * Lazy-loaded On-Device AI Person Segmentation Engine (MediaPipe Selfie Segmenter).
 * Self-hosted in ./vendor/mediapipe/ (zero external CDN). Turns ANY arbitrary-background
 * real-person or AI-generated dancing video into a smooth transparent AR hologram!
 */
export class AiPersonMatte {
  constructor() {
    this.segmenter = null;
    this.loadingPromise = null;
    this.ready = false;
    this.failed = false;

    this.maskWidth = 256;
    this.maskHeight = 256;
    this.maskBytes = new Uint8Array(this.maskWidth * this.maskHeight * 4);
    this.maskBytes.fill(255); // Opaque fallback until first inference frame completes

    this.prevAlpha = null;
    this.lastRunMs = 0;
    this.lastVideoTime = -1;

    this.texture = new THREE.DataTexture(
      this.maskBytes,
      this.maskWidth,
      this.maskHeight,
      THREE.RGBAFormat
    );
    this.texture.flipY = true;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.needsUpdate = true;
  }

  async ensureLoaded(onStatus) {
    if (this.ready && this.segmenter) return true;
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = (async () => {
      try {
        onStatus?.('正在加载本地 AI 人像抠图引擎...');
        const bundleUrl = new URL('./vendor/mediapipe/vision_bundle.mjs', window.location.href).href;
        const wasmRoot = new URL('./vendor/mediapipe/wasm', window.location.href).href;
        const modelUrl = new URL('./vendor/mediapipe/selfie_segmenter.tflite', window.location.href).href;

        const { FilesetResolver, ImageSegmenter } = await import(/* @vite-ignore */ bundleUrl);
        const vision = await FilesetResolver.forVisionTasks(wasmRoot);

        // Try GPU delegate first for mobile speed, gracefully fall back to CPU delegate
        let seg = null;
        try {
          seg = await ImageSegmenter.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: modelUrl,
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          });
        } catch {
          seg = await ImageSegmenter.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: modelUrl,
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          });
        }

        this.segmenter = seg;
        this.ready = true;
        this.failed = false;
        this.lastVideoTime = -1;
        onStatus?.('AI 智能人像抠图已就绪！');
        return true;
      } catch (err) {
        console.error('[AiPersonMatte] Failed to initialize MediaPipe ImageSegmenter:', err);
        this.failed = true;
        this.ready = false;
        onStatus?.('AI 抠像引擎初始化失败，请切换为绿幕/黑底模式');
        return false;
      } finally {
        this.loadingPromise = null;
      }
    })();

    return this.loadingPromise;
  }

  resetTemporalBuffer() {
    this.prevAlpha = null;
    this.lastVideoTime = -1;
  }

  /**
   * Runs neural person segmentation on the current video frame (~20-24 FPS)
   * and uploads a temporally smoothed alpha mask into `this.texture`.
   */
  update(videoEl, time = videoEl?.currentTime) {
    if (!this.ready || !this.segmenter || !videoEl || videoEl.readyState < 2 || !(videoEl.videoWidth || videoEl.width)) {
      return;
    }

    const now = performance.now();
    // Run at ~20-24Hz to keep phone cool & WebGL at smooth 60fps
    if (now - this.lastRunMs < 42) return;
    if (time === this.lastVideoTime && this.prevAlpha) return;

    this.lastRunMs = now;
    this.lastVideoTime = time;

    let result = null;
    try {
      result = this.segmenter.segmentForVideo(videoEl, now);
      const masks = result?.confidenceMasks;
      if (!masks || !masks.length) return;

      // selfie_segmenter outputs [background, person] or [person]
      const personMask = masks.length > 1 ? masks[1] : masks[0];
      const mw = personMask.width;
      const mh = personMask.height;
      const floats = personMask.getAsFloat32Array();
      if (!floats || !floats.length) return;

      // Resize DataTexture if mask dimensions changed
      if (mw !== this.maskWidth || mh !== this.maskHeight) {
        this.maskWidth = mw;
        this.maskHeight = mh;
        this.maskBytes = new Uint8Array(mw * mh * 4);
        this.prevAlpha = null;
        this.texture.dispose();
        this.texture = new THREE.DataTexture(this.maskBytes, mw, mh, THREE.RGBAFormat);
        this.texture.flipY = true;
        this.texture.minFilter = THREE.LinearFilter;
        this.texture.magFilter = THREE.LinearFilter;
        this.texture.wrapS = THREE.ClampToEdgeWrapping;
        this.texture.wrapT = THREE.ClampToEdgeWrapping;
      }

      const len = mw * mh;
      if (!this.prevAlpha || this.prevAlpha.length !== len) {
        this.prevAlpha = new Float32Array(len);
        for (let i = 0; i < len; i++) {
          const v = Math.max(0, Math.min(1, floats[i]));
          this.prevAlpha[i] = v;
          const b = Math.round(v * 255);
          const p = i * 4;
          this.maskBytes[p] = b;
          this.maskBytes[p + 1] = b;
          this.maskBytes[p + 2] = b;
          this.maskBytes[p + 3] = 255;
        }
      } else {
        // Gentle temporal smoothing reduces frame-to-frame edge jitter around fingers & hair
        for (let i = 0; i < len; i++) {
          const raw = Math.max(0, Math.min(1, floats[i]));
          const smoothed = this.prevAlpha[i] * 0.3 + raw * 0.7;
          this.prevAlpha[i] = smoothed;
          const b = Math.round(smoothed * 255);
          const p = i * 4;
          this.maskBytes[p] = b;
          this.maskBytes[p + 1] = b;
          this.maskBytes[p + 2] = b;
          this.maskBytes[p + 3] = 255;
        }
      }

      this.texture.needsUpdate = true;
    } catch (err) {
      console.warn('[AiPersonMatte] frame segmentation skipped:', err?.message || err);
    } finally {
      try {
        result?.close?.();
      } catch {}
    }
  }
}
