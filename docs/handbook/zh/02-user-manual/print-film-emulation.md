---
id: print-film-emulation
track: user-manual
trackOrder: 2
chapterOrder: 5
kicker: "02 / 工作台手册"
title: "相纸与电影印片模拟（3D LUT）及银盐黑白工作流"
subtitle: "两段式物理显影映射机制，23 款内置 33³ 3D LUT、单槽自动路由的前段相纸分叉，以及黑白反差号数控制"
readingTime: 9
inApp: true
sinceVersion: "v1.1.0"
---

## 暗房两段式物理显影映射机制 {#two-stage-physics}

在胶片摄影一百多年的暗房历史中，底片（Negative）从未被视为最终的视觉终点。底片在相机曝光后记录的仅仅是现实世界光线在银盐卤化物或染料层中引起的光学密度分布，其本质是高度线性的密度中间载体。在传统光学暗房中，一幅作品的最终诞生必须经历两个物理阶段：

1. **第一阶段：底片显影与密度反相（Scene Density Reconstruction）**
   消除底片色罩，依据三层感光乳剂的光学特性恢复客观场景的透射密度比值。这一步追求的是严谨、中性、无偏色的物理场景重建，确保阴影至高光的动态层次完整无损。
2. **第二阶段：相纸与印片介质二次曝光显影（Print Medium Mapping）**
   将反相后的正向光线通过放大机镜头，投射在特定的正片相纸（Photographic Paper）或工业电影印片胶片（Motion Picture Print Film）上。相纸乳剂特有的 S 型特征曲线（Characteristic H&D Curve）、非线性高光滚降、深沉的银盐最大反射密度（D-Max）以及特定染料的光谱吸收峰，赋予了胶片摄影令人沉醉的有机质感与审美调性。

> [!NOTE] 拒绝暴力曲线性质失真
> 市面上许多数字调色滤镜往往试图通过一步到位的激进高反差 RGB 曲线强行模仿胶片色彩，这种做法会导致暗部细节严重被压死、高光生硬截断并产生难看的色彩分离断层。NexFilm 坚持纯正的暗房两段式物理架构：第一步由核心引擎完成中立精确的密度域反相，第二步通过高精度三维查找表（3D LUT）将图像映射至真实的感光相纸响应空间中。

## 内置 23 款官方 33³ 3D LUT 全景特性矩阵 {#builtin-luts-matrix}

NexFilm 原生内置 23 款 `LUT_3D_SIZE 33` 的 `.cube.gz` 文件。17 款彩色相纸、电影印片与黑白相纸全部由 NexFilm 的公开 Datasheet 光谱模型烘焙：输入域为 10-bit Cineon Log（`95–1023`，`685` 以上保留给高光肩部），输出为 Display sRGB；染料光谱、H&D 曲线、光源、许可与修改声明逐项记录在 `assets/luts/LICENSES.md`，并可用 `python scripts/build-print-luts.py` 一键复现。6 款风格化 LUT 来自 **RawTherapee Film Simulation Collection**（经 Retro-Film-LUTs 无损分发）的 HaldCLUT。7 款 Ilford MGFB 黑白号数按官方 Datasheet 的 ISO R 反差范围建模。

### 单槽自动路由 {#single-slot-routing}

界面始终只保留一个 LUT 下拉与一个不透明度滑块，实际路由由 `manifest.json` 的 `stage` 字段自动决定：

- `stage: print`（彩色相纸 / 电影印片 / 黑白相纸）：LUT 在 **Tone Curves 之前**的前段相纸分叉口生效。引擎先把线性正片信号换算到以中灰 0.18 锚定的线性显示光，再编码 Cineon Log，允许超过 1.0 的高光进入 `685–1023` 肩部，最后与基线显示成形结果按不透明度混合，并施加纸基白点暖冷与印片反差。
- `stage: look`（风格化创意）：LUT 在管线**末端 Display sRGB** 处生效，只做末端风格混合，不参与二次反差。
- 外部自定义 `.cube` / `.cube.gz`：声明为 Cineon Log 输入时自动进入前段相纸分叉（与达芬奇等工业标准 Cineon 2383/3513 LUT 天然 1:1 兼容）；声明为 Display sRGB 时进入末端风格槽。`Input Domain` 选择器只在外部自定义 LUT 激活时出现，内置相纸不会向普通用户暴露该技术选项。

2383 系列的 D55 / D60 / D65 先以 D60 影院放映白点统一求解 H-1-2383 的染料中性配比，再用 0.55 / 0.70 / 1.00 的部分色适应呈现“暖金 → 中性微暖 → 清冷中性”的电影白点阶梯；RA-4 彩色相纸则在公开染料光谱积分中加入副吸收反解与柔性层间抑制，让蓝天保持干净自然蓝、红色不发暗砖、绿草清透，同时保留各相纸的反差与纸基性格。

下表保留 14 款经典相纸与电影印片的详细特性；其余新增 LUT 按分组列于表后。

<table class="doc-table">
    <thead>
        <tr><th>LUT 精确文件名</th><th>模拟物理介质类别</th><th>影调曲线与色彩响应特性</th><th>推荐适配胶卷与典型题材</th></tr>
    </thead>
    <tbody>
        <tr><td><code>Kodak 2383.cube.gz</code></td><td>35mm 工业彩色电影印片正片胶片（D60）</td><td>好莱坞经典电影工业基准。高光平滑温润收敛，暗部带有优雅深沉的微冷调，中间调饱和度适度浓郁，具备极佳的肤色分离度。</td><td>Kodak Vision3 500T/250D 等电影负片，戏剧化夜景、街头纪实与电影感叙事画面。</td></tr>
        <tr><td><code>Kodak 2393.cube.gz</code></td><td>高反差工业彩色电影印片胶片</td><td>相比 2383 具有更纯正深邃的黑位、更高的反差系数与更饱和纯净的色彩张力，暗部沉淀感极强。</td><td>低照度夜景、高对比度舞台摄影、赛博朋克霓虹灯光等大光比题材。</td></tr>
        <tr><td><code>Kodak Portra Endura.cube.gz</code></td><td>专业人像彩色银盐正片相纸</td><td>柔和软调人像相纸标准。高光过渡极其透亮平缓，阴影细节丰满不生硬，精准还原黄色与洋红色肤色阶调。</td><td>Kodak Portra 160/400/800，自然光人像、婚纱、室内静物与温润家庭纪实。</td></tr>
        <tr><td><code>Kodak Endura Premier.cube.gz</code></td><td>现代专业高阶彩色银盐相纸</td><td>当代商业输出旗舰基准。具备极高的色彩饱和度、纯净的高光白场与出色的锐度表现，层次极其分明。</td><td>时尚大片、商业静物、现代都市建筑与高色彩纯度的现代街拍。</td></tr>
        <tr><td><code>Kodak Supra Endura.cube.gz</code></td><td>全能通用型专业彩色相纸</td><td>经典平衡型相纸。反差适中，色彩生动而不艳俗，具备优良的抗指纹与长久保存特性。</td><td>Kodak Gold 200、ColorPlus 200，旅行风景、人文抓拍与多用途综合题材。</td></tr>
        <tr><td><code>Kodak Ultra Endura.cube.gz</code></td><td>超高饱和与高反差彩色相纸</td><td>视觉冲击力极强。大幅拉开亮暗对比，极度强化红、绿、蓝三原色的鲜艳度，暗部厚重结实。</td><td>Kodak Ektar 100，壮阔自然风光、秋季红叶、热带海景与强烈色彩构成。</td></tr>
        <tr><td><code>Kodak Ektacolor Edge.cube.gz</code></td><td>经典民用消费级彩色相纸</td><td>八九十年代家庭相册的熟悉记忆。带有轻微清冷的纸基倾向，中间调反差平缓，充满怀旧生活气息。</td><td>过期彩色负片、扫街随拍、童年复古记忆与生活日常随记。</td></tr>
        <tr><td><code>Ilford MGFB 00.cube.gz</code></td><td>可变反差纤维纸基黑白相纸（超软调 00 号）</td><td>极度平缓的阶调曲线，动态宽容度极大。能够将暴晒直射光下的极端高光与深暗完全容纳下来。</td><td>极端大光比强光外景、逆光高光溢出底片与迫冲过度底片。</td></tr>
        <tr><td><code>Ilford MGFB 0.cube.gz</code></td><td>可变反差黑白相纸（软调 0 号）</td><td>低反差柔和过渡，高光与阴影具有非常丰富的灰阶微调层级。</td><td>漫射光室内人像、雾天风景与需要保留丰富暗部细节的底片。</td></tr>
        <tr><td><code>Ilford MGFB 1.cube.gz</code></td><td>可变反差黑白相纸（微软调 1 号）</td><td>微偏软调，适合将拍摄冲洗偏硬、反差偏大的负片拉回至舒适视觉区间。</td><td>阳光直射的人文纪实、硬光建筑与强反差街头抓拍。</td></tr>
        <tr><td><code>Ilford MGFB 2.cube.gz</code></td><td>可变反差黑白相纸（标准 2 号 Normal）</td><td>暗房标准中性基准号数。阶调分布均匀自然，黑白灰配比延续经典纯银盐暗房的味道。</td><td>Ilford HP5 Plus、Kodak Tri-X 400，全天候标准黑白摄影作品。</td></tr>
        <tr><td><code>Ilford MGFB 3.cube.gz</code></td><td>可变反差黑白相纸（微硬调 3 号）</td><td>反差适度提振，增强微弱灰阶之间的辨识度，令原本平淡的画面焕发生机。</td><td>阴天户外、平光环境、低反差镜头拍摄的底片与微反差作品。</td></tr>
        <tr><td><code>Ilford MGFB 4.cube.gz</code></td><td>可变反差黑白相纸（硬调 4 号）</td><td>强烈的黑白反差，压暗中灰阶调，显著强化物体的几何轮廓与光影剪影效果。</td><td>森山大道风格高反差街拍、粗颗粒夜间抓拍与抽象图形摄影。</td></tr>
        <tr><td><code>Ilford MGFB 5.cube.gz</code></td><td>可变反差黑白相纸（超硬调 5 号）</td><td>极高的银盐反差。灰阶被大幅压缩，画面黑白分明，呈现版画般的刚劲力量感。</td><td>黑白木刻版画质感创作、纯图形剪影、极简光影构成与实验性摄影。</td></tr>
    </tbody>
</table>

新增与分组内容：

- **彩色相纸**：6 款纯 Datasheet 光谱模型（Portra / Supra / Ultra / Endura Premier / Ektacolor Edge / Fujifilm Crystal Archive），分别使用 Kodak E-4021/E-4070 公开 RA-4 染料与 Fujifilm AF3-198E 公开染料，配各自 H&D 反差特征。
- **电影印片**：`Kodak 2383 D55 / D60 / D65` 与 `Kodak 2393`。D60 的当前文件名为 `Kodak 2383.cube.gz`，旧数据库里的 `Kodak 2383.cube` 绝对路径会自动回退命中该文件。
- **黑白多反差相纸**：7 款 Ilford MGFB 号数，按官方 ISO R 反差范围建模。
- **风格化创意**：6 款 RawTherapee Film Simulation Collection 真实胶片 HaldCLUT：Portra 400、Ektar 100、Velvia 50、Provia 100F、FP-100C 与 Tri-X 400。
- **SP3000 / Frontier 风格化检索**：仍未找到许可证干净且来源可验证的开源 SP3000 / Frontier Look LUT，因此不引入任何无许可证或 CC BY-NC 资产，风格化组保持 6 款 RawTherapee HaldCLUT。
- **稳定逻辑 ID**：内置项由 `assets/luts/manifest.json` 管理，例如 `builtin:cinema-print/kodak-2383-d60`；数据库优先保存逻辑 ID，同时继续兼容旧版绝对路径与外部自定义文件。

## 混合强度控制与自定义 3D LUT 加载规范 {#opacity-and-custom-luts}

在“印片胶片模拟（Print Emulation）”面板中，除了选择内置 LUT 外，NexFilm 还提供了细致的控制逻辑：

- **不透明度（Opacity 0–100%）**：
  默认值为 100%，滑块数值现在真实对应 0–100% 混合强度，不再被内部折半。调低至 60%–80% 时，画面保留底层物理反相的中性动态，同时融入相纸的高光滚降与色调沉淀。
- **输入域（Display sRGB / Cineon Log）**：
  该控件只在外部自定义 LUT 激活时显示。选择 Cineon Log 时该文件自动进入前段相纸分叉，编码到 10-bit `95–1023` 归一化域，`685` 以上留给高光肩部；选择 Display sRGB 时进入末端风格槽。内置相纸与电影印片由 manifest 自动路由，无需手动选择。
- **纸基白点暖冷与印片反差**：
  两个轻量微调只在相纸（`stage: print`）模式激活时可用。纸基白点用很小的红蓝通道偏移模拟相纸底色；印片反差在柔和与更硬朗的 S 曲线之间连续变化，默认值均为 0。风格化 Look 不施加二次反差，控件保持禁用。
- **加载外部自定义 `.cube` / `.cube.gz` 文件**：
  NexFilm 支持标准 Adobe `.cube` 的 `DOMAIN_MIN` / `DOMAIN_MAX`，不会因为表内出现大于 1.0 的 HDR 输出值就把整表错误除以 1023。支持 17³、33³ 与 65³ 等晶格，透明读取 gzip 压缩文件。
- **四面体插值**：
  WebGL 预览与 CPU 16-bit 导出都使用同一套四面体插值，而不是预览端硬件三线性、导出端另一套算法。高饱和区与中灰过渡因此保持数值一致。

> [!WARNING] 严禁误用影视摄影机 Log 还原 LUT
> 外部自定义 LUT 的 Cineon Log 输入域遵循工业 Cineon 印片约定（`95–1023`，`685` 以上为肩部）。只有明确按此约定制作的 LUT 才应选择 Cineon Log；不要直接把 ARRI LogC、Sony S-Log3 等摄影机 Log-to-Rec709 转换 LUT 当作 Cineon 印片 LUT 使用，否则会导致饱和度过载与色彩相位颠倒。

`负片 | 正片 | 黑白` 中的前两项表示**显示方向**，不会改写胶卷的物理极性。物理极性由按卷导入时的选择或图库右键菜单维护：负片切换到正片只是把负片密度反相显示；随后进入黑白，仍走负片的黑白密度路径。真实的黑白反转片则保留 `film_polarity = positive`，进入黑白后按正片直接单色化。

## 纯粹银盐黑白暗房工作流实战 {#bw-darkroom-workflow}

对于黑白摄影创作者而言，NexFilm 提供了一套高度拟真传统暗房可变反差相纸的工作流：

1. **进入工作台切换至 B&W 模式**：
   在检查器的 `负片 | 正片 | 黑白` 三段胶囊中点击 **黑白**。黑白模式保留当前帧的胶片极性（默认负片），底层管线将三通道直接并入单通道密度域；反向片仍可通过图库右键设为正片。直方图自动切换为纯单色亮度分布。
2. **界定胶片范围并自动反相**：
   框定有效成像矩形，点击 **Auto Invert**。引擎依据底片测得的最小与最大密度解算出标准的黑白正片。
3. **选择 Ilford MGFB 反差号数**：
   在“印片胶片模拟”下拉菜单中，摄影师可直观模拟暗房放大机更换滤色片的效果：
   - 若拍摄的是雨天、阴天或反差偏平的负片，直接挂载 `Ilford MGFB 3` 或 `4`，中灰阶调会收紧，高光亮斑更容易浮出来；
   - 若拍摄的是烈日强光直射的场景，负片本身反差过大、暗部容易死黑，挂载 `Ilford MGFB 0` 或 `00`，深层暗部会舒展开来。
4. **配合细节面板的银盐颗粒保护**：
   在细节面板中将锐化蒙版调至 40 以上，既保留了相纸号数带来的强烈明暗冲击，又不会放大底片固有的银盐颗粒底噪。

## 印片模拟与下游工作流的协同边界 {#downstream-interop}

理解印片模拟与下游专业后期软件（如 DaVinci Resolve、Adobe Photoshop）的分工边界，是构建现代专业色彩管线的关键：

- **立足 NexFilm 独立完成出片**：
  若工作流的最终目标是直接导出高质量图片并在社交网络分享、提交客户交付或送交艺术微喷打印，建议在 NexFilm 工作台内直接选定心仪的相纸或电影印片 LUT，并配合 16-bit TIFF 或 sRGB JPEG 完成全套调色闭环。
- **交接达芬奇或影视调色管线**：
  若胶片素材后续需要进入 DaVinci Resolve 与数字电影摄影机素材共同混剪调色，**建议在 NexFilm 中将印片胶片模拟设为“无内置 LUT”，并导出 16-bit Linear TIFF 或 Linear DNG**。通过将纯粹的无偏色线性正片交付下游，调色师可在达芬奇内部的 ACES 或 DaVinci Wide Gamut 宽色域管线中自由施加 Kodak 2383 等电影打印 LUT，从而确保全片色彩管线的统一可控。
