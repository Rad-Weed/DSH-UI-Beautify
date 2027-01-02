/**
 * DSH UI Beautify —— Client 半区
 * ============================================================================
 * 给 DSH 页面加壁纸 + 毛玻璃的**零侵入**实现（项目名 DSH UI Beautify；原包名 dsh-dsniang-beautify）。
 *
 * 设计原则（v0.1 把界面搞坏的教训）：
 *   **默认零侵入。** 插件往 `document.body` 追加自己的节点（全屏图片层 + 胶囊 + 面板），
 *   页面里已有元素的 position / overflow / 尺寸 / z-index 一个都不改。
 *   唯二的例外是「分层守卫分支」与「通透化」，两者都逐字节记录原值（含 !important），
 *   关闭 / 卸载时原样写回；真实 DSH 走 native 分支，一行布局都不动。
 *
 * 三种模式（面板按钮：关闭 / 纹理 / 背景）：
 *   - `off`        关闭：一切恢复默认（出厂默认）
 *   - `multiply`   纹理：乘法混合（默认浓度 0.65）+ 毛玻璃
 *   - `backdrop`   背景：图真正垫底，文字/面板都在图上 + 主题薄纱 + 毛玻璃
 *   - `overlay` / `luminosity` 仅内部保留（兼容旧存档），面板不展示
 *   关闭用 `__DSHUI__.setMode('off')`；
 *   快捷键 Ctrl+Shift+Alt+1 关闭 / +2 纹理 / +D 面板 / +I 完整诊断 / +M 动效开关。
 *
 * 安全底线：
 *   - 所有对外操作都包在 try/catch 里，异常只记日志，绝不上抛、绝不改布局；
 *   - 只有在 DSH 页面上才会启用（检测 `#root` 存在）；URL 带 `#dshui-off`
 *     （或旧名 `#dsniang-off`）时即使被注入也直接不动作；
 *   - 提供 `__DSHUI__.uninstall()`：撤销全部改动并移除自己的所有节点。
 *
 * 存储：`localStorage['__dshui.*']`。更名时会把旧前缀 `__dsniang.*`
 * 自动复制过来一次（旧键保留，便于回滚到 0.7.x）。
 *
 * 诊断：`Ctrl + Shift + Alt + I`，或地址加 `#dshui-diag` 刷新。
 */

;(function () {
  'use strict'
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  if (window.__DSHUI__ && window.__DSHUI__.version) return

  var VERSION = '1.2.3-rc.1'
  var DEFAULT_MODE = 'backdrop'
  var PREFIX = '/dsh-ui-beautify'
  var STATUS_URL = PREFIX + '/status.json'
  var BG_URL_FALLBACK = PREFIX + '/bg.png'
  var LAYER_ID = '__dshui-layer'
  /** 换图交叉淡化用的第二图层：叠在 LAYER_ID 上方放"新图"，淡完即撤。 */
  var LAYER2_ID = '__dshui-layer2'
  var STYLE_ID = '__dshui-style'
  var DIAG_ID = '__dshui-diag'
  var SWITCHER_ID = '__dshui-switcher'
  var PILL_ID = '__dshui-pill'
  /** 方块光标（风格化）：叠在 contenteditable 选区位置上的闪烁小方格。 */
  var CARET_ID = '__dshui-caret'
  var CARET_KEY = '__dshui.caret.v1'
  /** 方块光标光晕默认模糊（0.8.21 从 8px 降到 5px，可滑块调）。 */
  var CARET_BLUR_DEFAULT = 4
  var CARET_BLUR_MAX = 16
  var STORAGE_KEY = '__dshui.mode'
  // 0.8.22：顶层分组（关闭 / 静态 / 动态）。静态沿用原有的 纹理 / 背景 两个内部模式。
  var GROUP_KEY = '__dshui.group.v1'
  var GROUPS = ['off', 'static']
  var IMAGE_KEY = '__dshui.image'
  var IMAGE_KEY_DARK = '__dshui.image.dark'
  /** 更名前的旧前缀（dsh-dsniang-beautify）；首次加载会复制到 `__dshui.`。 */
  var LEGACY_STORAGE_PREFIX = '__dsniang.'

  /** 开屏动画（0.8.0）：独立于模式的可选启动动画；默认开，可在面板关/重播。 */
  var SPLASH_KEY = '__dshui.splash.v1'
  /**
   * 开屏两个「对比度」滑块（v1.2.3-rc.1 重标定）：内部按 **档位 0~2** 存（0 = 透明不显示，
   * 1 = 当前默认外观，2 = 完全有色 / 完全不透明），面板显示为 0%~200%（默认 100%）。
   * 内部默认值 1 对应旧版的虎鲸对比度 2.2 与字体对比度 0.35 —— 默认视觉完全不变。
   */
  var SPLASH_CONTRAST_DEFAULT = 1
  var SPLASH_FONT_CONTRAST_DEFAULT = 1
  var SPLASH_CONTRAST_MIN = 0
  var SPLASH_CONTRAST_MAX = 2
  var SPLASH_LEVEL_SCHEMA = 2
  function splashContrastValue(value, fallback) {
    var n = Number(value)
    if (!isFinite(n)) return fallback
    return Math.min(SPLASH_CONTRAST_MAX, Math.max(SPLASH_CONTRAST_MIN, n))
  }
  /** 旧版存档迁移：虎鲸旧对比度（默认 2.2）→ 新档位（2.2 → 1）。 */
  function splashWhaleLevelFromLegacy(value) {
    var n = Number(value)
    if (!isFinite(n)) return SPLASH_CONTRAST_DEFAULT
    return Math.min(SPLASH_CONTRAST_MAX, Math.max(SPLASH_CONTRAST_MIN, n / 2.2))
  }
  /** 旧版存档迁移：字体旧对比度（默认 0.35）→ 新档位（0.35 → 1，2.2 → 2）。 */
  function splashFontLevelFromLegacy(value) {
    var n = Number(value)
    if (!isFinite(n)) return SPLASH_FONT_CONTRAST_DEFAULT
    if (n <= 0.35) return Math.min(1, Math.max(0, n / 0.35))
    return Math.min(SPLASH_CONTRAST_MAX, 1 + ((n - 0.35) / (2.2 - 0.35)))
  }
  /** 开屏页地址（带版本号，换版本就换 URL，避免旧缓存）。 */
  var SPLASH_URL = PREFIX + '/splash.html?v=' + VERSION
  /** 兜底超时：开屏页 30s 内没发 done 就强制揭幕（像素虎鲸动画正常约 5s）。 */
  var SPLASH_TIMEOUT_MS = 30000
  /** 揭幕淡出时长（与开屏页自己的 handoff 淡出叠加但不冲突）。 */
  var SPLASH_FADE_MS = 360
  /** 传给开屏页的配置（键名与它自己的 __DSH_STARTUP__ 接口一致）。
   *  sound 默认关：DSH 启动时没有用户手势，WebAudio 会因为自动播放策略被静音；
   *  保持关掉更可预期（想听音效可在开屏页源文件里改）。 */
  var SPLASH_CFG = {
    theme: 'auto',
    // 集成时由 mountSplash 按 DSH 实际主题覆盖，并在 fit / scramble 之间随机选择。
    titleMode: 'fit',
    stayPreview: false,
    console: false,
    speed: 1.15,
    stepHold: 900,
    allowSkip: true,
    /** 默认开音效；WebAudio 由浏览器自动播放策略控制，Electron 桌面端通常可直接播放。 */
    sound: true,
    soundVolume: 0.5,
    voice: false,
    requireInteraction: false,
    contrast: SPLASH_CONTRAST_DEFAULT,
    fontContrast: SPLASH_FONT_CONTRAST_DEFAULT,
  }

  var OPACITY_KEY = '__dshui.opacities'
  /** 薄纱强度（0~0.9）：0.3.1 起面板上有滑块、会存档。 */
  var SCRIM_KEY = '__dshui.scrim'
  // 键带 v3：v0.2.17 及更早的旧参数（当时的"毛玻璃"是贴图假效果，模糊/白层
  // 都调得很重）不再沿用 —— 新版是真正的 backdrop-filter 白层，用出厂默认值
  // （v1.0.0 出厂为 2px / 40%）；旧键隔离，避免把旧版调过的生硬参数带进来。
  var FROST_KEY = '__dshui.frost.v3'
  var FADE_MS = 420
  var RESTORE_MS = 2000
  /** 毛玻璃参数补间的步长（帧驱动，不用 rAF，极简 DOM 桩里也能推）。 */
  var FADE_STEP_MS = 16
  /**
   * 毛玻璃「开 / 关」过渡（v1.2.3-rc.1）：每个元素自己的渐入渐出时长保持原样 FADE_MS（420ms），
   * 只把「依次」的组间间隔拉长到 120ms：输入卡片/问答（0ms）→ 气泡（120ms）→
   * 代码块/文件卡片（240ms）→ 二级面板/DSH 面板（360ms），总 420 + 120×3 = 780ms。
   */
  var FROST_GROUP_MS = FADE_MS
  var FROST_GROUP_STAGGER = 120
  var FROST_TOGGLE_MS = FROST_GROUP_MS + FROST_GROUP_STAGGER * 3
  /** 面板 Ink Switch 点击后：先变浅保持旧状态，等设置更改落定（ms）再取消浅色并播放新状态动画。 */
  var INK_TOGGLE_WAIT_MS = 160
  /**
   * 动效令牌（v1.2.3-rc.1，参考 ui-moments 的 --spring / --ease / --press 体系）：
   * 曲线与按压时长只在样式表里写一次（`:root{--dshui-*}`），JS 侧内联过渡也只引用这些变量，
   * 想整体换手感时改一处即可。
   */
  var MOTION_TOKENS = {
    spring: 'cubic-bezier(.3,1.45,.5,1)',
    ease: 'cubic-bezier(.16,1,.3,1)',
    pressEase: 'cubic-bezier(.2,.8,.2,1)',
    pressMs: 45,
  }
  /** 分段控件「透镜」滑动（参考 Astryx SegmentedControl：--duration-fast-max 233ms / --ease-standard）。 */
  var SEG_LENS_MS = 233
  var SEG_LENS_EASE = 'cubic-bezier(.24,1,.4,1)'
  /**
   * 毛玻璃（仅「纹理」模式）：作用在**输入卡片** `[data-composer-card="true"]` 上。
   * 卡片是 div，伪元素可用（textarea 是替换元素、伪元素无效 —— 这是之前翻车的原因）。
   */
  var FROST_CLASS = '__dshui-frost'
  var FROST_SURFACE_CLASS = '__dshui-frost-surface'
  /**
   * 「背景」模式的 body 开关类（0.3.1）：DSH 的外壳 frame 有一层**不透明底色**
   * （实测 `.BynINW_frame{background:var(--dsw-alias-bg-base)}`，2560×1410 全屏；
   * Windows 标题栏下 `.BynINW_centerCol` 同样有底色），会把 `z-index:-1` 的图整个盖住。
   * 用类开关 + `!important` 覆盖成透明 —— 摘类即还原，不写内联、不动结构。
   */
  var BACKDROP_CLASS = '__dshui-backdrop'
  var COMPOSER_CARD_SELECTOR = '[data-composer-card="true"]'
  /**
   * DSH 自带的**问答窗口**：稳定钩子是应用自己的语义属性（`data-question-key` +
   * `aria-labelledby`）。哈希类名（`LqhxcW_*` 那类）每次构建都会变，绝不使用。
   * 它跟主表面**同一套参数**（面板上的模糊 / 白层滑块）。
   */
  var QUESTION_FROST_SELECTOR = '[data-question-key] > section[aria-labelledby]'
  /**
   * **二级面板**：鲸鱼挂件 `dsh-whale-widget` 的各级弹层（菜单 / 记账窗 / 泡泡·音效·裁剪
   * 编辑器 / 角色·音效·取色下拉）。`dshwv-*` 是作者手写的类名（不是 CSS Modules），
   * 换版本也不变。
   *
   * 这些是**小控件区**，跟主表面共用一套参数会糊得看不清 —— 所以走单独一套参数
   * （`FROST_PANEL_*`，见下）。
   *
   * ⚠️ 命中的元素还要过 `extraSurfaceSafe()`：**有 fixed 后代的一律不糊** ——
   * `backdrop-filter` 会让元素成为 fixed 后代的包含块，贴上去会让那些小浮层整体跑位
   * （鲸鱼的 `.dshwv-slotlist` 就属于这种，它的祖先 `.dshwv-audiowin` 因此被自动跳过）。
   * 这只是"改背景 + 上模糊"，不动 position / 尺寸 / 层级。
   */
  var EXTRA_FROST_SELECTOR = [
    '.dshwv-menu',
    '.dshwv-usage-card',
    '.dshwv-bubcard',
    '.dshwv-rescard',
    '.dshwv-audiowin',
    '.dshwv-snapwin',
    '.dshwv-cropwin',
    '.dshwv-gifwin',
    '.dshwv-confirmwin',
    '.dshwv-rolelist',
    '.dshwv-audiolist',
    '.dshwv-slotlist',
    '.dshwv-rgbmenu',
    '.dshwv-listbox',
    '.dshwv-tplhelp',
    '.dshwv-qedit',
  ].join(',')
  /** 「二级面板」专用类：与主表面分开，各自一套参数。 */
  var FROST_PANEL_CLASS = '__dshui-frost-panel'
  /** 纹理模式专属的「气泡视觉」开关类（只加在 body 上，不改任何布局）。 */
  var BUBBLE_FX_CLASS = '__dshui-bubblefx'
  // 纹理模式 body 类：用于只在该模式下关掉「输入卡片」的 backdrop-filter（防悬浮重合成闪烁）。
  var TEXTURE_CLASS = '__dshui-texture'
  /** 纹理模式「AI 回复区域」视觉开关类（左侧细线 + 很淡的横向渐变，零布局）。 */
  var AI_FX_CLASS = '__dshui-aireplyfx'
  /** 高可见性鼠标点击与焦点轮廓开关（默认开；匹配 Chrome/Edge 放大留白双层描边 + 先亮后淡）。 */
  var FOCUS_RING_CLASS = '__dshui-focus-ring'
  var FOCUS_RING_KEY = '__dshui.focusring.v1'
  var FOCUS_RING_BOX_ID = '__dshui-focus-ring-box'
  var FOCUS_RING_PAD = 5
  var FOCUS_RING_DURATION_MS = 1200
  var CASCADE_MENU_KEY = '__dshui.cascadeMenu.v1'
  var CASCADE_MIRROR_ID = '__dshui-cascade-mirror'
  var FOCUS_RING_CLICK_SELECTOR = [
    'button',
    'a[href]',
    'select',
    'summary',
    'label',
    'input',
    'textarea',
    '[tabindex]',
    '[role="button"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="menuitemcheckbox"]',
    '[role="menuitemradio"]',
    '[role="option"]',
    '[role="switch"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="link"]',
    '[role="treeitem"]',
    '[role="gridcell"]',
    '.wtg9ga_panelRow,.hHd-Xa_panelRow',
    '.i9XceG_item,.hRNjzW_item',
    '#' + PILL_ID,
  ].join(',')
  /** AI 思维链观察器（只读 DOM，用于逐行重播动画；0.8.5）。 */
  var aiReplayObserver = null
  var aiReplayQueue = []
  var aiReplayRaf = null
  var aiReplayCount = 0
  var aiReplayLastAt = typeof WeakMap === 'function' ? new WeakMap() : null
  var AI_REPLAY_GAP_MS = 500
  var AI_FRESH_CLASS = '__dshui-ai-fresh'
  var AI_PENDING_CLASS = '__dshui-ai-pending'
  var aiSeenTexts = typeof Set === 'function' ? new Set() : null
  var aiFreshTimers = typeof WeakMap === 'function' ? new WeakMap() : null
  var aiWaapi = typeof WeakMap === 'function' ? new WeakMap() : null
  var aiReplayArmed = false
  var aiProbeSent = 0
  var aiProbeTimer = null
  /** 思维链展开 / 收起动效（参考 ui-moments · Astryx Lab ChatReasoning：内容 410ms、箭头 175ms）。 */
  var AI_DISCLOSURE_MS = 410
  var AI_CHEVRON_MS = 175
  var AI_DISCLOSURE_EASE = 'cubic-bezier(.24,1,.4,1)'
  var thinkingDisclosureBound = false
  var thinkingDisclosureCleanup = null
  var thinkingDisclosureMap = typeof Map === 'function' ? new Map() : null
  /** 思维链 ReasoningRow（Think 行）展开 / 收起动画：root -> rec、待跑 rAF 的展开请求。 */
  var thinkRowAnims = typeof Map === 'function' ? new Map() : null
  var thinkRowPending = typeof Map === 'function' ? new Map() : null
  var thinkingBypassClick = false
  /** AI 回复节点语义选择器：DSH ui-chat 的 flow item，没有 data-chat-flow-kind 的就是助手回复。 */
  var AI_REPLY_SELECTOR = '[data-chat-flow] [data-chat-flow-key]:not([data-chat-flow-kind]):not(:has([data-step-process])):not(:has([data-variant]))'
  /** 思维链步骤行：DSH 的 step-process 容器/行属性多路兜底（不同版本结构可能不同）。 */
  var AI_STEP_SELECTORS = [
    '[data-chat-flow-kind="turn-process"] [data-variant]',
    '[data-step-process] [data-variant]',
    '[data-step-process-body] [data-variant]',
    '[data-turn-process] [data-variant]',
  ]
  var AI_STEP_SELECTOR = AI_STEP_SELECTORS.join(',')
  /** 逐条加前缀，避免逗号后面的选择器丢掉作用域（曾经因此全局生效 → 字发虚）。 */
  function aiStepCss(base) {
    return AI_STEP_SELECTORS.map(function (s) {
      return base + ' ' + s + ':not(:has([data-variant]))'
    }).join(',')
  }
  /**
   * **DSH 自己的二级界面**（0.3.1，0.9.17 扩展至 MenuSurface 与弹层注册器）：
   * - `role="dialog"` / `role="menu"`：模态框、重命名窗、设置、右键/触发菜单；
   * - `[data-menu-material]`：DSH 统一的半透菜单壳（覆盖模型切换二级页 role="group"、`/` 命令弹窗、`@` 触发菜单、后台任务浮层等）；
   * - `[data-install-registry]` / `[class*="Luqt-a_menu"],[class*="-4LnlG_menu"]`：插件源选择与定时任务提醒浮层。
   * 同样走 `collectSafeSurfaces` 的安全闸与去嵌套，统一挂 `FROST_PANEL_CLASS`。
   */
  var DSH_PANEL_SELECTOR = '[role="dialog"],[role="menu"],[data-menu-material],[data-install-registry],[class*="Luqt-a_menu"],[class*="-4LnlG_menu"]'
  var FROST_MARK_SELECTOR = '.' + FROST_SURFACE_CLASS + ',.' + FROST_PANEL_CLASS
  /**
   * 二级面板的毛玻璃参数（作者定：**模糊 20px、白层 90%**）。
   *
   * ⚠️ 这里有个**必须记住的事实**：鲸鱼面板本来就不透明 —— `.dshwv-menu` 是
   * `rgba(255,255,255,.92)`，各种 `*-card / *-win` 直接是 `#fff`（100%），
   * 角色/音效/取色下拉是 `.98`。所以「白层 85% / 90%」跟原版**几乎一模一样**，
   * 看上去当然"没有任何变化"（v0.2.34 用户就是这么反馈的）。
   *
   * 于是 v0.2.35 起：白层做成**竖向渐变**（顶部更实 → 底部更透），中值就是作者要的 90%
   *   · 顶部 `FROST_PANEL_TOP` = 0.97（几乎实心，按钮/文字最清楚）
   *   · 底部 `FROST_PANEL_BOTTOM` = 0.83（透出一点背后的内容 + 20px 模糊 = 玻璃感）
   * 渐变两端都用 `--dsniang-frost-panel-top/-bottom` 兜底，可现场覆盖；
   * `FROST_PANEL_ALPHA` 只作为"名义白层"（两端中值）出现在诊断里。
   */
  var FROST_PANEL_BLUR = 20
  /** 名义白层（径向渐变两端中值，只出现在诊断里）。 */
  var FROST_PANEL_ALPHA = 0.665
  /** 径向渐变两端：边缘更亮（FROST_PANEL_TOP，滑块「面板边缘白层」）、内部更透（FROST_PANEL_BOTTOM，「面板内部白层」）。 */
  var FROST_PANEL_TOP = 0.5
  var FROST_PANEL_BOTTOM = 0.83
  /**
   * 主表面（输入卡片）的径向渐变：内部 alpha = 边缘 alpha × 这个比例（内部更透明）。
   * 用户 2026-10-20 的视觉方向：「边框内，由内向外逐渐变亮，内部稍微比边边透明」。
   */
  var FROST_ALPHA_CENTER_RATIO = 0.55
  /**
   * 边缘外淡淡的阴影 + 边缘内 1px 高光：让玻璃「浮起来」又不脏。
   * 两条都只写 box-shadow，不动布局。
   */
  var FROST_SURFACE_SHADOW =
    'inset 0 0 0 1px rgba(255,255,255,.45),0 10px 30px rgba(17,18,20,.10)'
  var FROST_PANEL_SHADOW =
    'inset 0 0 0 1px rgba(255,255,255,.35),0 14px 36px rgba(17,18,20,.14)'
  /**
   * DSH 自己的二级面板（`role="dialog"` / `role="menu"`）的**独立模糊度**（0.4.0，
   * 用户 2026-10-16：「dsh本体的二级菜单已经正常了，但是我希望它的模糊度调整滑块独立出来」）。
   * 白层渐变仍与鲸鱼面板共用一套，只有模糊这一项独立。
   */
  var FROST_DSH_BLUR_DEFAULT = 15
  var FROST_DSH_BLUR_MAX = 30
  /**
   * 面板白层滑块的取值范围。
   * v0.6.2：下限 0.30 → **0.10**（用户 2026-10-16：「薄纱最低数值再调低一点」）。
   * 原来卡在 0.3 是因为"再低按钮就看不见了"，但那是**出厂默认**该守的事 —— 取值范围不该
   * 替用户做决定：戴眼镜/大屏的人就想要更透的面板。默认值仍是 97% / 83%，一点没动。
   */
  var PANEL_ALPHA_MIN = 0.1
  /**
   * 「白层」滑块（输入卡片玻璃）的取值范围。
   * v0.6.2：下限 0.15 → **0.02**（同上，用户要更低的下限）。默认仍是 25%。
   */
  var FROST_ALPHA_MIN = 0.02
  var FROST_ALPHA_MAX = 0.85
  /**
   * 「薄纱」滑块的步长（v0.6.2：0.05 → **0.01**）。
   * 下限本来就是 0（= 完全不加纱），但 5% 一档时"最细只能到 5%"；改成 1% 一档后
   * 1%~4% 也够得着 —— 用户要的"最低数值再调低一点"在这个滑块上就是这个意思。
   */
  var SCRIM_STEP = 0.01
  var SCRIM_MAX = 0.9
  var SCRIM_DEFAULT = 0.6
  /** 动效偏好键（v1.0.0 默认开；可持久化关闭）。 */
  var MOTION_KEY = '__dshui.motion.v1'
  /** 动效闸门的 body 类：CSS 动画只在 __dshui-motion-on 下跑；失焦/减弱动态时加 paused。 */
  var MOTION_ON_CLASS = '__dshui-motion-on'
  var MOTION_PAUSED_CLASS = '__dshui-motion-paused'
  /** 轻量模式类（性能分级）：真正的低配设备（≤4 线程 / ≤4GB）或手动开启时，装饰动效降级为纯 opacity 错峰淡入淡出（间隔 90ms）。 */
  var MOTION_LITE_CLASS = '__dshui-motion-lite'
  /** 帧探针的采样窗口（帧间隔样本数上限）与汇总节流。 */
  var MOTION_WINDOW = 120
  var MOTION_SUMMARY_MS = 500
  /**
   * **变更风暴熔断（0.7.1，用户实测「切模式之后整个界面点不动」）**。
   *
   * 观察器回调**每个 DOM 批次**都会来一次；流式输出时批次能到每秒几十个。原来这里每批
   * 都跑一遍「扩展表面补标」——那是**全文档查询 + 逐个元素读计算样式 + 写类/写内联变量**，
   * 于是：渲染进程 47% + GPU 进程 59%（每批写样式 → 所有玻璃表面重新模糊），界面直接卡死。
   *
   * 现在两道闸：
   *   ① **纯文本批次直接跳过**（流式输出绝大多数批次只是加/换文本节点，不可能带来新表面）；
   *   ② 每秒批次数超过 `MUTATION_STORM_RATE` 就进**低功耗**：只保留"抢在渲染前的链抢修"
   *      （那是 0.6.5 不白闪的关键，很便宜），把补标交给去抖那一遍、并把去抖放宽到 1s。
   * 速率降回 `MUTATION_CALM_RATE` 以下并持续 `MUTATION_STORM_CALM_MS` 才退出低功耗。
   */
  var MUTATION_STORM_RATE = 25
  var MUTATION_CALM_RATE = 8
  var MUTATION_STORM_CALM_MS = 2000
  var MUTATION_SCAN_MS = 250
  /**
   * **用户气泡的玻璃做法（v0.2.39 用户定的"方案 B"，v0.2.40 起给足三个旋钮）**：
   * **不换色，只调透明度** —— `color-mix(in srgb, <气泡颜色> <mix>%, transparent)`。
   *
   * 事实（从 DSH 自己的 CSS 里核实）：聊天气泡 `.cJsG2q_bubble`
   * 的**全部外观只有一条** `background: var(--dsw-specific-bubble)` + 圆角 + 内边距，
   * 而这个颜色是**不透明**的。v0.2.37/0.2.38 试过"换成半透明白玻璃"→ 白层 30% 时
   * 气泡"只剩文字、形状没了"（用户原话"没有气泡了"），所以改成在**气泡自己的颜色**上做透明。
   *
   * v0.2.40 用户反馈"效果不错"，再要三样东西（面板上都有）：
   *   1. **「气泡透明度」滑块 0%~100%**：0 = 不透明（= DSH 原样），100 = 全透明。
   *      存储/显示的都是"透明度"，落到 CSS 的 `--dsniang-frost-bubble-mix` 时换算成
   *      颜色保留百分比（100 - 透明度）；默认 45%。
   *   2. **「气泡颜色」取色器**（原生 `<input type="color">`）：用户自选颜色，覆盖"气泡原色"；
   *      写进 `<body>` 的 `--dsniang-bubble-color`；「原色」按钮清掉它，恢复自动跟随。
   *      自动跟随 = JS 读 `getComputedStyle(el).backgroundColor` 写进**元素内联**变量
   *      （深浅主题都对）；CSS 侧兜底 `var(--dsw-specific-bubble, #e8f0fe)`。
   *   3. **「气泡模糊」滑块 0~30px**（默认 12px）：只改气泡自己的 `backdrop-filter`。
   */
  var BUBBLE_TRANSPARENCY_DEFAULT = 65
  var BUBBLE_BLUR_DEFAULT = 12
  var BUBBLE_BLUR_MAX = 30
  var BUBBLE_COLOR_DEFAULT = '#4d8efe'
  var BUBBLE_KEEP_RECENT = 15
  var BUBBLE_RELEASE_MS = 180000
  var LOWMEM_BUBBLES = 300
  var LOWMEM_ROWS = 800
  var LOWMEM_NODES = 12000
  var BUBBLE_COLOR_VAR = '--dsniang-bubble-color'
  var BUBBLE_MIX_VAR = '--dsniang-frost-bubble-mix'
  var BUBBLE_BLUR_VAR = '--dsniang-frost-bubble-blur'
  /** 代码块 / 文件卡片单独一组错峰变量：默认值与气泡一致，但进入/退出时机晚气泡一个间隔。 */
  var CHAT_MIX_VAR = '--dsniang-frost-chat-mix'
  var CHAT_BLUR_VAR = '--dsniang-frost-chat-blur'
  /**
   * ⚰️ **「气泡浮层」已在 0.7.1 删除**（用户：「直接关掉并删去这个选项」）。
   *
   * 它曾经是 v0.5.0 的 P0★3 方案：为每个气泡生成一个 body 级玻璃壳（`position:fixed`
   * + `pointer-events:none`），把壳抬到纹理壁纸之上，好让气泡在**纹理模式**下也有玻璃。
   * 结构上它必然失败：纹理模式的壁纸（z 2147483000）压在 UI 之上，壳要糊到壁纸就必须
   * 抬到壁纸之上，于是**也压在气泡文字之上**；而 `backdrop-filter` 糊的是"它后面画过的
   * 一切"——包括那些文字。用户实测：「气泡是有了，但把文字遮罩住了」。
   *
   * ⇒ 纹理模式下"糊壁纸"与"文字清晰"不可兼得。要气泡真玻璃请用**背景模式**：那里壁纸
   * 垫在 `z-index:-1`，气泡的 backdrop 天然包含壁纸，不需要任何壳。所以这个开关与整套
   * 壳机制（FLOAT_SHELL_CLASS / syncFloatShells / ensureFloatLoop / bubbleFloat 存档键）
   * 在 0.7.1 一并删除，旧存档里的 `bubbleFloat` 会被忽略。
   */
  /**
   * **聊天内的代码块与文件卡片**（0.6.0，用户：「给背景模式中你发出信息的高亮部分和
   * 这些文件也添加这个效果」）：背景模式下壁纸垫底，助手消息里的代码块（高亮部分）与
   * 附件文件卡片直接坐在图上、没有玻璃。用 DSH 自己的稳定标记做钩子（从用户保存的
   * ds.html 实测）：代码块根 = `[data-code-wrap]`（没工具条时退化成全局类
   * `.md-code-block`）、文件卡片根 = `[data-presented-file]`。玻璃配方与气泡同款
   * （保留各自原色 + 气泡透明度/模糊参数）。
   *
   * **0.6.1 补课**：代码块是"套娃"结构 —— 外层卡片之下，`pre` 又刷了一遍代码块底色、
   * 顶部 banner 刷了标题条底色、banner 的 sticky 外壳刷了页面底色。只把玻璃贴在外层
   * 卡片上 = 被内层整块盖住（这就是「看不到代码块有毛玻璃」的原因）。现在内层清底，
   * 只给顶部条留一条"同色半透明 + 轻模糊"（滚动时被它压住的代码仍会被糊掉，不脏）。
   */
  var EXTRA_CHAT_SELECTOR = '[data-code-wrap],.md-code-block,[data-presented-file]'
  var FROST_CHAT_CLASS = '__dshui-frost-chat'
  var CHAT_COLOR_VAR = '--dsniang-chat-color'
  /**
   * 打开二级面板时，鲸鱼挂件会铺一层**全屏变暗遮罩**（`position:fixed; inset:0`，
   * 原版是实心 `rgba(15,23,42,0.55)`）。作者嫌它"降亮度变黑"太重、太平 →
   * 换成**更轻的径向渐变**（中心浅、四周略深，像聚光灯打在面板上）。
   * 只覆盖 background，不动位置/层级；数值同样是样式表兜底，可用
   * `--dsniang-panel-mask-center` / `--dsniang-panel-mask-edge` 现场覆盖。
   */
  var PANEL_MASK_SELECTOR = [
    '.dshwv-usage-mask',
    '.dshwv-resmask',
    '.dshwv-cropmask',
    '.dshwv-gifmask',
    '.dshwv-confirmmask',
    '.dshwv-snapmask',
    '.dshwv-audiomask',
    '.dshwv-bubmask',
    // DSH rc.5 全屏遮罩（DropOverlay）与旧版 .XPF3fq_mask 兼容；
    // 设置(AnXs9G_overlay)、通用Modal(_root_1ytzq_)与图片预览(_backdrop_19zw2_/_mask_19zw2_)
    // 均各自按层级结构处理，不把内部 *_mask 单独抬到 whaleMask（避免 mask 反盖到 dialog / 预览图片之上导致变灰发浅）。
    '[class*="mwbuSa_mask"]',
    '.XPF3fq_mask',
  ].join(',')
  var PANEL_MASK_CENTER = 0.16
  var PANEL_MASK_EDGE = 0.34
  /**
   * 二级窗口与"变暗"遮罩要抬到**纹理壁纸之上**（用户 2026-10-13 的层级要求：
   * 「背景图 → 文字UI → 变暗 → 二级窗口」）—— 具体数值见上面的 **LAYER_Z 层序表**
   * （唯一真源；「背景」模式下壁纸垫底，这两个抬升变成冗余但无害，先留着）。
   */
  var FROST_BLUR_DEFAULT = 4
  /** 主表面白层默认：0.40（内部再 × FROST_ALPHA_CENTER_RATIO）。 */
  var FROST_ALPHA_DEFAULT = 0.4
  /** 一次性迁移标记（通透化上线前存下的"等于没开"的参数只提一次）。 */
  var FROST_GLASS_KEY = '__dshui.glass.v1'
  /** 通透化只动这两个背景长属性（别的内联样式一律不碰）。 */
  var FROST_SCRIM_PROPS = ['background-color', 'background-image']
  var FROST_BG_LIGHT = [255, 255, 255]
  var FROST_BG_DARK = [22, 24, 29]
  /**
   * 每种模式各自的默认"图片浓度"（滑块起步值）。
   *
   * `multiply` 的 0.65 是当前固化的实机默认：黑白剪影图的纯黑区域会把
   * 深色文字乘成 `文字亮度 × (1 - 浓度)` —— 0.4 以下基本无风险，0.5 附近中央剪影区
   * 会有约四成文字明显变暗、但白底正文仍然清晰，属于"看个人口味"的区间。
   * 觉得字发灰就把浓度滑块往左拖（或切「关闭」）。
   */
  var MODE_OPACITY_DEFAULTS = { overlay: 0.35, multiply: 0.65, luminosity: 0.55, backdrop: 1 }
  /** 深色主题单独一套浓度（浅色继续用上面那套；滑块改的是"当前主题"的那一套）。 */
  var MODE_OPACITY_DARK_DEFAULTS = { overlay: 0.3, multiply: 0.85, luminosity: 0.55, backdrop: 0.7 }
  var OPACITY_DARK_KEY = '__dshui.opacities.dark'
  var DEFAULT_OPACITY = MODE_OPACITY_DEFAULTS.overlay
  var HASH_OFF = '#dshui-off'
  var HASH_DIAG = '#dshui-diag'
  /** 更名前的同义 hash（兼容旧书签）。 */
  var LEGACY_HASH_OFF = '#dsniang-off'
  var LEGACY_HASH_DIAG = '#dsniang-diag'

  /**
   * 合法的呈现模式。对外只有「关闭 / 纹理 / 背景」三个按钮：
   *   - off        → 「关闭」：一切恢复默认
   *   - multiply   → 「纹理」：乘法混合，白底处文字不受影响
   *   - backdrop   → 「背景」（0.3.0 起）：图真正垫底（z-index:-1），文字/面板全在图之上
   *   - luminosity → 内部保留（旧存档兼容；旧「待更新」占位按钮已被「背景」替换）
   * `overlay` 保留在内部模式表里，方便以后回滚，但面板不再展示。
   */
  var MODES = ['overlay', 'multiply', 'luminosity', 'backdrop', 'off']

  /**
   * **层序表（唯一真源，2026-10-14 收拢）**：所有 z-index 都从这里取，
   * 样式字符串里不许再出现裸的层序数字（之前是散落的魔法数字 + v0.2.37 的抬层级补丁）。
   *
   *   wallpaperOverlay = 2147483000 → 「纹理」模式：壁纸压顶 + multiply（白底处不受影响）
   *   wallpaperBase    = -1        → 「背景」模式：壁纸垫底。负 z 的定位子元素画在
   *                                  canvas 底色（body 背景被提升）之上、正文流内内容之下，
   *                                  于是 DSH 面板(100~1100)/鲸鱼浮层(9999~40000) 自动全在图上
   *   whaleMask        = 2147483005 → 鲸鱼全屏变暗遮罩（压在纹理壁纸之上；背景模式下只是冗余，无害）
   *   whalePanel       = 2147483010 → 鲸鱼二级面板（压在遮罩之上）
   *   ownGui           = 2147483647 → 自家胶囊/切换面板/诊断（永远最上）
   */
  var LAYER_Z = {
    wallpaperOverlay: 2147483000,
    wallpaperBase: -1,
    whaleMask: 2147483005,
    whalePanel: 2147483010,
    ownGui: 2147483647,
  }

  var state = {
    installed: false,
    mode: 'overlay',
    /** 顶层分组：off / static。 */
    modeGroup: 'off',
    /** 静态分组里最后一次使用的内部模式（纹理/背景），供分组切换记忆。 */
    lastStaticMode: null,
    /** 关闭前最后一个有效模式（淡出期间图层浓度沿用它的值）。 */
    lastActiveMode: null,
    /** 本窗口的随机标识（diag 上报用）。 */
    windowTag: '',
    status: 'init',
    /** @type {HTMLElement|null} 图片层 */
    layer: null,
    source: null,
    bgUrl: BG_URL_FALLBACK,
    /** 当前背景图文件名（桌面上的原图名）。 */
    imageName: null,
    /** 深色主题可切换的壁纸（宿主 /status.json 的 darkImages；为空 = 不启用）。 */
    darkImages: [],
    /** 上次识别到的主题（dark/light/null），主题变化时才重新同步壁纸。 */
    themeKey: null,
    /** 桌面上可选的全部背景图（宿主扫描白名单得到）。 */
    images: [],
    /** 每种模式各自记忆的浓度（overlay / multiply / luminosity）。 */
    opacities: null,
    /** 深色主题的浓度（独立存 `__dshui.opacities.dark`）。 */
    opacitiesDark: null,
    /** 毛玻璃：开关 + 模糊半径 + 白层浓度 + 是否做"分层"（纹理模式）。 */
    frost: {
      enabled: true,
      layered: true,
      blur: FROST_BLUR_DEFAULT,
      alpha: FROST_ALPHA_DEFAULT,
      /** 二级面板白层：竖向渐变的两端（0~1），面板上两个滑块可实时调、可持久化。 */
      panelTop: FROST_PANEL_TOP,
      panelBottom: FROST_PANEL_BOTTOM,
      /** 纹理模式气泡视觉（0.8.5）：顶部高光 + 柔和投影（用户气泡 + 输入框）。 */
      bubbleFx: true,
      /** 纹理模式 AI 回复区域视觉（0.8.5）：左侧细线 + 淡渐变。 */
      aiReplyFx: true,
      /** 用户气泡的**透明度**（0 = 不透明/DSH 原样，100 = 全透明），面板有滑块。 */
      bubbleTransparency: BUBBLE_TRANSPARENCY_DEFAULT,
      /** 用户气泡自己的模糊（px，0~30）：比主表面那档独立，默认 12。 */
      bubbleBlur: BUBBLE_BLUR_DEFAULT,
      /** 用户自选的气泡颜色（'#rrggbb' 或 '' = 跟随气泡原色）。 */
      bubbleColor: BUBBLE_COLOR_DEFAULT,
      /** DSH 自己的二级面板独立模糊度（px，0~30；0.4.0 起与鲸鱼面板分开）。 */
      dshBlur: FROST_DSH_BLUR_DEFAULT,
    },
    /** 聊天内代码块/文件卡片的内联颜色备份（`--dsniang-chat-color`，卸载时逐字还原）。 */
    chatColorBackup: [],
    /** 聊天内代码块/文件卡片数量（诊断用；0.6.0 起，背景模式专属）。 */
    frostChatCount: 0,
    /** 上面那批里**代码块**的数量（0.6.1 起分开数：玻璃"看不看得见"要能自查）。 */
    frostChatBlocks: 0,
    /** 上面那批里**文件卡片**的数量（0.6.1 起分开数）。 */
    frostChatFiles: 0,
    /** 分层改动前的原始样式（用于还原）。 */
    layerBackup: null,
    /** 气泡内联变量 `--dsniang-bubble-color` 的原值（方案 B 用，卸载时逐字还原）。 */
    bubbleColorBackup: [],
    /** 最近一次扫到的用户气泡（`markFrostSurfaces` 里写原色用）。 */
    frostBubbles: null,
    /** 方块光标光晕模糊（px）；0.8.21 起可在面板调并持久化。 */
    caretBlur: CARET_BLUR_DEFAULT,
    /** 发送键槽位与列宽观察句柄。 */
    sendSlotTimer: null,
    sendSlotObserver: null,
    sendSlotResizeObserver: null,
    observedWidthBody: null,
    widthHydrated: false,
    lastWidthTarget: null,
    lastWidthCol: 0,
    lastSessionEl: null,
    wallpaperRes: 'auto',
    lowMemory: false,
    lowMemoryCheckAt: 0,
    lowMemoryBelowSince: 0,
    lowMemoryTimer: null,
    navSettleUntil: 0,
    lastStormGuardAt: 0,
    flicker: {
      instantRepairs: 0,
      passRepairs: 0,
      coverScans: 0,
      chainChanges: 0,
      stormSkips: 0,
      lastChainChangeAt: 0,
      lastRepairAt: 0,
    },
    /** 毛玻璃「通透化」改动前的原始背景（卡片与消息区之间那几层，用于逐字还原）。 */
    frostBackup: null,
    /** 通透化清掉的遮罩层摘要（诊断用，空数组 = 没有遮挡或没认出消息区）。 */
    frostCleared: [],
    /**
     * 认出来过的那条「卡片 → 消息区」祖先链（哪怕当时没有可清的遮挡）。
     * 留着是为了**廉价重试**：真实 DSH 的座位背景只在 `[data-phase=active]` 才有，
     * 首帧跑早了一步就会扑空 —— 有了这条链，重试只查那几层的背景，不用全文档重扫。
     *
     * 0.6.3 起它同时是**自愈的判据**：每次重认一遍链，用 `sameChain()` 和它比形状，
     * 形状变了（切对话时 React 换掉中间某几层）就还原旧账 + 按新链重清。
     */
    frostChain: null,
    /**
     * true = 通透化已经处理过（**可能清了 0 层**）。
     * 别用 `!!frostBackup` 兼任这个语义：空 backup 会被当成"还活着"，从此永远提前 return
     * → 座位后来上了底色也再不会被清（0.2.31 的真 bug）。
     */
    frostClearedReady: false,
    /** 分层是否已经认过并处理过（含"应用自带、我们一行没动"的情况）。 */
    layeringApplied: false,
    /** 分层探测结果（诊断用）：应用自带定位？已有多少底部留白？我们补了多少？ */
    layeringInfo: null,
    /** 当前毛玻璃表面数量（诊断用）：只数"主表面"= 输入卡片 + 用户气泡。 */
    frostTargetCount: 0,
    /** 最近一次气泡扫描统计（诊断用）：能一眼看出"长气泡被静默丢掉"这类 bug。 */
    bubbleScan: null,
    /** 扩展表面数量（诊断用）：问答窗口 / 鲸鱼挂件的各级面板。 */
    frostExtraCount: 0,
    /** 二级面板数量（诊断用）：走单独一套参数（20px / 85%）的那些弹层。 */
    frostPanelCount: 0,
    /** DSH 自己的二级面板数量（`role="dialog"` / `role="menu"`，0.3.1 起）。 */
    frostDshCount: 0,
    /** 「背景」模式清掉的整页底色（备份账本，用于逐字还原）。 */
    backdropBackup: null,
    /** 「背景」模式清掉的层摘要（诊断用）。 */
    backdropCleared: [],
    /** 「背景」模式页链各层的实况（诊断用：哪层还画着不透明底色，一眼定位）。 */
    backdropChainDesc: [],
    /**
     * 「背景」模式上一次清过的**页链元素本身**（不只是描述）。
     * 0.6.3 起用它做自愈：切对话时 React 会把中间那几层换掉，元素指针一失效就得重来。
     */
    backdropChain: null,
    /** 自愈次数（诊断用）：通透化因"链变了/节点被换掉"重新清过的次数。 */
    frostRepairs: 0,
    /** 自愈次数（诊断用）：整页透明化重新清过的次数。 */
    backdropRepairs: 0,
    /** 最近一次认出来的消息区滚动容器（`currentTranscript()` 的缓存，自愈每遍要用）。 */
    frostTranscript: null,
    /** 我们确实往图层上画过图（壁纸体检用它区分"还没画"和"画过又被抹了"）。 */
    layerPainted: false,
    /**
     * **链外**的"盖子"账本（0.6.4）：`elementsFromPoint` 命中测试找出来的、几乎铺满视口
     * 且不透明的元素（不在祖先链上，0.3.2 那套清不到）。逐字记账，扫不到就还原。
     */
    coverBackup: [],
    coverCleared: [],
    coverCount: 0,
    /** 上一次"盖子扫描"的时间（节流：命中测试不必每 250ms 做一次）。 */
    coverScanAt: 0,
    /** 壁纸自愈次数（补层/重画/摘掉卡死的淡出/清盖子，都算一次）。 */
    wallpaperRepairs: 0,
    /** 最近一次壁纸自愈修了哪几项（诊断用）。 */
    wallpaperHealed: [],
    /** 上一次"缺图"重新拉状态的时间（3s 节流，避免打爆自己的路由）。 */
    bgRetryAt: 0,
    /** 这一批 DOM 变化的时间戳（用来量"从变化到修好"隔了多久）。 */
    lastMutationAt: 0,
    /** 悬浮探针：鼠标在输入区期间记录插件抢修/补标，离开时上报（排查悬浮闪烁用）。 */
    hoverProbe: { active: false, since: 0, events: [], lastReportAt: 0, entry: '' },
    /** 最近一次抢修延迟（ms）：≈0 说明是同步抢在渲染前修的，看不到白闪。 */
    wallpaperLastLagMs: null,
    /**
     * 动效公共底座 + 帧时间探针（P0，0.7.0）：
     *   · `enabled` = 总开关（v1.0.0 默认开；可持久化关闭，装饰性动效都从 `motionAllowed()` 走）；
     *   · `paused` = 窗口失焦 / `visibilitychange` 隐藏时自动暂停；
     *   · `reduced` = 系统「减弱动态效果」（`prefers-reduced-motion`）；
     *   · 其余是探针读数 —— **只在有动画在跑时采样**，不空转。
     */
    motion: {
      enabled: true,
      paused: false,
      reduced: false,
      /** 轻量模式：低配设备 / 掉帧后自动降级，装饰动效降级为纯 opacity 错峰淡入淡出（间隔 90ms）。 */
      lite: false,
      liteReason: '',
      /** 手动覆盖（null = 自动检测）。 */
      liteManual: null,
      animating: false,
      fps: 0,
      frameMsP95: 0,
      dropped: 0,
      longFrames: 0,
    },
    /** 面板内 Ink Switch 刚被点击时记下「旧状态」，重建面板后给新节点挂 data-ink-from 播一次过渡。 */
    pendingInk: null,
    /** 分段透镜（关闭|静态 / 纹理|背景）重建前记录的旧选中位置，供 FLIP 滑动动画用。 */
    segLensPrev: null,
    /** 壁纸缩略图刚被点选的文件名：重建后让新选中项播一次「落位压缩」。 */
    imagePickFresh: null,
    /** 帧间隔样本滚动窗口（探针用，最多 `MOTION_WINDOW` 个）。 */
    motionFrames: [],
    /** 探针的 rAF 句柄（null = 没在采样）。 */
    motionFrame: null,
    /** 进行中的动画计数（`motionBegin` / `motionEnd` 维护；>0 才采样）。 */
    motionActiveCount: 0,
    /** 上一次探针汇总的时刻（节流用）。 */
    motionSummaryAt: 0,
    /** 动效偏好监听是否已装（matchMedia / blur / visibilitychange）。 */
    motionPrefsWatched: false,
    /** 本次从旧存储前缀复制了多少个键（诊断用）。 */
    storageMigrated: 0,
    /** 开屏动画（0.8.0）：开关、状态机、计时器与节点引用。 */
    splash: { enabled: true, sound: true, contrast: SPLASH_CONTRAST_DEFAULT, fontContrast: SPLASH_FONT_CONTRAST_DEFAULT, status: 'idle', startedAt: 0, endedAt: 0, reason: '', error: '', renderer: '', welcomeShown: false },
    userName: '',
    titlebarHeight: 40,
    splashWelcomeNode: null,
    /** 欢迎卡片「用户一操作就消失」的监听清理句柄。 */
    splashWelcomeCleanup: null,
    splashWelcomeTimer: null,
    splashNode: null,
    splashTimer: null,
    splashPlayed: false,
    splashListeners: [],
    /** 变更风暴熔断（0.7.1）：最近 1 秒的批次时间戳、速率、是否低功耗、跳过次数。 */
    mutationStamps: [],
    mutationRate: 0,
    mutationStorm: false,
    mutationStormCalmSince: 0,
    mutationSkipped: 0,
    mutationStormSince: 0,
    /** 上一次「没找到消息区」的时间戳：找不到时降频重试，别每 250ms 全文档扫一遍。 */
    transcriptMissAt: 0,
    /** 0~1：在图上叠一层基色"薄纱"，压一压图的对比度（0 = 不叠）。 */
    scrim: SCRIM_DEFAULT,
    override: false,
    restoreTimer: null,
    /** 正在「关闭」的淡出流程里（淡出未结束、尚未卸载）。 */
    fadingOut: false,
    /** multiply→off 淡出后延迟卸载的计时器（淡出期间又切回纹理就取消它）。 */
    modeFadeTimer: null,
    /** 毛玻璃参数的补间（模糊 + 白层平滑过渡，帧驱动）。 */
    frostAnim: null,
    /** 图层透明度的补间（淡入 / 交叉淡化，帧驱动，不依赖 CSS transition）。 */
    layerAnims: [],
    /** 换图流程时间线（诊断用，最多 10 条）。 */
    switchLog: [],
    /** 换图期间逐帧记录（诊断用）：能区分"我们的样式有问题"还是"合成器空帧"。 */
    switchTrace: null,
    /** 毛玻璃当前"可见"参数（补间每帧更新 / 直写时同步），下次补间从这起步。 */
    frostNow: null,
    /** 输入卡片**原生**底色的透明度（激活毛玻璃前抓取）：淡入从它起步、淡出回到它，
     *  这样接管/归还卡片底色都是无缝的，不会闪一下白光。 */
    frostNativeAlpha: null,
    diagEl: null,
    switcherEl: null,
    /** 左上角入口当前贴的位置（聊天页左上角，随窗口变化重算）。 */
    pillLeft: null,
    pillTop: null,
    focusRing: true,
    cascadeMenu: true,
    lastError: null,
    disposed: false,
  }

  /** 当前模式的图片浓度。 */
  function opacityFor(mode) {
    var dark = isDarkTheme()
    var map = dark ? state.opacitiesDark || MODE_OPACITY_DARK_DEFAULTS : state.opacities || MODE_OPACITY_DEFAULTS
    var fallback = dark ? MODE_OPACITY_DARK_DEFAULTS : MODE_OPACITY_DEFAULTS
    var value = map[mode]
    return typeof value === 'number' ? value : fallback[mode] || DEFAULT_OPACITY
  }

  /** 设置某个模式的浓度并持久化。 */
  function setModeOpacity(mode, value) {
    var next = Math.min(1, Math.max(0, Number(value)))
    var dark = isDarkTheme()
    if (dark) {
      if (!state.opacitiesDark) state.opacitiesDark = {}
      state.opacitiesDark[mode] = next
      safe(function () {
        window.localStorage.setItem(OPACITY_DARK_KEY, JSON.stringify(state.opacitiesDark))
      })
    } else {
      if (!state.opacities) state.opacities = {}
      state.opacities[mode] = next
      safe(function () {
        window.localStorage.setItem(OPACITY_KEY, JSON.stringify(state.opacities))
      })
    }
    return next
  }

  /** 薄纱持久化（0.3.1：面板滑块写档；URL 覆盖与 setScrim API 仍只当次生效）。 */
  function loadScrim() {
    var raw = safe(function () {
      return window.localStorage.getItem(SCRIM_KEY)
    }, null)
    if (raw === null || raw === '') return null
    var value = Number(raw)
    return isFinite(value) && value >= 0 && value <= SCRIM_MAX ? value : null
  }

  function saveScrim() {
    safe(function () {
      window.localStorage.setItem(SCRIM_KEY, String(state.scrim))
    })
  }

  /** 从 localStorage 读回各模式浓度（坏数据一律忽略）。 */
  function loadOpacityMap(storageKey) {
    var raw = safe(function () {
      return window.localStorage.getItem(storageKey)
    }, null)
    if (!raw) return null
    var parsed = null
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      return null
    }
    if (!parsed || typeof parsed !== 'object') return null
    var out = {}
    var keys = ['overlay', 'multiply', 'luminosity', 'backdrop']
    for (var i = 0; i < keys.length; i++) {
      var value = parsed[keys[i]]
      if (typeof value === 'number' && value >= 0 && value <= 1) out[keys[i]] = value
    }
    return out
  }

  function loadOpacitiesDark() {
    return loadOpacityMap(OPACITY_DARK_KEY)
  }

  function loadOpacities() {
    return loadOpacityMap(OPACITY_KEY)
  }

  function log() {
    try {
      var args = Array.prototype.slice.call(arguments)
      args.unshift('[DSH UI Beautify]')
      console.log.apply(console, args)
    } catch (err) {}
  }

  // ── 小工具 ────────────────────────────────────────────────────────────────
  /** 所有对外操作都经这里：出错只记一笔，绝不抛出、绝不中断。 */
  function safe(fn, fallback) {
    try {
      return fn()
    } catch (err) {
      state.lastError = String((err && err.message) || err)
      return fallback
    }
  }

  /**
   * 存储迁移：把旧前缀 `__dsniang.*` 的键**原样复制**到新前缀 `__dshui.*`。
   * - 新键已存在则不覆盖（以新键为准）；
   * - 旧键**保留**（便于回滚到 0.7.x，用户可在控制台自行清理）；
   * - 只在浏览器 localStorage 上做数组级操作，异常一律吞掉。
   */
  function migrateLegacyStorage() {
    var migrated = 0
    safe(function () {
      var storage = window.localStorage
      if (!storage) return
      var keys = []
      var total = Number(storage.length) || 0
      for (var i = 0; i < total; i++) {
        var key = safe(function () {
          return storage.key(i)
        }, null)
        if (key && key.indexOf(LEGACY_STORAGE_PREFIX) === 0) keys.push(key)
      }
      for (var j = 0; j < keys.length; j++) {
        var oldKey = keys[j]
        var newKey = '__dshui.' + oldKey.slice(LEGACY_STORAGE_PREFIX.length)
        var existing = safe(function () {
          return storage.getItem(newKey)
        }, null)
        if (existing !== null && existing !== undefined) continue
        var value = safe(function () {
          return storage.getItem(oldKey)
        }, null)
        if (value === null || value === undefined) continue
        var wrote = safe(function () {
          storage.setItem(newKey, value)
          return true
        }, false)
        if (wrote) migrated++
      }
    })
    state.storageMigrated = migrated
    if (migrated > 0) {
      safe(function () {
        console.log('[DSH UI Beautify] 已从旧版存储前缀迁移 ' + migrated + ' 项设置')
      })
    }
    return migrated
  }

  /* ── 开屏后的「WELCOME BACK」卡片（0.8.0）───────────────────────────────
   * 开屏页自己那张卡片是挂在它 mock 界面里的（集成态 mock 被隐藏），所以这里由插件
   * 在真实页面右上角补一张：莱因档案风、约 3.4s 自动淡出；卸载/重播时清掉。
   * 名字来自宿主 status.json 的 user（本机登录名），没有就显示 DEEPSEEK USER。
   */
  function showSplashWelcome() {
    if (state.disposed || state.mode === 'off' || state.splash.status !== 'done' || !state.splash.enabled) return false
    if (state.splashWelcomeNode) return false
    if (!document.body) return false
    var name = String(state.userName || '').trim()
    if (!name) name = 'DEEPSEEK USER'
    var card = document.createElement('div')
    card.id = '__dshui-welcome'
    card.setAttribute('data-dshui-ignore', '')
    card.setAttribute('role', 'status')
    // 右上角但比原来下移 64px：避开顶部「打开侧边栏」等按钮；轻量、半透明。
    var darkCard = isDarkTheme()
    card.style.cssText =
      'position:fixed;top:' + (state.titlebarHeight + 86) + 'px;right:18px;' +
      'z-index:2147483005;pointer-events:none;max-width:min(240px,calc(100vw - 40px));' +
      'padding:9px 14px 8px;border-radius:10px;' +
      'background:' + (darkCard ? 'rgba(17,18,20,.82)' : 'rgba(246,248,252,.92)') + ';' +
      'color:' + (darkCard ? '#f5f7fa' : '#46589a') + ';' +
      'border:1px solid ' + (darkCard ? 'rgba(255,255,255,.18)' : 'rgba(70,88,154,.18)') + ';' +
      'box-shadow:0 8px 22px rgba(28,30,40,.18);' +
      'font:12px/1.45 "Segoe UI","Microsoft YaHei",system-ui,sans-serif;' +
      'opacity:0;transform:translateY(-6px);' +
      'transition:opacity 280ms var(--dshui-ease,ease),transform 280ms var(--dshui-spring,ease);'
    var en = document.createElement('div')
    en.textContent = 'WELCOME BACK'
    en.style.cssText = 'font:600 11px/1.2 "Bahnschrift","Segoe UI",sans-serif;letter-spacing:.28em;color:#3964fe'
    var who = document.createElement('div')
    who.textContent = name
    who.style.cssText = 'margin-top:5px;font-weight:600;letter-spacing:.06em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis'
    var line = document.createElement('div')
    line.style.cssText = 'margin-top:8px;width:26px;height:2px;background:#3964fe;border-radius:1px'
    card.appendChild(en)
    card.appendChild(who)
    card.appendChild(line)
    safe(function () {
      document.body.appendChild(card)
    })
    state.splashWelcomeNode = card
    state.splash.welcomeShown = true
    setTimeout(function () {
      safe(function () {
        if (state.splashWelcomeNode === card) {
          card.style.opacity = '1'
          card.style.transform = 'none'
        }
      })
    }, 20)
    state.splashWelcomeTimer = setTimeout(function () {
      hideSplashWelcome()
    }, 2400)
    // 用户一操作（点/按/滚）就撤掉卡片：即使短暂压住内容也不影响操作。
    var dismiss = function () {
      hideSplashWelcome()
    }
    safe(function () {
      document.addEventListener('pointerdown', dismiss, true)
      document.addEventListener('keydown', dismiss, true)
      document.addEventListener('wheel', dismiss, { capture: true, passive: true })
    })
    state.splashWelcomeCleanup = function () {
      safe(function () {
        document.removeEventListener('pointerdown', dismiss, true)
        document.removeEventListener('keydown', dismiss, true)
        document.removeEventListener('wheel', dismiss, true)
      })
      state.splashWelcomeCleanup = null
    }
    refreshDiag()
    return true
  }

  function hideSplashWelcome() {
    if (state.splashWelcomeCleanup) state.splashWelcomeCleanup()
    if (state.splashWelcomeTimer) {
      clearTimeout(state.splashWelcomeTimer)
      state.splashWelcomeTimer = null
    }
    var card = state.splashWelcomeNode
    state.splashWelcomeNode = null
    if (!card) return false
    safe(function () {
      card.style.opacity = '0'
      card.style.transform = 'translateY(-6px)'
    })
    setTimeout(function () {
      safe(function () {
        if (card.parentNode) card.parentNode.removeChild(card)
      })
    }, 360)
    refreshDiag()
    return true
  }

  function removeSplashWelcome() {
    if (state.splashWelcomeCleanup) state.splashWelcomeCleanup()
    if (state.splashWelcomeTimer) {
      clearTimeout(state.splashWelcomeTimer)
      state.splashWelcomeTimer = null
    }
    var card = state.splashWelcomeNode
    state.splashWelcomeNode = null
    if (card && card.parentNode) {
      safe(function () {
        card.parentNode.removeChild(card)
      })
    }
  }

  /** `存储:` 那一行的诊断文案。 */
  function storageDiagText() {
    if (state.storageMigrated) return '已从旧版迁移 ' + state.storageMigrated + ' 项（旧键保留）'
    return '无需迁移'
  }

  /* ── 开屏动画（0.8.0）──────────────────────────────────────────────────
   * 独立于模式：读 localStorage 的开关；页面加载时用同源 iframe 盖一层开屏页
   * （assets/splash.html，宿主注入桥接脚本），放完/跳过/超时后淡出移除。
   * 铁律不变：只动我们自己的节点，移除即零残留；不动任何页面布局。
   */
  function loadSplashSettings() {
    var raw = safe(function () {
      return window.localStorage.getItem(SPLASH_KEY)
    }, null)
    if (!raw) return
    var parsed = null
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      return
    }
    if (parsed && typeof parsed.enabled === 'boolean') state.splash.enabled = parsed.enabled
    if (parsed && typeof parsed.sound === 'boolean') state.splash.sound = parsed.sound
    var legacyLevels = parsed && parsed.levels !== SPLASH_LEVEL_SCHEMA
    if (parsed && typeof parsed.contrast === 'number') {
      state.splash.contrast = legacyLevels
        ? splashWhaleLevelFromLegacy(parsed.contrast)
        : splashContrastValue(parsed.contrast, SPLASH_CONTRAST_DEFAULT)
    }
    if (parsed && typeof parsed.fontContrast === 'number') {
      state.splash.fontContrast = legacyLevels
        ? splashFontLevelFromLegacy(parsed.fontContrast)
        : splashContrastValue(parsed.fontContrast, SPLASH_FONT_CONTRAST_DEFAULT)
    }
  }

  function saveSplashSettings() {
    safe(function () {
      window.localStorage.setItem(
        SPLASH_KEY,
        JSON.stringify({
          enabled: state.splash.enabled === true,
          sound: state.splash.sound === true,
          contrast: state.splash.contrast,
          fontContrast: state.splash.fontContrast,
          levels: SPLASH_LEVEL_SCHEMA,
        }),
      )
    })
  }

  /** 读当前开屏 iframe 实际走的渲染路径：'webgl'（GPU）| '2d'（CPU 回落）| ''（读不到）。 */
  function readSplashRenderer() {
    return safe(function () {
      var frame = state.splashNode ? state.splashNode.querySelector('iframe') : null
      var win = frame && frame.contentWindow
      var api = win && win.DSH11_SPLASH_API__
      return api && typeof api.renderer === 'function' ? String(api.renderer() || '') : ''
    }, '')
  }

  /** 诊断里的「开屏:」那一行。 */
  function splashDiagText() {
    var sp = state.splash
    var labels = {
      idle: '未开始',
      playing: '播放中',
      done: '已播放完',
      skipped: '已跳过',
      disabled: '已关闭',
      timeout: '超时兜底',
      error: '异常兜底',
      reduced: '系统减弱动态·跳过',
    }
    var text = labels[sp.status] || sp.status
    if (sp.startedAt) {
      var end = sp.endedAt || Date.now()
      text += ' · ' + Math.round(end - sp.startedAt) + 'ms'
    }
    if (sp.reason && sp.status !== 'done') text += ' · ' + sp.reason
    if (sp.error) text += ' · ' + String(sp.error).slice(0, 80)
    if (!sp.enabled) text += '（设置里已关）'
    if (sp.welcomeShown) text += ' · 欢迎卡片已显示'
    var gfx = readSplashRenderer() || sp.renderer
    if (gfx) {
      text += ' · 渲染 ' + (gfx === 'webgl-worker' ? 'GPU(WebGL·Worker)' : gfx === 'webgl' ? 'GPU(WebGL)' : gfx === '2d' ? 'CPU(Canvas2D 回落)' : gfx)
    }
    return text
  }

  /** 开屏动画的结构化快照（status() / diag 上报用）。 */
  function splashSnapshot() {
    var sp = state.splash
    return {
      enabled: sp.enabled,
      sound: sp.sound,
      contrast: sp.contrast,
      fontContrast: sp.fontContrast,
      welcomeShown: sp.welcomeShown,
      status: sp.status,
      startedAt: sp.startedAt,
      endedAt: sp.endedAt,
      reason: sp.reason,
      error: sp.error,
      renderer: sp.renderer,
      played: state.splashPlayed,
      url: SPLASH_URL,
    }
  }

  /** 量 Windows 原生标题栏高度（窗口按钮所在区域）：WCO API → CSS 变量 → 菜单栏矩形 → 40 兜底。 */
  function measureTitlebarHeight() {
    var value = 0
    try {
      var wco = window.navigator && window.navigator.windowControlsOverlay
      if (wco && wco.visible && typeof wco.getTitlebarAreaRect === 'function') {
        var rect = wco.getTitlebarAreaRect()
        if (rect && rect.height > 0) value = rect.height
      }
    } catch (err) {}
    if (!value) {
      try {
        var raw = window.getComputedStyle(document.documentElement).getPropertyValue('--dsh-windows-titlebar-height')
        value = parseFloat(raw) || 0
      } catch (err) {}
    }
    if (!value) {
      try {
        var menu = document.querySelector('[data-windows-menu]')
        if (menu && typeof menu.getBoundingClientRect === 'function') {
          var box = menu.getBoundingClientRect()
          if (box && box.height > 0) value = box.height
        }
      } catch (err) {}
    }
    if (!value || !isFinite(value)) value = 40
    return Math.max(24, Math.min(96, Math.round(value)))
  }
  function splashUrlParam() {
    var raw = ''
    safe(function () {
      // 解析 location.href 的查询串：真实页面与测试桩都一致
      // （测试桩里 location.search 不一定跟着 href 变，href 才是权威）
      var href = String(window.location.href || '')
      var q = href.indexOf('?')
      if (q < 0) {
        var searchOnly = String(window.location.search || '')
        if (searchOnly) href = 'http://localhost/' + (searchOnly.charAt(0) === '?' ? searchOnly : '?' + searchOnly)
        q = href.indexOf('?')
      }
      if (q < 0) return
      var search = href.slice(q + 1)
      var hashAt = search.indexOf('#')
      if (hashAt >= 0) search = search.slice(0, hashAt)
      if (!search) return
      var parts = search.split('&')
      for (var i = 0; i < parts.length; i++) {
        var pair = parts[i].split('=')
        var key = ''
        try {
          key = decodeURIComponent(pair[0] || '')
        } catch (err) {
          key = pair[0] || ''
        }
        if (key !== 'splash') continue
        try {
          raw = decodeURIComponent(pair[1] || '')
        } catch (err) {
          raw = pair[1] || ''
        }
      }
    })
    return raw
  }

  function splashReduced() {
    return safe(function () {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    }, false)
  }

  /** 决定这次页面加载放不放：设置开关 / URL ?splash= / 应急 hash / 系统减弱动态。 */
  function splashShouldPlay() {
    if (state.splashPlayed) return false
    var killHash = String(window.location.hash || '')
    if (killHash === HASH_OFF || killHash === LEGACY_HASH_OFF) {
      state.splash.status = 'disabled'
      state.splash.reason = '应急开关 #dshui-off'
      return false
    }
    var param = splashUrlParam()
    if (param === '0' || param === 'off') {
      state.splash.status = 'disabled'
      state.splash.reason = 'URL ?splash=0'
      return false
    }
    if (param === '1' || param === 'on') return true
    if (!state.splash.enabled) {
      state.splash.status = 'disabled'
      state.splash.reason = '设置里已关闭'
      return false
    }
    var hash = String(window.location.hash || '')
    if (hash === HASH_OFF || hash === LEGACY_HASH_OFF) {
      state.splash.status = 'disabled'
      state.splash.reason = '应急开关 #dshui-off'
      return false
    }
    if (splashReduced()) {
      state.splash.status = 'reduced'
      state.splash.reason = 'prefers-reduced-motion'
      return false
    }
    return true
  }

  /** 开屏期间把自家 GUI（胶囊/面板）藏掉：iframe 与胶囊同为最大 z-index，
   *  胶囊在 DOM 里更晚插入 → 会盖在开屏画面上（用户实测「整个漏出来」）。 */
  function syncGuiUnderSplash() {
    var active = !!state.splashNode
    safe(function () {
      var pill = document.getElementById(PILL_ID)
      if (pill) pill.style.display = active ? 'none' : ''
      var box = state.switcherEl
      if (box) box.style.display = active ? 'none' : ''
    })
  }
  function onSplashMessage(event) {
    var data = event && event.data
    if (!data || typeof data !== 'object') return
    var kind = data.__dshuiSplash
    if (kind === 'done') finishSplash('done')
    else if (kind === 'skip') finishSplash('skipped')
    else if (kind === 'error') finishSplash('error', String(data.message || '').slice(0, 200))
  }

  /** 挂载开屏覆盖层（同源 iframe；force=true 用于面板「重播」）。
   *  @returns {boolean} 是否真的挂上了 */
  function mountSplash(force) {
    if (!force && !splashShouldPlay()) return false
    state.titlebarHeight = measureTitlebarHeight()
    if (force) {
      state.splashPlayed = false
      state.splash.status = 'idle'
      state.splash.reason = ''
    }
    if (state.splashNode) return false
    if (!document.body) return false
    var cfg = {}
    for (var key in SPLASH_CFG) cfg[key] = SPLASH_CFG[key]
    cfg.sound = state.splash.sound === true
    cfg.contrast = state.splash.contrast
    cfg.fontContrast = state.splash.fontContrast
    cfg.titlebar = state.titlebarHeight
    // 开屏页跟随 DSH 的实际主题（新开屏默认 auto 读系统配色，可能与 DSH 不一致）。
    cfg.theme = isDarkTheme() ? 'dark' : 'light'
    // 新开屏的两种开场随机使用：拟合（逐字修正）/ 乱码生成。
    cfg.titleMode = Math.random() < 0.5 ? 'scramble' : 'fit'
    var bridgeToken = 's_' + Math.random().toString(36).slice(2) + '_' + Date.now().toString(36)
    cfg.bridgeToken = bridgeToken
    var cfgText = safe(function () {
      return encodeURIComponent(JSON.stringify(cfg))
    }, '')
    var url = SPLASH_URL + (cfgText ? '&cfg=' + cfgText : '')
    var node = document.createElement('div')
    node.id = '__dshui-splash'
    node.setAttribute('data-dshui-ignore', '')
    node.setAttribute('role', 'dialog')
    node.setAttribute('aria-modal', 'true')
    node.setAttribute('aria-label', 'DSH UI Beautify 开屏动画')
    // 与 Whale V3 开屏页的浅/深底色一致，避免 iframe 首帧前出现旧底色闪烁。
    var splashBg = isDarkTheme() ? '#0f141d' : '#f7f8fb'
    node.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;background:' + splashBg + ';opacity:1;transition:opacity ' +
      SPLASH_FADE_MS +
      'ms ease;'
    var frame = document.createElement('iframe')
    frame.setAttribute('data-dshui-ignore', '')
    frame.setAttribute('title', 'DSH UI Beautify 开屏动画')
    frame.setAttribute('allow', 'autoplay')
    frame.setAttribute('frameborder', '0')
    if (cfgText) frame.name = '__dshui_cfg=' + cfgText
    frame.style.cssText = 'display:block;width:100%;height:100%;border:0;background:' + splashBg + ';'
    frame.src = url
    node.appendChild(frame)
    state.splashNode = node
    safe(syncGuiUnderSplash)
    var retried = false
    var playingAck = false
    var usedSrcdoc = false
    var recoverOrFail = function (reasonText) {
      if (state.splashNode !== node) return
      if (!retried && typeof window.fetch === 'function') {
        retried = true
        try {
          window.fetch(url, { cache: 'no-store' }).then(function (resp) {
            if (state.splashNode !== node) return
            if (!resp || !resp.ok) {
              finishSplash('error', 'HTTP ' + (resp ? resp.status : 'unknown'))
              return
            }
            return resp.text().then(function (html) {
              if (state.splashNode !== node) return
              if (html && html.indexOf('sw-root') !== -1) {
                try {
                  var inlineCfg = 'var cfg=' + JSON.stringify(cfg).replace(/</g, '\\u003c') + ';'
                  usedSrcdoc = true
                  frame.srcdoc = html.indexOf('var cfg={};') !== -1 ? html.replace('var cfg={};', inlineCfg) : html
                  return
                } catch (err) {}
              }
              finishSplash('error', reasonText || '开屏页内容异常')
            })
          }).catch(function (err) {
            if (state.splashNode === node) {
              finishSplash('error', String((err && err.message) || reasonText || '开屏页加载失败').slice(0, 200))
            }
          })
          return
        } catch (err) {}
      }
      finishSplash('error', reasonText || '开屏页加载失败')
    }
    var onFrameLoad = function () {
      if (state.splashNode !== node || playingAck) return
      var ok = safe(function () {
        var doc = frame.contentDocument
        return !!(doc && doc.getElementById('sw-root'))
      }, false)
      if (!ok) recoverOrFail('开屏页未完成初始化（可能被错误页或同源策略拦截）')
    }
    var onFrameError = function () {
      recoverOrFail('开屏页网络或资源加载失败')
    }
    var onMessage = function (event) {
      if (!event || !event.data || typeof event.data !== 'object') return
      if (!event.data.__dshuiSplash) return
      var fw = safe(function () {
        return frame.contentWindow
      }, null)
      if (fw && event.source !== fw) return
      var expectedOrigin = safe(function () {
        return String((window.location && window.location.origin) || '')
      }, '')
      if (expectedOrigin && expectedOrigin !== 'null') {
        var originOk = event.origin === expectedOrigin || (usedSrcdoc && event.origin === 'null')
        if (!originOk) return
      }
      if (event.data.token !== bridgeToken) return
      if (event.data.__dshuiSplash === 'playing') {
        playingAck = true
      }
      onSplashMessage(event)
    }
    state.splashListeners.push(function () {
      safe(function () {
        window.removeEventListener('message', onMessage, false)
        if (typeof frame.removeEventListener === 'function') {
          frame.removeEventListener('load', onFrameLoad, false)
          frame.removeEventListener('error', onFrameError, false)
        }
      })
    })
    safe(function () {
      window.addEventListener('message', onMessage, false)
      if (typeof frame.addEventListener === 'function') {
        frame.addEventListener('load', onFrameLoad, false)
        frame.addEventListener('error', onFrameError, false)
      }
    })
    safe(function () {
      document.body.appendChild(node)
    })
    state.splashPlayed = true
    state.splash.status = 'playing'
    state.splash.startedAt = Date.now()
    state.splash.endedAt = 0
    state.splash.reason = ''
    state.splash.error = ''
    if (state.splashTimer) {
      clearTimeout(state.splashTimer)
      state.splashTimer = null
    }
    state.splashTimer = setTimeout(function () {
      finishSplash('timeout')
    }, SPLASH_TIMEOUT_MS)
    refreshDiag()
    return true
  }

  /** 摘掉覆盖层与事件（幂等；卸载/重播/揭幕都用它）。 */
  function removeSplashNode() {
    if (state.splashTimer) {
      clearTimeout(state.splashTimer)
      state.splashTimer = null
    }
    for (var i = 0; i < state.splashListeners.length; i++) {
      try {
        state.splashListeners[i]()
      } catch (err) {}
    }
    state.splashListeners.length = 0
    var node = state.splashNode
    state.splashNode = null
    safe(syncGuiUnderSplash)
    if (node && node.parentNode) {
      safe(function () {
        node.parentNode.removeChild(node)
      })
    }
  }

  /** 揭幕：done / skipped / timeout / error 都走这里（先淡出再摘节点）。 */
  function finishSplash(reason, error) {
    if (!state.splashNode) {
      if (state.splashTimer) {
        clearTimeout(state.splashTimer)
        state.splashTimer = null
      }
      return false
    }
    state.splash.status =
      reason === 'done'
        ? 'done'
        : reason === 'skipped'
          ? 'skipped'
          : reason === 'timeout'
            ? 'timeout'
            : 'error'
    state.splash.reason = reason
    state.splash.endedAt = Date.now()
    if (error) state.splash.error = String(error).slice(0, 200)
    var node = state.splashNode
    state.splash.renderer = readSplashRenderer() || state.splash.renderer
    safe(function () {
      node.style.opacity = '0'
    })
    if (state.splashTimer) {
      clearTimeout(state.splashTimer)
      state.splashTimer = null
    }
    state.splashTimer = setTimeout(function () {
      removeSplashNode()
      // 兜底：任何路径揭幕后都确保方块光标还在（bindCaretOverlay 幂等）。
      // 不按模式判断：start() 里也是无条件绑定；显示与否由 caretStyleActive() 决定。
      safe(function () {
        applyCaretVars()
        bindCaretOverlay()
      })
      refreshDiag()
    }, SPLASH_FADE_MS + 40)
    if (reason !== 'done' && reason !== 'skipped') {
      safe(function () {
        console.warn('[DSH UI Beautify] 开屏动画 ' + reason + (error ? '：' + error : ''))
      })
    }
    if (reason === 'done') {
      setTimeout(function () {
        safe(showSplashWelcome)
      }, SPLASH_FADE_MS + 60)
    }
    refreshDiag()
    return true
  }

  /** 面板「重播」/ API：立刻重放一次（不影响开关设置）。 */
  function replaySplash() {
    removeSplashNode()
    removeSplashWelcome()
    // 不要在这里 unbindCaretOverlay：开屏 iframe 盖在光标层上面，重播完若忘了重绑，
    // 光标会退回普通竖线（用户实测）。重播只重置开屏状态，光标保持原样。
    state.splashPlayed = false
    state.splash.status = 'idle'
    state.splash.reason = ''
    return mountSplash(true)
  }

  /** 面板开关 / API：开屏音效（下次播放生效；正在播放时下一声起生效不了，需重播）。 */
  function setSplashSound(sound) {
    state.splash.sound = !!sound
    saveSplashSettings()
    safe(function () {
      var frame = state.splashNode ? state.splashNode.querySelector('iframe') : null
      var win = frame && frame.contentWindow
      // 同源 iframe：直接改运行中的配置（开屏页 cfg() 只在启动时读，重播才完全生效）
      if (win && win.__DSH_STARTUP_CFG__) win.__DSH_STARTUP_CFG__.sound = state.splash.sound
    })
    refreshDiag()
    return state.splash.sound
  }

  /** 面板滑块 / API：虎鲸对比度档位（0~2，0 = 透明，1 = 默认 100%，2 = 完全有色）。立即写入当前开屏 iframe 并持久化。 */
  function setSplashContrast(value) {
    state.splash.contrast = splashContrastValue(value, SPLASH_CONTRAST_DEFAULT)
    saveSplashSettings()
    safe(function () {
      var frame = state.splashNode ? state.splashNode.querySelector('iframe') : null
      var win = frame && frame.contentWindow
      if (win && win.DSH11_SPLASH_API__ && typeof win.DSH11_SPLASH_API__.setContrast === 'function') {
        win.DSH11_SPLASH_API__.setContrast(state.splash.contrast)
        return
      }
      if (win && win.__DSH_STARTUP_CFG__) win.__DSH_STARTUP_CFG__.contrast = state.splash.contrast
    })
    refreshDiag()
    return state.splash.contrast
  }

  /** 面板滑块 / API：开屏字标对比度档位（0~2，0 = 透明，1 = 默认 100%，2 = 完全有色）。 */
  function setSplashFontContrast(value) {
    state.splash.fontContrast = splashContrastValue(value, SPLASH_FONT_CONTRAST_DEFAULT)
    saveSplashSettings()
    safe(function () {
      var frame = state.splashNode ? state.splashNode.querySelector('iframe') : null
      var win = frame && frame.contentWindow
      if (win && win.DSH11_SPLASH_API__ && typeof win.DSH11_SPLASH_API__.setFontContrast === 'function') {
        win.DSH11_SPLASH_API__.setFontContrast(state.splash.fontContrast)
        return
      }
      if (win && win.__DSH_STARTUP_CFG__) win.__DSH_STARTUP_CFG__.fontContrast = state.splash.fontContrast
    })
    refreshDiag()
    return state.splash.fontContrast
  }

  /** 面板开关 / API：持久化并生效（关掉时如果正在播就跳过）。 */
  function setSplashEnabled(enabled) {
    state.splash.enabled = !!enabled
    saveSplashSettings()
    if (!state.splash.enabled) {
      if (state.splashNode) finishSplash('skipped')
      else if (state.splash.status !== 'idle') state.splash.status = 'disabled'
    } else if (state.splash.status === 'disabled') {
      state.splash.status = 'idle'
    }
    refreshDiag()
    return state.splash.enabled
  }

  function readGroup() {
    var value = safe(function () {
      return window.localStorage.getItem(GROUP_KEY)
    }, null)
    return GROUPS.indexOf(value) === -1 ? null : value
  }

  function writeGroup(group) {
    safe(function () {
      window.localStorage.setItem(GROUP_KEY, group)
    })
  }

  function staticGroupMode() {
    var mode = state.lastStaticMode || readMode()
    if (mode !== 'multiply' && mode !== 'backdrop') mode = DEFAULT_MODE
    return mode
  }

  /** 顶层分组切换：关闭 / 静态（纹理|背景）。 */
  function applyGroup(group, mode) {
    if (group !== 'off' && group !== 'static') group = 'static'
    state.modeGroup = group
    writeGroup(group)
    if (group === 'off') {
      writeMode('off')
      applyMode('off')
    } else {
      var target = mode === 'multiply' || mode === 'backdrop' ? mode : staticGroupMode()
      state.lastStaticMode = target
      writeMode(target)
      applyMode(target)
    }
    updatePill()
    refreshDiag()
    if (state.switcherEl) reRenderSwitcher()
    return group
  }

  function groupLabel(group) {
    if (group === 'static') return '静态 · ' + (staticGroupMode() === 'multiply' ? '纹理' : '背景')
    return '关闭'
  }

  /**
   * 「恢复默认设置」：首次运行本版本时，把当前 localStorage 里的所有 __dshui.* 快照为默认值。
   * 用户以后改乱了，一键恢复成刚用上这版时的样子（包括模式、浓度、毛玻璃、光标、胶囊位置等）。
   */
  var DEFAULTS_SNAPSHOT_KEY = '__dshui.defaults.v1'

  function listDshuiStorageKeys() {
    var keys = []
    safe(function () {
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i)
        if (k && k.indexOf('__dshui.') === 0 && k !== DEFAULTS_SNAPSHOT_KEY) keys.push(k)
      }
    })
    return keys
  }

  function ensureDefaultSettingsSnapshot() {
    safe(function () {
      var existing = window.localStorage.getItem(DEFAULTS_SNAPSHOT_KEY)
      if (existing) {
        try {
          var saved = JSON.parse(existing)
          if (saved && saved.version === VERSION) return
        } catch (err) {}
      }
      // 升级到新版本时，把当前仍在使用的偏好刷新为这一版的“恢复默认”目标。
      var keys = listDshuiStorageKeys()
      var items = {}
      for (var i = 0; i < keys.length; i++) {
        items[keys[i]] = window.localStorage.getItem(keys[i])
      }
      window.localStorage.setItem(
        DEFAULTS_SNAPSHOT_KEY,
        JSON.stringify({ at: Date.now(), version: VERSION, items: items }),
      )
    })
  }

  function restoreDefaultSettings() {
    var ok = false
    safe(function () {
      var raw = window.localStorage.getItem(DEFAULTS_SNAPSHOT_KEY)
      if (!raw) return
      var parsed = null
      try { parsed = JSON.parse(raw) } catch (err) { return }
      if (!parsed || !parsed.items || typeof parsed.items !== 'object') return
      var keys = listDshuiStorageKeys()
      for (var i = 0; i < keys.length; i++) window.localStorage.removeItem(keys[i])
      var names = Object.keys(parsed.items)
      for (var j = 0; j < names.length; j++) {
        var k = names[j]
        if (k === DEFAULTS_SNAPSHOT_KEY) continue
        window.localStorage.setItem(k, String(parsed.items[k]))
      }
      ok = true
      // 恢复默认后，壁纸清晰度也回到自动选择。
      window.localStorage.setItem(WALLPAPER_RES_KEY, 'auto')
    })
    return ok
  }

  function readMode() {
    var value = safe(function () {
      return window.localStorage.getItem(STORAGE_KEY)
    }, null)
    if (MODES.indexOf(value) === -1) return DEFAULT_MODE // 默认 = 静态 · 背景（出厂调优默认值）
    return value
  }

  function writeMode(mode) {
    safe(function () {
      window.localStorage.setItem(STORAGE_KEY, mode)
    })
  }

  function readImage() {
    return safe(function () {
      return window.localStorage.getItem(IMAGE_KEY)
    }, null)
  }

  function writeImage(name) {
    safe(function () {
      if (name) window.localStorage.setItem(IMAGE_KEY, name)
      else window.localStorage.removeItem(IMAGE_KEY)
    })
  }

  function readDarkImage() {
    return safe(function () {
      return window.localStorage.getItem(IMAGE_KEY_DARK)
    }, null)
  }

  function writeDarkImage(name) {
    safe(function () {
      if (name) window.localStorage.setItem(IMAGE_KEY_DARK, name)
      else window.localStorage.removeItem(IMAGE_KEY_DARK)
    })
  }

  /** 当前主题下可显示的图片候选：深色优先用 darkImages，浅色保持原来的两张。 */
  function imageListForTheme() {
    if (isDarkTheme() && state.darkImages.length > 0) return state.darkImages
    return state.images
  }

  /** 当前主题下应该用哪张图（保存的偏好仍在该主题列表里就用它，否则第一张）。 */
  function themeImageWanted() {
    var list = imageListForTheme()
    var names = []
    for (var i = 0; i < list.length; i++) names.push(list[i].name)
    if (names.length === 0) return null
    var dark = isDarkTheme()
    var saved = dark ? readDarkImage() : readImage()
    return saved && names.indexOf(saved) !== -1 ? saved : names[0]
  }

  /** 主题切换 / 启动 / 切模式时，把壁纸同步成当前主题应该用的那张（暗色壁纸缺失时完全不动）。 */
  function syncThemeImage(force, extraOptions) {
    if (!force && state.mode === 'off') return Promise.resolve(null)
    var wanted = themeImageWanted()
    if (!wanted || state.imageName === wanted) return Promise.resolve(null)
    var dark = isDarkTheme()
    if (dark) writeDarkImage(wanted)
    var setOptions = { noPersist: dark }
    if (extraOptions) {
      for (var k in extraOptions) {
        if (Object.prototype.hasOwnProperty.call(extraOptions, k)) setOptions[k] = extraOptions[k]
      }
    }
    return setImage(wanted, setOptions).then(function (text) {
      if (state.switcherEl) reRenderSwitcher()
      refreshDiag()
      return text
    })
  }

  /** 当前图对应的 CSS 变量：主题薄纱层（可选）+ 图本身。 */
  var VEIL_LIGHT = [255, 255, 255]
  var VEIL_DARK = [12, 14, 18]
  function veilRgb() {
    return isDarkTheme() ? VEIL_DARK : VEIL_LIGHT
  }

  function backgroundImageValue() {
    var rgb = veilRgb()
    // 背景模式是“壁纸在底层”的展示模式；薄纱只保留极轻的一层，避免把图洗白。
    // 纹理模式仍按用户滑块控制。
    var scrimOpacity = state.scrim
    var scrim =
      scrimOpacity > 0
        ? 'linear-gradient(rgba(' +
          rgb.join(',') +
          ',' +
          scrimOpacity +
          '),rgba(' +
          rgb.join(',') +
          ',' +
          scrimOpacity +
          ')),'
        : ''
    return scrim + 'url("' + state.bgUrl + '")'
  }

  // ── 样式与层 ──────────────────────────────────────────────────────────────
  /**
   * 样式表**必须完全静态**：里面不含任何随状态变化的数值（图片 URL、浓度、模糊、
   * 白层都在元素内联样式 / CSS 变量里）。
   *
   * 为什么强调这个：每次 `installStyle()` 改写样式表文本，浏览器都要重新解析规则、
   * 重建合成层；带 `mix-blend-mode` 的图层在重建过程中可能有一帧是"没应用混合"的，
   * 那时一张 90% 白的图会以普通方式铺满全屏 —— 就是"换图时整屏闪一下白光"。
   * 静态表 → 首次插入之后永不再写，从根上不产生这种重绘风暴。
   */
  function styleText() {
    var rules = []
    // 动效令牌（v1.2.3-rc.1）：与 ui-moments 同源的三条曲线 + 统一按压时长。
    // 只放在自己的 --dshui-* 命名空间里，绝不覆盖宿主变量。
    rules.push(
      ':root{' +
        '--dshui-spring:' + MOTION_TOKENS.spring + ';' +
        '--dshui-ease:' + MOTION_TOKENS.ease + ';' +
        '--dshui-press-ease:' + MOTION_TOKENS.pressEase + ';' +
        '--dshui-press-ms:' + MOTION_TOKENS.pressMs + 'ms;' +
        '--dshui-fade-ms:' + FADE_MS + 'ms;' +
        '}',
    )
    rules.push(
      '#' + LAYER_ID + '{' +
        'position:fixed;top:0;left:0;width:100vw;height:100vh;' +
        'pointer-events:none;' +
        'background-size:cover;background-position:center center;background-repeat:no-repeat;' +
        'transition:opacity ' + FADE_MS + 'ms var(--dshui-ease,ease);' +
        // 悬浮/输入导致的局部重绘不要让全屏混合层重新分组（Chromium 上会出现整页闪一下）
        'will-change:opacity;' +
        '}',
    )
    // 换图交叉淡化的第二层：样式与第一层一致（图/浓度都由 JS 内联指定）
    rules.push(
      '#' + LAYER2_ID + '{' +
        'position:fixed;top:0;left:0;width:100vw;height:100vh;' +
        'pointer-events:none;' +
        'background-size:cover;background-position:center center;background-repeat:no-repeat;' +
        'transition:opacity ' + FADE_MS + 'ms var(--dshui-ease,ease);' +
        'will-change:opacity;' +
        '}',
    )
    // 纹理：乘法混合，白底处文字完全不受影响（浓度是内联的，见 layerOpacityTarget）
    rules.push(
      '#' + LAYER_ID + '[data-mode="multiply"],#' + LAYER2_ID + '[data-mode="multiply"]{' +
        'z-index:' + LAYER_Z.wallpaperOverlay + ';mix-blend-mode:multiply;}',
    )
    // 深色主题的纹理模式：multiply 会把暗色壁纸压成近黑（暗UI × 暗图），换 lighten 让暗夜图可见。
    rules.push(
      'body[data-ds-dark-theme] #' + LAYER_ID + '[data-mode="multiply"],body[data-ds-dark-theme] #' + LAYER2_ID + '[data-mode="multiply"]{' +
        'mix-blend-mode:lighten;}',
    )
    // 「背景」模式（0.3.0 起）：图放到**最底**。依据 CSS 绘制顺序：负 z-index 的定位子元素
    // 画在 canvas 底色（body 的背景被提升成 canvas 底色）之上、正文流内内容之下 ——
    // 于是 DSH 面板(100~1100) / 鲸鱼浮层(9999~40000) 全部天然落在图之上，一个别人的节点都不用改。
    // （证据：DSH 外壳样式 `body{background:var(--dsw-alias-bg-base)}`、`#root` 与会话列均无背景。）
    rules.push(
      '#' + LAYER_ID + '[data-mode="backdrop"],#' + LAYER2_ID + '[data-mode="backdrop"]{' +
        'z-index:' + LAYER_Z.wallpaperBase + ';mix-blend-mode:normal;}',
    )
    // 「背景」模式（0.3.1 补）：把 DSH 外壳那层不透明 frame 底色覆盖成透明，
    // 否则 -1 的图被它整块盖住（此前另一份实现漏了这一层 —— 实测见上）。
    // 只覆盖 background 两个长属性、类开关摘除即逐字还原（铁律 3）。
    // 持久画布底色（underlay）：body 在背景模式下变透明时，由 html 承担主题底色，
    // 防止深色模式或路由切换/图层淡入期间透出默认白画布闪一下。
    rules.push(
      'html:has(body.' + BACKDROP_CLASS + '){background:var(--dsw-alias-bg-base,var(--dsh-boot-bg,#fff))!important;}' +
        'html:has(body[data-ds-dark-theme].' + BACKDROP_CLASS + '){background:var(--dsw-alias-bg-base,var(--dsh-boot-bg,#151517))!important;}',
    )
    rules.push(
      'body.' + BACKDROP_CLASS + ' .BynINW_frame,' +
        'html[data-windows-titlebar] body.' + BACKDROP_CLASS + ' .BynINW_centerCol,' +
        'html[data-platform=darwin] body.' + BACKDROP_CLASS + ' .BynINW_centerCol{' +
        'background-color:transparent!important;background-image:none!important;}',
    )
    // Windows 标题栏那 40px 高的一条是 frame 的 ::before 画的（不透明），也一并压透明。
    // data-windows-titlebar 具体挂在 html 还是 body 上不猜：两种锚都写。
    // rc.5 route containers: layout/chat/conversation/schedule/sidebar/forge overlays.
    rules.push(
      'body.' + BACKDROP_CLASS + ' [class*="mP3x-q_frame"],' +
        'body.' + BACKDROP_CLASS + ' [class*="mP3x-q_centerCol"],' +
        'body.' + BACKDROP_CLASS + ' [class*="mP3x-q_mainPanel"],' +
        'body.' + BACKDROP_CLASS + ' [class*="mP3x-q_bottomRow"],' +
        'html[data-platform=darwin] body.' + BACKDROP_CLASS + ' [class*="mP3x-q_rightbarCol"],' +
        'body.' + BACKDROP_CLASS + ' [class*="mP3x-q_body"],' +
        'body.' + BACKDROP_CLASS + ' [class*="V4vHZW_root"],' +
        'body.' + BACKDROP_CLASS + ' [class*="V4vHZW_frame"],' +
        'body.' + BACKDROP_CLASS + ' [class*="V4vHZW_scroll"],' +
        'body.' + BACKDROP_CLASS + ' [class*="V4vHZW_column"],' +
        'body.' + BACKDROP_CLASS + ' [class*="an3WzG_root"],' +
        'body.' + BACKDROP_CLASS + ' [class*="an3WzG_body"],' +
        'body.' + BACKDROP_CLASS + ' [class*="an3WzG_embeddedBody"],' +
        'body.' + BACKDROP_CLASS + ' [class*="an3WzG_viewArea"],' +
        'body.' + BACKDROP_CLASS + ' [class*="an3WzG_scrollBody"]{' +
        'background-color:transparent!important;background-image:none!important;}',
    )
    rules.push('body.' + BACKDROP_CLASS + '{background-color:transparent!important;background-image:none!important;}')
    rules.push(
      'body.' + BACKDROP_CLASS + ' [class*="olCj9W_page"],' +
        'body.' + BACKDROP_CLASS + ' [class*="olCj9W_pageContent"],' +
        'body.' + BACKDROP_CLASS + ' [class*="olCj9W_pageScroll"],' +
        'body.' + BACKDROP_CLASS + ' [class*="olCj9W_listPane"],' +
        'body.' + BACKDROP_CLASS + ' [class*="olCj9W_filters"],' +
        'body.' + BACKDROP_CLASS + ' [class*="olCj9W_detail"],' +
        'body.' + BACKDROP_CLASS + ' [class*="olCj9W_saveFooter"],' +
        'body.' + BACKDROP_CLASS + ' [class*="olCj9W_saveFailure"],' +
        'body.' + BACKDROP_CLASS + ' [class*="olCj9W_detailNotice"],' +
        'body.' + BACKDROP_CLASS + ' [class*="olCj9W_zoneSearch"],' +
        'body.' + BACKDROP_CLASS + ' [class*="olCj9W_instruction"],' +
        'body.' + BACKDROP_CLASS + ' [class*="bZwPEG_root"],' +
        'body.' + BACKDROP_CLASS + ' [class*="bZwPEG_frame"],' +
        'body.' + BACKDROP_CLASS + ' [class*="_4EiRdG_navigator"],' +
        'body.' + BACKDROP_CLASS + ' [class*="CsSxCG_frame"],' +
        'body.' + BACKDROP_CLASS + ' [class*="THWGDq_root"],' +
        'body.' + BACKDROP_CLASS + ' [class*="EKgwPq_pane"],' +
        'body.' + BACKDROP_CLASS + ' [class*="MKE-pW_overlay"],' +
        'body.' + BACKDROP_CLASS + ' [class*="kBGKfW_onboardingOverlay"],' +
        'body.' + BACKDROP_CLASS + ' [class*="_4EiRdG_page"],' +
        'body.' + BACKDROP_CLASS + ' [class*="_4EiRdG_body"],' +
        'body.' + BACKDROP_CLASS + ' [class*="uo9WDW_frame"],' +
        'body.' + BACKDROP_CLASS + ' [class*="_acXkG_root"],' +
        'body.' + BACKDROP_CLASS + ' [class*="_acXkG_page"],' +
        'body.' + BACKDROP_CLASS + ' [class*="_acXkG_resource"],' +
        'body.' + BACKDROP_CLASS + ' [class*="eciBTa_root"],' +
        'body.' + BACKDROP_CLASS + ' [class*="xeixwq_split"],' +
        'body.' + BACKDROP_CLASS + ' [class*="Wd4N7W_root"],' +
        'body.' + BACKDROP_CLASS + ' [class*="O9N_wq_root"],' +
        'body.' + BACKDROP_CLASS + ' [class*="-PnIza_page"],' +
        'body.' + BACKDROP_CLASS + ' [class*="_i1n9a_root"]{' +
        'background-color:transparent!important;background-image:none!important;}',
    )
    // 插件页顶部 130px 白层根因是 V7pFBG_pageBar[data-natural]:before；
    // 仅清容器与伪元素本身，避免用 * 误清页头内按钮与激活标签的背景色。
    rules.push(
      'body.' + BACKDROP_CLASS + ' [class*="V7pFBG_pageBar"],' +
        'body.' + BACKDROP_CLASS + ' [class*="V7pFBG_pageBarWithTabs"]{' +
        'background:transparent!important;background-color:transparent!important;background-image:none!important;' +
        'box-shadow:none!important;border-color:transparent!important;backdrop-filter:none!important;}',
    )
    rules.push(
      'body.' + BACKDROP_CLASS + ' [class*="V7pFBG_pageBar"]:before,' +
        'body.' + BACKDROP_CLASS + ' [class*="V7pFBG_pageBar"]:after{' +
        'background:transparent!important;background-image:none!important;}',
    )
    rules.push(
      'body.' + BACKDROP_CLASS + ' [class*="V7pFBG_pageHead"]{' +
        'background:transparent!important;background-color:transparent!important;background-image:none!important;' +
        'box-shadow:none!important;border-color:transparent!important;backdrop-filter:none!important;}',
    )
    rules.push(
      'body.' + BACKDROP_CLASS + ' [class*="V7pFBG_page"],' +
        'body.' + BACKDROP_CLASS + ' [class*="V7pFBG_pageHead"],' +
        'body.' + BACKDROP_CLASS + ' [class*="V7pFBG_pageBody"]{' +
        'background-color:transparent!important;background-image:none!important;}',
    )
    rules.push(
      'body.' + BACKDROP_CLASS + ' [class*="V7pFBG_pageHead"]:before,' +
        'body.' + BACKDROP_CLASS + ' [class*="V7pFBG_pageHead"]:after{' +
        'background:transparent!important;}',
    )
    rules.push(
      'body.' + BACKDROP_CLASS + ' [class*="mP3x-q_frame"]:before,' +
        'body.' + BACKDROP_CLASS + ' [class*="V4vHZW_frame"]:before{' +
        'background:transparent!important;}',
    )
    rules.push(
      'html[data-windows-titlebar] body.' + BACKDROP_CLASS + ' .BynINW_frame:before,' +
        'body[data-windows-titlebar].' + BACKDROP_CLASS + ' .BynINW_frame:before{' +
        'background:transparent!important;}',
    )
    // ── 毛玻璃 = 一层"模糊的白色层"（真分层）───────────────────────────────
    // 原理：半透明白底 + backdrop-filter。浏览器会把**这层背后的内容**先糊掉，
    // 再垫上半透明白 —— 所以聊天记录从玻璃下面滚过时会被糊成柔和的光影，
    // 这就是"分层感"，而不是贴一张假图。
    //   · 文字/控件在元素自身的内容层，天然清晰；
    //   · 参数走 CSS 变量（滑块实时生效、同样不用重建样式表）；
    //   · 不碰 position / transform / overflow → 不会撑出滚动条、不破坏布局。
    rules.push(
      'body.' + FROST_CLASS + ' .' + FROST_SURFACE_CLASS + '{' +
        'background:radial-gradient(ellipse at 50% 50%,' +
        'rgba(var(--dsniang-frost-rgb,255,255,255),var(--dsniang-frost-alpha-center,0.11)) 0%,' +
        'rgba(var(--dsniang-frost-rgb,255,255,255),var(--dsniang-frost-alpha-edge,0.11)) 100%)!important;' +
        'box-shadow:' + FROST_SURFACE_SHADOW + '!important;' +
        'backdrop-filter:blur(var(--dsniang-frost-blur,' + FROST_BLUR_DEFAULT + 'px)) saturate(1.15)!important;' +
        '-webkit-backdrop-filter:blur(var(--dsniang-frost-blur,' + FROST_BLUR_DEFAULT + 'px)) saturate(1.15)!important;' +
        '}',
    )
    // 输入卡片兜底：即使 React 切会话时把 __dshui-frost-surface 类摘掉，卡片也保持玻璃。
    rules.push(
      'body.' + FROST_CLASS + ' [data-composer-card]{' +
        'background:radial-gradient(ellipse at 50% 50%,' +
        'rgba(var(--dsniang-frost-rgb,255,255,255),var(--dsniang-frost-alpha-center,0.11)) 0%,' +
        'rgba(var(--dsniang-frost-rgb,255,255,255),var(--dsniang-frost-alpha-edge,0.11)) 100%)!important;' +
        'backdrop-filter:blur(var(--dsniang-frost-blur,' + FROST_BLUR_DEFAULT + 'px)) saturate(1.15)!important;' +
        '-webkit-backdrop-filter:blur(var(--dsniang-frost-blur,' + FROST_BLUR_DEFAULT + 'px)) saturate(1.15)!important;' +
        '}',
    )
    // 长会话自动省内存：只保留输入卡毛玻璃，历史气泡与思考行动画降级。
    rules.push(
      'body.__dshui-lowmem [data-message-bubble].' + FROST_SURFACE_CLASS + ',' +
        'body.__dshui-lowmem [class*="bubble"].' + FROST_SURFACE_CLASS + ',' +
        'body.__dshui-lowmem [class*="Bubble"].' + FROST_SURFACE_CLASS + '{' +
        'backdrop-filter:none!important;-webkit-backdrop-filter:none!important;' +
        '}' +
        'body.__dshui-lowmem [data-step-process] [data-variant],' +
        'body.__dshui-lowmem [data-step-process-body] [data-variant]{' +
        'animation:none!important;transition:none!important;' +
        '}',
    )
    // 对话列宽优先按 DSH 的列宽变量收放（侧栏开合/半屏都能贴合，窄窗不撑破；同时同步 resolved 变量适配 0.3.0 @property）。
    rules.push(
      'body.' + FROST_CLASS + ' [class*="an3WzG_body"]{' +
        '--dsh-chat-content-width-resolved:var(--dsh-chat-user-width,max(680px,min(calc(var(--dsh-conversation-column-width,calc(100vw - 360px)) * .64),880px)))!important;' +
        '--dsh-chat-content-width:var(--dsh-chat-content-width-resolved)!important;' +
        '--dsh-composer-card-max-width:calc(var(--dsh-chat-content-width-resolved) + 32px)!important;' +
        '}',
    )
    rules.push(
      'body.' + FROST_CLASS + ' [data-message-bubble].' + FROST_SURFACE_CLASS + ',' +
        'body.' + FROST_CLASS + ' [class*="bubble"].' + FROST_SURFACE_CLASS + ',' +
        'body.' + FROST_CLASS + ' [class*="Bubble"].' + FROST_SURFACE_CLASS + '{' +
        'background-image:none!important;' +
        'background-color:color-mix(in srgb,var(' +
        BUBBLE_COLOR_VAR +
        ',var(--dsw-specific-bubble,#e8f0fe)) var(' +
        BUBBLE_MIX_VAR +
        ',' +
        (100 - BUBBLE_TRANSPARENCY_DEFAULT) +
        '%),transparent)!important;' +
        'backdrop-filter:blur(var(' +
        BUBBLE_BLUR_VAR +
        ',' +
        BUBBLE_BLUR_DEFAULT +
        'px)) saturate(1.15)!important;' +
        '-webkit-backdrop-filter:blur(var(' +
        BUBBLE_BLUR_VAR +
        ',' +
        BUBBLE_BLUR_DEFAULT +
        'px)) saturate(1.15)!important;' +
        '}',
    )
    // 二级面板（鲸鱼挂件那些小弹层）**单独一套参数**：白层做成**竖向渐变**
    // （顶部 97% 几乎实心、底部 83% 透出背后内容），中值 = 作者要的白层 90%。
    // 用 `background` **简写**有两个理由：① 顺手把底色一并重置成透明 —— 否则渐变会叠在
    // 实心底色上，合成后两端差不到 1.5%（等于白做）；② 静态表里不出现 `background-image`
    // 长属性（回归测试拿它当哨兵：那张全屏位图必须走内联样式，绝不能进样式表）。
    // 值是编译期常量 → 样式表依旧是静态的（铁律 2）。
    rules.push(
      'body.' + FROST_CLASS + ' .' + FROST_PANEL_CLASS + '{' +
        'background:radial-gradient(ellipse at 50% 50%,' +
        'rgba(var(--dsniang-frost-rgb,255,255,255),var(--dsniang-frost-panel-center,var(--dsniang-frost-panel-bottom,' +
        FROST_PANEL_BOTTOM +
        '))) 0%,' +
        'rgba(var(--dsniang-frost-rgb,255,255,255),var(--dsniang-frost-panel-edge,var(--dsniang-frost-panel-top,' +
        FROST_PANEL_TOP +
        '))) 100%)!important;' +
        'box-shadow:' + FROST_PANEL_SHADOW + '!important;' +
        'backdrop-filter:blur(var(--dsniang-frost-panel-blur,' +
        FROST_PANEL_BLUR +
        'px)) saturate(1.15)!important;' +
        '-webkit-backdrop-filter:blur(var(--dsniang-frost-panel-blur,' +
        FROST_PANEL_BLUR +
        'px)) saturate(1.15)!important;' +
        'z-index:' + LAYER_Z.whalePanel + '!important;' +
        '}',
    )
    // DSH 自己的二级面板：**模糊度独立一套**（0.4.0，用户要求独立滑块）。
    // 选择器（[role=dialog]/[role=menu] + 面板类）比上面的面板规则更具体 → 同为
    // !important 时以这里为准；只覆盖模糊两个属性，白层渐变与 z-index 沿用面板规则。
    rules.push(
      'body.' + FROST_CLASS + ' [role="dialog"].' + FROST_PANEL_CLASS + ',' +
        'body.' + FROST_CLASS + ' [role="menu"].' + FROST_PANEL_CLASS + '{' +
        'backdrop-filter:blur(var(--dsniang-frost-dsh-blur,' +
        FROST_DSH_BLUR_DEFAULT +
        'px)) saturate(1.15)!important;' +
        '-webkit-backdrop-filter:blur(var(--dsniang-frost-dsh-blur,' +
        FROST_DSH_BLUR_DEFAULT +
        'px)) saturate(1.15)!important;' +
        '}' +
        'body.' + FROST_CLASS + ' [data-menu-material].' + FROST_PANEL_CLASS + ',' +
        'body.' + FROST_CLASS + ' [data-install-registry].' + FROST_PANEL_CLASS + ',' +
        'body.' + FROST_CLASS + ' [class*="Luqt-a_menu"],[class*="-4LnlG_menu"].' + FROST_PANEL_CLASS + '{' +
        'backdrop-filter:blur(var(--dsniang-frost-dsh-blur,' +
        FROST_DSH_BLUR_DEFAULT +
        'px)) saturate(1.15)!important;' +
        '-webkit-backdrop-filter:blur(var(--dsniang-frost-dsh-blur,' +
        FROST_DSH_BLUR_DEFAULT +
        'px)) saturate(1.15)!important;' +
        '}' +
        // MenuSurface 自带内层 `_material` / `_material_`（position:absolute;z-index:-1）在已挂 panel 毛玻璃时清掉重复填充与双层模糊
        'body.' + FROST_CLASS + ' .' + FROST_PANEL_CLASS + ' > [class*="_material_"]{' +
        'background:transparent!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;}' +
        'body.' + FROST_CLASS + ' .' + FROST_PANEL_CLASS + ' > [class*="_material"]{' +
        'background:transparent!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;}' +
        // 二级子菜单压在一级菜单之上
        'body.' + FROST_CLASS + ' [data-submenu-layout].' + FROST_PANEL_CLASS + ',' +
        'body.' + FROST_CLASS + ' [class*="_submenu_"].' + FROST_PANEL_CLASS + '{' +
        'z-index:' + (LAYER_Z.whalePanel + 1) + '!important;}' +
        'body.' + FROST_CLASS + ' [class*="i9XceG_submenu"].' + FROST_PANEL_CLASS + '{' +
        'z-index:' + (LAYER_Z.whalePanel + 1) + '!important;}' +
        // 输入卡弹出 `/`、`@` 菜单时，临时解除输入卡 backdrop-filter，避免裁剪上方浮层的实时背景模糊
        'body.' + FROST_CLASS + ' [data-composer-card]:has([data-composer-overlay] [data-menu-material]){' +
        'backdrop-filter:none!important;-webkit-backdrop-filter:none!important;}' +
        // 门户 Tooltip / Toast 抬升到模态窗与二级菜单之上（低于 ownGui）
        'body.' + FROST_CLASS + ' [role="tooltip"][data-portal],' +
        'body.' + FROST_CLASS + ' [class*="_toast_"]{' +
        'z-index:2147483020!important;}' +
        'body.' + FROST_CLASS + ' [class*="IeL-4W_toast"],' +
        'body.' + FROST_CLASS + ' [class*="St8tea_toast"]{' +
        'z-index:2147483020!important;}' +
        // 深色主题下的玻璃高光收敛为细腻冷边，避免浅色高光过亮
        'body[data-ds-dark-theme].' + FROST_CLASS + ' .' + FROST_SURFACE_CLASS + '{' +
        'box-shadow:inset 0 0 0 1px rgba(255,255,255,.10),0 10px 30px rgba(0,0,0,.32)!important;}' +
        'body[data-ds-dark-theme].' + FROST_CLASS + ' .' + FROST_PANEL_CLASS + '{' +
        'box-shadow:inset 0 0 0 1px rgba(255,255,255,.12),0 14px 36px rgba(0,0,0,.42)!important;}',
    )
    // 二级面板打开时那层全屏变暗遮罩：实心黑太重、太平 → 改成"中心浅、四周略深"的
    // 径向渐变。同样只写 background（!important 压过鲸鱼自己的类规则），不动布局；
    // 数值是编译期常量 → 样式表依旧静态（铁律 2）。
    rules.push(
      PANEL_MASK_SELECTOR.split(',')
        .map(function (selector) {
          return 'body.' + FROST_CLASS + ' ' + selector.trim()
        })
        .join(',') +
        '{' +
        'background:radial-gradient(ellipse at center, rgba(15,23,42,var(--dsniang-panel-mask-center,' +
        PANEL_MASK_CENTER +
        ')) 0%, rgba(15,23,42,var(--dsniang-panel-mask-edge,' +
        PANEL_MASK_EDGE +
        ')) 100%)!important;' +
        'z-index:' + LAYER_Z.whaleMask + '!important;' +
        '}',
    )
    // DSH 自带的模态框（会话重命名等，0.3.3）：实测结构是
    //   `._root_o6lrb_6{position:fixed;inset:0;z-index:1000}`（body 级容器）
    //     ├ `._mask_o6lrb_18{position:absolute;backdrop-filter:var(--dsw-mask-blur)}`（只有模糊、没有变暗色）
    //     └ `._dialog_o6lrb_33[role=dialog]{position:relative;z-index:1;background:--dsw-alias-bg-layer-2}`
    // 之前只抬 dialog 自己的 z-index → 出不了 root 的叠层上下文 → 整个模态仍被壁纸染色；
    // 且 DSH 的 mask 没有变暗色 → 玻璃背后是亮底 → "和没开一样"。
    // 修法：用 `:has(> [role="dialog"])` 命中**装有 dialog 的容器**（类名是构建哈希，
    // 这个结构关系是稳定的；DSH 自己也在用 :has()，内核支持），把整个容器抬到壁纸之上，
    // 并垫上与鲸鱼遮罩同款的径向渐变（中心浅、四周略深）。
    rules.push(
      // 只匹配 body 级 portal 模态根，避免 Settings 面板内部若含 role=dialog 时把整个面板也改成半透明。
      'body.' + FROST_CLASS + ' > :has(> [role="dialog"]){' +
        'z-index:' + LAYER_Z.whaleMask + '!important;' +
        'background:radial-gradient(ellipse at center, rgba(15,23,42,var(--dsniang-panel-mask-center,' +
        PANEL_MASK_CENTER +
        ')) 0%, rgba(15,23,42,var(--dsniang-panel-mask-edge,' +
        PANEL_MASK_EDGE +
        ')) 100%)!important;}' +
        'body.' + FROST_CLASS + ' > :has(> [role="dialog"]) > [class*="_mask_"],' +
        'body.' + FROST_CLASS + ' > :has(> [role="dialog"]) > [class*="_mask_"]:after,' +
        'body.' + FROST_CLASS + ' > :has(> [role="dialog"]) > [class*="_mask"],' +
        'body.' + FROST_CLASS + ' > :has(> [role="dialog"]) > [class*="_mask"]:after{' +
        'background:transparent!important;z-index:0!important;}' +
        'body.__dshui-frost > :has(> [role="dialog"]) > [role="dialog"]{' +
        'z-index:' + LAYER_Z.whalePanel + '!important;}' +
        // DSH rc.5 SettingsRoot: overlay > mask + panel；显式处理，面板保持自身不透明/毛玻璃，不让子层透出。
        'body.' + FROST_CLASS + ' .AnXs9G_overlay{' +
        'z-index:' + LAYER_Z.whaleMask + '!important;' +
        'background:radial-gradient(ellipse at center, rgba(15,23,42,var(--dsniang-panel-mask-center,' + PANEL_MASK_CENTER + ')) 0%, rgba(15,23,42,var(--dsniang-panel-mask-edge,' + PANEL_MASK_EDGE + ')) 100%)!important;}' +
        'body.' + FROST_CLASS + ' .AnXs9G_overlay > .AnXs9G_mask{' +
        'background:transparent!important;z-index:0!important;}' +
        'body.' + FROST_CLASS + ' .AnXs9G_overlay > .AnXs9G_panel{' +
        'z-index:1!important;isolation:isolate;}' +
        // ImageLightbox 图片预览弹层（直接挂载在 body 下，内部结构 stage > mask + img + close；兼容 _19zw2_ 与 Zz70EW_*）：
        // 整层抬到纹理/背景壁纸之上，保持内部 mask 垫在 img 之下、img 与关闭键在 mask 之上，
        // 避免 mask 压在预览原图上造成变灰/变浅/模糊。
        'body:has(> #' + LAYER_ID + ') [class*="_backdrop_19zw2_"][role="dialog"],' +
        'body:has(> #' + LAYER_ID + ') [class*="Zz70EW_backdrop"][role="dialog"],' +
        'body:has(> #' + LAYER_ID + ') [role="dialog"]:has([class*="_mask_"] ~ img),' +
        'body:has(> #' + LAYER_ID + ') [role="dialog"]:has([class*="_mask"] ~ img){' +
        'z-index:' + LAYER_Z.whalePanel + '!important;background:transparent!important;' +
        'backdrop-filter:none!important;-webkit-backdrop-filter:none!important;}' +
        'body:has(> #' + LAYER_ID + ') [class*="_backdrop_19zw2_"] [class*="_mask_"],' +
        'body:has(> #' + LAYER_ID + ') [role="dialog"] [class*="_mask_"]:has(~ img){' +
        'z-index:0!important;}' +
        'body:has(> #' + LAYER_ID + ') [class*="Zz70EW_backdrop"] [class*="Zz70EW_mask"],' +
        'body:has(> #' + LAYER_ID + ') [role="dialog"] [class*="_mask"]:has(~ img){' +
        'z-index:0!important;}' +
        'body:has(> #' + LAYER_ID + ') [class*="_image_19zw2_"],' +
        'body:has(> #' + LAYER_ID + ') [class*="Zz70EW_image"],' +
        'body:has(> #' + LAYER_ID + ') [role="dialog"] [class*="_mask_"] ~ img,' +
        'body:has(> #' + LAYER_ID + ') [role="dialog"] [class*="_mask"] ~ img{' +
        'position:relative!important;z-index:1!important;opacity:1!important;filter:none!important;}' +
        'body:has(> #' + LAYER_ID + ') [class*="_close_19zw2_"],' +
        'body:has(> #' + LAYER_ID + ') [class*="Zz70EW_close"],' +
        'body:has(> #' + LAYER_ID + ') [role="dialog"] [class*="_mask_"] ~ button,' +
        'body:has(> #' + LAYER_ID + ') [role="dialog"] [class*="_mask"] ~ button{' +
        'z-index:2!important;}',
    )
    rules.push('#' + LAYER_ID + '.is-faded,#' + LAYER2_ID + '.is-faded{opacity:0 !important;}')
    // 聊天内的代码块/文件卡片（0.6.0，背景模式专属）：玻璃配方与气泡同款 ——
    // 各自原色走 `--dsniang-chat-color`（内联，值从元素计算背景抄来），透明度/模糊
    // 复用气泡的两个滑块（"这个效果" = 气泡效果）。
    rules.push(
      'body.' + FROST_CLASS + ' .' + FROST_CHAT_CLASS + '{' +
        'background-image:none!important;' +
        'background-color:color-mix(in srgb,var(' +
        CHAT_COLOR_VAR +
        ',var(--dsw-specific-code-bg,#f0f0f0)) var(' +
        CHAT_MIX_VAR +
        ',35%),transparent)!important;' +
        'backdrop-filter:blur(var(' +
        CHAT_BLUR_VAR +
        ',' +
        BUBBLE_BLUR_DEFAULT +
        'px)) saturate(1.15)!important;' +
        '-webkit-backdrop-filter:blur(var(' +
        CHAT_BLUR_VAR +
        ',' +
        BUBBLE_BLUR_DEFAULT +
        'px)) saturate(1.15)!important;' +
        '}' +
        // 真实 DSH 使用 --dsw-alias-markdown-code-block / --dsw-alias-bg-layer-2（无 --dsw-specific-code-bg）；
        // 外层卡片自身背景若为 transparent 时，用主题 token 兜底，避免深色模式下落回 #f0f0f0 亮灰。
        'body.' +
        FROST_CLASS +
        ' [data-code-wrap].' +
        FROST_CHAT_CLASS +
        ',body.' +
        FROST_CLASS +
        ' .md-code-block.' +
        FROST_CHAT_CLASS +
        '{background-color:color-mix(in srgb,var(' +
        CHAT_COLOR_VAR +
        ',var(--dsw-alias-markdown-code-block,#f0f0f0)) var(' +
        CHAT_MIX_VAR +
        ',35%),transparent)!important;}' +
        'body.' +
        FROST_CLASS +
        ' [data-presented-file].' +
        FROST_CHAT_CLASS +
        '{background-color:color-mix(in srgb,var(' +
        CHAT_COLOR_VAR +
        ',var(--deliverable-fill,var(--dsw-alias-bg-layer-2,#f5f6f8))) var(' +
        CHAT_MIX_VAR +
        ',35%),transparent)!important;}' +
        'body[data-ds-dark-theme].' +
        FROST_CLASS +
        ' [data-code-wrap].' +
        FROST_CHAT_CLASS +
        ',body[data-ds-dark-theme].' +
        FROST_CLASS +
        ' .md-code-block.' +
        FROST_CHAT_CLASS +
        '{background-color:color-mix(in srgb,var(' +
        CHAT_COLOR_VAR +
        ',var(--dsw-alias-markdown-code-block,#1f2128)) var(' +
        CHAT_MIX_VAR +
        ',35%),transparent)!important;}' +
        'body[data-ds-dark-theme].' +
        FROST_CLASS +
        ' [data-presented-file].' +
        FROST_CHAT_CLASS +
        '{background-color:color-mix(in srgb,var(' +
        CHAT_COLOR_VAR +
        ',var(--dsw-alias-bg-layer-2,#262830)) var(' +
        CHAT_MIX_VAR +
        ',35%),transparent)!important;}',
    )
    // 代码块是"套娃"结构（0.6.1）：外层卡片之下 `pre` 又刷了一遍代码块底色、顶部
    // banner 刷了标题条底色、banner 的 sticky 外壳刷了页面底色 —— 三层不透明底把外层
    // 玻璃整块盖住，所以之前"看不到代码块有毛玻璃"。这里把内层底色清掉（只清标记过的
    // 卡片内部，不标记就一点影响都没有），玻璃才透得出来。
    // 外壳用"后代 + `:has(> banner)`"而不是 `>` 直接子代：DSH 现在把 `.bannerWrap` 直接
    // 放在卡片里，但哪天中间插一层包装（滚动容器之类），`>` 就会静默失配、玻璃又被盖住。
    // 放宽到后代不会误伤 —— 只有"直接包着标题条的容器"才匹配得上。
    rules.push(
      'body.' +
        FROST_CLASS +
        ' .' +
        FROST_CHAT_CLASS +
        ' :where(pre,[data-code-block-content]),' +
        'body.' +
        FROST_CLASS +
        ' .' +
        FROST_CHAT_CLASS +
        ' :has(> [data-code-block-banner]){' +
        'background:transparent!important;' +
        '}',
    )
    // 顶部标题条（sticky，`data-code-block-banner`）：**同一套配方**（同色 + 同一个透明度/模糊
    // 滑块）—— 用户要的"标签也一起生成气泡"。它嵌在卡片玻璃里，两层透明叠加后约 80% 实，
    // 所以标签文字依然清楚；同时它的 backdrop-filter 把从下面滚过去的代码糊开，不会叠字。
    rules.push(
      'body.' +
        FROST_CLASS +
        ' .' +
        FROST_CHAT_CLASS +
        ' [data-code-block-banner]{' +
        'background:color-mix(in srgb,var(' +
        CHAT_COLOR_VAR +
        ",var(--dsw-alias-markdown-code-block,#f9fafb)) var(" +
        CHAT_MIX_VAR +
        ',' +
        (100 - BUBBLE_TRANSPARENCY_DEFAULT) +
        '%),transparent)!important;' +
        'backdrop-filter:blur(var(' +
        CHAT_BLUR_VAR +
        ',' +
        BUBBLE_BLUR_DEFAULT +
        'px)) saturate(1.15)!important;' +
        '-webkit-backdrop-filter:blur(var(' +
        CHAT_BLUR_VAR +
        ',' +
        BUBBLE_BLUR_DEFAULT +
        'px)) saturate(1.15)!important;' +
        '}',
    )
    rules.push('@media print{#' + LAYER_ID + ',#' + LAYER2_ID + '{display:none !important;}}')
    // 深色与毛玻璃兜底：自家 GUI（胶囊 / 分区控制面板 / 诊断）在开启毛玻璃时同步呈现半透磨砂视效。
    rules.push('body[data-ds-dark-theme] #' + PILL_ID + '{background:rgba(17,18,20,.76)!important;color:#f5f7fa!important;border-color:rgba(255,255,255,.18)!important;box-shadow:0 2px 12px rgba(0,0,0,.45)!important;backdrop-filter:blur(12px) saturate(1.25)!important;-webkit-backdrop-filter:blur(12px) saturate(1.25)!important;}')
    rules.push('body[data-ds-dark-theme] #' + PILL_ID + ' .__dshui-pill-text{color:#f5f7fa!important;}')
    rules.push(
      'body.' + FROST_CLASS + ' #' + SWITCHER_ID + '{' +
        'background-color:rgba(248,250,254,.54)!important;' +
        'background-image:linear-gradient(180deg,rgba(255,255,255,calc(.34 + (var(--dsniang-frost-panel-top,.5) * .22))) 0%,rgba(245,247,252,calc(.42 + (var(--dsniang-frost-panel-bottom,.83) * .20))) 100%)!important;' +
        'border-color:rgba(255,255,255,.68)!important;' +
        'box-shadow:inset 0 1px 0 rgba(255,255,255,.88),0 16px 42px rgba(15,23,42,.18)!important;' +
        'backdrop-filter:blur(max(10px,var(--dsniang-frost-dsh-blur,' + FROST_DSH_BLUR_DEFAULT + 'px))) saturate(1.45)!important;' +
        '-webkit-backdrop-filter:blur(max(10px,var(--dsniang-frost-dsh-blur,' + FROST_DSH_BLUR_DEFAULT + 'px))) saturate(1.45)!important;' +
        '}',
    )
    rules.push('body[data-ds-dark-theme] #' + SWITCHER_ID + '{background:rgba(17,18,20,.92)!important;color:#f5f7fa!important;border-color:rgba(255,255,255,.18)!important;}')
    rules.push(
      'body[data-ds-dark-theme].' + FROST_CLASS + ' #' + SWITCHER_ID + '{' +
        'background-color:rgba(18,20,26,.58)!important;' +
        'background-image:linear-gradient(180deg,rgba(28,32,42,calc(.38 + (var(--dsniang-frost-panel-top,.5) * .22))) 0%,rgba(16,18,24,calc(.48 + (var(--dsniang-frost-panel-bottom,.83) * .22))) 100%)!important;' +
        'border-color:rgba(255,255,255,.16)!important;' +
        'box-shadow:inset 0 1px 0 rgba(255,255,255,.12),0 16px 44px rgba(0,0,0,.55)!important;' +
        'backdrop-filter:blur(max(10px,var(--dsniang-frost-dsh-blur,' + FROST_DSH_BLUR_DEFAULT + 'px))) saturate(1.45)!important;' +
        '-webkit-backdrop-filter:blur(max(10px,var(--dsniang-frost-dsh-blur,' + FROST_DSH_BLUR_DEFAULT + 'px))) saturate(1.45)!important;' +
        '}',
    )
    rules.push('body[data-ds-dark-theme] #' + SWITCHER_ID + ' button{color:#f5f7fa;}')
    rules.push('body[data-ds-dark-theme] #' + SWITCHER_ID + ' select{background:rgba(28,31,38,.72)!important;color:#f5f7fa!important;border-color:rgba(255,255,255,.18)!important;}')
    rules.push('#' + SWITCHER_ID + ' .__dshui-section{background:rgba(255,255,255,.34);border:1px solid rgba(15,23,42,.08);}')
    rules.push('body[data-ds-dark-theme] #' + SWITCHER_ID + ' .__dshui-section{background:rgba(255,255,255,.05);border-color:rgba(255,255,255,.09);}')
    rules.push('body[data-ds-dark-theme] #' + DIAG_ID + '{background:rgba(17,18,20,.84)!important;color:#f5f7fa!important;border-color:rgba(255,255,255,.18)!important;backdrop-filter:blur(14px) saturate(1.2)!important;-webkit-backdrop-filter:blur(14px) saturate(1.2)!important;}')
    // 方案 A：单页下钻菜单平铺展开时的左侧一级镜像面板
    rules.push(
      '#' + CASCADE_MIRROR_ID + '{' +
        'position:fixed;z-index:2147483012;box-sizing:border-box;padding:4px;border-radius:12px;' +
        'background:rgba(255,255,255,.82);color:var(--dsw-alias-label-primary,#1f2329);' +
        'border:1px solid rgba(15,23,42,.10);box-shadow:0 8px 28px rgba(15,23,42,.14);' +
        'backdrop-filter:blur(max(12px,var(--dsniang-frost-dsh-blur,' + FROST_DSH_BLUR_DEFAULT + 'px))) saturate(1.4);' +
        '-webkit-backdrop-filter:blur(max(12px,var(--dsniang-frost-dsh-blur,' + FROST_DSH_BLUR_DEFAULT + 'px))) saturate(1.4);' +
        'display:flex;flex-direction:column;gap:2px;user-select:none;' +
      '}' +
      'body[data-ds-dark-theme] #' + CASCADE_MIRROR_ID + '{' +
        'background:rgba(26,29,36,.84);color:var(--dsw-alias-label-primary,#f5f7fa);' +
        'border-color:rgba(255,255,255,.14);box-shadow:0 12px 32px rgba(0,0,0,.48);' +
      '}' +
      '#' + CASCADE_MIRROR_ID + ' [data-cascade-row]{' +
        'position:relative;width:100%;cursor:pointer;border-radius:8px;transition:background-color 110ms var(--dshui-ease,ease);' +
      '}' +
      '#' + CASCADE_MIRROR_ID + ' [data-cascade-row]:hover,' +
      '#' + CASCADE_MIRROR_ID + ' [data-cascade-row][data-cascade-active="1"]{' +
        'background:rgba(38,49,72,.09)!important;' +
      '}' +
      'body[data-ds-dark-theme] #' + CASCADE_MIRROR_ID + ' [data-cascade-row]:hover,' +
      'body[data-ds-dark-theme] #' + CASCADE_MIRROR_ID + ' [data-cascade-row][data-cascade-active="1"]{' +
        'background:rgba(255,255,255,.12)!important;' +
      '}' +
      '[data-dshui-cascade-side="1"]{z-index:2147483013!important;}',
    )
    // 按钮/交互项悬停（pre-select）统一：插件开启壁纸或毛玻璃后，把 DSH 各处混用的
    // solid/floating/card-fill/bg-layer-*/未定义 fill-l1 悬停统一到同一档半透深浅。
    rules.push(
      'html:has(body.' + BACKDROP_CLASS + '),html:has(body.' + FROST_CLASS + '),body.' + BACKDROP_CLASS + ',body.' + FROST_CLASS + '{' +
        '--dsw-alias-interactive-bg-hover:rgba(38,49,72,.08);' +
        '--dsw-alias-interactive-bg-hover-solid:rgba(38,49,72,.08);' +
        '--dsw-alias-button-floating-hover:rgba(38,49,72,.08);' +
        '--dsw-alias-card-fill-hover:rgba(38,49,72,.08);' +
        '--dsw-alias-turn-trigger-bg-hover:rgba(38,49,72,.08);' +
        '--dsw-alias-fill-l1:rgba(38,49,72,.08);' +
        '--dsw-alias-interactive-bg-active:rgba(38,49,72,.12);' +
        '--dsw-alias-interactive-bg-hover-accent:rgba(38,49,72,.14);' +
        '--dsw-alias-button-ghost-active-hover:rgba(38,49,72,.14);' +
        '}' +
        'html:has(body[data-ds-dark-theme].' + BACKDROP_CLASS + '),html:has(body[data-ds-dark-theme].' + FROST_CLASS + '),body[data-ds-dark-theme].' + BACKDROP_CLASS + ',body[data-ds-dark-theme].' + FROST_CLASS + '{' +
        '--dsw-alias-interactive-bg-hover:rgba(255,255,255,.10);' +
        '--dsw-alias-interactive-bg-hover-solid:rgba(255,255,255,.10);' +
        '--dsw-alias-button-floating-hover:rgba(255,255,255,.10);' +
        '--dsw-alias-card-fill-hover:rgba(255,255,255,.10);' +
        '--dsw-alias-turn-trigger-bg-hover:rgba(255,255,255,.10);' +
        '--dsw-alias-fill-l1:rgba(255,255,255,.10);' +
        '--dsw-alias-interactive-bg-active:rgba(255,255,255,.14);' +
        '--dsw-alias-interactive-bg-hover-accent:rgba(255,255,255,.18);' +
        '--dsw-alias-button-ghost-active-hover:rgba(255,255,255,.18);' +
        '}' +
        '@media (hover:hover){' +
        'body.' + BACKDROP_CLASS + ' button[class*="_iconButton"]:not(:disabled):not([class*="_primary"]):not([class*="Danger"]):not([aria-pressed="true"]):not([aria-selected="true"]):not([aria-current="page"]):hover,' +
        'body.' + FROST_CLASS + ' button[class*="_iconButton"]:not(:disabled):not([class*="_primary"]):not([class*="Danger"]):not([aria-pressed="true"]):not([aria-selected="true"]):not([aria-current="page"]):hover,' +
        'body.' + BACKDROP_CLASS + ' [class*="_wizardClose"]:hover,body.' + FROST_CLASS + ' [class*="_wizardClose"]:hover,' +
        'body.' + BACKDROP_CLASS + ' [class*="_helpButton"]:hover,body.' + FROST_CLASS + ' [class*="_helpButton"]:hover,' +
        'body.' + BACKDROP_CLASS + ' [class*="_iconAction"]:hover,body.' + FROST_CLASS + ' [class*="_iconAction"]:hover,' +
        'body.' + BACKDROP_CLASS + ' [class*="_textAction"]:hover,body.' + FROST_CLASS + ' [class*="_textAction"]:hover,' +
        'body.' + BACKDROP_CLASS + ' [class*="_ruleIntervalArrow"]:not(:disabled):hover,body.' + FROST_CLASS + ' [class*="_ruleIntervalArrow"]:not(:disabled):hover{' +
        'background:var(--dsw-alias-interactive-bg-hover)!important;' +
        '}' +
        '#' + SWITCHER_ID + ' button:not(:disabled):not([data-dshui-active="1"]):hover{' +
        'background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.08))!important;' +
        '}' +
        '#' + SWITCHER_ID + ' button:not(:disabled)[data-dshui-active="1"]:hover{' +
        'opacity:.86!important;' +
        '}' +
        '#' + PILL_ID + ':hover{' +
        'background:rgba(242,245,252,.84)!important;' +
        '}' +
        'body[data-ds-dark-theme] #' + PILL_ID + ':hover{' +
        'background:rgba(36,38,44,.84)!important;' +
        '}' +
        '}',
    )
    // 纹理模式「AI 思考过程视效」（0.8.5）：整段助手回复 + 每一行思维链都加左侧细线 + 淡渐变；
    // 不包卡片、不加内边距 → 零布局。
    rules.push(
      'body.' + AI_FX_CLASS + ' ' + AI_REPLY_SELECTOR + '{' +
        'background-image:linear-gradient(90deg,rgba(57,100,254,.055) 0%,rgba(57,100,254,0) 34%)!important;' +
        'box-shadow:inset 2px 0 0 rgba(57,100,254,.5)!important;' +
        '}',
    )
    // 每一行「思维链」步骤行（DSH step-process / turn-process 多属性兜底）同样加左侧细线 + 渐变
    rules.push(
      aiStepCss('body.' + AI_FX_CLASS) + '{' +
        'background-image:linear-gradient(90deg,rgba(57,100,254,.06) 0%,rgba(57,100,254,0) 44%)!important;' +
        'box-shadow:inset 2px 0 0 rgba(57,100,254,.5)!important;' +
        '}',
    )
    // 新行从左侧滑入：默认就播（不再要求动效总开关）；系统「减弱动态」由媒体查询关闭，窗口失焦时暂停。
    // 关键帧只做 8px 位移 + 极轻的 .92 → 1 透明度：即使动画被暂停/重播，文字也不会发虚看不清。
    rules.push(
      '@media (prefers-reduced-motion: no-preference){body.' + AI_FX_CLASS + ' .' + AI_FRESH_CLASS + '{' +
        'animation:__dshui-ai-line-in .3s cubic-bezier(0.33,1,0.68,1)!important;' +
        '}}',
    )
    rules.push('@media (prefers-reduced-motion: no-preference){body.' + MOTION_PAUSED_CLASS + ' .' + AI_FRESH_CLASS + '{animation-play-state:paused!important;}}')
    // 新行从插入到动画开始之间，先隐藏蓝条纹/渐变，避免“先出现一条静止的线”。
    rules.push('body.' + AI_FX_CLASS + ' [data-variant].' + AI_PENDING_CLASS + '{background-image:none!important;box-shadow:none!important;}')
    rules.push('@keyframes __dshui-ai-line-in{from{opacity:.4;transform:translateX(-8px)}to{opacity:1;transform:none}}')
    // 文件修改统计 +xx / -xx：DSH 原生只在 hover/展开时上色；
    // 这里保持常显，类名带构建哈希，所以用属性子串选择（diffAdded/diffRemoved）。
    rules.push(
      '[class*="diffAdded"]{color:var(--dsw-alias-state-success-primary,#01a241)!important;}' +
        '[class*="diffRemoved"]{color:var(--dsw-alias-state-error-primary,#ba2723)!important;}',
    )
    // 注：思维链配色（橘黄/红）已按用户反馈移除 —— 思考区域保持 DSH 原样，不再覆盖颜色。
    // 下面只保留方块光标的样式。
    // 纹理模式「气泡视觉」（0.8.5）：顶部高光 + 1px 内高光 + 柔和投影；
    // 只写 background-image / box-shadow（不改底色、字色、尺寸与边框宽度 → 零布局）。
    rules.push(
      'body.' + BUBBLE_FX_CLASS + ' [data-message-bubble].' + FROST_SURFACE_CLASS + ',' +
        'body.' + BUBBLE_FX_CLASS + ' [class*="bubble"].' + FROST_SURFACE_CLASS + ',' +
        'body.' + BUBBLE_FX_CLASS + ' [class*="Bubble"].' + FROST_SURFACE_CLASS + '{' +
        'background-image:linear-gradient(180deg,rgba(255,255,255,.34) 0%,rgba(255,255,255,0) 62%)!important;' +
        'box-shadow:inset 0 0 0 1px rgba(255,255,255,.55),inset 0 1px 0 rgba(255,255,255,.45),' +
        '0 4px 12px rgba(17,18,20,.08),0 12px 28px rgba(17,18,20,.07)!important;' +
        '}',
    )
    // 输入卡片（[data-composer-card]）也加同一层质感：保留原本的径向玻璃渐变，叠一层顶部高光 + 同样的投影。
    rules.push(
      'body.' + BUBBLE_FX_CLASS + ' [data-composer-card].' + FROST_SURFACE_CLASS + '{' +
        'background-image:' +
        'radial-gradient(ellipse at 50% 50%,rgba(var(--dsniang-frost-rgb,255,255,255),var(--dsniang-frost-alpha-center,0.11)) 0%,rgba(var(--dsniang-frost-rgb,255,255,255),var(--dsniang-frost-alpha-edge,0.11)) 100%),' +
        'linear-gradient(180deg,rgba(255,255,255,.50) 0%,rgba(255,255,255,0) 72%)!important;' +
        'box-shadow:inset 0 0 0 1px rgba(255,255,255,.7),inset 0 2px 0 rgba(255,255,255,.55),' +
        'inset 0 -14px 30px rgba(255,255,255,.12),0 6px 18px rgba(17,18,20,.12),0 18px 40px rgba(17,18,20,.10)!important;' +
        'backdrop-filter:blur(calc(var(--dsniang-frost-blur,4px) + 2px)) saturate(1.35)!important;' +
        '-webkit-backdrop-filter:blur(calc(var(--dsniang-frost-blur,4px) + 2px)) saturate(1.35)!important;' +
        '}',
    )
    // 0.9.9-6：撤销 0.9.5 的"关掉输入卡片 backdrop-filter"防闪规则（用户反馈「对话框背景模糊没了」）。
    // 当初那条是为修"鼠标移到发送键，输入区/整页闪一下"；但 0.9.7-1 起发送键已是
    // pointer-events:none + transition:none（hover 根本不触发重绘），触发条件已不存在，
    // 所以模糊可以安全回来 —— 卡片重新走上面那条主表面规则（含 bubblefx 的强化版本）。
    // 发送键的 background-color 0.1s 过渡让父层在部分 GPU 组合下重新合成；
    // 去掉过渡，并避免 will-change 把按钮单独提层导致 hover 时层抖动。
    rules.push(
      '[aria-label="发送消息"],[aria-label="Send message"],' +
        '[data-composer-card] button[class*="_primary"],' +
        '[data-composer-card] button[aria-label="排队发送"],' +
        '[data-composer-card] button[aria-label="插话发送"]{' +
        'transition:none!important;' +
        '}',
    )
    // 稳定隐藏原生发送/停止主按钮：不依赖会变化的 aria-label，避免发送或生成切换瞬间露头。
    rules.push(
      '[data-composer-card] button[class*="_primary"],' +
        '[data-composer-card] button[aria-label="发送消息"],' +
        '[data-composer-card] button[aria-label="Send message"],' +
        '[data-composer-card] button[aria-label="停止生成"],' +
        '[data-composer-card] button[aria-label="Stop generating"],' +
        '[data-composer-card] button[aria-label="排队发送"],' +
        '[data-composer-card] button[aria-label="插话发送"]{' +
        'visibility:hidden!important;pointer-events:none!important;' +
        '}',
    )
    // 高可见性焦点/鼠标点击轮廓浮层（黑色主框 + 向外向内柔和淡化阴影）：
    // 轮廓比目标外扩 FOCUS_RING_PAD(5px)，留下清晰留白，并在亮起后柔和淡出，绝不抢占按钮自身阴影。
    rules.push(
      'body.' +
        FOCUS_RING_CLASS +
        ' *:focus:not([data-composer-input]):not([contenteditable="true"]),' +
        'body.' +
        FOCUS_RING_CLASS +
        ' *:focus-visible:not([data-composer-input]):not([contenteditable="true"]){' +
        '}' +
        '#' +
        FOCUS_RING_BOX_ID +
        '{' +
        'position:fixed;display:none;pointer-events:none;box-sizing:border-box;' +
        'background:transparent;margin:0;padding:0;z-index:2147483015;' +
        'border:1.5px solid rgba(17,17,17,.92);' +
        'box-shadow:0 0 8px 1px rgba(0,0,0,.34),0 0 18px 2px rgba(0,0,0,.14),' +
        'inset 0 0 7px 1px rgba(0,0,0,.24),inset 0 0 14px 1px rgba(0,0,0,.10);' +
        'transform-origin:center center;will-change:opacity,transform;' +
        '}' +
        'body[data-ds-dark-theme] #' +
        FOCUS_RING_BOX_ID +
        '{' +
        'border-color:rgba(10,10,12,.96);' +
        'box-shadow:0 0 0 1px rgba(255,255,255,.28),0 0 10px 2px rgba(0,0,0,.65),0 0 20px 3px rgba(0,0,0,.32),' +
        'inset 0 0 8px 1px rgba(0,0,0,.45),inset 0 0 16px 2px rgba(0,0,0,.20);' +
        '}',
    )
    // 发送键 hover 不再换底色：只精确匹配真正的发送 <button>，绝不用宽泛的
    // [aria-label*="发送"]（否则会误伤「待发送附件」轨道和「插话发送…」输入框导致出现整行蓝条）。
    rules.push(
      'button[aria-label="发送消息"]:hover:not(:disabled),button[aria-label="Send message"]:hover:not(:disabled),' +
        '[data-composer-card] button[class*="_primary"]:hover:not(:disabled),' +
        '[data-composer-card] button[aria-label="发送消息"]:hover:not(:disabled),' +
        '[data-composer-card] button[aria-label="Send message"]:hover:not(:disabled),' +
        '[data-composer-card] button[aria-label="排队发送"]:hover:not(:disabled),' +
        '[data-composer-card] button[aria-label="插话发送"]:hover:not(:disabled){' +
        'background:var(--dsw-alias-button-info-fill,#4d6bfe)!important;' +
        '}',
    )
    // 方块光标：原生 caret 透明，由 #__dshui-caret 叠一个闪烁小方格（颜色 = 开屏首屏 accent；
    // 只在插件激活（style 表在）且获得了支持的选区 API 时启用，失败则保留原生光标）
    rules.push(
      'body.__dshui-caret-on [data-composer-input]{' +
        'caret-color:transparent!important;' +
        '}' +
        '#' + CARET_ID + '{' +
        'position:fixed;display:none;width:8px;min-width:2px;height:18px;box-sizing:border-box;' +
        'background:color-mix(in srgb,var(--dshui-caret-color,#3964fe) var(--dshui-caret-alpha,55%),transparent);' +
        'border:1px solid color-mix(in srgb,var(--dshui-caret-color,#3964fe) 70%,transparent);' +
        'border-radius:2px;z-index:2147483004;pointer-events:none;' +
        'box-shadow:0 0 var(--dshui-caret-blur,' + CARET_BLUR_DEFAULT + 'px) color-mix(in srgb,var(--dshui-caret-color,#3964fe) 35%,transparent),' +
        'inset 0 0 calc(var(--dshui-caret-blur,' + CARET_BLUR_DEFAULT + 'px) * .5) rgba(255,255,255,.28);' +
        'backdrop-filter:blur(calc(var(--dshui-caret-blur,' + CARET_BLUR_DEFAULT + 'px) * .2)) saturate(1.2);' +
        '-webkit-backdrop-filter:blur(calc(var(--dshui-caret-blur,' + CARET_BLUR_DEFAULT + 'px) * .2)) saturate(1.2);' +
        'animation:__dshui-caret-blink 1.2s steps(1) infinite;' +
        '}' +
        '@keyframes __dshui-caret-blink{50%{opacity:0;}}'
    )
    // ── 动效令牌落地（v1.2.3-rc.1，参考 ui-moments）──────────────────────────
    // 1) 自家按钮统一按压反馈：hover .91 / active .78，45ms 快落（只动 opacity，不碰布局）。
    // 2) 控制面板首次打开：只让三个分区块（纯色半透明、**不带 backdrop-filter**）错峰上浮；
    //    毛玻璃外壳本身不参与逐帧 transform/opacity —— 对 backdrop-filter 节点做逐帧变换/缩放
    //    会每帧重算模糊区域，是低配机开关面板瞬时掉帧的根因（轻量模式会改用纯 opacity 错峰淡入）。
    // 3) 开屏后欢迎卡片：三行文字错峰上浮。
    // 4) 轻量模式：不删动效，统一降级为纯 opacity 错峰淡入淡出（间隔 90ms）；系统「减弱动态效果」仍全部归零。
    // 所有入场动画只在 body.__dshui-motion-on 下跑：总开关关 / 减弱动态 / 失焦都不播。
    var hostSwitch = 'button[role="switch"][aria-checked]:not([data-dshui-ink])'
    rules.push(
      '@keyframes __dshui-rise-in{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}' +
        '@keyframes __dshui-welcome-line{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}' +
        'body.' + MOTION_ON_CLASS + ' #' + SWITCHER_ID + '.__dshui-enter>.__dshui-section{animation:__dshui-rise-in .36s var(--dshui-spring,ease) both;}' +
        'body.' + MOTION_ON_CLASS + ' #' + SWITCHER_ID + '.__dshui-enter>.__dshui-section:nth-child(3){animation-delay:45ms;}' +
        'body.' + MOTION_ON_CLASS + ' #' + SWITCHER_ID + '.__dshui-enter>.__dshui-section:nth-child(4){animation-delay:90ms;}' +
        'body.' + MOTION_ON_CLASS + ' #__dshui-welcome>div{animation:__dshui-welcome-line .42s var(--dshui-spring,ease) both;}' +
        'body.' + MOTION_ON_CLASS + ' #__dshui-welcome>div:nth-child(2){animation-delay:45ms;}' +
        'body.' + MOTION_ON_CLASS + ' #__dshui-welcome>div:nth-child(3){animation-delay:90ms;}' +
        // 按压反馈只作用于插件自己的按钮（面板 / 诊断 / 胶囊），绝不碰宿主按钮
        '#' + SWITCHER_ID + ' button:not(:disabled):active,#' + DIAG_ID + ' button:not(:disabled):active,#' + PILL_ID + ':active{opacity:.78!important;}' +
        '#' + DIAG_ID + ' button:not(:disabled){transition:opacity var(--dshui-press-ms,45ms) var(--dshui-press-ease,ease);}' +
        '@media (hover:hover){' +
        '#' + SWITCHER_ID + ' button:not(:disabled):hover,#' + DIAG_ID + ' button:not(:disabled):hover{opacity:.91;}' +
        '}' +
        // 轻量模式（性能分级）：不删动效 —— 统一降级为「纯 opacity 淡入淡出 + 90ms 错峰」（只走合成器，不重绘模糊、不做位移/裁剪/墨点）
        '@keyframes __dshui-lite-fade-in{from{opacity:0}to{opacity:1}}' +
        '@keyframes __dshui-lite-fade-out{from{opacity:1}to{opacity:0}}' +
        // ① 面板三个分区：错峰 0 / 90 / 180ms 纯淡入（不再上浮）
        'body.' + MOTION_LITE_CLASS + ' #' + SWITCHER_ID + '.__dshui-enter>.__dshui-section{animation:__dshui-lite-fade-in .3s ease both!important;}' +
        'body.' + MOTION_LITE_CLASS + ' #' + SWITCHER_ID + '.__dshui-enter>.__dshui-section:nth-child(3){animation-delay:90ms!important;}' +
        'body.' + MOTION_LITE_CLASS + ' #' + SWITCHER_ID + '.__dshui-enter>.__dshui-section:nth-child(4){animation-delay:180ms!important;}' +
        // ② 欢迎卡片三行：错峰 0 / 90 / 180ms 纯淡入（不再上浮）
        'body.' + MOTION_LITE_CLASS + ' #__dshui-welcome>div{animation:__dshui-lite-fade-in .32s ease both!important;}' +
        'body.' + MOTION_LITE_CLASS + ' #__dshui-welcome>div:nth-child(2){animation-delay:90ms!important;}' +
        'body.' + MOTION_LITE_CLASS + ' #__dshui-welcome>div:nth-child(3){animation-delay:180ms!important;}' +
        // ③ 面板 Ink Switch：墨色层由 clip-path 改为 opacity 淡入 / 淡出，滑块直接落位，墨滴与墨点不播动画
        'body.' + MOTION_LITE_CLASS + ' button[data-dshui-ink] .__dshui-ink-fill{clip-path:none!important;opacity:0;transition:opacity .28s ease!important;}' +
        'body.' + MOTION_LITE_CLASS + ' button[data-dshui-ink][aria-checked="true"] .__dshui-ink-fill{clip-path:none!important;opacity:1;}' +
        'body.' + MOTION_LITE_CLASS + ' button[data-dshui-ink][data-ink-from="off"][aria-checked="true"] .__dshui-ink-fill{animation:__dshui-lite-fade-in .3s ease both!important;}' +
        'body.' + MOTION_LITE_CLASS + ' button[data-dshui-ink][data-ink-from="on"][aria-checked="false"] .__dshui-ink-fill{animation:__dshui-lite-fade-out .3s ease both!important;}' +
        'body.' + MOTION_LITE_CLASS + ' button[data-dshui-ink] .__dshui-ink-knob,body.' + MOTION_LITE_CLASS + ' button[data-dshui-ink] .__dshui-ink-knob::after,body.' + MOTION_LITE_CLASS + ' button[data-dshui-ink] .__dshui-ink-splash i{animation:none!important;transition:none!important;}' +
        // ④ DSH 本体开关：墨水层改 opacity 淡入淡出（同一节点上 aria-checked 变化即触发过渡），滑块直接落位，墨滴不播动画
        'body.' + MOTION_LITE_CLASS + ' ' + hostSwitch + '::before{clip-path:none!important;opacity:0;transition:opacity .28s ease!important;}' +
        'body.' + MOTION_LITE_CLASS + ' button[role="switch"][aria-checked="true"]:not([data-dshui-ink])::before{clip-path:none!important;opacity:1;}' +
        'body.' + MOTION_LITE_CLASS + ' ' + hostSwitch + '>span,body.' + MOTION_LITE_CLASS + ' ' + hostSwitch + '>span::after{animation:none!important;transition:none!important;}' +
        'body.' + MOTION_LITE_CLASS + ' ' + hostSwitch + '>span::after{scale:0!important;}' +
        'body.' + MOTION_LITE_CLASS + ' ' + hostSwitch + '::after{animation:none!important;opacity:0!important;}' +
        // 系统「减弱动态效果」：不再是“全归零”。参考 Astryx 层动效策略 —— 退化为 90ms 纯 opacity 淡入淡出，
        // 保留状态变化可感知；位移 / 缩放 / 裁剪 / 闪烁一律停掉。
        '@media (prefers-reduced-motion: reduce){' +
        '#' + SWITCHER_ID + ',#' + SWITCHER_ID + ' *,#' + SWITCHER_ID + ' *::before,#' + SWITCHER_ID + ' *::after,#' + DIAG_ID + ',#' + DIAG_ID + ' *,#' + PILL_ID + ',#__dshui-welcome,#__dshui-welcome *,#' + CARET_ID + ',' +
        hostSwitch + ',' + hostSwitch + ' *,' + hostSwitch + '::before,' + hostSwitch + '::after,' + hostSwitch + '>span::after' +
        '{transition-duration:90ms!important;transition-delay:0s!important;transition-property:opacity!important;animation:none!important;}' +
        // 面板分区 / 欢迎卡片 / 级联镜像行：只保留 90ms 纯淡入（不位移、不缩放、不错峰）
        '#' + SWITCHER_ID + '.__dshui-enter>.__dshui-section{animation:__dshui-soft-in 90ms linear both!important;}' +
        '#__dshui-welcome>div{animation:__dshui-soft-in 90ms linear both!important;animation-delay:0s!important;}' +
        '#' + CASCADE_MIRROR_ID + '.__dshui-cascade-enter [data-cascade-row]{animation:__dshui-soft-in 90ms linear both!important;animation-delay:0s!important;}' +
        // 墨滴开关的墨色层：退化为 opacity 淡入淡出（滑块直接落位、墨点/压扁不播）
        '#' + SWITCHER_ID + ' button[data-dshui-ink] .__dshui-ink-fill{clip-path:none!important;opacity:0;transition:opacity 90ms linear!important;}' +
        '#' + SWITCHER_ID + ' button[data-dshui-ink][aria-checked="true"] .__dshui-ink-fill{clip-path:none!important;opacity:1;}' +
        '#' + SWITCHER_ID + ' button[data-dshui-ink][data-ink-from] .__dshui-ink-fill{animation:__dshui-soft-in 90ms linear both!important;}' +
        hostSwitch + '::before{clip-path:none!important;opacity:0;transition:opacity 90ms linear!important;}' +
        'button[role="switch"][aria-checked="true"]:not([data-dshui-ink])::before{clip-path:none!important;opacity:1;}' +
        '}',
    )

    // ── 二轮动效参考（v1.2.3-rc.1）：方向感知入场 / 整块分段控件 / 滑块反馈 / 复制成功环 ──
    rules.push(
      // 关键帧：纯淡入（减弱动态 / 轻量共用）、级联镜像方向入场、壁纸选中落位、步骤节点弹起（无 WAAPI 兜底）
      '@keyframes __dshui-soft-in{from{opacity:0}to{opacity:1}}' +
        '@keyframes __dshui-cascade-in{from{opacity:0;transform:translateX(8px)}to{opacity:1;transform:none}}' +
        '@keyframes __dshui-pick-arrive{0%{transform:scale(1.08)}60%{transform:scale(.97)}100%{transform:scale(1)}}' +
        '@keyframes __dshui-step-pop{0%{transform:scale(1)}38%{transform:scale(1.28)}68%{transform:scale(.96)}100%{transform:scale(1)}}' +
        // ① 级联镜像面板：从原菜单一侧滑入 8px + 淡入，行级 18ms 错峰（233ms / ease-standard；参考 Astryx layerAnimations）
        'body.' + MOTION_ON_CLASS + ' #' + CASCADE_MIRROR_ID + '.__dshui-cascade-enter [data-cascade-row]{animation:__dshui-cascade-in 233ms ' + SEG_LENS_EASE + ' both;animation-delay:calc(var(--dshui-i,0) * 18ms);}' +
        'body.' + MOTION_LITE_CLASS + ' #' + CASCADE_MIRROR_ID + '.__dshui-cascade-enter [data-cascade-row]{animation:__dshui-lite-fade-in .28s ease both!important;animation-delay:0s!important;}' +
        // ② 分段控件「透镜」：选中块通过 translate + scale 滑动（不直接改 left/width）
        '#' + SWITCHER_ID + ' .__dshui-seg{position:relative;display:inline-flex;align-items:center;gap:2px;min-width:124px;padding:2px;border-radius:8px;background:rgba(128,128,128,.10);box-sizing:border-box;}' +
        'body[data-ds-dark-theme] #' + SWITCHER_ID + ' .__dshui-seg{background:rgba(255,255,255,.07);}' +
        '#' + SWITCHER_ID + ' button.__dshui-seg-btn{z-index:1;flex:1 1 0;min-width:0;text-align:center;border-color:transparent!important;background:transparent!important;}' +
        '#' + SWITCHER_ID + ' .__dshui-seg-lens{position:absolute;left:2px;top:2px;z-index:0;display:block;width:calc(50% - 3px);height:calc(100% - 4px);box-sizing:border-box;border-radius:6px;background:#0f1115;box-shadow:0 1px 4px rgba(0,0,0,.18);pointer-events:none;transform:translateX(0px);}' +
        'body[data-ds-dark-theme] #' + SWITCHER_ID + ' .__dshui-seg-lens{background:#f5f7fa;}' +
        '#' + SWITCHER_ID + ' .__dshui-seg-lens.__dshui-seg-lens-ready{opacity:1;}' +
        'body.' + MOTION_ON_CLASS + ' #' + SWITCHER_ID + ' button.__dshui-pick-arrive{animation:__dshui-pick-arrive .3s var(--dshui-spring,ease) both;}' +
        // ③ 滑块：轨道填充随值更新；thumb 拖动横向拉伸 + 光晕；数值标签上浮弹动
        '#' + SWITCHER_ID + ' input.__dshui-slider{-webkit-appearance:none;appearance:none;flex:1;min-width:0;height:18px;margin:0;background:transparent;cursor:pointer;accent-color:transparent;}' +
        '#' + SWITCHER_ID + ' input.__dshui-slider::-webkit-slider-runnable-track{height:4px;border-radius:999px;corner-shape:round;background:linear-gradient(to right,var(--dsw-alias-brand-primary,#4d6bfe) 0 var(--dshui-slider-fill,0%),color-mix(in srgb,currentColor 16%,transparent) var(--dshui-slider-fill,0%) 100%);}' +
        '#' + SWITCHER_ID + ' input.__dshui-slider::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:14px;height:14px;margin-top:-5px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-brand-primary,#4d6bfe);border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform 160ms var(--dshui-press-ease,ease),box-shadow 160ms ease;}' +
        '#' + SWITCHER_ID + ' input.__dshui-slider::-moz-range-track{height:4px;border-radius:999px;background:color-mix(in srgb,currentColor 16%,transparent);}' +
        '#' + SWITCHER_ID + ' input.__dshui-slider::-moz-range-progress{height:4px;border-radius:999px;background:var(--dsw-alias-brand-primary,#4d6bfe);}' +
        '#' + SWITCHER_ID + ' input.__dshui-slider::-moz-range-thumb{width:12px;height:12px;border-radius:50%;background:var(--dsw-alias-brand-primary,#4d6bfe);border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.25);}' +
        'body[data-ds-dark-theme] #' + SWITCHER_ID + ' input.__dshui-slider::-webkit-slider-thumb{border-color:#23252c;}' +
        '@media (hover:hover){#' + SWITCHER_ID + ' input.__dshui-slider:hover::-webkit-slider-thumb{box-shadow:0 1px 3px rgba(0,0,0,.25),0 0 0 4px color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 18%,transparent);}}' +
        '#' + SWITCHER_ID + ' input.__dshui-slider:active::-webkit-slider-thumb{transform:scale(1.3,1.08);box-shadow:0 2px 5px rgba(0,0,0,.28),0 0 0 5px color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 20%,transparent);}' +
        '#' + SWITCHER_ID + ' .__dshui-slider-out{display:inline-block;transform-origin:50% 60%;transition:transform 233ms ' + SEG_LENS_EASE + ',color 160ms ease;}' +
        '#' + SWITCHER_ID + ' .__dshui-slider-row:has(input.__dshui-slider:active) .__dshui-slider-out{transform:translateY(-3px) scale(1.08);color:var(--dsw-alias-brand-primary,#4d6bfe);}' +
        // ④ 复制成功环（沿用圆环工具；主按钮的三环涟漪已按反馈删除）
        '@keyframes __dshui-ripple-out{from{opacity:.5;transform:translate(-50%,-50%) scale(.25)}to{opacity:0;transform:translate(-50%,-50%) scale(1)}}' +
        '.__dshui-ripple{position:fixed;width:30px;height:30px;box-sizing:border-box;border-radius:50%;border:1.5px solid var(--dsw-alias-brand-primary,#4d6bfe);pointer-events:none;z-index:2147483600;opacity:0;}' +
        'body.' + MOTION_ON_CLASS + ' .__dshui-ripple.__dshui-ripple-css{animation:__dshui-ripple-out .52s cubic-bezier(.2,.75,.25,1);}' +
        // ⑤ 步骤节点弹起（无 WAAPI 时的 CSS 兜底）
        'body.' + MOTION_ON_CLASS + ' [data-step-process-icon].__dshui-step-pop{animation:__dshui-step-pop .45s var(--dshui-spring,ease) both;}',
    )
    // ── Ink Switch（v1.2.3-rc.1，移植自 ui-moments 的墨滴开关）────────────────
    // 面板内开关：button[data-dshui-ink] 内放「轨道(__dshui-ink)：墨水层 fill + 墨点 splash + 滑块 knob」。
    // DSH 本体开关：结构固定为 button[role="switch"][aria-checked] > span（thumb），
    // 用 ::before 当墨水层、thumb 当滑块、thumb::after 当滑块里的墨滴 —— 不改 DOM、尺寸仍 36×20（零布局）。
    // 交互语言同参考：打开时墨色从滑块处漫满轨道（clip-path circle）、滑块带回弹滑过去并压扁回弹、
    // 墨滴收缩消失；关闭时墨色收回滑块。只动 clip-path / translate / scale / opacity / box-shadow，全部小元素。
    var inkAccent = 'var(--dshui-ink-accent,var(--dsw-alias-brand-primary,#4d6bfe))'
    var inkSpring = 'cubic-bezier(.3,1.45,.5,1)'
    var inkFillEase = 'cubic-bezier(.2,.75,.25,1)'
    rules.push(
      // 主题自适应：亮色 = 品牌蓝墨水 + 白滑块；深色 = 品牌主色（偏白）墨水 + 深色滑块（同参考仓库暗色方案）
      ':root{--dshui-ink-accent:var(--dsw-alias-brand-primary,#4d6bfe);--dshui-ink-knob:#ffffff;}' +
        'body[data-ds-dark-theme]{--dshui-ink-accent:var(--dsw-alias-brand-primary,#fafafa);--dshui-ink-knob:#232326;}' +
        // 参考仓库 WAAPI 关键帧逐帧对应：
        // 打开 = 0 → 18%（半径 15%）→ 100% 从滑块原位(10px) 向外漫满整条轨道；
        // 关闭 = 0 → 70%（半径 22%）→ 100% 向滑块落位(26px) 收回（0 半径时中心点不可见）。
        '@keyframes __dshui-ink-fill-on{0%{clip-path:circle(0px at 10px 50%)}18%{clip-path:circle(6px at 10px 50%)}100%{clip-path:circle(40px at 10px 50%)}}' +
        '@keyframes __dshui-ink-fill-off{0%{clip-path:circle(40px at 26px 50%)}70%{clip-path:circle(9px at 26px 50%)}100%{clip-path:circle(0px at 26px 50%)}}' +
        // DSH 本体开关没有独立墨点元素：用按钮 ::after 一颗圆点 + 两个 box-shadow 分身，一次动画飞出 3 颗墨点（同参考 3 颗的角度与错峰）
        '@keyframes __dshui-ink-host-splash{0%{opacity:0;transform:translate(0,0) scale(1);box-shadow:0 0 0 ' + inkAccent + ',0 0 0 ' + inkAccent + '}12%{opacity:1}55%{opacity:1}100%{opacity:0;transform:translate(10px,0) scale(0);box-shadow:-5px -5px 0 ' + inkAccent + ',-5px 5px 0 ' + inkAccent + '}}' +
        '@keyframes __dshui-ink-knob-pop{0%{scale:1 1}32%{scale:1.3 .84}68%{scale:.94 1.06}100%{scale:1 1}}' +
        '@keyframes __dshui-ink-knob-on{from{translate:0 0}to{translate:16px 0}}' +
        '@keyframes __dshui-ink-knob-off{from{translate:16px 0}to{translate:0 0}}' +
        '@keyframes __dshui-ink-seed-out{from{scale:1}to{scale:0}}' +
        '@keyframes __dshui-ink-seed-in{from{scale:0}to{scale:1}}' +
        '@keyframes __dshui-ink-drop{0%{opacity:1;transform:translate(0,0) scale(1)}55%{opacity:1}100%{opacity:0;transform:translate(var(--ink-dx,0px),var(--ink-dy,0px)) scale(0)}}' +
        // —— 面板内 Ink Switch（36×20 轨道 + 16×16 滑块，与 DSH Switch 同尺寸）——
        'button[data-dshui-ink] .__dshui-ink{position:relative;display:inline-block;flex:0 0 auto;box-sizing:border-box;width:36px;height:20px;border-radius:999px;corner-shape:round;overflow:hidden;isolation:isolate;background:color-mix(in srgb,currentColor 17%,transparent);vertical-align:middle;transition:opacity .14s ease;}' +
        'button[data-dshui-ink] .__dshui-ink-fill{position:absolute;inset:0;background:' + inkAccent + ';clip-path:circle(0px at 10px 50%);transition:clip-path .46s cubic-bezier(.5,0,.3,1);}' +
        'button[data-dshui-ink][aria-checked="true"] .__dshui-ink-fill{clip-path:circle(40px at 26px 50%);transition:clip-path .64s ' + inkFillEase + ';}' +
        'button[data-dshui-ink] .__dshui-ink-knob{position:absolute;top:2px;left:2px;z-index:1;display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dshui-ink-knob,#fff);box-shadow:0 1px 2px rgba(0,0,0,.25),0 2px 6px rgba(0,0,0,.16);translate:0 0;transition:translate .52s ' + inkSpring + ',scale .16s cubic-bezier(.2,.8,.2,1),box-shadow .2s;}' +
        'button[data-dshui-ink][aria-checked="true"] .__dshui-ink-knob{translate:16px 0;}' +
        'button[data-dshui-ink]:not(:disabled):active .__dshui-ink-knob{scale:1.12 .86;}' +
        'button[data-dshui-ink] .__dshui-ink-knob::after{content:"";position:absolute;inset:5px;border-radius:50% 50% 50% 50% / 58% 58% 42% 42%;corner-shape:round;background:' + inkAccent + ';scale:1;transition:scale .42s ' + inkSpring + ' .26s;}' +
        'button[data-dshui-ink][aria-checked="true"] .__dshui-ink-knob::after{scale:0;transition-delay:0s;transition-duration:.22s;}' +
        'button[data-dshui-ink] .__dshui-ink-splash i{position:absolute;top:50%;left:10px;width:4px;height:4px;margin:-2px;border-radius:50%;corner-shape:round;background:' + inkAccent + ';opacity:0;pointer-events:none;}' +
        '@media (hover:hover){button[data-dshui-ink]:not(:disabled):hover .__dshui-ink-knob{box-shadow:0 1px 2px rgba(0,0,0,.25),0 2px 6px rgba(0,0,0,.16),0 0 0 4px color-mix(in srgb,' + inkAccent + ' 18%,transparent);}}' +
        // 面板每次操作都会重建节点：用 data-ink-from（旧状态）在新节点上补播一次墨水扩散 / 回弹
        'button[data-dshui-ink][data-ink-from="off"][aria-checked="true"] .__dshui-ink-fill{animation:__dshui-ink-fill-on .64s ' + inkFillEase + ' backwards;}' +
        'button[data-dshui-ink][data-ink-from="on"][aria-checked="false"] .__dshui-ink-fill{animation:__dshui-ink-fill-off .46s cubic-bezier(.5,0,.3,1) backwards;}' +
        'button[data-dshui-ink][data-ink-from][aria-checked] .__dshui-ink-knob{animation:__dshui-ink-knob-pop .52s cubic-bezier(.3,.7,.4,1) backwards;}' +
        'button[data-dshui-ink][data-ink-from="off"][aria-checked="true"] .__dshui-ink-knob{animation:__dshui-ink-knob-on .52s ' + inkSpring + ' backwards,__dshui-ink-knob-pop .52s cubic-bezier(.3,.7,.4,1) backwards;}' +
        'button[data-dshui-ink][data-ink-from="on"][aria-checked="false"] .__dshui-ink-knob{animation:__dshui-ink-knob-off .46s ' + inkSpring + ' backwards,__dshui-ink-knob-pop .52s cubic-bezier(.3,.7,.4,1) backwards;}' +
        'button[data-dshui-ink][data-ink-from="off"][aria-checked="true"] .__dshui-ink-knob::after{animation:__dshui-ink-seed-out .22s ' + inkSpring + ' backwards;}' +
        'button[data-dshui-ink][data-ink-from="on"][aria-checked="false"] .__dshui-ink-knob::after{animation:__dshui-ink-seed-in .4s ' + inkSpring + ' .2s backwards;}' +
        'button[data-dshui-ink][data-ink-from="off"][aria-checked="true"] .__dshui-ink-splash i:nth-child(1){--ink-dx:5px;--ink-dy:-5px;animation:__dshui-ink-drop .46s cubic-bezier(.2,.8,.3,1) 40ms;}' +
        'button[data-dshui-ink][data-ink-from="off"][aria-checked="true"] .__dshui-ink-splash i:nth-child(2){--ink-dx:10px;--ink-dy:0px;animation:__dshui-ink-drop .46s cubic-bezier(.2,.8,.3,1) 70ms;}' +
        'button[data-dshui-ink][data-ink-from="off"][aria-checked="true"] .__dshui-ink-splash i:nth-child(3){--ink-dx:5px;--ink-dy:5px;animation:__dshui-ink-drop .46s cubic-bezier(.2,.8,.3,1) 100ms;}' +
        // —— DSH 本体开关（零 DOM 改动、原地换肤）——
        hostSwitch + '{box-sizing:border-box!important;position:relative!important;overflow:hidden!important;isolation:isolate!important;width:36px!important;height:20px!important;min-width:36px!important;padding:0!important;border:0!important;border-radius:999px!important;corner-shape:round!important;background:color-mix(in srgb,currentColor 17%,transparent)!important;}' +
        hostSwitch + '::before{content:"";position:absolute;inset:0;background:' + inkAccent + ';clip-path:circle(0px at 10px 50%);transition:clip-path .46s cubic-bezier(.5,0,.3,1);pointer-events:none;}' +
        'button[role="switch"][aria-checked="true"]:not([data-dshui-ink])::before{clip-path:circle(40px at 26px 50%);transition:clip-path .64s ' + inkFillEase + ';}' +
        // 本体开关点击补播（JS 在点击后挂瞬时属性 data-dshui-ink-pop="on|off"）：墨色同款关键帧 + 滑块压扁回弹 + 打开时 3 颗墨点飞溅
        hostSwitch + '[data-dshui-ink-pop="on"]::before{animation:__dshui-ink-fill-on .64s ' + inkFillEase + ' both;}' +
        hostSwitch + '[data-dshui-ink-pop="off"]::before{animation:__dshui-ink-fill-off .46s cubic-bezier(.5,0,.3,1) both;}' +
        hostSwitch + '[data-dshui-ink-pop]>span{animation:__dshui-ink-knob-pop .52s cubic-bezier(.3,.7,.4,1) backwards;}' +
        hostSwitch + '::after{content:"";position:absolute;top:50%;left:10px;width:4px;height:4px;margin:-2px;border-radius:50%;corner-shape:round;background:' + inkAccent + ';opacity:0;pointer-events:none;}' +
        hostSwitch + '[data-dshui-ink-pop="on"]::after{animation:__dshui-ink-host-splash .46s cubic-bezier(.2,.8,.3,1) both;}' +
        hostSwitch + '>span{position:absolute!important;top:2px!important;left:2px!important;display:block!important;box-sizing:border-box!important;width:16px!important;height:16px!important;margin:0!important;border-radius:50%!important;corner-shape:round!important;background:var(--dshui-ink-knob,#fff)!important;box-shadow:0 1px 2px rgba(0,0,0,.25),0 2px 6px rgba(0,0,0,.16)!important;transform:none!important;translate:0 0;transition:translate .52s ' + inkSpring + ',scale .16s cubic-bezier(.2,.8,.2,1),box-shadow .2s,background .2s!important;}' +
        'button[role="switch"][aria-checked="true"]:not([data-dshui-ink])>span{translate:16px 0;}' +
        hostSwitch + ':not(:disabled):active>span{scale:1.12 .86;}' +
        hostSwitch + '>span::after{content:"";position:absolute;inset:5px;border-radius:50% 50% 50% 50% / 58% 58% 42% 42%;corner-shape:round;background:' + inkAccent + ';scale:1;transition:scale .42s ' + inkSpring + ' .26s;}' +
        'button[role="switch"][aria-checked="true"]:not([data-dshui-ink])>span::after{scale:0;transition-delay:0s;transition-duration:.22s;}' +
        '@media (hover:hover){' + hostSwitch + ':not(:disabled):hover>span{box-shadow:0 1px 2px rgba(0,0,0,.25),0 2px 6px rgba(0,0,0,.16),0 0 0 4px color-mix(in srgb,' + inkAccent + ' 18%,transparent)!important;}}' +
        // —— 面板开关「点击后等待态」（参考官方开关：点击 → 先变浅 → 设置更改落定 → 取消浅色 → 样式改变）——
        // 新节点先冻结成旧状态外观 + 轨道 opacity .5（与 DSH 本体开关 disabled 的观感一致），
        // reRenderSwitcher 在 INK_TOGGLE_WAIT_MS 后摘掉 data-ink-wait，再播放新状态的墨滴动画。
        'body button[role="switch"][data-dshui-ink][data-ink-wait]{pointer-events:none;}' +
        'body button[role="switch"][data-dshui-ink][data-ink-wait] .__dshui-ink{opacity:.5;}' +
        'body button[role="switch"][data-dshui-ink][data-ink-wait][data-ink-from] .__dshui-ink-fill,body button[role="switch"][data-dshui-ink][data-ink-wait][data-ink-from] .__dshui-ink-knob,body button[role="switch"][data-dshui-ink][data-ink-wait][data-ink-from] .__dshui-ink-knob::after,body button[role="switch"][data-dshui-ink][data-ink-wait][data-ink-from] .__dshui-ink-splash i{animation:none!important;transition:none!important;}' +
        'body button[role="switch"][data-dshui-ink][data-ink-wait][data-ink-from="on"] .__dshui-ink-fill{clip-path:circle(40px at 26px 50%)!important;opacity:1!important;}' +
        'body button[role="switch"][data-dshui-ink][data-ink-wait][data-ink-from="on"] .__dshui-ink-knob{translate:16px 0!important;}' +
        'body button[role="switch"][data-dshui-ink][data-ink-wait][data-ink-from="on"] .__dshui-ink-knob::after{scale:0!important;}' +
        'body button[role="switch"][data-dshui-ink][data-ink-wait][data-ink-from="off"] .__dshui-ink-fill{clip-path:circle(0px at 10px 50%)!important;opacity:0!important;}' +
        'body button[role="switch"][data-dshui-ink][data-ink-wait][data-ink-from="off"] .__dshui-ink-knob{translate:0 0!important;}' +
        'body button[role="switch"][data-dshui-ink][data-ink-wait][data-ink-from="off"] .__dshui-ink-knob::after{scale:1!important;}',
    )
    // 输入卡右侧空白：把回退 / 模型 / 麦克风整组右移，不新增控件。
    rules.push(
      '[data-composer-card] [class*="_row"]{padding-right:0!important;}' +
        '[data-composer-card] [class*="_trailing"]{margin-left:auto!important;margin-right:-24px!important;}',
    )
    // 关闭毛玻璃时 __dshui-frost 不在 body 上；纹理模式仍须把 DSH 模态抬到 multiply 壁纸之上。
    rules.push(
      'body.' + TEXTURE_CLASS + ' > :has(> [role="dialog"]),' +
        'body.' + TEXTURE_CLASS + ' .AnXs9G_overlay{' +
        'z-index:' + LAYER_Z.whaleMask + '!important;}' +
        'body.' + TEXTURE_CLASS + ' > :has(> [role="dialog"]) > [role="dialog"],' +
        'body.' + TEXTURE_CLASS + ' .AnXs9G_overlay > .AnXs9G_panel{' +
        'z-index:' + LAYER_Z.whalePanel + '!important;}' +
        'body.' + TEXTURE_CLASS + ' .AnXs9G_overlay > .AnXs9G_mask{' +
        'background:transparent!important;z-index:0!important;}',
    )
    var baseCss = rules.join('')
    // DSH 0.4.0-rc.1 重建了客户端 CSS Modules 哈希；同一套规则再生成一份 0.4 选择器，旧版规则保留兼容。
    var hashPairs = [
      ['mP3x-q_', 'pI_x6G_'], ['V4vHZW_', 'EvIC1a_'], ['an3WzG_', 'wSkVaW_'],
      ['olCj9W_', 't-XoWW_'], ['V7pFBG_', 'X_2TxG_'], ['AnXs9G_', 'VOzbGW_'],
      ['IeL-4W_', 'Qxl3iq_'], ['i9XceG_', 'hRNjzW_'],
      ['Zz70EW_', 'yWT7dq_'], ['Luqt-a_', '-4LnlG_'], ['kBGKfW_', 'tQSFJa_'],
      ['MKE-pW_', '_44HXVa_'],
      ['_4EiRdG_', 'k-1LKG_'], ['bZwPEG_', 'SB_kFW_'], ['-PnIza_', 'QWQnsq_'],
      ['mwbuSa_', 'BInVoG_'], ['CsSxCG_', 'HyIruq_'], ['uo9WDW_', 'rIfSMq_'], ['EKgwPq_', 'HLB_jW_'],
      ['THWGDq_', 'S3CTpG_'], ['_acXkG_', 'nO21kq_'], ['Wd4N7W_', 'fV0t5q_'], ['eciBTa_', 'qBU-ya_'],
      ['xeixwq_', 'Y0dWHa_'], ['_i1n9a_', 'JDqOJq_'],
    ]
    var compatCss = baseCss
    for (var hi = 0; hi < hashPairs.length; hi++) compatCss = compatCss.split(hashPairs[hi][0]).join(hashPairs[hi][1])
    return compatCss === baseCss ? baseCss : baseCss + compatCss
  }

  function installStyle() {
    var text = styleText()
    var existing = safe(function () {
      return document.getElementById(STYLE_ID)
    }, null)
    if (existing) {
      // 静态表：正常情况下一辈子都不会走到改写分支
      if (existing.textContent !== text) existing.textContent = text
      return
    }
    var style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = text
    ;(document.head || document.documentElement).appendChild(style)
  }

  function removeStyle() {
    safe(function () {
      var style = document.getElementById(STYLE_ID)
      if (style && style.parentNode) style.parentNode.removeChild(style)
    })
  }

  function ensureLayer() {
    if (state.layer && state.layer.parentNode) return state.layer
    var layer = safe(function () {
      return document.getElementById(LAYER_ID)
    }, null)
    if (!layer) {
      layer = document.createElement('div')
      layer.id = LAYER_ID
      layer.setAttribute('aria-hidden', 'true')
      ;(document.body || document.documentElement).appendChild(layer)
    }
    state.layer = layer
    return layer
  }

  /** 图层当前应有的浓度。关闭流程中层还没卸，沿用关闭前那个模式的浓度。 */
  function layerOpacityTarget() {
    var mode = state.mode === 'off' ? state.lastActiveMode || 'multiply' : state.mode
    return opacityFor(mode)
  }

  /** 把图片（含主题薄纱）写到层内联样式上 —— 样式表静态，图片不在里面。 */
  function applyLayerBackground() {
    safe(function () {
      if (!state.layer) return
      var layer2 = document.getElementById(LAYER2_ID)
      if (layer2) {
        // 交叉淡化进行中：第一层必须保持冻结的旧图，只更新"新图"那一层
        layer2.style.setProperty('background-image', backgroundImageValue())
        return
      }
      var showImage = state.mode === 'multiply' || state.mode === 'backdrop'
      state.layer.style.setProperty('background-image', showImage ? backgroundImageValue() : 'none')
      // 记一笔"确实画过图"：壁纸体检要靠它区分"还没画"和"画过又被抹掉"
      if (showImage && state.bgUrl) state.layerPainted = true
    })
  }

  /** 把当前模式的浓度写到层内联样式上（并停掉可能正在跑的补间）。 */
  function applyLayerOpacity() {
    if (!state.layer) return
    var target = layerOpacityTarget()
    var layer2 = safe(function () {
      return document.getElementById(LAYER2_ID)
    }, null)
    if (layer2) {
      // 若交叉淡化仍在进行时被拖滑块/重贴：更新新层目标值（若已停补间则直接对齐）。
      var updated = false
      for (var i = 0; i < state.layerAnims.length; i++) {
        if (state.layerAnims[i].layer === layer2) {
          state.layerAnims[i].to = target
          updated = true
        }
      }
      if (!updated) {
        safe(function () {
          layer2.style.setProperty('opacity', String(layerOpacityTarget()))
        })
      }
      return
    }
    cancelLayerTween(state.layer)
    safe(function () {
      state.layer.style.setProperty('opacity', String(target))
    })
  }

  /**
   * 把状态写到层上：`data-mode`（命中混合/层级规则）+ **内联**图片与浓度。
   * 图片与浓度都走内联，样式表因此可以保持静态、永不被改写。
   */
  function applyModeToLayer() {
    if (!state.layer) return
    var mode = MODES.indexOf(state.mode) === -1 || state.mode === 'off' ? 'overlay' : state.mode
    safe(function () {
      state.layer.setAttribute('data-mode', mode)
    })
    applyLayerBackground()
    applyLayerOpacity()
  }

  // ── 通用工具 ──────────────────────────────────────────────────────────────
  function rectOf(element) {
    return safe(function () {
      return element.getBoundingClientRect()
    }, null)
  }

  function isOurNode(element) {
    if (!element || element.nodeType !== 1) return false
    var id = element.id
    if (
      id === LAYER_ID ||
      id === LAYER2_ID ||
      id === '__dshui-splash' ||
      id === '__dshui-welcome' ||
      id === FOCUS_RING_BOX_ID
    ) {
      return true
    }
    return !!safe(function () {
      return (
        element.closest &&
        element.closest('#' + DIAG_ID + ',#__dshui-splash,#__dshui-welcome,#' + FOCUS_RING_BOX_ID + ',[data-dshui-ignore]')
      )
    }, null)
  }

  // ── 毛玻璃：只作用于输入卡片 [data-composer-card="true"] ────────────────────
  /** 毛玻璃是否实际生效（开关 + 纹理/背景模式 + body 类；0.4.0 起背景模式也开毛玻璃）。 */
  function frostActive() {
    return (
      state.frost.enabled === true &&
      (state.mode === 'multiply' || state.mode === 'backdrop') &&
      safe(function () {
        return document.body.classList.contains(FROST_CLASS)
      }, false)
    )
  }

  /**
   * 现在装着消息的那个滚动容器 —— **自愈每一遍都要用，所以必须便宜**。
   *
   * 三级：① DSH 明牌 `[data-conversation-scroll]`（一次属性查询，真机必中）
   *      → ② 缓存（还在文档里、还装着卡片）
   *      → ③ `findTranscriptScroller()`（贵的全文档打分，只在换布局/首帧才走）。
   *
   * 为什么专门写这一层：0.6.3 起 `applyFrostBackdrop()` 每 250ms 那一遍都会重认链，
   * 若直接调 ③，长聊天里每次都要遍历全文档所有 div + 逐个 `getComputedStyle` ——
   * 那是肉眼可见的卡顿（和"零侵入/不卡"的底线冲突）。
   */
  function currentTranscript(card) {
    if (!card) return null
    var tagged = safe(function () {
      return document.querySelectorAll('[data-conversation-scroll]')[0] || null
    }, null)
    if (tagged && !isOurNode(tagged) && tagged.contains && tagged.contains(card)) {
      state.frostTranscript = tagged
      return tagged
    }
    var cached = state.frostTranscript
    if (cached && cached.isConnected !== false && cached.contains && cached.contains(card)) return cached
    var found = findTranscriptScroller(card)
    state.frostTranscript = found || null
    return found
  }

  /** 找输入卡片：优先 DSH 的 data-composer-card，退路是输入框所在的最近容器。 */
  function findComposerCard() {
    var card = null
    safe(function () {
      card = document.querySelectorAll(COMPOSER_CARD_SELECTOR)[0] || null
    })
    if (card) return card
    // 退路：从输入框往上找（DSH 换 DOM 也不至于完全失效）
    safe(function () {
      var input = document.querySelectorAll(
        '[data-composer-input="true"], textarea, [contenteditable="true"]',
      )[0]
      var node = input
      var depth = 0
      while (node && node !== document.body && node !== document.documentElement && depth < 6) {
        var rect = rectOf(node)
        if (rect && rect.width >= (window.innerWidth || 1) * 0.3 && rect.height <= 260) {
          card = node
          break
        }
        node = node.parentElement
        depth++
      }
    })
    return card
  }

  /**
   * 找聊天记录的滚动容器（把输入区抬起来之后，它就是被"压在玻璃下面"的那层）。
   * 真实 DSH 里消息区与输入区是**平级**的（同在 Dc7zOa_body 下），消息区不是
   * 输入卡的祖先 —— 所以在祖先链里找会扑空。判据按可靠性排序：
   *   ② `[data-conversation-scroll]` 明牌标记（最高分）；
   *   ① **实际可滚动**：`scrollHeight` 明显大于 `clientHeight`（比 CSS 属性更靠谱，
   *      有些版本滚动不是写在 overflow 上、或由外层 `overflow:hidden` + 内层位移实现）；
   *   ⓪ 退路：`overflow-y: auto|scroll`。
   * 再用「在卡片上方、够宽够高」过滤；**只有兜底候选**才要求「底边不越到卡片中段」——
   * 真实 DSH 的消息区（`Dc7zOa_scrollBody[data-conversation-scroll]`）高度是
   * 「表头以下整列」（`--dsh-conversation-viewport-height`），底边本来就延伸到输入
   * 卡片下面（座位覆盖在它之上），拿这条去卡它会把唯一正确的目标误杀。
   * 找不到就返回 null（此时只做毛玻璃，不动布局）。
   */
  function findTranscriptScroller(card) {
    var cardRect = rectOf(card)
    var vw = window.innerWidth || 1
    var scored = []
    safe(function () {
      // ② DSH 明牌的滚动容器：**即使它内部装着输入区也要收** —— 真实 DSH 就是
      //    「输入区 sticky 在滚动容器内部」的布局（消息本来就贴着输入区下面滚过去），
      //    这种在 applyLayering 里判成"应用自带分层"，我们一行都不动。
      var tagged = document.querySelectorAll('[data-conversation-scroll]')
      for (var i = 0; i < tagged.length; i++) {
        var el = tagged[i]
        if (isOurNode(el)) continue
        scored.push({ el: el, rect: rectOf(el), tagged: 3 })
      }
      // ① / ⓪ 全文档兜底
      var generic = document.querySelectorAll('div, main, section, article, ul, ol, aside')
      for (var j = 0; j < generic.length; j++) {
        var node = generic[j]
        if (isOurNode(node) || node.contains(card)) continue
        if (node.getAttribute && node.getAttribute('data-conversation-scroll')) continue // ② 已收录
        var style = null
        try {
          style = window.getComputedStyle(node)
        } catch (err) {
          continue
        }
        var overflowScrollable = style.overflowY === 'auto' || style.overflowY === 'scroll'
        var reallyScrollable = (node.scrollHeight || 0) > (node.clientHeight || 0) + 40
        if (!overflowScrollable && !reallyScrollable) continue
        scored.push({ el: node, rect: rectOf(node), tagged: reallyScrollable ? 1 : 0 })
      }
    })
    var best = null
    for (var k = 0; k < scored.length; k++) {
      var item = scored[k]
      var rect = item.rect
      if (!rect || rect.height < 120) continue
      if (rect.width < vw * 0.25) continue
      if (!cardRect || rect.top >= cardRect.top) continue // 必须在卡片上方
      // 明牌目标放行底边检查（应用自带分层时它会一直铺到卡片下面）
      if (item.tagged < 3 && rect.bottom > cardRect.top + 80) continue
      var score = item.tagged * 1000 + rect.height
      if (!best || score > best.score) best = { el: item.el, score: score }
    }
    return best ? best.el : null
  }

  /**
   * 判断一个元素是不是"用户自己发的消息气泡"（只糊用户气泡，不糊助手输出）。
   * 真实 DSH：气泡挂在 `[data-chat-flow-kind="user"]` 的行里，行是 flex-end 的那层，
   * 气泡自己的父容器（行内堆叠层）并不右对齐 —— 所以判据顺序是：
   *   1. 元素自身的 role/data-role/data-author 明确写了 user（assistant/ai 一律排除）；
   *   2. 祖先链（最多 6 层）上有 data-chat-flow-kind 之类的显式标记，以标记为准；
   *   3. 祖先链上最近的一层是 flex-end / text-align:right；
   *   4. 兜底：气泡水平中心落在直接父容器的右半区。
   */
  function isUserMessage(el) {
    return !!safe(function () {
      var role = String(
        el.getAttribute('data-role') || el.getAttribute('data-author') || el.getAttribute('role') || '',
      )
      if (/assistant|ai|model|bot/i.test(role)) return false
      if (/user/i.test(role)) return true

      var elRect = el.getBoundingClientRect()

      // ② 显式标记优先：整条祖先链上谁的 flow-kind / 作者标记说了算
      var probe = el.parentElement
      var pd = 0
      while (probe && probe !== document.body && probe !== document.documentElement && pd < 6) {
        var kind = String(
          probe.getAttribute('data-chat-flow-kind') ||
            probe.getAttribute('data-message-author') ||
            probe.getAttribute('data-author') ||
            '',
        )
        if (/assistant|ai|model|bot/i.test(kind)) return false
        // DSH 的「追加信息」用 data-chat-flow-kind="steering" 表示，同样是自己发的。
        if (/user|steering/i.test(kind)) return true
        probe = probe.parentElement
        pd++
      }

      // ③ 布局：从最近的祖先开始，右对齐 = 用户，左对齐 = 对方
      var walk = el.parentElement
      var wd = 0
      while (walk && walk !== document.body && walk !== document.documentElement && wd < 5) {
        var style = null
        try {
          style = window.getComputedStyle(walk)
        } catch (err) {}
        if (style) {
          if (style.justifyContent === 'flex-end' || style.textAlign === 'right') return true
          if (style.justifyContent === 'flex-start' || style.textAlign === 'left') return false
        }
        walk = walk.parentElement
        wd++
      }

      // ④ 兜底：几何判断（气泡中心落在父容器右半区）
      var parent = el.parentElement
      if (!parent) return false
      var containerRect = parent.getBoundingClientRect()
      if (!containerRect || containerRect.width <= 0) return false
      if (!elRect) return false
      var center = elRect.left + elRect.width / 2
      var mid = containerRect.left + containerRect.width / 2
      return center > mid
    }, false)
  }

  /**
   * 收集用户消息气泡。
   *
   * ⚠️ v0.2.37 修掉的真 bug：这里原来有一条 `rect.height > 400` 的**绝对高度上限**，
   * 本意是"别把整块消息区当成气泡"，结果**把长消息气泡整个丢掉了** —— 用户实测
   * 「长的信息（没玻璃）、短的信息正常」就是这么来的（他模拟的那条超长消息，
   * 气泡高度会到几千 px）。现在换成两个更准的判据：
   *   · **装得下另一个气泡 / 装得下多条别的消息行的，是容器，不是气泡本身**（结构判据，不看尺寸）；
   *   · 尺寸只做"离谱"兜底：高度 > 20 倍视口、宽度 > 80% 视口（旧版的 400px 绝对上限
   *     连一条正常的长消息都容不下）。
   * 每一条被跳过的候选都记进 `state.bubbleScan`（诊断用）——这类"静默丢气泡"的 bug
   * 就是靠这个一眼看出来的。
   */
  function findUserBubbles() {
    var out = []
    var scan = { candidates: 0, accepted: 0, wide: 0, tall: 0, container: 0, input: 0, notUser: 0 }
    safe(function () {
      var vw = window.innerWidth || 1
      var vh = window.innerHeight || 1
      var candidates = document.querySelectorAll(
        '[data-message-bubble],[data-role],[data-author],[data-message-author],[role="listitem"],' +
          '[class*="bubble"],[class*="Bubble"],[class*="message"],[class*="Message"]',
      )
      scan.candidates = candidates.length
      for (var i = candidates.length - 1; i >= 0 && out.length < 60; i--) {
        var el = candidates[i]
        if (isOurNode(el)) continue
        var rect = rectOf(el)
        if (!rect || rect.width <= 0 || rect.height <= 0) continue
        if (rect.width > vw * 0.8) {
          scan.wide++
          continue // 整行容器，不是气泡
        }
        if (rect.height > vh * 20) {
          scan.tall++
          continue // 只挡"离谱到不像一条消息"的高度；长消息照收（旧版这里是 > 400，误杀了长气泡）
        }
        // 装得下别的消息行的，是消息列表/整块消息区容器，不是气泡本身
        if (safe(function () {
          return el.querySelectorAll('[data-chat-flow-kind]').length > 2
        }, false)) {
          scan.container++
          continue
        }
        if (isBubbleWrapper(el)) {
          scan.container++
          continue // 装得下另一个气泡或外层定宽壳（如 bubbleWidth）= 容器
        }
        if (safe(function () {
          return !!el.querySelector('textarea, [contenteditable="true"]')
        }, false)) {
          scan.input++
          continue // 别把输入区当成气泡
        }
        if (!isUserMessage(el)) {
          scan.notUser++
          continue
        }
        scan.accepted++
        out.push(el)
      }
    })
    state.bubbleScan = scan
    out.reverse()
    return out
  }

  /** 所有"主"毛玻璃表面：输入卡片 + 用户气泡。 */
  var bubbleKeepSet = typeof Set === 'function' ? new Set() : null
  var bubbleReleaseTimers = typeof WeakMap === 'function' ? new WeakMap() : null
  var bubbleReleaseLive = typeof Set === 'function' ? new Set() : null
  function bubbleVisibleNow(el) {
    return !!safe(function () {
      if (!el || !el.isConnected) return false
      if (el.closest('[hidden],[inert],[data-turn-process-hidden]')) return false
      var r = el.getBoundingClientRect()
      if (!r || r.width <= 0 || r.height <= 0) return false
      var vh = window.innerHeight || 0
      return r.bottom > 0 && r.top < vh
    }, false)
  }
  function releaseBubbleLater(el) {
    if (!bubbleReleaseTimers || !bubbleKeepSet) return
    var old = bubbleReleaseTimers.get(el)
    if (old) { clearTimeout(old); if (bubbleReleaseLive) bubbleReleaseLive.delete(old) }
    var timer = setTimeout(function () {
      bubbleReleaseLive && bubbleReleaseLive.delete(timer)
      bubbleReleaseTimers.delete(el)
      if (!bubbleVisibleNow(el)) {
        el.classList.remove(FROST_SURFACE_CLASS)
        bubbleKeepSet.delete(el)
      } else {
        releaseBubbleLater(el)
      }
    }, BUBBLE_RELEASE_MS)
    bubbleReleaseTimers.set(el, timer)
    if (bubbleReleaseLive) bubbleReleaseLive.add(timer)
  }
  function bubbleShouldKeep(el, isRecent) {
    if (isRecent) {
      if (bubbleKeepSet) bubbleKeepSet.add(el)
      var t = bubbleReleaseTimers && bubbleReleaseTimers.get(el)
      if (t) { clearTimeout(t); bubbleReleaseTimers.delete(el); if (bubbleReleaseLive) bubbleReleaseLive.delete(t) }
      return true
    }
    if (bubbleVisibleNow(el)) {
      if (bubbleKeepSet) bubbleKeepSet.add(el)
      releaseBubbleLater(el)
      return true
    }
    return !!(bubbleKeepSet && bubbleKeepSet.has(el))
  }
  function clearLowMemoryState() {
    if (state.lowMemoryTimer !== null) {
      clearTimeout(state.lowMemoryTimer)
      state.lowMemoryTimer = null
    }
    state.lowMemory = false
    state.lowMemoryBelowSince = 0
    state.lowMemoryCheckAt = Date.now()
    safe(function () {
      if (document.body) document.body.classList.remove('__dshui-lowmem')
    })
  }

  function scheduleLowMemoryCheck() {
    if (state.lowMemoryTimer !== null || !state.installed) return
    state.lowMemoryTimer = setTimeout(function () {
      state.lowMemoryTimer = null
      if (!state.installed) return
      updateLowMemoryMode(true)
      if (state.lowMemory) scheduleLowMemoryCheck()
    }, 5000)
  }

  function updateLowMemoryMode(force) {
    if (!force && Date.now() - state.lowMemoryCheckAt < 5000) return
    state.lowMemoryCheckAt = Date.now()
    var bubbles = document.querySelectorAll('[data-message-bubble],[class*="bubble"],[class*="Bubble"]').length
    var rows = document.querySelectorAll(AI_STEP_SELECTOR).length
    var nodes = document.getElementsByTagName ? document.getElementsByTagName('*').length : document.querySelectorAll('*').length
    var over = bubbles > LOWMEM_BUBBLES || rows > LOWMEM_ROWS || nodes > LOWMEM_NODES
    if (over) {
      state.lowMemoryBelowSince = 0
      if (!state.lowMemory) {
        state.lowMemory = true
        document.body.classList.add('__dshui-lowmem')
        scheduleLowMemoryCheck()
      }
      return
    }
    if (!state.lowMemory) return
    if (!state.lowMemoryBelowSince) state.lowMemoryBelowSince = Date.now()
    if (Date.now() - state.lowMemoryBelowSince < 10000) return
    clearLowMemoryState()
    state.mutationStorm = false
    state.mutationStormSince = 0
    state.mutationStormCalmSince = 0
    state.mutationRate = 0
    state.mutationStamps = []
  }
  function collectFrostTargets() {
    var targets = []
    var card = findComposerCard()
    if (card && !isOurNode(card)) targets.push(card)
    if (state.lowMemory) {
      // 低内存模式下保留“视口内恢复”的气泡，否则下一次 markFrostSurfaces 会把它们又摘掉。
      if (bubbleKeepSet) {
        bubbleKeepSet.forEach(function (b) {
          if (b && b.isConnected && targets.indexOf(b) === -1) targets.push(b)
        })
      }
      return targets
    }
    var bubbles = findUserBubbles()
    state.frostBubbles = bubbles
    var firstRecent = Math.max(0, bubbles.length - BUBBLE_KEEP_RECENT)
    for (var i = 0; i < bubbles.length; i++) {
      if (!bubbleShouldKeep(bubbles[i], i >= firstRecent)) continue
      if (targets.indexOf(bubbles[i]) === -1) targets.push(bubbles[i])
    }
    // 滚动采样到的视口气泡也要保留，否则下一次 markFrostSurfaces 会把它摘掉。
    if (bubbleKeepSet) {
      bubbleKeepSet.forEach(function (b) {
        if (b && b.isConnected && targets.indexOf(b) === -1) targets.push(b)
      })
    }
    return targets
  }

  /**
   * 扩展表面的"安全判定"缓存（元素 → true/false）。
   * 判定要扫子树的计算样式，所以每个元素只算一次：鲸鱼挂件的面板是启动时一次性建好的，
   * 之后只切 display/class，不会中途长出 fixed 后代。
   */
  var frostExtraVerdicts = typeof WeakMap === 'function' ? new WeakMap() : null

  /** 这个元素是不是盖满整个视口（全屏遮罩那类）：是的话别糊它，否则整屏一起糊。 */
  function coversViewport(el) {
    return !!safe(function () {
      var rect = el.getBoundingClientRect()
      if (!rect) return true
      var vw = window.innerWidth || 0
      var vh = window.innerHeight || 0
      if (!vw || !vh) return false
      return rect.width >= vw * 0.9 && rect.height >= vh * 0.6
    }, true)
  }

  /**
   * 有没有 fixed 后代（只看 3 层深，够用且便宜）。
   * `backdrop-filter` 会让元素成为 fixed 后代的**包含块** —— 贴了玻璃，里面那些
   * `position:fixed` 的小浮层会以它为参照定位 → 直接跑位。所以：有 fixed 后代就不糊。
   * 拿不准（异常）时也当"有"，宁可不糊。
   */
  function hasFixedDescendant(el) {
    return !!safe(function () {
      var level = [el]
      for (var depth = 0; depth < 3 && level.length; depth++) {
        var next = []
        for (var i = 0; i < level.length; i++) {
          var kids = level[i].childNodes || []
          for (var j = 0; j < kids.length; j++) {
            var child = kids[j]
            if (!child || child.nodeType !== 1) continue
            var style = window.getComputedStyle(child)
            if (style && style.position === 'fixed') return true
            next.push(child)
          }
        }
        level = next
      }
      return false
    }, true)
  }

  function extraCoversViewport(el) {
    if (!coversViewport(el)) return false
    return !safe(function () {
      if (!el.getAttribute || (el.getAttribute('aria-modal') !== 'true' && !el.hasAttribute('data-shortcut-modal'))) return false
      var rect = el.getBoundingClientRect()
      var vw = window.innerWidth || 0
      var vh = window.innerHeight || 0
      return !!(rect && vw > 0 && vh > 0 && rect.width <= vw - 32 && rect.height <= vh - 32)
    }, false)
  }

  /** 一个扩展表面能不能安全地糊（不盖满屏、没有 fixed 后代、不和已糊的套娃）。 */
  function extraSurfaceSafe(el) {
    if (!el || isOurNode(el)) return false
    // 别套娃：双层 backdrop-filter 会糊成一片死白。只看祖先（closest 会命中自己）；
    // 输入卡上方浮动弹出层（[data-composer-overlay]）允许摆脱 [data-composer-card] 的标记限制。
    var inComposerOverlay = !!(el.closest && el.closest('[data-composer-overlay]'))
    var parent = el.parentElement
    if (parent && parent.closest) {
      var markedAncestor = parent.closest(FROST_MARK_SELECTOR)
      if (markedAncestor && !(inComposerOverlay && markedAncestor.hasAttribute && markedAncestor.hasAttribute('data-composer-card'))) {
        return false
      }
    }
    var cached = frostExtraVerdicts ? frostExtraVerdicts.get(el) : undefined
    if (cached !== undefined) return cached
    var ok = !extraCoversViewport(el) && !hasFixedDescendant(el)
    if (frostExtraVerdicts) frostExtraVerdicts.set(el, ok)
    return ok
  }

  function hasSelectedAncestor(out, el) {
    var cur = el && el.parentElement
    while (cur && cur !== document.body) {
      if (out.indexOf(cur) !== -1) return true
      cur = cur.parentElement
    }
    return false
  }

  /** 按选择器收一批表面，逐个过安全闸（最多 limit 个；fromBottom 时优先底部新卡片）。 */
  function collectSafeSurfaces(selector, limit, options) {
    var out = []
    var cap = limit || 24
    var fromBottom = !!(options && options.fromBottom)
    var filter = options && options.filter
    safe(function () {
      var nodes = document.querySelectorAll(selector)
      if (fromBottom) {
        for (var i = nodes.length - 1; i >= 0 && out.length < cap; i--) {
          if (filter && !filter(nodes[i])) continue
          if (!hasSelectedAncestor(out, nodes[i]) && extraSurfaceSafe(nodes[i])) out.push(nodes[i])
        }
        out.reverse()
      } else {
        for (var j = 0; j < nodes.length && out.length < cap; j++) {
          if (filter && !filter(nodes[j])) continue
          if (!hasSelectedAncestor(out, nodes[j]) && extraSurfaceSafe(nodes[j])) out.push(nodes[j])
        }
      }
    })
    return out
  }

  /** DSH 问答窗口（跟主表面同一套参数）。 */
  function collectQuestionFrostTargets() {
    if (state.lowMemory) return []
    return collectSafeSurfaces(QUESTION_FROST_SELECTOR, 4)
  }

  /** 二级面板：鲸鱼挂件的各级弹层（走 `FROST_PANEL_*` 那套参数）。 */
  function collectExtraFrostTargets() {
    if (state.lowMemory) return []
    return collectSafeSurfaces(EXTRA_FROST_SELECTOR, 24)
  }

  /** DSH 自己的二级面板（`role="dialog"` / `role="menu"` / `[data-menu-material]` 等），同一套安全闸与面板参数。 */
  function collectDshPanelTargets() {
    if (state.lowMemory) return []
    var list = collectSafeSurfaces(DSH_PANEL_SELECTOR, 24)
    return list.filter(function (el) {
      return !safe(function () {
        var isExplicitModalOrMenu =
          (el.getAttribute && el.getAttribute('aria-modal') === 'true') ||
          (el.hasAttribute && (
            el.hasAttribute('data-shortcut-modal') ||
            el.hasAttribute('data-menu-material') ||
            el.hasAttribute('data-trigger-menu') ||
            el.hasAttribute('data-subagent-panel') ||
            el.hasAttribute('data-install-registry')
          ))
        return !!el.closest('[data-conversation-scroll],[data-chat-flow],[class*="an3WzG_body"],[class*="wSkVaW_body"],[class*="an3WzG_viewArea"],[class*="wSkVaW_viewArea"],[class*="an3WzG_scrollBody"],[class*="wSkVaW_scrollBody"],[class*="V4vHZW_scroll"],[class*="EvIC1a_scroll"],[class*="Dc7zOa_scrollBody"]') ||
          (el.querySelectorAll('[data-chat-flow-key]').length > 2) ||
          (!isExplicitModalOrMenu && typeof el.innerText === 'string' && el.innerText.length > 500 && (el.offsetHeight || 0) > 300)
      }, false)
    })
  }

  /**
   * 聊天内的代码块/文件卡片（0.6.0，背景模式专属），同一套安全闸：
   * - 常规会话优先从底部收最近 200 张，防止老消息占满配额把当前底部卡片漏掉；
   * - lowMemory 长会话不再直接 return [] 清空全部，而是仅保留当前视口内可见的最多 40 张，
   *   既保性能又不会让可视区里的代码块/文件卡片变回实心白底。
   */
  function collectChatExtraTargets() {
    if (state.lowMemory) {
      return collectSafeSurfaces(EXTRA_CHAT_SELECTOR, 40, {
        fromBottom: true,
        filter: bubbleVisibleNow,
      })
    }
    return collectSafeSurfaces(EXTRA_CHAT_SELECTOR, 200, { fromBottom: true })
  }

  /** 长会话（lowMemory）/滚动/流式挂载后，专门同步当前视口内的代码块与文件卡片毛玻璃。 */
  function restoreViewportChatExtras() {
    if (!frostActive() || state.mode !== 'backdrop') return
    var chatExtras = collectChatExtraTargets()
    noteChatExtras(chatExtras)
    markChatColors(chatExtras)
    addFrostMarks(chatExtras, FROST_CHAT_CLASS)
    if (motionNow() >= state.navSettleUntil) removeFrostMarks(FROST_CHAT_CLASS, chatExtras)
  }

  /**
   * 这批高亮块里代码块/文件卡片各几个（诊断用）、并把数量记到 state 上。
   * 排序不能反：`extraSurfaceSafe` 的"祖先已糊就别套娃"闸门要靠面板**先**打完标，
   * 否则 DSH 弹窗里的代码块会被重复贴一层玻璃。
   */
  function noteChatExtras(els) {
    var blocks = 0
    var files = 0
    safe(function () {
      for (var i = 0; i < els.length; i++) {
        if (els[i].hasAttribute('data-presented-file')) files++
        else blocks++
      }
    })
    state.frostChatCount = els.length
    state.frostChatBlocks = blocks
    state.frostChatFiles = files
  }

  /** 把元素当前计算背景色写进指定的内联 CSS 变量，并记录原值供卸载时还原。 */
  function markInlineColorVar(els, varName, backup) {
    safe(function () {
      for (var i = 0; i < els.length; i++) {
        var el = els[i]
        var current = safe(function () {
          return el.style.getPropertyValue(varName)
        }, '')
        // 已写过原色、或元素已带毛玻璃类（此时计算背景已被 color-mix 替换）时，不再重复采样
        if (current) continue
        if (
          el.classList &&
          (el.classList.contains(FROST_CHAT_CLASS) || el.classList.contains(FROST_SURFACE_CLASS))
        ) {
          continue
        }
        var color = rgbTripletOf(
          safe(function () {
            return window.getComputedStyle(el).backgroundColor
          }, ''),
        )
        if (!color) continue
        backup.push({ el: el, prev: '' })
        safe(function () {
          el.style.setProperty(varName, color)
        })
      }
    })
  }

  function revertInlineColorVar(varName, backup) {
    safe(function () {
      for (var i = 0; i < backup.length; i++) {
        var entry = backup[i]
        if (!entry || !entry.el || !entry.el.style) continue
        if (entry.prev) entry.el.style.setProperty(varName, entry.prev)
        else entry.el.style.removeProperty(varName)
      }
    })
  }

  function markChatColors(els) {
    markInlineColorVar(els, CHAT_COLOR_VAR, state.chatColorBackup)
  }

  function revertChatColors() {
    var backup = state.chatColorBackup || []
    state.chatColorBackup = []
    revertInlineColorVar(CHAT_COLOR_VAR, backup)
  }

  /** 毛玻璃当前目标视觉快照：四组参数（主表面 / 气泡 / 代码块 / 面板与 DSH 面板）各一份。 */
  function frostTargetVisual() {
    return {
      blur: state.frost.blur,
      alpha: state.frost.alpha,
      bubbleMix: 100 - state.frost.bubbleTransparency,
      bubbleBlur: state.frost.bubbleBlur,
      chatMix: 100 - state.frost.bubbleTransparency,
      chatBlur: state.frost.bubbleBlur,
      panelCenter: state.frost.panelBottom,
      panelEdge: state.frost.panelTop,
      panelBlur: FROST_PANEL_BLUR,
      dshBlur: state.frost.dshBlur,
    }
  }

  /** 「关」的端点：卡片回原生透明度+零模糊、气泡/代码块回不透明、面板回不透明玻璃、模糊归零。 */
  function frostOffVisual(nativeAlpha) {
    return {
      blur: 0,
      alpha: nativeAlpha === undefined || nativeAlpha === null ? 0.85 : nativeAlpha,
      bubbleMix: 100,
      bubbleBlur: 0,
      chatMix: 100,
      chatBlur: 0,
      panelCenter: 1,
      panelEdge: 1,
      panelBlur: 0,
      dshBlur: 0,
    }
  }

  /** 把一份视觉快照写到 <body> 的 CSS 变量上（样式表本身不动）。 */
  function writeFrostVars(v) {
    safe(function () {
      var rgb = isDarkTheme() ? FROST_BG_DARK : FROST_BG_LIGHT
      var st = document.body.style
      st.setProperty('--dsniang-frost-rgb', rgb.join(','))
      st.setProperty('--dsniang-frost-blur', Math.round(v.blur * 100) / 100 + 'px')
      // 取整到 3 位：补间终点是浮点数时，变量/测试里不要出现 0.20000000000000007
      var fullAlpha = Math.round(v.alpha * 1000) / 1000
      var scaledAlpha = Math.round(fullAlpha * FROST_ALPHA_CENTER_RATIO * 1000) / 1000
      // 径向渐变：内部透（scaled）→ 边缘亮（full）；名义全白层另写 --dsniang-frost-alpha
      st.setProperty('--dsniang-frost-alpha', String(fullAlpha))
      st.setProperty('--dsniang-frost-alpha-center', String(scaledAlpha))
      st.setProperty('--dsniang-frost-alpha-edge', String(fullAlpha))
      // 二级面板：渐变两端（中心 = panelBottom、边缘 = panelTop）+ 面板模糊
      st.setProperty('--dsniang-frost-panel-top', String(state.frost.panelTop))
      st.setProperty('--dsniang-frost-panel-bottom', String(state.frost.panelBottom))
      st.setProperty('--dsniang-frost-panel-center', String(Math.round(v.panelCenter * 1000) / 1000))
      st.setProperty('--dsniang-frost-panel-edge', String(Math.round(v.panelEdge * 1000) / 1000))
      st.setProperty('--dsniang-frost-panel-blur', Math.round(v.panelBlur * 100) / 100 + 'px')
      // 气泡：颜色保留 % + 模糊；聊天内代码块 / 文件卡片同配方、独立变量（晚气泡一组错峰）
      st.setProperty(BUBBLE_MIX_VAR, Math.round(v.bubbleMix * 100) / 100 + '%')
      st.setProperty(BUBBLE_BLUR_VAR, Math.round(v.bubbleBlur * 100) / 100 + 'px')
      st.setProperty(CHAT_MIX_VAR, Math.round(v.chatMix * 100) / 100 + '%')
      st.setProperty(CHAT_BLUR_VAR, Math.round(v.chatBlur * 100) / 100 + 'px')
      st.setProperty('--dsniang-frost-dsh-blur', Math.round(v.dshBlur * 100) / 100 + 'px')
    })
  }

  function writeFrostVisual(v) {
    state.frostNow = {
      blur: v.blur,
      alpha: v.alpha,
      bubbleMix: v.bubbleMix,
      bubbleBlur: v.bubbleBlur,
      chatMix: v.chatMix,
      chatBlur: v.chatBlur,
      panelCenter: v.panelCenter,
      panelEdge: v.panelEdge,
      panelBlur: v.panelBlur,
      dshBlur: v.dshBlur,
    }
    writeFrostVars(state.frostNow)
  }

  /** 只改主表面「模糊 + 白层」：其它组保持当前值（没有当前快照时按目标值补齐）。 */
  function applyFrostVars(blur, alpha) {
    var base = state.frostNow
    var target = frostTargetVisual()
    var pick = function (key) {
      return base && typeof base[key] === 'number' ? base[key] : target[key]
    }
    writeFrostVisual({
      blur: blur,
      alpha: alpha,
      bubbleMix: pick('bubbleMix'),
      bubbleBlur: pick('bubbleBlur'),
      chatMix: pick('chatMix'),
      chatBlur: pick('chatBlur'),
      panelCenter: pick('panelCenter'),
      panelEdge: pick('panelEdge'),
      panelBlur: pick('panelBlur'),
      dshBlur: pick('dshBlur'),
    })
  }

  /**
   * "额外"参数 → `<body>` 的 CSS 变量：二级面板渐变两端（`panelTop/panelBottom`）、
   * 气泡透明度（换算成颜色保留百分比 `100 - T`）、气泡模糊、气泡自选颜色。
   * 跟模糊/白层同一个套路：值走变量、样式表不动（铁律 2）；面板上控件实时改这里。
   * 注意：毛玻璃开/关的错峰过渡期间这些变量由补间逐帧写，这里只同步气泡自选色，不能把它们
   * 一上来就钉到目标值（否则四组错峰淡入/淡出会在第一帧被冲掉）。
   */
  function applyExtraFrostVars() {
    safe(function () {
      var anim = state.frostAnim
      if (!anim || !anim.groups) {
        var target = frostTargetVisual()
        var base = state.frostNow
        var pick = function (key) {
          return base && typeof base[key] === 'number' ? base[key] : target[key]
        }
        writeFrostVisual({
          blur: pick('blur'),
          alpha: pick('alpha'),
          bubbleMix: target.bubbleMix,
          bubbleBlur: target.bubbleBlur,
          chatMix: target.chatMix,
          chatBlur: target.chatBlur,
          panelCenter: target.panelCenter,
          panelEdge: target.panelEdge,
          panelBlur: target.panelBlur,
          dshBlur: target.dshBlur,
        })
      }
      if (state.frost.bubbleColor) {
        document.body.style.setProperty(BUBBLE_COLOR_VAR, state.frost.bubbleColor)
      } else {
        document.body.style.removeProperty(BUBBLE_COLOR_VAR)
      }
    })
  }

  function clearFrostVars() {
    safe(function () {
      document.body.style.removeProperty('--dsniang-frost-rgb')
      document.body.style.removeProperty('--dsniang-frost-blur')
      document.body.style.removeProperty('--dsniang-frost-alpha')
      document.body.style.removeProperty('--dsniang-frost-alpha-center')
      document.body.style.removeProperty('--dsniang-frost-alpha-edge')
      document.body.style.removeProperty('--dsniang-frost-panel-top')
      document.body.style.removeProperty('--dsniang-frost-panel-center')
      document.body.style.removeProperty('--dsniang-frost-panel-edge')
      document.body.style.removeProperty('--dsniang-frost-panel-bottom')
      document.body.style.removeProperty('--dsniang-frost-panel-blur')
      document.body.style.removeProperty('--dsniang-frost-bubble-mix')
      document.body.style.removeProperty('--dsniang-frost-bubble-blur')
      document.body.style.removeProperty('--dsniang-frost-chat-mix')
      document.body.style.removeProperty('--dsniang-frost-chat-blur')
      document.body.style.removeProperty('--dsniang-frost-dsh-blur')
      document.body.style.removeProperty('--dsniang-bubble-color')
    })
  }

  // ── 统一补间时钟（v1.2.3-rc.1）────────────────────────────────────────────
  /** 补间统一缓动：起步快、收尾柔（与 ui-moments 的 --ease 同为「快出缓停」）。 */
  function easeOutCubic(t) {
    return 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3)
  }

  /**
   * 「毛玻璃参数」与「图层透明度」两处补间共用的一套节拍 + 一种缓动：
   *   · 进度按**墙钟**（motionNow）算，不按回调次数累加 —— 定时器被节流 / 漂移时总时长仍准；
   *   · 节拍仍是 16ms 的 setTimeout（测试桩能确定性地把补间推到终点，不依赖 rAF 队列）；
   *   · 返回 `{ cancel }`：取消后不再回调 onFrame，也不再排下一次节拍。
   */
  function startMotionTween(durationMs, onFrame, onDone) {
    // 首帧就前进一个节拍（与旧版 16ms 步进的首帧进度一致：调用后立刻能看到起步），
    // 计时总长仍按墙钟 durationMs 走到 100%（startedAt 往前挪一格）。
    var startedAt = motionNow() - FADE_STEP_MS
    var total = durationMs + FADE_STEP_MS
    var timer = null
    var cancelled = false
    function cancel() {
      cancelled = true
      if (timer !== null) {
        var id = timer
        timer = null
        safe(function () {
          clearTimeout(id)
        })
      }
    }
    function step() {
      timer = null
      if (cancelled) return
      var elapsed = motionNow() - startedAt
      var t = elapsed >= total ? 1 : (elapsed > 0 ? elapsed / total : 0)
      safe(function () {
        // 第二个参数是线性进度 t（0~1）：分组错峰补间按它算各自的局部进度
        onFrame(easeOutCubic(t), t)
      })
      if (t >= 1) {
        if (onDone) safe(onDone)
        return
      }
      timer = safe(function () {
        return setTimeout(step, FADE_STEP_MS)
      }, null)
    }
    step()
    return { cancel: cancel }
  }

  // ── 毛玻璃参数补间（切换时淡入淡出；不动页面元素自己的 transition）────────
  function cancelFrostTween() {
    var anim = state.frostAnim
    state.frostAnim = null
    if (anim && anim.clock) anim.clock.cancel()
    if (anim && anim.motionTracked) motionEnd()
  }

  /**
   * 把毛玻璃的「模糊 + 白层」从当前可见值平滑补间到目标值。
   * 走统一补间时钟：墙钟计时 + 16ms 节拍，测试里 advance(500) 能确定性地推到终点。
   */
  function tweenFrostVars(toBlur, toAlpha, durationMs, onDone) {
    cancelFrostTween()
    var from = state.frostNow || { blur: toBlur, alpha: toAlpha }
    if (!(durationMs > 0)) {
      applyFrostVars(toBlur, toAlpha)
      if (onDone) safe(onDone)
      return
    }
    var anim = {
      clock: null,
      onDone: onDone || null,
      motionTracked: true,
    }
    state.frostAnim = anim
    motionBegin()
    anim.clock = startMotionTween(durationMs, function (ease) {
      if (state.frostAnim !== anim) return
      applyFrostVars(from.blur + (toBlur - from.blur) * ease, from.alpha + (toAlpha - from.alpha) * ease)
    }, function () {
      if (state.frostAnim !== anim) return
      var done = anim.onDone
      state.frostAnim = null
      if (anim.motionTracked) motionEnd()
      if (done) safe(done)
    })
  }

  /**
   * 毛玻璃开 / 关的错峰过渡：四组元素各自从 from 补间到 to，按 120ms 依次启动
   * （输入卡片 / 问答表面 → 气泡 → 代码块 / 文件卡片 → 二级面板 / DSH 面板）。
   * 每组自己仍是原来的 420ms 渐入渐出（FADE_MS，快出缓停），只拉长组间间隔；总 780ms。
   */
  function tweenFrostToggle(to, onDone) {
    cancelFrostTween()
    var base = state.frostNow
    var from = base
      ? {
          blur: base.blur,
          alpha: base.alpha,
          bubbleMix: base.bubbleMix,
          bubbleBlur: base.bubbleBlur,
          chatMix: base.chatMix,
          chatBlur: base.chatBlur,
          panelCenter: base.panelCenter,
          panelEdge: base.panelEdge,
          panelBlur: base.panelBlur,
          dshBlur: base.dshBlur,
        }
      : to
    var anim = { clock: null, onDone: onDone || null, motionTracked: true, groups: true }
    state.frostAnim = anim
    motionBegin()
    var total = FROST_TOGGLE_MS
    var localEase = function (elapsed, delayMs) {
      var local = (elapsed - delayMs) / FROST_GROUP_MS
      if (local <= 0) return 0
      if (local >= 1) return 1
      return easeOutCubic(local)
    }
    var lerp = function (a, b, p) {
      return a + (b - a) * p
    }
    anim.clock = startMotionTween(total, function (ease, linear) {
      if (state.frostAnim !== anim) return
      var raw = typeof linear === 'number' ? linear : 0
      var elapsed = raw * total
      var pSurface = localEase(elapsed, 0)
      var pBubble = localEase(elapsed, FROST_GROUP_STAGGER)
      var pChat = localEase(elapsed, FROST_GROUP_STAGGER * 2)
      var pPanel = localEase(elapsed, FROST_GROUP_STAGGER * 3)
      writeFrostVisual({
        blur: lerp(from.blur, to.blur, pSurface),
        alpha: lerp(from.alpha, to.alpha, pSurface),
        bubbleMix: lerp(from.bubbleMix, to.bubbleMix, pBubble),
        bubbleBlur: lerp(from.bubbleBlur, to.bubbleBlur, pBubble),
        chatMix: lerp(from.chatMix, to.chatMix, pChat),
        chatBlur: lerp(from.chatBlur, to.chatBlur, pChat),
        panelCenter: lerp(from.panelCenter, to.panelCenter, pPanel),
        panelEdge: lerp(from.panelEdge, to.panelEdge, pPanel),
        panelBlur: lerp(from.panelBlur, to.panelBlur, pPanel),
        dshBlur: lerp(from.dshBlur, to.dshBlur, pPanel),
      })
    }, function () {
      if (state.frostAnim !== anim) return
      var done = anim.onDone
      state.frostAnim = null
      if (anim.motionTracked) motionEnd()
      writeFrostVisual(to)
      if (done) safe(done)
    })
  }

  /** 立刻摘掉毛玻璃的一切痕迹（补间中的参数一并停掉）。 */
  function teardownFrostInstant() {
    cancelFrostTween()
    safe(function () {
      document.body.classList.remove(FROST_CLASS)
      clearFrostVars()
      clearFrostSurface()
    })
    revertFrostBackdrop()
    revertLayering()
  }

  /**
   * 直写目标参数（滑块拖动 / API）：如果淡入补间还在跑就停掉它，避免滑块被动画
   * 往回拽；淡出补间带 onDone（要收尾卸载），不打断。
   */
  function setFrostNow(blur, alpha) {
    if (state.frostAnim && !state.frostAnim.onDone) {
      cancelFrostTween()
      // 主动改滑块 / API：直接落到目标参数（含三组元素），别把错峰补间停在半路
      var target = frostTargetVisual()
      writeFrostVisual({
        blur: blur,
        alpha: alpha,
        bubbleMix: target.bubbleMix,
        bubbleBlur: target.bubbleBlur,
        chatMix: target.chatMix,
        chatBlur: target.chatBlur,
        panelCenter: target.panelCenter,
        panelEdge: target.panelEdge,
        panelBlur: target.panelBlur,
        dshBlur: target.dshBlur,
      })
      return
    }
    applyFrostVars(blur, alpha)
  }

  /** 把 CSS 颜色解析成 0~1 亮度；解析不出来返回 null。 */
  function luminanceOfColor(value) {
    var text = String(value || '').trim()
    var m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text)
    var r
    var g
    var b
    if (m) {
      r = Number(m[1])
      g = Number(m[2])
      b = Number(m[3])
    } else {
      var hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)
      if (!hex) return null
      var h = hex[1]
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
      r = parseInt(h.slice(0, 2), 16)
      g = parseInt(h.slice(2, 4), 16)
      b = parseInt(h.slice(4, 6), 16)
    }
    if (!isFinite(r) || !isFinite(g) || !isFinite(b)) return null
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  }

  /**
   * 当前是不是深色主题。
   * DSH 真实投影 = `body[data-ds-dark-theme]`（见 ui 主题代码：「依据当前配色方案设置
   * body[data-ds-dark-theme]」），所以优先看属性；CSS 别名 token 只当兜底。
   */
  function isDarkTheme() {
    var body = null
    var root = null
    try {
      body = document.body
      root = document.documentElement
    } catch (err) {}
    var has = function (el, attr) {
      try {
        return !!(el && el.hasAttribute && el.hasAttribute(attr))
      } catch (err) {
        return false
      }
    }
    var attrOf = function (el, attr) {
      try {
        return String((el && el.getAttribute && el.getAttribute(attr)) || '')
      } catch (err) {
        return ''
      }
    }
    if (has(body, 'data-ds-dark-theme') || has(root, 'data-ds-dark-theme')) return true
    if (attrOf(body, 'data-theme') === 'dark' || attrOf(root, 'data-theme') === 'dark') return true
    if (attrOf(body, 'data-color-scheme') === 'dark' || attrOf(root, 'data-color-scheme') === 'dark') return true
    try {
      if (root && root.classList && (root.classList.contains('dark') || root.classList.contains('theme-dark'))) return true
      if (body && body.classList && (body.classList.contains('dark') || body.classList.contains('theme-dark'))) return true
    } catch (err) {}
    // 兜底 ①：html { color-scheme }（DSH 主题投影会写）
    try {
      var scheme = String(window.getComputedStyle(root).colorScheme || '')
      if (/^dark/i.test(scheme)) return true
      if (/^light/i.test(scheme)) return false
    } catch (err) {}
    // 兜底 ②：主题别名 token —— 只有明确偏暗的底色才算深色；浅色 paper #f7f8fa 不能误判
    var bg = ''
    try {
      bg = String(window.getComputedStyle(root).getPropertyValue('--dsw-alias-bg-base') || '')
    } catch (err) {}
    if (!bg) {
      try {
        bg = String(window.getComputedStyle(body).getPropertyValue('--dsw-alias-bg-base') || '')
      } catch (err) {}
    }
    var luminance = luminanceOfColor(bg)
    if (luminance !== null) return luminance < 0.5
    // 兜底 ③：系统偏好
    try {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return true
    } catch (err) {}
    return false
  }

  /**
   * 读输入卡片**原生**底色的透明度（毛玻璃接管它之前）。
   * DSH 的卡片自带 rgba(255,255,255,0.85) 这样的近实心白底 —— 毛玻璃的白层
   * 如果从 0 起步、退回 0，接管/归还的瞬间会闪一下白光；从原生透明度起步、
   * 再退回原生透明度，两端就是无缝的。读不到就回落 0.85。
   */
  function readNativeFrostAlpha() {
    var alpha = safe(function () {
      var card = findComposerCard()
      if (!card) return null
      var color = String(window.getComputedStyle(card).backgroundColor || '')
      var match = /rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(?:\s*,\s*([\d.]+))?/.exec(color)
      if (!match) return null
      if (match[1] === undefined) return 1
      return Math.min(1, Math.max(0, Number(match[1])))
    }, null)
    return alpha === null ? 0.85 : alpha
  }

  /** CSS 颜色的 `rgb(r,g,b)` 三元组（认 rgb/rgba/#hex；全透明或认不出来返回 null）。 */
  function rgbTripletOf(text) {
    var value = String(text === null || text === undefined ? '' : text)
      .trim()
      .toLowerCase()
    var rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(value)
    if (rgba) {
      if (rgba[4] !== undefined && Number(rgba[4]) === 0) return null // 全透明＝没有自己的底色
      return 'rgb(' + rgba[1] + ',' + rgba[2] + ',' + rgba[3] + ')'
    }
    var hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value)
    if (hex) {
      var body = hex[1]
      if (body.length === 3) {
        body = body.charAt(0) + body.charAt(0) + body.charAt(1) + body.charAt(1) + body.charAt(2) + body.charAt(2)
      }
      return (
        'rgb(' +
        parseInt(body.slice(0, 2), 16) +
        ',' +
        parseInt(body.slice(2, 4), 16) +
        ',' +
        parseInt(body.slice(4, 6), 16) +
        ')'
      )
    }
    return null
  }

  function markBubbleColors(bubbles) {
    // 用户自选了颜色：气泡原色自动跟随关闭（<body> 上的变量压过一切），元素上不再写
    if (state.frost.bubbleColor) return
    markInlineColorVar(bubbles, BUBBLE_COLOR_VAR, state.bubbleColorBackup)
  }

  /** `rgb(r,g,b)` → `#rrggbb`（给取色器初始值用；认不出来返回 null）。 */
  function hexOfRgbTriplet(rgb) {
    var match = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(String(rgb || ''))
    if (!match) return null
    var hex = function (n) {
      return ('0' + Math.min(255, Number(n)).toString(16)).slice(-2)
    }
    return '#' + hex(match[1]) + hex(match[2]) + hex(match[3])
  }

  /** 取色器当前应显示的颜色：自选色 > 第一条气泡的原色 > 浅蓝兜底 `#e8f0fe`。 */
  function effectiveBubbleHex() {
    if (state.frost.bubbleColor) return state.frost.bubbleColor
    var bubbles = state.frostBubbles || []
    for (var i = 0; i < bubbles.length; i++) {
      var hex = hexOfRgbTriplet(
        rgbTripletOf(
          safe(function () {
            return window.getComputedStyle(bubbles[i]).backgroundColor
          }, ''),
        ),
      )
      if (hex) return hex
    }
    return '#e8f0fe'
  }

  /** 还原气泡上的内联变量（只动我们自己写的那一个属性）。 */
  function revertBubbleColors() {
    var backup = state.bubbleColorBackup || []
    state.bubbleColorBackup = []
    revertInlineColorVar(BUBBLE_COLOR_VAR, backup)
  }

  /** 给一组元素打标（幂等：已带类的不再写，避免观察者自激）。 */
  function addFrostMarks(targets, className) {
    safe(function () {
      for (var i = 0; i < targets.length; i++) {
        if (!targets[i].classList.contains(className)) targets[i].classList.add(className)
      }
    })
  }

  /** 摘掉某类标记；给了 keep 就只摘"不在名单里"的那些（气泡滚出 / 面板出栈）。 */
  function removeFrostMarks(className, keep) {
    safe(function () {
      var marked = document.querySelectorAll('.' + className)
      for (var i = 0; i < marked.length; i++) {
        if (!keep || keep.indexOf(marked[i]) === -1) marked[i].classList.remove(className)
      }
    })
  }

  /** 扩展表面（问答窗口 + 二级面板）：观察者里立即调，很便宜（查询 + 缓存过的判定）。 */
  function markExtraFrostSurfaces() {
    var questions = collectQuestionFrostTargets()
    var panels = collectExtraFrostTargets()
    var dshPanels = collectDshPanelTargets()
    state.frostPanelCount = panels.length
    state.frostDshCount = dshPanels.length
    addFrostMarks(questions, FROST_SURFACE_CLASS)
    addFrostMarks(panels, FROST_PANEL_CLASS)
    addFrostMarks(dshPanels, FROST_PANEL_CLASS)
    // 面板标完再收聊天内高亮块（0.6.1）：收集时的"祖先已糊"闸门才看得见面板，防套娃
    var chatExtras = state.mode === 'backdrop' ? collectChatExtraTargets() : []
    noteChatExtras(chatExtras)
    markChatColors(chatExtras)
    addFrostMarks(chatExtras, FROST_CHAT_CLASS)
    state.frostExtraCount = questions.length + panels.length + dshPanels.length + chatExtras.length
  }

  /**
   * 全量打标，并记录状态供诊断：
   *   · 主表面 = 输入卡片 + 我的气泡（滑块参数）；
   *   · 问答窗口 = 跟主表面同一套参数；
   *   · 二级面板 = 鲸鱼挂件的弹层，走 `FROST_PANEL_*` 单独一套参数。
   * 两类各有各的类，也各清各自的过期标记；全程只加类，不动布局。
   */
  function isLongSessionForMark() {
    return !!safe(function () {
      if (state.lowMemory) return true
      var n = document.getElementsByTagName ? document.getElementsByTagName('*').length : document.querySelectorAll('*').length
      return n > 5000 || document.querySelectorAll(AI_STEP_SELECTOR).length > 500
    }, false)
  }
  var frostSurfaceTimer = null
  function scheduleFrostSurfaces() {
    if (frostSurfaceTimer !== null) return
    frostSurfaceTimer = setTimeout(function () {
      frostSurfaceTimer = null
      markFrostSurfaces()
    }, 120)
  }

  function markFrostSurfaces() {
    updateLowMemoryMode()
    var primary = collectFrostTargets()
    var questions = collectQuestionFrostTargets()
    var panels = collectExtraFrostTargets()
    var dshPanels = collectDshPanelTargets()
    var surfaceTargets = primary.slice()
    for (var i = 0; i < questions.length; i++) {
      if (surfaceTargets.indexOf(questions[i]) === -1) surfaceTargets.push(questions[i])
    }
    var allPanels = panels.concat(dshPanels)
    state.frostTargetCount = primary.length
    state.frostPanelCount = panels.length
    state.frostDshCount = dshPanels.length
    // 气泡的"原色"要写进它们自己的内联变量（方案 B 的基础）；卡片和问答窗口不吃这个
    markBubbleColors(state.frostBubbles || [])
    addFrostMarks(surfaceTargets, FROST_SURFACE_CLASS)
    addFrostMarks(allPanels, FROST_PANEL_CLASS)
    // 聊天内的代码块/文件卡片（0.6.0）：**背景模式专属** —— 壁纸垫底、这些高亮块
    // 直接坐在图上；纹理模式不动它们（壁纸压顶，多糊一层只会一起被染色）。
    // 面板先标完再收（0.6.1）：这样"祖先已糊"的闸门能挡掉 DSH 弹窗里的代码块（防套娃）。
    var chatExtras = state.mode === 'backdrop' ? collectChatExtraTargets() : []
    noteChatExtras(chatExtras)
    markChatColors(chatExtras)
    state.frostExtraCount = questions.length + panels.length + dshPanels.length + chatExtras.length
    addFrostMarks(chatExtras, FROST_CHAT_CLASS)
    // 路由/会话切换稳定期内只补标不摘除，减少毛玻璃表面重建导致的闪烁；
    // 面板类同样只在非稳定期清理已失效节点。
    if (motionNow() >= state.navSettleUntil) {
      removeFrostMarks(FROST_SURFACE_CLASS, surfaceTargets)
      removeFrostMarks(FROST_PANEL_CLASS, allPanels)
      removeFrostMarks(FROST_CHAT_CLASS, chatExtras)
    }
  }

  /** 摘掉两类标记（关毛玻璃 / 卸载时用）。 */
  function clearFrostSurface() {
    removeFrostMarks(FROST_SURFACE_CLASS)
    removeFrostMarks(FROST_PANEL_CLASS)
    removeFrostMarks(FROST_CHAT_CLASS)
    revertBubbleColors()
    revertChatColors()
  }

  // ── 毛玻璃「通透化」：清掉卡片与消息区之间的不透明遮罩 ─────────────────────
  /** 元素的短标签（诊断用）。 */
  function nodeLabel(el) {
    return safe(function () {
      var cls = String(el.className || '').split(/\s+/)[0]
      return String(el.tagName || '').toLowerCase() + (cls ? '.' + cls : '')
    }, '?')
  }

  /** CSS 颜色的透明度（认 rgb/rgba/#hex/transparent；认不出来的写法当不透明）。 */
  function colorAlpha(text) {
    var value = String(text === null || text === undefined ? '' : text)
      .trim()
      .toLowerCase()
    if (!value || value === 'none' || value === 'transparent') return 0
    var rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(value)
    if (rgba) {
      if (rgba[4] === undefined) return 1
      var alpha = Number(rgba[4])
      return isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1
    }
    var hex = /^#([0-9a-f]{3,8})$/.exec(value)
    if (hex) {
      var body = hex[1]
      if (body.length === 4) return parseInt(body.charAt(3) + body.charAt(3), 16) / 255
      if (body.length === 8) return parseInt(body.slice(6, 8), 16) / 255
      return 1
    }
    // color-mix() / 具名色 / 已展开的 var()：拿不准就当不透明（清掉再逐字还原，不会丢原值）
    return 1
  }

  /** 这个元素是否画了背景（不透明底色，或渐变/图片）—— 画了就会挡住玻璃背后的内容。 */
  function hasPaintedBackground(el) {
    return !!safe(function () {
      var style = window.getComputedStyle(el)
      if (!style) return false
      var image = String(style.backgroundImage || 'none')
      if (image && image !== 'none') return true
      return colorAlpha(style.backgroundColor) > 0.02
    }, false)
  }

  /**
   * 「卡片 → 消息区」之间那条祖先链。两条边界都很关键：
   *   · 消息区自己不动 —— 它是消息的底，不是遮挡；
   *   · 走到**同时包含消息区的祖先**（应用窗口/面板底色那一层）就停 —— 否则会把
   *     整个界面清成透明。
   * 真实 DSH（座位嵌在滚动区里）= [卡片根容器, 座位]；兄弟式布局同理。
   */
  function frostScrimChain(card, transcript) {
    var chain = []
    if (!card || !transcript) return chain
    var node = card.parentElement
    var depth = 0
    while (node && depth < 12) {
      if (node === document.body || node === document.documentElement) break
      if (node === transcript) break
      if (node.contains(transcript)) break
      chain.push(node)
      node = node.parentElement
      depth++
    }
    return chain
  }

  /** 两次走查认出来的链是不是同一批节点（同一个元素、同样的顺序）。 */
  function sameChain(a, b) {
    if (!a || !b || a.length !== b.length) return false
    for (var i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false
    }
    return true
  }

  /** 链上各层的实况（诊断用：哪层还画着不透明底色，一眼定位）。 */
  function describeChain(chain) {
    return chain.map(function (el) {
      return {
        tag: el.tagName ? el.tagName.toLowerCase() : '',
        cls: String(el.className || '').slice(0, 80),
        painted: hasPaintedBackground(el),
        bg: safe(function () {
          return String(window.getComputedStyle(el).backgroundColor || '').slice(0, 40)
        }, ''),
      }
    })
  }

  /** 在旧账里找这个元素记过的原值（同一个元素被重复清时必须沿用**最初**那份）。 */
  function priorEntry(previous, el) {
    if (!previous) return null
    for (var i = 0; i < previous.length; i++) {
      if (previous[i].el === el) return previous[i]
    }
    return null
  }

  /**
   * 把链上"画了背景"的那几层清成透明，返回记账条目（原值 + 原优先级，用于逐字还原）。
   *
   * **幂等**：`previous` 里已经记过账的元素，沿用**最初**记下的原值 —— 绝不能把我们
   * 自己写上去的 `transparent` / `none` 当成"原值"再记一遍（那样关闭/卸载还原时写回的
   * 就是 `transparent`，页面上会留下我们改过的痕迹，"逐字还原"当场作废）。
   * 只对"又被画上底"的层产生新账。
   *
   * 上一版的 `frostBackupAlive()` / `frostChainAlive()` 两个"还活着吗"探针在 0.6.3 删掉了：
   * 它们只看 `isConnected`，看不出"链的形状变了"（React 换掉中间某一层）—— 而那正是
   * "切对话后背景失效"的根因。现在改成**每次都重认链 + 比形状**（`sameChain`）。
   */
  function clearFrostChain(chain, previous) {
    var entries = []
    safe(function () {
      for (var i = 0; i < chain.length; i++) {
        var el = chain[i]
        if (isOurNode(el)) continue
        if (!hasPaintedBackground(el)) continue
        var prior = priorEntry(previous, el)
        var props = {}
        for (var p = 0; p < FROST_SCRIM_PROPS.length; p++) {
          var prop = FROST_SCRIM_PROPS[p]
          props[prop] = prior
            ? prior.props[prop]
            : {
                value: el.style.getPropertyValue(prop),
                priority: stylePriority(el.style, prop),
              }
          el.style.setProperty(prop, prop === 'background-image' ? 'none' : 'transparent', 'important')
        }
        entries.push({ el: el, props: props })
      }
    })
    return entries
  }

  /** 把本轮重清的条目并入旧账，保留未重绘层的原始值。 */
  function mergeBackupEntries(previous, fresh) {
    var merged = previous && previous.entries ? previous.entries.slice() : []
    for (var i = 0; i < fresh.length; i++) {
      var hit = -1
      for (var j = 0; j < merged.length; j++) {
        if (merged[j] && merged[j].el === fresh[i].el) { hit = j; break }
      }
      if (hit >= 0) merged[hit] = fresh[i]
      else merged.push(fresh[i])
    }
    return merged
  }

  /** 记下这次清掉的层（诊断用 + 关闭/卸载时逐字还原）；同链重清按元素合并旧账。 */
  function commitFrostBackdrop(entries) {
    var merged = mergeBackupEntries(state.frostBackup, entries)
    state.frostBackup = { entries: merged }
    state.frostCleared = merged.map(function (entry) {
      return nodeLabel(entry.el)
    })
  }

  // ── 「背景」模式的整页透明化（0.3.2）：清掉会盖住 -1 壁纸的不透明页面底色 ───────
  /** 祖先层（从 `el.parentElement` 一路向上到 body 之前；`includeSelf` 时连自己一起收）。 */
  function ancestorsUpToBody(el, includeSelf) {
    var chain = []
    var node = includeSelf ? el : el && el.parentElement
    var depth = 0
    while (node && node !== document.body && node !== document.documentElement && depth < 12) {
      chain.push(node)
      node = node.parentElement
      depth++
    }
    return chain
  }

  /**
   * 页链：从消息区（`[data-conversation-scroll]`）一路向上到 body 的祖先层
   * （不含 body —— body 背景是 canvas 底色）。
   *
   * 0.6.3 起有**退路**：认不出滚动容器时（新会话首屏、hero/加载态、DSH 改结构），
   * 直接拿 `#root` 当锚点 —— 壁纸被盖住的那个底色通常就画在 `#root` 或它下面那几层上。
   * 没有这条退路时，"切对话那一瞬"会有一段时间没人清 → 用户看到的就是"背景失效"。
   */
  function pageScrimChain() {
    var scroller = safe(function () {
      return document.querySelectorAll('[data-conversation-scroll]')[0] || null
    }, null)
    if (scroller) return ancestorsUpToBody(scroller, false)
    var root = safe(function () {
      return document.getElementById('root')
    }, null)
    if (root) return ancestorsUpToBody(root, true)
    return []
  }

  /** 按账本逐字还原（背景两个长属性 + 原优先级）—— 通透化 / 整页底色 / 链外盖子共用。 */
  function restoreEntries(entries) {
    if (!entries || !entries.length) return
    safe(function () {
      for (var i = 0; i < entries.length; i++) {
        var entry = entries[i]
        if (!entry || !entry.el || !entry.el.style) continue
        for (var p = 0; p < FROST_SCRIM_PROPS.length; p++) {
          var prop = FROST_SCRIM_PROPS[p]
          var saved = entry.props[prop]
          if (saved.value) entry.el.style.setProperty(prop, saved.value, saved.priority || '')
          else entry.el.style.removeProperty(prop)
        }
      }
    })
  }

  function revertBackdropScrim() {
    var backup = state.backdropBackup
    state.backdropBackup = null
    state.backdropCleared = []
    state.backdropChain = null
    state.backdropChainDesc = []
    if (!backup) return
    restoreEntries(backup.entries)
  }

  /**
   * 把页链上**所有**"画了背景"的层清成透明（复用 `clearFrostChain`：只动
   * background-color / background-image 两个长属性、原值与优先级逐字记账）。
   *
   * 0.3.1 用类开关只覆盖了 `.BynINW_frame` / `.BynINW_centerCol`，真机依旧没图 ——
   * 说明还有没找到的层。这里不再猜选择器：**清到链上一个不透明层都不剩为止**，
   * 并把每层的实况写进诊断（`diag.json` 的 `backdrop.chain`），之后我能自己读数据验收。
   */
  function applyBackdropScrim() {
    // 与 `applyFrostBackdrop()` 同一个道理（见那里的注释）：**每次都重新认链**，
    // 不能因为"账本还在"就跳过 —— 切对话时页链上那几层会被 React 换掉。
    var chain = pageScrimChain()
    if (!chain.length) return false
    var previousEntries = state.backdropBackup ? state.backdropBackup.entries : null
    if (sameChain(chain, state.backdropChain)) {
      // 链没变 → 幂等重清（`previous` 保证同一元素沿用最初记下的原值）
      var again = clearFrostChain(chain, previousEntries)
      if (again.length) {
        var mergedAgain = mergeBackupEntries(state.backdropBackup, again)
        state.backdropBackup = { entries: mergedAgain }
        state.backdropCleared = mergedAgain.map(function (entry) {
          return nodeLabel(entry.el)
        })
      }
      state.backdropChainDesc = describeChain(chain)
      return true
    }
    var preserved = []
    if (previousEntries && previousEntries.length) {
      var stale = []
      for (var p = 0; p < previousEntries.length; p++) {
        if (chain.indexOf(previousEntries[p].el) !== -1) preserved.push(previousEntries[p])
        else stale.push(previousEntries[p])
      }
      if (stale.length) restoreEntries(stale)
      state.backdropRepairs++
    }
    state.backdropChain = chain
    var entries = clearFrostChain(chain, preserved)
    var merged = mergeBackupEntries({ entries: preserved }, entries)
    state.backdropBackup = { entries: merged }
    state.backdropCleared = merged.map(function (entry) {
      return nodeLabel(entry.el)
    })
    state.backdropChainDesc = describeChain(chain)
    return true
  }

  // ── 壁纸体检 + 链外盖子（0.6.4）─────────────────────────────────────────────
  /**
   * 这个元素是不是"弹窗/菜单的一部分"？—— 那时全屏那层变暗遮罩是**有意为之**，
   * 不能当成"盖子"清掉（用户 0.2.34 明确要的就是这层变暗效果）。
   */
  function insideModalLayer(el) {
    return !!safe(function () {
      var node = el
      var depth = 0
      while (node && node !== document.body && depth < 6) {
        var role = String(node.getAttribute ? node.getAttribute('role') || '' : '')
        if (role === 'dialog' || role === 'menu' || role === 'listbox') return true
        if (
          (node.hasAttribute && (
            node.hasAttribute('data-menu-material') ||
            node.hasAttribute('data-trigger-menu') ||
            node.hasAttribute('data-install-registry') ||
            node.hasAttribute('data-subagent-panel')
          )) ||
          (node.matches && node.matches(PANEL_MASK_SELECTOR)) ||
          (node.querySelector && node.querySelector(':scope > [role="dialog"]'))
        ) {
          return true
        }
        node = node.parentElement
        depth++
      }
      return false
    }, false)
  }

  /**
   * **谁盖住了壁纸？**（0.6.4）
   *
   * 用 `document.elementsFromPoint()` 在四个采样点做命中测试：壁纸层在最底
   * （`z-index:-1`、`pointer-events:none` 所以不会出现在命中结果里），因此
   * **任何**命中到的、"画了不透明背景 + 几乎铺满视口"的元素，就是盖住它的那一层。
   *
   * 为什么必须有这个：用户 2026-10-16 报「背景模式下切换对话，背景会失效」，
   * 而且是**整张壁纸彻底消失** —— 除了祖先链上被换节点（0.6.3 已修）之外，
   * 还可能冒出一个**不在祖先链上**的全屏不透明层（新会话的加载壳/hero 容器之类），
   * 0.3.2 那套"从消息区往上清"根本够不着它。这里按"谁真的盖着"来找，不猜选择器。
   */
  /** tooltip / popover / toast 之类的临时浮层：悬浮即出现，不能当成"盖住壁纸的加载壳"清掉。 */
  function isTransientOverlay(el) {
    return !!safe(function () {
      return !!(
        el &&
        el.closest &&
        el.closest('[role="tooltip"],[role="alert"],[data-tooltip],[data-slot*="tooltip"],[data-slot*="Tooltip"],[data-menu-material],[class*="_toast_"],[class*="IeL-4W_toast"],[class*="St8tea_toast"]')
      )
    }, false)
  }

  function scanWallpaperCovers() {
    var out = []
    safe(function () {
      if (state.mode !== 'backdrop') return
      var vw = window.innerWidth || 0
      var vh = window.innerHeight || 0
      if (!vw || !vh) return

      var isAlreadyClearedCover = function (el) {
        return !!(state.coverBackup && ledgerHas(state.coverBackup, el))
      }
      var isVisibleForCover = function (el) {
        return !!safe(function () {
          var cs = window.getComputedStyle(el)
          return !cs || (cs.display !== 'none' && cs.visibility !== 'hidden')
        }, true)
      }

      /** 这个元素算不算"盖住壁纸的盖子"（全部条件都满足才算）。 */
      var consider = function (el) {
        if (!el || el.nodeType !== 1 || el.isConnected === false) return false
        if (isOurNode(el)) return false
        if (isTransientOverlay(el)) return false
        if (el === document.documentElement) return false
        if (insideModalLayer(el)) return false
        if (!isVisibleForCover(el)) return false
        if (!coversViewport(el)) return false
        if (!isAlreadyClearedCover(el)) {
          if (!hasPaintedBackground(el)) return false
          var alpha = safe(function () {
            return colorAlpha(window.getComputedStyle(el).backgroundColor)
          }, 0)
          if (el !== document.body && alpha < 0.85) return false
        }
        if (out.indexOf(el) === -1) out.push(el)
        return true
      }

      // ① 命中测试：**真的压在壁纸上面**的那一层（最准）
      if (typeof document.elementsFromPoint === 'function') {
        var points = [
          [Math.round(vw * 0.5), Math.round(vh * 0.3)],
          [Math.round(vw * 0.5), Math.round(vh * 0.7)],
          [Math.round(vw * 0.1), Math.round(vh * 0.5)],
          [Math.round(vw * 0.9), Math.round(vh * 0.5)],
        ]
        for (var i = 0; i < points.length; i++) {
          var stack = null
          try {
            stack = document.elementsFromPoint(points[i][0], points[i][1])
          } catch (err) {
            stack = null
          }
          if (!stack || !stack.length) continue
          for (var j = 0; j < stack.length; j++) {
            var el = stack[j]
            if (!el || el.nodeType !== 1) continue
            // 走到 html 就到顶了：那是 canvas 底色（画在壁纸下面），不是盖子
            if (el === document.documentElement) break
            if (insideModalLayer(el)) break
            if (isOurNode(el)) continue
            if (!hasPaintedBackground(el) && !isAlreadyClearedCover(el)) continue
            if (consider(el)) break
          }
        }
      }

      // ② 顶层容器与主面板容器的补扫：`pointer-events:none` 的浮层**命中测试看不见**
      //    （真实 `elementsFromPoint` 会跳过它们），而页面页头/加载壳经常挂在 body/#root/mainPanel 下。
      var parents = [document.body]
      var root = safe(function () {
        return document.getElementById('root')
      }, null)
      if (root) parents.push(root)
      var mainPanel = safe(function () {
        return document.querySelector('[class*="mP3x-q_mainPanel"],[class*="pI_x6G_mainPanel"],[class*="mP3x-q_centerCol"],[class*="pI_x6G_centerCol"]')
      }, null)
      if (mainPanel && parents.indexOf(mainPanel) === -1) parents.push(mainPanel)
      for (var p = 0; p < parents.length; p++) {
        var kids = (parents[p] && parents[p].childNodes) || []
        for (var k = 0; k < kids.length; k++) {
          if (kids[k] && kids[k].nodeType === 1) consider(kids[k])
        }
      }
    })
    return out
  }

  function ledgerHas(ledger, el) {
    for (var i = 0; i < ledger.length; i++) {
      if (ledger[i].el === el) return true
    }
    return false
  }

  /**
   * 把这次扫出来的"盖子"清掉（逐字记账）；**这次没扫到的旧账一律还回去**
   * （元素消失了 / 不再盖着了 / 弹窗关掉了）—— 保证我们只影响"正在盖住壁纸的那一层"。
   */
  function healWallpaperCovers(covers) {
    var ledger = state.coverBackup || (state.coverBackup = [])
    for (var i = ledger.length - 1; i >= 0; i--) {
      if (covers.indexOf(ledger[i].el) === -1) {
        restoreEntries([ledger[i]])
        ledger.splice(i, 1)
      }
    }
    for (var j = 0; j < covers.length; j++) {
      var el = covers[j]
      if (ledgerHas(ledger, el)) continue
      var entries = clearFrostChain([el], null)
      if (!entries.length) continue
      ledger.push(entries[0])
      state.coverCleared.push(nodeLabel(el))
      state.wallpaperRepairs++
    }
    state.coverCount = ledger.length
  }

  /** 还原所有"链外盖子"（切「关闭」/卸载时用）。 */
  function revertWallpaperCovers() {
    var ledger = state.coverBackup
    state.coverBackup = []
    state.coverCleared = []
    state.coverCount = 0
    if (!ledger || !ledger.length) return
    restoreEntries(ledger)
  }

  /**
   * 壁纸图层体检：缺层 / 被抹掉图 / 全透明 / 塌成 0 尺寸 / 卡死的淡出 / 没图地址。
   * 只在"该显示壁纸"的模式下报（`multiply` / `backdrop`），并且**画过一次之后**才报
   * （否则挂载首帧那一下会被当成异常，白白自愈一次）。
   */
  function layerHealth() {
    var issues = []
    safe(function () {
      if (state.mode !== 'multiply' && state.mode !== 'backdrop') return
      if (!state.layerPainted) return
      var layer = state.layer
      if (!layer || layer.isConnected === false || !layer.parentNode) {
        issues.push('detached')
        return
      }
      var intentionalFade = !!(
        state.fadingOut ||
        state.override ||
        state.restoreTimer !== null ||
        document.getElementById(LAYER2_ID) ||
        (state.layerAnims && state.layerAnims.length > 0)
      )
      var style = window.getComputedStyle(layer)
      var opacity = Number(style && style.opacity)
      if (!intentionalFade && isFinite(opacity) && opacity < 0.02) issues.push('transparent')
      var image = String((style && style.backgroundImage) || 'none')
      if (!image || image === 'none') issues.push('no-image')
      var rect = layer.getBoundingClientRect ? layer.getBoundingClientRect() : null
      if (!rect || rect.width < 2 || rect.height < 2) issues.push('collapsed')
      if (
        layer.classList &&
        layer.classList.contains('is-faded') &&
        !state.fadingOut &&
        state.restoreTimer === null
      ) {
        issues.push('stuck-fade')
      }
      if (!state.bgUrl) issues.push('no-url')
    })
    return issues
  }

  /** 按体检结论把图层修回来（补节点 / 重画图 / 摘掉卡死的淡出 / 重新拉一次图地址）。 */
  function healWallpaperLayer(issues) {
    if (!issues.length) return
    safe(function () {
      if (issues.indexOf('detached') !== -1) {
        state.layer = null
        installStyle()
        ensureLayer()
      }
      if (state.layer) {
        if (issues.indexOf('stuck-fade') !== -1) state.layer.classList.remove('is-faded')
        applyModeToLayer()
      }
      if (issues.indexOf('no-url') !== -1 && Date.now() - state.bgRetryAt > 3000) {
        state.bgRetryAt = Date.now()
        fetchStatus(readImage())
      }
    })
    state.wallpaperRepairs++
    state.wallpaperHealed = issues.slice()
  }

  /** 壁纸那一行的诊断文案（面板 / diag.json 都用它）。 */
  function wallpaperDiagText() {
    if (state.mode !== 'multiply' && state.mode !== 'backdrop') return '未启用'
    var bits = [state.layerPainted ? '在' : '未绘制']
    if (state.coverCount) {
      bits.push('已清链外盖子 ' + state.coverCount + ' 个（' + state.coverCleared.slice(0, 2).join('、') + '）')
    }
    if (state.wallpaperRepairs) bits.push('自愈 ' + state.wallpaperRepairs + ' 次')
    if (state.wallpaperHealed.length) bits.push('修过 ' + state.wallpaperHealed.join('/'))
    // 抢修延迟：≈0ms = 同步修在渲染之前（看不到白闪）；≥250ms = 只能等去抖那一遍（会闪）
    if (state.wallpaperLastLagMs !== null) bits.push('最近抢修延迟 ' + state.wallpaperLastLagMs + 'ms')
    return bits.join(' · ')
  }

  // ── 动效公共底座 + 帧时间探针（P0，0.7.0）────────────────────────────────
  /**
   * 单调时钟（帧探针用）：优先 `performance.now()`（不受挂钟回拨影响）。
   * 桩环境里 `performance.now` 跟着可控时钟走，测试可以精确断言帧率。
   */
  function motionNow() {
    if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') {
      return performance.now()
    }
    return Date.now()
  }

  /**
   * 现在允不允许跑**装饰性**动画（总开关 + 系统「减弱动态效果」+ 失焦/隐藏）。
   * **铁律**：之后的装饰动效都必须从这里走，不许各自 `setInterval` / 裸 rAF。
   * 现有核心过渡（模式切换、毛玻璃补间）不是装饰，不受总开关约束 ——
   * 它们只是**记账**给探针（`motionBegin`/`motionEnd`）。
   */
  function motionAllowed() {
    return state.motion.enabled && !state.motion.reduced && !state.motion.paused
  }

  /**
   * 入场 / 淡入闸门（v1.2.3-rc.1 追加）：不清除 reduced —— 系统「减弱动态」下不再一刀切归零，
   * 而是由 CSS 媒体查询降级为 90ms 纯 opacity 淡入淡出（参考 Astryx 层动效策略）。
   * 只尊重总开关与失焦暂停；轻量模式仍走纯 opacity 淡入。
   */
  function motionEnterAllowed() {
    return state.motion.enabled && !state.motion.paused
  }

  /** 动效闸门 → body 类：总开关关 / 系统减弱动态 / 失焦时，CSS 动画一律不跑；轻量模式另挂一类。 */
  function syncMotionClass() {
    safe(function () {
      if (!document.body) return
      var on = motionAllowed()
      if (on) document.body.classList.add(MOTION_ON_CLASS)
      else document.body.classList.remove(MOTION_ON_CLASS)
      if (state.motion.paused) document.body.classList.add(MOTION_PAUSED_CLASS)
      else document.body.classList.remove(MOTION_PAUSED_CLASS)
      if (state.motion.lite) document.body.classList.add(MOTION_LITE_CLASS)
      else document.body.classList.remove(MOTION_LITE_CLASS)
    })
  }

  /**
   * 设备能力粗判（只读、零权限）：≤4 线程或 ≤4GB 内存视作低配，直接进轻量模式。
   * 边界：拿不到这两个字段（Firefox/Safari 或桩环境）时按非低配处理，不会误伤。
   */
  function detectLowPowerDevice() {
    var low = false
    try {
      var nav = null
      try {
        if (typeof window !== 'undefined' && window && window.navigator) nav = window.navigator
      } catch (err) {}
      if (!nav) {
        try {
          if (typeof navigator !== 'undefined' && navigator) nav = navigator
        } catch (err) {}
      }
      var cores = nav ? Number(nav.hardwareConcurrency) : 0
      var mem = nav ? Number(nav.deviceMemory) : 0
      if (cores > 0 && cores <= 4) low = true
      if (mem > 0 && mem <= 4) low = true
    } catch (err) {}
    return low
  }

  /** 设置轻量模式并同步 body 类 / 诊断；reason: 'device' | 'manual'（不再按帧率自动降级：一次卡顿就把整场 Ink 动画换成淡入会误伤正常机器）。 */
  function applyMotionLite(lite, reason) {
    var next = !!lite
    var changed = state.motion.lite !== next
    state.motion.lite = next
    state.motion.liteReason = next ? String(reason || '') : ''
    if (changed) {
      syncMotionClass()
      refreshDiag()
    }
    return next
  }

  /** 启动时按设备能力决定初始档位；手动覆盖时以覆盖为准。 */
  function initMotionLite() {
    if (state.motion.liteManual !== null) return applyMotionLite(state.motion.liteManual, 'manual')
    return applyMotionLite(detectLowPowerDevice(), 'device')
  }

  function saveMotionSettings() {
    safe(function () {
      window.localStorage.setItem(MOTION_KEY, JSON.stringify({ enabled: state.motion.enabled === true }))
    })
  }

  /** 读回动效偏好（坏数据一律回落默认 = 开）。 */
  function loadMotionSettings() {
    var raw = safe(function () {
      return window.localStorage.getItem(MOTION_KEY)
    }, null)
    if (!raw) return
    var parsed = null
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      return
    }
    if (parsed && typeof parsed.enabled === 'boolean') state.motion.enabled = parsed.enabled
  }

  /** 注册一个动画（进 +1）。计数 0→1 时开探针。 */
  function motionBegin() {
    state.motionActiveCount++
    startMotionProbe()
  }

  /** 注销一个动画（进 -1）。计数归零时停探针 —— 只在有动画时采样，不空转耗电。 */
  function motionEnd() {
    state.motionActiveCount = Math.max(0, state.motionActiveCount - 1)
    if (state.motionActiveCount === 0) stopMotionProbe()
  }

  var motionLastFrameAt = 0

  function startMotionProbe() {
    if (state.motionFrame !== null) return
    if (typeof window.requestAnimationFrame !== 'function') return
    motionLastFrameAt = 0
    state.motionFrames = []
    state.motion.dropped = 0
    state.motion.longFrames = 0
    state.motionSummaryAt = 0
    var step = function (ts) {
      motionProbeStep(ts)
      state.motionFrame = safe(function () {
        return window.requestAnimationFrame(step)
      }, null)
    }
    state.motionFrame = safe(function () {
      return window.requestAnimationFrame(step)
    }, null)
    state.motion.animating = true
  }

  function stopMotionProbe() {
    if (state.motionFrame !== null && typeof window.cancelAnimationFrame === 'function') {
      safe(function () {
        window.cancelAnimationFrame(state.motionFrame)
      })
    }
    state.motionFrame = null
    state.motion.animating = false
    // **停采样时做一次收尾汇总**：短动画（< 500ms 的补间）等不到节流汇总就结束了，
    // 不收尾的话 fps/P95 永远是 0（0.7.0 自己踩的坑）。
    motionSummarize(motionNow())
    state.motionSummaryAt = 0
    // 样本与读数保留：诊断里显示"上一次动画的帧率"
  }

  /** 用滚动窗口里的样本算 fps 与 P95；样本不够（<2）时**保留上一轮读数**，别用 0 覆盖。 */
  function motionSummarize(at) {
    var frames = state.motionFrames
    if (frames.length >= 2) {
      var total = 0
      for (var i = 0; i < frames.length; i++) total += frames[i]
      var sorted = frames.slice().sort(function (a, b) {
        return a - b
      })
      var p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
      state.motion.fps = Math.round(1000 / (total / frames.length))
      state.motion.frameMsP95 = Math.round(p95)
    }
  }

  /**
   * 一帧：记帧间隔 → 掉帧/长帧计数 → 每 ~500ms 汇总 fps 与 P95。
   * rAF 回调带高精度时间戳（真实浏览器）；桩环境不带 → 回落 `motionNow()`。
   */
  function motionProbeStep(ts) {
    var at = typeof ts === 'number' && isFinite(ts) && ts > 0 ? ts : motionNow()
    var last = motionLastFrameAt
    motionLastFrameAt = at
    if (last && at > last) {
      var delta = at - last
      var budget = 1000 / 60
      state.motionFrames.push(delta)
      if (state.motionFrames.length > MOTION_WINDOW) state.motionFrames.shift()
      if (delta > budget * 2) state.motion.dropped++
      if (delta > 50) state.motion.longFrames++
    }
    if (!state.motionSummaryAt || at - state.motionSummaryAt > MOTION_SUMMARY_MS) {
      state.motionSummaryAt = at
      motionSummarize(at)
    }
  }

  /**
   * 系统「减弱动态效果」+ 窗口失焦/隐藏 → 动效自动停（0.7.0）。
   * 只装一次；`paused`/`reduced` 状态直接进诊断（`动效:` 那一行）。
   */
  var motionPrefsCleanup = null
  // ── 本地交互动效（v1.2.3-rc.1 二轮）：复制成功环 / 复制按钮反馈 / 步骤节点弹起 ─────────
  var localFxBound = false
  var localFxCleanup = null
  var copyWatch = null
  var stepMotionObserver = null

  /** 造一圈固定定位的扩散环（复制成功反馈用；从元素中心扩散，结束自删）。 */
  function spawnFxRing(cx, cy, opts) {
    return safe(function () {
      if (!document.body) return null
      var o = opts || {}
      var el = document.createElement('span')
      el.className = '__dshui-ripple'
      el.setAttribute('aria-hidden', 'true')
      var size = o.size || 30
      el.style.cssText =
        'left:' + Math.round(cx) + 'px;top:' + Math.round(cy) + 'px;width:' + size + 'px;height:' + size + 'px;' +
        (o.color ? 'border-color:' + o.color + ';' : '')
      document.body.appendChild(el)
      var ttl = (o.duration || 520) + (o.delay || 0) + 80
      var remove = function () {
        safe(function () {
          if (el.parentNode) el.parentNode.removeChild(el)
        })
      }
      if (typeof el.animate === 'function') {
        el.style.opacity = '0'
        try {
          var anim = el.animate(
            [
              { opacity: 0.5, transform: 'translate(-50%,-50%) scale(.25)' },
              { opacity: 0, transform: 'translate(-50%,-50%) scale(1)' },
            ],
            { duration: o.duration || 520, delay: o.delay || 0, easing: o.easing || 'cubic-bezier(.2,.75,.25,1)' },
          )
          if (anim) anim.onfinish = remove
        } catch (err) {}
      } else {
        el.classList.add('__dshui-ripple-css')
        if (o.delay) el.style.animationDelay = o.delay + 'ms'
      }
      setTimeout(remove, ttl)
      return el
    }, null)
  }

  function stopCopyWatch() {
    if (!copyWatch) return
    if (copyWatch.timer !== null) safe(function () { clearTimeout(copyWatch.timer) })
    if (copyWatch.observer) {
      safe(function () {
        try { copyWatch.observer.disconnect() } catch (err) {}
      })
    }
    copyWatch = null
  }

  function copyButtonLabelOf(btn) {
    if (!btn) return ''
    return (
      String((btn.getAttribute && (btn.getAttribute('aria-label') || btn.getAttribute('title'))) || '') +
      ' ' +
      String(btn.className || '') +
      ' ' +
      String(btn.textContent || '')
    )
  }

  function copyStateOf(btn) {
    if (!btn) return ''
    return (
      String((btn.getAttribute && btn.getAttribute('aria-label')) || '') +
      '|' +
      String(btn.textContent || '') +
      '|' +
      String((btn.getAttribute && btn.getAttribute('data-copied')) || '')
    )
  }

  function isCopyButtonTarget(target) {
    return safe(function () {
      var el = target && target.nodeType === 3 ? target.parentNode : target
      if (!el || !el.closest) return null
      var btn = el.closest('button')
      if (!btn) return null
      if (!btn.closest('[data-code-block-banner]')) return null
      return /复制|copy|copied|已复制/i.test(copyButtonLabelOf(btn)) ? btn : null
    }, null)
  }

  function playCopySuccess(btn) {
    if (!btn || !motionAllowed() || (state.motion && state.motion.lite)) return
    safe(function () {
      var r = btn.getBoundingClientRect ? btn.getBoundingClientRect() : null
      if (!r) return
      var cx = r.left + r.width / 2
      var cy = r.top + r.height / 2
      // 成功环：绿色细环从按钮中心扩散淡出（参考 Copy Button 的成功反馈）
      spawnFxRing(cx, cy, {
        size: Math.max(28, Math.min(44, Math.max(r.width, r.height) + 14)),
        color: 'var(--dsw-alias-state-success-primary,#01a241)',
        duration: 420,
        easing: 'cubic-bezier(.24,1,.4,1)',
      })
      if (typeof btn.animate === 'function') {
        btn.animate(
          [
            { transform: 'scale(1)' },
            { transform: 'scale(1.08)' },
            { transform: 'scale(.98)' },
            { transform: 'scale(1)' },
          ],
          { duration: 320, easing: 'cubic-bezier(.3,1.45,.5,1)' },
        )
      }
    })
  }

  /** 点击代码块复制按钮：等它真的从「复制」切到「已复制」（文本/aria/图标变化）后再播成功反馈。 */
  function armCopyFeedback(btn) {
    if (!btn || !motionAllowed() || (state.motion && state.motion.lite)) return
    stopCopyWatch()
    safe(function () {
      if (typeof btn.animate === 'function') {
        btn.animate(
          [
            { transform: 'scale(1)' },
            { transform: 'scale(.94)' },
            { transform: 'scale(1)' },
          ],
          { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' },
        )
      }
    })
    var snap = copyStateOf(btn)
    var watch = { btn: btn, observer: null, timer: null }
    var check = function () {
      if (!copyWatch || copyWatch !== watch) return
      var now = copyStateOf(btn)
      if (now === snap) return
      stopCopyWatch()
      playCopySuccess(btn)
    }
    watch.timer = setTimeout(function () {
      if (!copyWatch || copyWatch !== watch) return
      check()
      stopCopyWatch()
    }, 900)
    if (typeof MutationObserver === 'function') {
      try {
        var obs = new MutationObserver(function () { check() })
        obs.observe(btn, { attributes: true, attributeFilter: ['aria-label', 'title', 'data-copied'], childList: true, subtree: true, characterData: true })
        watch.observer = obs
      } catch (err) {}
    }
    copyWatch = watch
  }

  /** 步骤推进节点弹起：活动图标（data-step-process-icon）在 data-process-activity 变化时 pop .45s。 */
  function popStepIcon(icon) {
    if (!icon) return
    if (typeof icon.animate === 'function') {
      safe(function () {
        icon.animate(
          [
            { transform: 'scale(1)' },
            { transform: 'scale(1.28)' },
            { transform: 'scale(.96)' },
            { transform: 'scale(1)' },
          ],
          { duration: 450, easing: 'cubic-bezier(.3,1.45,.5,1)' },
        )
      })
      return
    }
    safe(function () {
      if (!icon.classList) return
      icon.classList.remove('__dshui-step-pop')
      icon.classList.add('__dshui-step-pop')
      setTimeout(function () {
        safe(function () { icon.classList.remove('__dshui-step-pop') })
      }, 480)
    })
  }

  function bindLocalFx() {
    if (localFxBound) return
    localFxBound = true
    safe(function () {
      var onClick = function (event) {
        if (state.disposed) return
        var target = event && event.target
        if (target && target.nodeType === 3) target = target.parentNode
        if (!target || !target.closest) return
        // 复制按钮：先按压回弹，等状态真正切换后再播成功环
        var copyBtn = isCopyButtonTarget(target)
        if (copyBtn) armCopyFeedback(copyBtn)
      }
      document.addEventListener('click', onClick, true)

      var stepObs = null
      if (typeof MutationObserver === 'function') {
        try {
          stepObs = new MutationObserver(function (records) {
            if (state.disposed) return
            if (!document.body || !document.body.classList.contains(AI_FX_CLASS)) return
            if (!motionAllowed() || (state.motion && state.motion.lite)) return
            for (var i = 0; i < records.length; i++) {
              var rec = records[i]
              if (rec.type !== 'attributes' || !rec.target) continue
              var nowVal = rec.target.getAttribute ? rec.target.getAttribute('data-process-activity') : null
              if (rec.oldValue === nowVal) continue
              var icon = rec.target.querySelector ? rec.target.querySelector('[data-step-process-icon]') : null
              if (icon) popStepIcon(icon)
            }
          })
          stepObs.observe(document.body, {
            attributes: true,
            attributeFilter: ['data-process-activity'],
            attributeOldValue: true,
            subtree: true,
          })
          stepMotionObserver = stepObs
        } catch (err) {}
      }

      localFxCleanup = function () {
        safe(function () { document.removeEventListener('click', onClick, true) })
        stopCopyWatch()
        if (stepObs) {
          safe(function () { try { stepObs.disconnect() } catch (err) {} })
        }
        if (stepMotionObserver === stepObs) stepMotionObserver = null
        safe(function () {
          var rings = document.querySelectorAll('.__dshui-ripple')
          for (var i = 0; i < rings.length; i++) {
            if (rings[i].parentNode) rings[i].parentNode.removeChild(rings[i])
          }
        })
        localFxCleanup = null
      }
    })
  }

  function stopLocalFx() {
    if (localFxCleanup) localFxCleanup()
    localFxBound = false
  }

  function watchMotionPrefs() {
    if (state.motionPrefsWatched) return
    state.motionPrefsWatched = true
    safe(initMotionLite)
    // Ink Switch 记录器随启动一次性绑定：面板走点击捕获（pendingInk），本体开关走 aria-checked 变更观察器
    bindInkRecorder()
    safe(watchHostInkSwitches)
    safe(bindThinkingDisclosureMotion)
    safe(bindLocalFx)
    safe(function () {
      var mq = null
      try {
        if (typeof window.matchMedia === 'function') {
          mq = window.matchMedia('(prefers-reduced-motion: reduce)')
          if (mq && mq.matches) state.motion.reduced = true
        }
      } catch (err) {}
      var syncReduced = function () {
        if (state.disposed) return
        try { state.motion.reduced = !!(mq && mq.matches) } catch (err) {}
        syncMotionClass()
        refreshDiag()
      }
      var onBlur = function () { if (state.disposed) return; state.motion.paused = true; syncMotionClass(); refreshDiag() }
      var onFocus = function () { if (state.disposed) return; state.motion.paused = false; syncMotionClass(); refreshDiag() }
      var onVisibility = function () { if (state.disposed) return; state.motion.paused = !!document.hidden; syncMotionClass(); refreshDiag() }
      if (mq && typeof mq.addEventListener === 'function') { try { mq.addEventListener('change', syncReduced) } catch (err) {} }
      window.addEventListener('blur', onBlur)
      window.addEventListener('focus', onFocus)
      try { document.addEventListener('visibilitychange', onVisibility) } catch (err) {}
      motionPrefsCleanup = function () {
        try { if (mq && typeof mq.removeEventListener === 'function') mq.removeEventListener('change', syncReduced) } catch (err) {}
        safe(function () { window.removeEventListener('blur', onBlur) })
        safe(function () { window.removeEventListener('focus', onFocus) })
        safe(function () { document.removeEventListener('visibilitychange', onVisibility) })
        motionPrefsCleanup = null
        state.motionPrefsWatched = false
      }
    })
  }

  /** `动效:` 那一行的诊断文案。 */
  function motionDiagText() {
    var m = state.motion
    var extra = []
    if (m.reduced) extra.push('系统减弱动态 → 自动停')
    if (m.paused) extra.push('失焦暂停')
    if (m.lite) {
      var why = m.liteReason === 'manual' ? '手动' : '低配设备'
      extra.push('轻量模式（' + why + '）')
    }
    if (!m.enabled) {
      return '关（总开关已关 · Ctrl+Shift+Alt+M）' + (extra.length ? ' · ' + extra.join(' · ') : '')
    }
    var bits = ['开'].concat(extra)
    if (m.animating) {
      bits.push('采样中 ' + (m.fps || 0) + 'fps · P95 ' + (m.frameMsP95 || 0) + 'ms')
    } else if (m.fps) {
      bits.push('上次 ' + m.fps + 'fps · P95 ' + m.frameMsP95 + 'ms')
    } else {
      bits.push('未采样')
    }
    if (m.dropped) bits.push('掉帧 ' + m.dropped)
    if (m.longFrames) bits.push('长帧 ' + m.longFrames)
    return bits.join(' · ')
  }

  /** 探针读数（status / diag 上报共用的那份）。 */
  function motionSnapshot() {
    return {
      enabled: state.motion.enabled,
      paused: state.motion.paused,
      reduced: state.motion.reduced,
      lite: !!state.motion.lite,
      liteReason: state.motion.liteReason || '',
      animating: state.motion.animating,
      fps: state.motion.fps,
      frameMsP95: state.motion.frameMsP95,
      dropped: state.motion.dropped,
      longFrames: state.motion.longFrames,
    }
  }

  /**
   * 让玻璃背后真的有东西可糊 —— 这是"毛玻璃像不像玻璃"的关键一步。
   *
   * 真实 DSH 的输入区座位（`Dc7zOa_composerSeat`）自带一条遮罩：
   *   background:linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-base) 0%, transparent) 0, var(--dsw-alias-bg-base) 36px)
   * —— 从透明渐变到页面底色，把**从输入区下面滚过的消息整段擦掉**。玻璃背后于是
   * 永远是一块纯色，`backdrop-filter` 糊什么都看不出来：这就是"和没开一样"的根因。
   * 清掉这条链上的不透明底色/渐变，消息才会真的从玻璃下面穿过 → 才有分层感。
   *
   * 只改 background-color / background-image 两个长属性，原值与 !important 标记
   * 逐字记下，关掉毛玻璃 / 切「关闭」/ 卸载时原样写回。
   */
  function applyFrostBackdrop() {
    // ① 每次都重新认一遍链（成本 = 两次查询 + 一次 ≤12 层祖先走查）。
    //    **不能**拿"账本还在"当"没事"：切对话时 React 会把座位/卡片根节点换掉，
    //    这时 `state.frostBackup` 依旧非空（指针却指向脱离文档的旧节点），
    //    老代码用 `!state.frostBackup` 挡住重跑 → 新节点带着应用底色 → 壁纸被盖住
    //    （用户 2026-10-16：「背景模式下切换对话，背景会失效」的根因）。
    var card = findComposerCard()
    var transcript = currentTranscript(card)
    var chain = card && transcript ? frostScrimChain(card, transcript) : []
    if (!chain.length) {
      // 认不出消息区：**保留旧账**（别把已经清好的层还回去），降频重试
      return false
    }
    if (sameChain(chain, state.frostChain)) {
      // ② 链没变 → 幂等重清：只有"又被画上底"的层会产生新账（原来的廉价重试）；
      //    `previous` 保证同一元素沿用最初记下的原值，重复清也不会污染还原账本
      var again = clearFrostChain(chain, state.frostBackup && state.frostBackup.entries)
      if (again.length) commitFrostBackdrop(again)
      state.frostClearedReady = true
      return true
    }
    // ③ 链变了 / 节点被 React 换掉 → 先把旧账逐字还回去（旧节点多半已脱离文档，
    //    还回去也无害），再按新链清一遍并重新记账
    if (state.frostBackup) {
      revertFrostBackdrop()
      state.frostRepairs++
    }
    state.frostChain = chain
    var entries = clearFrostChain(chain)
    if (entries.length) commitFrostBackdrop(entries)
    state.frostClearedReady = true
    return true
  }

  function revertFrostBackdrop() {
    var backup = state.frostBackup
    state.frostBackup = null
    state.frostCleared = []
    state.frostChain = null
    state.frostClearedReady = false
    if (!backup) return
    restoreEntries(backup.entries)
  }

  /**
   * 一次性迁移：0.2.29 及更早，玻璃背后被应用自己的遮罩挡着，参数怎么调都看不出来
   * —— 于是不少存档里躺着"等于没开"的值（模糊 0~1px、白层 15%）。通透化之后这种值
   * 反而更糟：消息会**清晰地**从卡片下面穿过。所以把**低于出厂默认**的旧值一次性提到
   * 出厂默认（只升不降：比默认更"重"的口味原样保留）；迁移标记写在 localStorage 里，
   * 只发生一次，之后一律以滑块为准。
   */
  function migrateFrostSettings() {
    var done = safe(function () {
      return window.localStorage.getItem(FROST_GLASS_KEY)
    }, null)
    safe(function () {
      window.localStorage.setItem(FROST_GLASS_KEY, '1')
    })
    if (done) return false
    var changed = false
    if (state.frost.blur < FROST_BLUR_DEFAULT) {
      state.frost.blur = FROST_BLUR_DEFAULT
      changed = true
    }
    if (state.frost.alpha < FROST_ALPHA_DEFAULT) {
      state.frost.alpha = FROST_ALPHA_DEFAULT
      changed = true
    }
    if (changed) saveFrostSettings()
    return changed
  }

  // ── 分层：把输入区抬成覆盖层，让聊天记录延伸到玻璃下面 ────────────────────
  var LAYER_PROPS = ['position', 'left', 'right', 'bottom', 'top', 'width', 'zIndex']

  /** 读 !important 标记（某些最小 DOM 实现没有这个方法，做一次防御）。 */
  function stylePriority(style, prop) {
    return (
      safe(function () {
        return style && style.getPropertyPriority ? style.getPropertyPriority(prop) : ''
      }, '') || ''
    )
  }

  /**
   * 让聊天记录的下界更低：把输入区从流式布局里**抬成绝对定位的覆盖层**，
   * 消息区因此铺满整个会话列，聊天记录就会从毛玻璃下面滚过去；
   * 再给消息区补一段底部留白，保证最后一条消息不会被卡片盖住。
   *
   * 只在能明确认出「消息区 + 输入区 + 共同父容器」时才动手，并把原值存进
   * state.layerBackup，任何一步不对就整体还原（关闭/卸载也会还原）。
   */
  function applyLayering(on) {
    if (!on) {
      revertLayering()
      return false
    }
    if (state.layeringApplied) return true // 已经认过并处理过（含"应用自带、我们没动"）
    var card = findComposerCard()
    if (!card) return false
    var transcript = findTranscriptScroller(card)
    if (!transcript) {
      state.transcriptMissAt = Date.now()
      return false
    }
    var holder = transcript.parentElement
    if (!holder) return false

    // ── 情况 A：输入区**就在滚动容器内部**（sticky 在底部）→ 应用自带分层 ──────
    // 真实 DSH 就是这个形状：`Dc7zOa_scrollBody[data-conversation-scroll]` 里装着
    // 全部消息**和** `Dc7zOa_composerSeat`，消息本来就贴着输入区下面滚过去。
    // 这时一行布局都不能动 —— 把嵌在滚动区里的座位改成绝对定位会真的弄坏布局。
    if (transcript.contains(card)) {
      state.layeringApplied = true
      state.frostLayered = true
      state.layeringInfo = {
        native: true,
        reason: 'composer-inside-scroller',
        overlayPosition: safe(function () {
          return String(window.getComputedStyle(card.parentElement).position || '')
        }, ''),
        existingPad: Math.round(
          safe(function () {
            var value = parseFloat(String(window.getComputedStyle(transcript).paddingBottom || '0'))
            return isFinite(value) && value > 0 ? value : 0
          }, 0),
        ),
        addPad: 0,
        needsPosition: false,
        changed: false,
        applied: true,
      }
      return true
    }

    // 覆盖层 = holder（消息区与输入区的共同父容器）的直接子元素里、包含卡片的那一层。
    // 兄弟式布局（Dc7zOa_body > { scrollBody, composerSeat }）下，只有把"座位"整层抬出
    // 流式布局，scrollBody 才会把座位空出来的高度填满，聊天记录才能真正延伸到玻璃下面
    // （卡片上一层的 RlGAzG_root 抬出去没用）。
    var overlay = null
    var node = card
    var depth = 0
    while (node && depth < 8) {
      if (node.parentElement === holder) {
        overlay = node
        break
      }
      if (node === document.body || node === document.documentElement || !node.parentElement) break
      node = node.parentElement
      depth++
    }
    if (!overlay || overlay === holder) return false
    if (overlay === document.body || overlay === document.documentElement) return false
    if (!overlay.contains(card)) return false

    var overlayRect = rectOf(overlay)
    var cardRect = rectOf(card)
    var pad = Math.round(((overlayRect && overlayRect.height) || (cardRect && cardRect.height) || 120) + 24)
    if (pad > 320) pad = 320

    // ── 「能不动就不动」：先看应用自己做到哪一步了 ────────────────────────────
    // 真实 DSH 的座位（Dc7zOa_composerSeat）本身就已经是绝对/粘性定位、消息区也
    // 已经铺到卡片下面 —— 那种情况下我们只需要补"最后一条消息不会被挡住"的底部
    // 留白（而且只补缺的那部分），定位一概不碰。
    var overlayPosition = safe(function () {
      return String(window.getComputedStyle(overlay).position || '')
    }, '')
    var needsPosition = overlayPosition === 'static' && !overlay.style.getPropertyValue('position')
    var existingPad = safe(function () {
      var value = parseFloat(String(window.getComputedStyle(transcript).paddingBottom || '0'))
      return isFinite(value) && value > 0 ? value : 0
    }, 0)
    var addPad = Math.max(0, pad - existingPad)
    state.layeringInfo = {
      overlayPosition: overlayPosition,
      existingPad: Math.round(existingPad),
      addPad: Math.round(addPad),
      needsPosition: needsPosition,
    }

    var backup = {
      holder: holder,
      holderPosition: holder.style.getPropertyValue('position'),
      holderPositionPriority: stylePriority(holder.style, 'position'),
      changedHolder: false,
      overlay: overlay,
      overlayStyle: {},
      changedOverlay: false,
      transcript: transcript,
      transcriptPaddingBottom: transcript.style.getPropertyValue('padding-bottom'),
      transcriptPaddingPriority: stylePriority(transcript.style, 'padding-bottom'),
      changedPadding: false,
    }
    for (var i = 0; i < LAYER_PROPS.length; i++) {
      var prop = LAYER_PROPS[i]
      backup.overlayStyle[prop] = {
        value: overlay.style.getPropertyValue(prop),
        priority: stylePriority(overlay.style, prop),
      }
    }

    var ok = safe(function () {
      if (needsPosition) {
        if (!holder.style.getPropertyValue('position')) {
          holder.style.setProperty('position', 'relative')
          backup.changedHolder = true
        }
        overlay.style.setProperty('position', 'absolute')
        overlay.style.setProperty('left', '0')
        overlay.style.setProperty('right', '0')
        overlay.style.setProperty('bottom', '0')
        overlay.style.setProperty('top', 'auto')
        overlay.style.setProperty('width', 'auto')
        backup.changedOverlay = true
      }
      if (addPad > 0) {
        transcript.style.setProperty('padding-bottom', Math.round(existingPad + addPad) + 'px')
        backup.changedPadding = true
      }
      return true
    }, false)
    if (!ok) {
      revertLayeringPart(backup)
      return false
    }
    // 一行都没改（应用自带分层且留白已足够）→ 不记 backup，但依然算"分层到位"：
    // 这样切「关闭」时也不需要还原任何东西，界面零风险。
    var changed = backup.changedHolder || backup.changedOverlay || backup.changedPadding
    state.layeringInfo.changed = changed
    state.layeringInfo.applied = true
    state.layeringApplied = true
    if (changed) state.layerBackup = backup
    state.frostLayered = true
    return true
  }

  function revertLayeringPart(backup) {
    if (!backup) return
    safe(function () {
      var holder = backup.holder
      if (holder) {
        if (backup.holderPosition) {
          holder.style.setProperty('position', backup.holderPosition, backup.holderPositionPriority || '')
        } else {
          holder.style.removeProperty('position')
        }
      }
      var overlay = backup.overlay
      if (overlay) {
        for (var prop in backup.overlayStyle) {
          if (!Object.prototype.hasOwnProperty.call(backup.overlayStyle, prop)) continue
          var entry = backup.overlayStyle[prop]
          if (entry.value) overlay.style.setProperty(prop, entry.value, entry.priority || '')
          else overlay.style.removeProperty(prop)
        }
      }
      var transcript = backup.transcript
      if (transcript) {
        if (backup.transcriptPaddingBottom) {
          transcript.style.setProperty(
            'padding-bottom',
            backup.transcriptPaddingBottom,
            backup.transcriptPaddingPriority || '',
          )
        } else {
          transcript.style.removeProperty('padding-bottom')
        }
      }
    })
  }

  function revertLayering() {
    var backup = state.layerBackup
    state.layerBackup = null
    state.frostLayered = false
    state.layeringApplied = false
    state.layeringInfo = null
    if (!backup) return
    revertLayeringPart(backup)
  }

  var frostObserver = null
  var frostScanTimer = null
  var frostViewportWatched = false

  /**
   * **一遍自愈**：观察器（250ms 去抖后）与 `__DSHUI__.reapply()` 共用这一段。
   *
   * 顺序：补标毛玻璃表面 → 分层守卫（降频）→ 通透化（座位遮挡）→ 整页透明化（背景模式）。
   * 后两者**无条件跑**（0.6.3）：以前写成 `if (!state.frostBackup)`（"没处理过才处理"），
   * 可切对话时 React 换掉的是链上某几层 —— 账本还在、指针已失效，条件为假 → 新节点带着
   * 应用底色留下 → 壁纸被盖住 = 用户说的「背景模式下切换对话，背景会失效」。
   * 现在这两个函数**每次重认链、比形状**（`sameChain`），形状变了就还原旧账 + 按新链重清。
   */
  function syncFlickerProbe() {
    safe(function () {
      window.__DSHUI_FLICKER__ = {
        instantRepairs: state.flicker.instantRepairs,
        passRepairs: state.flicker.passRepairs,
        coverScans: state.flicker.coverScans,
        chainChanges: state.flicker.chainChanges,
        stormSkips: state.flicker.stormSkips,
        lastChainChangeAt: state.flicker.lastChainChangeAt,
        lastRepairAt: state.flicker.lastRepairAt,
      }
    })
  }

  function recordFlicker(field, delta) {
    if (!state.flicker) return
    state.flicker[field] = (state.flicker[field] || 0) + (delta || 1)
    if (field === 'instantRepairs' || field === 'passRepairs') state.flicker.lastRepairAt = Date.now()
    if (field === 'chainChanges') state.flicker.lastChainChangeAt = Date.now()
    syncFlickerProbe()
  }

  function repairPass(force) {
    // 量一下"去抖那一遍有没有真的动手"：动了就记延迟（会是 250ms 上下 —— 那就意味着
    // 有一次可能被看见的白闪；`instantGuard` 那边是 0~2ms，不会闪）。
    var repairsBefore = state.wallpaperRepairs + state.frostRepairs + state.backdropRepairs
    // 长会话/流式输出风暴期间跳过整页重算，避免发送后卡死。
    if (state.lowMemory || state.mutationStorm) return
    // 壁纸图层体检（0.6.4）：补层 / 重画图 / 摘掉卡死的淡出 —— 用户报的"整张壁纸彻底消失"
    // 有可能是图层自己被抹了，这里先修这个（很便宜：几个属性读取）。
    healWallpaperLayer(layerHealth())
    if (frostActive()) {
      markFrostSurfaces()
      // 认不出消息区时降频重试（1.5s 一次），别在每次 DOM 变化时全文档扫描
      var retryLayering =
        state.frost.layered &&
        !state.layerBackup &&
        (!state.transcriptMissAt || Date.now() - state.transcriptMissAt > 1500)
      if (retryLayering) applyLayering(true)
      applyFrostBackdrop()
      if (state.mode === 'backdrop') applyBackdropScrim()
    } else if (state.mode === 'backdrop') {
      // 「背景」模式（毛玻璃关着）：座位擦除带 + 整页底色一样要清（同上，自愈）
      applyFrostBackdrop()
      applyBackdropScrim()
    }
    // 链外盖子（0.6.4）：命中测试有成本，节流到 1s 一次；只在背景模式有意义。
    // 账本非空时**不节流** —— 那说明上一轮确实清过东西，得尽快发现"它不再盖着了"并还原。
    if (state.mode === 'backdrop' && (force || state.coverCount > 0 || Date.now() - state.coverScanAt > 1000)) {
      state.coverScanAt = Date.now()
      recordFlicker('coverScans')
      healWallpaperCovers(scanWallpaperCovers())
    }
    var repairsAfter = state.wallpaperRepairs + state.frostRepairs + state.backdropRepairs
    if (repairsAfter > repairsBefore) {
      recordFlicker('passRepairs', repairsAfter - repairsBefore)
      noteHoverProbe('pass', { repairs: repairsAfter - repairsBefore, lag: state.wallpaperLastLagMs })
    }
    if (repairsAfter > repairsBefore && state.lastMutationAt) {
      state.wallpaperLastLagMs = Date.now() - state.lastMutationAt
    }
  }

  /**
   * 这一批 DOM 变化里有没有**新加的元素节点**（0.7.1）。
   * 流式输出的绝大多数批次只是加/换文本节点（`nodeType === 3`）——它们不可能带来
   * 新的玻璃表面，所以"扩展表面补标"（全文档查询 + 读计算样式 + 写类）可以整批跳过。
   */
  function batchAddsElement(records) {
    if (!records || !records.length) return false
    for (var i = 0; i < records.length; i++) {
      var record = records[i]
      if (!record) continue
      var added = record.addedNodes
      if (!added || !added.length) continue
      for (var j = 0; j < added.length; j++) {
        var node = added[j]
        if (!node) continue
        // 1 = Element（真实浏览器与 test/fake-dom.js 的桩都这么标）
        if (node.nodeType === 1) return true
        if (!node.nodeValue && node.tagName) return true
      }
    }
    return false
  }

  /**
   * 维护"最近 1 秒的 DOM 批次数"，并在超速时开关**低功耗**（0.7.1）。
   * 只做几次数组操作，可以在每个批次里放心调用。
   */
  function noteHoverProbe(kind, detail) {
    var hp = state.hoverProbe
    if (!hp || !hp.active) return
    hp.events.push({ t: Date.now(), kind: kind, d: detail || null })
    if (hp.events.length > 60) hp.events.shift()
  }

  function postDiag(payload) {
    safe(function () {
      fetch(PREFIX + '/diag', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-dshui-action': 'diag',
        },
        body: JSON.stringify(payload),
        credentials: 'same-origin',
        cache: 'no-store',
      }).catch(function () {})
    })
  }

  function reportHoverProbe() {
    var hp = state.hoverProbe
    if (!hp) return
    // 就算插件什么都没做，也上报一次（events 为空）：用来区分“插件动作导致”还是“渲染层闪烁”。
    if (!hp.events.length && Date.now() - hp.since < 200) return
    var payload = {
      probe: 'hover',
      at: Date.now(),
      win: state.windowTag,
      version: VERSION,
      mode: state.mode,
      hoverMs: Date.now() - hp.since,
      entry: hp.entry,
      send: hp.send || null,
      frost: { enabled: state.frost.enabled, active: frostActive(), mode: state.mode, blur: state.frost.blur, bubbleBlur: state.frost.bubbleBlur },
      wallpaper: {
        repairs: state.wallpaperRepairs,
        coverCount: state.coverCount,
        lagMs: state.wallpaperLastLagMs,
      },
      events: hp.events.slice(-40),
    }
    hp.events = []
    hp.lastReportAt = Date.now()
    postDiag(payload)
  }

  var hoverProbeBound = false
  var hoverProbeCleanup = null
  function bindHoverProbe() {
    if (hoverProbeBound) return
    hoverProbeBound = true
    safe(function () {
      var inComposer = function (el) {
        return !!safe(function () {
          return !!(el && el.closest && el.closest('[data-composer-card]'))
        }, false)
      }
      var onOver = function (event) {
        if (!inComposer(event && event.target)) return
        var hp = state.hoverProbe
        safe(function () {
          var t = event && event.target
          hp.entry = String(
            (t && ((t.getAttribute && (t.getAttribute('aria-label') || t.getAttribute('data-slot'))) || '')) ||
              (t && t.className) ||
              '',
          ).slice(0, 120)
          var send = t && t.closest ? t.closest('button[aria-label="发送消息"],button[aria-label="Send message"],[data-composer-card] button[class*="_primary"],[data-composer-card] button[aria-label="排队发送"],[data-composer-card] button[aria-label="插话发送"]') : null
          if (send) {
            var cs = window.getComputedStyle(send)
            var card = send.closest('[data-composer-card]')
            var ccs = card ? window.getComputedStyle(card) : null
            hp.send = {
              label: String(send.getAttribute('aria-label') || ''),
              transition: String((cs && cs.transition) || '').slice(0, 120),
              backdrop: String((ccs && (ccs.backdropFilter || ccs.webkitBackdropFilter)) || '').slice(0, 80),
            }
          }
        })
        if (!hp.active) {
          hp.active = true
          hp.since = Date.now()
        }
      }
      var onOut = function (event) {
        var hp = state.hoverProbe
        if (!hp.active) return
        if (inComposer(event && event.relatedTarget)) return
        hp.active = false
        reportHoverProbe()
      }
      document.addEventListener('pointerover', onOver, true)
      document.addEventListener('pointerout', onOut, true)
      hoverProbeCleanup = function () {
        safe(function () { document.removeEventListener('pointerover', onOver, true) })
        safe(function () { document.removeEventListener('pointerout', onOut, true) })
        hoverProbeCleanup = null
        hoverProbeBound = false
      }
    })
  }

  function noteMutationRate(now) {
    var stamps = state.mutationStamps
    stamps.push(now)
    while (stamps.length && now - stamps[0] > 1000) stamps.shift()
    state.mutationRate = stamps.length
    if (state.mutationRate > MUTATION_STORM_RATE) {
      if (!state.mutationStorm) state.mutationStormSince = now
      state.mutationStorm = true
      state.mutationStormCalmSince = 0
      return
    }
    if (!state.mutationStorm) return
    if (state.mutationRate > MUTATION_CALM_RATE) {
      state.mutationStormCalmSince = 0
      return
    }
    if (!state.mutationStormCalmSince) {
      state.mutationStormCalmSince = now
      return
    }
    if (now - state.mutationStormCalmSince >= MUTATION_STORM_CALM_MS) {
      state.mutationStorm = false
      state.mutationStormCalmSince = 0
      state.mutationStormSince = 0
      // 风暴结束：无论之前是否排过定时器，只要毛玻璃或背景生效就立刻补标收尾
      if (frostScanTimer !== null) {
        safe(function () {
          clearTimeout(frostScanTimer)
        })
        frostScanTimer = null
      }
      if (frostActive() || state.mode === 'backdrop') repairPass()
    }
  }

  /** 低功耗状态（诊断用）。 */
  function perfSnapshot() {
    return {
      rate: state.mutationRate,
      storm: state.mutationStorm === true,
      skipped: state.mutationSkipped,
      stormSince: state.mutationStormSince || 0,
    }
  }

  /** `性能:` 那一行的诊断文案（0.7.1）。 */
  function perfDiagText() {
    var bits = ['变更 ' + (state.mutationRate || 0) + ' 批/秒']
    if (state.mutationStorm) {
      bits.push('低功耗中（跳过补标 ' + (state.mutationSkipped || 0) + ' 次，去抖放宽到 1s）')
    } else {
      bits.push('正常（跳过补标 ' + (state.mutationSkipped || 0) + ' 次）')
    }
    return bits.join(' · ')
  }

  /** 这批 DOM 变化是否全是插件自己的 GUI（胶囊/面板/诊断/开屏/欢迎卡片）——
   *  是的话直接跳过毛玻璃抢修：打开面板本身不该触发全文档扫描与链外盖子扫描
   *  （用户实测「点背景后立刻点胶囊卡死」的放大因素之一）。 */
  function isOwnGuiElement(node) {
    if (!node || node.nodeType !== 1) return false
    var id = node.id
    if (id === PILL_ID || id === SWITCHER_ID || id === DIAG_ID || id === CASCADE_MIRROR_ID) return true
    if (id === '__dshui-splash' || id === '__dshui-welcome') return true
    return !!safe(function () {
      return node.hasAttribute && node.hasAttribute('data-dshui-ignore')
    }, false)
  }

  function batchIsOwnGui(records) {
    if (!records || !records.length) return false
    for (var i = 0; i < records.length; i++) {
      var record = records[i]
      var nodes = []
      var j
      for (j = 0; j < record.addedNodes.length; j++) nodes.push(record.addedNodes[j])
      for (j = 0; j < record.removedNodes.length; j++) nodes.push(record.removedNodes[j])
      if (!nodes.length) return false // 文本/属性变化不在此列，照常处理
      for (j = 0; j < nodes.length; j++) {
        if (!isOwnGuiElement(nodes[j])) return false
      }
    }
    return true
  }

  /** React 重渲染卡片/气泡时会丢掉我们的类 → 监听 DOM 变化自动补回来。 */
  function watchFrostTargets() {
    if (frostObserver || typeof MutationObserver === 'undefined') return
    safe(function () {
      frostObserver = new MutationObserver(function (records) {
        // 插件自己 GUI 的增删（开/关面板、点胶囊、开屏、提示）不参与壁纸/毛玻璃抢修
        if (batchIsOwnGui(records)) return
        // 记下"这批变化是什么时候送到的"：用来量抢修延迟（0~2ms = 同步抢在渲染前）。
        var now = Date.now()
        state.lastMutationAt = now
        noteMutationRate(now)
        var storm = state.mutationStorm === true
        var addsElement = batchAddsElement(records)
        noteHoverProbe('mutation', { adds: addsElement ? 1 : 0, storm: storm ? 1 : 0 })
        // 扩展表面（问答窗口 / 鲸鱼面板 / 背景模式下的代码块）补标：
        // 只在「有元素被加进来」且「不在风暴」时做；lowMemory 下也轻量补视口内新代码块/文件卡片。
        if (!storm && addsElement && frostActive()) {
          if (!state.lowMemory) markExtraFrostSurfaces()
          else restoreViewportChatExtras()
        } else {
          state.mutationSkipped++
          if (storm || state.lowMemory) recordFlicker('stormSkips')
        }
        // ① **同步抢修**（0.6.5）：MutationObserver 回调是微任务，在**浏览器绘制之前**跑 ——
        //    即使在风暴/低功耗期间也保留（文本类变化按 32ms 节流，元素增删立即检查），避免切路由/切会话瞬间白闪。
        var mono = motionNow()
        if ((!state.lowMemory && !storm) || addsElement || mono - state.lastStormGuardAt >= 32) {
          if (storm || state.lowMemory) state.lastStormGuardAt = mono
          instantGuard(records)
        }
        // ② 去抖那一遍：贵的东西（全量打标、分层、昂贵重试）留在这里。
        //    长会话/风暴跳过全量扫描，由风暴结束后补全。
        if (state.lowMemory || storm) return
        if (frostScanTimer !== null) clearTimeout(frostScanTimer)
        frostScanTimer = setTimeout(function () {
          frostScanTimer = null
          repairPass()
        }, MUTATION_SCAN_MS)
      })
      frostObserver.observe(document.body, { childList: true, subtree: true })
    })
  }

  /**
   * **抢在渲染之前**的那一遍轻量检查（0.6.5）。
   *
   * 只做三件便宜事（都是"查询 + 走查"，**不碰 `getComputedStyle` 之外的样式计算**）：
   *   ① 图层体检（几个属性读取）—— 被摘/被抹/卡死淡出一律当场修；
   *   ② 顶层/主面板容器增删 → 当场跑一遍链外盖子扫描；
   *   ③ 链**形状**变了（元素身份/顺序，不比对背景）→ 当场重清通透化与整页底色。
   */
  function instantGuard(records) {
    if (state.mode !== 'multiply' && state.mode !== 'backdrop') return
    var repaired = false

    // ① 图层体检（很便宜）
    var issues = layerHealth()
    if (issues.length) {
      healWallpaperLayer(issues)
      repaired = true
    }

    // ② 顶层/主面板容器增删 → 新盖子可能刚出现（不透明加载壳或页面覆盖层）
    if (state.mode === 'backdrop' && topLevelTouched(records)) {
      state.coverScanAt = Date.now()
      recordFlicker('coverScans')
      healWallpaperCovers(scanWallpaperCovers())
      repaired = true
    }

    // ③ 链形状变了 → 立刻重清（不比对背景，只比元素身份：这就是"切对话/切路由"的特征）
    if (chainShapeChanged()) {
      state.navSettleUntil = motionNow() + 300
      recordFlicker('chainChanges')
      applyFrostBackdrop()
      if (state.mode === 'backdrop') applyBackdropScrim()
      repaired = true
    }

    if (repaired) {
      recordFlicker('instantRepairs')
      noteHoverProbe('instant', { issues: issues.slice(), mode: state.mode })
      state.wallpaperLastLagMs = Date.now() - state.lastMutationAt
      if (state.switcherEl) reRenderSwitcher()
    }
  }

  /** 这一批 DOM 变化里，有没有"顶层容器"或主面板容器（`body` / `#root` / `mP3x-q_mainPanel`）的直接子节点被加进来。 */
  function topLevelTouched(records) {
    if (!records || !records.length) return false
    var root = safe(function () {
      return document.getElementById('root')
    }, null)
    var mainPanel = safe(function () {
      return document.querySelector('[class*="mP3x-q_mainPanel"],[class*="pI_x6G_mainPanel"],[class*="mP3x-q_centerCol"],[class*="pI_x6G_centerCol"]')
    }, null)
    var top = [document.body, root, mainPanel]
    for (var i = 0; i < records.length; i++) {
      var added = records[i] && records[i].addedNodes
      if (!added) continue
      for (var j = 0; j < added.length; j++) {
        var node = added[j]
        if (!node || node.nodeType !== 1) continue
        if (isOurNode(node)) continue // 我们自己的胶囊/面板/图层也挂在 body 下，别自触发
        if (isTransientOverlay(node)) continue // 悬浮 tooltip 弹出/消失不触发盖子扫描
        if (top.indexOf(node.parentNode) !== -1) return true
      }
    }
    return false
  }

  /**
   * 链的**形状**变了没有（只比元素身份与顺序，不读任何计算样式 —— 这是能每批 DOM 变化
   * 都跑一次的代价上限）。形状变了就等于"React 把这块换新了"，必须立刻重清。
   */
  function chainShapeChanged() {
    return !!safe(function () {
      var card = findComposerCard()
      var transcript = currentTranscript(card)
      var chain = card && transcript ? frostScrimChain(card, transcript) : []
      if (chain.length && !sameChain(chain, state.frostChain)) return true
      if (state.mode === 'backdrop') {
        var page = pageScrimChain()
        if (page.length && !sameChain(page, state.backdropChain)) return true
      }
      return false
    }, false)
  }

  var frostViewportCleanup = null
  function watchFrostViewport() {
    if (frostViewportWatched) return
    frostViewportWatched = true
    safe(function () {
      var resizeTimer = null
      var scrollTimer = null
      var viewportTimer = null
      var onScroll = function () {
        if (state.disposed) return
        if (viewportTimer !== null) clearTimeout(viewportTimer)
        viewportTimer = setTimeout(function () {
          viewportTimer = null
          if (!state.disposed) {
            restoreViewportBubbles()
            restoreViewportChatExtras()
          }
        }, 80)
        if (scrollTimer !== null) clearTimeout(scrollTimer)
        scrollTimer = setTimeout(function () {
          scrollTimer = null
          if (state.disposed) return
          restoreChatWidthOnce()
          restoreViewportBubbles()
          restoreViewportChatExtras()
          if (state.lowMemory) return
          if (frostActive()) markFrostSurfaces()
        }, 400)
      }
      var onResize = function () {
        if (state.disposed) return
        if (resizeTimer !== null) clearTimeout(resizeTimer)
        resizeTimer = setTimeout(function () {
          resizeTimer = null
          if (state.disposed) return
          if (!frostActive() && state.mode !== 'backdrop') return
          if (state.frost.layered && frostActive()) applyLayering(true)
          applyFrostBackdrop()
          if (state.mode === 'backdrop') applyBackdropScrim()
          if (frostActive()) markFrostSurfaces()
        }, 150)
      }
      document.addEventListener('scroll', onScroll, { capture: true, passive: true })
      window.addEventListener('resize', onResize)
      frostViewportCleanup = function () {
        safe(function () { document.removeEventListener('scroll', onScroll, true) })
        safe(function () { window.removeEventListener('resize', onResize) })
        if (resizeTimer !== null) clearTimeout(resizeTimer)
        if (scrollTimer !== null) clearTimeout(scrollTimer)
        if (viewportTimer !== null) clearTimeout(viewportTimer)
        resizeTimer = scrollTimer = viewportTimer = null
        frostViewportCleanup = null
        frostViewportWatched = false
      }
    })
  }

  var themeObserver = null
  /**
   * 主题切换后重算所有"跟主题色有关"的视觉：图层图/浓度、毛玻璃变量、气泡原色、
   * 二级面板遮罩等（DSH 换主题后如果只换壁纸，面板/气泡会保留旧主题的颜色）。
   */

  /**
   * 主题切换后重算主题相关视觉。`smooth` 模式：壁纸交给 syncThemeImage 交叉淡化，
   * 浓度/毛玻璃走补间；非 smooth 时直接落最终值（启动/内部重绘用）。
   */
  /** 某主题下壁纸层的混合模式（与静态 CSS 规则一致）。 */
  function themeBlendFor(theme, mode) {
    if (mode === 'multiply') return theme === 'dark' ? 'lighten' : 'multiply'
    return 'normal'
  }

  function applyThemeVisuals(options) {
    var smooth = !!(options && options.smooth)
    var mode = state.mode
    if (mode === 'off' || !state.layer) return
    safe(function () {
      var safeMode = MODES.indexOf(state.mode) === -1 || state.mode === 'off' ? 'overlay' : state.mode
      state.layer.setAttribute('data-mode', safeMode)
      if (smooth) {
        var current = parseFloat(state.layer.style.getPropertyValue('opacity'))
        if (!isFinite(current)) current = layerOpacityTarget()
        tweenLayerOpacity(state.layer, current, layerOpacityTarget(), FADE_MS)
      } else {
        applyLayerOpacity()
      }
    })
    safe(function () {
      if (smooth) tweenFrostVars(state.frost.blur, state.frost.alpha, FADE_MS)
      else applyFrostVars(state.frost.blur, state.frost.alpha)
      applyExtraFrostVars()
    })
    safe(function () {
      // 气泡/聊天高亮块的原色是主题相关的内联变量：先摘掉毛玻璃类与内联变量再按当前主题重新取样，
      // 避免摘完内联变量后从半透明兜底色(#f0f0f0 等)错误回采。
      clearFrostSurface()
      markFrostSurfaces()
    })
    if (mode === 'backdrop') {
      safe(function () {
        applyBackdropScrim()
        applyFrostBackdrop()
      })
    }
    refreshDiag()
  }

  /**
   * 主题切换时：重写图层背景（薄纱颜色随主题走）+ 同步壁纸（深色用暗夜图）。
   * DSH 深浅色 = body 上的 `data-ds-dark-theme`；同时兜底监听 html 的 style/class/data-theme。
   */
  function watchTheme() {
    if (themeObserver || typeof MutationObserver === 'undefined') return
    safe(function () {
      var scheduled = false
      var tick = function () {
        scheduled = false
        var key = isDarkTheme() ? 'dark' : 'light'
        if (state.themeKey === key) return
        var previousKey = state.themeKey
        state.themeKey = key
        safe(function () {
          applyThemeVisuals({ smooth: !state.motion.reduced })
        })
        safe(applyPillTheme)
        // 旧图层保留旧主题的混合模式、新图层用新主题的；这样淡化期间旧深色图
        // 不会突然变 multiply 压在新浅色界面上（那就是“黑色遮挡”）。
        safe(function () {
          syncThemeImage(false, { themeSwitch: true, fromTheme: previousKey, toTheme: key })
        })
        if (state.switcherEl) reRenderSwitcher()
        refreshDiag()
      }
      themeObserver = new MutationObserver(function () {
        if (scheduled) return
        scheduled = true
        // 立即执行：MutationObserver 回调发生在浏览器绘制之前；
        // 原来 setTimeout(60) 会让新主题先画出来 ~4 帧，再盖上旧底色遮罩 → 看起来就是“闪一下”。
        safe(tick)
      })
      var filter = ['data-ds-dark-theme', 'data-theme', 'data-color-scheme', 'class', 'style']
      themeObserver.observe(document.body, { attributes: true, attributeFilter: filter })
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: filter })
      // 初始状态也记一次（启动时若已经是深色，后续 syncThemeImage 会用暗夜图）
      state.themeKey = isDarkTheme() ? 'dark' : 'light'
    })
  }

  /** 开关毛玻璃（只在纹理模式下真正生效；开/关都带淡入淡出）。 */
  function setFrost(on) {
    if (on && state.frost.enabled) {
      var alreadyActive = safe(function () {
        return document.body.classList.contains(FROST_CLASS)
      }, false)
      if (!alreadyActive) {
        // 先抓卡片原生底色（此时我们的规则还没接管，读到的就是原生值），
        // 淡入从「原生透明度 + 零模糊」起步 → 接管瞬间和白底无缝衔接，不闪白光。
        state.frostNativeAlpha = readNativeFrostAlpha()
        safe(function () {
          document.body.classList.add(FROST_CLASS)
        })
        if (state.frost.layered) applyLayering(true)
        watchFrostTargets()
        watchFrostViewport()
        // 三组元素（卡片/问答 → 气泡/代码块 → 面板/DSH 面板）依次错峰淡入
        writeFrostVisual(frostOffVisual(state.frostNativeAlpha))
        tweenFrostToggle(frostTargetVisual())
      } else {
        // 已在生效：停掉残留补间。若当前可见值离目标很远（比如淡出被新切换打断），
        // 就错峰补间回去；否则直接钉到目标（滑块实时拖动时不要每次都重放一遍动画）。
        var target = frostTargetVisual()
        var farAway =
          state.frostAnim !== null ||
          !state.frostNow ||
          Math.abs(state.frostNow.alpha - target.alpha) > 0.02 ||
          Math.abs(state.frostNow.blur - target.blur) > 1 ||
          Math.abs(state.frostNow.bubbleMix - target.bubbleMix) > 1 ||
          Math.abs(state.frostNow.panelEdge - target.panelEdge) > 0.02 ||
          Math.abs(state.frostNow.dshBlur - target.dshBlur) > 0.5
        if (farAway) tweenFrostToggle(target)
        else writeFrostVisual(target)
      }
      // 两分支都重新打标：DOM 可能已经换过卡片 / 新增了气泡
      // 二级面板白层两端 + 气泡白层也在这里落到 CSS 变量上（滑块拖完 / 读档 / 开关都会经过这里）
      applyExtraFrostVars()
      // 通透化：把卡片与消息区之间的不透明遮罩清掉，玻璃背后才有东西可糊
      applyFrostBackdrop()
      if (isLongSessionForMark()) scheduleFrostSurfaces()
      else markFrostSurfaces()
      reportLayout()
      return
    }
    var visible = safe(function () {
      return document.body.classList.contains(FROST_CLASS)
    }, false)
    if (frostSurfaceTimer !== null) { clearTimeout(frostSurfaceTimer); frostSurfaceTimer = null }
    if (visible) {
      // 淡出：三组元素依次错峰补间回「原生透明度 + 零模糊 / 面板回到不透明」，结束后再摘类 ——
      // 摘类瞬间卡片的原生白底恢复，和补间终点一致，不会闪白光。
      var nativeAlpha = state.frostNativeAlpha !== null ? state.frostNativeAlpha : 0.85
      tweenFrostToggle(frostOffVisual(nativeAlpha), teardownFrostInstant)
    } else {
      teardownFrostInstant()
    }
  }

  /** 额外白层（面板两端）：合法范围 0.10~1（v0.6.2 起下限从 0.30 降到 0.10）；坏数据一律回落默认。 */
  function frostAlphaValue(value, fallback) {
    return typeof value === 'number' && isFinite(value) && value >= PANEL_ALPHA_MIN && value <= 1
      ? value
      : fallback
  }

  /** 气泡透明度：0~100（整数）；坏数据回落默认。 */
  function bubbleTransparencyValue(value, fallback) {
    return typeof value === 'number' && isFinite(value) && value >= 0 && value <= 100
      ? Math.round(value)
      : fallback
  }

  /** 气泡模糊：0~30px（整数）；坏数据回落默认。 */
  function bubbleBlurValue(value, fallback) {
    return typeof value === 'number' && isFinite(value) && value >= 0 && value <= BUBBLE_BLUR_MAX
      ? Math.round(value)
      : fallback
  }

  /** 气泡自选颜色：只收 '#rrggbb'（小写）；其余一律 ''（= 跟随气泡原色）。 */
  function bubbleColorValue(value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : ''
  }

  /** 读回毛玻璃参数（localStorage 持久化，坏数据一律忽略）。 */
  function loadCaretSettings() {
    var raw = safe(function () {
      return window.localStorage.getItem(CARET_KEY)
    }, null)
    if (!raw) return null
    var parsed = null
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      return null
    }
    if (!parsed || typeof parsed !== 'object') return null
    var blur = Number(parsed.blur)
    if (!isFinite(blur) || blur < 0 || blur > CARET_BLUR_MAX) return null
    return { blur: blur }
  }

  function saveCaretSettings() {
    safe(function () {
      window.localStorage.setItem(CARET_KEY, JSON.stringify({ blur: state.caretBlur }))
    })
  }

  function applyCaretVars() {
    safe(function () {
      if (!document.body) return
      document.body.style.setProperty('--dshui-caret-blur', state.caretBlur + 'px')
    })
  }

  /** 面板滑块 / API：设置光标光晕模糊（0~16px）。 */
  function setCaretBlur(value) {
    var next = Math.min(CARET_BLUR_MAX, Math.max(0, Number(value)))
    if (!isFinite(next)) return state.caretBlur
    state.caretBlur = Math.round(next * 2) / 2
    saveCaretSettings()
    applyCaretVars()
    return state.caretBlur
  }

  var WALLPAPER_RES_KEY = '__dshui.wallpaperRes.v1'
  function loadWallpaperRes() {
    var v = safe(function () { return window.localStorage.getItem(WALLPAPER_RES_KEY) }, null)
    return v === '1080' || v === '1440' || v === '4k' ? v : 'auto'
  }
  function saveWallpaperRes(v) {
    safe(function () { window.localStorage.setItem(WALLPAPER_RES_KEY, v) })
  }
  function autoWallpaperRes() {
    var scr = window.screen || {}
    var w = Math.max(window.innerWidth || 0, scr.width || 0)
    var mem = Number((window.navigator && window.navigator.deviceMemory) || 8)
    if (w <= 1920 || mem <= 4) return '1080'
    return '1440'
  }
  function effectiveWallpaperRes() {
    return state.wallpaperRes === 'auto' ? autoWallpaperRes() : state.wallpaperRes
  }

  function loadFrostSettings() {
    var raw = safe(function () {
      return window.localStorage.getItem(FROST_KEY)
    }, null)
    if (!raw) return null
    var parsed = null
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      return null
    }
    if (!parsed || typeof parsed !== 'object') return null
    return {
      enabled: parsed.enabled !== false,
      // 分层不再可关：面板选项已移除，程序内保持开启（旧存档里的 false 一律忽略）
      layered: true,
      blur:
        typeof parsed.blur === 'number' && parsed.blur >= 0 && parsed.blur <= 30
          ? parsed.blur
          : FROST_BLUR_DEFAULT,
      alpha:
        typeof parsed.alpha === 'number' && parsed.alpha >= FROST_ALPHA_MIN && parsed.alpha <= FROST_ALPHA_MAX
          ? parsed.alpha
          : FROST_ALPHA_DEFAULT,
      panelTop: frostAlphaValue(parsed.panelTop, FROST_PANEL_TOP),
      panelBottom: frostAlphaValue(parsed.panelBottom, FROST_PANEL_BOTTOM),
      bubbleFx: parsed.bubbleFx !== false,
      aiReplyFx: parsed.aiReplyFx !== false,
      // v0.2.39 存档的是"颜色保留百分比 bubbleMix"；v0.2.40 起存"透明度"（0=不透明,100=全透明）。
      // 旧档做一次等价换算：透明度 = 100 - mix，保证升级后视觉完全不变。
      bubbleTransparency:
        parsed.bubbleTransparency !== undefined
          ? bubbleTransparencyValue(parsed.bubbleTransparency, BUBBLE_TRANSPARENCY_DEFAULT)
          : typeof parsed.bubbleMix === 'number'
            ? bubbleTransparencyValue(100 - parsed.bubbleMix, BUBBLE_TRANSPARENCY_DEFAULT)
            : BUBBLE_TRANSPARENCY_DEFAULT,
      bubbleBlur: bubbleBlurValue(parsed.bubbleBlur, BUBBLE_BLUR_DEFAULT),
      bubbleColor: typeof parsed.bubbleColor === 'string' ? bubbleColorValue(parsed.bubbleColor) : BUBBLE_COLOR_DEFAULT,
      // 0.4.0 起 DSH 面板模糊独立（旧档没有这一项 → 回落默认 20）
      dshBlur:
        typeof parsed.dshBlur === 'number' && parsed.dshBlur >= 0 && parsed.dshBlur <= FROST_DSH_BLUR_MAX
          ? parsed.dshBlur
          : FROST_DSH_BLUR_DEFAULT,
      // 0.7.1：「气泡浮层」（`bubbleFloat`）已删除 —— 旧档里的这个键**直接忽略**。
    }
  }

  function saveFrostSettings() {
    safe(function () {
      window.localStorage.setItem(FROST_KEY, JSON.stringify(state.frost))
    })
  }

  /** 开关/滑块改动后刷新（纹理/背景模式下；0.4.0 起背景模式也开毛玻璃）。 */
  function refreshFrost() {
    if (state.mode !== 'multiply' && state.mode !== 'backdrop') return
    safe(installSendCapsules)
    if (state.frost.enabled) setFrost(true)
    else setFrost(false)
    safe(applyPillTheme)
    if (state.switcherEl) reRenderSwitcher()
  }

  /**
   * 把页面上所有"可能是消息区"的容器扫出来上报（诊断用）。
   *
   * 用途：如果 `findTranscriptScroller()` 认不出消息区（分层没生效），这份清单能
   * 直接告诉我们是哪个元素、它的 class / data-* 标记 / 几何 / 是否真的可滚动 ——
   * 于是可以把选择器改对，而不是靠猜。
   */
  function describeScrollCandidates(card) {
    var out = []
    safe(function () {
      var vw = window.innerWidth || 1
      var vh = window.innerHeight || 1
      var all = document.querySelectorAll('div, main, section, article, ul, ol, aside')
      for (var i = 0; i < all.length && out.length < 16; i++) {
        var el = all[i]
        if (isOurNode(el)) continue
        var rect = rectOf(el)
        if (!rect || rect.width < vw * 0.2) continue
        var style = null
        try {
          style = window.getComputedStyle(el)
        } catch (err) {
          continue
        }
        var overflowScrollable = style.overflowY === 'auto' || style.overflowY === 'scroll'
        var reallyScrollable = (el.scrollHeight || 0) > (el.clientHeight || 0) + 40
        var tall = rect.height >= vh * 0.35
        if (!overflowScrollable && !reallyScrollable && !tall) continue
        // data-* 标记（找真实选择器最有用的线索）
        var attrs = {}
        safe(function () {
          var list = (el.attributes && el.attributes.length) || 0
          var n = 0
          for (var a = 0; a < list && n < 5; a++) {
            var attr = el.attributes[a]
            if (!attr || !attr.name || attr.name.indexOf('data-') !== 0) continue
            attrs[attr.name] = String(attr.value || '').slice(0, 40)
            n++
          }
        })
        out.push({
          tag: el.tagName ? el.tagName.toLowerCase() : '',
          cls: String(el.className || '').slice(0, 64),
          /** 这个候选里面装着输入卡片吗？（装着 = 应用自带分层的那种布局） */
          holdsCard: !!(card && el.contains(card)),
          attrs: attrs,
          rect: {
            left: Math.round(rect.left),
            top: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
          overflowY: style.overflowY,
          scrollH: el.scrollHeight || 0,
          clientH: el.clientHeight || 0,
        })
      }
    })
    return out
  }

  /**
   * 把当前布局上报给宿主（诊断用）：我能据此确认「消息区/输入区/共同父容器」的真实
   * 几何，而不是靠猜。数据只发到插件自己的只读路由，存在内存里，不落盘。
   */
  function reportLayout() {
    var payload = safe(function () {
      var card = findComposerCard()
      var transcript = card ? findTranscriptScroller(card) : null
      var describe = function (el, label) {
        if (!el) return null
        var rect = rectOf(el)
        var style = null
        try {
          style = window.getComputedStyle(el)
        } catch (err) {}
        return {
          label: label,
          tag: el.tagName ? el.tagName.toLowerCase() : '',
          className: String(el.className || '').slice(0, 120),
          attrs: (function () {
            var out = {}
            var names = [
              'data-composer-card',
              'data-composer-input',
              'data-input-scroll',
              'data-slot',
              'role',
              'data-conversation-scroll',
              'data-chat-flow-kind',
            ]
            for (var i = 0; i < names.length; i++) {
              var value = el.getAttribute && el.getAttribute(names[i])
              if (value) out[names[i]] = String(value).slice(0, 60)
            }
            return out
          })(),
          rect: rect
            ? {
                left: Math.round(rect.left),
                top: Math.round(rect.top),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              }
            : null,
          position: style ? style.position : null,
          overflowY: style ? style.overflowY : null,
          background: style ? String(style.backgroundColor || '').slice(0, 40) : null,
          paddingBottom: style ? style.paddingBottom : null,
          mixBlendMode: style ? style.mixBlendMode : null,
          transition: style ? String(style.transition || '').slice(0, 60) : null,
          zIndex: style ? style.zIndex : null,
          inlineStyle: String(el.getAttribute('style') || '').slice(0, 240),
        }
      }
      var bubbles = findUserBubbles()
      return {
        at: Date.now(),
        /** 本窗口的随机标识（多窗口时 diag.json 的 history 靠它区分）。 */
        win: state.windowTag || '',
        version: VERSION,
        mode: state.mode,
        modeGroup: state.modeGroup,
        theme: isDarkTheme() ? 'dark' : 'light',
        /** 「背景」模式的自诊断（0.3.2）：页链每层画没画底色、清了哪几层、标题栏锚在哪。 */
        backdrop: {
          active: state.mode === 'backdrop',
          cleared: state.backdropCleared.slice(),
          chain: state.backdropChainDesc,
          /** 自愈次数（0.6.3）：切对话/换节点后重新清过几次整页底色。 */
          repairs: state.backdropRepairs,
          titlebarOn: safe(function () {
            if (document.documentElement.hasAttribute('data-windows-titlebar')) return 'html'
            if (document.body.hasAttribute('data-windows-titlebar')) return 'body'
            return null
          }, null),
        },
        viewport: { w: window.innerWidth || 0, h: window.innerHeight || 0 },
        frost: {
          enabled: state.frost.enabled,
          layered: state.frost.layered,
          layeredApplied: !!state.layerBackup,
          layeredReady: state.layeringApplied,
          layering: state.layeringInfo,
          blur: state.frost.blur,
          alpha: state.frost.alpha,
          targets: state.frostTargetCount || 0,
          /** 扩展表面数量（问答窗口 + 二级面板）。 */
          extra: state.frostExtraCount || 0,
          /** 二级面板数量：走下面那套**单独**的毛玻璃参数。 */
          panels: state.frostPanelCount || 0,
          /** DSH 自己的二级面板（role=dialog / role=menu）。 */
          dshPanels: state.frostDshCount || 0,
          /** 聊天内的代码块/文件卡片（0.6.0，背景模式专属）。 */
          chatExtras: state.frostChatCount || 0,
          /** 其中代码块的数量（0.6.1：代码块内层底色已清，玻璃才透得出来）。 */
          chatBlocks: state.frostChatBlocks || 0,
          /** 其中文件卡片的数量（0.6.1）。 */
          chatFiles: state.frostChatFiles || 0,
          /** 二级面板的毛玻璃参数（固定值，不跟主滑块走）。 */
          panelBlur: FROST_PANEL_BLUR,
          panelAlpha: FROST_PANEL_ALPHA,
          /** DSH 自己的二级面板的独立模糊度（0.4.0 起有专属滑块）。 */
          dshBlur: state.frost.dshBlur,
          /** 白层是竖向渐变：顶部更实、底部更透（面板上两个滑块可调、会存档）。 */
          panelAlphaTop: state.frost.panelTop,
          panelAlphaBottom: state.frost.panelBottom,
          /** 纹理模式气泡视觉（顶部高光/柔和投影，用户气泡 + 输入框）。 */
          bubbleFx: state.frost.bubbleFx,
          /** 气泡视觉的 body 开关类当前是否真的挂在页面上（诊断用）。 */
          bubbleFxActive: !!safe(function () {
            return document.body && document.body.classList.contains(BUBBLE_FX_CLASS)
          }, false),
          /** 纹理模式 AI 回复区域视觉（左侧细线/淡渐变）。 */
          aiReplyFx: state.frost.aiReplyFx,
          aiReplyFxActive: !!safe(function () {
            return document.body && document.body.classList.contains(AI_FX_CLASS)
          }, false),
          aiReplyTargets: safe(function () {
            return document.querySelectorAll(AI_REPLY_SELECTOR).length
          }, 0),
          aiStepTargets: safe(function () {
            return document.querySelectorAll(AI_STEP_SELECTOR).length
          }, 0),
          /** 用户气泡自己的白层（太低气泡形状会消失）。 */
          bubbleTransparency: state.frost.bubbleTransparency,
          bubbleBlur: state.frost.bubbleBlur,
          bubbleColor: state.frost.bubbleColor,
          /** 二级面板打开时那层变暗遮罩的渐变参数（径向渐变：中心 / 边缘）。 */
          panelMaskCenter: PANEL_MASK_CENTER,
          panelMaskEdge: PANEL_MASK_EDGE,
          /** 最近一次气泡扫描统计：候选/收下/被宽·高·容器·输入·非我 跳过各多少条。 */
          bubbleScan: state.bubbleScan,
          cleared: state.frostCleared.slice(),
          clearedReady: !!state.frostClearedReady,
          /** 自愈次数（0.6.3）：切对话/换节点后重新认链并清过的次数。 */
          repairs: state.frostRepairs,
        },
        /**
         * 壁纸体检（0.6.4）：图层还在不在、有没有被抹、有没有"链外的盖子"。
         * 报"背景失效"时先读这一段 —— `covers` 会直接点名是谁盖着壁纸。
         */
        wallpaper: {
          text: wallpaperDiagText(),
          painted: !!state.layerPainted,
          issues: state.wallpaperHealed.slice(),
          repairs: state.wallpaperRepairs,
          covers: state.coverCleared.slice(),
          coverCount: state.coverCount,
          url: state.bgUrl || '',
          /** 最近一次抢修的延迟（ms）：≈0 = 同步抢在渲染前修的（看不到白闪）。 */
          lagMs: state.wallpaperLastLagMs,
        },
        /** 动效底座 + 帧时间探针（P0，0.7.0）：只在有动画时采样。 */
        motion: motionSnapshot(),
        /** 变更风暴熔断（0.7.1）：DOM 批次速率、是否低功耗、跳过了几次补标。 */
        perf: perfSnapshot(),
        /** 本次从旧前缀迁移的键数量。 */
        storageMigrated: state.storageMigrated,
        /** 开屏动画（0.8.0）：开关 / 状态 / 耗时 / URL。 */
        splash: splashSnapshot(),
        /** 自己那两张图层的实况：混合模式有没有真的生效、浓度/图片/过渡是什么。 */
        layers: [
          { id: LAYER_ID, el: state.layer },
          { id: LAYER2_ID, el: safe(function () { return document.getElementById(LAYER2_ID) }, null) },
        ].map(function (entry) {
          if (!entry.el) return { id: entry.id, present: false }
          var info = describe(entry.el, entry.id)
          var computed = safe(function () {
            return window.getComputedStyle(entry.el)
          }, null)
          return {
            id: entry.id,
            present: true,
            dataMode: entry.el.getAttribute('data-mode'),
            opacity: computed ? computed.opacity : null,
            mixBlendMode: computed ? computed.mixBlendMode : null,
            zIndex: computed ? computed.zIndex : null,
            backgroundImage: String((computed && computed.backgroundImage) || '').slice(0, 80),
            transition: computed ? String(computed.transition || '').slice(0, 60) : null,
            inlineStyle: info ? info.inlineStyle : '',
          }
        }),
        /** 换图流程的时间线（最近 10 条，诊断用）。 */
        switchLog: state.switchLog.slice(),
        /** 换图期间的逐帧记录（最后一次换图，最多 80 帧）。 */
        switchTrace: state.switchTrace ? state.switchTrace.slice(-40) : null,
        card: describe(card, 'composer-card'),
        cardParent: card ? describe(card.parentElement, 'card-parent') : null,
        transcript: describe(transcript, 'transcript-scroller'),
        transcriptParent: transcript ? describe(transcript.parentElement, 'transcript-parent') : null,
        /** 消息区认不出来时的排查清单：页面上所有像滚动容器的元素。 */
        scrollCandidates: describeScrollCandidates(card),
        userBubbles: bubbles.slice(0, 3).map(function (el, index) {
          return describe(el, 'user-bubble-' + index)
        }),
      }
    }, null)
    if (!payload) return null
    postDiag(payload)
    return payload
  }

  // ── 模式应用 ──────────────────────────────────────────────────────────────

  /** 纹理模式气泡视觉的 body 开关类（只在 multiply 模式加；关/卸载时摘掉）。 */
  function syncBubbleFxClass() {
    safe(function () {
      if (!document.body) return
      var on = (state.mode === 'multiply' || state.mode === 'backdrop') && state.frost.bubbleFx !== false
      if (on) document.body.classList.add(BUBBLE_FX_CLASS)
      else document.body.classList.remove(BUBBLE_FX_CLASS)
    })
  }


  /** 纹理模式「AI 回复区域」视觉的 body 开关类（同样只在 multiply 模式加）。 */
  function syncAiReplyFxClass() {
    safe(function () {
      if (!document.body) return
      var on = (state.mode === 'multiply' || state.mode === 'backdrop') && state.frost.aiReplyFx !== false
      if (on) document.body.classList.add(AI_FX_CLASS)
      else document.body.classList.remove(AI_FX_CLASS)
    })
  }

  function loadFocusRingSettings() {
    var raw = safe(function () {
      return window.localStorage.getItem(FOCUS_RING_KEY)
    }, null)
    if (raw === '0' || raw === 'false') state.focusRing = false
    else if (raw === '1' || raw === 'true') state.focusRing = true
    else state.focusRing = true
  }

  function saveFocusRingSettings() {
    safe(function () {
      window.localStorage.setItem(FOCUS_RING_KEY, state.focusRing ? '1' : '0')
    })
  }

  var focusRingBox = null
  var focusRingAnim = null
  var focusRingHideTimer = null
  var focusRingFadeTimer = null
  var focusRingLastTarget = null
  var focusRingRectEl = null
  var focusRingLastPointerAt = 0
  var focusRingLastKeyboardAt = 0
  var focusRingFromKeyboard = false
  var focusRingDownPos = null
  var focusRingBound = false
  var focusRingCleanup = null

  function isFullscreenRect(rect) {
    if (!rect) return false
    var vw = window.innerWidth || 0
    var vh = window.innerHeight || 0
    if (vw > 0 && vh > 0 && rect.width >= vw * 0.8 && rect.height >= vh * 0.8) return true
    return false
  }

  function isFocusRingEligible(el) {
    if (!el || el.nodeType !== 1) return false
    if (el.disabled) return false
    if (el.getAttribute && el.getAttribute('aria-disabled') === 'true') return false
    if (el.hasAttribute && (el.hasAttribute('data-composer-input') || el.hasAttribute('data-width-handle'))) return false
    if (el.getAttribute && el.getAttribute('contenteditable') === 'true') return false
    if (el.closest && el.closest('[aria-hidden="true"]')) return false
    if (el.tagName === 'INPUT' && el.getAttribute && el.getAttribute('type') === 'hidden') return false
    if (
      el.tagName === 'BUTTON' &&
      String(el.className || '').indexOf('_primary') !== -1 &&
      el.closest &&
      el.closest('[data-composer-card]')
    ) {
      return false
    }
    var hidden = safe(function () {
      var cs = window.getComputedStyle(el)
      return !!(cs && (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0'))
    }, false)
    if (hidden) return false
    var rect = rectOf(el)
    if (!rect || rect.width < 2 || rect.height < 2 || isFullscreenRect(rect)) return false
    return true
  }

  function hasClassToken(cls, token) {
    if (!cls || !token) return false
    var padded = ' ' + String(cls).replace(/\s+/g, ' ') + ' '
    return padded.indexOf(' ' + token + ' ') !== -1
  }

  var FOCUS_RING_INTERACTIVE_ROLES = {
    button: 1,
    tab: 1,
    menuitem: 1,
    menuitemcheckbox: 1,
    menuitemradio: 1,
    option: 1,
    switch: 1,
    checkbox: 1,
    radio: 1,
    link: 1,
    treeitem: 1,
    gridcell: 1,
  }

  function resolveFocusRingTarget(raw) {
    var cur = raw
    if (cur && cur.nodeType === 3) cur = cur.parentNode
    if (!cur || cur.nodeType !== 1) return null
    if (cur.closest && cur.closest('#' + DIAG_ID + ',[data-composer-input],[data-width-handle],[aria-hidden="true"]')) return null
    // 级联菜单左侧镜像面板：统一归一到整行 [data-cascade-row]，点空白边距不出框
    if (cur.closest && cur.closest('#' + CASCADE_MIRROR_ID)) {
      var mirrorRow = cur.closest('[data-cascade-row]')
      return mirrorRow && isFocusRingEligible(mirrorRow) ? mirrorRow : null
    }
    var candidate = cur.closest ? cur.closest(FOCUS_RING_CLICK_SELECTOR) : null
    while (candidate) {
      if (candidate.hasAttribute && (candidate.hasAttribute('data-composer-input') || candidate.hasAttribute('data-width-handle'))) return null
      if (candidate.hasAttribute && (candidate.hasAttribute('data-menu-material') || candidate.id === CASCADE_MIRROR_ID)) return null
      if (candidate.getAttribute && candidate.getAttribute('contenteditable') === 'true') return null
      var role = candidate.getAttribute ? candidate.getAttribute('role') : null
      var tag = String(candidate.tagName || '').toUpperCase()
      var tab = candidate.getAttribute ? candidate.getAttribute('tabindex') : null
      var cls = String(candidate.className || '')
      var semantic = false
      if (tag === 'LABEL') {
        var innerCtrl = candidate.querySelector ? candidate.querySelector('input,select,textarea,button') : null
        semantic = !!(innerCtrl && !innerCtrl.disabled && !(innerCtrl.getAttribute && innerCtrl.getAttribute('type') === 'hidden'))
      } else {
        semantic =
          tag === 'BUTTON' ||
          (tag === 'A' && candidate.hasAttribute && candidate.hasAttribute('href')) ||
          tag === 'SELECT' ||
          tag === 'SUMMARY' ||
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          candidate.id === PILL_ID ||
          !!(role && FOCUS_RING_INTERACTIVE_ROLES[role]) ||
          hasClassToken(cls, 'wtg9ga_panelRow') ||
          hasClassToken(cls, 'hHd-Xa_panelRow') ||
          hasClassToken(cls, 'i9XceG_item') ||
          hasClassToken(cls, 'hRNjzW_item')
      }
      if (semantic || (tab !== null && tab !== '-1')) {
        // 若命中视觉隐藏或极小的原生 checkbox/radio，改为框住包裹它的 <label>
        if (tag === 'INPUT' && candidate.parentNode && candidate.closest) {
          var lbl = candidate.closest('label')
          if (lbl && isFocusRingEligible(lbl)) {
            var ir = rectOf(candidate)
            var iOpacity = safe(function () {
              var cs = window.getComputedStyle(candidate)
              return cs ? cs.opacity : '1'
            }, '1')
            if (!ir || ir.width <= 4 || ir.height <= 4 || iOpacity === '0') return lbl
          }
        }
        if (isFocusRingEligible(candidate)) return candidate
      }
      candidate =
        candidate.parentNode && candidate.parentNode.closest
          ? candidate.parentNode.closest(FOCUS_RING_CLICK_SELECTOR)
          : null
    }
    return null
  }

  function cancelFocusRingTimers() {
    if (focusRingHideTimer !== null) {
      clearTimeout(focusRingHideTimer)
      focusRingHideTimer = null
    }
    if (focusRingFadeTimer !== null) {
      clearTimeout(focusRingFadeTimer)
      focusRingFadeTimer = null
    }
    if (focusRingAnim) {
      safe(function () {
        if (focusRingAnim.cancel) focusRingAnim.cancel()
      })
      focusRingAnim = null
    }
  }

  function hideFocusRingBox() {
    cancelFocusRingTimers()
    focusRingLastTarget = null
    focusRingRectEl = null
    if (focusRingBox) {
      safe(function () {
        focusRingBox.style.display = 'none'
        focusRingBox.style.opacity = '0'
        focusRingBox.style.transform = ''
      })
    }
  }

  function removeFocusRingBox() {
    hideFocusRingBox()
    if (focusRingBox && focusRingBox.parentNode) {
      safe(function () {
        focusRingBox.parentNode.removeChild(focusRingBox)
      })
    }
    focusRingBox = null
  }

  function ensureFocusRingBox() {
    if (focusRingBox && focusRingBox.parentNode) return focusRingBox
    var existing = safe(function () {
      return document.getElementById(FOCUS_RING_BOX_ID)
    }, null)
    if (existing) {
      focusRingBox = existing
      return existing
    }
    var box = document.createElement('div')
    box.id = FOCUS_RING_BOX_ID
    box.setAttribute('aria-hidden', 'true')
    box.setAttribute('data-dshui-ignore', '')
    ;(document.body || document.documentElement).appendChild(box)
    focusRingBox = box
    return box
  }

  function focusRingRadiusOf(el, rect) {
    var rawRadius = safe(function () {
      var cs = window.getComputedStyle(el)
      return (cs && (cs.borderTopLeftRadius || cs.borderRadius)) || ''
    }, '')
    var num = parseFloat(rawRadius)
    var minDim = Math.min(rect.width || 0, rect.height || 0)
    if (String(rawRadius).indexOf('%') !== -1 && num >= 50) return '999px'
    if (isFinite(num) && num > 0) {
      if (num >= 100 || (minDim > 0 && num >= minDim * 0.48 && rect.width <= rect.height * 2.5)) return '999px'
      return Math.round(num + FOCUS_RING_PAD) + 'px'
    }
    return '10px'
  }

  /**
   * 通用几何不变量解析（覆盖 DSH 全站 UI 组件，不依赖特定组件名称）：
   *   1) 若控件 `::after`（或 `cardOpen`）声明了 `position: absolute` 且参与命中（`pointer-events !== none`），
   *      当控件本身为 `static` 时，热区实际铺满最近的非 `static` 定位包含块祖先（覆盖插件卡、市场卡、连接器、日程项、会话折行等全部 7 类组件）；
   *   2) 若未扩展到包含块，且控件是无边框、透明底色、无左右内边距（<4px）、非居中且非列表行/Tab/菜单项的按钮或链接，
   *      却被外层列布局拉成了超过自身内容宽度 1.6 倍的长条（如 `.V7pFBG_crumb` 返回键），则收紧到内部可见子节点并集矩形；
   *   3) 若解析后尺寸覆盖 >= 80% 视口或过小（<2px），拒绝出框。
   */
  function resolveFocusRingGeometry(el) {
    var rectEl = el
    var cls = String((el && el.className) || '')
    var elPos = safe(function () {
      var cs = window.getComputedStyle(el)
      return cs ? cs.position : 'static'
    }, 'static')
    var hasStretchedAfter = safe(function () {
      var after = window.getComputedStyle(el, '::after')
      return !!(
        after &&
        after.position === 'absolute' &&
        after.pointerEvents !== 'none' &&
        after.content &&
        after.content !== 'none' &&
        after.content !== 'normal'
      )
    }, false)
    var expandToContainingBlock =
      !(el.hasAttribute && el.hasAttribute('data-cascade-row')) &&
      ((hasStretchedAfter && (!elPos || elPos === 'static')) || cls.indexOf('cardOpen') !== -1)
    if (expandToContainingBlock) {
      var selfRect = rectOf(el)
      var p = el.parentNode
      var foundBlock = null
      while (p && p.nodeType === 1 && p !== document.body && p !== document.documentElement) {
        var pPos = safe(function () {
          var pcs = window.getComputedStyle(p)
          return pcs ? pcs.position : 'static'
        }, 'static')
        if (pPos && pPos !== 'static') {
          foundBlock = p
          break
        }
        p = p.parentNode
      }
      if (!foundBlock && el.closest) {
        foundBlock = el.closest('[class*="cardLink"]')
        if (!foundBlock) {
          var maybeCard = el.closest('[class*="_card"]')
          if (maybeCard && String(maybeCard.className || '').indexOf('_cards') === -1) foundBlock = maybeCard
        }
      }
      if (foundBlock) {
        var blockRect = rectOf(foundBlock)
        if (
          blockRect &&
          blockRect.width >= 2 &&
          blockRect.height >= 2 &&
          !isFullscreenRect(blockRect) &&
          (!selfRect || (blockRect.width >= selfRect.width && blockRect.height >= selfRect.height))
        ) {
          rectEl = foundBlock
        }
      }
    }

    var rect = rectOf(rectEl)
    if (!rect || rect.width < 2 || rect.height < 2 || isFullscreenRect(rect)) return null

    if (rectEl === el) {
      var tag = String(el.tagName || '').toUpperCase()
      var role = el.getAttribute ? el.getAttribute('role') : null
      var isCrumb = cls.indexOf('crumb') !== -1
      var isStructuredItem =
        !!role &&
        (role === 'tab' ||
          role === 'menuitem' ||
          role === 'menuitemcheckbox' ||
          role === 'menuitemradio' ||
          role === 'option' ||
          role === 'row' ||
          role === 'treeitem' ||
          role === 'gridcell')
      var isRowLike =
        isStructuredItem ||
        cls.indexOf('panelRow') !== -1 ||
        cls.indexOf('cardLink') !== -1 ||
        cls.indexOf('item') !== -1 ||
        cls.indexOf('Item') !== -1
      var cs = safe(function () {
        return window.getComputedStyle(el)
      }, null)
      var bg = cs ? String(cs.backgroundColor || '') : ''
      var transparent = !bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)'
      var borderW = cs ? parseFloat(cs.borderLeftWidth || '0') || 0 : 0
      var padL = cs ? parseFloat(cs.paddingLeft || '0') || 0 : 0
      var padR = cs ? parseFloat(cs.paddingRight || '0') || 0 : 0
      var padT = cs ? parseFloat(cs.paddingTop || '0') || 0 : 0
      var padB = cs ? parseFloat(cs.paddingBottom || '0') || 0 : 0
      var stretchedBtn =
        !isRowLike &&
        (tag === 'BUTTON' || tag === 'A') &&
        (isCrumb ||
          (transparent &&
            borderW === 0 &&
            padL < 4 &&
            padR < 4 &&
            rect.width > 120 &&
            (!cs || (cs.textAlign !== 'center' && cs.justifyContent !== 'center' && cs.justifyContent !== 'space-between'))))
      if (stretchedBtn) {
        var minL = Infinity
        var minT = Infinity
        var maxR = -Infinity
        var maxB = -Infinity
        var children = el.childNodes || []
        for (var i = 0; i < children.length; i++) {
          var child = children[i]
          if (!child) continue
          var cr = null
          if (child.nodeType === 1) {
            cr = rectOf(child)
          } else if (child.nodeType === 3 && String(child.nodeValue || '').trim() && typeof document.createRange === 'function') {
            cr = safe(function () {
              var range = document.createRange()
              range.selectNodeContents(child)
              return range.getBoundingClientRect()
            }, null)
          }
          if (cr && cr.width > 0 && cr.height > 0) {
            if (cr.left < minL) minL = cr.left
            if (cr.top < minT) minT = cr.top
            if (cr.right > maxR) maxR = cr.right
            if (cr.bottom > maxB) maxB = cr.bottom
          }
        }
        if (isFinite(minL) && isFinite(maxR)) {
          var cw = maxR - minL
          var chRaw = isFinite(minT) && isFinite(maxB) ? maxB - minT : 0
          var shrinkW = cw > 0 && cw < rect.width * 0.6
          var shrinkH = padT < 4 && padB < 4 && chRaw > 0 && chRaw < rect.height * 0.6
          if (shrinkW || shrinkH) {
            var nextL = shrinkW ? minL : rect.left
            var nextW = shrinkW ? cw : rect.width
            var nextT = shrinkH ? minT : isFinite(minT) && minT < rect.top ? minT : rect.top
            var nextH = shrinkH ? chRaw : isFinite(minT) && isFinite(maxB) && maxB > minT ? Math.max(rect.height, chRaw) : rect.height
            rect = { left: nextL, top: nextT, right: nextL + nextW, bottom: nextT + nextH, width: nextW, height: nextH }
          }
        }
      }
    }
    return { rectEl: rectEl, rect: rect }
  }

  function showFocusRingFor(el) {
    if (!state.focusRing || state.mode === 'off' || state.disposed || !el) return
    var geom = resolveFocusRingGeometry(el)
    if (!geom) return
    var rectEl = geom.rectEl
    var rect = geom.rect
    var box = ensureFocusRingBox()
    cancelFocusRingTimers()
    focusRingLastTarget = el
    focusRingRectEl = rectEl

    var boxLeft = Math.round((rect.left - FOCUS_RING_PAD) * 10) / 10
    var boxTop = Math.round((rect.top - FOCUS_RING_PAD) * 10) / 10
    var boxW = Math.round((rect.width + FOCUS_RING_PAD * 2) * 10) / 10
    var boxH = Math.round((rect.height + FOCUS_RING_PAD * 2) * 10) / 10
    var radius = focusRingRadiusOf(rectEl, rect)

    safe(function () {
      box.style.left = boxLeft + 'px'
      box.style.top = boxTop + 'px'
      box.style.width = boxW + 'px'
      box.style.height = boxH + 'px'
      box.style.borderRadius = radius
      box.style.display = 'block'
    })

    var sx = Math.min(1.12, Math.max(1.01, (boxW + 6) / Math.max(1, boxW)))
    var sy = Math.min(1.18, Math.max(1.01, (boxH + 6) / Math.max(1, boxH)))
    var startTransform = 'scale(' + sx.toFixed(4) + ',' + sy.toFixed(4) + ')'

    // 系统「减弱动态」（v1.2.3-rc.1）：不播缩放 / 淡入淡出，静态亮起、时长到点即收 ——
    // 保留「框住哪儿」的信息量，去掉闪烁与缩放带来的动感。
    if (state.motion.reduced) {
      safe(function () {
        box.style.opacity = '1'
        box.style.transform = 'none'
      })
      focusRingHideTimer = setTimeout(function () {
        focusRingHideTimer = null
        hideFocusRingBox()
      }, FOCUS_RING_DURATION_MS)
      return
    }

    if (typeof box.animate === 'function') {
      try {
        box.style.opacity = '0'
        box.style.transform = ''
        var anim = box.animate(
          [
            { opacity: 0, transform: startTransform, offset: 0 },
            { opacity: 1, transform: 'scale(1,1)', offset: 0.14 },
            { opacity: 1, transform: 'scale(1,1)', offset: 0.48 },
            { opacity: 0, transform: 'scale(1,1)', offset: 1 },
          ],
          { duration: FOCUS_RING_DURATION_MS, easing: 'ease-out', fill: 'forwards' },
        )
        focusRingAnim = anim
        anim.onfinish = function () {
          if (focusRingAnim !== anim) return
          focusRingAnim = null
          hideFocusRingBox()
        }
        return
      } catch (err) {}
    }

    // Fallback（或无 WAAPI 的单测桩）：先亮起 → 停留 → 再淡出消失
    safe(function () {
      box.style.transition = 'opacity 160ms ease-out, transform 160ms ease-out'
      box.style.opacity = '1'
      box.style.transform = 'scale(1,1)'
    })
    focusRingFadeTimer = setTimeout(function () {
      focusRingFadeTimer = null
      safe(function () {
        box.style.transition = 'opacity 550ms ease-out'
        box.style.opacity = '0'
      })
      focusRingHideTimer = setTimeout(function () {
        focusRingHideTimer = null
        hideFocusRingBox()
      }, 560)
    }, Math.max(200, FOCUS_RING_DURATION_MS - 560))
  }

  function fadeOutFocusRing() {
    if (!focusRingBox || focusRingBox.style.display === 'none') {
      hideFocusRingBox()
      return
    }
    cancelFocusRingTimers()
    focusRingLastTarget = null
    // 减弱动态时不做 180ms 淡出，直接收起（避免「闪一下又消失」的动画感）
    if (state.motion.reduced) {
      hideFocusRingBox()
      return
    }
    if (typeof focusRingBox.animate === 'function') {
      try {
        var currentOpacity = safe(function () {
          var v = parseFloat(window.getComputedStyle(focusRingBox).opacity)
          return isFinite(v) ? v : 1
        }, 1)
        var anim = focusRingBox.animate(
          [{ opacity: currentOpacity }, { opacity: 0 }],
          { duration: 180, easing: 'ease-out', fill: 'forwards' },
        )
        focusRingAnim = anim
        anim.onfinish = function () {
          if (focusRingAnim !== anim) return
          focusRingAnim = null
          hideFocusRingBox()
        }
        return
      } catch (err) {}
    }
    safe(function () {
      focusRingBox.style.transition = 'opacity 180ms ease-out'
      focusRingBox.style.opacity = '0'
    })
    focusRingHideTimer = setTimeout(hideFocusRingBox, 190)
  }

  function bindFocusRing() {
    if (focusRingBound) return
    focusRingBound = true
    safe(function () {
      var onFocusKeyDown = function (event) {
        if (!state.focusRing || state.mode === 'off' || state.disposed) return
        var key = String((event && event.key) || '')
        if (
          key === 'Tab' ||
          key === 'ArrowUp' ||
          key === 'ArrowDown' ||
          key === 'ArrowLeft' ||
          key === 'ArrowRight' ||
          key === 'Home' ||
          key === 'End'
        ) {
          focusRingLastKeyboardAt = Date.now()
          focusRingFromKeyboard = true
        }
      }
      var onPointerDown = function (event) {
        if (!state.focusRing || state.mode === 'off' || state.disposed) return
        if (event && event.button !== undefined && event.button !== 0) return
        focusRingLastPointerAt = Date.now()
        focusRingFromKeyboard = false
        focusRingDownPos =
          event && typeof event.clientX === 'number' && typeof event.clientY === 'number'
            ? { x: event.clientX, y: event.clientY }
            : null
        var target = resolveFocusRingTarget(event && event.target)
        if (target) showFocusRingFor(target)
        else fadeOutFocusRing()
      }
      var onPointerMove = function (event) {
        if (!focusRingDownPos || !focusRingBox || focusRingBox.style.display === 'none') return
        if (!event || typeof event.clientX !== 'number' || typeof event.clientY !== 'number') return
        // 拖动胶囊/控件超过 6px 时收起旧框，避免框留在拖拽前位置
        var dx = event.clientX - focusRingDownPos.x
        var dy = event.clientY - focusRingDownPos.y
        if (dx * dx + dy * dy > 36) {
          focusRingDownPos = null
          if (focusRingLastTarget && focusRingLastTarget.id === PILL_ID) fadeOutFocusRing()
        }
      }
      var onPointerUp = function () {
        focusRingDownPos = null
      }
      var onFocusClick = function (event) {
        if (!state.focusRing || state.mode === 'off' || state.disposed) return
        if (cascadeState.internalClick || (event && event.isTrusted === false)) return
        if (event && event.button !== undefined && event.button !== 0) return
        var target = resolveFocusRingTarget(event && event.target)
        if (target && target !== focusRingLastTarget) {
          focusRingLastPointerAt = Date.now()
          focusRingFromKeyboard = false
          showFocusRingFor(target)
        }
      }
      var onFocusScroll = function () {
        if (!focusRingBox || focusRingBox.style.display === 'none') return
        if (!focusRingLastTarget || !focusRingRectEl || !focusRingRectEl.isConnected) return
        var geom = resolveFocusRingGeometry(focusRingLastTarget)
        if (!geom) return
        var r = geom.rect
        var vh = window.innerHeight || 0
        var vw = window.innerWidth || 0
        if ((vh > 0 && (r.bottom < 0 || r.top > vh)) || (vw > 0 && (r.right < 0 || r.left > vw))) {
          fadeOutFocusRing()
          return
        }
        safe(function () {
          focusRingBox.style.left = Math.round((r.left - FOCUS_RING_PAD) * 10) / 10 + 'px'
          focusRingBox.style.top = Math.round((r.top - FOCUS_RING_PAD) * 10) / 10 + 'px'
        })
      }
      var onFocusIn = function (event) {
        if (!state.focusRing || state.mode === 'off' || state.disposed) return
        var now = Date.now()
        // 只响应真实键盘导航引发的 focusin；点击打开新菜单/面板时 React 自动聚焦第一项绝不抢框。
        if (!focusRingFromKeyboard || now - focusRingLastKeyboardAt > 300) {
          return
        }
        focusRingFromKeyboard = false
        var target = resolveFocusRingTarget(event && event.target)
        if (!target) {
          fadeOutFocusRing()
          return
        }
        showFocusRingFor(target)
      }
      document.addEventListener('keydown', onFocusKeyDown, true)
      document.addEventListener('pointerdown', onPointerDown, true)
      document.addEventListener('pointermove', onPointerMove, true)
      document.addEventListener('pointerup', onPointerUp, true)
      document.addEventListener('click', onFocusClick, true)
      document.addEventListener('scroll', onFocusScroll, true)
      document.addEventListener('focusin', onFocusIn, true)
      focusRingCleanup = function () {
        safe(function () { document.removeEventListener('keydown', onFocusKeyDown, true) })
        safe(function () { document.removeEventListener('pointerdown', onPointerDown, true) })
        safe(function () { document.removeEventListener('pointermove', onPointerMove, true) })
        safe(function () { document.removeEventListener('pointerup', onPointerUp, true) })
        safe(function () { document.removeEventListener('click', onFocusClick, true) })
        safe(function () { document.removeEventListener('scroll', onFocusScroll, true) })
        safe(function () { document.removeEventListener('focusin', onFocusIn, true) })
        focusRingCleanup = null
        focusRingBound = false
      }
    })
  }

  function unbindFocusRing() {
    removeFocusRingBox()
    if (focusRingCleanup) focusRingCleanup()
  }

  function syncFocusRingClass() {
    var active = !!(state.focusRing && state.mode !== 'off' && !state.disposed)
    safe(function () {
      if (!document.body) return
      if (active) document.body.classList.add(FOCUS_RING_CLASS)
      else document.body.classList.remove(FOCUS_RING_CLASS)
    })
    if (active) bindFocusRing()
    else unbindFocusRing()
  }

  function setFocusRing(value) {
    state.focusRing = value !== false
    saveFocusRingSettings()
    syncFocusRingClass()
    if (state.switcherEl) reRenderSwitcher()
    refreshDiag()
    return '点击/焦点轮廓：' + (state.focusRing ? '开' : '关')
  }

  /* ── 方案 A：单页下钻菜单平铺悬浮浏览（实验性）─────────────────────────────
   * 针对 DSH 中按单页切换的菜单（如模型 / 推理等级 / 智能体团队协作等）：
   * 悬浮一级行时，在原位挂载轻量镜像一级面板，将真实二级 MenuSurface 平移至侧边展示，
   * 悬浮切换另一行时借 Escape / [data-menu-back] 回到一级再点目标项，全程复用原生逻辑。
   */
  var cascadeState = {
    bound: false,
    cleanup: null,
    mirrorEl: null,
    surface: null,
    anchorRect: null,
    rows: [],
    activeIndex: -1,
    hoverTimer: null,
    swapTimer: null,
    switching: false,
    pendingIndex: -1,
    internalKey: false,
    internalClick: false,
    savedStyle: null,
    surfaceObserver: null,
  }

  function loadCascadeMenuSettings() {
    var raw = safe(function () {
      return window.localStorage.getItem(CASCADE_MENU_KEY)
    }, null)
    if (raw === '0' || raw === 'false') state.cascadeMenu = false
    else if (raw === '1' || raw === 'true') state.cascadeMenu = true
    else state.cascadeMenu = true
  }

  function saveCascadeMenuSettings() {
    safe(function () {
      window.localStorage.setItem(CASCADE_MENU_KEY, state.cascadeMenu ? '1' : '0')
    })
  }

  function isModelMenuSurface(surface, btns) {
    if (!surface || !btns || !btns.length) return false
    // 排除任何单选/勾选/开关/搜索类普通菜单（例如权限菜单：仅可查看 / 工作区内修改 ✓ / 完全权限 / 自动审查）
    if (
      surface.querySelector &&
      surface.querySelector('[role="menuitemradio"],[role="menuitemcheckbox"],[role="switch"],[aria-checked],[aria-selected="true"],input[type="text"],[class*="selected"],[class*="Selected"]')
    ) {
      return false
    }
    // 1) DSH 模型与推理菜单在根会话中带有专属属性 data-model-menu-pane
    if (surface.querySelector && surface.querySelector('[data-model-menu-pane]')) return true
    // 2) 子会话（无团队协作项）兜底：仅认同时包含「模型 / Model」与「推理 / Reasoning / Effort」且行尾带箭头的菜单
    if (btns.length < 2 || btns.length > 5) return false
    var hasModel = false
    var hasReasoning = false
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i]
      var txt = String(b.textContent || '')
      if (/模型|\bModel\b/i.test(txt)) hasModel = true
      if (/推理|Reasoning|Effort/i.test(txt)) hasReasoning = true
      var last = b.lastElementChild
      var hasTrailingChevron = !!(
        (b.querySelector && b.querySelector('[class*="chevron"],[class*="Chevron"]')) ||
        (last && (String(last.tagName || '').toLowerCase() === 'svg' || (last.querySelector && last.querySelector('svg'))))
      )
      if (!hasTrailingChevron) return false
    }
    return hasModel && hasReasoning
  }

  function findDrilldownRows(surface) {
    if (!surface || surface.nodeType !== 1) return []
    if (surface.id === CASCADE_MIRROR_ID || surface.id === SWITCHER_ID) return []
    if (surface.getAttribute && surface.getAttribute('data-menu-phase') === 'exiting') return []
    if (surface.getAttribute && surface.getAttribute('data-submenu-layout') === 'side') return []
    var btns = safe(function () {
      return surface.querySelectorAll('button[role="menuitem"]:not(:disabled):not([data-menu-back])')
    }, [])
    if (!btns || !btns.length) return []
    if (!isModelMenuSurface(surface, btns)) return []
    var rows = []
    for (var i = 0; i < btns.length; i++) {
      var btn = btns[i]
      if (!btn || btn.disabled) continue
      if (btn.hasAttribute && btn.hasAttribute('data-menu-back')) continue
      var paneKey = btn.getAttribute ? btn.getAttribute('data-model-menu-pane') || '' : ''
      rows.push({
        btn: btn,
        index: rows.length,
        paneKey: paneKey,
      })
    }
    return rows.length >= 2 ? rows : []
  }

  function restoreCascadeSurfaceStyle() {
    var surf = cascadeState.surface
    var saved = cascadeState.savedStyle
    if (surf && saved) {
      safe(function () {
        surf.removeAttribute('data-dshui-cascade-side')
        var keys = ['position', 'left', 'top', 'right', 'bottom', 'transform', 'opacity', 'margin']
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i]
          if (saved[k] && saved[k].val) surf.style.setProperty(k, saved[k].val, saved[k].prio || '')
          else surf.style.removeProperty(k)
        }
      })
    }
    cascadeState.savedStyle = null
  }

  function teardownCascade() {
    if (cascadeState.hoverTimer !== null) {
      clearTimeout(cascadeState.hoverTimer)
      cascadeState.hoverTimer = null
    }
    if (cascadeState.swapTimer !== null) {
      clearTimeout(cascadeState.swapTimer)
      cascadeState.swapTimer = null
    }
    if (cascadeState.surfaceObserver) {
      safe(function () { cascadeState.surfaceObserver.disconnect() })
      cascadeState.surfaceObserver = null
    }
    restoreCascadeSurfaceStyle()
    var mirror = cascadeState.mirrorEl
    cascadeState.mirrorEl = null
    if (mirror && mirror.parentNode) {
      safe(function () { mirror.parentNode.removeChild(mirror) })
    }
    cascadeState.surface = null
    cascadeState.anchorRect = null
    cascadeState.rows = []
    cascadeState.activeIndex = -1
    cascadeState.switching = false
    cascadeState.pendingIndex = -1
  }

  function positionCascadeSide() {
    var surf = cascadeState.surface
    var rect = cascadeState.anchorRect
    if (!surf || !rect || !surf.isConnected) return
    safe(function () {
      if (!cascadeState.savedStyle) {
        var keys = ['position', 'left', 'top', 'right', 'bottom', 'transform', 'opacity', 'margin']
        var saved = {}
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i]
          saved[k] = {
            val: surf.style.getPropertyValue(k),
            prio: surf.style.getPropertyPriority(k),
          }
        }
        cascadeState.savedStyle = saved
      }
      var vw = window.innerWidth || 1280
      var vh = window.innerHeight || 800
      var sRect = rectOf(surf) || { width: 240, height: 180 }
      var subW = Math.max(180, sRect.width || 240)
      var subH = Math.max(60, sRect.height || 160)
      var gap = 6
      var sideLeft = rect.right + gap
      if (sideLeft + subW > vw - 12) {
        sideLeft = Math.max(12, rect.left - subW - gap)
      }
      var sideTop = rect.top
      if (sideTop + subH > vh - 12) {
        sideTop = Math.max(12, vh - subH - 12)
      }
      surf.setAttribute('data-dshui-cascade-side', '1')
      surf.style.setProperty('position', 'fixed', 'important')
      surf.style.setProperty('left', Math.round(sideLeft) + 'px', 'important')
      surf.style.setProperty('top', Math.round(sideTop) + 'px', 'important')
      surf.style.setProperty('right', 'auto', 'important')
      surf.style.setProperty('bottom', 'auto', 'important')
      surf.style.setProperty('transform', 'none', 'important')
      surf.style.setProperty('margin', '0', 'important')
    })
  }

  function updateMirrorHighlight(activeIdx) {
    var mirror = cascadeState.mirrorEl
    if (!mirror || !mirror.querySelectorAll) return
    var items = mirror.querySelectorAll('[data-cascade-row]')
    for (var i = 0; i < items.length; i++) {
      if (Number(items[i].getAttribute('data-cascade-row')) === activeIdx) {
        items[i].setAttribute('data-cascade-active', '1')
      } else {
        items[i].removeAttribute('data-cascade-active')
      }
    }
  }

  function switchCascadeRow(nextIdx) {
    var surf = cascadeState.surface
    if (!surf || !surf.isConnected) {
      teardownCascade()
      return
    }
    if (nextIdx < 0 || nextIdx >= cascadeState.rows.length) return
    if (nextIdx === cascadeState.activeIndex && !cascadeState.switching) return
    cascadeState.pendingIndex = nextIdx
    updateMirrorHighlight(nextIdx)
    if (cascadeState.switching) return
    cascadeState.switching = true

    var stepBackAndOpen = function (targetIdx) {
      if (!cascadeState.surface || !cascadeState.surface.isConnected) {
        teardownCascade()
        return
      }
      var targetSpec = cascadeState.rows[targetIdx]
      if (!targetSpec) {
        cascadeState.switching = false
        return
      }
      safe(function () { surf.style.setProperty('opacity', '0.01', 'important') })

      // 优先点击原生返回按钮；无返回按钮时派发 Escape 返回一级菜单（DSH 约定不关闭菜单）
      var backBtn = safe(function () { return surf.querySelector('[data-menu-back]') }, null)
      if (backBtn && typeof backBtn.click === 'function') {
        cascadeState.internalClick = true
        try {
          safe(function () { backBtn.click() })
        } finally {
          cascadeState.internalClick = false
        }
      } else {
        cascadeState.internalKey = true
        safe(function () {
          var focusEl = (document.activeElement && surf.contains(document.activeElement)) ? document.activeElement : surf
          if (typeof KeyboardEvent === 'function') {
            focusEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
          }
        })
        cascadeState.internalKey = false
      }

      var tries = 0
      var pollRoot = function () {
        cascadeState.swapTimer = null
        if (!cascadeState.surface || !cascadeState.surface.isConnected) {
          teardownCascade()
          return
        }
        var freshRows = findDrilldownRows(surf)
        if (freshRows.length) {
          var match = null
          if (targetSpec.paneKey) {
            for (var i = 0; i < freshRows.length; i++) {
              if (freshRows[i].paneKey === targetSpec.paneKey) { match = freshRows[i]; break }
            }
          }
          if (!match) match = freshRows[targetIdx] || null
          if (match && match.btn && typeof match.btn.click === 'function') {
            cascadeState.activeIndex = targetIdx
            cascadeState.internalClick = true
            try {
              safe(function () { match.btn.click() })
            } finally {
              cascadeState.internalClick = false
            }
            cascadeState.swapTimer = setTimeout(function () {
              cascadeState.swapTimer = null
              positionCascadeSide()
              safe(function () { surf.style.removeProperty('opacity') })
              cascadeState.switching = false
              if (cascadeState.pendingIndex !== targetIdx && cascadeState.pendingIndex >= 0) {
                var follow = cascadeState.pendingIndex
                cascadeState.pendingIndex = -1
                switchCascadeRow(follow)
              }
            }, 24)
            return
          }
        }
        tries += 1
        if (tries < 6) {
          cascadeState.swapTimer = setTimeout(pollRoot, 20)
        } else {
          safe(function () { surf.style.removeProperty('opacity') })
          cascadeState.switching = false
          teardownCascade()
        }
      }
      cascadeState.swapTimer = setTimeout(pollRoot, 16)
    }

    stepBackAndOpen(nextIdx)
  }

  function openCascadeForRow(surface, rows, targetIdx) {
    if (!surface || !rows || !rows[targetIdx]) return
    if (cascadeState.mirrorEl) teardownCascade()
    var rect = rectOf(surface)
    if (!rect || rect.width < 40 || rect.height < 20) return

    var mirror = document.createElement('div')
    mirror.id = CASCADE_MIRROR_ID
    mirror.setAttribute('data-dshui-ignore', '')
    mirror.setAttribute('role', 'menu')
    mirror.style.cssText =
      'left:' + Math.round(rect.left) + 'px;' +
      'top:' + Math.round(rect.top) + 'px;' +
      'width:' + Math.round(rect.width) + 'px;' +
      'min-height:' + Math.round(rect.height) + 'px;'

    var stopDismiss = function (e) {
      safe(function () {
        e.stopPropagation()
        e.preventDefault()
      })
    }
    mirror.addEventListener('pointerdown', stopDismiss, false)
    mirror.addEventListener('mousedown', stopDismiss, false)

    for (var i = 0; i < rows.length; i++) {
      (function (idx, origBtn) {
        var clone = safe(function () { return origBtn.cloneNode(true) }, null)
        if (!clone) {
          clone = document.createElement('button')
          clone.type = 'button'
          clone.textContent = String(origBtn.textContent || '').trim()
        }
        clone.tabIndex = -1
        clone.setAttribute('data-cascade-row', String(idx))
        safe(function () {
          if (clone.style && clone.style.setProperty) clone.style.setProperty('--dshui-i', String(Math.min(idx, 8)))
        })
        if (idx === targetIdx) clone.setAttribute('data-cascade-active', '1')
        clone.addEventListener('pointerenter', function (e) {
          if (e && e.pointerType === 'touch') return
          if (cascadeState.hoverTimer !== null) clearTimeout(cascadeState.hoverTimer)
          cascadeState.hoverTimer = setTimeout(function () {
            cascadeState.hoverTimer = null
            switchCascadeRow(idx)
          }, 95)
        })
        clone.addEventListener('click', function (e) {
          stopDismiss(e)
          if (cascadeState.hoverTimer !== null) {
            clearTimeout(cascadeState.hoverTimer)
            cascadeState.hoverTimer = null
          }
          switchCascadeRow(idx)
        })
        mirror.appendChild(clone)
      })(i, rows[i].btn)
    }

    // 方向感知入场：镜像面板位于原菜单左侧，行从右侧（触发菜单一侧）滑入 8px + 淡入，18ms 错峰
    if (motionEnterAllowed()) safe(function () { mirror.classList.add('__dshui-cascade-enter') })
    cascadeState.mirrorEl = mirror
    cascadeState.surface = surface
    cascadeState.anchorRect = rect
    cascadeState.rows = rows.map(function (r) {
      return { index: r.index, paneKey: r.paneKey }
    })
    cascadeState.activeIndex = targetIdx

    safe(function () { document.body.appendChild(mirror) })
    cascadeState.internalClick = true
    try {
      safe(function () { rows[targetIdx].btn.click() })
    } finally {
      cascadeState.internalClick = false
    }
    positionCascadeSide()
    cascadeState.swapTimer = setTimeout(function () {
      cascadeState.swapTimer = null
      positionCascadeSide()
    }, 32)

    if (typeof MutationObserver === 'function') {
      safe(function () {
        var obs = new MutationObserver(function () {
          if (!cascadeState.surface || !cascadeState.surface.isConnected || cascadeState.surface.getAttribute('data-menu-phase') === 'exiting') {
            teardownCascade()
            return
          }
          if (!cascadeState.switching) positionCascadeSide()
        })
        obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-menu-phase'] })
        cascadeState.surfaceObserver = obs
      })
    }
  }

  function bindCascadeMenu() {
    if (cascadeState.bound) return
    cascadeState.bound = true
    safe(function () {
      var onOver = function (event) {
        if (!state.cascadeMenu || state.mode === 'off' || state.disposed) return
        if (event && event.pointerType === 'touch') return
        if (cascadeState.mirrorEl) return
        var target = event && event.target
        if (target && target.nodeType === 3) target = target.parentNode
        if (!target || target.nodeType !== 1 || !target.closest) return
        var btn = target.closest('button[role="menuitem"]:not(:disabled)')
        if (!btn) return
        var surface = btn.closest('[data-menu-material]')
        if (!surface) return
        var rows = findDrilldownRows(surface)
        if (!rows.length) return
        var matchIdx = -1
        for (var i = 0; i < rows.length; i++) {
          if (rows[i].btn === btn) { matchIdx = i; break }
        }
        if (matchIdx < 0) return
        if (cascadeState.hoverTimer !== null) clearTimeout(cascadeState.hoverTimer)
        cascadeState.hoverTimer = setTimeout(function () {
          cascadeState.hoverTimer = null
          if (!btn.isConnected || !surface.isConnected) return
          openCascadeForRow(surface, rows, matchIdx)
        }, 110)
      }
      var onOut = function (event) {
        var target = event && event.target
        if (!target || !target.closest) return
        if (cascadeState.hoverTimer !== null && !cascadeState.mirrorEl) {
          var rel = event && event.relatedTarget
          var btn = target.closest('button[role="menuitem"]')
          if (btn && (!rel || !btn.contains(rel))) {
            clearTimeout(cascadeState.hoverTimer)
            cascadeState.hoverTimer = null
          }
        }
      }
      var onKey = function (event) {
        if (!cascadeState.mirrorEl || cascadeState.internalKey) return
        if (event && event.key === 'Escape') {
          teardownCascade()
        }
      }
      var onDocPointerDown = function (event) {
        if (!cascadeState.mirrorEl) return
        var t = event && event.target
        if (t && ((cascadeState.mirrorEl && cascadeState.mirrorEl.contains(t)) || (cascadeState.surface && cascadeState.surface.contains(t)))) {
          return
        }
        teardownCascade()
      }
      document.addEventListener('pointerover', onOver, true)
      document.addEventListener('pointerout', onOut, true)
      document.addEventListener('keydown', onKey, true)
      document.addEventListener('pointerdown', onDocPointerDown, true)
      cascadeState.cleanup = function () {
        safe(function () { document.removeEventListener('pointerover', onOver, true) })
        safe(function () { document.removeEventListener('pointerout', onOut, true) })
        safe(function () { document.removeEventListener('keydown', onKey, true) })
        safe(function () { document.removeEventListener('pointerdown', onDocPointerDown, true) })
        cascadeState.cleanup = null
        cascadeState.bound = false
      }
    })
  }

  function unbindCascadeMenu() {
    teardownCascade()
    if (cascadeState.cleanup) cascadeState.cleanup()
  }

  function syncCascadeMenu() {
    var active = !!(state.cascadeMenu && state.mode !== 'off' && !state.disposed)
    if (active) bindCascadeMenu()
    else unbindCascadeMenu()
  }

  function setCascadeMenu(value) {
    state.cascadeMenu = value !== false
    saveCascadeMenuSettings()
    syncCascadeMenu()
    if (state.switcherEl) reRenderSwitcher()
    refreshDiag()
    return '级联菜单：' + (state.cascadeMenu ? '开' : '关')
  }

  /** 读取某行的思维链文字（只读 DOM；动画/诊断都可以用）。 */
  function thinkingRowText(el) {
    return safe(function () {
      return String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120)
    }, '')
  }

  /** 行身份 = 会话节点 key + 文字；同一行重渲染不重复播，新行同文字仍可播。 */
  function thinkingRowKey(el) {
    return safe(function () {
      var host = el && el.closest ? el.closest('[data-chat-node-key]') : null
      var id = host && host.getAttribute ? String(host.getAttribute('data-chat-node-key') || '') : ''
      return id + '|' + thinkingRowText(el)
    }, '')
  }

  /** 读取当前页面上的 AI 思维链（只读）：行数 + 前几行摘要，供动画/调试使用。 */
  function readThinkingRows() {
    return safe(function () {
      var nodes = document.querySelectorAll(AI_STEP_SELECTOR)
      var rows = []
      for (var i = 0; i < nodes.length && i < 20; i++) {
        rows.push({
          text: thinkingRowText(nodes[i]),
          variant: nodes[i].getAttribute ? nodes[i].getAttribute('data-variant') : null,
        })
      }
      return { count: nodes.length, rows: rows, replayCount: aiReplayCount }
    }, { count: 0, rows: [], replayCount: aiReplayCount })
  }

  /** 重播一行思维链的「从左侧滑入」动画（行级节流，避免流式文字每帧都抖）。 */
  function replayThinkingRow(el) {
    safe(function () {
      if (!el || !el.isConnected) return
      // 关键：渐变/细线画在 [data-variant] 上，动画也必须挂同一个节点；
      // 否则 nearest 的嵌套行会单独动，祖先条纹原地不动（用户看到的“一条动一条不动”）。
      if (el.closest) el = el.closest('[data-variant]') || el
      if (!el.style) return
      var text = thinkingRowText(el)
      if (!text) { el.classList.remove(AI_PENDING_CLASS); return }
      var key = thinkingRowKey(el)
      // 只有「从没见过的行/文字」才播：已完成的行重渲染/重排时 key 相同，不再闪。
      if (aiSeenTexts) {
        if (aiSeenTexts.has(key)) { el.classList.remove(AI_PENDING_CLASS); return }
        aiSeenTexts.add(key)
        if (aiSeenTexts.size > 3000) aiSeenTexts.clear()
        // 启动后的历史会话会整段挂载：先只登记、不播动画，避免已完成的链条集体闪一遍。
        if (!aiReplayArmed) { el.classList.remove(AI_PENDING_CLASS); return }
      }
      el.classList.remove(AI_PENDING_CLASS)
      var now = Date.now()
      if (aiReplayLastAt) {
        var last = aiReplayLastAt.get(el) || 0
        if (now - last < AI_REPLAY_GAP_MS) return
        aiReplayLastAt.set(el, now)
      }
      // 优先用 WAAPI：DSH 流式重渲染会重写 className，CSS 类可能刚加上就被 React 抹掉，
      // 表现就是“完全没变化”。Web Animations 直接挂在元素上，不依赖 class 存活。
      if (typeof el.animate === 'function') {
        try {
          if (aiWaapi) {
            var prevAnim = aiWaapi.get(el)
            if (prevAnim && prevAnim.cancel) prevAnim.cancel()
          }
          var anim = el.animate(
            [
              { opacity: 0, transform: 'translateX(-8px)' },
              { opacity: 1, transform: 'translateX(0)' },
            ],
            { duration: 300, easing: 'cubic-bezier(0.33,1,0.68,1)', fill: 'none' },
          )
          if (aiWaapi) aiWaapi.set(el, anim)
        } catch (err) {
          el.classList.add(AI_FRESH_CLASS)
        }
      } else {
        el.classList.add(AI_FRESH_CLASS)
        if (aiFreshTimers) {
          var oldTimer = aiFreshTimers.get(el)
          if (oldTimer) clearTimeout(oldTimer)
          aiFreshTimers.set(el, setTimeout(function () {
            try { el.classList.remove(AI_FRESH_CLASS) } catch (err) {}
          }, 420))
        }
      }
      aiReplayCount++
    })
  }

  function flushAiReplay() {
    aiReplayRaf = null
    var queue = aiReplayQueue
    aiReplayQueue = []
    safe(function () {
      if (state.mode !== 'multiply' && state.mode !== 'backdrop') {
        for (var q0 = 0; q0 < queue.length; q0++) { try { queue[q0].classList.remove(AI_PENDING_CLASS) } catch (e0) {} }
        return
      }
      if (state.frost.aiReplyFx === false) {
        for (var q1 = 0; q1 < queue.length; q1++) { try { queue[q1].classList.remove(AI_PENDING_CLASS) } catch (e1) {} }
        return
      }
      for (var i = 0; i < queue.length; i++) {
        if (queue[i] && queue[i].isConnected) replayThinkingRow(queue[i])
      }
    })
  }

  /** 调试：把当前思考行的实际计算样式上报到 /diag，确认条纹到底由谁画。 */
  function reportAiRows() {
    if (aiProbeSent >= 12) return
    safe(function () {
      var nodes = document.querySelectorAll(AI_STEP_SELECTOR)
      if (!nodes.length) return
      var rows = []
      for (var i = 0; i < nodes.length && i < 6; i++) {
        var el = nodes[i]
        var cs = window.getComputedStyle ? window.getComputedStyle(el) : null
        rows.push({
          tag: el.tagName,
          cls: String(el.className || '').slice(0, 80),
          variant: el.getAttribute('data-variant'),
          key: el.getAttribute('data-chat-node-key'),
          bg: cs ? String(cs.backgroundImage || '').slice(0, 180) : '',
          shadow: cs ? String(cs.boxShadow || '').slice(0, 120) : '',
          anim: cs ? String(cs.animationName || '') : '',
          opacity: cs ? String(cs.opacity || '') : '',
          transform: cs ? String(cs.transform || '').slice(0, 80) : '',
        })
      }
      aiProbeSent++
      postDiag({
        probe: 'ai-rows', at: Date.now(), version: VERSION,
        armed: aiReplayArmed, seen: aiSeenTexts ? aiSeenTexts.size : -1,
        bodyFx: !!(document.body && document.body.classList.contains(AI_FX_CLASS)),
        replayCount: aiReplayCount,
        rows: rows,
      })
    })
  }

  function scheduleAiReport() {
    if (aiProbeTimer !== null) return
    aiProbeTimer = setTimeout(function () { aiProbeTimer = null; reportAiRows() }, 500)
  }

  function markThinkingPending(el) {
    safe(function () {
      if (!el) return
      var root = el.closest ? el.closest('[data-variant]') || el : el
      if (root && root.classList) root.classList.add(AI_PENDING_CLASS)
    })
  }

  function queueThinkingRow(el) {
    if (!el) return
    if (aiReplayQueue.indexOf(el) !== -1) return
    aiReplayQueue.push(el)
    if (aiReplayQueue.length > 32) {
      var dropped = aiReplayQueue.shift()
      try { if (dropped) dropped.classList.remove(AI_PENDING_CLASS) } catch (err) {}
    }
    scheduleAiReport()
    if (aiReplayRaf === null) {
      aiReplayRaf = safe(function () {
        return typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(flushAiReplay)
          : setTimeout(flushAiReplay, 16)
      }, null)
    }
  }

  /** 监听思维链 DOM：新增行 / 行内流式文字更新 → 重播左侧滑入（只读，不改文字）。 */
  function watchAiThinking() {
    if (aiReplayObserver) return
    safe(function () {
      if (typeof MutationObserver !== 'function') return
      var observer = new MutationObserver(function (records) {
        if (state.mode !== 'multiply' && state.mode !== 'backdrop') return
        if (state.frost.aiReplyFx === false) return
        try {
          for (var i = 0; i < records.length; i++) {
            var rec = records[i]
            if (rec.type === 'childList') {
              // 只给“新插入的思考行”播入场；流式文字更新不重播，避免整行每隔 500ms 闪一次。
              for (var j = 0; j < rec.addedNodes.length; j++) {
                var node = rec.addedNodes[j]
                if (!node || node.nodeType !== 1) continue
                var rows2 = []
                if (node.matches && node.matches(AI_STEP_SELECTOR)) rows2 = [node]
                else if (node.querySelectorAll) rows2 = Array.prototype.slice.call(node.querySelectorAll(AI_STEP_SELECTOR))
                // 一次插入可能是一整个容器（多条步骤行）：必须全部排队，否则只有第一条动，
                // 其余行保持静止 —— 正是“一条渐入一条不动”的来源之一。
                for (var k = 0; k < rows2.length; k++) {
                  markThinkingPending(rows2[k])
                  queueThinkingRow(rows2[k])
                }
              }
            }
          }
        } catch (err) {}
      })
      // 启动后的 2 秒视为历史加载窗口：只登记文字，不播动画。
      setTimeout(function () { aiReplayArmed = true }, 2000)
      setTimeout(reportAiRows, 3000)
      // 清理旧版本/异常队列可能留下的 pending（否则条纹会被永久隐藏）
      var pendingOld = document.querySelectorAll('.' + AI_PENDING_CLASS)
      for (var po = 0; po < pendingOld.length; po++) pendingOld[po].classList.remove(AI_PENDING_CLASS)
      // 启动时先记住已存在的思维链：它们是完成态，不能再补播动画。
      if (aiSeenTexts) {
        var existing = document.querySelectorAll(AI_STEP_SELECTOR)
        for (var e = 0; e < existing.length; e++) {
          var t = thinkingRowText(existing[e])
          if (t) aiSeenTexts.add(thinkingRowKey(existing[e]))
        }
      }
      observer.observe(document.body, { childList: true, subtree: true })
      aiReplayObserver = observer
    })
  }

  function stopAiThinkingWatch() {
    safe(function () {
      if (aiReplayObserver && aiReplayObserver.disconnect) aiReplayObserver.disconnect()
    })
    aiReplayObserver = null
    aiReplayQueue = []
    if (aiReplayRaf !== null && typeof cancelAnimationFrame === 'function') {
      try {
        cancelAnimationFrame(aiReplayRaf)
      } catch (err) {}
    }
    aiReplayRaf = null
  }

  // ── 思维链展开 / 收起动效（rc.1，参考 ui-moments · Astryx Lab ChatReasoning）────────
  // 参考组件：内容用 grid-template-rows 0fr↔1fr 展开 / 收起（410ms / cubic-bezier(.24,1,.4,1)），
  // 折叠箭头旋转 180°（175ms 同曲线）。这里用等价的 height 0↔内容高度 WAAPI 实现：不包新 DOM、
  // 不碰布局样式与现有逐行左滑淡入动画（__dshui-ai-fresh / WAAPI）；只在「AI 思考过程视效」开启、
  // 动效总开关允许且非轻量 / 非减弱动态时接管思维链标题点击；中途再点一下取消动画回到原状态。
  function thinkingToggleHit(target) {
    return safe(function () {
      var el = target && target.nodeType === 1 ? target : target && target.parentElement
      if (!el || !el.closest) return null
      var btn = el.closest('button[aria-expanded][aria-controls]')
      if (!btn) return null
      var id = btn.getAttribute('aria-controls')
      var body = id && document.getElementById ? document.getElementById(id) : null
      var root = btn.closest('[data-step-process],[data-turn-process],[data-chat-flow-kind="turn-process"]')
      if (!body && root && root.querySelector) body = root.querySelector('[data-step-process-body]')
      if (!body) return null
      if (!root && body.closest) root = body.closest('[data-step-process],[data-turn-process],[data-chat-flow-kind="turn-process"]')
      if (!root) return null
      // 只接管思维链步骤组（step-process）：其它折叠控件保持 DSH 原生行为
      var isStepBody = !!(body.hasAttribute && (body.hasAttribute('data-step-process-body') || body.getAttribute('data-step-process-body') !== null))
      if (!isStepBody && !(body.closest && body.closest('[data-step-process]'))) return null
      var chevron = btn.querySelector ? btn.querySelector('[data-step-process-chevron]') : null
      return { btn: btn, body: body, root: root, chevron: chevron }
    }, null)
  }

  function thinkingDisclosureAllowed(hit) {
    if (!hit || !hit.body) return false
    if (state.disposed) return false
    if (hit.btn && hit.btn.disabled === true) return false
    if (!document.body || !document.body.classList || !document.body.classList.contains(AI_FX_CLASS)) return false
    if (!motionAllowed()) return false
    if (state.motion && state.motion.lite) return false
    if (typeof hit.body.animate !== 'function') return false
    return true
  }

  function measureThinkingHeight(body) {
    return safe(function () {
      var h = Number(body.offsetHeight) || 0
      if (!(h > 0) && typeof body.getBoundingClientRect === 'function') {
        var rect = body.getBoundingClientRect()
        if (rect && rect.height > 0) h = Number(rect.height)
      }
      if (!(h > 0)) h = Number(body.scrollHeight) || 0
      return h > 0 ? h : 0
    }, 0)
  }

  function saveThinkingInline(body) {
    return {
      height: body.style.getPropertyValue('height'),
      overflow: body.style.getPropertyValue('overflow'),
      overflowY: body.style.getPropertyValue('overflow-y'),
    }
  }

  function restoreThinkingInline(body, prev) {
    safe(function () {
      if (!body || !body.style) return
      if (prev.height) body.style.setProperty('height', prev.height)
      else body.style.removeProperty('height')
      if (prev.overflow) body.style.setProperty('overflow', prev.overflow)
      else body.style.removeProperty('overflow')
      if (prev.overflowY) body.style.setProperty('overflow-y', prev.overflowY)
      else body.style.removeProperty('overflow-y')
    })
  }

  function replayThinkingClick(btn) {
    if (!btn) return
    thinkingBypassClick = true
    try {
      if (typeof btn.click === 'function') btn.click()
      else if (typeof btn.dispatchEvent === 'function' && typeof Event === 'function') {
        btn.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }))
      }
    } catch (err) {
    } finally {
      thinkingBypassClick = false
    }
  }

  function cancelThinkingAnim(rec, restoreHidden) {
    if (!rec || rec.finished) return
    rec.finished = true
    if (rec.timer !== null) {
      safe(function () { clearTimeout(rec.timer) })
      rec.timer = null
    }
    if (thinkingDisclosureMap && thinkingDisclosureMap.get(rec.body) === rec) thinkingDisclosureMap.delete(rec.body)
    safe(function () {
      if (rec.animH) {
        try { rec.animH.onfinish = null; rec.animH.cancel() } catch (err) {}
      }
      if (rec.animC) {
        try { rec.animC.onfinish = null; rec.animC.cancel() } catch (err) {}
      }
    })
    restoreThinkingInline(rec.body, rec.prev)
    // 中途取消（用户又点了一下）：恢复点击前状态
    if (restoreHidden && rec.kind === 'expand') safe(function () { rec.body.setAttribute('hidden', '') })
  }

  function completeThinkingAnim(rec) {
    if (!rec || rec.finished) return
    rec.finished = true
    if (rec.timer !== null) {
      safe(function () { clearTimeout(rec.timer) })
      rec.timer = null
    }
    if (thinkingDisclosureMap && thinkingDisclosureMap.get(rec.body) === rec) thinkingDisclosureMap.delete(rec.body)
    if (rec.kind === 'collapse') {
      // 先钉在 0 高度再让 React 收起，避免取消动画那一帧闪回全高
      safe(function () {
        rec.body.style.setProperty('height', '0px')
        rec.body.style.setProperty('overflow', 'hidden')
      })
    }
    safe(function () {
      if (rec.animH) {
        try { rec.animH.onfinish = null; rec.animH.cancel() } catch (err) {}
      }
      if (rec.animC) {
        try { rec.animC.onfinish = null; rec.animC.cancel() } catch (err) {}
      }
    })
    if (rec.kind === 'expand') {
      // 展开：恢复自然高度，再让 React 翻到 open（去掉 hidden、更新 aria-expanded 与 chevron）
      restoreThinkingInline(rec.body, rec.prev)
      replayThinkingClick(rec.btn)
    } else {
      // 收起：保持 0 高度时让 React 收起（加 hidden），之后再还原内联样式
      replayThinkingClick(rec.btn)
      restoreThinkingInline(rec.body, rec.prev)
    }
  }

  function startThinkingAnim(hit, kind, height) {
    var body = hit.body
    var btn = hit.btn
    var chevron = hit.chevron
    var prev = saveThinkingInline(body)
    var fromH = kind === 'expand' ? 0 : height
    var toH = kind === 'expand' ? height : 0
    if (kind === 'expand') {
      safe(function () {
        body.style.setProperty('height', '0px')
        body.style.setProperty('overflow', 'hidden')
      })
    } else {
      safe(function () { body.style.setProperty('overflow', 'hidden') })
    }
    var rec = {
      kind: kind,
      body: body,
      btn: btn,
      chevron: chevron,
      prev: prev,
      animH: null,
      animC: null,
      timer: null,
      finished: false,
    }
    if (thinkingDisclosureMap) thinkingDisclosureMap.set(body, rec)
    safe(function () {
      rec.animH = body.animate(
        [{ height: fromH + 'px' }, { height: toH + 'px' }],
        { duration: AI_DISCLOSURE_MS, easing: AI_DISCLOSURE_EASE },
      )
      if (rec.animH) rec.animH.onfinish = function () { completeThinkingAnim(rec) }
      if (chevron && typeof chevron.animate === 'function') {
        rec.animC = chevron.animate(
          [{ transform: 'rotate(0deg)' }, { transform: 'rotate(180deg)' }],
          { duration: AI_CHEVRON_MS, easing: AI_DISCLOSURE_EASE },
        )
      }
    })
    if (!rec.animH) {
      // 动画没建起来（旧内核 / 桩环境）：还原并按原生点击处理
      cancelThinkingAnim(rec, true)
      replayThinkingClick(btn)
      return
    }
    // 兜底：onfinish 没来（标签页后台 / 动画被系统取消）也要在合理时间内落定状态
    rec.timer = safe(function () {
      return setTimeout(function () {
        rec.timer = null
        completeThinkingAnim(rec)
      }, AI_DISCLOSURE_MS + 80)
    }, null)
  }

  function onThinkingDisclosureClick(event) {
    if (state.disposed || thinkingBypassClick) return
    // 先处理思维链 ReasoningRow（Think 行）的展开 / 收起
    var rowHit = thinkingRowDisclosureHit(event && event.target)
    if (rowHit) {
      if (handleThinkRowClick(event, rowHit)) return
    }
    var hit = thinkingToggleHit(event && event.target)
    if (!hit) return
    // 动画进行中再点一下 = 取消动画、回到原状态（像参考组件那样可中途反悔）
    var running = hit.body && thinkingDisclosureMap ? thinkingDisclosureMap.get(hit.body) : null
    if (running) {
      safe(function () {
        if (event.preventDefault) event.preventDefault()
        if (event.stopPropagation) event.stopPropagation()
        if (event.stopImmediatePropagation) event.stopImmediatePropagation()
      })
      cancelThinkingAnim(running, true)
      return
    }
    if (!thinkingDisclosureAllowed(hit)) return
    var expanded = hit.btn.getAttribute('aria-expanded') === 'true'
    var body = hit.body
    var height = 0
    if (expanded) {
      if (body.hasAttribute && body.hasAttribute('hidden')) return
      height = measureThinkingHeight(body)
      if (!(height > 0)) return
      safe(function () {
        if (event.preventDefault) event.preventDefault()
        if (event.stopPropagation) event.stopPropagation()
        if (event.stopImmediatePropagation) event.stopImmediatePropagation()
      })
      startThinkingAnim(hit, 'collapse', height)
      return
    }
    if (!body.hasAttribute || !body.hasAttribute('hidden')) return
    // 展开：先短暂去掉 hidden 量出内容高度；量不到就还原并交回原生点击
    safe(function () { body.removeAttribute('hidden') })
    height = measureThinkingHeight(body)
    if (!(height > 0)) {
      safe(function () { body.setAttribute('hidden', '') })
      replayThinkingClick(hit.btn)
      return
    }
    safe(function () {
      if (event.preventDefault) event.preventDefault()
      if (event.stopPropagation) event.stopPropagation()
      if (event.stopImmediatePropagation) event.stopImmediatePropagation()
    })
    startThinkingAnim(hit, 'expand', height)
  }

  // —— 思维链 ReasoningRow（`[data-variant="think"]` 里的 DisclosureRow）展开 / 收起 ——
  // DSH 的 Think 行点击后会挂载 / 卸载 thinkBody（无过渡）；这里在挂载 / 卸载前后补上
  // ChatReasoning 同款的 410ms 高度展开（`cubic-bezier(.24,1,.4,1)`），逐行左滑淡入动画不变。
  function thinkingRowDisclosureHit(target) {
    return safe(function () {
      var el = target && target.nodeType === 1 ? target : target && target.parentElement
      if (!el || !el.closest) return null
      var row = el.closest('[data-disclosure-row][aria-expanded]')
      if (!row) return null
      var root = row.closest('[data-variant="think"]')
      if (!root) return null
      if (!root.contains(row)) return null
      return { row: row, root: root }
    }, null)
  }

  function findThinkBody(root) {
    return safe(function () {
      var stack = [root]
      while (stack.length) {
        var node = stack.pop()
        if (!node) continue
        if (node !== root) {
          var cls = String((node.getAttribute && node.getAttribute('class')) || node.className || '')
          if (cls.indexOf('thinkBody') !== -1) return node
        }
        var kids = node.childNodes || []
        for (var i = kids.length - 1; i >= 0; i--) stack.push(kids[i])
      }
      return null
    }, null)
  }

  function restoreThinkRowInline(content, prev) {
    safe(function () {
      if (!content || !content.style) return
      if (prev.height) content.style.setProperty('height', prev.height)
      else content.style.removeProperty('height')
      if (prev.overflow) content.style.setProperty('overflow', prev.overflow)
      else content.style.removeProperty('overflow')
    })
  }

  function cancelThinkRowAnim(rec) {
    if (!rec || rec.finished) return
    rec.finished = true
    if (rec.timer !== null) {
      safe(function () { clearTimeout(rec.timer) })
      rec.timer = null
    }
    if (thinkRowAnims && thinkRowAnims.get(rec.root) === rec) thinkRowAnims.delete(rec.root)
    safe(function () {
      if (rec.anim) {
        try { rec.anim.onfinish = null; rec.anim.cancel() } catch (err) {}
      }
    })
    restoreThinkRowInline(rec.content, rec.prev)
  }

  function completeThinkRowAnim(rec) {
    if (!rec || rec.finished) return
    rec.finished = true
    if (rec.timer !== null) {
      safe(function () { clearTimeout(rec.timer) })
      rec.timer = null
    }
    if (thinkRowAnims && thinkRowAnims.get(rec.root) === rec) thinkRowAnims.delete(rec.root)
    if (rec.kind === 'collapse') {
      safe(function () {
        rec.content.style.setProperty('height', '0px')
        rec.content.style.setProperty('overflow', 'hidden')
      })
    }
    safe(function () {
      if (rec.anim) {
        try { rec.anim.onfinish = null; rec.anim.cancel() } catch (err) {}
      }
    })
    if (rec.kind === 'collapse') {
      replayThinkingClick(rec.row)
      restoreThinkRowInline(rec.content, rec.prev)
    } else {
      restoreThinkRowInline(rec.content, rec.prev)
    }
  }

  function startThinkRowAnim(kind, root, row, content, height) {
    var prev = {
      height: content.style.getPropertyValue('height'),
      overflow: content.style.getPropertyValue('overflow'),
    }
    var fromH = kind === 'expand' ? 0 : height
    var toH = kind === 'expand' ? height : 0
    if (kind === 'expand') {
      safe(function () {
        content.style.setProperty('height', '0px')
        content.style.setProperty('overflow', 'hidden')
      })
    } else {
      safe(function () { content.style.setProperty('overflow', 'hidden') })
    }
    var rec = {
      kind: kind,
      root: root,
      row: row,
      content: content,
      prev: prev,
      anim: null,
      timer: null,
      finished: false,
    }
    if (thinkRowAnims) thinkRowAnims.set(root, rec)
    safe(function () {
      rec.anim = content.animate(
        [{ height: fromH + 'px' }, { height: toH + 'px' }],
        { duration: AI_DISCLOSURE_MS, easing: AI_DISCLOSURE_EASE },
      )
      if (rec.anim) rec.anim.onfinish = function () { completeThinkRowAnim(rec) }
    })
    if (!rec.anim) {
      cancelThinkRowAnim(rec)
      if (kind === 'collapse') replayThinkingClick(row)
      return
    }
    rec.timer = safe(function () {
      return setTimeout(function () {
        rec.timer = null
        completeThinkRowAnim(rec)
      }, AI_DISCLOSURE_MS + 80)
    }, null)
  }

  function scheduleThinkRowExpand(hit) {
    if (!thinkRowPending) return
    if (thinkRowPending.has(hit.root)) return
    thinkRowPending.set(hit.root, true)
    var run = function () {
      if (!thinkRowPending || !thinkRowPending.has(hit.root)) return
      thinkRowPending.delete(hit.root)
      if (state.disposed) return
      if (!document.body || !document.body.classList || !document.body.classList.contains(AI_FX_CLASS)) return
      if (!motionAllowed() || (state.motion && state.motion.lite)) return
      if (!hit.root.isConnected) return
      var expandedNow = hit.root.getAttribute('data-expanded') !== null || hit.row.getAttribute('aria-expanded') === 'true'
      if (!expandedNow) return
      var content = findThinkBody(hit.root)
      if (!content || typeof content.animate !== 'function') return
      var height = measureThinkingHeight(content)
      if (!(height > 0)) return
      startThinkRowAnim('expand', hit.root, hit.row, content, height)
    }
    if (typeof requestAnimationFrame === 'function') {
      safe(function () { requestAnimationFrame(run) })
    } else {
      safe(function () { setTimeout(run, 16) })
    }
  }

  /** 返回 true 表示这次点击已由思维链 ReasoningRow 动效处理（或已安排展开动画）。 */
  function handleThinkRowClick(event, hit) {
    if (!document.body || !document.body.classList || !document.body.classList.contains(AI_FX_CLASS)) return false
    if (!motionAllowed() || (state.motion && state.motion.lite)) return false
    var root = hit.root
    var row = hit.row
    var paused = function () {
      safe(function () {
        if (event.preventDefault) event.preventDefault()
        if (event.stopPropagation) event.stopPropagation()
        if (event.stopImmediatePropagation) event.stopImmediatePropagation()
      })
    }
    var running = thinkRowAnims ? thinkRowAnims.get(root) : null
    if (running) {
      if (running.kind === 'collapse') {
        // 收起动画进行中再点一下：取消动画，保持展开（回到原状态）
        paused()
        cancelThinkRowAnim(running)
        return true
      }
      // 展开动画进行中再点一下：先瞬间完成展开，再按本次点击走收起
      cancelThinkRowAnim(running)
    }
    if (thinkRowPending && thinkRowPending.has(root)) {
      thinkRowPending.delete(root)
      // 展开 rAF 还没跑就再点：撤掉待展开，按“已展开→收起”处理
    }
    var expanded = row.getAttribute('aria-expanded') === 'true' || root.getAttribute('data-expanded') !== null
    if (expanded) {
      var content = findThinkBody(root)
      if (!content || typeof content.animate !== 'function') return false
      var height = measureThinkingHeight(content)
      if (!(height > 0)) return false
      paused()
      startThinkRowAnim('collapse', root, row, content, height)
      return true
    }
    // 展开：放行 React 挂载 thinkBody，在下一帧绘制前从 0 高度撑开
    scheduleThinkRowExpand(hit)
    return true
  }

  function bindThinkingDisclosureMotion() {
    if (thinkingDisclosureBound) return
    thinkingDisclosureBound = true
    safe(function () {
      document.addEventListener('click', onThinkingDisclosureClick, true)
      thinkingDisclosureCleanup = function () {
        try { document.removeEventListener('click', onThinkingDisclosureClick, true) } catch (err) {}
      }
    })
  }

  function stopThinkingDisclosureMotion() {
    if (thinkingDisclosureCleanup) {
      safe(thinkingDisclosureCleanup)
      thinkingDisclosureCleanup = null
    }
    if (thinkingDisclosureMap) {
      var recs = []
      thinkingDisclosureMap.forEach(function (rec) { recs.push(rec) })
      for (var i = 0; i < recs.length; i++) cancelThinkingAnim(recs[i], true)
    }
    if (thinkRowAnims) {
      var rrecs = []
      thinkRowAnims.forEach(function (rec) { rrecs.push(rec) })
      for (var j = 0; j < rrecs.length; j++) cancelThinkRowAnim(rrecs[j])
    }
    if (thinkRowPending) thinkRowPending.clear()
    thinkingDisclosureBound = false
  }

  function applyMode(mode) {
    if (MODES.indexOf(mode) === -1) mode = 'overlay'
    if (mode === 'off') {
      state.mode = 'off'
      updatePill()
      if (!state.installed) {
        state.status = 'off'
        return
      }
      fadeOutThenUninstall()
      return
    }
    state.mode = mode
    state.lastActiveMode = mode
    if (mode === 'multiply' || mode === 'backdrop') state.lastStaticMode = mode
    state.installed = true
    state.disposed = false
    cancelModeFadeOut()
    // 「背景」模式的 body 开关类 + 整页底色：只在这个模式生效；淡出（off）期间先留着，卸载时统一摘/还原
    safe(function () {
      if (mode === 'backdrop') document.body.classList.add(BACKDROP_CLASS)
      else if (mode !== 'off') {
        document.body.classList.remove(BACKDROP_CLASS)
        revertBackdropScrim()
      }
    })
    syncBubbleFxClass()
    syncAiReplyFxClass()
    syncFocusRingClass()
    syncCascadeMenu()
    safe(function () {
      if (mode === 'multiply') document.body.classList.add(TEXTURE_CLASS)
      else document.body.classList.remove(TEXTURE_CLASS)
    })
    var freshLayer = !state.layer
    installStyle()
    safe(applyCaretVars)
    safe(bindCaretOverlay)
    safe(watchAiThinking)
    ensureLayer()
    applyModeToLayer()
    safe(installSendCapsules)
    safe(watchMotionPrefs)
    safe(bindHoverProbe)
    safe(watchFrostViewport)
    setFrost(mode === 'multiply' || mode === 'backdrop')
    if (mode === 'backdrop') {
      // 「背景」模式也要清掉座位那 36px 渐变擦除带（否则输入区有一段图被盖住），
      // 与毛玻璃共用同一套备份/还原机制（frostBackup 两本账）；观察器兜底 React 换节点。
      watchFrostTargets()
      watchFrostViewport()
      applyFrostBackdrop()
      // 整页不透明底色（frame/centerCol 等）全清：壁纸才真的露得出来（0.3.2）
      applyBackdropScrim()
      // 链外盖子（0.6.4）：进模式时立刻扫一遍（不等 250ms 去抖），"切进背景模式就有图"
      state.coverScanAt = Date.now()
      healWallpaperCovers(scanWallpaperCovers())
    } else {
      // 离开背景模式：链外盖子必须逐字还回去（那是我们为了看壁纸临时清掉的）
      revertWallpaperCovers()
    }
    if (freshLayer) fadeInLayer()
    state.status = 'active'
    updatePill()
    safe(function () {
      setTimeout(function () {
        // 层已经挂上，再强制按当前主题同步一次：首装深色时初始 status 可能还是浅色，
        // 这里必须能把 layer 的 background-image 真正换成暗夜图。
        safe(function () { syncThemeImage(true) })
      }, 0)
    })
    refreshDiag()
  }

  // ── 切换模式的淡入淡出 ────────────────────────────────────────────────────
  /**
   * 「关闭」：先整体淡出（背景层走 CSS 过渡、毛玻璃参数补间到 0），
   * 动画结束后再真正卸载。淡出期间又切回纹理 → cancelModeFadeOut() 取消。
   */
  function fadeOutThenUninstall() {
    state.fadingOut = true
    // 先把交叉淡化原子收尾；否则顶层新图没拿到 is-faded，会延迟一帧突变。
    settleCrossFadeBeforeFade()
    cancelAllLayerTweens()
    safe(function () {
      if (state.layer) state.layer.classList.add('is-faded')
    })
    var finish = function () {
      state.modeFadeTimer = null
      state.fadingOut = false
      uninstall({ keepStatus: true, keepPill: true })
      state.status = 'off'
      updatePill()
    }
    var frostVisible =
      state.frost.enabled === true &&
      safe(function () {
        return document.body.classList.contains(FROST_CLASS)
      }, false)
    if (frostVisible) {
      // 毛玻璃错峰补间自带 onDone：三组元素淡回原生底色后 finish 才卸载（摘类时白底无缝归还）
      var nativeAlpha = state.frostNativeAlpha !== null ? state.frostNativeAlpha : 0.85
      tweenFrostToggle(frostOffVisual(nativeAlpha), finish)
    } else {
      state.modeFadeTimer = setTimeout(finish, FADE_MS + 20)
    }
  }

  /** 取消尚未完成的淡出卸载（用户又切回了纹理等有效模式）。 */
  function cancelModeFadeOut() {
    state.fadingOut = false
    if (state.modeFadeTimer !== null) {
      safe(function () {
        clearTimeout(state.modeFadeTimer)
      })
      state.modeFadeTimer = null
    }
    safe(function () {
      if (state.layer) state.layer.classList.remove('is-faded')
    })
  }

  // ── 图层透明度的逐帧补间（淡入 / 交叉淡化，不依赖 CSS transition）────────
  /**
   * 为什么不直接用 CSS transition 淡入：Chromium 对**刚挂上、还没渲染过的元素**
   * 会抑制过渡（初始渲染不产生 transition），强制回流也绕不开 —— 这就是之前
   * "关闭→纹理没有渐变"的根因。改成 JS 逐帧写内联 opacity：先钉 0，再 16ms 一步
   * 补间到目标，跟浏览器渲染机制完全无关，必然平滑。
   * 补间期间把内联 transition 置 none，避免 CSS 过渡再"平滑"每一步造成拖尾。
   */
  function cancelLayerTween(layer) {
    for (var i = state.layerAnims.length - 1; i >= 0; i--) {
      var anim = state.layerAnims[i]
      if (anim.layer !== layer) continue
      state.layerAnims.splice(i, 1)
      if (anim.clock) anim.clock.cancel()
      if (anim.motionTracked) motionEnd()
      safe(function () {
        // 浓度现在只存在于内联样式里（样式表是静态的），取消时必须钉回当前目标值，
        // 不能直接删内联 —— 删掉会回落成 opacity:1（整层实心乘法，画面会突然变暗）。
        layer.style.setProperty('opacity', String(layerOpacityTarget()))
        layer.style.removeProperty('transition')
      })
      return
    }
  }

  function cancelAllLayerTweens() {
    while (state.layerAnims.length > 0) cancelLayerTween(state.layerAnims[0].layer)
  }

  /** 关闭/restore 前把进行中的交叉淡化原子收尾，确保被淡出的是当前可见的新层。 */
  function settleCrossFadeBeforeFade() {
    var layer2 = safe(function () { return document.getElementById(LAYER2_ID) }, null)
    if (!layer2) return
    cancelAllLayerTweens()
    safe(function () {
      var old = state.layer
      layer2.id = LAYER_ID
      layer2.style.setProperty('opacity', String(layerOpacityTarget()))
      layer2.style.removeProperty('mix-blend-mode')
      state.layer = layer2
      if (old && old !== layer2 && old.parentNode) old.parentNode.removeChild(old)
    })
  }

  /**
   * @param {boolean} [pinEnd] 补间结束后把内联 opacity 钉在终点值。
   *   浓度是内联的（样式表静态），所以**所有**图层补间都要钉终点；pinEnd=false
   *   仅用于明确不再需要的临时层。
   */
  function tweenLayerOpacity(layer, from, to, durationMs, onDone, pinEnd) {
    if (!layer) {
      if (onDone) safe(onDone)
      return
    }
    cancelLayerTween(layer)
    if (!(durationMs > 0)) {
      safe(function () {
        layer.style.removeProperty('transition')
        layer.style.setProperty('opacity', String(to))
      })
      if (onDone) safe(onDone)
      return
    }
    var anim = {
      layer: layer,
      clock: null,
      from: from,
      // `to` 保持在动画对象上：交叉淡化途中拖浓度滑块时，applyLayerOpacity() 会就地改它
      to: to,
      onDone: onDone || null,
      pinEnd: pinEnd !== false,
      motionTracked: true,
    }
    state.layerAnims.push(anim)
    motionBegin()
    safe(function () {
      layer.style.setProperty('transition', 'none')
    })
    anim.clock = startMotionTween(durationMs, function (ease) {
      if (state.layerAnims.indexOf(anim) === -1) return
      safe(function () {
        anim.layer.style.setProperty('opacity', String(anim.from + (anim.to - anim.from) * ease))
      })
    }, function () {
      finishLayerTween(anim)
    })
  }

  /** 图层补间收尾：摘账、停探针、钉终点（或清内联）、跑 onDone。 */
  function finishLayerTween(anim) {
    var index = state.layerAnims.indexOf(anim)
    if (index === -1) return
    state.layerAnims.splice(index, 1)
    if (anim.motionTracked) motionEnd()
    if (anim.pinEnd) {
      // 钉在终点浓度，并**重新武装** CSS 过渡（点背景淡出/关闭淡出仍靠它）
      safe(function () {
        anim.layer.style.setProperty('opacity', String(anim.to))
        anim.layer.style.removeProperty('transition')
      })
    } else {
      safe(function () {
        anim.layer.style.removeProperty('transition')
        anim.layer.style.removeProperty('opacity')
      })
    }
    var done = anim.onDone
    if (done) safe(done)
  }

  /**
   * 层刚挂上时用 JS 补间淡入：先钉 0（首帧同步执行，第一屏就是透明），
   * 再逐帧补间到目标浓度；结束后浓度钉在内联样式上（样式表里没有浓度）。
   */
  function fadeInLayer() {
    var layer = state.layer
    if (!layer) return
    tweenLayerOpacity(layer, 0, layerOpacityTarget(), FADE_MS)
  }

  /** 卸下自己的一切痕迹（层、样式、毛玻璃；默认连左上角入口一起移除），但不改用户选的模式。 */
  function uninstall(options) {
    if (state.restoreTimer !== null) {
      clearTimeout(state.restoreTimer)
      state.restoreTimer = null
    }
    if (state.modeFadeTimer !== null) {
      clearTimeout(state.modeFadeTimer)
      state.modeFadeTimer = null
    }
    if (frostScanTimer !== null) {
      clearTimeout(frostScanTimer)
      frostScanTimer = null
    }
    if (frostSurfaceTimer !== null) {
      clearTimeout(frostSurfaceTimer)
      frostSurfaceTimer = null
    }
    if (aiProbeTimer !== null) {
      clearTimeout(aiProbeTimer)
      aiProbeTimer = null
    }
    if (frostObserver) {
      safe(function () {
        frostObserver.disconnect()
      })
      frostObserver = null
    }
    if (hostInkObserver) {
      safe(function () {
        hostInkObserver.disconnect()
      })
      hostInkObserver = null
    }
    if (state.sendSlotObserver) {
      safe(function () {
        state.sendSlotObserver.disconnect()
      })
      state.sendSlotObserver = null
    }
    if (state.sendSlotResizeObserver) {
      safe(function () {
        state.sendSlotResizeObserver.disconnect()
      })
      state.sendSlotResizeObserver = null
    }
    state.observedWidthBody = null
    state.widthHydrated = false
    state.lastWidthTarget = null
    state.lastWidthCol = 0
    state.sendSlotTimer = null
    state.fadingOut = false
    closeSwitcher()
    closeDiag()
    removeSplashNode()
    removeSplashWelcome()
    unbindCaretOverlay()
    unbindFocusRing()
    unbindCascadeMenu()
    stopAiThinkingWatch()
    stopThinkingDisclosureMotion()
    stopLocalFx()
    safe(revertComposerHint)
    if (!(options && options.keepPill)) {
      removePill()
      if (themeObserver) {
        safe(function () {
          themeObserver.disconnect()
        })
        themeObserver = null
      }
      if (state.globalEventsBound) {
        safe(function () {
          document.removeEventListener('click', onClick, true)
          document.removeEventListener('keydown', onKeyDown, true)
        })
        state.globalEventsBound = false
      }
      safe(function () {
        delete window.__DSHUI_FLICKER__
      })
    }
    teardownFrostInstant()
    revertBackdropScrim()
    revertWallpaperCovers()
    clearLowMemoryState()
    safe(function () {
      document.body.classList.remove(BACKDROP_CLASS)
      document.body.classList.remove(TEXTURE_CLASS)
      document.body.classList.remove(BUBBLE_FX_CLASS)
      document.body.classList.remove(AI_FX_CLASS)
      document.body.classList.remove(FOCUS_RING_CLASS)
    })
    if (frostViewportCleanup) frostViewportCleanup()
    if (motionPrefsCleanup) motionPrefsCleanup()
    if (hoverProbeCleanup) hoverProbeCleanup()
    cancelAllLayerTweens()
    if (bubbleReleaseLive) {
      bubbleReleaseLive.forEach(function (t) { clearTimeout(t) })
      bubbleReleaseLive.clear()
    }
    if (bubbleKeepSet) bubbleKeepSet.clear()
    var layer2 = safe(function () {
      return document.getElementById(LAYER2_ID)
    }, null)
    if (layer2 && layer2.parentNode) safe(function () {
      layer2.parentNode.removeChild(layer2)
    })
    var layer = safe(function () {
      return document.getElementById(LAYER_ID)
    }, null)
    if (layer && layer.parentNode) safe(function () {
      layer.parentNode.removeChild(layer)
    })
    state.layer = null
    removeStyle()
    state.installed = false
    state.disposed = true
    state.override = false
    if (!(options && options.keepStatus)) state.status = 'off'
    refreshDiag()
  }

  // ── 互动：点背景 → 恢复默认 → 2 秒后淡回 ─────────────────────────────────
  function triggerRestore() {
    if (!state.installed || !state.layer) return
    state.override = true
    // 淡入补间进行中时点背景：先停掉补间，让"淡出/淡回"走标准的 CSS 过渡
    settleCrossFadeBeforeFade()
    cancelAllLayerTweens()
    safe(function () {
      state.layer.classList.add('is-faded')
    })
    if (state.restoreTimer !== null) clearTimeout(state.restoreTimer)
    state.restoreTimer = setTimeout(function () {
      state.restoreTimer = null
      state.override = false
      safe(function () {
        if (state.layer) state.layer.classList.remove('is-faded')
      })
      refreshDiag()
    }, RESTORE_MS)
    refreshDiag()
  }

  /**
   * 点击判定：只有「点在页面的大块空白处」才触发。
   * 层是 `pointer-events:none`，所以点击目标永远是页面自己的元素 ——
   * 插件不拦任何事件、不 stopPropagation、不 preventDefault。
   */
  function onClick(event) {
    if (!state.installed || state.override || state.mode === 'off') return
    if (state.splashNode) return // 开屏播放中：不响应背景点击（避免和揭幕/淡出打架）
    if (event.defaultPrevented) return
    if (typeof event.button === 'number' && event.button > 0) return
    var node = event.target
    if (node && node.nodeType === 3) node = node.parentNode
    if (!node || node.nodeType !== 1) return
    if (isOurNode(node)) return
    // 可交互元素 / 文本内容一律放行
    var blocked = safe(function () {
      return node.closest(
        'a,button,input,textarea,select,svg,img,video,audio,canvas,' +
          '[role="button"],[role="link"],[role="textbox"],[role="menuitem"],[role="tab"],' +
          '[contenteditable="true"],[contenteditable=""],[data-dshui-ignore]',
      )
    }, null)
    if (blocked) return
    // 只有「命中元素本身就是一大块空白」才算点背景
    var rect = rectOf(node)
    var view = { w: window.innerWidth || 1, h: window.innerHeight || 1 }
    if (!rect || rect.width < view.w * 0.5 || rect.height < view.h * 0.5) return
    triggerRestore()
  }

  // ── 诊断面板（不依赖控制台） ──────────────────────────────────────────────
  function testDiagLines() {
    if (!window.__DSHUI_TEST__) return []
    var nodes = safe(function () {
      return document.getElementsByTagName ? document.getElementsByTagName('*').length : document.querySelectorAll('*').length
    }, 0)
    var bubbles = safe(function () { return document.querySelectorAll('[class*="bubble"],[class*="Bubble"]').length }, 0)
    var rows = safe(function () { return document.querySelectorAll(AI_STEP_SELECTOR).length }, 0)
    var frost = safe(function () { return document.querySelectorAll('.' + FROST_SURFACE_CLASS).length }, 0)
    var hint = safe(function () {
      var el = document.getElementById('__dshui-composer-hint')
      return !!(el && el.textContent)
    }, false)
    var heap = safe(function () { return performance && performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : -1 }, -1)
    return ['TEST nodes=' + nodes + ' bubbles=' + bubbles + ' rows=' + rows + ' frost=' + frost + ' lowmem=' + state.lowMemory + ' hint=' + hint + ' heapMB=' + heap]
  }

  function diagLines() {
    return [
      'DSH UI Beautify v' + VERSION,
      '模式: ' +
        (state.modeGroup === 'static' ? '静态 · ' : '') +
        (state.mode === 'multiply'
          ? '纹理'
          : state.mode === 'backdrop'
            ? '背景'
            : state.mode === 'off'
              ? '关闭'
              : state.mode) +
        '（' + state.mode + '）',
      '主题: ' + (isDarkTheme() ? '深色' : '浅色') + ' · 壁纸: ' + (state.imageName || '默认'),
      '状态: ' + state.status,
      '背景源: ' + String(state.source) + '  (' + state.bgUrl + ')',
      '图片层: ' + (state.layer ? '已挂载' : '未挂载'),
      '当前浓度: ' + opacityFor(state.mode) + '（' + (isDarkTheme() ? '深色参数' : '浅色参数') + '）',
      '动效: ' + motionDiagText(),
      // 0.7.1：变更风暴熔断 —— 界面"卡住"时先看这一行（每秒批次数 / 是否已进低功耗）
      '性能: ' + perfDiagText(),
      '防闪: 抢修 ' +
        state.flicker.instantRepairs +
        ' · 补扫 ' +
        state.flicker.passRepairs +
        ' · 切链 ' +
        state.flicker.chainChanges +
        ' · 盖子扫描 ' +
        state.flicker.coverScans,
      '存储: ' + storageDiagText(),
      // 0.8.0：开屏动画状态（播放中/已完/已跳过/已关闭 + 耗时）
      '开屏: ' + splashDiagText(),
      // 0.8.5：纹理模式气泡视觉 —— 开关 / 是否真的生效
      '气泡视觉: ' +
        (state.frost.bubbleFx ? '开' : '关') +
        (safe(function () {
          return document.body && document.body.classList.contains(BUBBLE_FX_CLASS)
        }, false)
          ? ' · 已生效'
          : ' · 未生效（需纹理/背景模式）'),
      'AI 思考过程视效: ' +
        (state.frost.aiReplyFx ? '开' : '关') +
        (safe(function () {
          return document.body && document.body.classList.contains(AI_FX_CLASS)
        }, false)
          ? ' · 已生效'
          : ' · 未生效（需纹理/背景模式）') +
        '（回复 ' + safe(function () {
          return document.querySelectorAll(AI_REPLY_SELECTOR).length
        }, 0) + ' 处 / 思考行 ' + safe(function () {
          return document.querySelectorAll(AI_STEP_SELECTOR).length
        }, 0) + ' 处）',
      // 0.6.4：壁纸体检 —— 报"背景没了"时，这一行直接说清是图层问题还是被谁盖住了
      '壁纸: ' + wallpaperDiagText(),
      '毛玻璃: ' +
        (frostActive()
          ? '开（' +
            (state.frostTargetCount || 0) +
            ' 个表面' +
            (state.frostExtraCount ? ' + ' + state.frostExtraCount + ' 个面板' : '') +
            ' · 模糊 ' +
            state.frost.blur +
            'px · 白层 ' +
            Math.round(state.frost.alpha * 100) +
            '%（气泡 ' +
            state.frost.bubbleTransparency +
            '%透·' +
            state.frost.bubbleBlur +
            'px' +
            (state.frost.bubbleColor ? '·色' + state.frost.bubbleColor : '') +
            '）' +
            (state.frostPanelCount
              ? ' · 二级面板 ' +
                state.frostPanelCount +
                ' 个（' +
                FROST_PANEL_BLUR +
                'px · 白层 边' +
                Math.round(state.frost.panelTop * 100) +
                '→' +
                Math.round(state.frost.panelBottom * 100) +
                '% 径向渐变 · 遮罩 ' +
                Math.round(PANEL_MASK_CENTER * 100) +
                '→' +
                Math.round(PANEL_MASK_EDGE * 100) +
                '% 渐变）'
              : '') +
            (state.frostDshCount
              ? ' · DSH 面板 ' + state.frostDshCount + ' 个（模糊 ' + state.frost.dshBlur + 'px）'
              : '') +
            (state.frostChatCount
              ? ' · 代码块 ' +
                state.frostChatBlocks +
                ' 个 · 文件 ' +
                state.frostChatFiles +
                ' 个（玻璃已贴内层）'
              : '') +
            ' · 分层 ' +
            (state.layerBackup
              ? '已生效（补了 ' + String(state.layeringInfo && state.layeringInfo.addPad) + 'px 留白）'
              : state.layeringApplied
                ? state.layeringInfo && state.layeringInfo.native
                  ? '应用自带（输入区就在滚动区内，我们没动布局）'
                  : '应用自带（我们没动布局）'
                : '未认出消息区') +
            ' · 通透 ' +
            (state.frostClearedReady ? '已开（清了 ' + state.frostCleared.length + ' 层遮挡）' : '关') +
            (state.frostRepairs ? ' · 自愈 ' + state.frostRepairs + ' 次' : '') +
            '）'
          : '关'),
      (state.mode === 'backdrop'
        ? '背景透明: 已清 ' +
          state.backdropCleared.length +
          ' 层' +
          (state.backdropChainDesc.length ? '（页链 ' + state.backdropChainDesc.length + ' 层）' : '') +
          (state.backdropRepairs ? ' · 自愈 ' + state.backdropRepairs + ' 次' : '')
        : ''),
      '气泡识别: ' +
        (state.bubbleScan
          ? '候选 ' +
            state.bubbleScan.candidates +
            ' · 收 ' +
            state.bubbleScan.accepted +
            '（宽 ' +
            state.bubbleScan.wide +
            ' · 高 ' +
            state.bubbleScan.tall +
            ' · 容器 ' +
            state.bubbleScan.container +
            ' · 非我 ' +
            state.bubbleScan.notUser +
            '）'
          : '未扫描'),
      '最近错误: ' + (state.lastError || '无'),
      '',
      '模式: __DSHUI__.setMode("off" | "multiply" | "backdrop")',
      '视觉: __DSHUI__.setBubbleFx(true|false) · setAiReplyFx(true|false) · setFocusRing(true|false) · thinkingRows()',
      '其它: setMotion(true|false) · setSplash(true|false) · setScrim(0~0.9) · replaySplash()',
    ].concat(testDiagLines()).join('\n')
  }

  function toggleDiag() {
    if (state.diagEl) {
      closeDiag()
      return null
    }
    var box = document.createElement('div')
    box.id = DIAG_ID
    box.setAttribute('data-dshui-ignore', '')
    box.style.cssText = [
      'position:fixed', 'right:12px', 'bottom:12px', 'z-index:' + LAYER_Z.ownGui,
      'width:min(560px,calc(100vw - 24px))', 'max-height:60vh', 'overflow:auto',
      'padding:10px 12px', 'border-radius:10px',
      'border:1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.18))',
      'background:var(--dsw-alias-bg-overlay, #fff)',
      'color:var(--dsw-alias-label-primary, #111)',
      'font:12px/1.5 Consolas,Menlo,monospace',
      'box-shadow:0 8px 28px rgba(0,0,0,.28)',
      'transition:background-color 320ms var(--dshui-ease,ease),color 320ms var(--dshui-ease,ease),border-color 320ms var(--dshui-ease,ease),box-shadow 320ms var(--dshui-ease,ease)',
    ].join(';')
    var head = document.createElement('div')
    head.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:6px'
    var title = document.createElement('strong')
    title.textContent = 'DSH UI Beautify · 诊断'
    title.style.cssText = 'flex:1;font-size:13px'
    head.appendChild(title)
    var close = document.createElement('button')
    close.type = 'button'
    close.textContent = '关闭'
    close.style.cssText = 'cursor:pointer;padding:2px 10px;border-radius:6px;border:1px solid currentColor;background:transparent;color:inherit;font:inherit'
    close.addEventListener('click', function (event) {
      event.stopPropagation()
      closeDiag()
    })
    head.appendChild(close)
    box.appendChild(head)
    var pre = document.createElement('pre')
    pre.style.cssText = 'margin:0;white-space:pre-wrap;word-break:break-all;-webkit-user-select:text;user-select:text'
    pre.textContent = diagLines()
    box.appendChild(pre)
    ;['click', 'mousedown', 'pointerdown', 'keydown'].forEach(function (type) {
      box.addEventListener(type, function (event) {
        event.stopPropagation()
      })
    })
    ;(document.body || document.documentElement).appendChild(box)
    state.diagEl = box
    return box
  }

  function closeDiag() {
    var box = state.diagEl
    state.diagEl = null
    if (box && box.parentNode) safe(function () {
      box.parentNode.removeChild(box)
    })
  }

  function refreshDiag() {
    if (!state.diagEl) return
    safe(function () {
      var pre = state.diagEl.querySelector('pre')
      if (pre) pre.textContent = diagLines()
    })
  }

  // ── 切换器面板（纯鼠标操作，不需要地址栏、不需要控制台） ──────────────────

  /** 滑块当前值对应的填充百分比（0~100）。 */
  function sliderPercentOf(input) {
    return safe(function () {
      var min = Number(input.min) || 0
      var max = Number(input.max) || 0
      var value = Number(input.value) || 0
      if (!(max > min)) return 0
      return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100))
    }, 0)
  }

  /** 把填充进度写到 --dshui-slider-fill（样式表静态，变量驱动）。 */
  function syncSliderFill(input) {
    safe(function () {
      if (!input || !input.style) return
      input.style.setProperty('--dshui-slider-fill', sliderPercentOf(input).toFixed(2) + '%')
    })
  }

  /** 拖动时数值标签轻轻上弹一下（节流 90ms；轻量 / 减弱动态 / 无 WAAPI 时跳过）。 */
  function bumpSliderOut(out) {
    if (!out || typeof out.animate !== 'function') return
    if (!motionDecorAllowed()) return
    var now = Date.now ? Date.now() : 0
    if (out.__dshuiBumpAt && now - out.__dshuiBumpAt < 90) return
    out.__dshuiBumpAt = now
    safe(function () {
      out.animate(
        [
          { transform: 'translateY(0) scale(1)' },
          { transform: 'translateY(-2px) scale(1.08)' },
          { transform: 'translateY(0) scale(1)' },
        ],
        { duration: 200, easing: 'cubic-bezier(.24,1,.4,1)' },
      )
    })
  }

  /** 分段按钮样式：透明底 / 透明边，高亮由背后滑动的「透镜」负责（参考 Astryx SegmentedControl）。 */
  function segButtonStyle(active) {
    var dark = isDarkTheme()
    var color = active ? (dark ? '#111111' : '#fff') : (dark ? '#e8eaed' : 'inherit')
    return [
      'position:relative',
      'z-index:1',
      'cursor:pointer',
      'flex:1 1 0',
      'min-width:0',
      'padding:3px 10px',
      'text-align:center',
      'border-radius:6px',
      'border:1px solid transparent',
      'background:transparent',
      'color:' + color,
      'transition:background-color 240ms var(--dshui-ease,ease),color 240ms var(--dshui-ease,ease),border-color 240ms var(--dshui-ease,ease),opacity var(--dshui-press-ms,45ms) var(--dshui-press-ease,ease)',
      'font:inherit',
      'line-height:1.4',
      'white-space:nowrap',
    ].join(';')
  }

  function setSegButton(button, active) {
    button.style.cssText = segButtonStyle(active)
    if (active) {
      button.setAttribute('data-dshui-active', '1')
      button.setAttribute('data-dshui-seg-active', '1')
    } else {
      button.removeAttribute('data-dshui-active')
      button.removeAttribute('data-dshui-seg-active')
    }
  }

  /** 创建分段容器（自带透镜）。groupKey 用于跨重建记录旧位置。
   *  注意：关闭模式下整张 #__dshui-style 会被摘掉（零残留），所以轨道底色与透镜的地基样式
   *  必须内联自带 —— 否则「关闭」态面板里只剩无底白字、透镜消失。颜色按当前主题在这里定死，
   *  保证与激活文字（浅色白字 / 深色黑字）有足够对比。 */
  function makeSegRow(groupKey) {
    var dark = isDarkTheme()
    var row = document.createElement('div')
    row.className = '__dshui-seg'
    row.setAttribute('data-seg-group', groupKey)
    row.style.cssText = [
      'position:relative',
      'display:inline-flex',
      'align-items:center',
      'gap:2px',
      'min-width:124px',
      'padding:2px',
      'border-radius:8px',
      'background:' + (dark ? 'rgba(255,255,255,.07)' : 'rgba(128,128,128,.10)'),
      'box-sizing:border-box',
    ].join(';')
    var lens = document.createElement('span')
    lens.className = '__dshui-seg-lens'
    lens.setAttribute('aria-hidden', 'true')
    lens.style.cssText = [
      'position:absolute',
      'left:2px',
      'top:2px',
      'z-index:0',
      'display:block',
      'width:calc(50% - 3px)',
      'height:calc(100% - 4px)',
      'box-sizing:border-box',
      'border-radius:6px',
      'background:' + (dark ? '#f5f7fa' : '#0f1115'),
      'box-shadow:0 1px 4px rgba(0,0,0,.18)',
      'pointer-events:none',
      'transform:translateX(0px)',
    ].join(';')
    row.appendChild(lens)
    return row
  }

  /** 分段控件里第 idx 个槽位的透镜位移（两等分：0 → 0px，1 → 100% + 2px 间隙）。 */
  function segLensTransform(idx) {
    return idx ? 'translateX(calc(100% + 2px))' : 'translateX(0px)'
  }

  /** 点击前记下当前选中项的位置（键 + 槽位序号）；面板重建后旧节点消失，必须先抓。 */
  function captureSegLens(groupKey) {
    safe(function () {
      if (!state.segLensPrev) state.segLensPrev = {}
      var box = document.getElementById ? document.getElementById(SWITCHER_ID) : null
      var row = box && box.querySelector ? box.querySelector('[data-seg-group="' + groupKey + '"]') : null
      if (!row || !row.querySelectorAll) return
      var active = row.querySelector('[data-dshui-seg-active="1"]')
      if (!active) return
      var btns = row.querySelectorAll('.__dshui-seg-btn')
      var idx = 0
      for (var i = 0; i < btns.length; i++) {
        if (btns[i] === active) idx = i
      }
      state.segLensPrev[groupKey] = { key: active.getAttribute('data-dshui-seg-key'), index: idx }
    })
  }

  /**
   * 面板挂载 / 重建后摆放透镜：按当前选中项的槽位直接落位（百分比宽度 + translateX，不量像素）；
   * 刚切换过时用 WAAPI 从旧槽位滑到新槽位（233ms / ease-standard）。
   * 轻量模式 / 减弱动态不播滑动，直接落位。
   */
  function placeSegLenses(root) {
    safe(function () {
      if (!root || !root.querySelectorAll) return
      var rows = root.querySelectorAll('[data-seg-group]')
      var prevMap = state.segLensPrev
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i]
        var groupKey = row.getAttribute('data-seg-group')
        var active = row.querySelector ? row.querySelector('[data-dshui-seg-active="1"]') : null
        var lens = row.querySelector ? row.querySelector('.__dshui-seg-lens') : null
        if (!active || !lens || !lens.style) continue
        var btns = row.querySelectorAll('.__dshui-seg-btn')
        var idx = 0
        for (var j = 0; j < btns.length; j++) {
          if (btns[j] === active) idx = j
        }
        var toT = segLensTransform(idx)
        lens.style.transform = toT
        lens.classList.add('__dshui-seg-lens-ready')
        var prev = prevMap ? prevMap[groupKey] : null
        if (prevMap && prev) delete prevMap[groupKey]
        if (!prev || prev.key === active.getAttribute('data-dshui-seg-key')) continue
        if (!motionAllowed() || (state.motion && state.motion.lite) || typeof lens.animate !== 'function') continue
        var fromT = segLensTransform(prev.index || 0)
        safe(function (lensEl, fromV, toV) {
          lensEl.animate(
            [{ transform: fromV }, { transform: toV }],
            { duration: SEG_LENS_MS, easing: SEG_LENS_EASE },
          )
        }.bind(null, lens, fromT, toT))
      }
    })
  }

  function swatchStyle(active, disabled) {
    // 深色主题的 DSH brand token 是白色：激活态按钮会变成"白底白字"（截图实测看不清）。
    // 深色下改成白底黑字；浅色保持原来的品牌蓝底白字。
    var dark = isDarkTheme()
    var border = active
      ? dark
        ? 'rgba(255,255,255,.75)'
        : 'var(--dsw-alias-brand-primary, #4d6bfe)'
      : disabled
        ? 'rgba(128,128,128,.3)'
        : dark
          ? 'rgba(255,255,255,.28)'
          : 'rgba(128,128,128,.45)'
    var background = active ? (dark ? '#f5f7fa' : 'var(--dsw-alias-brand-primary, #4d6bfe)') : 'transparent'
    var color = active ? (dark ? '#111111' : '#fff') : disabled ? 'rgba(128,128,128,.55)' : dark ? '#e8eaed' : 'inherit'
    return [
      'cursor:' + (disabled ? 'default' : 'pointer'),
      'padding:3px 10px',
      'border-radius:6px',
      'border:1px solid ' + border,
      'background:' + background,
      'color:' + color,
      'transition:background-color 240ms var(--dshui-ease,ease),color 240ms var(--dshui-ease,ease),border-color 240ms var(--dshui-ease,ease),opacity var(--dshui-press-ms,45ms) var(--dshui-press-ease,ease)',
      'font:inherit',
      'line-height:1.4',
    ].join(';')
  }

  function setSwatch(button, active, disabled) {
    button.style.cssText = swatchStyle(active, disabled)
    if (active) button.setAttribute('data-dshui-active', '1')
    else button.removeAttribute('data-dshui-active')
  }

  /**
   * Ink Switch 切换按钮的容器样式：**无边框、无底色**，只由「裸墨滴开关 + 纯文字标签」组成，
   * 与 DSH 本体开关（同样 36×20 裸开关）视觉统一；悬停只走面板通用浅底 / 轻微透明度。
   */
  function inkToggleStyle(disabled) {
    var dark = isDarkTheme()
    var color = disabled ? 'rgba(128,128,128,.55)' : dark ? '#e8eaed' : 'inherit'
    return [
      'cursor:' + (disabled ? 'default' : 'pointer'),
      'display:inline-flex',
      'align-items:center',
      'gap:7px',
      'padding:2px 4px',
      'border:0',
      'border-radius:8px',
      'background:transparent',
      'color:' + color,
      'transition:opacity var(--dshui-press-ms,45ms) var(--dshui-press-ease,ease)',
      'font:inherit',
      'line-height:1.4',
    ].join(';')
  }

  /**
   * 把面板里的「开/关」按钮换成 Ink Switch（墨滴开关，样式移植自 ui-moments）：
   * 按钮本体变成 role="switch" + aria-checked 的开关胶囊，原文字保留为右侧标签（textContent 不变），
   * 内部放入 __dshui-ink 轨道（墨色层 + 墨点 + 滑块）。若刚被点击过（pendingInk）则挂 data-ink-from
   * 让新节点补播一次墨水扩散 / 回弹 / 墨点飞溅。
   */
  function setInkToggle(button, active, key, disabled) {
    var label = String(button.textContent == null ? '' : button.textContent)
    button.textContent = ''
    button.setAttribute('role', 'switch')
    button.setAttribute('aria-checked', active ? 'true' : 'false')
    button.setAttribute('data-dshui-ink', key)
    if (disabled) button.setAttribute('aria-disabled', 'true')
    // 不再标 data-dshui-active：避免悬停规则按「激活/未激活」分成两种观感（裸开关只有 on/off 状态差）
    button.style.cssText = inkToggleStyle(disabled)
    var pend = state.pendingInk
    var waitOldLabel = null
    if (pend && pend.key === key && pend.from !== !!active) {
      button.setAttribute('data-ink-from', pend.from ? 'on' : 'off')
      // 点击后的第一拍：保持旧状态外观 + 旧文字标签并变浅（data-ink-wait），
      // 等设置更改落定后再取消浅色、换标签并播新状态动画。
      // 系统「减弱动态」下不做等待，直接落到新状态。
      if (!state.motion.reduced) {
        button.setAttribute('data-ink-wait', '1')
        waitOldLabel = typeof pend.label === 'string' && pend.label ? pend.label : null
      }
    }
    var track = document.createElement('span')
    track.className = '__dshui-ink'
    track.setAttribute('aria-hidden', 'true')
    var fill = document.createElement('span')
    fill.className = '__dshui-ink-fill'
    var splash = document.createElement('span')
    splash.className = '__dshui-ink-splash'
    for (var i = 0; i < 3; i++) splash.appendChild(document.createElement('i'))
    var knob = document.createElement('span')
    knob.className = '__dshui-ink-knob'
    track.appendChild(fill)
    track.appendChild(splash)
    track.appendChild(knob)
    var text = document.createElement('span')
    text.className = '__dshui-ink-text'
    text.textContent = waitOldLabel || label
    if (waitOldLabel && waitOldLabel !== label) text.__dshuiNextLabel = label
    button.appendChild(track)
    button.appendChild(text)
  }

  var inkRecorderBound = false
  var inkWaitTimer = null
  /** 记录面板 Ink Switch 点击前的状态：面板重建后由 setInkToggle 消费并补播一次过渡。 */
  /**
   * 面板 Ink Switch 点击记录器：面板每次操作会重建 DOM，点击捕获阶段先记下旧状态（pendingInk），
   * 重建后的新节点据此补播一次墨滴动画。（DSH 本体开关不在这里预播——见 watchHostInkSwitches）
   */
  function bindInkRecorder() {
    if (inkRecorderBound) return
    inkRecorderBound = true
    safe(function () {
      document.addEventListener('click', function (event) {
        var node = event && event.target
        while (node && node.nodeType === 1) {
          if (node.hasAttribute && node.hasAttribute('data-dshui-ink')) {
            var from = node.getAttribute('aria-checked') === 'true'
            var key = node.getAttribute('data-dshui-ink')
            state.pendingInk = { key: key, from: from, label: String(node.textContent == null ? '' : node.textContent) }
            // 兜底：这一下没有触发面板重建（如 disabled）时，别让旧状态留到下一次渲染
            setTimeout(function () {
              if (state.pendingInk && state.pendingInk.key === key && state.pendingInk.from === from) state.pendingInk = null
            }, 0)
            return
          }
          node = node.parentNode
        }
      }, true)
    })
  }

  /** 是否支持用 WAAPI 动画伪元素（Chromium 116+）。 */
  function canAnimatePseudo() {
    try {
      return typeof KeyframeEffect === 'function' && 'pseudoElement' in KeyframeEffect.prototype
    } catch (err) {
      return false
    }
  }

  // 参考仓库 ui-moments Ink Switch 的原始 WAAPI 关键帧（按 36×20 尺寸等比缩放）
  var INK_FILL_ON = [
    { clipPath: 'circle(0px at 10px 50%)' },
    { clipPath: 'circle(6px at 10px 50%)', offset: 0.18 },
    { clipPath: 'circle(40px at 10px 50%)' },
  ]
  var INK_FILL_OFF = [
    { clipPath: 'circle(40px at 26px 50%)' },
    { clipPath: 'circle(9px at 26px 50%)', offset: 0.7 },
    { clipPath: 'circle(0px at 26px 50%)' },
  ]
  var INK_POP = [
    { scale: '1 1' },
    { scale: '1.3 .84', offset: 0.32 },
    { scale: '.94 1.06', offset: 0.68 },
    { scale: '1 1' },
  ]
  var INK_EASE = {
    fillOn: 'cubic-bezier(.2,.75,.25,1)',
    fillOff: 'cubic-bezier(.5,0,.3,1)',
    spring: 'cubic-bezier(.3,1.45,.5,1)',
    pop: 'cubic-bezier(.3,.7,.4,1)',
    drop: 'cubic-bezier(.2,.8,.3,1)',
  }

  /**
   * 面板重建后在新节点上按参考仓库原始 WAAPI 补播 Ink Switch 动效：
   * fill.animate(clipPath 0→18%→100% / 0→70%→100%)、knob 位移 + 压扁回弹、墨滴收缩/长回、3 颗墨点飞溅。
   * 用 WAAPI 的「整体缓动」而不是 CSS 关键帧的「逐段缓动」——逐段会在 18% / 32% / 68% 关键帧处
   * 重新加速，看起来更快更硬。任何一步失败都退回 CSS data-ink-from 兜底（旧内核 / 单测桩）。
   */
  function playPanelInkSwitch(box, pend) {
    if (!pend || !box || typeof box.querySelector !== 'function') return false
    if (!motionAllowed() || state.motion.lite) return false
    var btn = null
    try {
      btn = box.querySelector('[data-dshui-ink="' + pend.key + '"]')
    } catch (err) {}
    if (!btn || typeof btn.animate !== 'function') return false
    try {
      var fill = btn.querySelector('.__dshui-ink-fill')
      var knob = btn.querySelector('.__dshui-ink-knob')
      var drops = btn.querySelectorAll ? btn.querySelectorAll('.__dshui-ink-splash i') : []
      var opening = !pend.from
      // 切到 WAAPI：摘掉 CSS 兜底属性，避免两套动画叠加
      btn.removeAttribute('data-ink-from')
      if (fill && typeof fill.animate === 'function') {
        if (opening) fill.animate(INK_FILL_ON, { duration: 640, easing: INK_EASE.fillOn })
        else fill.animate(INK_FILL_OFF, { duration: 460, easing: INK_EASE.fillOff })
      }
      if (knob && typeof knob.animate === 'function') {
        knob.animate(
          opening ? [{ translate: '0 0' }, { translate: '16px 0' }] : [{ translate: '16px 0' }, { translate: '0 0' }],
          { duration: 520, easing: INK_EASE.spring, fill: 'backwards' },
        )
        knob.animate(INK_POP, { duration: 520, easing: INK_EASE.pop })
        if (canAnimatePseudo()) {
          knob.animate(opening ? [{ scale: '1' }, { scale: '0' }] : [{ scale: '0' }, { scale: '1' }], {
            duration: opening ? 220 : 420,
            delay: opening ? 0 : 260,
            easing: INK_EASE.spring,
            pseudoElement: '::after',
          })
        }
      }
      if (opening && drops && drops.length) {
        var dirs = [[5, -5], [10, 0], [5, 5]]
        for (var i = 0; i < drops.length && i < dirs.length; i++) {
          var drop = drops[i]
          if (!drop || typeof drop.animate !== 'function') continue
          var dx = dirs[i][0]
          var dy = dirs[i][1]
          drop.animate(
            [
              { opacity: 1, transform: 'translate(0, 0) scale(1)' },
              { opacity: 1, transform: 'translate(' + dx + 'px, ' + dy + 'px) scale(.9)', offset: 0.55 },
              { opacity: 0, transform: 'translate(' + dx * 1.25 + 'px, ' + dy * 1.25 + 'px) scale(0)' },
            ],
            { duration: 460, delay: 40 + i * 30, easing: INK_EASE.drop },
          )
        }
      }
      return true
    } catch (err) {
      return false
    }
  }

  /**
   * DSH 本体开关点击补播（原始 WAAPI，与参考仓库一致）：伪元素支持时直接 animate
   * ::before（墨色）/ ::after（墨点）/ 滑块 pop / 墨滴；不支持时返回 false，退回 CSS 关键帧。
   */
  function playHostInkAnim(btn, opening) {
    if (!btn || typeof btn.animate !== 'function' || !canAnimatePseudo()) return false
    try {
      var thumb = null
      var kids = btn.children || []
      for (var k = 0; k < kids.length; k++) {
        if (kids[k] && kids[k].tagName === 'SPAN') {
          thumb = kids[k]
          break
        }
      }
      if (!thumb && typeof btn.querySelector === 'function') thumb = btn.querySelector('span')
      if (opening) {
        btn.animate(INK_FILL_ON, { duration: 640, easing: INK_EASE.fillOn, pseudoElement: '::before' })
        var accent = ''
        try {
          accent = String(window.getComputedStyle(btn).getPropertyValue('--dshui-ink-accent') || '').trim()
        } catch (err) {}
        if (!accent || accent.indexOf('var(') === 0) {
          try {
            accent = String(window.getComputedStyle(btn, '::after').backgroundColor || '').trim()
          } catch (err) {}
        }
        if (!accent) accent = '#4d6bfe'
        btn.animate(
          [
            { opacity: 1, transform: 'translate(0, 0) scale(1)', boxShadow: '0 0 0 0px ' + accent + ', 0 0 0 0px ' + accent },
            { opacity: 1, transform: 'translate(10px, 0) scale(.9)', boxShadow: '-5px -5px 0 0px ' + accent + ', -5px 5px 0 0px ' + accent, offset: 0.55 },
            { opacity: 0, transform: 'translate(12.5px, 0) scale(0)', boxShadow: '-6px -6px 0 0px ' + accent + ', -6px 6px 0 0px ' + accent },
          ],
          { duration: 460, easing: INK_EASE.drop, pseudoElement: '::after' },
        )
      } else {
        btn.animate(INK_FILL_OFF, { duration: 460, easing: INK_EASE.fillOff, pseudoElement: '::before' })
      }
      if (thumb && typeof thumb.animate === 'function') {
        thumb.animate(INK_POP, { duration: 520, easing: INK_EASE.pop })
        thumb.animate(opening ? [{ scale: '1' }, { scale: '0' }] : [{ scale: '0' }, { scale: '1' }], {
          duration: opening ? 220 : 420,
          delay: opening ? 0 : 260,
          easing: INK_EASE.spring,
          pseudoElement: '::after',
        })
      }
      return true
    } catch (err) {
      return false
    }
  }

  /** 不支持 WAAPI 时的兜底：挂瞬时属性让 CSS 关键帧补播（900ms 后自动摘除）。 */
  function flashHostPop(el, opening) {
    safe(function () {
      el.removeAttribute('data-dshui-ink-pop')
      el.setAttribute('data-dshui-ink-pop', opening ? 'on' : 'off')
      setTimeout(function () {
        safe(function () {
          el.removeAttribute('data-dshui-ink-pop')
        })
      }, 900)
    })
  }

  var hostInkObserver = null
  /**
   * DSH 本体开关的补播时机：**等它真正的 `aria-checked` 变了才播**。
   * 本体开关是受控组件——点击后往往要等异步操作（开关插件、写设置等）完成才翻转样式；
   * 若在点击时就预播，动画先演完而状态还没变（或操作失败不变），会「露馅」跳回去。
   * 这里监听属性变化（微任务里、绘制前），拿到新状态当帧补播，与真实翻转严格同帧。
   */
  function watchHostInkSwitches() {
    if (hostInkObserver) return
    if (state.disposed) return
    if (typeof MutationObserver !== 'function') return
    var root = document.body || document.documentElement
    if (!root) return
    try {
      hostInkObserver = new MutationObserver(function (records) {
        if (state.disposed) return
        for (var i = 0; i < records.length; i++) {
          var rec = records[i]
          if (!rec || rec.type !== 'attributes' || rec.attributeName !== 'aria-checked') continue
          var el = rec.target
          if (!el || el.nodeType !== 1 || !el.getAttribute) continue
          if (el.tagName !== 'BUTTON' || el.getAttribute('role') !== 'switch') continue
          if (el.hasAttribute && el.hasAttribute('data-dshui-ink')) continue
          if (el.disabled === true) continue
          var nextOn = el.getAttribute('aria-checked') === 'true'
          var prevOn = rec.oldValue === 'true'
          if (nextOn === prevOn) continue
          if (!motionAllowed() || state.motion.lite) continue
          if (!playHostInkAnim(el, nextOn)) flashHostPop(el, nextOn)
        }
      })
      hostInkObserver.observe(root, {
        subtree: true,
        attributes: true,
        attributeFilter: ['aria-checked'],
        attributeOldValue: true,
      })
    } catch (err) {
      hostInkObserver = null
    }
  }

  /** 切换器：分区式磨砂控制面板（模式与壁纸 / 开屏与系统 / 毛玻璃与对话视效）。 */
  function renderSwitcher() {
    var dark = isDarkTheme()
    var frosted = state.mode !== 'off' && state.frost && state.frost.enabled
    var box = document.createElement('div')
    box.id = SWITCHER_ID
    box.setAttribute('data-dshui-ignore', '')
    box.style.cssText = [
      'position:fixed',
      'left:12px',
      'top:52px',
      'z-index:' + LAYER_Z.ownGui,
      'display:flex',
      'flex-direction:column',
      'gap:6px',
      'align-items:stretch',
      'width:404px',
      'max-width:calc(100vw - 24px)',
      'max-height:calc(100vh - 56px)',
      'overflow-y:auto',
      'scrollbar-width:thin',
      'box-sizing:border-box',
      'padding:10px 12px',
      'border-radius:14px',
      'border:1px solid ' + (dark ? 'rgba(255,255,255,.16)' : (frosted ? 'rgba(255,255,255,.68)' : 'var(--dsw-alias-border-l1, rgba(0,0,0,.18))')),
      'background-color:' + (dark ? (frosted ? 'rgba(18,20,26,.58)' : 'rgba(17,18,20,.92)') : (frosted ? 'rgba(248,250,254,.54)' : 'var(--dsw-alias-bg-overlay, #fff)')),
      'color:' + (dark ? '#f5f7fa' : 'var(--dsw-alias-label-primary, #111)'),
      'font:12px/1.45 system-ui,sans-serif',
      'box-shadow:' + (dark ? 'inset 0 1px 0 rgba(255,255,255,.12),0 16px 44px rgba(0,0,0,.55)' : (frosted ? 'inset 0 1px 0 rgba(255,255,255,.88),0 16px 42px rgba(15,23,42,.18)' : '0 8px 28px rgba(0,0,0,.28)')),
      'backdrop-filter:' + (frosted ? 'blur(' + Math.max(10, state.frost.dshBlur) + 'px) saturate(1.45)' : 'none'),
      '-webkit-backdrop-filter:' + (frosted ? 'blur(' + Math.max(10, state.frost.dshBlur) + 'px) saturate(1.45)' : 'none'),
      'transition:background-color 320ms var(--dshui-ease,ease),color 320ms var(--dshui-ease,ease),border-color 320ms var(--dshui-ease,ease),box-shadow 320ms var(--dshui-ease,ease)',
    ].join(';')

    var makeSection = function (titleText, sectionId) {
      var sec = document.createElement('div')
      sec.className = '__dshui-section'
      sec.setAttribute('data-section', sectionId)
      sec.style.cssText = [
        'display:flex',
        'flex-direction:column',
        'gap:5px',
        'padding:7px 9px',
        'border-radius:10px',
        'border:1px solid ' + (dark ? 'rgba(255,255,255,.09)' : 'rgba(15,23,42,.08)'),
        'background:' + (dark ? 'rgba(255,255,255,.05)' : 'rgba(255,255,255,.34)'),
        'box-sizing:border-box',
      ].join(';')
      var heading = document.createElement('div')
      heading.className = '__dshui-section-title'
      heading.textContent = titleText
      heading.style.cssText = 'font-size:11px;font-weight:600;letter-spacing:.03em;opacity:.62;padding-bottom:2px;border-bottom:1px solid ' + (dark ? 'rgba(255,255,255,.07)' : 'rgba(15,23,42,.06)')
      sec.appendChild(heading)
      box.appendChild(sec)
      return sec
    }

    var makeRow = function (extraCss) {
      var row = document.createElement('div')
      row.style.cssText = 'display:flex;gap:8px;align-items:center;min-width:0;' + (extraCss || '')
      return row
    }

    var makeFieldLabel = function (text) {
      var label = document.createElement('span')
      label.textContent = text
      label.style.cssText = 'opacity:.74;white-space:nowrap;min-width:80px;flex-shrink:0'
      return label
    }

    var makeSubTitle = function (text) {
      var sub = document.createElement('div')
      sub.className = '__dshui-sub-title'
      sub.textContent = text
      sub.style.cssText = 'font-size:11px;font-weight:600;opacity:.55;margin-top:2px'
      return sub
    }

    var sliderRow = function (config) {
      var row = makeRow()
      row.className = '__dshui-slider-row'
      row.appendChild(makeFieldLabel(config.label))
      var input = document.createElement('input')
      input.type = 'range'
      input.min = String(config.min)
      input.max = String(config.max)
      input.step = String(config.step)
      var initial = config.getValue ? config.getValue() : state.frost[config.key]
      input.value = String(initial)
      input.setAttribute(config.attr, '')
      input.className = '__dshui-slider'
      input.style.cssText = 'flex:1;min-width:0;'
      if (config.disabled) input.disabled = true
      row.appendChild(input)
      syncSliderFill(input)

      var out = document.createElement('span')
      out.className = config.valueClass + ' __dshui-slider-out'
      out.textContent = config.format(initial)
      out.style.cssText = 'min-width:38px;text-align:right;font-variant-numeric:tabular-nums;opacity:.85;flex-shrink:0'
      row.appendChild(out)

      input.addEventListener('input', function (event) {
        event.stopPropagation()
        var next = Number(input.value)
        if (config.onInput) {
          var updated = config.onInput(next)
          if (out) out.textContent = config.format(updated !== undefined ? updated : next)
          syncSliderFill(input)
          bumpSliderOut(out)
          return
        }
        state.frost[config.key] = config.normalize(next, state.frost[config.key])
        saveFrostSettings()
        applyExtraFrostVars()
        if (out) out.textContent = config.format(state.frost[config.key])
        syncSliderFill(input)
        bumpSliderOut(out)
      })
      return row
    }

    // ── 顶部标题栏 + 全局快捷操作 ──────────────────────────────────────
    var header = makeRow('justify-content:space-between;flex-wrap:wrap')
    var titleWrap = document.createElement('div')
    titleWrap.style.cssText = 'display:flex;align-items:center;gap:6px;min-width:0'
    var title = document.createElement('span')
    title.textContent = 'DSH UI Beautify'
    title.style.cssText = 'font-weight:700;font-size:13px;opacity:.92'
    titleWrap.appendChild(title)
    var verBadge = document.createElement('span')
    verBadge.textContent = 'v' + VERSION
    verBadge.style.cssText = 'font-size:10px;padding:1px 6px;border-radius:999px;opacity:.75;background:' + (dark ? 'rgba(255,255,255,.10)' : 'rgba(15,23,42,.07)')
    titleWrap.appendChild(verBadge)
    header.appendChild(titleWrap)

    var headerActions = document.createElement('div')
    headerActions.style.cssText = 'display:flex;gap:5px;align-items:center'
    var pillReset = document.createElement('button')
    pillReset.type = 'button'
    pillReset.textContent = '重置胶囊'
    pillReset.title = '把左上角胶囊恢复到默认位置（清掉 __dshui.pill）'
    pillReset.setAttribute('data-pill-reset', '')
    setSwatch(pillReset, false)
    pillReset.addEventListener('click', function (event) {
      event.stopPropagation()
      safe(function () {
        window.localStorage.removeItem(PILL_KEY)
        state.pillLeft = PILL_DEFAULT.left
        state.pillTop = Math.max(PILL_DEFAULT.top, (state.titlebarHeight || 0) + 4)
        state.pillMoved = false
        savePillPosition()
        applyPillPosition()
      })
    })
    headerActions.appendChild(pillReset)

    var defaultsBtn = document.createElement('button')
    defaultsBtn.type = 'button'
    defaultsBtn.textContent = '恢复默认'
    defaultsBtn.title = '恢复为首次使用本版本时的全部参数（模式/浓度/毛玻璃/光标/胶囊位置等），页面会刷新'
    defaultsBtn.setAttribute('data-defaults-reset', '')
    setSwatch(defaultsBtn, false)
    defaultsBtn.addEventListener('click', function (event) {
      event.stopPropagation()
      if (!window.confirm('恢复为首次使用本版本时的默认设置？\n\n当前所有参数会被覆盖，页面随后刷新。')) return
      var ok = restoreDefaultSettings()
      if (!ok) {
        window.alert('没有找到默认设置快照，本次未修改。')
        return
      }
      try {
        window.location.reload()
        setTimeout(function () {
          try { window.alert('设置已恢复，但页面没有自动刷新，请手动重启 DSH 使其生效。') } catch (e) {}
        }, 1500)
      } catch (err) {
        window.alert('设置已恢复，请手动重启 DSH 使其生效。')
      }
    })
    headerActions.appendChild(defaultsBtn)
    header.appendChild(headerActions)
    box.appendChild(header)

    // ── 分区 1：模式与壁纸 ───────────────────────────────────────────────
    var modeSec = makeSection('模式与壁纸', 'mode')
    var modeBar = makeRow('flex-wrap:wrap;gap:8px')
    var GROUP_BUTTONS = [
      { group: 'off', label: '关闭', hint: '一切恢复默认' },
      { group: 'static', label: '静态', hint: '静态壁纸：纹理 / 背景' },
    ]
    var groupRow = makeSegRow('modeGroup')
    // 整块是一个两态切换控件：点控件内任意位置（任一边 / 留白 / 轨道）都切到另一个模式
    var toggleModeGroup = function (event) {
      if (event && event.stopPropagation) event.stopPropagation()
      captureSegLens('modeGroup')
      applyGroup(state.modeGroup === 'off' ? 'static' : 'off')
    }
    groupRow.addEventListener('click', toggleModeGroup)
    for (var gi = 0; gi < GROUP_BUTTONS.length; gi++) {
      ;(function (entry) {
        var button = document.createElement('button')
        button.type = 'button'
        button.className = '__dshui-seg-btn'
        button.textContent = entry.label
        button.title = entry.hint
        button.setAttribute('data-mode-group', entry.group)
        button.setAttribute('data-dshui-seg-key', entry.group)
        if (entry.group === 'off') button.setAttribute('data-mode-button', 'off')
        setSegButton(button, state.modeGroup === entry.group)
        button.addEventListener('click', toggleModeGroup)
        groupRow.appendChild(button)
      })(GROUP_BUTTONS[gi])
    }
    modeBar.appendChild(groupRow)

    if (state.modeGroup === 'static') {
      var staticRow = makeSegRow('mode')
      // 纹理|背景 同理：整块一个两态控件，点任意位置在两者间切换
      var toggleStaticMode = function (event) {
        if (event && event.stopPropagation) event.stopPropagation()
        captureSegLens('mode')
        applyGroup('static', state.mode === 'multiply' ? 'backdrop' : 'multiply')
      }
      staticRow.addEventListener('click', toggleStaticMode)
      var STATIC_BUTTONS = [
        { mode: 'multiply', label: '纹理', hint: '乘法混合，白底处文字不受影响' },
        { mode: 'backdrop', label: '背景', hint: '图真正垫底，文字/面板都在图上' },
      ]
      for (var si = 0; si < STATIC_BUTTONS.length; si++) {
        ;(function (entry) {
          var button = document.createElement('button')
          button.type = 'button'
          button.className = '__dshui-seg-btn'
          button.textContent = entry.label
          button.title = entry.hint
          button.setAttribute('data-mode-button', entry.mode)
          button.setAttribute('data-dshui-seg-key', entry.mode)
          setSegButton(button, state.mode === entry.mode)
          button.addEventListener('click', toggleStaticMode)
          staticRow.appendChild(button)
        })(STATIC_BUTTONS[si])
      }
      modeBar.appendChild(staticRow)
    }
    modeSec.appendChild(modeBar)

    if (state.mode === 'multiply' || state.mode === 'backdrop') {
      var imageList = imageListForTheme()
      if (imageList.length > 0) {
        var imageRow = makeRow('flex-wrap:wrap;gap:6px')
        imageRow.appendChild(makeFieldLabel('图片'))
        var imgBtns = document.createElement('div')
        imgBtns.style.cssText = 'display:flex;gap:5px;flex-wrap:wrap;flex:1;min-width:0'
        for (var n = 0; n < imageList.length; n++) {
          ;(function (entry) {
            var button = document.createElement('button')
            button.type = 'button'
            button.textContent = entry.label || entry.name
            button.title = '使用桌面上的 ' + entry.name
            button.setAttribute('data-image-button', entry.name)
            setSwatch(button, state.imageName === entry.name)
            if (state.imagePickFresh === entry.name && state.imageName === entry.name) {
              button.classList.add('__dshui-pick-arrive')
              state.imagePickFresh = null
            }
            button.addEventListener('click', function (event) {
              event.stopPropagation()
              state.imagePickFresh = entry.name
              var d = isDarkTheme()
              if (d) writeDarkImage(entry.name)
              setImage(entry.name, { noPersist: d }).then(function () {
                reRenderSwitcher()
              })
              // 兜底：换图失败 / 未触发重建时别让“落位压缩”标记留到下一次操作
              setTimeout(function () {
                if (state.imagePickFresh === entry.name) state.imagePickFresh = null
              }, 1200)
            })
            imgBtns.appendChild(button)
          })(imageList[n])
        }
        imageRow.appendChild(imgBtns)
        modeSec.appendChild(imageRow)
      }

      modeSec.appendChild(
        sliderRow({
          label: dark ? '浓度（深色）' : '浓度',
          attr: 'data-opacity-slider',
          valueClass: '__dshui-opacity-value',
          min: 0,
          max: 1,
          step: 0.01,
          getValue: function () { return opacityFor(state.mode) },
          onInput: function (next) {
            setModeOpacity(state.mode, next)
            applyLayerOpacity()
            return next
          },
          format: function (v) { return Math.round(v * 100) + '%' },
        }),
      )

      if (state.mode === 'backdrop') {
        modeSec.appendChild(
          sliderRow({
            label: '薄纱',
            attr: 'data-scrim-slider',
            valueClass: '__dshui-scrim-value',
            min: 0,
            max: SCRIM_MAX,
            step: SCRIM_STEP,
            getValue: function () { return state.scrim },
            onInput: function (next) {
              state.scrim = Math.min(SCRIM_MAX, Math.max(0, next))
              saveScrim()
              applyLayerBackground()
              return state.scrim
            },
            format: function (v) { return Math.round(v * 100) + '%' },
          }),
        )
      }

      var resRow = makeRow()
      resRow.appendChild(makeFieldLabel('壁纸清晰度'))
      var resSelect = document.createElement('select')
      resSelect.setAttribute('data-wallpaper-res', '')
      resSelect.style.cssText = 'flex:1;min-width:110px;height:28px;border-radius:7px;border:1px solid var(--dsw-alias-border-l3,rgba(0,0,0,.16));background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#0f1115);padding:0 8px;font:inherit'
      ;[['auto', '自动选择'], ['1080', '1080p · 省内存'], ['1440', '1440p'], ['4k', '4K · 高画质']].forEach(function (pair) {
        var opt = document.createElement('option')
        opt.value = pair[0]
        opt.textContent = pair[1]
        opt.selected = state.wallpaperRes === pair[0]
        resSelect.appendChild(opt)
      })
      resSelect.addEventListener('change', function (event) {
        event.stopPropagation()
        state.wallpaperRes = resSelect.value
        saveWallpaperRes(state.wallpaperRes)
        setSwatch(resAuto, state.wallpaperRes === 'auto')
        setImage(state.imageName, { noPersist: true })
      })
      resRow.appendChild(resSelect)
      var resAuto = document.createElement('button')
      resAuto.type = 'button'
      resAuto.textContent = '自动选择'
      resAuto.setAttribute('data-wallpaper-res-auto', '')
      setSwatch(resAuto, state.wallpaperRes === 'auto')
      resAuto.addEventListener('click', function (event) {
        event.stopPropagation()
        state.wallpaperRes = 'auto'
        saveWallpaperRes('auto')
        resSelect.value = 'auto'
        setSwatch(resAuto, true)
        setImage(state.imageName, { noPersist: true })
      })
      resRow.appendChild(resAuto)
      modeSec.appendChild(resRow)
    }

    // ── 分区 2：开屏与系统 ───────────────────────────────────────────────
    var sysSec = makeSection('开屏与系统', 'system')
    var splashRow = makeRow('gap:6px')
    var splashToggle = document.createElement('button')
    splashToggle.type = 'button'
    splashToggle.textContent = state.splash.enabled ? '开屏动画：开' : '开屏动画：关'
    splashToggle.title = '页面加载时的开屏动画（默认开）；可关，也可点右边「↻ 重播」预览'
    splashToggle.setAttribute('data-splash-toggle', '')
    setInkToggle(splashToggle, state.splash.enabled, 'splash')
    splashToggle.addEventListener('click', function (event) {
      event.stopPropagation()
      setSplashEnabled(!state.splash.enabled)
      reRenderSwitcher()
    })
    splashRow.appendChild(splashToggle)
    var splashReplay = document.createElement('button')
    splashReplay.type = 'button'
    splashReplay.textContent = '↻ 重播'
    splashReplay.title = '重播开屏动画（预览用，不改设置）'
    splashReplay.setAttribute('data-splash-replay', '')
    setSwatch(splashReplay, false)
    splashReplay.addEventListener('click', function (event) {
      event.stopPropagation()
      closeSwitcher()
      replaySplash()
    })
    splashRow.appendChild(splashReplay)
    var splashHint = document.createElement('span')
    splashHint.textContent = state.splash.status === 'idle' ? '下次加载生效' : splashDiagText()
    splashHint.title = splashHint.textContent
    splashHint.style.cssText = 'opacity:.6;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0'
    splashRow.appendChild(splashHint)
    sysSec.appendChild(splashRow)
    sysSec.appendChild(
      sliderRow({
        label: '虎鲸对比度',
        key: 'contrast',
        attr: 'data-splash-contrast-slider',
        valueClass: '__dshui-splash-contrast-value',
        min: SPLASH_CONTRAST_MIN,
        max: SPLASH_CONTRAST_MAX,
        step: 0.01,
        getValue: function () { return state.splash.contrast },
        onInput: function (next) { return setSplashContrast(next) },
        format: function (value) { return Math.round(value * 100) + '%' },
      }),
    )
    sysSec.appendChild(
      sliderRow({
        label: '字体对比度',
        key: 'fontContrast',
        attr: 'data-splash-font-contrast-slider',
        valueClass: '__dshui-splash-font-contrast-value',
        min: SPLASH_CONTRAST_MIN,
        max: SPLASH_CONTRAST_MAX,
        step: 0.01,
        getValue: function () { return state.splash.fontContrast },
        onInput: function (next) { return setSplashFontContrast(next) },
        format: function (value) { return Math.round(value * 100) + '%' },
      }),
    )

    var motionRow = makeRow('gap:8px')
    var motionToggle = document.createElement('button')
    motionToggle.type = 'button'
    motionToggle.textContent = state.motion.enabled ? '动效：开' : '动效：关'
    motionToggle.title = '装饰动效总开关；系统「减弱动态效果」或窗口失焦时自动暂停'
    motionToggle.setAttribute('data-motion-toggle', '')
    setInkToggle(motionToggle, state.motion.enabled, 'motion')
    motionToggle.addEventListener('click', function (event) {
      event.stopPropagation()
      state.motion.enabled = !state.motion.enabled
      saveMotionSettings()
      syncMotionClass()
      reRenderSwitcher()
      refreshDiag()
    })
    motionRow.appendChild(motionToggle)
    var motionHint = document.createElement('span')
    motionHint.textContent =
      (state.motion.reduced ? '系统减弱动态' : state.motion.paused ? '失焦暂停' : '帧率见诊断') +
      ' · Ctrl+Shift+Alt+M'
    motionHint.style.cssText = 'opacity:.6;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0'
    motionRow.appendChild(motionHint)
    sysSec.appendChild(motionRow)

    var focusRingRow = makeRow('gap:8px')
    var focusRingToggle = document.createElement('button')
    focusRingToggle.type = 'button'
    focusRingToggle.textContent = state.focusRing ? '点击/焦点轮廓：开' : '点击/焦点轮廓：关'
    focusRingToggle.title = '在焦点和鼠标点击对象上显示高可见性轮廓（纯黑细框 + 内外淡化阴影）'
    focusRingToggle.setAttribute('data-focus-ring-toggle', '')
    setInkToggle(focusRingToggle, !!state.focusRing, 'focusRing')
    focusRingToggle.addEventListener('click', function (event) {
      event.stopPropagation()
      setFocusRing(!state.focusRing)
    })
    focusRingRow.appendChild(focusRingToggle)
    var focusRingHint = document.createElement('span')
    focusRingHint.textContent = '鼠标点击与焦点高亮轮廓'
    focusRingHint.style.cssText = 'opacity:.6;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0'
    focusRingRow.appendChild(focusRingHint)
    sysSec.appendChild(focusRingRow)

    var cascadeRow = makeRow('gap:8px')
    var cascadeToggle = document.createElement('button')
    cascadeToggle.type = 'button'
    cascadeToggle.textContent = state.cascadeMenu ? '级联菜单：开' : '级联菜单：关'
    cascadeToggle.title = '模型选择菜单悬停侧展子菜单（Cascading Menu），替代单页下钻切换'
    cascadeToggle.setAttribute('data-cascade-menu-toggle', '')
    setInkToggle(cascadeToggle, !!state.cascadeMenu, 'cascade')
    cascadeToggle.addEventListener('click', function (event) {
      event.stopPropagation()
      setCascadeMenu(!state.cascadeMenu)
    })
    cascadeRow.appendChild(cascadeToggle)
    var cascadeHint = document.createElement('span')
    cascadeHint.textContent = '模型选择悬停侧展子菜单'
    cascadeHint.style.cssText = 'opacity:.6;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0'
    cascadeRow.appendChild(cascadeHint)
    sysSec.appendChild(cascadeRow)


    // 关闭状态：只留「模式与壁纸」区用于重新开启；开屏与系统一并隐藏，避免半隐藏面板
    if (state.modeGroup === 'off' && sysSec.parentNode) sysSec.parentNode.removeChild(sysSec)

    // ── 分区 3：毛玻璃与对话视效（纹理 / 背景模式）─────────────────────
    if (state.mode === 'multiply' || state.mode === 'backdrop') {
      var frostSec = makeSection('毛玻璃与对话视效', 'frost')
      var fxToggleBar = makeRow('flex-wrap:wrap;gap:6px')

      var frostToggle = document.createElement('button')
      frostToggle.type = 'button'
      frostToggle.textContent = state.frost.enabled ? '毛玻璃：开' : '毛玻璃：关'
      frostToggle.title = '开关毛玻璃（输入卡片 + 你发的消息气泡 + 面板）'
      frostToggle.setAttribute('data-frost-toggle', '')
      setInkToggle(frostToggle, state.frost.enabled, 'frost')
      frostToggle.addEventListener('click', function (event) {
        event.stopPropagation()
        state.frost.enabled = !state.frost.enabled
        saveFrostSettings()
        refreshFrost()
      })
      fxToggleBar.appendChild(frostToggle)

      if (state.mode === 'multiply') {
        var bubbleFxToggle = document.createElement('button')
        bubbleFxToggle.type = 'button'
        bubbleFxToggle.textContent = state.frost.bubbleFx ? '气泡视觉：开' : '气泡视觉：关'
        bubbleFxToggle.title = '纹理模式专属：给你发的消息气泡和输入框加顶部高光/柔和投影（不改字色与布局）'
        bubbleFxToggle.setAttribute('data-bubblefx-toggle', '')
        setInkToggle(bubbleFxToggle, state.frost.bubbleFx, 'bubbleFx')
        bubbleFxToggle.addEventListener('click', function (event) {
          event.stopPropagation()
          state.frost.bubbleFx = !state.frost.bubbleFx
          saveFrostSettings()
          syncBubbleFxClass()
          reRenderSwitcher()
        })
        fxToggleBar.appendChild(bubbleFxToggle)
      }

      var aiFxToggle = document.createElement('button')
      aiFxToggle.type = 'button'
      aiFxToggle.textContent = state.frost.aiReplyFx ? 'AI 思考过程视效：开' : 'AI 思考过程视效：关'
      aiFxToggle.title = '整段 AI 思考过程 + 每一行思维链的左侧细线/淡渐变，并在每行更新时从左侧滑入（纹理/背景模式都生效；不包卡片、零布局）'
      aiFxToggle.setAttribute('data-aireplyfx-toggle', '')
      setInkToggle(aiFxToggle, state.frost.aiReplyFx, 'aiReplyFx')
      aiFxToggle.addEventListener('click', function (event) {
        event.stopPropagation()
        state.frost.aiReplyFx = !state.frost.aiReplyFx
        saveFrostSettings()
        syncAiReplyFxClass()
        reRenderSwitcher()
      })
      fxToggleBar.appendChild(aiFxToggle)
      frostSec.appendChild(fxToggleBar)

      var percentOfUnit = function (value) { return Math.round(value * 100) + '%' }

      frostSec.appendChild(makeSubTitle('卡片与面板'))
      frostSec.appendChild(
        sliderRow({
          label: '毛玻璃模糊',
          key: 'blur',
          attr: 'data-frost-slider',
          valueClass: '__dshui-frost-value',
          min: 0,
          max: 30,
          step: 1,
          disabled: !state.frost.enabled,
          onInput: function (next) {
            state.frost.blur = next
            saveFrostSettings()
            setFrostNow(state.frost.blur, state.frost.alpha)
            return state.frost.blur
          },
          format: function (v) { return v + 'px' },
        }),
      )
      frostSec.appendChild(
        sliderRow({
          label: '输入卡白层',
          key: 'alpha',
          attr: 'data-frost-alpha-slider',
          valueClass: '__dshui-frost-alpha-value',
          min: FROST_ALPHA_MIN,
          max: FROST_ALPHA_MAX,
          step: 0.01,
          disabled: !state.frost.enabled,
          onInput: function (next) {
            state.frost.alpha = Math.min(FROST_ALPHA_MAX, Math.max(FROST_ALPHA_MIN, next))
            saveFrostSettings()
            setFrostNow(state.frost.blur, state.frost.alpha)
            return state.frost.alpha
          },
          format: percentOfUnit,
        }),
      )
      frostSec.appendChild(
        sliderRow({
          label: '面板边缘白层',
          key: 'panelTop',
          attr: 'data-panel-top-slider',
          valueClass: '__dshui-panel-top-value',
          min: PANEL_ALPHA_MIN,
          max: 1,
          step: 0.01,
          disabled: !state.frost.enabled,
          normalize: frostAlphaValue,
          format: percentOfUnit,
        }),
      )
      frostSec.appendChild(
        sliderRow({
          label: '面板内部白层',
          key: 'panelBottom',
          attr: 'data-panel-bottom-slider',
          valueClass: '__dshui-panel-bottom-value',
          min: PANEL_ALPHA_MIN,
          max: 1,
          step: 0.01,
          disabled: !state.frost.enabled,
          normalize: frostAlphaValue,
          format: percentOfUnit,
        }),
      )
      frostSec.appendChild(
        sliderRow({
          label: 'DSH 面板模糊',
          key: 'dshBlur',
          attr: 'data-dsh-blur-slider',
          valueClass: '__dshui-dsh-blur-value',
          min: 0,
          max: FROST_DSH_BLUR_MAX,
          step: 1,
          disabled: !state.frost.enabled,
          normalize: function (value) { return Math.min(FROST_DSH_BLUR_MAX, Math.max(0, Number(value) || 0)) },
          format: function (v) { return v + 'px' },
        }),
      )

      frostSec.appendChild(makeSubTitle('气泡与光标'))
      frostSec.appendChild(
        sliderRow({
          label: '气泡透明度',
          key: 'bubbleTransparency',
          attr: 'data-bubble-transparency-slider',
          valueClass: '__dshui-bubble-transparency-value',
          min: 0,
          max: 100,
          step: 1,
          disabled: !state.frost.enabled,
          normalize: bubbleTransparencyValue,
          format: function (v) { return v + '%' },
        }),
      )
      frostSec.appendChild(
        sliderRow({
          label: '气泡模糊',
          key: 'bubbleBlur',
          attr: 'data-bubble-blur-slider',
          valueClass: '__dshui-bubble-blur-value',
          min: 0,
          max: BUBBLE_BLUR_MAX,
          step: 1,
          disabled: !state.frost.enabled,
          normalize: bubbleBlurValue,
          format: function (v) { return v + 'px' },
        }),
      )

      var colorRow = makeRow()
      colorRow.appendChild(makeFieldLabel('气泡颜色'))
      var colorInput = document.createElement('input')
      colorInput.type = 'color'
      colorInput.setAttribute('data-bubble-color-input', '')
      colorInput.style.cssText = 'width:40px;height:22px;border:none;background:none;padding:0;cursor:pointer'
      colorInput.value = effectiveBubbleHex()
      colorInput.disabled = !state.frost.enabled
      colorRow.appendChild(colorInput)
      var colorText = document.createElement('span')
      colorText.className = '__dshui-bubble-color-value'
      colorText.textContent = effectiveBubbleHex()
      colorText.style.cssText = 'min-width:60px;font-variant-numeric:tabular-nums;opacity:.85'
      colorRow.appendChild(colorText)
      var colorReset = document.createElement('button')
      colorReset.type = 'button'
      colorReset.textContent = '原色'
      setSwatch(colorReset, false)
      colorReset.setAttribute('data-bubble-color-reset', '')
      colorRow.appendChild(colorReset)
      colorInput.addEventListener('input', function (event) {
        event.stopPropagation()
        var next = bubbleColorValue(colorInput.value)
        if (!next) return
        state.frost.bubbleColor = next
        saveFrostSettings()
        revertBubbleColors()
        applyExtraFrostVars()
        if (colorText) colorText.textContent = effectiveBubbleHex()
      })
      colorReset.addEventListener('click', function (event) {
        event.stopPropagation()
        state.frost.bubbleColor = ''
        saveFrostSettings()
        applyExtraFrostVars()
        clearFrostSurface()
        markFrostSurfaces()
        colorInput.value = effectiveBubbleHex()
        if (colorText) colorText.textContent = effectiveBubbleHex()
      })
      frostSec.appendChild(colorRow)

      frostSec.appendChild(
        sliderRow({
          label: '光标模糊',
          attr: 'data-caret-blur-slider',
          valueClass: '__dshui-caret-blur-value',
          min: 0,
          max: CARET_BLUR_MAX,
          step: 0.5,
          getValue: function () { return state.caretBlur },
          onInput: function (next) { return setCaretBlur(next) },
          format: function (v) { return v + 'px' },
        }),
      )
    }

    // ── 底部提示与关闭 ───────────────────────────────────────────────────
    var footer = makeRow('justify-content:space-between;align-items:flex-end;gap:10px;padding-top:2px')
    var tips = document.createElement('div')
    tips.className = '__dshui-tips'
    tips.style.cssText = 'opacity:.6;font-size:11px;line-height:1.45;flex:1;min-width:0;text-align:left'
    tips.textContent =
      state.mode === 'multiply'
        ? '提示：纹理浓度建议 ≤0.5；点空白处可预览原图 2 秒。'
        : state.mode === 'backdrop'
          ? '提示：背景模式把图垫至最底；暗色主题自动换深色薄纱。'
          : '提示：当前为关闭状态；选择「静态 · 纹理 / 背景」即可启用。'
    footer.appendChild(tips)

    var close = document.createElement('button')
    close.type = 'button'
    close.textContent = '关闭面板'
    setSwatch(close, false)
    close.addEventListener('click', function (event) {
      event.stopPropagation()
      closeSwitcher()
    })
    footer.appendChild(close)
    box.appendChild(footer)

    // 面板自身的事件不冒泡给页面的点击判定
    ;['click', 'mousedown', 'pointerdown', 'keydown', 'input'].forEach(function (type) {
      box.addEventListener(type, function (event) {
        event.stopPropagation()
      })
    })

    // 这一次渲染已经消费掉「刚点过哪个 Ink Switch」的记录，清掉避免下次渲染误播
    state.pendingInk = null
    return box
  }

  /** 若面板开着，就地重建（保持打开、同步高亮与滑块值，并**重新贴回胶囊下方**）。 */
  function reRenderSwitcher() {
    if (!state.switcherEl) return
    var box = state.switcherEl
    var inkPend = state.pendingInk
    var next = renderSwitcher()
    if (box.parentNode) safe(function () {
      box.parentNode.replaceChild(next, box)
    })
    state.switcherEl = next
    // 关键：新建的面板节点自带默认坐标(12,52)，重建后必须重新贴回胶囊下方，
    // 否则每次操作（切模式 / 换图 / 开关毛玻璃）面板都会跳一下。
    placeSwitcher(next)
    // 分段透镜：若刚切换了选中项，新节点上的透镜从旧位置 FLIP 滑过来（重建后旧节点已消失）
    placeSegLenses(next)
    // 真实浏览器：在重建后的新节点上用参考仓库同款 WAAPI 补播 Ink 动效（整体缓动）；
    // 不支持的旧内核 / 单测桩保留 CSS data-ink-from 兜底路径。
    // 面板点击：新节点先带 data-ink-wait（旧状态外观 + 变浅），等 INK_TOGGLE_WAIT_MS 后再
    // 取消浅色 → 播放新状态动画（对齐官方开关「点击变浅 → 设置落定 → 取消浅色 → 样式改变」）。
    safe(function () {
      if (inkWaitTimer !== null) {
        clearTimeout(inkWaitTimer)
        inkWaitTimer = null
      }
      var waitBtn = null
      if (inkPend && inkPend.key) {
        try {
          waitBtn = next.querySelector('[data-dshui-ink="' + inkPend.key + '"][data-ink-wait]')
        } catch (err) {}
      }
      if (!waitBtn) {
        playPanelInkSwitch(next, inkPend)
        return
      }
      inkWaitTimer = setTimeout(function () {
        inkWaitTimer = null
        safe(function () {
          if (state.switcherEl !== next) return
          waitBtn.removeAttribute('data-ink-wait')
          // 取消浅色的同一拍再换文字标签（等待期保持旧标签，避免文字先变、开关还停在旧状态）
          safe(function () {
            var textEl = waitBtn.querySelector ? waitBtn.querySelector('.__dshui-ink-text') : null
            if (textEl && typeof textEl.__dshuiNextLabel === 'string') {
              textEl.textContent = textEl.__dshuiNextLabel
            }
          })
          playPanelInkSwitch(next, inkPend)
        })
      }, INK_TOGGLE_WAIT_MS)
    })
  }

  function toggleSwitcher() {
    // 开屏播放中：胶囊已隐藏，快捷键也不开面板（避免面板盖在开屏上又被静默移除）
    if (state.splashNode) return null
    // 背景淡出（点击背景后的 2 秒预览）还没结束时打开面板：先取消淡出，
    // 避免面板/毛玻璃抢修与淡出定时器互相打架（用户实测「点背景后立刻点胶囊卡死」）。
    if (state.restoreTimer !== null) {
      clearTimeout(state.restoreTimer)
      state.restoreTimer = null
      state.override = false
      safe(function () {
        if (state.layer) state.layer.classList.remove('is-faded')
      })
      refreshDiag()
    }
    if (state.switcherEl) {
      closeSwitcher()
      return null
    }
    var box = renderSwitcher()
    // 入场动效只在「首次打开」时挂一次：reRenderSwitcher() 重建面板时不会再挂，
    // 避免点一下按钮面板就重播一遍入场动画；总开关关闭 / 失焦时不挂。
    // 正常 = 三分区弹簧错峰上浮（从胶囊一侧落下）；轻量 = 纯 opacity 错峰淡入；减弱动态 = 90ms 纯淡入。
    if (motionEnterAllowed()) {
      safe(function () {
        box.classList.add('__dshui-enter')
        setTimeout(function () {
          safe(function () { box.classList.remove('__dshui-enter') })
        }, 900)
      })
    }
    ;(document.body || document.documentElement).appendChild(box)
    state.switcherEl = box
    placeSegLenses(box)
    bindSwitcherOutsideClose()
    applyPillPosition()
    updatePill()
    return box
  }

  var switcherOutsideCleanup = null
  function bindSwitcherOutsideClose() {
    if (switcherOutsideCleanup) return
    bindInkRecorder()
    safe(function () {
      var onOutside = function (event) {
        if (!state.switcherEl) return
        var target = event && event.target
        if (target && target.nodeType === 3) target = target.parentNode
        if (target && state.switcherEl.contains && state.switcherEl.contains(target)) return
        var pill = document.getElementById(PILL_ID)
        if (target && pill && pill.contains && pill.contains(target)) return
        closeSwitcher()
      }
      document.addEventListener('pointerdown', onOutside, true)
      switcherOutsideCleanup = function () {
        safe(function () {
          document.removeEventListener('pointerdown', onOutside, true)
        })
        switcherOutsideCleanup = null
      }
    })
  }

  function closeSwitcher() {
    if (switcherOutsideCleanup) switcherOutsideCleanup()
    if (inkWaitTimer !== null) {
      safe(function () {
        clearTimeout(inkWaitTimer)
      })
      inkWaitTimer = null
    }
    var box = state.switcherEl
    state.switcherEl = null
    if (box && box.parentNode) safe(function () {
      box.parentNode.removeChild(box)
    })
    updatePill()
  }

  // ── 常驻入口（位置由用户拖动决定，并记住）─────────────────────────────────
  /**
   * 胶囊配色跟主题走：浅色用 DSH token（保持原样）；深色强制深底浅字，
   * 避免暗色壁纸/半透明 token 导致胶囊里的字看不清。
   */
  function applyPillTheme() {
    safe(function () {
      var pill = document.getElementById(PILL_ID)
      if (!pill || !pill.style) return
      var dark = isDarkTheme()
      var frosted = state.mode !== 'off' && state.frost && state.frost.enabled
      if (dark) {
        pill.style.setProperty('color', '#f5f7fa')
        pill.style.setProperty('background', frosted ? 'rgba(17,18,20,.74)' : 'rgba(17,18,20,.88)')
        pill.style.setProperty('box-shadow', frosted ? 'inset 0 1px 0 rgba(255,255,255,.12), 0 2px 12px rgba(0,0,0,.45)' : '0 2px 12px rgba(0,0,0,.45)')
        pill.style.setProperty('border-color', state.switcherEl ? 'var(--dsw-alias-brand-primary, #4d6bfe)' : 'rgba(255,255,255,.18)')
        pill.style.setProperty('backdrop-filter', 'blur(12px) saturate(1.25)')
        pill.style.setProperty('-webkit-backdrop-filter', 'blur(12px) saturate(1.25)')
      } else {
        pill.style.setProperty('color', 'var(--dsw-alias-label-primary, #111)')
        pill.style.setProperty('background', frosted ? 'rgba(255,255,255,.72)' : 'var(--dsw-alias-bg-overlay, #fff)')
        pill.style.setProperty('box-shadow', frosted ? 'inset 0 1px 0 rgba(255,255,255,.85), 0 2px 12px rgba(15,23,42,.12)' : '0 2px 10px rgba(0,0,0,.18)')
        pill.style.setProperty('border-color', state.switcherEl ? 'var(--dsw-alias-brand-primary, #4d6bfe)' : (frosted ? 'rgba(255,255,255,.72)' : 'var(--dsw-alias-border-l1, rgba(0,0,0,.18))'))
        pill.style.setProperty('backdrop-filter', frosted ? 'blur(12px) saturate(1.25)' : 'none')
        pill.style.setProperty('-webkit-backdrop-filter', frosted ? 'blur(12px) saturate(1.25)' : 'none')
      }
    })
  }

  /**
   * 常驻小胶囊：点一下开关设置面板，并可**任意拖动**到用户喜欢的位置。
   * - 拖动位置存 localStorage（`__dshui.pill`），刷新/重启后保持；
   * - 默认位置 = v0.2.11 的行为：窗口左上角 (10, 10)；
   * - 拖动位移超过 4px 才算拖动，松手时不会误触发"点击开面板"；
   * - 即使模式是「关闭」也保留 —— 否则没有任何入口能再打开面板；
   * - 带 data-dshui-ignore，永远不会被当成"点背景"，也不拦页面事件；
   * - 只为 DSH 页面创建；URL 带 #dsniang-off 的应急开关下不创建。
   */
  var PILL_KEY = '__dshui.pill'
  var PILL_DEFAULT = { left: 10, top: 10 }
  var PILL_W = 96
  var PILL_H = 26
  var PILL_GAP = 42

  function pillLabel() {
    if (state.mode === 'multiply') return 'DSH UI · 静态 · 纹理'
    if (state.mode === 'backdrop') return 'DSH UI · 静态 · 背景'
    if (state.mode === 'overlay') return 'DSH UI · 正常'
    return 'DSH UI · 关闭'
  }

  /** 读回用户拖出来的位置（坏数据一律忽略）。 */
  function loadPillPosition() {
    var raw = safe(function () {
      return window.localStorage.getItem(PILL_KEY)
    }, null)
    if (!raw) return null
    var parsed = null
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      return null
    }
    if (!parsed || typeof parsed !== 'object') return null
    var left = Number(parsed.left)
    var top = Number(parsed.top)
    if (!isFinite(left) || !isFinite(top)) return null
    // 0.8.45：标题栏是窗口拖动区；旧存档若把胶囊存进标题栏，启动时自动拉出来。
    var safeTop = Math.max(top, (state.titlebarHeight || 40) + 4)
    return { left: left, top: safeTop }
  }

  /** 夹到视口内：拖不出屏幕，换窗口大小后也不会跑到屏幕外。 */
  function clampPill(left, top) {
    var vw = window.innerWidth || 1
    var vh = window.innerHeight || 1
    var w = safe(function () {
      var el = document.getElementById(PILL_ID)
      return el && el.offsetWidth
    }, 0)
    var h = safe(function () {
      var el = document.getElementById(PILL_ID)
      return el && el.offsetHeight
    }, 0)
    if (!w || w <= 0) w = PILL_W
    if (!h || h <= 0) h = PILL_H
    return {
      left: Math.max(0, Math.min(vw - w, Math.round(left))),
      top: Math.max(0, Math.min(vh - h, Math.round(top))),
    }
  }

  /** 把入口（以及打开时的面板）放到当前记录的位置。 */
  function applyPillPosition() {
    if (state.pillLeft === null || state.pillTop === null) {
      state.pillLeft = PILL_DEFAULT.left
      state.pillTop = PILL_DEFAULT.top
    }
    var pos = clampPill(state.pillLeft, state.pillTop)
    state.pillLeft = pos.left
    state.pillTop = pos.top
    safe(function () {
      var pill = document.getElementById(PILL_ID)
      if (pill) {
        pill.style.setProperty('left', pos.left + 'px')
        pill.style.setProperty('top', pos.top + 'px')
      }
    })
    placeSwitcher(state.switcherEl)
  }

  /**
   * 把面板贴到胶囊正下方，并夹进视口。
   *
   * **必须在面板已经插进 DOM 之后调用**（要量它自己的宽高）；另外，
   * `reRenderSwitcher()` 重建面板后一定要再调一次 —— 新节点会带着
   * `renderSwitcher()` 里的默认 left/top(12,52) 出生，不重新贴回去就会出现
   * "一操作面板就乱窜"（跳回左上角，随后又被别的路径贴回胶囊下方）。
   */
  function placeSwitcher(box) {
    if (!box) return
    if (state.pillLeft === null || state.pillTop === null) {
      state.pillLeft = PILL_DEFAULT.left
      state.pillTop = PILL_DEFAULT.top
    }
    var pos = clampPill(state.pillLeft, state.pillTop)
    var rect = safe(function () {
      return box.getBoundingClientRect()
    }, null)
    var vw = window.innerWidth || 0
    var vh = window.innerHeight || 0
    var left = pos.left
    var top = pos.top + PILL_GAP
    // 贴边时把面板夹回视口内，别跑到屏幕外面去。
    // 只在量到的尺寸"确实小于视口"时才夹 —— 这样极简 DOM 桩里 fixed 元素返回的
    // 视口尺寸盒子不会误触发，真实浏览器里面板（几百像素）照常受保护。
    if (rect && rect.width > 0 && vw > 0 && rect.width < vw && left + rect.width > vw - 8) {
      left = Math.max(8, vw - rect.width - 8)
    }
    if (rect && rect.height > 0 && vh > 0 && rect.height < vh && top + rect.height > vh - 8) {
      top = Math.max(8, vh - rect.height - 8)
    }
    safe(function () {
      box.style.setProperty('left', Math.round(left) + 'px')
      box.style.setProperty('top', Math.round(top) + 'px')
      if (vh > 0) box.style.setProperty('max-height', Math.max(220, vh - Math.round(top) - 10) + 'px')
    })
  }

  function savePillPosition() {
    safe(function () {
      window.localStorage.setItem(PILL_KEY, JSON.stringify({ left: state.pillLeft, top: state.pillTop }))
    })
  }

  function watchPillPlacement() {
    if (state._pillWatched) return
    state._pillWatched = true
    safe(function () {
      var timer = null
      window.addEventListener('resize', function () {
        if (timer !== null) clearTimeout(timer)
        timer = setTimeout(function () {
          timer = null
          applyPillPosition()
        }, 120)
      })
    })
  }

  function renderPill() {
    var pill = document.createElement('button')
    pill.type = 'button'
    pill.id = PILL_ID
    pill.setAttribute('data-dshui-ignore', '')
    pill.title = 'DSH UI Beautify：点击开关面板，按住可拖动位置'
    pill.style.cssText = [
      'position:fixed',
      'left:' + PILL_DEFAULT.left + 'px',
      'top:' + PILL_DEFAULT.top + 'px',
      'z-index:' + LAYER_Z.ownGui,
      'display:inline-flex',
      'align-items:center',
      'gap:6px',
      'padding:4px 10px',
      'border-radius:999px',
      'border:1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.18))',
      'background:var(--dsw-alias-bg-overlay, #fff)',
      'color:var(--dsw-alias-label-primary, #111)',
      'font:12px/1.6 system-ui,sans-serif',
      'cursor:grab',
      'touch-action:none',
      'user-select:none',
      'box-shadow:0 2px 10px rgba(0,0,0,.18)',
      'transition:background-color 320ms var(--dshui-ease,ease),color 320ms var(--dshui-ease,ease),border-color 320ms var(--dshui-ease,ease),box-shadow 320ms var(--dshui-ease,ease),opacity var(--dshui-press-ms,45ms) var(--dshui-press-ease,ease)',
      'opacity:.94',
    ].join(';')

    var dot = document.createElement('span')
    dot.className = '__dshui-pill-dot'
    dot.style.cssText =
      'width:8px;height:8px;border-radius:50%;flex:none;background:var(--dsw-alias-brand-primary, #4d6bfe)'
    pill.appendChild(dot)

    var text = document.createElement('span')
    text.className = '__dshui-pill-text'
    text.textContent = pillLabel()
    pill.appendChild(text)

    // 拖动：pointerdown 起手，位移超过 4px 才算拖动（避免误触开面板）
    pill.addEventListener('pointerdown', function (event) {
      if (event.button !== undefined && event.button > 0) return
      if (event.stopPropagation) event.stopPropagation()
      var start = {
        x: event.clientX || 0,
        y: event.clientY || 0,
        left: state.pillLeft === null ? PILL_DEFAULT.left : state.pillLeft,
        top: state.pillTop === null ? PILL_DEFAULT.top : state.pillTop,
        moved: false,
      }
      state.pillDrag = start
      safe(function () {
        if (pill.setPointerCapture && event.pointerId !== undefined) pill.setPointerCapture(event.pointerId)
      })
      var onMove = function (moveEvent) {
        if (state.pillDrag !== start) return
        var dx = (moveEvent.clientX || 0) - start.x
        var dy = (moveEvent.clientY || 0) - start.y
        if (!start.moved && Math.abs(dx) + Math.abs(dy) < 4) return
        start.moved = true
        state.pillLeft = start.left + dx
        state.pillTop = start.top + dy
        var minTop = (state.titlebarHeight || 0) + 4
        if (state.pillTop < minTop) state.pillTop = minTop
        applyPillPosition()
      }
      var onUp = function () {
        safe(function () {
          document.removeEventListener('pointermove', onMove, true)
          document.removeEventListener('pointerup', onUp, true)
          document.removeEventListener('pointercancel', onUp, true)
        })
        if (state.pillDrag === start) {
          if (start.moved) {
            state.pillMoved = true // 让紧随其后的 click 不当作"点击"
            savePillPosition()
          }
          state.pillDrag = null
        }
      }
      safe(function () {
        document.addEventListener('pointermove', onMove, true)
        document.addEventListener('pointerup', onUp, true)
        document.addEventListener('pointercancel', onUp, true)
      })
    })

    pill.addEventListener('click', function (event) {
      event.stopPropagation()
      if (state.pillMoved) {
        state.pillMoved = false
        return // 刚拖动过，不算点击
      }
      toggleSwitcher()
    })
    ;['mousedown', 'keydown'].forEach(function (type) {
      pill.addEventListener(type, function (event) {
        event.stopPropagation()
      })
    })
    return pill
  }

  /* ── 方块光标（风格化）：把原生 caret 换成命令提示符式闪烁小方格 ──────────
   * DSH 输入区是 Lexical 的 contenteditable（div[data-composer-input]），
   * 浏览器原生选区可以直接量出光标矩形；量不到就回退到输入区左上角。
   * 只创建一个 fixed 覆盖层（pointer-events:none），不碰输入区任何布局/样式。
   */
  var caretBound = false
  var caretTimer = null
  var caretWatchTimer = null
  function caretStyleActive() {
    return state.installed && state.mode !== 'off' && !!document.getElementById(STYLE_ID)
  }
  function caretHost() {
    var el = document.activeElement
    if (!el || typeof el.closest !== 'function') return null
    return el.closest('[data-composer-input]')
  }
  function caretHide() {
    var node = document.getElementById(CARET_ID)
    if (node) node.style.display = 'none'
  }
  function caretShowAt(left, top, height) {
    var node = document.getElementById(CARET_ID)
    if (!node) {
      node = document.createElement('div')
      node.id = CARET_ID
      node.setAttribute('aria-hidden', 'true')
      ;(document.body || document.documentElement).appendChild(node)
    }
    node.style.left = Math.round(left) + 'px'
    node.style.top = Math.round(top) + 'px'
    node.style.height = Math.max(12, Math.round(height || 18)) + 'px'
    node.style.display = 'block'
  }
  function caretUpdate() {
    caretTimer = null
    if (!caretStyleActive()) { caretHide(); return }
    var host = caretHost()
    if (!host) { caretHide(); return }
    var sel = null
    try { sel = window.getSelection ? window.getSelection() : null } catch (err) { sel = null }
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) { caretHide(); return }
    var range = null
    try { range = sel.getRangeAt(0) } catch (err) { range = null }
    if (!range) { caretHide(); return }
    var container = range.startContainer
    var inside = container === host || (host.contains && host.contains(container))
    if (!inside) { caretHide(); return }
    var rect = null
    try { rect = range.getBoundingClientRect() } catch (err) { rect = null }
    var height = rect && rect.height ? rect.height : 18
    if (!rect || (!rect.height && !rect.width)) {
      // 空内容 / 选区塌陷到容器本身：回退到输入区左上角（+ 一点内边距）
      var box = safe(function () { return host.getBoundingClientRect() }, null)
      if (!box) { caretHide(); return }
      rect = { left: box.left + 8, top: box.top + 8, height: height }
    }
    caretShowAt(rect.left, rect.top, height)
  }
  function caretSchedule() {
    if (caretTimer !== null) return
    caretTimer = setTimeout(function () { safe(caretUpdate) }, 0)
  }
  function caretWatchdog() {
    if (!caretBound) return
    if (!caretStyleActive()) return
    safe(function () {
      if (!document.body) return
      if (!document.body.classList.contains('__dshui-caret-on')) document.body.classList.add('__dshui-caret-on')
      var node = document.getElementById(CARET_ID)
      if (!node) {
        node = document.createElement('div')
        node.id = CARET_ID
        node.setAttribute('aria-hidden', 'true')
        node.style.display = 'none'
        ;(document.body || document.documentElement).appendChild(node)
      }
    })
    safe(caretSchedule)
  }
  function startCaretWatchdog() {
    if (caretWatchTimer !== null) return
    caretWatchTimer = setInterval(function () { safe(caretWatchdog) }, 900)
  }
  function stopCaretWatchdog() {
    if (caretWatchTimer !== null) { clearInterval(caretWatchTimer); caretWatchTimer = null }
  }
  function bindCaretOverlay() {
    if (caretBound) return
    var supported = false
    try { supported = !!(window.getSelection && document.activeElement !== undefined) } catch (err) { supported = false }
    if (!supported) return
    caretBound = true
    safe(function () { if (document.body) document.body.classList.add('__dshui-caret-on') })
    var events = ['keyup', 'keydown', 'mouseup', 'input', 'click', 'focusin', 'focusout', 'compositionend']
    safe(function () {
      var types = events
      for (var k = 0; k < types.length; k++) document.addEventListener(types[k], caretSchedule, true)
      document.addEventListener('selectionchange', caretSchedule, true)
      window.addEventListener('scroll', caretSchedule, true)
      window.addEventListener('resize', caretSchedule, true)
    })
    safe(caretSchedule)
    startCaretWatchdog()
  }
  function unbindCaretOverlay() {
    if (!caretBound) return
    caretBound = false
    stopCaretWatchdog()
    safe(function () { if (document.body) document.body.classList.remove('__dshui-caret-on') })
    safe(function () {
      var events = ['keyup', 'keydown', 'mouseup', 'input', 'click', 'focusin', 'focusout', 'compositionend']
      for (var i = 0; i < events.length; i++) document.removeEventListener(events[i], caretSchedule, true)
      document.removeEventListener('selectionchange', caretSchedule, true)
      window.removeEventListener('scroll', caretSchedule, true)
      window.removeEventListener('resize', caretSchedule, true)
    })
    if (caretTimer !== null) { clearTimeout(caretTimer); caretTimer = null }
    safe(function () {
      var node = document.getElementById(CARET_ID)
      if (node && node.parentNode) node.parentNode.removeChild(node)
    })
  }

  function ensurePill() {
    if (!isDshPage()) return null
    var existing = safe(function () {
      return document.getElementById(PILL_ID)
    }, null)
    if (existing) {
      applyPillPosition()
      return existing
    }
    var pill = renderPill()
    ;(document.body || document.documentElement).appendChild(pill)
    safe(applyPillTheme)
    applyPillPosition()
    watchPillPlacement()
    safe(syncGuiUnderSplash)
    return pill
  }

  function updatePill() {
    safe(function () {
      var pill = document.getElementById(PILL_ID)
      if (!pill) return
      var text = pill.querySelector('.__dshui-pill-text')
      if (text) text.textContent = pillLabel()
      var open = !!state.switcherEl
      pill.style.setProperty(
        'border-color',
        open ? 'var(--dsw-alias-brand-primary, #4d6bfe)' : 'var(--dsw-alias-border-l1, rgba(0,0,0,.18))',
      )
      var dot = pill.querySelector('.__dshui-pill-dot')
      if (dot)
        dot.style.setProperty(
          'opacity',
          state.mode === 'multiply' || state.mode === 'backdrop' ? '1' : '.35',
        )
    })
  }

  function removePill() {
    safe(function () {
      var pill = document.getElementById(PILL_ID)
      if (pill && pill.parentNode) pill.parentNode.removeChild(pill)
    })
  }

  /**
   * 键盘快捷键（面板入口已改为左上角 GUI，快捷键保留为后背手段）：
   *   Ctrl+Shift+Alt+D  打开/关闭「切换器」（后备用）
   *   Ctrl+Shift+Alt+1  关闭（off）
   *   Ctrl+Shift+Alt+2  纹理（multiply）
   *   Ctrl+Shift+Alt+I  完整诊断
   */
  // 0.8.22：1=关闭，2=静态·纹理，3=动态（开发中）
  var HOTKEY_MODES = { '1': 'off', '2': 'multiply' }

  function onKeyDown(event) {
    if (!event || !event.ctrlKey || !event.shiftKey || !event.altKey) return
    var key = String(event.key || '')
    var mode = HOTKEY_MODES[key]
    var isSwitcher = key === 'D' || key === 'd'
    var isDiag = key === 'I' || key === 'i'
    var isMotion = key === 'M' || key === 'm'
    if (!isSwitcher && !isDiag && !isMotion && !mode) return
    safe(function () {
      event.preventDefault()
      event.stopPropagation()
    })
    if (mode) {
      if (mode === 'off') applyGroup('off')
      else applyGroup('static', mode)
      return
    }
    if (isDiag) {
      toggleDiag()
      return
    }
    if (isMotion) {
      state.motion.enabled = !state.motion.enabled
      saveMotionSettings()
      syncMotionClass()
      if (state.switcherEl) reRenderSwitcher()
      refreshDiag()
      return
    }
    toggleSwitcher()
  }

  // ── 启动 ──────────────────────────────────────────────────────────────────
  /**
   * 向宿主问当前背景图。
   * @param {string|null} [imgName] 指定要哪张图（白名单文件名或短名）；省略用默认图
   */
  function fetchStatus(imgName, options) {
    var url = STATUS_URL
    var query = []
    // 首装深色时，宿主看不到浏览器里的主题，只会给默认浅色图；
    // 把当前主题一起带上，宿主就能直接返回暗夜图（显式 img 仍然优先）。
    query.push('theme=' + (isDarkTheme() ? 'dark' : 'light'))
    var res = effectiveWallpaperRes()
    if (res === '1080' || res === '1440') query.push('res=' + res)
    if (imgName) query.push('img=' + encodeURIComponent(imgName))
    if (query.length) url += (url.indexOf('?') === -1 ? '?' : '&') + query.join('&')
    return safe(
      function () {
        return fetch(url, { credentials: 'same-origin', cache: 'no-store' })
          .then(function (response) {
            return response.ok ? response.json() : null
          })
          .then(function (payload) {
            if (options && options.deferCommit) return payload
            if (payload && Array.isArray(payload.images)) {
              state.images = payload.images
            }
            if (payload && Array.isArray(payload.darkImages)) {
              state.darkImages = payload.darkImages
              // 首装/重载时序：暗色候选晚到且当前是深色，必须再同步一次。
              if (isDarkTheme() && state.darkImages.length) {
                setTimeout(function () { safe(function () { syncThemeImage(true) }) }, 80)
              }
            }
            if (payload && typeof payload.user === 'string') state.userName = payload.user
            if (payload && payload.ok && typeof payload.url === 'string') {
              state.source = payload.source || null
              state.bgUrl = payload.url
              state.imageName = payload.file || null
              // 偏好自愈：宿主实际给的是哪张，就记哪张。这样某张图被下架/改名后，
              // 旧的偏好不会一直指向不存在的图（否则每次启动都要回落一次）。
              if (!(options && options.noPersist) && payload.file && payload.file !== readImage()) writeImage(payload.file)
            } else if (payload && payload.ok === false) {
              // 宿主明确说图不可用：把原因记下来（层照挂，退回默认路径）。
              state.lastError = '背景图不可用: ' + String(payload.error || '未知原因')
            }
            return payload
          })
          .catch(function (err) {
            if (!(options && options.deferCommit)) state.lastError = '状态接口失败: ' + ((err && err.message) || err)
            return null
          })
      },
      Promise.resolve(null),
    )
  }

  /**
   * 切换背景图（不刷新页面）：**交叉淡化** —— 旧图冻结在第一层内联、第二层放新图
   * 从 0 淡入、旧图同步淡出，全程两张图都在场，不经过空白；淡完把新图固化到第一层、
   * 撤掉第二层。
   *
   * 这里**不调用 installStyle()**：图片 URL 走内联样式，样式表保持静态 ——
   * 改写样式表会让浏览器重建合成层，带 mix-blend-mode 的图层可能有一帧"没混合"，
   * 90% 白的图就会整屏闪一下白光。
   * @returns {Promise<string>} 结果说明
   */
  function setImage(name, options) {
    var seq = (state.imageSwitchSeq = (state.imageSwitchSeq || 0) + 1)
    var oldBg = state.bgUrl
    return fetchStatus(name || null, Object.assign({}, options || {}, { deferCommit: true })).then(function (payload) {
      if (seq !== state.imageSwitchSeq) return '背景图 = ' + String(state.imageName)
      if (!payload || payload.ok === false) {
        state.lastError = '背景图不可用: ' + String((payload && payload.error) || '未知原因')
        return '切图失败：' + String((payload && payload.error) || '未知原因')
      }
      // 只有最新序列才能提交候选、来源、URL 和持久偏好；旧请求的副作用在此处丢弃。
      if (Array.isArray(payload.images)) state.images = payload.images
      if (Array.isArray(payload.darkImages)) state.darkImages = payload.darkImages
      if (typeof payload.user === 'string') state.userName = payload.user
      state.source = payload.source || null
      state.bgUrl = payload.url
      state.imageName = payload.file || null
      if (!(options && options.noPersist)) writeImage(payload.file || null)
      state.imageName = payload.file || null
      if (!state.layer || state.mode === 'off') {
        // 层还没挂：新图会在挂层时（applyModeToLayer）直接生效，不需要动样式表
        refreshDiag()
        return '背景图 = ' + String(state.imageName)
      }
      // ① 旧图冻结到第一层内联：优先保留第一层正在画的背景（含薄纱），
      //    防止上次交叉淡化尚未收尾时把错误 URL 写回第一层造成闪烁；
      //    仅在第一层尚未画过图时才用 oldBg 兜底。
      logSwitch('freeze-old')
      safe(function () {
        var cur = state.layer.style.getPropertyValue('background-image')
        var staleL2 = document.getElementById(LAYER2_ID)
        if (staleL2) {
          var l2Bg = staleL2.style.getPropertyValue('background-image')
          var l2Op = parseFloat(staleL2.style.getPropertyValue('opacity'))
          if (l2Bg && l2Bg !== 'none' && isFinite(l2Op) && l2Op >= 0.05) {
            state.layer.style.setProperty('background-image', l2Bg)
            cur = l2Bg
          }
          cancelLayerTween(staleL2)
          if (staleL2.parentNode) staleL2.parentNode.removeChild(staleL2)
        }
        if ((!cur || cur === 'none') && oldBg) {
          var frozen = 'url("' + oldBg + '")'
          state.layer.style.setProperty('background-image', frozen)
        }
      })
      // ② 新图**加载完成**后再开始交叉淡化：否则淡化期间第二层是空的，
      //    淡完图才加载出来 → 整屏突然弹出。缓存命中几乎无感。
      traceSwitchFrames(1500)
      crossFadeWhenReady(state.layer, options, seq)
      refreshDiag()
      return '背景图 = ' + String(state.imageName)
    })
  }

  /**
   * 换图流程的时间线（诊断用）：记录每一步的时刻，万一还闪，可以据此判断
   * 闪光落在"淡入开始前/淡化中/固化后"哪一段。
   */
  function logSwitch(stage) {
    safe(function () {
      state.switchLog.push({ t: Date.now(), stage: stage, mode: state.mode })
      if (state.switchLog.length > 10) state.switchLog.shift()
    })
  }

  /**
   * 换图期间逐帧记录图层状态（诊断用，约 1.2 秒 × 16ms）。
   *
   * 用途：万一闪光还在，这份记录能一刀切开两种可能 ——
   *   · 记录里出现"某帧主层不在 DOM / 浓度为 0" → 是我们样式的问题，按记录修；
   *   · 记录完全平滑、用户却仍看到闪 → 说明是合成器层面的空帧（我们控制不了的那层），
   *     接下来就该往"减少合成负担"的方向改，而不是继续改逻辑。
   */
  function traceSwitchFrames(durationMs) {
    var frames = []
    var startedAt = Date.now()
    var step = function () {
      var layer = state.layer
      frames.push({
        t: Date.now() - startedAt,
        main: !!layer && !!layer.parentNode,
        opacity: layer ? String(layer.style.getPropertyValue('opacity')).slice(0, 8) : null,
        l2: !!safe(function () {
          return document.getElementById(LAYER2_ID)
        }, null),
      })
      if (Date.now() - startedAt < durationMs) {
        safe(function () {
          return setTimeout(step, FADE_STEP_MS)
        }, null)
        return
      }
      state.switchTrace = frames.slice(-80)
    }
    safe(step)
  }

  /** 等新图解码完成再交叉淡化；桩环境没有 Image，直接开始。 */
  function crossFadeWhenReady(layer1, options, seq) {
    var newUrl = state.bgUrl
    var staleCheck = function () {
      if (seq !== undefined && seq !== state.imageSwitchSeq) return true
      if (state.mode === 'off' || state.fadingOut || !state.layer || state.layer !== layer1) return true
      return false
    }
    var img = null
    try {
      img = new Image()
    } catch (err) {
      img = null
    }
    if (!img) {
      if (!staleCheck()) crossFadeImage(layer1, options)
      return
    }
    var started = false
    var go = function () {
      if (started) return
      started = true
      if (staleCheck()) return
      logSwitch('img-ready')
      crossFadeImage(layer1, options)
    }
    try {
      img.onload = go
      img.onerror = go
      img.src = newUrl
    } catch (err) {
      go()
    }
    // 兜底：onload/onerror 都没来（罕见）时，等图真正解码完成再开始；
    // 没加载完就再等一秒 —— 宁可晚一点开始，也不能在图加载一半时闪出来。
    var fallback = function () {
      if (started || staleCheck()) return
      var loaded = false
      try {
        loaded = !!(img.complete && img.naturalWidth > 0)
      } catch (err) {}
      if (loaded) {
        go()
        return
      }
      setTimeout(fallback, 1000)
    }
    setTimeout(fallback, 1000)
  }

  /** 旧图淡出 + 新图淡入，完成后固化到第一层。 */
  function crossFadeImage(layer1, options) {
    if (!layer1 || !layer1.parentNode || state.mode === 'off' || state.fadingOut) return
    var themeSwitch = !!(options && options.themeSwitch)
    var fromTheme = (options && options.fromTheme) || state.themeKey
    var toTheme = (options && options.toTheme) || state.themeKey
    logSwitch('fade-start')
    var target = layerOpacityTarget()
    var layer1Start = parseFloat(safe(function () { return layer1.style.getPropertyValue('opacity') }, ''))
    if (!isFinite(layer1Start) || layer1Start <= 0) layer1Start = target
    // 上次交叉淡化没走完的残留第二层先撤掉
    var stale = safe(function () {
      return document.getElementById(LAYER2_ID)
    }, null)
    if (stale) {
      cancelLayerTween(stale)
      safe(function () {
        if (stale.parentNode) stale.parentNode.removeChild(stale)
      })
    }
    cancelLayerTween(layer1)
    var layer2 = safe(function () {
      return document.createElement('div')
    }, null)
    if (!layer2) return
    layer2.id = LAYER2_ID
    layer2.setAttribute('aria-hidden', 'true')
    safe(function () {
      layer2.setAttribute('data-mode', state.mode)
      // 用与第一层完全相同的叠层写法（含白色薄纱），避免交叉淡化时两图层观感不一致
      layer2.style.setProperty('background-image', backgroundImageValue())
      layer2.style.setProperty('opacity', '0')
      if (themeSwitch) {
        // 交叉淡化期间钉住新旧图层各自的混合模式：
        // 深色旧图继续 lighten、浅色旧图继续 multiply，避免切主题瞬间被 CSS 规则翻转。
        layer1.style.setProperty('mix-blend-mode', themeBlendFor(fromTheme, state.mode))
        layer2.style.setProperty('mix-blend-mode', themeBlendFor(toTheme, state.mode))
      }
      layer1.parentNode.appendChild(layer2)
    })
    // 旧图层淡出后钉在 0；等两个补间都走完，视觉 = 新图 0.35 在上 + 旧图 0 在下。
    //
    // 收尾**角色互换**（v0.2.25，关键）：不做"改第一层的位图 + 删第二层"——
    // 改全屏 4K 位图会触发重新栅格化，若这一帧新位图还没就绪而第二层已被删，
    // 就会出现"没有任何背景可画"的一帧：整屏背景消失一下（用户看到的就是白光）。
    // 现在改成把第二层直接扶正为主层（它从淡化开始就一直画着新图，位图不变），
    // 只摘掉已经透明到 0 的旧层 —— 收尾这一步不碰任何位图，不产生空帧。
    var pending = themeSwitch ? 1 : 2
    var finishOne = function () {
      pending--
      if (pending > 0) return
      if (state.mode === 'off' || state.fadingOut) return
      logSwitch('fade-end')
      safe(function () {
        layer2.id = LAYER_ID
        layer2.setAttribute('data-mode', state.mode)
        layer2.style.setProperty('opacity', String(target))
        layer2.style.removeProperty('transition')
        // 收尾把内联混合模式交还 CSS（之后主题切换由 body[data-ds-dark-theme] 规则接管）
        layer2.style.removeProperty('mix-blend-mode')
        state.layer = layer2
        if (layer1.parentNode) layer1.parentNode.removeChild(layer1)
      })
      refreshDiag()
    }
    tweenLayerOpacity(layer1, layer1Start, 0, FADE_MS, finishOne)
    tweenLayerOpacity(layer2, 0, target, FADE_MS, finishOne)
  }

  /**
   * 唯一的启用条件：这是 DSH 页面（存在 #root）。
   * 不看有没有输入框、不做探测式修改 —— 所以 v0.2 里不存在
   * 「找不到目标就放弃」这条路径，最坏也只是图被内容挡住/看不见。
   */
  function isDshPage() {
    return !!safe(function () {
      return document.getElementById('root')
    }, null)
  }

  /**
   * URL 上的应急/预览开关（刷新即生效、会写入偏好）：
   *   ?dsniang=overlay | multiply | luminosity | off
   *   ?dsniang=0.15      → 只改当前模式的浓度
   *   ?scrim=0.25        → 在图上叠一层白色薄纱，压低对比度
   */
  function readUrlOverrides() {
    var href = String(safe(function () { return window.location.href || '' }, '') || '')
    var hashAt = href.indexOf('#')
    if (hashAt >= 0) href = href.slice(0, hashAt)
    var qAt = href.indexOf('?')
    var query = qAt >= 0 ? href.slice(qAt + 1) : ''
    if (!query) return null
    var params = {}
    var parts = query.split('&')
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=')
      if (eq > 0) {
        try { params[parts[i].slice(0, eq)] = decodeURIComponent(parts[i].slice(eq + 1)) }
        catch (err) { /* malformed query value must not abort plugin startup */ }
      }
    }
    var out = {}
    var modeParam = params.dshui !== undefined ? params.dshui : params.dsniang
    if (modeParam !== undefined) out.mode = modeParam
    if (params.scrim !== undefined) out.scrim = Number(params.scrim)
    if (params.img !== undefined) out.image = params.img
    return out.mode !== undefined || out.scrim !== undefined || out.image !== undefined ? out : null
  }

  // ── 宽度记忆与气泡视口恢复 ───────────────────────────────────────────────
  var DSH_WIDTH_PREF_KEY = 'dsh.conversation.contentWidth'
  function readDshWidthPref() {
    var raw = safe(function () { return window.localStorage.getItem(DSH_WIDTH_PREF_KEY) }, null)
    var n = raw === null ? NaN : Number(raw)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  var BUBBLE_NODE_SELECTOR = '[data-message-bubble],[class*="bubble"],[class*="Bubble"]'
  function isBubbleWrapper(el) {
    if (!el) return false
    return !!safe(function () {
      if (/bubbleWidth/i.test(String(el.className || ''))) return true
      return el.querySelector(BUBBLE_NODE_SELECTOR) !== null
    }, false)
  }
  function leafBubbleOf(node) {
    if (!node) return null
    return safe(function () {
      if (node.matches && node.matches(BUBBLE_NODE_SELECTOR) && !isBubbleWrapper(node)) return node
      var all = node.querySelectorAll ? node.querySelectorAll(BUBBLE_NODE_SELECTOR) : []
      for (var i = 0; i < all.length; i++) {
        if (!isBubbleWrapper(all[i])) return all[i]
      }
      return null
    }, null)
  }
  function restoreViewportBubbles() {
    if (!frostActive()) return
    var vw = window.innerWidth || 0
    var vh = window.innerHeight || 0
    if (!vw || !vh) return
    var points = [
      [Math.round(vw / 2), Math.round(vh * 0.22)],
      [Math.round(vw / 2), Math.round(vh * 0.38)],
      [Math.round(vw / 2), Math.round(vh * 0.54)],
      [Math.round(vw / 2), Math.round(vh * 0.70)],
      [Math.round(vw / 2), Math.round(vh * 0.84)],
      [Math.round(vw * 0.35), Math.round(vh * 0.35)],
      [Math.round(vw * 0.65), Math.round(vh * 0.35)],
      [Math.round(vw * 0.35), Math.round(vh * 0.65)],
      [Math.round(vw * 0.65), Math.round(vh * 0.65)],
    ]
    for (var p = 0; p < points.length; p++) {
      var hits = safe(function () {
        return document.elementsFromPoint ? document.elementsFromPoint(points[p][0], points[p][1]) : []
      }, [])
      for (var i = 0; i < hits.length; i++) {
        var raw = safe(function () {
          return hits[i].closest && hits[i].closest(BUBBLE_NODE_SELECTOR)
        }, null)
        var b = raw && isBubbleWrapper(raw) ? leafBubbleOf(raw) : raw
        if (!b || isOurNode(b) || isBubbleWrapper(b) || b.classList.contains(FROST_SURFACE_CLASS)) continue
        if (!safe(function () { return isUserMessage(b) }, false)) continue
        b.classList.add(FROST_SURFACE_CLASS)
        safe(function () { markBubbleColors([b]) })
        if (bubbleKeepSet) bubbleKeepSet.add(b)
        releaseBubbleLater(b)
        break
      }
    }
    // 命中点没扫到时，用语义节点补一遍；只查用户消息，不做全量气泡扫描。
    // 注意：回答问题（QuestionReplyBubble）会在内层圆角气泡外再包一层 .BfLV8a_bubbleWidth，
    // 必须选中最内层真实气泡，避免把外层方形定宽框糊成方块背景。
    var visibleUsers = safe(function () {
      return document.querySelectorAll('[data-chat-flow-kind="user"],[data-role="user"],[data-author="user"]')
    }, [])
    for (var u = 0; u < visibleUsers.length && u < 200; u++) {
      var ub = leafBubbleOf(visibleUsers[u])
      if (!ub || isOurNode(ub) || ub.classList.contains(FROST_SURFACE_CLASS)) continue
      if (!bubbleVisibleNow(ub)) continue
      ub.classList.add(FROST_SURFACE_CLASS)
      safe(function () { markBubbleColors([ub]) })
      if (bubbleKeepSet) bubbleKeepSet.add(ub)
      releaseBubbleLater(ub)
    }

  }

  function resolveChatWidthValue(column, pref) {
    // 与 DSH 0.3.0-rc.5 保持一致：偏好钳制到 [640, max(640, column - 176)]。
    if (!column || column < 240 || pref === null) return null
    var min = 640
    var max = Math.max(640, column - 176)
    return Math.min(Math.max(Math.round(pref), min), max)
  }

  function applyRememberedChatWidth(force) {
    return safe(function () {
      if (state.disposed) return
      if (document.querySelector('[data-width-handle][data-dragging]')) return
      var body = document.querySelector('[class*="an3WzG_body"],[class*="wSkVaW_body"]')
      if (!body) return
      if (state.sendSlotResizeObserver && state.observedWidthBody !== body) {
        try {
          if (state.observedWidthBody && state.sendSlotResizeObserver.unobserve) {
            state.sendSlotResizeObserver.unobserve(state.observedWidthBody)
          }
        } catch (err) {}
        try {
          state.sendSlotResizeObserver.observe(body)
        } catch (err2) {}
        state.observedWidthBody = body
      }
      // 0.3.0-rc.2 起 --dsh-chat-user-width 声明了 @property { inherits: false }，必须直接写到 .an3WzG_body 上。
      var target = body
      if (body.parentElement && body.parentElement !== body && body.parentElement.style) {
        safe(function () { body.parentElement.style.removeProperty('--dsh-chat-user-width') })
      }
      if (!target || !target.style) return
      var pref = readDshWidthPref()
      var column = body.offsetWidth || 0
      if (pref === null) {
        if (!state.widthHydrated || state.lastWidthTarget !== target) {
          target.style.removeProperty('--dsh-chat-user-width')
          state.lastWidthTarget = target
          state.lastWidthCol = column
          state.widthHydrated = true
        }
        return
      }
      var next = resolveChatWidthValue(column, pref)
      if (next === null) return
      var val = next + 'px'
      if (
        !force &&
        state.widthHydrated &&
        state.lastWidthTarget === target &&
        state.lastWidthCol === column &&
        target.style.getPropertyValue('--dsh-chat-user-width') === val
      ) {
        return
      }
      target.style.setProperty('--dsh-chat-user-width', val)
      state.lastWidthTarget = target
      state.lastWidthCol = column
      state.widthHydrated = true
    })
  }

  function restoreChatWidthOnce() {
    applyRememberedChatWidth(true)
  }

  function syncChatWidthMemory() {
    // 切换会话或重建对话容器时：重置水合状态并重绑 ResizeObserver，按最新列宽恢复记忆宽度（绝不删 >920 档位）。
    var sessionEl = safe(function () {
      return currentTranscript() || document.querySelector('[class*="an3WzG_body"],[class*="wSkVaW_body"]')
    }, null)
    if (sessionEl && state.lastSessionEl && sessionEl !== state.lastSessionEl) {
      state.widthHydrated = false
      clearLowMemoryState()
      if (bubbleKeepSet) bubbleKeepSet.clear()
      setTimeout(restoreChatWidthOnce, 100)
    }
    if (sessionEl) state.lastSessionEl = sessionEl
    applyRememberedChatWidth(false)
  }

  var COMPOSER_PLACEHOLDER_TEXT = '对话或创建任务 \\\\ “/” 调用指令，“@” 引用文件或会话 \\\\ 单击“Enter”发送，双击“Esc”终止'

  function shouldRewritePlaceholder(text) {
    var s = String(text || '')
    if (!s || s === COMPOSER_PLACEHOLDER_TEXT) return false
    return (s.indexOf('发消息或创建任务') !== -1 || s.indexOf('描述你想要构建的内容') !== -1) && s.indexOf('/ 调用指令') !== -1
  }

  var placeholderLeafMap = typeof WeakMap === 'function' ? new WeakMap() : null

  /**
   * 找占位提示容器里的真正文字叶子（Text 节点或无子节点的叶子元素），绝不直接覆写带子元素容器的 textContent，
   * 否则会清掉 DSH 0.3.0-rc.2 `<span data-slot="conversation.input.placeholder">` 子节点，
   * 导致输入/发送时 React commitDeletionEffectsOnFiber(removeChild) 抛出 NotFoundError 使输入栏崩溃消失。
   */
  function findPlaceholderLeaf(root) {
    if (!root) return null
    if (!root.childNodes || root.childNodes.length === 0) return { node: root, isText: false }
    var queue = [root]
    while (queue.length > 0) {
      var cur = queue.shift()
      var kids = cur.childNodes || []
      for (var i = 0; i < kids.length; i++) {
        var child = kids[i]
        if (!child) continue
        if (child.nodeType === 3) {
          if (String(child.nodeValue || '').trim()) return { node: child, isText: true }
        } else if (child.nodeType === 1) {
          if ((!child.childNodes || child.childNodes.length === 0) && String(child.textContent || '').trim()) {
            return { node: child, isText: false }
          }
          queue.push(child)
        }
      }
    }
    return null
  }

  function writePlaceholderLeaf(el, nextText) {
    var leaf = (placeholderLeafMap && placeholderLeafMap.get(el)) || null
    if (leaf && leaf.node && leaf.node.isConnected === false) leaf = null
    if (!leaf) leaf = findPlaceholderLeaf(el)
    if (!leaf || !leaf.node) return false
    if (leaf.isText) leaf.node.nodeValue = nextText
    else leaf.node.textContent = nextText
    if (placeholderLeafMap) placeholderLeafMap.set(el, leaf)
    return true
  }

  function syncComposerHint() {
    var stale = document.getElementById('__dshui-composer-hint')
    if (stale && stale.parentNode) stale.parentNode.removeChild(stale)
    if (!state.installed || state.mode === 'off') return
    safe(function () {
      var nodes = document.querySelectorAll('[data-composer-placeholder]')
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i]
        var cur = String(el.textContent || '')
        if (shouldRewritePlaceholder(cur)) {
          if (!el.getAttribute('data-dshui-orig-placeholder')) el.setAttribute('data-dshui-orig-placeholder', cur)
          writePlaceholderLeaf(el, COMPOSER_PLACEHOLDER_TEXT)
        }
      }
      var inputs = document.querySelectorAll('[data-composer-input][data-placeholder]')
      for (var j = 0; j < inputs.length; j++) {
        var inp = inputs[j]
        var attr = String(inp.getAttribute('data-placeholder') || '')
        if (shouldRewritePlaceholder(attr)) {
          if (!inp.getAttribute('data-dshui-orig-placeholder')) inp.setAttribute('data-dshui-orig-placeholder', attr)
          inp.setAttribute('data-placeholder', COMPOSER_PLACEHOLDER_TEXT)
        }
      }
    })
  }

  function revertComposerHint() {
    safe(function () {
      var nodes = document.querySelectorAll('[data-composer-placeholder][data-dshui-orig-placeholder]')
      for (var i = 0; i < nodes.length; i++) {
        var orig = nodes[i].getAttribute('data-dshui-orig-placeholder')
        var cur = String(nodes[i].textContent || '')
        // 宿主已切换到 /plan、不可用等新提示时，不拿旧默认值覆盖它。
        if (orig && cur === COMPOSER_PLACEHOLDER_TEXT) writePlaceholderLeaf(nodes[i], orig)
        nodes[i].removeAttribute('data-dshui-orig-placeholder')
      }
      var inputs = document.querySelectorAll('[data-composer-input][data-dshui-orig-placeholder]')
      for (var j = 0; j < inputs.length; j++) {
        var origAttr = inputs[j].getAttribute('data-dshui-orig-placeholder')
        if (origAttr && String(inputs[j].getAttribute('data-placeholder') || '') === COMPOSER_PLACEHOLDER_TEXT) inputs[j].setAttribute('data-placeholder', origAttr)
        inputs[j].removeAttribute('data-dshui-orig-placeholder')
      }
    })
  }

  /** 恢复并清掉残留 keep 标记；原生发送/停止主按钮统一由静态 CSS 保持隐藏。 */
  function syncComposerButtons() {
    safe(function () {
      var kept = document.querySelectorAll('[data-dshui-keep-visible]')
      for (var i = 0; i < kept.length; i++) kept[i].removeAttribute('data-dshui-keep-visible')
    })
  }

  function installSendCapsules() {
    if (state.sendSlotTimer !== null) {
      safe(syncComposerHint)
      return
    }
    var legacy = document.getElementById('__dshui-send-slot')
    if (legacy && legacy.parentNode) legacy.parentNode.removeChild(legacy)
    var nativeButtons = document.querySelectorAll(
      '[data-composer-card] [aria-label="发送消息"],[data-composer-card] [aria-label="Send message"],' +
        '[data-composer-card] [aria-label*="排队发送"],[data-composer-card] [aria-label*="插话发送"],' +
        '[data-composer-card] [aria-label="停止生成"],[data-composer-card] [aria-label="Stop generating"]',
    )
    for (var b = 0; b < nativeButtons.length; b++) {
      nativeButtons[b].style.removeProperty('visibility')
      nativeButtons[b].style.removeProperty('pointer-events')
    }
    var scheduleTimer = null
    var schedule = function () {
      syncComposerHint()
      syncComposerButtons()
      if (scheduleTimer) return
      scheduleTimer = setTimeout(function () {
        scheduleTimer = null
        syncComposerHint()
        syncComposerButtons()
        syncChatWidthMemory()
      }, 80)
    }
    syncComposerHint()
    syncComposerButtons()
    syncChatWidthMemory()
    state.sendSlotTimer = 'observer'
    if (typeof MutationObserver === 'function') {
      state.sendSlotObserver = new MutationObserver(schedule)
      state.sendSlotObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['aria-label', 'class', 'data-phase', 'data-placeholder'],
      })
    }
    if (typeof ResizeObserver === 'function') {
      var body = document.querySelector('[class*="an3WzG_body"],[class*="wSkVaW_body"]')
      var ro = new ResizeObserver(schedule)
      if (body) {
        ro.observe(body)
        state.observedWidthBody = body
      }
      state.sendSlotResizeObserver = ro
    }
    if (!state.sendSlotResizeBound) {
      state.sendSlotResizeBound = true
      window.addEventListener('resize', function () {
        if (!state.installed) return
        schedule()
        setTimeout(syncChatWidthMemory, 30)
        setTimeout(syncChatWidthMemory, 350)
      })
    }
  }

  function start() {
    // 先判页面：非 DSH 页面什么都不做（优先级高于模式开关）
    if (!isDshPage()) {
      state.status = 'not-dsh'
      return
    }
    // 本窗口标识：diag.json 的多窗口历史靠它区分（无 DevTools 也能从诊断数据里区分窗口）
    state.windowTag = String(Math.random()).slice(2, 10)
    // 先把旧前缀（旧包名时代的存档）复制到新前缀，再按新键读回
    safe(migrateLegacyStorage)
    var loaded = loadOpacities()
    if (loaded) state.opacities = loaded
    var loadedDark = loadOpacitiesDark()
    if (loadedDark) state.opacitiesDark = loadedDark
    var savedScrim = loadScrim()
    if (savedScrim !== null) state.scrim = savedScrim
    var loadedFrost = loadFrostSettings()
    if (loadedFrost) state.frost = loadedFrost
    state.wallpaperRes = loadWallpaperRes()
    var loadedCaret = loadCaretSettings()
    if (loadedCaret) state.caretBlur = loadedCaret.blur
    // 通透化上线前存下的"看不出来"的参数（模糊 1px / 白层 25%）一次性提到可见值
    safe(migrateFrostSettings)
    // 0.9.0：动态模式已移除，顺手清掉它留下的存档键（不影响其余 __dshui.* 设置）
    safe(function () {
      var stale = []
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i)
        if (k && k.indexOf('__dshui.dynamic.') === 0) stale.push(k)
      }
      for (var j = 0; j < stale.length; j++) window.localStorage.removeItem(stale[j])
    })
    // 首次运行本版本：把当前参数快照为「恢复默认」的目标值
    safe(ensureDefaultSettingsSnapshot)
    // 用户拖出来的入口位置（没有记录就用默认：窗口左上角 10,10）
    var savedPill = loadPillPosition()
    if (savedPill) {
      state.pillLeft = savedPill.left
      state.pillTop = savedPill.top
    }
    var mode = readMode()
    state.lastStaticMode = mode === 'multiply' || mode === 'backdrop' ? mode : null
    var savedGroup = readGroup()
    state.modeGroup = savedGroup || (mode === 'off' ? 'off' : 'static')
    if (state.modeGroup === 'static' && mode !== 'multiply' && mode !== 'backdrop') {
      mode = DEFAULT_MODE
    }
    // 应急开关：#dsniang-off 优先级最高，任何情况下都不动作（连左上角入口都不出现）
    var currentHash = String(window.location.hash || '')
    var emergency = currentHash === HASH_OFF || currentHash === LEGACY_HASH_OFF
    if (emergency) {
      mode = 'off'
      state.modeGroup = 'off'
      safe(function () {
        window.localStorage.setItem(STORAGE_KEY, 'off')
      })
    }
    var overrides = readUrlOverrides()
    if (overrides) {
      if (overrides.mode !== undefined) {
        var validMode = MODES.indexOf(overrides.mode) !== -1 && overrides.mode !== 'overlay' && overrides.mode !== 'luminosity'
        var numeric = overrides.mode !== '' && typeof overrides.mode === 'string' && /^\d+(?:\.\d+)?$/.test(overrides.mode) && isFinite(Number(overrides.mode))
        if (validMode || numeric) {
          if (overrides.mode !== 'off') state.modeGroup = 'static'
          if (validMode) {
            mode = overrides.mode
            writeMode(mode)
          } else {
            setModeOpacity('multiply', Math.min(1, Math.max(0, Number(overrides.mode))))
          }
        }
      }
      if (overrides.scrim !== undefined && !isNaN(overrides.scrim)) {
        state.scrim = Math.min(SCRIM_MAX, Math.max(0, overrides.scrim))
      }
      if (overrides.image !== undefined) writeImage(overrides.image)
    }
    // 开屏动画（0.8.0）：页面加载就盖一层；开关 / 应急 / 减弱动态都在 mountSplash 里判
    safe(loadSplashSettings)
    safe(function () {
      mountSplash()
    })
    // 左上角常驻入口：面板的唯一"显式"入口（快捷键仅作后备）
    if (!emergency) safe(ensurePill)
    // 监听与状态拉取**无条件**注册（off 模式下点击/快捷键处理器自己会直接放行），
    // 这样从「关闭」切到「纹理」后交互立即可用，图片候选也始终就绪。
    safe(function () {
      document.addEventListener('click', onClick, true)
      document.addEventListener('keydown', onKeyDown, true)
      state.globalEventsBound = true
    })
    safe(syncFlickerProbe)
    safe(applyCaretVars)
    safe(bindCaretOverlay)
    if (mode !== 'off' && !emergency) safe(installSendCapsules)
    safe(bindHoverProbe)
    safe(watchAiThinking)
    safe(watchFrostViewport)
    // 主题可能晚于插件脚本投影到 body：延迟再套一次自家 GUI 配色
    safe(function () {
      setTimeout(applyPillTheme, 800)
    })
    safe(watchTheme)
    safe(loadMotionSettings)
    safe(loadFocusRingSettings)
    safe(loadCascadeMenuSettings)
    safe(syncCascadeMenu)
    safe(watchMotionPrefs)
    safe(syncMotionClass)
    fetchStatus(readImage()).then(function () {
      if (mode === 'off') {
        // 保持关闭：只保留状态数据（图片候选 + 深色候选），不挂任何东西
        preloadImage(state.bgUrl)
        state.mode = 'off'
        state.status = 'off'
        updatePill()
        return
      }
      // 先按当前主题定好壁纸（深色用暗夜图），并短暂等图解码就绪再挂层，避免关闭开屏时启动首帧闪白。
      return syncThemeImage(true)
        .then(function () {
          return preloadImageWait(state.bgUrl, 250)
        })
        .then(function () {
          safe(function () {
            applyMode(mode)
          })
          if (String(window.location.hash || '') === HASH_DIAG || String(window.location.hash || '') === LEGACY_HASH_DIAG) safe(toggleDiag)
        })
    })
  }

  /** 后台预热一张图（不插入 DOM）。极简桩里没有 Image 构造器，直接吞掉、不记账。 */
  function preloadImage(url) {
    if (!url) return
    try {
      var img = new Image()
      img.src = url
    } catch (err) {
      /* 无 Image 环境（测试桩）：忽略 */
    }
  }

  /** 启动首帧预热并短等完成（最多 maxWaitMs）；测试桩无 Image 时零延迟放行。 */
  function preloadImageWait(url, maxWaitMs) {
    if (!url || typeof Image !== 'function') return Promise.resolve()
    return new Promise(function (resolve) {
      var done = false
      var finish = function () {
        if (done) return
        done = true
        resolve()
      }
      try {
        var img = new Image()
        img.onload = finish
        img.onerror = finish
        img.src = url
        if (img.complete) {
          finish()
          return
        }
        setTimeout(finish, Math.max(0, Number(maxWaitMs) || 250))
      } catch (err) {
        finish()
      }
    })
  }

  window.__DSHUI__ = {
    version: VERSION,
    plugin: 'dsh-ui-beautify',
    splash: {
      replay: function () {
        return replaySplash()
      },
      skip: function () {
        return finishSplash('skipped')
      },
      setEnabled: function (enabled) {
        return setSplashEnabled(enabled)
      },
      /** 开屏音效开关（默认开；下次播放生效）。 */
      setSound: function (sound) {
        return setSplashSound(sound)
      },
      /** 虎鲸对比度档位（0~2；0 = 透明，1 = 默认 100%，2 = 完全有色）。 */
      setContrast: function (value) {
        return setSplashContrast(value)
      },
      /** 开屏字标对比度档位（0~2；0 = 透明，1 = 默认 100%，2 = 完全有色）。 */
      setFontContrast: function (value) {
        return setSplashFontContrast(value)
      },
      config: function () {
        return splashSnapshot()
      },
    },
    /** 全部可用模式，按"对阅读影响从小到大"。 */
    modes: MODES.slice(),
    /** 0.8.48：恢复默认设置（首次运行本版本时的快照；不自动刷新页面）。 */
    restoreDefaults: function () {
      return restoreDefaultSettings()
    },
    status: function () {
      return {
        version: VERSION,
        mode: state.mode,
        modeGroup: state.modeGroup,
        status: state.status,
        source: state.source,
        bgUrl: state.bgUrl,
        image: state.imageName,
        images: state.images.map(function (entry) {
          return entry.name
        }),
        layer: !!state.layer,
        /** 动效底座 + 帧时间探针（P0，0.7.0）。 */
        motion: motionSnapshot(),
        /** 高可见性点击与焦点轮廓。 */
        focusRing: {
          enabled: !!state.focusRing,
          active: !!safe(function () {
            return document.body && document.body.classList.contains(FOCUS_RING_CLASS)
          }, false),
        },
        /** 下钻菜单平铺悬浮浏览（方案 A，实验性）。 */
        cascadeMenu: {
          enabled: !!state.cascadeMenu,
          active: !!cascadeState.mirrorEl,
        },
        /** 变更风暴熔断（0.7.1）。 */
        perf: perfSnapshot(),
        /** 切路由/重绘防闪计数探针。 */
        flicker: Object.assign({}, state.flicker),
        /** 本次从旧前缀迁移的键数量。 */
        storageMigrated: state.storageMigrated,
        /** 开屏动画（0.8.0）：开关 / 状态 / 耗时 / URL。 */
        splash: splashSnapshot(),
        /** 壁纸体检（0.6.4）：`issues` = 最近修过什么，`covers` = 清掉的链外盖子。 */
        wallpaper: {
          text: wallpaperDiagText(),
          painted: !!state.layerPainted,
          issues: state.wallpaperHealed.slice(),
          repairs: state.wallpaperRepairs,
          covers: state.coverCleared.slice(),
          coverCount: state.coverCount,
          lagMs: state.wallpaperLastLagMs,
        },
        opacity: opacityFor(state.mode),
        opacities: {
          overlay: opacityFor('overlay'),
          multiply: opacityFor('multiply'),
          luminosity: opacityFor('luminosity'),
          backdrop: opacityFor('backdrop'),
        },
        frost: {
          enabled: state.frost.enabled,
          layered: state.frost.layered,
          layeredApplied: !!state.layerBackup,
          /** true = 分层已到位（可能是应用自带、我们一行没动）。 */
          layeredReady: state.layeringApplied,
          layering: state.layeringInfo,
          blur: state.frost.blur,
          alpha: state.frost.alpha,
          active: frostActive(),
          targets: state.frostTargetCount || 0,
          /** 扩展表面数量（问答窗口 + 二级面板）。 */
          extra: state.frostExtraCount || 0,
          /** 二级面板数量：走下面那套**单独**的毛玻璃参数。 */
          panels: state.frostPanelCount || 0,
          /** DSH 自己的二级面板（role=dialog / role=menu）。 */
          dshPanels: state.frostDshCount || 0,
          /** 聊天内的代码块/文件卡片（0.6.0，背景模式专属）。 */
          chatExtras: state.frostChatCount || 0,
          /** 其中代码块的数量（0.6.1：代码块内层底色已清，玻璃才透得出来）。 */
          chatBlocks: state.frostChatBlocks || 0,
          /** 其中文件卡片的数量（0.6.1）。 */
          chatFiles: state.frostChatFiles || 0,
          /** 二级面板的毛玻璃参数（固定值，不跟主滑块走）。 */
          panelBlur: FROST_PANEL_BLUR,
          panelAlpha: FROST_PANEL_ALPHA,
          /** DSH 自己的二级面板的独立模糊度（0.4.0 起有专属滑块）。 */
          dshBlur: state.frost.dshBlur,
          /** 白层是竖向渐变：顶部更实、底部更透（面板上两个滑块可调、会存档）。 */
          panelAlphaTop: state.frost.panelTop,
          panelAlphaBottom: state.frost.panelBottom,
          /** 纹理模式气泡视觉（顶部高光/柔和投影，用户气泡 + 输入框）。 */
          bubbleFx: state.frost.bubbleFx,
          /** 气泡视觉的 body 开关类当前是否真的挂在页面上（诊断用）。 */
          bubbleFxActive: !!safe(function () {
            return document.body && document.body.classList.contains(BUBBLE_FX_CLASS)
          }, false),
          /** 纹理模式 AI 回复区域视觉（左侧细线/淡渐变）。 */
          aiReplyFx: state.frost.aiReplyFx,
          aiReplyFxActive: !!safe(function () {
            return document.body && document.body.classList.contains(AI_FX_CLASS)
          }, false),
          aiReplyTargets: safe(function () {
            return document.querySelectorAll(AI_REPLY_SELECTOR).length
          }, 0),
          aiStepTargets: safe(function () {
            return document.querySelectorAll(AI_STEP_SELECTOR).length
          }, 0),
          /** 用户气泡自己的白层（太低气泡形状会消失）。 */
          bubbleTransparency: state.frost.bubbleTransparency,
          bubbleBlur: state.frost.bubbleBlur,
          bubbleColor: state.frost.bubbleColor,
          /** 二级面板打开时那层变暗遮罩的渐变参数（径向渐变：中心 / 边缘）。 */
          panelMaskCenter: PANEL_MASK_CENTER,
          panelMaskEdge: PANEL_MASK_EDGE,
          /** 最近一次气泡扫描统计：候选/收下/被宽·高·容器·输入·非我 跳过各多少条。 */
          bubbleScan: state.bubbleScan,
          /** 通透化：清掉了哪些遮挡层（空数组 = 没遮挡或没认出消息区）。 */
          cleared: state.frostCleared.slice(),
          /** true = 通透化已经处理过（可能清了 0 层）。 */
          clearedReady: !!state.frostClearedReady,
          card: safe(function () {
            var card = findComposerCard()
            return card ? card.className : null
          }, null),
        },
        scrim: state.scrim,
        /** 当前主题（薄纱颜色随它走：亮=白纱、暗=深纱）。 */
        theme: isDarkTheme() ? 'dark' : 'light',
        override: state.override,
        /** 淡入淡出进行中：淡出卸载未完成 / 毛玻璃参数补间未结束。 */
        transition: {
          fadingOut: !!state.fadingOut,
          frostAnimating: !!state.frostAnim,
        },
        error: state.lastError,
      }
    },
    /** 纯文本诊断，可直接复制给人看。 */
    diagnose: diagLines,
    /**
     * **一键重贴**（0.6.3）：把当前模式该贴的东西全部重认一遍 —— 壁纸层背景/浓度、
     * 通透化（座位遮挡）、整页透明化（背景模式）、毛玻璃打标、分层守卫。
     *
     * 用途：用户没有 DevTools。万一哪天切对话/换视图又出现"背景失效"，
     * 让他按一下（或自己在控制台敲）就能立刻恢复，同时也是一条**排障入口** ——
     * 返回值会带上自愈计数，能区分"没跑"和"跑了但没用"。
     */
    reapply: function () {
      var mode = state.mode
      if (mode !== 'multiply' && mode !== 'backdrop') {
        return '当前是「关闭」：没有需要重贴的东西（先用面板切到「纹理」或「背景」）'
      }
      var cleared = 0
      var pageCleared = 0
      safe(function () {
        applyLayerBackground()
        applyLayerOpacity()
        repairPass(true) // force：一键重贴不做节流，盖子扫描也当场跑
        cleared = state.frostCleared.length
        pageCleared = state.backdropCleared.length
      })
      return (
        '已重贴：遮挡 ' +
        cleared +
        ' 层 / 整页 ' +
        pageCleared +
        ' 层（自愈计数 ' +
        state.frostRepairs +
        ' / ' +
        state.backdropRepairs +
        '）'
      )
    },
    setMode: function (mode) {
      if (mode === 'off') {
        applyGroup('off')
        return '已关闭：淡出后一切恢复默认'
      }
      if (mode === 'luminosity' || mode === 'overlay') return '该旧模式已弃用（仅兼容旧存档），请用 关闭 / 静态'
      if (mode !== 'multiply' && mode !== 'backdrop') return '无效模式：' + String(mode) + '（可用：off / multiply / backdrop）'
      applyGroup('static', mode)
      return '已切换到 静态 · ' + (mode === 'multiply' ? '纹理' : '背景')
    },
    /** 顶层分组：off / static。 */
    setGroup: function (group) {
      if (GROUPS.indexOf(group) === -1) return '无效分组：' + String(group)
      applyGroup(group)
      return groupLabel(group)
    },
    groups: GROUPS.slice(),
    /** 设置当前模式的浓度（0~1）。 */
    setOpacity: function (value) {
      var next = Number(value)
      if (!(next >= 0 && next <= 1)) return '浓度需在 0~1 之间'
      setModeOpacity(state.mode, next)
      applyLayerOpacity()
      return '当前模式浓度 = ' + next
    },
    /**
     * 在图上叠一层主题薄纱（0~0.9）：亮色=白纱、暗色=深纱，压住图的对比度让文字更好认。
     * v0.6.2：上限与滑块/存档校验对齐成 `SCRIM_MAX`（以前 API 允许 1，而存档校验只认 ≤0.9
     * → `setScrim(1)` 看着生效、一刷新又悄悄没了）。
     */
    setScrim: function (value) {
      var next = Number(value)
      if (!(next >= 0 && next <= SCRIM_MAX)) return '薄纱强度需在 0~' + SCRIM_MAX + ' 之间'
      state.scrim = next
      applyLayerBackground()
      return '薄纱强度 = ' + next
    },
    /** 开关毛玻璃（纹理模式下作用于输入卡片）。 */
    setFrostEnabled: function (value) {
      state.frost.enabled = value !== false
      saveFrostSettings()
      refreshFrost()
      return '毛玻璃：' + (state.frost.enabled ? '开' : '关')
    },
    /** 纹理模式气泡视觉：细描边 + 顶部高光 + 柔和投影。 */
    /** 方块光标光晕模糊（0~16px）。 */
    setCaretBlur: function (value) {
      var blur = setCaretBlur(value)
      return '光标模糊 = ' + blur + 'px'
    },
    setBubbleFx: function (value) {
      state.frost.bubbleFx = value !== false
      saveFrostSettings()
      syncBubbleFxClass()
      if (state.switcherEl) reRenderSwitcher()
      return '气泡视觉：' + (state.frost.bubbleFx ? '开' : '关')
    },
    /** 读取当前 AI 思维链（只读 DOM）：行数 + 前 20 行文字摘要，供调试/动画扩展。 */
    thinkingRows: function () {
      return readThinkingRows()
    },
    /** 纹理模式 AI 回复区域视觉：左侧细线 + 淡渐变。 */
    setAiReplyFx: function (value) {
      state.frost.aiReplyFx = value !== false
      saveFrostSettings()
      syncAiReplyFxClass()
      if (state.switcherEl) reRenderSwitcher()
      return 'AI 思考过程视效：' + (state.frost.aiReplyFx ? '开' : '关')
    },
    /** 开关鼠标点击与焦点的高可见性轮廓。 */
    setFocusRing: setFocusRing,
    /** 开关单页下钻菜单的平铺悬浮展开（方案 A，实验性）。 */
    setCascadeMenu: setCascadeMenu,
    /** 设置毛玻璃模糊强度（0~30px）。 */
    setFrostBlur: function (value) {
      var next = Number(value)
      if (!(next >= 0 && next <= 30)) return '模糊强度需在 0~30 之间'
      state.frost.blur = next
      saveFrostSettings()
      setFrostNow(state.frost.blur, state.frost.alpha)
      if (state.switcherEl) reRenderSwitcher()
      return '毛玻璃模糊 = ' + next + 'px'
    },
    /** 设置毛玻璃白层浓度（v0.6.2 起 0.02~0.85；以前是 0.15~0.85）。 */
    setFrostAlpha: function (value) {
      var next = Number(value)
      if (!(next >= FROST_ALPHA_MIN && next <= FROST_ALPHA_MAX)) {
        return '白层浓度需在 ' + FROST_ALPHA_MIN + '~' + FROST_ALPHA_MAX + ' 之间'
      }
      state.frost.alpha = next
      saveFrostSettings()
      setFrostNow(state.frost.blur, state.frost.alpha)
      if (state.switcherEl) reRenderSwitcher()
      return '毛玻璃白层 = ' + next
    },
    /** 「分层」已不在面板里提供开关（程序内常开）；此 API 仅留作内部/排障钩子。 */
    setLayering: function (value) {
      state.frost.layered = value !== false
      saveFrostSettings()
      refreshFrost()
      if (state.frost.layered && frostActive()) applyLayering(true)
      else revertLayering()
      return '分层：' + (state.frost.layered ? '开' : '关') + (state.layerBackup ? '（已生效）' : state.frost.layered ? '（未找到可调整的结构）' : '')
    },
    /** 布局诊断：返回最近一次上报的几何快照。 */
    layoutReport: function () {
      return reportLayout()
    },
    /** 动效总开关（0.7.0，默认关）：true/false，会存档。 */
    setMotion: function (value) {
      state.motion.enabled = value !== false
      saveMotionSettings()
      syncMotionClass()
      if (state.switcherEl) reRenderSwitcher()
      refreshDiag()
      return '动效：' + (state.motion.enabled ? '开' : '关')
    },
    /** 动效底座 + 帧探针的读数（0.7.0）。 */
    motion: function () {
      return motionSnapshot()
    },
    /**
     * 轻量模式（性能分级，v1.2.3-rc.1）：`true` / `false` 手动开关，`null` / `'auto'` 恢复自动
     * （只有低配设备自动进入；不再按帧率自动降级，避免一次卡顿让正常机器整场丢失 Ink 动画）。
     * 开启后装饰动效不删除，统一降级为纯 opacity 错峰淡入淡出（间隔 90ms）：
     * 面板分区 / 欢迎卡片错峰淡入、Ink Switch 改墨色淡入淡出（滑块直接落位、无墨点墨滴动画）。
     */
    setMotionLite: function (value) {
      if (value === null || value === undefined || value === 'auto') {
        state.motion.liteManual = null
        applyMotionLite(detectLowPowerDevice(), 'device')
        return '轻量模式：自动（' + (state.motion.lite ? '已开启' : '未开启') + '）'
      }
      state.motion.liteManual = value !== false
      applyMotionLite(state.motion.liteManual, 'manual')
      return '轻量模式：' + (state.motion.lite ? '开' : '关')
    },
    /**
     * **壁纸体检**（0.6.4）：现在扫一遍，返回一行可读结论 —— 用户没有 DevTools，
     * 这一个调用就能说清"壁纸是不是还在、被谁盖住了、我修了没有"。
     * 例：`壁纸: 图层在 · 链外盖子 1 个：div._loading（已清）· 自愈 2 次`
     */
    wallpaper: function () {
      var issues = layerHealth()
      var covers = scanWallpaperCovers()
      var healed = false
      if (issues.length) {
        healWallpaperLayer(issues)
        healed = true
      }
      if (state.mode === 'backdrop') healWallpaperCovers(covers)
      var bits = []
      bits.push(state.layer && state.layer.parentNode ? '图层在' : '图层缺（已补）')
      bits.push('图 ' + (state.bgUrl ? state.imageName || state.bgUrl : '无（已重拉）'))
      bits.push('浓度 ' + opacityFor(state.mode))
      if (covers.length) {
        bits.push(
          '链外盖子 ' +
            covers.length +
            ' 个：' +
            covers
              .map(function (el) {
                return nodeLabel(el)
              })
              .join('、') +
            '（已清）',
        )
      } else {
        bits.push('没有链外盖子')
      }
      if (state.coverCount) bits.push('旧盖子记录 ' + state.coverCount + ' 个')
      if (healed || issues.length) bits.push('本次修了 ' + issues.join('/'))
      bits.push('自愈累计 ' + state.wallpaperRepairs + ' 次')
      return bits.join(' · ')
    },
    restore: triggerRestore,
    /** 打开/关闭「切换器」面板（纯鼠标点选模式）。 */
    switcher: toggleSwitcher,
    /** 打开/关闭完整诊断面板。 */
    diagnostics: toggleDiag,
    diag: toggleDiag,
    /** 撤销插件的一切改动并移除自己的节点（模式偏好保留）。 */
    uninstall: function () {
      uninstall()
      return '已卸载：层、样式、被改过的背景色都已还原'
    },
  }

  // 启动也包在 safe 里：任何意外都只留一笔日志，绝不影响页面。
  safe(start)
})()
