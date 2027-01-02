/**
 * client.js (v0.2.4) 的行为测试。
 *
 * 设计（v0.2.4）：
 *   - 默认模式 = 关闭（一切恢复默认，什么都不挂）；
 *   - 「纹理」= multiply 混合 + 浓度滑块；
 *   - 「待更新」= 占位按钮，点了只提示；
 *   - 回归护栏：任何模式下页面已有元素的布局样式一个字节都不许变。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { attachWindowsMenu, buildChatDom, createDom } from './fake-dom.js'

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const CLIENT_SOURCE = fs.readFileSync(path.join(TEST_DIR, '..', 'lib', 'client.js'), 'utf8')

/** 在桩环境里跑一遍 client.js。 */
function runClient(dom, options) {
  const opts = options || {}
  // 0.8.0：开屏默认播放会遮住胶囊（新增的隐藏逻辑），不研究开屏的用例默认先关掉；
  // 研究开屏的用例显式传 { splash: true }。
  if (opts.splash !== true) {
    try {
      dom.window.localStorage.setItem('__dshui.splash.v1', JSON.stringify({ enabled: false }))
    } catch (err) {
      /* 桩里 localStorage 不可用时忽略 */
    }
  }
  const logs = []
  const requested = opts.requested || []
  const images = opts.statusImages || []
  const darkImages = opts.statusDarkImages || []
  const context = {
    window: dom.window,
    document: dom.document,
    // 0.6.5 起带上观察器桩：DOM 变化攒进队列，测试用 dom.flushMutations() 派发
    // （= 真实世界那一次"绘制之前的微任务"，client 的抢修就发生在那一刻）
    MutationObserver: dom.MutationObserver,
    // 0.7.0 帧探针的单调时钟（桩里跟着 advance() 走，帧率可以精确断言）
    performance: dom.window.performance,
    setTimeout: dom.setTimeout,
    clearTimeout: dom.clearTimeout,
    console: {
      log: (...args) => logs.push(args.join(' ')),
      warn: (...args) => logs.push(args.join(' ')),
      error: (...args) => logs.push(args.join(' ')),
    },
    fetch: (url) => {
      requested.push(String(url))
      return Promise.resolve({
        ok: opts.statusOk !== false,
        json: () => {
          if (opts.statusPayload !== undefined) return Promise.resolve(opts.statusPayload)
          const wanted = /[?&]img=([^&]+)/.exec(String(url))
          const name = wanted ? decodeURIComponent(wanted[1]) : null
          const file = name || (images[0] && images[0].name) || null
          return Promise.resolve({
            ok: true,
            source: 'desktop',
            file,
            url: '/dsh-ui-beautify/bg.png' + (name ? '?img=' + encodeURIComponent(name) : ''),
            bytes: 123,
            images,
            darkImages,
            user: opts.statusUser || '',
          })
        },
      })
    },
  }
  context.globalThis = context
  context.self = context
  vm.createContext(context)
  new vm.Script(CLIENT_SOURCE, { filename: 'client.js' }).runInContext(context)
  return { context, api: dom.window.__DSHUI__, logs, requested }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
/** 与 lib/client.js 的 SPLASH_FADE_MS 保持一致（360ms）。 */
const SPLASH_FADE_MS_FOR_TEST = 360

const layerOf = (dom) => dom.document.querySelectorAll('#__dshui-layer')[0] || null
const styleTagOf = (dom) => dom.document.getElementById('__dshui-style')
const pillOf = (dom) => dom.document.getElementById('__dshui-pill')
const pillText = (dom) => {
  const pill = pillOf(dom)
  const span = pill && pill.querySelector('.__dshui-pill-text')
  return span ? span.textContent : null
}

function clickOn(dom, node) {
  const event = { type: 'click', target: node, button: 0, defaultPrevented: false }
  dom.document.dispatchEvent(event)
  return event
}

/** 页面里所有元素（不含插件自己的节点）的"布局相关内联样式"快照。 */
function layoutSnapshot(dom) {
  const out = []
  const OURS = new Set([
    '__dshui-layer',
    '__dshui-layer2',
    '__dshui-diag',
    '__dshui-switcher',
    '__dshui-pill',
    '__dshui-style',
    '__dshui-splash',
    '__dshui-welcome',
    '__dshui-send-caps',
    '__dshui-focus-ring-box',
  ])
  const walk = (node) => {
    const ours = node.nodeType === 1 && OURS.has(node.id)
    if (ours) return // 插件自己的节点连同子树一起跳过
    if (node.nodeType === 1 && node.tagName !== 'STYLE' && node.tagName !== 'SCRIPT') {
      out.push(
        [
          node.tagName + '.' + node.className,
          node.style.getPropertyValue('position'),
          node.style.getPropertyValue('overflow'),
          node.style.getPropertyValue('z-index'),
          node.style.getPropertyValue('display'),
          node.style.getPropertyValue('width'),
          node.style.getPropertyValue('height'),
          node.style.getPropertyValue('pointer-events'),
        ].join('|'),
      )
    }
    for (const child of node.childNodes) walk(child)
  }
  walk(dom.document)
  return out.join('\n')
}

test('显式关闭（off）：不挂层、不插样式、不碰页面', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'off')
  const before = layoutSnapshot(dom)
  const { api } = runClient(dom)
  await flush()

  assert.equal(api.status().mode, 'off', '显式设为 off 时应保持关闭')
  assert.equal(layerOf(dom), null, '关闭模式不该挂层')
  assert.equal(styleTagOf(dom), null, '关闭模式不该插样式')
  assert.equal(layoutSnapshot(dom), before)
})

test('常驻入口：默认回到 v0.2.11 的位置（窗口左上角 10,10），点一下开面板、再点关面板', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  const pill = pillOf(dom)
  assert.ok(pill, '应有常驻入口')
  assert.equal(pill.parentNode, dom.body)
  assert.equal(pill.style.getPropertyValue('position'), 'fixed', '入口必须固定定位，不参与页面布局')
  assert.equal(pill.style.getPropertyValue('left'), '10px', '默认位置 = 上一版（窗口左上角）')
  assert.equal(pill.style.getPropertyValue('top'), '10px', '默认位置 = 上一版（窗口左上角）')
  assert.equal(pill.style.getPropertyValue('cursor'), 'grab', '应提示可以拖动')
  assert.equal(pill.getAttribute('data-dshui-ignore'), '', '入口必须标记为插件自己的节点，不算"点背景"')
  assert.equal(pillText(dom), 'DSH UI · 静态 · 背景', '默认入口显示静态背景模式')

  // 点入口 → 开面板，面板贴在入口正下方
  pill._listeners.click[0]({ type: 'click', target: pill, stopPropagation() {} })
  const box = dom.document.querySelectorAll('#__dshui-switcher')[0]
  assert.ok(box, '点入口应开面板')
  assert.equal(box.style.getPropertyValue('left'), '10px', '面板应与入口左对齐')
  assert.equal(box.style.getPropertyValue('top'), '52px', '面板应贴在入口下方（10 + 42）')
  assert.equal(api.status().override, false, '点入口不该触发背景恢复')

  // 再点 → 收面板
  pill._listeners.click[0]({ type: 'click', target: pill, stopPropagation() {} })
  assert.equal(dom.document.querySelectorAll('#__dshui-switcher').length, 0, '再点入口应收起面板')
})

/** 模拟一次拖动手势（pointerdown → pointermove → pointerup）。 */
function dragPill(dom, from, to) {
  const pill = pillOf(dom)
  pill._listeners.pointerdown[0]({
    type: 'pointerdown',
    button: 0,
    clientX: from.x,
    clientY: from.y,
    pointerId: 1,
    stopPropagation() {},
  })
  dom.document.dispatchEvent({ type: 'pointermove', clientX: to.x, clientY: to.y })
  dom.document.dispatchEvent({ type: 'pointerup' })
  return pill
}

test('常驻入口：可拖动，位置写入 localStorage 并在重启后恢复', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  dragPill(dom, { x: 100, y: 100 }, { x: 460, y: 380 })
  const pill = pillOf(dom)
  assert.equal(pill.style.getPropertyValue('left'), '370px', '横向应跟随鼠标位移（100→460 即 +360）')
  assert.equal(pill.style.getPropertyValue('top'), '290px', '纵向应跟随鼠标位移（100→380 即 +280）')
  assert.equal(
    dom.window.localStorage.getItem('__dshui.pill'),
    JSON.stringify({ left: 370, top: 290 }),
    '拖动结束后应记住位置',
  )

  // 拖动结束后浏览器会补发一个 click —— 不应被当成点击（面板不打开）
  pill._listeners.click[0]({ type: 'click', target: pill, stopPropagation() {} })
  assert.equal(dom.document.querySelectorAll('#__dshui-switcher').length, 0, '拖动补发的 click 不应开面板')

  // 真正的点击 → 开面板，且面板跟随入口位置
  pill._listeners.click[0]({ type: 'click', target: pill, stopPropagation() {} })
  const box = dom.document.querySelectorAll('#__dshui-switcher')[0]
  assert.ok(box, '点击应开面板')
  assert.equal(box.style.getPropertyValue('left'), '370px', '面板应跟随入口横向位置')
  assert.equal(box.style.getPropertyValue('top'), '332px', '面板应贴在入口下方（290 + 42）')
  void api

  // 模拟重启：新页面 + 同一份 localStorage
  const dom2 = buildChatDom()
  dom2.window.localStorage.setItem('__dshui.pill', dom.window.localStorage.getItem('__dshui.pill'))
  runClient(dom2)
  await flush()
  assert.equal(pillOf(dom2).style.getPropertyValue('left'), '370px', '重启后应记得位置（left）')
  assert.equal(pillOf(dom2).style.getPropertyValue('top'), '290px', '重启后应记得位置（top）')
})

test('常驻入口：拖动时不会误触发点击，轻微抖动仍算点击', async () => {
  const dom = buildChatDom()
  runClient(dom)
  await flush()

  // 抖动 2px（小于阈值）→ 仍算点击，面板打开
  dragPill(dom, { x: 100, y: 100 }, { x: 102, y: 101 })
  const pill = pillOf(dom)
  assert.equal(pill.style.getPropertyValue('left'), '10px', '小于阈值的抖动不移动位置')
  pill._listeners.click[0]({ type: 'click', target: pill, stopPropagation() {} })
  assert.equal(dom.document.querySelectorAll('#__dshui-switcher').length, 1, '抖动后点一下应正常开面板')
})

test('常驻入口：位置会被夹在视口内（记录坏值也能恢复）', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.pill', JSON.stringify({ left: -500, top: 99999 }))
  runClient(dom)
  await flush()

  const pill = pillOf(dom)
  assert.equal(pill.style.getPropertyValue('left'), '0px', '越界的 left 应夹回 0')
  const top = parseFloat(pill.style.getPropertyValue('top'))
  assert.ok(top > 0 && top < 900, `越界的 top 应夹进视口，实际 ${top}`)
})

test('左上角 GUI：入口标签跟随模式变化', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  assert.equal(pillText(dom), 'DSH UI · 静态 · 背景')
  api.setMode('multiply')
  assert.equal(pillText(dom), 'DSH UI · 静态 · 纹理', '切到纹理后入口应更新')
  api.setMode('off')
  assert.equal(pillText(dom), 'DSH UI · 关闭', '切回关闭后入口应更新')
  assert.ok(pillOf(dom), '关闭模式也保留入口（否则没有入口再打开面板）')

  // 只有显式 uninstall() 才会移除入口
  api.uninstall()
  assert.equal(pillOf(dom), null, 'uninstall() 应把入口也移除')
})

test('左上角 GUI：点入口不会被当成"点背景"，也不会拦页面事件', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(40) // 等淡入的"透明钉"放开
  const layer = layerOf(dom)

  const pill = pillOf(dom)
  clickOn(dom, pill)
  assert.equal(api.status().override, false, '点入口不触发淡出恢复')
  assert.equal(layer.classList.contains('is-faded'), false)
})

test('纹理模式：挂 multiply 层 + 浓度默认 0.65', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  assert.match(api.setMode('multiply'), /已切换到 静态 · 纹理/)

  const layer = layerOf(dom)
  assert.ok(layer, '纹理模式应挂层')
  assert.equal(layer.getAttribute('data-mode'), 'multiply')

  const style = styleTagOf(dom).textContent
  assert.match(style, /mix-blend-mode:multiply/)

  // 毛玻璃 = 半透明白 + backdrop-filter（不再用伪元素贴图）
  assert.match(style, /body\.__dshui-frost \.__dshui-frost-surface\{/)
  assert.match(style, /background:radial-gradient\(ellipse at 50% 50%,/)
  assert.match(style, /backdrop-filter:blur\(var\(--dsniang-frost-blur,4px\)\)/, '必须是真正的背景模糊')
  assert.match(style, /-webkit-backdrop-filter:blur/, 'Safari/旧内核也要有')
  assert.equal(/\.__dshui-frost[^{}]*::after/.test(style), false, '毛玻璃不再用 ::after 贴假图（改用 backdrop-filter 白层）')

  // 浓度默认 0.65（固化的实机配置）：写在**层的内联样式**上（样式表是不含数值的静态表）
  assert.equal(api.status().opacity, 0.65)
  dom.advance(900) // 等淡入补间走完
  assert.equal(layer.style.getPropertyValue('opacity'), '0.65', '浓度应由层的内联样式承载')
  assert.equal(
    /url\(/.test(style),
    false,
    '样式表里不该有图片 URL（图片走内联；否则每次换图都要改写样式表 → 合成层重建 → 闪白光）',
  )
  assert.equal(
    /data-mode="multiply"\][^{]*\{[^}]*opacity/.test(style),
    false,
    '混合规则里不该再有浓度数值（浓度走内联，样式表保持静态）',
  )
})

test('背景模式：挂 z-index:-1 的垫底层 + 浓度默认 1 + 图不写 none', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  assert.match(api.setMode('backdrop'), /已切换到 静态 · 背景/)

  const layer = layerOf(dom)
  assert.ok(layer, '背景模式应挂层')
  assert.equal(layer.getAttribute('data-mode'), 'backdrop')

  const style = styleTagOf(dom).textContent
  assert.match(
    style,
    /#__dshui-layer\[data-mode="backdrop"\],#__dshui-layer2\[data-mode="backdrop"\]\{z-index:-1;mix-blend-mode:normal;\}/,
    '背景模式 = 负 z 垫底 + 不参与混合',
  )
  assert.match(style, /z-index:2147483000;mix-blend-mode:multiply/, '纹理规则仍在（两种模式并存）')

  assert.equal(api.status().opacity, 1, '背景模式默认浓度 1（固化的实机配置）')
  dom.advance(900)
  assert.equal(layer.style.getPropertyValue('opacity'), '1')

  // 关键护栏：旧版 applyLayerBackground 只认 multiply → 背景模式会把图写成 none（什么都没有）
  assert.match(layer.style.getPropertyValue('background-image'), /bg\.png/, '背景模式下图必须写在层上')
  assert.equal(dom.window.localStorage.getItem('__dshui.mode'), 'backdrop', '模式要持久化')

  // 0.4.0 起：背景模式也开毛玻璃 —— frost 类照挂、面板照有毛玻璃控件
  assert.equal(dom.body.classList.contains('__dshui-frost'), true, '背景模式要挂 frost 类（0.4.0）')
  api.switcher()
  assert.equal(dom.document.querySelectorAll('[data-frost-toggle]').length, 1, '背景模式有毛玻璃开关（0.4.0）')
  assert.equal(dom.document.querySelectorAll('[data-dsh-blur-slider]').length, 1, '背景模式也有 DSH 面板模糊滑块')
})

test('背景模式：页链上所有不透明底色全清（0.3.2 内联透明），关闭逐字还原', async () => {
  const dom = buildChatDom()
  // 桩的页链（transcript → panel → shell → root）本来都带着不透明白底 —— 模拟 DSH 的 frame 那几层
  const before = {
    panel: dom.panel.style.cssText,
    shell: dom.shell.style.cssText,
    root: dom.root.style.cssText,
  }
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)

  assert.equal(dom.panel.style.getPropertyValue('background-color'), 'transparent', '页链上的底色要清成透明')
  assert.equal(dom.panel.style.getPropertyValue('background-image'), 'none')
  assert.equal(dom.root.style.getPropertyValue('background-color'), 'transparent')
  assert.match(api.diagnose(), /背景透明: 已清 3 层（页链 3 层）/, '诊断要能看到清了几层')
  assert.equal(api.status().mode, 'backdrop')

  // 切到纹理 → 页链清掉的底色还原（背景模式专属；纹理自己的分层改动与它无关）
  api.setMode('multiply')
  assert.equal(dom.panel.style.getPropertyValue('background-color'), '', '离开背景模式后清掉的底色要还原（内联移除）')
  assert.equal(dom.panel.style.getPropertyValue('background-image'), '')
  assert.equal(dom.root.style.getPropertyValue('background-color'), '')
  assert.equal(dom.root.style.getPropertyValue('background-image'), '')

  // 再进背景模式 → 重新清；关闭 → 全量还原
  api.setMode('backdrop')
  assert.equal(dom.panel.style.getPropertyValue('background-color'), 'transparent')
  api.setMode('off')
  dom.advance(900)
  assert.equal(dom.panel.style.cssText, before.panel, '关闭后页链 cssText 逐字还原')
  assert.equal(dom.shell.style.cssText, before.shell)
  assert.equal(dom.root.style.cssText, before.root)
})

test('背景模式：输入区座位的渐变擦除带也要清（不开毛玻璃也清），关闭后逐字还原', async () => {
  const dom = buildChatDom()
  dom.transcript.appendChild(dom.seat)
  dom.setComputedStyle(dom.seat, {
    backgroundColor: 'rgb(255, 255, 255)',
    backgroundImage: 'linear-gradient(180deg, rgba(255,255,255,0) 0px, rgb(255,255,255) 36px)',
    position: 'sticky',
    overflow: 'visible',
  })
  dom.seat.style.setProperty('border-radius', '12px')
  const seatInline = dom.seat.style.cssText

  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')

  assert.equal(api.status().frost.cleared.join('|'), 'div._composerSeat_test_6', '背景模式下座位遮罩也要清')
  assert.equal(dom.seat.style.getPropertyValue('background-color'), 'transparent')
  assert.equal(dom.seat.style.getPropertyValue('background-image'), 'none')
  assert.equal(dom.seat.style.getPropertyValue('border-radius'), '12px', '别的内联样式一律不碰')
  // 0.4.0 起背景模式也有毛玻璃；这里只验证"座位擦除带"照旧清、且不依赖毛玻璃开关
  assert.equal(dom.body.classList.contains('__dshui-frost'), true, '背景模式现在挂 frost 类（0.4.0）')

  // 关闭背景模式 → 座位遮罩逐字还原
  api.setMode('off')
  dom.advance(900)
  assert.equal(dom.seat.style.cssText, seatInline, '关闭背景模式后必须逐字还原')
  assert.equal(api.status().frost.cleared.length, 0)
})

test('背景模式：切换对话（React 换掉页链/座位节点）后要自动重清，不是让壁纸被盖住', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'off')
  // 座位自带那条 36px 渐变擦除带（真实 DSH 的 composerSeat 就是这样）
  dom.setComputedStyle(dom.seat, {
    backgroundColor: 'rgb(255, 255, 255)',
    backgroundImage: 'linear-gradient(180deg, rgba(255,255,255,0) 0px, rgb(255,255,255) 36px)',
    position: 'sticky',
    overflow: 'visible',
  })
  const { api } = runClient(dom)
  await flush()
  const panelInlineOriginal = dom.panel.style.cssText // 挂载前的原样（= 空）
  api.setMode('backdrop')
  dom.advance(900)

  // 第一轮：页链（面板/外壳/#root）与座位链都清好了
  assert.equal(dom.panel.style.getPropertyValue('background-color'), 'transparent', '页链第一层先清')
  assert.equal(dom.seat.style.getPropertyValue('background-color'), 'transparent', '座位擦除带先清')
  assert.equal(api.layoutReport().backdrop.cleared.length >= 1, true, '账本里有清过的层')
  assert.equal(api.layoutReport().backdrop.repairs, 0, '第一轮不算自愈')

  // ── 模拟"切换对话"：React 把中间那几层整棵换新（新节点带着应用底色回来）──────
  // 桩里没有 MutationObserver，所以这里手动造场景 + 手动触发插件那一遍重贴
  // （真实环境里由 watchFrostTargets 的 250ms 观察器回调触发，同一套代码路径）。
  const newPanel = dom.document.createElement('div')
  newPanel.className = '_panel_test_2_switched'
  newPanel._rect = { top: 0, left: 0, right: 1600, bottom: 900, width: 1600, height: 900 }
  dom.shell.replaceChild(newPanel, dom.panel)
  const newTranscript = dom.document.createElement('div')
  newTranscript.className = '_transcript_test_3_switched'
  newTranscript.setAttribute('data-conversation-scroll', 'true')
  newTranscript._rect = { top: 0, left: 400, right: 1600, bottom: 780, width: 1200, height: 780 }
  newPanel.appendChild(newTranscript)
  const newSeat = dom.document.createElement('div')
  newSeat.className = '_composerSeat_test_6_switched'
  newSeat._rect = { top: 780, left: 400, right: 1600, bottom: 900, width: 1200, height: 120 }
  newPanel.appendChild(newSeat)
  const newCardRoot = dom.document.createElement('div')
  newSeat.appendChild(newCardRoot)
  const newCard = dom.document.createElement('div')
  newCard.setAttribute('data-composer-card', 'true')
  newCard._rect = { top: 780, left: 400, right: 1600, bottom: 900, width: 1200, height: 120 }
  newCardRoot.appendChild(newCard)
  const newBase = { backgroundColor: 'rgb(255, 255, 255)', position: 'static', overflow: 'visible' }
  dom.setComputedStyle(newPanel, newBase)
  dom.setComputedStyle(newTranscript, { backgroundColor: 'rgba(0, 0, 0, 0)', position: 'static', overflow: 'auto', overflowY: 'auto' })
  dom.setComputedStyle(newSeat, {
    backgroundColor: 'rgb(255, 255, 255)',
    backgroundImage: 'linear-gradient(180deg, rgba(255,255,255,0) 0px, rgb(255,255,255) 36px)',
    position: 'sticky',
    overflow: 'visible',
  })
  dom.setComputedStyle(newCardRoot, { backgroundColor: 'rgba(0, 0, 0, 0)', position: 'static', overflow: 'visible' })
  dom.setComputedStyle(newCard, { backgroundColor: 'rgba(255, 255, 255, 0.85)', position: 'static', overflow: 'visible' })
  newSeat.style.setProperty('border-radius', '12px')

  // 换新之后：新面板是实心底 → 壁纸被它盖住（这就是用户看到的"背景失效"）
  assert.equal(newPanel.style.getPropertyValue('background-color'), '', '新节点一开始当然没有我们的内联清底')
  assert.equal(newSeat.style.getPropertyValue('background-color'), '', '新座位也带着擦除带')

  // 插件重贴一遍（= 观察器回调里做的事）
  const result = api.reapply()
  assert.match(result, /已重贴/, 'reapply 要有可读结果')

  // ① 新节点必须被清（壁纸重新露出来）
  assert.equal(newPanel.style.getPropertyValue('background-color'), 'transparent', '新面板要补清（否则壁纸被盖住）')
  assert.equal(newSeat.style.getPropertyValue('background-color'), 'transparent', '新座位擦除带要补清')
  assert.equal(newSeat.style.getPropertyValue('background-image'), 'none', '渐变擦除带也要清')
  assert.equal(newSeat.style.getPropertyValue('border-radius'), '12px', '别的内联样式一律不碰')
  assert.equal(newCardRoot.style.getPropertyValue('background-color'), '', '没画底的层不该被无谓地写内联')

  // ② 自愈计数要涨（用户没有 DevTools，这个数字就是"它自己修过"的证据）
  assert.equal(api.layoutReport().backdrop.repairs, 1, '整页透明化自愈 1 次')
  assert.equal(api.layoutReport().frost.repairs, 1, '通透化自愈 1 次')
  assert.match(api.diagnose(), /自愈 1 次/, '诊断里要看得见自愈次数')

  // ③ 旧节点（已脱离文档）逐字还原，不留我们的痕迹
  assert.equal(dom.panel.style.cssText, panelInlineOriginal, '旧面板的账要还清（还原成挂载前的空内联）')
  assert.equal(dom.panel.style.getPropertyValue('background-color'), '', '旧面板不再带着我们的 transparent')

  // ④ 再关掉 → 新链也要逐字还原
  const newSeatInline = newSeat.style.cssText // 现在带着我们的清底，留作"改过之后"的参照
  assert.match(newSeatInline, /transparent/)
  api.setMode('off')
  dom.advance(900)
  assert.equal(newSeat.style.getPropertyValue('background-color'), '', '关闭后新座位要还回原样')
  assert.equal(newSeat.style.getPropertyValue('background-image'), '', '关闭后渐变也要还回去')
  assert.equal(newSeat.style.getPropertyValue('border-radius'), '12px', '无关内联样式还在')
})

test('壁纸体检（0.6.4）：图层被 React 摘掉/抹成透明时自己补回来，并记进诊断', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)

  const layer = layerOf(dom)
  assert.ok(layer, '图层应该在')
  assert.match(layer.style.getPropertyValue('background-image'), /url\(/, '图层带着图')

  // ① 节点被摘掉（整个 div 从 body 里消失）
  dom.body.removeChild(layer)
  assert.equal(dom.document.querySelectorAll('#__dshui-layer').length, 0, '先确认真的摘掉了')
  assert.match(api.reapply(), /已重贴/)
  const layer2 = layerOf(dom)
  assert.ok(layer2, '体检发现缺层 → 补回来')
  assert.match(layer2.style.getPropertyValue('background-image'), /url\(/, '补回来的层要重新画上图')
  assert.equal(layer2.getAttribute('data-mode'), 'backdrop', 'data-mode 也要补')
  assert.match(api.layoutReport().wallpaper.text, /在/, '诊断要报"在"')
  assert.equal(api.layoutReport().wallpaper.repairs >= 1, true, '自愈计数要涨')

  // ② 图被抹掉（有人把内联 background-image 删了）
  layer2.style.removeProperty('background-image')
  assert.equal(layerOf(dom).style.getPropertyValue('background-image'), '', '先确认图被抹了')
  api.reapply()
  assert.match(layerOf(dom).style.getPropertyValue('background-image'), /url\(/, '体检要把图补回来')

  // ③ 卡死的淡出（is-faded 留着、但并没有淡出流程在跑）→ 摘掉
  layerOf(dom).classList.add('is-faded')
  assert.equal(layerOf(dom).classList.contains('is-faded'), true)
  api.reapply()
  assert.equal(layerOf(dom).classList.contains('is-faded'), false, '卡死的 is-faded 要被摘掉')
  assert.match(api.diagnose(), /^壁纸: /m, '诊断面板要有「壁纸」这一行')
})

test('壁纸体检（0.6.4）：链外的全屏不透明盖子会被点名叫出来并清掉（关模式/还原）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)

  // 造一个"不在祖先链上"的新会话加载壳：body 的直接子节点、全屏、不透明
  const veil = dom.document.createElement('div')
  veil.className = '_loading_veil_test'
  veil._rect = { top: 0, left: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }
  dom.body.appendChild(veil)
  dom.setComputedStyle(veil, { backgroundColor: 'rgb(255, 255, 255)', position: 'fixed', overflow: 'visible' })

  const report = api.wallpaper()
  assert.match(report, /链外盖子/, '体检要点名"链外盖子"')
  assert.match(report, /_loading_veil_test/, '要点出是哪个元素')
  assert.equal(veil.style.getPropertyValue('background-color'), 'transparent', '盖子要被清掉（壁纸露出来）')
  assert.equal(veil.style.getPropertyPriority('background-color'), 'important', '要带 !important 压过应用的类规则')
  assert.equal(api.layoutReport().wallpaper.coverCount, 1, '账本里记着 1 个盖子')

  // 盖子消失（加载完）→ 逐字还回去
  dom.body.removeChild(veil)
  api.reapply()
  assert.equal(veil.style.getPropertyValue('background-color'), '', '扫不到就还原（不留痕迹）')
  assert.equal(api.layoutReport().wallpaper.coverCount, 0, '账本要清空')

  // 再放一个，然后切回纹理模式 → 也必须还原
  const veil2 = dom.document.createElement('div')
  veil2.className = '_loading_veil_test_2'
  veil2._rect = { top: 0, left: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }
  dom.body.appendChild(veil2)
  dom.setComputedStyle(veil2, { backgroundColor: 'rgb(250, 250, 250)', position: 'fixed', overflow: 'visible' })
  api.reapply()
  assert.equal(veil2.style.getPropertyValue('background-color'), 'transparent', '新盖子也要清')
  api.setMode('multiply')
  dom.advance(900)
  assert.equal(veil2.style.getPropertyValue('background-color'), '', '离开背景模式要逐字还原')
})

test('壁纸体检（0.6.4）：弹窗/菜单打开时那层变暗遮罩不算"盖子"，绝不误清', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)

  // 弹窗 + 它自己那层全屏遮罩（有意为之的变暗，不是"盖住壁纸的意外"）
  const dlg = dom.document.createElement('div')
  dlg.setAttribute('role', 'dialog')
  dlg._rect = { top: 200, left: 700, right: 1200, bottom: 700, width: 500, height: 500 }
  dom.body.appendChild(dlg)
  dom.setComputedStyle(dlg, { backgroundColor: 'rgb(255, 255, 255)', position: 'fixed', overflow: 'visible' })
  const mask = dom.document.createElement('div')
  mask.className = '_dialog_mask_test'
  mask._rect = { top: 0, left: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }
  dom.body.appendChild(mask)
  dom.setComputedStyle(mask, { backgroundColor: 'rgba(15, 23, 42, 0.55)', position: 'fixed', overflow: 'visible' })

  api.reapply()
  assert.equal(mask.style.getPropertyValue('background-color'), '', '弹窗打开时不碰那层遮罩')
  assert.equal(api.layoutReport().wallpaper.coverCount, 0, '也不该记进盖子账本')
})

test('壁纸体检：悬浮 tooltip/临时浮层不当“盖子”清掉（0.8.27）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)
  const tip = dom.document.createElement('div')
  tip.setAttribute('role', 'tooltip')
  tip.className = '_tooltip_hover_test'
  tip._rect = { top: 0, left: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }
  dom.body.appendChild(tip)
  dom.setComputedStyle(tip, { backgroundColor: 'rgb(255, 255, 255)', position: 'fixed', overflow: 'visible' })
  api.reapply()
  assert.equal(tip.style.getPropertyValue('background-color'), '', 'tooltip 不能被当成壁纸盖子清掉')
  assert.equal(api.layoutReport().wallpaper.coverCount, 0, '也不该记进盖子账本')
})

test('壁纸体检（0.6.4）：pointer-events:none 的加载壳命中测试看不见，靠顶层补扫兜住', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)

  const shell = dom.document.createElement('div')
  shell.className = '_loading_shell_test'
  shell._rect = { top: 0, left: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }
  shell.style.setProperty('pointer-events', 'none') // 命中测试会跳过它（真实 elementsFromPoint 就是这行为）
  dom.body.appendChild(shell)
  dom.setComputedStyle(shell, { backgroundColor: 'rgb(255, 255, 255)', position: 'fixed', overflow: 'visible' })

  assert.equal(dom.document.elementsFromPoint(800, 300).indexOf(shell), -1, '先确认命中测试真的看不到它')
  const report = api.wallpaper()
  assert.match(report, /_loading_shell_test/, '补扫要把它揪出来')
  assert.equal(shell.style.getPropertyValue('background-color'), 'transparent', '也要清掉（壁纸露出来）')
})

test('抢修（0.6.5）：切对话的 DOM 变化在「绘制之前」就修好，不推进计时器也不该白闪', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)
  dom.flushMutations() // 把挂载期间攒的变化先派发掉（只跑抢修，不推进时间）

  // ── ① 换掉页链（= 切对话）：新面板带着应用底色 ──────────────────────────
  const newPanel = dom.document.createElement('div')
  newPanel.className = '_panel_switch_test'
  newPanel._rect = { top: 0, left: 0, right: 1600, bottom: 900, width: 1600, height: 900 }
  dom.shell.replaceChild(newPanel, dom.panel)
  const newTranscript = dom.document.createElement('div')
  newTranscript.className = '_transcript_switch_test'
  newTranscript.setAttribute('data-conversation-scroll', 'true')
  newTranscript._rect = { top: 0, left: 400, right: 1600, bottom: 780, width: 1200, height: 780 }
  newPanel.appendChild(newTranscript)
  dom.setComputedStyle(newPanel, { backgroundColor: 'rgb(255, 255, 255)', position: 'static', overflow: 'visible' })
  dom.setComputedStyle(newTranscript, { backgroundColor: 'rgba(0, 0, 0, 0)', position: 'static', overflow: 'auto', overflowY: 'auto' })
  // 注意：这里**没有** advance()，也就是"渲染之前"
  assert.equal(newPanel.style.getPropertyValue('background-color'), '', '换新后当然还没有我们的清底')
  dom.flushMutations()
  assert.equal(newPanel.style.getPropertyValue('background-color'), 'transparent', '派发那一刻就要修好（否则就是白闪）')
  assert.equal(newPanel.style.getPropertyPriority('background-color'), 'important')
  assert.match(api.layoutReport().wallpaper.text, /最近抢修延迟 [0-9]ms/, '延迟要是几毫秒级（同步，不是等 250ms 去抖）')
  assert.equal(
    Number(/最近抢修延迟 (\d+)ms/.exec(api.layoutReport().wallpaper.text)[1]) < 50,
    true,
    '抢修必须发生在"派发那一刻"，不是去抖那一遍',
  )

  // ── ② 顶层冒出一个不透明加载壳：也要在派发那一刻清掉 ────────────────────
  const veil = dom.document.createElement('div')
  veil.className = '_switch_veil_test'
  veil._rect = { top: 0, left: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }
  dom.body.appendChild(veil)
  dom.setComputedStyle(veil, { backgroundColor: 'rgb(255, 255, 255)', position: 'fixed', overflow: 'visible' })
  assert.equal(veil.style.getPropertyValue('background-color'), '', '刚挂上还没人管')
  dom.flushMutations()
  assert.equal(veil.style.getPropertyValue('background-color'), 'transparent', '顶层新盖子要同步清掉')
  assert.match(api.diagnose(), /链外盖子 1 个/, '诊断里要看得见这个盖子')
})

test('背景模式：认不出消息区时退回 #root（新会话首屏/加载态也不能让壁纸被盖住）', async () => {
  const dom = buildChatDom()
  // 模拟"首屏/hero"：没有 [data-conversation-scroll] 这种明牌标记
  dom.transcript.removeAttribute('data-conversation-scroll')
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)

  assert.equal(dom.root.style.getPropertyValue('background-color'), 'transparent', '退路：直接清 #root 的底色')
  const report = api.layoutReport()
  assert.equal(report.backdrop.cleared.length >= 1, true, '账本要记下清了哪层')
  assert.equal(report.backdrop.chain[0].cls.indexOf('') === 0, true, '页链实况要能读')
  // 关掉之后 #root 逐字还原
  api.setMode('off')
  dom.advance(900)
  assert.equal(dom.root.style.getPropertyValue('background-color'), '', '关闭后 #root 还原')
})


test('背景模式：薄纱颜色随主题走（亮=白纱、暗=深纱）', async () => {
  // 亮色主题（桩默认 baseToken = #ffffff）
  const light = buildChatDom()
  const a = runClient(light)
  await flush()
  a.api.setMode('backdrop')
  light.advance(900)
  a.api.setScrim(0.3)
  assert.match(
    layerOf(light).style.getPropertyValue('background-image'),
    /rgba\(255,255,255,0\.3\)/,
    '亮色主题 = 白纱',
  )
  assert.equal(a.api.status().theme, 'light')

  // 暗色主题：浅字压白图不可读，必须换深纱（12,14,18）
  const dark = buildChatDom({ baseToken: 'rgb(22, 24, 29)' })
  const b = runClient(dark)
  await flush()
  b.api.setMode('backdrop')
  dark.advance(900)
  b.api.setScrim(0.3)
  assert.match(
    layerOf(dark).style.getPropertyValue('background-image'),
    /rgba\(12,14,18,0\.3\)/,
    '暗色主题 = 深纱',
  )
  assert.equal(b.api.status().theme, 'dark')

  // 纹理模式同样主题感知
  b.api.setMode('multiply')
  dark.advance(900)
  assert.match(layerOf(dark).style.getPropertyValue('background-image'), /rgba\(12,14,18,0\.3\)/)
})

test('背景模式：外壳 frame 的不透明底色被类开关覆盖成透明，关闭即还原（0.3.1 补）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  api.setMode('backdrop')
  assert.equal(dom.body.classList.contains('__dshui-backdrop'), true, '背景模式要挂开关类')

  // 0.3.0 的教训：DSH 外壳 .BynINW_frame 有全屏不透明底色，把 -1 的图整块盖住
  const style = styleTagOf(dom).textContent
  assert.match(
    style,
    /body\.__dshui-backdrop \.BynINW_frame,html\[data-windows-titlebar\] body\.__dshui-backdrop \.BynINW_centerCol,html\[data-platform=darwin\] body\.__dshui-backdrop \.BynINW_centerCol\{background-color:transparent!important;background-image:none!important;\}/,
    '样式表要有 frame 透明覆盖规则',
  )

  // 淡出到关闭 → 卸载后开关类摘掉（页面逐字还原）
  api.setMode('off')
  assert.equal(dom.body.classList.contains('__dshui-backdrop'), true, '淡出期间先留着（避免底色闪回）')
  dom.advance(900)
  assert.equal(dom.body.classList.contains('__dshui-backdrop'), false, '卸载后开关类摘除')

  // 切到纹理也不许带这个类
  api.setMode('multiply')
  assert.equal(dom.body.classList.contains('__dshui-backdrop'), false)
})

test('背景模式：面板上有「薄纱」滑块（亮白纱/暗深纱），可存档、刷新读回', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)
  api.switcher()

  const scrim = dom.document.querySelectorAll('[data-scrim-slider]')[0]
  assert.ok(scrim, '背景模式应有「薄纱」滑块')
  assert.equal(scrim.value, '0.6', '默认 0.6（60% 薄纱，固化实机配置）')
  // v0.6.2：下限本来就是 0，但步长 0.05 时"最细只能到 5%"；改成 0.01 后 1% 也够得着
  assert.equal(scrim.min, '0', '下限 0（= 完全不加纱）')
  assert.equal(scrim.step, '0.01', '步长 1%（v0.6.2 从 5% 降下来）')
  assert.equal(scrim.max, '0.9')

  scrim.value = '0.5'
  scrim._listeners.input[0]({ type: 'input', target: scrim, stopPropagation() {} })
  assert.equal(api.status().scrim, 0.5)
  assert.match(layerOf(dom).style.getPropertyValue('background-image'), /rgba\(255,255,255,0\.5\)/, '白纱写进层内联')
  assert.equal(dom.window.localStorage.getItem('__dshui.scrim'), '0.5', '薄纱要存档')

  // 1% 也要真的生效（用户要的"最低数值再调低一点"）
  scrim.value = '0.01'
  scrim._listeners.input[0]({ type: 'input', target: scrim, stopPropagation() {} })
  assert.equal(api.status().scrim, 0.01, '1% 薄纱要生效')
  assert.match(
    layerOf(dom).style.getPropertyValue('background-image'),
    /rgba\(255,255,255,0\.01\)/,
    '1% 也要写进层内联（不能被取整成 0 或被下限挡掉）',
  )
  assert.equal(
    dom.document.querySelectorAll('.__dshui-scrim-value')[0].textContent,
    '1%',
    '数值文案要跟着滑块走',
  )
  scrim.value = '0.5'
  scrim._listeners.input[0]({ type: 'input', target: scrim, stopPropagation() {} })

  // 刷新读回
  const next = buildChatDom()
  next.window.localStorage.setItem('__dshui.scrim', '0.5')
  next.window.localStorage.setItem('__dshui.mode', 'backdrop')
  const two = runClient(next)
  await flush()
  assert.equal(two.api.status().scrim, 0.5, '刷新后读回薄纱')

  // 纹理模式没有这个滑块（薄纱是背景模式专属 UI）
  two.api.setMode('multiply')
  two.api.switcher()
  assert.equal(next.document.querySelectorAll('[data-scrim-slider]').length, 0, '纹理模式不放薄纱滑块')
})

test('背景模式：毛玻璃整套生效（0.4.0 起，与纹理共用参数），可开关、可还原', async () => {
  const dom = buildChatDom()
  // 造一个"我发的"气泡（中心落在父容器右半区 → 判为用户消息）
  const mine = dom.document.createElement('div')
  mine.className = '_bubble_mine'
  mine.setAttribute('role', 'listitem')
  mine._rect = { top: 220, left: 900, right: 1560, bottom: 320, width: 660, height: 100 }
  dom.transcript.appendChild(mine)
  dom.setComputedStyle(mine, { backgroundColor: 'rgb(240,240,240)', position: 'static', overflow: 'visible' })
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)

  // 卡片与用户气泡都打上玻璃；页链底色照旧清
  assert.ok(dom.composerWrap.classList.contains('__dshui-frost-surface'), '背景模式下输入卡片要糊')
  assert.ok(mine.classList.contains('__dshui-frost-surface'), '背景模式下用户气泡要糊')
  assert.equal(dom.bubble.classList.contains('__dshui-frost-surface'), false, '助手气泡不糊')
  assert.equal(api.status().frost.enabled, true)
  assert.equal(dom.panel.style.getPropertyValue('background-color'), 'transparent', '页链透明化仍生效')

  // 面板里的毛玻璃开关在背景模式下也要能关（0.4.0 修：refreshFrost 不再只在纹理模式生效）
  api.switcher()
  const toggle = dom.document.querySelectorAll('[data-frost-toggle]')[0]
  assert.ok(toggle, '背景模式面板有毛玻璃开关')
  toggle._listeners.click[0]({ type: 'click', target: toggle, stopPropagation() {} })
  dom.advance(900)
  assert.equal(api.status().frost.enabled, false, '背景模式下关毛玻璃要生效')
  assert.equal(dom.composerWrap.classList.contains('__dshui-frost-surface'), false)
  assert.equal(mine.classList.contains('__dshui-frost-surface'), false)

  // 切走再切回：参数记忆不丢
  api.setMode('multiply')
  api.setMode('backdrop')
  dom.advance(900)
  assert.equal(dom.body.classList.contains('__dshui-frost'), false, '关过毛玻璃后背景模式也不该再挂类')
})

test('DSH 面板独立模糊滑块（0.4.0）：独立变量 + 独立规则 + 可存档 + 旧档回落默认值', async () => {
  const dom = buildChatDom()
  // 一个 DSH 重命名窗（role=dialog）与一个下拉菜单（role=menu）
  const dlg = dom.document.createElement('div')
  dlg.setAttribute('role', 'dialog')
  dlg._rect = { top: 200, left: 900, right: 1660, bottom: 700, width: 760, height: 500 }
  dom.body.appendChild(dlg)
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900) // 毛玻璃三组错峰淡入完成后再读变量
  api.switcher()

  // 样式表：DSH 面板的模糊走独立变量 --dsniang-frost-dsh-blur，默认 15px
  const css = styleTagOf(dom).textContent
  assert.match(
    css,
    /body\.__dshui-frost \[role="dialog"\]\.__dshui-frost-panel,body\.__dshui-frost \[role="menu"\]\.__dshui-frost-panel\{backdrop-filter:blur\(var\(--dsniang-frost-dsh-blur,15px\)\) saturate\(1\.15\)!important;/,
    'DSH 面板要有独立模糊规则（0.4.0）',
  )
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-dsh-blur'), '15px', '默认 15px')
  assert.equal(api.status().frost.dshBlur, 15)

  // 滑块：拖到 8px → 状态 + 变量 + 存档三处同步
  const slider = dom.document.querySelectorAll('[data-dsh-blur-slider]')[0]
  assert.ok(slider, '面板要有「DSH 面板模糊」滑块')
  assert.equal(slider.value, '15')
  slider.value = '8'
  slider._listeners.input[0]({ type: 'input', target: slider, stopPropagation() {} })
  assert.equal(api.status().frost.dshBlur, 8)
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-dsh-blur'), '8px')
  assert.equal(JSON.parse(dom.window.localStorage.getItem('__dshui.frost.v3')).dshBlur, 8)

  // 旧档（没有 dshBlur 字段）→ 回落默认 15，不炸
  const old = buildChatDom()
  old.window.localStorage.setItem(
    '__dshui.frost.v3',
    JSON.stringify({ enabled: true, blur: 2, alpha: 0.5, panelTop: 0.54, panelBottom: 0.87, bubbleFx: true, aiReplyFx: true, bubbleTransparency: 40, bubbleBlur: 4 }),
  )
  old.window.localStorage.setItem('__dshui.mode', 'multiply')
  const two = runClient(old)
  await flush()
  assert.equal(two.api.status().frost.dshBlur, 15, '旧档没有 dshBlur → 回落 15')
})

/** 造一个"我发的"气泡（中心落在父容器右半区 → isUserMessage 判为用户）。 */
function addUserBubble(dom, tag, rect) {
  const el = dom.document.createElement('div')
  el.className = tag
  el.setAttribute('role', 'listitem')
  el._rect = rect
  dom.transcript.appendChild(el)
  dom.setComputedStyle(el, { backgroundColor: 'rgb(240,240,240)', position: 'static', overflow: 'visible' })
  return el
}

const floatShellsOf = (dom) => dom.document.querySelectorAll('.__dshui-bubble-float') // 0.7.1：仅供"已删除"用例断言零残留

test('「气泡浮层」已在 0.7.1 删除（纹理模式下它必然糊住文字，气泡玻璃改走背景模式）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900)

  // ① 面板里不再有这个开关
  api.switcher()
  assert.equal(
    dom.document.querySelectorAll('[data-bubble-float-toggle]').length,
    0,
    '纹理模式面板不该再有「气泡浮层」开关',
  )
  // ② 样式表里不再有壳的规则；print 规则只藏我们自己那两个图层
  const css = styleTagOf(dom).textContent
  assert.equal(/__dshui-bubble-float/.test(css), false, '样式表里不该再有浮层壳规则')
  assert.match(
    css,
    /@media print\{#__dshui-layer,#__dshui-layer2\{display:none !important;\}\}/,
    'print 规则只隐藏我们自己的图层',
  )
  // ③ 状态/诊断里不再有相关字段
  assert.equal(api.status().frost.bubbleFloat, undefined, '状态里不该再有 bubbleFloat')
  assert.equal(api.status().frost.floatShells, undefined, '状态里不该再有 floatShells')

  // ④ 旧存档里就算写着 bubbleFloat=true 也一律忽略（不建壳、不回读）
  const next = buildChatDom()
  next.window.localStorage.setItem(
    '__dshui.frost.v3',
    JSON.stringify({ enabled: true, bubbleFloat: true }),
  )
  const two = runClient(next)
  await flush()
  two.api.setMode('multiply')
  next.advance(900)
  assert.equal(
    next.document.querySelectorAll('.__dshui-bubble-float').length,
    0,
    '旧档的 bubbleFloat 必须被忽略（不再生成任何壳）',
  )
  assert.equal(two.api.status().frost.bubbleFloat, undefined)
})

test('背景模式：代码块与文件卡片也要气泡效果（0.6.0 贴玻璃，0.6.1 修内层遮盖），纹理模式不碰', async () => {
  const dom = buildChatDom()
  // 助手消息里的代码块（高亮部分）与附件文件卡片 —— 钩子是 DSH 自己的稳定标记
  const code = dom.document.createElement('div')
  code.setAttribute('data-code-wrap', '')
  code.className = '_block_test'
  code._rect = { top: 100, left: 300, right: 1100, bottom: 300, width: 800, height: 200 }
  dom.transcript.appendChild(code)
  dom.setComputedStyle(code, { backgroundColor: 'rgb(30, 30, 40)', position: 'static', overflow: 'visible' })
  const file = dom.document.createElement('div')
  file.setAttribute('data-presented-file', '')
  file.className = '_file_test'
  file._rect = { top: 320, left: 300, right: 900, bottom: 420, width: 600, height: 100 }
  dom.transcript.appendChild(file)
  dom.setComputedStyle(file, { backgroundColor: 'rgb(245, 245, 245)', position: 'static', overflow: 'visible' })
  const { api } = runClient(dom)
  await flush()

  // 纹理模式：不碰它们（壁纸压顶，多糊一层只会一起被染色）
  api.setMode('multiply')
  assert.equal(code.classList.contains('__dshui-frost-chat'), false, '纹理模式不糊代码块')
  assert.equal(file.classList.contains('__dshui-frost-chat'), false, '纹理模式不糊文件卡片')

  // 背景模式：糊上 + 原色落内联变量（深浅主题自动跟）
  api.setMode('backdrop')
  dom.advance(900)
  assert.ok(code.classList.contains('__dshui-frost-chat'), '背景模式要糊代码块')
  assert.ok(file.classList.contains('__dshui-frost-chat'), '背景模式要糊文件卡片')
  assert.equal(code.style.getPropertyValue('--dsniang-chat-color'), 'rgb(30,30,40)', '代码块原色落内联变量')
  assert.equal(file.style.getPropertyValue('--dsniang-chat-color'), 'rgb(245,245,245)', '文件卡片原色落内联变量')
  assert.equal(api.status().frost.chatExtras, 2, '状态要能数出来')
  // 0.6.1：诊断把两类分开报（用户"看不到玻璃"时要知道钩子到底命中没）
  assert.equal(api.status().frost.chatBlocks, 1, '代码块单独计数')
  assert.equal(api.status().frost.chatFiles, 1, '文件卡片单独计数')
  assert.match(api.diagnose(), /代码块 1 个 · 文件 1 个/, '诊断文案要分开报代码块/文件')

  // 样式表规则：color-mix 用 --dsniang-chat-color + 气泡透明度/模糊（"这个效果" = 气泡效果）
  const css = styleTagOf(dom).textContent
  assert.match(
    css,
    /body\.__dshui-frost \.__dshui-frost-chat\{background-image:none!important;background-color:color-mix\(in srgb,var\(--dsniang-chat-color,var\(--dsw-specific-code-bg,#f0f0f0\)\) var\(--dsniang-frost-chat-mix,35%\),transparent\)!important;/,
    '代码块/文件卡片的玻璃规则要和气泡同款（原色 + 气泡透明度）',
  )
  // 0.6.1 根因修复：外层卡片贴了玻璃，可内层各自又刷了一层不透明底 —— 玻璃被整块盖住，
  // 用户看到的就是"完全没效果"。这三条规则负责把内层底清干净。
  assert.match(
    css,
    /body\.__dshui-frost \.__dshui-frost-chat :where\(pre,\[data-code-block-content\]\),body\.__dshui-frost \.__dshui-frost-chat :has\(> \[data-code-block-banner\]\)\{background:transparent!important;\}/,
    '代码块内层（pre / 内容节点 / banner 外壳）的不透明底要清掉，外层玻璃才看得见',
  )
  assert.match(
    css,
    /body\.__dshui-frost \.__dshui-frost-chat \[data-code-block-banner\]\{background:color-mix\(in srgb,var\(--dsniang-chat-color,var\(--dsw-alias-markdown-code-block,#f9fafb\)\) var\(--dsniang-frost-chat-mix,35%\),transparent\)!important;backdrop-filter:blur\(var\(--dsniang-frost-chat-blur,12px\)\) saturate\(1\.15\)!important;/,
    '顶部标题条要和卡片用同一套配方（用户要的"标签也一起生成气泡"）—— 两层透明叠加后约 80% 实，滚动时代码从下面过也不叠字',
  )
  assert.equal(/url\(/.test(css), false, '静态表永远不许出现 url(（回归哨兵）')

  // 关闭 → 逐字还原
  api.setMode('off')
  dom.advance(900)
  assert.equal(code.classList.contains('__dshui-frost-chat'), false)
  assert.equal(code.style.getPropertyValue('--dsniang-chat-color'), '', '卸载后颜色变量还原')
  assert.equal(file.style.getPropertyValue('--dsniang-chat-color'), '', '卸载后文件卡片颜色变量还原')
})

test('背景模式：弹窗里的代码块不重复贴玻璃（0.6.1 先糊面板再收代码块）', async () => {
  const dom = buildChatDom()
  // DSH 自己的对话框里也会渲染 markdown 代码块；它本来就坐在"已被糊过的面板"上，
  // 再叠一层 backdrop-filter 会互相啃（两层都读不到底图 → 死白发灰），必须跳过。
  const dlg = dom.document.createElement('div')
  dlg.setAttribute('role', 'dialog')
  dlg.className = '_dialog_test'
  dlg._rect = { top: 200, left: 900, right: 1660, bottom: 700, width: 760, height: 500 }
  dom.body.appendChild(dlg)
  dom.setComputedStyle(dlg, { backgroundColor: 'rgb(255, 255, 255)', position: 'fixed', overflow: 'visible' })
  const inner = dom.document.createElement('div')
  inner.setAttribute('data-code-wrap', '')
  inner.className = '_inner_code_test'
  inner._rect = { top: 260, left: 940, right: 1600, bottom: 420, width: 660, height: 160 }
  dlg.appendChild(inner)
  dom.setComputedStyle(inner, { backgroundColor: 'rgb(20, 20, 20)', position: 'static', overflow: 'hidden' })

  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)

  assert.ok(dlg.classList.contains('__dshui-frost-panel'), '对话框自己要被糊（0.3.3 的 :has() 规则）')
  assert.equal(inner.classList.contains('__dshui-frost-chat'), false, '面板里的代码块不再重复贴一层玻璃')
  assert.equal(api.status().frost.chatBlocks, 0, '计数里也不该算它')
})

test('毛玻璃：DSH 自己的二级面板（role=dialog / role=menu）也要糊（0.3.1）', async () => {
  const dom = buildChatDom()
  // DSH 的重命名窗（role=dialog，body 级）与下拉菜单（role=menu）
  const dlg = dom.document.createElement('div')
  dlg.setAttribute('role', 'dialog')
  dlg._rect = { top: 200, left: 900, right: 1660, bottom: 700, width: 760, height: 500 }
  dom.body.appendChild(dlg)
  const menu = dom.document.createElement('div')
  menu.setAttribute('role', 'menu')
  menu._rect = { top: 120, left: 500, right: 700, bottom: 240, width: 200, height: 120 }
  dom.body.appendChild(menu)
  // 菜单里的小项不打标（只糊容器）
  const item = dom.document.createElement('button')
  item.setAttribute('role', 'menuitem')
  menu.appendChild(item)

  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  assert.ok(dlg.classList.contains('__dshui-frost-panel'), 'DSH 对话框要糊（面板参数）')
  assert.ok(menu.classList.contains('__dshui-frost-panel'), 'DSH 菜单要糊')
  assert.equal(item.classList.contains('__dshui-frost-panel'), false, 'menuitem 本身不打标')
  assert.equal(api.status().frost.dshPanels, 2, '诊断要能数出 DSH 面板')
  assert.match(api.diagnose(), /DSH 面板 2 个/, '诊断文案要有 DSH 面板')

  // 关掉毛玻璃 → 摘干净
  api.setFrostEnabled(false)
  dom.advance(900)
  assert.equal(dlg.classList.contains('__dshui-frost-panel'), false)
  assert.equal(menu.classList.contains('__dshui-frost-panel'), false)
})

test('毛玻璃：糊输入卡片 + 用户气泡，不碰输入框本身；参数可调可存', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  const card = dom.composerWrap
  assert.equal(card.getAttribute('data-composer-card'), 'true', '桩环境应与真实 DSH 一致')
  assert.ok(card.classList.contains('__dshui-frost-surface'), '输入卡片应被标记')
  assert.equal(
    dom.textarea.classList.contains('__dshui-frost-surface'),
    false,
    '输入框本身不打标（它自己就是卡片的一部分，不需要单独糊）',
  )
  assert.equal(dom.bubble.classList.contains('__dshui-frost-surface'), false, '靠左的元素不是"我的气泡"，不糊')
  assert.ok(dom.body.classList.contains('__dshui-frost'), 'body 应带上毛玻璃开关类')

  // 参数：默认 4px / 40%（固化的实机配置），可通过 API 调整并持久化
  assert.equal(api.status().frost.blur, 4)
  assert.equal(api.status().frost.alpha, 0.4)
  assert.equal(api.status().frost.targets, 1, '这个桩里只有输入卡片一个表面')
  assert.match(api.setFrostBlur(22), /模糊 = 22px/)
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-blur'), '22px')
  assert.match(api.setFrostAlpha(0.7), /白层 = 0\.7/)
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-alpha'), '0.7')
  assert.deepEqual(
    JSON.parse(dom.window.localStorage.getItem('__dshui.frost.v3')),
    { enabled: true, layered: true, blur: 22, alpha: 0.7, panelTop: 0.5, panelBottom: 0.83, bubbleFx: true, aiReplyFx: true, bubbleTransparency: 65, bubbleBlur: 12, bubbleColor: '#4d8efe', dshBlur: 15 },
    '毛玻璃参数应写入 localStorage（v3 键，v0.2.17 及更早的旧参数不再沿用）',
  )

  // 关掉 → 先淡出（类还在、参数补间到 0），动画结束再摘类清变量
  assert.match(api.setFrostEnabled(false), /毛玻璃：关/)
  assert.equal(dom.body.classList.contains('__dshui-frost'), true, '淡出期间类应还在')
  assert.equal(api.status().transition.frostAnimating, true, '参数应在补间淡出')
  dom.advance(900)
  assert.equal(dom.body.classList.contains('__dshui-frost'), false)
  assert.equal(card.classList.contains('__dshui-frost-surface'), false)
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-blur'), '')
  assert.equal(api.status().transition.frostAnimating, false)
})

test('毛玻璃：右侧（我发的）气泡也会被糊上', async () => {
  const dom = buildChatDom()
  // 造一个靠右的气泡：中心落在父容器右半区 → 判为用户消息
  const mine = dom.document.createElement('div')
  mine.className = '_bubble_mine'
  mine.setAttribute('role', 'listitem')
  mine._rect = { top: 220, left: 900, right: 1560, bottom: 320, width: 660, height: 100 }
  dom.transcript.appendChild(mine)
  dom.setComputedStyle(mine, { backgroundColor: 'rgb(240,240,240)', position: 'static', overflow: 'visible' })

  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  assert.ok(mine.classList.contains('__dshui-frost-surface'), '我发的消息气泡应该有毛玻璃')
  assert.equal(dom.bubble.classList.contains('__dshui-frost-surface'), false, '靠左的（助手）不糊')
  assert.equal(api.status().frost.targets, 2, '表面数 = 输入卡片 + 1 个我的气泡')

  // 默认自选气泡色 #4d8efe 写到 body；切回「原色」后，气泡自身背景色落内联变量（方案 B）
  assert.equal(
    dom.body.style.getPropertyValue('--dsniang-bubble-color'),
    '#4d8efe',
    '默认气泡颜色应落到 body 变量上',
  )
  api.switcher()
  dom.document.querySelector('[data-bubble-color-reset]')._listeners.click[0]({ type: 'click', stopPropagation() {} })
  assert.equal(
    mine.style.getPropertyValue('--dsniang-bubble-color'),
    'rgb(240,240,240)',
    '切回原色后气泡原色要落到内联变量上（深浅主题自动跟）',
  )
  assert.equal(
    dom.composerWrap.style.getPropertyValue('--dsniang-bubble-color'),
    '',
    '输入卡片不吃这个变量（它走白层）',
  )

  // 关掉毛玻璃 → 这个内联变量必须逐字还原（不许在页面元素上留痕）
  assert.match(api.setFrostEnabled(false), /毛玻璃：关/)
  dom.advance(900)
  assert.equal(mine.style.getPropertyValue('--dsniang-bubble-color'), '', '卸载后气泡上不留内联变量')
  assert.match(api.setFrostEnabled(true), /毛玻璃：开/)
  dom.advance(900)
  assert.equal(mine.style.getPropertyValue('--dsniang-bubble-color'), 'rgb(240,240,240)', '再开要重新写上')

  // 带显式 user 标记的元素也认
  const tagged = dom.document.createElement('div')
  tagged.className = '_tagged'
  tagged.setAttribute('data-role', 'user')
  tagged._rect = { top: 340, left: 430, right: 1000, bottom: 420, width: 570, height: 80 }
  dom.transcript.appendChild(tagged)
  dom.setComputedStyle(tagged, { backgroundColor: 'rgb(240,240,240)', position: 'static', overflow: 'visible' })
  api.setMode('off')
  api.setMode('multiply')
  assert.ok(tagged.classList.contains('__dshui-frost-surface'), 'data-role=user 的元素应被糊')

  // 明确标了 assistant 的一律排除
  const ai = dom.document.createElement('div')
  ai.className = '_ai_marked'
  ai.setAttribute('data-role', 'assistant')
  ai._rect = { top: 440, left: 900, right: 1560, bottom: 520, width: 660, height: 80 }
  dom.transcript.appendChild(ai)
  dom.setComputedStyle(ai, { backgroundColor: 'rgb(240,240,240)', position: 'static', overflow: 'visible' })
  api.setMode('off')
  api.setMode('multiply')
  assert.equal(ai.classList.contains('__dshui-frost-surface'), false, 'data-role=assistant 的必须排除')
})

test('毛玻璃：长消息气泡也要糊（v0.2.37 修 —— 旧版 400px 绝对高度上限把长气泡静默丢了）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  // 用户 2026-10-13 模拟的那种"一整条超长消息"：气泡会到几千 px 高
  const longOne = dom.document.createElement('div')
  longOne.className = '_bubble_long'
  longOne.setAttribute('data-role', 'user')
  longOne._rect = { top: 100, left: 900, right: 1560, bottom: 3100, width: 660, height: 3000 }
  dom.transcript.appendChild(longOne)
  dom.setComputedStyle(longOne, { backgroundColor: 'rgb(237,243,254)', position: 'static', overflow: 'visible' })

  const shortOne = dom.document.createElement('div')
  shortOne.className = '_bubble_short'
  shortOne.setAttribute('data-role', 'user')
  shortOne._rect = { top: 3200, left: 1200, right: 1560, bottom: 3260, width: 360, height: 60 }
  dom.transcript.appendChild(shortOne)
  dom.setComputedStyle(shortOne, { backgroundColor: 'rgb(237,243,254)', position: 'static', overflow: 'visible' })

  api.setMode('multiply')

  assert.ok(longOne.classList.contains('__dshui-frost-surface'), '长消息气泡也必须糊（旧版会静默丢掉）')
  assert.ok(shortOne.classList.contains('__dshui-frost-surface'), '短消息气泡照旧')
  assert.equal(api.status().frost.targets, 3, '主表面 = 输入卡片 + 长气泡 + 短气泡')
  assert.equal(api.status().frost.bubbleScan.tall, 0, '不该再有"因太高被丢"的气泡（诊断要能看见）')

  // 容器（装得下另一个气泡）不许被当成气泡糊
  const wrap = dom.document.createElement('div')
  wrap.className = '_bubble_wrap'
  wrap.setAttribute('data-role', 'user')
  wrap._rect = { top: 3400, left: 900, right: 1560, bottom: 3600, width: 660, height: 200 }
  const inner = dom.document.createElement('div')
  inner.className = '_bubble_inner'
  inner.setAttribute('data-role', 'user')
  inner._rect = { top: 3410, left: 1200, right: 1560, bottom: 3480, width: 360, height: 70 }
  wrap.appendChild(inner)
  dom.transcript.appendChild(wrap)
  dom.setComputedStyle(wrap, { backgroundColor: 'rgb(237,243,254)', position: 'static', overflow: 'visible' })
  dom.setComputedStyle(inner, { backgroundColor: 'rgb(237,243,254)', position: 'static', overflow: 'visible' })

  api.setMode('off')
  api.setMode('multiply')
  assert.equal(wrap.classList.contains('__dshui-frost-surface'), false, '装得下另一个气泡的是容器，不糊')
  assert.ok(inner.classList.contains('__dshui-frost-surface'), '糊的是里面那个气泡')
  assert.ok(api.status().frost.bubbleScan.container >= 1, '诊断要能看见"因装得下气泡被跳过"的条数')
})

test('毛玻璃：认 DSH 的 data-chat-flow-kind 标记（气泡父层不右对齐也能识别）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  // 真实 DSH：行[data-chat-flow-kind] > 堆叠层 > 气泡；气泡自己的父层不右对齐，
  // 且故意放在靠左的位置 —— 只有读到行上的 user 标记才能认出来
  const userRow = dom.document.createElement('div')
  userRow.className = '_flowRow_user'
  userRow.setAttribute('data-chat-flow-kind', 'user')
  const userStack = dom.document.createElement('div')
  userStack.className = '_flowStack_user'
  const userBubble = dom.document.createElement('div')
  userBubble.className = '_bubble_flow'
  userBubble._rect = { top: 560, left: 420, right: 920, bottom: 640, width: 500, height: 80 }
  userStack.appendChild(userBubble)
  userRow.appendChild(userStack)
  dom.transcript.appendChild(userRow)
  dom.setComputedStyle(userStack, { backgroundColor: 'rgba(0,0,0,0)', position: 'static', overflow: 'visible' })
  dom.setComputedStyle(userBubble, { backgroundColor: 'rgb(240,240,240)', position: 'static', overflow: 'visible' })

  // 助手行：气泡故意靠右 —— 几何上像"我发的"，但行标记是 assistant，必须排除
  const aiRow = dom.document.createElement('div')
  aiRow.className = '_flowRow_ai'
  aiRow.setAttribute('data-chat-flow-kind', 'assistant')
  const aiStack = dom.document.createElement('div')
  aiStack.className = '_flowStack_ai'
  const aiBubble = dom.document.createElement('div')
  aiBubble.className = '_bubble_flow'
  aiBubble._rect = { top: 680, left: 900, right: 1560, bottom: 760, width: 660, height: 80 }
  aiStack.appendChild(aiBubble)
  aiRow.appendChild(aiStack)
  dom.transcript.appendChild(aiRow)
  dom.setComputedStyle(aiStack, { backgroundColor: 'rgba(0,0,0,0)', position: 'static', overflow: 'visible' })
  dom.setComputedStyle(aiBubble, { backgroundColor: 'rgb(240,240,240)', position: 'static', overflow: 'visible' })

  api.setMode('multiply')

  assert.ok(userBubble.classList.contains('__dshui-frost-surface'), 'flow-kind=user 的行的气泡要糊（即使靠左）')
  assert.equal(aiBubble.classList.contains('__dshui-frost-surface'), false, 'flow-kind=assistant 的必须排除（即使靠右）')
  assert.equal(userRow.classList.contains('__dshui-frost-surface'), false, '糊的是气泡，不是整行')
})

test('追加信息（flow-kind=steering）气泡也要有气泡视觉（0.8.25）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  const steerRow = dom.document.createElement('div')
  steerRow.setAttribute('data-chat-flow-kind', 'steering')
  const steerStack = dom.document.createElement('div')
  const steerBubble = dom.document.createElement('div')
  steerBubble.className = '_bubble_steer'
  steerBubble._rect = { top: 560, left: 420, right: 920, bottom: 640, width: 500, height: 80 }
  steerStack.appendChild(steerBubble)
  steerRow.appendChild(steerStack)
  dom.transcript.appendChild(steerRow)
  dom.setComputedStyle(steerStack, { backgroundColor: 'rgba(0,0,0,0)', position: 'static', overflow: 'visible' })
  dom.setComputedStyle(steerBubble, { backgroundColor: 'rgb(240,240,240)', position: 'static', overflow: 'visible' })
  api.setMode('multiply')
  dom.advance(900)
  assert.ok(steerBubble.classList.contains('__dshui-frost-surface'), '追加信息气泡也要被识别为我的气泡')
  assert.ok(dom.body.classList.contains('__dshui-bubblefx'), '纹理模式气泡视觉类应生效')
})

test('光标模糊（0.8.25）：默认 4px、面板滑块可调并持久化', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900)
  assert.equal(dom.body.style.getPropertyValue('--dshui-caret-blur'), '4px', '默认光标光晕 4px')
  api.switcher()
  const slider = dom.document.querySelector('[data-caret-blur-slider]')
  assert.ok(slider, '面板里应有光标模糊滑块')
  assert.equal(slider.value, '4')
  slider.value = '2'
  slider._listeners.input[0]({ type: 'input', target: slider, stopPropagation() {} })
  assert.equal(dom.body.style.getPropertyValue('--dshui-caret-blur'), '2px')
  assert.equal(dom.document.querySelector('.__dshui-caret-blur-value').textContent, '2px')
  const saved = JSON.parse(dom.window.localStorage.getItem('__dshui.caret.v1'))
  assert.equal(saved.blur, 2, '要存档')
  assert.match(api.setCaretBlur(7), /光标模糊 = 7px/)
  assert.equal(dom.body.style.getPropertyValue('--dshui-caret-blur'), '7px')
})

test('分层：把输入区座位抬成覆盖层 + 给消息区补底部留白，关闭时完整还原', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'off')
  const { api } = runClient(dom)
  await flush()

  const seatInline = dom.seat.style.cssText
  const panelInline = dom.panel.style.cssText
  const transcriptInline = dom.transcript.style.cssText

  api.setMode('multiply')

  // 真实 DSH 里卡片挂在"座位"里，座位与消息区平级 → 抬的是座位整层，不是卡片自己
  assert.equal(dom.seat.style.getPropertyValue('position'), 'absolute', '输入区座位应被抬成覆盖层')
  assert.equal(dom.seat.style.getPropertyValue('bottom'), '0')
  assert.equal(dom.seat.style.getPropertyValue('left'), '0')
  assert.equal(dom.seat.style.getPropertyValue('right'), '0')
  assert.equal(dom.composerWrap.style.getPropertyValue('position'), '', '卡片自身不该被改样式')
  // 共同父容器成为定位基准
  assert.equal(dom.panel.style.getPropertyValue('position'), 'relative', '父容器应成为定位基准')
  // 消息区补底部留白 = 座位高度(120) + 24
  assert.equal(dom.transcript.style.getPropertyValue('padding-bottom'), '144px', '消息区要留出座位的高度')
  assert.equal(api.status().frost.layeredApplied, true)

  // 切回关闭 → 淡出完成后，三个元素的原始内联样式逐字还原
  api.setMode('off')
  assert.equal(api.status().transition.fadingOut, true, '淡出期间应处于"待卸载"状态')
  assert.equal(api.status().frost.layeredApplied, true, '淡出还没结束，分层应仍在')
  dom.advance(900)
  assert.equal(dom.seat.style.cssText, seatInline)
  assert.equal(dom.panel.style.cssText, panelInline)
  assert.equal(dom.transcript.style.cssText, transcriptInline)
  assert.equal(api.status().frost.layeredApplied, false)
  assert.equal(api.status().transition.fadingOut, false)
})

test('分层（内部钩子）：关掉就不动布局；结构认不出来时也不硬改', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'off')
  const { api } = runClient(dom)
  await flush()

  const panelInline = dom.panel.style.cssText
  const seatInline = dom.seat.style.cssText

  // ① 关掉分层 → 只加毛玻璃，不碰布局
  api.setLayering(false)
  api.setMode('multiply')
  assert.equal(dom.panel.style.cssText, panelInline, '关掉分层就不该改父容器')
  assert.equal(dom.seat.style.cssText, seatInline, '关掉分层就不该改输入区座位')
  assert.ok(dom.composerWrap.classList.contains('__dshui-frost-surface'), '毛玻璃本身仍然生效')
  assert.equal(api.status().frost.layeredApplied, false)

  // ② 没有滚动标记、也没有 overflow 滚动容器 → 认不出消息区，必须原样不动
  const dom2 = buildChatDom()
  dom2.window.localStorage.setItem('__dshui.mode', 'off')
  dom2.transcript.removeAttribute('data-conversation-scroll')
  dom2.setComputedStyle(dom2.transcript, { backgroundColor: 'rgba(0,0,0,0)', position: 'static', overflow: 'visible' })
  const r2 = runClient(dom2)
  await flush()
  const panel2 = dom2.panel.style.cssText
  const seat2 = dom2.seat.style.cssText
  r2.api.setMode('multiply')
  assert.equal(dom2.panel.style.cssText, panel2, '认不出消息区时一行都不许改')
  assert.equal(dom2.seat.style.cssText, seat2, '认不出消息区时座位也不许改')
  assert.equal(r2.api.status().frost.layeredApplied, false)
  assert.ok(dom2.composerWrap.classList.contains('__dshui-frost-surface'), '毛玻璃照旧生效')
})

test('分层：CSS 上不是滚动容器、但"实际可滚动"的消息区也能认出来', async () => {
  const dom = buildChatDom()
  // 去掉明牌标记，并把 overflow 写成 visible（有些 DSH 版本滚动不写在 overflow 上），
  // 只留下"内容比可视区高"这一条线索 —— 这正是真实页面里我们需要的判据
  dom.transcript.removeAttribute('data-conversation-scroll')
  dom.setComputedStyle(dom.transcript, {
    backgroundColor: 'rgba(0,0,0,0)',
    position: 'static',
    overflow: 'visible',
    overflowY: 'visible',
  })
  dom.transcript.scrollHeight = 2000
  dom.transcript.clientHeight = 780

  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  assert.equal(api.status().frost.layeredApplied, true, '应认出可滚动的消息区并分层')
  assert.equal(dom.seat.style.getPropertyValue('position'), 'absolute', '输入区座位应被抬成覆盖层')
  assert.equal(dom.transcript.style.getPropertyValue('padding-bottom'), '144px', '消息区应补底部留白')

  api.setMode('off')
  dom.advance(900)
  assert.equal(dom.seat.style.getPropertyValue('position'), '', '关闭后应逐字还原')
  assert.equal(dom.transcript.style.getPropertyValue('padding-bottom'), '')
})

test('分层：应用自带分层（座位已定位 + 留白已够）时，我们一行布局都不动', async () => {
  const dom = buildChatDom()
  // 真实 DSH 的形状：座位（装着卡片的容器）本身已是绝对/粘性定位，消息区也铺到
  // 卡片下面并预留了足够底部空间 —— 这时只该"认出来"，不该再改任何东西。
  dom.setComputedStyle(dom.seat, {
    backgroundColor: 'rgba(0,0,0,0)',
    position: 'absolute',
    overflow: 'visible',
  })
  dom.setComputedStyle(dom.transcript, {
    backgroundColor: 'rgba(0,0,0,0)',
    position: 'static',
    overflow: 'auto',
    overflowY: 'auto',
    paddingBottom: '160px', // 应用自己已经留够了
  })

  const seatInline = dom.seat.style.cssText
  const transcriptInline = dom.transcript.style.cssText
  const panelInline = dom.panel.style.cssText

  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  const frost = api.status().frost
  assert.equal(frost.layeredReady, true, '应认出消息区（分层已到位）')
  assert.equal(frost.layeredApplied, false, '应用自带分层时不该记"我们改过"')
  assert.equal(frost.layering.existingPad, 160)
  assert.equal(frost.layering.addPad, 0, '留白已足够，不该再补')
  assert.equal(frost.layering.needsPosition, false, '座位已定位，不该再抬')
  assert.equal(dom.seat.style.cssText, seatInline, '座位内联样式一个字节都不许动')
  assert.equal(dom.transcript.style.cssText, transcriptInline, '消息区内联样式一个字节都不许动')
  assert.equal(dom.panel.style.cssText, panelInline, '共同父容器也不许动')

  api.setMode('off')
  dom.advance(900)
  assert.equal(dom.seat.style.cssText, seatInline)
  assert.equal(dom.transcript.style.cssText, transcriptInline)
})

test('分层：应用自带定位但留白不够时，只补差额（不重复留白）', async () => {
  const dom = buildChatDom()
  dom.setComputedStyle(dom.seat, {
    backgroundColor: 'rgba(0,0,0,0)',
    position: 'sticky',
    overflow: 'visible',
  })
  dom.setComputedStyle(dom.transcript, {
    backgroundColor: 'rgba(0,0,0,0)',
    position: 'static',
    overflow: 'auto',
    overflowY: 'auto',
    paddingBottom: '40px', // 只有 40px，需要 120+24=144
  })

  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  const frost = api.status().frost
  assert.equal(frost.layering.addPad, 104, '只补差额 144-40')
  assert.equal(frost.layering.needsPosition, false, '座位已定位，不该再抬')
  assert.equal(dom.seat.style.getPropertyValue('position'), '', '座位不该被改')
  assert.equal(
    dom.transcript.style.getPropertyValue('padding-bottom'),
    '144px',
    '留白应补到 144px（40 已由应用提供）',
  )
  assert.equal(frost.layeredApplied, true, '我们补过留白，要记下来以便还原')

  api.setMode('off')
  dom.advance(900)
  assert.equal(dom.transcript.style.getPropertyValue('padding-bottom'), '', '关闭后应还原成应用原值')
})

test('分层：输入区嵌在滚动容器内部（真实 DSH 形状）→ 认出来，但我们一行布局都不动', async () => {
  const dom = buildChatDom()
  // 真实 DSH：Dc7zOa_scrollBody[data-conversation-scroll] 里装着全部消息**和**输入区座位
  // （座位 sticky 在底部）—— 消息本来就贴着输入区下面滚过去，应用自带分层。
  dom.transcript.appendChild(dom.seat)
  dom.setComputedStyle(dom.seat, {
    backgroundColor: 'rgba(0,0,0,0)',
    position: 'sticky',
    overflow: 'visible',
  })
  // 诱饵：消息里某个 markdown 表格的滚动容器（真实页面上它曾经把明牌目标挤掉）
  const decoy = dom.document.createElement('div')
  decoy.className = '_tableScroll_test'
  decoy._rect = { top: -416836, left: 957, right: 1877, bottom: -416485, width: 920, height: 351 }
  dom.transcript.appendChild(decoy)
  dom.setComputedStyle(decoy, {
    backgroundColor: 'rgba(0,0,0,0)',
    position: 'static',
    overflow: 'auto',
    overflowY: 'auto',
  })
  decoy.scrollHeight = 2000
  decoy.clientHeight = 351

  const transcriptInline = dom.transcript.style.cssText
  const seatInline = dom.seat.style.cssText
  const decoyInline = decoy.style.cssText

  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  const frost = api.status().frost
  assert.equal(frost.layeredReady, true, '应认出消息区（明牌目标优先，不被诱饵挤掉）')
  assert.equal(frost.layeredApplied, false, '应用自带分层 → 不该记成"我们改过"')
  assert.equal(frost.layering.native, true)
  assert.equal(frost.layering.reason, 'composer-inside-scroller')
  assert.equal(frost.layering.addPad, 0)
  assert.equal(frost.layering.needsPosition, false)
  assert.equal(dom.transcript.style.cssText, transcriptInline, '滚动容器一行不动')
  assert.equal(dom.seat.style.cssText, seatInline, '嵌在滚动区里的座位一行不动')
  assert.equal(decoy.style.cssText, decoyInline, '诱饵也不许动')
  assert.ok(dom.composerWrap.classList.contains('__dshui-frost-surface'), '毛玻璃照旧生效')
})

test('毛玻璃通透化：清掉输入区座位的不透明遮罩，关掉后逐字还原', async () => {
  const dom = buildChatDom()
  // 真实 DSH 的座位自带一条遮罩（app.asar 里的原文）：
  //   background:linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-base) 0%, transparent) 0px, var(--dsw-alias-bg-base) 36px)
  // 它把从输入区下面滚过的消息整段擦掉 —— 玻璃背后永远是纯色，糊什么都白搭。
  dom.transcript.appendChild(dom.seat)
  dom.setComputedStyle(dom.seat, {
    backgroundColor: 'rgb(255, 255, 255)',
    backgroundImage: 'linear-gradient(180deg, rgba(255,255,255,0) 0px, rgb(255,255,255) 36px)',
    position: 'sticky',
    overflow: 'visible',
  })
  dom.seat.style.setProperty('border-radius', '12px')

  const seatInline = dom.seat.style.cssText
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  // 注意：状态是跨 vm realm 拿回来的，数组要用值比较（deepStrictEqual 会卡原型）
  assert.equal(api.status().frost.cleared.join('|'), 'div._composerSeat_test_6', '座位那层遮罩应被清掉')
  assert.equal(api.status().frost.clearedReady, true)
  assert.equal(dom.seat.style.getPropertyValue('background-color'), 'transparent')
  assert.equal(dom.seat.style.getPropertyPriority('background-color'), 'important', '要压过应用的类规则')
  assert.equal(dom.seat.style.getPropertyValue('background-image'), 'none')
  assert.equal(dom.seat.style.getPropertyValue('border-radius'), '12px', '别的内联样式一律不碰')
  assert.match(api.diagnose(), /通透 已开（清了 1 层遮挡）/, '诊断里要能直接看到通透化结果')

  // 关掉毛玻璃 → 遮罩逐字还回去（含原值与 !important 标记）
  api.setFrostEnabled(false)
  dom.advance(900)
  assert.equal(dom.seat.style.cssText, seatInline, '关闭后必须逐字还原')
  assert.equal(api.status().frost.cleared.length, 0)
  assert.equal(api.status().frost.clearedReady, false)
})

test('毛玻璃通透化：只动卡片与消息区之间那几层，窗口底色 / 消息区一律不碰', async () => {
  const dom = buildChatDom()
  // 默认桩就是"兄弟式"布局：panel 同时装着消息区和座位（座位覆盖在消息区之上）
  dom.setComputedStyle(dom.seat, {
    backgroundColor: 'rgb(255, 255, 255)',
    position: 'static',
    overflow: 'visible',
  })

  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  assert.equal(api.status().frost.cleared.join('|'), 'div._composerSeat_test_6', '盖在消息区之上的座位要清')
  assert.equal(dom.transcript.style.getPropertyValue('background-color'), '', '消息区的背景不碰')
  assert.equal(dom.transcript.style.getPropertyValue('background-image'), '', '消息区的背景不碰')
  // 共同祖先（应用窗口/面板底色）绝不能被清成透明，否则整个界面会漏底
  assert.equal(dom.panel.style.getPropertyValue('background-color'), '')
  assert.equal(dom.panel.style.getPropertyValue('background-image'), '')
  assert.equal(dom.shell.style.getPropertyValue('background-color'), '')
  assert.equal(dom.root.style.getPropertyValue('background-image'), '')
})

test('毛玻璃通透化：本来就没有遮挡时一层不改（cleared 为空）', async () => {
  const dom = buildChatDom()
  dom.transcript.appendChild(dom.seat) // 真实形状，但座位本身透明
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  assert.equal(api.status().frost.clearedReady, true, '认出来了（只是没东西要清）')
  assert.equal(api.status().frost.cleared.length, 0)
  assert.equal(dom.seat.style.cssText, '', '没遮挡就一个字节都不写')
  assert.equal(dom.transcript.style.cssText, '')
})

test('毛玻璃通透化：首帧扑空不许锁死 —— 座位后来才上底色，照样清掉（0.2.31 回归）', async () => {
  const dom = buildChatDom()
  // 真实 DSH：座位的背景只写在 `[data-phase=active]` 上。插件在页面启动时就跑了一次，
  // 那会儿应用可能还在 hero/settling 阶段 → 座位是透明的 → 这一轮"清了 0 层"。
  dom.transcript.appendChild(dom.seat)
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  assert.equal(api.status().frost.clearedReady, true, '认出来了')
  assert.equal(api.status().frost.cleared.length, 0, '这一轮确实没东西可清')
  assert.equal(dom.seat.style.cssText, '')

  // 应用切到 active 阶段：座位长出那条把消息擦掉的渐变遮罩
  dom.setComputedStyle(dom.seat, {
    backgroundColor: 'rgb(255, 255, 255)',
    backgroundImage: 'linear-gradient(180deg, rgba(255,255,255,0) 0px, rgb(255,255,255) 36px)',
    position: 'sticky',
    overflow: 'visible',
  })
  // 任何一次"重新应用"（观察者 / 滑块 / 开关）都必须把它补上
  api.setFrostEnabled(true)

  assert.equal(
    api.status().frost.cleared.join('|'),
    'div._composerSeat_test_6',
    '空链不能把座位永久锁在外面（0.2.31 的空 backup 会）',
  )
  assert.equal(dom.seat.style.getPropertyValue('background-image'), 'none')
  assert.equal(dom.seat.style.getPropertyPriority('background-color'), 'important')
  assert.equal(api.status().frost.clearedReady, true)
})

test('扩展毛玻璃表面：问答窗口跟主表面同参数，二级面板单独一套（20px/90% + 遮罩渐变），有 fixed 后代的跳过', async () => {
  const dom = buildChatDom()
  const { document, body } = dom

  // DSH 自带的问答窗口：稳定钩子是应用自己的语义属性（不是构建哈希）
  const questionFrame = document.createElement('div')
  questionFrame.setAttribute('data-question-key', 'q1')
  const questionCard = document.createElement('section')
  questionCard.setAttribute('aria-labelledby', 'question-q1-0')
  questionFrame.appendChild(questionCard)
  body.appendChild(questionFrame)

  // 鲸鱼挂件的主菜单：dshwv-* 是作者手写的类名
  const whaleMenu = document.createElement('div')
  whaleMenu.className = 'dshwv-menu'
  body.appendChild(whaleMenu)

  // 鲸鱼音频编辑器：里面挂着 position:fixed 的小浮层 → **不能糊**
  // （backdrop-filter 会让它成为 fixed 后代的包含块 → 那个下拉会整体跑位）
  const audioWin = document.createElement('div')
  audioWin.className = 'dshwv-audiowin'
  const slotList = document.createElement('div')
  slotList.className = 'dshwv-slotlist'
  slotList.style.setProperty('position', 'fixed')
  // 桩里 fixed 元素默认按整个视口算几何，这里给它一个真实的小下拉尺寸（否则会被
  // "盖满视口就别糊"的安全闸挡掉 —— 真实 DSH 里它就是个 200×150 的小面板）
  slotList._rect = { top: 300, left: 300, right: 500, bottom: 450, width: 200, height: 150 }
  audioWin.appendChild(slotList)
  body.appendChild(audioWin)

  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  assert.ok(questionCard.classList.contains('__dshui-frost-surface'), '问答窗口要糊')
  assert.equal(
    questionCard.classList.contains('__dshui-frost-panel'),
    false,
    '问答窗口走主表面那套参数（跟滑块走）',
  )
  assert.ok(whaleMenu.classList.contains('__dshui-frost-panel'), '鲸鱼主菜单要糊（二级面板独自一套参数）')
  assert.equal(whaleMenu.classList.contains('__dshui-frost-surface'), false, '二级面板不许混进主表面类')
  assert.equal(
    audioWin.classList.contains('__dshui-frost-panel'),
    false,
    '有 fixed 后代的面板一律不糊（否则里面的浮层会跑位）',
  )
  assert.ok(slotList.classList.contains('__dshui-frost-panel'), '它自己是 fixed 叶子浮层，糊它没事')
  assert.equal(api.status().frost.targets, 1, '"主表面"语义不变：这个桩里只有输入卡片')
  assert.equal(api.status().frost.panels, 2, '二级面板 = 菜单 + 那个小下拉')
  assert.ok(api.status().frost.extra >= 3, '扩展表面要计数（诊断可见）')
  assert.match(
    api.diagnose(),
    /二级面板 2 个（20px · 白层 边50→83% 径向渐变 · 遮罩 16→34% 渐变）/,
    '诊断里要写清二级面板与遮罩的参数',
  )

  // 样式表必须静态锁住固化默认值（模糊 20px + 白层径向渐变 50→83% + 遮罩径向渐变 16→34%）
  const css = styleTagOf(dom).textContent
  assert.match(css, /body\.__dshui-frost \.__dshui-frost-panel\{/)
  assert.match(css, /blur\(var\(--dsniang-frost-panel-blur,20px\)\)/)
  // 底色必须被简写一起重置成透明：否则渐变叠在实心底色上，两端差不到 1.5%（等于白做）
  assert.match(css, /__dshui-frost-panel\{background:radial-gradient\(ellipse at 50% 50%,/)
  assert.match(css, /var\(--dsniang-frost-panel-center,var\(--dsniang-frost-panel-bottom,0\.83\)\)\) 0%/)
  assert.match(css, /var\(--dsniang-frost-panel-edge,var\(--dsniang-frost-panel-top,0\.5\)\)\) 100%\)!important/)
  // 全屏变暗遮罩：每个 mask 类都必须带 body 开关前缀（不带前缀的会变成全局规则）
  assert.match(css, /body\.__dshui-frost \.dshwv-usage-mask,body\.__dshui-frost \.dshwv-resmask/)
  // 0.3.1 起：DSH 自己的全屏遮罩（DropOverlay）也进同一个名单（渐变 + 抬层级）
  assert.match(css, /body\.__dshui-frost \.XPF3fq_mask\{/)
  // DSH 自带模态框（0.3.3）：装有 dialog 的容器整体抬升 + 垫径向渐变变暗
  // （dialog 是 relative + z:1，出不了容器的叠层上下文，抬 dialog 本身没用）
  assert.match(
    css,
    /body\.__dshui-frost > :has\(> \[role="dialog"\]\)\{z-index:2147483005!important;background:radial-gradient\(ellipse at center, rgba\(15,23,42,var\(--dsniang-panel-mask-center,0\.16\)\)/,
  )
  assert.match(css, /radial-gradient\(ellipse at center, rgba\(15,23,42,var\(--dsniang-panel-mask-center,0\.16\)\) 0%/)
  assert.match(css, /var\(--dsniang-panel-mask-edge,0\.34\)\) 100%\)!important;/)
  // 用户气泡**单独一套白层**（v0.2.38）：默认 62% —— 太低时"气泡形状会消失"（用户实测）
  // 气泡（v0.2.39，用户选的方案 B；v0.2.40 加透明度/颜色/模糊三旋钮）：**保留气泡自己的颜色**，
  // 只调透明度；兜底 35% = 100 - 默认透明度 65
  assert.match(
    css,
    /background-color:color-mix\(in srgb,var\(--dsniang-bubble-color,var\(--dsw-specific-bubble,#e8f0fe\)\) var\(--dsniang-frost-bubble-mix,35%\),transparent\)!important;/,
  )
  // 气泡模糊：独立一档，兜底 12px
  assert.match(css, /backdrop-filter:blur\(var\(--dsniang-frost-bubble-blur,12px\)\) saturate\(1\.15\)!important;/)
  // 层级（v0.2.37）：二级窗口与遮罩必须抬到**壁纸层（z-index 2147483000）之上**，
  // 于是绘制顺序 = 背景图/UI → 变暗 → 二级窗口，面板的玻璃才糊得到壁纸。
  assert.match(css, /__dshui-frost-panel\{[^}]*z-index:2147483010!important;/)
  assert.match(css, /\.dshwv-usage-mask[^{]*\{background:radial-gradient[^}]*z-index:2147483005!important;/)
  // 主表面（输入卡片 / 我的气泡）**不许**动 z-index：它们要留在壁纸下面（multiply 作用在它们身上）
  assert.equal(
    /__dshui-frost-surface\{[^}]*z-index/.test(css),
    false,
    '主表面不许被抬高（panel/mask 才抬）',
  )
  assert.equal(api.status().frost.panelBlur, 20)
  assert.equal(api.status().frost.panelAlpha, 0.665, '名义白层 = 渐变两端中值')
  assert.equal(api.status().frost.panelAlphaTop, 0.5)
  assert.equal(api.status().frost.panelAlphaBottom, 0.83)
  assert.equal(api.status().frost.panelMaskCenter, 0.16)
  assert.equal(api.status().frost.panelMaskEdge, 0.34)

  // 关掉毛玻璃：两类标记都必须摘干净（不许留一堆半透明面板）
  api.setFrostEnabled(false)
  dom.advance(900)
  assert.equal(questionCard.classList.contains('__dshui-frost-surface'), false)
  assert.equal(whaleMenu.classList.contains('__dshui-frost-panel'), false)
  assert.equal(slotList.classList.contains('__dshui-frost-panel'), false)
})

test('视觉更新（0.9）：玻璃径向渐变内透外亮 + 外阴影；思维链橙/红；方块光标样式', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  const css = styleTagOf(dom).textContent
  // 主表面：径向渐变（内部 alpha 更小）+ 边缘高光 + 内阴影
  assert.match(css, /__dshui-frost-surface\{background:radial-gradient\(ellipse at 50% 50%,/)
  assert.match(css, /box-shadow:inset 0 0 0 1px rgba\(255,255,255,\.45\),0 10px 30px rgba\(17,18,20,\.10\)!important/)
  assert.match(css, /--dsniang-frost-alpha-center,0\.11/)
  // 二级面板：径向渐变 + 外阴影
  assert.match(css, /__dshui-frost-panel\{background:radial-gradient\(ellipse at 50% 50%,/)
  assert.match(css, /box-shadow:inset 0 0 0 1px rgba\(255,255,255,\.35\),0 14px 36px rgba\(17,18,20,\.14\)!important/)
  // 思维链颜色已按用户反馈移除：样式表里不应再有 data-variant 颜色覆盖
  assert.doesNotMatch(css, /\[data-variant=/, '思考区域保持 DSH 原样（不再覆盖颜色）')
  // 0.9.9-6：撤销 0.9.5 的"卡片关掉 backdrop-filter"防闪规则（发送键 0.9.7-1 起已 pointer-events:none，不再触发 hover 重绘）
  assert.ok(
    !css.includes('[data-composer-card].__dshui-frost-surface{backdrop-filter:none'),
    '输入卡片不该再被关掉 backdrop-filter',
  )
  assert.match(
    css,
    /\[data-composer-card\]\.__dshui-frost-surface\{[^}]*backdrop-filter:blur\(/,
    '输入卡片要有真实毛玻璃（bubblefx 规则命中）',
  )
  // 悬浮防闪（0.8.28）：发送键 hover 过渡要关掉
  assert.match(css, /aria-label="发送消息"[^{]*{transition:none!important/, '发送键 hover 过渡要关掉')
  // 方块光标：原生 caret 透明 + 闪烁小方格（莱茵生命 warning 同款）
  assert.match(css, /body\.__dshui-caret-on \[data-composer-input\]\{caret-color:transparent!important;\}/)
  assert.ok(css.includes('#__dshui-caret{position:fixed;display:none;width:8px;min-width:2px;height:18px;box-sizing:border-box;background:color-mix(in srgb,var(--dshui-caret-color,#3964fe) var(--dshui-caret-alpha,55%),transparent)'), '光标是半透明主题色方块')
  assert.ok(css.includes('border:1px solid color-mix(in srgb,var(--dshui-caret-color,#3964fe) 70%,transparent)'), '光标有细边框')
  assert.ok(css.includes('border-radius:2px;z-index:2147483004'), '光标 2px 圆角')
  assert.ok(css.includes('backdrop-filter:blur(calc(var(--dshui-caret-blur,4px) * .2)) saturate(1.2)'), '光标带背景模糊（随模糊滑块）')
  assert.match(css, /@keyframes __dshui-caret-blink\{50%\{opacity:0;\}\}/)
  // 白层变量：名义 0.4；径向仍「内透 0.22 → 外亮 0.4」
  dom.advance(900)
  const full = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-alpha'))
  const center = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-alpha-center'))
  const edge = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-alpha-edge'))
  assert.ok(Math.abs(full - 0.4) < 0.01, '名义白层 0.4')
  assert.ok(Math.abs(center - 0.22) < 0.01, '内部透 = 0.22')
  assert.ok(Math.abs(edge - 0.4) < 0.01, '边缘亮 = 0.4')
  // faux DOM 没有 getSelection：方块光标安全降级（不创建节点、原生 caret 保持）
  assert.equal(dom.document.getElementById('__dshui-caret'), null)
  assert.equal(dom.body.classList.contains('__dshui-caret-on'), false)
})
test('纹理模式气泡视觉（0.8.5）：默认开、只作用于纹理模式、可面板/API 开关且零布局', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900)
  const before = layoutSnapshot(dom)
  assert.equal(api.status().frost.bubbleFx, true, '默认开')
  assert.ok(dom.body.classList.contains('__dshui-bubblefx'), '纹理模式应加气泡视觉类')
  const css = styleTagOf(dom).textContent
  assert.match(css, /body\.__dshui-bubblefx \[class\*="bubble"\]\.__dshui-frost-surface/)
  assert.match(css, /body\.__dshui-bubblefx \[data-composer-card\]\.__dshui-frost-surface\{background-image:radial-gradient/)
  assert.match(css, /box-shadow:inset 0 0 0 1px rgba\(255,255,255,\.55\)/)
  // 面板开关（只在纹理模式出现）
  api.switcher()
  const toggle = dom.document.querySelectorAll('[data-bubblefx-toggle]')[0]
  assert.ok(toggle, '面板里应有「气泡视觉」开关')
  assert.match(toggle.textContent, /气泡视觉：开/)
  toggle._listeners.click[0]({ type: 'click', target: toggle, stopPropagation() {} })
  assert.equal(api.status().frost.bubbleFx, false, '点一下应关')
  assert.equal(dom.body.classList.contains('__dshui-bubblefx'), false)
  const saved = JSON.parse(dom.window.localStorage.getItem('__dshui.frost.v3'))
  assert.equal(saved.bubbleFx, false, '要存档')
  assert.equal(layoutSnapshot(dom), before, '气泡视觉不得改布局')
  // API 开回来；背景模式不启用该视觉（纹理模式专属）
  assert.match(api.setBubbleFx(true), /气泡视觉：开/)
  assert.equal(dom.body.classList.contains('__dshui-bubblefx'), true)
  api.setMode('backdrop')
  dom.advance(900)
  assert.equal(dom.body.classList.contains('__dshui-bubblefx'), true, '背景模式同样启用气泡高光/阴影（0.9.13）')
})
test('纹理模式 AI 思考过程视效（0.8.5）：默认开、语义选择器、面板/API 开关、存档、零布局', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900)
  const before = layoutSnapshot(dom)
  assert.equal(api.status().frost.aiReplyFx, true, '默认开')
  assert.ok(dom.body.classList.contains('__dshui-aireplyfx'), '纹理模式应加 AI 回复视觉类')
  const css = styleTagOf(dom).textContent
  assert.match(css, /body\.__dshui-aireplyfx \[data-chat-flow\] \[data-chat-flow-key\]:not\(\[data-chat-flow-kind\]\):not\(:has\(\[data-step-process\]\)\):not\(:has\(\[data-variant\]\)\)\{/)
  assert.match(css, /box-shadow:inset 2px 0 0 rgba\(57,100,254,\.5\)!important/)
  // 每行思维链：同一套细线/渐变 + 动效闸门下的淡入动画
  assert.ok(css.includes('[data-chat-flow-kind="turn-process"] [data-variant]'), '应命中 turn-process 的步骤行')
  assert.ok(css.includes('@keyframes __dshui-ai-line-in'), '应从左侧淡入的 keyframes')
  assert.ok(css.includes('prefers-reduced-motion: no-preference'), '系统减弱动态时关闭动画')
  assert.ok(css.includes('[data-step-process-body] [data-variant]'), '思维链步骤行多属性兜底（只认 data-variant 行）')
  assert.ok(css.includes('animation-play-state:paused'), '失焦/减弱动态时暂停')
  // 输入框玻璃加强：更强高光/投影 + 更实的模糊
  assert.ok(css.includes('rgba(255,255,255,.50) 0%,rgba(255,255,255,0) 72%'), '输入框顶部高光更强')
  assert.ok(css.includes('calc(var(--dsniang-frost-blur,4px) + 2px)'), '输入框模糊额外 +2px')
  // 动效总开关默认开：应自带 motion-on 类；API 关闭/打开可切换
  assert.equal(dom.body.classList.contains('__dshui-motion-on'), true, '默认动效开')
  api.setMotion(false)
  assert.equal(dom.body.classList.contains('__dshui-motion-on'), false, '关闭后应摘类')
  api.setMotion(true)
  assert.equal(dom.body.classList.contains('__dshui-motion-on'), true, '开启动效后应加类')
  assert.equal(api.status().frost.aiReplyTargets, 0, '桩里没有 AI 回复节点 → 命中 0')
  api.switcher()
  const toggle = dom.document.querySelectorAll('[data-aireplyfx-toggle]')[0]
  assert.ok(toggle, '面板里应有「AI 思考过程视效」开关')
  assert.match(toggle.textContent, /AI 思考过程视效：开/)
  toggle._listeners.click[0]({ type: 'click', target: toggle, stopPropagation() {} })
  assert.equal(api.status().frost.aiReplyFx, false, '点一下应关')
  assert.equal(dom.body.classList.contains('__dshui-aireplyfx'), false)
  const saved = JSON.parse(dom.window.localStorage.getItem('__dshui.frost.v3'))
  assert.equal(saved.aiReplyFx, false, '要存档')
  assert.equal(layoutSnapshot(dom), before, 'AI 回复视觉不得改布局')
  assert.match(api.setAiReplyFx(true), /AI 思考过程视效：开/)
  assert.equal(dom.body.classList.contains('__dshui-aireplyfx'), true)
  api.setMode('backdrop')
  dom.advance(900)
  assert.equal(dom.body.classList.contains('__dshui-aireplyfx'), true, '背景模式也启用 AI 思考过程视效')
  const bdToggle = dom.document.querySelectorAll('[data-aireplyfx-toggle]')[0]
  assert.ok(bdToggle, '背景模式面板也应有 AI 视觉开关')
})

test('0.9.1：diff 统计常显红绿；思考链动画只挂新行', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  await flush()
  const css = styleTagOf(dom).textContent
  assert.ok(css.includes('[class*="diffAdded"]'), '应有 diffAdded 常显色规则')
  assert.ok(css.includes('[class*="diffRemoved"]'), '应有 diffRemoved 常显色规则')
  assert.ok(css.includes('__dshui-ai-fresh'), '动画应只挂在 fresh 类')
  assert.ok(css.includes('__dshui-ai-pending'), '新行动画前应先隐藏条纹')
  assert.ok(!css.includes('[data-step-process-body] [data-turn-process-member]'), '不应再匹配外层 member 造成双条纹')
  assert.ok(!css.includes('body.__dshui-aireplyfx:not(.__dshui-motion-paused) [data-chat-flow-kind="turn-process"]'), '不应再给所有步骤行全局套动画')
  assert.ok(api, 'client 应正常启动')
})

test('AI 思维链只读读取（0.8.5）：thinkingRows() 能取到行数/文字摘要，且不报错', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  const before = api.thinkingRows()
  assert.equal(typeof before.count, 'number', '初始计数应为数字')
  assert.ok(Array.isArray(before.rows))
  assert.equal(typeof before.replayCount, 'number', '应带重播计数')
  // 伪造一行思维链：包在 [data-step-process] 里让选择器命中
  const box = dom.document.createElement('div')
  box.setAttribute('data-step-process', '')
  const row = dom.document.createElement('div')
  row.setAttribute('data-variant', 'think')
  row.textContent = '先检查输入法焦点，再继续推理'
  box.appendChild(row)
  dom.body.appendChild(box)
  const after = api.thinkingRows()
  assert.ok(after.count >= 1, '应读到伪造的思维链行')
  assert.ok(after.rows.some(function (row) { return row.text.includes('输入法焦点') }), '应能读到思维链文字摘要')
})
test('浅色纸白底不误判（0.8.13）：paper-white token 下仍是浅色、用浅色图和浅色浓度', async () => {
  const lightImages = [
    { name: 'deepseek 4k.png', label: 'deepseek', bytes: 11, source: 'desktop' },
    { name: 'deepseek 黑白无水面.png', label: 'deepseek 黑白无水面', bytes: 22, source: 'desktop' },
  ]
  const darkImages = [{ name: 'DeepSeek 暗夜模式.png', label: '暗夜', bytes: 33, source: 'desktop' }]
  const dom = buildChatDom({ baseToken: '#f6f8fc' })
  const { api } = runClient(dom, { statusImages: lightImages, statusDarkImages: darkImages })
  await flush()
  api.setMode('multiply')
  await flush()
  dom.advance(900)
  await flush()
  assert.equal(api.status().theme, 'light', 'paper-white 浅色不能被判成深色')
  assert.equal(api.status().image, 'deepseek 4k.png', '浅色应使用浅色壁纸')
  assert.equal(api.status().opacity, 0.65, '浅色纹理浓度默认 0.65')
})

test('深色属性检测（0.8.8）：body[data-ds-dark-theme] 存在时启动即用暗夜壁纸，图片栏只有 1 张', async () => {
  const lightImages = [
    { name: 'deepseek 4k.png', label: 'deepseek', bytes: 11, source: 'desktop' },
    { name: 'deepseek 黑白无水面.png', label: 'deepseek 黑白无水面', bytes: 22, source: 'desktop' },
  ]
  const darkImages = [{ name: 'DeepSeek 暗夜模式.png', label: '暗夜', bytes: 33, source: 'desktop' }]

  const dom = buildChatDom()
  dom.body.setAttribute('data-ds-dark-theme', '')
  const { api } = runClient(dom, { statusImages: lightImages, statusDarkImages: darkImages })
  await flush()
  api.setMode('multiply')
  await flush()
  dom.advance(900)
  await flush()
  assert.equal(api.status().theme, 'dark', 'body 深色属性应被识别')
  assert.equal(api.status().image, 'DeepSeek 暗夜模式.png', '启动即应使用暗夜壁纸')
  const pill = dom.document.getElementById('__dshui-pill')
  assert.ok(pill, '胶囊应存在')
  assert.equal(pill.style.getPropertyValue('color'), '#f5f7fa', '深色胶囊应为浅色字')
  assert.ok(String(pill.style.getPropertyValue('background')).includes('255,255,255') || String(pill.style.getPropertyValue('background')).includes('rgba(17,18,20'), '深色胶囊应为深底')
  assert.equal(api.status().opacity, 0.85, '深色纹理模式默认浓度 0.85（暗夜图才看得清）')
  const darkCss = styleTagOf(dom).textContent
  assert.ok(darkCss.includes('body[data-ds-dark-theme] #__dshui-layer[data-mode="multiply"]'), '深色纹理应覆盖混合模式')
  assert.ok(darkCss.includes('mix-blend-mode:lighten'), '深色纹理应用 lighten（multiply 会让暗色壁纸几乎不可见）')
  api.setOpacity(0.6)
  assert.equal(api.status().opacity, 0.6)
  const savedDark = JSON.parse(dom.window.localStorage.getItem('__dshui.opacities.dark'))
  assert.equal(savedDark.multiply, 0.6, '深色浓度存到独立键')
  assert.equal(dom.window.localStorage.getItem('__dshui.opacities'), null, '不应写浅色浓度键')
  api.switcher()
  const modeBtn = dom.document.querySelector('[data-mode-button="multiply"]')
  assert.ok(modeBtn, '应有纹理模式按钮')
  assert.equal(modeBtn.style.getPropertyValue('color'), '#111111', '深色激活按钮应为黑字（深色主题下透镜是白底）')
  assert.equal(modeBtn.style.getPropertyValue('background'), 'transparent', '分段按钮本身透明，白底由滑动透镜负责')
  assert.ok(String(modeBtn.style.getPropertyValue('transition')).includes('background-color'), '按钮颜色应带过渡')
  const darkModeSeg = dom.document.querySelector('[data-seg-group="modeGroup"]')
  assert.ok(darkModeSeg && darkModeSeg.querySelector('.__dshui-seg-lens'), '深色主题下模式组也应有滑动透镜')
  const switcherBox = dom.document.getElementById('__dshui-switcher')
  assert.ok(switcherBox && String(switcherBox.style.getPropertyValue('transition')).includes('background-color'), '面板颜色应带过渡')
  const darkButtons = dom.document.querySelectorAll('[data-image-button]')
  assert.equal(darkButtons.length, 1, '深色图片栏只显示暗夜图')
  assert.equal(darkButtons[0].getAttribute('data-image-button'), 'DeepSeek 暗夜模式.png')
})

test('深浅色主题壁纸（0.8.7）：深色自动用暗夜图，浅色仍用原两张', async () => {
  const lightImages = [
    { name: 'deepseek 4k.png', label: 'deepseek', bytes: 11, source: 'desktop' },
    { name: 'deepseek 黑白无水面.png', label: 'deepseek 黑白无水面', bytes: 22, source: 'desktop' },
  ]
  const darkImages = [{ name: 'DeepSeek 暗夜模式.png', label: '暗夜', bytes: 33, source: 'desktop' }]

  // 深色主题：自动用暗夜图，图片栏只有一张
  const dark = buildChatDom({ baseToken: 'rgb(22, 24, 29)' })
  const a = runClient(dark, { statusImages: lightImages, statusDarkImages: darkImages })
  await flush()
  a.api.setMode('multiply')
  await flush()
  dark.advance(900)
  await flush()
  assert.equal(a.api.status().theme, 'dark')
  assert.equal(a.api.status().image, 'DeepSeek 暗夜模式.png', '深色应用暗夜壁纸')
  a.api.switcher()
  const darkButtons = dark.document.querySelectorAll('[data-image-button]')
  assert.equal(darkButtons.length, 1, '深色图片栏只显示暗夜图')
  assert.equal(darkButtons[0].getAttribute('data-image-button'), 'DeepSeek 暗夜模式.png')

  // 浅色主题：保持原来的两张
  const light = buildChatDom()
  const b = runClient(light, { statusImages: lightImages, statusDarkImages: darkImages })
  await flush()
  b.api.setMode('multiply')
  await flush()
  light.advance(900)
  assert.equal(b.api.status().theme, 'light')
  assert.ok(lightImages.some((entry) => entry.name === b.api.status().image), '浅色用原候选图')
  b.api.switcher()
  const lightButtons = light.document.querySelectorAll('[data-image-button]')
  assert.equal(lightButtons.length, 2, '浅色图片栏仍是两张')
})

test('首装深色时序（0.8.49）：启动后才投影深色主题，也要把浅色壁纸换成暗夜图', async () => {
  const lightImages = [
    { name: 'deepseek 4k.png', label: 'deepseek', bytes: 11, source: 'desktop' },
    { name: 'deepseek 黑白无水面.png', label: 'deepseek 黑白无水面', bytes: 22, source: 'desktop' },
  ]
  const darkImages = [{ name: 'DeepSeek 暗夜模式.png', label: '暗夜', bytes: 33, source: 'desktop' }]
  const dom = buildChatDom()
  const { api, requested } = runClient(dom, { statusImages: lightImages, statusDarkImages: darkImages })
  await flush()
  api.setMode('backdrop')
  await flush()
  dom.advance(700)
  await flush()
  assert.equal(api.status().image, 'deepseek 4k.png', '浅色启动先用浅色图')

  // DSH 在插件启动之后才把深色投影到 body（首装重启的真实时序）
  dom.body.setAttribute('data-ds-dark-theme', '')
  dom.flushMutations()
  await flush()
  dom.advance(700)
  await flush()

  assert.equal(api.status().theme, 'dark', '应识别到晚到的深色主题')
  assert.equal(api.status().image, 'DeepSeek 暗夜模式.png', '晚到的深色主题也必须换暗夜图')
  const layer = dom.document.querySelector('#__dshui-layer')
  assert.ok(layer, '背景层应存在')
  assert.ok(
    decodeURIComponent(layer.style.getPropertyValue('background-image')).includes('DeepSeek 暗夜模式.png'),
    'layer 的 background-image 必须是暗夜图，实际：' + layer.style.getPropertyValue('background-image'),
  )
  assert.ok(requested.some((url) => String(url).includes('theme=dark')), '状态请求应带上当前主题')
})

test('面板白层滑块：拖动即时生效、写进存档、刷新后读回（只管二级面板）', async () => {
  const dom = buildChatDom()
  // 放一个鲸鱼面板进去，好让诊断里出现「二级面板」那一段
  const whaleMenu = dom.document.createElement('div')
  whaleMenu.className = 'dshwv-menu'
  dom.body.appendChild(whaleMenu)

  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900) // 等毛玻璃三组错峰淡入走完
  api.switcher()

  const top = dom.document.querySelectorAll('[data-panel-top-slider]')[0]
  const bottom = dom.document.querySelectorAll('[data-panel-bottom-slider]')[0]
  assert.ok(top && bottom, '纹理模式下应有两个面板白层滑块')
  assert.equal(top.value, '0.5', '默认边缘 0.5')
  assert.equal(bottom.value, '0.83', '默认内部 0.83')
  assert.equal(top.min, '0.1', '下限 0.1（v0.6.2 从 0.3 降下来：范围不该替用户做决定，默认值没动）')
  assert.equal(top.max, '1')

  // 气泡透明度（v0.2.40）：0 = 不透明（DSH 原样），100 = 全透明；默认 65%
  const bubbleT = dom.document.querySelectorAll('[data-bubble-transparency-slider]')[0]
  assert.ok(bubbleT, '应有「气泡透明度」滑块')
  assert.equal(bubbleT.value, '65', '气泡透明度默认 65%')
  assert.equal(bubbleT.min, '0', '下限 0%（= 不透明 / DSH 原样）')
  assert.equal(bubbleT.max, '100', '上限 100%（= 全透明）')
  // 透明度 65 → 落到 CSS 的是"颜色保留百分比" 35
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-bubble-mix'), '35%')
  bubbleT.value = '80'
  bubbleT._listeners.input[0]({ type: 'input', target: bubbleT, stopPropagation() {} })
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-bubble-mix'), '20%', '透明度 80 → 保留 20')
  assert.equal(api.status().frost.bubbleTransparency, 80)
  assert.equal(
    dom.document.querySelectorAll('.__dshui-bubble-transparency-value')[0].textContent,
    '80%',
    '数值文案要跟着滑块走',
  )
  assert.match(api.diagnose(), /气泡 80%透/, '诊断里要看得见气泡透明度')
  assert.equal(
    JSON.parse(dom.window.localStorage.getItem('__dshui.frost.v3')).bubbleTransparency,
    80,
    '气泡透明度要存档',
  )
  // 越界（>100）一律忽略，保持原值
  bubbleT.value = '150'
  bubbleT._listeners.input[0]({ type: 'input', target: bubbleT, stopPropagation() {} })
  assert.equal(api.status().frost.bubbleTransparency, 80, '超过上限一律忽略')
  bubbleT.value = '40'
  bubbleT._listeners.input[0]({ type: 'input', target: bubbleT, stopPropagation() {} })

  // 气泡模糊（v0.2.40）：独立于主表面模糊，默认 12px
  const bubbleBlur = dom.document.querySelectorAll('[data-bubble-blur-slider]')[0]
  assert.ok(bubbleBlur, '应有「气泡模糊」滑块')
  assert.equal(bubbleBlur.value, '12', '气泡模糊默认 12px')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-bubble-blur'), '12px')
  bubbleBlur.value = '20'
  bubbleBlur._listeners.input[0]({ type: 'input', target: bubbleBlur, stopPropagation() {} })
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-bubble-blur'), '20px')
  assert.equal(api.status().frost.bubbleBlur, 20)
  assert.equal(
    dom.document.querySelectorAll('.__dshui-bubble-blur-value')[0].textContent,
    '20px',
    '数值文案要跟着滑块走',
  )
  assert.match(api.diagnose(), /气泡 40%透·20px/, '诊断里要看得见气泡模糊')
  assert.equal(
    JSON.parse(dom.window.localStorage.getItem('__dshui.frost.v3')).bubbleBlur,
    20,
    '气泡模糊要存档',
  )
  bubbleBlur.value = '4'
  bubbleBlur._listeners.input[0]({ type: 'input', target: bubbleBlur, stopPropagation() {} })

  // 气泡颜色（v0.2.40）：取色器 → <body> 变量 + 存档；「原色」按钮 → 清掉、恢复自动跟随
  const colorInput = dom.document.querySelectorAll('[data-bubble-color-input]')[0]
  const colorReset = dom.document.querySelectorAll('[data-bubble-color-reset]')[0]
  assert.ok(colorInput && colorReset, '应有取色器与「原色」按钮')
  colorInput.value = '#123abc'
  colorInput._listeners.input[0]({ type: 'input', target: colorInput, stopPropagation() {} })
  assert.equal(api.status().frost.bubbleColor, '#123abc')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-bubble-color'), '#123abc', '自选色写到 body 变量')
  assert.equal(
    JSON.parse(dom.window.localStorage.getItem('__dshui.frost.v3')).bubbleColor,
    '#123abc',
    '自选色要存档',
  )
  assert.match(api.diagnose(), /色#123abc/, '诊断里要看得见自选色')
  // 坏值一律忽略（保持原值）
  colorInput.value = 'not-a-color'
  colorInput._listeners.input[0]({ type: 'input', target: colorInput, stopPropagation() {} })
  assert.equal(api.status().frost.bubbleColor, '#123abc', '非法颜色一律忽略')
  // 「原色」→ 清掉自选色
  colorReset._listeners.click[0]({ type: 'click', target: colorReset, stopPropagation() {} })
  assert.equal(api.status().frost.bubbleColor, '', '点原色要清掉自选色')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-bubble-color'), '', 'body 变量要摘掉')
  assert.equal(
    JSON.parse(dom.window.localStorage.getItem('__dshui.frost.v3')).bubbleColor,
    '',
    '原色也要存档',
  )

  // 默认值已经落到 <body> 的 CSS 变量上（样式表一个字都不动）
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-top'), '0.5')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-bottom'), '0.83')
  const cssBefore = styleTagOf(dom).textContent

  // 拖到 0.62 / 0.40（= 背后的内容会真的透出来）
  top.value = '0.62'
  bottom.value = '0.4'
  top._listeners.input[0]({ type: 'input', target: top, stopPropagation() {} })
  bottom._listeners.input[0]({ type: 'input', target: bottom, stopPropagation() {} })

  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-top'), '0.62')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-bottom'), '0.4')
  assert.equal(api.status().frost.panelAlphaTop, 0.62)
  assert.equal(api.status().frost.panelAlphaBottom, 0.4)
  assert.equal(
    dom.document.querySelectorAll('.__dshui-panel-top-value')[0].textContent,
    '62%',
    '数值文案要跟着滑块走',
  )
  assert.match(api.diagnose(), /白层 边62→40% 径向渐变/, '诊断里要看得见这两个值')
  assert.equal(dom.document.querySelectorAll('#__dshui-switcher').length, 1, '拖滑块不许关面板')
  assert.equal(styleTagOf(dom).textContent, cssBefore, '拖滑块不许改写样式表（静态表）')

  const saved = JSON.parse(dom.window.localStorage.getItem('__dshui.frost.v3'))
  assert.equal(saved.panelTop, 0.62, '要存档')
  assert.equal(saved.panelBottom, 0.4)

  // 越界 / 坏值一律忽略（保持原值），不会把面板糊成半透
  top.value = '0.05'
  top._listeners.input[0]({ type: 'input', target: top, stopPropagation() {} })
  assert.equal(api.status().frost.panelAlphaTop, 0.62, '低于下限一律忽略')

  // 刷新：新会话从存档读回，变量也要重新落上
  const next = buildChatDom()
  next.window.localStorage.setItem('__dshui.frost.v3', JSON.stringify(saved))
  const two = runClient(next)
  await flush()
  two.api.setMode('multiply')
  assert.equal(two.api.status().frost.panelAlphaTop, 0.62, '刷新后要读回上端')
  assert.equal(two.api.status().frost.panelAlphaBottom, 0.4, '刷新后要读回下端')
  assert.equal(next.body.style.getPropertyValue('--dsniang-frost-panel-top'), '0.62')
})

test('v0.6.2 把「薄纱 / 白层 / 面板白层」的最低值都往下放（用户要的"最低数值再调低一点"）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  api.switcher()

  // ① 白层（输入卡片玻璃）：下限 0.15 → 0.02
  const alpha = dom.document.querySelectorAll('[data-frost-alpha-slider]')[0]
  assert.equal(alpha.min, '0.02', '白层下限 0.02（以前 0.15）')
  assert.equal(alpha.max, '0.85')
  assert.equal(alpha.value, '0.4', '默认值更新为 0.4（1.0.0-preview 实机取值）')
  alpha.value = '0.05'
  alpha._listeners.input[0]({ type: 'input', target: alpha, stopPropagation() {} })
  assert.equal(api.status().frost.alpha, 0.05, '5% 白层要接受（以前被下限挡掉）')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-alpha'), '0.05')
  assert.equal(
    JSON.parse(dom.window.localStorage.getItem('__dshui.frost.v3')).alpha,
    0.05,
    '5% 白层要存档',
  )
  assert.equal(
    dom.document.querySelectorAll('.__dshui-frost-alpha-value')[0].textContent,
    '5%',
    '数值文案要跟着滑块走',
  )
  // 下限仍然是"下限"：0.01 会被夹回 0.02（滑块的 `Math.max(FROST_ALPHA_MIN, …)` 在管）
  alpha.value = '0.01'
  alpha._listeners.input[0]({ type: 'input', target: alpha, stopPropagation() {} })
  assert.equal(api.status().frost.alpha, 0.02, '0.01 低于下限 → 夹到 0.02')

  // API 边界同步放开（以前 setFrostAlpha(0.05) 会直接被拒）
  assert.match(api.setFrostAlpha(0.05), /白层 = 0\.05/, 'API 也要接受 0.05')
  assert.match(api.setFrostAlpha(0.01), /需在 0\.02~0\.85 之间/, 'API 仍守住下限')

  // ② 面板白层上/下：下限 0.30 → 0.10
  const top = dom.document.querySelectorAll('[data-panel-top-slider]')[0]
  const bottom = dom.document.querySelectorAll('[data-panel-bottom-slider]')[0]
  assert.equal(top.min, '0.1', '面板白层下限 0.1（以前 0.3）')
  assert.equal(bottom.min, '0.1')
  top.value = '0.15'
  top._listeners.input[0]({ type: 'input', target: top, stopPropagation() {} })
  assert.equal(api.status().frost.panelAlphaTop, 0.15, '15% 面板白层要接受')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-top'), '0.15')

  // 存档里的低值也要能读回来（以前 < 0.3 会被判坏数据 → 回落默认）。
  // 注意要带上"迁移已跑过"的标记：全新 profile 的首次迁移会把"低于出厂默认"的值提上来
  // （只升不降、只跑一次，v0.2.30 的老行为），那是**默认值**纪律，不是范围下限。
  const next = buildChatDom()
  next.window.localStorage.setItem('__dshui.glass.v1', '1')
  next.window.localStorage.setItem(
    '__dshui.frost.v3',
    JSON.stringify({ enabled: true, alpha: 0.04, panelTop: 0.12, panelBottom: 0.11 }),
  )
  const two = runClient(next)
  await flush()
  two.api.setMode('multiply')
  assert.equal(two.api.status().frost.alpha, 0.04, '存档里的 4% 白层要读回（以前回落 25%）')
  assert.equal(two.api.status().frost.panelAlphaTop, 0.12, '存档里的 12% 面板白层要读回（以前回落 97%）')
  assert.equal(two.api.status().frost.panelAlphaBottom, 0.11)
})

test('气泡参数迁移：v0.2.39 的 bubbleMix（颜色保留 %）等价换算成透明度，视觉不变', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem(
    '__dshui.frost.v3',
    JSON.stringify({ enabled: true, layered: true, blur: 7, alpha: 0.3, bubbleMix: 60 }),
  )
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900) // 等毛玻璃错峰淡入走完再读气泡保留 %
  assert.equal(api.status().frost.bubbleTransparency, 40, '旧档 mix=60 → 透明度 40（等价换算）')
  assert.equal(api.status().frost.bubbleBlur, 12, '新字段回落默认 12px')
  assert.equal(api.status().frost.bubbleColor, '#4d8efe', '新字段回落默认 #4d8efe')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-bubble-mix'), '60%', 'CSS 侧仍是 60% 保留')
})

test('一次性迁移：低于出厂默认的旧模糊 / 白层只提一次（只升不降），之后以滑块为准', async () => {
  const key = '__dshui.frost.v3'
  const legacy = JSON.stringify({ enabled: true, layered: true, blur: 1, alpha: 0.15 })

  const first = buildChatDom()
  first.window.localStorage.setItem(key, legacy)
  const one = runClient(first)
  await flush()
  assert.equal(one.api.status().frost.blur, 4, '模糊 1px（低于出厂默认）→ 提到出厂默认 4px')
  assert.equal(one.api.status().frost.alpha, 0.4, '白层 15%（低于出厂默认）→ 提到出厂默认（0.4）')
  assert.equal(JSON.parse(first.window.localStorage.getItem(key)).blur, 4, '迁移结果要落盘')
  assert.equal(first.window.localStorage.getItem('__dshui.glass.v1'), '1', '迁移标记只写一次')

  // 比默认更"重"的口味原样保留（迁移只升不降）
  const heavy = buildChatDom()
  heavy.window.localStorage.setItem(key, JSON.stringify({ enabled: true, layered: true, blur: 18, alpha: 0.7 }))
  const kept = runClient(heavy)
  await flush()
  assert.equal(kept.api.status().frost.blur, 18)
  assert.equal(kept.api.status().frost.alpha, 0.7)

  // 第二次：迁移标记已在 → 尊重用户当时的选择（哪怕又调回 1px）
  const second = buildChatDom()
  second.window.localStorage.setItem(key, legacy)
  second.window.localStorage.setItem('__dshui.glass.v1', '1')
  const two = runClient(second)
  await flush()
  assert.equal(two.api.status().frost.blur, 1)
  assert.equal(two.api.status().frost.alpha, 0.15)
})

test('回归护栏：关掉分层后，切纹理 / 拖浓度都不改页面布局样式', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setLayering(false) // 分层本身是有意为之的布局改动，这里单独关掉再验护栏
  const before = layoutSnapshot(dom)

  api.setMode('multiply')
  assert.equal(layoutSnapshot(dom), before, '切纹理不得改布局')

  api.setOpacity(0.22)
  assert.equal(layoutSnapshot(dom), before, '调浓度不得改布局')
  assert.equal(api.status().opacity, 0.22)
})

test('切回关闭：淡出完成后层、样式与分层改动全部还原', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'off')
  const { api } = runClient(dom)
  await flush()
  const before = layoutSnapshot(dom)

  api.setMode('multiply')
  assert.ok(layerOf(dom))

  api.setMode('off')
  assert.equal(api.status().mode, 'off')
  assert.ok(layerOf(dom), '淡出期间层应还在')
  assert.equal(layerOf(dom).classList.contains('is-faded'), true, '淡出期间层应处于透明态')

  dom.advance(900)
  assert.equal(layerOf(dom), null, '淡出完成后层应移除')
  assert.equal(styleTagOf(dom), null, '样式应移除')
  assert.equal(api.status().mode, 'off')
  assert.equal(layoutSnapshot(dom), before, '分层改过的内联样式也要一字不差地还原')
})

test('点击背景：淡出，2 秒后自动淡回（纹理模式下）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(40) // 等模式切换的淡入结束，避免干扰下面的 2 秒计时
  const layer = layerOf(dom)

  clickOn(dom, dom.panel)
  assert.equal(layer.classList.contains('is-faded'), true, '点击后应开始淡出')
  assert.equal(api.status().override, true)

  dom.advance(1900)
  assert.equal(layer.classList.contains('is-faded'), true, '不到 2 秒不应恢复')

  dom.advance(200)
  assert.equal(layer.classList.contains('is-faded'), false, '2 秒后应自动淡回')
  assert.equal(api.status().override, false)
})

test('点击不会触发恢复：气泡 / 输入框 / 按钮 / 链接 / 图标', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(40) // 等模式切换的淡入结束
  const layer = layerOf(dom)

  const button = dom.document.createElement('button')
  dom.panel.appendChild(button)
  const link = dom.document.createElement('a')
  dom.panel.appendChild(link)
  const icon = dom.document.createElement('svg')
  dom.panel.appendChild(icon)

  for (const node of [dom.bubble, dom.textarea, button, link, icon]) {
    clickOn(dom, node)
    assert.equal(api.status().override, false, `点 ${node.tagName} 不应恢复`)
    assert.equal(layer.classList.contains('is-faded'), false)
  }
})

test('点击永不拦截页面事件（不 preventDefault、不 stopPropagation）', async () => {
  const dom = buildChatDom()
  runClient(dom)
  await flush()
  dom.window.__DSHUI__.setMode('multiply')
  const event = clickOn(dom, dom.panel)
  assert.equal(event.defaultPrevented, false, '不能 preventDefault')
  assert.equal(event.cancelBubble, undefined, '不能 stopPropagation')
})

test('旧模式 luminosity 已弃用：只提示、不改变当前模式', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'off')
  const { api } = runClient(dom)
  await flush()

  assert.match(api.setMode('luminosity'), /已弃用/)
  assert.equal(api.status().mode, 'off', '点待更新后仍应是关闭')

  api.setMode('multiply')
  assert.equal(api.status().mode, 'multiply')
  assert.match(api.setMode('luminosity'), /已弃用/)
  assert.equal(api.status().mode, 'multiply', '在纹理模式下点待更新也不该切走')
  assert.ok(layerOf(dom), '层应保留')
})

test('图片切换：候选来自宿主，切图只换 URL 不刷新页面', async () => {
  const dom = buildChatDom()
  const images = [
    { name: 'deepseek 4k.png', label: 'deepseek 4k', bytes: 11 },
    { name: 'deepseek 黑白无水面.png', label: 'deepseek 黑白无水面', bytes: 22 },
  ]
  const { api, requested } = runClient(dom, { statusImages: images })
  await flush()
  api.setMode('multiply')

  const box = api.switcher()
  const buttons = Array.prototype.slice.call(box.querySelectorAll('[data-image-button]'))
  assert.deepEqual(
    buttons.map((b) => b.getAttribute('data-image-button')),
    images.map((entry) => entry.name),
    '切换器应列出宿主给出的候选图',
  )

  const target = buttons[1]
  target._listeners.click[0]({ type: 'click', target, stopPropagation() {} })
  await flush()

  assert.ok(
    requested.some((url) => decodeURIComponent(url).includes('img=deepseek 黑白无水面.png')),
    '应带 img= 去问宿主，实际请求：' + JSON.stringify(requested),
  )
  assert.equal(api.status().image, 'deepseek 黑白无水面.png', '当前图应更新')
  assert.ok(layerOf(dom), '层应仍在')

  // 交叉淡化：旧图冻结在第一层内联，第二层放新图从 0 淡入，不经过空白
  assert.equal(layerOf(dom).classList.contains('is-faded'), false, '换图不应先淡出到空白')
  const layer2 = dom.document.getElementById('__dshui-layer2')
  assert.ok(layer2, '交叉淡化期间应有第二图层')
  assert.match(
    String(layer2.style.getPropertyValue('background-image')),
    /img=deepseek%20/,
    '第二层放的是新图',
  )
  const frozenOld = String(layerOf(dom).style.getPropertyValue('background-image'))
  assert.match(frozenOld, /bg\.png/, '第一层内联应冻结旧图（防止样式表更新瞬间换掉）')
  assert.equal(frozenOld.indexOf('img='), -1, '冻结的是不带 img 参数的旧图')
  assert.equal(
    /url\(/.test(styleTagOf(dom).textContent),
    false,
    '换图不得把图片写进样式表（静态表，防合成层重建闪白光）',
  )
  const layer1MidOpacity = Number(layerOf(dom).style.getPropertyValue('opacity'))
  const layer2MidOpacity = Number(layer2.style.getPropertyValue('opacity'))
  assert.ok(layer1MidOpacity >= 0 && layer1MidOpacity < 0.65, '旧图层应正在淡出，实际 ' + layer1MidOpacity)
  assert.ok(layer2MidOpacity > 0 && layer2MidOpacity < 0.65, '新图层应正在淡入，实际 ' + layer2MidOpacity)

  // 淡化完成：收尾是"把第二层扶正为主层"，全程不改位图（改全屏位图会重新栅格化，
  // 万一那一帧新位图还没就绪就是整屏背景消失一下 = 用户看到的白光）
  const layer2El = layer2
  dom.advance(900)
  assert.equal(dom.document.getElementById('__dshui-layer2'), null, '不再有第二层元素')
  assert.equal(layerOf(dom), layer2El, '应把第二层扶正为主层（而不是改第一层的图）')
  assert.match(
    String(layerOf(dom).style.getPropertyValue('background-image')),
    /img=deepseek%20/,
    '主层从淡化开始就画着新图，位图未被改写',
  )
  assert.equal(layerOf(dom).style.getPropertyValue('opacity'), '0.65', '完成后内联浓度应钉回目标')
})

test('切换模式淡入淡出：关闭→纹理 层淡入，纹理→关闭 先淡出再卸载', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'off')
  const { api } = runClient(dom)
  await flush()

  // 关闭 → 纹理：层挂上后用 **JS 逐帧补间**淡入（不依赖 CSS transition ——
  // Chromium 对刚挂上的元素抑制过渡，这才是之前"没有渐变"的根因）。
  api.setMode('multiply')
  const layer = layerOf(dom)
  assert.ok(layer, '层应立即挂上')
  const inlineOpacity = Number(layer.style.getPropertyValue('opacity'))
  assert.ok(
    inlineOpacity >= 0 && inlineOpacity < 0.2,
    '淡入应从接近 0 的内联浓度起步（首帧同步钉透明），实际 ' + inlineOpacity,
  )
  assert.equal(layer.style.getPropertyValue('transition'), 'none', '补间期间应关掉 CSS 过渡避免拖尾')
  assert.equal(layer.classList.contains('is-faded'), false, '淡入不依赖透明钉类')
  assert.match(styleTagOf(dom).textContent, /transition:opacity 420ms var\(--dshui-ease,ease\)/, '层的 CSS 过渡规则仍在（点背景/淡出用）')
  assert.match(styleTagOf(dom).textContent, /\.is-faded\{opacity:0 !important;\}/, '透明钉规则应在')
  assert.equal(api.status().transition.frostAnimating, true, '毛玻璃参数应正在补间淡入')
  dom.advance(900)
  assert.equal(api.status().transition.frostAnimating, false, '补间应已结束')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-alpha'), '0.4', '白层参数应淡入到目标')
  assert.equal(layer.style.getPropertyValue('opacity'), '0.65', '补间完成后浓度钉在层内联样式上')
  assert.equal(layer.style.getPropertyValue('transition'), '', '补间完成后内联过渡应清除（重新武装 CSS 过渡）')

  // 纹理 → 关闭：先整体淡出（层还在、处于透明态），动画结束才真正卸载
  api.setMode('off')
  assert.equal(api.status().mode, 'off')
  assert.ok(layerOf(dom), '淡出期间层应还在')
  assert.equal(layerOf(dom).classList.contains('is-faded'), true, '淡出期间层应处于透明态')
  assert.equal(api.status().transition.fadingOut, true, '应处于淡出待卸载状态')
  dom.advance(900)
  assert.equal(layerOf(dom), null, '淡出完成后层应移除')
  assert.equal(styleTagOf(dom), null, '淡出完成后样式应移除')
  assert.equal(api.status().transition.fadingOut, false)
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-alpha'), '', '毛玻璃变量应清掉')
})

test('毛玻璃接管/归还卡片底色无缝（不闪白光）', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'off')
  const { api } = runClient(dom)
  await flush()

  // 输入卡片原生底色 = rgba(255,255,255,0.85)；淡入必须从 0.85 起步而不是 0，
  // 否则接管瞬间卡片白底会"闪一下"。
  api.setMode('multiply')
  const startAlpha = Number(dom.body.style.getPropertyValue('--dsniang-frost-alpha'))
  assert.ok(startAlpha > 0.7 && startAlpha <= 0.85, '淡入应从卡片原生白底起步，实际 ' + startAlpha)
  dom.advance(900)
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-alpha'), '0.4', '淡入到目标白层')

  // 淡出：补间回升到原生 0.85 才摘类 → 摘类瞬间原生白底无缝归还
  api.setMode('off')
  const fadingAlpha = Number(dom.body.style.getPropertyValue('--dsniang-frost-alpha'))
  assert.ok(fadingAlpha > 0.4 && fadingAlpha <= 0.85, '淡出应朝原生白底回升，实际 ' + fadingAlpha)
  dom.advance(900)
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-alpha'), '', '摘类后变量清掉')
  assert.equal(dom.body.classList.contains('__dshui-frost'), false, '摘类完成')
})

test('淡出中途切回纹理：不卸载、直接淡回', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  api.setMode('multiply')
  dom.advance(900) // 完成首次淡入

  api.setMode('off')
  assert.equal(api.status().transition.fadingOut, true)
  assert.ok(layerOf(dom), '淡出期间层应在')

  api.setMode('multiply') // 立刻切回
  assert.equal(api.status().transition.fadingOut, false, '切回后应取消淡出卸载')
  assert.equal(layerOf(dom).classList.contains('is-faded'), false, '层应立即放开透明钉（淡回）')
  dom.advance(900)
  assert.ok(layerOf(dom), '层应保留（没被卸载）')
  assert.equal(api.status().mode, 'multiply')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-alpha'), '0.4', '毛玻璃参数应补间回目标')
})

test('淡入淡出期间不碰页面布局样式', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setLayering(false) // 分层本身是有意为之的布局改动，先关掉再验护栏
  const before = layoutSnapshot(dom)

  api.setMode('multiply')
  api.setMode('off')
  assert.equal(layoutSnapshot(dom), before, '淡出淡入过程不得改页面布局样式')
  dom.advance(900)
  assert.equal(layoutSnapshot(dom), before, '淡出结束卸载后也不得留任何痕迹')
})

test('setScrim()：白色薄纱写进背景图叠层，可调可关', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  const layerBg = () => String(layerOf(dom).style.getPropertyValue('background-image'))
  assert.equal(api.status().scrim, 0.6)
  assert.match(layerBg(), /url\(/, '薄纱与图都在层的内联背景上')

  assert.match(api.setScrim(0.2), /薄纱强度 = 0\.2/)
  assert.match(layerBg(), /linear-gradient\(rgba\(255,255,255,0\.2\),rgba\(255,255,255,0\.2\)\),url\(/)
  assert.equal(api.status().scrim, 0.2)

  api.setScrim(0)
  assert.match(layerBg(), /^url\(/, '清零后应回到纯图')
  // v0.6.2：上限与滑块/存档校验对齐成 0.9（以前 API 允许 1 → 存不下来，刷新后悄悄没了）
  assert.match(api.setScrim(5), /需在 0~0\.9/)
  assert.equal(api.status().scrim, 0, '越界值不生效')
  assert.match(api.setScrim(0.9), /薄纱强度 = 0\.9/)
})

test('静态样式表：换图 / 拖浓度 / 调薄纱都不会改写 <style>（防合成层重建闪白光）', async () => {
  const dom = buildChatDom()
  const images = [
    { name: 'deepseek 4k.png', label: 'deepseek', bytes: 11 },
    { name: 'deepseek 黑白无水面.png', label: 'deepseek 黑白无水面', bytes: 22 },
  ]
  const { api } = runClient(dom, { statusImages: images })
  await flush()
  api.setMode('multiply')
  dom.advance(900)

  const sheetBefore = styleTagOf(dom).textContent

  // 换图（走交叉淡化）——样式表一个字节都不许变
  const box = api.switcher()
  const target = box.querySelectorAll('[data-image-button]')[1]
  target._listeners.click[0]({ type: 'click', target, stopPropagation() {} })
  await flush()
  dom.advance(900)
  assert.equal(styleTagOf(dom).textContent, sheetBefore, '换图不得改写样式表')

  // 拖浓度、调薄纱同样不得改写
  api.setOpacity(0.22)
  api.setScrim(0.3)
  assert.equal(styleTagOf(dom).textContent, sheetBefore, '改浓度/薄纱不得改写样式表')
  assert.equal(layerOf(dom).style.getPropertyValue('opacity'), '0.22', '浓度应写在内联样式上')

  // 切「背景」模式同样不重写样式表（0.3.0）
  api.setMode('backdrop')
  dom.advance(900)
  assert.equal(styleTagOf(dom).textContent, sheetBefore, '切背景模式不得改写样式表')
  assert.match(
    layerOf(dom).style.getPropertyValue('background-image'),
    /bg\.png/,
    '背景模式下图走内联（含主题薄纱）',
  )
})

test('URL 覆盖：?dshui=multiply / ?dsniang=（旧名兼容）/ 非法值回落默认', async () => {
  const mul = buildChatDom()
  const nw = buildChatDom()
  nw.window.location.href = 'http://localhost/?dshui=multiply'
  const rn = runClient(nw)
  await flush()
  assert.equal(rn.api.status().mode, 'multiply', '?dshui=multiply 应切到 multiply（新参数名）')
  const nw2 = buildChatDom()
  nw2.window.location.href = 'http://localhost/?dshui=0.15'
  const rn2 = runClient(nw2)
  await flush()
  assert.equal(rn2.api.status().mode, 'backdrop', '新参数里的数字（旧 scrim 写法）非法 → 回落默认')
  mul.window.location.href = 'http://localhost/?dsniang=multiply'
  const r1 = runClient(mul)
  await flush()
  assert.equal(r1.api.status().mode, 'multiply', '?dsniang=multiply 应切到 multiply')
  assert.equal(mul.window.localStorage.getItem('__dshui.mode'), 'multiply', '并记住偏好')

  const dim = buildChatDom()
  dim.window.location.href = 'http://localhost/?dsniang=0.15'
  const r2 = runClient(dim)
  await flush()
  assert.equal(r2.api.status().mode, 'backdrop', '数字形式只调浓度、模式保持默认（静态·背景）')

  const bd = buildChatDom()
  bd.window.location.href = 'http://localhost/?dsniang=backdrop'
  const rBackdrop = runClient(bd)
  await flush()
  assert.equal(rBackdrop.api.status().mode, 'backdrop', '?dsniang=backdrop 应切到背景模式（0.3.0）')

  const bogus = buildChatDom()
  bogus.window.location.href = 'http://localhost/?dsniang=nonsense'
  const r3 = runClient(bogus)
  await flush()
  assert.equal(r3.api.status().mode, 'backdrop', '非法值应回落到默认')

  const behind = buildChatDom()
  behind.window.location.href = 'http://localhost/?dsniang=behind'
  const r5 = runClient(behind)
  await flush()
  assert.equal(r5.api.status().mode, 'backdrop', '已移除的 behind 应回落到默认')

  const img = buildChatDom()
  img.window.location.href = 'http://localhost/?img=' + encodeURIComponent('deepseek 黑白无水面.png')
  const r4 = runClient(img)
  await flush()
  assert.equal(
    img.window.localStorage.getItem('__dshui.image'),
    'deepseek 黑白无水面.png',
    '?img= 应被记住，并在启动时问宿主取这张图',
  )
})

test('非 DSH 页面：什么都不做', async () => {
  const dom = createDom() // 没有 #root
  const before = layoutSnapshot(dom)
  const { api } = runClient(dom)
  await flush()

  assert.equal(api.status().status, 'not-dsh')
  assert.equal(layerOf(dom), null, '不该挂层')
  assert.equal(styleTagOf(dom), null, '不该插样式')
  assert.equal(pillOf(dom), null, '非 DSH 页面不该出现入口')
  assert.equal(layoutSnapshot(dom), before)
})

test('#dsniang-off：即使被注入也直接不动作', async () => {
  const dom = buildChatDom()
  dom.window.location.hash = '#dsniang-off'
  const { api } = runClient(dom)
  await flush()

  assert.equal(api.status().mode, 'off')
  assert.equal(layerOf(dom), null)
  assert.equal(styleTagOf(dom), null)
  assert.equal(pillOf(dom), null, '应急开关下连入口都不出现')
  assert.equal(dom.window.localStorage.getItem('__dshui.mode'), 'off', '应记住关闭状态')
})

test('模式偏好会被记住（刷新后仍生效）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  assert.equal(dom.window.localStorage.getItem('__dshui.mode'), 'multiply')

  // 再跑一遍脚本 = 刷新
  const { api: api2 } = runClient(dom)
  await flush()
  assert.equal(api2.status().mode, 'multiply', '刷新后仍是 multiply')
})

test('诊断：文本可读、面板可开可关、点面板不触发恢复', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  const text = api.diagnose()
  assert.match(text, /DSH UI Beautify v[0-9A-Za-z.\-]+/)
  assert.match(text, /模式: 静态 · 背景（backdrop）/)

  const box = api.diag()
  assert.ok(box, '应开出诊断面板')
  assert.equal(box.parentNode, dom.body)
  clickOn(dom, box)
  assert.equal(api.status().override, false, '点诊断面板不该触发恢复')

  api.diag()
  assert.equal(dom.document.querySelectorAll('#__dshui-diag').length, 0, '再点一次应关闭')
})

test('背景图缺失：层仍在，但记录错误且不崩', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { statusPayload: { ok: false, error: 'bg missing' } })
  await flush()
  api.setMode('multiply')

  assert.ok(layerOf(dom), '图片不可用也不该影响挂载（会退回默认路径）')
  assert.equal(api.status().mode, 'multiply')
  assert.match(String(api.status().error || ''), /bg missing|状态接口/)
})

test('切换器面板：关闭 / 静态（纹理|背景）+ 浓度滑块，操作后面板保持打开', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'off')
  const { api } = runClient(dom)
  await flush()

  const box = api.switcher()
  assert.ok(box, '应开出切换器')
  assert.equal(box.parentNode, dom.body)
  assert.equal(dom.document.querySelectorAll('#__dshui-switcher').length, 1)

  // 顶层只有「关闭 / 静态」两个分组按钮（0.9.0 移除动态）
  const groups = box.querySelectorAll('[data-mode-group]')
  assert.deepEqual(groups.map((b) => b.getAttribute('data-mode-group')), ['off', 'static'])
  assert.deepEqual(groups.map((b) => b.textContent), ['关闭', '静态'])
  const current = () => dom.document.getElementById('__dshui-switcher')

  // 点「静态」→ 默认进入背景；面板重建后出现 纹理/背景 子按钮，面板保持打开
  const staticBtn = current().querySelectorAll('[data-mode-group]').find((b) => b.getAttribute('data-mode-group') === 'static')
  staticBtn._listeners.click[0]({ type: 'click', target: staticBtn, stopPropagation() {} })
  assert.equal(api.status().mode, 'backdrop', '静态默认进入背景')
  assert.equal(api.status().modeGroup, 'static')
  assert.equal(layerOf(dom).getAttribute('data-mode'), 'backdrop')
  assert.equal(dom.window.localStorage.getItem('__dshui.mode'), 'backdrop')
  assert.equal(dom.document.querySelectorAll('#__dshui-switcher').length, 1, '切模式后面板不应关闭')
  const staticButtons = current().querySelectorAll('[data-mode-button]')
  assert.deepEqual(staticButtons.map((b) => b.getAttribute('data-mode-button')), ['off', 'multiply', 'backdrop'])
  assert.deepEqual(staticButtons.map((b) => b.textContent), ['关闭', '纹理', '背景'])

  // 点「纹理」→ 静态分组内切到 multiply，面板仍开
  const multiplyBtn = current().querySelectorAll('[data-mode-button]').find((b) => b.getAttribute('data-mode-button') === 'multiply')
  multiplyBtn._listeners.click[0]({ type: 'click', target: multiplyBtn, stopPropagation() {} })
  assert.equal(api.status().mode, 'multiply')
  assert.equal(layerOf(dom).getAttribute('data-mode'), 'multiply')
  assert.equal(dom.document.querySelectorAll('#__dshui-switcher').length, 1, '切纹理后面板不应关闭')

  // 纹理模式下有浓度滑块；拖到 0.2 应生效且面板不关
  const slider = dom.document.querySelectorAll('[data-opacity-slider]')[0]
  assert.ok(slider, '纹理模式下应有浓度滑块')
  assert.match(api.setOpacity(0.2), /浓度 = 0\.2/)
  assert.equal(api.status().opacity, 0.2, '浓度应更新到纹理模式')
  assert.equal(dom.document.querySelectorAll('#__dshui-switcher').length, 1, '调浓度后面板也不应关闭')

  // 纹理模式下有毛玻璃三件套：开关 + 模糊 + 雾度（分层开关已按用户要求移除）
  const frostToggle = dom.document.querySelectorAll('[data-frost-toggle]')[0]
  const frostSlider = dom.document.querySelectorAll('[data-frost-slider]')[0]
  const frostAlpha = dom.document.querySelectorAll('[data-frost-alpha-slider]')[0]
  assert.ok(frostToggle, '应有毛玻璃开关')
  assert.ok(frostSlider, '应有模糊滑块')
  assert.ok(frostAlpha, '应有雾度滑块')
  assert.equal(frostToggle.textContent, '毛玻璃：开', '默认应为开')
  assert.equal(frostSlider.value, '4', '默认模糊 4px（固化实机配置）')
  assert.equal(frostAlpha.value, '0.4', '默认白层 0.4（1.0.0-preview 实机取值）')
  assert.equal(
    dom.document.querySelectorAll('[data-frost-layer-toggle]').length,
    0,
    '面板不应再有「分层」开关（程序内保持开启）',
  )

  // 二级面板专用：白层竖向渐变的两端（用户要自己拖）
  assert.ok(dom.document.querySelectorAll('[data-panel-top-slider]')[0], '应有「面板白层上」滑块')
  assert.ok(dom.document.querySelectorAll('[data-panel-bottom-slider]')[0], '应有「面板白层下」滑块')
  assert.equal(api.status().frost.layered, true, '分层应保持开启')

  // 拖模糊滑块 → body 变量更新，面板不关
  frostSlider.value = '26'
  frostSlider._listeners.input[0]({ type: 'input', target: frostSlider, stopPropagation() {} })
  assert.equal(api.status().frost.blur, 26)
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-blur'), '26px')
  assert.equal(dom.document.querySelectorAll('#__dshui-switcher').length, 1, '拖毛玻璃滑块后面板不应关闭')

  // 点开关 → 关掉毛玻璃（先淡出，动画结束后卡片类移除、面板仍在）
  frostToggle._listeners.click[0]({ type: 'click', target: frostToggle, stopPropagation() {} })
  assert.equal(api.status().frost.enabled, false, '毛玻璃应关闭')
  assert.equal(dom.composerWrap.classList.contains('__dshui-frost-surface'), true, '淡出期间标记应还在')
  dom.advance(900)
  assert.equal(dom.composerWrap.classList.contains('__dshui-frost-surface'), false, '淡出完成后卡片标记应清除')
  assert.equal(dom.document.querySelectorAll('#__dshui-switcher').length, 1, '开关后面板不应关闭')

  // 点「背景」→ 切到 backdrop（图垫底），面板不关
  const backdropBtn2 = current()
    .querySelectorAll('[data-mode-button]')
    .find((b) => b.getAttribute('data-mode-button') === 'backdrop')
  backdropBtn2._listeners.click[0]({ type: 'click', target: backdropBtn2, stopPropagation() {} })
  assert.equal(api.status().mode, 'backdrop', '点背景应切到 backdrop')
  assert.equal(layerOf(dom).getAttribute('data-mode'), 'backdrop')
  assert.equal(dom.document.querySelectorAll('#__dshui-switcher').length, 1, '切背景后面板不应关闭')

  // 点「关闭」→ 先淡出，动画结束后恢复默认
  const off = current()
    .querySelectorAll('[data-mode-group]')
    .find((b) => b.getAttribute('data-mode-group') === 'off')
  off._listeners.click[0]({ type: 'click', target: off, stopPropagation() {} })
  assert.equal(api.status().mode, 'off')
  assert.ok(layerOf(dom), '淡出期间层应还在')
  dom.advance(900)
  assert.equal(layerOf(dom), null, '关闭后不该留层')
})

test('顶层分组（0.9.0）：关闭 / 静态，静态记忆纹理|背景', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  assert.equal(api.status().modeGroup, 'static', '默认静态分组')
  assert.equal(api.status().mode, 'backdrop', '默认静态 · 背景')
  assert.equal(api.setGroup('off'), '关闭')
  assert.equal(api.status().modeGroup, 'off')
  assert.equal(api.setGroup('static'), '静态 · 背景')
  assert.equal(api.status().modeGroup, 'static')
  assert.equal(api.status().mode, 'backdrop', '静态默认背景')
  assert.equal(dom.window.localStorage.getItem('__dshui.group.v1'), 'static')
  api.setMode('multiply')
  assert.equal(api.status().mode, 'multiply')
  assert.equal(api.status().modeGroup, 'static', '纹理属于静态分组')
  assert.equal(api.setGroup('off'), '关闭')
  assert.equal(api.status().modeGroup, 'off')
  assert.equal(api.setGroup('dynamic'), '无效分组：dynamic', '动态分组已移除')
  api.setGroup('static')
  assert.equal(api.status().mode, 'multiply', '静态分组记住最后一次纹理模式')
})

test('0.9.0 清理：启动时移除动态模式遗留的存档键', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.dynamic.anchors.v1', '{"bg":{"x":0.2,"y":0.8}}')
  dom.window.localStorage.setItem('__dshui.dynamic.layout.v1', '{"version":2}')
  dom.window.localStorage.setItem('__dshui.mode', 'multiply')
  runClient(dom)
  await flush()
  assert.equal(dom.window.localStorage.getItem('__dshui.dynamic.anchors.v1'), null, '动态锚点存档应清掉')
  assert.equal(dom.window.localStorage.getItem('__dshui.dynamic.layout.v1'), null, '动态分镜存档应清掉')
  assert.equal(dom.window.localStorage.getItem('__dshui.mode'), 'multiply', '不应误删普通设置')
})

test('恢复默认设置（0.8.48）：首次启动快照当前参数，可一键恢复', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'backdrop')
  dom.window.localStorage.setItem('__dshui.custom.test', 'abc')
  const { api } = runClient(dom)
  await flush()
  const raw = JSON.parse(dom.window.localStorage.getItem('__dshui.defaults.v1'))
  assert.ok(raw && raw.items, '首次启动应写入默认快照')
  assert.equal(raw.items['__dshui.mode'], 'backdrop', '快照应包含当前模式')
  assert.equal(raw.items['__dshui.custom.test'], 'abc', '快照应包含全部 __dshui.* 参数')

  dom.window.localStorage.setItem('__dshui.mode', 'off')
  dom.window.localStorage.setItem('__dshui.custom.test', 'changed')
  assert.equal(api.restoreDefaults(), true, '恢复应成功')
  assert.equal(dom.window.localStorage.getItem('__dshui.mode'), 'backdrop', '恢复默认后模式回到快照值')
  assert.equal(dom.window.localStorage.getItem('__dshui.custom.test'), 'abc', '恢复默认后其它参数也回到快照值')
})

test('恢复默认快照（v1.2.3）：版本升级时刷新为当前配置，同版本重启不覆盖', async () => {
  const old = buildChatDom()
  old.window.localStorage.setItem(
    '__dshui.defaults.v1',
    JSON.stringify({ at: 1, version: '1.2.2', items: { '__dshui.mode': 'off', '__dshui.scrim': '0.1' } }),
  )
  old.window.localStorage.setItem('__dshui.mode', 'backdrop')
  old.window.localStorage.setItem('__dshui.scrim', '0.6')
  old.window.localStorage.setItem('__dshui.splash.v1', JSON.stringify({ enabled: true, contrast: 2.2, fontContrast: 0.35 }))
  const first = runClient(old, { splash: true })
  await flush()
  const raw = JSON.parse(old.window.localStorage.getItem('__dshui.defaults.v1'))
  assert.equal(raw.version, '1.2.3-rc.1', '旧版本快照应升级为当前版本')
  assert.equal(raw.items['__dshui.mode'], 'backdrop', '升级快照应记录当前模式')
  assert.equal(raw.items['__dshui.scrim'], '0.6', '升级快照应记录当前薄纱')
  assert.equal(raw.items['__dshui.splash.v1'], JSON.stringify({ enabled: true, contrast: 2.2, fontContrast: 0.35 }), '升级快照应记录当前开屏配置')

  const same = buildChatDom()
  const kept = JSON.stringify({ at: 2, version: '1.2.3-rc.1', items: { '__dshui.mode': 'multiply' } })
  same.window.localStorage.setItem('__dshui.defaults.v1', kept)
  same.window.localStorage.setItem('__dshui.mode', 'backdrop')
  runClient(same, { splash: true })
  await flush()
  assert.equal(same.window.localStorage.getItem('__dshui.defaults.v1'), kept, '同版本已有快照不应被重启覆盖')
  assert.equal(first.api.status().splash.contrast, 1, '旧版默认 2.2 迁移为新档位 1（100%）')
  assert.equal(first.api.status().splash.fontContrast, 1, '旧版默认 0.35 迁移为新档位 1（100%）')
})

test('切换器面板：点它不会触发背景恢复', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  const box = api.switcher()
  clickOn(dom, box)
  assert.equal(api.status().override, false, '点切换器面板不该算"点背景"')
})

test('面板：任何操作后面板都不能乱窜（重建后仍贴在胶囊下方）', async () => {
  const images = [
    { name: 'deepseek 4k.png', label: 'deepseek', bytes: 11 },
    { name: 'deepseek 黑白无水面.png', label: 'deepseek 黑白无水面', bytes: 22 },
  ]
  const dom = buildChatDom()
  // 胶囊被拖到自定义位置：面板必须跟着它，而不是回到默认的 12/52
  dom.window.localStorage.setItem('__dshui.pill', JSON.stringify({ left: 300, top: 120 }))
  const { api } = runClient(dom, { statusImages: images })
  await flush()

  const current = () => dom.document.getElementById('__dshui-switcher')
  const at = () => [
    current().style.getPropertyValue('left'),
    current().style.getPropertyValue('top'),
  ]
  assert.equal(pillOf(dom).style.getPropertyValue('left'), '300px', '胶囊应在记录的位置')

  const box = api.switcher()
  assert.ok(box, '应开出面板')
  assert.deepEqual(at(), ['300px', '162px'], '开面板时应贴在胶囊下方（300, 120+42）')

  // ① 点一下模式分段控件（当前选中哪边都会切到另一边）→ 面板就地重建，位置不许动
  const activeGroupBtn = box.querySelector('[data-dshui-seg-active="1"]')
  activeGroupBtn._listeners.click[0]({ type: 'click', target: activeGroupBtn, stopPropagation() {} })
  assert.deepEqual(at(), ['300px', '162px'], '切分组后面板不得跳位置')
  // 若刚才从静态切到关闭：面板只留「模式与壁纸」，再点一次切回静态，后续才能看到毛玻璃开关
  if (!dom.document.querySelectorAll('[data-frost-toggle]').length) {
    const row = current().querySelector('[data-seg-group="modeGroup"]')
    row._listeners.click[0]({ type: 'click', stopPropagation() {} })
    assert.deepEqual(at(), ['300px', '162px'], '再次切换面板仍不得跳位置')
  }

  // ② 开关毛玻璃 → 同样会重建面板
  const frostToggle = dom.document.querySelectorAll('[data-frost-toggle]')[0]
  frostToggle._listeners.click[0]({ type: 'click', target: frostToggle, stopPropagation() {} })
  assert.deepEqual(at(), ['300px', '162px'], '开关毛玻璃后面板不得跳位置')

  // ③ 换图（重建面板 + 交叉淡化）也不许跳
  const imageBtn = current().querySelectorAll('[data-image-button]')[1]
  imageBtn._listeners.click[0]({ type: 'click', target: imageBtn, stopPropagation() {} })
  await flush()
  assert.deepEqual(at(), ['300px', '162px'], '换图后面板不得跳位置')

  // ④ 重新开一次面板仍在原处
  api.switcher() // 关
  const reopened = api.switcher() // 再开
  assert.deepEqual([reopened.style.getPropertyValue('left'), reopened.style.getPropertyValue('top')], [
    '300px',
    '162px',
  ], '重新打开也应贴在胶囊下方')
})

test('动效底座（0.7.0）：总开关默认开，面板/快捷键/存档/系统减弱动态/失焦都要能控', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  // 默认开（1.0.0-preview 实机取值）
  assert.equal(api.status().motion.enabled, true, '动效总开关默认开')
  assert.match(api.diagnose(), /动效: 开/, '诊断要看得见「动效: 开」')
  assert.equal(api.setMotion(false), '动效：关')
  assert.equal(api.status().motion.enabled, false)
  assert.equal(JSON.parse(dom.window.localStorage.getItem('__dshui.motion.v1')).enabled, false, '关闭要存档')
  assert.equal(api.setMotion(true), '动效：开')

  // 面板上的开关（在两种模式的面板里都要有）
  api.setMode('multiply')
  api.switcher()
  let toggle = dom.document.querySelectorAll('[data-motion-toggle]')[0]
  assert.ok(toggle, '纹理模式面板要有动效开关')
  assert.equal(toggle.textContent, '动效：开')
  toggle._listeners.click[0]({ type: 'click', target: toggle, stopPropagation() {} })
  assert.equal(api.status().motion.enabled, false, '点一下 = 关')
  assert.equal(JSON.parse(dom.window.localStorage.getItem('__dshui.motion.v1')).enabled, false, '关闭也要存档')

  // 快捷键 Ctrl+Shift+Alt+M
  const press = (key) => {
    const event = {
      type: 'keydown',
      key,
      ctrlKey: true,
      shiftKey: true,
      altKey: true,
      preventDefault() {},
      stopPropagation() {},
    }
    dom.document.dispatchEvent(event)
  }
  press('M')
  assert.equal(api.status().motion.enabled, true, 'Ctrl+Shift+Alt+M = 开')
  press('M')
  assert.equal(api.status().motion.enabled, false, '再按一次 = 关')

  // 存档读回（刷新后仍开）
  const next = buildChatDom()
  next.window.localStorage.setItem('__dshui.motion.v1', JSON.stringify({ enabled: true }))
  const two = runClient(next)
  await flush()
  assert.equal(two.api.status().motion.enabled, true, '刷新后读回开关')
  assert.equal(two.api.setMotion(false), '动效：关', 'API 也要能关')

  // 系统「减弱动态效果」
  const mq = dom.window.matchMedia('(prefers-reduced-motion: reduce)')
  mq.matches = true
  mq.dispatchChange()
  assert.equal(api.status().motion.reduced, true, '系统减弱动态 → reduced')
  assert.match(api.diagnose(), /系统减弱动态/, '诊断要看得见')

  // 失焦 / 回焦
  dom.window._listeners.blur[0]()
  assert.equal(api.status().motion.paused, true, '失焦 → 暂停')
  dom.window._listeners.focus[0]()
  assert.equal(api.status().motion.paused, false, '回焦 → 恢复')

  // visibilitychange（隐藏 = 暂停）
  dom.document.hidden = true
  dom.document._listeners.visibilitychange[0]()
  assert.equal(api.status().motion.paused, true, '隐藏 → 暂停')
  dom.document.hidden = false
  dom.document._listeners.visibilitychange[0]()
  assert.equal(api.status().motion.paused, false, '回到可见 → 恢复')
})

test('帧时间探针（0.7.0）：只在有动画时采样，能报 fps/P95/掉帧/长帧，结束就停', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'off')
  const { api } = runClient(dom)
  await flush()
  api.setMotion(true) // 验收动画时开关是开着的（关闭时诊断行不展开帧率）

  // 没动画 → 不采样
  assert.equal(api.status().motion.animating, false)
  assert.equal(api.status().motion.fps, 0)

  // 切到纹理：图层淡入 + 毛玻璃补间 = 两个动画在跑 → 探针开始
  api.setMode('multiply')
  assert.equal(api.status().motion.animating, true, '有动画就要开始采样')
  for (let i = 0; i < 50; i++) dom.advance(16) // 50 帧 × 16ms：毛玻璃四组错峰 780ms 走完
  assert.equal(api.status().motion.animating, false, '动画结束 → 停采样（不空转）')
  assert.equal(api.status().motion.fps, 63, '16ms/帧 → 约 63fps（62.5 四舍五入）')
  assert.equal(api.status().motion.frameMsP95, 16, 'P95 = 16ms')
  assert.equal(api.status().motion.dropped, 0, '均匀帧不该有掉帧')
  assert.equal(api.status().motion.longFrames, 0)
  assert.match(api.diagnose(), /动效: 开/, '诊断要看得见开关状态')

  // 关掉模式：淡出补间在跑时来一帧 80ms 的卡顿 → 掉帧 + 长帧
  api.setMode('off')
  dom.advance(16) // 第一帧只用来立基准（探针每轮开始的第一帧没有"上一帧"可比）
  dom.advance(80) // 一帧 80ms（补间里同时走 5 步 16ms 的 setTimeout，但 rAF 只算一帧）
  const janky = api.status().motion
  assert.equal(janky.longFrames >= 1, true, '80ms 帧要记成长帧')
  assert.equal(janky.dropped >= 1, true, '80ms 帧要记成掉帧')
  dom.advance(900)
  assert.equal(api.status().motion.animating, false, '淡出结束 → 探针停')
  assert.match(api.diagnose(), /上次 63fps/, '停采样后保留上次读数（样本不够不覆盖）')
  assert.match(api.diagnose(), /长帧 1/, '诊断里要看得到长帧次数')
})

test('变更风暴熔断（0.7.1）：高频批次不再每次都跑全文档补标（界面卡死的根因）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop') // 背景模式：补标里还包含"聊天内代码块/文件卡片"的全文档扫描
  dom.advance(900)

  const body = dom.document.body
  const jitter = []
  for (let i = 0; i < 60; i++) jitter.push(dom.document.createElement('div'))
  // 一次性插入（一个批次，含元素 → 允许补标一次）
  for (const el of jitter) body.appendChild(el)
  dom.flushMutations()
  // 之后逐个移除 = 60 个"只有移除、没有新元素"的批次（模拟流式输出那种高频批次）
  for (const el of jitter) {
    body.removeChild(el)
    dom.flushMutations()
  }

  const perf = api.status().perf
  assert.ok(perf, '状态里要有 perf 段')
  assert.equal(perf.storm, true, '一秒内 60+ 批 → 应该进低功耗')
  assert.ok(perf.skipped >= 50, `纯移除的批次应被跳过补标（实际 ${perf.skipped}）`)
  assert.match(api.diagnose(), /性能: 变更 \d+ 批\/秒/, '诊断面板要有「性能」这一行')
  assert.match(api.diagnose(), /低功耗/, '低功耗时诊断要说清楚')
})

test('变更风暴熔断（0.7.1）不会挡掉正常路径：新出现的面板仍然立刻贴玻璃', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900)

  const whaleMenu = dom.document.createElement('div')
  whaleMenu.className = 'dshwv-menu'
  dom.document.body.appendChild(whaleMenu)
  dom.flushMutations()

  assert.ok(
    whaleMenu.classList.contains('__dshui-frost-panel'),
    '新出现的鲸鱼面板要立刻带上玻璃类（0.7.1 的批次闸门只挡"没有新元素"的批次）',
  )
})

test('存储迁移（更名兼容）：旧前缀 __dsniang.* 自动复制到 __dshui.*，旧键保留', async () => {
  const dom = buildChatDom()
  // 模拟 0.7.x（旧名 dsh-dsniang-beautify）留下的设置
  dom.window.localStorage.setItem('__dsniang.mode', 'multiply')
  dom.window.localStorage.setItem('__dsniang.frost.v3', JSON.stringify({ enabled: true, blur: 9 }))
  dom.window.localStorage.setItem('__dsniang.motion.v1', JSON.stringify({ enabled: true }))

  const { api } = runClient(dom)
  await flush()

  // 新前缀被写入，且内容一致
  assert.equal(dom.window.localStorage.getItem('__dshui.mode'), 'multiply', '模式要迁移到新前缀')
  assert.equal(JSON.parse(dom.window.localStorage.getItem('__dshui.frost.v3')).blur, 9, '毛玻璃参数要迁移')
  assert.equal(JSON.parse(dom.window.localStorage.getItem('__dshui.motion.v1')).enabled, true, '动效开关要迁移')
  // 旧键保留（便于回滚到 0.7.x）
  assert.equal(dom.window.localStorage.getItem('__dsniang.mode'), 'multiply', '旧键要保留')
  // 迁移计数进状态与诊断
  assert.equal(api.status().storageMigrated, 3, '应报告迁移了 3 个键')
  assert.match(api.diagnose(), /存储: 已从旧版迁移 3 项/)

  // 二次启动：新键已存在 → 不覆盖、不再重复迁移
  const dom2 = buildChatDom()
  dom2.window.localStorage.setItem('__dsniang.mode', 'off')
  dom2.window.localStorage.setItem('__dshui.mode', 'multiply')
  const two = runClient(dom2)
  await flush()
  assert.equal(dom2.window.localStorage.getItem('__dshui.mode'), 'multiply', '新键优先，旧键不覆盖')
  assert.equal(two.api.status().storageMigrated, 0, '没有需要迁移的键 → 0')
  assert.match(two.api.diagnose(), /存储: 无需迁移/)
})


const splashOf = (dom) => dom.document.getElementById('__dshui-splash')
/** 给开屏 iframe 派发一条「父窗口」消息（桩里直接调 window 的 message 监听）。 */
function fireSplashMessage(dom, data, opts) {
  const sp = splashOf(dom)
  const frame = sp && sp.querySelector('iframe')
  const cfg = splashCfgOf(dom) || {}
  const payload = Object.assign({}, data)
  if (!opts || opts.withToken !== false) {
    if (cfg.bridgeToken && payload.token === undefined) payload.token = cfg.bridgeToken
  }
  const source = opts && 'source' in opts ? opts.source : frame ? frame.contentWindow || null : null
  const origin = opts && 'origin' in opts ? opts.origin : String((dom.window.location && dom.window.location.origin) || 'http://localhost')
  const listeners = (dom.window._listeners && dom.window._listeners.message) || []
  for (const handler of listeners.slice()) handler({ data: payload, source, origin })
}

test('开屏动画（0.8.0）：默认挂载同源 iframe，播完自动淡出移除，零残留', async () => {
  const dom = buildChatDom()
  dom.window.localStorage.setItem('__dshui.mode', 'off')
  const before = layoutSnapshot(dom)
  const { api } = runClient(dom, { splash: true })
  await flush()
  const node = splashOf(dom)
  assert.ok(node, '默认应挂载开屏覆盖层')
  const frame = node.querySelector('iframe')
  assert.ok(frame, '覆盖层里应是 iframe（样式隔离，不碰页面 CSS）')
  assert.match(String(frame.src), /\/dsh-ui-beautify\/splash\.html\?v=[0-9A-Za-z.\-]+&cfg=/, '地址带版本号和配置')
  assert.equal(api.status().splash.status, 'playing', '状态应为播放中')
  assert.match(api.diagnose(), /开屏: 播放中/, '诊断里要有开屏行')
  assert.equal(layoutSnapshot(dom), before, '开屏层不能改变页面已有元素的布局样式')
  assert.equal(node.hasAttribute('data-dshui-cover'), false, '开屏期间不再隐藏宿主表面（曾试过 visibility:hidden，无收益且疑致揭幕卡顿，已撤）')
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  assert.equal(api.status().splash.status, 'done')
  dom.advance(500)
  assert.equal(splashOf(dom), null, '淡出后应把节点摘干净')
  assert.match(api.diagnose(), /开屏: 已播放完/)
  assert.equal(layoutSnapshot(dom), before, '移除后页面仍与之前一致')
})

const splashCfgOf = (dom) => {
  const node = dom.document.getElementById('__dshui-splash')
  const frame = node && node.querySelector('iframe')
  const m = frame && /&cfg=([^&]+)/.exec(String(frame.src))
  return m ? JSON.parse(decodeURIComponent(m[1])) : null
}

test('开屏动画面板与配置：已移除无音频的死音效开关，保留 titleMode 随机切换', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true })
  await flush()
  assert.ok(
    ['fit', 'scramble'].indexOf(splashCfgOf(dom).titleMode) !== -1,
    '每次播放应随机选 fit / scramble',
  )
  assert.equal(splashCfgOf(dom).contrast, 1, '默认应传虎鲸对比度档位 1（面板显示 100%）')
  assert.equal(splashCfgOf(dom).fontContrast, 1, '默认应传字体对比度档位 1（面板显示 100%）')
  assert.doesNotMatch(api.diagnose(), /音效开/, '神经网 V2 无音频引擎，诊断文案不应误报音效开')
  // 打开面板确认已移除死开关 [data-splash-sound-toggle]
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  dom.advance(900)
  pillOf(dom).dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {} })
  const panel = dom.document.getElementById('__dshui-switcher')
  assert.ok(panel, '点击胶囊后应打开控制面板')
  assert.equal(panel.querySelector('[data-splash-sound-toggle]'), null, '控制面板不应渲染已废弃的音效开关')
  assert.equal(panel.querySelector('[data-splash-sheen-replay]'), null, '控制面板不应再渲染未生效的「✦ 光影」入口')
  assert.equal(panel.textContent.includes('✦ 光影'), false, '面板文案中不应残留「✦ 光影」')
  assert.equal(api.splash.replaySheen, undefined, '父页面不应再暴露无实际入口的 replaySheen API')
})

test('开屏动画：设置里关闭 / ?splash=0 / 减弱动态 都不播放', async () => {
  const off = buildChatDom()
  off.window.localStorage.setItem('__dshui.splash.v1', JSON.stringify({ enabled: false }))
  const a = runClient(off, { splash: true })
  await flush()
  assert.equal(splashOf(off), null, '关闭时不该挂载')
  assert.equal(a.api.status().splash.status, 'disabled')

  const urlOff = buildChatDom()
  urlOff.window.location.href = 'http://localhost/?splash=0'
  runClient(urlOff, { splash: true })
  await flush()
  assert.equal(splashOf(urlOff), null, '?splash=0 不该挂载')

  const reduced = buildChatDom()
  reduced.window.matchMedia('(prefers-reduced-motion: reduce)').matches = true
  const c2 = runClient(reduced, { splash: true })
  await flush()
  assert.equal(splashOf(reduced), null, 'prefers-reduced-motion 时不该挂载')
  assert.equal(c2.api.status().splash.status, 'reduced')
})

test('开屏动画：30s 没等到结束信号→超时兜底；重播/跳过/卸载都清干净', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true })
  await flush()
  assert.ok(splashOf(dom), '先确认已挂载')
  dom.advance(30000)
  assert.equal(api.status().splash.status, 'timeout', '超时应兜底揭幕')
  dom.advance(900)
  assert.equal(splashOf(dom), null, '超时后也要移除')

  api.splash.replay()
  assert.ok(splashOf(dom), 'replay() 应重新挂载')
  fireSplashMessage(dom, { __dshuiSplash: 'skip' })
  assert.equal(api.status().splash.status, 'skipped')
  dom.advance(900)
  assert.equal(splashOf(dom), null, '跳过也应移除')

  api.splash.replay()
  api.uninstall()
  assert.equal(splashOf(dom), null, 'uninstall() 必须把开屏节点清掉')
})

test('开屏动画：面板里可以关/开，并写进 localStorage', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true })
  await flush()
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  dom.advance(900)
  const pill = pillOf(dom)
  pill._listeners.click[0]({ type: 'click', target: pill, stopPropagation() {} })
  const box = dom.document.querySelectorAll('#__dshui-switcher')[0]
  assert.ok(box, '面板应打开')
  const toggle = box.querySelector('[data-splash-toggle]')
  assert.ok(toggle, '面板里应有开屏动画开关')
  toggle._listeners.click[0]({ type: 'click', target: toggle, stopPropagation() {} })
  assert.equal(api.status().splash.enabled, false, '点一下应关闭')
  const saved = JSON.parse(dom.window.localStorage.getItem('__dshui.splash.v1'))
  assert.equal(saved.enabled, false, '开关状态要持久化')
  assert.match(api.diagnose(), /开屏: (已关闭|已跳过)/)
  const box2 = dom.document.querySelectorAll('#__dshui-switcher')[0]
  const toggle2 = box2.querySelector('[data-splash-toggle]')
  toggle2._listeners.click[0]({ type: 'click', target: toggle2, stopPropagation() {} })
  assert.equal(api.status().splash.enabled, true, '再点应打开')
})

test('虎鲸对比度：面板滑块实时作用于当前开屏、持久化，并在下次开屏恢复', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true })
  await flush()
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  dom.advance(900)
  const pill = pillOf(dom)
  pill._listeners.click[0]({ type: 'click', target: pill, stopPropagation() {} })
  const panel = dom.document.getElementById('__dshui-switcher')
  assert.ok(panel, '面板应打开')
  const slider = panel.querySelector('[data-splash-contrast-slider]')
  assert.ok(slider, '开屏分区应渲染对比度滑块')
  assert.equal(slider.min, '0', '最左 0% = 透明')
  assert.equal(slider.max, '2', '最右 200% = 完全有色')
  assert.equal(slider.step, '0.01')
  assert.equal(slider.value, '1', '默认 100% = 当前外观')
  const out = panel.querySelector('.__dshui-splash-contrast-value')
  assert.equal(out.textContent, '100%')

  // 正在播放的 iframe 支持热更新：滑块输入直接调用其 setContrast。
  api.splash.replay()
  await flush()
  let live = null
  const frame = splashOf(dom).querySelector('iframe')
  frame.contentWindow = { DSH11_SPLASH_API__: { setContrast: function (value) { live = value } } }
  slider.value = '1.65'
  slider._listeners.input[0]({ type: 'input', target: slider, stopPropagation() {} })
  assert.equal(live, 1.65, '滑块应实时写入当前开屏 iframe')
  assert.equal(out.textContent, '165%', '数值标签应即时更新')
  assert.equal(api.status().splash.contrast, 1.65)
  assert.equal(JSON.parse(dom.window.localStorage.getItem('__dshui.splash.v1')).contrast, 1.65, '对比度应持久化')

  assert.equal(api.splash.setContrast(9), 2, '对比度应钳制到 200%')
  assert.equal(api.splash.setContrast(0), 0, '对比度应允许拖到 0%（透明）')
  api.splash.setContrast(1.4)
  const persisted = dom.window.localStorage.getItem('__dshui.splash.v1')

  const dom2 = buildChatDom()
  dom2.window.localStorage.setItem('__dshui.splash.v1', persisted)
  const second = runClient(dom2, { splash: true })
  await flush()
  assert.equal(second.api.status().splash.contrast, 1.4, '下次启动应从存档恢复对比度')
  assert.equal(splashCfgOf(dom2).contrast, 1.4, '新开屏 iframe 的配置应带恢复后的对比度')
})

test('字体对比度：独立于虎鲸滑块，实时热更新字标、持久化并在下次开屏恢复', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true })
  await flush()
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  dom.advance(900)
  const pill = pillOf(dom)
  pill._listeners.click[0]({ type: 'click', target: pill, stopPropagation() {} })
  const panel = dom.document.getElementById('__dshui-switcher')
  const slider = panel.querySelector('[data-splash-font-contrast-slider]')
  assert.ok(slider, '开屏分区应渲染字体对比度滑块')
  assert.equal(slider.min, '0', '最左 0% = 透明')
  assert.equal(slider.max, '2', '最右 200% = 完全有色')
  assert.equal(slider.step, '0.01')
  assert.equal(slider.value, '1', '字体对比度默认应为 100%（对应旧版默认外观）')
  const out = panel.querySelector('.__dshui-splash-font-contrast-value')
  assert.equal(out.textContent, '100%')

  api.splash.replay()
  await flush()
  let liveFont = null
  const frame = splashOf(dom).querySelector('iframe')
  frame.contentWindow = { DSH11_SPLASH_API__: { setFontContrast: function (value) { liveFont = value } } }
  slider.value = '1.55'
  slider._listeners.input[0]({ type: 'input', target: slider, stopPropagation() {} })
  assert.equal(liveFont, 1.55, '字体滑块应实时写入当前开屏 iframe')
  assert.equal(out.textContent, '155%')
  assert.equal(api.status().splash.fontContrast, 1.55)
  assert.equal(api.status().splash.contrast, 1, '改字体对比度不应影响虎鲸对比度')
  assert.equal(JSON.parse(dom.window.localStorage.getItem('__dshui.splash.v1')).fontContrast, 1.55, '字体对比度应独立持久化')

  assert.equal(api.splash.setFontContrast(9), 2, '字体对比度应钳制到 200%')
  assert.equal(api.splash.setFontContrast(0), 0, '字体对比度应允许拖到 0%（透明）')
  api.splash.setFontContrast(1.3)
  api.splash.setContrast(1.6)
  const persisted = dom.window.localStorage.getItem('__dshui.splash.v1')

  const dom2 = buildChatDom()
  dom2.window.localStorage.setItem('__dshui.splash.v1', persisted)
  const second = runClient(dom2, { splash: true })
  await flush()
  assert.equal(second.api.status().splash.fontContrast, 1.3, '下次启动应恢复字体对比度')
  assert.equal(second.api.status().splash.contrast, 1.6, '两项对比度应分别恢复')
  assert.equal(splashCfgOf(dom2).fontContrast, 1.3, '新开屏 iframe 的配置应带恢复后的字体对比度')
})

const welcomeOf = (dom) => dom.document.getElementById('__dshui-welcome')

test('开屏后的 WELCOME BACK 卡片（0.8.0）：播完出现在右上角（下移避开顶部按钮），约 2.4s 自动淡出', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true, statusUser: 'RAD' })
  await flush()
  assert.equal(welcomeOf(dom), null, '开屏还没放完时不该有卡片')
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  dom.advance(SPLASH_FADE_MS_FOR_TEST + 80)
  const card = welcomeOf(dom)
  assert.ok(card, '播完后应显示欢迎卡片')
  assert.match(card.textContent, /WELCOME BACK/)
  assert.match(card.textContent, /RAD/, '卡片应显示宿主给的本机登录名')
  assert.equal(api.status().splash.welcomeShown, true)
  // 自动淡出（2.4s 后开始淡出，再等 400ms 移除）
  dom.advance(2500)
  dom.advance(500)
  assert.equal(welcomeOf(dom), null, '2.4s 后应自动移除')
})

test('开屏/欢迎卡片：右上角下移 64px，避开顶部侧边栏按钮', async () => {
  const dom = buildChatDom()
  const menu = attachWindowsMenu(dom)
  // 模拟 DSH 标题栏实际 52px（Win11 高标题栏/DPI 放大）
  menu.host._rect = { top: 0, left: 0, right: 1200, bottom: 52, width: 1200, height: 52 }
  const { api } = runClient(dom, { splash: true })
  await flush()
  assert.equal(splashCfgOf(dom).titlebar, 52, '应把量到的标题栏高度传给开屏页')
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  dom.advance(SPLASH_FADE_MS_FOR_TEST + 80)
  const card = welcomeOf(dom)
  assert.ok(card, '应有欢迎卡片')
  // 标题栏 52 + 86 = 往上原来的 22 再下移 64px
  assert.match(card.style.cssText, /top:138px/, '卡片应从标题栏+22 的位置再下移 64px')
  assert.match(card.style.cssText, /right:18px/, '卡片仍在右上角')
  assert.doesNotMatch(card.style.cssText, /bottom:96px/, '不应再到底部')
  assert.equal(api.status().titlebarHeight, undefined) // 内部状态不进快照
})
test('开屏重播后：方块光标仍然启用（0.8.26）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true })
  await flush()
  // 桩环境没有 getSelection：先补一个，模拟真实页面里光标可绑定
  dom.window.getSelection = function () {
    return { rangeCount: 0, isCollapsed: true, getRangeAt: function () { return null } }
  }
  // 桩里 document.activeElement 默认未定义；真实页面里总是有值（null 也算已定义）
  dom.document.activeElement = dom.textarea
  api.splash.replay()
  await flush()
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  dom.advance(SPLASH_FADE_MS_FOR_TEST + 120)
  assert.ok(dom.body.classList.contains('__dshui-caret-on'), '重播揭幕后应重新启用方块光标')
})

test('开屏欢迎卡片：?splash=0 / 卸载 都不留卡片', async () => {
  const off = buildChatDom()
  off.window.location.href = 'http://localhost/?splash=0'
  runClient(off)
  await flush()
  off.advance(1000)
  assert.equal(welcomeOf(off), null, '不放开屏时不该出现卡片')

  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true })
  await flush()
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  dom.advance(SPLASH_FADE_MS_FOR_TEST + 80)
  assert.ok(welcomeOf(dom), '先确认卡片出现')
  api.uninstall()
  assert.equal(welcomeOf(dom), null, '卸载必须清掉卡片')
})
test('开屏期间：胶囊与面板整个藏起来，播完恢复（不再盖在开屏画面上）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true })
  await flush()
  assert.ok(splashOf(dom), '开屏应已挂载')
  const pill = pillOf(dom)
  assert.ok(pill, '胶囊应已创建')
  assert.equal(pill.style.getPropertyValue('display'), 'none', '开屏播放中胶囊必须隐藏')
  // 开屏期间点背景：不应触发淡出
  api.setMode('off')
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  dom.advance(SPLASH_FADE_MS_FOR_TEST + 80)
  assert.notEqual(pillOf(dom).style.getPropertyValue('display'), 'none', '播完应恢复显示')
  // 开屏期间用户已切到 off：卸载后不应再长出欢迎卡片。
  assert.equal(api.status().splash.welcomeShown, false)
})

test('点背景淡出后立刻点胶囊：取消淡出并正常打开面板（不卡死、不打架）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(40)
  const layer = layerOf(dom)
  clickOn(dom, dom.panel)
  assert.equal(layer.classList.contains('is-faded'), true, '点背景应开始淡出')
  const pill = pillOf(dom)
  pill._listeners.click[0]({ type: 'click', target: pill, stopPropagation() {} })
  assert.equal(layer.classList.contains('is-faded'), false, '打开面板应取消淡出')
  assert.equal(api.status().override, false)
  assert.ok(dom.document.getElementById('__dshui-switcher'), '面板应打开')
  dom.advance(2500)
  assert.equal(api.status().override, false, '定时器不应把状态再改回去')
})
test('键盘快捷键：Alt+1=关闭 / Alt+2=纹理', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  const press = (key) => {
    const event = {
      type: 'keydown',
      key,
      ctrlKey: true,
      shiftKey: true,
      altKey: true,
      preventDefault() {},
      stopPropagation() {},
    }
    dom.document.dispatchEvent(event)
    return event
  }

  press('2')
  assert.equal(api.status().mode, 'multiply')
  assert.equal(layerOf(dom).getAttribute('data-mode'), 'multiply')
  press('1')
  assert.equal(api.status().mode, 'off')
  assert.ok(layerOf(dom), '淡出期间层应还在')
  assert.equal(api.status().transition.fadingOut, true)
  dom.advance(900)
  assert.equal(layerOf(dom), null)
  assert.equal(api.status().transition.fadingOut, false)
})

test('脚本重复注入：只保留一份样式', async () => {
  const dom = buildChatDom()
  const { context, api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  assert.equal(dom.document.querySelectorAll('#__dshui-style').length, 1)

  new vm.Script(CLIENT_SOURCE, { filename: 'client.js' }).runInContext(context)
  await flush()
  assert.equal(dom.document.querySelectorAll('#__dshui-style').length, 1)
  assert.equal(dom.document.querySelectorAll('#__dshui-layer').length, 1)
})

test('rc.5 适配：完整背景透明规则、保留页头按钮背景、支持 data-message-bubble 与新遮罩', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')

  const css = styleTagOf(dom).textContent
  assert.match(css, /html:has\(body\.__dshui-backdrop\)\{background:var\(--dsw-alias-bg-base/)
  assert.match(css, /\[class\*="mP3x-q_bottomRow"\]/)
  assert.match(css, /\[class\*="olCj9W_detail"\]/)
  assert.match(css, /\[class\*="olCj9W_saveFooter"\]/)
  assert.match(css, /\[class\*="an3WzG_embeddedBody"\]/)
  assert.match(css, /\[class\*="mwbuSa_mask"\]/)
  assert.match(css, /\[class\*="_backdrop_19zw2_"\]/)
  assert.match(css, /:has\(> \[role="dialog"\]\) > \[role="dialog"\]\{z-index:2147483010!important;\}/)
  assert.match(css, /\[data-message-bubble\]\.__dshui-frost-surface/)
  assert.doesNotMatch(css, /V7pFBG_pageBar"\] \*/, '不应用通配符 * 清空页头按钮背景')
  assert.doesNotMatch(css, /V7pFBG_pageHead"\] \*/, '不应用通配符 * 清空页头按钮背景')
  assert.equal(CLIENT_SOURCE.includes('installTheater'), false, '已移除废弃剧场代码')
})

test('0.9.17：设置面板切换长内容页（如内置插件）保留面板类与安全层序；模型二级菜单与输入浮层完整适配', async () => {
  const dom = buildChatDom()

  // 1) 设置面板（模拟 AnXs9G_overlay > AnXs9G_mask + AnXs9G_panel[role=dialog][aria-modal=true]）
  //    即便 innerText > 500 且窄窗（850x800 下 800x750 占 94% 宽），也不应丢 __dshui-frost-panel
  dom.window.innerWidth = 850
  dom.window.innerHeight = 800
  const settingsOverlay = dom.document.createElement('div')
  settingsOverlay.className = 'AnXs9G_overlay'
  const settingsMask = dom.document.createElement('div')
  settingsMask.className = 'AnXs9G_mask'
  const settingsPanel = dom.document.createElement('div')
  settingsPanel.className = 'AnXs9G_panel'
  settingsPanel.setAttribute('role', 'dialog')
  settingsPanel.setAttribute('aria-modal', 'true')
  settingsPanel.setAttribute('data-shortcut-modal', 'settings')
  settingsPanel.innerText = '内置插件 '.repeat(180)
  settingsPanel.offsetHeight = 750
  settingsPanel._rect = { top: 24, left: 25, right: 825, bottom: 774, width: 800, height: 750 }
  settingsOverlay.appendChild(settingsMask)
  settingsOverlay.appendChild(settingsPanel)
  dom.body.appendChild(settingsOverlay)

  // 2) 切换模型二级菜单（pane='model'）：外层 MenuSurface 为 role="group" + data-menu-material，内层滚动列表为 role="menu"
  const modelMenu = dom.document.createElement('div')
  modelMenu.setAttribute('data-menu-material', 'translucent')
  modelMenu.setAttribute('role', 'group')
  modelMenu._rect = { top: 400, left: 480, right: 800, bottom: 720, width: 320, height: 320 }
  const innerModels = dom.document.createElement('div')
  innerModels.setAttribute('role', 'menu')
  innerModels._rect = { top: 440, left: 480, right: 800, bottom: 720, width: 320, height: 280 }
  modelMenu.appendChild(innerModels)
  dom.body.appendChild(modelMenu)

  // 3) 输入框上方 `/` / `@` 浮层（在 data-composer-card 的 data-composer-overlay 内部）
  const overlayAnchor = dom.document.createElement('div')
  overlayAnchor.setAttribute('data-composer-overlay', '')
  const cmdMenu = dom.document.createElement('div')
  cmdMenu.setAttribute('data-menu-material', 'translucent')
  cmdMenu.setAttribute('data-trigger-menu', '')
  cmdMenu._rect = { top: 260, left: 100, right: 700, bottom: 580, width: 600, height: 320 }
  overlayAnchor.appendChild(cmdMenu)
  dom.composerWrap.appendChild(overlayAnchor)

  // 4) 插件源选择 & 定时任务提醒浮层
  const registry = dom.document.createElement('fieldset')
  registry.setAttribute('data-install-registry', '')
  registry._rect = { top: 180, left: 200, right: 560, bottom: 420, width: 360, height: 240 }
  dom.body.appendChild(registry)
  const scheduleMenu = dom.document.createElement('ul')
  scheduleMenu.className = 'Luqt-a_menu'
  scheduleMenu._rect = { top: 100, left: 120, right: 440, bottom: 360, width: 320, height: 260 }
  dom.body.appendChild(scheduleMenu)

  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')

  assert.ok(settingsPanel.classList.contains('__dshui-frost-panel'), '设置面板切到内置插件长页也不得丢失 __dshui-frost-panel')
  assert.ok(modelMenu.classList.contains('__dshui-frost-panel'), '模型切换二级菜单（role=group + data-menu-material）应适配毛玻璃')
  assert.equal(innerModels.classList.contains('__dshui-frost-panel'), false, '模型二级菜单内层滚动 role=menu 不得重复叠两层毛玻璃')
  assert.ok(cmdMenu.classList.contains('__dshui-frost-panel'), '输入卡上方 `/` / `@` 浮层虽以输入卡为 DOM 祖先，也应适配面板毛玻璃')
  assert.ok(registry.classList.contains('__dshui-frost-panel'), '插件安装源弹层应适配毛玻璃')
  assert.ok(scheduleMenu.classList.contains('__dshui-frost-panel'), '定时任务提醒列表应适配毛玻璃')

  const css = styleTagOf(dom).textContent
  assert.match(css, /> \[class\*="_mask"\]:after\{background:transparent!important;z-index:0!important;\}/)
  assert.match(css, /\.__dshui-frost-panel > \[class\*="_material_"\]\{background:transparent!important;backdrop-filter:none!important;/)
  assert.match(css, /\[data-submenu-layout\]\.__dshui-frost-panel,body\.__dshui-frost \[class\*="_submenu_"\]\.__dshui-frost-panel\{z-index:2147483011!important;\}/)
  assert.match(css, /\[data-composer-card\]:has\(\[data-composer-overlay\] \[data-menu-material\]\)\{backdrop-filter:none!important;/)
  assert.match(css, /\[role="tooltip"\]\[data-portal\],body\.__dshui-frost \[class\*="_toast_"\]\{z-index:2147483020!important;\}/)
  assert.match(css, /body\[data-ds-dark-theme\]\.__dshui-frost \.__dshui-frost-panel\{/)
  assert.match(css, /body\[data-ds-dark-theme\]\.__dshui-frost \[data-code-wrap\]\.__dshui-frost-chat/)
})

test('0.9.17：深浅色切换时先清理毛玻璃类再重采代码块/气泡颜色，避免残留浅灰底色', async () => {
  const dom = buildChatDom()
  const code = dom.document.createElement('div')
  code.setAttribute('data-code-wrap', '')
  code._rect = { top: 200, left: 450, right: 1100, bottom: 380, width: 650, height: 180 }
  dom.setComputedStyle(code, { backgroundColor: 'rgb(245, 246, 248)', overflow: 'hidden' })
  dom.document.querySelector('[data-conversation-scroll]').appendChild(code)

  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  assert.equal(code.style.getPropertyValue('--dsniang-chat-color'), 'rgb(245,246,248)')

  // 切到深色主题后：先剥类再采样，应重新采样为深色底色而非保留旧浅色或 #f0f0f0
  dom.body.setAttribute('data-ds-dark-theme', '')
  dom.setComputedStyle(code, { backgroundColor: 'rgb(30, 32, 38)', overflow: 'hidden' })
  dom.flushMutations()
  dom.advance(120)
  assert.equal(code.style.getPropertyValue('--dsniang-chat-color'), 'rgb(30,32,38)')
})

test('防闪与卸载清理：变更风暴期间仍运行即时链抢修，且记录 __DSHUI_FLICKER__；完全卸载清干净', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')

  // 触发超过 MUTATION_STORM_RATE(25) 的 DOM 变更批次，进入风暴模式
  for (let i = 0; i < 28; i++) {
    const tmp = dom.document.createElement('span')
    dom.panel.appendChild(tmp)
    dom.flushMutations()
  }
  assert.equal(api.status().perf.storm, true, '应进入变更风暴模式')

  // 风暴期间换掉消息滚动容器（模拟切路由/切会话），推进 40ms 超过 32ms 风暴节流
  dom.advance(40)
  const oldScroller = dom.document.querySelector('[data-conversation-scroll]')
  const newScroller = dom.document.createElement('div')
  newScroller.setAttribute('data-conversation-scroll', '')
  newScroller._rect = { top: 0, left: 400, right: 1600, bottom: 780, width: 1200, height: 780 }
  dom.setComputedStyle(newScroller, { backgroundColor: 'rgba(0, 0, 0, 0)', overflowY: 'auto' })
  const seat = dom.document.createElement('div')
  seat.className = 'an3WzG_composerSeat'
  dom.setComputedStyle(seat, { backgroundColor: 'rgb(255, 255, 255)' })
  newScroller.appendChild(seat)
  seat.appendChild(dom.composerWrap)
  oldScroller.parentNode.replaceChild(newScroller, oldScroller)
  dom.flushMutations()

  const flicker = dom.window.__DSHUI_FLICKER__
  assert.ok(flicker, '应暴露 __DSHUI_FLICKER__ 计数探针')
  assert.ok(flicker.chainChanges >= 1, '风暴中切链仍应即时触发抢修')
  assert.ok(flicker.instantRepairs >= 1, '应记录即时抢修次数')
  assert.equal(seat.style.getPropertyValue('background-color'), 'transparent', '风暴中切会话后新座位应立即清成透明')

  api.uninstall()
  assert.equal(dom.window.__DSHUI_FLICKER__, undefined, '完全卸载应清理 __DSHUI_FLICKER__')
  assert.equal(styleTagOf(dom), null)
  assert.equal(layerOf(dom), null)
})

test('1.0.3：实机参数默认值、可反向关掉与按钮悬停深浅统一', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  const st = api.status()
  assert.equal(st.version, '1.2.3-rc.1')
  assert.equal(st.modeGroup, 'static')
  assert.equal(st.mode, 'backdrop')
  assert.equal(st.opacity, 1)
  assert.equal(st.scrim, 0.6)
  assert.equal(dom.body.style.getPropertyValue('--dshui-caret-blur'), '4px')
  assert.equal(st.motion.enabled, true)
  assert.equal(st.frost.blur, 4)
  assert.equal(st.frost.alpha, 0.4)
  assert.equal(st.frost.panelAlphaTop, 0.5)
  assert.equal(st.frost.panelAlphaBottom, 0.83)
  assert.equal(st.frost.bubbleTransparency, 65)
  assert.equal(st.frost.bubbleBlur, 12)
  assert.equal(st.frost.bubbleColor, '#4d8efe')
  assert.equal(st.frost.dshBlur, 15)

  const css = styleTagOf(dom).textContent
  assert.ok(css.includes('--dsw-alias-interactive-bg-hover-solid:rgba(38,49,72,.08)'), '浅色实心悬停应统一为半透墨灰')
  assert.ok(css.includes('--dsw-alias-button-floating-hover:rgba(38,49,72,.08)'), '浮动按钮悬停应统一')
  assert.ok(css.includes('--dsw-alias-fill-l1:rgba(38,49,72,.08)'), '任务按钮 fill-l1 应统一兜底')
  assert.ok(css.includes('body[data-ds-dark-theme].__dshui-backdrop'), '深色主题悬停规则应独立兜底')
  assert.ok(css.includes('#__dshui-switcher button:not(:disabled):not([data-dshui-active="1"]):hover'), '控制面板未激活按钮应有统一悬停色')
  assert.ok(css.includes('#__dshui-pill:hover'), '左上角胶囊应有悬停深浅变化')

  const box = api.switcher()
  const activeModeBtn = box.querySelector('[data-mode-button="backdrop"]')
  assert.equal(activeModeBtn.getAttribute('data-dshui-active'), '1', '激活按钮应标记 data-dshui-active')

  // 验证 "原本默认关/空" 的字段在持久化为 false/0/'' 后重启不会被新默认值吞掉
  const persisted = buildChatDom()
  persisted.window.localStorage.setItem('__dshui.mode', 'backdrop')
  persisted.window.localStorage.setItem('__dshui.scrim', '0')
  persisted.window.localStorage.setItem('__dshui.motion.v1', JSON.stringify({ enabled: false }))
  persisted.window.localStorage.setItem('__dshui.frost.v3', JSON.stringify({ bubbleColor: '' }))
  const re = runClient(persisted)
  await flush()
  assert.equal(re.api.status().scrim, 0, '显式存 0 的薄纱不应回退 0.08')
  assert.equal(re.api.status().motion.enabled, false, '显式存 false 的动效不应被默认 true 盖回')
  assert.equal(re.api.status().frost.bubbleColor, '', '显式存 原色 "" 的气泡颜色不应被默认色盖回')
})

test('1.0.0-preview：ImageLightbox 图片预览弹层不被 mask 反盖，原图保持全彩/高清', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900)

  const css = styleTagOf(dom).textContent
  // _mask_19zw2_ 不得再被 PANEL_MASK_SELECTOR 抬到 2147483005（否则会压在 img 上使图片发灰变浅）
  assert.equal(
    /\[class\*="_mask_19zw2_"\][^{]*\{[^}]*2147483005/.test(css),
    false,
    '_mask_19zw2_ 不得再被抬到 whaleMask 2147483005',
  )
  assert.match(
    css,
    /\[class\*="_backdrop_19zw2_"\]\[role="dialog"\][^{]*\{z-index:2147483010!important;background:transparent!important;/,
    'ImageLightbox 整层应抬到纹理壁纸之上且不加白层底色',
  )
  assert.match(css, /\[class\*="_mask_"\]:has\(~ img\)\{z-index:0!important;\}/, '遮罩必须在预览图下面')
  assert.match(css, /\[class\*="_image_19zw2_"\][^{]*\{position:relative!important;z-index:1!important;opacity:1!important;filter:none!important;\}/, '预览图必须在遮罩之上且不受滤镜/透明度衰减')

  // 即使挂上真实 ImageLightbox DOM，也不能给 _backdrop_19zw2_2 / img / mask 打上毛玻璃白层类
  const lightbox = dom.document.createElement('div')
  lightbox.className = '_backdrop_19zw2_2'
  lightbox._rect = { top: 0, left: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }
  lightbox.setAttribute('role', 'dialog')
  lightbox.setAttribute('aria-modal', 'true')
  const stage = dom.document.createElement('div')
  stage.className = '_stage_19zw2_9'
  const mask = dom.document.createElement('div')
  mask.className = '_mask_19zw2_19'
  const img = dom.document.createElement('img')
  img.className = '_image_19zw2_26'
  stage.appendChild(mask)
  stage.appendChild(img)
  lightbox.appendChild(stage)
  dom.body.appendChild(lightbox)
  dom.flushMutations()

  assert.equal(lightbox.classList.contains('__dshui-frost-panel'), false, '全屏灯箱不应挂面板毛玻璃类')
  assert.equal(mask.classList.contains('__dshui-frost-panel'), false)
  assert.equal(img.classList.contains('__dshui-frost-surface'), false)
})

test('1.0.0-preview：纹理模式切图不被体检误修打断、快速连切与分辨率按钮高亮同步', async () => {
  const images = [
    { name: 'deepseek 4k.png', label: 'deepseek', bytes: 11 },
    { name: 'deepseek 黑白无水面.png', label: 'deepseek 黑白无水面', bytes: 22 },
  ]
  const dom = buildChatDom()
  const { api } = runClient(dom, { statusImages: images })
  await flush()
  api.setMode('multiply')
  dom.advance(900)

  // 1) 在纹理模式下点击切换图片，并在淡出尾部（layer1 opacity < 0.02）触发 DOM 变更体检
  const box = api.switcher()
  const btns = box.querySelectorAll('[data-image-button]')
  btns[1]._listeners.click[0]({ type: 'click', target: btns[1], stopPropagation() {} })
  await flush()

  // 推进 380ms：layer1 已淡到接近 0（< 0.02），layer2 正在淡入
  dom.advance(380)
  const midL1 = layerOf(dom)
  const midL2 = dom.document.getElementById('__dshui-layer2')
  assert.ok(midL1 && midL2, '交叉淡化期间双层应在场')
  // 模拟页面 DOM 变化触发 repairPass / wallpaper 体检：绝不能把正在淡出的 layer1 误判 transparent 拉回 0.49
  const extraNode = dom.document.createElement('div')
  dom.body.appendChild(extraNode)
  dom.flushMutations()
  dom.advance(260)

  assert.equal(dom.document.getElementById('__dshui-layer2'), null, '淡化收尾应正常完成并摘掉 layer2')
  assert.equal(layerOf(dom), midL2, '新图层应成功扶正为主层（不能被体检打断回退到旧图）')
  assert.match(String(layerOf(dom).style.getPropertyValue('background-image')), /%E9%BB%91%E7%99%BD/, '主层图必须是切换后的黑白图')
  assert.equal(api.status().wallpaper.repairs, 0, '正常淡化期间不得误报 transparent 自愈')

  // 2) 点击空白淡出 2 秒预览期间触发 DOM 变更，同样不得误报自愈打断预览
  clickOn(dom, dom.panel)
  dom.advance(50)
  const extraNode2 = dom.document.createElement('div')
  dom.body.appendChild(extraNode2)
  dom.flushMutations()
  dom.advance(300)
  assert.equal(layerOf(dom).classList.contains('is-faded'), true, '2秒预览期不得被体检强行打断')
  assert.equal(api.status().wallpaper.repairs, 0)
  dom.advance(2000)

  // 3) 分辨率下拉框与「自动选择」按钮高亮联动
  const resSelect = dom.document.querySelector('[data-wallpaper-res]')
  const resAuto = dom.document.querySelector('[data-wallpaper-res-auto]')
  assert.equal(resAuto.getAttribute('data-dshui-active'), '1', '默认自动选择处于高亮')
  resSelect.value = '4k'
  resSelect._listeners.change[0]({ type: 'change', target: resSelect, stopPropagation() {} })
  await flush()
  assert.equal(resAuto.getAttribute('data-dshui-active'), null, '切到 4k 后自动选择应取消高亮')
  resAuto._listeners.click[0]({ type: 'click', target: resAuto, stopPropagation() {} })
  await flush()
  assert.equal(resAuto.getAttribute('data-dshui-active'), '1', '点回自动选择后按钮高亮应立即同步')
})

test('1.0.0-preview：从关闭切回静态模式后方块光标与思维链监听必须自动恢复', async () => {
  const dom = buildChatDom()
  dom.textarea.setAttribute('data-composer-input', 'true')
  dom.textarea.closest = (sel) => (sel === '[data-composer-input]' ? dom.textarea : null)
  dom.textarea.contains = (n) => n === dom.textarea
  dom.window.getSelection = function () {
    return {
      rangeCount: 1,
      isCollapsed: true,
      getRangeAt: function () {
        return {
          startContainer: dom.textarea,
          getBoundingClientRect: function () { return { left: 24, top: 48, width: 0, height: 18 } },
        }
      },
    }
  }
  dom.document.activeElement = dom.textarea
  const { api } = runClient(dom, { mode: 'multiply' })
  await flush()
  dom.advance(50)
  await flush()

  assert.equal(dom.body.classList.contains('__dshui-caret-on'), true, '初始应启用方块光标')
  assert.equal(dom.body.style.getPropertyValue('--dshui-caret-blur'), '4px')
  assert.ok(dom.document.getElementById('__dshui-caret') !== null, '初始应创建 #__dshui-caret')

  // 切换到关闭并走完卸载淡出：unbindCaretOverlay + stopAiThinkingWatch 会被执行
  api.setMode('off')
  dom.advance(900)
  await flush()
  assert.equal(dom.body.classList.contains('__dshui-caret-on'), false, '关闭后应卸载方块光标')
  assert.equal(dom.document.getElementById('__dshui-caret'), null)

  // 从关闭重新切回静态模式：方块光标与光标模糊、思维链监听必须全部恢复，绝不退回细线
  api.setMode('multiply')
  dom.advance(50)
  await flush()
  assert.equal(dom.body.classList.contains('__dshui-caret-on'), true, '从关闭切回静态必须重绑方块光标')
  assert.equal(dom.body.style.getPropertyValue('--dshui-caret-blur'), '4px', '重绑后应恢复 --dshui-caret-blur')
  const caret = dom.document.getElementById('__dshui-caret')
  assert.ok(caret !== null, '应重新创建 #__dshui-caret')
  assert.equal(caret.style.display, 'block', '聚焦输入框时方块光标必须立刻显示')
})

test('1.2.1 回归：Settings 叠层显式规则同时覆盖旧/新哈希，并在纹理模式无毛玻璃时抬层', async () => {
  const dom = buildChatDom()
  runClient(dom)
  await flush()
  const css = styleTagOf(dom).textContent
  for (const hash of ['AnXs9G', 'VOzbGW']) {
    assert.ok(
      css.includes(`body.__dshui-frost .${hash}_overlay{z-index:2147483005!important;`),
      `${hash}_overlay 必须显式抬到毛玻璃遮罩层`,
    )
    assert.ok(
      css.includes(`body.__dshui-frost .${hash}_overlay > .${hash}_mask{background:transparent!important;z-index:0!important;}`),
      `${hash}_mask 必须透明置底，不能盖住 panel`,
    )
    assert.ok(
      css.includes(`body.__dshui-frost .${hash}_overlay > .${hash}_panel{z-index:1!important;isolation:isolate;}`),
      `${hash}_panel 必须固定在 overlay 内的 z-index:1`,
    )
    assert.ok(
      css.includes(`body.__dshui-texture .${hash}_overlay{z-index:2147483005!important;}`),
      `关闭毛玻璃的纹理模式下 ${hash}_overlay 仍须抬到 multiply 壁纸之上`,
    )
    assert.ok(
      css.includes(`body.__dshui-texture .${hash}_overlay > .${hash}_panel{z-index:2147483010!important;}`),
      `关闭毛玻璃的纹理模式下 ${hash}_panel 仍须保持在遮罩之上`,
    )
    assert.ok(
      css.includes(`body.__dshui-texture .${hash}_overlay > .${hash}_mask{background:transparent!important;z-index:0!important;}`),
      `关闭毛玻璃的纹理模式下 ${hash}_mask 仍须透明置底`,
    )
  }
})

test('1.2.1 回归：从关闭切回静态后，思维链观察器与 viewport 监听必须恢复', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { mode: 'multiply' })
  await flush()
  // 启动 2 秒后 aiReplayArmed 才打开，之后新增的思维链行才会播入场动画。
  dom.advance(2100)
  await flush()
  const resizeCount = (list) => ((dom.window._listeners && dom.window._listeners[list]) || []).length
  const resizeBefore = resizeCount('resize')
  assert.ok(resizeBefore >= 1, '启用时 viewport 必须注册 resize 监听')

  api.setMode('off')
  dom.advance(900)
  await flush()
  assert.ok(resizeCount('resize') < resizeBefore, '关闭后 viewport resize 监听必须解绑')

  // 假 DOM 的选择器桩只识别复合选择器里的首个属性；同时带两个属性让桩能把行当成
  // AI_STEP_SELECTORS 的命中项。真实浏览器里这两个属性通常由外层容器与行分别承担。
  const makeRow = (text) => {
    const row = dom.document.createElement('div')
    row.setAttribute('data-step-process', '')
    row.setAttribute('data-variant', 'think')
    row.textContent = text
    return row
  }

  // 在关闭期间挂载的历史思维链行：重新启用时只能登记，不能补播动画。
  const historyRow = makeRow('关闭期间已有的历史思维链')
  const historyWrap = dom.document.createElement('div')
  historyWrap.appendChild(historyRow)
  dom.body.appendChild(historyWrap)
  dom.flushMutations()
  assert.equal(historyRow.classList.contains('__dshui-ai-fresh'), false, '关闭期间不得播放入场动画')

  api.setMode('multiply')
  await flush()
  assert.ok(resizeCount('resize') >= 1, '重新启用后必须重新注册 resize 监听')
  assert.equal(historyRow.classList.contains('__dshui-ai-fresh'), false, '重新启用时已有历史行不得补播')

  const liveRow = makeRow('重新启用后新出现的思维链行')
  const liveWrap = dom.document.createElement('div')
  liveWrap.appendChild(liveRow)
  dom.body.appendChild(liveWrap)
  dom.flushMutations()
  dom.advance(20)
  await flush()
  assert.equal(liveRow.classList.contains('__dshui-ai-fresh'), true, '重新启用后新增思维链行必须恢复入场动画')
})

test('1.0.0-preview：控制面板分区与毛玻璃视效同步（胶囊与面板）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { mode: 'backdrop' })
  await flush()

  const css = styleTagOf(dom).textContent
  assert.ok(css.includes('body.__dshui-frost #__dshui-switcher{'), '静态样式表应含控制面板毛玻璃规则')
  assert.ok(css.includes('body[data-ds-dark-theme].__dshui-frost #__dshui-switcher{'), '深色下应保留控制面板磨砂规则')
  assert.ok(css.includes('#__dshui-switcher .__dshui-section{'), '应定义分区卡片样式')

  const pill = pillOf(dom)
  assert.ok(String(pill.style.getPropertyValue('backdrop-filter')).includes('blur(12px)'), '开启毛玻璃时胶囊应带 backdrop-filter')

  const box = api.switcher()
  assert.ok(box, '面板应正常打开')
  assert.ok(box.querySelector('[data-section="mode"]'), '应有「模式与壁纸」分区')
  assert.ok(box.querySelector('[data-section="system"]'), '应有「开屏与系统」分区')
  assert.ok(box.querySelector('[data-section="frost"]'), '应有「毛玻璃与对话视效」分区')
  assert.ok(String(box.style.getPropertyValue('backdrop-filter')).includes('blur(15px)'), '面板自身应应用 DSH 面板模糊')

  const frostToggle = box.querySelector('[data-frost-toggle]')
  frostToggle._listeners.click[0]({ type: 'click', target: frostToggle, stopPropagation() {} })
  const updated = dom.document.getElementById('__dshui-switcher')
  assert.equal(updated.style.getPropertyValue('backdrop-filter'), 'none', '关闭毛玻璃后面板模糊应随之关闭')
  assert.equal(pill.style.getPropertyValue('backdrop-filter'), 'none', '关闭毛玻璃后胶囊模糊也应关闭')
})

test('1.0.0-preview：输入框占位提示文案改写与关闭模式还原', async () => {
  const dom = buildChatDom()
  const hostBox = dom.textarea.parentNode || dom.body
  const ph = dom.document.createElement('div')
  ph.setAttribute('data-composer-placeholder', 'true')
  ph.textContent = '发消息或创建任务, / 调用指令, @ 文件或对话'
  hostBox.appendChild(ph)

  const planPh = dom.document.createElement('div')
  planPh.setAttribute('data-composer-placeholder', 'true')
  planPh.textContent = '描述你的任务以生成计划'
  hostBox.appendChild(planPh)

  dom.textarea.setAttribute('data-composer-input', 'true')
  dom.textarea.setAttribute('data-placeholder', '描述你想要构建的内容, / 调用指令, @ 文件或对话')

  const { api } = runClient(dom, { mode: 'backdrop' })
  await flush()

  const targetText = '对话或创建任务 \\\\ “/” 调用指令，“@” 引用文件或会话 \\\\ 单击“Enter”发送，双击“Esc”终止'
  assert.equal(ph.textContent, targetText, '默认输入占位提示应被替换为新提示文案')
  assert.equal(dom.textarea.getAttribute('data-placeholder'), targetText, 'data-placeholder 属性也应同步替换')
  assert.equal(planPh.textContent, '描述你的任务以生成计划', 'plan/goal 等特殊上下文占位不得被误改')

  // 动态重新挂载时（如清空输入后重新渲染 placeholder）也能立即同步
  const ph2 = dom.document.createElement('div')
  ph2.setAttribute('data-composer-placeholder', 'true')
  ph2.textContent = '发消息或创建任务, / 调用指令, @ 文件或对话'
  hostBox.appendChild(ph2)
  dom.flushMutations()
  assert.equal(ph2.textContent, targetText, 'DOM 变更后新增占位节点应立即更新')

  // 关闭模式卸载：还原原始提示文案
  api.setMode('off')
  dom.advance(900)
  await flush()
  assert.equal(ph.textContent, '发消息或创建任务, / 调用指令, @ 文件或对话', '关闭插件后应还原原始占位文案')
  assert.equal(dom.textarea.getAttribute('data-placeholder'), '描述你想要构建的内容, / 调用指令, @ 文件或对话')
})

test('1.0.0-preview：对话宽度记忆支持 >920px 宽屏、列宽变化重算且拖拽时不抢写', async () => {
  const dom = buildChatDom()
  const root = dom.document.createElement('div')
  root.className = 'an3WzG_root'
  const convBody = dom.document.createElement('div')
  convBody.className = 'an3WzG_body'
  convBody.offsetWidth = 1800
  root.appendChild(convBody)
  dom.panel.appendChild(root)

  // 用户在宽屏下保存了 1240px 对话宽度：绝不能被删档或强压到 920px
  dom.window.localStorage.setItem('dsh.conversation.contentWidth', '1240')
  runClient(dom, { mode: 'backdrop' })
  await flush()

  assert.equal(dom.window.localStorage.getItem('dsh.conversation.contentWidth'), '1240', '>920px 存档不得被清除')
  assert.equal(convBody.style.getPropertyValue('--dsh-chat-user-width'), '1240px', '宽屏应按完整记忆宽度直接写到 .an3WzG_body（0.3.0 inherits:false）')
  assert.equal(root.style.getPropertyValue('--dsh-chat-user-width'), '', '父层 .an3WzG_root 不应持有 --dsh-chat-user-width')

  const fireResize = () => {
    for (const fn of (dom.window._listeners.resize || []).slice()) fn({ type: 'resize' })
  }

  // 分屏/打开右侧待办面板导致列宽缩窄 → 暂时钳制，但不覆盖 localStorage
  convBody.offsetWidth = 760
  fireResize()
  dom.advance(400)
  assert.equal(convBody.style.getPropertyValue('--dsh-chat-user-width'), '640px', '窄列按 rc.5 公式钳到 640px 下限')
  assert.equal(dom.window.localStorage.getItem('dsh.conversation.contentWidth'), '1240', '窄列期间不得改写用户记忆档')

  // 关闭右侧面板恢复宽列 → 必须能自动弹回完整 1240px（不能被 widthHydrated 卡死在 728px）
  convBody.offsetWidth = 1800
  fireResize()
  dom.advance(400)
  assert.equal(convBody.style.getPropertyValue('--dsh-chat-user-width'), '1240px', '恢复宽列后应自动弹回 1240px')

  // 用户正在拖拽宽手柄期间，resize/mutation 不得把宽度抢写回旧档
  const handle = dom.document.createElement('div')
  handle.setAttribute('data-width-handle', 'right')
  handle.setAttribute('data-dragging', 'true')
  convBody.appendChild(handle)
  convBody.style.setProperty('--dsh-chat-user-width', '1380px')
  fireResize()
  dom.advance(400)
  assert.equal(convBody.style.getPropertyValue('--dsh-chat-user-width'), '1380px', '拖拽手柄期间不得抢写宽度变量')
})

test('1.0.0-preview：长会话 lowMemory、>200 张与滚动/变更风暴后，视口内代码块/文件卡片仍保留毛玻璃', async () => {
  const dom = buildChatDom()
  dom.window.innerHeight = 900

  // 1) 造 210 个超出视口的旧代码块（超过 200 上限）+ 310 个离屏气泡触发 lowMemory
  for (let i = 0; i < 210; i++) {
    const oldCode = dom.document.createElement('div')
    oldCode.setAttribute('data-code-wrap', '')
    oldCode._rect = { top: -4000 + i * 10, left: 300, right: 1100, bottom: -3992 + i * 10, width: 800, height: 8 }
    dom.transcript.appendChild(oldCode)
  }
  for (let b = 0; b < 310; b++) {
    const oldBubble = dom.document.createElement('div')
    oldBubble.setAttribute('data-message-bubble', '')
    oldBubble._rect = { top: -2000 - b * 10, left: 600, right: 1100, bottom: -1992 - b * 10, width: 500, height: 8 }
    dom.transcript.appendChild(oldBubble)
  }

  // 2) 底部当前视口内的代码块与文件卡片
  const visibleCode = dom.document.createElement('div')
  visibleCode.setAttribute('data-code-wrap', '')
  visibleCode._rect = { top: 200, left: 300, right: 1100, bottom: 420, width: 800, height: 220 }
  dom.transcript.appendChild(visibleCode)
  dom.setComputedStyle(visibleCode, { backgroundColor: 'rgb(248, 249, 250)', position: 'static' })

  const visibleFile = dom.document.createElement('div')
  visibleFile.setAttribute('data-presented-file', '')
  visibleFile._rect = { top: 460, left: 300, right: 700, bottom: 520, width: 400, height: 60 }
  dom.transcript.appendChild(visibleFile)
  dom.setComputedStyle(visibleFile, { backgroundColor: 'rgb(244, 245, 247)', position: 'static' })

  dom.window.localStorage.setItem('__dshui.mode', 'backdrop')
  const { api } = runClient(dom)
  await flush()
  dom.advance(900)

  assert.equal(dom.body.classList.contains('__dshui-lowmem'), true, '超过 300 条气泡应进入 lowMemory')
  assert.ok(visibleCode.classList.contains('__dshui-frost-chat'), 'lowMemory + >200 卡片时，视口内代码块仍须贴毛玻璃')
  assert.ok(visibleFile.classList.contains('__dshui-frost-chat'), 'lowMemory + >200 卡片时，视口内文件卡片仍须贴毛玻璃')

  // 样式表包含浅色主题 [data-presented-file] 的 deliverable-fill 兜底
  const css = styleTagOf(dom).textContent
  assert.match(
    css,
    /body\.__dshui-frost \[data-presented-file\]\.__dshui-frost-chat\{background-color:color-mix\(in srgb,var\(--dsniang-chat-color,var\(--deliverable-fill,var\(--dsw-alias-bg-layer-2,#f5f6f8\)\)\)/,
  )

  // 3) 滚动把离屏旧代码块拉进视口 → 滚动恢复应在 lowMemory 下立刻给它补贴毛玻璃
  const scrolledInCode = dom.document.createElement('div')
  scrolledInCode.setAttribute('data-code-wrap', '')
  scrolledInCode._rect = { top: -500, left: 300, right: 1100, bottom: -300, width: 800, height: 200 }
  dom.transcript.appendChild(scrolledInCode)
  dom.setComputedStyle(scrolledInCode, { backgroundColor: 'rgb(248, 249, 250)', position: 'static' })
  dom.flushMutations()
  assert.equal(scrolledInCode.classList.contains('__dshui-frost-chat'), false, '离屏卡片在 lowMemory 下不应无谓贴标')

  scrolledInCode._rect = { top: 120, left: 300, right: 1100, bottom: 320, width: 800, height: 200 }
  for (const fn of (dom.document._listeners.scroll || []).slice()) fn({ type: 'scroll' })
  dom.advance(120)
  assert.ok(scrolledInCode.classList.contains('__dshui-frost-chat'), '滚动进入视口后应在 lowMemory 下立即补齐毛玻璃')

  // 4) 验证退出 lowMemory 后变更风暴平息兜底补修
  assert.equal(api.status().frost.enabled, true)
})

test('1.0.0-preview：发送键 hover 样式不得误匹配「待发送附件」轨道或「插话发送」输入框（防整行蓝条）', async () => {
  const dom = buildChatDom()
  runClient(dom)
  await flush()

  const css = styleTagOf(dom).textContent
  assert.equal(
    css.includes('[aria-label*="发送"]'),
    false,
    '禁止再使用宽泛的 [aria-label*="发送"]（会误中待发送附件轨道与插话发送输入框导致整行变蓝）',
  )
  assert.ok(
    css.includes('[data-composer-card] button[class*="_primary"]:hover:not(:disabled)'),
    '发送按钮本身仍应精确按 button 兜底',
  )
})

test('1.0.0-preview：回答问题气泡（QuestionReplyBubble）外层 bubbleWidth 不得被贴毛玻璃变方', async () => {
  const dom = buildChatDom()
  dom.window.innerHeight = 900

  // 模拟 DSH 问询回答结构：data-chat-flow-kind="user" > .BfLV8a_row > .BfLV8a_bubbleWidth > ._bubble_1sgyj_1.BfLV8a_bubble
  const flowItem = dom.document.createElement('div')
  flowItem.setAttribute('data-chat-flow-kind', 'user')
  const row = dom.document.createElement('div')
  row.className = 'BfLV8a_row'
  row.setAttribute('data-question-reply', 'call-1')
  const widthWrap = dom.document.createElement('div')
  widthWrap.className = 'BfLV8a_bubbleWidth'
  widthWrap._rect = { top: 260, left: 600, right: 1180, bottom: 400, width: 580, height: 140 }
  const innerBubble = dom.document.createElement('div')
  innerBubble.className = '_bubble_1sgyj_1 BfLV8a_bubble'
  innerBubble._rect = { top: 260, left: 600, right: 1180, bottom: 400, width: 580, height: 140 }
  dom.setComputedStyle(widthWrap, { backgroundColor: 'rgba(0, 0, 0, 0)', position: 'static' })
  dom.setComputedStyle(innerBubble, { backgroundColor: 'rgb(238, 244, 255)', position: 'static' })
  widthWrap.appendChild(innerBubble)
  row.appendChild(widthWrap)
  flowItem.appendChild(row)
  dom.transcript.appendChild(flowItem)

  dom.window.localStorage.setItem('__dshui.mode', 'backdrop')
  runClient(dom)
  await flush()
  dom.advance(900)

  // 滚动恢复（包含 elementsFromPoint 命中外层角落 + semantic querySelector 兜底）都不得给 BfLV8a_bubbleWidth 贴标
  innerBubble.classList.remove('__dshui-frost-surface')
  widthWrap.classList.remove('__dshui-frost-surface')
  const origFromPoint = dom.document.elementsFromPoint
  dom.document.elementsFromPoint = () => [widthWrap]
  try {
    for (const fn of (dom.document._listeners.scroll || []).slice()) fn({ type: 'scroll' })
    dom.advance(120)
  } finally {
    dom.document.elementsFromPoint = origFromPoint
  }

  assert.equal(
    widthWrap.classList.contains('__dshui-frost-surface'),
    false,
    '外层方形定宽容器 .BfLV8a_bubbleWidth 绝不能被贴 __dshui-frost-surface（否则气泡四周出现白方角）',
  )
  assert.ok(
    innerBubble.classList.contains('__dshui-frost-surface'),
    '真正带圆角的内层 .BfLV8a_bubble 必须保持毛玻璃',
  )
})

test('1.0.0 (0.3.0-rc.2)：嵌套 placeholder slot 子节点不得被 textContent 覆写销毁，且新构建类名与页面全量适配', async () => {
  const dom = buildChatDom()
  const hostBox = dom.textarea.parentNode || dom.body

  // 1) 模拟 DSH 0.3.0-rc.2 DraftEditor 结构：<div data-composer-placeholder><span data-slot="conversation.input.placeholder">TEXT</span></div>
  const ph = dom.document.createElement('div')
  ph.setAttribute('data-composer-placeholder', 'true')
  const slotSpan = dom.document.createElement('span')
  slotSpan.setAttribute('data-slot', 'conversation.input.placeholder')
  const textNode = {
    nodeType: 3,
    nodeValue: '发消息或创建任务, / 调用指令, @ 文件或对话',
    isConnected: true,
    childNodes: [],
    _markConnected(flag) { this.isConnected = !!flag },
    get textContent() { return this.nodeValue },
    set textContent(v) { this.nodeValue = String(v) },
  }
  slotSpan.childNodes.push(textNode)
  ph.appendChild(slotSpan)
  hostBox.appendChild(ph)

  const { api } = runClient(dom, { mode: 'backdrop' })
  await flush()

  const targetText = '对话或创建任务 \\\\ “/” 调用指令，“@” 引用文件或会话 \\\\ 单击“Enter”发送，双击“Esc”终止'
  assert.equal(ph.childNodes[0], slotSpan, 'React slot <span> 子节点必须保持挂载在 placeholder 容器内，绝不能被 .textContent= 销毁')
  assert.equal(slotSpan.childNodes[0], textNode, '原始 TextNode 引用必须保持不变（否则 unmount 时 removeChild 抛 NotFoundError）')
  assert.equal(textNode.nodeValue, targetText, '叶子文本节点内容应被更新为提示文案')

  // 2) 检查 0.3.0-rc.2 新选择器与 CSS 变量适配
  const css = styleTagOf(dom).textContent
  assert.match(css, /Zz70EW_backdrop/)
  assert.match(css, /Zz70EW_mask/)
  assert.match(css, /Zz70EW_image/)
  assert.match(css, /Zz70EW_close/)
  assert.match(css, /_4xPJAW|_material"\]/)
  assert.match(css, /i9XceG_submenu/)
  assert.match(css, /IeL-4W_toast/)
  assert.match(css, /button\[class\*="_iconButton"\]/)
  assert.match(css, /_acXkG_page/)
  assert.match(css, /eciBTa_root/)
  assert.match(css, /O9N_wq_root/)
  assert.match(css, /-PnIza_page/)
  assert.match(css, /_i1n9a_root/)
  assert.match(css, /--dsh-chat-content-width-resolved/)

  // 3) 真实 Zz70EW_* 灯箱 DOM 不得被打上毛玻璃白层类
  const lightbox = dom.document.createElement('div')
  lightbox.className = 'Zz70EW_backdrop'
  lightbox._rect = { top: 0, left: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }
  lightbox.setAttribute('role', 'dialog')
  lightbox.setAttribute('aria-modal', 'true')
  const mask = dom.document.createElement('div')
  mask.className = 'Zz70EW_mask'
  const img = dom.document.createElement('img')
  img.className = 'Zz70EW_image'
  lightbox.appendChild(mask)
  lightbox.appendChild(img)
  dom.body.appendChild(lightbox)
  dom.flushMutations()
  assert.equal(lightbox.classList.contains('__dshui-frost-panel'), false, 'Zz70EW_backdrop 灯箱不应挂面板毛玻璃类')
  assert.equal(mask.classList.contains('__dshui-frost-panel'), false)

  // 4) 关闭插件卸载时恢复原占位 TextNode，且仍不破坏 <span> 子节点
  api.setMode('off')
  dom.advance(900)
  await flush()
  assert.equal(ph.childNodes[0], slotSpan, '卸载恢复期间同样不得破坏 <span> 子节点')
  assert.equal(textNode.nodeValue, '发消息或创建任务, / 调用指令, @ 文件或对话')
})

test('1.0.3：高可见性鼠标点击与焦点轮廓默认开启、外扩留白、纯黑双向阴影、防跳框与热区修正', async () => {
  const dom = buildChatDom()
  const btn = dom.document.createElement('button')
  btn.type = 'button'
  btn.textContent = '已登录 DeepSeek'
  btn._rect = { left: 100, top: 80, right: 220, bottom: 112, width: 120, height: 32 }
  dom.body.appendChild(btn)

  const iconBtn = dom.document.createElement('button')
  iconBtn.type = 'button'
  iconBtn.setAttribute('aria-label', '添加文件或调用指令')
  iconBtn._rect = { left: 20, top: 500, right: 52, bottom: 532, width: 32, height: 32 }
  const svg = dom.document.createElement('span')
  iconBtn.appendChild(svg)
  dom.body.appendChild(iconBtn)

  // 模拟：打开新面板后，React 自动 focus 到下一面板第一项「设置」
  const nextPanelFirst = dom.document.createElement('button')
  nextPanelFirst.type = 'button'
  nextPanelFirst.textContent = '设置'
  nextPanelFirst._rect = { left: 40, top: 640, right: 160, bottom: 672, width: 120, height: 32 }
  dom.body.appendChild(nextPanelFirst)

  // 模拟：插件列表卡（.V7pFBG_cardLink > .V7pFBG_cardOpen + 右侧开关）
  const card = dom.document.createElement('li')
  card.className = 'V7pFBG_card V7pFBG_cardLink'
  card._rect = { left: 320, top: 400, right: 980, bottom: 468, width: 660, height: 68 }
  const cardOpen = dom.document.createElement('button')
  cardOpen.type = 'button'
  cardOpen.className = 'V7pFBG_cardTitle V7pFBG_cardOpen'
  cardOpen.textContent = 'dsh-ui-beautify'
  cardOpen._rect = { left: 372, top: 414, right: 482, bottom: 434, width: 110, height: 20 }
  const cardSwitch = dom.document.createElement('button')
  cardSwitch.type = 'button'
  cardSwitch.setAttribute('role', 'switch')
  cardSwitch._rect = { left: 930, top: 422, right: 966, bottom: 442, width: 36, height: 20 }
  card.appendChild(cardOpen)
  card.appendChild(cardSwitch)
  dom.body.appendChild(card)

  // 模拟：详情页顶部被 flex-direction:column 拉成整行长条的 `< 插件` 返回键（.V7pFBG_crumb）
  const crumb = dom.document.createElement('button')
  crumb.type = 'button'
  crumb.className = 'V7pFBG_crumb'
  crumb._rect = { left: 320, top: 48, right: 1020, bottom: 68, width: 700, height: 20 }
  const crumbIcon = dom.document.createElement('span')
  crumbIcon._rect = { left: 320, top: 50, right: 334, bottom: 64, width: 14, height: 14 }
  const crumbText = dom.document.createElement('span')
  crumbText._rect = { left: 340, top: 49, right: 368, bottom: 67, width: 28, height: 18 }
  crumb.appendChild(crumbIcon)
  crumb.appendChild(crumbText)
  dom.body.appendChild(crumb)

  const { api } = runClient(dom)
  await flush()

  // 1) 样式为纯黑框 + 向外向内淡化阴影，不含蓝色边框
  assert.equal(api.status().focusRing.enabled, true)
  assert.equal(api.status().focusRing.active, true)
  assert.equal(dom.body.classList.contains('__dshui-focus-ring'), true)
  const css = styleTagOf(dom).textContent
  assert.match(css, /#__dshui-focus-ring-box\{/)
  assert.match(css, /border:1\.5px solid rgba\(17,17,17,\.92\)/)
  assert.match(css, /inset 0 0 7px 1px rgba\(0,0,0,\.24\)/)
  assert.equal(css.includes('#0b57d0'), false, '不应再保留蓝色边框')
  assert.equal(css.includes('#4d9bff'), false, '深色模式也不应保留蓝色边框')

  // 2) 鼠标按下「已登录 DeepSeek」后，即使紧接着触发新面板第一项「设置」的 focusin，也不得跳框
  dom.document.dispatchEvent({ type: 'pointerdown', target: btn, button: 0 })
  const box = dom.document.getElementById('__dshui-focus-ring-box')
  assert.ok(box)
  assert.equal(box.style.display, 'block')
  assert.equal(box.style.left, '95px')
  assert.equal(box.style.width, '130px')
  dom.document.dispatchEvent({ type: 'focusin', target: nextPanelFirst })
  assert.equal(box.style.left, '95px', '程序自动聚焦新面板第一项时绝不能抢走当前框')
  assert.equal(box.style.top, '75px')

  // 但用户真实按下 Tab 键触发的 focusin 仍能正常移动轮廓
  dom.document.dispatchEvent({ type: 'keydown', key: 'Tab' })
  dom.document.dispatchEvent({ type: 'focusin', target: nextPanelFirst })
  assert.equal(box.style.left, '35px')
  assert.equal(box.style.top, '635px')

  // 3) 点击插件标题（.V7pFBG_cardOpen）：必须框住整张变深的插件卡片（.V7pFBG_cardLink），而右侧开关仍只框开关自己
  dom.document.dispatchEvent({ type: 'pointerdown', target: cardOpen, button: 0 })
  assert.equal(box.style.left, '315px')
  assert.equal(box.style.width, '670px')
  assert.equal(box.style.height, '78px')
  dom.document.dispatchEvent({ type: 'pointerdown', target: cardSwitch, button: 0 })
  assert.equal(box.style.left, '925px')
  assert.equal(box.style.width, '46px')

  // 4) 点击被拉长成整行长条的 `< 插件` 返回键（.V7pFBG_crumb）：必须收紧到内部图标与文字的实际范围
  dom.document.dispatchEvent({ type: 'pointerdown', target: crumb, button: 0 })
  assert.equal(box.style.left, '315px')
  assert.equal(box.style.width, '58px')

  // 5) 停留后平滑淡化消失
  dom.advance(700)
  assert.equal(box.style.opacity, '0')
  dom.advance(900)
  assert.equal(box.style.display, 'none')

  // 6) 点击子节点触发父按钮轮廓；点击主输入区 [data-composer-input] 平滑收起且不框住编辑器
  dom.document.dispatchEvent({ type: 'pointerdown', target: svg, button: 0 })
  assert.equal(box.style.display, 'block')
  assert.equal(box.style.left, '15px')
  assert.equal(box.style.width, '42px')

  dom.textarea._rect = { left: 200, top: 600, right: 800, bottom: 680, width: 600, height: 80 }
  dom.document.dispatchEvent({ type: 'pointerdown', target: dom.textarea, button: 0 })
  assert.equal(box.style.opacity, '0')
  dom.advance(220)
  assert.equal(box.style.display, 'none')

  // 7) 面板开关与 API 可关闭并持久化，关闭或切到 off 自动移除浮层
  api.switcher()
  const sw = dom.document.getElementById('__dshui-switcher')
  const toggle = sw && sw.querySelector('[data-focus-ring-toggle]')
  assert.ok(toggle, '控制面板应包含「点击/焦点轮廓」开关')
  toggle.dispatchEvent({ type: 'click', target: toggle, stopPropagation() {} })
  assert.equal(api.status().focusRing.enabled, false)
  assert.equal(dom.body.classList.contains('__dshui-focus-ring'), false)
  assert.equal(dom.window.localStorage.getItem('__dshui.focusring.v1'), '0')
  assert.equal(dom.document.getElementById('__dshui-focus-ring-box'), null)

  api.setFocusRing(true)
  assert.equal(api.status().focusRing.enabled, true)
  assert.equal(dom.body.classList.contains('__dshui-focus-ring'), true)
  assert.equal(dom.window.localStorage.getItem('__dshui.focusring.v1'), '1')
  dom.document.dispatchEvent({ type: 'pointerdown', target: btn, button: 0 })
  assert.ok(dom.document.getElementById('__dshui-focus-ring-box'))

  api.setMode('off')
  dom.advance(900)
  await flush()
  assert.equal(dom.body.classList.contains('__dshui-focus-ring'), false)
  assert.equal(dom.document.getElementById('__dshui-focus-ring-box'), null)
})

test('1.0.3：输入区发送与停止/终止主按钮（_primary）必须同时隐藏，不再保留 data-dshui-keep-visible', async () => {
  const dom = buildChatDom()
  const card = dom.document.querySelector('[data-composer-card]')
  const stopBtn = dom.document.createElement('button')
  stopBtn.type = 'button'
  stopBtn.className = 'GRgSLq_primary'
  stopBtn.setAttribute('aria-label', '停止生成')
  stopBtn.setAttribute('data-dshui-keep-visible', '1')
  stopBtn._rect = { left: 900, top: 700, right: 932, bottom: 732, width: 32, height: 32 }
  card.appendChild(stopBtn)

  const sendBtn = dom.document.createElement('button')
  sendBtn.type = 'button'
  sendBtn.className = 'GRgSLq_primary'
  sendBtn.setAttribute('aria-label', '发送消息')
  card.appendChild(sendBtn)

  runClient(dom)
  await flush()

  const css = styleTagOf(dom).textContent
  assert.equal(css.includes('data-dshui-keep-visible'), false, 'CSS 不得再用 data-dshui-keep-visible 放行停止按钮')
  assert.match(css, /\[data-composer-card\] button\[class\*="_primary"\].*停止生成.*visibility:hidden!important/)
  assert.equal(stopBtn.getAttribute('data-dshui-keep-visible'), null, '残留的 data-dshui-keep-visible 标记应被清除')

  // 点击隐藏主按钮区域的遗留引用也不会亮起点击轮廓
  dom.document.dispatchEvent({ type: 'pointerdown', target: stopBtn, button: 0 })
  assert.equal(dom.document.getElementById('__dshui-focus-ring-box'), null)
})

test('1.0.3 属性测试：全局点击轮廓几何/伪元素/含框与非误触不变量（覆盖 DSH 全组件家族）', async () => {
  const dom = buildChatDom()
  const origGetComputedStyle = dom.window.getComputedStyle
  const pseudoAfter = new WeakMap()
  dom.window.getComputedStyle = (node, pseudo) => {
    if (pseudo === '::after' && pseudoAfter.has(node)) return pseudoAfter.get(node)
    return origGetComputedStyle(node)
  }

  runClient(dom)
  await flush()

  // Property 1: 任意带可交互 ::after { position: absolute } 的静态触发器（Connectors / Schedule / AgentTeam / SessionPanel / AccountCard），
  // 即使完全不带 cardOpen 类名，也必须自动贴合最近的非 static 包含块祖先；而 pointerEvents:'none' 装饰性 ::after 绝不扩张。
  const containers = [
    { name: 'connectors', cls: 'GgDvFW_open', cardRect: { left: 100, top: 120, right: 620, bottom: 184, width: 520, height: 64 } },
    { name: 'schedule', cls: 'Luqt-a_openButton', cardRect: { left: 100, top: 200, right: 620, bottom: 256, width: 520, height: 56 } },
    { name: 'session-panel', cls: 'wOKBaG_rowBody', cardRect: { left: 100, top: 280, right: 620, bottom: 320, width: 520, height: 40 } },
    { name: 'agent-team', cls: '_64OBAq_toggle', cardRect: { left: 100, top: 340, right: 620, bottom: 382, width: 520, height: 42 } },
  ]
  for (const item of containers) {
    const host = dom.document.createElement('div')
    host.style.position = 'relative'
    host._rect = item.cardRect
    const trig = dom.document.createElement('button')
    trig.type = 'button'
    trig.className = item.cls
    trig._rect = { left: 116, top: item.cardRect.top + 8, right: 236, bottom: item.cardRect.top + 28, width: 120, height: 20 }
    pseudoAfter.set(trig, { position: 'absolute', pointerEvents: 'auto', content: '""' })
    host.appendChild(trig)
    dom.body.appendChild(host)

    dom.document.dispatchEvent({ type: 'pointerdown', target: trig, button: 0 })
    const box = dom.document.getElementById('__dshui-focus-ring-box')
    assert.equal(box.style.left, `${item.cardRect.left - 5}px`, `${item.name} 应扩张到包含块左边界`)
    assert.equal(box.style.width, `${item.cardRect.width + 10}px`, `${item.name} 应扩张到包含块整卡宽度`)
    assert.equal(box.style.height, `${item.cardRect.height + 10}px`, `${item.name} 应扩张到包含块整卡高度`)
  }

  // 装饰性 ::after (pointerEvents: 'none') 不得扩张到外层
  const decoWrap = dom.document.createElement('div')
  decoWrap.style.position = 'relative'
  decoWrap._rect = { left: 50, top: 50, right: 750, bottom: 250, width: 700, height: 200 }
  const normalBtn = dom.document.createElement('button')
  normalBtn.type = 'button'
  normalBtn._rect = { left: 80, top: 80, right: 160, bottom: 112, width: 80, height: 32 }
  pseudoAfter.set(normalBtn, { position: 'absolute', pointerEvents: 'none', content: '""' })
  decoWrap.appendChild(normalBtn)
  dom.body.appendChild(decoWrap)
  dom.document.dispatchEvent({ type: 'pointerdown', target: normalBtn, button: 0 })
  const box = dom.document.getElementById('__dshui-focus-ring-box')
  assert.equal(box.style.width, '90px', 'pointer-events:none 的装饰 ::after 绝不能误扩张到父级')

  // Property 2: 通用被拉伸无边距左对齐透明按钮（即使不带 crumb 类名）自动收紧到内部可见子元素；有 padding 或边框/居中/tab 绝不收紧
  const unstyledStretched = dom.document.createElement('button')
  unstyledStretched.type = 'button'
  unstyledStretched._rect = { left: 300, top: 40, right: 900, bottom: 60, width: 600, height: 20 }
  dom.setComputedStyle(unstyledStretched, { backgroundColor: 'rgba(0, 0, 0, 0)', paddingLeft: '0px', paddingRight: '0px', borderLeftWidth: '0px' })
  const uIcon = dom.document.createElement('span')
  uIcon._rect = { left: 300, top: 42, right: 314, bottom: 56, width: 14, height: 14 }
  const uText = dom.document.createElement('span')
  uText._rect = { left: 320, top: 41, right: 356, bottom: 59, width: 36, height: 18 }
  unstyledStretched.appendChild(uIcon)
  unstyledStretched.appendChild(uText)
  dom.body.appendChild(unstyledStretched)
  dom.document.dispatchEvent({ type: 'pointerdown', target: unstyledStretched, button: 0 })
  assert.equal(box.style.width, '66px', '透明无边距左对齐被拉长按钮应自动收紧到可见子节点范围')

  const paddedRow = dom.document.createElement('button')
  paddedRow.type = 'button'
  paddedRow._rect = { left: 10, top: 420, right: 250, bottom: 454, width: 240, height: 34 }
  dom.setComputedStyle(paddedRow, { backgroundColor: 'rgba(0, 0, 0, 0)', paddingLeft: '12px', paddingRight: '12px', borderLeftWidth: '0px' })
  const rowText = dom.document.createElement('span')
  rowText._rect = { left: 22, top: 428, right: 72, bottom: 446, width: 50, height: 18 }
  paddedRow.appendChild(rowText)
  dom.body.appendChild(paddedRow)
  dom.document.dispatchEvent({ type: 'pointerdown', target: paddedRow, button: 0 })
  assert.equal(box.style.width, '250px', '带横向内边距的列表行按钮应保持整行轮廓')

  // Property 3: label 包裹视觉隐藏 1x1 checkbox 时，框选整个 label 而不是 1px input
  const chkLabel = dom.document.createElement('label')
  chkLabel._rect = { left: 400, top: 500, right: 540, bottom: 524, width: 140, height: 24 }
  const chkInput = dom.document.createElement('input')
  chkInput.type = 'checkbox'
  chkInput._rect = { left: 400, top: 500, right: 401, bottom: 501, width: 1, height: 1 }
  chkLabel.appendChild(chkInput)
  dom.body.appendChild(chkLabel)
  dom.document.dispatchEvent({ type: 'pointerdown', target: chkInput, button: 0 })
  assert.equal(box.style.width, '150px', '视觉隐藏 checkbox 应回指外层 label')

  // Property 4: 全屏背景遮罩 / 右键点击 / 禁用 / opacity:0 绝不出框
  dom.advance(1400)
  assert.equal(box.style.display, 'none')
  const fullscreenMask = dom.document.createElement('div')
  fullscreenMask.setAttribute('role', 'button')
  fullscreenMask.setAttribute('tabindex', '0')
  fullscreenMask._rect = { left: 0, top: 0, right: 1600, bottom: 900, width: 1600, height: 900 }
  dom.body.appendChild(fullscreenMask)
  dom.document.dispatchEvent({ type: 'pointerdown', target: fullscreenMask, button: 0 })
  assert.equal(box.style.display, 'none', '全屏遮罩绝不能画全屏框')

  dom.document.dispatchEvent({ type: 'pointerdown', target: normalBtn, button: 2 })
  assert.equal(box.style.display, 'none', '右键点击不应出框')

  // Property 5: 滚出视口时自动淡出收起
  dom.document.dispatchEvent({ type: 'pointerdown', target: normalBtn, button: 0 })
  assert.equal(box.style.display, 'block')
  normalBtn._rect = { left: 80, top: -80, right: 160, bottom: -48, width: 80, height: 32 }
  dom.document.dispatchEvent({ type: 'scroll', target: dom.document })
  assert.equal(box.style.opacity, '0')
  dom.advance(220)
  assert.equal(box.style.display, 'none')
})

test('开屏动画防护：节点带 data-dshui-ignore 且不被背景盖子扫描剥透明；加载异常时快速兜底并尝试 fetch/srcdoc 恢复', async () => {
  const dom = buildChatDom()
  dom.setComputedStyle = dom.setComputedStyle || (() => {})
  const { api } = runClient(dom, { splash: true })
  await flush()
  const sp = splashOf(dom)
  assert.ok(sp, '开屏容器应已挂载')
  assert.equal(sp.getAttribute('data-dshui-ignore'), '', '开屏容器必须带 data-dshui-ignore')
  const frame = sp.querySelector('iframe')
  assert.ok(frame, '开屏 iframe 应存在')
  assert.equal(frame.getAttribute('data-dshui-ignore'), '', '开屏 iframe 必须带 data-dshui-ignore')
  // 背景模式下重贴/盖子扫描绝不能把开屏底色剥掉
  api.setMode('backdrop')
  dom.advance(60)
  assert.equal(api.status().wallpaper.covers.length, 0, '开屏覆盖层不应被记为链外盖子')
  assert.notEqual(sp.style.backgroundColor, 'transparent')
  // 模拟 iframe 加载失败且 fetch 也失败时立刻进入 error 兜底揭幕，而不是干等 30 秒
  const origFetch = dom.window.fetch
  dom.window.fetch = async () => ({ ok: false, status: 503, text: async () => '' })
  const errListeners = (frame._listeners && frame._listeners.error) || []
  assert.ok(errListeners.length > 0, 'iframe 应绑定 error 恢复监听')
  for (const h of errListeners.slice()) h({ type: 'error' })
  await flush()
  assert.equal(api.status().splash.status, 'error', 'iframe 与 fetch 均失败应立即进入 error 状态')
  dom.advance(SPLASH_FADE_MS_FOR_TEST + 80)
  assert.equal(splashOf(dom), null, '进入 error 后应快速移除覆盖层')

  // 若 iframe error/chrome-error(load 时无 contentDocument) 但 fetch 返回合法开屏 HTML，应自动回填 srcdoc 并内联 cfg 恢复
  dom.window.fetch = async (u) => {
    if (String(u).indexOf('/splash.html') !== -1) {
      return { ok: true, status: 200, text: async () => '<html><head><script>var cfg={};</script></head><body><div id="sw-root"></div></body></html>' }
    }
    return origFetch(u)
  }
  api.splash.replay()
  const sp2 = splashOf(dom)
  const frame2 = sp2 && sp2.querySelector('iframe')
  assert.ok(frame2)
  frame2.contentDocument = null
  for (const h of ((frame2._listeners && frame2._listeners.load) || []).slice()) h({ type: 'load' })
  await flush()
  assert.equal(api.status().splash.status, 'playing', 'load 无 contentDocument 时也应经 fetch/srcdoc 恢复为 playing')
  assert.match(String(frame2.srcdoc || ''), /id="sw-root"/)
  assert.match(String(frame2.srcdoc || ''), /"titlebar":/)
})

test('关闭开屏后的启动防闪：已清透明的链外盖子在后续扫描中保持透明，绝不反复还原/剥离闪烁', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('backdrop')
  dom.advance(900)

  const veil = dom.document.createElement('div')
  veil.className = '_startup_shell_flicker_test'
  veil._rect = { top: 0, left: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }
  dom.body.appendChild(veil)
  // 模拟真实浏览器 getComputedStyle：读实时 inline style，未设时回退到 CSS 默认不透明白
  dom.setComputedStyle(veil, {
    get backgroundColor() {
      return veil.style.getPropertyValue('background-color') || 'rgb(255, 255, 255)'
    },
    position: 'fixed',
    overflow: 'visible',
    display: 'block',
    visibility: 'visible',
  })

  dom.flushMutations()
  assert.equal(veil.style.getPropertyValue('background-color'), 'transparent', '首次应清成透明')
  assert.equal(api.status().wallpaper.coverCount, 1)

  // 连续多次触发重扫/变更：在修复前这里会在 transparent <-> rgb(255,255,255) 间来回振荡闪烁
  for (let i = 0; i < 4; i++) {
    api.reapply()
    assert.equal(
      veil.style.getPropertyValue('background-color'),
      'transparent',
      `第 ${i + 1} 次重扫期间盖子必须稳定保持透明`,
    )
    assert.equal(api.status().wallpaper.coverCount, 1)
  }

  // 真正移除后，再下一次扫描才还回并清账
  dom.body.removeChild(veil)
  api.reapply()
  assert.equal(veil.style.getPropertyValue('background-color'), '')
  assert.equal(api.status().wallpaper.coverCount, 0)
})

test('开屏 Whale V3：覆盖层与新首页底色一致、内嵌官方无损虎鲸帧图集，且默认传 stayPreview=false', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true })
  await flush()
  const lightSp = splashOf(dom)
  assert.ok(lightSp)
  assert.match(lightSp.style.cssText, /#f7f8fb/i, '浅色开屏底色应与 Whale V3 浅色底一致')
  const frame = lightSp.querySelector('iframe')
  assert.ok(frame && String(frame.src || '').includes(encodeURIComponent('"stayPreview":false')), '宿主挂载时应传入 stayPreview:false 以正常收尾揭幕')
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  dom.advance(SPLASH_FADE_MS_FOR_TEST + 80)

  dom.body.setAttribute('data-ds-dark-theme', '')
  api.splash.replay()
  const darkSp = splashOf(dom)
  assert.ok(darkSp)
  assert.match(darkSp.style.cssText, /#0f141d/i, '深色开屏底色应与 Whale V3 深色底一致')

  const fs = await import('node:fs')
  const splashHtml = fs.readFileSync(new URL('../assets/splash.html', import.meta.url), 'utf8')
  assert.match(splashHtml, /id="whaleCanvas"/, '应包含像素虎鲸画布')
  assert.doesNotMatch(splashHtml, /id="nnCanvas"/, '旧神经网络画布应已移除')
  assert.ok(
    splashHtml.includes('<div class="wordmark" role="img" aria-label="DEEPSEEK HARNESS"><span class="wm-word">DEEPSEEK</span><span class="wm-word">HARNESS</span><div class="wordmark-sheen" id="wmSheen" aria-hidden="true"><span class="wm-word">DEEPSEEK</span><span class="wm-word">HARNESS</span></div></div>'),
    '商标应保留横向并列的两个词元，并叠加一层对齐的高光轮廓副本',
  )
  assert.ok(splashHtml.includes('.wordmark-sheen.run{'), '光影改由独立 run 类显式控制，避免重播时留在结束态')
  assert.ok(splashHtml.includes('@keyframes wm-sheen{'), '应定义划过商标的一次性光影关键帧')
  assert.ok(splashHtml.includes('contrast: 1, fontContrast: 1'), '开屏页内置默认档位应与面板默认一致（100% = 旧版默认外观）')
  assert.ok(splashHtml.includes('grayscale(var(--whale-gray,1))'), '虎鲸灰阶由 --whale-gray 控制（200% 时去灰阶完全有色）')
  assert.ok(splashHtml.includes('LEGACY_WM_OPACITY = 0.35'), '100% 档位沿用旧版 0.35 字标不透明度')
  assert.ok(splashHtml.includes('min="0" max="200"'), '开屏页内置调参滑块范围应为 0~200%')
  assert.ok(splashHtml.includes('animation:wm-sheen 1.45s cubic-bezier(.22,.61,.36,1) .62s both'), '光影应在字标淡入后从左向右扫过一次')
  assert.ok(splashHtml.includes('mix-blend-mode:screen'), '高光层应以滤色方式叠亮深色与蓝色描边')
  assert.ok(splashHtml.includes('void sheenEl.offsetWidth;'), '重播前应强制回流复位 CSS 动画')
  assert.ok(splashHtml.includes('replaySheen: replaySheen'), '开屏页应暴露只重播光影的 API')
  assert.match(splashHtml, /<filter id="sw-hollow-shadow"[\s\S]*?operator="erode"[\s\S]*?<\/filter>/, '应复用上一版的镂空描边与内阴影 SVG 滤镜')
  assert.ok(
    splashHtml.includes('filter:url(#sw-hollow-shadow) drop-shadow(-1.3px 1.5px 1.1px var(--wm-shadow)) drop-shadow(-1.2px 1.5px 4px var(--wm-halo)) contrast(var(--wm-boost,1))'),
    '外阴影与柔光应统一朝左下偏移，表现右上角光源',
  )
  assert.match(splashHtml, /<feOffset in="blur" dx="-1\.8" dy="1\.8" result="blurOff"\/>/, '内阴影应随右上角光源朝左下偏移')
  assert.ok(splashHtml.includes('contrast(var(--wm-boost,1))'), '字体对比度 >100% 时应一起增强字色、描边与阴影')
  assert.ok(splashHtml.includes('opacity:var(--wm-opacity,1)'), '字体对比度 <100% 时应淡化整组字标')
  assert.match(splashHtml, /\.sub\{[\s\S]*?font-size:15px/, '状态文字应从 11px 放大两号到 15px')
  assert.match(splashHtml, /\.wordmark \.wm-word \+ \.wm-word\{color:var\(--accent\)\}/, 'HARNESS 应保留低饱和强调色')
  assert.ok(splashHtml.includes('<div class="sub">正在进入工作台</div>'), '状态行只保留纯文字，不再带圆点或细进度线')
  assert.doesNotMatch(splashHtml, /id="progressBar"|class="progress"|class="pip"/, '应彻底移除细进度线、轨道、圆点及其光晕')
  assert.match(splashHtml, /--paper:#f7f8fb/, '浅色 --paper 应为 Whale V3 浅色底')
  assert.match(splashHtml, /--paper:#0f141d/, '深色 --paper 应为 Whale V3 深色底')
  assert.match(splashHtml, /var ATLAS = \{ width: 192, height: 108, columns: 12, frames: 137 \};/, '应声明官方图集的 192×108×137 帧几何')
  assert.match(splashHtml, /--whale-opacity/, '虎鲸画布应通过 CSS 变量接收对比度')
  assert.match(splashHtml, /setContrast: function \(value\)/, '开屏页应暴露 setContrast 供父面板热更新')
  assert.match(splashHtml, /setFontContrast: function \(value\)/, '开屏页应暴露 setFontContrast 供父面板热更新')
  assert.match(splashHtml, /id="swContrast"/, '独立演示页应带可拖动的对比度滑块')
  assert.match(splashHtml, /id="swFontContrast"/, '独立演示页应带单独的字体对比度滑块')
  const atlasMatch = /<script id="whale-atlas-data"[^>]*>([^<]+)<\/script>/.exec(splashHtml)
  assert.ok(atlasMatch, '应内嵌 whale-atlas-data 图集数据块')
  const atlasBytes = Buffer.from(atlasMatch[1].replace(/\s+/g, ''), 'base64')
  assert.equal(atlasBytes.length, 189208, '内嵌图集字节数应与官方 breach-atlas.webp 一致')
  assert.equal(
    createHash('sha256').update(atlasBytes).digest('hex'),
    '6ab7c778b7085b0248525bd5640933eee2891c836ba33129a1bd6bbae80eaf63',
    '内嵌图集必须与官方原始资产字节一致',
  )
  assert.equal(atlasBytes.subarray(0, 4).toString('latin1'), 'RIFF')
  assert.equal(atlasBytes.subarray(8, 12).toString('latin1'), 'WEBP')
  assert.equal(atlasBytes.includes(Buffer.from('ANMF')), false, '原始图集应为静态帧图而非动画 WebP')
  assert.equal(api.status().restart, undefined, '1.1.0 不应再残留 restart 状态')
  assert.equal(api.restart, undefined, '1.1.0 不应再暴露 __DSHUI__.restart')
  assert.doesNotMatch(api.diagnose(), /重启:/, '诊断文本不应残留重启键状态')
})

test('开屏安全与无障碍：根节点使用 dialog 语义（无 aria-hidden 冲突），伪造 source/origin/token 消息一律拒绝', async () => {
  const dom = buildChatDom()
  dom.window.location.origin = 'http://127.0.0.1:19387'
  const { api } = runClient(dom, { splash: true })
  await flush()
  const sp = splashOf(dom)
  assert.ok(sp)
  assert.equal(sp.getAttribute('aria-hidden'), null, '开屏根节点不应挂 aria-hidden="true"')
  assert.equal(sp.getAttribute('role'), 'dialog')
  assert.equal(sp.getAttribute('aria-modal'), 'true')

  const frame = sp.querySelector('iframe')
  frame.contentWindow = { __fakeFrame: true }

  // 伪造 source / origin / token 均不得触发结束
  fireSplashMessage(dom, { __dshuiSplash: 'done' }, { source: { other: true } })
  assert.equal(api.status().splash.status, 'playing', '非当前 iframe source 消息必须忽略')

  fireSplashMessage(dom, { __dshuiSplash: 'done' }, { origin: 'http://evil.example' })
  assert.equal(api.status().splash.status, 'playing', '非同源 origin 消息必须忽略')

  fireSplashMessage(dom, { __dshuiSplash: 'done', token: 'wrong-token' })
  assert.equal(api.status().splash.status, 'playing', 'token 不匹配消息必须忽略')

  // 合法消息正常结束
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  assert.equal(api.status().splash.status, 'done')

  const fs = await import('node:fs')
  const splashHtml = fs.readFileSync(new URL('../assets/splash.html', import.meta.url), 'utf8')
  assert.match(splashHtml, /function decodeAtlas\(\)/, '开屏应一次性解码官方虎鲸图集到像素缓存')
  assert.match(splashHtml, /pixels = reader\.getImageData\(0, 0, source\.width, source\.height\)\.data/, '图集像素应缓存供每帧复用')
  assert.match(splashHtml, /requestAnimationFrame\(tick\)/, '开屏应使用 rAF 驱动 24fps 鲸鱼播放')
  assert.doesNotMatch(splashHtml, /ctx\.filter\s*=\s*['"]blur/, '开屏不得每帧设置模糊滤镜')
})

test('开屏 GPU 化：虎鲸优先 WebGL 着色器（保留 2D 回落），扫光副本去滤镜，诊断显示渲染路径', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true })
  await flush()
  const sp = splashOf(dom)
  const frameWin = sp.querySelector('iframe')
  frameWin.contentWindow = { DSH11_SPLASH_API__: { renderer: () => 'webgl' } }
  const css = styleTagOf(dom).textContent
  assert.ok(
    !css.includes('data-dshui-cover') && !/body:has\(>#__dshui-splash/.test(css),
    '不应再有开屏期间隐藏宿主表面的规则（A/B 无 CPU 收益、疑致揭幕卡顿，已撤）',
  )
  assert.match(api.diagnose(), /渲染 GPU\(WebGL\)/, '诊断应显示开屏实际渲染路径（主线程 WebGL）')
  frameWin.contentWindow = { DSH11_SPLASH_API__: { renderer: () => 'webgl-worker' } }
  assert.match(api.diagnose(), /渲染 GPU\(WebGL·Worker\)/, 'Worker + OffscreenCanvas 渲染应显示为 GPU(WebGL·Worker)')
  frameWin.contentWindow = { DSH11_SPLASH_API__: { renderer: () => 'webgl' } }
  fireSplashMessage(dom, { __dshuiSplash: 'done' })
  dom.advance(SPLASH_FADE_MS_FOR_TEST + 60)
  assert.equal(splashOf(dom), null, '淡出后开屏节点摘干净')
  assert.equal(api.status().splash.renderer, 'webgl', 'status() 应保留本次开屏的渲染路径')

  const fs = await import('node:fs')
  const splashHtml = fs.readFileSync(new URL('../assets/splash.html', import.meta.url), 'utf8')
  assert.ok(splashHtml.includes("canvas.getContext('webgl', opts)"), '虎鲸应优先取 WebGL 上下文')
  assert.ok(splashHtml.includes('failIfMajorPerformanceCaveat: true'), '软件渲染 / 无硬件 GPU 时应拒绝 WebGL 并回落 2D')
  assert.ok(splashHtml.includes('function initWhaleGL()'), '应实现 WebGL 初始化（着色器 / 缓冲 / 纹理）')
  assert.ok(splashHtml.includes('function fallbackTo2D()'), 'WebGL 不可用时应回落原 2D 路径')
  assert.ok(splashHtml.includes('function drawFrameGL(index, progress)'), '应提供 GPU 逐帧绘制路径（清屏 + 1 次 drawArrays）')
  assert.ok(splashHtml.includes('u_cellPx'), '片元着色器应按格解析计算圆覆盖率与抗锯齿')
  assert.ok(splashHtml.includes('gl.drawArrays(gl.TRIANGLES, 0, 6)'), 'GPU 路径每帧只应有一次 drawArrays')
  assert.ok(splashHtml.includes("canvas.style.filter = 'none'"), 'GPU 路径应关闭 canvas 的 CSS 灰阶滤镜（灰阶改在着色器内）')
  assert.ok(splashHtml.includes('function uploadAtlasGL()'), '图集纹理只上传一次')
  assert.ok(splashHtml.includes("canvas.setAttribute('data-gfx', 'webgl')"), 'GL 路径应在 canvas 上标记 data-gfx=webgl')
  assert.ok(splashHtml.includes("canvas.setAttribute('data-gfx', '2d')"), '2D 回落路径应标记 data-gfx=2d')
  assert.ok(splashHtml.includes('renderer: function ()'), '开屏页应暴露 renderer() 供宿主诊断读取')
  assert.ok(splashHtml.includes('id="whale-worker"'), '开屏页应内置虎鲸渲染 Worker 源码块')
  assert.ok(splashHtml.includes('transferControlToOffscreen'), '虎鲸渲染应把 canvas 移交 OffscreenCanvas 到 Worker')
  assert.ok(splashHtml.includes('new Worker(url)'), '应创建 Blob Worker 独立线程渲染')
  assert.ok(splashHtml.includes("canvas.setAttribute('data-gfx', 'webgl-worker')"), 'Worker 路径应标记 data-gfx=webgl-worker')
  assert.ok(splashHtml.includes("type: 'run', gen: gen, duration: durationMs"), '主线程只把时间轴交给 Worker，不再逐帧驱动')
  assert.ok(splashHtml.includes('function workerFail(message)'), 'Worker 不可用时必须能回退主线程 WebGL/2D')
  assert.ok(splashHtml.includes("w.onerror = function () { workerFail('worker onerror'); }"), 'Worker 加载失败应触发回退')
  assert.ok(/now - lastPaint \+ 0\.5 >= 1000 \/ FRAME_RATE/.test(splashHtml), '主线程回落路径的 24fps 节拍仍需保留')
  assert.ok(!/\.wordmark-sheen \.wm-word\{[^}]*filter:/.test(splashHtml), '扫光副本不应再挂滤镜（mask-position 每帧重绘会重复算滤镜）')
  assert.ok(
    splashHtml.includes('filter:url(#sw-hollow-shadow) drop-shadow(-1.3px 1.5px 1.1px var(--wm-shadow)) drop-shadow(-1.2px 1.5px 4px var(--wm-halo)) contrast(var(--wm-boost,1))'),
    '主字仍保留完整滤镜外观',
  )
  assert.ok(api.status().splash.status === 'done')
})

test('焦点轮廓类名词界：hRNjzW_itemIcon / hRNjzW_itemLabel 不误匹配，框住整行 hRNjzW_item', async () => {
  const dom = buildChatDom()
  runClient(dom)
  await flush()

  const menu = dom.document.createElement('div')
  menu.setAttribute('role', 'menu')
  const row = dom.document.createElement('div')
  row.className = 'hRNjzW_item'
  row._rect = { top: 100, left: 100, right: 320, bottom: 136, width: 220, height: 36 }
  const label = dom.document.createElement('span')
  label.className = 'hRNjzW_itemLabel'
  label.textContent = '模型'
  label._rect = { top: 108, left: 130, right: 168, bottom: 126, width: 38, height: 18 }
  row.appendChild(label)
  menu.appendChild(row)
  dom.body.appendChild(menu)

  dom.document.dispatchEvent({ type: 'pointerdown', target: label, button: 0 })

  const box = dom.document.getElementById('__dshui-focus-ring-box')
  assert.ok(box, '点击菜单项标签应显示焦点轮廓框')
  // 外扩 5px：整行宽 220 → 230px，而不是只框住 38px 的 itemLabel
  assert.equal(box.style.width, '230px', '应框住整行 hRNjzW_item 而非内层 hRNjzW_itemLabel')
})

test('方案 A 平铺菜单：悬浮下钻菜单行挂载左侧镜像面板，将二级面板平移至侧边，并支持开关与卸载清理', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  assert.equal(api.status().cascadeMenu.enabled, true, '平铺菜单默认开启')

  const surface = dom.document.createElement('div')
  surface.setAttribute('data-menu-material', 'translucent')
  surface.setAttribute('role', 'menu')
  surface._rect = { top: 400, left: 300, right: 540, bottom: 520, width: 240, height: 120 }

  let clickedRow = ''
  const mkRow = (key, text) => {
    const b = dom.document.createElement('button')
    b.type = 'button'
    b.setAttribute('role', 'menuitem')
    if (key) b.setAttribute('data-model-menu-pane', key)
    b.textContent = text
    const svg = dom.document.createElement('svg')
    b.appendChild(svg)
    b.click = () => {
      clickedRow = text
      // 模拟 DSH React 卸载一级行、挂载二级页内容
      surface.childNodes.length = 0
      const detail = dom.document.createElement('div')
      detail.setAttribute('role', 'group')
      detail.textContent = text + '-detail'
      surface.appendChild(detail)
    }
    return b
  }
  const row1 = mkRow('', '模型')
  const row2 = mkRow('agent-team', '智能体团队协作')
  surface.appendChild(row1)
  surface.appendChild(row2)
  dom.body.appendChild(surface)

  // 触发 pointerover 悬浮第一行，等待 110ms 防抖
  const overListeners = (dom.document._listeners && dom.document._listeners.pointerover) || []
  for (const fn of overListeners.slice()) fn({ target: row1, pointerType: 'mouse' })
  dom.advance(140)

  const mirror = dom.document.getElementById('__dshui-cascade-mirror')
  assert.ok(mirror, '悬浮下钻行后应挂载左侧镜像一级面板')
  assert.equal(mirror.classList.contains('__dshui-cascade-enter'), true, '镜像面板应挂方向入场类')
  const mirrorRows = mirror.querySelectorAll('[data-cascade-row]')
  assert.equal(mirrorRows[0].style.getPropertyValue('--dshui-i'), '0', '首行错峰序号 0')
  assert.equal(mirrorRows[1].style.getPropertyValue('--dshui-i'), '1', '第二行错峰序号 1（18ms 步进）')
  assert.equal(clickedRow, '模型', '应触发真实点击打开二级页')
  assert.equal(surface.getAttribute('data-dshui-cascade-side'), '1', '真实二级面板应被定位到侧边')
  assert.equal(api.status().cascadeMenu.active, true)

  // 关闭开关后应立刻清理镜像与侧边定位样式
  api.setCascadeMenu(false)
  assert.equal(dom.document.getElementById('__dshui-cascade-mirror'), null, '关闭平铺菜单应移除镜像面板')
  assert.equal(surface.getAttribute('data-dshui-cascade-side'), null, '应还原真实面板内联定位')
  assert.equal(api.status().cascadeMenu.enabled, false)

  // 非模型菜单（如权限选择菜单：带前置图标 svg + 勾选）绝不得误触发平铺
  api.setCascadeMenu(true)
  const permMenu = dom.document.createElement('div')
  permMenu.setAttribute('data-menu-material', 'translucent')
  permMenu.setAttribute('role', 'menu')
  permMenu._rect = { top: 400, left: 100, right: 280, bottom: 540, width: 180, height: 140 }
  let permClicked = false
  for (const labelText of ['仅可查看', '工作区内修改', '完全权限', '自动审查']) {
    const pb = dom.document.createElement('button')
    pb.type = 'button'
    pb.setAttribute('role', 'menuitem')
    const icon = dom.document.createElement('svg')
    const span = dom.document.createElement('span')
    span.textContent = labelText
    pb.appendChild(icon)
    pb.appendChild(span)
    pb.click = () => { permClicked = true }
    permMenu.appendChild(pb)
  }
  dom.body.appendChild(permMenu)
  const over2 = (dom.document._listeners && dom.document._listeners.pointerover) || []
  for (const fn of over2.slice()) fn({ target: permMenu.childNodes[0], pointerType: 'mouse' })
  dom.advance(160)
  assert.equal(permClicked, false, '悬浮权限菜单绝不得误触发点击')
  assert.equal(dom.document.getElementById('__dshui-cascade-mirror'), null, '非模型菜单不得挂载平铺镜像')
})

test('控制面板：点击面板外部自动关闭，点击面板内部不关闭', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  const box = api.switcher()
  assert.ok(box, '面板应已打开')
  // 点面板内部：保持打开
  dom.document.dispatchEvent({ type: 'pointerdown', target: box })
  assert.ok(dom.document.getElementById('__dshui-switcher'), '点击面板内部不应关闭')
  // 点页面其它元素：自动关闭
  dom.document.dispatchEvent({ type: 'pointerdown', target: dom.textarea })
  assert.equal(dom.document.getElementById('__dshui-switcher'), null, '点击面板外部应自动关闭')
})

test('级联菜单焦点轮廓命中目标归一：镜像内子元素归一到整行，菜单容器自身 role=menu/group 不出框', async () => {
  const dom = buildChatDom()
  runClient(dom)
  await flush()

  // 1) 镜像面板内点击子节点应归一到整行 [data-cascade-row]，点击镜像空白处不出框
  const mirror = dom.document.createElement('div')
  mirror.id = '__dshui-cascade-mirror'
  mirror.setAttribute('role', 'menu')
  mirror._rect = { left: 300, top: 400, right: 540, bottom: 520, width: 240, height: 120 }
  const mRow = dom.document.createElement('button')
  mRow.type = 'button'
  mRow.setAttribute('role', 'menuitem')
  mRow.setAttribute('data-cascade-row', '0')
  mRow._rect = { left: 304, top: 404, right: 536, bottom: 440, width: 232, height: 36 }
  const mText = dom.document.createElement('span')
  mText.textContent = '模型'
  mText._rect = { left: 316, top: 412, right: 348, bottom: 430, width: 32, height: 18 }
  mRow.appendChild(mText)
  mirror.appendChild(mRow)
  dom.body.appendChild(mirror)

  dom.document.dispatchEvent({ type: 'pointerdown', target: mText, button: 0 })
  const box = dom.document.getElementById('__dshui-focus-ring-box')
  assert.ok(box)
  assert.equal(box.style.width, '242px', '点击镜像内文字应归一到整行（232+10=242px），而非文字或整个面板')

  // 点击镜像空白区域：收起焦点框，不框整个容器
  dom.document.dispatchEvent({ type: 'pointerdown', target: mirror, button: 0 })
  dom.advance(250)
  assert.equal(box.style.display, 'none', '点击镜像空白区域不应框住整个镜像面板')

  // 2) 真实侧边二级菜单容器（[data-menu-material][role="group"][tabindex="-1"]）中的纯说明文字不得框住整个面板
  const sideMenu = dom.document.createElement('div')
  sideMenu.setAttribute('data-menu-material', 'translucent')
  sideMenu.setAttribute('data-dshui-cascade-side', '1')
  sideMenu.setAttribute('role', 'group')
  sideMenu.setAttribute('tabindex', '-1')
  sideMenu._rect = { left: 546, top: 400, right: 786, bottom: 540, width: 240, height: 140 }
  const desc = dom.document.createElement('p')
  desc.textContent = '通过共享任务板协调多个智能体'
  desc._rect = { left: 560, top: 450, right: 770, bottom: 510, width: 210, height: 60 }
  sideMenu.appendChild(desc)
  dom.body.appendChild(sideMenu)

  dom.document.dispatchEvent({ type: 'pointerdown', target: desc, button: 0 })
  assert.equal(box.style.display, 'none', '点击侧边菜单说明文字不得把焦点轮廓框到整个 MenuSurface 容器')

  // 3) 级联菜单内部合成点击（isTrusted: false）绝不得触发焦点轮廓错位框到右侧菜单行
  const effortItem = dom.document.createElement('button')
  effortItem.type = 'button'
  effortItem.setAttribute('role', 'menuitemradio')
  effortItem.textContent = 'High'
  effortItem._rect = { left: 550, top: 440, right: 780, bottom: 476, width: 230, height: 36 }
  sideMenu.appendChild(effortItem)
  dom.document.dispatchEvent({ type: 'click', target: effortItem, button: 0, isTrusted: false })
  assert.equal(box.style.display, 'none', '合成 click（isTrusted:false）不得在侧边菜单上误出焦点轮廓框')
})

test('v1.2.3-rc.1 动效令牌：:root 注入 --dshui-*，过渡统一引用令牌并带按压反馈', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  const css = styleTagOf(dom).textContent
  assert.match(
    css,
    /:root\{--dshui-spring:cubic-bezier\(\.3,1\.45,\.5,1\);--dshui-ease:cubic-bezier\(\.16,1,\.3,1\);--dshui-press-ease:cubic-bezier\(\.2,\.8,\.2,1\);--dshui-press-ms:45ms;--dshui-fade-ms:420ms;\}/,
    '样式表顶部应注入 --dshui-* 动效令牌（命名空间不覆盖宿主变量）',
  )
  assert.match(css, /transition:opacity 420ms var\(--dshui-ease,ease\)/, '壁纸层过渡应引用 --dshui-ease')
  assert.match(css, /@keyframes __dshui-rise-in\{/, '分区错峰上浮关键帧应在')
  assert.match(css, /__dshui-enter>\.__dshui-section\{animation:__dshui-rise-in/, '面板入场只让分区块上浮')
  assert.equal(/__dshui-switcher\.__dshui-enter\{animation/.test(css), false, '毛玻璃外壳本身不做逐帧 transform/opacity（低配防掉帧）')
  assert.match(css, /@keyframes __dshui-welcome-line\{/, '欢迎卡片错峰关键帧应在')
  assert.match(css, /__dshui-enter>\.__dshui-section:nth-child\(3\)\{animation-delay:45ms;\}/, '第二分区（标题栏后第 2 个）应错峰 45ms')
  assert.match(css, /__dshui-enter>\.__dshui-section:nth-child\(4\)\{animation-delay:90ms;\}/, '第三分区应错峰 90ms')
  assert.match(
    css,
    /#__dshui-switcher button:not\(:disabled\):active,#__dshui-diag button:not\(:disabled\):active,#__dshui-pill:active\{opacity:\.78!important;\}/,
    '按压反馈应只作用于插件自己的按钮',
  )
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\{#__dshui-switcher,#__dshui-switcher \*,#__dshui-switcher \*::before/, '减弱动态的 CSS 归零规则应在')

  // 面板按钮的内联过渡同样引用令牌（background/color/border + opacity 45ms 按压）
  const box = api.switcher()
  const btn = box.querySelectorAll('[data-mode-group]')[0]
  const transition = String(btn.style.getPropertyValue('transition') || '')
  assert.ok(transition.includes('background-color 240ms var(--dshui-ease,ease)'), '按钮颜色过渡应引用 --dshui-ease')
  assert.ok(transition.includes('opacity var(--dshui-press-ms,45ms) var(--dshui-press-ease,ease)'), '按钮应带 45ms 按压 opacity 过渡')
  // 宿主按钮绝不能被加按压规则
  assert.equal(/button:active\{opacity/.test(css.replace(/#__dshui-(?:switcher|diag|pill)[^{]*\{opacity:\.78!important;\}/g, '')), false, '不应出现泛化的 button:active 规则')
})

test('v1.2.3-rc.1 面板入场：仅首次打开挂 __dshui-enter，重建不重播、动效关闭不挂', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()

  const box = api.switcher()
  assert.ok(box, '应开出面板')
  assert.equal(box.classList.contains('__dshui-enter'), true, '首次打开应挂入场上浮类')

  // 点面板里的分组按钮 → reRenderSwitcher 重建面板：新面板不再带入场类（避免每点一下都重播）
  const groupBtn = box.querySelectorAll('[data-mode-group]')[0]
  groupBtn._listeners.click[0]({ type: 'click', target: groupBtn, stopPropagation() {} })
  const rebuilt = dom.document.getElementById('__dshui-switcher')
  assert.ok(rebuilt && rebuilt !== box, '点击后应重建面板')
  assert.equal(rebuilt.classList.contains('__dshui-enter'), false, '重建后的面板不应重播入场动画')

  // 关掉再开：重新挂（此时动效仍开）
  api.switcher()
  const reopened = api.switcher()
  assert.ok(reopened)
  assert.equal(reopened.classList.contains('__dshui-enter'), true, '再次打开应重新挂入场类')

  // 动效总开关关闭：不加类（CSS 也有 body.__dshui-motion-on 闸门）
  api.switcher()
  api.setMotion(false)
  const offMotion = api.switcher()
  assert.ok(offMotion)
  assert.equal(offMotion.classList.contains('__dshui-enter'), false, '动效关闭时不挂入场类')
  api.switcher()
  api.setMotion(true)
  assert.equal(api.status().motion.enabled, true)
})

test('v1.2.3-rc.1 减弱动态：焦点轮廓静态亮起、到点直接收起，点击空白立即收起', async () => {
  const dom = buildChatDom()
  const btn = dom.document.createElement('button')
  btn.type = 'button'
  btn.textContent = '测试按钮'
  btn._rect = { left: 100, top: 80, right: 220, bottom: 112, width: 120, height: 32 }
  dom.body.appendChild(btn)
  const blank = dom.document.createElement('div')
  blank._rect = { left: 0, top: 300, right: 100, bottom: 360, width: 100, height: 60 }
  dom.body.appendChild(blank)

  const { api } = runClient(dom)
  await flush()
  const mq = dom.window.matchMedia('(prefers-reduced-motion: reduce)')
  mq.matches = true
  mq.dispatchChange()
  assert.equal(api.status().motion.reduced, true)

  dom.document.dispatchEvent({ type: 'pointerdown', target: btn, button: 0 })
  const box = dom.document.getElementById('__dshui-focus-ring-box')
  assert.ok(box, '焦点轮廓浮层应在')
  assert.equal(box.style.display, 'block')
  assert.equal(box.style.opacity, '1', '减弱动态下应直接静态亮起（不播缩放/淡入）')
  assert.equal(String(box.style.getPropertyValue('transition') || ''), '', '不走 CSS 过渡补间')

  // 到点自动收起（无淡出补间）
  dom.advance(1200 + 20)
  assert.equal(box.style.display, 'none', '到点直接收起')

  // 再亮一次，点空白区域 → 立即收起（不等 180ms 淡出）
  dom.document.dispatchEvent({ type: 'pointerdown', target: btn, button: 0 })
  assert.equal(box.style.display, 'block')
  dom.document.dispatchEvent({ type: 'pointerdown', target: blank, button: 0 })
  assert.equal(box.style.display, 'none', '减弱动态下点空白应立即收起，不播淡出')

  // 关掉减弱动态后恢复原有的补间路径（回归）：再次点击应写入 transition 过渡
  mq.matches = false
  mq.dispatchChange()
  dom.document.dispatchEvent({ type: 'pointerdown', target: btn, button: 0 })
  assert.equal(box.style.display, 'block')
  assert.ok(String(box.style.getPropertyValue('transition') || '').includes('opacity'), '恢复后走原来的 CSS 过渡补间路径')
})

test('v1.2.3-rc.1 Ink Switch：面板开关改为墨滴开关，DSH 本体开关零 DOM 原地换肤', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  const css = styleTagOf(dom).textContent

  // 1) CSS：Ink Switch 关键帧 + 面板结构 + 本体开关结构（尺寸仍 36×20）
  assert.match(css, /@keyframes __dshui-ink-fill-on\{0%\{clip-path:circle\(0px at 10px 50%\)\}18%\{clip-path:circle\(6px at 10px 50%\)\}100%\{clip-path:circle\(40px at 10px 50%\)\}\}/, '打开：墨色从滑块原位按参考的 0→18%→100% 关键帧漫满轨道')
  assert.match(css, /@keyframes __dshui-ink-fill-off\{0%\{clip-path:circle\(40px at 26px 50%\)\}70%\{clip-path:circle\(9px at 26px 50%\)\}100%\{clip-path:circle\(0px at 26px 50%\)\}\}/, '关闭：墨色向滑块落位按参考的 0→70%→100% 关键帧收回')
  assert.match(css, /@keyframes __dshui-ink-knob-pop\{/, '滑块压扁回弹关键帧应在')
  assert.match(css, /@keyframes __dshui-ink-drop\{/, '墨点飞溅关键帧应在')
  assert.match(css, /@keyframes __dshui-ink-host-splash\{/, '本体开关墨点飞溅关键帧应在（::after 单点 + box-shadow 分身）')
  assert.match(css, /button\[role="switch"\]\[aria-checked\]:not\(\[data-dshui-ink\]\)\[data-dshui-ink-pop="on"\]::after\{animation:__dshui-ink-host-splash \.46s/, '本体开关点击打开补播墨点')
  assert.match(css, /button\[role="switch"\]\[aria-checked\]:not\(\[data-dshui-ink\]\)\[data-dshui-ink-pop\]>span\{animation:__dshui-ink-knob-pop \.52s/, '本体开关点击补播滑块压扁回弹')
  assert.match(css, /button\[data-dshui-ink\] \.__dshui-ink\{/, '面板开关轨道样式应在')
  assert.match(css, /button\[role="switch"\]\[aria-checked\]:not\(\[data-dshui-ink\]\)\{/, 'DSH 本体开关选择器应在（不改 DOM）')
  assert.match(css, /button\[data-dshui-ink\] \.__dshui-ink\{[^}]*border-radius:999px;corner-shape:round;/, '面板轨道要显式 corner-shape:round（抵消 DSH 全局 superellipse，否则圆角发方）')
  assert.match(css, /button\[data-dshui-ink\] \.__dshui-ink-knob\{[^}]*border-radius:50%;corner-shape:round;/, '面板滑块要显式 corner-shape:round（保持正圆）')
  assert.match(css, /button\[role="switch"\]\[aria-checked\]:not\(\[data-dshui-ink\]\)\{[^}]*border-radius:999px!important;corner-shape:round!important;/, '本体开关轨道同样显式 corner-shape:round')
  assert.match(css, /button\[role="switch"\]\[aria-checked="true"\]:not\(\[data-dshui-ink\]\)>span\{translate:16px 0;\}/, '本体开关滑块滑到右侧')
  assert.match(css, /button\[role="switch"\]\[aria-checked="true"\]:not\(\[data-dshui-ink\]\)::before\{clip-path:circle\(40px at 26px 50%\)/, '本体开关墨水层铺满')

  // 2) 面板里的开关：role=switch + aria-checked + Ink 结构；文字标签保留
  const box = api.switcher()
  const motion = box.querySelectorAll('[data-motion-toggle]')[0]
  assert.ok(motion)
  assert.equal(motion.getAttribute('role'), 'switch')
  assert.equal(motion.getAttribute('aria-checked'), 'true')
  assert.equal(motion.getAttribute('data-dshui-ink'), 'motion')
  assert.equal(motion.textContent, '动效：开', '文字标签保留（可读性）')
  assert.equal(String(motion.style.getPropertyValue('border') || ''), '0', '面板开关无外框胶囊（与本体开关同为裸开关）')
  assert.equal(motion.getAttribute('data-dshui-active'), null, '裸开关不按激活态分区悬停观感')
  assert.ok(motion.querySelectorAll('.__dshui-ink')[0], '应有墨水轨道')
  assert.ok(motion.querySelectorAll('.__dshui-ink-fill')[0], '应有墨水层')
  const splashBox = motion.querySelectorAll('.__dshui-ink-splash')[0]
  assert.ok(splashBox, '应有墨点容器')
  assert.equal(splashBox.childNodes.length, 3, '应有 3 个墨点')
  assert.ok(motion.querySelectorAll('.__dshui-ink-knob')[0], '应有滑块')
  assert.equal(motion.getAttribute('data-ink-from'), null, '直接打开（未点击）不挂过渡')

  // 3) 点击开关（文档捕获先记旧状态 → 按钮 handler 触发重建）：新开关挂 data-ink-from
  dom.document.dispatchEvent({ type: 'click', target: motion })
  motion._listeners.click[0]({ type: 'click', target: motion, stopPropagation() {} })
  const after = dom.document.getElementById('__dshui-switcher').querySelectorAll('[data-motion-toggle]')[0]
  assert.equal(after.getAttribute('aria-checked'), 'false')
  assert.equal(after.getAttribute('data-ink-from'), 'on', '关：旧状态 on → 播墨色回收')
  assert.equal(api.status().motion.enabled, false)
  dom.document.dispatchEvent({ type: 'click', target: after })
  after._listeners.click[0]({ type: 'click', target: after, stopPropagation() {} })
  const reopened = dom.document.getElementById('__dshui-switcher').querySelectorAll('[data-motion-toggle]')[0]
  assert.equal(reopened.getAttribute('aria-checked'), 'true')
  assert.equal(reopened.getAttribute('data-ink-from'), 'off', '开：旧状态 off → 播墨色漫开 + 墨点')
})

test('v1.2.3-rc.1 轻量模式：手动/低配自动，降级为 90ms 错峰淡入淡出（低帧率不自动降级）', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  assert.equal(api.status().motion.lite, false, '默认非轻量（桩环境拿不到低配特征）')
  assert.equal(api.setMotionLite(true), '轻量模式：开')
  assert.equal(api.status().motion.lite, true)
  assert.equal(api.status().motion.liteReason, 'manual')
  assert.equal(dom.body.classList.contains('__dshui-motion-lite'), true, 'body 应挂轻量类')
  assert.match(api.diagnose(), /轻量模式（手动）/, '诊断应显示轻量模式')
  const css = styleTagOf(dom).textContent
  assert.match(css, /@keyframes __dshui-lite-fade-in\{from\{opacity:0\}to\{opacity:1\}\}/, '轻量淡入关键帧应在')
  assert.match(css, /@keyframes __dshui-lite-fade-out\{from\{opacity:1\}to\{opacity:0\}\}/, '轻量淡出关键帧应在')
  assert.match(
    css,
    /body\.__dshui-motion-lite #__dshui-switcher\.__dshui-enter>\.__dshui-section\{animation:__dshui-lite-fade-in \.3s ease both!important;\}/,
    '轻量模式不删动效：分区改为纯 opacity 淡入',
  )
  assert.match(
    css,
    /body\.__dshui-motion-lite #__dshui-switcher\.__dshui-enter>\.__dshui-section:nth-child\(3\)\{animation-delay:90ms!important;\}/,
    '轻量模式错峰间隔拉长到 90ms',
  )
  assert.match(
    css,
    /body\.__dshui-motion-lite #__dshui-switcher\.__dshui-enter>\.__dshui-section:nth-child\(4\)\{animation-delay:180ms!important;\}/,
    '第三分区 180ms（90ms × 2）',
  )
  assert.match(
    css,
    /body\.__dshui-motion-lite #__dshui-welcome>div:nth-child\(2\)\{animation-delay:90ms!important;\}/,
    '欢迎卡片同样 90ms 错峰淡入',
  )
  assert.match(
    css,
    /body\.__dshui-motion-lite button\[data-dshui-ink\] \.__dshui-ink-fill\{clip-path:none!important;opacity:0;transition:opacity \.28s ease!important;\}/,
    '轻量模式墨滴开关改墨色淡入淡出（无 clip-path）',
  )

  const box = api.switcher()
  assert.equal(box.classList.contains('__dshui-enter'), true, '轻量模式仍挂入场类（CSS 改走错峰淡入）')
  api.switcher() // close
  api.setMotionLite(null)
  assert.equal(api.status().motion.lite, false, '清除手动后回到自动（桩环境非低配）')
  assert.equal(dom.body.classList.contains('__dshui-motion-lite'), false)
  const box2 = api.switcher()
  assert.equal(box2.classList.contains('__dshui-enter'), true, '退出轻量后恢复入场类')

  // 低配设备自动：hardwareConcurrency <= 4
  const low = buildChatDom()
  low.window.navigator = { hardwareConcurrency: 4, deviceMemory: 8 }
  const lowClient = runClient(low)
  await flush()
  assert.equal(lowClient.api.status().motion.lite, true, '4 线程设备自动进轻量模式')
  assert.equal(lowClient.api.status().motion.liteReason, 'device')
  assert.equal(low.body.classList.contains('__dshui-motion-lite'), true)
  const lowBox = lowClient.api.switcher()
  assert.equal(lowBox.classList.contains('__dshui-enter'), true, '低配设备同样走错峰淡入（仍挂入场类）')

  // 运行期低帧率：不再自动切轻量（避免一次卡顿把正常机器的 Ink 动画整场换成淡入）
  const slow = buildChatDom()
  slow.window.localStorage.setItem('__dshui.mode', 'off')
  const slowClient = runClient(slow)
  await flush()
  slowClient.api.setMode('multiply')
  for (let i = 0; i < 12; i++) slow.advance(40)
  assert.equal(slowClient.api.status().motion.lite, false, '低帧率不自动进轻量模式')
  assert.equal(slowClient.api.status().motion.liteReason, '')
  assert.equal(slow.body.classList.contains('__dshui-motion-lite'), false)
})

test('v1.2.3-rc.1 Ink Switch 本体补播：等真实 aria-checked 翻转后才补播（不预播露馅），自动摘除', async () => {
  const dom = buildChatDom()
  const host = dom.document.createElement('button')
  host.type = 'button'
  host.setAttribute('role', 'switch')
  host.setAttribute('aria-checked', 'false')
  host.appendChild(dom.document.createElement('span'))
  dom.body.appendChild(host)

  const { api } = runClient(dom)
  await flush()

  // 本体开关是受控组件：点击后先做异步操作、稍后才把 aria-checked 翻到 true。
  // 点击瞬间不得预播任何动画（否则操作未完成/失败时会「露馅」跳回旧状态）。
  dom.document.dispatchEvent({ type: 'click', target: host })
  dom.advance(200)
  assert.equal(host.getAttribute('data-dshui-ink-pop'), null, '点击后操作完成前不预播')

  // 真实状态翻转的那一帧（属性变更微任务）才补播
  host.setAttribute('aria-checked', 'true')
  dom.flushMutations()
  assert.equal(host.getAttribute('data-dshui-ink-pop'), 'on', 'aria-checked 翻到 true 时当帧补播 pop=on')
  dom.advance(950)
  assert.equal(host.getAttribute('data-dshui-ink-pop'), null, '补播结束自动摘除瞬时属性')

  // 同值写入不重播
  host.setAttribute('aria-checked', 'true')
  dom.flushMutations()
  assert.equal(host.getAttribute('data-dshui-ink-pop'), null, 'aria-checked 值未变不重播')

  // 关闭方向：翻到 false → pop=off（只补墨色收回 + 滑块压扁，墨点只随打开出现）
  host.setAttribute('aria-checked', 'false')
  dom.flushMutations()
  assert.equal(host.getAttribute('data-dshui-ink-pop'), 'off', '关闭方向补播 pop=off')
  dom.advance(950)

  // 轻量模式：不补播（只保留墨色淡入淡出）
  api.setMotionLite(true)
  host.setAttribute('aria-checked', 'true')
  dom.flushMutations()
  assert.equal(host.getAttribute('data-dshui-ink-pop'), null, '轻量模式下本体开关不挂 pop')
  api.setMotionLite(null)

  // 动效总开关关闭：不补播
  api.setMotion(false)
  host.setAttribute('aria-checked', 'false')
  dom.flushMutations()
  assert.equal(host.getAttribute('data-dshui-ink-pop'), null, '动效关闭时不挂 pop')
})


test('v1.2.3-rc.1 面板开关：点击先变浅保持旧状态，设置落定后才取消浅色并换样式', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  const box = api.switcher()
  const toggle = box.querySelector('[data-motion-toggle]')
  assert.equal(toggle.getAttribute('aria-checked'), 'true')

  // 1) 点击：文档捕获先记旧状态，随后按钮 handler 同步改设置并重建面板
  dom.document.dispatchEvent({ type: 'click', target: toggle })
  toggle._listeners.click[0]({ type: 'click', target: toggle, stopPropagation() {} })
  const after = dom.document.getElementById('__dshui-switcher').querySelector('[data-motion-toggle]')
  assert.equal(after.getAttribute('aria-checked'), 'false', '设置已更改（新状态）')
  assert.equal(after.getAttribute('data-ink-from'), 'on', '旧状态 on：待播墨色收回')
  assert.equal(after.getAttribute('data-ink-wait'), '1', '新节点先进入等待态：外观冻结在旧状态并变浅')
  assert.equal(after.textContent, '动效：开', '等待期文字标签也保持旧状态，避免文字先变')

  // 等待态的 CSS：轨道 opacity .5（对齐官方 disabled 观感）+ 旧状态冻结
  const css = styleTagOf(dom).textContent
  assert.ok(
    css.includes('body button[role="switch"][data-dshui-ink][data-ink-wait] .__dshui-ink{opacity:.5;}'),
    '等待态轨道变浅（对齐官方 disabled opacity .5）',
  )
  assert.ok(
    css.includes('[data-ink-wait][data-ink-from="on"] .__dshui-ink-fill{clip-path:circle(40px at 26px 50%)!important;opacity:1!important;}'),
    '等待态冻结在旧状态 on（墨色铺满）',
  )
  assert.ok(
    css.includes('[data-ink-wait][data-ink-from="off"] .__dshui-ink-fill{clip-path:circle(0px at 10px 50%)!important;opacity:0!important;}'),
    '等待态冻结在旧状态 off（墨色未出）',
  )

  // 2) 等待期未到：仍是变浅状态
  dom.advance(100)
  assert.equal(after.getAttribute('data-ink-wait'), '1', '160ms 等待未到，保持变浅')

  // 3) 等待结束：取消浅色（摘掉 data-ink-wait），进入新状态的墨滴动画
  dom.advance(100)
  assert.equal(after.getAttribute('data-ink-wait'), null, '等待结束后取消浅色')
  assert.equal(after.textContent, '动效：关', '取消浅色时才换成新状态标签')
  assert.equal(after.getAttribute('data-ink-from'), 'on', '兜底路径仍保留 data-ink-from 供 CSS 动画接管')
  assert.equal(api.status().motion.enabled, false, '设置生效')

  // 4) 反向（关→开）同样走一遍：旧状态 off → 等待 → 取消浅色
  dom.document.dispatchEvent({ type: 'click', target: after })
  after._listeners.click[0]({ type: 'click', target: after, stopPropagation() {} })
  const back = dom.document.getElementById('__dshui-switcher').querySelector('[data-motion-toggle]')
  assert.equal(back.getAttribute('aria-checked'), 'true')
  assert.equal(back.getAttribute('data-ink-from'), 'off')
  assert.equal(back.getAttribute('data-ink-wait'), '1', '开方向同样先变浅等待')
  assert.equal(back.textContent, '动效：关', '开方向的等待期标签仍为旧状态')
  dom.advance(200)
  assert.equal(back.getAttribute('data-ink-wait'), null, '等待结束后恢复新状态外观')
  assert.equal(back.textContent, '动效：开', '等待结束后标签切到新状态')
})

test('v1.2.3-rc.1 面板开关等待态：系统减弱动态下不等待，直接落到新状态', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  const mq = dom.window.matchMedia('(prefers-reduced-motion: reduce)')
  mq.matches = true
  mq.dispatchChange()
  assert.equal(api.status().motion.reduced, true)

  const box = api.switcher()
  const toggle = box.querySelector('[data-motion-toggle]')
  dom.document.dispatchEvent({ type: 'click', target: toggle })
  toggle._listeners.click[0]({ type: 'click', target: toggle, stopPropagation() {} })
  const after = dom.document.getElementById('__dshui-switcher').querySelector('[data-motion-toggle]')
  assert.equal(after.getAttribute('aria-checked'), 'false')
  assert.equal(after.getAttribute('data-ink-wait'), null, '减弱动态下不加等待态')
})

test('v1.2.3-rc.1 毛玻璃开关：卡片→气泡→代码块→面板四组 120ms 错峰，单组仍是 420ms', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')

  // 淡入起点：卡片从原生白底起步、气泡与代码块不透明（100%）、面板不透明玻璃（1）/零模糊
  const startAlpha = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-alpha'))
  assert.ok(startAlpha > 0.7, '卡片淡入从原生白底起步，实际 ' + startAlpha)
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-bubble-mix'), '100%', '气泡淡入从原生不透明起步')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-chat-mix'), '100%', '代码块淡入从原生不透明起步')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-center'), '1', '面板淡入从全不透明玻璃起步')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-blur'), '0px', '面板模糊从 0 起步')

  // 200ms：卡片已明显起步，气泡才开始，代码块（240ms 起）与面板（360ms 起）还没动
  dom.advance(200)
  const a1 = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-alpha'))
  const mix1 = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-bubble-mix'))
  const cardP = (startAlpha - a1) / (startAlpha - 0.4)
  const bubbleP = (100 - mix1) / 65
  assert.ok(cardP > 0.6, '200ms 卡片已明显变透（实际进度 ' + cardP.toFixed(2) + '）')
  assert.ok(bubbleP > 0.1 && bubbleP < cardP, '200ms 气泡晚 120ms 起步，进度落后卡片')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-chat-mix'), '100%', '200ms 代码块（晚 240ms）还没开始')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-center'), '1', '200ms 面板（晚 360ms）还没开始')

  // 360ms：四组全部动起来且依次落后（卡片 > 气泡 > 代码块 > 面板）
  dom.advance(160)
  const a2 = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-alpha'))
  const mix2 = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-bubble-mix'))
  const chat2 = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-chat-mix'))
  const pc2 = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-panel-center'))
  const cardP2 = (startAlpha - a2) / (startAlpha - 0.4)
  const bubbleP2 = (100 - mix2) / 65
  const chatP2 = (100 - chat2) / 65
  const panelP2 = (1 - pc2) / (1 - 0.83)
  assert.ok(
    cardP2 > bubbleP2 && bubbleP2 > chatP2 && chatP2 > panelP2,
    '四组依次错峰：卡片 ' + cardP2.toFixed(2) + ' > 气泡 ' + bubbleP2.toFixed(2) + ' > 代码块 ' + chatP2.toFixed(2) + ' > 面板 ' + panelP2.toFixed(2),
  )
  assert.ok(chatP2 > 0.2, '360ms 代码块已明显起步')
  assert.ok(panelP2 < 0.5, '360ms 面板才刚起步')

  // 420ms：卡片这一组已走完（单组时长回退为原版 420ms，不再拉长）；后面的组仍在路上
  dom.advance(60)
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-alpha'), '0.4', '420ms 卡片组已到目标（单组时长 420ms）')
  assert.ok(parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-bubble-mix')) > 35, '420ms 气泡还没走完（晚 120ms 起步）')
  assert.ok(parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-chat-mix')) > 35, '420ms 代码块还在中段（晚 240ms 起步）')
  assert.ok(parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-panel-center')) > 0.83, '420ms 面板还在中段（晚 360ms 起步）')
  assert.equal(api.status().transition.frostAnimating, true, '420ms 整体仍在过渡（总时长 780ms）')

  // 720ms：面板组还差最后一点，整体计时仍在跑
  dom.advance(300)
  assert.equal(api.status().transition.frostAnimating, true, '720ms 仍在过渡（总时长 420 + 120×3 = 780ms）')

  // 820ms：全部收尾到目标值
  dom.advance(100)
  assert.equal(api.status().transition.frostAnimating, false)
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-alpha'), '0.4')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-bubble-mix'), '35%')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-chat-mix'), '35%')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-center'), '0.83')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-blur'), '20px')

  // 关闭：同样四组依次错峰退出，最后才摘类清变量
  api.setFrostEnabled(false)
  dom.advance(200)
  assert.equal(dom.body.classList.contains('__dshui-frost'), true, '淡出期间毛玻璃类仍在')
  const a3 = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-alpha'))
  const mix3 = parseFloat(dom.body.style.getPropertyValue('--dsniang-frost-bubble-mix'))
  assert.ok(a3 > 0.6, '淡出 200ms 卡片已向原生白底回升')
  assert.ok(mix3 > 35 && mix3 < 100, '淡出 200ms 气泡已向不透明回升')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-chat-mix'), '35%', '淡出 200ms 代码块（晚 240ms）还保持玻璃态，没开始退')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-center'), '0.83', '淡出 200ms 面板（晚 360ms）还保持玻璃态，没开始退')
  dom.advance(600)
  assert.equal(dom.body.classList.contains('__dshui-frost'), false, '淡出完成摘类')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-alpha'), '', '变量清空')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-chat-mix'), '', '代码块变量清空')
  assert.equal(dom.body.style.getPropertyValue('--dsniang-frost-panel-blur'), '', '面板模糊变量清空')
  assert.equal(api.status().transition.frostAnimating, false)
})


test('v1.2.3-rc.1 思维链展开/收起：参考 ChatReasoning 410ms 高度展开 + 175ms 箭头旋转', async () => {
  const dom = buildChatDom()
  const root = dom.document.createElement('div')
  root.setAttribute('data-step-process', '')
  const btn = dom.document.createElement('button')
  btn.type = 'button'
  btn.setAttribute('aria-expanded', 'false')
  btn.setAttribute('aria-controls', 'think-body-1')
  btn.setAttribute('data-process-activity', 'thinking')
  const chevron = dom.document.createElement('span')
  chevron.setAttribute('data-step-process-chevron', '')
  btn.appendChild(chevron)
  const bodyEl = dom.document.createElement('div')
  bodyEl.id = 'think-body-1'
  bodyEl.setAttribute('data-step-process-body', '')
  bodyEl.setAttribute('hidden', '')
  bodyEl._rect = { top: 0, left: 0, right: 400, bottom: 240, width: 400, height: 240 }
  bodyEl.offsetHeight = 240
  bodyEl.scrollHeight = 240
  const content = dom.document.createElement('div')
  content.setAttribute('data-step-process-content', '')
  const row = dom.document.createElement('div')
  row.setAttribute('data-variant', 'think')
  row.textContent = 'step one'
  content.appendChild(row)
  bodyEl.appendChild(content)
  root.appendChild(btn)
  root.appendChild(bodyEl)
  dom.panel.appendChild(root)

  // 模拟 React：点击按钮翻 aria-expanded + hidden（真实应用由 DSH 同步完成）
  let toggles = 0
  btn.click = () => {
    toggles++
    const next = btn.getAttribute('aria-expanded') !== 'true'
    btn.setAttribute('aria-expanded', next ? 'true' : 'false')
    if (next) bodyEl.removeAttribute('hidden')
    else bodyEl.setAttribute('hidden', '')
  }
  const fakeAnimate = (el) => {
    const calls = []
    el.animate = (frames, options) => {
      const anim = {
        frames,
        options,
        onfinish: null,
        cancelled: false,
        cancel() { this.cancelled = true },
        finish() { if (this.onfinish) this.onfinish() },
      }
      calls.push(anim)
      return anim
    }
    return calls
  }
  const bodyAnims = fakeAnimate(bodyEl)
  const chevAnims = fakeAnimate(chevron)

  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900)
  assert.ok(dom.body.classList.contains('__dshui-aireplyfx'), 'AI 思考过程视效类应在')

  const makeClick = (defaultPrevented) => ({
    type: 'click',
    target: btn,
    defaultPrevented,
    preventDefault() { this.defaultPrevented = true },
    stopPropagation() {},
    stopImmediatePropagation() {},
  })

  // --- 展开 ---
  const ev1 = makeClick(undefined)
  dom.document.dispatchEvent(ev1)
  assert.equal(ev1.defaultPrevented, true, '展开点击被接管（不让 DSH 瞬开）')
  assert.equal(bodyEl.hasAttribute('hidden'), false, '量高度期间临时去掉 hidden')
  assert.equal(btn.getAttribute('aria-expanded'), 'false', '动画结束前不提前翻状态')
  assert.equal(bodyAnims.length, 1, '内容高度动画已创建')
  assert.equal(JSON.stringify(bodyAnims[0].frames), JSON.stringify([{ height: '0px' }, { height: '240px' }]), '从 0 展开到内容高度')
  assert.equal(bodyAnims[0].options.duration, 410, '时长 410ms（参考 --duration-medium）')
  assert.equal(bodyAnims[0].options.easing, 'cubic-bezier(.24,1,.4,1)', '缓动 cubic-bezier(.24,1,.4,1)')
  assert.equal(chevAnims.length, 1, '箭头旋转动画已创建')
  assert.equal(chevAnims[0].frames[1].transform, 'rotate(180deg)')
  assert.equal(chevAnims[0].options.duration, 175, '箭头 175ms（参考 --duration-fast）')
  assert.equal(chevAnims[0].options.easing, 'cubic-bezier(.24,1,.4,1)')

  // 动画完成 → 合成点击让 React 翻到 open；内联样式还原
  bodyAnims[0].finish()
  assert.equal(toggles, 1, '动画结束才让 React 落定展开')
  assert.equal(btn.getAttribute('aria-expanded'), 'true')
  assert.equal(bodyEl.style.getPropertyValue('height'), '', '内联高度还原')
  assert.equal(bodyEl.style.getPropertyValue('overflow'), '', '内联 overflow 还原')

  // --- 收起 ---
  const ev2 = makeClick(undefined)
  dom.document.dispatchEvent(ev2)
  assert.equal(ev2.defaultPrevented, true, '收起点击被接管（不让 DSH 瞬收）')
  const colAnim = bodyAnims[bodyAnims.length - 1]
  assert.equal(JSON.stringify(colAnim.frames), JSON.stringify([{ height: '240px' }, { height: '0px' }]), '从内容高度收到 0')
  assert.equal(colAnim.options.duration, 410)
  assert.equal(bodyEl.hasAttribute('hidden'), false, '收起动画结束前 Body 仍可见')
  assert.equal(btn.getAttribute('aria-expanded'), 'true', '收起动画结束前不翻状态')
  colAnim.finish()
  assert.equal(toggles, 2)
  assert.equal(btn.getAttribute('aria-expanded'), 'false')
  assert.equal(bodyEl.hasAttribute('hidden'), true, '动画结束才交回 React 加 hidden')
  assert.equal(bodyEl.style.getPropertyValue('height'), '', '收起后内联高度也还原')

  // --- 中途再点一下：取消动画并回到原状态，不触发 React 切换 ---
  const beforeToggles = toggles
  dom.document.dispatchEvent(makeClick(undefined))
  const midAnim = bodyAnims[bodyAnims.length - 1]
  assert.equal(midAnim.cancelled, false)
  dom.document.dispatchEvent(makeClick(undefined))
  assert.equal(midAnim.cancelled, true, '第二次点击取消进行中的动画')
  assert.equal(bodyEl.hasAttribute('hidden'), true, '展开中途取消：回到收起态（hidden 加回）')
  assert.equal(toggles, beforeToggles, '取消动画不触发 React 切换')

  // --- 轻量模式：不接管点击（放行原生） ---
  const beforeAnims = bodyAnims.length
  api.setMotionLite(true)
  const evLite = makeClick(undefined)
  dom.document.dispatchEvent(evLite)
  assert.equal(evLite.defaultPrevented, undefined, '轻量模式不接管思维链展开')
  assert.equal(bodyAnims.length, beforeAnims, '轻量模式不创建动画')
  api.setMotionLite(null)

  // --- 关闭「AI 思考过程视效」：不接管点击 ---
  api.setAiReplyFx(false)
  assert.equal(dom.body.classList.contains('__dshui-aireplyfx'), false)
  const evOff = makeClick(undefined)
  dom.document.dispatchEvent(evOff)
  assert.equal(evOff.defaultPrevented, undefined, '未开启 AI 思考过程视效时不接管')
  assert.equal(bodyAnims.length, beforeAnims, '未开启时不创建动画')
})


test('v1.2.3-rc.1 思维链 Think 行（ReasoningRow）：展开/收起 410ms 高度动画，逐行动画不变', async () => {
  const dom = buildChatDom()
  const root = dom.document.createElement('div')
  root.setAttribute('data-variant', 'think')
  const disclosure = dom.document.createElement('div')
  disclosure.setAttribute('data-open', '')
  const header = dom.document.createElement('div')
  header.setAttribute('data-disclosure-header', '')
  const row = dom.document.createElement('div')
  row.setAttribute('data-disclosure-row', '')
  row.setAttribute('data-expandable', '')
  row.setAttribute('role', 'button')
  row.setAttribute('aria-expanded', 'false')
  const leading = dom.document.createElement('span')
  const title = dom.document.createElement('span')
  title.textContent = 'Think'
  row.appendChild(leading)
  row.appendChild(title)
  header.appendChild(row)
  disclosure.appendChild(header)
  root.appendChild(disclosure)
  dom.panel.appendChild(root)

  const bodyAnims = []
  // 模拟 React：点击 Think 行 → 切 aria-expanded / data-open / data-expanded，挂载或卸载 thinkBody
  const makeBody = () => {
    const el = dom.document.createElement('div')
    el.className = 'VJlF5q_thinkBody'
    el.offsetHeight = 180
    el.scrollHeight = 180
    el._rect = { top: 0, left: 0, right: 400, bottom: 180, width: 400, height: 180 }
    el.animate = (frames, options) => {
      const anim = { frames, options, onfinish: null, cancelled: false, cancel() { this.cancelled = true }, finish() { if (this.onfinish) this.onfinish() } }
      bodyAnims.push(anim)
      return anim
    }
    return el
  }
  const toggleThink = () => {
    const next = row.getAttribute('aria-expanded') !== 'true'
    row.setAttribute('aria-expanded', next ? 'true' : 'false')
    if (next) {
      root.setAttribute('data-expanded', '')
      disclosure.setAttribute('data-open', '')
      disclosure.appendChild(makeBody())
    } else {
      root.removeAttribute('data-expanded')
      disclosure.removeAttribute('data-open')
      const old = disclosure.querySelectorAll('[class*="thinkBody"]')[0]
      if (old) disclosure.removeChild(old)
    }
  }
  row.click = toggleThink

  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900)
  assert.ok(dom.body.classList.contains('__dshui-aireplyfx'))

  const makeClick = () => ({
    type: 'click',
    target: row,
    defaultPrevented: undefined,
    preventDefault() { this.defaultPrevented = true },
    stopPropagation() {},
    stopImmediatePropagation() {},
  })

  // --- 展开：放行 React 挂载 thinkBody，下一帧绘制前从 0 高度撑开 ---
  const ev1 = makeClick()
  dom.document.dispatchEvent(ev1)
  assert.equal(ev1.defaultPrevented, undefined, '展开不拦截原生事件，让 React 挂载内容')
  toggleThink() // React 同步提交
  const body = disclosure.querySelectorAll('[class*="thinkBody"]')[0]
  assert.ok(body, 'thinkBody 已挂载')
  dom.advance(16) // rAF 执行：在绘制前建动画
  assert.equal(bodyAnims.length, 1, '展开高度动画已创建')
  assert.equal(JSON.stringify(bodyAnims[0].frames), JSON.stringify([{ height: '0px' }, { height: '180px' }]), '从 0 撑到内容高度')
  assert.equal(bodyAnims[0].options.duration, 410, '时长 410ms')
  assert.equal(bodyAnims[0].options.easing, 'cubic-bezier(.24,1,.4,1)', '缓动同参考 --ease-standard')
  assert.equal(body.style.getPropertyValue('overflow'), 'hidden', '动画期间裁剪溢出')
  bodyAnims[0].finish()
  assert.equal(body.style.getPropertyValue('height'), '', '结束后内联高度还原')
  assert.equal(body.style.getPropertyValue('overflow'), '', '结束后内联 overflow 还原')

  // --- 收起：拦截点击，从内容高度收到 0，动画结束再交回 React 卸载 ---
  const ev2 = makeClick()
  dom.document.dispatchEvent(ev2)
  assert.equal(ev2.defaultPrevented, true, '收起拦截原生点击')
  assert.equal(row.getAttribute('aria-expanded'), 'true', '收起动画结束前不翻状态')
  assert.equal(bodyAnims.length, 2, '收起高度动画已创建')
  assert.equal(JSON.stringify(bodyAnims[1].frames), JSON.stringify([{ height: '180px' }, { height: '0px' }]), '从内容高度收到 0')
  assert.equal(bodyAnims[1].options.duration, 410)
  bodyAnims[1].finish()
  assert.equal(row.getAttribute('aria-expanded'), 'false', '动画结束才让 React 收起')
  assert.equal(root.getAttribute('data-expanded'), null, '收起后移除 data-expanded')

  // --- 收起动画中途再点一下：取消动画，保持展开 ---
  dom.document.dispatchEvent(makeClick())
  toggleThink() // 展开（此次展开后的动画不需要；直接模拟已展开）
  dom.advance(16)
  const beforeCollapse = bodyAnims.length
  dom.document.dispatchEvent(makeClick()) // 开始收起
  const collapseAnim = bodyAnims[beforeCollapse]
  assert.ok(collapseAnim, '收起动画已开始')
  dom.document.dispatchEvent(makeClick()) // 中途再点：取消
  assert.equal(collapseAnim.cancelled, true, '第二次点击取消收起动画')
  assert.equal(row.getAttribute('aria-expanded'), 'true', '取消后仍保持展开')

  // --- 轻量模式 / 关闭 AI 思考过程视效：不接管 ---
  api.setMotionLite(true)
  const evLite = makeClick()
  dom.document.dispatchEvent(evLite)
  assert.equal(evLite.defaultPrevented, undefined, '轻量模式不接管 Think 行点击')
  api.setMotionLite(null)
  api.setAiReplyFx(false)
  const evOff = makeClick()
  dom.document.dispatchEvent(evOff)
  assert.equal(evOff.defaultPrevented, undefined, '关闭 AI 思考过程视效后不接管')
})


test('v1.2.3-rc.1 分段控件：整块为一个两态开关，点任一边/空白都切换，透镜按槽位滑动，关闭态隐藏开屏分区', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  const css = styleTagOf(dom).textContent
  assert.ok(css.includes('.__dshui-seg{position:relative;display:inline-flex'), '分段容器样式应在')
  assert.ok(css.includes('.__dshui-seg-lens{position:absolute;left:2px;top:2px;z-index:0;'), '透镜应改用百分比宽度 + 槽位定位')
  assert.ok(css.includes('button.__dshui-seg-btn{z-index:1;flex:1 1 0;'), '分段按钮应透明等宽、高亮由透镜负责')
  assert.ok(css.includes('@keyframes __dshui-pick-arrive'), '壁纸选中落位关键帧应在')

  let box = api.switcher()
  let groupRow = box.querySelector('[data-seg-group="modeGroup"]')
  assert.ok(groupRow && groupRow.className.includes('__dshui-seg'), '关闭|静态 应包在分段容器里')
  let lens = groupRow.querySelector('.__dshui-seg-lens')
  assert.ok(lens, '应有透镜元素')
  assert.ok(lens.classList.contains('__dshui-seg-lens-ready'), '首次摆放后透镜应可见')
  // 关闭模式下整张 #__dshui-style 会被摘掉：轨道底色与透镜必须内联自带，否则激活项变成无底白字
  const lensCss = lens.style.cssText
  assert.ok(lensCss.includes('position:absolute') && lensCss.includes('width:calc(50% - 3px)') && lensCss.includes('height:calc(100% - 4px)'), '透镜地基样式（定位/尺寸）必须内联')
  assert.match(lensCss, /background:#[0-9a-f]{6}/, '透镜底色必须内联（不依赖外部样式表与主题变量）')
  assert.ok(groupRow.style.cssText.includes('background:') && groupRow.style.cssText.includes('position:relative'), '分段轨道底色与定位必须内联')
  let active = groupRow.querySelector('[data-dshui-seg-active="1"]')
  assert.ok(active, '应有一个选中项')
  const firstKey = active.getAttribute('data-mode-group')
  assert.ok(active.style.cssText.includes('z-index:1'), '激活按钮需内联层级压在透镜之上')
  assert.equal(lens.style.transform, firstKey === 'off' ? 'translateX(0px)' : 'translateX(calc(100% + 2px))', '透镜位置与选中槽位一致')

  // 1) 点击「当前选中的那一项」：也应切到另一个模式（不是按点击侧选择）
  active._listeners.click[0]({ type: 'click', target: active, stopPropagation() {} })
  box = dom.document.getElementById('__dshui-switcher')
  groupRow = box.querySelector('[data-seg-group="modeGroup"]')
  active = groupRow.querySelector('[data-dshui-seg-active="1"]')
  const secondKey = active.getAttribute('data-mode-group')
  assert.notEqual(secondKey, firstKey, '点当前选中项也切到另一个模式')
  assert.equal(
    groupRow.querySelector('.__dshui-seg-lens').style.transform,
    secondKey === 'off' ? 'translateX(0px)' : 'translateX(calc(100% + 2px))',
    '重建后透镜跟到新槽位（不依赖像素测量）',
  )

  // 2) 点控件容器本身（留白 / 轨道）：同样切换
  groupRow._listeners.click[0]({ type: 'click', stopPropagation() {} })
  box = dom.document.getElementById('__dshui-switcher')
  groupRow = box.querySelector('[data-seg-group="modeGroup"]')
  active = groupRow.querySelector('[data-dshui-seg-active="1"]')
  const thirdKey = active.getAttribute('data-mode-group')
  assert.notEqual(thirdKey, secondKey, '点控件任意位置也切到另一个模式')

  // 3) 关闭状态：只剩「模式与壁纸」区 + 提示；开屏与系统 / 毛玻璃与对话视效都隐藏
  if (thirdKey !== 'off') {
    active._listeners.click[0]({ type: 'click', target: active, stopPropagation() {} })
    box = dom.document.getElementById('__dshui-switcher')
  }
  assert.ok(box.querySelector('[data-section="mode"]'), '关闭状态应保留模式与壁纸区（用于再次开启）')
  const offRow = box.querySelector('[data-seg-group="modeGroup"]')
  const offLens = offRow && offRow.querySelector('.__dshui-seg-lens')
  assert.ok(offLens && offLens.style.cssText.includes('position:absolute') && /background:#[0-9a-f]{6}/.test(offLens.style.cssText), '无样式表时关闭态透镜仍须可见（内联兜底）')
  const offActive = offRow && offRow.querySelector('[data-dshui-seg-active="1"]')
  assert.ok(offActive && /color:#fff/.test(offActive.style.cssText) && offRow.style.cssText.includes('background:'), '关闭态激活项为白字且轨道/透镜内联底色托底')
  assert.equal(box.querySelector('[data-section="system"]'), null, '关闭状态必须隐藏「开屏与系统」框')
  assert.equal(box.querySelector('[data-section="frost"]'), null, '关闭状态不显示毛玻璃与对话视效区')
  assert.match(box.textContent, /当前为关闭状态/, '底部提示仍在')

  // 4) 再点关闭态控件任意位置 → 回静态；开屏与系统区回来，纹理|背景 也是整块两态开关
  groupRow = box.querySelector('[data-seg-group="modeGroup"]')
  groupRow._listeners.click[0]({ type: 'click', stopPropagation() {} })
  box = dom.document.getElementById('__dshui-switcher')
  assert.equal(box.querySelector('[data-dshui-seg-active="1"]').getAttribute('data-mode-group'), 'static')
  assert.ok(box.querySelector('[data-section="system"]'), '静态模式开屏与系统区应回来')
  assert.ok(box.querySelector('[data-section="frost"]'), '静态模式毛玻璃与对话视效区应在')
  let modeRow = box.querySelector('[data-seg-group="mode"]')
  assert.ok(modeRow && modeRow.querySelector('.__dshui-seg-lens'), '纹理|背景 也应是带透镜的分段组')
  let modeActive = modeRow.querySelector('[data-dshui-seg-active="1"]')
  const modeBefore = modeActive.getAttribute('data-mode-button')
  assert.ok(modeBefore === 'multiply' || modeBefore === 'backdrop')
  // 点当前选中的「纹理/背景」→ 切到另一个模式
  modeActive._listeners.click[0]({ type: 'click', target: modeActive, stopPropagation() {} })
  box = dom.document.getElementById('__dshui-switcher')
  modeRow = box.querySelector('[data-seg-group="mode"]')
  modeActive = modeRow.querySelector('[data-dshui-seg-active="1"]')
  const modeAfter = modeActive.getAttribute('data-mode-button')
  assert.notEqual(modeAfter, modeBefore, '纹理|背景 点当前选中项也切到另一个模式')
  assert.equal(api.status().mode, modeAfter, '切换结果同步到实际模式')
  assert.equal(
    modeRow.querySelector('.__dshui-seg-lens').style.transform,
    modeAfter === 'multiply' ? 'translateX(0px)' : 'translateX(calc(100% + 2px))',
    '纹理|背景 透镜同步到新槽位',
  )
  assert.equal(modeActive.getAttribute('data-dshui-active'), '1', '选中态仍带 data-dshui-active（沿用面板激活语义）')
})

test('v1.2.3-rc.1 滑块反馈：轨道填充变量随值更新，thumb/数值标签反馈样式在位', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900)
  const box = api.switcher()
  const slider = box.querySelector('[data-opacity-slider]')
  assert.ok(slider, '应有浓度滑块')
  assert.ok(slider.classList.contains('__dshui-slider'), '滑块应带 __dshui-slider 类')
  const initialPct = (Number(slider.value) * 100).toFixed(2) + '%'
  assert.equal(slider.style.getPropertyValue('--dshui-slider-fill'), initialPct, '初始填充进度应与数值一致')
  assert.ok(box.querySelector('.__dshui-slider-out'), '数值标签应带 __dshui-slider-out 类')
  assert.equal(slider.parentNode.className, '__dshui-slider-row', '滑块应在 __dshui-slider-row 行内')

  slider.value = '0.4'
  slider._listeners.input[0]({ type: 'input', target: slider, stopPropagation() {} })
  assert.equal(slider.style.getPropertyValue('--dshui-slider-fill'), '40.00%', '拖动后填充进度应跟值更新')

  const css = styleTagOf(dom).textContent
  assert.ok(css.includes('input.__dshui-slider:active::-webkit-slider-thumb{transform:scale(1.3,1.08);'), '拖动时 thumb 应横向拉伸')
  assert.ok(css.includes('.__dshui-slider-row:has(input.__dshui-slider:active) .__dshui-slider-out{transform:translateY(-3px) scale(1.08);'), '拖动时数值标签应上浮')
})

test('v1.2.3-rc.1 复制按钮：点击按压，状态切到「已复制」后才播成功环', async () => {
  const dom = buildChatDom()
  runClient(dom)
  await flush()
  const banner = dom.document.createElement('div')
  banner.setAttribute('data-code-block-banner', '')
  const btn = dom.document.createElement('button')
  btn.type = 'button'
  btn.setAttribute('aria-label', '复制')
  btn.textContent = '复制'
  const anims = []
  btn.animate = (frames, options) => {
    anims.push({ frames, options })
    return { cancel() {}, onfinish: null }
  }
  banner.appendChild(btn)
  dom.body.appendChild(banner)

  dom.document.dispatchEvent({ type: 'click', target: btn })
  assert.equal(anims.length, 1, '点击时先播按压回弹')
  assert.equal(dom.document.querySelectorAll('.__dshui-ripple').length, 0, '还没复制完成时不出成功环')

  // 模拟 DSH 复制完成：aria-label / 文案翻转 → 观察器触发成功反馈
  btn.setAttribute('aria-label', '已复制')
  btn.textContent = '已复制'
  dom.flushMutations()
  const rings = dom.document.querySelectorAll('.__dshui-ripple')
  assert.equal(rings.length, 1, '状态切换后播一次成功环')
  assert.ok(String(rings[0].style.cssText).includes('var(--dsw-alias-state-success-primary,#01a241)'), '成功环用成功色')
  assert.equal(anims.length, 2, '成功后按钮再弹一下')
  dom.advance(1200)
  assert.equal(dom.document.querySelectorAll('.__dshui-ripple').length, 0, '成功环结束自动清理')
})

test('v1.2.3-rc.1 步骤推进：活动图标在 data-process-activity 变化时弹起', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  api.setMode('multiply')
  dom.advance(900)
  assert.ok(dom.body.classList.contains('__dshui-aireplyfx'), 'AI 思考过程视效类应在')

  const btn = dom.document.createElement('button')
  btn.setAttribute('data-process-activity', 'thinking')
  const icon = dom.document.createElement('span')
  icon.setAttribute('data-step-process-icon', '')
  btn.appendChild(icon)
  dom.body.appendChild(btn)

  // 无 WAAPI：退化为 CSS 动画类，超时自动摘除
  btn.setAttribute('data-process-activity', 'tool')
  dom.flushMutations()
  assert.ok(icon.classList.contains('__dshui-step-pop'), '活动变化时节点弹起')
  dom.advance(520)
  assert.equal(icon.classList.contains('__dshui-step-pop'), false, '弹起类自动摘除')

  // WAAPI：优先用 animate（450ms 弹簧）
  const calls = []
  icon.animate = (frames, options) => {
    calls.push({ frames, options })
    return { cancel() {} }
  }
  btn.setAttribute('data-process-activity', 'thinking')
  dom.flushMutations()
  assert.equal(calls.length, 1, 'WAAPI 弹起动画已创建')
  assert.equal(calls[0].options.duration, 450, '弹起时长 450ms')
  assert.equal(calls[0].options.easing, 'cubic-bezier(.3,1.45,.5,1)', '弹簧曲线')
})

test('v1.2.3-rc.1 开屏对比度档位：默认 100%，可拖到 0%（透明）与 200%（完全有色），旧档位存档自动迁移', async () => {
  // 1) 旧版存档（虎鲸 2.2 / 字体 0.35）→ 新档位 1 / 1（默认外观不变）
  const legacy = buildChatDom()
  legacy.window.localStorage.setItem('__dshui.splash.v1', JSON.stringify({ enabled: true, contrast: 2.2, fontContrast: 0.35 }))
  const L = runClient(legacy, { splash: true })
  await flush()
  assert.equal(L.api.status().splash.contrast, 1, '旧 2.2 → 新档位 1（100%）')
  assert.equal(L.api.status().splash.fontContrast, 1, '旧 0.35 → 新档位 1（100%）')

  // 2) 默认 100%；可到 0% 与 200%；存档带 levels 标记
  const dom = buildChatDom()
  const { api } = runClient(dom, { splash: true })
  await flush()
  assert.equal(splashCfgOf(dom).contrast, 1)
  assert.equal(splashCfgOf(dom).fontContrast, 1)
  assert.equal(api.splash.setContrast(0), 0, '虎鲸可拖到 0%（透明）')
  assert.equal(api.splash.setContrast(2), 2, '虎鲸可拖到 200%（完全不透明、去灰阶）')
  assert.equal(api.splash.setFontContrast(0), 0, '字体可拖到 0%（透明）')
  assert.equal(api.splash.setFontContrast(2), 2, '字体可拖到 200%（完全不透明 + 对比增强）')
  const saved = JSON.parse(dom.window.localStorage.getItem('__dshui.splash.v1'))
  assert.equal(saved.levels, 2, '新存档应带档位 schema 标记')
  assert.equal(saved.contrast, 2)
  assert.equal(saved.fontContrast, 2)
  assert.equal(api.status().splash.contrast, 2)
  assert.equal(api.status().splash.fontContrast, 2)

  // 3) 重新加载：新档位原样恢复
  const dom2 = buildChatDom()
  dom2.window.localStorage.setItem('__dshui.splash.v1', JSON.stringify(saved))
  const R = runClient(dom2, { splash: true })
  await flush()
  assert.equal(R.api.status().splash.contrast, 2)
  assert.equal(R.api.status().splash.fontContrast, 2)

  // 4) 开屏页映射公式：100% 保持旧默认外观；0% 透明；200% 完全有色
  const fs = await import('node:fs')
  const html = fs.readFileSync(new URL('../assets/splash.html', import.meta.url), 'utf8')
  assert.ok(html.includes('var whaleBase = Math.min(1, base * LEGACY_WHALE_DEFAULT);'), '虎鲸 100% 基准 = 旧默认 base × 2.2')
  assert.ok(html.includes('var whaleOpacity = whaleLevel <= 1 ? whaleBase * whaleLevel : whaleBase + (1 - whaleBase) * (whaleLevel - 1);'), '虎鲸 0→1 线性到旧默认，1→2 渐变到完全不透明')
  assert.ok(html.includes('var whaleGray = whaleLevel <= 1 ? 1 : Math.max(0, 1 - (whaleLevel - 1));'), '虎鲸 100% 后逐步去灰阶，200% 完全有色')
  assert.ok(html.includes('var wmOpacity = fontLevel <= 1'), '字标 0→1 线性到旧默认 0.35 不透明度，1→2 渐变到完全不透明')
  assert.ok(html.includes('var wmBoost = fontLevel <= 1 ? 1 : 1 + 1.2 * (fontLevel - 1);'), '字标 100% 后增强对比')
})

test('v1.2.3-rc.1 减弱动态：不再全部归零，改 90ms 纯 opacity 淡入淡出', async () => {
  const dom = buildChatDom()
  const { api } = runClient(dom)
  await flush()
  const mq = dom.window.matchMedia('(prefers-reduced-motion: reduce)')
  mq.matches = true
  mq.dispatchChange()

  const box = api.switcher()
  assert.equal(box.classList.contains('__dshui-enter'), true, '减弱动态下仍挂入场类（由 CSS 换成纯淡入）')
  const css = styleTagOf(dom).textContent
  assert.ok(css.includes('transition-duration:90ms!important;transition-delay:0s!important;transition-property:opacity!important;animation:none!important;'), '过渡降级为 90ms 纯 opacity')
  assert.ok(css.includes('#__dshui-switcher.__dshui-enter>.__dshui-section{animation:__dshui-soft-in 90ms linear both!important;}'), '面板分区改 90ms 纯淡入')
  assert.ok(css.includes('#__dshui-welcome>div{animation:__dshui-soft-in 90ms linear both!important;animation-delay:0s!important;}'), '欢迎卡片改 90ms 纯淡入')
  assert.ok(css.includes('button[data-dshui-ink] .__dshui-ink-fill{clip-path:none!important;opacity:0;transition:opacity 90ms linear!important;}'), '墨色层改 opacity 淡入淡出')
  assert.ok(css.includes('button[role="switch"][aria-checked]:not([data-dshui-ink])::before{clip-path:none!important;opacity:0;transition:opacity 90ms linear!important;}'), '本体开关墨色层改 opacity 淡入淡出')
  assert.ok(css.includes('@keyframes __dshui-soft-in{from{opacity:0}to{opacity:1}}'), '纯淡入关键帧应在')
  dom.advance(900)

  // 动效总开关关闭仍不挂入场类
  api.switcher()
  api.setMotion(false)
  const off = api.switcher()
  assert.equal(off.classList.contains('__dshui-enter'), false, '总开关关闭不挂入场类')
})
