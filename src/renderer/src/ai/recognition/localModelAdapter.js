/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 本地模型语义适配器（基于本地模型文件识别 · 阶段 2）。
 *
 * 只做「结构化提示 → 本地生成 → JSON 校验 → 证据候选」：
 *   · 模型输入仅含表头文本 + 推断类型 + 脱敏样例摘要（学号/身份证/电话等原始值不送），
 *   · 返回结果永远经过严格 JSON 校验，非法/超时/低置信一律降级为空建议 + available:false，
 *   · 模型建议只作候选（engine 标 local-model），不覆盖精确别名、不直接写入。
 *
 * 采用「注入 runModel」，不 import llmClient —— 单测可注入假模型，
 * 生产由调用方注入 utils/llmClient.llmGenerate(mode:'structured')。
 */

/** 发送前对样例做脱敏摘要：只保留形态档位，不把可定位到学生的原文送出。
 * @param {any[]} samples
 * @param {string} inferredType
 */
function sanitizeSampleSummary(samples, inferredType) {
  const list = Array.isArray(samples) ? samples : []
  const has = list.length > 0
  if (inferredType === 'number') return has ? '数值' : '空'
  if (inferredType === 'date') return has ? '日期' : '空'
  if (!has) return '空'
  const avg = Math.round(list.reduce(function (n, s) { return n + String(s == null ? '' : s).length }, 0) / list.length)
  return avg >= 12 ? '长文本' : avg >= 6 ? '短文本' : '短词'
}

/** @param {any} input */
export function buildSemanticPrompt(input) {
  const cols = (input.columns || []).map(function (/** @type {any} */ c) {
    return '- 「' + String(c.header) + '」类型=' + String(c.inferredType || '未知') + ' 摘要=' + String(c.sampleSummary || '空')
  }).join('\n')
  const fields = (input.fieldOptions || []).map(function (/** @type {any} */ f) { return f.key + '(' + f.label + ')' }).join('、')
  const parts = [
    '你是本地导入辅助。请判断下面每个表头列最可能是哪个业务字段、或是否为新字段、或应忽略。',
    '可映射字段：' + fields + '。',
    '列清单：',
    cols || '（无列）',
    '只输出 JSON，形如 {"columns":[{"header":"姓名","kind":"field","field":"name","confidence":0.9}]}。',
    'kind 只能是 field/extension/ignore；extension 需给 label 与 valueType；confidence 取值 0 到 1。',
    '拿不准的列 confidence 给 0 且 kind=ignore，不要硬猜。'
  ]
  return parts.join('\n')
}

/** @param {string} text
 * @param {string[]} headers
 * @param {string[]} knownFields
 */
export function validateSemanticOutput(text, headers, knownFields) {
  const s = String(text || '').trim()
  if (!s) return null
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let obj
  try { obj = JSON.parse(s.slice(start, end + 1)) } catch (e) { return null }
  const cols = Array.isArray(obj.columns) ? obj.columns : []
  const out = []
  const fieldSet = new Set(knownFields || [])
  for (const c of cols) {
    if (!c || typeof c !== 'object') continue
    const header = String(c.header == null ? '' : c.header).trim()
    const kind = c.kind === 'extension' ? 'extension' : c.kind === 'ignore' ? 'ignore' : (c.kind === 'field' ? 'field' : '')
    if (!kind) continue
    let confidence = Number(c.confidence)
    if (!Number.isFinite(confidence)) confidence = 0
    confidence = Math.max(0, Math.min(1, confidence))
    if (kind === 'field') {
      const field = String(c.field == null ? '' : c.field).trim()
      if (!field || !fieldSet.has(field)) continue
      out.push({ header, kind, field, confidence })
    } else if (kind === 'extension') {
      const label = String(c.label == null ? '' : c.label).trim()
      if (!label) continue
      out.push({ header, kind, label, valueType: String(c.valueType || 'text'), confidence })
    } else {
      out.push({ header, kind, confidence })
    }
  }
  return out
}

/** @param {any} input
 * @param {{ runModel?: (prompt:string)=>Promise<{ok:boolean, text?:string, error?:string}>, knownFields?: string[], minConfidence?: number, timeoutMs?: number }} [deps]
 */
export async function suggestFieldSemantics(input, deps) {
  deps = deps || {}
  const runModel = deps.runModel
  if (typeof runModel !== 'function') {
    return { available: false, engine: 'rule', suggestions: [], reason: '无本地模型通道' }
  }
  const prompt = buildSemanticPrompt(input)
  const minConf = Number.isFinite(deps.minConfidence) ? /** @type {number} */ (deps.minConfidence) : 0.55
  const timeoutMs = Number.isFinite(deps.timeoutMs) ? /** @type {number} */ (deps.timeoutMs) : 30000
  const knownFields = deps.knownFields || (input.fieldOptions || []).map(function (/** @type {any} */ f) { return f.key })
  let result
  try {
    result = await withTimeout(runModel(prompt), timeoutMs)
  } catch (err) {
    return { available: false, engine: 'rule', suggestions: [], reason: '模型调用失败' }
  }
  if (!result || !result.ok || !result.text) {
    return { available: false, engine: 'rule', suggestions: [], reason: '模型无输出' }
  }
  const validated = validateSemanticOutput(result.text, (input.headers || []), knownFields)
  if (!validated || !validated.length) {
    return { available: false, engine: 'rule', suggestions: [], reason: '模型输出非法，已降级' }
  }
  const trusted = validated.filter(function (s) { return s.kind === 'ignore' ? true : s.confidence >= minConf })
  if (!trusted.length) {
    return { available: false, engine: 'rule', suggestions: [], reason: '模型置信度不足，已降级' }
  }
  return { available: true, engine: 'local-model', suggestions: trusted }
}

/** 给 Promise 加超时（超时抛出，调用方降级）。
 * @param {Promise<any>} p
 * @param {number} ms
 */
function withTimeout(p, ms) {
  return Promise.race([
    p,
    new Promise(function (_, reject) { setTimeout(function () { reject(new Error('timeout')) }, ms) })
  ])
}

export { sanitizeSampleSummary }
