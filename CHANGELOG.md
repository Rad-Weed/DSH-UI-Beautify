# Changelog

All notable changes to **DSH UI Beautify** (`dsh-ui-beautify`) are documented in this file.

## [1.2.3-rc.1] - 2027-01-01

### Added — 借鉴 UI Moments 的动效语言落地
- **动效令牌（`lib/client.js` 样式表头部）**：`:root` 注入 `--dshui-spring: cubic-bezier(.3,1.45,.5,1)`（回弹）、`--dshui-ease: cubic-bezier(.16,1,.3,1)`（快出缓停）、`--dshui-press-ease: cubic-bezier(.2,.8,.2,1)` + `--dshui-press-ms: 45ms`（按压）、`--dshui-fade-ms: 420ms`；壁纸层 CSS 过渡、面板/诊断/胶囊/级联行内联过渡、欢迎卡片过渡全部引用令牌（带 `ease` 回退）。只使用 `--dshui-*` 命名空间，不覆盖宿主变量。
- **统一按压反馈**：控制面板 / 诊断 / 左上角胶囊按钮新增 `hover → opacity:.91`、`active → opacity:.78`（45ms 快落，只动 opacity、零布局）；规则限定在 `#__dshui-switcher / #__dshui-diag / #__dshui-pill` 自身节点，不触碰宿主按钮。
- **控制面板弹簧入场 + 错峰**：`toggleSwitcher()` 首次打开时在 `motionAllowed()` 下挂 `__dshui-enter`：面板整体 `__dshui-panel-in .34s var(--dshui-spring)` 上浮淡入（`translateY(-8px) scale(.985)` → 原位），三个 `.__dshui-section` 以 `__dshui-rise-in .36s` 依次延迟 `45ms` / `90ms` 上浮；`reRenderSwitcher()` 重建不挂类，不重播；CSS 侧由 `body.__dshui-motion-on` 闸门兜底（总开关关 / 减弱动态 / 失焦均不播）。
- **开屏后欢迎卡片错峰**：`WELCOME BACK / 用户名 / 蓝线` 三行以 `__dshui-welcome-line .42s var(--dshui-spring)` 延迟 `0 / 45 / 90ms` 逐行上浮；卡片本体过渡改为 `opacity 280ms var(--dshui-ease)` + `transform 280ms var(--dshui-spring)`。
- **统一补间时钟**：新增 `easeOutCubic()` 与 `startMotionTween(duration, onFrame, onDone)`，成为毛玻璃参数补间（`tweenFrostVars`）与图层透明度补间（`tweenLayerOpacity` / `finishLayerTween`）的唯一节拍（16ms `setTimeout`）与唯一缓动；进度改为按墙钟 `motionNow()` 计算（总时长 420ms 不随定时器节流/漂移变化），首帧仍前进一个节拍保持「调用即起步」；交叉淡化途中拖浓度滑块仍通过动画对象上的 `to` 原地改目标；取消走 `clock.cancel()`，不再裸 `clearTimeout`。
- **reduced-motion 收口**：系统「减弱动态效果」时——焦点/点击轮廓在 `showFocusRingFor()` 中直接静态亮起（不做 scale 放大与淡入），到 `FOCUS_RING_DURATION_MS` 直接收起；`fadeOutFocusRing()` 立即收起不做 180ms 淡出；样式表补 `@media (prefers-reduced-motion: reduce)`（**二轮追加后调整为 90ms 纯 opacity 淡入淡出**，见下方二轮条目第 7 条）：`#__dshui-switcher`、`#__dshui-diag`、`#__dshui-pill`、`#__dshui-welcome`、`#__dshui-caret` 及其子节点只保留 opacity 过渡、位移/缩放/动画停播（光标停止闪烁，仍显示为实心方块）。不改宿主页面任何过渡。

### Added — 低配机性能保护（轻量模式，rc.1 追加）
- **根因处理**：控制面板入场不再对带 `backdrop-filter` 的外壳做逐帧 `transform / scale / opacity`（每帧重算模糊区域是低配机开关面板瞬时掉帧的根因），改为只让三个不带模糊的分区 `.__dshui-section` 错峰上浮；入场类 `__dshui-enter` 在 900ms 后自动摘除，不在节点上常驻动画状态。
- **轻量模式（判定）**：启动时 `navigator.hardwareConcurrency ≤ 4 || deviceMemory ≤ 4` 自动进入（reason `device`）；`__DSHUI__.setMotionLite(true | false | null)` 手动开关 / 恢复自动。**不按帧率自动降级**——帧探针一次卡顿就会把正常机器整场 Ink 动画换成淡入（用户实测误伤），现只保留低配设备自动 + 手动。状态写入 `status().motion.lite / liteReason` 与诊断「动效」行（`轻量模式（低配设备 / 手动）`）。
- **轻量模式效果（不删动效，只降级）**：`body.__dshui-motion-lite` 下统一改为**纯 opacity 错峰淡入淡出**（只走合成器，不重算模糊、不做位移 / `clip-path` / 墨点）——面板三分区与欢迎卡片三行按 `0 / 90 / 180ms`（间隔比正常 45ms 拉长一倍）错峰淡入；面板与本体 Ink Switch 墨色层改为 `opacity` 淡入 / 淡出（面板重建时按 `data-ink-from` 播 `__dshui-lite-fade-in / out`），滑块直接落位、墨点与墨滴不播动画。毛玻璃 / 图层核心淡入不受影响；总开关关闭 / 系统减弱动态 / 失焦逻辑不变。

### Added — Ink Switch 统一开关（移植自 UI Moments 墨滴开关，rc.1 追加）
- **面板内 7 个开关**（开屏动画 / 动效 / 点击焦点轮廓 / 级联菜单 / 毛玻璃 / 气泡视觉 / AI 思考过程视效）改为墨滴开关：`role="switch"` + `aria-checked`，36×20 轨道 + 墨色层（`clip-path: circle` 从滑块处漫满 / 收回）+ 3 个墨点飞溅 + 16×16 滑块（回弹 `cubic-bezier(.3,1.45,.5,1)` 滑动、按下压扁、内嵌墨滴收缩）；原文字标签保留在 `.__dshui-ink-text`（textContent 与旧版一致）。开关本体**无边框、无胶囊底色**（裸 36×20 开关 + 纯文字标签），与 DSH 本体开关同观感；轨道 / 滑块 / 墨滴 / 墨点显式 `corner-shape: round`，抵消 DSH 全局 `corner-shape.css` 的 `superellipse(1.5)`（否则 `border-radius: 999px/50%` 会被渲染成略方的超椭圆，与本体开关圆形不一致）。
- **面板重建补播（WAAPI 优先）**：面板每次操作会重建 DOM；文档捕获阶段记录点击前的状态（`state.pendingInk`），重建后的新节点优先用参考仓库同款 `element.animate()`（整段 easing）播 fill / 滑块位移 / 压扁回弹 / 内嵌墨滴 / 3 颗墨点——避免 CSS 关键帧「逐段缓动」在 18% / 32% / 68% 关键帧处重新加速导致发硬；不支持 WAAPI 的旧内核退回 `data-ink-from="on|off"` CSS 关键帧补播。关键帧与时长逐项对齐参考仓库 WAAPI：打开 = 墨色 640ms `cubic-bezier(.2,.75,.25,1)` 按 `0% → 18%(半径 15%) → 100%` 从滑块原位向外漫满；关闭 = 460ms `cubic-bezier(.5,0,.3,1)` 按 `0% → 70%(半径 22%) → 100%` 向滑块落位收回；滑块 520ms 回弹位移 + `1→1.3×.84→.94×1.06→1` 压扁回弹；内嵌墨滴 `.22s` 收缩 / `.4s` 延迟 `.2s` 长回；3 颗墨点 460ms、延迟 40 / 70 / 100ms、`cubic-bezier(.2,.8,.3,1)` 飞出淡出。
- **DSH 本体开关原地换肤 + 状态翻转后补播**：选择器 `button[role="switch"][aria-checked]:not([data-dshui-ink])`（不改 DOM、不改尺寸，仍 36×20）：`::before` 作墨色层、原有 `> span` 当滑块（`translate` 弹簧滑动）、`span::after` 作墨滴。**不再点击瞬间预播**——本体开关是受控组件，往往先完成异步操作才翻转样式，预播会把动画演完再等状态（或操作失败时跳回旧状态）而「露馅」；改为启动即绑定 `MutationObserver` 监听 `aria-checked` 属性变化，只有在真实翻转的微任务里（绘制前）按新状态补播：支持伪元素 WAAPI 的 Chromium 直接用 `element.animate()` 播 `::before` 墨色、`span` 压扁回弹、`span::after` 墨滴、`::after` 3 颗墨点（整体缓动，与参考仓库一致）；其余内核退回挂瞬时属性 `data-dshui-ink-pop="on|off"`（900ms 后自动摘除）跑同一套 CSS 关键帧；同值写入不重播；轻量模式 / 动效关闭 / 减弱动态不补播；卸载时断开观察器。主题自适应：亮色 = 品牌蓝墨水 + 白滑块；深色 = 品牌主色 + 深色滑块（`--dshui-ink-accent / --dshui-ink-knob`）。
- **降级**：轻量模式下墨色改 `opacity` 淡入淡出（滑块直接落位，无墨点 / 墨滴动画）；`prefers-reduced-motion: reduce` 下按二轮第 7 条改为 90ms 纯 `opacity` 淡入淡出（不再全部归零）。

### Changed — 交互细节（rc.1 追加）
- **面板开关点击等待态**：对齐 DSH 本体开关「点击变浅 → 设置更改落定 → 取消浅色 → 样式改变」的节奏——面板开关点击后新节点先挂 `data-ink-wait`，外观冻结在旧状态（墨色 / 滑块 / 文字标签均保持旧值）且轨道 `opacity:.5`（同官方 `:disabled` 观感），`INK_TOGGLE_WAIT_MS = 160ms` 后由 `reRenderSwitcher()` 摘掉等待态、换上新标签并播放新状态的 WAAPI 墨滴动画（旧内核 / 单测桩走 `data-ink-from` CSS 关键帧，轻量模式走 `opacity` 淡入淡出）；系统「减弱动态」时不等待、直接落到新状态。
- **毛玻璃开关错峰**：`setFrost()` 开 / 关与关闭模式淡出改为 `tweenFrostToggle()` 四组错峰过渡——输入卡片 / 问答表面（0ms 起）→ 气泡（120ms 起）→ 代码块 / 文件卡片（240ms 起）→ 二级面板 / DSH 面板（360ms 起）。**每组自身的淡入淡出时长回退为原版 `FADE_MS = 420ms`**（不拉长单元素动画），只拉长组间间隔；总时长 `420 + 120×3 = 780ms`。代码块 / 文件卡片改用独立变量 `--dsniang-frost-chat-mix / --dsniang-frost-chat-blur`（默认值与气泡一致）以便晚气泡一组错峰；气泡透明度 / 模糊、面板径向白层两端 / 模糊、DSH 面板模糊全部纳入统一补间，淡出结束后再摘类清变量。
- **思维链展开 / 收起动效（参考 UI Moments · Astryx Lab ChatReasoning）**：引用 `@astryxdesign/lab` 的 `ChatReasoning` 参数——内容展开 / 收起 410ms（`--duration-medium`）、折叠箭头旋转 180° 175ms（`--duration-fast`）、缓动同用 `cubic-bezier(.24,1,.4,1)`（`--ease-standard`）。在 `lib/client.js` 实现为：文档捕获阶段接管**思维链 ReasoningRow 的 DisclosureRow**（`[data-variant="think"] [data-disclosure-row][aria-expanded]` → `.thinkBody`）点击——展开时放行 React 挂载内容并在下一帧绘制前用 WAAPI 把 `.thinkBody` 高度从 0 撑到内容高度；收起时拦截点击、把高度从内容高度收到 0，动画结束再合成一次 click 交回 React 卸载 / `data-expanded`；展开 / 收起中途再点一下按相反方向处理（收起中途取消保持展开，展开中途瞬间完成再收起）；兜底定时器防止后台 onfinish 丢失。同时保留步骤组标题（`button[aria-expanded][aria-controls]` → `[data-step-process-body]`）的同款高度 + 箭头动画。**逐行思维链自己的左滑淡入（`__dshui-ai-fresh` / WAAPI）与头部文字 / 计时 / 流光保持原样未动**；仅在 `body.__dshui-aireplyfx`（AI 思考过程视效）开启、`motionAllowed()` 为真、非轻量模式且非减弱动态时接管，其它情况放行 DSH 原生点击；卸载时移除监听并取消动画。

### Added — 二轮动效参考（方向入场 / 整块分段切换 / 滑块 / 复制 / 步骤 / 减弱动态淡入 / 开屏档位，rc.1 追加）
- **方向感知入场**：控制面板分区入场关键帧 `__dshui-rise-in` 由 `translateY(8px)` 改为 `translateY(-8px)`——面板挂在胶囊下方，按 Astryx `layerAnimations` 的「从触发器一侧进入」改为从上方落下。**错峰延迟修正**：标题栏占子元素 1、三个分区是子元素 2/3/4，原规则按 `nth-child(2/3)` 给 45 / 90ms 导致第三分区「毛玻璃与对话视效」拿 0ms 先播、看起来没有入场动效；现改为第二/三分区延迟 45 / 90ms（轻量模式同步改为 90 / 180ms），三分区严格依次入场。级联镜像面板新增 `.__dshui-cascade-enter`，行级 `--dshui-i` + `@keyframes __dshui-cascade-in`（`translateX(8px)` + 淡入，233ms `cubic-bezier(.24,1,.4,1)`，18ms 步进错峰）；轻量改纯淡入、减弱动态改 90ms 纯淡入。DSH 原生菜单已有自己的 `data-menu-phase` 进出场，保持不覆盖。
- **整块两态分段控件 + 透镜（参考 Astryx `SegmentedControl`）**：`makeSegRow() / setSegButton() / captureSegLens() / placeSegLenses()` 把「关闭｜静态」「纹理｜背景」两组模式按钮改成 `.__dshui-seg` 分段容器 + `.__dshui-seg-lens` 高亮透镜。**整块是一个两态开关**：点控件内任意位置（当前选中项、另一项、留白、轨道、容器本身）都切换到另一个模式（按钮/容器共用 `toggleModeGroup` / `toggleStaticMode`，不再按点击侧选择）。透镜改为纯 CSS 槽位定位（`left:2px; width:calc(50% - 3px)` + `translateX(0)` / `translateX(calc(100% + 2px))`），不再依赖 `offsetWidth` / 视口测量；重建后按旧/新槽位用 WAAPI 滑动（233ms `ease-standard`），轻量 / 减弱动态直接落位。按钮等宽（`flex:1 1 0`）、透明底，高亮由透镜承载；修复关闭状态下「关闭」白字落在浅底上对比度不足的问题（透镜稳定可见、激活态品牌蓝底白字 / 深色白底黑字）。**关闭状态隐藏完整**：`modeGroup === "off"` 时只保留「模式与壁纸」区 + 底部提示 + 「关闭面板」，移除「开屏与系统」与「毛玻璃与对话视效」区。壁纸缩略图新增 `__dshui-pick-arrive`（选中后 `scale 1.08 → .97 → 1` 轻微压缩落位）。
- **滑块反馈（参考 Notch Slider）**：`sliderRow()` 的 12 条滑块统一加 `.__dshui-slider` 类；轨道改自定义样式并由 `--dshui-slider-fill` 驱动填充进度（`syncSliderFill()` 在初始和每次 `input` 更新）；thumb 悬停外圈光晕、`:active` 拖动时 `scale(1.3, 1.08)` 横向拉伸；数值标签加 `.__dshui-slider-out`，拖动时（`row:has(input:active)`）上浮 3px + 放大，`bumpSliderOut()` 再用 WAAPI 轻弹一下（90ms 节流，轻量 / 减弱动态跳过）。
- **复制按钮反馈（参考 Copy Button）**：`bindLocalFx()` 在文档捕获阶段识别 `[data-code-block-banner] button` 中标签含「复制 / Copy / Copied / 已复制」的按钮；点击先 WAAPI 按压回弹（1 → .94 → 1），再对按钮挂 `MutationObserver`（`aria-label` / `title` / `data-copied` / 文本）等它真正切到「已复制」后才播反馈（900ms 超时自动清理）：按钮 `1 → 1.08 → .98 → 1` 弹簧 + 成功色细环（`spawnFxRing()`，420ms 扩散淡出）。未切状态（复制失败）不播；轻量 / 减弱动态 / 动效关闭不播。
- **步骤节点弹起（参考 Step Track）**：`bindLocalFx()` 另挂一个 `MutationObserver` 监听 `data-process-activity` 属性变化（`attributeOldValue`，同值跳过）；值变化时给对应按钮里的 `[data-step-process-icon]` 播 `scale 1 → 1.28 → .96 → 1`（450ms `cubic-bezier(.3,1.45,.5,1)`），无 WAAPI 时退回 `.__dshui-step-pop` CSS 关键帧并自动摘类。仅在「AI 思考过程视效」开启、动效允许且非轻量时生效；不改文字 / 计时 / 流光。
- **开屏对比度档位重标定（0–200%）**：虎鲸 / 字体（商标）两个对比度参数内部改为 **档位 0~2**（`SPLASH_CONTRAST_DEFAULT = 1`、`SPLASH_FONT_CONTRAST_DEFAULT = 1`、范围 0~2），面板显示为 0%~200%、默认 **100%**；100% 沿用旧版默认外观（虎鲸 `min(1, base × 2.2)`、字标不透明度 0.35 / 无对比增强），0% 完全透明，100%→200% 渐变到完全不透明并去掉虎鲸灰阶 / 增强字标对比（`assets/splash.html` 输出 `--whale-opacity / --whale-gray / --wm-opacity / --wm-boost`）。存档新增 `levels: 2` 标记；旧存档（虎鲸 2.2 / 字体 0.35）加载时自动迁移为档位 1 / 1（`splashWhaleLevelFromLegacy` / `splashFontLevelFromLegacy`），默认视觉不变。滑块范围 0~2、步进 0.01；独立开屏页调参滑块同步改为 0~200。
- **减弱动态改为纯淡入（`prefers-reduced-motion`）**：不再全部归零——`@media (prefers-reduced-motion: reduce)` 下 GUI 节点过渡改为 90ms 纯 `opacity`；新增 `@keyframes __dshui-soft-in`，面板分区 / 欢迎卡片 / 级联镜像行 / 墨色层改 90ms 纯淡入；墨滴开关墨色层改 `clip-path:none` + `opacity` 90ms 淡入淡出（滑块直接落位、墨点与压扁不播）；`toggleSwitcher()` 改由 `motionEnterAllowed()` 判断挂 `__dshui-enter`（减弱动态但总开关开着时仍挂类以播纯淡入；总开关关闭 / 失焦不挂）。

### Changed — 开屏 GPU 化与 Worker 渲染（rc.1 追加）
- **虎鲸改 WebGL 片元着色器（`assets/splash.html`）**：图集（R=半径、G=透明度）作为纹理只上传一次；每帧主线程只更新 `u_frame / u_cellPx / u_level / u_gray / u_ink` 几个 uniform 并做 1 次 `drawArrays`（`clearColor` 清屏 + 场景矩形视口），画圆与 1px 解析抗锯齿 `clamp((r-d)*cellPx+0.5,0,1)` 全在 GPU 片元着色器内完成；替换原「每帧 192×108=20,736 格 JS 双层循环 + 逐格 `globalAlpha`/`beginPath`/`arc`/`fill` + 全屏 `clearRect` + 每帧 `getComputedStyle`」的 CPU 路径。`--whale-gray` 灰阶改在着色器内 `mix(ink, gray, u_gray)`，GPU 路径下把 canvas 内联 `filter:none` 去掉每帧一次的全屏 CSS 滤镜 pass；墨色与灰阶在 `paintTheme()` 时读一次。`failIfMajorPerformanceCaveat: true` 取不到硬件 WebGL（软件渲染 / 无 GPU / 着色器失败 / 纹理上传失败）时 `fallbackTo2D()` 换新 canvas 回落原 2D 路径；`--whale-opacity` 仍由 CSS `opacity` 合成，`reduced` 静帧与 24fps 帧节奏不变（无头 Edge 实测：默认走 GL、`--disable-gpu` 走 2D，两路静帧逐像素观感一致）。开屏页在 canvas 上标记 `data-gfx="webgl|2d"` 并暴露 `DSH11_SPLASH_API__.renderer()`，宿主在揭幕时记入 `status().splash.renderer`，诊断「开屏:」行显示 `渲染 GPU(WebGL)` / `渲染 CPU(Canvas2D 回落)`，用来确认优化在 DSH 里是否真的走到 GPU。
- **扫光副本去滤镜**：`.wordmark-sheen .wm-word` 移除 `url(#sw-hollow-shadow)` / `drop-shadow` / `contrast()`，只留纯色高光；`mask-position` 每帧重绘不再重复计算多级 SVG 滤镜。主字 `.wm-word` 的滤镜外观不变。
- **（已撤销）开屏期间隐藏宿主表面**：曾给 `#__dshui-splash` 挂 `data-dshui-cover` 并用 `body:has(>#__dshui-splash[data-dshui-cover])>:not(#__dshui-splash){visibility:hidden!important}` 在开屏 5.7 秒内隐藏宿主。后续 A/B 实测（32 秒启动窗口 CPU-秒：无插件 host 11.9 / renderer 4.4 / gpu 2.7 / main 1.7 = 20.8；有插件 11.3 / 4.9 / 3.1 / 1.5 = 20.8）证明无 CPU 收益；且根级 `body:has()` 会在启动期每次 DOM 变更触发样式失效、揭幕瞬间整屏毛玻璃一次性首绘，疑致启动/开屏更卡 —— 已全部撤除（属性、CSS 规则与测试断言）。
- **虎鲸渲染搬进 Web Worker（OffscreenCanvas，独立线程）**：新增内嵌 `#whale-worker` 脚本块与 `initWhaleWorker()`——把 canvas `transferControlToOffscreen()` 交给 Blob Worker，Worker 内初始化 WebGL1 片元着色器、加载图集（`fetch(data:)` → `createImageBitmap` → 只上传一次纹理）、按 24fps 自驱动时间轴绘制；主线程只负责 `geom / style / run / stop / visibility / frame` 几条消息与到点收尾（`tick` 在 worker 模式下不再画帧）。这样 DSH 启动把渲染主线程占满时虎鲸仍能按自己的节拍出帧。`data-gfx="webgl-worker"`，诊断显示 `渲染 GPU(WebGL·Worker)`。Worker 起不来 / 无硬件 WebGL（`failIfMajorPerformanceCaveat`）/ 图集失败时 `workerFail()` 换干净 canvas 回退主线程 WebGL（`GPU(WebGL)`），再不行 `fallbackTo2D()` 回落 2D。无头 Edge CDP 实测：Worker 路径 6.2s 连画 168 帧并正常 `closing`；强制 Worker WebGL 失败时自动切到主线程 `data-gfx="webgl"`；静态帧截图与主线程版本一致。

### Fixed — 关闭态分段控件「关闭」白字看不见（rc.1）
- 根因：关闭模式会摘掉整张 `#__dshui-style`（零残留），面板本身与按钮都靠内联样式撑着，但二轮加的「关闭｜静态」分段控件的轨道底色与滑动透镜写在样式表里 —— 样式表一撤，面板就只剩无底白字、透镜消失。
- 修复：`makeSegRow()` 给轨道容器与 `.__dshui-seg-lens` 补齐内联地基样式（定位 / `calc` 宽高 / 固定高对比底色：浅色 `#0f1115` + 白字、深色 `#f5f7fa` + 黑字，不再依赖 `--dsw-alias-brand-primary`），`segButtonStyle()` 内联 `z-index:1` 压住透镜；样式表规则保留并统一为同一固定色。新增断言：透镜/轨道内联样式、关闭态无样式表下仍可见可读。

### Changed — 版本号
- **版本号**：自 `v1.2.3` 复制出的候选版本，`package.json`、`lib/index.js`（`PLUGIN_VERSION`）、`lib/client.js`（`VERSION`）统一为 `1.2.3-rc.1`；功能默认参数与 `v1.2.3` 一致。
- **测试基线**：Host `37/37` · Client `150/150`（共 `187/187` 全部通过）。版本断言同步为 `1.2.3-rc.1`；新增 18 项用例（含开屏 GPU 化用例：WebGL 优先 / 2D 回落 / 扫光副本去滤镜 / 渲染路径诊断；并断言隐藏宿主规则已撤除）（含二轮 6 项新用例：整块分段控件切换与关闭隐藏、滑块反馈、复制反馈、步骤弹起、开屏对比度档位、减弱动态 90ms 淡入；方向入场/镜像错峰并入原级联与令牌用例断言）：动效令牌与按压规则、面板入场类挂载/不重播/动效关闭不挂、减弱动态焦点轮廓静态亮起与立即收起、Ink Switch 面板结构与本体换肤规则、轻量模式（手动/低配自动，低帧率不自动降级）、本体开关状态翻转后补播（不预播、`data-dshui-ink-pop` 挂载/摘除/同值不重播/轻量不补播）、面板开关点击等待态与标签冻结（含减弱动态直接落位）、毛玻璃四组 120ms 错峰（单组 420ms / 总 780ms）、思维链展开/收起参考动效（步骤组 + ReasoningRow Think 行 410ms 高度、中途取消、轻量 / 关闭视效不接管）。

---

## [1.2.3] - 2026-12-31

### Changed — 将当前实机调优配置固化为默认
- **浅色壁纸与浓度**：`MODE_OPACITY_DEFAULTS` 改为 `{ overlay: 0.35, multiply: 0.65, luminosity: 0.55, backdrop: 1 }`；默认背景模式浅色浓度 `1.0`，薄纱默认值 `8% → 60%`。深色浓度默认集合保持不变。
- **毛玻璃与气泡**：主表面默认模糊 `2px → 4px`（白层仍为 `40%`）；面板径向白层 `54%→87%` 改为 `50%→83%`，名义中值 `0.665`；气泡透明度默认 `40% → 65%`、模糊 `4px → 12px`、颜色 `#7cabfe → #4d8efe`；DSH 二级面板默认模糊 `13px → 15px`。相关 CSS 兜底、迁移阈值与诊断文案同步使用新默认。
- **光标与开屏**：方块光标默认光晕 `6px → 4px`；虎鲸对比度默认 `1 → 2.2`（`220%`），字体对比度默认独立为 `0.35`（`35%`），`assets/splash.html` 独立演示默认与父页面一致。
- **恢复默认快照升级**：`ensureDefaultSettingsSnapshot()` 发现 `__dshui.defaults.v1` 的版本不是当前 `VERSION` 时，会用当前仍在使用的 `__dshui.*` 偏好刷新快照；同版本重启保留现有快照。升级用户首次加载 `v1.2.3` 后，“恢复默认”即可回到这次固化的配置。
- **测试基线**：Host `37/37` · Client `132/132`（共 `169/169` 全部通过）。新增版本升级刷新恢复快照、同版本保留快照以及开屏默认对比度断言；原有默认值断言同步为新基线。

---

## [1.2.2] - 2026-12-31

### Added — 像素虎鲸开屏 V3
- **官方无损帧图集**：从 DSH 官方品牌包 `@deepseek-ai/dsh-client-ui-brand-official` 提取 `breach-atlas.webp`（189,208 字节、2304×1296、12 列 × 137 帧、每帧 192×108），以 base64 内嵌进单文件 `assets/splash.html`，不新增 Host 路由、不引入外部资源；内嵌字节与原图 SHA-256 一致。
- **Canvas 点阵渲染**：沿用官方通道编码（R = 圆点半径、G = 不透明度），24fps / 5.7 秒时间轴，按主题与 DPR 自适应绘制灰阶点阵虎鲸；保留跳过、完整重播、超时/异常兜底、`prefers-reduced-motion` 与 `role="dialog"` 语义，移除旧神经网络画布与随机标题模式。
- **横排镂空扫光字标**：`DEEPSEEK` / `HARNESS` 恢复上一版的细线空心描边与内外阴影（`sw-hollow-shadow` SVG 滤镜 + `drop-shadow`）；光源设在右上角，内外阴影统一朝左下偏移。字标淡入后一条斜向高光扫过一次；完整重播通过独立 `.run` 类与强制回流显式复位动画，每次都能再次扫过。
- **双对比度控制**：控制面板「开屏与系统」新增「虎鲸对比度」与「字体对比度」滑块（`20%–220%`、步进 `5%`、默认 `100%`，当前字标样式即 `100%`）；对应 `__DSHUI__.splash.setContrast(v)` / `setFontContrast(v)`，写入 `__dshui.splash.v1` 的 `contrast` / `fontContrast` 并支持当前 iframe 实时更新。独立演示页左下角同步提供两根预览滑块。
- **状态行收敛**：字标下方仅保留“正在进入工作台”纯文字，桌面 `11px → 15px`、窄屏 `10px → 14px`，删除细进度线、轨道、前置圆点及其光晕。
- **控制面板清理**：保留「开屏动画：开 / 关」与「↻ 重播」；移除未生效的独立光影重播按钮及对应父页面 API。
- **测试基线**：Host `37/37` · Client `131/131`（共 `168/168` 全部通过）。新增图集字节一致性、双对比度持久化/热更新、字标滤镜/阴影方向与扫光重播复位等回归断言。

---

## [1.2.1] - 2026-12-30

### Fixed & Compatibility（DSH 0.4.0-rc.2 兼容与收尾）
- **DSH `0.4.0-rc.2` 兼容补全**：补齐 10 对新 CSS Modules 哈希映射（含 `DropOverlay` 的 `mwbuSa_ -> BInVoG_`），并在纹理模式关闭毛玻璃时把 DSH 模态弹窗抬升到 `multiply` 壁纸之上。
- **开屏与 URL 边界修复**：`#dshui-off` 优先级高于 `?splash=1`；URL 含 `#hash` 时正确截断 query；非法 `?mode=` 不再误切 `modeGroup`；开屏中途切到 `off` 后播完不再弹出欢迎卡片；`lowMemory` 恢复时同步清理 `mutationStorm`。
- **移除控制面板死开关「音效：开/关」**：神经网 V2 开屏页无音频引擎，从控制面板移除无效的音效按钮并移除诊断文案中的「音效开」。
- **开屏渲染与重播加固（`assets/splash.html`）**：`NN.resize()` 在画布像素尺寸与 DPR 未变且已初始化时不重设 backing store，消除同尺寸触发的 1 帧闪烁；引入 `runGen` 代际令牌与 `schedule()` 统一计时器管理，消除快速连点重播时 `finish()`/`showCard()`/`scrambleLine()`/`countTo()` 的竞态串场。
- **Host 边界与性能加固（`lib/index.js`）**：`selfRejection()` 拒绝畸形 Host、跨协议 Origin 与 `Origin: null`（兼容 `X-Forwarded-Proto`）；`/status.json` 改用 `resolveImageMeta()` 避免读盘；`/bg.png` 放宽同 stat 缓存命中；`readPostBody()` 兼容预解析对象 `req.body` 并监听 `aborted`/`close` 防止断流挂起；`injectSplashBridge()` 改用 `/<head\b[^>]*>/i` 大小写无关匹配。
- **零依赖便携安装脚本**：内置 `install-dsh-ui-beautify.ps1` / `.cmd`（绕过 DSH 内置 `pnpm` 缺失问题），支持 `DSH_HOME`、`package.json.lock` 互斥锁、备份后原子写 `package.json` 及 `-DryRun` / `-Uninstall`。
- **测试基线**：Host `37/37` · Client `127/127`（共 `164/164` 全部通过）。

---

## [1.2.0] - 2026-12-27

### Added
- **模型级联菜单（Cascading Menu）**：将 DSH 模型选择菜单（模型 / 推理等级 / 智能体团队协作）从单页下钻升级为左右平铺、悬停侧展子菜单；严格按 `[data-model-menu-pane]` 与模型/推理双行特征白名单识别，避免误触权限菜单等普通列表；控制面板新增「级联菜单：开/关」按钮与 `__DSHUI__.setCascadeMenu()`（持久化 `__dshui.cascadeMenu.v1`）。
- **控制面板 Light Dismiss**：打开 `#__dshui-switcher` 后点击面板外部（非左上角胶囊区域）自动关闭并清理监听。

### Performance & Security Hardening
- **开屏 Canvas 离屏图集预渲染（`assets/splash.html`）**：按 `(theme, dpr)` 将 19 条模糊词条一次性预渲染至单张离屏图集 `wordAtlas`，节点光晕改为径向精灵 `glowSprite`，彻底移除每帧 ~95 次 `ctx.filter = blur()` 与 `ctx.shadowBlur`；缓存 `viewW`/`viewH` 消除逐帧 `getBoundingClientRect()`；改为仅在 `startFlow()` 激活时运行 `rAF` 并在页面隐藏时暂停。无头软件渲染实测耗时由 ~8.4s 降至 ~4.0s。
- **开屏 `postMessage` 鉴权与 ARIA 修正**：每次挂载生成一次性 `bridgeToken`，桥接脚本按同源 `parentOrigin` 发送（仅 `srcdoc` 不透明源回退 `'*'`），父页联合校验 `source`、`origin`（兼容 `srcdoc` `'null'`）与 `token`；开屏根节点移除 `aria-hidden="true"`，改用 `role="dialog"` + `aria-modal="true"`。
- **焦点轮廓命中目标归一**：将 `hRNjzW_item` / `i9XceG_item` / `panelRow` 改为精确类名词界匹配（不误框 `hRNjzW_itemIcon`/`itemLabel`）；引入 `FOCUS_RING_INTERACTIVE_ROLES` 交互角色白名单排除菜单容器本体 `role="menu"`/`role="group"`；过滤级联切换发出的合成 `click`（`isTrusted === false` / `internalClick`）并优化宽菜单行圆角。
- **Host `/bg.png` 缓存与零字节回落**：统一 `statNonEmptyFile` 校验使 0 字节桌面图自动回落包内 WebP；`/bg.png` 新增基于 `bigint stat` 的缓存，超过 50ms 窗口命中 `304` 零读盘、零 SHA-256。
- **Host `/diag` 升级 `POST` 与严格 `host:port` 同源校验**：`/diag` 改为仅接受 `POST` JSON + `x-dshui-action: diag`（限 `32 KB`，违规返回 `405`/`403`/`413`）；`selfRejection()` 严格比对回环 `Origin` 的 `hostname` 与 `port`。
- **测试基线**：Host `34/34` · Client `127/127`（共 `161/161` 全部通过）。

---

## [1.1.0] - 2026-12-26

### Added & Changed
- **神经网络开屏 V2（`assets/splash.html`）**：
  - 上方集成 5 层 2.5D 神经网络数据流 Canvas 引擎（随机刷新列矩阵、3 层脉冲传导节点、模糊词条与异步概率柱）；
  - 下方 `DEEPSEEK HARNESS` 主标题采用 SVG 镂空描边（`feMorphology erode`）+ 轮廓内向阴影（`#sw-hollow-shadow`），并移除全屏窗口边框与窗口内阴影；
  - 集成态通过 `SPLASH_CFG` 与 `injectSplashBridge` 强制 `stayPreview: false`，保证播完自动淡出揭幕。
- **开屏启动防闪 & 背景同色对齐（源自 v1.0.3 后续修复）**：
  - 修复关闭开屏动画后 `scanWallpaperCovers()` 与 `healWallpaperCovers()` 对共享链条的透明/还原震荡闪烁；
  - 开屏浅色/深色背景分别对齐壁纸实采底色（`#e7e8ec` / `#121a28`）。
- **高可见性点击与焦点轮廓文案修正**：修正开关 tooltip 文案为「纯黑细框 + 内外淡化阴影」。

### Cleanup & Security Audit
- **彻底移除重启键/桌面壳补丁遗留代码**：删除 `lib/index.js` 中未使用的 `child_process`、`randomBytes`、`original-fs`/`withRawAsarFs`、`resolveShellPatchAsarPath`、`detectShellPatchInAsar`、`armRestartInstaller`、`/restart-status.json`、`/restart-enable` 与本机安装路径硬编码；删除 `lib/client.js` 中约 630 行不可达重启键代码与 `restart` 诊断/接口残留，同时修正 `measureTitlebarHeight()` 引用。
- **脱敏与文档重写**：清除开屏预设及仓库文档中的本机路径与测试占位名，重写 `README.md` 与 `CHANGELOG.md`，更新 `package.json` 描述与版本号至 `1.1.0`。
- **测试基线**：Host `32/32` · Client `122/122`（共 `154/154` 全部通过）。

---

## [1.0.3] - 2026-12-25

- **高可见性点击与焦点轮廓**：新增外扩 `5px` 留白的高对比度轮廓浮层（纯黑细框 + 向外向内双层淡化阴影，先亮起后平滑淡出）；支持整张插件卡片热区扩展、返回栏收紧、忽略路由自动聚焦第一项，支持面板开关与 `__DSHUI__.setFocusRing()` 持久化（`__dshui.focusring.v1`）。
- **输入区主按钮统一隐藏**：同步隐藏输入区右下角发送与停止/终止主按钮。

---

## [1.0.2] - 2026-12-25

- **移除重启键功能**：删除 `restart/` 安装脚本与桌面壳补丁分发及标题栏/面板重启入口。
- **启动性能优化**：开屏大字入场改为 `transform/opacity` 合成层动画，红线改为 `scaleX`，移除大字 `clip-path` 与 `width` 布局补间。

---

## [1.0.1] - 2026-12-25

- **全量审查与加固**：修复 Host IPv6 `::1` 同源校验、图片白名单原型键污染、基于 SHA-256 的壁纸 ETag、透明化备份账本合并、`lowMemory` 生命周期自动退出、`0.3.0-rc.5` 对话宽度公式、交叉淡化收尾浓度、`setImage()` 序列防抖与占位符安全还原，并将 `uninstall-cleanup.ps1` 升级为结构化 fail-closed 校验。

---

## [1.0.0] - 2026-12-15

- **DSH `0.3.0-rc.2` 全量适配**：适配嵌套 `<span data-slot="conversation.input.placeholder">` 文本节点更新（修复发送后文本框消失崩溃）、`@property --dsh-chat-user-width`、`ImageLightbox` 层序、二级菜单/Toast 样式与多页签透明化。
- **出厂默认参数升级与面板重构**：默认开启「静态 · 背景」与毛玻璃推荐参数，控制面板重构为三区毛玻璃布局，统一全局悬停深浅变化，修复长会话代码块/文件卡片丢失玻璃、整行蓝条及问询气泡方角问题。

---

## [0.9.0 - 0.9.17] - 2026-10-31 ~ 2026-12-07

- 移除动态分镜模式与 `theater.html`，聚焦「关闭 / 静态（纹理 | 背景）」；
- 新增 `1080p` / `1440p` WebP 多分辨率壁纸与长会话最近 15 条视口毛玻璃保护；
- 思维链条纹改为 WAAPI 增量入场、修复双重竖线与 `+xx / -xx` diff 着色，全面适配 DSH 模态框与二级菜单。

---

## [0.8.0 - 0.8.49] - 2026-10-19 ~ 2026-10-31

- 引入深色主题独立壁纸（`DeepSeek 暗夜模式.png` / `deepseek-dark.webp`）与深浅色参数隔离；
- 接入开屏动画、欢迎卡片、方块光标与主题切换交叉淡化防闪。

---

## [0.1.0 - 0.7.3] - 2026-10

- 初始版本（曾用包名 `dsh-dsniang-beautify`，v0.7.3 起全量更名为 `dsh-ui-beautify`），建立零侵入壁纸注入、毛玻璃渲染、信任栅栏与诊断通道基础架构。
