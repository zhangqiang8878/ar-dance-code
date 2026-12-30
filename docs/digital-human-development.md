# 数字人本地生成与 AR 接入方案

**目标**　让开发者在本机用人物照片和舞蹈视频制作角色，发布后用户扫码即可观看。手机负责加载和播放成品，生成模型只在制作阶段运行。

**基线**　2026-12-23，项目提交 `03ee21b`。[项目说明](../README.md) · [当前角色互动预览](../output/portrait-stage.html) · [跳舞样片](../output/portrait-dance.mp4) · [试验记录模板](digital-human-run-template.md)

> **下一次开发从哪里开始**
>
> 先用 LHM++ 官方样例验证本机能否完成一次人物重建和动作渲染。另用 FlowHMR 提取一段舞蹈，让当前粉色外套角色跳出新动作。两项试验独立进行，单卡按顺序运行。保留现有 GLB / USDZ 发布流程，等候选结果通过对比后再决定是否替换。

## 1. 当前已经能做什么

| 环节 | 当前能力和限制 | 代码入口 |
| --- | --- | --- |
| 照片角色 | 对一张 1216 × 2148 肖像手工标定面部特征，生成头部、发型、运动外套并复用原骨架。表情固定，侧背面和下装为设计补全。换照片需要重新对齐 | [角色建模](../scripts/portrait-rig.mjs) · [模型打包](../scripts/prepare-dancer.mjs) |
| 三维播放 | 默认角色 Fuchsia，54 个关节，三套舞蹈。支持切换、特写、缩放、拍照和部分浏览器的无声录像 | [入口](../src/main.js) · [加载与动画](../src/ar/dancerLoader.js) · [录像](../src/ar/capture.js) |
| 实景定位 | 支持 WebXR 时尝试水平面命中和会话内锚点。卡片模式跟踪整张卡。普通相机模式仅估算方向和落点，无法测得真实平移 | [WebXR](../src/ar/webxrWorldEngine.js) · [卡片](../src/ar/cardTrackEngine.js) · [相机模拟](../src/ar/liveArEngine.js) · [放置条件](../src/ar/placement.js) |
| 系统 AR | 按舞蹈选择单动作 GLB 和对应动画 USDZ。自定义上传模型没有配套 USDZ | [系统入口](../src/ar/nativeArEngine.js) · [Quick Look 导出](../scripts/export-quicklook.py) |
| 真人视频 | 支持本地视频、色键、左右透明通道和端侧人像分割。正面观看有效，无法从侧后方恢复人体几何 | [视频主体](../src/ar/holoVideoSubject.js) · [抠像](../src/ar/holoVideoShader.js) |

**尚待开发**　照片自动建模、视频动作提取与重定向、动态高斯渲染器、本地任务服务和多角色发布管理。上一轮只验证了 GPU 运算，尚未完成下列 AI 模型的安装或推理。浏览器模拟、离线资源检查和手机实机验收分别记录。

## 2. 三条路线如何选择

| 路线 | 输入与处理 | 交付物 | 决策依据 |
| --- | --- | --- | --- |
| A　可绕行的骨骼角色，作为产品主线 | 照片拟合头部，复用现有身体或生成新网格。新网格需要骨骼和蒙皮。将舞蹈动作映射到目标骨架，修正脚底接触 | 多动作 GLB、单动作 GLB 和 USDZ | 最符合现有 Three.js、卡片与系统 AR 的交付方式。优先复用已绑定角色 |
| B　高写实人体重建，独立验证 | 一张或多张全身图 → LHM++ → 姿态驱动与多角度渲染 | 模型检查点、渲染视频，部分版本可导出 3D 高斯 PLY | 先对比身份相似度、侧背面和动作稳定性。只有手机能连续驱动和渲染时，才评估接入实时模式 |
| C　快速制作真人舞蹈视频 | 全身图和参考动作视频 → MimicMotion → 背景分割或透明通道编码 | MP4，可从「真人视频 → 更多 → 传视频」验证 | 适合正面展示和快速试样。需要绕行查看时选 A |

**最容易混淆的接口**　LHM++ 的 PLY 可表示标准姿态或某一帧的高斯点。单个 PLY 不含本项目需要的整套骨骼动画，改扩展名或单纯转换格式无法恢复这些信息。短期可先把渲染视频接入路线 C。若要实时绕行，需验证动态数据、浏览器渲染器、遮挡、移动端帧率和回退方式。[LHM++ 导出说明](https://github.com/aigc3d/LHM-plusplus)

## 3. 本机部署条件

以下为本机检查快照。运行前复查可用资源，表内显存预算仅用于安排试验。

| 项目 | 实测或已核对的信息 | 开发建议 |
| --- | --- | --- |
| CPU / 内存 | i5-14600KF，14 核 20 线程，约 32 GB 内存 | 先试单任务，出现持续换页再考虑扩容 |
| GPU | RTX 4070 Ti SUPER，16,376 MiB，驱动 595.79。复查时空闲 11,635 MiB，约 11.4 GiB | 先试 8 GB 级模型。运行 12～16 GB 任务前释放显存，分阶段加载，记录峰值 |
| Windows 11 | CUDA Toolkit 12.9。已有 Python 3.11 / PyTorch 2.5.1+cu121 环境通过 FP16 矩阵运算 | 保留现有项目环境，按模型另建环境。驱动显示的 CUDA 版本、编译工具版本和 PyTorch 运行时版本需分别记录 |
| WSL2 Ubuntu 24.04 | 可见内存约 15 GiB，交换区 4 GiB，根分区剩余约 58 GiB。已有 Python 3.10 / PyTorch 2.8.0+cu126 环境通过相同运算 | 优先在 WSL2 验证 Linux 依赖。系统 Python 未装 PyTorch，启动前核对解释器 |
| 存储 | D 盘约 303 GiB、F 盘约 3.3 TiB 可用 | 仓库保留在 D 盘。建议权重及试验输出使用 F 盘，避免填满 WSL 根分区 |

### 开始前的检查

在项目根目录用 PowerShell 检查现有基线。新检出且无依赖时先运行 `npm ci`。CI 使用 Node.js 22。

```powershell
git status --short --branch
git rev-parse --short HEAD
nvidia-smi --query-gpu=name,memory.total,memory.free,driver_version --format=csv
wsl -d Ubuntu -- bash -lc 'free -h && df -h / && nvidia-smi'
npm test
npm run build
```

进入各模型的独立 Python 环境后，再运行以下检查。预期看到 CUDA 可用、设备名和计算结果 `512.0`。这仅说明该环境能执行 GPU 运算。

```python
import sys, torch
print(sys.executable, torch.__version__, torch.version.cuda)
assert torch.cuda.is_available(), "CUDA unavailable"
print(torch.cuda.get_device_name(0))
x = torch.ones((512, 512), device="cuda", dtype=torch.float16)
print((x @ x)[0, 0].item())
```

## 4. 模型候选与本机可行性

下表按上轮官方资料整理。显存数字来自对应项目的特定配置，不是本机端到端实测。开始前确认具体仓库版本、权重是否可下载及其使用条款。

| 优先级 | 模型与官方资料 | 用途 | 本机判断和注意事项 |
| --- | --- | --- | --- |
| P0 | [LHM++](https://github.com/aigc3d/LHM-plusplus) | 单图或多图重建可驱动人体 | 官方列出约 7.3～8 GB。优先选有可下载权重的版本。需要 PLY 时核对该版本支持的模型名，不能假设默认权重已发布 |
| P0 | [FlowHMR](https://github.com/flowhmr/flowhmr) · [显存说明](https://github.com/Tencent-Hunyuan/HY-Motion-1.0) | 单目舞蹈视频转三维动作 | 约 12 GB 起，先用固定机位短片。默认结果为 NPZ，FBX 需额外安装导出支持。检测、相机估计和人体特征模型也有依赖 |
| P1 | [3DDFA_V2](https://github.com/cleardusk/3DDFA_V2) | 自动定位脸部特征、几何拟合与 UV 映射 | 支持 CPU / ONNX。适合替换当前手工标定步骤，先验证不同角度的照片 |
| P1 | [MimicMotion](https://github.com/Tencent/MimicMotion) | 全身图加动作视频生成舞蹈视频 | 72 帧版约 16 GB。16 帧版的 U-Net 约 8 GB，VAE 解码仍可能需要 16 GB，可试 CPU 解码 |
| P1 备选 | [DECA](https://github.com/yfeng95/DECA) · [EMOCA](https://github.com/radekd91/emoca) · [LivePortrait](https://github.com/KlingAIResearch/LivePortrait) | 三维脸部重建、表情捕捉、肖像视频驱动 | 分别验证。LivePortrait 输出的肖像动画不能直接当作骨骼表情通道 |
| P2 | [Hunyuan3D 2.0](https://github.com/Tencent-Hunyuan/Hunyuan3D-2) · [TripoSR](https://github.com/VAST-AI-Research/TripoSR) | 从图片创建静态网格 | 前者形状约 6 GB，形状与纹理合计约 16 GB。后者单图默认约 6 GB。都需要另做人体拓扑检查和绑定 |
| P2 | [Make-It-Animatable](https://github.com/jasongzy/Make-It-Animatable) | 给网格预测骨骼、蒙皮及姿态 | 用单个网格测推理峰值。核对 v1 / v2 输入、Blender 和导出依赖，再验证动作映射 |
| 备选 | [LHM](https://github.com/aigc3d/LHM) | 早期单图人体重建 | 低显存流程约 14 GB，Mini 约 16 GB。LHM++ 不满足需要时再试 |
| 暂缓 | [Hunyuan3D 2.1](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1) · [HY-Motion](https://github.com/Tencent-Hunyuan/HY-Motion-1.0) | 高精度网格纹理、文本生成动作 | 前者形状约 10 GB、纹理 21 GB、完整流程 29 GB。后者标准版 26 GB、Lite 24 GB。完整默认配置超出本机显存 |

**授权检查**　分别记录代码、权重、基础人体模型、动作素材、输入肖像及生成物的使用范围。LHM++ 和 FlowHMR 仓库标注 Apache-2.0，FlowHMR 的权重另看模型卡。TripoSR 的 MIT 声明覆盖代码和预训练模型。涉及 [DECA](https://github.com/yfeng95/DECA#license) 或 [SMPL-X](https://github.com/vchoutas/smplx#license) 时注意非商业科研限制。另查 [混元 3D 许可](https://github.com/Tencent-Hunyuan/Hunyuan3D-2/blob/main/LICENSE) 和第三方依赖。仓库许可证不能替代对整条流程的核对。

## 5. 第一轮开发任务

### P0-1　用 LHM++ 做出可复现的重建样例

1. 在 WSL2 单独检出[官方仓库](https://github.com/aigc3d/LHM-plusplus)，记录提交号。按该提交的安装说明创建隔离环境，核对 PyTorch、xFormers、CUDA 扩展和必需的先验模型。先验证权重来源，避免环境装完才发现检查点不可用。
2. 先跑官方样例和配套动作，记录模型名、峰值显存、运行时长、渲染帧数和结果路径。用相同配置复跑一次。
3. 再按相同动作分别测一张全身正面照和多视角照片。尽量使用同一服装、完整手脚、四肢与躯干分离的图，补充侧面和背面。现有 `ai人物.jpg` 仅用于脸部对比，无法作为全身还原的真值。
4. 导出正面、侧面、背面截图及一段动作视频。仅在检查点支持时附加 PLY，注明是标准姿态还是单帧姿态。与当前角色对比五官、发型、衣纹、肢体完整度和转身闪烁。

**完成条件**　官方样例能重复运行，保留可重放的命令、版本和输出。自有素材单独给出可用性结论。缺少全身素材时记录“样例通过，目标人物待测”。如果只能稳定导出视频，先走路线 C，暂不改动网页渲染器。

### P0-2　让现有角色跳一段新舞

1. 按 [FlowHMR 推理说明](https://github.com/flowhmr/flowhmr) 建立第二套环境。先只安装视频转动作所需组件，跳过训练和物理仿真。建议从官方验证过的 Python 3.10、PyTorch 2.5.1、cu118 组合核对依赖。
2. 选择有权使用的 5～10 秒、单人、固定机位、全身可见舞蹈，包含抬手、落脚和一次转身。先保存 NPZ 和预览，再验证 FBX 导出。若显存溢出，先记录出错阶段，退出其他 GPU 任务，缩短输入并分步运行。
3. 在 Blender 或独立转换脚本中检查源骨架层级、静止姿态、坐标轴、单位和帧率。建立源关节与现有骨架的映射，先校准髋、脊柱、头、四肢，再处理手指。区分原地舞蹈与真实根位移，保留有意跳跃。
4. 把新动作烘焙到当前角色，在试验目录输出一个自包含 GLB。先通过「更多 → 换模型」加载，检查全身、特写、旋转和循环接缝。该入口验证网页播放，系统 AR 还需另行打包。

**完成条件**　当前角色能连续播放新动作三个循环，左右肢体正确，无持续滑步、穿地、关节反折或开头跳变。若源动作正确但角色扭曲，优先排查绑定姿态与骨轴。若投影预览本身已错，回到检测和动作提取阶段。

### 后续任务与启动条件

- [ ] **P1　自动换脸部几何。** 用 3DDFA_V2 生成关键点和拟合参数，替换手写地标。用同一人不同角度及不同人物的照片回归，记录识别失败和人工修正比例。
- [ ] **P1　视频对照组。** 用同一动作片段跑 MimicMotion，在网页内比较正常背景 AI 分割与预制透明视频的发丝、手臂边缘、耗时和帧率。
- [ ] **P2　新体型与服装。** 当现有骨架无法满足角色外形时，再试 Hunyuan3D / TripoSR 加 Make-It-Animatable。先检查手脚粘连、网格破洞和关节权重，再迁移动作。
- [ ] **P2　任务服务。** 两条 P0 流程能通过命令复跑后，再封装本地 API。多角色管理、动态二维码及新的 3DGS 渲染器分别评估。

## 6. 本地服务与资源交接

以下为建议结构，目录及接口尚未创建。建议先把每次实验的输入、命令、输出和日志按任务编号归档。

```text
F:\AI_DigitalHuman\                      WSL 对应 /mnt/f/AI_DigitalHuman/
├── models/                             按模型名、权重版本分目录
├── input/                              本机授权素材，使用素材编号
├── runs/<job_id>/                      config.json、日志、评测记录和中间结果
├── output/<asset_id>/<version>/        待审核的 GLB、USDZ、MP4 和资源清单
├── services/                           本地 FastAPI 与推理任务处理程序
└── webui/                              制作端页面，独立于扫码播放页
```

Python 环境及需要编译的仓库建议放在 WSL 的 Linux 文件系统，权重和大文件放 F 盘。每个模型独立锁定依赖。建议首版服务仅监听本机，单 GPU 同时跑一个重任务。扫码网页只读取发布过的静态资源，不需要访问本机推理服务。

| 拟议接口 | 输入 | 输出 |
| --- | --- | --- |
| `POST /jobs` | 任务类型、素材编号、模型及配置版本 | 任务编号和排队状态 |
| `GET /jobs/{id}` | 任务编号 | 当前阶段、耗时、错误原因及可重试阶段 |
| `GET /jobs/{id}/artifacts` | 已完成任务编号 | 产物类型、相对路径、字节数、校验值和预览 |

**候选产物清单示例**　以下为建议的交接格式。当前页面仍使用固定文件名，尚未读取此清单。先在试验目录生成清单，审核后再将产物映射到发布目录。

```json
{
  "schemaVersion": 1,
  "assetId": "fuchsia",
  "version": "trial-001",
  "sourceJob": "motion-001",
  "type": "skinned-mesh",
  "units": "m",
  "upAxis": "Y",
  "webModel": "dancer-mobile.glb",
  "clips": [
    {
      "name": "DanceTrial01",
      "android": "DanceTrial01.glb",
      "ios": "DanceTrial01.usdz"
    }
  ],
  "preview": "preview.mp4",
  "releaseStatus": "review"
}
```

### 接入现有工程时要改哪些地方

| 变更 | 检查点 |
| --- | --- |
| 换人物 | [建模脚本](../scripts/portrait-rig.mjs) 与具体骨架、网格编号及原图尺寸关联。新网格不能直接套用旧的顶点编号。检查 `Head`、`Hips`、左右 `Foot` / `ToeBase` 和鞋网格 `avaturn_shoes_0` 的映射 |
| 加第四套舞 | 同步更新[动作标签](../src/ar/dancerLoader.js)、[WebXR 按钮](../index.html)、[系统 AR 名单](../src/ar/nativeArEngine.js)、[USDZ 导出列表](../scripts/export-quicklook.py)和[资源测试](../tests/dancer.test.js)。短期保持原三套顺序，后续改为读取统一清单 |
| 换动作来源 | [准备脚本](../scripts/prepare-dancer.mjs) 从 `public/models/dancer.glb` 读取已有动画，并未实现通用 FBX 导入。先把新动作转成目标骨架的 glTF 动画，校验采样时间和关节顺序 |
| 更新系统资源 | 每支舞导出同名单动作 GLB 与 USDZ。现有导出器使用 24 帧时间码，要求各通道共用时间采样、蒙皮关节顺序一致。实机检查基础色、透明度、动画及朝向 |
| 更新预览 | 同步生成 `public/videos/preview.jpg` 和 `preview.mp4`，再执行 `npm run standalone`。仅更换 GLB 不会更新封面和录像 |

## 7. 验收、发布与回退

### 现有自动化基线

基线提交本地重跑 `npm test` 共 8 项通过。网页模型 `dancer-mobile.glb` 为 2,874,264 字节，现有测试要求小于 3 MiB。下表使用当前角色归一至 1.66 米后，以 15 Hz 抽样鞋底最低点的结果。[资源测试](../tests/dancer.test.js) · [定位测试](../tests/placement.test.js)

| 动作 | 高于地面 2 cm | 低于地面 2 cm |
| --- | ---: | ---: |
| SambaDance | 0 / 274 | 0 / 274 |
| WaveHipHop | 0 / 253 | 0 / 253 |
| SnakeHipHop | 20 / 229 | 0 / 229 |

现有动作要求高于 2 cm 的帧比例低于 15%，低于 −2 cm 的帧数为零。新舞有跳跃时先标记腾空区间，另检查支撑脚滑移。现有测试还覆盖空白画面、墙面、扫动、中断和恢复。测试通过不能证明真实设备的空间漂移、发热或系统播放器兼容性。

### 手机验收清单

- [ ] iPhone Safari、安卓 Chrome 和两端微信分别完成扫码、首次授权、拒绝重试、后台恢复。记录实际进入的模式及降级原因。
- [ ] WebXR 真机对准地面与墙面，横移、走近、转身再返回。用地面标记量取偏移。卡片分别测试印刷和屏幕，遮挡后应隐藏，恢复后应重新出现。
- [ ] Quick Look 和 Scene Viewer 逐套检查选中动作、循环、材质与脚底高度。相机模拟单独记录，不计入六自由度通过率。
- [ ] 记录网络、机型、浏览器、首个可交互画面、首次出现可动舞者、运行 5 分钟后的帧率和异常。建议以常用网络下 5 秒内看到舞者、普通机型稳定 30 FPS 为初始目标，待实测修订。

### 发布顺序

1. 先在独立目录验证候选资源，保留上一版模型、预览、清单与提交号。现有 `npm run prepare:models` 和 `uv run scripts/export-quicklook.py` 会写入 `public/models/`，仅在确认输入和目标版本后执行。
2. 运行 `npm test`、`npm run build` 和 `npm run preview`。核对 `dist/` 的角色、动作及资源路径，检查不含原图、权重、密钥和试验日志。模型纹理和视频仍含可辨认外观，发布前核对授权。
3. [Pages 工作流](../.github/workflows/deploy-pages.yml) 在推送 main 或手动触发时执行测试、构建和部署，不会现场生成模型。发布后从原二维码打开，核对实际下载文件的版本和哈希。网址不变可沿用二维码，换网址或改卡片图案时参照 [README](../README.md) 重新生成并编译追踪目标。
4. 如果出现错误角色、动画静止或严重漂移，回退到最近通过验收的整套资源和对应代码，再复查扫码结果。保留失败记录供复现。
