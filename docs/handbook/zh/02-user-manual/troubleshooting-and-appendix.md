---
id: troubleshooting-and-appendix
track: user-manual
trackOrder: 2
chapterOrder: 8
kicker: "02 / 工作台手册"
title: "实战故障排查树、全局快捷键、数据备份与开源附录"
subtitle: "系统化排障决断树，全套真实快捷键，跨平台数据存储目录与开源许可致谢"
readingTime: 14
inApp: true
sinceVersion: "v1.1.0"
aliases: ["troubleshooting", "appendix"]
---

## 影调与色彩异常系统排障树 {#tone-and-color-troubleshooting}

在胶片数字化暗房中，反相异常往往并非软件程序本身的逻辑缺陷，而是由前期光学翻拍、片基采样污染或边界框选失误所致。建立系统化的「表象症状 → 物理根因诊断 → 逐步排除路径」思维模型，能够帮助摄影师在几秒钟内定位问题核心。

下表系统梳理了最常见的影调与偏色异常排障决断树：

<table class="doc-table">
    <thead>
        <tr><th>观察到的异常症状</th><th>物理根因诊断与排查方向</th><th>标准逐步修复路径</th></tr>
    </thead>
    <tbody>
        <tr><td><strong>反相后整张正片发灰、发暗、极度缺乏对比度</strong></td><td>① 胶片范围框入了外围 100% 透射的强光观片灯板；<br>② 片基采样点不慎点选到了已曝光画面区域；<br>③ 底片本身在拍摄冲洗时严重欠曝，缺乏有效银盐密度跨度。</td><td>1. 进入工具栏的<strong>设置胶片范围</strong>，检查四边框线，将白色透光底板与齿孔完全排除在框线外；<br>2. 重新点击<strong>Auto Invert</strong>；<br>3. 在<strong>密度范围</strong>面板中微调 Master D-Min 与 Master D-Max 端点；<br>4. 若画面本身是雾天或夜景，适度的平缓反差属于正常物理现象，无需强行拉爆黑白场。</td></tr>
        <tr><td><strong>画面出现顽固整体偏色，且白平衡吸管越调越脏</strong></td><td>① 标定片基时选取的片边存在划痕、灰尘或指纹污染；<br>② 翻拍背光源显色指数过低（Ra &lt; 95），光谱连续性不足；<br>③ 扫描仪驱动预先进行了不可逆的非线性自动色阶裁切。</td><td>1. 在胶片边缘寻找纯净、均匀透明的未曝光区域，重新进行<strong>标定片头片基</strong>；<br>2. 检查光源显色性，在<strong>硬件校正</strong>中核对背光光谱分布；<br>3. 在工作台<strong>印片灯光</strong>面板中，参考互补法则微调 Red/Green/Blue 滑块，先拉直基准再吸取中性灰。</td></tr>
        <tr><td><strong>整卷批处理后，绝大多数正常，唯独个别画面跳色严重</strong></td><td>① 该画面在拍摄时被翻拍架微小位移带偏，导致胶片范围压住了边缘灯板；<br>② 该画面内容为大面积单色主体（如浓绿草地或深蓝大海），触发了单帧通道跨度过度保护；<br>③ 标定用的片头片基帧被误当作普通照片参与了批处理。</td><td>1. 单独选定该跳色画面，重新微调其<strong>胶片范围</strong>并保存；<br>2. 对该画面单独执行<strong>Auto Invert</strong>；<br>3. 若系单色题材，利用<strong>印片灯光</strong>单独补偿该帧的曝光偏移；<br>4. 确认片头参考帧带有标定角标，不参与普通画面渲染。</td></tr>
        <tr><td><strong>正片暗部反差严重丢失，呈现脏灰发雾感</strong></td><td>① 胶片范围框入了扫描仪片夹或遮光板的死黑物理边缘；<br>② 镜头翻拍时未佩戴遮光罩，产生强烈的机内漫反射与眩光灰雾。</td><td>1. 收紧胶片范围，将片夹完全剔除；<br>2. 在细节面板中适当增加<strong>去朦胧</strong>滑块以压制漫反射灰雾。</td></tr>
        <tr><td><strong>v1.3 导入负片后画面仍是反相前的原始负片</strong></td><td>v1.3 明确执行 <code>Decode ≠ Develop</code> 流程，导入阶段不再自动触发负片反相。</td><td>在 Develop 中确认胶片范围后手动点击 <strong>Auto Invert</strong>；未反相原片也可直接预览或导出。</td></tr>
        <tr><td><strong>反转片/正片色彩异常或被误当作负片处理</strong></td><td>极少数低饱和或暗边框反转片未能通过保守自动识别。</td><td>在 <strong>Library</strong> 中右键该画面（或多选）选择 <strong>Switch to Positive</strong>，再在 Develop 中点击 <strong>Preprocess</strong> 优化动态范围。</td></tr>
        <tr><td><strong>虚拟子帧无法导出为 Camera RAW DNG / Dust &amp; Scratch 暂不可用</strong></td><td>Camera RAW DNG 仅打包原始马赛克，无法表达 <code>source_region</code> 子帧；手动除尘需等待全尺寸代理加载完成。</td><td>虚拟子帧请改用 <strong>16-bit TIFF</strong> 或 <strong>Linear DNG</strong> 导出；进入 Develop 稍候代理就绪后再按 <kbd>Q</kbd>/<kbd>J</kbd> 开启除尘。</td></tr>
    </tbody>
</table>

> [!NOTE] 真实低反差与算法错误的区别
> 如果拍摄底片本身记录的是清晨大雾、阴雨密云或昏暗室内，画面物理直方图本身就不具备纯白高光或深邃纯黑。NexFilm 的物理管线坚持真实还原，不会为了迎合所谓的“通透感”而盲目把直方图两端死死顶死。摄影师应当允许真实的低反差存在，需要艺术强化时再通过“曲线”面板调整。

## 文件解码与性能排障 {#decoding-and-performance}

针对数字资产导入与实时渲染中可能遇到的技术瓶颈，处理建议如下：

### 1. 相机 RAW 或哈苏 .fff 文件导入报错或解码失败
- **检查扩展名真实性**：某些第三方软件转存的 RAW 可能会伪造扩展名，确保文件由相机或扫描仪原生生成。
- **Nikon HE / HE* 高效率压缩 NEF 限制**：如前所述，开源解码器（LibRaw / `rawler`）暂不支持 `HE` 与 `HE*` 专利压缩编码。解决途径为在相机机内改用常规无损压缩重新翻拍，或使用官方免费的 Adobe DNG Converter 批量转为标准 DNG。
- **哈苏 Flextight `.fff` 确认**：自 v1.1.0 起已原生支持扫描仪 TIFF 解码管线，无需再行修改设备标识符字符串。若遇报错，检查源文件是否在 FlexColor 中保存为非标准分块格式。

### 2. 超大扫描仪 TIFF（数百兆至数 GB）内存占用与卡顿
- 扫描 8×10 大画幅生成的 16-bit TIFF 往往达到数 GB 级别。NexFilm 采用按行流式切片读取技术，在进入工作台时仅加载 2560 px 有界代理。若系统在导入阶段发生偶发卡顿，请确认系统虚拟内存页面文件（Swap/Pagefile）至少预留了 16 GB 磁盘空余空间。

### 3. 工作台预览与最终全尺寸导出存在微小视觉差异的原因
- **有界代理与全分辨率流式解算的分工**：工作台预览实时运行在长边 `2560 px` 的高质量有界代理图上，而导出则从磁盘拉取原始高分辨率矩阵进行全图计算。
- **锐度与颗粒微观表现**：虽然细节面板的全部锐化与清晰度半径均以长边 2560 px 严格等比换算，但在宏观上保持了完全相同的相对锐度；但在极高倍率放大下，数千万像素原始文件的微观银盐颗粒分布在抗锯齿重采样下会显现出更丰富的细节。正式批量输出前，先导出一张具有代表性的画面进行试片，是暗房操作的标准范式。

### 4. 从 v1.0.2 升级至 v1.1.0 后缩略图变黑或清空
- 在 v1.1.0 中，底层物理密度反相模型进行了重构升级。为防止旧版本中依据错误物理公式渲染的陈旧缩略图误导用户，数据库迁移程序在首次启动时会安全清空旧配方缩略图。用户只需进入胶卷，点击一次 **自动反相** 或 **整卷批处理**，系统就会按全新的物理管线重建所有缩略图。

## 全局快捷键与鼠标手势全表 {#shortcuts-and-gestures}

为保障高强度暗房作业的流畅性，NexFilm 已将全部真实支持的键盘快捷键、修饰键与鼠标手势（包含全局撤销重做、图库与底片条多选、画布裁切与 `0.01°` 精密旋转、滑块滚轮防误触倍率、曲线控制点、手动除尘 `Q/J` `[/]` `A` `Alt` 以及长条拆帧工作台）整理为独立章节：

→ [查看完整《快捷键、修饰键与鼠标手势速查全表》](/zh/docs/shortcuts-and-gestures/)

以下仅列最常用的 6 项高频操作：

<table class="doc-table">
    <thead>
        <tr><th>按键与手势组合</th><th>具体触发功能</th><th>生效上下文</th></tr>
    </thead>
    <tbody>
        <tr><td><kbd>⌘</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Z</kbd></td><td><strong>撤销</strong>（加 <kbd>Shift</kbd> 或 <kbd>Ctrl</kbd>+<kbd>Y</kbd> 重做）</td><td>Develop 视图且焦点不在文本框内</td></tr>
        <tr><td><kbd>←</kbd> / <kbd>→</kbd></td><td><strong>切换上一张 / 下一张底片</strong></td><td>底片条可见时</td></tr>
        <tr><td><kbd>Space</kbd>+拖拽 / 滚轮</td><td><strong>平移画布 / 光标中心缩放</strong></td><td>Develop 与长条拆帧画布</td></tr>
        <tr><td><kbd>Alt</kbd>+拖拽锐化滑块</td><td><strong>实时灰度信号 / 二值边缘蒙版</strong></td><td>Develop 细节面板</td></tr>
        <tr><td><kbd>Q</kbd> / <kbd>J</kbd>、<kbd>[</kbd> / <kbd>]</kbd>、<kbd>A</kbd></td><td><strong>除尘开关 / 笔刷大小 / 污点检视</strong></td><td>Develop 除尘模式</td></tr>
        <tr><td><kbd>Esc</kbd></td><td><strong>取消笔触 / 退出模式 / 关闭弹窗</strong></td><td>全局浮层与编辑模式</td></tr>
    </tbody>
</table>

## 跨平台数据存储目录与备份迁移方案 {#data-storage-and-backup}

理解 NexFilm 在不同操作系统下的持久化存储架构，对于保障长期胶卷资产的安全至关重要：

<table class="doc-table">
    <thead>
        <tr><th>运行平台与版本类型</th><th>数据存储目录</th></tr>
    </thead>
    <tbody>
        <tr><td><strong>Windows 正式版</strong></td><td><code>%APPDATA%\NexFilm Engine\</code>（通常展开为 <code>C:\Users\&lt;用户名&gt;\AppData\Roaming\NexFilm Engine\</code>）</td></tr>
        <tr><td><strong>macOS 正式版</strong></td><td><code>~/Library/Application Support/NexFilm Engine/</code></td></tr>
        <tr><td><strong>开发与 Debug 构建</strong></td><td>本地 Git 仓库根目录工作区</td></tr>
    </tbody>
</table>

### 核心数据库与镜像文件职责
- `nexfilm_user.db`：应用的主 SQLite 数据库。存储了全部胶卷元数据、拍摄机身与乳剂字典、画面索引树、历史调色参数栈、输入域色彩科学记录以及长边 2560 px 有界代理缓存。该数据库**不包含完整的原始图片文件副本**，只记录其磁盘物理路径。
- `rolls.json`：用于向后兼容与外部快速索引的镜像文件，在数据库提交时自动同步写入。

### 黄金备份与迁移准则
> [!IMPORTANT] 备份必须遵循“源片 + 数据库”双轨制
> 由于 NexFilm 坚决不复制原始大文件，**仅备份 `nexfilm_user.db` 无法在原片丢失后恢复图像**；反之，仅备份原图而丢失了数据库，则在重新导入后必须重新手动标定与调色。
> 正确的备份策略为：
> 1. 定期备份存储原始 RAW/TIFF 的物理磁盘目录；
> 2. 同步备份上述平台对应的数据目录（特别是 `nexfilm_user.db`）。
> 在更换电脑迁移数据时，只需将原图与数据目录拷贝至新设备相同路径下即可无缝继续工作。

## 已知限制诚实披露清单 {#known-limitations}

作为秉承科学态度研发的开源软件，NexFilm 诚实披露当前版本存在的已知技术边界：

1. **未购买商业机构代码签名证书**：当前 Windows 安装包与 macOS `.dmg` 磁盘镜像均由开源社区通过自动化 CI 构建生成，未向商业认证机构付费购买昂贵的企业级代码签名证书，macOS 安装包尚未完成 Apple 官方公证。初次启动需要用户在系统安全设置中单次放行。
2. **Nikon HE / HE* 高效率压缩 NEF 解码限制**：受限于底层开源解码器支持进度，目前尚无法原生读取高效率压缩格式，需使用 Adobe DNG Converter 转码。
3. **老旧非主流扫描仪专有格式兼容性**：全球各类中古扫描仪厂商众多，极少数老式专有格式（如某些罕见工业分光仪的专有格式）仍在持续扩展测试适配中。
4. **暂未提供官方预编译的 Linux GUI 发行版**：虽然核心 Rust 引擎与色彩管线具备完备的跨平台编译能力，但当前阶段官方发布的安装包主要聚焦于 Windows 与 macOS。
5. **源片只读引用机制下的脱机敏感性**：移动硬盘拔出或文件夹重命名会导致画面暂时脱机，需通过“定位文件”功能重新绑定路径。
6. **硬件校正工作流的实验性状态**：顶栏中的“硬件校正”模块涉及高难度光谱拟合算法，目前仍定性为实验性功能，其交互与参数模型在未来版本中仍可能持续演进。

## 开源许可、问题反馈与理论致谢 {#license-feedback-acknowledgments}

### 软件开源许可证
NexFilm Engine 主程序与 17 款基于官方 Datasheet 建模的相纸/电影印片 LUT 遵循 **GNU General Public License v3.0 only（GPL-3.0-only）** 发布；内置的 6 款 RawTherapee Film Simulation Collection 风格化 LUT 遵循 **CC BY-SA 4.0** 许可（详见 `assets/luts/LICENSES.md`）。

### 规范的问题反馈模板
如果在实际使用中遇到程序崩溃、解码异常或界面渲染故障，欢迎前往官方 GitHub 仓库提交 Issue。为了使维护者能够迅速复现并修复问题，请务必在提交时包含以下要素：
- **运行环境信息**：操作系统版本（如 Windows 11 23H2、macOS Sonoma 14.5 Apple Silicon）以及当前运行的 NexFilm 版本号（如 v1.3.0）；
- **设备与素材类型**：拍摄相机型号、翻拍微距镜头、背光光源品牌型号、源文件扩展名与精确像素尺寸；
- **清晰确切的复现步骤**：从导入、框选到调色的完整操作流程描述；若界面弹出警告或错误 Toast，请直接点击 **复制诊断** 并附上形如 `NexFilm v1.3.0 | stage=...` 的结构化诊断文本与控制台日志。
- **隐私保护原则**：请勿在公开 Issue 中上传包含家庭、个人敏感信息的高分辨率原片。如需提供样本排查，可提供翻拍色卡或无敏感人物的局部切片。

### 理论致谢与社区贡献
NexFilm 能够摆脱市面上传统软件对暴利商业预设的依赖，走向坚实的物理与数学可解释暗房，离不开开源社区的无私智慧。开发团队在此郑重致谢：
- 感谢社区开发者 `jacky_tan`（PR #10 / PR #12）贡献相机原生 RGB 反相主路径、显示矩阵传递与 RAW 预览方向修正；
- 感谢知乎学者 **@黄昊Haosky** 与 **@V777** 在彩色负片无损去色罩理论、光谱重叠物理模型与光学密度对数反相领域的原创性学术探索与无私知识共享，他们的理论推导为 NexFilm 的核心管线设计提供了极为宝贵的数理灵感；
- 感谢所有为项目提交缺陷报告、跨平台构建脚本以及翻译建议的胶片摄影师与暗房工作者。
