import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'output');
const PUBLIC_DIR = path.join(ROOT, 'public');

const DEFAULT_URL = 'https://zhangqiang8878.github.io/ar-dance-code/';

function parseUrlArg() {
  const args = process.argv.slice(2);
  const idx = args.findIndex((a) => a === '--url' || a === '-u');
  if (idx !== -1 && args[idx + 1]) return args[idx + 1].trim();
  const inline = args.find((a) => a.startsWith('--url='));
  if (inline) return inline.slice('--url='.length).trim();
  return process.env.AR_URL?.trim() || DEFAULT_URL;
}

// Deterministic pseudo-random helper so tracking feature patterns are rich, unique, and reproducible
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildAsymmetricTrackingPattern(width, height) {
  const rand = mulberry32(20250418);
  const elements = [];

  // Rich non-repeating geometric facets & star constellations around the perimeter
  // (avoids center QR region x: 260..940, y: 400..1120 so QR stays ultra-clean)
  const palette = ['#ff4fd8', '#38e8ff', '#ffd166', '#a855f7', '#ff7aa2', '#7dd3fc', '#f8fafc'];

  const inQuietZone = (x, y) =>
    (x > 215 && x < 985 && y > 375 && y < 1165) ||
    (x > 240 && x < 960 && y > 85 && y < 335);

  // 1. Constellation network (unique triangle edges & high-contrast nodes -> great MindAR corners)
  const pts = [];
  for (let i = 0; i < 110; i++) {
    const x = 60 + rand() * (width - 120);
    const y = 60 + rand() * (height - 120);
    if (inQuietZone(x, y)) continue;
    pts.push({ x, y, r: 3 + rand() * 7, color: palette[Math.floor(rand() * palette.length)] });
  }

  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[i].x - pts[j].x;
      const dy = pts[i].y - pts[j].y;
      const d = Math.hypot(dx, dy);
      if (d > 40 && d < 165) {
        const opacity = (0.18 + (1 - d / 165) * 0.35).toFixed(2);
        elements.push(
          `<line x1="${pts[i].x.toFixed(1)}" y1="${pts[i].y.toFixed(1)}" x2="${pts[j].x.toFixed(1)}" y2="${pts[j].y.toFixed(1)}" stroke="${pts[i].color}" stroke-opacity="${opacity}" stroke-width="1.6"/>`
        );
      }
    }
  }

  // 2. Distinct faceted triangles & diamonds (crisp corners for FREAK descriptors)
  for (let i = 0; i < 65; i++) {
    const cx = 50 + rand() * (width - 100);
    const cy = 50 + rand() * (height - 100);
    if (inQuietZone(cx, cy)) continue;
    const size = 14 + rand() * 34;
    const angle = rand() * Math.PI * 2;
    const sides = rand() > 0.5 ? 3 : 4;
    const vertices = [];
    for (let s = 0; s < sides; s++) {
      const a = angle + (s * Math.PI * 2) / sides;
      const r = size * (0.7 + rand() * 0.45);
      vertices.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`);
    }
    const color = palette[Math.floor(rand() * palette.length)];
    const fillOp = (0.14 + rand() * 0.25).toFixed(2);
    elements.push(
      `<polygon points="${vertices.join(' ')}" fill="${color}" fill-opacity="${fillOp}" stroke="${color}" stroke-opacity="0.72" stroke-width="2"/>`
    );
  }

  // 3. Sharp star/dot nodes
  for (const p of pts) {
    elements.push(
      `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.r.toFixed(1)}" fill="${p.color}" fill-opacity="0.88"/>`
    );
  }

  // 4. Four UNIQUE asymmetric corner fiducial emblems (guarantees unambiguous 6DoF orientation)
  // Top-left: concentric broken rings + diagonal bars
  elements.push(`
    <g transform="translate(115, 115)">
      <circle cx="0" cy="0" r="56" fill="none" stroke="#38e8ff" stroke-width="5" stroke-dasharray="28 12 8 10"/>
      <polygon points="-28,-28 24,-10 -8,28" fill="#ff4fd8" fill-opacity="0.85"/>
      <rect x="-46" y="-46" width="16" height="16" fill="#ffd166"/>
      <rect x="26" y="-44" width="10" height="24" fill="#f8fafc"/>
      <circle cx="0" cy="0" r="10" fill="#09071a" stroke="#38e8ff" stroke-width="4"/>
    </g>
  `);

  // Top-right: hexagonal prism burst + stepped bars
  elements.push(`
    <g transform="translate(${width - 115}, 115)">
      <polygon points="0,-54 47,-27 47,27 0,54 -47,27 -47,-27" fill="none" stroke="#ff4fd8" stroke-width="5"/>
      <polygon points="0,-32 28,16 -28,16" fill="#38e8ff" fill-opacity="0.9"/>
      <line x1="-54" y1="0" x2="54" y2="0" stroke="#ffd166" stroke-width="4"/>
      <rect x="-36" y="-42" width="26" height="10" fill="#f8fafc"/>
      <circle cx="24" cy="-24" r="10" fill="#ffd166"/>
    </g>
  `);

  // Bottom-left: diagonal chevron equalizer + starburst
  elements.push(`
    <g transform="translate(115, ${height - 115})">
      <rect x="-50" y="-50" width="100" height="100" rx="18" fill="none" stroke="#ffd166" stroke-width="5" stroke-dasharray="18 8"/>
      <path d="M-34,24 L-8,-28 L18,12 L34,-18" fill="none" stroke="#38e8ff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
      <polygon points="-24,-34 -12,-14 -36,-14" fill="#ff4fd8"/>
      <circle cx="28" cy="28" r="12" fill="#f8fafc"/>
    </g>
  `);

  // Bottom-right: diamond reticle + crosshairs + unique dot grid
  elements.push(`
    <g transform="translate(${width - 115}, ${height - 115})">
      <polygon points="0,-58 58,0 0,58 -58,0" fill="none" stroke="#a855f7" stroke-width="5"/>
      <polygon points="0,-30 30,0 0,30 -30,0" fill="#ffd166" fill-opacity="0.88"/>
      <rect x="-46" y="28" width="28" height="12" fill="#38e8ff"/>
      <rect x="20" y="-44" width="24" height="14" fill="#ff4fd8"/>
      <circle cx="-24" cy="-24" r="9" fill="#f8fafc"/>
      <circle cx="0" cy="0" r="8" fill="#09071a"/>
    </g>
  `);

  // 5. Left & right vertical rhythm waveform bars (asymmetric heights for strong side features)
  const leftHeights = [26, 54, 34, 72, 46, 86, 38, 64, 92, 50, 76, 42, 68, 30, 58];
  const rightHeights = [62, 32, 82, 44, 68, 28, 90, 52, 36, 74, 48, 84, 38, 66, 24];
  leftHeights.forEach((len, idx) => {
    const y = 415 + idx * 48;
    const color = idx % 2 === 0 ? '#38e8ff' : '#ff4fd8';
    elements.push(`<rect x="52" y="${y}" width="${len}" height="12" rx="6" fill="${color}" fill-opacity="0.82"/>`);
    elements.push(`<rect x="${60 + len}" y="${y + 2}" width="10" height="8" rx="4" fill="#ffd166"/>`);
  });
  rightHeights.forEach((len, idx) => {
    const y = 415 + idx * 48;
    const color = idx % 2 === 0 ? '#ffd166' : '#a855f7';
    elements.push(
      `<rect x="${width - 52 - len}" y="${y}" width="${len}" height="12" rx="6" fill="${color}" fill-opacity="0.82"/>`
    );
    elements.push(`<rect x="${width - 70 - len}" y="${y + 2}" width="10" height="8" rx="4" fill="#38e8ff"/>`);
  });

  return elements.join('\n');
}

function escapeXml(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

async function generate() {
  const url = parseUrlArg();
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  await fs.mkdir(PUBLIC_DIR, { recursive: true });

  console.log(`[AR Code] Target URL: ${url}`);

  // 1. Generate pure high-res QR SVG & PNG
  const qrSvg = await QRCode.toString(url, {
    type: 'svg',
    errorCorrectionLevel: 'H',
    margin: 3,
    width: 1024,
    color: {
      dark: '#0f1024',
      light: '#ffffff',
    },
  });

  await fs.writeFile(path.join(OUTPUT_DIR, 'ar-code-qr.svg'), qrSvg, 'utf8');

  // Clean standalone AR QR PNG (1024x1160 with subtle caption bar)
  const qrBuffer = await QRCode.toBuffer(url, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 2,
    width: 860,
    color: {
      dark: '#0f1024',
      light: '#ffffff',
    },
  });

  const standaloneBackdropSvg = `
    <svg width="1024" height="1160" viewBox="0 0 1024 1160" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#110b29"/>
          <stop offset="50%" stop-color="#1c1142"/>
          <stop offset="100%" stop-color="#0d1b38"/>
        </linearGradient>
        <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#ff4fd8"/>
          <stop offset="50%" stop-color="#a855f7"/>
          <stop offset="100%" stop-color="#38e8ff"/>
        </linearGradient>
      </defs>
      <rect width="1024" height="1160" rx="44" fill="url(#bg)"/>
      <rect x="20" y="20" width="984" height="1120" rx="34" fill="none" stroke="url(#accent)" stroke-width="5" stroke-opacity="0.8"/>
      <rect x="62" y="62" width="900" height="900" rx="28" fill="#ffffff"/>
      <text x="512" y="1032" text-anchor="middle" fill="#ffffff" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="40" font-weight="700" letter-spacing="3">扫码开启 AR 实景 3D 美女热舞</text>
      <text x="512" y="1088" text-anchor="middle" fill="#a5b4fc" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="500">${escapeXml(url)}</text>
    </svg>
  `;

  await sharp(Buffer.from(standaloneBackdropSvg))
    .composite([{ input: qrBuffer, top: 82, left: 82 }])
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUTPUT_DIR, 'ar-code-qr.png'));

  // 1b. Generate dedicated Minimal Pure-Dancer AR QR SVG & PNG (points to ./simple.html)
  const simpleUrl = new URL('simple.html', url.endsWith('/') ? url : `${url}/`).href;
  const simpleQrSvg = await QRCode.toString(simpleUrl, {
    type: 'svg',
    errorCorrectionLevel: 'H',
    margin: 3,
    width: 1024,
    color: {
      dark: '#0f1024',
      light: '#ffffff',
    },
  });
  await fs.writeFile(path.join(OUTPUT_DIR, 'ar-code-simple.svg'), simpleQrSvg, 'utf8');

  const simpleQrBuffer = await QRCode.toBuffer(simpleUrl, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 2,
    width: 860,
    color: {
      dark: '#0f1024',
      light: '#ffffff',
    },
  });

  const simpleBackdropSvg = `
    <svg width="1024" height="1160" viewBox="0 0 1024 1160" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="sbg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0b1529"/>
          <stop offset="50%" stop-color="#141838"/>
          <stop offset="100%" stop-color="#1f1038"/>
        </linearGradient>
        <linearGradient id="saccent" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#38e8ff"/>
          <stop offset="100%" stop-color="#ff4fd8"/>
        </linearGradient>
      </defs>
      <rect width="1024" height="1160" rx="44" fill="url(#sbg)"/>
      <rect x="20" y="20" width="984" height="1120" rx="34" fill="none" stroke="url(#saccent)" stroke-width="5" stroke-opacity="0.85"/>
      <rect x="62" y="62" width="900" height="900" rx="28" fill="#ffffff"/>
      <text x="512" y="1032" text-anchor="middle" fill="#ffffff" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="38" font-weight="700" letter-spacing="2">极简 AR 码 · 扫码直开相机纯看跳舞</text>
      <text x="512" y="1088" text-anchor="middle" fill="#7dd3fc" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="500">${escapeXml(simpleUrl)}</text>
    </svg>
  `;

  await sharp(Buffer.from(simpleBackdropSvg))
    .composite([{ input: simpleQrBuffer, top: 82, left: 82 }])
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUTPUT_DIR, 'ar-code-simple.png'));

  // 2. Generate Printable High-Feature MindAR Tracking Card (1200x1600)
  const cardW = 1200;
  const cardH = 1600;
  const qrSize = 620;
  const cardQrPng = await QRCode.toBuffer(url, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 2,
    width: qrSize,
    color: {
      dark: '#0f1024',
      light: '#ffffff',
    },
  });

  const trackingPattern = buildAsymmetricTrackingPattern(cardW, cardH);

  const cardSvg = `
    <svg width="${cardW}" height="${cardH}" viewBox="0 0 ${cardW} ${cardH}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="stageGlow" cx="50%" cy="46%" r="58%">
          <stop offset="0%" stop-color="#3b1670"/>
          <stop offset="52%" stop-color="#190e38"/>
          <stop offset="100%" stop-color="#09071a"/>
        </radialGradient>
        <linearGradient id="neonBorder" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#ff4fd8"/>
          <stop offset="50%" stop-color="#ffd166"/>
          <stop offset="100%" stop-color="#38e8ff"/>
        </linearGradient>
        <linearGradient id="pillBg" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#ff4fd8"/>
          <stop offset="100%" stop-color="#38e8ff"/>
        </linearGradient>
      </defs>

      <!-- Deep stage background -->
      <rect width="${cardW}" height="${cardH}" fill="url(#stageGlow)"/>

      <!-- Subtle radial stage rings -->
      <circle cx="600" cy="765" r="465" fill="none" stroke="#ff4fd8" stroke-opacity="0.24" stroke-width="3" stroke-dasharray="14 10"/>
      <circle cx="600" cy="765" r="520" fill="none" stroke="#38e8ff" stroke-opacity="0.22" stroke-width="2" stroke-dasharray="6 12"/>
      <circle cx="600" cy="765" r="575" fill="none" stroke="#ffd166" stroke-opacity="0.16" stroke-width="2"/>

      <!-- Asymmetric high-contrast MindAR tracking artwork -->
      ${trackingPattern}

      <!-- Outer frame -->
      <rect x="28" y="28" width="${cardW - 56}" height="${cardH - 56}" rx="42" fill="none" stroke="url(#neonBorder)" stroke-width="7"/>

      <!-- Header badge -->
      <rect x="370" y="96" width="460" height="58" rx="29" fill="url(#pillBg)"/>
      <text x="600" y="135" text-anchor="middle" fill="#09071a" font-family="Segoe UI, Microsoft YaHei, sans-serif" font-size="27" font-weight="800" letter-spacing="4">AR CODE · 实景追踪卡片</text>

      <!-- Main Chinese title -->
      <text x="600" y="242" text-anchor="middle" fill="#ffffff" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif" font-size="66" font-weight="800" letter-spacing="5">AR 实景三维热舞</text>
      <text x="600" y="302" text-anchor="middle" fill="#c4b5fd" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="600" letter-spacing="5">LIVE 3D DANCER AUGMENTED REALITY</text>

      <!-- Central QR Stage Frame (clean high-contrast quiet zone) -->
      <rect x="242" y="418" width="716" height="716" rx="44" fill="#0f0a24" stroke="url(#neonBorder)" stroke-width="6"/>
      <rect x="270" y="446" width="660" height="660" rx="30" fill="#ffffff"/>

      <!-- Scan corner brackets around QR box -->
      <path d="M226,496 L226,404 L318,404" fill="none" stroke="#38e8ff" stroke-width="10" stroke-linecap="round"/>
      <path d="M974,496 L974,404 L882,404" fill="none" stroke="#ff4fd8" stroke-width="10" stroke-linecap="round"/>
      <path d="M226,1056 L226,1148 L318,1148" fill="none" stroke="#ffd166" stroke-width="10" stroke-linecap="round"/>
      <path d="M974,1056 L974,1148 L882,1148" fill="none" stroke="#a855f7" stroke-width="10" stroke-linecap="round"/>

      <!-- Bottom guide box -->
      <rect x="190" y="1205" width="820" height="225" rx="28" fill="#0d0821" fill-opacity="0.86" stroke="#38e8ff" stroke-opacity="0.55" stroke-width="3"/>
      <text x="600" y="1264" text-anchor="middle" fill="#ffd166" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="34" font-weight="700">手机扫描二维码 · 选择舞蹈并开启相机体验</text>
      <text x="600" y="1322" text-anchor="middle" fill="#e2e8f0" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="25">模式 1：实景相机自由摆放（支持缩放 / 旋转 / 拍照）</text>
      <text x="600" y="1364" text-anchor="middle" fill="#e2e8f0" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="25">模式 2：切换「卡片追踪」并将镜头对准本卡片立起 3D 舞台</text>
      <text x="600" y="1406" text-anchor="middle" fill="#94a3b8" font-family="Segoe UI, Arial, sans-serif" font-size="20">${escapeXml(url)}</text>
    </svg>
  `;

  const cardPath = path.join(OUTPUT_DIR, 'ar-card-printable.png');
  await sharp(Buffer.from(cardSvg))
    .composite([{ input: cardQrPng, top: 466, left: 290 }])
    .png({ compressionLevel: 9 })
    .toFile(cardPath);

  // Also copy smaller web preview copy into public/ so users inside the AR app can open/save the card!
  await sharp(cardPath)
    .resize(600, 800)
    .png({ quality: 88, compressionLevel: 9 })
    .toFile(path.join(PUBLIC_DIR, 'ar-card-preview.png'));

  // 3. Create output/preview.html for instant PC-screen scanning & printing
  const previewHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AR 码成品预览 — 手机扫码体验 3D 美女热舞</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif;
      background: radial-gradient(circle at top, #1f1147, #09071a 70%);
      color: #f8fafc;
      padding: 28px 20px 60px;
    }
    .wrap { max-width: 1120px; margin: 0 auto; }
    header { text-align: center; margin-bottom: 28px; }
    h1 { margin: 0 0 8px; font-size: 28px; background: linear-gradient(90deg, #ff4fd8, #ffd166, #38e8ff); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
    .url { display: inline-block; padding: 6px 14px; border-radius: 999px; background: rgba(255,255,255,0.08); color: #93c5fd; font-size: 14px; text-decoration: none; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 28px; align-items: start; }
    .card {
      background: rgba(255,255,255,0.05);
      border: 1px solid rgba(255,255,255,0.14);
      border-radius: 22px;
      padding: 20px;
      text-align: center;
      backdrop-filter: blur(12px);
    }
    .card h2 { margin: 0 0 8px; font-size: 19px; color: #fde68a; }
    .card p { margin: 0 0 16px; font-size: 13px; color: #cbd5e1; line-height: 1.6; }
    .card img { width: 100%; max-width: 460px; border-radius: 14px; box-shadow: 0 18px 50px rgba(0,0,0,0.5); }
    .actions { margin-top: 14px; display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }
    .btn {
      padding: 9px 18px; border-radius: 10px; border: none; cursor: pointer;
      background: linear-gradient(135deg, #ff4fd8, #6366f1); color: #fff; font-weight: 600;
      text-decoration: none; font-size: 14px;
    }
    .btn.secondary { background: rgba(255,255,255,0.12); }
    @media print {
      body { background: #fff; padding: 0; }
      header, .hide-print, .card:first-child { display: none !important; }
      .card { border: none; padding: 0; background: none; }
      .card img { max-width: 100%; box-shadow: none; border-radius: 0; }
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>AR 实景 3D 美女热舞 — AR 码成品页</h1>
      <a class="url" href="${escapeXml(url)}" target="_blank" rel="noopener">${escapeXml(url)}</a>
    </header>
    <div class="grid">
      <div class="card">
        <h2>极简纯舞者 AR 码（直开相机 · 零按钮）</h2>
        <p>扫码直接触发相机权限，全屏只有舞者在实景中跳舞，无任何按钮和界面干扰。<br/><a class="url" style="margin-top:6px;font-size:12px;" href="${escapeXml(simpleUrl)}" target="_blank" rel="noopener">${escapeXml(simpleUrl)}</a></p>
        <img src="./ar-code-simple.png" alt="极简纯舞者 AR 二维码" />
        <div class="actions hide-print">
          <a class="btn" href="./ar-code-simple.png" download="ar-code-simple.png">下载极简 PNG</a>
          <a class="btn secondary" href="./ar-code-simple.svg" download="ar-code-simple.svg">下载极简 SVG</a>
        </div>
      </div>
      <div class="card">
        <h2>完整版 AR 二维码（多模式 / 录像 / 换舞）</h2>
        <p>使用手机扫码，先预览舞蹈，再点击开启相机或空间 AR。</p>
        <img src="./ar-code-qr.png" alt="AR 二维码" />
        <div class="actions hide-print">
          <a class="btn" href="./ar-code-qr.png" download="ar-code-qr.png">下载 PNG</a>
          <a class="btn secondary" href="./ar-code-qr.svg" download="ar-code-qr.svg">下载 SVG</a>
        </div>
      </div>
      <div class="card">
        <h2>AR 追踪卡片（支持打印 & 对准屏幕追踪）</h2>
        <p>既可直接扫码打开，又可在页面的「卡片追踪」模式下将镜头对准本卡片，让 3D 美女实时站在卡片表面跳舞！</p>
        <img src="./ar-card-printable.png" alt="AR 追踪卡片" />
        <div class="actions hide-print">
          <a class="btn" href="./ar-card-printable.png" download="ar-card-printable.png">下载高清追踪卡片</a>
          <button class="btn secondary" onclick="window.print()">打印追踪卡片</button>
        </div>
      </div>
    </div>
  </div>
</body>
</html>
`;

  await fs.writeFile(path.join(OUTPUT_DIR, 'preview.html'), previewHtml, 'utf8');

  console.log('[AR Code] Generated:');
  console.log('  - output/ar-code-qr.png');
  console.log('  - output/ar-code-qr.svg');
  console.log('  - output/ar-code-simple.png');
  console.log('  - output/ar-code-simple.svg');
  console.log('  - output/ar-card-printable.png');
  console.log('  - output/preview.html');
  console.log('  - public/ar-card-preview.png');
}

generate().catch((err) => {
  console.error('[AR Code] Generation failed:', err);
  process.exit(1);
});
