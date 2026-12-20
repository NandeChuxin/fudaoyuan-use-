/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 统一模型网关（阶段 A）：云端 / 本地的**选路与结构校验**入口。
 *
 * 它不新写 Agent、不新写提示词、不算数字 —— 只补一件事：在现有本地模型之外，
 * 增加一条「用户启用的云模型」通道，并给出**可解释的引擎选择与降级回执**。
 *
 * 三条不变式（与计划一致）：
 *   1. 默认 local-first：云端不参与时，本模块退化为透传本地行为，不影响离线承诺。
 *   2. 云端只做理解与规划；**任何结构化输出都必须过本地 schema 校验**，非法/低置信
 *      一律不执行、交给调用方回退或追问。
 *   3. Key 只在主进程；这里拿到的是掩码列表 + 使用策略（同意/总开关）。
 *
 * 引擎偏好（store.settings.aiCloudPreference）：
 *   · 'local-first'（默认）   —— 本地模型优先，云端仅作增强（本模块不在此模式下主动走云）
 *   · 'cloud-first'          —— 云端优先，失败按 云 → 本地模型 → 规则层 降级
 *   · 'offline'              —— 永不碰云
 */

import { cloudAvailable, cloudChat, cloudProviders } from '../cloudModelClient'

/** 云端引擎偏好的合法取值。 */
export const CLOUD_PREFERENCE = /** @type {const} */ (['local-first', 'cloud-first', 'offline'])
/** @type {'local-first'|'cloud-first'|'offline'} */
export const DEFAULT_CLOUD_PREFERENCE = 'local-first'

/**
 * 读用户的云端引擎偏好（读不到一律回落 local-first，保持离线行为）。
 * @param {Record<string, any>} [settings]
 * @returns {'local-first'|'cloud-first'|'offline'}
 */
export function resolveCloudPreference(settings) {
  const v = String((settings && settings.aiCloudPreference) || '')
  return CLOUD_PREFERENCE.includes(/** @type {any} */ (v)) ? /** @type {any} */ (v) : DEFAULT_CLOUD_PREFERENCE
}

/**
 * 云端是否处于「可用」状态：总开关 + 同意 + 至少一个 enabled 且有 key 的 Provider。
 * 只读，不发起网络。结果带 disabledReason，界面与降级文案共用。
 * @returns {Promise<{ok:boolean, providerId?:string, model?:string, policy?:any, providers?:any[], disabledReason?:string}>}
 */
export async function cloudStatus() {
  if (!cloudAvailable()) return { ok: false, disabledReason: 'unavailable' }
  const list = await cloudProviders()
  if (!list || !list.ok) return { ok: false, disabledReason: 'unavailable' }
  const policy = list.policy || {}
  if (!policy.masterEnabled) return { ok: false, disabledReason: 'master-off', policy, providers: list.providers || [] }
  if (!policy.consented) return { ok: false, disabledReason: 'no-consent', policy, providers: list.providers || [] }
  const active = (list.providers || []).find((p) => p.enabled && p.hasKey)
  if (!active) return { ok: false, disabledReason: 'no-provider', policy, providers: list.providers || [] }
  return { ok: true, providerId: active.id, model: active.model || '', policy, providers: list.providers || [] }
}

/**
 * 结构化云调用（仅理解与规划用途）。调用方保证在 `cloud-first` 或明确要求走云时才用。
 * 返回已通过本地校验的 `data`；非法 JSON / 不通过 schema / 可用性不足都回 `ok:false`，
 * 带 `fallback` 说明，由调用方落到本地模型或规则层。
 *
 * @param {object} input
 * @param {Array<{role:string, content:string}>} input.messages  发给云端的 messages（已脱敏）
 * @param {(raw:any)=>{ok:boolean, value?:any, reason?:string}} input.validate  本地严格校验（必填）
 * @param {number} [input.timeoutMs]
 * @param {(kind:string, value?:any)=>void} [input.emitFallback]  回执回调（引擎徽标/诊断用）
 * @returns {Promise<{ok:boolean, data?:any, engine?:'cloud'|'', providerId?:string, model?:string, fallback?:{kind:string, reason:string}}>}
 */
export async function cloudStructured(input) {
  const { messages, validate, timeoutMs = 30000, emitFallback } = input || {}
  const status = await cloudStatus()
  if (!status.ok) {
    const reason = cloudDisabledText(status.disabledReason)
    if (emitFallback) emitFallback('disabled', reason)
    return { ok: false, fallback: { kind: status.disabledReason || 'unavailable', reason } }
  }
  const r = await cloudChat({ providerId: status.providerId, messages, jsonMode: true, timeoutMs, onChunk: () => {} })
  if (!r || !r.ok || !r.text) {
    const reason = cloudErrorText(r ? r.kind : 'unknown')
    if (emitFallback) emitFallback(r ? r.kind : 'unknown', reason)
    return { ok: false, engine: 'cloud', providerId: status.providerId, model: status.model, fallback: { kind: r ? r.kind : 'unknown', reason } }
  }
  let parsed
  try { parsed = extractJson(r.text) } catch (_) { parsed = null }
  if (parsed == null) {
    if (emitFallback) emitFallback('invalid-json')
    return { ok: false, engine: 'cloud', providerId: status.providerId, model: status.model, fallback: { kind: 'invalid-json', reason: '云模型返回的不是合法 JSON' } }
  }
  const v = typeof validate === 'function' ? validate(parsed) : null
  if (!v || !v.ok) {
    if (emitFallback) emitFallback('invalid-schema', v && v.reason)
    return { ok: false, engine: 'cloud', providerId: status.providerId, model: status.model, fallback: { kind: 'invalid-schema', reason: (v && v.reason) || '云模型输出未通过校验' } }
  }
  return { ok: true, data: v.value !== undefined ? v.value : parsed, engine: 'cloud', providerId: status.providerId, model: status.model }
}

/**
 * 云自然语言对话（流式正文）。比 cloudStructured 宽松：只做可用性与传输，不做 schema。
 * 依然只在调用方已判定云端路径（cloud-first / 明确增强）时使用。
 * @param {object} input
 * @param {Array<{role:string, content:string}>} input.messages
 * @param {(t:string)=>void} [input.onChunk]
 * @param {number} [input.timeoutMs]
 * @returns {Promise<{ok:boolean, text?:string, engine?:'cloud'|'', providerId?:string, model?:string, kind?:string, aborted?:boolean}>}
 */
export async function cloudNatural(input) {
  const { messages, onChunk, timeoutMs = 60000 } = input || {}
  const status = await cloudStatus()
  if (!status.ok) return { ok: false, kind: status.disabledReason || 'unavailable' }
  const r = await cloudChat({ providerId: status.providerId, messages, timeoutMs, onChunk })
  if (!r || !r.ok || !r.text) return { ok: false, engine: 'cloud', providerId: status.providerId, model: status.model, kind: r ? r.kind : 'unknown' }
  return { ok: true, text: r.text, engine: 'cloud', providerId: status.providerId, model: status.model }
}

/** 从可能带 ```json 围栏 / 前后废话的文本里抽 JSON 对象（本地，不信任模型原样吐）。 */
export function extractJson(text) {
  const s = String(text == null ? '' : text).trim()
  if (!s) return null
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1] : s
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try { return JSON.parse(candidate.slice(start, end + 1)) } catch (_) { return null }
}

/** 云端不可用的原因 → 面向用户的一句（不含 Key，不拼原始请求）。 */
export function cloudDisabledText(reason) {
  switch (reason) {
    case 'master-off': return '云端模型总开关未开启（已按离线处理）'
    case 'no-consent': return '尚未勾选云端联网知情同意（已按离线处理）'
    case 'no-provider': return '尚未配置可用的云端模型 Provider'
    case 'unavailable': return '当前环境无云端模型通道'
    default: return '云端模型不可用'
  }
}

/** 云端请求失败种类 → 面向用户的一句。 */
export function cloudErrorText(kind) {
  switch (kind) {
    case 'auth': return '云端鉴权失败（已降级）'
    case 'rate-limit': return '云端被限流或额度不足（已降级）'
    case 'model': return '云端模型名不存在（已降级）'
    case 'timeout': return '云端响应超时（已降级）'
    case 'net-off': return '外部网络关闭（已降级）'
    case 'not-allowed': return '云端未开启或未同意（已降级）'
    case 'network': return '无法连接云端（已降级）'
    case 'aborted': return '已取消'
    case 'invalid-json': return '云端返回内容无法解析（已降级）'
    case 'invalid-schema': return '云端输出未通过校验（已降级）'
    default: return '云端不可用（已降级）'
  }
}
