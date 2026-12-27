import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_GLB = path.join(ROOT, 'public', 'models', 'jierun-logo.glb');
const PREVIEW_PNG = 'F:/AI_DigitalHuman/runs/jierun-logo-001/jierun_logo_3d_preview.png';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

async function findBrowser() {
  for (const p of CHROME_CANDIDATES) {
    try {
      await fs.access(p);
      return p;
    } catch {}
  }
  throw new Error('Chrome/Edge not found');
}

const BUILDER_HTML = `<!DOCTYPE html>
<html><body style="margin:0;background:#121318;overflow:hidden;">
<script type="importmap">
{ "imports": { "three": "/node_modules/three/build/three.module.js", "three/addons/": "/node_modules/three/examples/jsm/" } }
</script>
<script type="module">
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

function log(m) {
  fetch('/log', { method: 'POST', body: String(m) }).catch(() => {});
}

// Convert 1024x1024 rectified CAD coords -> centered meter coords (outer diameter = 0.88m)
const CX = 512, CY = 512;
const RO = 428, RI = 342;
const SCALE = 0.44 / RO; // radius = 0.44m -> diameter = 0.88m

function to2D(x, y) {
  return [(x - CX) * SCALE, (CY - y) * SCALE];
}

function arcPts(r, a0, a1, n = 128) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + ((a1 - a0) * i) / (n - 1);
    pts.push(to2D(CX + r * Math.cos(a), CY + r * Math.sin(a)));
  }
  return pts;
}

function cubicBezier(p0, p1, p2, p3, n = 28) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const u = 1 - t;
    const x = u*u*u*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t*t*t*p3[0];
    const y = u*u*u*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t*t*t*p3[1];
    pts.push(to2D(x, y));
  }
  return pts;
}

function makeBrushedMetalTextures({ baseHex, darkHex, roughMin, roughMax, radial = false }) {
  const S = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = S; colCanvas.height = S;
  const cctx = colCanvas.getContext('2d');

  const rCanvas = document.createElement('canvas');
  rCanvas.width = S; rCanvas.height = S;
  const rctx = rCanvas.getContext('2d');

  cctx.fillStyle = baseHex;
  cctx.fillRect(0, 0, S, S);
  const rMid = Math.round(((roughMin + roughMax) * 0.5) * 255);
  rctx.fillStyle = \`rgb(\${rMid},\${rMid},\${rMid})\`;
  rctx.fillRect(0, 0, S, S);

  // Fine brushed titanium micro-grain streaks
  let seed = 1337;
  const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

  if (radial) {
    for (let i = 0; i < 650; i++) {
      const r = 8 + rand() * (S * 0.7);
      const a0 = rand() * Math.PI * 2;
      const a1 = a0 + 0.5 + rand() * 1.8;
      const bright = rand() > 0.5;
      cctx.strokeStyle = bright ? 'rgba(255,255,255,0.048)' : darkHex;
      cctx.lineWidth = 0.7 + rand() * 1.0;
      cctx.beginPath();
      cctx.arc(S / 2, S / 2, r, a0, a1);
      cctx.stroke();

      const rv = Math.round((roughMin + rand() * (roughMax - roughMin)) * 255);
      rctx.strokeStyle = \`rgba(\${rv},\${rv},\${rv},0.45)\`;
      rctx.lineWidth = 0.9;
      rctx.beginPath();
      rctx.arc(S / 2, S / 2, r, a0, a1);
      rctx.stroke();
    }
  } else {
    for (let i = 0; i < 650; i++) {
      const y = rand() * S;
      const x0 = rand() * S * 0.35;
      const len = S * (0.35 + rand() * 0.65);
      cctx.strokeStyle = rand() > 0.45 ? 'rgba(255,255,255,0.028)' : darkHex;
      cctx.lineWidth = 0.6 + rand() * 0.8;
      cctx.beginPath();
      cctx.moveTo(x0, y);
      cctx.lineTo(x0 + len, y);
      cctx.stroke();

      const rv = Math.round((roughMin + rand() * (roughMax - roughMin)) * 255);
      rctx.strokeStyle = \`rgba(\${rv},\${rv},\${rv},0.35)\`;
      rctx.lineWidth = 0.8;
      rctx.beginPath();
      rctx.moveTo(0, y);
      rctx.lineTo(S, y);
      rctx.stroke();
    }
  }

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;

  const roughMap = new THREE.CanvasTexture(rCanvas);
  roughMap.wrapS = roughMap.wrapT = THREE.RepeatWrapping;

  return { map, roughMap };
}

function normalizeBoxUVs(geometry) {
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox;
  const sizeX = Math.max(1e-4, bb.max.x - bb.min.x);
  const sizeY = Math.max(1e-4, bb.max.y - bb.min.y);
  const pos = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const u = (pos.getX(i) - bb.min.x) / sizeX;
    const v = (pos.getY(i) - bb.min.y) / sizeY;
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
}

async function run() {
  try {
    // 1. Exact CAD vector contours verified against rectified Jierun logo!
    const yCutTop = 258.0;
    const yCutBot = 290.0;
    const yBase = 626.0;

    const xOTop = CX - Math.sqrt(RO*RO - (yCutTop - CY)**2);
    const xITop = CX - Math.sqrt(RI*RI - (yCutTop - CY)**2);
    const xOBot = CX - Math.sqrt(RO*RO - (yCutBot - CY)**2);

    const aOTop = Math.atan2(yCutTop - CY, xOTop - CX);
    const aOBot = Math.atan2(yCutBot - CY, xOBot - CX);
    const aITop = Math.atan2(yCutTop - CY, xITop - CX);

    const xJBL = CX - Math.sqrt(RI*RI - (yBase - CY)**2);
    const aJBL = Math.atan2(yBase - CY, xJBL - CX);

    const yJTL = 354.0;
    const xJTL = CX - Math.sqrt(RI*RI - (yJTL - CY)**2);
    const aJTL = Math.atan2(yJTL - CY, xJTL - CX);

    // Seamless Gunmetal Outer Split Ring + J outer boundary
    const ringJOuter = [
      ...arcPts(RO, aOTop, aOBot + 2 * Math.PI, 150),
      to2D(298.0, yCutBot),
      to2D(612.0, yBase),
      ...arcPts(RI, aJBL, aITop, 130),
    ];

    // Strict interior triangular cutout hole inside J (clean mitered acute corners -> zero bevel slivers!)
    const RiHole = RI - 5.5;
    const holeJ = [
      ...arcPts(RiHole, aJBL + 0.065, aJTL + 2 * Math.PI - 0.055, 32),
      to2D(398.0, 563.0),
      to2D(307.0, 563.0),
      to2D(275.0, 529.0),
    ];

    const ringJShape = new THREE.Shape(ringJOuter.map(([x, y]) => new THREE.Vector2(x, y)));
    const ringJHole = new THREE.Path(holeJ.map(([x, y]) => new THREE.Vector2(x, y)));
    ringJShape.holes.push(ringJHole);

    // Anodized Crimson Metallic R contour
    const xRBR = CX + Math.sqrt(RI*RI - (yBase - CY)**2);
    const rPts = [
      to2D(348.0, yCutBot),
      to2D(625.0, yCutBot),
      ...cubicBezier([625.0, yCutBot], [742.0, yCutBot], [786.0, 344.0], [782.0, 396.0], 26).slice(1),
      ...cubicBezier([782.0, 396.0], [778.0, 446.0], [748.0, 474.0], [700.0, 488.0], 22).slice(1),
      to2D(xRBR - 4.0, yBase),
      to2D(656.0, yBase),
      to2D(464.0, 420.0),
      to2D(588.0, 420.0),
      ...cubicBezier([588.0, 420.0], [630.0, 420.0], [630.0, 365.0], [588.0, 365.0], 22).slice(1),
      to2D(416.0, 365.0),
    ];
    const rShape = new THREE.Shape(rPts.map(([x, y]) => new THREE.Vector2(x, y)));

    const extrudeOpts = {
      depth: 0.095,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.009,
      bevelOffset: 0,
      bevelSegments: 3,
      curveSegments: 32,
    };

    const ringJGeo = new THREE.ExtrudeGeometry(ringJShape, extrudeOpts);
    ringJGeo.translate(0, 0, -extrudeOpts.depth / 2);
    ringJGeo.computeVertexNormals();
    normalizeBoxUVs(ringJGeo);

    const rGeo = new THREE.ExtrudeGeometry(rShape, extrudeOpts);
    rGeo.translate(0, 0, -extrudeOpts.depth / 2);
    rGeo.computeVertexNormals();
    normalizeBoxUVs(rGeo);

    // Rich brushed titanium gunmetal & anodized crimson car-paint PBR materials
    const gunmetalTex = makeBrushedMetalTextures({
      baseHex: '#464a52',
      darkHex: 'rgba(18, 20, 26, 0.22)',
      roughMin: 0.20,
      roughMax: 0.34,
      radial: true,
    });
    const gunmetalMat = new THREE.MeshStandardMaterial({
      name: 'JierunBrushedTitanium',
      color: new THREE.Color('#cfd4dc'),
      map: gunmetalTex.map,
      roughnessMap: gunmetalTex.roughMap,
      metalness: 0.90,
      roughness: 0.95, // scaled by roughnessMap (~0.20..0.34)
    });

    const crimsonTex = makeBrushedMetalTextures({
      baseHex: '#c8121a',
      darkHex: 'rgba(65, 0, 5, 0.08)',
      roughMin: 0.14,
      roughMax: 0.22,
      radial: false,
    });
    const crimsonMat = new THREE.MeshStandardMaterial({
      name: 'JierunAnodizedCrimson',
      color: new THREE.Color('#ffffff'),
      map: crimsonTex.map,
      roughnessMap: crimsonTex.roughMap,
      metalness: 0.78,
      roughness: 0.95,
    });

    const logoRoot = new THREE.Group();
    logoRoot.name = 'JierunLogoRoot';

    // Pivot sits at height y = 0.56m so the 0.88m emblem floats gracefully ~0.12m above ground!
    const pivot = new THREE.Group();
    pivot.name = 'JierunLogoSpin';
    pivot.position.set(0, 0.56, 0);
    logoRoot.add(pivot);

    const ringJMesh = new THREE.Mesh(ringJGeo, gunmetalMat);
    ringJMesh.name = 'JierunRingAndJ';
    ringJMesh.castShadow = true;
    ringJMesh.receiveShadow = true;
    pivot.add(ringJMesh);

    const rMesh = new THREE.Mesh(rGeo, crimsonMat);
    rMesh.name = 'JierunRedR';
    rMesh.castShadow = true;
    rMesh.receiveShadow = true;
    pivot.add(rMesh);

    // Built-in smooth 360-deg showcase turntable + gentle weightless hover animation (8.0s loop)
    const N = 97;
    const dur = 8.0;
    const times = new Float32Array(N);
    const posVals = new Float32Array(N * 3);
    const rotVals = new Float32Array(N * 4);
    const q = new THREE.Quaternion();
    const axisY = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      times[i] = u * dur;
      const angle = u * Math.PI * 2;
      q.setFromAxisAngle(axisY, angle);
      rotVals[i * 4 + 0] = q.x;
      rotVals[i * 4 + 1] = q.y;
      rotVals[i * 4 + 2] = q.z;
      rotVals[i * 4 + 3] = q.w;

      posVals[i * 3 + 0] = 0;
      posVals[i * 3 + 1] = 0.56 + Math.sin(u * Math.PI * 4) * 0.028;
      posVals[i * 3 + 2] = 0;
    }

    const spinClip = new THREE.AnimationClip('LogoSpinFloat', dur, [
      new THREE.VectorKeyframeTrack('JierunLogoSpin.position', times, posVals),
      new THREE.QuaternionKeyframeTrack('JierunLogoSpin.quaternion', times, rotVals),
    ]);

    log('Exporting jierun-logo.glb...');
    const exporter = new GLTFExporter();
    const glb = await new Promise((res, rej) => {
      exporter.parse(logoRoot, res, rej, { binary: true, animations: [spinClip] });
    });

    const resp = await fetch('/save-glb', { method: 'POST', body: glb });
    if (!resp.ok) throw new Error('save-glb failed');
    log('Saved GLB: ' + (glb.byteLength / 1024).toFixed(1) + ' KB');

    // Render 4-angle studio verification sheet (Front 0°, 3/4 Left -32°, 3/4 Right +32°, Back 180°)
    const cell = 512;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(cell, cell);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    document.body.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x16171d);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    scene.add(new THREE.HemisphereLight(0xfff4e8, 0x1a1d26, 0.9));
    const key = new THREE.DirectionalLight(0xfff5e4, 2.4);
    key.position.set(2.5, 3.2, 3.0);
    scene.add(key);
    const rimGold = new THREE.DirectionalLight(0xffdfb0, 1.4);
    rimGold.position.set(-2.8, 1.2, -1.8);
    scene.add(rimGold);
    const rimRed = new THREE.DirectionalLight(0xff5555, 0.7);
    rimRed.position.set(2.0, -1.5, -2.0);
    scene.add(rimRed);
    scene.add(logoRoot);

    const cam = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
    const angles = [
      { label: 'Front 0°', yaw: 0, pitch: 12 },
      { label: '3/4 Left -35°', yaw: -35, pitch: 18 },
      { label: '3/4 Right +35°', yaw: 35, pitch: 16 },
      { label: 'Back 180°', yaw: 180, pitch: 12 },
    ];

    const outCanvas = document.createElement('canvas');
    outCanvas.width = cell * 4;
    outCanvas.height = cell;
    const octx = outCanvas.getContext('2d');

    for (let i = 0; i < angles.length; i++) {
      const { label, yaw, pitch } = angles[i];
      const ry = THREE.MathUtils.degToRad(yaw);
      const rp = THREE.MathUtils.degToRad(pitch);
      const dist = 1.95;
      cam.position.set(
        Math.sin(ry) * Math.cos(rp) * dist,
        0.56 + Math.sin(rp) * dist,
        Math.cos(ry) * Math.cos(rp) * dist
      );
      cam.lookAt(0, 0.56, 0);
      renderer.render(scene, cam);
      octx.drawImage(renderer.domElement, i * cell, 0);
      octx.fillStyle = 'rgba(0,0,0,0.6)';
      octx.fillRect(i * cell + 12, 12, 175, 28);
      octx.fillStyle = '#f8fafc';
      octx.font = 'bold 15px sans-serif';
      octx.fillText(label, i * cell + 20, 31);
    }

    const pngBlob = await new Promise((r) => outCanvas.toBlob(r, 'image/png'));
    await fetch('/save-preview', { method: 'POST', body: await pngBlob.arrayBuffer() });
    log('DONE');
  } catch (err) {
    log('ERROR: ' + (err?.stack || String(err)));
    await fetch('/fail', { method: 'POST', body: String(err?.stack || err) }).catch(() => {});
  }
}
run();
</script>
</body></html>`;

async function main() {
  await fs.mkdir(path.dirname(OUT_GLB), { recursive: true });
  await fs.mkdir(path.dirname(PREVIEW_PNG), { recursive: true });

  let doneResolve, doneReject;
  const donePromise = new Promise((res, rej) => { doneResolve = res; doneReject = rej; });

  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1').pathname;
    if (u === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(BUILDER_HTML);
      return;
    }
    if (u === '/log' && req.method === 'POST') {
      const c = []; for await (const x of req) c.push(x);
      console.log('[Logo3D]', Buffer.concat(c).toString('utf8'));
      res.writeHead(200); res.end('ok'); return;
    }
    if (u === '/save-glb' && req.method === 'POST') {
      const c = []; for await (const x of req) c.push(x);
      await fs.writeFile(OUT_GLB, Buffer.concat(c));
      res.writeHead(200); res.end('ok'); return;
    }
    if (u === '/save-preview' && req.method === 'POST') {
      const c = []; for await (const x of req) c.push(x);
      await fs.writeFile(PREVIEW_PNG, Buffer.concat(c));
      res.writeHead(200); res.end('ok');
      doneResolve();
      return;
    }
    if (u === '/fail' && req.method === 'POST') {
      const c = []; for await (const x of req) c.push(x);
      res.writeHead(200); res.end('ok');
      doneReject(new Error(Buffer.concat(c).toString('utf8')));
      return;
    }
    if (u.startsWith('/node_modules/')) {
      const fp = path.join(ROOT, u.slice(1));
      try {
        const data = await fs.readFile(fp);
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(data);
        return;
      } catch {}
    }
    res.writeHead(404); res.end('404');
  });

  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const browser = await findBrowser();
  const userDataDir = path.join(os.tmpdir(), `chrome-jierun-logo-${Date.now()}`);
  const child = spawn(browser, [
    '--headless=new',
    `--user-data-dir=${userDataDir}`,
    '--disable-gpu-sandbox',
    '--no-sandbox',
    '--enable-unsafe-swiftshader',
    `http://127.0.0.1:${port}/`,
  ], { stdio: 'ignore' });

  const timer = setTimeout(() => doneReject(new Error('Logo build timed out')), 90000);
  try {
    await donePromise;
    clearTimeout(timer);
    console.log('[Logo3D] Built:', OUT_GLB);
    console.log('[Logo3D] Preview:', PREVIEW_PNG);
  } finally {
    try { child.kill(); } catch {}
    srv.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
