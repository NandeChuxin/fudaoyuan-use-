/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

import { matrixToTable } from './headerDetect'
import { fillMergedHeaders } from './fileProfile'

/**
 * Excel 原始表格解析的纯函数核（G-9）。
 *
 * SheetJS 的 `XLSX.read` 是同步的、在几十 MB 的大文件上会卡住主线程 ——
 * 所以把「读 buffer → 还原日期 → 摊平成 { headers, rows, lines }」这段
 * 逻辑单独抽出来：主线程（fallback / 单测）和 Web Worker 共用同一份实现，
 * 不会出现两处各写一遍、规则漂移。
 */

/** 单元格值归一成字符串：日期单元格（cellDates 还原出的 Date）统一成 YYYY-MM-DD。 */
/** @param {any} v */
export function xlsxCellValue(v) {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const y = v.getFullYear()
    const m = String(v.getMonth() + 1).padStart(2, '0')
    const d = String(v.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  return v ?? ''
}

/**
 * Excel 文件 → 每个工作表的原始矩阵（材料原样导入用）。
 *
 * 与 `xlsxBufferToTable` 的区别：这里不预设"第一行就是表头"，也不把
 * 第一张表当成整份文件。材料导入要保留上传文件里实际存在的全部工作表；
 * 表头由用户在原文件内容上确认（见 utils/materialImport.js）。
 *
 * @param {any} XLSX SheetJS 模块
 * @param {ArrayBuffer} buffer 文件内容
 * @returns {Array<{sheetName: string, matrix: any[][], lines: number[]}>}
 */
export function xlsxBufferToMatrices(XLSX, buffer) {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true })
  const out = []
  for (const sheetName of workbook.SheetNames || []) {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) continue
    const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1')
    const data = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: true,
      defval: '',
      blankrows: true
    })
    /** @type {any[][]} */
    const matrix = data.map(/** @param {any} row */ row =>
      (Array.isArray(row) ? row : []).map(xlsxCellValue)
    )
    // 空 sheet（没有 !ref 或只有空单元格）也要作为一个 0 列表返回吗？不：
    // 它没有任何字段或内容，调用方会把"没有工作表内容"的情况如实说明，
    // 而不是伪造一张只有表头的空材料。
    if (!matrix.some((/** @type {any[]} */ row) => row.some((/** @type {any} */ v) => String(v ?? '').trim() !== ''))) continue
    const lines = matrix.map((/** @type {any} */ _, /** @type {number} */ i) => range.s.r + i + 1)
    out.push({ sheetName: String(sheetName), matrix, lines })
  }
  return out
}

/**
 * Excel 文件 → 原始表格（第一个工作表）。
 *
 * 表头行自动探测（G-10）：第一行可能是标题/说明/空行，真正的列名在下面一两行；
 * 由 utils/headerDetect.js 挑出最像表头的那一行，上方内容不进数据，下方才是数据行。
 *
 * @param {any} XLSX SheetJS 模块（命名空间，带 read / utils / SheetNames）
 * @param {ArrayBuffer} buffer 文件内容
 * @returns {{headers: string[], rows: any[][], lines: number[], headerLine?: number}}
 */
export function xlsxBufferToTable(XLSX, buffer) {
  // cellDates：把日期单元格还原成 Date，否则读出来是序列号（2006-01-15 → 38732），
  // 而 normalizeStudent 原样入库 → 学生生日/入学日期变成五位数。
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  const data = XLSX.utils.sheet_to_json(sheet, { header: 1 })
  if (data.length < 2) return { headers: [], rows: [], lines: [] }

  /** @type {any[][]} */
  const rawMatrix = data.map(/** @param {any} row */ row =>
    (Array.isArray(row) ? row : []).map(xlsxCellValue)
  )
  // 合并单元格大类回填（需求二）：把 !merges 的左上值回填到空白子列，表头「大类-子列」
  // 不再只靠上一行启发式硬拼；与 AI 画像路径（fileProfile.fillMergedHeaders）同一份实现。
  const merges = Array.isArray(sheet['!merges']) ? sheet['!merges'] : []
  const matrix = merges.length ? fillMergedHeaders(rawMatrix, merges) : rawMatrix
  // sheet 可能不从第 1 行开始（前面有空行/标题占位），lineOffset 让它报错行号仍指向原文件。
  let lineOffset = 0
  try {
    const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1')
    lineOffset = Number(range.s.r) || 0
  } catch (_) { /* 保留 0 */ }
  const result = matrixToTable(matrix, { lineOffset })
  return { headers: result.headers, rows: result.rows, lines: result.lines, headerLine: result.headerLine }
}
/**
 * Excel 文件 → SheetInput[]（含合并单元格与隐藏标记，供文件画像使用）。
 *
 * 与 xlsxBufferToMatrices 的差异：额外带出 !merges 与 sheet 的 hidden 标记，
 * 画像层据此回填大类表头；不改变既有函数的返回形状与行为。
 *
 * @param {any} XLSX SheetJS 模块
 * @param {ArrayBuffer} buffer
 * @returns {Array<{name:string, index:number, hidden:boolean, matrix:any[][], lines:number[], merges:Array<any>}>}
 */
export function xlsxBufferToSheetInputs(XLSX, buffer) {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true })
  /** @type {Array<{name:string, index:number, hidden:boolean, matrix:any[][], lines:number[], merges:any[]}>} */
  const out = []
  const wbSheets = (workbook.Workbook && workbook.Workbook.Sheets) || {}
  workbook.SheetNames.forEach((/** @type {any} */ sheetName, /** @type {number} */ index) => {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) return
    const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1')
    const data = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: true })
    const matrix = data.map((/** @type {any} */ row) =>
      (Array.isArray(row) ? row : []).map(xlsxCellValue)
    )
    const merges = Array.isArray(sheet['!merges']) ? sheet['!merges'] : []
    const lines = matrix.map((/** @type {any} */ _, /** @type {number} */ i) => range.s.r + i + 1)
    const meta = wbSheets[sheetName] || {}
    out.push({
      name: String(sheetName),
      index,
      hidden: meta.Hidden === 1 || meta.Hidden === true || meta.Hidden === '1',
      matrix,
      lines,
      merges
    })
  })
  return out
}

