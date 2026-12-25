# DSH UI Beautify · 维护与交接说明（v1.1.0）

> 仓库：`Rad-Weed/DSH-UI-Beautify` ｜ 包名：`dsh-ui-beautify` ｜ 运行时全局：`window.__DSHUI__` ｜ 存储前缀：`__dshui.*`

---

## 1. 架构概览

本插件是面向 **DeepSeek Harness（DSH）桌面端（Electron / Cordis）** 的纯视觉增强插件，不包含任何 `app.asar` 修改、`child_process` 调用、计划任务或外部网络请求。

| 模块 | 职责 |
|---|---|
| [`lib/index.js`](lib/index.js) | Cordis Host 插件主体：注册 `webserver/index-inject` 与 `webServer.tapIndex` 注入行；挂载 6 条受 `selfRejection` 保护的只读/内存路由（`/status.json`、`/bg.png`、`/client.js`、`/splash.html`、`/diag`、`/diag.json`）；读取桌面壁纸白名单或包内 WebP 兜底；通过 `injectSplashBridge` 注入开屏通信与 `stayPreview:false` 默认值。 |
| [`lib/client.js`](lib/client.js) | 浏览器端核心脚本：壁纸图层（`__dshui-layer` / `__dshui-layer2`）、薄纱与主题交叉淡化、共享页链通透与链外盖子防闪看护、真毛玻璃（`backdrop-filter`）管理、长会话视口按需恢复与 `lowMemory` 自愈、神经网络开屏挂载与欢迎卡片、方块光标、AI 思考链 WAAPI 增量视效、点击/焦点高可见轮廓浮层、三区控制面板与完整卸载还原。 |
| [`assets/splash.html`](assets/splash.html) | 单文件神经网络开屏页 V2（5 层 2.5D Canvas 数据流 + `#sw-hollow-shadow` 镂空内阴影主标题），可独立打开预览，运行时由 Host 桥接接管控制。 |
| [`scripts/uninstall-cleanup.ps1`](scripts/uninstall-cleanup.ps1) | 卸载后四件套核验与残留 junction 安全清理脚本。 |

---

## 2. 不可违背的工程底线

1. **零布局侵入**：绝不强改 DSH 主布局尺寸、定位或删除 React 托管子节点；占位提示更新必须只改叶子文本节点 `nodeValue`。
2. **完整卸载对称**：修改页面内联样式与变量（如链透明化、气泡颜色、对话宽度）均须保存原值并在关闭或 `uninstall()` 时逐一还原。
3. **Host 只读安全**：路由仅限白名单资源与内存诊断，统一经过 `selfRejection()` 校验同源/回环与 `sec-fetch-site`，绝不引入子进程或壳补丁。
4. **版本号三处同步**：发布版本变更时必须保持 `package.json` (`version`)、`lib/index.js` (`PLUGIN_VERSION`)、`lib/client.js` (`VERSION`) 三处一致，并与发布 tag 及 `tools/build-dist.ps1` 构建校验一致。
5. **发布脱敏**：仓库、文档与发布包内不得出现本机用户名、个人绝对路径或内部临时备份。

---

## 3. 测试与发版流程

```powershell
# 1. 语法检查与全量单测（Windows 环境可复用 DSH 内置运行时）
$env:ELECTRON_NO_ASAR = '1'; $env:ELECTRON_RUN_AS_NODE = '1'
& "<DSH安装目录>\DeepSeek Harness.exe" --check lib\index.js
& "<DSH安装目录>\DeepSeek Harness.exe" --check lib\client.js
& "<DSH安装目录>\DeepSeek Harness.exe" --test test\host.test.mjs test\client.test.mjs

# 2. 打包输出 dist/dsh-ui-beautify-<version>.zip
powershell -ExecutionPolicy Bypass -File tools\build-dist.ps1
```

发版历史见 [CHANGELOG.md](CHANGELOG.md)，安全清洗细节见 [CODE-REVIEW-2026-12-25.md](CODE-REVIEW-2026-12-25.md)。
