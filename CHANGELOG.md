# Changelog

All notable changes to **DSH UI Beautify** (`dsh-ui-beautify`) are documented in this file.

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
- **脱敏与文档重写**：清除开屏预设及仓库文档中的本机路径与测试占位名，重写 `README.md`、`CHANGELOG.md` 与 `CODE-REVIEW-2026-12-25.md`，更新 `package.json` 描述与版本号至 `1.1.0`。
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
