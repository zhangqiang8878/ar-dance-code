# AR 实景三维热舞 · AR 码项目

扫描生成的 **AR 码**，即可在手机浏览器或微信内直接调用摄像头，查看 **3D 美女实景跳舞动画**，支持三种全兼容 AR 模式、AR 实景合影拍照、节奏伴奏与自定义替换 3D 模型。

- **在线体验地址（HTTPS）**：https://zhangqiang8878.github.io/ar-dance-code/

## 成品 AR 码文件

在 `output/` 目录下已自动生成以下成品文件：

- `output/ar-code-qr.png` — 高清 AR 二维码（PNG，手机直接扫码）
- `output/ar-code-qr.svg` — 矢量 AR 二维码（SVG，印刷无损放大）
- `output/ar-card-printable.png` — **AR 实景追踪卡片**（高特征点视觉设计，支持打印或电脑屏幕显示，既可扫码又可被镜头实时追踪）
- `output/preview.html` — 浏览器双击打开即可在电脑屏幕上扫码与一键打印追踪卡片

## 三种 AR 实景模式

1. **实景 AR（默认，全平台/微信兼容）**
   - 自动调用手机后置摄像头，在真实画面中叠加带地面真实投影与全息舞台光环的 3D 跳舞美女。
   - 支持 **单指拖动摆放位置**、**双指缩放与旋转**、**底部 360° 滑条**、**陀螺仪体感视角**、**切换前后摄像头**、**节拍伴奏** 与 **AR 实景合影拍照**。
2. **卡片追踪（MindAR 6DoF 图像追踪）**
   - 将手机镜头对准 `output/ar-card-printable.png`（打印平放桌面或直接打开在电脑屏幕上），3D 美女会实时锚定并站在卡片上热舞。
   - 支持一键切换 **桌面平放** 与 **电脑竖屏** 两种卡片姿态。
3. **空间 AR（原生 WebXR / iOS AR Quick Look / Android Scene Viewer）**
   - 在 iOS Safari 或支持 ARCore 的安卓系统浏览器中，可将 3D 美女真实锚定到桌面/地面并 360° 走动观看。

## 替换 3D 美女模型

- **方式一（手机端实时体验）**：打开 AR 页面后点击右下角「换模型」，选择本地任意带骨骼动画的 `.glb` / `.gltf` 文件即可即时预览。
- **方式二（永久替换默认模型）**：将您的 `.glb` 模型文件覆盖 `public/models/dancer.glb`，执行 `npm run build` 并重新推送部署即可。

## 自定义域名重新生成 AR 码

如需将本项目的 `dist/` 部署到您自己的服务器 / 阿里云 OSS / 腾讯云 / Vercel，只需执行：

```bash
npm run generate:code -- --url https://your-domain.com/ar/
npm run compile:target
npm run build
```

脚本会自动重新生成对应网址的二维码、高清追踪卡片，并同步重新编译匹配的 `public/targets/ar-card.mind` 追踪数据。

## 开源资源鸣谢

- 3D 舞者模型：Mixamo / Three.js 官方示例 `Michelle.glb`（内置 `SambaDance` 骨骼动画）
- 渲染与 AR 引擎：Three.js、MindAR、Google `<model-viewer>`
