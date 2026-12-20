/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * OpenAI 兼容 Chat Completions 客户端（云模型 · 阶段 A）。
 *
 * 只做一件事：把一段 messages 交给配置好的 Provider，解析非流式和流式（SSE）响应。
 * 网络闸门（netGuard.refuseIfOff('cloud')）由 **IPC 层**（cloudModelIpc）负责，
 * 不放在这里 —— 本文件像 feeds/fetcher 那样把 request 做成可注入，便于 node 单测
 * 直接喂假 response。
 *
 * 错误分类（失败要给用户「能做的下一步」，不拼 authorization、不回 key）：
 *   · auth         401/403 —— Key 无效 / 未授权
 *   · rate-limit   429 —— 限流 / 额度不足
 *   · model        ？model 不存在（400 里 models.* / model_not_found 等）
 *   · timeout      —— 超时
 *   · network      —— DNS / 连不上 / 断流
 *   · http         —— 其它非 2xx
 *   · aborted      —— 用户取消
 *
 * 流式（stream:true）：SSE 按 \n\n 分帧，逐帧 `data: {...}`，`data: [DONE]` 结束；
 *   choices[0].delta.content 增量交给 onDelta。非流式：choices[0].message.content 整体返回。
 *
 * 超时：连接 + 首字节与整体都设 deadline（同 feeds/fetcher 的「慢滴」防护）。
 * 重试：**有限次**且只对可恢复错误（network/timeout/5xx），不重试 4xx（避免重复扣费）。
 */

const http = require('http')
const https = require('https')

const DEFAULT_TIMEOUT_MS = 60000
const MAX_RETRIES = 1 // 首查 + 1 次重试，避免重复扣费

/**
 * 从错误里归类出用户能看懂的一档。
 * @param {number} status
 * @param {string} bodyText
 */
function classifyHttp(status, bodyText = '') {
  const s = Number(status) || 0
  if (s === 401 || s === 403) return { kind: 'auth', error: '鉴权失败：API Key 无效或未授权（HTTP ' + s + '）。请检查 Key 是否正确、是否还有额度。' }
  if (s === 429) return { kind: 'rate-limit', error: '被限流或额度不足（HTTP 429）。请稍后再试，或检查账户余额/免费额度。' }
  if (/model_not_found|does not exist|model.*not.*found|invalid.*model/i.test(bodyText)) {
    return { kind: 'model', error: '模型不存在：请检查填写的模型名是否与所选 Provider 的官方模型名一致。' }
  }
  if (s >= 500) return { kind: 'server', error: '服务端错误（HTTP ' + s + '），可稍后重试。' }
  if (s >= 400) return { kind: 'http', error: '请求被拒绝（HTTP ' + s + '）：' + (bodyText.slice(0, 200) || '请检查参数') }
  return { kind: 'http', error: '请求失败（HTTP ' + s + '）' }
}

/** 拼 OpenAI 兼容请求头（不含任何抓取网页模拟 UA）。 */
function buildHeaders(apiKey) {
  return {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + String(apiKey || '')
  }
}

/**
 * 发起一次 Chat Completions 调用。
 *
 * @param {{ baseUrl:string, model:string, apiKey:string }} provider
 * @param {Array<{role:string, content:string}>} messages
 * @param {{ stream?:boolean, temperature?:number, maxTokens?:number, jsonMode?:boolean, onDelta?:(t:string)=>void, signal?:AbortSignal, timeoutMs?:number, request?:Function, maxRetries?:number }} [opts]
 *   request 注入：签名 (url, {method, headers, body, timeoutMs, signal}) => Promise<{status, headers, text, aborted?}>
 *   jsonMode：请求结构化 JSON 输出（用 `response_format: { type: 'json_object' }`，这是 OpenAI 兼容
 *   端最普遍支持的形式；不假设任何端支持 json_schema，那由渲染层的本地 Schema 校验兜底）。
 * @returns {Promise<{ok:boolean, text?:string, kind?:string, error?:string, aborted?:boolean, model?:string}>}
 */
async function chatCompletion(provider, messages, opts = {}) {
  const baseUrl = String((provider && provider.baseUrl) || '').replace(/\/+$/, '')
  const model = String((provider && provider.model) || '')
  const apiKey = String((provider && provider.apiKey) || '')
  const stream = !!opts.stream
  const onDelta = typeof opts.onDelta === 'function' ? opts.onDelta : () => {}
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_TIMEOUT_MS
  const retries = typeof opts.maxRetries === 'number' ? opts.maxRetries : MAX_RETRIES
  const request = opts.request || defaultRequest

  if (!baseUrl || !model || !apiKey) {
    return { ok: false, kind: 'unconfigured', error: '云模型未配置完整（缺少 Base URL / 模型名 / API Key）' }
  }

  const body = {
    model,
    messages,
    stream,
    temperature: typeof opts.temperature === 'number' ? opts.temperature : undefined,
    max_tokens: typeof opts.maxTokens === 'number' ? opts.maxTokens : undefined,
    // 结构化输出只声明"要 JSON 对象"；不放任何 Schema（兼容端不一定认 json_schema）。
    response_format: opts.jsonMode ? { type: 'json_object' } : undefined
  }
  // 去掉 undefined 字段（有些兼容网关对 null/undefined 敏感）
  for (const k of Object.keys(body)) if (body[/** @type {any} */ (k)] === undefined) delete body[/** @type {any} */ (k)]

  const url = baseUrl + '/chat/completions'

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (opts.signal && opts.signal.aborted) {
      return { ok: false, kind: 'aborted', aborted: true, error: '已取消' }
    }
    let res
    try {
      res = await request(url, {
        method: 'POST',
        headers: buildHeaders(apiKey),
        body: JSON.stringify(body),
        timeoutMs,
        signal: opts.signal
      })
    } catch (err) {
      const kind = err && err.code === 'TIMEOUT' ? 'timeout' : (err && (err.name === 'AbortError' || /abort/i.test(String(err && err.message))) ? 'aborted' : 'network')
      const aborted = kind === 'aborted'
      // 网络/超时可重试；中断不可重试
      if ((kind === 'network' || kind === 'timeout') && attempt < retries) continue
      return {
        ok: false,
        kind,
        aborted,
        error: kind === 'timeout' ? ('等待云模型响应超时（超过 ' + Math.round(timeoutMs / 1000) + ' 秒），已降级到本地。') : (aborted ? '已取消' : ('无法连接云模型服务：' + (err && err.message || '网络不可用')))
      }
    }

    if (res && res.aborted) {
      return { ok: false, kind: 'network', error: '连接被中断，未完成。' }
    }

    const status = Number(res && res.status) || 0
    const text = String((res && res.text) || '')

    if (status !== 200) {
      const c = classifyHttp(status, text)
      // 5xx 可重试，其余直接报（避免重复扣费）
      if (c.kind === 'server' && attempt < retries) continue
      return { ok: false, kind: c.kind, error: c.error, model }
    }

    // 成功：解析
    if (stream) {
      // 流式：defaultRequest 已把整段 text 读回，这里按 SSE 切分并把增量交给 onDelta。
      const parsed = parseSseResponse(text, onDelta)
      return { ok: true, text: parsed.full, kind: 'ok', model }
    } else {
      let out = text
      try {
        const obj = JSON.parse(text)
        const msgText = String((obj.choices && obj.choices[0] && obj.choices[0].message && obj.choices[0].message.content) || '')
        // 有些实现没有 message 而用 text；或 tool_calls，都退回整个文本尾
        if (msgText) out = msgText
        else if (obj.choices && obj.choices[0] && obj.choices[0].text) out = String(obj.choices[0].text)
      } catch (_) { /* 非法 JSON：保留原文 text 作为输出 */ }
      return { ok: true, text: out, kind: 'ok', model }
    }
  }

  return { ok: false, kind: 'network', error: '多次尝试后仍无法连接云模型服务。' }
}

/**
 * 把整段 SSE 文本解析成完整正文，并对每个增量调用 onDelta。
 * @param {string} text
 * @param {(t:string)=>void} onDelta
 */
function parseSseResponse(text, onDelta) {
  let full = ''
  const parts = String(text || '').split(/\r?\n/)
  let dataLine = ''
  const flush = () => {
    if (!dataLine) return
    const line = dataLine.trim()
    dataLine = ''
    if (!line || line === '[DONE]') return
    let content
    try {
      const obj = JSON.parse(line)
      content = String((obj.choices && obj.choices[0] && obj.choices[0].delta && obj.choices[0].delta.content) || '')
    } catch (_) {
      // 非 JSON 的 data 行忽略
      return
    }
    if (content) {
      full += content
      try { onDelta(content) } catch (_) { /* 回调异常不影响主流程 */ }
    }
  }
  for (const p of parts) {
    if (p.startsWith('data:')) {
      if (dataLine) flush()
      dataLine = p.slice(5).trim()
    } else if (p === '') {
      flush()
    } else {
      // 流式里偶尔有 : comments / event: 行，忽略
    }
  }
  flush()
  return { full }
}

/** 默认请求实现（Node http/https，注入点在单测换掉）。 */
function defaultRequest(url, { method, headers, body, timeoutMs, signal }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const mod = u.protocol === 'https:' ? https : http
    let settled = false
    const done = (/** @type {any} */ err, /** @type {any} */ val = null) => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      if (err) reject(err)
      else resolve(val)
    }
    const req = mod.request(u, {
      method: method || 'POST',
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body || '') }
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        done(null, { status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') })
      })
      res.on('error', (e) => done(e))
      res.on('aborted', () => done(new Error('连接被对方中断')))
    })
    const deadline = setTimeout(() => {
      const e = /** @type {any} */ (new Error('请求超时（总时长到点）'))
      e.code = 'TIMEOUT'
      req.destroy(e)
      done(e)
    }, timeoutMs)
    req.on('error', (e) => done(e))
    if (signal) {
      signal.addEventListener('abort', () => {
        req.destroy(/** @type {any} */ (new Error('已取消')))
        done(/** @type {any} */ (new Error('已取消')), null)
      })
    }
    req.end(body || '')
  })
}

module.exports = {
  chatCompletion,
  classifyHttp,
  parseSseResponse,
  buildHeaders,
  defaultRequest,
  DEFAULT_TIMEOUT_MS
}
