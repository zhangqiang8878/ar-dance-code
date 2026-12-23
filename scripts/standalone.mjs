// Pack the live dancer into one local HTML file. The full site remains the
// deployment target for image tracking, native AR, and MediaPipe.
import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const root = new URL('../',import.meta.url);
const file = path => readFile(new URL(path, root));
const url = async (path,type) => 'data:'+type+';base64,'+(await file('public/'+path)).toString('base64');
const model = await url('models/dancer-mobile.glb','model/gltf-binary');
const { outputFiles } = await build({
  entryPoints: ['src/main.js'], bundle: true, minify: true, write: false,
  format: 'iife', charset: 'utf8', target: 'es2020', external: ['@google/model-viewer'],
  plugins: [{ name: 'embedded-model', setup(context) {
    context.onLoad({filter:/dancerLoader\.js$/},async () => ({
      contents: (await file('src/ar/dancerLoader.js')).toString().replace('./models/dancer-mobile.glb',model),
    }));
  }}],
});
let html = (await file('index.html')).toString().replaceAll('./ar-card-preview.png', 'data:,');
for (const [path,type] of [['favicon.svg','image/svg+xml'],['videos/preview.jpg','image/jpeg'],
  ['videos/preview.mp4','video/mp4']]) {
  html = html.replaceAll('./'+path,await url(path,type));
}
const css = (await file('src/styles.css')).toString() + `
  #btn-help, #btn-occlusion, .mode-tab:not([data-mode="live"]) { display:none !important; }
  .mode-tab.active { cursor:default; background:transparent; color:#fff; font-size:14px; }
`;
html = html.replace('<link rel="stylesheet" href="/src/styles.css" />',()=>'<style>'+css+'</style>')
  .replace('3D 舞者</button>','数字人舞台</button>')
  .replace('<script type="module" src="/src/main.js"></script>',()=>'<script>'+
    outputFiles[0].text.replaceAll('相机模拟仅估计位置，绕行观看请选择卡片追踪','相机模拟仅估计位置，支持拖动和缩放')
      .replaceAll('</script','<\\/script')+'</script>');
await mkdir(new URL('output/',root),{recursive:true});
await writeFile(new URL('output/portrait-stage.html',root),html);
