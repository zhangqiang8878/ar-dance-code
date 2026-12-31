# 魏总微信原生全息实景 AR 小程序（无标记 SLAM）

本工程位于仓库根目录的 [`wechat-miniprogram/`](../wechat-miniprogram)，基于微信官方 `xr-frame` + VisionKit `ARSystem`（`modes: Plane`）实现**无实体卡片**的真实空间 AR：

- 用户用**微信「扫一扫」扫小程序码**，直接进入小程序 AR 页面并调用后置相机；
- VisionKit SLAM 接管相机位姿（`Plane V2` 设备上 **1 单位 = 现实 1 米**，相机平移与旋转均被跟踪）；
- 左彩右 Alpha 的 SBS 全息视频通过自定义 `Effect`（`wei-sbs-holo`）实时抠像，锚定在真实地面/桌面交点上，可走近、后退、绕行观看；
- 连续识别到水平平面并稳定约 0.55 秒即自动固定；若 **2 秒内未识别到平面**，也会兜底在**当前 SLAM 三维世界坐标**前方（相机水平前向约 2.2 米、估算地面高度）固定播放——即便兜底位置也跟随 SLAM 相机变换保持空间固定，而不是贴在屏幕中央。

> 为什么不直接用 H5 网页：微信内置浏览器（iOS WKWebView / 安卓 XWeb）未开放 WebXR `immersive-ar`，iOS Safari 截至 2026 年底同样不支持 WebXR AR，而陀螺仪权限和光流无法提供三维平移跟踪。在微信生态内不依赖付费商业 WebAR SDK 实现真无标记空间 AR 的正式官方路径，就是小程序原生 `xr-frame` / VisionKit（或用小程序插件）。`H5 网页内的 <wx-open-launch-weapp> 跳小程序`需要认证公众号 JS-SDK 签名和备案域名，普通静态 Pages 无法直接自动拉起小程序，因此使用小程序码扫码直达最稳定。

## 一、准备工作（一次性）

1. 安装最新版 **[微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)**（稳定版 Stable Build）。
2. 准备一个**微信小程序 AppID**：
   - 有现成小程序：直接用其 AppID；
   - 没有：到 [mp.weixin.qq.com](https://mp.weixin.qq.com) 免费注册一个个人/企业小程序即可（测试 AR 功能不要求 ICP 备案，视频已打包在代码包内、不请求远程服务器；正式上线发布按微信流程提交审核即可）。
   - 注意：`touristappid`（测试号）可编译看界面，但 `xr-frame` / VisionKit 真机 AR 需要真实 AppID。
3. 确保运行手机支持 VisionKit 平面识别（主流近几代 iPhone 与较新安卓旗舰/中端机均支持，微信需较新版本、基础库 ≥ 3.1.0，工程默认 `libVersion` 3.4.10）。

## 二、导入与真机体验（3 分钟跑通）

1. 打开微信开发者工具 → **导入项目**，目录选择本仓库的 **`wechat-miniprogram`** 文件夹。
2. **AppID 填写你自己的真实小程序 AppID**（或在导入后修改 `project.config.json` 中的 `appid`）。
3. 项目配置确认：`详情 → 本地设置` 中「不校验合法域名…」已勾选（工程 `project.config.json` 已设 `urlCheck: false`，媒体均在本地包内）。
4. 先点击工具栏 **「预览」**（不是模拟器里的 AR——开发者工具模拟器不支持相机 SLAM，必须真机）：
   - 微信扫码后用**你的手机**打开预览版即可立即测试；把预览二维码发给同一项目成员也可扫码测试。
5. 进入小程序后点首页 **「进入实景 AR」**，授权摄像头：
   - 镜头对准有纹理的桌面或地面，缓慢左右移动手机；
   - 识别稳定后全息人物自动站在地面上（屏幕光环处）；
   - 轻点画面任意处：把人物重新放置到当前光环所在平面位置；「重扫」重新走 2 秒扫描流程；「开声」开启 `wei-dance.m4a` 原声（用户点击手势内播放，符合微信音频策略）。

### 正式给外部用户扫码使用

- **短期内部体验（几十人）**：在开发者工具点「上传」传为开发版本，再到 mp 后台「版本管理」设为**体验版**，下载**体验版小程序码**——微信扫它即可进入。
- **长期公开使用**：在开发者工具「上传」后，到 mp 后台提交审核并发布，发布后在后台「设置 → 基本设置 / 推广」下载正式**小程序码**。用户微信扫正式小程序码即直达 AR。

## 三、让线上 H5 链接自动展示小程序码（微信长按识别直达）

线上 `wei-dance.html` 在非 WebXR 环境（微信内置浏览器、iOS）会显示「微信原生 AR 入口」按钮。只要部署站点中存在 **`public/wei-mini-qrcode.png`**，点击该按钮就会显示小程序码图片，用户在微信里**长按图片 → 识别图中小程序码**即可直接跳进原生 AR 小程序。

操作方式：

1. 从开发者工具「预览」或 mp 后台导出小程序码，命名为 **`wei-mini-qrcode.png`**，放到仓库 `public/wei-mini-qrcode.png`（建议 600×600 以上清晰 PNG）；
2. `git add public/wei-mini-qrcode.png` 后提交推送，GitHub Pages 部署完成后按钮弹窗中即会出现小程序码。

## 四、代码结构与二次修改

| 文件 | 作用 |
| --- | --- |
| `wechat-miniprogram/app.json` | 主包入口页 + `packageAr` 分包 + 相机权限说明 + 分包预下载 |
| `pages/index/*` | 主包极简引导页（约 75KB），点击进入分包 AR 页 |
| `packageAr/pages/ar/*` | 普通 webview 页面承载 `xr-frame` 组件，底部/顶部 HUD（开声、重扫、缩放、提示） |
| `packageAr/components/wei-ar/*` | `renderer: xr-frame` 渲染组件：`ar-system="modes:Plane; planeMode: 1"`、`is-ar-camera`、平面 tracker 准星与固定节点 |
| `packageAr/xr-custom/effects.js` | 注册自定义 SBS 抠像 `Effect`（`wei-sbs-holo`）与圆环几何（`weiRing`） |
| `packageAr/assets/wei-dance-sbs.mp4` | 压缩后的 SBS 透明视频（约 0.92MB，整个分包约 1.13MB < 2MB 上限） |
| `packageAr/assets/wei-dance.m4a` | 独立原声轨，`InnerAudioContext` 播放、通过 `volume` 控制开关 |

重新生成包内压缩视频与音轨（需要本机安装 `ffmpeg`）：

```bash
npm run prepare:wei-mini
npm test
```

### 关键接口说明

- 位置与旋转写回使用 `Transform` 的 `.position.setValue(x,y,z)` / `.rotation.setValue(0,yaw,0)` / `.scale.setValue(s,s,s)`（官方 `Vector3.set(v)` 只接受单个向量参数）。
- `placeHere('placedRoot', true)` 由 AR 系统把当前平面交点同步到固定节点；固定后 `handleTick` 只平滑调整其绕竖直 Y 轴的朝向使全息正面朝向观众，锚点三维坐标不变。
- 若机型只支持 `Plane V1`（非米制空间），兜底距离的尺度感会弱一些，但仍固定在同一 SLAM 平面世界坐标中；在支持 `Plane V2` 的设备上为真实米制尺度。
