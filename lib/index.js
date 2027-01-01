/**
 * DSH UI Beautify —— Host 半区
 * ============================================================================
 * 职责（全部在 DSH 宿主的 Node 进程里跑）：
 *
 *   1. `/dsh-ui-beautify/status.json` —— 报告当前背景图解析到了哪个来源；
 *   2. `/dsh-ui-beautify/bg.png`      —— 把背景图字节喂给浏览器（桌面原图优先，
 *      包内 assets/deepseek-4k.webp 兜底）；
 *   3. `/dsh-ui-beautify/client.js`   —— 前端半区（纯浏览器 JS，无构建、无依赖，
 *      按 mtime 重读：改完刷新页面即生效，不必重启宿主）；
 *   4. `/dsh-ui-beautify/splash.html` —— 开屏动画页（用户提供的单文件 HTML，宿主注入桥接脚本后返回）；
 *   5. 把 <script defer src="/dsh-ui-beautify/client.js"> 注入 index.html。
 *
 * 注入有两条通道，桌面端与网页端各走一条：
 *   - `tapIndex`（函数变换）：网页端 index.html 每次渲染都会过一遍；
 *   - `webserver/index-inject` 结构化行：**官方 Electron 桌面壳**直接从安装包
 *     静态 dist 读 index.html，不经过 renderIndex()，只有这条通道能到。
 *     桌面壳的注入表是「宿主启动时收集一次」的，所以这一行必须在 apply() 的
 *     最开头注册（不依赖任何服务），否则会错过收集时机。
 *     该行刻意用**内联 script 并自行吞掉 onerror**（而不是 script-src 行）：
 *     桌面壳的页面侧解释器一旦 script-src 加载失败会 reject 掉整个 boot（白屏），
 *     内联行最坏只是「美化不生效」，绝不会挡住应用启动。
 *
 * 安全：所有路由都只服务本插件自己的只读资源，不写盘、不返回用户数据。
 * 仍然套一层轻量栅栏（跨站标记 / 非回环 Host + 外部 Origin）以对齐
 * DSH 自带插件的安全基线。
 */

import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

// lib/index.js -> 包根目录；这样插件被 npm link / node_modules 安装时仍然可定位。
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LIB_DIR = path.join(PACKAGE_ROOT, 'lib')

export const PLUGIN_VERSION = '1.2.3-rc.1'

/** 所有本插件路由的公共前缀。 */
export const ROUTE_PREFIX = '/dsh-ui-beautify'

/** 桌面上的默认背景图（用户明确指定的来源，优先使用）。 */
export const DESKTOP_IMAGE_NAME = 'deepseek 4k.png'

/** 可切换的桌面背景图白名单（按这个顺序出现在客户端的候选里）。 */
export const DESKTOP_IMAGE_CANDIDATES = [
  'deepseek 4k.png',
  'deepseek 黑白无水面.png',
]

/** 深色主题使用的桌面壁纸（唯一一张；浅色主题保持原来的两张不变）。 */
export const DARK_IMAGE_NAME = 'DeepSeek 暗夜模式.png'
/** 桌面上的实际文件名可能有大小写/空格差异：按顺序找。 */
export const DARK_DESKTOP_FILENAMES = [
  'DeepSeek 暗夜模式.png',
  'deepseek暗夜模式.png',
  'DeepSeek暗夜模式.png',
]

/**
 * 展示名：键是桌面真实文件名，值是切换器里显示的名字。
 * 文件名必须保持原样（要拿去读盘），只有按钮文字换掉。
 */
export const IMAGE_LABELS = {
  'deepseek 4k.png': 'deepseek',
  'DeepSeek 暗夜模式.png': '暗夜',
}

/**
 * 包内兜底图：桌面上的同名图缺失时用它。
 *
 * 键 = 桌面候选文件名（这是**对外身份**：客户端的按钮、localStorage 偏好、
 * `?img=` 参数都用它）；值 = 包内 `assets/` 下的实际文件名（纯 ASCII，
 * 避免 asar / zip / npm 里出现中文路径）。
 *
 * v0.2.31 起**两张图都随包发布** —— 换台电脑没把图拷到桌面时，切换器里依然
 * 是「deepseek / deepseek 黑白无水面」两个选项，而不是只剩一个。
 *
 * v0.7.0 起包内兜底图换 **WebP**（q90 实测：4k 1.60 MB → 0.18 MB、
 * 黑白 1.86 MB → 0.16 MB）：身份名不变，只有落盘扩展名变了。
 */
export const BUNDLED_IMAGE_NAMES = {
  'deepseek 4k.png': 'deepseek-4k.webp',
  'deepseek 黑白无水面.png': 'deepseek-bw-nowater.webp',
  'DeepSeek 暗夜模式.png': 'deepseek-dark.webp',
}

/** 兼容旧存档：全名 / 去扩展名短名 / 包内文件名（新旧扩展名都认）→ 候选身份名。 */
const IMAGE_ALIASES = (() => {
  const map = Object.create(null)
  for (const name of DESKTOP_IMAGE_CANDIDATES) {
    map[name] = name
    map[name.replace(/\.(png|webp)$/i, '')] = name
    const bundled = BUNDLED_IMAGE_NAMES[name]
    if (bundled) {
      map[bundled] = name
      map[bundled.replace(/\.(png|webp)$/i, '')] = name
      // 旧版包内文件名（.png）也要认：老存档里躺着它
      const legacy = bundled.replace(/\.webp$/i, '.png')
      map[legacy] = name
      map[legacy.replace(/\.png$/i, '')] = name
    }
  }
  for (const alt of DARK_DESKTOP_FILENAMES) {
    map[alt] = DARK_IMAGE_NAME
    map[alt.replace(/\.(png|webp)$/i, '')] = DARK_IMAGE_NAME
  }
  return map
})()

/** 取候选图对应的包内兜底文件路径（没有兜底则 null）。 */
export function bundledImagePath(name, size) {
  const bundled = Object.prototype.hasOwnProperty.call(BUNDLED_IMAGE_NAMES, name) ? BUNDLED_IMAGE_NAMES[name] : null
  if (!bundled) return null
  if (size === '1080' || size === '1440') {
    const sized = path.join(PACKAGE_ROOT, 'assets', bundled.replace(/\.webp$/i, `-${size}.webp`))
    try {
      if (fs.statSync(sized).isFile()) return sized
    } catch (err) {}
  }
  return path.join(PACKAGE_ROOT, 'assets', bundled)
}

/** 把任意写法（全名 / 短名 / 包内文件名）规范化成候选身份名；不认则 null。 */
export function normalizeImageName(name) {
  const key = String(name || '')
  return Object.prototype.hasOwnProperty.call(IMAGE_ALIASES, key) ? IMAGE_ALIASES[key] : null
}

/** 取一张图的展示名（没有特例就用去掉扩展名的文件名）。 */
export function imageLabelFor(name) {
  if (Object.prototype.hasOwnProperty.call(IMAGE_LABELS, name)) return IMAGE_LABELS[name]
  return String(name || '').replace(/\.(png|webp)$/i, '')
}

/** 包内兜底图（4k 那张，向后兼容的常量）。 */
export const BUNDLED_IMAGE_NAME = BUNDLED_IMAGE_NAMES[DESKTOP_IMAGE_NAME]

const CLIENT_JS_NAME = 'client.js'

/**
 * 前端脚本的 URL **带版本号**：换个版本就换个 URL，浏览器就不可能拿旧的缓存版本
 * （桌面壳的页面是常驻的，靠刷新很难保证拿到新脚本 —— 这是踩过的坑）。
 * 路由本身按 pathname 精确匹配，查询串不参与匹配。
 */
const CLIENT_JS_URL = `${ROUTE_PREFIX}/client.js?v=${PLUGIN_VERSION}`

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
}

const JS_HEADERS = {
  'Content-Type': 'application/javascript; charset=utf-8',
  'Cache-Control': 'no-store',
}
const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
}

/** 开屏动画：单文件 HTML（assets/splash.html，磁盘上保持原样）。 */
const SPLASH_HTML_NAME = 'splash.html'
const SPLASH_HTML_PATH = path.join(PACKAGE_ROOT, 'assets', SPLASH_HTML_NAME)


/**
 * 按 mtime 缓存文件字节：改图/改脚本后刷新页面即生效，不重启宿主。
 * cache 是调用方持有的空对象（不能是 null —— Object.assign 会抛）。
 * @returns {{ bytes: Buffer, mtimeMs: number }}
 */
function loadCached(cache, filePath) {
  const stat = fs.statSync(filePath)
  if (cache && cache.mtimeMs === stat.mtimeMs) return cache
  const next = { bytes: fs.readFileSync(filePath), mtimeMs: stat.mtimeMs }
  if (cache) Object.assign(cache, next)
  return next
}

/**
 * 解析桌面原图路径：中英文桌面目录名都要认（Windows 中文版是「桌面」，
 * 英文版是 Desktop，OneDrive 重定向后两种都可能）。
 * 命中存在的那一个；都不存在时返回首选候选路径（用于日志/错误提示）。
 *
 * @param {string} home 用户主目录
 * @param {string} [name] 图片文件名（默认用 DESKTOP_IMAGE_NAME）
 * @returns {string} 该图片在桌面上的路径
 */
export function resolveDesktopImagePath(home, name) {
  const identity = name || DESKTOP_IMAGE_NAME
  const fileNames = identity === DARK_IMAGE_NAME ? DARK_DESKTOP_FILENAMES : [identity]
  const bases = [path.join(home, 'Desktop'), path.join(home, '桌面'), path.join(home, 'OneDrive', 'Desktop'), path.join(home, 'OneDrive', '桌面')]
  for (const base of bases) {
    for (const fileName of fileNames) {
      const file = path.join(base, fileName)
      try {
        if (fs.statSync(file).isFile()) return file
      } catch (err) {}
    }
  }
  return path.join(bases[0], fileNames[0])
}

/**
 * 列出一张候选图的**可用来源**：桌面原图优先 → 包内兜底图。
 * 只认白名单里的文件名 —— 不对桌面做任意文件读取。
 *
 * @param {string} home 用户主目录
 * @returns {Array<{ name: string, source: 'desktop' | 'bundled', path: string, bytes: number }>}
 */
export function listAvailableImages(home) {
  const found = []
  for (const name of DESKTOP_IMAGE_CANDIDATES) {
    const attempts = [
      { source: 'desktop', file: resolveDesktopImagePath(home, name) },
      { source: 'bundled', file: bundledImagePath(name) },
    ]
    for (const attempt of attempts) {
      if (!attempt.file) continue
      try {
        const stat = fs.statSync(attempt.file)
        if (stat.isFile() && stat.size > 0) {
          found.push({ name, source: attempt.source, path: attempt.file, bytes: stat.size })
          break
        }
      } catch (err) {}
    }
  }
  return found
}

/** 深色主题可用的壁纸（桌面原图优先 → 包内兜底图）。 */
export function listAvailableDarkImages(home) {
  const name = DARK_IMAGE_NAME
  const attempts = [
    { source: 'desktop', file: resolveDesktopImagePath(home, name) },
    { source: 'bundled', file: bundledImagePath(name) },
  ]
  for (const attempt of attempts) {
    if (!attempt.file) continue
    try {
      const stat = fs.statSync(attempt.file)
      if (stat.isFile() && stat.size > 0) return [{ name, source: attempt.source, path: attempt.file, bytes: stat.size }]
    } catch (err) {}
  }
  return []
}

function statNonEmptyFile(file) {
  const stat = fs.statSync(file)
  if (!stat.isFile() || stat.size <= 0) throw new Error('not a non-empty regular file')
  return stat
}

/**
 * 解析壁纸命中元信息（不读字节）：桌面原图优先 → 包内兜底图，自动跳过 0 字节文件。
 */
export function resolveImageMeta(home, name, size) {
  const identity = normalizeImageName(name) || DESKTOP_IMAGE_NAME
  const attempts = []
  // 桌面原图始终优先；res 只用于桌面图缺失时的包内缩略图兜底。
  attempts.push({ source: 'desktop', file: resolveDesktopImagePath(home, identity) })
  const sized = bundledImagePath(identity, size)
  if (sized && size) attempts.push({ source: 'bundled', file: sized })
  attempts.push({ source: 'bundled', file: bundledImagePath(identity) })
  const misses = []
  for (const attempt of attempts) {
    if (!attempt.file) continue
    try {
      const stat = statNonEmptyFile(attempt.file)
      return {
        name: identity,
        source: attempt.source,
        file: attempt.file,
        size: stat.size,
      }
    } catch (err) {
      misses.push(`${attempt.source}: ${String((err && err.message) || err)}`)
    }
  }
  throw new Error(`背景图不可用（${misses.join(' | ')}）`)
}

/**
 * 按**候选身份名**取图：桌面原图优先 → 包内兜底图。
 * @param {string} home 用户主目录
 * @param {string} [name] 候选身份名（全名/短名/包内文件名都认；不认则回落默认图）
 * @returns {{ name: string, source: 'desktop' | 'bundled', file: string, bytes: Buffer }}
 * @throws {Error} 两处都没有时抛错（调用方转 404/JSON 错误）
 */
export function resolveImageSource(home, name, size) {
  const meta = resolveImageMeta(home, name, size)
  return {
    name: meta.name,
    source: meta.source,
    file: meta.file,
    bytes: fs.readFileSync(meta.file),
  }
}

/**
 * 背景图解析顺序：桌面原图 → 包内兜底图（按候选身份名挑兜底文件）。
 * 路由现在走 `resolveImageSource()`（它同时给出身份名）；这个按路径的变体保留给
 * 单测与外部调用，语义一致。
 * @param {string} desktopPath
 * @param {string} [name] 候选身份名（决定用哪个包内兜底文件）
 * @returns {{ source: 'desktop' | 'bundled', file: string, bytes: Buffer }}
 * @throws {Error} 两处都不存在时抛错（调用方转 404/JSON 错误）
 */
export function resolveBackgroundBytes(desktopPath, name) {
  const candidates = [{ source: 'desktop', file: desktopPath }]
  const bundled = bundledImagePath(normalizeImageName(name) || DESKTOP_IMAGE_NAME)
  if (bundled) candidates.push({ source: 'bundled', file: bundled })
  const misses = []
  for (const candidate of candidates) {
    try {
      statNonEmptyFile(candidate.file)
      return { source: candidate.source, file: candidate.file, bytes: fs.readFileSync(candidate.file) }
    } catch (err) {
      misses.push(`${candidate.source}: ${String((err && err.message) || err)}`)
    }
  }
  throw new Error(`背景图不可用（${misses.join(' | ')}）`)
}

/**
 * 开屏动画页的「桥接注入」：磁盘上的 assets/splash.html 保持原样，只在**返回浏览器的那一份**
 * 里往 `<head>` 后插入一小段脚本：
 *
 *   1. `?cfg=<urlencoded JSON>` → `window.__DSH_STARTUP__`（开屏页自己的配置接口）；
 *   2. 隐藏它自带的「假界面 mock」和控制台（集成态不需要）；
 *   3. 结束时 `postMessage({__dshuiSplash:"done"})` 给父页面；父页面也能发 skip；
 *   4. JS 异常 `postMessage({__dshuiSplash:"error"})`，父页面据此兜底揭幕。
 *
 * 这样开屏页以后还能单独迭代（换文件即可），插件这边不用改。
 */
export function injectSplashBridge(html) {
  const bridge = [
    '<style>#mockApp,#d2console,#swCfg,#swCard{display:none!important}html,body{background:transparent!important}</style>',
    '<script>',
    '(function(){',
    'var cfg={};',
    'try{var q=new URLSearchParams(location.search);var raw=q.get("cfg");if(!raw&&typeof window.name==="string"&&window.name.indexOf("__dshui_cfg=")===0){raw=decodeURIComponent(window.name.slice(12));}if(raw)cfg=JSON.parse(raw)||{};}catch(e){}',
    'if(!("stayPreview" in cfg))cfg.stayPreview=false;',
    'window.__DSH_STARTUP__=cfg;',
    /* 0.8.0：Windows 原生窗口按钮（最小化/最大化/关闭）在标题栏区域上方，
     * 开屏页顶部文字（品牌/步骤计数/SKIP）会被挡住 —— 按父页面量出的标题栏高度整体下移。 */
    'try{var tb=Number(cfg.titlebar);if(tb>0&&tb<120){var st=document.createElement("style");' +
      'st.textContent="#sw-root{padding-top:"+Math.max(52,52+tb-40)+"px!important}";' +
      'document.head.appendChild(st);}}catch(e){}',
    'var parentOrigin=(location.origin&&location.origin!=="null")?location.origin:"*";',
    'function send(msg){try{if(window.parent&&window.parent!==window){if(cfg&&cfg.bridgeToken)msg.token=cfg.bridgeToken;window.parent.postMessage(msg,parentOrigin)}}catch(e){}}',
    'window.addEventListener("dsh-startup:done",function(){send({__dshuiSplash:"done"})},false);',
    'window.addEventListener("error",function(e){send({__dshuiSplash:"error",message:String((e&&e.message)||e).slice(0,300)})},false);',
    'window.addEventListener("unhandledrejection",function(e){send({__dshuiSplash:"error",message:String((e&&e.reason&&e.reason.message)||(e&&e.reason)||e).slice(0,300)})},false);',
    'window.addEventListener("message",function(e){if(e.source!==window.parent)return;if(parentOrigin!=="*"&&e.origin!==parentOrigin)return;var d=e&&e.data;if(!d||d.__dshuiSplash!=="skip")return;if(cfg&&cfg.bridgeToken&&d.token!==cfg.bridgeToken)return;try{var api=window.DSH11_SPLASH_API__||window.DSH2_SPLASH_API__;if(api&&api.skip)api.skip();}catch(err){send({__dshuiSplash:"error",message:String((err&&err.message)||err).slice(0,300)})}},false);',
    'send({__dshuiSplash:"playing"});',
    '})();',
    '</script>',
  ].join('')
  const headMatch = /<head\b[^>]*>/i.exec(html)
  if (!headMatch) return bridge + html
  const headEnd = headMatch.index + headMatch[0].length
  return html.slice(0, headEnd) + bridge + html.slice(headEnd)
}

/**
 * 轻量信任栅栏：与 DSH 自带插件同口径的最小校验。
 * 只读路由，拒绝跨站与「外部 Origin + 非回环 Host」的组合即可。
 * @returns {number | null} 需要拒绝时返回状态码，放行返回 null
 */
export function selfRejection(req) {
  try {
    const headers = (req && req.headers) || {}
    const host = String(headers.host || '').trim()
    if (!host || /[\s/\\@?#]/.test(host) || /:$/.test(host)) return 403 // 缺 Host / userinfo/query/fragment/尾冒号 → 拒
    // 支持 DSH 的 trustedHosts / HTTPS 反代：协议优先取反向代理头，同源比较仍严格。
    const forwardedProto = String(headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
    const reqProtocol = forwardedProto === 'https' ? 'https:' : 'http:'
    let reqUrl
    try {
      reqUrl = new URL(`${reqProtocol}//${host}`)
    } catch (err) {
      return 403
    }
    const hostname = reqUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (!hostname) return 403
    const reqPort = reqUrl.port || (reqProtocol === 'https:' ? '443' : '80')
    const loopback =
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname === '::1' ||
      /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(hostname)
    const site = String(headers['sec-fetch-site'] || '').toLowerCase()
    if (site === 'cross-site') return 403
    const origin = headers.origin
    if (origin === 'null') return 403
    if (typeof origin === 'string' && origin) {
      let originUrl
      try {
        originUrl = new URL(origin)
      } catch (err) {
        return 403
      }
      // Origin 必须是规范 origin（无 userinfo/path/query/hash），且协议、主机、端口都与请求同源。
      if (originUrl.origin !== origin || originUrl.protocol !== reqProtocol) return 403
      const originHostname = originUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '')
      const originPort = originUrl.port || (reqProtocol === 'https:' ? '443' : '80')
      const originLoopback =
        originHostname === 'localhost' ||
        originHostname.endsWith('.localhost') ||
        originHostname === '::1' ||
        /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(originHostname)
      if (!originLoopback) return 403 // 外部 Origin → 拒
      if (originHostname !== hostname || originPort !== reqPort) return 403 // 严格同源 host:port 校验
    }
    return null
  } catch (err) {
    return 403
  }
}

/**
 * 注入到桌面壳 index.html 的那一行（内联 script，自己建 <script> 并吞掉 onerror）。
 *
 * 为什么不是 `script-src` 行：桌面壳的页面侧解释器对两种行的处理不对称 ——
 * `script-src` 一旦加载失败会 reject 掉整个 boot（白屏），而内联行由我们自己
 * 建标签并吞掉 onerror，最坏情况只是「美化没生效」，绝不会挡住应用启动。
 */
export const DESKTOP_INJECT_ROW_TEXT =
  '(function(){try{var d=document.body||document.head||document.documentElement;if(!d)return;' +
  `var s=document.createElement("script");s.defer=true;s.src="${CLIENT_JS_URL}";` +
  's.onerror=function(){};d.appendChild(s)}catch(e){}})()'

export default {
  name: 'dsh-ui-beautify',

  /**
   * Cordis 插件入口。
   * @param {import('cordis').Context} root
   */
  apply(root) {
    /** 用户主目录只解析一次：桌面图与候选列表必须用同一份基准。 */
    const home = process.env.USERPROFILE || process.env.HOME || ''
    const resolvedDesktopPath = resolveDesktopImagePath(home)

    const disposers = []
    const cache = { client: {}, splash: {} }

    // ── ① 桌面壳注入行：必须最先注册（注入表在宿主启动时一次性收集）──────────
    try {
      disposers.push(
        root.on('webserver/index-inject', (table) => {
          try {
            if (!Array.isArray(table)) return
            for (const row of table) {
              if (!row) continue
              if (row.kind === 'script-src' && row.src === `${ROUTE_PREFIX}/client.js`) return
              if (row.kind === 'script' && typeof row.text === 'string' && row.text.includes(`${ROUTE_PREFIX}/client.js`)) return
            }
            table.push({ kind: 'script', placement: 'body', text: DESKTOP_INJECT_ROW_TEXT })
          } catch (err) {}
        }),
      )
    } catch (err) {
      try {
        console.warn('[dsh-ui-beautify] webserver/index-inject 订阅失败（桌面端可能不自动注入）：', err && err.message)
      } catch (inner) {}
    }

    // ── ② 路由与网页端注入：等 webServer 就绪 ────────────────────────────────
    root.inject(['webServer'], (ctx) => {
      const webServer = ctx.webServer

      /**
       * 统一注册入口：所有路由都自动套上信任栅栏，
       * 并返回 ctx.webServer.register() 给的 disposer（卸载时用它摘掉路由）。
       */
      const registerRoute = (route) => {
        const inner = route.handler
        return webServer.register(
          Object.assign({}, route, {
            handler: async (req, res) => {
              const rejection = selfRejection(req)
              if (rejection) {
                res.writeHead(rejection, { 'Content-Type': 'text/plain; charset=utf-8' })
                res.end('forbidden')
                return
              }
              return inner(req, res)
            },
          }),
        )
      }

      /**
       * 客户端可以按名字点图：`?img=<文件名或去扩展名的短名>`。
       * 只认白名单里的文件名 —— 不对桌面做任意文件读取。
       * 别名（短名 / 新旧包内文件名）统一走 `normalizeImageName`（v0.7.0）。
       * @returns {string | null} 命中的身份名，未命中返回 null（调用方用默认图）
       */
      const pickImageName = (req) => {
        let wanted = ''
        try {
          wanted = new URL(req.url || '/', 'http://localhost').searchParams.get('img') || ''
        } catch (err) {
          return null
        }
        if (!wanted) return null
        return normalizeImageName(wanted)
      }
      const pickSize = (req) => {
        try {
          const value = String(new URL(req.url || '/', 'http://localhost').searchParams.get('res') || '')
          return value === '1080' || value === '1440' ? value : ''
        } catch (err) { return '' }
      }
      const pickTheme = (req) => {
        try {
          const theme = String(new URL(req.url || '/', 'http://localhost').searchParams.get('theme') || '').toLowerCase()
          return theme === 'dark' || theme === 'light' ? theme : ''
        } catch (err) {
          return ''
        }
      }

      // 布局诊断通道（内存态、不落盘）：
      //   前端 POST /dsh-ui-beautify/diag（JSON body + x-dshui-action: diag，限 32KB）
      //   任意方 GET /dsh-ui-beautify/diag.json → 读回最近一次上报
      let lastClientDiag = null
      let diagHistory = []
      const DIAG_MAX_BYTES = 32 * 1024
      const readPostBody = (req, maxBytes) =>
        new Promise((resolve, reject) => {
          if (typeof req.body === 'string') {
            if (Buffer.byteLength(req.body, 'utf8') > maxBytes) reject(new Error('PAYLOAD_TOO_LARGE'))
            else resolve(req.body)
            return
          }
          if (Buffer.isBuffer(req.body)) {
            if (req.body.length > maxBytes) reject(new Error('PAYLOAD_TOO_LARGE'))
            else resolve(req.body.toString('utf8'))
            return
          }
          if (req.body && typeof req.body === 'object') {
            try {
              const serialized = JSON.stringify(req.body)
              if (Buffer.byteLength(serialized, 'utf8') > maxBytes) reject(new Error('PAYLOAD_TOO_LARGE'))
              else resolve(serialized)
            } catch (err) {
              reject(err)
            }
            return
          }
          if (typeof req.on !== 'function') {
            resolve('')
            return
          }
          const chunks = []
          let total = 0
          let done = false
          const finishErr = (err) => {
            if (done) return
            done = true
            reject(err)
          }
          req.on('data', (chunk) => {
            if (done) return
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
            total += buf.length
            if (total > maxBytes) {
              finishErr(new Error('PAYLOAD_TOO_LARGE'))
              return
            }
            chunks.push(buf)
          })
          req.on('end', () => {
            if (done) return
            done = true
            resolve(Buffer.concat(chunks).toString('utf8'))
          })
          req.on('aborted', () => finishErr(new Error('REQUEST_ABORTED')))
          req.on('close', () => {
            if (!done && !req.complete) finishErr(new Error('REQUEST_ABORTED'))
          })
          req.on('error', finishErr)
        })
      disposers.push(
        registerRoute({
          kind: 'exact',
          path: `${ROUTE_PREFIX}/diag.json`,
          handler: (req, res) => {
            res.writeHead(200, JSON_HEADERS)
            res.end(JSON.stringify({ ok: true, report: lastClientDiag, history: diagHistory }))
          },
        }),
      )
      disposers.push(
        registerRoute({
          kind: 'exact',
          path: `${ROUTE_PREFIX}/diag`,
          handler: async (req, res) => {
            if (String((req && req.method) || 'GET').toUpperCase() !== 'POST') {
              res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'POST' })
              res.end('method not allowed')
              return
            }
            const headers = (req && req.headers) || {}
            const action = String(headers['x-dshui-action'] || headers['X-Dshui-Action'] || '')
            if (action !== 'diag') {
              res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
              res.end('forbidden')
              return
            }
            let raw = ''
            try {
              raw = await readPostBody(req, DIAG_MAX_BYTES)
            } catch (err) {
              if (err && err.message === 'PAYLOAD_TOO_LARGE') {
                res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' })
                res.end('payload too large')
              } else {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
                res.end('bad request')
              }
              return
            }
            res.writeHead(204, { 'Cache-Control': 'no-store' })
            res.end()
            if (!raw || raw.length > DIAG_MAX_BYTES) return
            try {
              const report = JSON.parse(raw)
              lastClientDiag = report
              const win = report && report.win ? String(report.win) : ''
              const at = report && report.at ? Number(report.at) : 0
              const motion = report && report.motion
              diagHistory.unshift({
                win,
                at,
                version: report && report.version,
                mode: report && report.mode,
                motion: motion
                  ? { fps: motion.fps, frameMsP95: motion.frameMsP95, animating: motion.animating }
                  : null,
              })
              if (diagHistory.length > 6) diagHistory = diagHistory.slice(0, 6)
            } catch (err) {}
          },
        }),
      )

      // 背景图状态：给前端探测用（是否存在、来自哪里、字节数、有哪些图可切）。
      disposers.push(
        registerRoute({
          kind: 'exact',
          path: `${ROUTE_PREFIX}/status.json`,
          handler: (req, res) => {
            res.writeHead(200, JSON_HEADERS)
            const requested = pickImageName(req)
            const theme = pickTheme(req)
            const darkImages = listAvailableDarkImages(home)
            const wanted = requested || (theme === 'dark' && darkImages.length ? darkImages[0].name : null)
            const size = pickSize(req)
            const suffix = (wanted ? `?img=${encodeURIComponent(wanted)}` : '') + (size ? `${wanted ? '&' : '?'}res=${size}` : '')
            const images = listAvailableImages(home)
            const mapEntry = (entry) => ({
              name: entry.name,
              label: imageLabelFor(entry.name),
              bytes: entry.bytes,
              /** 这张图是从桌面读的，还是包内兜底图。 */
              source: entry.source,
            })
            const listPayload = images.map(mapEntry)
            const darkPayload = darkImages.map(mapEntry)
            try {
              const resolved = resolveImageMeta(home, wanted, size)
              res.end(
                JSON.stringify({
                  ok: true,
                  plugin: 'dsh-ui-beautify',
                  version: PLUGIN_VERSION,
                  source: resolved.source,
                  /** 身份名（客户端的按钮高亮与偏好都用它，不因来源而变）。 */
                  file: resolved.name,
                  /** 实际读到的那个文件的文件名（桌面图 = 原名，兜底图 = assets 里的名字）。 */
                  filePath: path.basename(resolved.file),
                  bytes: resolved.size,
                  url: `${ROUTE_PREFIX}/bg.png${suffix}`,
                  /** 开屏动画页地址（0.8.0）：前端按它加 ?cfg= 配置后塞进 iframe。 */
                  splashUrl: `${ROUTE_PREFIX}/splash.html?v=${PLUGIN_VERSION}`,
                  /** 本机登录名（只给开屏后的欢迎卡片用；不落盘、不外发）。 */
                  user: String(process.env.USERNAME || process.env.USER || '').slice(0, 32),
                  /** 可切换的图（浅色：桌面图 + 包内兜底图，客户端切换器用）。 */
                  images: listPayload,
                  /** 深色主题可切换的图（桌面原图优先 → 包内兜底图）。 */
                  darkImages: darkPayload,
                  /** 本次请求显式要的主题（light/dark；空 = 自动）。 */
                  theme,
                }),
              )
            } catch (err) {
              res.end(
                JSON.stringify({
                  ok: false,
                  plugin: 'dsh-ui-beautify',
                  version: PLUGIN_VERSION,
                  error: String((err && err.message) || err).slice(0, 300),
                  images: listPayload,
                }),
              )
            }
          },
        }),
      )

      // 背景图字节。带 ETag：命中就 304，避免每次刷新都重传 2 MB。
      //
      // ⚠️ ETag 必须是**纯 ASCII**：Node 的 HTTP 头只能是 Latin-1，
      // 之前把文件名（如「deepseek 黑白.png」）直接塞进 ETag，writeHead 会抛
      // ERR_INVALID_CHAR，被外层兜成 400 —— 表现就是「中文名的图切不过去」。
      // 这里改成文件名的 sha1 十六进制摘要。
      // v0.7.0：Content-Type 按**字节魔数**给（桌面原图是 PNG、包内兜底是 WebP；
      // 别信扩展名 —— 万一哪天桌面图被换成别的格式也能正确解码）。
      const bgCache = new Map()
      disposers.push(
        registerRoute({
          kind: 'exact',
          path: `${ROUTE_PREFIX}/bg.png`,
          handler: (req, res) => {
            let meta
            const wanted = pickImageName(req)
            try {
              meta = resolveImageMeta(home, wanted, pickSize(req))
            } catch (err) {
              res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
              res.end(String((err && err.message) || err).slice(0, 300))
              return
            }
            let statBig
            try {
              statBig = fs.statSync(meta.file, { bigint: true })
            } catch (err) {
              res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
              res.end(String((err && err.message) || err).slice(0, 300))
              return
            }
            const now = Date.now()
            const ifNoneMatch = String((req.headers && req.headers['if-none-match']) || '')
            const cached = bgCache.get(meta.file)
            const statMatches = !!(
              cached &&
              cached.source === meta.source &&
              cached.size === statBig.size &&
              cached.mtimeNs === statBig.mtimeNs &&
              cached.ctimeNs === statBig.ctimeNs
            )
            // 距上次读盘超过 50ms 且 stat 未变：直接命中元数据缓存，零读盘、零 SHA-256。
            // stat（bigint mtime/ctime/size）未变即命中；50ms 时间窗仅作同刻写入兜底，不能拖慢连续请求。
            if (statMatches && (now - cached.cachedAt > 50 || cached.bytes.length > 0)) {
              if (ifNoneMatch === cached.etag) {
                res.writeHead(304, { ETag: cached.etag })
                res.end()
                return
              }
              res.writeHead(200, {
                'Content-Type': cached.contentType,
                'Content-Length': String(cached.bytes.length),
                'Cache-Control': 'no-cache',
                ETag: cached.etag,
                'X-Dsniang-Source': cached.source,
              })
              res.end(cached.bytes)
              return
            }
            let bytes
            try {
              bytes = fs.readFileSync(meta.file)
              if (!bytes.length) throw new Error('empty image file')
            } catch (err) {
              res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
              res.end(String((err && err.message) || err).slice(0, 300))
              return
            }
            const head = bytes.length >= 12 ? bytes.toString('latin1', 0, 12) : ''
            const contentType =
              head.slice(0, 4) === 'RIFF' && head.slice(8, 12) === 'WEBP' ? 'image/webp' : 'image/png'
            // 内容摘要参与 ETag：同路径等长替换也必须让浏览器拿到新图。
            const tag = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
            const etag = `"${bytes.length}-${meta.source}-${tag}"`
            if (bgCache.size >= 16) bgCache.delete(bgCache.keys().next().value)
            bgCache.set(meta.file, {
              source: meta.source,
              size: statBig.size,
              mtimeNs: statBig.mtimeNs,
              ctimeNs: statBig.ctimeNs,
              cachedAt: now,
              etag,
              contentType,
              bytes,
            })
            if (ifNoneMatch === etag) {
              res.writeHead(304, { ETag: etag })
              res.end()
              return
            }
            res.writeHead(200, {
              'Content-Type': contentType,
              'Content-Length': String(bytes.length),
              'Cache-Control': 'no-cache',
              ETag: etag,
              'X-Dsniang-Source': meta.source,
            })
            res.end(bytes)
          },
        }),
      )

      // 开屏动画页（0.8.0）：单文件 HTML + 桥接注入；不读盘、不发外部请求。
      disposers.push(
        registerRoute({
          kind: 'exact',
          path: `${ROUTE_PREFIX}/splash.html`,
          handler: (req, res) => {
            let entry
            try {
              entry = loadCached(cache.splash, SPLASH_HTML_PATH)
            } catch (err) {
              res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
              res.end('splash unavailable')
              return
            }
            res.writeHead(200, HTML_HEADERS)
            res.end(injectSplashBridge(entry.bytes.toString('utf8')))
          },
        }),
      )


      // 前端半区脚本：按 mtime 重读，改完刷新页面即生效。
      disposers.push(
        registerRoute({
          kind: 'exact',
          path: `${ROUTE_PREFIX}/client.js`,
          handler: (req, res) => {
            let entry
            try {
              entry = loadCached(cache.client, path.join(LIB_DIR, CLIENT_JS_NAME))
            } catch (err) {
              res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
              res.end('client.js unavailable')
              return
            }
            res.writeHead(200, JS_HEADERS)
            res.end(entry.bytes)
          },
        }),
      )

      // 网页端形态：往 index.html 里塞一行 defer script（桌面端不走这条路）。
      disposers.push(
        webServer.tapIndex((html) => {
          if (typeof html !== 'string') return html
          if (html.includes(`${ROUTE_PREFIX}/client.js`)) return html
          const tag = `<script defer src="${CLIENT_JS_URL}"></script>`
          if (html.includes('</body>')) return html.replace('</body>', `${tag}</body>`)
          return html + tag
        }),
      )

      try {
        console.log(
          `[dsh-ui-beautify] DSH UI Beautify v${PLUGIN_VERSION} 已挂载：` +
            `${ROUTE_PREFIX}/client.js · 背景源 ${resolvedDesktopPath}`,        )
      } catch (err) {}

      // 插件卸载时撤掉所有路由与注入。
      ctx.effect(
        () => () => {
          for (const dispose of disposers) {
            try {
              dispose()
            } catch (err) {}
          }
        },
        'dsh-ui-beautify routes',
      )
    })
  },
}
