# DSH UI Beautify v1.0.0 全量代码审查与清洗记录

日期：2026-12-25
审查对象：`<dsh-plugin-dir>`
对照运行时：`@deepseek-ai/dsh@0.3.0-rc.5`
备份：`<plugin-backup-dir>`

## 1. 基线与结果

- 审查前：host `32/32`，client `126/126`。
- 清洗后：host `35/35`，client `126/126`。
- 新增的 3 个 host 回归测试覆盖：
  - IPv6 `::1` 同源带 Origin 请求；
  - `__proto__` / `constructor` / `toString` 图片别名；
  - 同路径等长内容替换时 ETag 必须变化。
- 已通过 `node --check`：
  - `lib/client.js`
  - `lib/index.js`
  - `restart/shell/tools/apply-shell-patch.mjs`

## 2. 本轮已修复

### 2.1 Host 信任栅栏 IPv6

- `lib/index.js`：对 `Origin` 中的 IPv6 主机名去掉 `[]` 后再判断回环地址。
- 修复绑定 `::1` 时同源请求被误判 403。

### 2.2 图片白名单原型键

- `IMAGE_ALIASES` 改用 `Object.create(null)`；
- `normalizeImageName`、`bundledImagePath`、`imageLabelFor` 均只读自有属性；
- `?img=__proto__`、`constructor`、`toString` 不再返回 object/function 或触发 404。

### 2.3 背景 ETag

- 从“路径 + 长度 + 来源”改为包含 `SHA-256(内容)` 摘要；
- 同一路径替换为等长不同字节后，不再错误返回 304 旧图。

### 2.4 自动安装定时器可撤销

- `apply()` 中的自动准备 `setTimeout` 保存句柄，并通过 `root.effect` 注册清理；
- 插件在 1.5 秒内被禁用/重载时不会继续残留安装定时器。
- 注意：自动安装本身仍是现有产品行为，清理只解决“卸载后仍触发”的泄漏。

### 2.5 透明化备份账本合并

- 新增 `mergeBackupEntries()`；
- 同链重清时，将本轮重绘的条目按元素合并进旧账，不再用子集替换完整备份；
- 避免 React 局部重绘后关闭/卸载只还原部分透明层。

### 2.6 低内存模式生命周期

- 新增 `clearLowMemoryState()` 与 `scheduleLowMemoryCheck()`；
- 进入 lowMemory 后每 5 秒自主采样，计数回落后可稳定 10 秒退出；
- 切会话、关闭、卸载统一清理 `__dshui-lowmem` body 类和计时器。

### 2.7 对话宽度公式对齐 rc.5

- `resolveChatWidthValue()` 改为 rc.5 公式：
  `clamp(pref, 640, max(640, column - 176))`；
- CSS 无偏好回退改为 rc.5 的自适应公式：
  `max(680px, min(column * 0.64, 880px))`；
- 相关 client 测试同步更新。

### 2.8 交叉淡化收尾浓度

- `crossFadeImage()` 收尾时重新读取 `layerOpacityTarget()`，不再使用淡化开始时的旧 `target`；
- 修复淡化中拖浓度滑块后被旧值覆盖。

### 2.9 占位符还原保护

- `revertComposerHint()` 仅在当前仍是插件写入文本时恢复原值；
- 宿主已把提示切到 `/plan`、不可用等状态时，不再被旧默认提示覆盖。

### 2.10 其它清洗

- `status().opacities` 补上 `backdrop`；
- 修正若干与 v1.0.0 默认值冲突的注释（动效默认开等）；
- `apply-shell-patch.mjs` 头部容量检查改为 UTF-8 字节长度，避免非 ASCII 在写盘途中失败；
- 删除 `restart/logs/` 两个开发机日志和 `MAGIC_PICKLE` 死常量；
- 修复因日志删除产生的 UTF-8 BOM 问题，保持 shebang 可执行。

## 3. 仍建议处理的高优先级问题

这些项需要行为/产品决策或更大事务改造，本轮没有静默改动。

### 3.1 自动安装壳补丁与 README 不一致

- `apply()` 1.5 秒后自动调用 `armRestartInstaller()`，用户无需点击重启键就可能启动安装器；
- README 写的是“首用点标题栏重启时自动准备”；
- 建议改为显式点击触发，或把 README/状态文案统一，并让卸载流程显式处理壳补丁。

### 3.2 安装器/还原器并发写 app.asar

- `/restart-enable` 每次 POST 都启动新进程，没有全局互斥；
- PowerShell 安装器、`apply-shell-patch`、还原流程缺少原子锁；
- 建议使用命名互斥量或带 PID 的原子锁，并在取得锁后重新检查补丁状态。

### 3.3 补丁写入中断后的备份一致性

- 追加尾部后、更新 `meta.patchedSha256` 前崩溃时，可能把已补丁文件当新原始备份；
- 当前已是目标补丁但原始备份缺失/不匹配时，仍可能重打并生成伪原始备份；
- 建议写盘前落盘事务 journal，重跑时收敛到原始或目标状态，无法确认时拒绝重打。

### 3.4 `spawn` 异步失败处理

- `armRestartInstaller()` / `launchRestartInstaller()` 空监听 error，随后仍可能返回成功并写 24 小时 marker；
- 建议监听 spawn 成功/失败与退出状态，失败清理 marker，状态中区分“已启动/安装中/失败”。

### 3.5 尾部标记误判

- `detectShellPatchInAsar()` 只扫尾部 8MB 的 `DSH-RESTART-BUTTON BEGIN`；
- 写入一半崩溃或普通文本偶然含该串会误报 patched；
- 建议读取 asar 条目并做锚点/偏移/哈希校验，区分 clean/partial/patched。

### 3.6 发送/停止按钮隐藏

- 当前 `[data-composer-card] button[class*="_primary"]` 会同时隐藏发送、停止、继续生成按钮；
- 这是此前按用户“发送键要隐藏”的要求加入的；与旧 changelog 的“恢复原生发送/停止按钮”文案冲突；
- 若保留隐藏发送键，建议仅隐藏发送/排队/插话按钮，停止和继续生成显式恢复可见可点。

### 3.7 其它未改的 client 风险

- `setImage()` 的迟到响应会在 sequence 校验前写全局状态，快速连续切图仍可能被旧响应污染；
- 交叉淡化中关闭/`restore()` 时第二层未统一淡出；
- `watchFrostViewport()`、motion/hover 监听、bubbleReleaseTimers 在完整 `uninstall()` 后仍有残留；
- 占位符只保护了还原路径，React 原地 `characterData` 变化仍未纳入 observer；
- 重启键双向让位只重试 4 次，对方晚到/晚退可能不再协调；
- `resolveImageSource()` 带 `res` 时优先包内缩略图，和“桌面原图优先”注释不一致，需要明确产品策略；
- `scripts/uninstall-cleanup.ps1` 仍是子串检测 + 读取失败 fail-open，且未覆盖壳补丁/等待任务。

## 4. 结论

本轮清洗解决了可直接确认的 **Host 协议/缓存/生命周期、透明化备份、低内存恢复、宽度适配、交叉淡化、占位符还原** 问题，并把测试从 `32+126` 提升到 `35+126`。

仍不建议把本轮直接标成“全量安全修补完成”：安装器事务与并发锁、自动安装策略、发送/停止按钮语义、完整卸载清理需要下一轮单独处理。

---

## 5. 第二轮加固（v1.0.1）

根据“高风险项解决方案”，本轮继续落地：

- 删除插件加载后的自动安装定时器；重启键只在用户点击后通过 `/restart-enable` 启动。
- Host 新增单一 `RestartJobManager` 数据文件与锁：`%LOCALAPPDATA%\dsh-ui-beautify\restart\job.json` / `job.lock`，重复请求返回现有 job。
- `install-restart-key.ps1` 支持 `-JobId` / `-JobDir`，启动后写 `awaiting_dsh_exit` 握手；Host 等握手后才返回已启动，spawn error/提前退出/3 秒超时写 `failed`。
- `restart-status.json` 返回 `job` / `jobActive`。
- `apply-shell-patch.mjs` 增加 apply/restore 互斥锁、`journal.json`、未知哈希拒绝自动 rotate、已补丁但备份不匹配拒绝重打、UTF-8 字节容量检查。
- 发送键隐藏规则改为 `:not([data-dshui-keep-visible])`；`syncComposerButtons()` 给停止/继续/取消类按钮打 keep 标记，CSS 强制其可见可点。
- `uninstall()` 纳入 viewport/motion/hover 清理、bubbleRelease 定时器清理。
- `setImage()` 使用 deferCommit，只有最新序列能提交状态、候选和 localStorage。
- `fadeOutThenUninstall()` / `triggerRestore()` 先原子收尾交叉淡化。
- `resolveImageSource()` 改为桌面原图始终优先，`res` 仅作包内兜底缩略图。
- `uninstall-cleanup.ps1` 对 package.json 结构化检查，读取/解析失败改为抛错 fail-closed。
- 版本升为 `1.0.1`；README 更新；host 测试 `35/35`，client `126/126`。

仍待处理（需单独确认/下一轮）：

- `detectShellPatchInAsar()` 仍保留尾部标记兼容检测，结构级 `clean/partial/patched` 检测尚未替换；
- `apply-shell-patch` 的 journal 是基础版，尚非完整可回滚事务；restore/编排进程未写 job 完成态；
- 占位符 observer 仍未监听 `characterData`；
- 重启键双向对账仍沿用旧重试策略；
- 安装器脚本 `armRestartInstaller()` 旧导出保留，插件已不自动调用；
- `uninstall-cleanup.ps1` 的 lock/modules/cordis 仍为文本匹配，壳补丁/job 清理尚未纳入。

---

## 6. v1.0.2

- 根目录 `restart/` 目录已删除；`package.json` files 不再包含 restart；面板和标题栏重启按钮入口已移除。
- 启动动画：大字入场改为 transform 合成动画，红线改为 scaleX；移除大字 clip-path 和 width 布局补间。
- 测试：host 34/34，client 116/116（删除已不存在的重启键测试）。

---

## 7. 第三轮全量清洗与 v1.1.0 发布定稿（2026-12-26）

### 7.1 死代码与外部副作用彻底清除

- **`lib/index.js`（-440 行）**：彻底删除已废弃的重启键/壳补丁残留代码与路由（`child_process.spawn`、`randomBytes`、`original-fs`/`withRawAsarFs`、`resolveShellPatchAsarPath`、`detectShellPatchInAsar`、`armRestartInstaller`、`/restart-status.json`、`/restart-enable` 以及硬编码本机路径）；删除后 Host 半区无任何子进程、无 `app.asar` 访问、无额外写盘。
- **`lib/client.js`（-630+ 行）**：彻底清除不可达的 `restart*` 按钮注入、看护、状态探测、`__DSHUI__.restart` 与诊断面板残留行；同步将 `measureTitlebarHeight()` 中误引用已删常量 `RESTART_HOST_SELECTOR` 的问题修正为直接查询 `[data-windows-menu]`。
- **`assets/splash.html`**：接入神经网络 V2 开屏（5 层 2.5D 画布 + 镂空内阴影主标题 `DEEPSEEK HARNESS`），清除占位默认名并去掉全屏窗口边框；宿主 `SPLASH_CFG` 与 `injectSplashBridge` 显式关闭 `stayPreview` 确保正常播完揭幕。

### 7.2 隐私脱敏与文档重建

- 清理旧文档中残留的本机用户目录绝对路径，移除开发仓库已废弃的 `restart/` 与 `assets/theater.html`；
- 重写 `README.md`、`CHANGELOG.md`、`package.json` 描述与版本号（`1.1.0`），并更新 `tools/build-dist.ps1` 构建清单。

### 7.3 回归校验（v1.1.0）

- 语法检查（`--check`）：`lib/client.js`、`lib/index.js`、`test/host.test.mjs`、`test/client.test.mjs` 全通过；
- 单元测试：`host.test.mjs` `32/32` · `client.test.mjs` `122/122`（共 `154/154` 全部通过，含“Host 不含 `child_process`/`app.asar`/`powershell`/本机路径”不变式断言）；
- 实机无头浏览器测试：通过 `injectSplashBridge` 验证神经网络 V2 浅色/深色开屏与 `done` 信号正常触发。

---

## 8. 第四轮专项性能优化、安全加固与级联菜单落地（v1.2.0，2026-12-27）

### 8.1 6 项深度审查遗留项清零

1. **开屏 Canvas 性能（`assets/splash.html`）**：每帧 ~95 次 `ctx.filter = blur()` 与节点 `ctx.shadowBlur` 改为按 `(theme, dpr)` 预烘焙 1 张垂直 `wordAtlas` 离屏图集 + 1 张径向 `glowSprite`；`resize()` 缓存 `viewW`/`viewH` 消除逐帧布局读取；`rAF` 改为 `startFlow()` 启动并在 `visibilitychange` 隐藏时暂停。软件光栅实测开屏耗时由 ~8.4s 降至 ~4.0s。
2. **`postMessage` 跨文档鉴权（`lib/client.js` + `lib/index.js`）**：引入一次性 `bridgeToken`，桥接页优先发往 `location.origin`（仅 `srcdoc` 不透明源回退 `'*'`）并校验 `e.source === window.parent`；父页同时校验 `event.source === frame.contentWindow`、`data.token === bridgeToken` 与 `event.origin`（含 `srcdoc` 兜底白名单）。
3. **开屏 ARIA 语义修复（`lib/client.js`）**：移除 `#__dshui-splash` 的 `aria-hidden="true"`，改用 `role="dialog"`、`aria-modal="true"`、`aria-label`，消除与内部 `#swSkip` 按钮的无障碍冲突。
4. **菜单子串匹配收窄与焦点轮廓归一（`lib/client.js`）**：`FOCUS_RING_CLICK_SELECTOR` 与 `resolveFocusRingTarget` 改为精确类名词界（`.hRNjzW_item` / `.i9XceG_item` / `hasClassToken()`），彻底消除 `hRNjzW_itemIcon`/`itemLabel` 误命中；新增 `FOCUS_RING_INTERACTIVE_ROLES` 白名单排除菜单容器本体 `role="menu"`/`role="group"`，并屏蔽合成 `click`（`isTrusted === false` / `internalClick`）。
5. **壁纸缓存与零字节校验（`lib/index.js`）**：`statNonEmptyFile` 统一拦截 0 字节桌面图并回落包内 WebP；`/bg.png` 引入基于 `bigint stat` 的缓存，超过 50ms 命中 `304` 实现零读盘、零 SHA-256，同时保底同毫秒等长覆写不复用旧 ETag。
6. **`/diag` 写接口与 `selfRejection` 加固（`lib/index.js` + `lib/client.js`）**：`/diag` 改为仅接受 `POST` JSON + `x-dshui-action: diag`（上限 `32 KB`，超限 `413`）；`selfRejection()` 严格校验回环 `Origin` 的 `hostname` 与 `port` 与 `Host` 一致。

### 8.2 新增交互功能

- **模型级联菜单（Cascading Menu）**：仅针对模型选择菜单（`[data-model-menu-pane]` 或「模型 + 推理」双行特征，严格排除权限菜单等普通列表），悬停展开左侧镜像 + 右侧真实二级面板，支持面板开关与持久化；
- **控制面板 Light Dismiss**：点击面板外部自动关闭。

### 8.3 回归校验（v1.2.0）

- 语法检查（`--check`）：`lib/client.js`、`lib/index.js`、`test/host.test.mjs`、`test/client.test.mjs` 全通过；
- 单元测试：`host.test.mjs` `34/34` · `client.test.mjs` `127/127`（共 `161/161` 全部通过）。
