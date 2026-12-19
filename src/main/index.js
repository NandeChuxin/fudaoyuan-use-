/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）



const electron = require('electron')
const { app, BrowserWindow, shell, dialog, session, crashReporter, Menu, safeStorage } = electron
/** @type {any} */
const ipcMain = electron.ipcMain
/** @type {any} */
const powerMonitor = electron.powerMonitor
const fs = require('fs')
const path = require('path')

/* ── 崩溃守卫必须最先注册（2026-12-03 P1-5）──────────────────────────
 *
 * 原来它注册在单实例锁之后、20+ 个模块 require 与产品配置校验（下面第 70 行
 * 附近的 throw）之后——那些位置任何一处抛错（打包后原生模块缺失、asar 解包
 * 漏文件、edition.json 异常），进程直接消失：没有报告、没有弹窗，用户只能
 * 口述"双击图标它就没了"。注册点提前之后，**此后**所有顶层抛错都会写
 * crash-reports/ 并弹窗。userDataDir 还没最终确定（app.setPath 在后面），
 * 用惰性引用接住——crashGuard 的契约本来就是函数。
 */
const { registerCrashGuard, formatCrashReport, writeCrashReport, crashReportsDir } = require('./crashGuard')
/** 最终 userData 目录（app.setPath 之后回填；此前回落到默认路径，足够写报告）。 */
let resolvedUserDataDir = /** @type {string|null} */ (null)
registerCrashGuard({
  app,
  dialog,
  userDataDir: () => resolvedUserDataDir || app.getPath('userData')
})

const { getProductEdition, validateProductEditions } = require('../shared/productEdition')
const { createAssertTrusted, DEV_ORIGIN } = require('./trust')
const { createSingleInstanceGuard } = require('./singleInstance')
const { registerAppIpc } = require('./appIpc')
const { registerLlmIpc, runSelfVerify, disposeSession, releaseTierForRemoval } = require('./llm/llmEngine')
const { registerCloudModelIpc } = require('./llm/cloudModel/cloudModelIpc')
const { createCloudCredStore } = require('./llm/cloudModel/cloudCredStore')
const { registerEmbeddingIpc, disposeEmbeddingContext } = require('./llm/embeddingEngine')
const { registerModelsIpc } = require('./llm/modelManager')
const { registerBackupIpc } = require('./backupIpc')
const { registerBackupArchiveIpc, sweepStagingRoot } = require('./backupArchive')
const { registerClassArchiveIpc } = require('./classArchiveIpc')
const { registerClassPackageIpc } = require('./cadre/classPackageIpc')
const { registerPrintPdfIpc } = require('./printPdf')
const { registerCadreSyncIpc } = require('./cadre/syncIpc')
const { isPermissionAllowed, createGuardedIpcMain, detectLegacyEnvFlags } = require('./permissionPolicy')
/** D-3：班内同步控制器（whenReady 里注册，退出时在主进程收口）。 */
let cadreSyncController = /** @type {any} */ (null)
const { prunePreUpdateBackups, createPreUpdateGuard } = require('./preUpdateBackup')
const { registerReportIpc } = require('./reportIpc')
const { registerDocsIpc } = require('./docsIpc')
const { registerAttachmentsIpc } = require('./attachmentsIpc')
const { registerPolicyIpc } = require('./policyIpc')
const { registerCompIpc } = require('./compIpc')
const { registerFeedsIpc } = require('./feeds/fetcher')
const { registerFeedsSchedule } = require('./feeds/scheduler')
const { createUpdateController } = require('./autoUpdater')
const { registerUpdateIpc } = require('./updateIpc')
const { createNetGuard } = require('./netGuard')
const { registerNetIpc } = require('./netIpc')
const { registerLicenseIpc } = require('./licenseIpc')
const { licenseStatus, localDate } = require('./license')
const { registerFeedbackIpc } = require('./feedbackIpc')
const { createDiagnostics, registerDiagnosticsIpc } = require('./diag')
const { startPerfSampler } = require('./diag/perf-sample')
const { registerHardwareIpc } = require('./hardwareIpc')
const { registerLockIpc, readLock } = require('./startup/lockStore')
const { createLockTriggers } = require('./startup/lockTriggers')
const { createAppTray } = require('./startup/tray')
const { resolveEditionDetail } = require('./edition')
const { wasAbnormalExit, markRunning, markCleanShutdown } = require('./startupHealth')
const { scheduleDeferredUserDataPurge } = require('./userDataPurge')

// ADR-010：单安装包按安装目录的 edition.json 取角色。
// 打包后**不认外部环境变量**（只认进程内锁定的身份），理由见 edition.js 文件头：
// 否则一行 `set EDU_APP_EDITION=counselor` 就能把班干部版整个翻成辅导员版。
const editionDetail = resolveEditionDetail({
  isPackaged: app.isPackaged,
  envLocked: process.env.EDU_APP_EDITION_LOCKED === '1'
})
const edition = editionDetail.edition
const PRODUCT_CONFIG = getProductEdition(edition)
const PRODUCT_CONFIG_VALID = validateProductEditions()
if (!PRODUCT_CONFIG_VALID.ok) throw new Error(PRODUCT_CONFIG_VALID.reason)

// 5.3.1：按「安装形态 × 角色」路由更新源（见 main/updateRoute.js）。
// 统一包（安装目录有 edition.json）永远走统一包 feed，不再信任内置 app-update.yml 的仓库。
const { resolveUpdateRoute } = require('./updateRoute')
const editionRoute = (() => {
  let unifiedMarker = false
  try {
    unifiedMarker = fs.existsSync(path.join(path.dirname(process.execPath), 'edition.json'))
  } catch (_) {
    // 读不到就按“独立包”处理，路由逻辑会走各自产品仓库
  }
  return resolveUpdateRoute({ edition: PRODUCT_CONFIG.edition, unifiedMarker })
})()

/**
 * E2E（Playwright/Electron）钩子：只在显式 EDU_E2E=1 时生效。
 * - EDU_USER_DATA_DIR：临时 userData，避免污染开发者数据；
 * - 不启动自动更新、不建托盘，保证测试结束能干净退出。
 * 打包后不认这个重定向（app.isPackaged 时忽略），避免生产环境被环境变量改数据目录。
 */
const E2E = process.env.EDU_E2E === '1'
/** 本次启动时检测到的「上次异常退出」标记（给渲染层启动自检提示用） */
let abnormalExitAtStartup = false
app.setName(PRODUCT_CONFIG.productName)
const hasCliUserDataDir = process.argv.some(arg => String(arg).startsWith('--user-data-dir='))
const smokeUsesTemporaryProfile = process.env.EDU_SMOKE === '1' || process.env.EDU_SMOKE === '2'
if (E2E && app && !app.isPackaged && process.env.EDU_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.EDU_USER_DATA_DIR))
} else if (!(hasCliUserDataDir && smokeUsesTemporaryProfile)) {
  // 产品身份只从 shared/product-editions.json 取；两个产品绝不落到同一 userData。
  app.setPath('userData', path.join(app.getPath('appData'), PRODUCT_CONFIG.userDataName))
}
// userData 最终落点已确定：回填给前置注册的 crashGuard（上面的惰性引用）。
resolvedUserDataDir = app.getPath('userData')

/** @type {any} */
let mainWindow = null
// 阶段D · 界面锁 / 托盘后台驻留：isQuitting 区分"关到托盘"与"真退出"。
let isQuitting = false
/** @type {any} */
let appTray = null
// 更新控制器（批次五 · 7d）：退出时摘掉定时器与 updater 上的监听，
// 免得一个已经没人在看的定时器还在后台报警
/** @type {any} */
let updateController = null

/**
 * 「连接外部网络」开关（批次八 · 8A）。
 *
 * 放在模块级是因为它有**两个**使用时机：`registerIpc()` 里要把它交给
 * 模型下载 / 资讯抓取 / 自动更新三处做闸门，而 `createWindow()` 之后
 * 外链的原生弹窗还要用它 —— 后者在函数执行完之后才发生。
 */
/** @type {any} */
let netGuard = null

// 界面锁的触发源（J2）：休眠/唤醒 + 系统空闲轮询。在 registerIpc() 里创建并启动。
/** @type {any} */
let lockTriggers = null
// 窗口隐藏（托盘驻留）的时刻：还原时按"离开了多久"决定要不要先上锁（J2）。
let hiddenAt = 0

/**
 * 推「开关变了」给界面。
 *
 * 与 `pushState` 同一个来由、同一个写法：真正实现只有一份（netIpc 里那个
 * `push`），但 netIpc 要等 guard 造好才能注册，所以中间用这个可变引用接一下。
 * 目前只有一个额外调用点：外链原生的「打开并继续」——那条路渲染层完全不经手。
 */
let pushNet = () => {}

/**
 * 「这一版做过更新前备份了吗」——更新前备份（backupIpc）与安装放行（autoUpdater）
 * 共用的那一份凭据（批次六 · 8a）。
 *
 * 两件事**必须是同一个来源**：写备份的那一侧记，放行安装的那一侧读。
 * 各自持有一份状态的话，会出现"备份写失败了但安装照样放行"这种
 * 界面承诺与事实不符的组合，而且不会有任何报错。
 */
const preUpdateBackup = createPreUpdateGuard({ currentVersion: () => app.getVersion() })

const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

/**
 * 开关被打开之后要补跑的事（批次八 · 8A）。
 *
 * 两条路上的开关都可能被打开：设置页「模型与联网」栏（走 netIpc 的 `onEnabledChange`），
 * 以及外链原生弹窗里的「打开并继续」。共用这一个函数，免得只补跑一路。
 *
 * 不在这里判更新策略：`updateController.start()` 自己在 `strategy === 'off'`
 * 时第一步就返回了 —— 那条规则只该写在一个地方（autoUpdater.js:439）。
 * @param {any} enabled
 */
function onNetEnabled(enabled) {
  if (!enabled) return
  if (updateController) updateController.start()
}

/**
 * 用系统浏览器（或系统邮件）打开一个外部地址，开关关着就先问一句。
 *
 * ## 为什么用原生 dialog 而不是渲染层的 ElMessageBox
 *
 * 这个函数的两个调用点（`will-navigate` 与 `setWindowOpenHandler`）都在主进程
 * 触发，渲染层根本不知道有人点了链接 —— 它没有机会弹自己的框。设置页那个
 * 开关按钮走的是另一条路（`netAccess.js` 的 ensureNet），因为那时是渲染层
 * 自己在发起动作，它知道该弹。
 *
 * ## 「只这一次」在这里**不** grantOnce
 *
 * 别处的「只这一次」是 grantOnce + 立刻发起请求，因为决策与动作隔着一次 IPC。
 * 这里不用绕：这个弹窗就在动作本身的正上方，用户点完立刻 openExternal。
 * 反过来 grantOnce 会留下一个六十秒的放行，那段时间里**别的**链接会静默打开
 * —— 那就成了"每分钟问一次"，与"每次都问"的承诺不符。
 * @param {any} win
 * @param {any} url
 */
async function openExternalGuarded(win, url) {
  const kind = externalKindOf(url)
  if (!kind) return
  if (!netGuard || !netGuard.refuseIfOff(kind)) {
    shell.openExternal(url)
    return
  }

  const response = await askExternal(kind, win)
  if (response === 1) {
    // 「打开并继续」= 不只是放行这一次，而是把开关**永久**打开（落盘 + 推送）。
    netGuard.setEnabled(true)
    pushNet()
    onNetEnabled(true)
  } else if (response !== 0) {
    return
  }
  shell.openExternal(url)
}

/**
 * `mailto:` 之外的 http/https 都算 link；不是 URL 就返回空串（调用方据此放弃）。
 * @param {any} url
 */
function externalKindOf(url) {
  try {
    return new URL(url).protocol === 'mailto:' ? 'mailto' : 'link'
  } catch (_) {
    return ''
  }
}

/**
 * 原生三按钮弹窗。返回 0=只这一次 / 1=打开并继续 / 2=取消（弹不出来也按取消办）。
 * @param {any} kind
 * @param {any} win
 */
async function askExternal(kind, win) {
  // 标上 MessageBoxOptions：`type: 'warning'` 在无上下文的字面量里会被拓宽成 string，
  // 而 dialog.showMessageBox 要的是那五个字面量的联合。
  /** @type {import('electron').MessageBoxOptions} */
  const opts = {
    type: 'warning',
    title: '需要连接外部网络',
    message: kind === 'mailto' ? '要用系统邮件打开它吗？' : '要用系统浏览器打开这个链接吗？',
    detail: '设置里的「连接外部网络」现在是关闭的。'
      + (kind === 'mailto' ? '取消的话，你写好的内容还留在反馈窗口里。' : ''),
    buttons: ['只这一次', '打开并继续（一直开着）', '取消'],
    defaultId: 0,
    cancelId: 2,
    noLink: true
  }
  try {
    const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
    return r && typeof r.response === 'number' ? r.response : 2
  } catch (_) {
    return 2
  }
}

const CSP_PROD = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

// 开发地址取自 trust.js 的 DEV_ORIGIN，不在这里再写一遍字面量：CSP 的 connect-src、
// loadURL、以及"这个来源可不可信"这三处必须指向**同一个**地址，分开写就会有一天
// 只改了其中一处（表现是 dev 下 IPC 全被拒绝，或页面能开但请求全被 CSP 拦掉）。
const CSP_DEV = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self'",
  `connect-src 'self' ws: ${DEV_ORIGIN}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

function registerIpc() {
  // 来源校验与路径闸门见 main/trust.js。原先这里用 url.startsWith('file://')，
  // 那个判断本身没错（file: 后面接不上别人），但它和 openPath 的前缀比较一样，
  // 属于"看起来对"的写法 —— 拆出去之后有 tests/trust.test.js 逐条盯着，
  // 而不是只能靠"打包后跑一遍看崩不崩"。
  // 打包后还要限定在**本产品的渲染目录**里：只判协议等于信任任意本地 HTML。
  const assertTrusted = createAssertTrusted({
    isPackaged: app.isPackaged,
    rendererDir: rendererDirPath()
  })

  // 应用信息：版本 / 数据目录 / 打开路径 / 恢复出厂 / 导出诊断 —— 实现见 main/appIpc.js。
  // 拆出去的理由与 backupIpc / reportIpc / docsIpc 相同：探针与单测要能注册
  // **同一份实现**，验的是真的路径闸门与真的删除循环，而不是一份抄来的副本。
  const diagnostics = createDiagnostics({ userDataDir: app.getPath('userData') })
  recordSecurityEvent = diagnostics.recordEvent

  // 5.3.1：打包后外部塞进来的 EDU_APP_EDITION 一律不采用（见 edition.js）。
  // 不采用不等于不管：留一条事件，排查"为什么这台机器是辅导员版"时有据可查。
  if (editionDetail.envIgnored) {
    diagnostics.recordEvent({
      feature: 'security',
      type: 'edition-env-ignored',
      // recordEvent 只落 operation / code / message（见 diag/index.js），不读 type。
      // 只写 type 的事件在 jsonl 里是一行空白，排查时等于没记 —— 这三行必须补齐。
      operation: 'edition-env-ignored',
      message: `打包后忽略外部环境变量 EDU_APP_EDITION=${editionDetail.envDeclared}`
    })
  }

  // 打包后仍生效的调试开关（B-6）：行为保留给 --strict-package 冒烟/E2E 验收，
  // 但要在诊断日志里留痕，免得"这台机器为什么自己退出"变成悬案。
  const legacyEnvFlags = detectLegacyEnvFlags({ env: process.env, isPackaged: app.isPackaged })
  if (legacyEnvFlags.length) {
    diagnostics.recordEvent({
      feature: 'security',
      type: 'legacy-env-flag',
      operation: 'legacy-env-flag',
      code: 'legacy-env-flag',
      message: `打包版启用了调试开关：${legacyEnvFlags.join('、')}`
    })
  }

  /**
   * 带产品边界的 ipcMain 代理（见 main/permissionPolicy.js）。
   *
   * 所有 register* 都改成收这个对象：通道与产品形态的对应关系只有一处维护，
   * 以后新增"只给某一端"的通道时，不需要作者记得加 if —— 默认受同一套规则约束。
   * 越权调用返回结构化结果并记事件，不抛错（那不是异常，是正常的产品差异）。
   */
  /** @param {string} channel */
  const onChannelDenied = (channel) => diagnostics.recordEvent({
    feature: 'security',
    type: 'ipc-denied',
    operation: 'ipc-denied',
    message: `当前产品形态不允许调用通道 ${channel}`
  })
  // 类型上标成 `any`：这个代理只实现 `handle`（全仓也只用到它），而各 register*
  // 的形参类型写的是完整的 `IpcMain`。用 Pick<IpcMain,'handle'> 去改 20 多个模块的
  // JSDoc 换不来任何安全，反而会把"这个对象只做一件事"这件事糊掉。
  const ipc = /** @type {any} */ (createGuardedIpcMain({ ipcMain, edition: PRODUCT_CONFIG.edition, onDenied: onChannelDenied }))

  // 当前产品形态（preload 在挂 API 之前**同步**问一次，据此裁剪暴露面）。
  //
  // 为什么不做 assertTrusted：preload 在页面文档加载之前执行，那一刻 senderFrame
  // 还没有 URL，来源校验必然失败。返回值只有 'counselor' | 'cadre' 两个枚举，
  // 界面标题本来就写着产品名，不构成信息泄露。
  //
  // 为什么用 ipcMain.on 而不是 handle（2026-12-03 P0 修复）：preload 走的是
  // sendSync（preload/index.js:30），Electron 协议要求 sendSync 由 ipcMain.on
  // 监听并通过 event.returnValue 应答；ipcMain.handle 只响应 invoke，两者不通。
  // 之前错配导致班干部端 preload 恒回落 counselor、cadreSync 整组不挂。
  // 不走 createGuardedIpcMain 代理是刻意的：代理只包 handle，而这条握手通道
  // 需要 on 语义；它不是业务能力，产品边界由"返回值只有两个枚举"保证。
  ipcMain.on('app:edition', (/** @type {any} */ event) => {
    event.returnValue = PRODUCT_CONFIG.edition
  })

  registerDiagnosticsIpc({ ipcMain: ipc, kit: diagnostics, assertTrusted })
  let updaterCacheDirName = `${PRODUCT_CONFIG.userDataName}-updater`
  try {
    const updateConfig = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8')
    const matched = /^updaterCacheDirName:\s*(\S+)/m.exec(updateConfig)
    if (matched) updaterCacheDirName = matched[1]
  } catch (_) {
    // 开发环境没有打包的 app-update.yml；按当前产品 userData 名兜底。
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
  // G-8：默认拒绝摄像头/麦克风/定位/通知等所有权限，只放行明确的剪贴板读取。
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = isPermissionAllowed(permission)
    if (!allowed) {
      diagnostics.recordEvent({ feature: 'security', type: 'permission-denied', permission: String(permission || '') })
    }
    callback(allowed)
  })
  // G-8：本地 minidump 崩溃记录；不上传、不依赖外网。
  try {
    crashReporter.start({
      productName: PRODUCT_CONFIG.productName,
      companyName: 'edu-workbench',
      submitURL: '',
      uploadToServer: false,
      ignoreSystemCrashHandler: true
    })
  } catch (_) {
    // 某些受限环境可能不支持 crashReporter；崩溃报告失败不阻塞启动。
  }
  // B5-1：启动后开始轻量内存采样（进诊断日志，不阻塞退出）。
  startPerfSampler(diagnostics.recordEvent).start()

  registerAppIpc({
    ipcMain: ipc,
    assertTrusted,
    app,
    shell,
    dialog,
    session,
    userDataDir: () => app.getPath('userData'),
    getAbnormalExit: () => abnormalExitAtStartup,
    additionalPurgeDirs: [path.join(localAppData, updaterCacheDirName)],
    beforePurge: async () => {
      const labels = ['本地生成模型', '语义检索模型', '局域网同步服务', '更新检查']
      const results = await Promise.allSettled([
        disposeSession(),
        disposeEmbeddingContext(),
        cadreSyncController ? cadreSyncController.stop() : Promise.resolve(),
        Promise.resolve(updateController && updateController.dispose())
      ])
      return results.flatMap((result, index) => {
        if (result.status === 'rejected') {
          return [{
            name: labels[index],
            error: String((result.reason && result.reason.message) || result.reason || '释放失败')
          }]
        }
        if (result.value && result.value.ok === false) {
          return [{
            name: labels[index],
            error: String((result.value.errors || []).join('；') || '释放失败')
          }]
        }
        return []
      })
    },
    scheduleDeferredPurge: (/** @type {{targets:string[]}} */ { targets }) => {
      const results = targets.map(target => scheduleDeferredUserDataPurge({
        dir: target,
        appDataRoot: path.dirname(target)
      }))
      return results.find(result => !result.ok) || { ok: true }
    }
  })

  // 备份（导出 / 导入 / 自动备份 / 选目录）—— 实现见 main/backupIpc.js。
  // 拆出去是为了让探针能注册**同一份**实现去验真实的落盘与轮转，
  // 而不是验一份自己抄的副本；与 registerLlmIpc / registerModelsIpc 同理。
  registerBackupIpc({
    ipcMain: ipc,
    assertTrusted,
    getWindow: () => mainWindow,
    userDataDir: () => app.getPath('userData'),
    // 更新前备份的文件名与 7 天清理都要用它（批次六 · 8a）。见 backupIpc 的说明。
    currentVersion: () => app.getVersion(),
    // 备份成功写盘 → 在这里记一笔 → 更新控制器才肯放行安装（两个模块共享同一个凭据）
    preUpdateBackup
  })

  // 完整备份 ZIP：JSON + attachments/documents/旧附件目录。凭证同上。
  registerBackupArchiveIpc({
    ipcMain: ipc,
    assertTrusted,
    dialog,
    getWindow: () => mainWindow,
    userDataDir: () => app.getPath('userData')
  })
  // P0-6：启动清扫超过 24h 的导入暂存残留（导入中途被杀留下的明文材料）。
  sweepStagingRoot(app.getPath('userData'))

  // 班级花名册档案包（2026-10）：只负责把渲染层组装好的条目打成 ZIP 并保存。
  // ZIP 实现复用 main/zip.js，不在渲染层再引一套。
  registerClassArchiveIpc({
    ipcMain: ipc,
    assertTrusted,
    getWindow: () => mainWindow
  })

  // `.ewclass` 班级交接包：独立于花名册 ZIP，校验与哈希在 cadre/classPackage.js。
  registerClassPackageIpc({
    ipcMain: ipc,
    assertTrusted,
    getWindow: () => mainWindow,
    userDataDir: app.getPath('userData')
  })

  // 原生 PDF 导出（G-9）：渲染层把脱敏好的打印 HTML 交过来，主进程隐藏窗口渲染后落盘。
  registerPrintPdfIpc({
    ipcMain: ipc,
    assertTrusted,
    getWindow: () => mainWindow
  })

  // 班内局域网增量同步（ADR-011）：网络/密钥/游标在主进程，数据应用经渲染层 mutation。
  // G-8：辅导员端不注册班委同步 IPC，攻击面随 edition 收紧。
  if (PRODUCT_CONFIG.edition === 'cadre') {
    const cadreSync = registerCadreSyncIpc({
      ipcMain: ipc,
      assertTrusted,
      getWindow: () => mainWindow,
      userDataDir: app.getPath('userData'),
      recordEvent: diagnostics.recordEvent
    })
    cadreSyncController = cadreSync
  }

  // 更新前备份的过期清理（批次六 · 8a）：清掉"版本确实换过、且已超过 7 天"的旧份。
  // 放在启动时做，是因为只有这时才拿得到"现在跑的是哪一版"这个事实 ——
  // 备份正是在更新**之前**写的，谁也没法在写的那一刻知道更新会不会成功。
  // 失败只留日志：清理是后台维护动作，不该在启动路径上弹任何东西。
  try {
    const removed = prunePreUpdateBackups(app.getPath('userData'), {
      currentVersion: app.getVersion()
    })
    if (removed.length) console.log(`[更新前备份] 已清理过期备份 ${removed.length} 份：${removed.join('、')}`)
  } catch (error) {
    console.warn('[更新前备份] 清理过期备份失败：', error && error.message ? error.message : error)
  }

  // AI 报告页落盘（report:open）—— 实现见 main/reportIpc.js。
  // 为什么不放在渲染层用 Blob URL：打包后 blob: 被 setWindowOpenHandler 拦掉，
  // "导出报告页"点了没反应；落盘到 userData/reports 再交给系统浏览器才是通的。
  registerReportIpc({
    ipcMain: ipc,
    assertTrusted,
    userDataDir: () => app.getPath('userData')
  })

  // 离线激活码（1.1）：验签与授权状态。唯一权威在主进程（license.js），
  // 渲染层的档位偏好只是界面记忆。注册顺序无关紧要，但要先于窗口 ready
  // （窗口加载完会立刻问一次 license:status）。
  registerLicenseIpc({
    ipcMain: ipc,
    assertTrusted,
    userDataDir: () => app.getPath('userData'),
    product: PRODUCT_CONFIG.edition,
    // ⚠️ 必须是**本地**日期串：激活码的 exp 是本地语义的 YYYY-MM-DD，
    // 而 `toISOString().slice(0,10)` 是 UTC —— 东八区凌晨会让已过期的授权多用 8 小时。
    // 见 license.localDate 的说明（backupIpc / preUpdateBackup 都记过这条）。
    nowIso: () => localDate()
  })

  // 硬件检测（2.4）：模型中心/试用预览页共用同一份采集与档位推荐
  registerHardwareIpc({ ipcMain: ipc, assertTrusted })

  // 意见反馈 SMTP 直发（1.4；2.3.4 E5 起发件凭据为用户自备，存本机 userData，见 smtpStore.js）。
  // userDataDir 用于把附件限定在应用数据目录里；getNetGuard 是**取值函数** ——
  // netGuard 在下面（模型/更新/采集那一段）才造出来，这里注册时它还是 null。
  registerFeedbackIpc({
    ipcMain: ipc,
    assertTrusted,
    userDataDir: () => app.getPath('userData'),
    getNetGuard: () => netGuard
  })

  // 阶段D · 界面锁（PIN 校验 + 首次引导标记）—— 见 main/startup/lockStore.js
  registerLockIpc({ ipcMain: ipc, userDataDir: () => app.getPath('userData'), assertTrusted })

  // 界面锁的触发源（J2）：suspend/resume 与系统空闲轮询 → 推 lock:requested；
  // 托盘还原的"先锁后显"编排在 restoreMainWindow（shouldLockOnRestore + waitPrepared）。
  lockTriggers = createLockTriggers({
    ipcMain: ipc,
    powerMonitor,
    assertTrusted,
    readState: () => readLock(app.getPath('userData')),
    getWindow: () => mainWindow
  })
  lockTriggers.start()

  // 文档资料库 —— 实现见 main/docsIpc.js（扩展名白名单 + 体积上限 + 落点复核）。
  // 拆出去的理由与 backupIpc 相同：探针要注册**同一份实现**才有意义。
  registerDocsIpc({
    ipcMain: ipc,
    assertTrusted,
    userDataDir: () => app.getPath('userData'),
    edition: PRODUCT_CONFIG.edition,
    resourcesDir: () => (
      app.isPackaged
        ? process.resourcesPath
        : path.join(__dirname, '../../resources')
    )
  })

  // 记录材料（v1）：按业务记录分目录；删除只移入 attachments-trash。
  registerAttachmentsIpc({
    ipcMain: ipc,
    assertTrusted,
    userDataDir: () => app.getPath('userData'),
    dialog
  })

  // 政策文件库的附件（批次七 · 7A）。与资料库**刻意分目录**：
  // 附件是某一条记录的一部分，混进 documents 会让两个功能互相删掉对方的文件
  // （资料库的 readAll 会把政策附件列成"用户放进去的文件"）。
  // 白名单、体积上限、落点复核仍取自 docsIpc —— 规矩只有一份。
  registerPolicyIpc({
    ipcMain: ipc,
    assertTrusted,
    userDataDir: () => app.getPath('userData')
  })

  // 竞赛条目的通知文件（批次七 · 7F）。与政策附件同一套实现、**另一个目录**
  // （userData/comp-files）：两个功能各自按"这个名字在我这批里有没有"判断
  // 附件还在不在本机，共用一个目录就会互相把对方的文件认成自己的。
  registerCompIpc({
    ipcMain: ipc,
    assertTrusted,
    userDataDir: () => app.getPath('userData')
  })

  // 「连接外部网络」开关（批次八 · 8A）。**先造它**：下面三条会出网的通道
  // （资讯抓取、模型下载、检查更新）都要拿它当闸门。默认关闭，
  // 用户没点过之前这个程序一条外部请求都不发。
  netGuard = createNetGuard({
    userDataDir: app.getPath('userData'),
    log: (/** @type {any[]} */ ...a) => console.warn(...a)
  })

  // 信息采集（批次八 · 10a）。这条通道**只负责把页面抓回来**，解析在选择器
  // 那一侧（渲染层的 DOMParser）—— 为什么不在这里解析，见 feeds/fetcher.js 的文件头。
  // 它是这个应用里少数几个会主动向**外部地址**发请求的面之一，所以来源校验
  // 用的是共用那一份（trust.js），不另写。
  registerFeedsIpc({ ipcMain: ipc, assertTrusted, netGuard })

  // 采集的**时钟**（批次八 · 10b）。钟摆放主进程是因为渲染层的定时器会被
  // Chromium 节流（窗口在后台时一分钟一次，久了更慢）—— 而"每天检查一次"
  // 正好全发生在窗口不在前台的时候。这里只发"到点了"，抓取与解析仍在渲染层，
  // 理由见 feeds/scheduler.js 的文件头。
  registerFeedsSchedule({ ipcMain: ipc, assertTrusted, getWindow: () => mainWindow })

  // 本地模型引擎（node-llama-cpp，仅主进程）。
  // assertTrusted 由这里传入 —— 引擎内不再复制一份来源校验，避免同一段规则两处维护。
  registerLlmIpc({ ipcMain: ipc, assertTrusted })

  // 云模型 Provider（DeepSeek / 通义千问 OpenAI 兼容）。Key 只住主进程凭据仓
  // （safeStorage 系统凭据加密），渲染层只拿掩码；出网点过 netGuard('cloud')。
  // safeStorage 可能不可用（极端环境）：credStore 内部降级为仅内存、不落盘 Key。
  registerCloudModelIpc({
    ipcMain: ipc,
    assertTrusted,
    netGuard,
    credStore: createCloudCredStore({
      userDataDir: () => app.getPath('userData'),
      safeStorage: safeStorage && typeof safeStorage.encryptString === 'function' ? safeStorage : null
    })
  })

  // 语义检索引擎（bge embedding，随包只读）。与生成模型各自独立上下文，按需卸载。
  registerEmbeddingIpc({ ipcMain: ipc, assertTrusted })

  // 模型分发。release 钩子必须接：llama.cpp 把 GGUF 内存映射在进程里，
  // 删除前不释放会话，Windows 上 rmSync 必然 EPERM。
  // getLicenseStatus：模型下载的档位闸门（评审 0.8）。判据是主进程这份验过签的
  // license.json —— 渲染层改 localStorage 改不到它。
  registerModelsIpc({
    ipcMain: ipc,
    assertTrusted,
    release: releaseTierForRemoval,
    netGuard,
    getLicenseStatus: () => licenseStatus(app.getPath('userData'))
  })

  // 开关本身的三条通道（问答 + 推送）。放在这里是因为它上面那三处闸门
  // 都已经拿到 netGuard 了；`onEnabledChange` 补的是"开了开关就该发生的事"。
  pushNet = registerNetIpc({
    ipcMain: ipc,
    assertTrusted,
    guard: netGuard,
    getWindow: () => mainWindow,
    onEnabledChange: onNetEnabled
  }).push

  // 自动更新（批次五 · 7d）—— 实现见 main/autoUpdater.js。
  //
  // electron-updater 用**延迟 require**：开发机没装、或者将来某次打包漏了它，
  // 都不该让主进程在启动时就崩掉（那会是一个"装完打不开"的故障，
  // 而它和更新功能一点关系都没有）。拿不到就传 null，控制器会如实报
  // "更新组件不可用"。
  let updater = null
  try {
    updater = require('electron-updater').autoUpdater
  } catch (error) {
    console.warn('[更新] electron-updater 不可用：', error && error.message ? error.message : error)
  }

  // 推送实现只有一个来源（updateIpc 里那份），这里用一个可变引用接上它：
  // 控制器要先造出来才能交给 updateIpc，而它又需要 emit —— 顺序上只能这样绕一下，
  // 好过在两个文件里各写一遍"窗口没了就跳过"的推送逻辑。
  // 标注签名：`= () => {}` 的**零参**签名会赢，下面 `pushState(state)` 就报「多传了一个参数」
  /** @type {(state:any) => void} */
  let pushState = () => {}
  updateController = createUpdateController({
    updater,
    editionRoute,
    currentVersion: app.getVersion(),
    userDataDir: app.getPath('userData'),
    // 2026-12-03（P1-6）：log 此前默认是空函数，生产环境所有 [更新] 日志为 no-op，
    // "更新没反应"无从排查。进 console 之外同时写一条诊断事件（update-pref 的
    // history 之外再留一份跨重启可导出的痕迹）。
    log: (/** @type {any[]} */ ...args) => {
      console.warn('[更新]', ...args)
      try {
        diagnostics.recordEvent({
          feature: 'update',
          operation: 'updater',
          message: args.map(a => String((a && a.message) || a)).join(' ')
        })
      } catch (_) {}
    },
    // process.resourcesPath 在开发模式下也存在（指向 electron 的目录），
    // 但那时 isPackaged=false，detectSource 会先一步说明"开发模式不更新"。
    resourcesPath: process.resourcesPath,
    isPackaged: app.isPackaged,
    // 没有备份过就不放行安装（批次六 · 8a）。凭据与上面 backupIpc 拿到的是同一个。
    preUpdateBackup,
    // 开关关着就不检查、不下载（批次八 · 8B）。
    netGuard,
    // 自建更新源（第 6 期 · 修正 6）：环境变量 / userData 下的配置文件里写了地址就用它，
    // 没写就照旧用安装包内置的 app-update.yml。**显式传 process.env** ——
    // 控制器里默认是空对象，这样单测与探针不会被宿主环境里的变量影响。
    env: process.env,
    // 状态一律推给界面：更新是主进程单方面发生的，渲染层没法靠一问一答知道
    emit: (/** @type {any} */ state) => pushState(state)
  })
  pushState = registerUpdateIpc({
    ipcMain: ipc,
    assertTrusted,
    controller: updateController,
    getWindow: () => mainWindow
  }).push

  // 启动检查（延迟 10 秒，策略为 off 时不排）。
  // 放在 createWindow 之前也没关系：状态存在控制器里，窗口起来后一问就有；
  // 而推送那一路在窗口还没建好时会被 emit 静默丢掉 —— 这是对的，
  // 界面自己会 invoke 一次拿全量状态。
  if (!E2E) updateController.start()
}

/**
 * 阶段D · 还原主窗口（托盘 / 单实例二次唤起共用）：从托盘或最小化态还原到前台。
 *
 * J2 起不再"重播开机动画"（动画只在首次安装出现一次），改为：离开得够久就先上锁，
 * 且**先锁后显**——渲染层把锁屏遮罩挂好（lock:requested → lock:prepared 回执）
 * 再 show()。顺序反过来，就是用户实测到的那次"主页面闪一下再跳锁屏"。
 */
async function restoreMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()

  const hiddenFor = hiddenAt ? Date.now() - hiddenAt : 0
  if (lockTriggers && lockTriggers.shouldLockOnRestore(hiddenFor)) {
    lockTriggers.requestLock()
    await lockTriggers.waitPrepared()
  }

  mainWindow.show()
  mainWindow.focus()
  hiddenAt = 0
}

/** 阶段D · 托盘「退出」真退出：destroy 窗口后再 quit，走 before-quit 的模型释放。 */
function quitFromTray() {
  isQuitting = true
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy()
  app.quit()
}

/**
 * 本产品的渲染产物目录（`dist` / `dist-cadre`）。
 *
 * 有两个地方必须用**同一个**来源：打包后加载哪个 index.html，以及 IPC 来源校验
 * 认定的"可信目录"。分开算的话，改名/换目录时会出现"页面能开、IPC 全被拒"，
 * 或者更糟——页面在 A、放行的是 B。
 */
function rendererDirPath() {
  return path.resolve(__dirname, '..', '..', PRODUCT_CONFIG.rendererDir || 'dist')
}

/**
 * 安全类事件的记录器。diagnostics 要等 registerIpc 才建出来，所以用这个可变引用
 * 接一下：`Menu` / DevTools 这几处判定发生在建窗与注册之间，拿不到它。
 * @type {(payload: any) => void}
 */
let recordSecurityEvent = () => {}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 768,
    minHeight: 600,
    title: PRODUCT_CONFIG.productName,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // preload 只用到 require('electron')，沙箱下完全可用；
      // 开启后渲染进程拿不到 Node，即使 XSS 也难落地。
      sandbox: true
    }
  })

  // CSP
  mainWindow.webContents.session.webRequest.onHeadersReceived((/** @type {any} */ details, /** @type {any} */ callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [app.isPackaged ? CSP_PROD : CSP_DEV]
      }
    })
  })

  // 应用内不允许任何跳转（hash 路由的 URL 变化不触发 will-navigate），
  // 外链一律交给系统浏览器，防止被导航到任意页面。
  //
  // 「交给系统浏览器」也是**一次对外的动作**，所以走 openExternalGuarded：
  // 开关关着时先弹一个原生框问一次（批次八 · 8B）。
  mainWindow.webContents.on('will-navigate', (/** @type {any} */ event, /** @type {any} */ url) => {
    const current = mainWindow.webContents.getURL()
    if (url.split('#')[0] !== current.split('#')[0]) {
      event.preventDefault()
      try {
        const u = new URL(url)
        if (EXTERNAL_PROTOCOLS.has(u.protocol)) openExternalGuarded(mainWindow, url)
      } catch (_) {}
    }
  })

  // 外部链接用系统浏览器打开（含反馈的 mailto：渲染层走 window.open，
  // 落到这里来 —— 见 FeedbackDialog.vue）。
  mainWindow.webContents.setWindowOpenHandler((/** @type {{ url: any }} */ { url }) => {
    try {
      const u = new URL(url)
      if (EXTERNAL_PROTOCOLS.has(u.protocol)) {
        openExternalGuarded(mainWindow, url)
        return { action: 'deny' }
      }
    } catch (_) {}
    return { action: 'deny' }
  })

  // 阶段D · 后台驻留：点了关闭按钮不是退出，而是隐藏到托盘。进程继续跑
  // （本地模型常驻、采集心跳照走），托盘「打开」再还原（离开过久则先上锁，J2）。
  // 真退出只走托盘菜单「退出」或系统关机（before-quit 置 isQuitting）。
  mainWindow.on('close', (/** @type {any} */ event) => {
    if (appTray && !isQuitting) {
      event.preventDefault()
      mainWindow.hide()
    }
  })
  // 记下"藏到托盘"的时刻：还原时按它判断离开时长（J2）
  mainWindow.on('hide', () => { hiddenAt = Date.now() })

  // G-8（5.3.1 补）：打包后禁止打开 DevTools。
  //
  // 在这之前，全仓只有 `openDevTools` 一处调用且在 dev 分支里 —— 看着像"生产打不开"，
  // 其实不是：Electron 在没有调用过 `Menu.setApplicationMenu` 时会**自动**装一份默认
  // 菜单，它的「视图」里有「开发者工具」（Ctrl+Shift+I / F12）。打包后用户按一下就能
  // 进控制台，而渲染层手里是整套 `electronAPI` —— 包括 `lock.resetLock('RESET-LOCK')`
  // （确认口令是 bundle 里的明文常量）和 `app.factoryReset`。界面锁与"设置页不给的
  // 功能"就都变成了摆设。
  //
  // 三层一起上：菜单去掉（见 whenReady 里的 Menu.setApplicationMenu(null)）、
  // 快捷键拦掉、真被打开也立刻关掉并留痕。E2E 放行，免得打断 Playwright
  // （它靠 CDP 连的是调试端口，不是这个窗口的 DevTools，但保留这条更稳）。
  const blockDevTools = app.isPackaged && !E2E
  if (blockDevTools) {
    mainWindow.webContents.on('before-input-event', (/** @type {any} */ event, /** @type {any} */ input) => {
      const key = String((input && input.key) || '').toLowerCase()
      const withCtrlShift = input && (input.control || input.meta) && input.shift
      const devToolsKey = key === 'f12'
        || (withCtrlShift && (key === 'i' || key === 'j' || key === 'c'))
      if (devToolsKey) event.preventDefault()
    })
    mainWindow.webContents.on('devtools-opened', () => {
      recordSecurityEvent({
        feature: 'security',
        type: 'devtools-blocked',
        operation: 'devtools-blocked',
        message: '已拦截打包版的开发者工具入口'
      })
      mainWindow.webContents.closeDevTools()
    })
  }

  // 页面加载失败兜底（2026-12-03 P1-5）：渲染产物缺失 / asar 损坏 / 路径配置
  // 漂移时，原实现既不监听 did-fail-load 也不 catch loadFile 的 Promise ——
  // 结果是进程活着、窗口纯白，托盘还在，诊断入口也点不到。这里三层一起上：
  // 事件监听 + Promise catch，最终都走 failStartup（报告 + 弹窗 + 退出）。
  // -3 是 ERR_ABORTED（导航被正常取消，如 devtools 引发的刷新），不能当失败。
  mainWindow.webContents.on('did-fail-load', (/** @type {any} */ _event, /** @type {any} */ errorCode, /** @type {any} */ errorDescription, /** @type {any} */ validatedURL) => {
    if (Number(errorCode) === -3) return
    failStartup(
      `加载页面 ${validatedURL || '(未知地址)'}`,
      new Error(`did-fail-load ${errorCode}: ${errorDescription}`)
    )
  })
  if (app.isPackaged) {
    // ADR-010：单安装包按角色加载对应 edition 的渲染目录（dist / dist-cadre）
    const loaded = mainWindow.loadFile(path.join(rendererDirPath(), PRODUCT_CONFIG.rendererEntry))
    if (loaded && typeof loaded.catch === 'function') {
      loaded.catch((/** @type {any} */ error) => failStartup('加载渲染页面', error))
    }
  } else {
    const devEntry = PRODUCT_CONFIG.rendererEntry === 'index.html'
      ? DEV_ORIGIN
      : `${DEV_ORIGIN}/${PRODUCT_CONFIG.rendererEntry}`
    const devLoaded = mainWindow.loadURL(devEntry)
    if (devLoaded && typeof devLoaded.catch === 'function') {
      devLoaded.catch((/** @type {any} */ error) => {
        // dev server 没起时（5173 未监听）也会走到这里，如实进报告
        failStartup('加载开发页面', error)
      })
    }
    if (!E2E) mainWindow.webContents.openDevTools()
  }
}

/**
 * 单实例锁 —— 实现与"为什么非加不可"见 main/singleInstance.js。
 *
 * 它必须在 whenReady **之前**跑：没拿到锁的那份进程要立刻退出，不能去注册 IPC、
 * 不能去建窗口，更不能碰上 IndexedDB 与备份目录。
 */
const { gotLock: isPrimaryInstance } = createSingleInstanceGuard({
  app,
  getWindow: () => mainWindow,
  // 阶段D：第二个实例唤起 → 还原主窗口（离开过久则先上锁，见 restoreMainWindow）。
  onFocused: () => {
    restoreMainWindow().catch(() => { /* 还原失败不阻塞：窗口本来就可能还没建好 */ })
  }
})

/**
 * 启动失败兜底（2.3.4）：whenReady 回调里任一同步抛错（约 20 个 IPC 模块注册、
 * 建窗、托盘）只会变成一条 unhandledRejection —— crashGuard 的 uncaughtException
 * 分支（弹窗 + 退出）接不住它，用户面对"进程在、窗口无"的幽灵状态。
 * 这里显式 catch：写崩溃报告 + 原生 dialog 告知 + 退出。
 * 模块级定义（2026-12-03 P1-5）：createWindow 的 did-fail-load / loadFile catch
 * 与 whenReady 的 try/catch 都要调它，函数声明在块作用域内不提升到外部。
 * @param {any} step
 * @param {any} error
 */
function failStartup(step, error) {
  let file = null
  try {
    file = writeCrashReport({
      dir: crashReportsDir(resolvedUserDataDir || app.getPath('userData')),
      text: formatCrashReport({
        kind: `startup-failed:${step}`,
        error,
        now: new Date(),
        meta: {
          version: app.getVersion(),
          electron: process.versions.electron,
          node: process.versions.node,
          platform: process.platform,
          arch: process.arch,
          isPackaged: app.isPackaged,
          pid: process.pid
        }
      }),
      now: new Date()
    })
  } catch (_) { /* 报告写不出来也要把问题说出口 */ }
  console.error('[启动失败]', step, error)
  try {
    dialog.showMessageBoxSync({
      type: 'error',
      title: '启动失败',
      message: `应用在${step}时遇到错误，无法继续启动。`,
      detail: file ? `诊断报告已保存到：\n${file}\n\n请连同这个文件反馈问题。` : '（诊断报告写入失败）',
      buttons: ['退出']
    })
  } catch (_) {}
  app.exit(1)
}

if (!isPrimaryInstance) {
  // 第二个实例：已由 guard 调用 app.quit()，这里什么也不做（下面整段都不注册）。
} else {
  /* 崩溃守卫已在文件顶部、所有可抛错的顶层代码之前注册（2026-12-03 P1-5 前置）；
   * 这里不再重复注册 process.on。failStartup 定义在这个 if 之外的模块级——
   * createWindow 里的 did-fail-load / loadFile catch 也要调用它。 */
  app.whenReady().then(() => {
    abnormalExitAtStartup = wasAbnormalExit(app.getPath('userData'))
    markRunning(app.getPath('userData'))
    // G-8（5.3.1 补）：打包后不要 Electron 的默认菜单。
    //
    // 默认菜单是"没调用过 setApplicationMenu 就自动装一份"的（官方文档原话），
    // 里面的「视图 → 开发者工具」在打包后照样可用（Ctrl+Shift+I / F12）。
    // 传 null 之后，Windows 上连菜单栏一起消失 —— 这个产品用的是自己的侧边栏，
    // 本来就没人需要那排 File/Edit/View。
    //
    // macOS 例外：那边没有菜单就没有 Cmd+C/V 与 Cmd+Q（由 role 提供，不是系统自带），
    // 直接 null 会换掉一个更严重的可用性故障。改成一份**不含开发者工具**的最小菜单。
    if (app.isPackaged) {
      try {
        Menu.setApplicationMenu(process.platform === 'darwin'
          ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
          : null)
      } catch (error) {
        console.warn('[安全] 移除默认菜单失败：', error && error.message ? error.message : error)
      }
    }
    try {
      registerIpc()
      createWindow()

      // 阶段D · 托盘后台驻留：只有托盘建好后才允许"关到后台"（见 createWindow 的 close 拦截）。
      if (!E2E) {
        appTray = createAppTray({
          productName: PRODUCT_CONFIG.productName,
          getWindow: () => mainWindow,
          onOpen: restoreMainWindow,
          onQuit: quitFromTray
        })
      }
    } catch (error) {
      failStartup('初始化（IPC 注册 / 建窗 / 托盘）', error)
      return
    }

    // 安装自检：EDU_LLM_VERIFY=1 时加载模型 + 生成一次，结果写 userData/llm-verify.json。
    // 这也是验证"打包后 node-llama-cpp 原生二进制真的可用"的唯一手段 ——
    // 开发机 node_modules 完整，永远复现不了打包缺失（asarUnpack 漏了就是线上才炸）。
    // 安装冒烟自检（第 5 期 · E2E 第一步）：EDU_SMOKE=1/2 时启动后跑一遍，结果写 userData/smoke.json。
    // 它验的是单元测试**够不到**的那一段：真的启动起来、渲染出来、关掉再开数据还在。
    // 与下面的 EDU_LLM_VERIFY 一样，跑完就退出（由脚本依次启动两次）。
    if (process.env.EDU_SMOKE === '1' || process.env.EDU_SMOKE === '2') {
      const { runSmoke } = require('./smoke')
      runSmoke({ app, getWindow: () => mainWindow, userDataDir: () => app.getPath('userData') }).then((r) => {
        console.log('[SMOKE]', JSON.stringify(r))
        setTimeout(() => app.quit(), 300)
      })
    }

    if (process.env.EDU_LLM_VERIFY === '1') {
      runSelfVerify().then((r) => {
        console.log('[LLM-VERIFY]', JSON.stringify(r))
        if (process.env.EDU_LLM_VERIFY_EXIT === '1') setTimeout(() => app.quit(), 500)
      })
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
      else restoreMainWindow()
    })
  }).catch((error) => failStartup('启动', error))

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  /**
   * 退出前释放模型会话。
   *
   * ModelSession 一直写着"切档/退出前调用"，但如果只在 window-all-closed 直接 quit，
   * 退出路径从来没有人调用过它 —— 旧模型的 context 与 mmap 只能等进程结束由系统回收，
   * 而 Windows 上 mmap 未释放会拖住进程退出、也让事后清理文件报 EPERM。
   */
  let llmCleanedUp = false
  app.on('before-quit', (event) => {
    // 阶段D：托盘「退出」已置 isQuitting；系统关机/正常退出路径也在这里统一置位，
    // 保证 close 拦截不会把"真的在退出"又藏回托盘。
    isQuitting = true
    if (llmCleanedUp) return
    event.preventDefault()
    llmCleanedUp = true
    // 超时兜底：清理失败或卡住绝不能把"关不掉的窗口"留在屏幕上。
    const timeout = new Promise((resolve) => setTimeout(resolve, 2500))
    Promise.race([
      disposeSession().catch((error) => {
        console.warn('[模型] 退出时释放会话异常：', error && error.message ? error.message : error)
      }),
      // D-3：班内同步服务退出收口（网络/密钥在主进程，必须显式 stop）。
      cadreSyncController ? cadreSyncController.stop().catch((/** @type {any} */ error) => {
        console.warn('[同步] 退出时关闭同步服务异常：', error && error.message ? error.message : error)
      }) : Promise.resolve(),
      timeout
    ]).finally(() => app.quit())
  })

  app.on('will-quit', () => {
    // 恢复出厂会删除 userData 根目录；这里再写“正常退出”标记会把目录重新建出来，
    // 让用户看到清完仍有残留。只有目录还存在时才记正常退出。
    const userData = app.getPath('userData')
    if (fs.existsSync(userData)) markCleanShutdown(userData)
    if (updateController) updateController.dispose()
  })
}
