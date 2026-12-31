# AR 舞台 · 手机扫码看实景舞蹈

[扫码入口](https://zhangqiang8878.github.io/ar-dance-code/) · [本地二维码及追踪卡预览](output/preview.html)

**后续开发** · [数字人本地生成与 AR 接入方案](docs/digital-human-development.md) · [模型试验与真机验收记录模板](docs/digital-human-run-template.md)

二维码指向部署地址。本地修改或构建不会改变已发布网页。推送 main 后，Pages 工作流执行测试、构建并部署 dist。

## 照片角色

默认角色使用参考照片的正脸特征和蓝色眼睛，头部曲面、中分发髻、耳饰和粉色运动外套在 scripts/portrait-rig.mjs 中生成，并绑定到原舞者骨架。下装、侧面和背面是设计补全，面部使用固定表情。点击右上角「特写」跟随头部，点击「全身」返回。网页、追踪卡、WebXR 和系统 AR 共用同一角色。「真人视频」仍是独立的视频抠像演示。

可以双击 output/portrait-stage.html 单独体验模型，支持切换舞蹈、旋转、缩放和特写。单文件预览只包含主舞者和相机模拟相关功能，卡片、系统 AR 和 AI 遮挡需使用完整站点。修改模型或网页后运行 npm run standalone 可重新打包单文件。

生成模型时需要根目录原始 ai人物.jpg（1216 × 2148）。原图不纳入 Git，也不复制到 dist。GLB、USDZ、视频和封面含有可辨认的面部外观，发布时请注意受众范围。人脸特征点按这张照片手工对齐，换照片需要重新调整。项目保留原始 dancer.glb，使用 npm run prepare:models -- --original 可重新生成原角色的 GLB，系统 USDZ 及预览视频需另外更新。

## 体验流程

1. 扫码后先看轻量视频，加载完毕自动切换到可旋转和缩放的三维舞者。此时尚未打开摄像头。
2. 选择舞蹈，点击「开启空间 AR」或「开启相机体验」。相机模拟可轻点画面手动放置，在「更多」中可重置位置、切换光效或关闭相机。
3. 无法开启相机时可以继续看 3D 预览。遇到 WebGL、模型下载或解码故障，可以选择视频预览或重新加载。

| 模式 | 定位及显示方式 | 使用限制 |
| --- | --- | --- |
| WebXR | 支持 immersive-ar 和 hit-test 时优先尝试。在向上的稳定水平面放置，设备支持时使用会话内锚点 | 需要 HTTPS、用户点击和相应硬件。未提供 DOM Overlay 的设备可使用系统退出按钮 |
| 相机模拟 | 根据方向传感器或光流估计朝向，在假设的水平面放置。纹理分布和运动稳定性达标后自动放置 | 无法测量平移、真实地面距离或辨别所有墙面。无有效特征时不会超时自动放置 |
| 卡片追踪 | MindAR 追踪整张印刷卡或另一块屏幕上显示的卡片，支持平放和竖屏 | 普通二维码不等于追踪图。请保持整张卡片可见，丢失时隐藏舞者 |
| 真人视频 | 在网页内对正面视频进行绿幕、蓝幕、黑底、左右透明通道或本机 AI 抠像 | 属于平面视频，无法绕行查看背面 |
| 系统 AR | 从 3D 舞者选择动作后切换，按所选舞蹈加载单动作 GLB 或动画 USDZ | 实际入口、动画和交互由浏览器及系统决定。自定义模型无配套 USDZ |

「更多」可调整舞速、旋转、替换模型或视频。建议使用资源完整的 GLB。相机模拟下可按需开启人物前景遮挡，首次使用会下载本地托管的 MediaPipe 资源。所有检测到的人物都将作为前景，未测量真实深度。

网页预览、相机模拟和卡片模式支持合成照片。支持 MediaRecorder 和 canvas.captureStream 的浏览器还可录制最多 15 秒无声视频，输出格式由浏览器决定。相机画面、录像和本地文件由浏览器处理，不上传。WebXR 和系统 AR 请使用设备自带拍摄功能。

## 魏总全息热舞 AR 码

独立入口 [wei-dance.html](wei-dance.html) 使用左右拼接 Alpha 抠像全息视频方案（`public/videos/wei-dance-sbs.mp4`，左半彩色右半透明度遮罩，自带 AAC 原声），通过自定义 Shader 实时抠像并投影同步地面剪影，人物相对身高约 1.62 m。

扫码后自动开启后置相机并展示**纯视觉平面扫描特效**（地面准星环、扫描网格盘与 2 秒进度条），不再被纹理特征稳定性判定卡住：

- **2 秒硬超时自动固定**：2 秒内未找到平面或未点击时，自动在相机当前实景坐标系前方地面（`y = 0` 水平面，距离约 1.35–3.8 m）计算固定世界坐标并播放全息视频；扫描期间轻点屏幕可立即放置在点击位置。
- **实景坐标锚定**：放置后底座位置固定在世界坐标中，不跟随屏幕中心。iOS 等需手势授权 IMU 的设备采用相对朝向增量（首次拿到 IMU 不跳磁北）；无 IMU 时用光流估计朝向，扫描和固定阶段持续生效，转动手机人物会偏离画面中心并显示方向提示。
- **交互**：首次轻点解锁声音与方向传感器权限；固定后轻点开启原声/移到点击位置、单指拖动沿地面移位、双指缩放、双击或「⟳ 重扫」重新进入 2 秒扫描；偏离视野时有方向雷达按钮返回。支持 WebXR 的安卓设备还可点右上角「6DoF 空间」进入真 6DoF 模式（同样 2 秒内兜底固定，可在 XR 内走动环绕）。
- 无摄像头或权限被拒且非首次手势时进入 3D 预览（拖动旋转 / 滚轮缩放）。

```bash
npm run generate:wei-code
npm test
npm run build
```

二维码输出为 `output/ar-code-wei-dance.png`（带品牌徽章）、`output/ar-code-wei-dance-pure.png`（纯码）和 `output/ar-code-wei-dance.svg`，目标地址可用 `npm run generate:wei-code -- --url <页面地址>` 覆盖。如需重新生成左右抠像视频可运行 `scripts/matte-wei-video.py`；3D 骨骼模型试验资源（`wei-dancer.glb` 与 `scripts/build-wei-dancer.mjs`）保留在仓库中，当前入口不加载。

## 开发和验证

```bash
npm ci
npm test
npm run dev
npm run build
npm run preview
```

本机可用 localhost 预览，手机访问摄像头需要 HTTPS。生产文件在 dist。二维码输出位于 output，包含 ar-code-qr.png、ar-code-qr.svg、ar-card-printable.png 和 preview.html。

自动化测试覆盖视觉纹理稳定性、WebXR 命中与跟踪中断、模型与动作包、按 15 Hz 抽样的鞋底高度。手机验收还需覆盖以下场景。

- iPhone Safari 和微信、安卓 Chrome 和微信各自检查首次授权、拒绝重试、退出再进入、屏幕旋转和后台恢复。
- WebXR 设备分别对准地面、墙面和低纹理区域。放置后横移、走近、绕行、遮挡和重扫，记录偏移及帧率。
- 使用真实打印卡和屏幕卡测试识别、丢失后恢复、卡片朝向及拍照录像。对比人物遮挡开关的边缘和性能。
- 在 Quick Look 和 Scene Viewer 中分别检查三套舞蹈、贴图、朝向、循环及脚底接触。用弱网检查首屏、失败恢复和缓存。

## 模型维护

网页使用 dancer-mobile.glb，三套系统 AR 资源以 SambaDance、WaveHipHop、SnakeHipHop 命名。资源已生成，正常构建无需安装 Python。

仅在重新处理当前骨架的源模型时执行以下命令。第一个脚本对鞋底顶点逐帧采样，平滑修正髋骨高度，限制下降幅度以保留腾空动作，并优化纹理和旋转数据。它没有求解完整脚部 IK。第二个脚本使用 uv 隔离运行 OpenUSD，导出并重新加载三个骨骼动画包，检查骨骼、姿态变化和贴图引用。系统预览材质使用基础色和透明度贴图。更换骨架需同步调整脚本中的关节、材质和网格映射，以及视频预览素材。

```bash
npm run prepare:models
uv run scripts/export-quicklook.py
npm test
```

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
