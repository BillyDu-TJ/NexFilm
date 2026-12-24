---
id: shortcuts-and-gestures
track: user-manual
trackOrder: 2
chapterOrder: 7
kicker: "02 / 工作台手册"
title: "快捷键、修饰键与鼠标手势速查全表"
subtitle: "依据当前 v1.3 真实界面代码整理，涵盖全局导航、图库与底片条、画布裁切透视、滑块曲线、手动除尘及长条拆帧工作台。"
readingTime: 7
inApp: true
sinceVersion: "v1.3.0"
aliases: ["shortcuts"]
---

## 全局与视图导航快捷键 {#global-and-navigation}

以下按键组合基于当前版本 `ui/main.js`、`ui/import-controls.js` 与 `ui/strip-workbench.js` 的真实事件绑定整理，不编造未实现的热键。macOS 下 <kbd>Ctrl</kbd> 对应 <kbd>⌘</kbd>，<kbd>Alt</kbd> 对应 <kbd>Option</kbd>。

<table class="doc-table">
    <thead>
        <tr><th>按键组合</th><th>功能说明</th><th>生效范围与约束</th></tr>
    </thead>
    <tbody>
        <tr><td><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>⌘</kbd>+<kbd>Z</kbd></td><td><strong>撤销上一步操作</strong></td><td>仅在 <strong>Develop（工作台）</strong> 视图、无打开弹窗且焦点不在文本输入框内时生效。</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> / <kbd>Shift</kbd>+<kbd>⌘</kbd>+<kbd>Z</kbd></td><td><strong>重做上一步操作</strong></td><td>仅在 <strong>Develop（工作台）</strong> 视图、无打开弹窗且焦点不在文本输入框内时生效。</td></tr>
        <tr><td><kbd>←</kbd> / <kbd>→</kbd></td><td><strong>切换上一张 / 下一张底片</strong></td><td>底片条可见、无打开弹窗且焦点不在输入框或下拉框时生效，切换时保持当前缩放倍率。</td></tr>
        <tr><td><kbd>Esc</kbd></td><td><strong>关闭浮层或取消当前操作</strong></td><td>依次支持关闭导出、复制设置、接触印样、密度标定、硬件校准配置、重定位胶卷目录、赞助、应用内更新、长条拆帧等弹窗；关闭图库右键菜单与顶部下拉菜单；放弃滑块行内数值修改；除尘模式下先取消当前笔触，再按退出除尘。</td></tr>
        <tr><td><kbd>↓</kbd></td><td><strong>展开下拉菜单</strong></td><td>焦点位于顶部应用菜单触发按钮或导入下拉菜单触发按钮上时展开对应菜单。</td></tr>
        <tr><td><kbd>Tab</kbd></td><td><strong>弹窗焦点循环</strong></td><td>在赞助弹窗（Sponsor）内保持键盘焦点在对话框内部循环。</td></tr>
    </tbody>
</table>

## 图库（Library）与底片条交互 {#library-and-filmstrip}

<table class="doc-table">
    <thead>
        <tr><th>操作手势 / 按键</th><th>功能说明</th><th>生效范围与说明</th></tr>
    </thead>
    <tbody>
        <tr><td><strong>单击</strong></td><td>选中单张画面</td><td>在 Library 网格或底片条中切换当前选定项。</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<strong>单击</strong> / <kbd>⌘</kbd>+<strong>单击</strong></td><td>累加多选 / 取消单选</td><td>保持已有选中项的同时切换目标画面的选中状态。</td></tr>
        <tr><td><kbd>Shift</kbd>+<strong>单击</strong></td><td>连续范围多选</td><td>从上一锚点画面到当前目标画面之间的所有帧一并选中。</td></tr>
        <tr><td><strong>双击</strong>（Library 缩略图）</td><td>直接进入 Develop 工作台</td><td>跳过非导入中状态或密度参考帧选择模式，立即加载目标画面进入显影。</td></tr>
        <tr><td><strong>右键</strong>（Library 缩略图）</td><td>打开图库上下文菜单</td><td>提供 <strong>Switch to Negative</strong>、<strong>Switch to Positive</strong>、<strong>Strip Auto-Crop</strong> 与 <strong>Calibrate Film</strong>，直接作用于当前右键项或已多选集合。</td></tr>
        <tr><td><strong>右键</strong>（Develop 底片条）</td><td>删除单帧提示</td><td>在工作台底部底片条上右键单击某一帧，选中该帧并触发删除确认流程。</td></tr>
        <tr><td><strong>鼠标滚轮</strong>（底片条区域）</td><td>横向滚动底片序列</td><td>将垂直滚轮输入自动转换为横向滚动，便于快速浏览整卷 36 帧。</td></tr>
        <tr><td><kbd>Enter</kbd> / <kbd>Space</kbd></td><td>激活角标按钮</td><td>当键盘焦点位于胶卷/画面角标交互元素上时触发其动作。</td></tr>
    </tbody>
</table>

## 工作台画布、裁切与透视校正 {#canvas-crop-and-perspective}

<table class="doc-table">
    <thead>
        <tr><th>按键 / 手势组合</th><th>功能说明</th><th>生效范围与精度细节</th></tr>
    </thead>
    <tbody>
        <tr><td><strong>鼠标滚轮</strong>（主画布）</td><td>以鼠标指针为中心无级缩放</td><td>支持精确缩放查看银盐颗粒与焦点锐度。</td></tr>
        <tr><td><strong>左键 / 中键拖拽</strong> 或 <kbd>Space</kbd>+<strong>拖拽</strong></td><td>平移画布视野</td><td>在常规预览、裁切空白区域及除尘模式下均可使用 <kbd>Space</kbd>+拖拽平移（输入文字时不会拦截空格键）。</td></tr>
        <tr><td><strong>双击</strong>（主画布空白处）</td><td>复位缩放与平移至适应窗口</td><td>仅在未进入裁切、透视与除尘模式且非片门手柄区域时生效。</td></tr>
        <tr><td><kbd>Enter</kbd></td><td>确认并退出裁切模式</td><td>在裁切编辑状态下确认当前裁切结果。</td></tr>
        <tr><td><kbd>Shift</kbd>+<strong>拖拽</strong>（旋转）</td><td>高精度微调旋转角度</td><td>适用于裁切框外围旋转区域、裁切旋转滑块及透视精细旋转滑块，速度降低为 <code>0.1×</code>，精度可达 <code>0.01°</code>。</td></tr>
        <tr><td><kbd>←</kbd> / <kbd>→</kbd> / <kbd>↑</kbd> / <kbd>↓</kbd></td><td>步进调节旋转角度</td><td>焦点位于裁切旋转或透视精细旋转滑块上时，默认步进 <code>0.1°</code>；按住 <kbd>Shift</kbd> 时变为 <code>0.01°</code> 精密微调。</td></tr>
        <tr><td><kbd>Enter</kbd> / <kbd>Esc</kbd></td><td>确认 / 取消裁切角度输入</td><td>在裁切角度数值输入框内生效。</td></tr>
    </tbody>
</table>

## 检查器滑块、锐化蒙版与曲线交互 {#inspector-sliders-and-curves}

<table class="doc-table">
    <thead>
        <tr><th>按键 / 手势组合</th><th>功能说明</th><th>生效范围与倍率说明</th></tr>
    </thead>
    <tbody>
        <tr><td><strong>先单击滑块</strong> → <strong>滚轮</strong></td><td>防误触精密微调</td><td>未激活滑块时滚动滚轮会正常滚动右侧检查器面板；左键单击激活滑块后，滚轮才微调该参数。</td></tr>
        <tr><td><kbd>Shift</kbd>+<strong>滚轮</strong>（已激活滑块）</td><td>粗调步长（<code>5×</code>）</td><td>适合大幅快速拉动曝光、密度或反差滑块。</td></tr>
        <tr><td><kbd>Alt</kbd>+<strong>滚轮</strong>（已激活滑块）</td><td>超细微调（<code>0.25×</code>）</td><td>适合细调印片光与色彩平衡等高敏参数。</td></tr>
        <tr><td><strong>双击</strong>（任意滑块）</td><td>复位该滑块至默认值</td><td>作用于检查器与几何面板中所有未禁用的滑块。</td></tr>
        <tr><td><strong>单击数值标签</strong> → 输入 → <kbd>Enter</kbd> / <kbd>Esc</kbd></td><td>直接键入精确数值</td><td><kbd>Enter</kbd> 提交并记录撤销历史，<kbd>Esc</kbd> 放弃修改并恢复原值。</td></tr>
        <tr><td><kbd>Alt</kbd>+<strong>拖拽锐化滑块</strong></td><td>实时灰度信号 / 蒙版预览</td><td>拖动 <strong>数量 / 半径 / 细节</strong> 时显示高频边缘反差信号；拖动 <strong>蒙版</strong> 时显示黑白边缘二值遮罩，松开即刻恢复彩色视图。</td></tr>
        <tr><td><kbd>←</kbd> / <kbd>Home</kbd> 与 <kbd>→</kbd> / <kbd>End</kbd></td><td>切换示波器模式</td><td>焦点位于直方图 / 波形图切换标签栏时，<kbd>←</kbd>/<kbd>Home</kbd> 切至直方图，<kbd>→</kbd>/<kbd>End</kbd> 切至波形图。</td></tr>
        <tr><td><kbd>↑</kbd> / <kbd>↓</kbd> / <kbd>PageUp</kbd> / <kbd>PageDown</kbd> / <kbd>Home</kbd> / <kbd>End</kbd></td><td>滚动检查器面板</td><td>焦点位于检查器左侧模块导航滚动条上时生效。</td></tr>
        <tr><td><strong>单击曲线空白处</strong></td><td>添加控制点</td><td>在 Tone Curve 画布中新增控制点（单通道最多 16 个点）。</td></tr>
        <tr><td><strong>右键点击</strong>（曲线内部控制点）</td><td>删除控制点</td><td>删除曲线中间的控制点；不会删除首尾两个端点。</td></tr>
        <tr><td><strong>双击</strong>（曲线控制点）</td><td>删除控制点或复位端点</td><td>双击中间控制点将其删除；双击首尾端点将其分别复位至 <code>(0, 0)</code> 或 <code>(1, 1)</code>。</td></tr>
    </tbody>
</table>

## 手动除尘与划痕修复（Dust & Scratch） {#dust-and-scratch-shortcuts}

仅在 **Develop（工作台）** 视图且无打开弹窗、焦点不在文本输入框内时生效。

<table class="doc-table">
    <thead>
        <tr><th>按键 / 手势组合</th><th>功能说明</th><th>补充说明</th></tr>
    </thead>
    <tbody>
        <tr><td><kbd>Q</kbd> / <kbd>J</kbd></td><td>开启或退出除尘与划痕修复模式</td><td>在 Develop 中随时切换；进入时自动退出裁切、透视与胶片范围编辑。</td></tr>
        <tr><td><kbd>[</kbd> / <kbd>]</kbd></td><td>减小 / 增大笔刷大小</td><td>仅在除尘模式激活时生效。</td></tr>
        <tr><td><kbd>Shift</kbd>+<kbd>[</kbd> / <kbd>Shift</kbd>+<kbd>]</kbd>（或 <kbd>{</kbd> / <kbd>}</kbd>）</td><td>减小 / 增大笔刷羽化（±5%）</td><td>羽化范围 <code>0%–100%</code>。</td></tr>
        <tr><td><kbd>A</kbd></td><td>切换污点检视（Visualize Spots）</td><td>叠加高反差灰尘边缘视图，配合阈值滑块查找细微尘点。</td></tr>
        <tr><td><kbd>Alt</kbd>+<strong>单击画布</strong></td><td>临时拾取仿制源点（Clone）</td><td>在除尘模式下手动指定源区域像素进行仿制覆盖。</td></tr>
        <tr><td><strong>单击 / 按住拖拽</strong></td><td>单点除尘 / 连续划痕修复</td><td>支持 Heal 与 Clone 两种模式的连续轨迹修复，非破坏性写入 <code>dust_spots</code>。</td></tr>
        <tr><td><kbd>Space</kbd>+<strong>拖拽</strong></td><td>平移画布（不误触修复）</td><td>在除尘模式下临时移动视野检查不同角落的灰尘。</td></tr>
        <tr><td><kbd>Esc</kbd></td><td>取消当前笔触 / 退出除尘模式</td><td>正在绘制笔触时先取消本次笔触；再次按下退出除尘模式。</td></tr>
    </tbody>
</table>

> [!NOTE] 历史按键说明
> 早期版本用于切换针脚视图的 `H` 键已随针脚视图一并移除；当前版本请使用 <kbd>Q</kbd> / <kbd>J</kbd> 进入或退出除尘模式。

## 长条拆帧工作台与接触印样预览 {#strip-workbench-and-contact-sheet}

<table class="doc-table">
    <thead>
        <tr><th>所在窗口</th><th>按键 / 手势组合</th><th>功能说明</th></tr>
    </thead>
    <tbody>
        <tr><td><strong>Strip Auto-Crop 拆帧工作台</strong></td><td><strong>鼠标滚轮</strong>（拆帧画布）</td><td>以光标为中心缩放长条预览（范围 <code>0.25×–8×</code>）。</td></tr>
        <tr><td><strong>Strip Auto-Crop 拆帧工作台</strong></td><td><kbd>Space</kbd>+<strong>拖拽</strong></td><td>平移长条画布视野。</td></tr>
        <tr><td><strong>Strip Auto-Crop 拆帧工作台</strong></td><td><kbd>Delete</kbd> / <kbd>Backspace</kbd></td><td>删除当前选中的识别画幅框（焦点不在输入框内时生效）。</td></tr>
        <tr><td><strong>Strip Auto-Crop 拆帧工作台</strong></td><td><kbd>Esc</kbd></td><td>关闭长条拆帧工作台。</td></tr>
        <tr><td><strong>Contact Sheet 接触印样弹窗</strong></td><td><kbd>Shift</kbd>+<strong>鼠标滚轮</strong></td><td>在接触印样预览画布内横向滚动查看整卷排布。</td></tr>
        <tr><td><strong>Contact Sheet 接触印样弹窗</strong></td><td><kbd>Esc</kbd></td><td>关闭接触印样导出预览窗口。</td></tr>
    </tbody>
</table>
