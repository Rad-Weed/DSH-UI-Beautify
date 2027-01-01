# DSH UI Beautify · DSH 界面美化

为 **DeepSeek Harness（DSH）桌面端** 提供壁纸背景、真实毛玻璃、像素虎鲸开屏动画与全局视觉增强的**纯 Cordis 插件**。

- **当前版本**：`v1.2.3-rc.1`
- **包名 / 标识**：`dsh-ui-beautify` · 路由前缀 `/dsh-ui-beautify/*` · 全局调试对象 `window.__DSHUI__` · 存储键 `__dshui.*`
- **设计边界**：零侵入页面布局、不修改 `app.asar`、不启动子进程或后台常驻服务、无任何网络请求与遥测。

<img alt="DSH UI Beautify 默认浅色壁纸预览" src="assets/deepseek-4k.webp" width="720">

---

## 核心特性

| 模块 | 说明 |
|---|---|
| **静态壁纸模式** | 支持 **背景（默认）** 与 **纹理**：背景模式将壁纸铺在最底层（浅色默认浓度 `1.0` / 薄纱 `60%`；深色 `0.70`）；纹理模式整页混合（浅色 `multiply 0.65`，深色 `lighten 0.85`）。 |
| **深浅色与壁纸源** | 自动识别 `body[data-ds-dark-theme]`；桌面原图优先，缺失时自动回落包内 WebP（支持 `1080p` / `1440p` 自动适配与 `4K` 手动切换）；浅色提供 `deepseek` / `deepseek 黑白无水面`，深色提供 `暗夜`（`assets/deepseek-dark.webp`）。 |
| **真毛玻璃（`backdrop-filter`）** | 覆盖对话主面板、用户输入气泡（支持透明/模糊/自定义配色，默认 `65% 透 · 12px · #4d8efe`）、代码块/文件卡片、提问气泡、`ImageLightbox`、模型/指令菜单、模态弹窗与侧栏/插件/代码评审/统计页（默认模糊 `4px` · 白层 `40%`；二级面板径向白层 `50%→83%`；DSH 面板 `15px`）。 |
| **像素虎鲸开屏 V3** | 内嵌 DSH 官方无损 WebP 帧图集 `breach-atlas.webp`（189,208 字节、2304×1296、137 帧），以 **Web Worker + OffscreenCanvas** 独立线程跑 24fps WebGL 片元着色器绘制灰阶点阵虎鲸（图集 R/G 通道编码圆点半径与不透明度；纹理只上传一次；Worker 不可用时 `workerFail` 回退主线程 WebGL → Canvas 2D 逐格路径）。支持浅/深主题、`0%–200%` 档位虎鲸对比度与字体对比度（默认 100%）、DPR 自适应绘制、跳过、完整重播、超时/异常兜底与 `prefers-reduced-motion`。跨文档通信校验 `source`/`origin`/`bridgeToken`，采用 `role="dialog"` 无障碍语义。 |
| **镂空字标与扫光** | 横排 `DEEPSEEK` / `HARNESS` 双词元，复用 `sw-hollow-shadow` SVG 滤镜生成细线空心描边与内阴影，右上角光源朝左下投影；字标淡入后一条斜向高光扫过一次，完整重播时会再次播放（扫光副本只叠纯色高光、不挂 SVG 滤镜，避免 `mask-position` 每帧重绘时重复计算滤镜）。字标下方仅保留“正在进入工作台”纯文字。 |
| **模型级联菜单（Cascading Menu）** | 将模型选择菜单（模型 / 推理等级 / 智能体团队协作）从单页下钻升级为**左右平铺 + 悬停侧展子菜单**，严格白名单识别不误触权限等普通菜单；控制面板支持独立开关（`__dshui.cascadeMenu.v1`）。 |
| **点击与焦点高可见性轮廓** | 默认开启，鼠标点击或键盘导航控件时绘制外扩 `5px` 纯黑细框 + 内外双向淡化阴影（平滑亮起后淡出）；精确类名边界匹配（不误框 `hRNjzW_itemIcon`/`itemLabel`），交互角色白名单与合成点击过滤避免误框容器或级联切换错位。 |
| **方块光标与 AI 视效** | 命令提示符风格方块光标（默认 `4px` 光晕，`0–16px` 可调，`Ctrl+Shift+Alt+M` 开关动效）；思维链步骤行与 AI 回复支持左侧细线与渐隐入场；输入区提示定制且隐藏主发送/停止按钮（`Enter` 发送、`双击 Esc` 终止）。 |
| **动效语言（rc.1）** | 参考 UI Moments 的 `--spring / --ease / press 45ms` 体系：`--dshui-*` 动效令牌、面板按钮统一按压反馈、控制面板首次打开三区 45ms 错峰上浮、欢迎卡片三行错峰、毛玻璃/图层共用统一补间时钟；系统减弱动态时焦点轮廓静态亮起、自家 GUI 降级为 90ms 纯 `opacity` 淡入淡出、光标停止闪烁；二轮动效另含方向感知入场、分段透镜、滑块/复制/步骤反馈。 |
| **低配性能保护（rc.1）** | 面板入场只动不带模糊的分区块（毛玻璃外壳不参与逐帧变换）；**轻量模式**仅低配设备（≤4 线程或 ≤4GB 内存）自动进入，或 `__DSHUI__.setMotionLite()` 手动控制（不再按帧率自动降级，避免一次卡顿误伤正常机器）；轻量模式不删动效，统一降级为纯 `opacity` 错峰淡入淡出（面板分区 / 欢迎卡片 `0 / 90 / 180ms` 错峰淡入，墨滴开关改墨色淡入淡出、滑块直接落位）。 |
| **统一墨滴开关 Ink Switch（rc.1）** | 面板内 7 个开/关与 DSH 本体所有 `role="switch"` 开关统一为墨滴开关：墨色按参考仓库关键帧从滑块原位漫满轨道（打开 `0→18%→100%` 640ms，关闭 `0→70%→100%` 460ms）、滑块 520ms 回弹滑动 + 压扁回弹、墨滴收缩 + 3 颗墨点 40/70/100ms 错峰飞溅；面板重建后优先用参考仓库同款 WAAPI（整段 easing）在新节点补播、旧内核退回 `data-ink-from` CSS 关键帧；**面板开关点击后先变浅并冻结旧状态 / 旧标签 160ms**（`data-ink-wait`，对齐官方开关「点击变浅 → 设置落定 → 取消浅色 → 样式改变」），再取消浅色播放新状态动画；本体开关等真实 `aria-checked` 翻转后才补播（`MutationObserver` 监听属性变化，不在点击瞬间预播——受控开关先完成操作才变样式，预播会露馅；支持伪元素 WAAPI 直接 `animate(::before/::after/span)`，否则 `data-dshui-ink-pop` CSS 关键帧），不改 DOM，尺寸仍 36×20；亮色蓝墨白滑块 / 深色主色墨水深滑块自适应；轨道与滑块显式 `corner-shape: round`，抵消 DSH 全局 `superellipse(1.5)` 圆角，圆角与本体开关一致。 |
| **毛玻璃错峰过渡（rc.1）** | 毛玻璃开 / 关（含关闭模式淡出）按输入卡片·问答 → 气泡 → 代码块·文件卡片 → 二级面板·DSH 面板四组 120ms 错峰淡入淡出；**每组自身的渐入渐出仍是原版 420ms**，只拉长组间间隔（总 780ms）。气泡透明度 / 模糊、代码块独立变量（同配方、晚一组）、面板径向白层两端 / 模糊、DSH 面板模糊都纳入统一补间，淡出结束后再摘类清变量。 |
| **思维链展开/收起动效（rc.1）** | 参考 UI Moments · Astryx Lab ChatReasoning：点思维链 Think 行（`[data-variant="think"] [data-disclosure-row]`）或步骤组标题展开/收起时，内容高度 0 ↔ 内容高度 410ms `cubic-bezier(.24,1,.4,1)`（原 `--duration-medium` / `--ease-standard`），步骤组折叠箭头旋转 180° 175ms 同曲线（原 `--duration-fast`）；每行思维链自身的左滑淡入动画不变；动画中再点一下取消并回到原状态；仅在「AI 思考过程视效」开启、动效总开关允许且非轻量 / 非减弱动态时接管，否则走 DSH 原生。 |
| **二轮动效参考（rc.1 追加）** | ① **方向感知入场**：面板分区从胶囊一侧（上方 `-8px`）落下，三分区按真实子序 0 / 45 / 90ms 错峰（修复第三分区「毛玻璃与对话视效」先播似无动效）；级联镜像面板行从菜单侧滑入 8px + 淡入，233ms / 18ms 错峰。② **整块式分段控件**：「关闭｜静态」「纹理｜背景」各是一个两态开关，点控件内任意位置（任一边 / 当前选中项 / 留白 / 轨道）都切换到另一个模式；选中高亮透镜按槽位百分比滑动（233ms）；关闭状态只留「模式与壁纸」区并隐藏「开屏与系统」。③ **滑块反馈**：12 条滑块轨道填充跟值、thumb 拖动拉伸、数值标签上浮轻弹。④ **复制反馈**：代码块复制按钮点击按压，等真正切到「已复制」后播绿色成功环 + 回弹。⑤ **步骤推进**：AI 活动图标变化弹起 450ms 弹簧。⑥ **减弱动态改淡入**：`prefers-reduced-motion` 从全部归零改为 90ms 纯 `opacity` 淡入淡出。⑦ **开屏对比度档位**：虎鲸 / 字体两条对比度默认显示 100%（默认外观不变），可拖 0%（透明）—200%（完全有色）。 |
| **开屏 GPU 化与 Worker 渲染（rc.1 追加）** | 虎鲸渲染搬进 **Web Worker + OffscreenCanvas**（`id="whale-worker"`，独立线程 24fps 跑 WebGL1 片元着色器）：主线程只传图集与几何/样式，DSH 启动把主线程占满时虎鲸仍能按自己的时钟出帧；图集纹理上传一次，画圆与解析抗锯齿在 GPU 内完成，灰阶在着色器内计算（`canvas.style.filter='none'`），替换原「20,736 格 JS 双层循环 + 逐格 `globalAlpha`/`arc`/`fill` + 全屏 `clearRect` + 每帧 `getComputedStyle`」。Worker 不可用 / `failIfMajorPerformanceCaveat` 取不到硬件 WebGL / 着色器或纹理失败时 `workerFail()` 换新 canvas 回退主线程 WebGL（`GPU(WebGL)`），再失败 `fallbackTo2D()` 回落原 2D 逐格路径；诊断「开屏:」行显示 `渲染 GPU(WebGL·Worker) / GPU(WebGL) / CPU(Canvas2D 回落)`。另：曾试过开屏期间以 `visibility:hidden` 隐藏宿主界面，32 秒启动窗口 A/B 对照（无插件 20.8 核·秒 vs 有插件 20.8 核·秒）证明无 CPU 收益，且 `body:has(...)` 放大启动期样式失效、揭幕时整屏毛玻璃一次性首绘，疑致启动/开屏更卡 —— 已撤销；扫光副本去掉 SVG 滤镜（主字保留完整滤镜）。 |
| **长会话与低内存保护** | 视口按需恢复最近 `15` 条气泡与 DSH 折叠历史，离开视口 3 分钟回收；当气泡 `>300` / 思考行 `>800` / DOM 节点 `>12000` 时自动降级省内存，回落阈值稳定 10 秒后自动恢复。 |

---

## 安装与使用

### 环境要求
- Windows 10 / 11 + DeepSeek Harness 桌面端（已实测适配 `@deepseek-ai/dsh@0.3.0-rc.2` ~ `rc.5`，并全面兼容 `0.4.0-rc.1` / `rc.2` 新 CSS Modules 哈希）
- Node.js `>= 18`（Cordis 运行时由 DSH 宿主自带）

### 安装步骤
1. 从 [GitHub Releases](https://github.com/Rad-Weed/DSH-UI-Beautify/releases) 下载 `dsh-ui-beautify-1.2.3-rc.1.zip` 并解压到本地稳定目录（避免含中文或临时目录被误删）。
2. 在 DSH 的「插件 → 添加插件 → 本地目录」中选择解压后的目录（或使用 `file:C:/path/to/dsh-ui-beautify-1.2.3-rc.1`）。
3. **完全重启 DSH 客户端** 一次以生效（桌面壳注入行在启动时收集）。

> 若安装过程遇到 pnpm 报 `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` 等 lockfile 校验错误，请将 npm registry 指向官方源 `https://registry.npmjs.org/` 后重试。


**插件管理器报 `pnpm.mjs` / `MODULE_NOT_FOUND` 时**：说明当前 DSH 的插件管理器运行时缺少 pnpm。可改用包内便携安装脚本，不依赖 DSH 的 pnpm：

```powershell
powershell -ExecutionPolicy Bypass -File .\install-dsh-ui-beautify.ps1
```

或双击 `install-dsh-ui-beautify.cmd`。脚本支持 `DSH_HOME` 环境变量，获取 `package.json.lock` 锁并备份后原子更新 profile `package.json`，以 junction 接入 `node_modules\dsh-ui-beautify` 并加入 `dsh.profile.bundles`；退出并重开 DSH 即可。预览可用 `-DryRun`，卸载可用 `-Uninstall`。

### 控制面板与快捷键
- **左上角胶囊**：点击展开/收起「模式与壁纸」「开屏与系统」「毛玻璃与对话视效」三区控制面板，支持拖动定位及**点击面板外部自动关闭（Light Dismiss）**。
- **快捷键**：
  - `Ctrl+Shift+Alt+1`：关闭美化模式（平滑淡出并完整还原页面原生样式）
  - `Ctrl+Shift+Alt+2`：切换至静态 · 纹理模式
  - `Ctrl+Shift+Alt+D`：打开/关闭控制面板
  - `Ctrl+Shift+Alt+I`：打开/关闭诊断面板（同 `#dshui-diag`）
  - `Ctrl+Shift+Alt+M`：开关动效
- **应急关闭**：在 URL hash 中加入 `#dshui-off` 刷新，插件加载即停用且不插入任何 UI。

### 控制台调试接口（`window.__DSHUI__`）

| 方法 | 说明 |
|---|---|
| `status()` / `diagnose()` / `wallpaper()` | 读取状态快照 / 诊断文本 / 执行一次壁纸与遮罩体检 |
| `setMode('off' \| 'multiply' \| 'backdrop')` | 切换美化模式（推荐 `'backdrop'`） |
| `setOpacity(v)` / `setScrim(v)` | 调整当前主题浓度（`0~1`） / 薄纱强度（`0~0.9`） |
| `setFrostEnabled(v)` / `setFrostBlur(px)` / `setFrostAlpha(v)` | 开关毛玻璃 / 模糊半径（`0~30`） / 白层浓度（`0.02~0.85`） |
| `setBubbleFx(v)` / `setAiReplyFx(v)` / `setCaretBlur(px)` | 开关气泡视觉 / AI 思考视效 / 光标光晕（`0~16`） |
| `setFocusRing(v)` / `setCascadeMenu(v)` / `setMotion(v)` | 开关点击与焦点轮廓 / 模型级联菜单 / 全局动效 |
| `setMotionLite(true \| false \| null)` | 轻量模式手动开 / 关 / 恢复自动（仅低配设备自动进入，不再按帧率降级）；读数见 `status().motion.lite` |
| `splash.replay()` / `skip()` / `setEnabled(v)` | 重播（同时重播扫光）/ 跳过 / 开关开屏动画 |
| `splash.setContrast(v)` / `setFontContrast(v)` | 调整虎鲸 / 镂空字标对比度档位（`0~2`：0 = 透明，`1 = 默认 100%`，2 = 完全有色；立即作用于当前开屏并持久化） |
| `switcher()` / `diag()` / `restoreDefaults()` / `uninstall()` | 切换器 / 诊断面板 / 恢复出厂默认 / 完整卸载并还原 DOM |

### 诊断路由
- `/dsh-ui-beautify/status.json`：壁纸解析结果、主题候选列表与当前插件版本。
- `/dsh-ui-beautify/diag.json`：浏览器上报的最近 6 份布局与帧率诊断摘要（纯内存）。

---

## 卸载与清理

1. 在 DSH 插件管理中移除 `dsh-ui-beautify`（如通过本地链接安装，可在 DSH 完成后再检查目录联接）。
2. 本插件自带结构化自检脚本 [`scripts/uninstall-cleanup.ps1`](scripts/uninstall-cleanup.ps1)，用于等待官方卸载完成、核对 profile 四件套无残留引用并安全清理残余 junction（**绝不递归删除源码目录**）：

```powershell
# 预览将执行的检查（不改文件）
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-cleanup.ps1 -DryRun

# 官方移除完成后做四件套校验与残留联接清理
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-cleanup.ps1
```

---

## 外部副作用与隐私说明

| 检查项 | 说明 |
|---|---|
| **`app.asar` / 桌面壳文件** | 不修改（v1.0.2 起彻底移除重启键与壳补丁，v1.1.0 已清理相关源码） |
| **子进程 / 计划任务 / 服务** | 无 `child_process`、无服务、无安装器脚本 |
| **网络与遥测** | 零外网请求、零数据采集；所有接口均为本地回环只读诊断，带同源/跨站防护（`selfRejection`） |
| **用户数据** | 所有偏好仅保存在浏览器 `localStorage` 的 `__dshui.*` 键；桌面壁纸仅只读读取，不修改用户文件 |

---

## 目录结构

```text
dsh-ui-beautify/
├── lib/
│   ├── index.js                 # Host 半区：index 注入、路由与白名单壁纸解析、开屏桥接、信任栅栏
│   └── client.js                # Client 半区：壁纸层、毛玻璃、防闪看护、轮廓浮层、控制面板与诊断
├── assets/
│   ├── splash.html              # 像素虎鲸开屏 V3（内嵌无损帧图集 + 镂空扫光字标 + 双对比度）
│   ├── deepseek-*.webp          # 浅色/黑白/暗夜多分辨率兜底壁纸（1080p / 1440p / 4K）
│   └── plugin-icon.png          # 插件图标
├── scripts/
│   └── uninstall-cleanup.ps1    # 卸载后四件套核验与安全联接清理脚本
├── test/
│   ├── host.test.mjs            # Host 侧单元测试（37 项）
│   ├── client.test.mjs          # Client 侧单元测试（150 项）
│   └── fake-dom.js              # 无浏览器依赖的 DOM 测试桩
├── install-dsh-ui-beautify.ps1  # 零依赖便携安装脚本（支持 DSH_HOME / 锁 / 原子写 / -Uninstall）
├── install-dsh-ui-beautify.cmd  # 便携安装脚本双击入口
├── cordis.patch.yml             # Cordis bundle 挂载声明
├── package.json
├── CHANGELOG.md                 # 完整版本变更记录
└── README.md
```

---

## 开发、测试与打包

```powershell
# 运行全部单元测试（Windows 下若使用 DSH 内置 Node 运行时）
$env:ELECTRON_NO_ASAR = '1'; $env:ELECTRON_RUN_AS_NODE = '1'
& "<DSH安装目录>\DeepSeek Harness.exe" --test test\host.test.mjs test\client.test.mjs

# 或直接使用 Node >= 18
npm test
```

若在工作区根目录执行发布打包（需含 `tools/build-dist.ps1`）：

```powershell
powershell -ExecutionPolicy Bypass -File tools\build-dist.ps1
```

当前测试基线：**host 37/37 · client 150/150**（总计 `187/187` 全部通过）。

---

## 版本摘要（完整记录见 [CHANGELOG.md](CHANGELOG.md)）

- **v1.2.3-rc.1（2027-01-01）**：
  - **动效令牌（参考 UI Moments）**：样式表 `:root` 注入 `--dshui-spring`（回弹 `cubic-bezier(.3,1.45,.5,1)`）/ `--dshui-ease`（快出缓停 `cubic-bezier(.16,1,.3,1)`）/ `--dshui-press-ease` + `--dshui-press-ms:45ms` / `--dshui-fade-ms:420ms`；壁纸层、面板、诊断、胶囊、级联行与欢迎卡片的过渡统一引用令牌。只在自己的 `--dshui-*` 命名空间，不覆盖宿主变量。
  - **统一按压反馈**：控制面板 / 诊断 / 左上角胶囊按钮 hover `opacity:.91`、active `opacity:.78`（45ms 快落，只动 opacity，不碰宿主按钮）。
  - **面板分区错峰上浮（低配优化版）**：首次打开控制面板只让三个分区块依次延迟 45ms / 90ms 上浮；毛玻璃外壳本身不做逐帧 `transform / scale / opacity`（避免每帧重算 `backdrop-filter` 模糊）；面板内操作触发的重建不重播；总开关关闭 / 减弱动态 / 失焦时自动不播；轻量模式改为三分区 90ms 间隔纯淡入。
  - **欢迎卡片错峰**：开屏后 `WELCOME BACK / 用户名 / 蓝线` 三行错峰上浮，卡片本体 `transform` 改走 `--dshui-spring`。
  - **统一补间时钟**：毛玻璃参数补间与图层透明度补间共用一套节拍（16ms）与一种缓动（easeOutCubic），进度按墙钟计算，总时长不再随定时器漂移。
  - **reduced-motion 收口**：系统减弱动态时焦点/点击轮廓静态亮起、到点直接收起（不播缩放淡入与淡出）；自家 GUI 降级为 90ms 纯 `opacity` 淡入淡出（见二轮动效第 7 条）、光标停止闪烁（仍为实心方块）。
  - **轻量模式（低配性能保护）**：面板入场改为只让三个不带 `backdrop-filter` 的分区块错峰上浮（外壳静止，避免每帧重算模糊区域）；启动时 ≤4 线程 / ≤4GB 内存自动进轻量模式，`__DSHUI__.setMotionLite()` 可手动控制（不再按帧率自动降级）；轻量模式不删动效，统一降级为纯 `opacity` 错峰淡入淡出（分区 / 欢迎卡片间隔 90ms，墨滴开关改墨色淡入淡出）。
  - **Ink Switch 统一开关**：控制面板内 7 个开关改为墨滴开关（墨色按参考关键帧漫满/收回、滑块回弹滑动+压扁回弹、墨滴收缩、3 颗墨点错峰飞溅，重建面板后补播）；点击后先变浅并冻结旧状态/旧标签 160ms（`data-ink-wait`），随后取消浅色播放新状态动画，对齐官方开关节奏；DSH 本体所有 `button[role="switch"]` 零 DOM、原地换肤为同款（仍 36×20），等 `aria-checked` 真实翻转后补播同一套动画（不点击预播）；亮/深色主题自适应。
  - **毛玻璃错峰过渡**：毛玻璃开/关（含关闭模式淡出）改为四组错峰：输入卡片·问答（0ms）→ 气泡（120ms）→ 代码块·文件卡片（240ms）→ 二级面板·DSH 面板（360ms）；每组自身仍是原版 420ms，总 780ms；气泡/代码块独立变量、面板径向白层两端/模糊、DSH 面板模糊全部纳入补间。
  - **思维链展开/收起动效**：参考 Astryx Lab ChatReasoning——Think 行（ReasoningRow）展开/收起 thinkBody 高度 0↔内容高度 410ms `cubic-bezier(.24,1,.4,1)`（展开在下一帧绘制前从 0 撑开，收起拦截点击收到 0 后再交回 React），步骤组标题同样高度 + 箭头 175ms 同曲线；保留原有逐行左滑淡入；中途点击取消；受 AI 思考过程视效 / 动效总开关 / 轻量 / 减弱动态约束。
  - **二轮动效参考**：面板分区改从上方（`-8px`）方向入场且三分区按 0/45/90ms 正确错峰；级联镜像面板行 233ms / 18ms 错峰滑入；「关闭｜静态」「纹理｜背景」改为整块两态分隔控件（点任意位置切换到另一模式，透镜按槽位百分比滑动 233ms，关闭态只留「模式与壁纸」区，隐藏「开屏与系统」）；壁纸缩略图选中压缩落位；面板 12 条滑块加填充进度 / thumb 拉伸 / 数值标签上浮；代码块复制按钮加按压 + 成功环；AI 活动图标切换弹起 450ms；开屏虎鲸 / 字体对比度改 0–200% 档位（默认 100%、0% 透明、200% 完全有色）；`prefers-reduced-motion` 由全部归零改为 90ms 纯 `opacity` 淡入淡出。另：开屏虎鲸改 WebGL 片元着色器渲染（无 GPU 回落 2D）、扫光副本去 SVG 滤镜、开屏期间以 `visibility:hidden` 隐藏宿主表面（揭幕即恢复）。
  - **版本与测试**：版本号统一为 `1.2.3-rc.1`（`package.json` / `lib/index.js` / `lib/client.js`）；Host `37/37` · Client `150/150`（共 `187/187` 全部通过）。
- **v1.2.3（2026-12-31）**：
  - **固化当前实机配置为默认**：背景模式浅色浓度 `1.0`、薄纱 `60%`；纹理浓度 `multiply 0.65 / overlay 0.35`；毛玻璃 `4px / 40%`，二级面板径向白层 `50%→83%`，气泡 `65% 透 / 12px / #4d8efe`，DSH 面板模糊 `15px`，光标光晕 `4px`。
  - **开屏对比度默认**：虎鲸对比度默认 `220%`（`2.2`），字体对比度默认 `35%`（`0.35`），独立演示页与 DSH 面板同步。
  - **恢复默认快照升级**：首次加载新版本时，把用户当前正在使用的 `__dshui.*` 配置刷新为这一版的恢复目标；同版本重启不再覆盖。
  - **测试基线**：Host `37/37` · Client `132/132`（共 `169/169` 全部通过）。
- **v1.2.2（2026-12-31）**：
  - **像素虎鲸开屏 V3**：以 DSH 官方 `breach-atlas.webp` 无损帧图集（137 帧 / 24fps）替换神经网络开屏，内嵌为单文件 HTML，新增主题底色、跳过、完整重播与错误兜底。
  - **镂空扫光字标**：横排 `DEEPSEEK HARNESS` 恢复细线空心描边与内外阴影，光源设在右上角；淡入后斜向高光扫过一次，完整重播时再次播放；新增独立的虎鲸对比度与字体对比度滑块（`20%–220%`，默认 `100%`，自动持久化）。
  - **文案与控件收敛**：状态行仅保留放大的“正在进入工作台”纯文字，移除细进度线、圆点与光晕；控制面板保留开关与完整重播，移除未生效的独立光影重播入口。
  - **测试基线**：Host `37/37` · Client `131/131`（共 `168/168` 全部通过）。
- **v1.2.1（2026-12-30）**：
  - **DSH `0.4.0-rc.2` 全面兼容**：补齐 10 对新 CSS Modules 哈希映射，修复纹理模式关闭毛玻璃时模态弹窗被壁纸压暗的问题。
  - **开屏与面板收尾修复**：移除神经网 V2 无音频引擎对应的死「音效：开/关」按钮；修复开屏 Canvas 同尺寸 `NN.resize()` 闪 1 帧与快速连点重播的 timer/rAF 竞态串场；修正 `#dshui-off`、URL `#hash` 与开屏中途切 `off` 边界。
  - **Host 边界与便携安装加固**：`selfRejection()` 拒绝畸形 Host/跨协议 Origin/`Origin: null`，`/status.json` 零读盘，`/bg.png` 放宽同 stat 命中，`readPostBody()` 支持预解析对象与断流 `aborted`/`close`，`injectSplashBridge()` 正则匹配 `<head>`；内置零依赖便携安装脚本（支持 `DSH_HOME`、`package.json.lock` 与原子写）。
- **v1.2.0（2026-12-27）**：
  - **模型级联菜单（Cascading Menu）与面板 Light Dismiss**：为模型选择菜单（模型 / 推理等级 / 智能体团队协作）提供左右平铺悬停侧展子菜单（严格白名单防误触普通菜单），控制面板新增「级联菜单」开关及点击外部自动关闭。
  - **开屏 Canvas 离屏图集提速**：将每帧 ~95 次 `ctx.filter = blur()` 与 `shadowBlur` 预渲染为单张离屏 Sprite Atlas 与光晕精灵，缓存画布尺寸并改为 `startFlow()` 按需启动 rAF，软件光栅实测耗时从 ~8.4s 降至 ~4.0s。
  - **安全与边界加固**：开屏 `postMessage` 校验 `source`/`origin`/`bridgeToken` 并兼容 `srcdoc`；开屏根节点改 `role="dialog"` 消除 `aria-hidden` 冲突；焦点轮廓改为精确类名词界、交互角色白名单与合成点击过滤；`/bg.png` 增加 `bigint stat` 元数据缓存与零字节桌面图回落；`/diag` 升级为带动作头与 32KB 限额的 `POST` 且 `selfRejection` 严格比对 `host:port`。
- **v1.1.0（2026-12-26）**：
  - **神经网络开屏 V2**：接入 5 层 2.5D 神经网络数据流开屏动画，标题采用镂空描边 + 字形轮廓内向阴影且移除全屏窗口边框；宿主与客户端显式关闭 `stayPreview` 确保正常收尾揭幕。
  - **全量代码清洗与安全审查**：彻底清除 v1.0.2 遗留的重启键/`app.asar`/PowerShell/`child_process` 死代码与硬编码本机路径（`lib/index.js` 与 `lib/client.js` 合计精简超 1,000 行），同步清理开发仓库遗留文档个人路径、废弃 `restart/` 与 `theater.html`，重写全部文档。
- **v1.0.3（2026-12-25）**：新增高可见性鼠标点击与焦点轮廓、修复关闭开屏后的启动防闪环路并同步壁纸同色开屏背景。
- **v1.0.2（2026-12-25）**：移除重启键随包脚本与入口，优化开屏大字与结构线合成动画性能。
- **v1.0.0 – v1.0.1（2026-12-15 ~ 2026-12-25）**：适配 DSH `0.3.0-rc.2 ~ rc.5` 嵌套输入槽与长会话内存管理，升级默认视效参数并加固 Host/Client 生命周期。

---

## License

[MIT](LICENSE)

---

<details>
<summary><b>English Summary</b></summary>

**DSH UI Beautify (`v1.2.3-rc.1`)** is a zero-layout-intrusion pure Cordis UI plugin for DeepSeek Harness Desktop. It provides theme-aware static wallpapers (`backdrop` / `texture`), real `backdrop-filter` frosted surfaces, a self-contained Pixel Whale V3 startup splash rendered by an OffscreenCanvas Web Worker (WebGL shader, 24fps, with main-thread WebGL/Canvas2D fallbacks) driven by an embedded official lossless frame atlas, a hollow-shadow `DEEPSEEK HARNESS` wordmark with a replayable sheen, independent whale/font contrast tiers (`0%–200%`, default 100%; legacy `220%`/`35%` settings migrate automatically), a Model Cascading Menu (flyout submenu), click-outside Light Dismiss for the control panel, a high-visibility click/focus outline overlay, a glowing block caret, AI thinking-chain effects, and long-session memory protection.

- **Zero external side effects**: no `app.asar` patches, no spawned sub-processes, no background services, and no outbound network requests. All settings stay locally in `localStorage` (`__dshui.*`).
- **Verification**: `node --test test/host.test.mjs test/client.test.mjs` passes all `187` tests (`37` host + `150` client). MIT License.

</details>
