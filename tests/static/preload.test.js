import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

/**
 * preload 是渲染进程唯一能碰到的原生面。
 *
 * 这里验的是**白名单本身**，而不是"某个方法能用"：
 *   · 暴露出去的每一个键，都必须对应一个真实注册过的 IPC 通道
 *     （写错了只会得到 undefined，静默降级成"这个功能点了没反应"）
 *   · 不许透传 ipcRenderer —— contextIsolation 的边界全在这一个文件上，
 *     一旦把 ipcRenderer 整个递出去，渲染层能调任意通道，前面所有校验都白做
 *
 * 做法：把 preload 的**真实源码**放进一个沙箱里跑，require 换成假的 electron，
 * 读它实际挂上去的对象。不用 vi.doMock —— preload 是 CommonJS，`require('electron')`
 * 会走到真的 electron 包（返回一个二进制路径字符串），mock 拦不住；
 * 而去 grep 源码文本又验不到运行时（条件分支、拼出来的名字都可能对不上）。
 */

const PRELOAD = readFileSync(new URL('../../src/preload/index.js', import.meta.url), 'utf8')

let exposed
let channels
let subs
let listeners

/**
 * 在沙箱里执行真实 preload 源码，返回它 exposeInMainWorld 的那个对象
 *
 * `edition` 对应主进程那条 `app:edition` 同步通道的返回值：preload 会先问一次
 * 产品形态，再决定挂不挂 `cadreSync`（辅导员端没有这些通道，见
 * main/permissionPolicy.js）。默认按班干部端跑 —— 下面绝大多数断言关心的是
 * "白名单本身"，需要看到完整的那一棵树。
 */
function runPreload(edition = 'cadre') {
  exposed = null
  channels = new Set()
  subs = new Set()
  listeners = new Map()

  const electron = {
    contextBridge: { exposeInMainWorld: (_name, api) => { exposed = api } },
    ipcRenderer: {
      invoke: (channel) => { channels.add(channel); return Promise.resolve({ channel }) },
      // 同步问产品形态。刻意**不**记进 channels：它对应的是 ipcMain.handle 之外的
      // 一次握手，混进"preload 调的通道主进程都注册过"那张表会互相误报。
      sendSync: (channel) => (channel === 'app:edition' ? edition : undefined),
      // 订阅（主进程 webContents.send 推过来）单独记：它对应的是 send 通道，
      // 不是 ipcMain.handle 注册的通道，两者混在一个集合里会互相误报。
      on: (channel, fn) => { subs.add(channel); listeners.set(channel, fn) },
      removeListener: (channel) => { listeners.delete(channel) }
    }
  }

  const module = { exports: {} }
  const fakeRequire = (id) => {
    if (id === 'electron') return electron
    throw new Error(`preload 不该 require('${id}')`)
  }
  new Function('require', 'module', 'exports', 'process', PRELOAD)(
    fakeRequire, module, module.exports, { platform: 'win32' }
  )
  return exposed
}

/** 递归收集 api 上所有的函数（含嵌套分组） */
function collectFns(obj, prefix = '') {
  const out = []
  for (const [k, v] of Object.entries(obj || {})) {
    if (typeof v === 'function') out.push({ path: `${prefix}${k}`, fn: v })
    else if (v && typeof v === 'object') out.push(...collectFns(v, `${prefix}${k}.`))
  }
  return out
}

/**
 * 从主进程源码里抽 ipcMain.handle('x') 的通道名。
 * 不 require 主进程模块：那几个文件一加载就要 require('electron') 的原生部分。
 */
function mainRegisteredChannels() {
  // 往这个列表里加文件 = 声明"这个文件会注册 IPC 通道"。名单短、只有注册 IPC 的
  // 文件才在上面，所以它是**能一眼看完**的：preload 暴露的每个方法背后，
  // 都对应这里某一个文件里真实存在的 ipcMain.handle。
  const files = [
    'appIpc.js', 'backupIpc.js', 'backupArchive.js', 'classArchiveIpc.js', 'printPdf.js', 'cadre/classPackageIpc.js', 'cadre/syncIpc.js', 'reportIpc.js', 'docsIpc.js', 'attachmentsIpc.js', 'updateIpc.js',
    // 政策文件库的附件（批次七 · 7A）/ 竞赛的通知文件（7F）：policy:addFile…
    // 与 comp:addFile…。7F 起两者的实现都搬进了工厂 recordFilesIpc.js，
    // 入口文件只传参数 —— 所以下面还要把工厂里那一批按前缀展开（见后）。
    'policyIpc.js', 'compIpc.js',
    // recoverScan.js 注册的是 backup:scanRecoverable / backup:readRecoverable
    // （批次六 · 8b）。通道名仍归 backupIpc 那一片，实现在这里 ——
    // 扫哪些目录、token 怎么发，与扫描逻辑是一件事，分开放只会漂移。
    'recoverScan.js',
    // 信息采集的抓取通道 feeds:fetch（批次八 · 10a）。抓取在主进程、解析在
    // 渲染层（理由见该文件头）；它也是本应用少数几个会主动向**外部地址**发
    // 请求的面之一，所以来源校验用的是 trust.js 那一份。
    'feeds/fetcher.js',
    // 采集的**时钟**（批次八 · 10b）注册 feeds:schedule。它只发"到点了"，
    // 哪个源到期、页面怎么解析仍在渲染层 —— 见 main/feeds/scheduler.js 的文件头。
    'feeds/scheduler.js',
    'llm/llmEngine.js', 'llm/modelManager.js',
    'llm/cloudModel/cloudModelIpc.js',
    // 语义检索（B2-1）：embedding:status / embedding:embed，bge 随包只读。
    'llm/embeddingEngine.js',
    // 离线激活码（1.1）：license:status / license:activate（RSA 验签在主进程）。
    'licenseIpc.js',
    // 硬件检测（2.4）：hardware:scan —— 模型中心与试用预览页共用。
    'hardwareIpc.js',
    // 意见反馈 SMTP 直发（1.4）：feedback:send —— 主进程用 nodemailer 发信。
    'feedbackIpc.js',
    // 「连接外部网络」开关（批次八 · 8A）：net:getState / net:setEnabled /
    // net:grantOnce，外加推送 net:changed。开关的状态在主进程（渲染层的设置
    // 存在 IndexedDB 里，主进程读不到），而四条出网的路全在主进程。
    'netIpc.js',
    // 启动链路（阶段 D）：界面锁 lock:get/setPin/verify/clearPin/setOnboarded ——
    // 注册在 src/main/startup/lockStore.js。
    'startup/lockStore.js',
    // 界面锁的触发源（J2）：lock:prepared 回执注册在 src/main/startup/lockTriggers.js。
    'startup/lockTriggers.js',
    // 诊断套件：diag:error / network / startup / export 等。工厂用 handle(channel) 拼通道。
    'diag/index.js'
  ]
  const set = new Set()
  const read = (f) => readFileSync(new URL(`../../src/main/${f}`, import.meta.url), 'utf8')
  for (const f of files) {
    for (const m of read(f).matchAll(/ipcMain\.handle\(\s*['"]([^'"]+)['"]/g)) set.add(m[1])
  }

  // 工厂里注册的是 `ipcMain.handle(ch('addFile'), …)`，通道名是拼出来的 ——
  // 上面那个正则看不到。前缀由**入口文件自己申报**（`channelPrefix: 'policy'`），
  // 这里照着展开，而不是把六个通道名再手抄一遍：手抄的那份迟早会和工厂漂移，
  // 而这条测试的全部价值就是"preload 打的每个通道主进程真的注册过"。
  const factory = read('recordFilesIpc.js')
  const names = [...factory.matchAll(/ipcMain\.handle\(\s*ch\(\s*'([^']+)'\s*\)/g)].map((m) => m[1])
  for (const entry of ['policyIpc.js', 'compIpc.js']) {
    const m = read(entry).match(/channelPrefix:\s*'([^']+)'/)
    expect(m, `${entry} 里找不到 channelPrefix，展开工厂通道的锚点失效了`).toBeTruthy()
    for (const n of names) set.add(`${m[1]}:${n}`)
  }
  // 诊断套件用本地 handle(channel) 包装，不直接 ipcMain.handle，按前缀展开。
  for (const m of read('diag/index.js').matchAll(/handle\(\s*'([^']+)'/g)) set.add(m[1])
  // 记录材料（v1）用的是自己的 ch() 前缀，不是 recordFilesIpc 工厂。
  const attachmentNames = [...read('attachmentsIpc.js')
    .matchAll(/ipcMain\.handle\(\s*ch\(\s*'([^']+)'\s*\)/g)].map(m => m[1])
  for (const n of attachmentNames) set.add(`attachments:${n}`)
  // 完整 ZIP 备份的四个通道也是拼出来的。
  const archiveNames = [...read('backupArchive.js')
    .matchAll(/ipcMain\.handle\(\s*ch\(\s*'([^']+)'\s*\)/g)].map(m => m[1])
  for (const n of archiveNames) set.add(`backup:${n}`)
  return set
}

beforeEach(() => { runPreload() })

describe('白名单形状', () => {
  it('暴露在 electronAPI 上，且没有透传 ipcRenderer / require / process', () => {
    const api = runPreload()
    expect(api).toBeTruthy()
    expect(api.isElectron).toBe(true)
    expect(api.platform).toBe('win32')
    expect(api.ipcRenderer).toBeUndefined()
    expect(api.require).toBeUndefined()
    expect(api.process).toBeUndefined()
  })

  it('只 require 了 electron 这一个模块', () => {
    // fakeRequire 会对任何别的模块名抛错；能跑通就说明没有多余依赖。
    // 同时挡住"顺手 require('fs')"这类会在预加载里拿到 Node 的写法。
    expect(() => runPreload()).not.toThrow()
  })

  it('每个方法调用时打的通道名，主进程都真的注册过', async () => {
    const api = runPreload()
    for (const { fn } of collectFns(api)) {
      // 带参数的都传占位，让 invoke 的通道名被记录下来
      try { await fn({}, {}) } catch (_) {}
    }
    const registered = mainRegisteredChannels()
    const missing = [...channels].filter((c) => !registered.has(c)).sort()
    expect(missing, `这些通道 preload 会调，但主进程没有注册：\n${missing.join('\n')}`).toEqual([])
  })

  it('每个方法都真的走了 IPC（没有悄悄返回假数据）', async () => {
    const api = runPreload()
    const fns = collectFns(api)
    expect(fns.length).toBeGreaterThan(20)
    for (const { path, fn } of fns) {
      channels.clear()
      subs.clear()
      await fn({}, {})
      const touched = [...channels, ...subs]
      expect(touched, `${path} 没有走 IPC`).toHaveLength(1)
    }
  })

  it('订阅用的通道不出现在 invoke 通道里（两边混用会静默收不到推送）', async () => {
    const api = runPreload()
    for (const { fn } of collectFns(api)) {
      try { await fn({}, {}) } catch (_) {}
    }
    // feeds:tick 是采集心跳（批次八 · 10b）：主进程每分钟推一个时间戳，
    // 渲染层照着源的 lastChecked / intervalDays 自己判哪个到期了。
    // net:changed（批次八 · 8A）：开关可能被**主进程自己**改（外链弹窗里
    // 选「打开并继续」），那时渲染层只有靠这条推送才知道状态变了。
    // lock:requested（J2）：主进程要求上锁（休眠唤醒 / 离开超时 / 托盘还原前）的唯一推送。
    // 原 startup:restored 已随 J2 撤销 —— 托盘还原不再重播开机动画。
    expect([...subs].sort()).toEqual(['cadre-sync:blob-progress', 'cadre-sync:blob-received', 'cadre-sync:incoming', 'cloud:done', 'cloud:progress', 'feeds:tick', 'llm:done', 'llm:progress', 'llm:thinking', 'lock:requested', 'models:progress', 'net:changed', 'update:status'])
    expect([...channels].filter((c) => subs.has(c))).toEqual([])
  })

  it('订阅类方法返回退订函数，卸载时摘掉的是同一个监听', () => {
    const api = runPreload()
    const off = api.llm.onProgress(() => {})
    expect(typeof off).toBe('function')
    expect(listeners.has('llm:progress')).toBe(true)
    off()
    expect(listeners.has('llm:progress')).toBe(false)
  })

  it('订阅回调收到的是 payload，不是 Electron 的 event 对象', () => {
    const api = runPreload()
    let got
    api.llm.onDone((p) => { got = p })
    listeners.get('llm:done')({ sender: 'electron-internal' }, { text: '你好' })
    expect(got).toEqual({ text: '你好' })
  })
})

describe('app 分组', () => {
  it('包含诊断导出（本批新增，界面「导出诊断信息」按钮靠它）', async () => {
    const api = runPreload()
    expect(typeof api.app.diagnostics).toBe('function')
    const r = await api.app.diagnostics({ route: '/settings' })
    expect(r).toEqual({ channel: 'app:diagnostics' })
  })
})

describe('产品形态裁剪（5.3.1）', () => {
  it('辅导员端不挂 cadreSync：三十个通道一个都不该出现在桥上', () => {
    const api = runPreload('counselor')
    expect(api.cadreSync).toBeUndefined()
    // 两端共用的能力必须还在（AGENTS.md §10：两端功能一致）
    expect(typeof api.backup.exportArchive).toBe('function')
    expect(typeof api.app.factoryReset).toBe('function')
  })

  it('班干部端挂着 cadreSync，且 init/unbind 都在', () => {
    const api = runPreload('cadre')
    expect(typeof api.cadreSync.init).toBe('function')
    expect(typeof api.cadreSync.unbind).toBe('function')
  })

  it('问不到产品形态时按辅导员处理（主进程那层才是真闸门，这里只是少挂一项）', () => {
    const api = runPreload('')
    expect(api.cadreSync).toBeUndefined()
    expect(api.isElectron).toBe(true)
  })
})

describe('源码扫描：不许有整体外露 ipcRenderer 的写法', () => {
  it('exposeInMainWorld 的第二个参数不是一个裸的 ipcRenderer', () => {
    expect(PRELOAD).not.toMatch(/exposeInMainWorld\(\s*['"][^'"]+['"]\s*,\s*ipcRenderer\s*\)/)
  })
})

/**
 * 审计 D8：**渲染层用到的桥方法名，必须真的存在于 preload 的白名单里**。
 *
 * 这条测试补的是一个真实的窟窿：`src/types/electron-api.d.ts` 把 `window.electronAPI`
 * 声明成 `any`，于是"名字写错"在类型检查里**完全看不出来**。而正是这样漏过一次 ——
 * `FeedbackDialog.vue` 一直调 `window.api.xxx`（那个全局名在任何地方都没被创建过，
 * 全库 grep 只有它自己在用），**整个反馈邮件通道在真机上从未可用**：
 * 探配置那一步 typeof 判据恒假、发验证码那一步直接 TypeError，用户只看到
 * "发送验证码失败"。类型检查、eslint、全量单测一路全绿。
 *
 * 两份名单的对齐只能在这里做（.d.ts 给不了）：把 preload 真跑一遍拿到方法树，
 * 再扫渲染层里每一处 `window.electronAPI.a.b` 逐个比对。
 */
describe('渲染层用到的桥方法都在 preload 的白名单里（审计 D8）', () => {
  /** 桥上的**全部**路径（含中间命名空间）：'isElectron' / 'app' / 'app.diagnostics' */
  function collectPaths(obj, prefix = '') {
    const out = []
    for (const [k, v] of Object.entries(obj || {})) {
      const p = prefix ? `${prefix}.${k}` : k
      out.push(p)
      if (v && typeof v === 'object') out.push(...collectPaths(v, p))
    }
    return out
  }

  /** 递归收渲染层的 .js/.vue 源码（node_modules 不在 src 下，不用管） */
  function rendererFiles(dir, acc = []) {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) rendererFiles(full, acc)
      else if (/\.(js|vue)$/.test(name)) acc.push(full)
    }
    return acc
  }

  /** 去掉整行注释与块注释：注释里**提到**某个名字不算"在用"（本文件自己就提过 window.api） */
  function stripCommentLines(src) {
    return src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line))
      .join('\n')
  }

  const used = (() => {
    const map = new Map()
    const dir = new URL('../../src/renderer/src', import.meta.url)
    for (const f of rendererFiles(fileURLToPath(dir))) {
      const src = stripCommentLines(readFileSync(f, 'utf8'))
      for (const m of src.matchAll(/electronAPI\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)\s*(?:(?:\?\.|\.)\s*([A-Za-z_$][\w$]*))?/g)) {
        const p = m[2] ? `${m[1]}.${m[2]}` : m[1]
        if (!map.has(p)) map.set(p, f.replace(/\\/g, '/').split('/src/renderer/src/')[1])
      }
    }
    return map
  })()

  it('扫到的用法数量像个样子（锚点：正则失效时这条会先红）', () => {
    expect(used.size).toBeGreaterThan(30)
  })

  it('每一处 window.electronAPI.a.b 都对得上 preload 暴露的名字', () => {
    const known = new Set(collectPaths(runPreload()))
    const unknown = [...used.entries()].filter(([p]) => !known.has(p))
    expect(
      unknown.map(([p, file]) => `${p}（${file}）`),
      '渲染层在用 preload 没有暴露的方法'
    ).toEqual([])
  })

  it('不许再出现 window.api.*：那个全局名从来没有被创建过', () => {
    const dir = new URL('../../src/renderer/src', import.meta.url)
    const offenders = []
    for (const f of rendererFiles(fileURLToPath(dir))) {
      const src = stripCommentLines(readFileSync(f, 'utf8'))
      if (/window\s*\.\s*api\b/.test(src)) offenders.push(f.replace(/\\/g, '/').split('/src/renderer/src/')[1])
    }
    expect(offenders, 'window.api 不存在（preload 只暴露 electronAPI）').toEqual([])
  })
})

describe('app:edition 握手协议（2026-12-03 P0 回归守卫）', () => {
  // 2026-12-03：preload 用 sendSync('app:edition') 问产品形态，主进程却用
  // ipcMain.handle 注册 —— Electron 协议要求 sendSync 由 ipcMain.on +
  // event.returnValue 应答，handle 只响应 invoke。错配的结果是 sendSync 拿不到值，
  // 班干部端 preload 恒回落 counselor、cadreSync 整组不挂（辅导员端因回退值恰好
  // 等于预期而未暴露）。这组守卫钉住两端的协议必须成对出现。
  const MAIN = readFileSync(new URL('../../src/main/index.js', import.meta.url), 'utf8')

  it('preload 用 sendSync 提问，主进程必须用 ipcMain.on + returnValue 应答', () => {
    expect(PRELOAD).toContain("sendSync('app:edition')")
    expect(MAIN).toContain("ipcMain.on('app:edition'")
    expect(MAIN).toContain('event.returnValue')
  })

  it('主进程不得再用 handle 注册 app:edition（协议回退即守卫报警）', () => {
    expect(MAIN).not.toContain("ipcMain.handle('app:edition'")
  })
})
