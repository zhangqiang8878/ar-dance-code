import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'output');
const PUBLIC_DIR = path.join(ROOT, 'public');
const POSTER_SRC = path.join(PUBLIC_DIR, 'videos', 'wei-dance-poster.jpg');

function parseUrlArg() {
  const args = process.argv.slice(2);
  const idx = args.findIndex((a) => a === '--url' || a === '-u');
  if (idx !== -1 && args[idx + 1]) return args[idx + 1].trim();
  const inline = args.find((a) => a.startsWith('--url='));
  if (inline) return inline.slice('--url='.length).trim();
  return 'https://zhangqiang8878.github.io/ar-dance-code/wei-dance.html';
}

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
  const rand = mulberry32(20261231);
  const elements = [];
  const palette = ['#38e8ff', '#ff4fd8', '#ffd166', '#a855f7', '#34d399', '#7dd3fc', '#f8fafc'];

  // Keep QR quiet zone and header typography free of tracking artwork
  const inQuietZone = (x, y) =>
    (x > 205 && x < 995 && y > 370 && y < 1175) ||
    (x > 210 && x < 990 && y > 70 && y < 335) ||
    (x > 170 && x < 1030 && y > 1190 && y < 1450);

  const pts = [];
  for (let i = 0; i < 115; i++) {
    const x = 55 + rand() * (width - 110);
    const y = 55 + rand() * (height - 110);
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

  for (let i = 0; i < 68; i++) {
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

  for (const p of pts) {
    elements.push(
      `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.r.toFixed(1)}" fill="${p.color}" fill-opacity="0.88"/>`
    );
  }

  elements.push(`
    <g transform="translate(115, 115)">
      <circle cx="0" cy="0" r="56" fill="none" stroke="#38e8ff" stroke-width="5" stroke-dasharray="28 12 8 10"/>
      <polygon points="-28,-28 24,-10 -8,28" fill="#ff4fd8" fill-opacity="0.85"/>
      <rect x="-46" y="-46" width="16" height="16" fill="#ffd166"/>
      <rect x="26" y="-44" width="10" height="24" fill="#f8fafc"/>
      <circle cx="0" cy="0" r="10" fill="#09071a" stroke="#38e8ff" stroke-width="4"/>
    </g>
  `);
  elements.push(`
    <g transform="translate(${width - 115}, 115)">
      <polygon points="0,-54 47,-27 47,27 0,54 -47,27 -47,-27" fill="none" stroke="#ff4fd8" stroke-width="5"/>
      <polygon points="0,-32 28,16 -28,16" fill="#38e8ff" fill-opacity="0.9"/>
      <line x1="-54" y1="0" x2="54" y2="0" stroke="#ffd166" stroke-width="4"/>
      <rect x="-36" y="-42" width="26" height="10" fill="#f8fafc"/>
      <circle cx="24" cy="-24" r="10" fill="#ffd166"/>
    </g>
  `);
  elements.push(`
    <g transform="translate(115, ${height - 115})">
      <rect x="-50" y="-50" width="100" height="100" rx="18" fill="none" stroke="#ffd166" stroke-width="5" stroke-dasharray="18 8"/>
      <path d="M-34,24 L-8,-28 L18,12 L34,-18" fill="none" stroke="#38e8ff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
      <polygon points="-24,-34 -12,-14 -36,-14" fill="#ff4fd8"/>
      <circle cx="28" cy="28" r="12" fill="#f8fafc"/>
    </g>
  `);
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

  const leftHeights = [28, 58, 36, 76, 48, 90, 40, 68, 96, 52, 80, 44, 70, 32, 62];
  const rightHeights = [64, 34, 86, 46, 72, 30, 94, 54, 38, 78, 50, 88, 40, 68, 26];
  leftHeights.forEach((len, idx) => {
    const y = 415 + idx * 48;
    const color = idx % 2 === 0 ? '#38e8ff' : '#34d399';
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

  const cardW = 1200;
  const cardH = 1600;
  const qrSize = 620;
  const cardQrPng = await QRCode.toBuffer(url, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 2,
    width: qrSize,
    color: { dark: '#0f1024', light: '#ffffff' },
  });

  const badgeSize = 126;
  const circleMask = Buffer.from(
    `<svg width="${badgeSize}" height="${badgeSize}"><circle cx="${badgeSize / 2}" cy="${badgeSize / 2}" r="${badgeSize / 2 - 2}" fill="#fff"/></svg>`
  );
  const portraitBadge = await sharp(POSTER_SRC)
    .resize(badgeSize, badgeSize, { fit: 'cover', position: 'north' })
    .composite([{ input: circleMask, blend: 'dest-in' }])
    .png()
    .toBuffer();
  const badgeRing = Buffer.from(
    `<svg width="138" height="138"><circle cx="69" cy="69" r="67" fill="#ffffff" stroke="#38e8ff" stroke-width="4"/></svg>`
  );

  const trackingPattern = buildAsymmetricTrackingPattern(cardW, cardH);
  const cardSvg = `
    <svg width="${cardW}" height="${cardH}" viewBox="0 0 ${cardW} ${cardH}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="stageGlow" cx="50%" cy="46%" r="60%">
          <stop offset="0%" stop-color="#0e3a52"/>
          <stop offset="55%" stop-color="#101833"/>
          <stop offset="100%" stop-color="#070b18"/>
        </radialGradient>
        <linearGradient id="neonBorder" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#38e8ff"/>
          <stop offset="50%" stop-color="#60a5fa"/>
          <stop offset="100%" stop-color="#34d399"/>
        </linearGradient>
        <linearGradient id="pillBg" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#38e8ff"/>
          <stop offset="100%" stop-color="#34d399"/>
        </linearGradient>
      </defs>
      <rect width="${cardW}" height="${cardH}" fill="url(#stageGlow)"/>
      ${trackingPattern}
      <rect x="28" y="28" width="${cardW - 56}" height="${cardH - 56}" rx="42" fill="none" stroke="url(#neonBorder)" stroke-width="7"/>

      <rect x="335" y="96" width="530" height="56" rx="28" fill="url(#pillBg)"/>
      <text x="600" y="133" text-anchor="middle" fill="#06131c" font-family="Microsoft YaHei, Segoe UI, sans-serif" font-size="26" font-weight="800" letter-spacing="2">微信扫码 · 全息视频实景追踪卡</text>
      <text x="600" y="246" text-anchor="middle" fill="#ffffff" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="70" font-weight="800" letter-spacing="6">魏总全息热舞 AR</text>
      <text x="600" y="304" text-anchor="middle" fill="#7dd3fc" font-family="Segoe UI, Arial, sans-serif" font-size="25" font-weight="600" letter-spacing="3">6DOF IMAGE-TRACKED HOLOGRAPHIC VIDEO</text>

      <rect x="242" y="418" width="716" height="716" rx="44" fill="#0f1024" stroke="url(#neonBorder)" stroke-width="6"/>
      <rect x="270" y="446" width="660" height="660" rx="30" fill="#ffffff"/>

      <path d="M226,496 L226,404 L318,404" fill="none" stroke="#38e8ff" stroke-width="10" stroke-linecap="round"/>
      <path d="M974,496 L974,404 L882,404" fill="none" stroke="#34d399" stroke-width="10" stroke-linecap="round"/>
      <path d="M226,1056 L226,1148 L318,1148" fill="none" stroke="#ffd166" stroke-width="10" stroke-linecap="round"/>
      <path d="M974,1056 L974,1148 L882,1148" fill="none" stroke="#a855f7" stroke-width="10" stroke-linecap="round"/>

      <rect x="185" y="1205" width="830" height="230" rx="28" fill="#070d1d" fill-opacity="0.88" stroke="#38e8ff" stroke-opacity="0.55" stroke-width="3"/>
      <text x="600" y="1262" text-anchor="middle" fill="#38e8ff" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="34" font-weight="700">微信扫码后 · 将镜头对准本卡片锁定全息人物</text>
      <text x="600" y="1316" text-anchor="middle" fill="#e2e8f0" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="25">支持直接打印本卡，或在电脑 / 另一台手机全屏展示</text>
      <text x="600" y="1362" text-anchor="middle" fill="#e2e8f0" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="25">平放桌面用「平放模式」 · 屏幕竖放切换「竖放模式」</text>
      <text x="600" y="1408" text-anchor="middle" fill="#94a3b8" font-family="Segoe UI, Arial, sans-serif" font-size="19">${escapeXml(url)}</text>
    </svg>
  `;

  const outCardPath = path.join(OUTPUT_DIR, 'ar-card-wei-dance.png');
  await sharp(Buffer.from(cardSvg))
    .composite([
      { input: cardQrPng, top: 466, left: 290 },
      { input: badgeRing, top: 466 + 241, left: 290 + 241 },
      { input: portraitBadge, top: 466 + 247, left: 290 + 247 },
    ])
    .png({ compressionLevel: 9 })
    .toFile(outCardPath);

  await sharp(outCardPath)
    .resize(900, 1200)
    .png({ compressionLevel: 9 })
    .toFile(path.join(PUBLIC_DIR, 'ar-card-wei-dance.png'));

  console.log('[Wei Tracking Card] Generated:');
  console.log('  URL:', url);
  console.log('  - output/ar-card-wei-dance.png (1200x1600 print)');
  console.log('  - public/ar-card-wei-dance.png (900x1200 web/download)');
}

generate().catch((err) => {
  console.error('[Wei Tracking Card] Failed:', err);
  process.exit(1);
});
