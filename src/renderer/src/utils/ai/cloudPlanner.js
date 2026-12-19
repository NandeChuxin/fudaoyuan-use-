// @ts-check
/**
 * 云模型「理解与规划」入口（云模型 · 阶段 C）。
 *
 * 把「上传文件/导入数据时要理解头部与目标模块」这件事交给启用的云模型 Provider，
 * 产出**结构化建议**（模块/字段映射/参数），经 cloudSchema 严格校验 + 白名单过滤。
 * 任何失败（未配置/断网/超时/限流/非法输出）都返回带 fallbackReason 的 null，
 * 由调用方回退到现有 detectImportTarget + 用户选择，绝不硬接受模型输出。
 */

import { cloudAvailable, cloudProviders, cloudChat } from '../cloudModelClient'
import { buildImportSuggestionSystemPrompt, buildImportSuggestionPrompt, validateImportSuggestion, extractJsonBlock } from './cloudSchema'

/**
 * 让云模型给上传文件一个导入建议。
 * @param {{ fileName:string, userText?:string, headers:string[], samples?:string[][], allowSample?:boolean }} input
 * @returns {Promise<null|{ collection:string, confidence:number, fieldMap:Record<string,string>, params:any, reason:string, needsConfirm:boolean, engine:string, providerId:string, model:string, rawText:string }|{ fallback:true, fallbackKind:string }>}
 */
export async function suggestCloudImport({ fileName, userText = '', headers = [], samples = [], allowSample = true }) {
  if (!cloudAvailable()) return null
  const list = await cloudProviders()
  if (!list || !list.ok) return null
  const active = (list.providers || []).find((p) => p.enabled && p.hasKey)
  if (!active) return null

  const sentSamples = allowSample ? (samples || []) : []
  const prompt = buildImportSuggestionPrompt({ fileName, userText, headers, samples: sentSamples })
  const messages = [
    { role: 'system', content: buildImportSuggestionSystemPrompt() },
    { role: 'user', content: prompt }
  ]
  const r = await cloudChat({ providerId: active.id, messages, timeoutMs: 30000, onChunk: () => {} })
  if (!r || !r.ok || !r.text) {
    // 不抛：返回 null，由调用方回退（fallbackReason 由调用方按 r.kind 拼）。
    return { fallback: true, fallbackKind: r ? r.kind : 'unknown' };
  }
  const block = extractJsonBlock(r.text)
  if (!block) return { fallback: true, fallbackKind: 'invalid-json' };
  const parsed = (() => { try { return JSON.parse(block) } catch (_) { return null } })()
  if (!parsed) return { fallback: true, fallbackKind: 'invalid-json' };
  const v = validateImportSuggestion(parsed)
  if (!v || !v.ok) return { fallback: true, fallbackKind: 'invalid-schema' };
  return {
    ...v.suggestion,
    engine: 'cloud',
    providerId: active.id,
    model: active.model || '',
    rawText: r.text
  }
}

/**
 * 是否有可用的云模型（enabled + 有 key + 允许样本或至少要能发文本）。
 * @returns {Promise<{ok:boolean, providerId?:string, model?:string}>}
 */
export async function activeCloudProvider() {
  if (!cloudAvailable()) return { ok: false }
  const list = await cloudProviders()
  if (!list || !list.ok) return { ok: false }
  const active = (list.providers || []).find((p) => p.enabled && p.hasKey)
  if (!active) return { ok: false }
  return { ok: true, providerId: active.id, model: active.model || '' }
}

export { validateImportSuggestion, extractJsonBlock, buildImportSuggestionPrompt, buildImportSuggestionSystemPrompt, SUGGESTABLE_COLLECTIONS } from './cloudSchema'
