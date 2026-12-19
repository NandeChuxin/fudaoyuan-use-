/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


/**
 * 「连接外部网络」开关 —— 主进程这一侧的**唯一**一份状态（批次八 · 8A）。
 *
 * ## 为什么要有这个文件
 *
 * 界面上到处写着「不联网、不上传」，可这个程序确实有几条会主动出网的路：
 * 下载本地模型（CDN）、检查软件更新、抓取用户自己填的资讯页面、把链接交给
 * 系统浏览器（含反馈的 mailto）。这四条路各自散在 modelManager / autoUpdater /
 * feeds / index 里，谁也不知道"现在到底能不能出网"。
 *
 * 于是把开关做成**一个地方说话**：默认关闭；关着的时候上面四条路一律不发出
 * 请求，除非用户刚刚针对**那一条**点过「只这一次」。
 *
 * ## ⚠️ 加新的出网调用必须同时加闸门
 *
 * 新增任何一处 `http.request` / `shell.openExternal` / `fetch`，都必须在调用前
 * 问一次 `refuseIfOff(kind)` 并把它返回的拒绝载荷原样交回界面。这条规矩由
 * `tests/netCallSites.test.js` 按**源码扫描**盯着 —— 因为"忘了加闸门"这件事
 * 在运行时完全看不出来：功能照常工作，只是开关对它无效。
 *
 * ## 为什么状态放在主进程、而不是 store.settings
 *
 * 渲染层的设置存在 IndexedDB 里，**主进程读不到**（autoUpdater.js 里那条
 * "在主进程拿不到"说的就是这件事），而真正的请求全在主进程发生。所以这里照
 * update-pref.json / model-pref.json 的先例，自己持有一份 userData 下的
 * `net-pref.json`。连带的好处是：它不随备份包走 —— 一条"是否同意出网"的
 * 设置，不该跟着备份文件换一台机器继续生效。
 *
 * ## 不 import electron
 *
 * `userDataDir` 由外部注入（照 autoUpdater / modelManager 的做法），这样它能
 * 进 node 环境的单测，也能被任何一个主进程模块 require 而不引起循环依赖。
 */

/**
 * 六种出网动作。`link`/`mailto` 沿着 index.js 里 EXTERNAL_PROTOCOLS 的拆分走。
 *
 * `feedback` 是 SMTP 直发（feedbackIpc → mailSender），与 `mailto` 不是一回事：
 * mailto 是把系统邮件客户端调起来（用户自己点发送），feedback 是主进程拿着内置
 * 中继凭据直接投递。渲染层早就在调 `ensureNet('feedback')`，而这张表里没有这个名字 ——
 * 于是那条路一直落到 refuseIfOff 的"不认识的动作"分支：弹窗文案兜底成 link 那条，
 * 「只这一次」的放行也永远登记不上，等于反馈发信完全没有闸门（2026-10 评审发现）。
 */
const NET_KINDS = ['model', 'update', 'feed', 'link', 'mailto', 'feedback', 'cloud']

/** 偏好文件。机器偏好，不是业务数据。 */
const PREF_FILE = 'net-pref.json'

/** 一次性放行的存活时间：够用户点完「只这一次」再看一次弹窗的功夫 */
const DEFAULT_TTL_MS = 60000

/** 关着的时候统一这句话。与界面弹窗里那句一致，所以绕过界面也不会看到莫名其妙的话。 */
const REFUSAL_TEXT = '「连接外部网络」是关闭的，这次请求没有发出去。'

/** 读偏好：文件缺失、读不动、JSON 坏了、类型不对 —— 一律当"没开"。永不抛。 */
/** @param {any} file @param {any} fs */
function readPref(file, fs) {
  try {
    const raw = fs.readFileSync(file, 'utf8')
    const v = JSON.parse(raw)
    return v && typeof v === 'object' ? v : {}
  } catch (_) {
    return {}
  }
}

/** @param {any} file @param {any} pref @param {any} fs */
function writePref(file, pref, fs) {
  try {
    fs.writeFileSync(file, JSON.stringify(pref, null, 2), 'utf8')
    return true
  } catch (_) {
    return false
  }
}

/**
 * 建一个网络开关。
 *
 * 一条参数只写一条 `@param`（这几种写法混着写会互相覆盖，见 appStore 那次的教训）。
 * fs / path / now / log 都是注入的 Node 模块或替身，类型给 `any` ——
 * 这里编一份精确形状只会限制单测塞假件，而它们本来就不是"这份代码的形状"。
 *
 * @param {{userDataDir?:string, fs?:any, path?:any, now?:Function, ttlMs?:number, log?:Function}} [o]
 *   userDataDir：偏好文件落点（app.getPath('userData')）。可缺省 ——
 *   不给就是"没有落点"，不写偏好文件。
 */
function createNetGuard({
  userDataDir,
  fs = require('fs'),
  path = require('path'),
  now = () => Date.now(),
  ttlMs = DEFAULT_TTL_MS,
  log = () => {}
} = {}) {
  const prefFile = userDataDir ? path.join(userDataDir, PREF_FILE) : null
  const pref = prefFile ? readPref(prefFile, fs) : {}

  // 默认**关闭**：`=== true` 而不是真值判断 —— 坏文件里写着 "yes" / 1 / "true"
  // 都必须是关闭。这是这个开关唯一不能出错的方向。
  let enabled = pref.enabled === true

  /** kind → 过期时刻。**只在内存里**：一次性放行绝不能活过一次重启。 */
  const pending = new Map()

  function dropExpired() {
    const t = now()
    for (const [kind, expiresAt] of pending) if (!(expiresAt > t)) pending.delete(kind)
  }

  function isEnabled() {
    return enabled === true
  }

  function getState() {
    dropExpired()
    return { enabled: isEnabled(), ttlMs, pending: [...pending.keys()] }
  }

  /** @param {any} next */
  function setEnabled(next) {
    enabled = next === true
    // 关掉开关必须顺手把还活着的一次性放行清掉：否则"我刚关了它"之后
    // 六十秒内那一条仍然走得出去，而界面上已经显示"已关闭"。
    if (!enabled) pending.clear()
    else dropExpired()
    const ok = prefFile ? writePref(prefFile, {
      version: 1,
      enabled,
      updatedAt: new Date(now()).toISOString()
    }, fs) : false
    if (!ok) log('[网络] 偏好写入失败，开关只在本次运行内有效')
    // 写失败也返回 ok:true：内存里那份已经改了，功能是好的，
    // 只是重启后会回到默认。抛出去只会让界面弹一个用户无法理解的错误。
    return { ok: true, enabled: isEnabled(), persisted: ok }
  }

  /** @param {any} kind */
  function grantOnce(kind) {
    if (!NET_KINDS.includes(kind)) {
      return { ok: false, error: `不认识的网络动作：${String(kind)}` }
    }
    dropExpired()
    const expiresAt = now() + ttlMs
    pending.set(kind, expiresAt)
    return { ok: true, kind, expiresAt }
  }

  /**
   * 消费一次性放行。
   *
   * 检查与删除之间**没有 await**，Node 是单线程，所以这一对操作相对其它 IPC
   * handler 是原子的 —— 两次并发的 `models:download` 只会有一个拿到放行，
   * 另一个照常被拒。
   */
  /** @param {any} kinds */
  function consumeOnce(kinds) {
    dropExpired()
    const list = Array.isArray(kinds) ? kinds : [kinds]
    for (const kind of list) {
      if (pending.has(kind)) {
        pending.delete(kind)
        return kind
      }
    }
    return ''
  }

  /**
   * 调用点**唯一**该用的门。
   *
   * @returns {null|{ok:false,reason:'net-off',kind:string,error:string}}
   *   放行时返回 null（照 `if (refusal) return refusal` 的写法用）。
   */
  /** @param {any} kind */
  function refuseIfOff(kind) {
    if (isEnabled()) return null
    if (consumeOnce(kind)) return null
    return { ok: false, reason: 'net-off', kind, error: REFUSAL_TEXT }
  }

  return { isEnabled, setEnabled, grantOnce, consumeOnce, refuseIfOff, getState, prefFile }
}

module.exports = {
  createNetGuard,
  NET_KINDS,
  PREF_FILE,
  DEFAULT_TTL_MS,
  REFUSAL_TEXT
}
