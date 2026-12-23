// Visual mode measures texture and optical-flow stability, never physical depth.
export class TextureStability {
  reset() {
    this.start = this.last = null;
    this.count = 0;
  }

  sample(now, points, width, height, tracked, ratio, motion, allow) {
    const bins = new Set(points.map(({ x, y }) =>
      Math.floor(x / width * 4) + 4 * Math.floor(y / height * 4)));
    if (!allow || points.length < 12 || bins.size < 5 || tracked < 8 ||
        ratio < 0.65 || motion > 2.5) {
      this.reset();
      return 0;
    }
    if (this.last == null || now - this.last > 250) {
      this.reset();
      this.start = now;
    }
    this.last = now;
    return Math.min(1, ++this.count / 9, (now - this.start) / 850);
  }
}

// Column 1 of an XR hit pose is the surface normal in the local reference space.
export class HorizontalHitWindow {
  reset() {
    this.origin = null;
    this.count = 0;
    this.ready = false;
  }

  sample(matrix, now) {
    if (!matrix || matrix.length !== 16 || !matrix.every(Number.isFinite) ||
        matrix[5] < Math.cos(Math.PI / 12)) {
      this.reset();
      return false;
    }
    const x = matrix[12], y = matrix[13], z = matrix[14];
    const o = this.origin;
    if (!o || now - this.last > 150 || now < this.last ||
        Math.hypot(x - o.x, y - o.y, z - o.z) > 0.035) {
      this.reset();
      this.origin = { x, y, z, time: now };
    }
    this.last = now;
    this.ready = ++this.count >= 10 && now - this.origin.time >= 500;
    return true;
  }
}
