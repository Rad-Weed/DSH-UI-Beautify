# 代码审查合入与排除说明（2026-12-30）

本文记录对外部审查报告（`dsv41flash1214对harness审查12301300.md`，基于 DSH `0.4.0-rc.2` 与插件 `v1.2.0`）的逐项核查、冲突排除、同步合入与后续修复结果。

---

## 一、已同步回开发仓的外部有效修复

经逐行 diff 核实，以下改动与 `v1.2.0` 全部新功能（模型级联菜单、面板 Light Dismiss、神经网 V2 开屏、焦点轮廓、6 项性能与安全加固）无冲突，已同步至开发仓并保持与运行目录一致：

1. **DSH `0.4.0-rc.2` 样式兼容（`lib/client.js`）**
   - 补齐 10 对新旧 CSS Modules 哈希映射（含 `DropOverlay` 的 `mwbuSa_ -> BInVoG_`、`CsSxCG_ -> HyIruq_` 等）。
   - 修复纹理模式下关闭毛玻璃时，DSH 原生模态框（`:has(> [role="dialog"])` / `.AnXs9G_overlay`）层级低于 `multiply` 壁纸导致弹窗被压暗的问题。
2. **开屏与 URL 边界修复（`lib/client.js`）**
   - `#dshui-off` 应急开关优先级高于 `?splash=1`。
   - `readUrlOverrides()` 先截断 `#hash` 再解析 `?query`，避免 hash 污染参数。
   - 非法 `?mode=` 值不再误改 `state.modeGroup`。
   - 开屏中途切换到 `off` 或已 `disposed` 时，播放结束不再弹出欢迎卡片。
   - `lowMemory` 恢复时同步重置 `mutationStorm` 计数状态。
3. **Host 同源校验与零读盘优化（`lib/index.js`）**
   - `selfRejection()` 拒绝畸形 `Host`（`@` / `?` / `#` / 尾冒号）、`Origin: null`、跨协议 Origin 及带路径/userinfo 的非规范 Origin，同时兼容 `X-Forwarded-Proto` 反向代理与 LAN 同源。
   - `/status.json` 改用 `resolveImageMeta()`，不再为获取字节数把整张壁纸读进内存。
   - `/bg.png` 放宽 `bigint stat` 未变时的缓存命中条件，消除 50ms 窗口内连续请求的重复读盘与 SHA-256 计算。

---

## 二、本轮继续落地的真实问题修复

1. **移除控制面板死开关「音效：开/关」（`lib/client.js`）**
   - 神经网 V2 开屏（`assets/splash.html`）不含任何 WebAudio / Audio 实现，面板中的音效开关为无效控件。
   - 已从控制面板「开屏与系统」分区移除该按钮，并移除诊断文案中的「音效开」提示。
2. **开屏 Canvas 同尺寸重复 `resize()` 防闪（`assets/splash.html`）**
   - `NN.resize()` 增加像素尺寸与 `dpr` 变化判断（且确认 `layerNodes` 已初始化），尺寸未变时跳过重设 `canvas.width / height`，避免 `fonts.ready` / `fitLines()` 触发的 1 帧白闪。
3. **开屏连续重播竞态修复（`assets/splash.html`）**
   - 新增代际令牌 `runGen` 与统一计时器封装 `schedule()`，为 `run()`、`finish()`、`showCard()`、`scrambleLine()`、`countTo()`、`replay()` 补齐代际校验与计时器清理，避免快速连点重播时旧帧/旧卡片串场。
4. **Host 请求体与桥接注入边界加固（`lib/index.js`）**
   - `readPostBody()` 增加预解析对象 `req.body` 支持（`JSON.stringify` + `maxBytes` 校验），并监听 `aborted` / `close` 事件防止客户端断流时 Promise 挂起。
   - `injectSplashBridge()` 改用 `/<head\b[^>]*>/i` 替代固定字符串 `indexOf('<head>')`，兼容大写或带属性的 `<head>` 标签。

---

## 三、明确排除 / 与产品设计冲突的审查项

| 审查项 | 排除原因 |
| --- | --- |
| **焦点轮廓 1.2s 淡出未持续到 blur**（原报告三·4） | **设计冲突**：1.2s 先亮起后平滑淡出 + 移除原生蓝框是明确的用户交互设计，并非缺陷。 |
| **`uninstall()` 后再 `setMode()` 仅半恢复**（原报告三·9） | **设计如此**：`uninstall()` 为终端彻底卸载；UI 中的「关闭」走 `keepPill: true` 软关闭，恢复路径完整。 |
| **`postMessage` 在 `frame.contentWindow` 为空时的兜底**（原报告三·8） | **偏理论边界**：真实 Chromium 中同源 `iframe` 挂载后必然存在 `contentWindow`，该分支仅为 `fake-dom` 单测兜底。 |
| **便携安装脚本 `install-dsh-ui-beautify.ps1` / `.cmd`**（原报告二·10、三·5） | 已完成加固（支持 `DSH_HOME`、`package.json.lock` 互斥锁与原子写 `package.json`）并合入 `v1.2.1` 发布包。 |
