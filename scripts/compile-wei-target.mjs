import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_MIND = path.join(ROOT, 'public', 'targets', 'wei-card.mind');
const VENDOR_DIR = path.join(ROOT, 'public', 'vendor', 'mindar');

const TARGET_SPECS = [
  {
    name: 'wei-tracking-card',
    src: path.join(ROOT, 'output', 'ar-card-wei-dance.png'),
    width: 660,
    height: 880,
  },
  {
    name: 'wei-legacy-qr-card',
    src: path.join(ROOT, 'output', 'ar-code-wei-dance.png'),
    width: 640,
    height: 738,
  },
];

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

async function findBrowser() {
  for (const p of CHROME_CANDIDATES) {
    try {
      await fs.access(p);
      return p;
    } catch {}
  }
  return null;
}

const COMPILER_HTML = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>MindAR Wei Target Compiler</title></head>
<body>
<script type="module">
  import { Compiler } from '/vendor/mindar/mindar-image.prod.js';
  async function loadImg(url) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('load fail ' + url)); img.src = url; });
    return img;
  }
  try {
    const imgs = [];
    for (let i = 0; i < 2; i++) imgs.push(await loadImg('/target' + i + '.png'));
    const compiler = new Compiler();
    const dataList = await compiler.compileImageTargets(imgs, () => {});
    const stats = dataList.map(d => ({
      match: d.matchingData.reduce((s, m) => s + m.maximaPoints.length + m.minimaPoints.length, 0),
      track: d.trackingData.map(t => t.points.length),
    }));
    const exported = compiler.exportData();
    const resp = await fetch('/save-mind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Stats': JSON.stringify(stats) },
      body: exported,
    });
    if (!resp.ok) throw new Error('save failed ' + resp.status);
  } catch (err) {
    await fetch('/fail', { method: 'POST', body: String(err?.stack || err) }).catch(() => {});
  }
</script>
</body>
</html>`;

async function main() {
  const targetBufs = [];
  for (const spec of TARGET_SPECS) {
    const buf = await sharp(spec.src)
      .resize(spec.width, spec.height, { fit: 'fill' })
      .png()
      .toBuffer();
    targetBufs.push(buf);
  }

  let doneResolve, doneReject;
  const donePromise = new Promise((res, rej) => { doneResolve = res; doneReject = rej; });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(COMPILER_HTML);
        return;
      }
      if (url.pathname.startsWith('/target') && url.pathname.endsWith('.png')) {
        const idx = Number(url.pathname.match(/target(\d)\.png/)?.[1]);
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(targetBufs[idx]);
        return;
      }
      if (url.pathname.startsWith('/vendor/mindar/')) {
        const filePath = path.join(VENDOR_DIR, path.basename(url.pathname));
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(await fs.readFile(filePath));
        return;
      }
      if (url.pathname === '/save-mind' && req.method === 'POST') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const buf = Buffer.concat(chunks);
        await fs.mkdir(path.dirname(OUT_MIND), { recursive: true });
        await fs.writeFile(OUT_MIND, buf);
        res.writeHead(200);
        res.end('ok');
        doneResolve({ bytes: buf.length, stats: JSON.parse(req.headers['x-stats'] || '[]') });
        return;
      }
      if (url.pathname === '/fail' && req.method === 'POST') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        res.writeHead(200);
        res.end('ok');
        doneReject(new Error(Buffer.concat(chunks).toString('utf8')));
        return;
      }
      res.writeHead(404);
      res.end();
    } catch (err) {
      res.writeHead(500);
      res.end(String(err));
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const browserPath = await findBrowser();
  if (!browserPath) throw new Error('Chrome/Edge not found');

  const child = spawn(browserPath, [
    '--headless=new',
    '--disable-gpu-sandbox',
    '--no-sandbox',
    '--enable-unsafe-swiftshader',
    `http://127.0.0.1:${port}/`,
  ], { stdio: 'ignore' });

  const timeout = setTimeout(() => doneReject(new Error('MindAR compile timed out')), 90000);
  try {
    const result = await donePromise;
    clearTimeout(timeout);
    console.log(`[Wei MindAR] Saved ${OUT_MIND} (${(result.bytes / 1024).toFixed(1)} KB)`);
    result.stats.forEach((s, i) => {
      console.log(`  target ${i} (${TARGET_SPECS[i].name}): matchPts=${s.match}, trackLayerPoints=${JSON.stringify(s.track)}`);
    });
  } finally {
    try { child.kill(); } catch {}
    server.close();
  }
}

main().catch((err) => {
  console.error('[Wei MindAR] Compile failed:', err);
  process.exit(1);
});
