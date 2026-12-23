import { TextureStability } from './placement.js';

export class VisualPlaneScanner {
  constructor({ overlayCanvas }) {
    this.overlayCanvas = overlayCanvas;
    this.overlayCtx = overlayCanvas.getContext('2d');

    // Compact CV working buffer (~0.6ms per frame on mobile)
    this.cw = 160;
    this.ch = 120;
    this.workCanvas = document.createElement('canvas');
    this.workCanvas.width = this.cw;
    this.workCanvas.height = this.ch;
    this.workCtx = this.workCanvas.getContext('2d', { willReadFrequently: true });

    this.prevGray = null;
    this.prevFeatures = [];
    this.features = [];

    this.state = 'idle'; // 'idle' | 'scanning' | 'locked'
    this.progress = 0; // 0..1
    this.stability = new TextureStability();
    this.lastProcessTime = 0;
    this.planeCentroid = { x: 0.5, y: 0.68 }; // Normalized screen coords [0..1]
    this.smoothedCentroid = { x: 0.5, y: 0.68 };
    this.lockFlash = 0;

    // Post-lock visual optical-flow drift offset (normalized)
    this.flowDelta = { dx: 0, dy: 0 };
    this.lastFlowQuality = 0;
  }

  startScan() {
    this.state = 'scanning';
    this.progress = 0;
    this.stability.reset();
    this.frameTime = null;
    this.lastProcessTime = 0;
    this.prevGray = null;
    this.prevFeatures = [];
    this.features = [];
    this.planeCentroid = { x: 0.5, y: 0.68 };
    this.smoothedCentroid = { x: 0.5, y: 0.68 };
    this.flowDelta = { dx: 0, dy: 0 };
    this.lockFlash = 0;
    this.clearOverlay();
  }

  stop() {
    this.state = 'idle';
    this.prevGray = null;
    this.features = [];
    this.prevFeatures = [];
    this.clearOverlay();
  }

  clearOverlay() {
    if (!this.overlayCanvas || !this.overlayCtx) return;
    this.overlayCtx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
  }

  resize(width, height) {
    if (!this.overlayCanvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.overlayCanvas.width = Math.max(1, Math.floor(width * dpr));
    this.overlayCanvas.height = Math.max(1, Math.floor(height * dpr));
  }

  /**
   * Processes a live camera video frame.
   * Returns { state, progress, featureCount, planeCentroid, justLocked, flowDelta }
   */
  update(videoEl, { mirrored = false, allowAuto = true } = {}) {
    const now = performance.now();
    const result = {
      state: this.state,
      progress: this.progress,
      featureCount: this.features.length,
      planeCentroid: this.smoothedCentroid,
      justLocked: false,
      flowDelta: { dx: 0, dy: 0 },
    };

    if (this.state === 'idle' || !videoEl || videoEl.readyState < 2 || !videoEl.videoWidth) {
      return result;
    }

    // Run CV analysis at ~18 Hz during scan, ~15 Hz during locked tracking
    const interval = this.state === 'scanning' ? 52 : 66;
    if (now - this.lastProcessTime < interval || this.frameTime === videoEl.currentTime) {
      if (this.state === 'scanning' || this.lockFlash > 0) {
        this._renderOverlay(now, mirrored);
      }
      return result;
    }
    const dtSec = this.lastProcessTime ? Math.min(0.2, (now - this.lastProcessTime) / 1000) : 0.055;
    this.lastProcessTime = now;
    this.frameTime = videoEl.currentTime;

    // 1. Sample grayscale camera frame
    const gray = this._captureGrayscale(videoEl);

    // 2. Detect real visual corner features on the lower plane region (table/floor)
    const detected = this._detectSurfaceCorners(gray);

    // 3. Estimate rigid-plane optical flow from previous frame
    let inlierRatio = 0;
    let medDx = 0;
    let medDy = 0;
    let trackedCount = 0;

    if (this.prevGray && this.prevFeatures.length >= 4) {
      const flow = this._trackFeatures(this.prevGray, gray, this.prevFeatures);
      inlierRatio = flow.inlierRatio;
      medDx = flow.medDx;
      medDy = flow.medDy;
      trackedCount = flow.trackedCount;
    }

    this.prevGray = gray;
    this.prevFeatures = detected;
    this.features = detected;
    this.lastFlowQuality = inlierRatio;

    if (this.state === 'scanning') {
      // Update weighted centroid of lower-plane features (clamped to comfortable lower-center band)
      if (detected.length >= 6) {
        let sumX = 0;
        let sumY = 0;
        let sumW = 0;
        for (const f of detected) {
          const w = f.score;
          sumX += (f.x / this.cw) * w;
          sumY += (f.y / this.ch) * w;
          sumW += w;
        }
        if (sumW > 0) {
          const rawX = mirrored ? 1 - sumX / sumW : sumX / sumW;
          const rawY = sumY / sumW;
          this.planeCentroid.x = Math.max(0.32, Math.min(0.68, rawX));
          this.planeCentroid.y = Math.max(0.56, Math.min(0.76, rawY));
        }
      }

      this.smoothedCentroid.x += (this.planeCentroid.x - this.smoothedCentroid.x) * 0.22;
      this.smoothedCentroid.y += (this.planeCentroid.y - this.smoothedCentroid.y) * 0.22;

      this.progress = this.stability.sample(now, detected, this.cw, this.ch,
        trackedCount, inlierRatio, Math.hypot(medDx, medDy), allowAuto);
      if (this.progress === 1) {
        this.state = 'locked';
        this.lockFlash = 1.0;
        result.justLocked = true;
      }

      this._renderOverlay(now, mirrored);
    } else if (this.state === 'locked') {
      // Smooth low-power visual surface anchoring via optical flow
      if (trackedCount >= 6 && inlierRatio >= 0.5 && Math.hypot(medDx, medDy) < 7.5) {
        const sign = mirrored ? -1 : 1;
        this.flowDelta = {
          dx: (medDx / this.cw) * sign,
          dy: medDy / this.ch,
        };
        result.flowDelta = this.flowDelta;
      } else {
        this.flowDelta = { dx: 0, dy: 0 };
      }

      if (this.lockFlash > 0) {
        this.lockFlash = Math.max(0, this.lockFlash - dtSec * 2.2);
        this._renderOverlay(now, mirrored);
      } else {
        this.clearOverlay();
      }
    }

    result.state = this.state;
    result.progress = this.progress;
    result.featureCount = this.features.length;
    result.planeCentroid = this.smoothedCentroid;
    return result;
  }

  _captureGrayscale(videoEl) {
    const { cw, ch, workCtx } = this;
    // Match object-fit: cover cropping so feature coords align with visible screen!
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const displayW = this.overlayCanvas.clientWidth || window.innerWidth;
    const displayH = this.overlayCanvas.clientHeight || window.innerHeight;
    const vr = vw / vh;
    const dr = displayW / displayH;

    let sx = 0,
      sy = 0,
      sw = vw,
      sh = vh;
    if (vr > dr) {
      sw = vh * dr;
      sx = (vw - sw) / 2;
    } else {
      sh = vw / dr;
      sy = (vh - sh) / 2;
    }

    workCtx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, cw, ch);
    const rgba = workCtx.getImageData(0, 0, cw, ch).data;
    const gray = new Uint8Array(cw * ch);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }
    let sum = 0;
    for (let i = 0; i < gray.length; i += 16) sum += gray[i];
    this.brightness = sum * 16 / gray.length;
    return gray;
  }

  /**
   * Grid-distributed Harris/Shi-Tomasi style corner detector focused on the lower
   * 65% of the view where horizontal floors, desks, and tabletops reside.
   */
  _detectSurfaceCorners(gray) {
    const { cw, ch } = this;
    const yStart = Math.floor(ch * 0.34);
    const yEnd = Math.floor(ch * 0.92);
    const xStart = Math.floor(cw * 0.08);
    const xEnd = Math.floor(cw * 0.92);

    const cols = 10;
    const rows = 6;
    const cellW = Math.max(4, Math.floor((xEnd - xStart) / cols));
    const cellH = Math.max(4, Math.floor((yEnd - yStart) / rows));
    const features = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const bx0 = xStart + c * cellW;
        const by0 = yStart + r * cellH;
        const bx1 = Math.min(xEnd - 2, bx0 + cellW);
        const by1 = Math.min(yEnd - 2, by0 + cellH);

        let bestScore = 0;
        let bestX = -1;
        let bestY = -1;

        for (let y = by0 + 2; y < by1; y += 2) {
          const rowIdx = y * cw;
          for (let x = bx0 + 2; x < bx1; x += 2) {
            const idx = rowIdx + x;
            // Structure tensor approximation on 3x3 cross
            const gx = gray[idx + 1] - gray[idx - 1];
            const gy = gray[idx + cw] - gray[idx - cw];
            const gx2 = gray[idx + cw + 1] - gray[idx + cw - 1];
            const gy2 = gray[idx + cw + 1] - gray[idx - cw + 1];

            const ax = Math.abs(gx) + Math.abs(gx2);
            const ay = Math.abs(gy) + Math.abs(gy2);
            // Corner fires strongly ONLY when BOTH horizontal and vertical gradients exist
            const corner = Math.min(ax, ay) * (ax + ay);
            if (corner > bestScore) {
              bestScore = corner;
              bestX = x;
              bestY = y;
            }
          }
        }

        if (bestScore > 650 && bestX >= 0) {
          features.push({ x: bestX, y: bestY, score: bestScore });
        }
      }
    }

    return features;
  }

  /**
   * Sparse 5x5 SAD block matching + median-deviation inlier filter for rigid planar flow.
   */
  _trackFeatures(prevGray, currGray, prevFeatures) {
    const { cw, ch } = this;
    const radius = 2; // 5x5 patch
    const search = 5; // +-5 px search window
    const displacements = [];

    const maxSample = Math.min(prevFeatures.length, 28);
    for (let i = 0; i < maxSample; i++) {
      const f = prevFeatures[i];
      if (f.x < search + radius + 1 || f.x >= cw - search - radius - 1) continue;
      if (f.y < search + radius + 1 || f.y >= ch - search - radius - 1) continue;

      let bestSad = Infinity;
      let bestDx = 0;
      let bestDy = 0;

      for (let dy = -search; dy <= search; dy += 1) {
        for (let dx = -search; dx <= search; dx += 1) {
          let sad = 0;
          for (let py = -radius; py <= radius; py++) {
            const pRow = (f.y + py) * cw + f.x;
            const cRow = (f.y + dy + py) * cw + (f.x + dx);
            for (let px = -radius; px <= radius; px++) {
              sad += Math.abs(prevGray[pRow + px] - currGray[cRow + px]);
            }
          }
          if (sad < bestSad || (sad === bestSad && dx * dx + dy * dy < bestDx * bestDx + bestDy * bestDy)) {
            bestSad = sad;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }

      // Accept patch match if average per-pixel luminance error < 16
      if (bestSad < 25 * 16) {
        displacements.push({ dx: bestDx, dy: bestDy });
      }
    }

    if (displacements.length < 4) {
      return { trackedCount: displacements.length, inlierRatio: 0, medDx: 0, medDy: 0 };
    }

    const dxs = displacements.map((d) => d.dx).sort((a, b) => a - b);
    const dys = displacements.map((d) => d.dy).sort((a, b) => a - b);
    const mid = Math.floor(displacements.length / 2);
    const medDx = dxs[mid];
    const medDy = dys[mid];

    let inliers = 0;
    for (const d of displacements) {
      if (Math.hypot(d.dx - medDx, d.dy - medDy) <= 2.2) {
        inliers++;
      }
    }

    return {
      trackedCount: displacements.length,
      inlierRatio: inliers / displacements.length,
      medDx,
      medDy,
    };
  }

  /**
   * Draws real detected surface feature points, planar triangulation mesh,
   * and an animated perspective plane-lock reticle directly over the camera view.
   */
  _renderOverlay(now, mirrored) {
    const ctx = this.overlayCtx;
    const W = this.overlayCanvas.width;
    const H = this.overlayCanvas.height;
    ctx.clearRect(0, 0, W, H);

    const alpha = this.state === 'scanning' ? 1 : this.lockFlash;
    if (alpha <= 0.01) return;

    ctx.save();
    ctx.globalAlpha = alpha;

    // 1. Project real visual feature points to canvas pixels
    const pts = this.features.map((f) => ({
      x: ((mirrored ? this.cw - f.x : f.x) / this.cw) * W,
      y: (f.y / this.ch) * H,
      score: f.score,
    }));

    // 2. Draw subtle AR planar mesh lines linking nearby detected coplanar points
    const maxDist = Math.min(W, H) * 0.24;
    ctx.lineWidth = Math.max(1, W * 0.0018);
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
        if (d < maxDist && d > 18) {
          const lineOp = (1 - d / maxDist) * 0.34;
          ctx.strokeStyle = `rgba(56, 232, 255, ${lineOp.toFixed(2)})`;
          ctx.beginPath();
          ctx.moveTo(pts[i].x, pts[i].y);
          ctx.lineTo(pts[j].x, pts[j].y);
          ctx.stroke();
        }
      }
    }

    // 3. Draw detected image corners.
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.008);
    for (const p of pts) {
      const r = Math.max(3, W * 0.0065) * (0.85 + 0.25 * pulse);
      ctx.fillStyle = 'rgba(255, 209, 102, 0.92)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 0.65, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(56, 232, 255, 0.85)';
      ctx.lineWidth = Math.max(1.2, W * 0.0022);
      ctx.beginPath();
      ctx.moveTo(p.x - r * 1.4, p.y);
      ctx.lineTo(p.x + r * 1.4, p.y);
      ctx.moveTo(p.x, p.y - r * 1.4);
      ctx.lineTo(p.x, p.y + r * 1.4);
      ctx.stroke();
    }

    ctx.restore();
  }
}
