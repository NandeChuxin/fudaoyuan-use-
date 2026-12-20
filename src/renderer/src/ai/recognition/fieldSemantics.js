/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 字段语义候选（基于本地模型文件识别 · 阶段 3）。
 *
 * 对每个原始表头，按固定顺序产出候选并合并证据：
 *   memory（映射记忆，仅建议）→ exact-alias / normalized / fuzzy（复用 importAliases
 *   + importMapping）→ value（类型/主键候选）→ model（本地模型建议，仅增候选）。
 * 模型建议不覆盖精确别名、不抢已占用字段。
 */

import { matchImportHeaderDetailed } from '../../utils/importAliases'
import { similarity, normalizeHeader, MIN_SUGGEST_SCORE } from '../../utils/importMapping'
import { sheetFieldOptions, getSheet } from '../../utils/dataSheets'

/** 置信度常量（集中可调）。 */
export const CONFIDENCE = {
  exact: 0.98,
  remembered: 0.95,
  normalized: 0.88,
  fuzzy: 0.75,
  value: 0.55,
  modelMax: 0.8
}

/**
 * 对单个表头产出字段语义候选。
 * @param {string} header 原始表头
 * @param {{
 *   collection?: string,         // 目标集合（确定后用它那张表的字段字典）
 *   settings?: Record<string, any>,
 *   columnProfile?: { inferredType?: string, keyCandidate?: {kind:string, confidence:number} },
 *   modelSuggestions?: Array<{header:string, kind:string, field?:string, label?:string, confidence:number}>,
 *   usedFields?: string[],        // 已被其它列占用的字段，不再建议
 *   memory?: Array<{headerNormalized:string, target:any}>
 * }}} opts
 */
export function fieldCandidates(header, opts = {}) {
  const h = String(header ?? '').trim()
  if (!h) return { header: h, candidates: [], recommended: null, needsConfirm: true }
  /** @type {Array<{ target: any, confidence: number, strategy: string, evidence: string[] }>} */
  const candidates = []
  const used = new Set(opts.usedFields || [])
  const sheet = opts.collection ? getSheet(opts.collection) : null
  const settings = opts.settings || {}

  // 1) 映射记忆（仅建议）
  const mem = (opts.memory || []).find(function (m) { return normalizeHeader(m && m.headerNormalized) === normalizeHeader(h) })
  if (mem && mem.target) {
    candidates.push({ target: mem.target, confidence: CONFIDENCE.remembered, strategy: 'memory', evidence: ['上次导入确认过的映射'] })
  }

  // 2) 精确别名 / 归一化 / 模糊（复用一张字段字典）
  if (sheet) {
    const detailed = matchImportHeaderDetailed(sheet, settings, h)
    if (detailed.field && !used.has(detailed.field)) {
      const strategy = detailed.method === 'remembered' ? 'memory' : detailed.method === 'exact' ? 'exact-alias' : detailed.method === 'contains' ? 'normalized' : 'exact-alias'
      const confidence = detailed.method === 'remembered' ? CONFIDENCE.remembered : detailed.method === 'contains' ? CONFIDENCE.normalized : CONFIDENCE.exact
      candidates.push({
        target: { type: 'field', collection: opts.collection, key: detailed.field, label: fieldLabel(sheet, detailed.field) },
        confidence,
        strategy,
        evidence: ['别名表命中「' + detailed.field + '」']
      })
    } else if (detailed.suggestion) {
      candidates.push({
        target: { type: 'field', collection: opts.collection, key: detailed.suggestion.field, label: detailed.suggestion.label },
        confidence: CONFIDENCE.fuzzy,
        strategy: 'fuzzy',
        evidence: ['相似匹配「' + detailed.suggestion.label + '」']
      })
    }
  }

  // 3) 类型/主键候选（value 启发）
  if (sheet) {
    const kp = opts.columnProfile && opts.columnProfile.keyCandidate
    if (kp && kp.kind === 'studentNo') {
      if (!candidates.some(function (c) { return c.strategy !== 'value' && c.target && c.target.key === 'studentNo' })) {
        candidates.push({ target: { type: 'field', collection: opts.collection, key: 'studentNo', label: '学号' }, confidence: CONFIDENCE.value, strategy: 'value', evidence: ['列值形似学号'] })
      }
    } else if (kp && kp.kind === 'name') {
      if (!candidates.some(function (c) { return c.strategy !== 'value' && c.target && c.target.key === 'name' })) {
        candidates.push({ target: { type: 'field', collection: opts.collection, key: 'name', label: '姓名' }, confidence: CONFIDENCE.value, strategy: 'value', evidence: ['列值形似中文姓名'] })
      }
    }
  }

  // 4) 模型建议（仅增候选，不覆盖精确别名）
  const modelHit = /** @type {any} */ ((opts.modelSuggestions || []).find(function (m) { return String(m && m.header).trim() === h }))
  if (modelHit) {
    if (modelHit.kind === 'field' && modelHit.field && !used.has(modelHit.field)) {
      const alreadyExact = candidates.some(function (c) { return (c.strategy === 'exact-alias' || c.strategy === 'memory') && c.target && c.target.key === modelHit.field })
      if (!alreadyExact) {
        candidates.push({ target: { type: 'field', collection: opts.collection, key: modelHit.field, label: modelHit.field }, confidence: Math.min(CONFIDENCE.modelMax, modelHit.confidence), strategy: 'model', evidence: ['本地模型语义建议'] })
      }
    } else if (modelHit.kind === 'extension') {
      candidates.push({ target: { type: 'extension', label: modelHit.label, valueType: modelHit.valueType || 'text' }, confidence: Math.min(CONFIDENCE.modelMax, modelHit.confidence), strategy: 'model', evidence: ['本地模型建议为新字段'] })
    }
  }

  candidates.sort(function (a, b) { return b.confidence - a.confidence })
  const recommended = candidates.length ? candidates[0] : null
  const needsConfirm = !recommended || recommended.confidence < CONFIDENCE.exact
  return { header: h, candidates, recommended, needsConfirm }
}

/** 字段 label（复用 sheetFieldOptions，避免硬编码中文名）。
 * @param {any} sheet
 * @param {string} key
 */
function fieldLabel(sheet, key) {
  const hit = sheetFieldOptions(sheet).find(function (f) { return f.key === key })
  return hit ? hit.label : key
}

export { similarity, normalizeHeader, MIN_SUGGEST_SCORE }
