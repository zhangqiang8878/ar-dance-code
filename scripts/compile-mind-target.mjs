import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CARD_PATH = path.join(ROOT, 'output', 'ar-card-printable.png');
const OUT_MIND = path.join(ROOT, 'public', 'targets', 'ar-card.mind');
const VENDOR_DIR = path.join(ROOT, 'public', 'vendor', 'mindar');

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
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
<head><meta charset="utf-8"><title>MindAR Target Compiler</title></head>
<body>
<pre id="log">Starting...</pre>
<script type="module">
  import { Compiler } from '/vendor/mindar/mindar-image.prod.js';

  const logEl = document.getElementById('log');
  function log(msg) {
    logEl.textContent += '\\n' + msg;
    fetch('/log', { method: 'POST', body: String(msg) }).catch(() => {});
  }

  async function run() {
    try {
      log('Loading AR tracking card image...');
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = '/target.png';
      });
      log('Loaded image: ' + img.width + 'x' + img.height);

      const compiler = new Compiler();
      let lastPct = -1;
      const dataList = await compiler.compileImageTargets([img], (progress) => {
        const pct = Math.floor(progress);
        if (pct >= lastPct + 10 || pct === 100) {
          lastPct = pct;
          log('Compiling: ' + pct + '%');
        }
      });

      const d0 = dataList[0];
      const matchPts = d0.matchingData.reduce((s, m) => s + m.maximaPoints.length + m.minimaPoints.length, 0);
      const trackPts = d0.trackingData.reduce((s, t) => s + t.points.length, 0);
      log('Compiled! Feature points -> matching: ' + matchPts + ', tracking: ' + trackPts);

      const exported = compiler.exportData();
      const resp = await fetch('/save-mind', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Match-Points': String(matchPts),
          'X-Track-Points': String(trackPts),
        },
        body: exported,
      });
      if (!resp.ok) throw new Error('Failed to save .mind: ' + resp.status);
      log('DONE');
    } catch (err) {
      log('ERROR: ' + (err?.stack || err?.message || String(err)));
      await fetch('/fail', { method: 'POST', body: String(err?.stack || err) }).catch(() => {});
    }
  }

  run();
</script>
</body>
</html>`;

async function main() {
  await fs.mkdir(path.dirname(OUT_MIND), { recursive: true });

  // Prepare an optimal 660x880 PNG buffer for MindAR compilation (fast tracking, compact .mind)
  const targetPngBuf = await sharp(CARD_PATH)
    .resize(660, 880, { fit: 'fill' })
    .png()
    .toBuffer();

  let doneResolve;
  let doneReject;
  const donePromise = new Promise((res, rej) => {
    doneResolve = res;
    doneReject = rej;
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(COMPILER_HTML);
        return;
      }
      if (url.pathname === '/target.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(targetPngBuf);
        return;
      }
      if (url.pathname.startsWith('/vendor/mindar/')) {
        const fileName = path.basename(url.pathname);
        const filePath = path.join(VENDOR_DIR, fileName);
        const content = await fs.readFile(filePath);
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(content);
        return;
      }
      if (url.pathname === '/log' && req.method === 'POST') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        console.log('[MindAR Compiler]', Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200);
        res.end('ok');
        return;
      }
      if (url.pathname === '/save-mind' && req.method === 'POST') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const buf = Buffer.concat(chunks);
        await fs.writeFile(OUT_MIND, buf);
        res.writeHead(200);
        res.end('saved');
        doneResolve({
          bytes: buf.length,
          matchPoints: Number(req.headers['x-match-points'] || 0),
          trackPoints: Number(req.headers['x-track-points'] || 0),
        });
        return;
      }
      if (url.pathname === '/fail' && req.method === 'POST') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        res.writeHead(200);
        res.end('noted');
        doneReject(new Error(Buffer.concat(chunks).toString('utf8')));
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    } catch (err) {
      res.writeHead(500);
      res.end(String(err));
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const compilerUrl = `http://127.0.0.1:${port}/`;

  const browserPath = await findBrowser();
  if (!browserPath) {
    server.close();
    throw new Error('Chrome/Edge not found for headless MindAR compilation.');
  }

  console.log(`[MindAR Compiler] Launching headless browser at ${compilerUrl}`);
  const child = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu-sandbox',
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--autoplay-policy=no-user-gesture-required',
      compilerUrl,
    ],
    { stdio: 'ignore' }
  );

  const timeout = setTimeout(() => {
    doneReject(new Error('MindAR compilation timed out after 90s'));
  }, 90000);

  try {
    const result = await donePromise;
    clearTimeout(timeout);
    console.log(
      `[MindAR Compiler] Saved ${OUT_MIND} (${(result.bytes / 1024).toFixed(1)} KB, matchPts=${result.matchPoints}, trackPts=${result.trackPoints})`
    );
  } finally {
    try {
      child.kill();
    } catch {}
    server.close();
  }
}

main().catch((err) => {
  console.error('[MindAR Compiler] Failed:', err);
  process.exit(1);
});
