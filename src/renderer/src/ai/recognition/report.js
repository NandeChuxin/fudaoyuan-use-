/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 识别报告构造（基于本地模型文件识别 · 阶段 3）。
 *
 * 把「文件画像 + 目标候选 + 字段语义 + 本地模型建议」组装成结构化 RecognitionReport。
 * 纯函数：不碰 store，不写库；所有候选仅供界面与 service 预填，最终由用户确认。
 */

import { readImportFile } from '../../utils/importFileReader'
import { targetCandidates } from './targetCandidates'
import { fieldCandidates, CONFIDENCE } from './fieldSemantics'
import { suggestFieldSemantics, sanitizeSampleSummary } from './localModelAdapter'
import { getSheet, sheetFieldOptions } from '../../utils/dataSheets'
import { rawSignature, findMappingMemory, memoryAsSuggestions } from '../../utils/importMappingMemory'

/**
 * 读文件 + 识别，产出 RecognitionReport。
 * @param {File|{name:string, arrayBuffer:()=>Promise<ArrayBuffer>}} file
 * @param {{
 *   userText?: string,
 *   settings?: Record<string, any>,
 *   collection?: string,           // 用户已显式指定目标（可选）
 *   runModel?: (prompt:string)=>Promise<{ok:boolean, text?:string, error?:string}>,
 *   onProgress?: (info:{phase:string, done:number, total:number})=>void,
 * }} [opts]
 */
export async function buildRecognitionReport(file, opts = {}) {
  const profile = await readImportFile(file, { onProgress: opts.onProgress })
  if (profile.error) {
    return { ok: false, error: profile.error, fileName: file && file.name || '', engine: 'rule', file: profile }
  }
  const settings = opts.settings || {}
  const collection = String(opts.collection || '')
  // 取第一个有效工作表做主数据面（多工作表由界面列出逐一选择）。
  /** @type {any} */
  const sheet = (profile.sheets || []).find(function (/** @type {any} */ s) { return s && !s.empty }) || (profile.sheets && profile.sheets[0])
  /** @type {string[]} */
  const headers = sheet ? (sheet.headers || []) : []
  const fileName = String((file && file.name) || '未命名文件')

  // 目标候选（未显式指定时自动识别）。
  const target = collection
    ? { candidates: [], recommended: collection, needsChoice: false, explicit: true }
    : targetCandidates({ headers, fileName, userText: opts.userText || '', contentText: String(profile.textPreview || ''), settings })

  // 字段语义：先精确/模糊/类型，再调模型补候选。
  /** @type {any} */
  const sheet2 = collection ? getSheet(collection) : (target.recommended ? getSheet(target.recommended) : null)
  const fieldOptions = sheet2 ? sheetFieldOptions(sheet2) : []
  /** @type {any[]} */
  const columns = sheet ? (sheet.columns || []) : []

  // 构造模型输入（脱敏）。
  const modelInput = {
    headers,
    columns: columns.map(function (/** @type {any} */ c) {
      return { header: String(c.header || ''), inferredType: String(c.inferredType || 'unknown'), sampleSummary: sanitizeSampleSummary(c.samples || [], c.inferredType) }
    }),
    fieldOptions
  }
  const modelRes = (sheet2 && headers.length)
    ? await suggestFieldSemantics(modelInput, { runModel: opts.runModel, knownFields: fieldOptions.map(function (f) { return f.key }) })
    : { available: false, engine: 'rule', suggestions: [] }

  // 映射记忆（同集合 + 同结构签名的历史确认），仅作建议。
  const signature = rawSignature(headers, columns.map(function (/** @type {any} */ c) { return c.inferredType }))
  const memory = (sheet2 && signature)
    ? findMappingMemory(settings, sheet2.collection, signature)
    : null
  const memorySuggestions = memoryAsSuggestions(memory)

  // 逐列字段语义（合并模型建议 + 映射记忆）。
  /** @type {string[]} */
  const usedFields = []
  const mapping = columns.map(function (/** @type {any} */ c, /** @type {number} */ idx) {
    const mc = fieldCandidates(String(c.header || ''), {
      collection: sheet2 ? sheet2.collection : '',
      settings,
      columnProfile: c,
      modelSuggestions: modelRes.suggestions || [],
      memory: memorySuggestions,
      usedFields
    })
    const recommended = mc.recommended
    if (recommended && recommended.target && recommended.target.type === 'field' && !usedFields.includes(recommended.target.key)) {
      usedFields.push(recommended.target.key)
    }
    return { columnIndex: idx, header: mc.header, candidates: mc.candidates, recommended: mc.recommended, needsConfirm: mc.needsConfirm }
  })

  // 不确定点与关键字段缺失。
  const sheetRef = sheet2
  const requiredKeyFields = sheetRef ? [...(sheetRef.key || []), ...(sheetRef.keyAlt || [])] : []
  const mappedKeys = new Set(mapping.filter(function (/** @type {any} */ m) { return m.recommended && m.recommended.target && m.recommended.target.type === 'field' }).map(function (/** @type {any} */ m) { return m.recommended.target.key }))
  const missingKeyColumns = requiredKeyFields.filter(function (/** @type {any} */ k) { return !mappedKeys.has(k) })
  const lowConfidenceColumns = mapping.filter(function (/** @type {any} */ m) { return m.needsConfirm || (m.recommended && m.recommended.confidence < CONFIDENCE.fuzzy) }).length

  const engine = modelRes.available && modelRes.engine === 'local-model' ? 'local-model+rule' : 'rule'
  return {
    ok: true,
    engine,
    modelAvailable: modelRes.available,
    file: {
      fileName, ext: profile.ext, size: profile.size, parseMode: profile.parseMode, warnings: profile.warnings || []
    },
    sheets: profile.sheets || [],
    target: { candidates: target.candidates, recommended: target.recommended, needsChoice: target.needsChoice, needsScoreType: false },
    mapping,
    uncertain: modelRes.available ? [] : [{ code: 'model-unavailable', message: '本地模型不可用，已用规则/字典解析', options: [] }],
    anomalies: { missingKeyColumns, lowConfidenceColumns, abnormalRows: (sheet && sheet.summaryRows ? sheet.summaryRows.length : 0) },
    modelReason: modelRes.reason || '',
    mappingMemory: { signature, collection: sheet2 ? sheet2.collection : '', matched: !!memory }
  }
}
