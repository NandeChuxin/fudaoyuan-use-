/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


const { contextBridge, ipcRenderer } = require('electron')

/**
 * 渲染进程唯一可用的原生能力入口。
 * 只暴露白名单方法，不透传 ipcRenderer，保持 contextIsolation 的安全边界。
 *
 * ## 为什么要先问一次产品形态
 *
 * 两端共用这一份 preload。辅导员端主进程**没有**注册 `cadre-sync:*`（见
 * main/index.js 的 edition 分支），但在此之前这里照样把 30 个 cadreSync 方法挂上去，
 * 结果是"界面上不存在的功能，控制台里全都在"，调用了还得吃一句
 * "No handler registered for 'cadre-sync:init'"。暴露面应当与真实能力一致。
 *
 * 用 `sendSync` 而不是 `process.env`：沙箱 preload 拿到的是"reduced process object"
 * （Electron sandbox 文档原话），`env` 是否在里面没有文档保证；同步 IPC 是文档
 * 保证可用的路径，一次调用、发生在首屏脚本之前，成本可以忽略。
 * 主进程那条 `app:edition` 刻意不做来源校验（preload 执行时还没有页面 URL），
 * 返回值只有两个枚举，界面标题本来就写着产品名。
 */
const edition = (() => {
  try {
    return ipcRenderer.sendSync('app:edition') === 'cadre' ? 'cadre' : 'counselor'
  } catch (_) {
    // 拿不到就按辅导员处理：主进程那层才是真闸门（未声明的通道默认两端可用），
    // 这里少挂一项的收益远小于"因为一次同步调用失败让界面整片报错"。
    return 'counselor'
  }
})()

/**
 * 订阅主进程推送，返回退订函数。
 * 推送通道是必要的：ipcRenderer.invoke 只能一问一答，而流式生成需要在
 * 一次 invoke 的整个生命周期里持续收到增量（llm:progress）。
 */
const subscribe = (channel, cb) => {
  const listener = (_event, payload) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  // 2.4 硬件检测：模型中心「检测我的电脑」与首次引导共用
  hardware: {
    scan: () => ipcRenderer.invoke('hardware:scan')
  },
  // 2.3 OCR：只暴露 OCR 资源目录，不把整个 resourcesPath 交给渲染层。
  ocrBase: (() => {
    const resourcesPath = process.resourcesPath || ''
    if (!resourcesPath) return null
    const sep = resourcesPath.includes('\\') ? '\\' : '/'
    return resourcesPath.replace(/[\\/]+$/, '') + sep + 'ocr'
  })(),
  isElectron: true,

  // 诊断事件（错误证据 / 网络 / 启动轨迹）。主进程负责脱敏和落盘。
  diag: {
    error: (payload) => ipcRenderer.invoke('diag:error', payload),
    format: (payload) => ipcRenderer.invoke('diag:error-format', payload),
    event: (payload) => ipcRenderer.invoke('diag:event', payload),
    network: (payload) => ipcRenderer.invoke('diag:network', payload),
    networkSnapshot: () => ipcRenderer.invoke('diag:network-snapshot'),
    startup: (payload) => ipcRenderer.invoke('diag:startup', payload),
    summary: () => ipcRenderer.invoke('diag:summary'),
    location: () => ipcRenderer.invoke('diag:location'),
    export: () => ipcRenderer.invoke('diag:export'),
    clear: () => ipcRenderer.invoke('diag:clear')
  },

  // 应用信息
  app: {
    version: () => ipcRenderer.invoke('app:version'),
    bootInfo: () => ipcRenderer.invoke('app:bootInfo'),
    startupHealth: () => ipcRenderer.invoke('app:startupHealth'),
    userDataPath: () => ipcRenderer.invoke('app:userDataPath'),
    // 数据目录占用（批次五 · 7b）：设置页「数据与存储」显示路径与体积明细。
    // 只读目录本身，不读文件内容。
    storageInfo: () => ipcRenderer.invoke('app:storageInfo'),
    // 数据明细中只允许安全类别的分项清理（缓存 / 诊断）。目录白名单在主进程。
    cleanupStorageCategory: (category) => ipcRenderer.invoke('app:cleanupStorageCategory', category),
    openPath: (p) => ipcRenderer.invoke('app:openPath', p),
    factoryReset: () => ipcRenderer.invoke('app:factoryReset'),
    quitAfterFactoryReset: () => ipcRenderer.invoke('app:quitAfterFactoryReset'),
    uninstallInfo: () => ipcRenderer.invoke('app:uninstallInfo'),
    uninstall: () => ipcRenderer.invoke('app:uninstall'),
    // 恢复出厂会清什么 / 会留什么：确认框照着它说话（清单本体在主进程 appIpc）
    factoryResetInfo: () => ipcRenderer.invoke('app:factoryResetInfo'),
    // 导出诊断信息：渲染层只传"界面侧"的一点点信息（版本、当前页、集合条数、
    // 运行期错误），环境与目录占用由主进程补 —— 见 main/appIpc.js 的 app:diagnostics。
    // 报告里只有计数，没有任何学生数据正文。
    diagnostics: (rendererInfo) => ipcRenderer.invoke('app:diagnostics', rendererInfo),
    // 一键导出诊断包（批次四 · 4C）：一个 zip，含环境 + 脱敏后的操作日志 +
    // 界面报错 + 条数统计 + 配置摘要。脱敏在主进程做（见 main/desensitize.js）。
    exportDiagnosticPackage: (payload) => ipcRenderer.invoke('app:exportDiagnosticPackage', payload),
    diagnosticPackagePreview: (payload) => ipcRenderer.invoke('app:diagnosticPackagePreview', payload),
    // 意见反馈 SMTP 直发（1.4；2.3.4 E5 起发件凭据为用户自备，存本机 userData）：
    // getSmtpStatus 返回掩码状态（不含授权码）；saveSmtp 只写不读回。
    feedbackGetSmtpStatus: () => ipcRenderer.invoke('feedback:getSmtpStatus'),
    feedbackSaveSmtp: (payload) => ipcRenderer.invoke('feedback:saveSmtp', payload),
    feedbackSendCode: (payload) => ipcRenderer.invoke('feedback:sendCode', payload),
    feedbackVerifyCode: (payload) => ipcRenderer.invoke('feedback:verifyCode', payload),
    feedbackSend: (payload) => ipcRenderer.invoke('feedback:send', payload)
  },

  // 自动更新（批次五 · 7d）。返回值一律形如 { ok, reason?, error?, state } ——
  // "没有更新源"也是一种结果，界面靠它说人话，而不是点了没反应。
  update: {
    status: () => ipcRenderer.invoke('update:getState'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    setStrategy: (strategy) => ipcRenderer.invoke('update:setStrategy', strategy),
    skipVersion: (version) => ipcRenderer.invoke('update:skipVersion', version),
    // 状态是主进程单方面推的（启动检查、后台下载），渲染层一问一答问不出来
    onStatus: (cb) => subscribe('update:status', cb)
  },

  // 离线激活码（1.1）。status 启动即查；activate 传激活码（可带空格/连字符）。
  // 主进程验签并落盘 userData/license.json，这里不缓存任何凭据。
  license: {
    status: () => ipcRenderer.invoke('license:status'),
    activate: (code) => ipcRenderer.invoke('license:activate', code),
    // 1.2 试用防换机：现场采集设备指纹（不落盘、不缓存）。
    // anchorParts = 试用记录里存的分量摘要（首启没有）。传过去让主进程
    // 顺手把"是不是同一台机器"判了 —— 判据只有 deviceId.js 一份，
    // 渲染层不重写一遍（写两份迟早分叉，而分叉时两边都"看着对"）。
    device: (anchorParts) => ipcRenderer.invoke('license:device', anchorParts),
    // 试用状态同步给主进程，供模型下载闸门使用（不包含任何业务数据）
    syncTrial: (payload) => ipcRenderer.invoke('license:syncTrial', payload)
  },

  // 数据备份与迁移
  backup: {
    export: (payload, options) => ipcRenderer.invoke('backup:export', payload, options),
    import: () => ipcRenderer.invoke('backup:import'),
    exportArchive: (payload, options) => ipcRenderer.invoke('backup:exportArchive', payload, options),
    autoExportArchive: (payload, options) => ipcRenderer.invoke('backup:autoExportArchive', payload, options),
    importArchive: () => ipcRenderer.invoke('backup:importArchive'),
    commitArchive: (payload) => ipcRenderer.invoke('backup:commitArchive', payload),
    discardArchive: (payload) => ipcRenderer.invoke('backup:discardArchive', payload),
    // options.dir 是用户设的备份目录（空 = 默认 userData/backups）
    autoExport: (payload, options) => ipcRenderer.invoke('backup:autoExport', payload, options),
    chooseDir: () => ipcRenderer.invoke('backup:chooseDir'),
    // 更新前备份（批次六 · 8a）：目录由主进程定，这里连一个路径参数都没有。
    // 读的是**文件名**（只能是 listPreUpdate 里出现过的那些），不是路径。
    preUpdateWrite: (payload) => ipcRenderer.invoke('backup:preUpdateWrite', payload),
    listPreUpdate: () => ipcRenderer.invoke('backup:listPreUpdate'),
    readPreUpdate: (name) => ipcRenderer.invoke('backup:readPreUpdate', name),
    // 旧数据检测（批次六 · 8b）：空库启动时找"还能救回来的那一份"。
    // 能扫哪些目录同样由主进程定死（默认备份目录 + 用户亲手选过的那个）；
    // 渲染层递回去的是扫描发出来的 **token**，不是路径。
    scanRecoverable: () => ipcRenderer.invoke('backup:scanRecoverable'),
    readRecoverable: (token) => ipcRenderer.invoke('backup:readRecoverable', token)
  },

  // 班级花名册档案包：渲染层生成条目，主进程负责 ZIP 与系统保存框。
  classArchive: {
    save: (payload) => ipcRenderer.invoke('class-archive:save', payload)
  },

  // 原生 PDF 导出（G-9）：渲染层把脱敏好的打印 HTML 交过来，主进程渲染后落盘。
  print: {
    exportPdf: (payload) => ipcRenderer.invoke('print:pdf', payload)
  },

  // `.ewclass` 班级交接包：manifest + 模块 JSON + SHA256SUMS。
  classPackage: {
    save: (payload) => ipcRenderer.invoke('class-package:save', payload),
    open: () => ipcRenderer.invoke('class-package:open')
  },

  // 班内局域网增量同步（ADR-011）。网络/密钥/游标在主进程，这里只有白名单方法；
  // 入站操作由主进程推给渲染层（onIncoming），渲染层经 mutation 落地后回执 applyResult。
  //
  // **班委端专属**：辅导员端连这个键都不挂（主进程也没注册对应通道，见
  // main/permissionPolicy.js 的 CHANNEL_EDITIONS）。用条件展开而不是挂一个空对象，
  // 是为了让"不存在"在渲染层表现为 `undefined`，调用方用 `?.` 一眼看得出来。
  ...(edition === 'cadre' ? { cadreSync: {
    init: (payload) => ipcRenderer.invoke('cadre-sync:init', payload),
    status: () => ipcRenderer.invoke('cadre-sync:status'),
    start: (payload) => ipcRenderer.invoke('cadre-sync:start', payload),
    stop: () => ipcRenderer.invoke('cadre-sync:stop'),
    // 退出班级：解除绑定并清空同步流水（业务记录仍在 IndexedDB）。
    unbind: () => ipcRenderer.invoke('cadre-sync:unbind'),
    generatePairCode: (payload) => ipcRenderer.invoke('cadre-sync:generate-pair-code', payload),
    pair: (payload) => ipcRenderer.invoke('cadre-sync:pair', payload),
    hello: (payload) => ipcRenderer.invoke('cadre-sync:hello', payload),
    localAddress: () => ipcRenderer.invoke('cadre-sync:local-address'),
    push: (payload) => ipcRenderer.invoke('cadre-sync:push', payload),
    pull: (payload) => ipcRenderer.invoke('cadre-sync:pull', payload),
    requestNodeRole: (payload) => ipcRenderer.invoke('cadre-sync:request-node-role', payload),
    nodeRoleState: (payload) => ipcRenderer.invoke('cadre-sync:node-role-state', payload),
    listNodeRoleRequests: () => ipcRenderer.invoke('cadre-sync:node-role-requests'),
    decideNodeRole: (payload) => ipcRenderer.invoke('cadre-sync:decide-node-role', payload),
    revoke: (payload) => ipcRenderer.invoke('cadre-sync:revoke', payload),
    setOutbox: (payload) => ipcRenderer.invoke('cadre-sync:set-outbox', payload),
    prune: (payload) => ipcRenderer.invoke('cadre-sync:prune', payload),
    setAttachments: (payload) => ipcRenderer.invoke('cadre-sync:set-attachments', payload),
    receivedAttachments: () => ipcRenderer.invoke('cadre-sync:received-attachments'),
    diagnostics: () => ipcRenderer.invoke('cadre-sync:diagnostics'),
    listAttachments: (payload) => ipcRenderer.invoke('cadre-sync:list-attachments', payload),
    getAttachment: (payload) => ipcRenderer.invoke('cadre-sync:get-attachment', payload),
    statAttachment: (payload) => ipcRenderer.invoke('cadre-sync:stat-attachment', payload),
    getAttachmentChunk: (payload) => ipcRenderer.invoke('cadre-sync:get-attachment-chunk', payload),
    downloadBlob: (payload) => ipcRenderer.invoke('cadre-sync:download-blob', payload),
    uploadBlob: (payload) => ipcRenderer.invoke('cadre-sync:upload-blob', payload),
    downloadSmallBlobs: (payload) => ipcRenderer.invoke('cadre-sync:download-small-blobs', payload),
    uploadSmallBlobs: (payload) => ipcRenderer.invoke('cadre-sync:upload-small-blobs', payload),
    advanceCursor: (payload) => ipcRenderer.invoke('cadre-sync:advance-cursor', payload),
    discover: (payload) => ipcRenderer.invoke('cadre-sync:discover', payload),
    conflict: (payload) => ipcRenderer.invoke('cadre-sync:conflict', payload),
    resolveConflict: (payload) => ipcRenderer.invoke('cadre-sync:resolve-conflict', payload),
    applyResult: (payload) => ipcRenderer.invoke('cadre-sync:apply-result', payload),
    onIncoming: (cb) => subscribe('cadre-sync:incoming', cb),
    onBlobProgress: (cb) => subscribe('cadre-sync:blob-progress', cb),
    onBlobReceived: (cb) => subscribe('cadre-sync:blob-received', cb)
  } } : {}),

  // AI 报告页：主进程写进 userData/reports 再交给系统浏览器打开。
  // 打包后 blob: 被 setWindowOpenHandler 拦掉，渲染层没有别的路能打开窗外页面。
  // exportDoc（1.3 工作总结）：docx/md 落盘 userData/exports 后系统打开。
  report: {
    open: (payload) => ipcRenderer.invoke('report:open', payload),
    exportDoc: (payload) => ipcRenderer.invoke('report:exportDoc', payload)
  },

  // 文档资料库
  docs: {
    addFile: (payload) => ipcRenderer.invoke('docs:addFile', payload),
    open: (payload) => ipcRenderer.invoke('docs:open', payload),
    openBundled: (payload) => ipcRenderer.invoke('docs:openBundled', payload),
    deleteFile: (payload) => ipcRenderer.invoke('docs:delete', payload),
    readAll: () => ipcRenderer.invoke('docs:readAll')
  },

  // 记录材料（v1）：一条业务记录多个附件。
  // 只认 owner 和 storedName，不认绝对路径。
  attachments: {
    addFile: (payload) => ipcRenderer.invoke('attachments:addFile', payload),
    readFile: (payload) => ipcRenderer.invoke('attachments:readFile', payload),
    openFile: (payload) => ipcRenderer.invoke('attachments:openFile', payload),
    revealFile: (payload) => ipcRenderer.invoke('attachments:revealFile', payload),
    deleteFile: (payload) => ipcRenderer.invoke('attachments:deleteFile', payload),
    restoreFile: (payload) => ipcRenderer.invoke('attachments:restoreFile', payload),
    purgeFile: (payload) => ipcRenderer.invoke('attachments:purgeFile', payload),
    listPresent: () => ipcRenderer.invoke('attachments:listPresent'),
    exportPackage: (payload) => ipcRenderer.invoke('attachments:exportPackage', payload),
    purgeTrash: (payload) => ipcRenderer.invoke('attachments:purgeTrash', payload)
  },

  // 政策文件库的附件（批次七 · 7A / 7C）。只认 storedName（主进程生成的那个落盘名），
  // 不认路径 —— openFile/revealFile 都是在主进程侧动文件的，路径得由它自己拼。
  policy: {
    addFile: (payload) => ipcRenderer.invoke('policy:addFile', payload),
    openFile: (payload) => ipcRenderer.invoke('policy:openFile', payload),
    deleteFile: (payload) => ipcRenderer.invoke('policy:deleteFile', payload),
    listFiles: () => ipcRenderer.invoke('policy:listFiles'),
    // 7C：内嵌预览要字节（PDF 交给 pdfjs 画进 canvas、图片进 blob: 的 <img>），
    // 以及"在资源管理器里选中这个文件"
    readFile: (payload) => ipcRenderer.invoke('policy:readFile', payload),
    revealFile: (payload) => ipcRenderer.invoke('policy:revealFile', payload)
  },

  // 竞赛条目的通知文件（批次七 · 7F）。与 policy 同一套形状、另一个目录
  // （userData/comp-files）—— 两边各自按自己的清单判断"文件还在不在本机"，
  // 共用一个目录会互相把对方的文件认成自己的。
  comp: {
    addFile: (payload) => ipcRenderer.invoke('comp:addFile', payload),
    openFile: (payload) => ipcRenderer.invoke('comp:openFile', payload),
    deleteFile: (payload) => ipcRenderer.invoke('comp:deleteFile', payload),
    listFiles: () => ipcRenderer.invoke('comp:listFiles'),
    readFile: (payload) => ipcRenderer.invoke('comp:readFile', payload),
    revealFile: (payload) => ipcRenderer.invoke('comp:revealFile', payload)
  },

  // 信息采集（批次八 · 10a）。**只有抓取这一件事**：把列表页的 HTML 取回来，
  // 解析交给渲染层（那边有真的 DOMParser，主进程这边要 querySelector 就得引库）。
  // 返回值一律形如 { ok, html, encoding, ... } 或 { ok:false, kind, error } ——
  // 抓不到是这类功能最常见的正常结果，界面每一条都要说得出是怎么回事。
  feeds: {
    fetch: (payload) => ipcRenderer.invoke('feeds:fetch', payload),
    // 10d：附件的**原始字节**（取文本那条路会把 PDF 用 TextDecoder 过一遍，
    // 那之后就再也还原不回去了）。超限是失败、不截断 —— 见 main/feeds/fetcher.js。
    fetchBinary: (payload) => ipcRenderer.invoke('feeds:fetchBinary', payload),
    // 采集的时钟（批次八 · 10b）：渲染层武装 / 解除，主进程到点推一个时间戳。
    // 为什么钟摆主进程、为什么不"睡到下一个到期时刻"，见 main/feeds/scheduler.js。
    schedule: (payload) => ipcRenderer.invoke('feeds:schedule', payload),
    onTick: (cb) => subscribe('feeds:tick', cb)
  },

  // 本地模型引擎
  llm: {
    status: () => ipcRenderer.invoke('llm:status'),
    load: (payload) => ipcRenderer.invoke('llm:load', payload),
    // 修正：这里曾经写死 `{ prompt }`，而 Ai.vue 传进来的本身就是一个对象，
    // 于是主进程收到的是 { prompt: { prompt, context, privacyMode } } —— 双重包装。
    // 主进程侧 String(对象) 得到 '[object Object]'，模型收到垃圾输入、界面照样显示"处理完成"。
    // 现在原样透传 payload（形状 { prompt, requestId }）；主进程侧另有一层下钻兼容历史形状。
    generate: (payload) => ipcRenderer.invoke('llm:generate', payload),
    cancel: () => ipcRenderer.invoke('llm:cancel'),
    listModels: () => ipcRenderer.invoke('llm:listModels'),
    switchModel: (payload) => ipcRenderer.invoke('llm:switchModel', payload),
    onProgress: (cb) => subscribe('llm:progress', cb),
    // v2.4 · Qwen3 双段输出：思考段独立通道（llm:thinking），渲染层先展示思考再展示结论
    onThinking: (cb) => subscribe('llm:thinking', cb),
    onDone: (cb) => subscribe('llm:done', cb)
  },

  // 云模型 Provider（DeepSeek / 通义千问 / 自定义 OpenAI 兼容端点）。
  // Key 只在主进程凭据仓；渲染层拿到的 providers 列表是掩码（不含 key）。
  cloud: {
    providers: () => ipcRenderer.invoke('cloud:providers'),
    policy: () => ipcRenderer.invoke('cloud:policy'),
    setConsent: (payload) => ipcRenderer.invoke('cloud:setConsent', payload),
    setMaster: (payload) => ipcRenderer.invoke('cloud:setMaster', payload),
    saveProvider: (payload) => ipcRenderer.invoke('cloud:saveProvider', payload),
    updateFlags: (payload) => ipcRenderer.invoke('cloud:updateFlags', payload),
    removeProvider: (payload) => ipcRenderer.invoke('cloud:removeProvider', payload),
    clearKey: (payload) => ipcRenderer.invoke('cloud:clearKey', payload),
    test: (payload) => ipcRenderer.invoke('cloud:test', payload),
    chat: (payload) => ipcRenderer.invoke('cloud:chat', payload),
    cancel: (payload) => ipcRenderer.invoke('cloud:cancel', payload),
    onProgress: (cb) => subscribe('cloud:progress', cb),
    onDone: (cb) => subscribe('cloud:done', cb)
  },

  // 语义检索（bge embedding，随包只读）。embed 收 { texts: string[] }。
  embedding: {
    status: () => ipcRenderer.invoke('embedding:status'),
    embed: (payload) => ipcRenderer.invoke('embedding:embed', payload)
  },

  // 模型分发（下载 / 删除 / 打开目录）
  models: {
    list: () => ipcRenderer.invoke('models:list'),
    download: (payload) => ipcRenderer.invoke('models:download', payload),
    cancelDownload: () => ipcRenderer.invoke('models:cancel'),
    deleteModel: (payload) => ipcRenderer.invoke('models:delete', payload),
    cleanupLegacy: () => ipcRenderer.invoke('models:cleanupLegacy'),
    openDir: () => ipcRenderer.invoke('models:openDir'),
    onProgress: (cb) => subscribe('models:progress', cb)
  },

  // 「连接外部网络」开关（批次八 · 8A）。**只有一个地方说话**：状态在主进程，
  // 界面问、界面改，另外还有一条主进程自己推的 `net:changed` —— 因为主进程
  // 会自己给外链弹原生对话框（选「打开并继续」就等于替用户把开关打开了），
  // 那时渲染层不经手，只能等这条推送。
  // grantOnce 是弹窗里「只这一次」的落点：单次、单动作、六十秒失效、不落盘。
  net: {
    getState: () => ipcRenderer.invoke('net:getState'),
    setEnabled: (payload) => ipcRenderer.invoke('net:setEnabled', payload),
    grantOnce: (kind) => ipcRenderer.invoke('net:grantOnce', kind),
    onChanged: (cb) => subscribe('net:changed', cb)
  },

  // 阶段D · 界面锁（PIN 校验 + 首次引导标记）。哈希只在主进程算，渲染层只见布尔。
  // 2.3.4 E6：已设 PIN 时 setPin/clearPin 都必须带 currentPin（旧 PIN），主进程侧再验一遍。
  // 2.4：忘记 PIN 的两条出路 —— verifyRecovery（用设置时签发的找回码）
  // 与 resetLock（既没 PIN 也没找回码时的最后一条，带确认口令，主进程侧校验）。
  // J2：自动上锁策略（setPolicy，存 lock.json）；主进程要求上锁时推 lock:requested，
  // 渲染层挂好锁屏遮罩后回 lock:prepared（托盘还原"先锁后显"的握手）。
  lock: {
    get: () => ipcRenderer.invoke('lock:get'),
    setPin: (pin, currentPin) => ipcRenderer.invoke('lock:setPin', { pin, currentPin }),
    verify: (pin) => ipcRenderer.invoke('lock:verify', { pin }),
    clearPin: (currentPin) => ipcRenderer.invoke('lock:clearPin', { currentPin }),
    verifyRecovery: (code) => ipcRenderer.invoke('lock:verifyRecovery', { code }),
    resetLock: (confirm) => ipcRenderer.invoke('lock:resetLock', { confirm }),
    setOnboarded: () => ipcRenderer.invoke('lock:setOnboarded'),
    setPolicy: (policy) => ipcRenderer.invoke('lock:setPolicy', policy),
    onRequested: (cb) => subscribe('lock:requested', cb),
    prepared: () => ipcRenderer.invoke('lock:prepared')
  }
})
