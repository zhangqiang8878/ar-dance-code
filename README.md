# AR 实景三维真人热舞 · AR 码项目

扫描生成的 **AR 码**，即可在手机浏览器或微信内直接调用摄像头，**自动扫描桌面/地面平面特征并自动放置 3D 真人全身美女跳舞动画**（参考 [AR Code](https://ar-code.com/) 零安装 WebAR + 低功耗 SLAM 架构设计）。

- **在线体验地址（HTTPS）**：https://zhangqiang8878.github.io/ar-dance-code/

## 成品 AR 码文件

在 `output/` 目录下已自动生成以下成品文件（无需重新生成，指向同一在线地址）：

- `output/preview.html` — 浏览器双击打开，直接在电脑屏幕上扫码与一键打印追踪卡片
- `output/ar-code-qr.png` — 高清 AR 二维码（PNG，H 级高容错）
- `output/ar-code-qr.svg` — 矢量 AR 二维码（SVG，适合海报印刷）
- `output/ar-card-printable.png` — **AR 实景追踪卡片**（1200×1600 高特征点设计，已编译为 `public/targets/ar-card.mind`）

## 核心特性

1. **默认启动自动扫描平面特征并自动放置（低功耗视觉 SLAM 风格）**
   - 借鉴 [AR Code](https://ar-code.com/) 的 Low-Power SLAM 思路，直接在浏览器端对实时相机视频流（`160×120` 灰度帧）进行 **角点结构张量特征检测 + 稀疏块匹配光流平面追踪**，兼容微信、iOS Safari 与无 ARCore 的国产安卓手机。
   - 打开页面自动标出实时平面特征点与三维透视扫描环；识别稳定后自动震动反馈并将 3D 真人舞者平滑弹起放置在平面上，随后继续保持视觉光流锚定。
   - 支持点击右上角扫描图标随时**重新扫描新平面**，也支持扫描期间轻点画面立即放置。
2. **写实真人全身 3D 美女 + 3 套全身舞蹈动作平滑切换**
   - 告别卡通形象，采用写实真人比例女性 3D 模型（带自然微笑、写实发丝、五官与 PBR 服装材质，精简优化至 ~6.4 MB）。
   - 内置 3 套完整 52 骨骼全身舞蹈动画，支持页面底部一键 `crossFade` 无缝切换：
     - **💃 桑巴热舞**（`SambaDance`）
     - **🔥 潮流街舞**（`WaveHipHop`）
     - **✨ 律动魅舞**（`SnakeHipHop`）
3. **四模式全兼容 AR 体验**
   - **3D 热舞（默认）**：自动平面特征扫描 + 写实真人全身 3D 美女（3 套全身舞蹈）+ 真实地面阴影 + 视觉光流锚定 + 陀螺仪体感 + 节拍伴奏 + AR 实景合影拍照。
   - **全息真人（WebGL Alpha / Chroma-Key / AI 抠人像）**：
     - 内置真实绿幕真人热舞示范（`public/videos/holo-dancer.mp4`），打开即看；
     - 点击右下角「传视频」可从手机相册导入**任意真人实拍或 AI 生成的跳舞视频（可灵 / 即梦 / Runway / Sora 等）**；
     - 支持 5 种 GPU 实时抠像/透明通道方案：**绿幕（YCbCr + 去溢色）**、**蓝幕**、**黑底发光去黑**、**左右透明通道 MP4（Alpha Split）** 与 **端侧 AI 智能人像抠图（MediaPipe Selfie Segmenter，无需绿幕，任意普通背景视频实时抠人）**；
     - 支持「写实真人 / 科幻全息投影光效」切换、视频原声开关以及容差/柔化/溢色/底部柔化实时微调。
   - **卡片追踪（MindAR 6DoF）**：对准 `output/ar-card-printable.png`，真人舞者直接锚定站在卡片上热舞，支持「桌面平放 / 电脑竖屏」切换。
   - **空间 AR（ARKit / ARCore）**：集成 `<model-viewer>`，支持 iOS AR Quick Look 与 Android WebXR / Scene Viewer 原生系统空间锚定。
4. **自定义模型替换**：支持在手机页面点击「换模型」加载本地 `.glb` / `.gltf`，或替换 `public/models/dancer.glb` 后重新部署。

## 自定义域名重新生成 AR 码

```bash
npm run generate:code -- --url https://your-domain.com/ar/
npm run compile:target
npm run build
```

## 开源资源与协议致谢

- 3D 真人女性模型：基于 [met4citizen/TalkingHead](https://github.com/met4citizen/TalkingHead)（MIT License）中的 Avaturn 写实女性模型优化并烘焙自然微笑
- 全身舞蹈骨骼动画：通过世界空间绑定姿态重定向（World-Space Bind-Pose Retargeting）烘焙自开源 Mixamo 舞蹈动作（Three.js `Michelle.glb` `SambaDance`、Cocos 测试项目 `Wave Hip Hop Dance` 与 `Snake Hip Hop Dance`）
- 渲染与 AR 引擎：Three.js、MindAR、Google `<model-viewer>`、MediaPipe Tasks Vision（`selfie_segmenter.tflite` 端侧人像分割）
- 全息真人示范视频：Mixkit Free Stock Video License 绿幕真人舞蹈素材（已优化裁剪编码为移动端 H.264 MP4）
