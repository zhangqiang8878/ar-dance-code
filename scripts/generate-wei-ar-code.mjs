import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'output');
const POSTER_SRC = path.join(ROOT, 'public', 'videos', 'wei-dance-poster.jpg');

function parseUrlArg() {
  const idx = process.argv.indexOf('--url');
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1].trim();
  }
  return 'https://zhangqiang8878.github.io/ar-dance-code/wei-dance.html';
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
  const targetUrl = parseUrlArg();
  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  // 1. Pure Vector SVG QR Code (H-level error correction)
  const qrSvg = await QRCode.toString(targetUrl, {
    type: 'svg',
    errorCorrectionLevel: 'H',
    margin: 3,
    width: 1024,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  await fs.writeFile(path.join(OUTPUT_DIR, 'ar-code-wei-dance.svg'), qrSvg, 'utf8');

  // 2. Pure Minimalist Square PNG QR Code (zero decoration, easiest to embed anywhere)
  const pureQrBuf = await QRCode.toBuffer(targetUrl, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 3,
    width: 1024,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  await fs.writeFile(path.join(OUTPUT_DIR, 'ar-code-wei-dance-pure.png'), pureQrBuf);

  // 3. Concise Branded AR Code Card (1024x1180) with clean smiling center badge (<17% QR width)
  const qrSize = 860;
  const qrBuf = await QRCode.toBuffer(targetUrl, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 2,
    width: qrSize,
    color: { dark: '#0f172a', light: '#ffffff' },
  });

  const posterMeta = await sharp(POSTER_SRC).metadata();
  const pw = posterMeta.width || 705;
  const ph = posterMeta.height || 1095;
  const cropSide = Math.min(pw, Math.round(ph * 0.44));
  const cropLeft = Math.max(0, Math.round((pw - cropSide) * 0.52));
  const cropTop = Math.max(0, Math.round(ph * 0.05));

  const badgeSize = 144;
  const circleMask = Buffer.from(
    `<svg width="${badgeSize}" height="${badgeSize}"><circle cx="${badgeSize / 2}" cy="${badgeSize / 2}" r="${badgeSize / 2 - 2}" fill="#fff"/></svg>`
  );
  const portraitBadge = await sharp(POSTER_SRC)
    .extract({
      left: cropLeft,
      top: cropTop,
      width: Math.min(cropSide, pw - cropLeft),
      height: Math.min(cropSide, ph - cropTop),
    })
    .resize(badgeSize, badgeSize, { fit: 'cover', position: 'north' })
    .composite([{ input: circleMask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const badgeRingSvg = Buffer.from(`
    <svg width="166" height="166" xmlns="http://www.w3.org/2000/svg">
      <circle cx="83" cy="83" r="81" fill="#ffffff"/>
      <circle cx="83" cy="83" r="75" fill="#0f172a" stroke="#38bdf8" stroke-width="4"/>
    </svg>
  `);
  const badgeWithRing = await sharp(badgeRingSvg)
    .composite([{ input: portraitBadge, top: 11, left: 11 }])
    .png()
    .toBuffer();

  const cardBg = Buffer.from(`
    <svg width="1024" height="1180" viewBox="0 0 1024 1180" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0b1120"/>
          <stop offset="55%" stop-color="#111c33"/>
          <stop offset="100%" stop-color="#070b14"/>
        </linearGradient>
        <linearGradient id="edge" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#38e8ff"/>
          <stop offset="50%" stop-color="#60a5fa"/>
          <stop offset="100%" stop-color="#34d399"/>
        </linearGradient>
      </defs>
      <rect width="1024" height="1180" rx="44" fill="url(#bg)"/>
      <rect x="20" y="20" width="984" height="1140" rx="34" fill="none" stroke="url(#edge)" stroke-width="4.5"/>
      <rect x="62" y="62" width="900" height="900" rx="28" fill="#ffffff"/>
      <text x="512" y="1034" text-anchor="middle" fill="#ffffff" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="38" font-weight="700" letter-spacing="2">扫码直出 · 魏总 3D 实景热舞 AR</text>
      <text x="512" y="1084" text-anchor="middle" fill="#7dd3fc" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="22" font-weight="600">直接调用相机扫描平面 · 固定人物三维跳舞</text>
      <text x="512" y="1126" text-anchor="middle" fill="#94a3b8" font-family="Segoe UI, Arial, sans-serif" font-size="18">${escapeXml(targetUrl)}</text>
    </svg>
  `);

  await sharp(cardBg)
    .composite([
      { input: qrBuf, top: 82, left: 82 },
      { input: badgeWithRing, top: Math.round(512 - 83), left: Math.round(512 - 83) },
    ])
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUTPUT_DIR, 'ar-code-wei-dance.png'));

  console.log('Generated Wei Dance concise AR codes:');
  console.log('  URL: ', targetUrl);
  console.log('  PNG:  output/ar-code-wei-dance.png');
  console.log('  PURE: output/ar-code-wei-dance-pure.png');
  console.log('  SVG:  output/ar-code-wei-dance.svg');
}

generate().catch((err) => {
  console.error(err);
  process.exit(1);
});
