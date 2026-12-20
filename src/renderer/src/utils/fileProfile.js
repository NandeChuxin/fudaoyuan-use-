/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 导入文件的「画像」纯函数层（基于本地模型文件识别 · 阶段 1）。
 *
 * 把「原始矩阵」变成「可解释的结构化画像」：表头探测、行分类（合计/备注/重复表头）、
 * 列类型与主键候选、脱敏采样。只做纯计算，不 import electron / worker / store，
 * 不碰字段映射（字段匹配仍归 importer.matchIn / importAliases）。
 *
 * 复用：headerDetect 的 detectHeaderRow / fillHeaderGaps / isBlankCell / isTextLike；
 *       importMapping 的 inferCellType；不另写第二套表头探测。
 */

import { detectHeaderRow, fillHeaderGaps, isBlankCell } from './headerDetect'
import { inferCellType } from './importMapping'

/**
 * 一个「规范化工作表」输入：由不同类型的解析器（xlsx / csv / tsv / txt）填成同一形状。
 * @typedef {{
 *   name: string,
 *   index: number,
 *   hidden?: boolean,
 *   matrix: any[][],
 *   lines: number[],          // 每行在原始文件的真实行号（matrix 同长）
 *   merges?: Array<{s:{r:number,c:number}, e:{r:number,c:number}}>
 * }} SheetInput
 */

/** 行分类结果：不属于「一行一条记录」的行（合计/备注/重复表头），单独标出、不静默丢。 */
const SUM_PREFIX = /^(合计|总计|小计|平均|平均值|共计)/
const NOTE_PREFIX = /^(注[:：]?|备注|说明|制表|制表人|填表人|填表说明|审核人|负责人|谨此|注意)/

/**
 * 判断一行是不是「合计/备注/重复表头」类非数据行。
 * 判定宽：只在明确命中关键词、或与表头行高度重复时才标出，避免误伤正常数据。
 * @param {any[]} row
 * @param {string[]} headers
 * @param {number} width
 * @returns {null | {kind:'sum'|'note'|'repeat-header', hint:string}}
 */
export function classifyNonDataRow(row, headers, width) {
  const cells = Array.isArray(row) ? row : []
  const nonEmpty = cells.slice(0, width).map((v) => String(v ?? '').trim()).filter(Boolean)
  if (!nonEmpty.length) return null
  const first = nonEmpty[0]
  const joined = cells.slice(0, width).map((v) => String(v ?? '').trim()).join(' ').trim()
  if (SUM_PREFIX.test(first)) {
    return { kind: 'sum', hint: joined.slice(0, 24) }
  }
  if (NOTE_PREFIX.test(first)) {
    return { kind: 'note', hint: joined.slice(0, 24) }
  }
  // 重复表头：与表头行几乎一致（只有个别列空）。
  const headerSet = new Set(headers.map((h) => String(h ?? '').trim()).filter(Boolean))
  const overlap = nonEmpty.filter((v) => headerSet.has(v)).length
  if (headerSet.size > 1 && overlap >= Math.max(1, Math.ceil(headerSet.size * 0.7))) {
    return { kind: 'repeat-header', hint: '与表头重复' }
  }
  return null
}

/**
 * 求一列的推断类型与主键候选（基于非空样本；学号/姓名/分数等）。
 * 只做画像展示与候选，不参与字段映射或校验。
 * @param {any[][]} matrix 数据行（不含表头）
 * @param {number} idx 列下标
 */
export function columnProfile(matrix, idx) {
  const samples = []
  let nonEmpty = 0
  const distinct = new Set()
  let numeric = 0
  let datelike = 0
  let idlike = 0
  let namelike = 0
  let switchlike = 0
  for (const row of matrix) {
    const v = row && row[idx]
    const s = String(v ?? '').trim()
    if (!s) continue
    nonEmpty += 1
    distinct.add(s)
    if (samples.length < 5) samples.push(s.length > 16 ? s.slice(0, 16) + '…' : s)
    if (/^-?\d+(\.\d+)?$/.test(s.replace(/,/g, ''))) numeric += 1
    if (/^\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}/.test(s)) datelike += 1
    if (/^\d{6,}$/.test(s.replace(/\D/g, '')) || /^\d{6,}$/.test(s)) idlike += 1
    if (/^[\u4e00-\u9fa5]{2,4}$/.test(s)) namelike += 1
    if (/^(是|否|有|无|男|女|true|false|yes|no)$/i.test(s)) switchlike += 1
  }
  const total = nonEmpty || 1
  let inferredType = /** @type {string} */ (inferCellType(samples[0] || ''))
  if (numeric / total > 0.9) inferredType = 'number'
  else if (datelike / total > 0.8) inferredType = 'date'
  else if (switchlike / total > 0.8) inferredType = 'switch'
  const keyCandidate = idlike / total > 0.7 ? { kind: /** @type {const} */ ('studentNo'), confidence: 0.8 }
    : namelike / total > 0.7 ? { kind: /** @type {const} */ ('name'), confidence: 0.6 }
    : numeric / total > 0.9 ? { kind: /** @type {const} */ ('score'), confidence: 0.4 }
    : undefined
  return {
    inferredType,
    nonEmpty,
    distinct: distinct.size,
    samples,
    keyCandidate
  }
}

/**
 * 把一张 sheet 变成画像。
 * @param {SheetInput} sheet
 * @param {{ maxHeaderScan?: number, sampleLimit?: number }} [opts]
 */
export function profileSheet(sheet, opts = {}) {
  const maxScan = Math.max(1, Number(opts.maxHeaderScan) || 20)
  const matrix = Array.isArray(sheet.matrix) ? sheet.matrix : []
  if (!matrix.length) {
    return { name: sheet.name, index: sheet.index, hidden: !!sheet.hidden, empty: true, headers: [], headerMeta: [], rowCount: 0, dataRowCount: 0, summaryRows: [], columns: [] }
  }
  // 合并单元格大类回填：把 !merges 横向/纵向的左上值回填到表头行候选范围之上。
  const merged = fillMergedHeaders(matrix, sheet.merges || [])
  const { index: headerIndex, row: headerRow } = detectHeaderRow(merged, { maxScan })
  let width = 0
  for (const row of merged) width = Math.max(width, (row || []).length)
  const headers = fillHeaderGaps(headerRow, merged, headerIndex, width)
  // headerMeta：重复表头、空表头、`!merges` 合成都标记出来，原始表头文字始终原样保留。
  const seen = new Map()
  const headerMeta = headers.map((/** @type {any} */ h, /** @type {number} */ i) => {
    const raw = String(h ?? '').trim()
    const norm = raw
    const empty = !norm
    let duplicateOf
    if (!empty) {
      if (seen.has(norm)) duplicateOf = seen.get(norm)
      else seen.set(norm, i)
    }
    return { index: i, raw, duplicateOf, synthetic: empty, empty }
  })
  // 数据行 + 行分类。
  const dataRows = []
  const lines = []
  const summaryRows = []
  for (let i = headerIndex + 1; i < merged.length; i++) {
    const row = merged[i] || []
    if (!row.some((/** @type {any} */ v) => !isBlankCell(v))) continue
    const cells = Array.from({ length: width }, (_, j) => row[j] ?? '')
    const cls = classifyNonDataRow(row, headers, width)
    const line = (sheet.lines && sheet.lines[i]) || i + 1
    if (cls) {
      summaryRows.push({ line, kind: cls.kind, hint: cls.hint })
      continue
    }
    dataRows.push(cells)
    lines.push(line)
  }
  const columns = []
  for (let c = 0; c < width; c++) {
    const profile = columnProfile(dataRows, c)
    columns.push({ index: c, header: headers[c], ...profile })
  }
  return {
    name: sheet.name,
    index: sheet.index,
    hidden: !!sheet.hidden,
    empty: false,
    headerLine: (sheet.lines && sheet.lines[headerIndex]) || headerIndex + 1,
    headers,
    headerMeta,
    rowCount: merged.length - headerIndex - 1,
    dataRowCount: dataRows.length,
    summaryRows,
    columns,
    matrix: dataRows,
    lines
  }
}

/**
 * 把 !merges 的左上值回填到被合并的空白区（表头大类向下/向右补齐）。
 * 只回填空单元格，绝不覆盖已有文字 —— 合并单元格是「建议回填」，不擅自改写。
 * @param {any[][]} matrix
 * @param {Array<{s:{r:number,c:number}, e:{r:number,c:number}}>} merges
 */
export function fillMergedHeaders(matrix, merges) {
  const out = matrix.map((/** @type {any[]} */ row) => Array.isArray(row) ? row.slice() : [])
  for (const m of merges || []) {
    const s = m && m.s
    const e = m && m.e
    if (!s || !e) continue
    const val = out[s.r] && out[s.r][s.c]
    if (val == null || String(val).trim() === '') continue
    for (let r = s.r; r <= e.r; r++) {
      for (let c = s.c; c <= e.c; c++) {
        if (r === s.r && c === s.c) continue
        if (out[r] == null) out[r] = []
        if (out[r][c] == null || String(out[r][c]).trim() === '') out[r][c] = val
      }
    }
  }
  return out
}

/** 从文本（CSV/TSV 文本行）构建 SheetInput。
 * @param {string[]} rows
 * @param {{ name?: string, index?: number, delimiter?: string }} [opts]
 */
export function textMatrixToSheet(rows, { name = 'Sheet1', index = 0, delimiter } = {}) {
  const matrix = []
  const lines = []
  let no = 0
  for (const line of rows || []) {
    no += 1
    const cells = splitDelimited(String(line ?? ''), String(delimiter || ','))
    if (!cells.some((/** @type {any} */ v) => !isBlankCell(v))) {
      // 保留空行占位（行号连续），但空矩阵行也推进 lines 以便透视
    }
    matrix.push(cells)
    lines.push(no)
  }
  return { name, index, matrix, lines, merges: [] }
}

/** 按分隔符切一行（不处理引号内换行，CSV 复杂引号走既有 parseCsvLine）。
 * @param {string} line
 * @param {string} delimiter
 */
function splitDelimited(line, delimiter) {
  const d = delimiter || ','
  if (d === ',') {
    // 简单逗号切分（复杂引号交由 importer.parseCsvLine 统一处理，这里只做画像）。
    return line.split(',')
  }
  return line.split('\t')
}
