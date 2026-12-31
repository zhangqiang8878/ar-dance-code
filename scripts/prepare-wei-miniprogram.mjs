import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const SRC_SBS = path.join(ROOT, 'public', 'videos', 'wei-dance-sbs.mp4');
const SRC_AUDIO = path.join(ROOT, 'public', 'audio', 'wei-dance.m4a');
const SRC_POSTER = path.join(ROOT, 'public', 'videos', 'wei-dance-poster.jpg');

const MINI_ROOT = path.join(ROOT, 'wechat-miniprogram');
const OUT_ASSETS = path.join(MINI_ROOT, 'packageAr', 'assets');
const MAIN_ASSETS = path.join(MINI_ROOT, 'assets');

fs.mkdirSync(OUT_ASSETS, { recursive: true });
fs.mkdirSync(MAIN_ASSETS, { recursive: true });

const outMp4 = path.join(OUT_ASSETS, 'wei-dance-sbs.mp4');
execFileSync('ffmpeg', [
  '-y', '-i', SRC_SBS,
  '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-pix_fmt', 'yuv420p',
  '-movflags', '+faststart',
  outMp4,
], { stdio: 'inherit' });

fs.copyFileSync(SRC_AUDIO, path.join(OUT_ASSETS, 'wei-dance.m4a'));
fs.copyFileSync(SRC_POSTER, path.join(MAIN_ASSETS, 'poster.jpg'));

const videoBytes = fs.statSync(outMp4).size;
const audioBytes = fs.statSync(path.join(OUT_ASSETS, 'wei-dance.m4a')).size;
console.log(`[Wei MiniProgram] Prepared assets:`);
console.log(`  video: ${(videoBytes / 1024).toFixed(1)} KB, audio: ${(audioBytes / 1024).toFixed(1)} KB, media total: ${((videoBytes + audioBytes) / 1024 / 1024).toFixed(2)} MB (subpackage limit 2 MB)`);
