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

## 魏总全息热舞 AR 码（H5 物理特征点锚定）

入口 [wei-dance.html](wei-dance.html)（原二维码指向 `wei-dance.html`，微信「扫一扫」直接打开普通 HTTPS 链接即可体验，无需小程序码、无需实体追踪卡）。人物为**真人视频全息广告牌**（2D 面向镜头的透明人物，不是可绕行的三维模型）：播放左右拼接 Alpha 透明高清全息视频 `public/videos/wei-holo-sbs-web.mp4`（1312×1024，单眼 656×1024，H.264 High / yuv420p / faststart，约 2.5MB），原声为独立音轨 `public/audio/wei-dance.m4a`（`<audio>` 同步循环，默认静音，点「开声」开启）。首屏使用暗底全息海报 `public/videos/wei-dance-poster.jpg`。

针对需求“触发相机授权展示全息视频；**如果能扫描到物理实景位置，则实现虚拟固定**”：

1. **打开即展示**：自动调用后置摄像头（首次点击可重试授权），全息人物立即出现在摄像头实景画面上；未锁定物理位置前左上角明确标注琥珀色「未固定」，不伪装成固定。
2. **扫描真实物理特征位置**：实时在画面里检测角点纹理，并用刚体模型引导的模板匹配验证这些特征点能否持续跟踪（约 0.7s 验证）。白墙、纯色桌面等无纹理画面不会触发自动锁定。
3. **固定到物理特征簇本身**：锁定一组真实物理特征点（约 20 个参考模板），每帧跟踪同一组点，把全息人物底座沿射线吸附到这批物理点当前的屏幕位置，并根据点簇间距（透视大小）调整深度缩放——因此移动镜头时人物跟着实景特征走、不会钉在屏幕中央，手机靠近物理面时人物按透视变大。
4. **丢失与手动交互**：跟踪特征大面积丢失（如镜头完全转开超过 0.45 秒）时明确退回「未固定」重新扫描，绝不跳回屏幕中央冒充固定。未固定或已固定状态下轻点屏幕可选点固定（点击处纹理不足会提示并不强行锁定，或吸附到附近真实特征点）；双指缩放大小、单指拖动微调朝向、「开声」按钮开启原声、「重扫」重新寻找物理位置。
5. **全息光效**：`SBS_FRAG` 保留原视频 RGB 肤色与衣着（保证像本人），叠加青色轮廓光、轻微扫描线与上升扫描带；另有 `AURA_FRAG` 青色外发光、`FLOOR_GLOW_FRAG` 旋转地面光阵和环绕粒子；人物固定在锚点上，光效随时间脉动。
6. **WebXR 真 SLAM（仅支持的浏览器）**：若设备浏览器支持 `immersive-ar`（如安卓 Chrome 的 ARCore），右上角会出现「WebXR SLAM」按钮，可切换到原生无标记三维空间定位。

说明边界：非 WebXR 分支属于**视觉物理特征点锚定**（跟踪真实图像特征簇 + 透视尺度估计），在特征簇留在画面内时固定观感直观且稳定；它不是 ARKit/ARCore 级三维网格 SLAM，无法保证镜头完全离开原区域后仍在未知区域保持三维坐标。**当前方案不使用微信小程序**；仓库里的原生小程序工程 [`wechat-miniprogram/`](wechat-miniprogram/) 仅作历史技术储备保留，不是二维码入口，也不参与本次发布流程。

重新生成高清全息素材（可选，源视频 `魏总跳舞.mp4`，需带 BiRefNet 的 Python 环境）：

```bash
python scripts/matte-wei-video.py --input 魏总跳舞.mp4 --output-raw wei_sbs_raw.avi \
  --poster public/videos/wei-dance-poster.jpg --check wei_check.jpg --target-height 1024
ffmpeg -y -i wei_sbs_raw.avi \
  -vf "scale=in_range=full:out_range=limited,format=yuv420p" \
  -c:v libx264 -preset slow -crf 19 -pix_fmt yuv420p -profile:v high -level 4.1 \
  -g 48 -color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 \
  -movflags +faststart public/videos/wei-holo-sbs-web.mp4
```

```bash
npm test
npm run build
npm run generate:wei-code # 可选：二维码 URL 未变，无需重生成
```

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
