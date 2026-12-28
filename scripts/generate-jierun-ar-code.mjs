import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'output');
const LOGO_SRC = 'F:/AI_DigitalHuman/input/捷润Logo.jpeg';
const LOGO_URL = 'https://zhangqiang8878.github.io/ar-dance-code/logo.html';
const LOGO_SIMPLE_URL = 'https://zhangqiang8878.github.io/ar-dance-code/logo-simple.html';

function escapeXml(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

async function generate() {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  // 1. Vector QR SVG (H-level error correction)
  const qrSvg = await QRCode.toString(LOGO_URL, {
    type: 'svg',
    errorCorrectionLevel: 'H',
    margin: 3,
    width: 1024,
    color: { dark: '#111318', light: '#ffffff' },
  });
  await fs.writeFile(path.join(OUTPUT_DIR, 'ar-code-jierun-logo.svg'), qrSvg, 'utf8');

  // 2. Clean QR PNG + small crisp circular Jierun center emblem (16% width -> well inside Level H 30% redundancy!)
  const qrSize = 860;
  const qrBuf = await QRCode.toBuffer(LOGO_URL, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 2,
    width: qrSize,
    color: { dark: '#111318', light: '#ffffff' },
  });

  // Crop circular badge from original Jierun Logo photo for center emblem & poster header
  const badgeSize = 152;
  const circleMask = Buffer.from(
    `<svg width="${badgeSize}" height="${badgeSize}"><circle cx="${badgeSize / 2}" cy="${badgeSize / 2}" r="${badgeSize / 2 - 2}" fill="#fff"/></svg>`
  );
  const logoBadge = await sharp(LOGO_SRC)
    .extract({ left: 390, top: 170, width: 1520, height: 1360 })
    .resize(badgeSize, badgeSize, { fit: 'cover' })
    .composite([{ input: circleMask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const badgeRingSvg = Buffer.from(`
    <svg width="172" height="172" xmlns="http://www.w3.org/2000/svg">
      <circle cx="86" cy="86" r="84" fill="#ffffff"/>
      <circle cx="86" cy="86" r="78" fill="#14161c" stroke="#c8121a" stroke-width="3.5"/>
    </svg>
  `);
  const badgeWithRing = await sharp(badgeRingSvg)
    .composite([{ input: logoBadge, top: 10, left: 10 }])
    .png()
    .toBuffer();

  // Standalone Branded 3D AR Logo QR Card (1024x1180)
  const standaloneBg = Buffer.from(`
    <svg width="1024" height="1180" viewBox="0 0 1024 1180" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="jbg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#14161c"/>
          <stop offset="55%" stop-color="#1b1e27"/>
          <stop offset="100%" stop-color="#0e1015"/>
        </linearGradient>
        <linearGradient id="jborder" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#94a3b8"/>
          <stop offset="50%" stop-color="#dc2626"/>
          <stop offset="100%" stop-color="#64748b"/>
        </linearGradient>
      </defs>
      <rect width="1024" height="1180" rx="44" fill="url(#jbg)"/>
      <rect x="20" y="20" width="984" height="1140" rx="34" fill="none" stroke="url(#jborder)" stroke-width="5"/>
      <rect x="62" y="62" width="900" height="900" rx="28" fill="#ffffff"/>
      <text x="512" y="1040" text-anchor="middle" fill="#ffffff" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="40" font-weight="700" letter-spacing="3">扫码查看 捷润 3D 立体 AR 徽标</text>
      <text x="512" y="1098" text-anchor="middle" fill="#cbd5e1" font-family="Segoe UI, Arial, sans-serif" font-size="20">${escapeXml(LOGO_URL)}</text>
    </svg>
  `);

  await sharp(standaloneBg)
    .composite([
      { input: qrBuf, top: 82, left: 82 },
      { input: badgeWithRing, top: Math.round(512 - 86), left: Math.round(512 - 86) },
    ])
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUTPUT_DIR, 'ar-code-jierun-logo.png'));

  // 2b. Dedicated Instant / Minimal-Step Jierun 3D AR Code (points to logo-simple.html)
  const simpleQrSvg = await QRCode.toString(LOGO_SIMPLE_URL, {
    type: 'svg',
    errorCorrectionLevel: 'H',
    margin: 3,
    width: 1024,
    color: { dark: '#111318', light: '#ffffff' },
  });
  await fs.writeFile(path.join(OUTPUT_DIR, 'ar-code-jierun-simple.svg'), simpleQrSvg, 'utf8');

  const simpleQrBuf = await QRCode.toBuffer(LOGO_SIMPLE_URL, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 2,
    width: qrSize,
    color: { dark: '#111318', light: '#ffffff' },
  });

  const simpleStandaloneBg = Buffer.from(`
    <svg width="1024" height="1180" viewBox="0 0 1024 1180" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="sjbg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#111319"/>
          <stop offset="55%" stop-color="#1c1f29"/>
          <stop offset="100%" stop-color="#190e12"/>
        </linearGradient>
        <linearGradient id="sjborder" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#ef4444"/>
          <stop offset="50%" stop-color="#e2e8f0"/>
          <stop offset="100%" stop-color="#c8121a"/>
        </linearGradient>
      </defs>
      <rect width="1024" height="1180" rx="44" fill="url(#sjbg)"/>
      <rect x="20" y="20" width="984" height="1140" rx="34" fill="none" stroke="url(#sjborder)" stroke-width="5"/>
      <rect x="62" y="62" width="900" height="900" rx="28" fill="#ffffff"/>
      <text x="512" y="1040" text-anchor="middle" fill="#ffffff" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="38" font-weight="700" letter-spacing="2">捷润极简 3D AR · 扫码直显固定在眼前</text>
      <text x="512" y="1098" text-anchor="middle" fill="#fca5a5" font-family="Segoe UI, Arial, sans-serif" font-size="19">${escapeXml(LOGO_SIMPLE_URL)}</text>
    </svg>
  `);

  await sharp(simpleStandaloneBg)
    .composite([
      { input: simpleQrBuf, top: 82, left: 82 },
      { input: badgeWithRing, top: Math.round(512 - 86), left: Math.round(512 - 86) },
    ])
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUTPUT_DIR, 'ar-code-jierun-simple.png'));

  // 3. Printable Executive Brand Display Card (1200x1600)
  const heroW = 540;
  const heroH = 405;
  const heroRoundedMask = Buffer.from(
    `<svg width="${heroW}" height="${heroH}"><rect width="${heroW}" height="${heroH}" rx="28" fill="#fff"/></svg>`
  );
  const heroLogo = await sharp(LOGO_SRC)
    .resize(heroW, heroH, { fit: 'cover' })
    .composite([{ input: heroRoundedMask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const cardQrBuf = await QRCode.toBuffer(LOGO_URL, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 2,
    width: 560,
    color: { dark: '#111318', light: '#ffffff' },
  });

  const cardBadgeSize = 112;
  const smallMask = Buffer.from(
    `<svg width="${cardBadgeSize}" height="${cardBadgeSize}"><circle cx="${cardBadgeSize / 2}" cy="${cardBadgeSize / 2}" r="${cardBadgeSize / 2 - 2}" fill="#fff"/></svg>`
  );
  const smallLogoBadge = await sharp(LOGO_SRC)
    .extract({ left: 390, top: 170, width: 1520, height: 1360 })
    .resize(cardBadgeSize, cardBadgeSize, { fit: 'cover' })
    .composite([{ input: smallMask, blend: 'dest-in' }])
    .png()
    .toBuffer();
  const smallRing = await sharp(Buffer.from(`
    <svg width="128" height="128" xmlns="http://www.w3.org/2000/svg">
      <circle cx="64" cy="64" r="62" fill="#ffffff"/>
      <circle cx="64" cy="64" r="57" fill="#14161c" stroke="#c8121a" stroke-width="3"/>
    </svg>
  `))
    .composite([{ input: smallLogoBadge, top: 8, left: 8 }])
    .png()
    .toBuffer();

  const posterSvg = Buffer.from(`
    <svg width="1200" height="1600" viewBox="0 0 1200 1600" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="pbg" cx="50%" cy="28%" r="70%">
          <stop offset="0%" stop-color="#272a35"/>
          <stop offset="55%" stop-color="#14161e"/>
          <stop offset="100%" stop-color="#0b0c11"/>
        </radialGradient>
        <linearGradient id="pborder" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#cbd5e1"/>
          <stop offset="48%" stop-color="#dc2626"/>
          <stop offset="100%" stop-color="#64748b"/>
        </linearGradient>
      </defs>
      <rect width="1200" height="1600" fill="url(#pbg)"/>
      <rect x="30" y="30" width="1140" height="1540" rx="44" fill="none" stroke="url(#pborder)" stroke-width="6"/>
      <rect x="405" y="76" width="390" height="50" rx="25" fill="#c8121a"/>
      <text x="600" y="110" text-anchor="middle" fill="#ffffff" font-family="Segoe UI, Microsoft YaHei, sans-serif" font-size="24" font-weight="800" letter-spacing="4">JIERUN · 3D AR LOGO</text>

      <!-- Hero logo border -->
      <rect x="326" y="156" width="548" height="413" rx="32" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="4"/>

      <text x="600" y="646" text-anchor="middle" fill="#ffffff" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="56" font-weight="800" letter-spacing="6">捷润 · 三维 AR 徽标</text>
      <text x="600" y="698" text-anchor="middle" fill="#94a3b8" font-family="Segoe UI, Arial, sans-serif" font-size="24" letter-spacing="4">SCAN TO VIEW 3D METALLIC LOGO IN AUGMENTED REALITY</text>

      <!-- QR container -->
      <rect x="290" y="746" width="620" height="620" rx="36" fill="#ffffff" stroke="url(#pborder)" stroke-width="5"/>

      <text x="600" y="1445" text-anchor="middle" fill="#f8fafc" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="30" font-weight="700">手机扫码即开相机 · 悬浮旋转 3D 金属徽标 · 支持 6DoF 空间放置</text>
      <text x="600" y="1502" text-anchor="middle" fill="#94a3b8" font-family="Segoe UI, Arial, sans-serif" font-size="21">${escapeXml(LOGO_URL)}</text>
    </svg>
  `);

  await sharp(posterSvg)
    .composite([
      { input: heroLogo, top: 160, left: 330 },
      { input: cardQrBuf, top: 776, left: 320 },
      { input: smallRing, top: Math.round(1056 - 64), left: Math.round(600 - 64) },
    ])
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUTPUT_DIR, 'ar-card-jierun-logo.png'));

  console.log('[Jierun AR Code] Generated:');
  console.log('  - output/ar-code-jierun-logo.png');
  console.log('  - output/ar-code-jierun-logo.svg');
  console.log('  - output/ar-code-jierun-simple.png');
  console.log('  - output/ar-code-jierun-simple.svg');
  console.log('  - output/ar-card-jierun-logo.png');
}

generate().catch((err) => {
  console.error(err);
  process.exit(1);
});
