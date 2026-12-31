/**
 * PhysicalAnchorTracker
 *
 * Anchors a subject to a REAL, trackable cluster of features on a physical surface.
 * Uses a fixed pool of lock-time grayscale templates (zero template drift) and rigid
 * model-guided position updates (median displacement + least-squares scale, outliers
 * filtered by displacement consistency) so landmarks never drift apart or collapse.
 *
 * - Refuses to lock on featureless surfaces (blank wall / solid color).
 * - Reports 'lost' when tracking drops beyond grace period; never snaps to screen center.
 * - Core grayscale methods are DOM-free and unit-testable.
 */

function median(arr) {
  if (!arr.length) return 0;
  const a = arr.slice().sort((x, y) => x - y);
  const mid = a.length >> 1;
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) * 0.5;
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export class PhysicalAnchorTracker {
  constructor({ cw = 120, ch = 240, maxLandmarks = 24 } = {}) {
    this.cw = Math.round(cw);
    this.ch = Math.round(ch);
    this.maxLandmarks = maxLandmarks;

    this.workCanvas = null;
    this.workCtx = null;
    this.gray = new Uint8Array(this.cw * this.ch);

    this.state = 'idle'; // 'idle' | 'scanning' | 'anchored' | 'lost'
    this.scanStartedAt = 0;
    this.lastScanSampleMs = 0;
    this._lastPoolInitMs = 0;

    this.candidateLandmarks = [];
    this.candidateCenter = null;
    this.stableMs = 0;
    this.stableScore = 0;

    this.landmarks = [];
    this.sumOffsetSq = 1;
    this.lastGoodMs = 0;
    this.smoothScreen = null;
    this.smoothDepthScale = 1;
    this.referenceBrightness = null;
  }

  configure(cw, ch) {
    const nextW = clamp(Math.round(cw), 64, 320);
    const nextH = clamp(Math.round(ch), 64, 320);
    if (nextW === this.cw && nextH === this.ch) return;
    this.cw = nextW;
    this.ch = nextH;
    this.gray = new Uint8Array(nextW * nextH);
    if (this.state !== 'idle') this.startScan();
  }

  resizeWorkForDisplay(displayW, displayH) {
    const aspect = displayW / Math.max(1, displayH);
    const maxDim = 240;
    if (aspect <= 1) this.configure(Math.max(64, Math.round(maxDim * aspect)), maxDim);
    else this.configure(maxDim, Math.max(64, Math.round(maxDim / aspect)));
  }

  captureFromVideo(videoEl, displayW, displayH) {
    if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth) return false;
    if (typeof document === 'undefined') return false;

    this.resizeWorkForDisplay(displayW || window.innerWidth, displayH || window.innerHeight);
    const { cw, ch } = this;
    if (!this.workCanvas || this.workCanvas.width !== cw || this.workCanvas.height !== ch) {
      this.workCanvas = document.createElement('canvas');
      this.workCanvas.width = cw;
      this.workCanvas.height = ch;
      this.workCtx = this.workCanvas.getContext('2d', { willReadFrequently: true });
    }

    const ctx = this.workCtx;
    const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
    const vr = vw / vh, dr = (displayW || cw) / Math.max(1, displayH || ch);
    let sx = 0, sy = 0, sw = vw, sh = vh;
    if (vr > dr) { sw = vh * dr; sx = (vw - sw) / 2; }
    else { sh = vw / dr; sy = (vh - sh) / 2; }

    ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, cw, ch);
    const rgba = ctx.getImageData(0, 0, cw, ch).data;
    if (!this.gray || this.gray.length !== cw * ch) this.gray = new Uint8Array(cw * ch);
    for (let i = 0, p = 0; i < this.gray.length; i++, p += 4) {
      this.gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }
    return true;
  }

  startScan() {
    this.state = 'scanning';
    this.scanStartedAt = Date.now();
    this.lastScanSampleMs = 0;
    this._lastPoolInitMs = 0;
    this.candidateLandmarks = [];
    this.candidateCenter = null;
    this.stableMs = 0;
    this.stableScore = 0;
    this.landmarks = [];
    this.smoothScreen = null;
  }

  stop() {
    this.state = 'idle';
    this.landmarks = [];
    this.candidateLandmarks = [];
    this.stableScore = 0;
    this.stableMs = 0;
  }

  detectCorners(gray = this.gray, { yMinRatio = 0.07, yMaxRatio = 0.88 } = {}) {
    const { cw, ch } = this;
    const cols = 9, rows = 12;
    const x0 = Math.floor(cw * 0.06), x1 = Math.ceil(cw * 0.94);
    const y0 = Math.floor(ch * yMinRatio), y1 = Math.floor(ch * yMaxRatio);
    const cellW = Math.max(4, Math.floor((x1 - x0) / cols));
    const cellH = Math.max(4, Math.floor((y1 - y0) / rows));
    const out = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const bx0 = x0 + c * cellW, bx1 = Math.min(x1 - 3, bx0 + cellW);
        const by0 = y0 + r * cellH, by1 = Math.min(y1 - 3, by0 + cellH);
        if (bx1 <= bx0 + 5 || by1 <= by0 + 5) continue;
        let best = 0, bx = -1, by = -1;
        for (let y = by0 + 2; y < by1 - 1; y += 2) {
          const row = y * cw;
          for (let x = bx0 + 2; x < bx1 - 1; x += 2) {
            const idx = row + x;
            const gx = gray[idx + 1] - gray[idx - 1];
            const gy = gray[idx + cw] - gray[idx - cw];
            const gx2 = gray[idx + cw + 1] - gray[idx - cw + 1];
            const gy2 = gray[idx + cw - 1] - gray[idx - cw - 1];
            const ax = Math.abs(gx) + Math.abs(gx2), ay = Math.abs(gy) + Math.abs(gy2);
            const score = Math.min(ax, ay) * (ax + ay);
            if (score > best) { best = score; bx = x; by = y; }
          }
        }
        if (bx >= 0 && best > 650) out.push({ x: bx, y: by, score: best });
      }
    }
    out.sort((a, b) => b.score - a.score);
    return out;
  }

  selectClusterCenter(corners) {
    if (!corners.length) return null;
    const { cw, ch } = this;
    const radius = Math.max(14, ch * 0.14);
    let bestScore = -1, bestCx = corners[0].x, bestCy = corners[0].y;
    const sampleCount = Math.min(corners.length, 40);
    for (let i = 0; i < sampleCount; i++) {
      const c = corners[i];
      let weight = 0, sx = 0, sy = 0;
      for (const other of corners) {
        const d = Math.hypot(other.x - c.x, other.y - c.y);
        if (d <= radius) {
          const w = Math.sqrt(other.score);
          weight += w; sx += other.x * w; sy += other.y * w;
        }
      }
      if (weight <= 0) continue;
      const nx = sx / weight / cw, ny = sy / weight / ch;
      const bandBonus = ny >= 0.4 && ny <= 0.8 ? 1.25 : 0.85;
      const score = weight * bandBonus * (1 - 0.3 * Math.abs(nx - 0.5));
      if (score > bestScore) { bestScore = score; bestCx = sx / weight; bestCy = sy / weight; }
    }
    return { x: bestCx, y: bestCy };
  }

  _makeTemplate(gray, x, y) {
    const hs = 4;
    const raw = new Float32Array(81);
    let k = 0, sum = 0;
    for (let dy = -hs; dy <= hs; dy++) {
      for (let dx = -hs; dx <= hs; dx++) {
        const v = gray[(y + dy) * this.cw + (x + dx)];
        raw[k++] = v; sum += v;
      }
    }
    const mean = sum / raw.length;
    let varSum = 0;
    for (let i = 0; i < raw.length; i++) {
      const d = raw[i] - mean;
      varSum += d * d;
      raw[i] = d;
    }
    const std = Math.sqrt(varSum / raw.length);
    if (std < 18) return null;
    return { tpl: raw, maxMeanDiff: clamp(std * 0.42, 22, 60) };
  }

  buildPool(gray, center, corners, count) {
    const { ch } = this;
    const hs = 4;
    const radius = ch * 0.17 * 1.4;
    const nearby = corners
      .filter((c) => Math.hypot(c.x - center.x, c.y - center.y) <= radius)
      .sort((a, b) => Math.hypot(a.x - center.x, a.y - center.y) - Math.hypot(b.x - center.x, b.y - center.y))
      .slice(0, count * 2);

    const pool = [];
    for (const p of nearby) {
      if (pool.length >= count) break;
      const x = Math.round(p.x), y = Math.round(p.y);
      if (x < hs + 1 || x >= this.cw - hs - 1 || y < hs + 1 || y >= ch - hs - 1) continue;
      const t = this._makeTemplate(gray, x, y);
      if (!t) continue;
      pool.push({ x, y, ox: 0, oy: 0, vx: 0, vy: 0, tpl: t.tpl, maxMeanDiff: t.maxMeanDiff });
    }
    return pool;
  }

  /**
   * Rigid-model-guided template tracking of a fixed pool.
   * Every pool point moves by the fitted similarity transform; matched points also get
   * a small correction toward their individual measurement so drift stays bounded.
   */
  _trackRigid(gray, pool, searchRadius = 8) {
    const { cw, ch } = this;
    if (!pool.length || !gray) return { tracked: false, matchedCount: 0, ratio: 0 };

    const W = cw + 1;
    const ii = new Float64Array(W * (ch + 1));
    for (let y = 0; y < ch; y++) {
      let rowSum = 0;
      const srcRow = y * cw, dstRow = (y + 1) * W, prevRow = y * W;
      for (let x = 0; x < cw; x++) {
        rowSum += gray[srcRow + x];
        ii[dstRow + x + 1] = ii[prevRow + x + 1] + rowSum;
      }
    }
    const hs = 4, area = 81;
    const rectMean = (cx, cy) => (
      ii[(cy + hs + 1) * W + (cx + hs + 1)] - ii[(cy - hs) * W + (cx + hs + 1)]
      - ii[(cy + hs + 1) * W + (cx - hs)] + ii[(cy - hs) * W + (cx - hs)]
    ) / area;

    let brightOffset = 0;
    if (this.referenceBrightness !== null) {
      let sum = 0, n = 0;
      for (let i = 0; i < gray.length; i += 16) { sum += gray[i]; n++; }
      brightOffset = clamp(sum / Math.max(1, n) - this.referenceBrightness, -40, 40);
    }

    const centerPrevX = median(pool.map((l) => l.x));
    const centerPrevY = median(pool.map((l) => l.y));
    const candidates = [];

    for (let idx = 0; idx < pool.length; idx++) {
      const lm = pool[idx];
      const tpl = lm.tpl, tlen = tpl.length;
      const predX = clamp(Math.round(lm.x + lm.vx * 0.5), hs + 1, cw - hs - 2);
      const predY = clamp(Math.round(lm.y + lm.vy * 0.45), hs + 1, ch - hs - 2);
      let bestSad = Infinity, bx = lm.x, by = lm.y;
      const yS = Math.max(hs + 1, predY - searchRadius), yE = Math.min(ch - hs - 2, predY + searchRadius);
      const xS = Math.max(hs + 1, predX - searchRadius), xE = Math.min(cw - hs - 2, predX + searchRadius);

      for (let sy = yS; sy <= yE; sy++) {
        for (let sx = xS; sx <= xE; sx++) {
          const meanC = rectMean(sx, sy) - brightOffset;
          let sad = 0, k = 0;
          for (let dy = -hs; dy <= hs; dy++) {
            const row = (sy + dy) * cw + sx - hs;
            for (let dx = -hs; dx <= hs; dx++) {
              const d = Math.abs((gray[row + dx] - meanC) - tpl[k]);
              sad += d;
              k++;
              if (sad >= bestSad) break;
            }
            if (sad >= bestSad) break;
          }
          if (sad < bestSad) { bestSad = sad; bx = sx; by = sy; }
        }
      }
      candidates.push({ idx, x: bx, y: by, ok: bestSad / tlen < lm.maxMeanDiff });
    }

    const okOnes = candidates.filter((c) => c.ok);
    if (okOnes.length < 4) return { tracked: false, matchedCount: okOnes.length, ratio: okOnes.length / pool.length };

    const dispX = median(okOnes.map((c) => c.x - pool[c.idx].x));
    const dispY = median(okOnes.map((c) => c.y - pool[c.idx].y));
    const tol = Math.max(3.2, Math.hypot(dispX, dispY) * 0.35);
    const inlierMap = new Map();
    for (const c of okOnes) {
      if (Math.hypot((c.x - pool[c.idx].x) - dispX, (c.y - pool[c.idx].y) - dispY) <= tol) inlierMap.set(c.idx, c);
    }
    const inlierCount = inlierMap.size;
    if (inlierCount < 4 || inlierCount / pool.length < 0.18) {
      return { tracked: false, matchedCount: inlierCount, ratio: inlierCount / pool.length };
    }

    let num = 0, den = 0;
    for (const [idx, c] of inlierMap) {
      const rx = pool[idx].x - centerPrevX, ry = pool[idx].y - centerPrevY;
      const nx = c.x - (centerPrevX + dispX), ny = c.y - (centerPrevY + dispY);
      num += rx * nx + ry * ny;
      den += rx * rx + ry * ry;
    }
    const scaleStep = den > 1e-3 ? clamp(num / den, 0.88, 1.14) : 1;
    const newCx = centerPrevX + dispX, newCy = centerPrevY + dispY;

    for (let i = 0; i < pool.length; i++) {
      const lm = pool[i];
      const modelX = newCx + scaleStep * (lm.x - centerPrevX);
      const modelY = newCy + scaleStep * (lm.y - centerPrevY);
      const m = inlierMap.get(i);
      const nextX = m ? modelX + 0.3 * (m.x - modelX) : modelX;
      const nextY = m ? modelY + 0.3 * (m.y - modelY) : modelY;
      lm.vx = clamp(nextX - lm.x, -10, 10);
      lm.vy = clamp(nextY - lm.y, -10, 10);
      lm.x = nextX;
      lm.y = nextY;
    }

    return { tracked: true, matchedCount: inlierCount, ratio: inlierCount / pool.length, cx: newCx, cy: newCy };
  }

  _captureBrightness(gray) {
    let sum = 0, n = 0;
    for (let i = 0; i < gray.length; i += 16) { sum += gray[i]; n++; }
    this.referenceBrightness = sum / Math.max(1, n);
  }

  updateScanWithGray(gray, now = Date.now()) {
    if (this.state !== 'scanning') this.startScan();
    this.gray = gray;
    const dt = this.lastScanSampleMs ? clamp((now - this.lastScanSampleMs) / 1000, 0.01, 0.25) : 0.05;
    this.lastScanSampleMs = now;

    const corners = this.detectCorners(gray);
    if (corners.length < 10) {
      this.stableMs = Math.max(0, this.stableMs - dt * 1500);
      this.stableScore = clamp(this.stableMs / 700, 0, 1);
      return {
        state: 'scanning', progress: this.stableScore * 0.92, ready: false,
        featureCount: corners.length, trackedCount: 0,
        candidateScreen: this.candidateCenter ? { x: this.candidateCenter.x / this.cw, y: this.candidateCenter.y / this.ch } : { x: 0.5, y: 0.62 },
        corners,
      };
    }

    if (!this.candidateLandmarks.length || now - this._lastPoolInitMs > 1500) {
      this._lastPoolInitMs = now;
      this.candidateCenter = this.selectClusterCenter(corners);
      this.candidateLandmarks = this.buildPool(gray, this.candidateCenter, corners, 18);
      this.stableMs = Math.min(this.stableMs, 100);
    }

    const tr = this._trackRigid(gray, this.candidateLandmarks, 8);
    if (tr.tracked && this.candidateLandmarks.length) {
      this.candidateCenter = { x: tr.cx, y: tr.cy };
      this._captureBrightness(gray);
    }
    const activeCount = tr.tracked ? tr.matchedCount : 0;

    if (activeCount >= 8 && tr.ratio >= 0.5) {
      this.stableMs += dt * 1000;
      this.stableScore = clamp(this.stableMs / 700, 0, 1);
    } else {
      this.stableMs = Math.max(0, this.stableMs - dt * 1300);
      this.stableScore = clamp(this.stableMs / 700, 0, 1);
    }

    const ready = this.stableScore >= 1 && activeCount >= 8;
    return {
      state: 'scanning', progress: ready ? 1 : this.stableScore * 0.92, ready,
      featureCount: corners.length, trackedCount: activeCount,
      candidateScreen: this.candidateCenter ? { x: this.candidateCenter.x / this.cw, y: this.candidateCenter.y / this.ch } : { x: 0.5, y: 0.62 },
      corners,
    };
  }

  lockWithGray(gray, sx = null, sy = null, now = Date.now()) {
    this.gray = gray;
    if (!gray) return { ok: false, reason: 'no-frame' };
    const corners = this.detectCorners(gray);
    if (corners.length < 8) return { ok: false, reason: 'low-texture' };

    let center, snapped = false;
    if (sx !== null && sy !== null) {
      const tx = sx * this.cw, ty = sy * this.ch;
      center = { x: tx, y: ty };
      const localR = this.ch * 0.16;
      if (this.buildPool(gray, center, corners, this.maxLandmarks).length < 6) {
        const cluster = this.selectClusterCenter(corners);
        if (!cluster || Math.hypot(cluster.x - tx, cluster.y - ty) > this.ch * 0.4) return { ok: false, reason: 'low-texture-near-tap' };
        center = cluster;
        snapped = true;
      }
    } else if (this.candidateCenter) {
      center = this.candidateCenter;
    } else {
      center = this.selectClusterCenter(corners);
    }

    const lms = this.buildPool(gray, center, corners, this.maxLandmarks);
    const minCount = sx === null ? 8 : 6;
    if (lms.length < minCount) return { ok: false, reason: 'low-texture' };

    const initCx = median(lms.map((l) => l.x)), initCy = median(lms.map((l) => l.y));
    let sumSq = 0;
    for (const l of lms) {
      l.ox = l.x - initCx;
      l.oy = l.y - initCy;
      l.vx = 0; l.vy = 0;
      sumSq += l.ox * l.ox + l.oy * l.oy;
    }

    this.landmarks = lms;
    this.sumOffsetSq = Math.max(1, sumSq);
    this.smoothScreen = { x: clamp(initCx / this.cw, 0.03, 0.97), y: clamp(initCy / this.ch, 0.06, 0.94) };
    this.smoothDepthScale = 1;
    this.lastGoodMs = now;
    this.state = 'anchored';
    this._captureBrightness(gray);

    return { ok: true, screenX: this.smoothScreen.x, screenY: this.smoothScreen.y, count: lms.length, snapped };
  }

  updateAnchorWithGray(gray, now = Date.now()) {
    this.gray = gray;
    if (this.state !== 'anchored' && this.state !== 'lost') {
      return { state: 'lost', screenX: 0.5, screenY: 0.62, depthScale: 1, trackedCount: 0, lostMs: 0 };
    }
    if (!this.landmarks.length) {
      this.state = 'lost';
      return { state: 'lost', screenX: 0.5, screenY: 0.62, depthScale: 1, trackedCount: 0, lostMs: 0 };
    }

    const tr = this._trackRigid(gray, this.landmarks, 8);
    this.lastFeatureCount = tr.matchedCount;

    if (tr.tracked && tr.matchedCount >= 5) {
      const cx = tr.cx, cy = tr.cy;
      let dotSum = 0;
      for (const lm of this.landmarks) dotSum += (lm.x - cx) * lm.ox + (lm.y - cy) * lm.oy;
      const scaleRatio = clamp(dotSum / this.sumOffsetSq, 0.45, 2.4);

      this.smoothScreen.x += (clamp(cx / this.cw, 0.03, 0.97) - this.smoothScreen.x) * 0.8;
      this.smoothScreen.y += (clamp(cy / this.ch, 0.06, 0.94) - this.smoothScreen.y) * 0.8;
      this.smoothDepthScale += (clamp(1 / scaleRatio, 0.42, 2.2) - this.smoothDepthScale) * 0.35;
      this.lastGoodMs = now;
      this.state = 'anchored';

      return {
        state: 'anchored', screenX: this.smoothScreen.x, screenY: this.smoothScreen.y,
        depthScale: this.smoothDepthScale, trackedCount: tr.matchedCount, lostMs: 0,
      };
    }

    const lostMs = now - this.lastGoodMs;
    if (lostMs < 450) {
      return {
        state: 'anchored', screenX: this.smoothScreen.x, screenY: this.smoothScreen.y,
        depthScale: this.smoothDepthScale, trackedCount: tr.matchedCount, lostMs, degraded: true,
      };
    }

    this.state = 'lost';
    return {
      state: 'lost', screenX: this.smoothScreen.x, screenY: this.smoothScreen.y,
      depthScale: this.smoothDepthScale, trackedCount: tr.matchedCount, lostMs,
    };
  }
}
