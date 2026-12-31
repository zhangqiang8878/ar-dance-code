import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'output');
const POSTER_SRC = path.join(ROOT, 'public', 'videos', 'newyear-poster.jpg');
const DEFAULT_URL = 'https://zhangqiang8878.github.io/ar-dance-code/newyear-ar.html';

function parseUrlArg() {
  const idx = process.argv.indexOf('--url');
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1].trim();
  }
  return DEFAULT_URL;
}

function escapeXml(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function isFinderCell(row, col, count) {
  const inTL = row < 7 && col < 7;
  const inTR = row < 7 && col >= count - 7;
  const inBL = row >= count - 7 && col < 7;
  return inTL || inTR || inBL;
}

function isCenterCutout(row, col, count, cutoutModules) {
  const center = (count - 1) / 2;
  const half = cutoutModules / 2;
  return Math.abs(row - center) <= half && Math.abs(col - center) <= half;
}

/**
 * Builds a high-contrast festive stylized SVG QR matrix (deep imperial crimson
 * rounded modules + precision finder patterns on warm ivory) guaranteed for
 * fast WeChat scanning with H-level error correction.
 */
function buildFestiveQrSvg(targetUrl, size = 760, { cutoutRatio = 0.155 } = {}) {
  const qr = QRCode.create(targetUrl, { errorCorrectionLevel: 'H' });
  const count = qr.modules.size;
  const quiet = 4;
  const totalModules = count + quiet * 2;
  const cell = size / totalModules;
  const offset = quiet * cell;
  const cutoutModules = count * cutoutRatio;

  const dataDots = [];
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (!qr.modules.get(r, c)) continue;
      if (isFinderCell(r, c, count)) continue;
      if (cutoutRatio > 0 && isCenterCutout(r, c, count, cutoutModules)) continue;
      const x = offset + c * cell;
      const y = offset + r * cell;
      // Keep full module fill with gentle rounded styling so adjacent dark modules
      // stay continuous and scan instantaneously in WeChat and OpenCV/ZXing
      const w = cell + 0.35;
      const rx = cell * 0.18;
      dataDots.push(
        `<rect x="${(x - 0.17).toFixed(2)}" y="${(y - 0.17).toFixed(2)}" width="${w.toFixed(2)}" height="${w.toFixed(2)}" rx="${rx.toFixed(2)}" />`
      );
    }
  }

  // Exact-geometry stylized finder patterns (7x7 outer dark, 5x5 ivory gap, 3x3 inner dark)
  const finderOrigins = [
    [0, 0],
    [count - 7, 0],
    [0, count - 7],
  ];
  const finders = finderOrigins
    .map(([fc, fr]) => {
      const fx = offset + fc * cell;
      const fy = offset + fr * cell;
      const outer = 7 * cell;
      const mid = 5 * cell;
      const inner = 3 * cell;
      return `
        <g>
          <rect x="${fx.toFixed(2)}" y="${fy.toFixed(2)}" width="${outer.toFixed(2)}" height="${outer.toFixed(2)}" rx="${(cell * 0.72).toFixed(2)}" fill="#4c0610"/>
          <rect x="${(fx + cell).toFixed(2)}" y="${(fy + cell).toFixed(2)}" width="${mid.toFixed(2)}" height="${mid.toFixed(2)}" rx="${(cell * 0.45).toFixed(2)}" fill="#fffdf8"/>
          <rect x="${(fx + 2 * cell).toFixed(2)}" y="${(fy + 2 * cell).toFixed(2)}" width="${inner.toFixed(2)}" height="${inner.toFixed(2)}" rx="${(cell * 0.38).toFixed(2)}" fill="#8f0d1f"/>
        </g>`;
    })
    .join('\n');

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="qrInk" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#45050f"/>
          <stop offset="50%" stop-color="#620816"/>
          <stop offset="100%" stop-color="#3b040c"/>
        </linearGradient>
      </defs>
      <rect width="${size}" height="${size}" rx="30" fill="#fffdf8"/>
      <g fill="url(#qrInk)">
        ${dataDots.join('\n        ')}
      </g>
      ${finders}
    </svg>
  `;
}

function buildFireworkBurst(cx, cy, r, color, spokes = 16) {
  const lines = [];
  for (let i = 0; i < spokes; i++) {
    const ang = (i / spokes) * Math.PI * 2;
    const r0 = r * 0.22;
    const r1 = r * (i % 2 === 0 ? 1.0 : 0.72);
    const x1 = cx + Math.cos(ang) * r0;
    const y1 = cy + Math.sin(ang) * r0;
    const x2 = cx + Math.cos(ang) * r1;
    const y2 = cy + Math.sin(ang) * r1;
    lines.push(
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="${i % 2 === 0 ? 3.2 : 2.1}" stroke-linecap="round" opacity="${i % 2 === 0 ? 0.85 : 0.55}"/>`
    );
    if (i % 2 === 0) {
      const dx = cx + Math.cos(ang) * (r1 + 7);
      const dy = cy + Math.sin(ang) * (r1 + 7);
      lines.push(`<circle cx="${dx.toFixed(1)}" cy="${dy.toFixed(1)}" r="2.4" fill="#fff3c4" opacity="0.88"/>`);
    }
  }
  lines.push(`<circle cx="${cx}" cy="${cy}" r="${(r * 0.14).toFixed(1)}" fill="#fff8db" opacity="0.9"/>`);
  return `<g>${lines.join('')}</g>`;
}

function buildLantern(cx, topY, scale = 1) {
  return `
    <g transform="translate(${cx}, ${topY}) scale(${scale})">
      <line x1="0" y1="0" x2="0" y2="28" stroke="#f7cf68" stroke-width="3.5"/>
      <rect x="-15" y="24" width="30" height="9" rx="3" fill="#f7cf68"/>
      <ellipse cx="0" cy="60" rx="36" ry="30" fill="url(#lanternBody)" stroke="#f7cf68" stroke-width="2.5"/>
      <path d="M-16,32 C-24,50 -24,70 -16,88" fill="none" stroke="#ffd873" stroke-width="1.8" opacity="0.78"/>
      <path d="M16,32 C24,50 24,70 16,88" fill="none" stroke="#ffd873" stroke-width="1.8" opacity="0.78"/>
      <line x1="0" y1="30" x2="0" y2="90" stroke="#ffd873" stroke-width="1.6" opacity="0.65"/>
      <text x="0" y="69" text-anchor="middle" fill="#ffe799" font-family="Microsoft YaHei, PingFang SC, serif" font-size="24" font-weight="800">福</text>
      <rect x="-13" y="88" width="26" height="8" rx="3" fill="#f7cf68"/>
      <line x1="-6" y1="96" x2="-9" y2="128" stroke="#f7cf68" stroke-width="2.4" stroke-linecap="round"/>
      <line x1="0" y1="96" x2="0" y2="136" stroke="#fde08d" stroke-width="2.8" stroke-linecap="round"/>
      <line x1="6" y1="96" x2="9" y2="128" stroke="#f7cf68" stroke-width="2.4" stroke-linecap="round"/>
    </g>
  `;
}

function buildCornerOrnament(x, y, sx, sy) {
  return `
    <g transform="translate(${x}, ${y}) scale(${sx}, ${sy})" fill="none" stroke="url(#goldGrad)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M0,74 L0,14 Q0,0 14,0 L74,0" />
      <path d="M14,56 L14,22 Q14,14 22,14 L56,14" opacity="0.75" stroke-width="2.2"/>
      <path d="M26,40 L26,26 L40,26" opacity="0.6" stroke-width="2"/>
      <circle cx="14" cy="14" r="3.5" fill="#ffe799" stroke="none"/>
    </g>
  `;
}

async function buildPortraitMedallion(size = 132) {
  const meta = await sharp(POSTER_SRC).metadata();
  const pw = meta.width || 592;
  const ph = meta.height || 960;
  // Crop cleanly around the smiling face in newyear-poster.jpg
  const cropSide = Math.round(pw * 0.48);
  const cropLeft = Math.max(0, Math.round(pw * 0.50 - cropSide * 0.5));
  const cropTop = Math.max(0, Math.round(ph * 0.195));

  const innerPhotoSize = size - 22;
  const circleMask = Buffer.from(
    `<svg width="${innerPhotoSize}" height="${innerPhotoSize}"><circle cx="${innerPhotoSize / 2}" cy="${innerPhotoSize / 2}" r="${innerPhotoSize / 2 - 1}" fill="#fff"/></svg>`
  );

  const portraitCircle = await sharp(POSTER_SRC)
    .extract({
      left: cropLeft,
      top: cropTop,
      width: Math.min(cropSide, pw - cropLeft),
      height: Math.min(cropSide, ph - cropTop),
    })
    .resize(innerPhotoSize, innerPhotoSize, { fit: 'cover', position: 'north' })
    .composite([{ input: circleMask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const totalH = size + 16;
  const ringSvg = Buffer.from(`
    <svg width="${size}" height="${totalH}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="medalGold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fff0a8"/>
          <stop offset="50%" stop-color="#f5b82e"/>
          <stop offset="100%" stop-color="#d97706"/>
        </linearGradient>
      </defs>
      <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 1}" fill="#fffdf8"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 6}" fill="#5b0612" stroke="url(#medalGold)" stroke-width="5"/>
      <rect x="${size / 2 - 28}" y="${size - 16}" width="56" height="24" rx="12" fill="#9b0e1e" stroke="#ffd873" stroke-width="2.2"/>
      <text x="${size / 2}" y="${size + 1}" text-anchor="middle" fill="#fff3c4" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="800" letter-spacing="1.5">AR</text>
    </svg>
  `);

  return sharp(ringSvg)
    .composite([{ input: portraitCircle, top: 11, left: 11 }])
    .png()
    .toBuffer();
}

async function generate() {
  const targetUrl = parseUrlArg();
  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  // 1. Pure Vector SVG QR Code (H-level error correction)
  const pureSvg = await QRCode.toString(targetUrl, {
    type: 'svg',
    errorCorrectionLevel: 'H',
    margin: 3,
    width: 1024,
    color: { dark: '#6d0814', light: '#ffffff' },
  });
  await fs.writeFile(path.join(OUTPUT_DIR, 'ar-code-newyear.svg'), pureSvg, 'utf8');

  // 2. Pure High-Contrast PNG QR Code (zero decoration, universal print/embed)
  const purePng = await QRCode.toBuffer(targetUrl, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 3,
    width: 1024,
    color: { dark: '#111827', light: '#ffffff' },
  });
  await fs.writeFile(path.join(OUTPUT_DIR, 'ar-code-newyear-pure.png'), purePng);

  // 3. Exquisite Festive "新年快乐 AR" Greeting Card (1080 x 1440)
  const qrSize = 760;
  const festiveQrSvg = buildFestiveQrSvg(targetUrl, qrSize, { cutoutRatio: 0.155 });
  const festiveQrPng = await sharp(Buffer.from(festiveQrSvg)).png().toBuffer();
  const medallion = await buildPortraitMedallion(116);

  const cardW = 1080;
  const cardH = 1440;
  const qrLeft = Math.round((cardW - qrSize) / 2);
  const qrTop = 374;

  const cardBgSvg = Buffer.from(`
    <svg width="${cardW}" height="${cardH}" viewBox="0 0 ${cardW} ${cardH}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="crimsonBg" x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0%" stop-color="#8b0a1b"/>
          <stop offset="42%" stop-color="#b21224"/>
          <stop offset="78%" stop-color="#7c0817"/>
          <stop offset="100%" stop-color="#4c040e"/>
        </linearGradient>
        <radialGradient id="goldHalo" cx="50%" cy="46%" r="54%">
          <stop offset="0%" stop-color="#ffcf5c" stop-opacity="0.34"/>
          <stop offset="55%" stop-color="#ff7a3d" stop-opacity="0.09"/>
          <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="goldGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fff4bf"/>
          <stop offset="35%" stop-color="#ffd166"/>
          <stop offset="70%" stop-color="#f59e0b"/>
          <stop offset="100%" stop-color="#ffe799"/>
        </linearGradient>
        <linearGradient id="titleGold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fffbe0"/>
          <stop offset="45%" stop-color="#ffd66b"/>
          <stop offset="100%" stop-color="#e89a1c"/>
        </linearGradient>
        <radialGradient id="lanternBody" cx="38%" cy="35%" r="65%">
          <stop offset="0%" stop-color="#ff5a45"/>
          <stop offset="55%" stop-color="#cf1322"/>
          <stop offset="100%" stop-color="#7d0713"/>
        </radialGradient>
        <filter id="softGlow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="6" stdDeviation="10" flood-color="#380208" flood-opacity="0.55"/>
        </filter>
        <filter id="cardShadow" x="-15%" y="-15%" width="130%" height="130%">
          <feDropShadow dx="0" dy="18" stdDeviation="24" flood-color="#2b0107" flood-opacity="0.58"/>
        </filter>
      </defs>

      <!-- Rich Imperial Crimson Base -->
      <rect width="${cardW}" height="${cardH}" rx="48" fill="url(#crimsonBg)"/>
      <rect width="${cardW}" height="${cardH}" rx="48" fill="url(#goldHalo)"/>

      <!-- Subtle festive cloud/radial watermark rings -->
      <circle cx="540" cy="754" r="490" fill="none" stroke="#ffd873" stroke-width="1.4" opacity="0.14"/>
      <circle cx="540" cy="754" r="545" fill="none" stroke="#ffd873" stroke-width="1" stroke-dasharray="10 14" opacity="0.16"/>

      <!-- Outer & inner luxury gold frames -->
      <rect x="24" y="24" width="${cardW - 48}" height="${cardH - 48}" rx="38" fill="none" stroke="url(#goldGrad)" stroke-width="4.5"/>
      <rect x="40" y="40" width="${cardW - 80}" height="${cardH - 80}" rx="28" fill="none" stroke="#ffd873" stroke-width="1.5" opacity="0.62"/>

      <!-- Traditional Chinese Gold Corner Fretwork -->
      ${buildCornerOrnament(56, 56, 1, 1)}
      ${buildCornerOrnament(cardW - 56, 56, -1, 1)}
      ${buildCornerOrnament(56, cardH - 56, 1, -1)}
      ${buildCornerOrnament(cardW - 56, cardH - 56, -1, -1)}

      <!-- Celebratory Fireworks in upper & lower sky -->
      ${buildFireworkBurst(248, 224, 62, '#ffd873', 16)}
      ${buildFireworkBurst(832, 224, 62, '#ffd873', 16)}
      ${buildFireworkBurst(118, 336, 38, '#ff99c8', 12)}
      ${buildFireworkBurst(962, 336, 38, '#7ceeff', 12)}
      ${buildFireworkBurst(130, 1215, 44, '#ffd873', 12)}
      ${buildFireworkBurst(950, 1215, 44, '#ffd873', 12)}

      <!-- Festive Hanging Lanterns (cleanly positioned inside corner fretwork) -->
      ${buildLantern(168, 42, 0.88)}
      ${buildLantern(912, 42, 0.88)}

      <!-- Floating Gold Confetti Dots -->
      <g fill="#ffe799" opacity="0.72">
        <circle cx="290" cy="128" r="4"/>
        <circle cx="790" cy="128" r="4"/>
        <circle cx="265" cy="296" r="3.2"/>
        <circle cx="815" cy="296" r="3.2"/>
        <circle cx="102" cy="760" r="3.5"/>
        <circle cx="978" cy="760" r="3.5"/>
        <circle cx="220" cy="1285" r="3.5"/>
        <circle cx="860" cy="1285" r="3.5"/>
      </g>

      <!-- Top Badge Pill -->
      <rect x="330" y="84" width="420" height="48" rx="24" fill="#5e0512" stroke="url(#goldGrad)" stroke-width="2.2"/>
      <text x="540" y="116" text-anchor="middle" fill="#ffe9a6" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="22" font-weight="700" letter-spacing="3">✦ 微信扫码 · 3D 全息 AR ✦</text>

      <!-- Hero Festive Title -->
      <text x="540" y="232" text-anchor="middle" fill="url(#titleGold)" filter="url(#softGlow)"
        font-family="Microsoft YaHei, PingFang SC, SimHei, sans-serif" font-size="96" font-weight="900" letter-spacing="18">新年快乐</text>

      <!-- Subtitle with decorative gold dividers -->
      <line x1="210" y1="286" x2="310" y2="286" stroke="url(#goldGrad)" stroke-width="2" opacity="0.75"/>
      <line x1="770" y1="286" x2="870" y2="286" stroke="url(#goldGrad)" stroke-width="2" opacity="0.75"/>
      <text x="540" y="296" text-anchor="middle" fill="#fff2cc" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="27" font-weight="600" letter-spacing="3">真人三维全息热舞 · 实景祝福</text>
      <text x="540" y="336" text-anchor="middle" fill="#ffd88a" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="20" font-weight="500" letter-spacing="1.5">直开相机触发立体全息投影 · 烟花贺岁</text>

      <!-- Elevated Ivory QR Frame with Double Gold Border -->
      <rect x="${qrLeft - 24}" y="${qrTop - 24}" width="${qrSize + 48}" height="${qrSize + 48}" rx="42"
        fill="#fffdf8" stroke="url(#goldGrad)" stroke-width="6" filter="url(#cardShadow)"/>
      <rect x="${qrLeft - 11}" y="${qrTop - 11}" width="${qrSize + 22}" height="${qrSize + 22}" rx="34"
        fill="none" stroke="#e5b84b" stroke-width="1.8" opacity="0.75"/>

      <!-- Bottom Call-to-Action & URL -->
      <rect x="215" y="1196" width="650" height="62" rx="31" fill="rgba(76, 4, 14, 0.72)" stroke="#f6c95e" stroke-width="2"/>
      <text x="540" y="1236" text-anchor="middle" fill="#fff4d2" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="26" font-weight="700" letter-spacing="2">微信「扫一扫」直接开启 3D 全息贺岁</text>

      <text x="540" y="1308" text-anchor="middle" fill="#fcd892" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="20" font-weight="500" letter-spacing="1">支持左右滑动旋转立体视角 · 双指缩放 · 开启原声祝福</text>
      <text x="540" y="1358" text-anchor="middle" fill="#e8b878" opacity="0.88" font-family="Segoe UI, Arial, sans-serif" font-size="18">${escapeXml(targetUrl)}</text>
    </svg>
  `);

  const medallionLeft = Math.round(cardW / 2 - 116 / 2);
  const medallionTop = Math.round(qrTop + qrSize / 2 - 116 / 2);

  await sharp(cardBgSvg)
    .composite([
      { input: festiveQrPng, top: qrTop, left: qrLeft },
      { input: medallion, top: medallionTop, left: medallionLeft },
    ])
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUTPUT_DIR, 'ar-code-newyear-card.png'));

  // 4. Compact Square Festive AR QR Badge (1024 x 1024)
  const sqQrSize = 840;
  const sqQrPng = await sharp(Buffer.from(buildFestiveQrSvg(targetUrl, sqQrSize, { cutoutRatio: 0.155 }))).png().toBuffer();
  const sqMedallion = await buildPortraitMedallion(128);
  const sqBgSvg = Buffer.from(`
    <svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="sqBg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#9e0e20"/>
          <stop offset="100%" stop-color="#580510"/>
        </linearGradient>
        <linearGradient id="goldGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fff4bf"/>
          <stop offset="50%" stop-color="#ffd166"/>
          <stop offset="100%" stop-color="#e59a18"/>
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="52" fill="url(#sqBg)"/>
      <rect x="18" y="18" width="988" height="988" rx="40" fill="none" stroke="url(#goldGrad)" stroke-width="5"/>
      <text x="512" y="66" text-anchor="middle" fill="#ffe799" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="30" font-weight="800" letter-spacing="6">✦ 新年快乐 · 3D全息AR ✦</text>
      <rect x="82" y="88" width="860" height="860" rx="36" fill="#fffdf8" stroke="url(#goldGrad)" stroke-width="4.5"/>
      <text x="512" y="990" text-anchor="middle" fill="#ffdf8e" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="22" font-weight="600" letter-spacing="2">微信扫码直开相机 · 立体全息舞蹈祝福</text>
    </svg>
  `);
  await sharp(sqBgSvg)
    .composite([
      { input: sqQrPng, top: 98, left: 92 },
      { input: sqMedallion, top: Math.round(98 + sqQrSize / 2 - 128 / 2), left: Math.round(512 - 128 / 2) },
    ])
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUTPUT_DIR, 'ar-code-newyear-square.png'));

  console.log('Generated New Year 3D Hologram AR QR codes for:', targetUrl);
  console.log('  - output/ar-code-newyear-card.png   (1080x1440 festive greeting card)');
  console.log('  - output/ar-code-newyear-square.png (1024x1024 festive square badge)');
  console.log('  - output/ar-code-newyear-pure.png   (1024x1024 pure high-contrast QR)');
  console.log('  - output/ar-code-newyear.svg        (pure vector SVG QR)');
}

generate().catch((err) => {
  console.error(err);
  process.exit(1);
});
