/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 云模型 Provider 凭据仓（云模型 · 阶段 A）。
 *
 * 安全立场：
 *   · API Key 只住在主进程（`safeStorage` 系统凭据加密，Windows DPAPI / macOS Keychain）。
 *     渲染层经 status()/list() 只能拿到 **掩码**（`sk-…****`），永不收到明文。
 *   · 配置（baseUrl / model / enabled / isDefault / allowSample）与 Key **分文件**存放：
 *     key 加密文件 + config 普通 JSON，两者都走 atomicWrite（同目录临时文件 + rename）。
 *   · 支持清除密钥（removeProvider 同时删 key + config）。
 *   · 日志 / 诊断包 / 错误提示 / 导出永不落 Key（错误分类见 cloudClient，不拼 authorization）。
 *
 * 与 smtpStore 的同族但刻意不同：
 *   smtpStore 是"单份邮箱授权码"，这里要多 Provider、多开关、设默认，还必须是
 *   系统凭据加密（Key 是线上计费凭证，泄露后果比发一封邮件严重）。
 *
 * safeStorage 不可用时（headless 测试 / 极端环境）降级为**仅内存**：能配置、能测连接、
 * 能本次运行内可用，但**不落盘 Key**，重启即失效——宁可丢配置也不把 Key 明文写到磁盘。
 */

// safeStorage 由外部注入（electron），这样本文件能进 node 单测而不 require electron。
/** @type {any} */
let _safeStorageAccessor = null

const CONFIG_FILE = 'cloud-model-config.json'
const KEY_FILE = 'cloud-model-keys.bin'
// 同意 / 总开关是**使用策略**，不是凭据：单独一份文件，不放进 config（那里面是 Provider
// 配置），也不与 key 混在一起。主进程据此在真正出网前多一道闸（见 cloudModelIpc）。
const POLICY_FILE = 'cloud-model-policy.json'
// 同意版本：结构或口径变化时递增，迫使旧同意失效，用户需重新确认一次。
const CONSENT_VERSION = 1

/**
 * 掩码一个 Key：只给首尾做展示，绝不可逆。
 * 形如 sk-0123…abcd（长度不足时打成一串 *）。
 * @param {string} key
 */
function maskKey(key) {
  const s = String(key || '').trim()
  if (!s) return ''
  if (s.length <= 8) return '*'.repeat(s.length)
  return `${s.slice(0, 4)}…${s.slice(-4)}`
}

/**
 * 归一一份 Provider 配置（不含 key）。baseUrl 必须是 http/https；model 非空；
 * id 必须是白名单 Provider。
 * @param {string} id
 * @param {any} raw
 * @returns {{ok:boolean, cfg?:any, error?:string}}
 */
function normalizeProviderConfig(id, raw) {
  const pid = String(id || '')
  if (!pid) return { ok: false, error: '缺少 Provider 标识' }
  let baseUrl = String((raw && raw.baseUrl) || '').trim()
  const model = String((raw && raw.model) || '').trim()
  if (!baseUrl) return { ok: false, error: 'API Base URL 不能为空' }
  try {
    const u = new URL(baseUrl)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return { ok: false, error: 'API Base URL 只支持 http/https' }
    }
    baseUrl = baseUrl.replace(/\/+$/, '')
  } catch (_) {
    return { ok: false, error: 'API Base URL 无法解析' }
  }
  if (!model) return { ok: false, error: '模型名称不能为空' }
  return {
    ok: true,
    cfg: {
      id: pid,
      baseUrl,
      model,
      enabled: raw && raw.enabled === true,
      isDefault: raw && raw.isDefault === true,
      // 安全默认：样本**默认不发送**（只有当用户显式勾选 allowSample 才放行）。
      // 之前缺省为 true，等于"没看过隐私说明就先默认公开样本"，方向反了。
      allowSample: raw && raw.allowSample === true
    }
  }
}

/**
 * @param {object} o
 * @param {Function} o.userDataDir  应用数据目录
 * @param {{ isEncryptionAvailable?:Function, encryptString?:Function, decryptString?:Function }} [o.safeStorage]
 *   electron.safeStorage；不传则降级为仅内存（key 不落盘）。
 * @param {typeof import('fs')} [o.fs]
 * @param {typeof import('path')} [o.path]
 */
function createCloudCredStore({ userDataDir, safeStorage, fs = require('fs'), path = require('path') }) {
  const dir = () => String(userDataDir() || '')
  const configFile = () => path.join(dir(), CONFIG_FILE)
  const keyFile = () => path.join(dir(), KEY_FILE)
  const policyFile = () => path.join(dir(), POLICY_FILE)

  const { writeJsonAtomic, writeFileAtomic } = require('../../atomicWrite')

  /** 本次运行内的 Key 表（内存态；safeStorage 不可用时唯一的 Key 存放处）。 */
  /** @type {Map<string, string>} */
  const keysInMemory = new Map()

  // 启动时把磁盘上的已加密 Key 解出来放内存（这样 chat/test 无需每次解密）。
  // 文件损坏 / safeStorage 不识别（换机、系统账号变更）→ 视为未配置，不抛。
  loadKeysFromDisk()

  function loadKeysFromDisk() {
    try {
      const buf = fs.readFileSync(keyFile())
      if (!safeStorage || !safeStorage.decryptString) return
      const json = safeStorage.decryptString(buf)
      const obj = JSON.parse(json)
      if (obj && typeof obj === 'object') {
        for (const [k, v] of Object.entries(obj)) {
          if (typeof v === 'string' && v) keysInMemory.set(k, v)
        }
      }
    } catch (_) { /* 损坏/换机 = 未配置 */ }
  }

  /** 把所有内存 Key 加密落盘；safeStorage 不可用时不落（返回 false）。 */
  function persistKeys() {
    if (!safeStorage || !safeStorage.encryptString) return false
    const obj = {}
    for (const [k, v] of keysInMemory.entries()) obj[k] = v
    const enc = safeStorage.encryptString(JSON.stringify(obj))
    writeFileAtomic(keyFile(), enc, { fs })
    return true
  }

  /** 读全部配置（不含 key），返回数组。 */
  function readConfig() {
    try {
      const arr = JSON.parse(fs.readFileSync(configFile(), 'utf8'))
      if (!Array.isArray(arr)) return []
      return arr.filter((/** @type {any} */ c) => c && typeof c === 'object' && typeof c.id === 'string')
    } catch (_) {
      return []
    }
  }

  function writeConfig(arr) {
    const dirPath = dir()
    if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true })
    writeJsonAtomic(configFile(), arr, { fs })
  }

  /**
   * 读取云端使用策略（同意状态 + 总开关）。缺省 = 总开关关、未同意。
   * 损坏 / 缺文件一律回落安全默认，不抛。
   * @returns {{ masterEnabled: boolean, consented: boolean, consentVersion: number, consentedAt: string }|null}
   */
  function readPolicy() {
    try {
      const obj = JSON.parse(fs.readFileSync(policyFile(), 'utf8'))
      if (!obj || typeof obj !== 'object') return null
      return {
        masterEnabled: obj.masterEnabled === true,
        consented: obj.consented === true && Number(obj.consentVersion || 0) === CONSENT_VERSION,
        consentVersion: Number(obj.consentVersion || 0),
        consentedAt: typeof obj.consentedAt === 'string' ? obj.consentedAt : ''
      }
    } catch (_) {
      return null
    }
  }

  /** 回填缺省策略对象（读不到文件或文件缺字段时统一从这里取）。 */
  function defaultPolicy() {
    return { masterEnabled: false, consented: false, consentVersion: 0, consentedAt: '' }
  }

  function writePolicy(policy) {
    const dirPath = dir()
    if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true })
    writeJsonAtomic(policyFile(), policy, { fs })
  }

  /**
   * 是否允许真正出网：总开关开 + 同意版本匹配。供 IPC 层在 test/chat 前调用。
   * 只回布尔与原因，不含任何凭据。
   * @returns {{ok:boolean, reason?:string}}
   */
  function isCloudAllowed() {
    const p = readPolicy() || defaultPolicy()
    if (!p.masterEnabled) return { ok: false, reason: '云端模型总开关未开启' }
    if (!p.consented) return { ok: false, reason: '尚未勾选云端联网知情同意' }
    return { ok: true }
  }

  /** 记录同意（版本匹配当前 CONSENT_VERSION 才算真同意）。 */
  function setConsent(consented) {
    const p = readPolicy() || defaultPolicy()
    p.consented = !!consented
    p.consentVersion = consented ? CONSENT_VERSION : 0
    p.consentedAt = consented ? new Date().toISOString() : ''
    writePolicy(p)
    return { ok: true, policy: p }
  }

  /** 总开关（一键关闭云端 / 离线模式）。 */
  function setMasterEnabled(enabled) {
    const p = readPolicy() || defaultPolicy()
    p.masterEnabled = !!enabled
    writePolicy(p)
    return { ok: true, policy: p }
  }

  function policy() {
    return readPolicy() || defaultPolicy()
  }

  /** 给渲染层/界面的掩码列表：**永不含 key 明文**，附带云端使用策略。 */
  function list() {
    const sinceDefault = readConfig().map((/** @type {any} */ c) => ({
      id: c.id,
      baseUrl: c.baseUrl,
      model: c.model,
      enabled: !!c.enabled,
      isDefault: !!c.isDefault,
      allowSample: c.allowSample === true,
      hasKey: keysInMemory.has(String(c.id))
    }))
    // 保证最多一个 isDefault（防历史脏数据）
    let seenDefault = false
    for (const c of sinceDefault) {
      if (c.isDefault) {
        if (seenDefault) c.isDefault = false
        else seenDefault = true
      }
    }
    return sinceDefault
  }

  /** 内部：拿明文 key（仅主进程 chat/test 用）。 */
  function keyOf(id) {
    return keysInMemory.get(String(id)) || ''
  }

  /**
   * 保存/更新一个 Provider（含可选 key）。key 传空串表示"不改变现有 key"；
   * 传非空则覆盖。id 未知由调用方（IPC 层）挡，这里只做结构校验。
   * @param {any} input
   */
  function save(input) {
    const id = String((input && input.id) || '')
    const n = normalizeProviderConfig(id, input)
    if (!n.ok) return { ok: false, error: n.error }
    const cfg = n.cfg
    const nextKey = input && input.key ? String(input.key).trim() : ''

    const arr = readConfig().filter((/** @type {any} */ c) => c.id !== id)
    arr.push({ id: cfg.id, baseUrl: cfg.baseUrl, model: cfg.model, enabled: cfg.enabled, isDefault: cfg.isDefault, allowSample: cfg.allowSample })
    if (cfg.isDefault) {
      for (const c of arr) if (c.id !== cfg.id) c.isDefault = false
    }
    writeConfig(arr)
    if (nextKey) {
      keysInMemory.set(id, nextKey)
      const persisted = persistKeys()
      if (!persisted && safeStorage == null) {
        // safeStorage 不可用：key 只在本运行期内存里有效，界面要告知。
        return { ok: true, status: list(), ephemeral: true, note: '本机不支持系统凭据加密，API Key 仅本次运行有效，重启后需重新填写。' }
      }
    }
    return { ok: true, status: list() }
  }

  /** 更新开关/默认位（不碰 key）。 */
  function updateFlags(id, patch) {
    const sid = String(id || '')
    const arr = readConfig()
    const target = arr.find((/** @type {any} */ c) => c.id === sid)
    if (!target) return { ok: false, error: '未找到该 Provider 配置' }
    if (typeof patch.enabled === 'boolean') target.enabled = patch.enabled
    if (typeof patch.allowSample === 'boolean') target.allowSample = patch.allowSample
    if (patch.isDefault === true) {
      for (const c of arr) c.isDefault = false
      target.isDefault = true
    }
    writeConfig(arr)
    return { ok: true, status: list() }
  }

  /** 删除 Provider：同时删除配置与 Key。 */
  function remove(id) {
    const sid = String(id || '')
    const arr = readConfig().filter((/** @type {any} */ c) => c.id !== sid)
    writeConfig(arr)
    keysInMemory.delete(sid)
    persistKeys()
    return { ok: true, status: list() }
  }

  /** 清除某个 Provider 的 Key（保留配置）。 */
  function clearKey(id) {
    keysInMemory.delete(String(id || ''))
    persistKeys()
    return { ok: true, status: list() }
  }

  /** 挑出当前应使用的 Provider（enabled 且优先 isDefault，否则第一个 enabled）。 */
  function active() {
    const listArr = list()
    const enabled = listArr.filter((/** @type {any} */ c) => c.enabled && c.hasKey)
    const def = enabled.find((/** @type {any} */ c) => c.isDefault)
    const pick = def || enabled[0] || null
    if (!pick) return null
    const cfgArr = readConfig().find((/** @type {any} */ c) => c.id === pick.id)
    return { ...pick, ...(cfgArr || {}), key: keyOf(pick.id) }
  }

  return {
    list, save, updateFlags, remove, clearKey, active, keyOf, maskKey, configFile, keyFile, persistKeys,
    isCloudAllowed, setConsent, setMasterEnabled, policy, policyFile
  }
}

module.exports = {
  createCloudCredStore,
  normalizeProviderConfig,
  maskKey,
  CONFIG_FILE,
  KEY_FILE,
  POLICY_FILE,
  CONSENT_VERSION
}
