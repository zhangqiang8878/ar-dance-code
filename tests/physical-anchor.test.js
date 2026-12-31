import test from 'node:test';
import assert from 'node:assert/strict';
import { PhysicalAnchorTracker } from '../src/ar/physicalAnchorTracker.js';

const CW = 120, CH = 240;

function makeShapes() {
  let seed = 12345;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const shapes = [];
  for (let i = 0; i < 180; i++) {
    shapes.push({
      u: (rnd() - 0.5) * 0.85, v: (rnd() - 0.5) * 0.55,
      w: 5 + Math.floor(rnd() * 9), h: 5 + Math.floor(rnd() * 9),
      bright: 165 + Math.floor(rnd() * 85),
    });
  }
  return shapes;
}
const SHAPES = makeShapes();

function renderFrame({ ox = 0, oy = 0, zoom = 1, blank = false, brightAdd = 0 } = {}) {
  const g = new Uint8Array(CW * CH).fill(blank ? 128 : 45);
  if (blank) return g;
  const cx = CW * 0.5 + ox, cy = CH * 0.6 + oy;
  for (const s of SHAPES) {
    const x0 = Math.round(cx + s.u * CW * zoom - (s.w * zoom) / 2);
    const y0 = Math.round(cy + s.v * CH * zoom - (s.h * zoom) / 2);
    const ww = Math.max(2, Math.round(s.w * zoom)), hh = Math.max(2, Math.round(s.h * zoom));
    for (let y = Math.max(0, y0); y < Math.min(CH, y0 + hh); y++) {
      for (let x = Math.max(0, x0); x < Math.min(CW, x0 + ww); x++) {
        g[y * CW + x] = Math.min(255, s.bright + brightAdd);
      }
    }
  }
  return g;
}

test('featureless blank surfaces never auto-lock and refuse manual lock', () => {
  const t = new PhysicalAnchorTracker({ cw: CW, ch: CH });
  for (let i = 0; i < 40; i++) {
    const r = t.updateScanWithGray(renderFrame({ blank: true }), 1000 + i * 50);
    assert.equal(r.ready, false);
    assert.ok(r.featureCount < 10);
  }
  assert.equal(t.lockWithGray(renderFrame({ blank: true }), 0.5, 0.6).ok, false);
  assert.notEqual(t.state, 'anchored');
});

test('textured physical surface reaches auto-lock readiness and locks landmark pool', () => {
  const t = new PhysicalAnchorTracker({ cw: CW, ch: CH });
  t.startScan();
  let readyFrame = -1;
  for (let i = 0; i < 40; i++) {
    if (t.updateScanWithGray(renderFrame(), 1000 + i * 50).ready) { readyFrame = i; break; }
  }
  assert.ok(readyFrame >= 0 && readyFrame <= 25, `expected auto-ready on real texture, got ${readyFrame}`);
  const res = t.lockWithGray(renderFrame(), null, null, 3000);
  assert.equal(res.ok, true);
  assert.ok(res.count >= 10);
});

test('locked anchor follows physical feature cluster across screen instead of sticking to screen position', () => {
  const t = new PhysicalAnchorTracker({ cw: CW, ch: CH });
  t.startScan();
  for (let i = 0; i < 20; i++) t.updateScanWithGray(renderFrame(), 1000 + i * 50);
  const lock = t.lockWithGray(renderFrame(), null, null, 3000);
  assert.equal(lock.ok, true);

  let ox = 0, oy = 0, r = null, now = 3000;
  for (let f = 0; f < 24; f++) {
    ox -= 2.2; oy += 0.8; now += 50;
    r = t.updateAnchorWithGray(renderFrame({ ox, oy }), now);
  }
  assert.equal(r.state, 'anchored');
  assert.ok(r.screenX < lock.screenX - 0.25, `anchor screenX must move left with physical features (was ${lock.screenX}, now ${r.screenX})`);
  assert.ok(Math.abs(r.screenY - lock.screenY - oy / CH) < 0.05, 'vertical anchor position tracks physical feature shift');
});

test('anchor depthScale responds to approaching physical surface (apparent scale increases)', () => {
  const t = new PhysicalAnchorTracker({ cw: CW, ch: CH });
  assert.equal(t.lockWithGray(renderFrame(), 0.5, 0.6, 1000).ok, true);
  let zoom = 1, r = null, now = 1000;
  for (let f = 0; f < 12; f++) {
    zoom += 0.03; now += 50;
    r = t.updateAnchorWithGray(renderFrame({ zoom }), now);
  }
  assert.equal(r.state, 'anchored');
  assert.ok(r.depthScale < 0.92, `approaching surface should shrink ray depth (increase size), got ${r.depthScale}`);
});

test('brightness shifts and partial occlusion keep lock; full loss reports lost (never fake anchored)', () => {
  const t = new PhysicalAnchorTracker({ cw: CW, ch: CH });
  t.lockWithGray(renderFrame(), 0.5, 0.6, 1000);
  let now = 1000, r = null;
  for (let f = 0; f < 6; f++) {
    now += 50;
    r = t.updateAnchorWithGray(renderFrame({ brightAdd: 18 }), now);
  }
  assert.equal(r.state, 'anchored');

  for (let f = 0; f < 6; f++) {
    const frame = renderFrame();
    for (let y = 0; y < CH; y++) for (let x = Math.floor(CW * 0.58); x < CW; x++) frame[y * CW + x] = (x * 37 + y * 91 + f * 53) % 255;
    now += 50;
    r = t.updateAnchorWithGray(frame, now);
  }
  assert.equal(r.state, 'anchored');

  for (let f = 0; f < 16; f++) {
    now += 60;
    r = t.updateAnchorWithGray(renderFrame({ blank: true }), now);
  }
  assert.equal(r.state, 'lost');
  assert.equal(t.state, 'lost');

  const relock = t.lockWithGray(renderFrame(), null, null, now + 100);
  assert.equal(relock.ok, true);
  assert.equal(t.state, 'anchored');
});
