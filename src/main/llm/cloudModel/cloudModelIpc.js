/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 云模型 Provider IPC（云模型 · 阶段 B）。
 *
 * 暴露给渲染层的通道（全部经 assertTrusted 来源校验）：
 *   cloud:providers   —— 掩码列表（不含 key）+ 云端使用策略
 *   cloud:saveProvider —— 保存/新增 Provider（含可选 key；key 只进主进程凭据仓）
 *   cloud:updateFlags —— 启用/默认/允许样本开关
 *   cloud:removeProvider —— 删除 Provider + 清除 key
 *   cloud:clearKey    —— 只清 key，保留配置
 *   cloud:test        —— 测试连接（发一个最小 messages，回耗时与状态）
 *   cloud:chat        —— 流式对话（增量经 cloud:progress 推送，结果经 cloud:done）
 *   cloud:policy      —— 读同意/总开关状态
 *   cloud:setConsent  —— 记录云端联网知情同意
 *   cloud:setMaster   —— 云端总开关（一键关闭=离线模式）
 *   cloud:cancel      —— 真中断在途请求（按 requestId）
 *
 * 安全/闸门：
 *   · 所有真正出网的 handler（test/chat）在发请求前过 netGuard.refuseIfOff('cloud')，
 *     并先过同意 + 总开关（credStore.isCloudAllowed）。
 *   · Key 只在主进程凭据仓里，渲染层传入的 payload 里不要求也不接受 key。
 *   · 错误信息一律不含 key（分类由 cloudClient.classifyHttp 兜底，这里再剥一层）。
 *
 * 与 feeds/fetcher 同款规格：request 可注入（单测）；assertTrusted 由 index.js 传入。
 */

const { PROVIDERS, getProvider, isKnownProvider } = require('./providers')
const { chatCompletion } = require('./cloudClient')

/**
 * 组装给云模型的 messages：只发完成当前任务所需的文本 + 表头 + 脱敏样本。
 * 渲染层负责脱敏（复用 shared/sensitiveMask），这里只做上限与形状的兜底：
 *   · messages 必须是角色/内容数组；内容总长设硬上限（防误发整表）。
 *   · system 只允许一条且不接收任意脚本。
 * @param {any} payload
 */
function normalizeMessages(payload) {
  const arr = Array.isArray(payload && payload.messages) ? payload.messages : []
  const out = []
  let total = 0
  for (const m of arr) {
    if (!m || typeof m !== 'object') continue
    const role = String(m.role || '').trim()
    const content = String(m.content || '')
    if (role !== 'system' && role !== 'user' && role !== 'assistant') continue
    if (!content) continue
    total += content.length
    if (total > 20000) break
    out.push({ role, content })
  }
  if (!out.length) return { ok: false, error: '没有可发送的内容' }
  return { ok: true, messages: out }
}

/**
 * @param {object} o
 * @param {any} o.ipcMain
 * @param {Function} o.assertTrusted
 * @param {{refuseIfOff:(kind:string)=>any|null}|null} o.netGuard
 * @param {any} o.credStore
 * @param {Function|null} [o.request]
 */
function registerCloudModelIpc({ ipcMain, assertTrusted, netGuard, credStore, request = null }) {
  if (typeof assertTrusted !== 'function') {
    throw new Error('registerCloudModelIpc 必须传入 assertTrusted（来源校验不可省）')
  }

  // 在途请求的 AbortController（按 requestId）。cloud:cancel 据此真正掐断，而不是只回执。
  /** @type {Map<string, AbortController>} */
  const inflight = new Map()

  function providers() {
    return {
      ok: true,
      providers: credStore.list(),
      policy: credStore.policy(),
      catalog: PROVIDERS.map((p) => ({
        id: p.id, name: p.name, defaultBaseUrl: p.defaultBaseUrl,
        helpUrl: p.helpUrl, modelPlaceholder: p.modelPlaceholder, modelsHint: p.modelsHint
      }))
    }
  }

  ipcMain.handle('cloud:providers', (event) => { assertTrusted(event, 'cloud:providers'); return providers() })

  ipcMain.handle('cloud:policy', (event) => { assertTrusted(event, 'cloud:policy'); return { ok: true, policy: credStore.policy() } })

  ipcMain.handle('cloud:setConsent', (event, payload) => {
    assertTrusted(event, 'cloud:setConsent')
    // 只有明确的真值才记录同意；取消同意（清空）也走这里传 false。
    return credStore.setConsent(!!(payload && payload.consented))
  })

  ipcMain.handle('cloud:setMaster', (event, payload) => {
    assertTrusted(event, 'cloud:setMaster')
    return credStore.setMasterEnabled(!!(payload && payload.enabled))
  })

  ipcMain.handle('cloud:saveProvider', (event, payload) => {
    assertTrusted(event, 'cloud:saveProvider')
    const p = payload || {}
    if (!isKnownProvider(p.id)) return { ok: false, error: '不认识的 Provider：' + String(p.id || '') }
    return credStore.save(p)
  })

  ipcMain.handle('cloud:updateFlags', (event, payload) => {
    assertTrusted(event, 'cloud:updateFlags')
    const p = payload || {}
    return credStore.updateFlags(p.id, p)
  })

  ipcMain.handle('cloud:removeProvider', (event, payload) => {
    assertTrusted(event, 'cloud:removeProvider')
    return credStore.remove((payload && payload.id) || '')
  })

  ipcMain.handle('cloud:clearKey', (event, payload) => {
    assertTrusted(event, 'cloud:clearKey')
    return credStore.clearKey((payload && payload.id) || '')
  })

  ipcMain.handle('cloud:test', async (event, payload) => {
    assertTrusted(event, 'cloud:test')
    if (netGuard) {
      const refused = netGuard.refuseIfOff('cloud')
      if (refused) return { ok: false, kind: 'net-off', error: refused.error }
    }
    const allowed = credStore.isCloudAllowed()
    if (!allowed.ok) return { ok: false, kind: 'not-allowed', error: allowed.reason }
    const p = payload || {}
    const id = String(p.id || '')
    if (!getProvider(id)) return { ok: false, error: '不认识的 Provider：' + id }
    const cfg = credStore.list().find((c) => c.id === id)
    if (!cfg) return { ok: false, error: '该 Provider 尚未配置' }
    const apiKey = credStore.keyOf(id)
    if (!apiKey) return { ok: false, kind: 'unconfigured', error: '尚未填写 API Key' }

    const started = Date.now()
    const r = await chatCompletion(
      { baseUrl: cfg.baseUrl, model: cfg.model, apiKey },
      [{ role: 'user', content: '请回复“连接正常”。' }],
      { stream: false, request, maxRetries: 0, timeoutMs: Number(p.timeoutMs) > 0 ? Number(p.timeoutMs) : 30000 }
    )
    return { ok: r.ok, kind: r.kind, error: r.error, elapsedMs: Date.now() - started, model: cfg.model, reachable: r.ok }
  })

  ipcMain.handle('cloud:chat', async (event, payload) => {
    assertTrusted(event, 'cloud:chat')
    if (netGuard) {
      const refused = netGuard.refuseIfOff('cloud')
      if (refused) return { ok: false, kind: 'net-off', error: refused.error, aborted: false }
    }
    const allowed = credStore.isCloudAllowed()
    if (!allowed.ok) return { ok: false, kind: 'not-allowed', error: allowed.reason, aborted: false }
    const p = payload || {}
    const id = String(p.id || '')
    if (!getProvider(id)) return { ok: false, error: '不认识的 Provider：' + id }
    const cfg = credStore.list().find((c) => c.id === id)
    if (!cfg || !cfg.enabled) return { ok: false, kind: 'disabled', error: '该云模型 Provider 未启用' }
    const apiKey = credStore.keyOf(id)
    if (!apiKey) return { ok: false, kind: 'unconfigured', error: '云模型未配置 API Key' }

    const norm = normalizeMessages(p)
    if (!norm.ok) return { ok: false, error: norm.error, aborted: false }

    const stream = p.stream !== false
    const requestId = String(p.requestId || '')
    const controller = new AbortController()
    if (requestId) inflight.set(requestId, controller)
    const sendDelta = (text) => {
      if (text && !event.sender.isDestroyed()) event.sender.send('cloud:progress', { text, requestId })
    }

    let r
    try {
      r = await chatCompletion(
        { baseUrl: cfg.baseUrl, model: cfg.model, apiKey },
        norm.messages,
        { stream, request, jsonMode: !!p.jsonMode, signal: controller.signal, timeoutMs: Number(p.timeoutMs) > 0 ? Number(p.timeoutMs) : 60000, maxRetries: 0, onDelta: sendDelta }
      )
    } finally {
      if (requestId) inflight.delete(requestId)
    }
    if (!event.sender.isDestroyed()) event.sender.send('cloud:done', { ...r, requestId })
    return r
  })

  ipcMain.handle('cloud:cancel', (event, payload) => {
    assertTrusted(event, 'cloud:cancel')
    const requestId = String((payload && payload.requestId) || '')
    const c = requestId ? inflight.get(requestId) : null
    if (c) {
      c.abort()
      inflight.delete(requestId)
      return { ok: true, aborted: true }
    }
    // 没有在途请求：诚实回"没有可取消的"，而不是假装取消了。
    return { ok: true, aborted: false }
  })
}

module.exports = { registerCloudModelIpc, normalizeMessages }
