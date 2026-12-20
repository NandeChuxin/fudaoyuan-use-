/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 导入文件读取入口（基于本地模型文件识别 · 阶段 1）。
 *
 * 职责：按扩展名 + 文件头魔数识别类型 → 分派解析 → 产出统一的 FileProfile。
 * 与旧 readTable 的关系：本文件是新入口，readTable 保持原样、行为不变；
 * 手动导入仍走 readTable，AI 识别导入走这里。
 */

import { extOf } from './docParser'
import { decodeBytes } from './importer'
import { profileSheet, textMatrixToSheet } from './fileProfile'
import { xlsxBufferToSheetInputs } from './xlsxTable'

/**
 * 文件头魔数嗅探：不信任扩展名，用内容字节判断真实类型。
 * 返回归一化 kind；认不出返回 null（由扩展名兜底）。
 * @param {Uint8Array} bytes
 */
export function sniffKind(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  if (b.length < 4) return null
  // ZIP 容器：xlsx / docx 都是 PK..，再往里看是否有 [Content_Types].xml 区分不易，
  // 由扩展名辅助，这里只判「是 ZIP」。
  if (b[0] === 0x50 && b[1] === 0x4b) return 'zip'
  // PDF
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf'
  // OLE2（.xls 老格式）D0 CF 11 E0
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return 'xls'
  return null
}

/** 支持的表格/文本类型见 resolveKind；json 视为记录数组。 */

/**
 * 读一个文件（File 或 {name, arrayBuffer}）为 FileProfile。
 * @param {File|{name:string, size?:number, arrayBuffer:()=>Promise<ArrayBuffer>}} file
 * @param {{ onProgress?: (info: {phase:string, done:number, total:number})=>void }} [opts]
 * @returns {Promise<any>} FileProfile（含 sheets 画像素材或 error）
 */
export async function readImportFile(file, opts = {}) {
  const name = String((file && file.name) || '未命名文件')
  const ext = extOf(name)
  const size = (file && typeof /** @type {any} */ (file).size === 'number') ? /** @type {any} */ (file).size : 0
  if (!file || typeof file.arrayBuffer !== 'function') {
    return { fileName: name, ext, size, error: '没有可读取的文件内容' }
  }
  let bytes
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch (err) {
    return { fileName: name, ext, size, error: readableParseError('文件读取失败（可能被占用或已损坏）', err) }
  }
  const sniffed = sniffKind(bytes)
  // xls 老格式暂走 xlsx 库（SheetJS 支持 .xls），zip 需结合扩展名区分 xlsx / docx。
  const kind = resolveKind(ext, sniffed)
  /** @type {{ fileName: string, ext: string, size: number, bytes: Uint8Array, parseMode: string, kind: string, warnings: Array<{code:string, message:string}> }} */
  const base = { fileName: name, ext, size, bytes, parseMode: (kind === 'txt' || kind === 'md') ? 'document' : 'table', kind, warnings: [] }
  switch (kind) {
    case 'xlsx':
    case 'xls': {
      return readSpreadsheet(base)
    }
    case 'csv':
    case 'tsv':
    case 'txt': {
      const text = decodeBytes(bytes)
      if (text.includes('�')) base.warnings.push({ code: 'encoding', message: '检测到无法解码的字符，可能编码不对，建议另存为 UTF-8 后再上传' })
      const delimiter = kind === 'tsv' ? '\t' : (kind === 'txt' ? sniffTextDelimiter(text) : ',')
      const rows = text.split(/\r?\n/)
      const sheet = textMatrixToSheet(rows, { name: 'Sheet1', index: 0, delimiter })
      const profiled = profileSheet(sheet)
      return { ...base, sheets: [profiled], objects: null }
    }
    case 'json': {
      let data
      try { data = JSON.parse(decodeBytes(bytes)) } catch (err) {
        return { ...base, error: '这个文件不是合法的 JSON（可能损坏了）' }
      }
      const list = Array.isArray(data) ? data : (data && (data.students || data.data)) || []
      return { ...base, objects: list, sheets: [] }
    }
    default: {
      return { ...base, error: `不支持的文件格式 .${ext || '?'}（支持 xlsx / xls / csv / tsv / txt / json）` }
    }
  }
}

/** 根据扩展名 + 魔数决定解析 kind。
 * @param {string} ext
 * @param {string|null} sniffed
 * @returns {string}
 */
function resolveKind(ext, sniffed) {
  if (sniffed === 'pdf') return 'pdf'
  if (sniffed === 'xls') return 'xls'
  if (ext === 'json') return 'json'
  if (ext === 'tsv') return 'tsv'
  if (ext === 'csv') return 'csv'
  if (ext === 'txt' || ext === 'md') return 'txt'
  if (ext === 'xlsx' || ext === 'xls') return 'xlsx'
  return sniffed === 'zip' ? 'xlsx' : ('unsupported')
}

/** 解析 xlsx/xls（走 SheetJS，复用 xlsxBufferToSheetInputs）。
 * @param {any} base
 */
async function readSpreadsheet(base) {
  try {
    const XLSX = await import('xlsx')
    const inputs = xlsxBufferToSheetInputs(XLSX, base.bytes.buffer)
    if (!inputs.length) return { ...base, error: '文件里没有可读的工作表（可能为空或已损坏）', sheets: [] }
    const sheets = inputs.map((/** @type {any} */ s) => profileSheet(s))
    return { ...base, sheets, objects: null, sheetInputs: inputs }
  } catch (err) {
    return { ...base, error: readableParseError('无法解析这份 Excel（可能加密、损坏或格式不支持）', err), sheets: [] }
  }
}

/** 探测 txt 的分隔符（逗号 vs 制表符），取第一行命中更多非空单元者。
 * @param {string} text
 */
function sniffTextDelimiter(text) {
  const firstLine = (text.split(/\r?\n/).find((/** @type {any} */ l) => String(l || '').trim()) || '').trim()
  const comma = (firstLine.match(/,/g) || []).length
  const tab = (firstLine.match(/\t/g) || []).length
  if (tab > comma) return '\t'
  if (comma > tab) return ','
  return tab ? '\t' : ','
}

/** 统一的可读解析错误（隐藏底层英文堆栈，仅留一句原因）。
 * @param {string} message
 * @param {any} _err
 */
function readableParseError(message, _err) {
  return message
}
