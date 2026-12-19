/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 专业综测的「宽表」形状：一行一个学生，多个**学期**各占一列。
 *
 * 真实文件（专业学年综测.xlsx）：
 *   表头：全年综测排名 | 班级 | 学号 | 姓名 | 大二第一学期综合测评成绩 | 大二第二学期综合测评成绩 | 大二综合测评成绩平均值 | 备注
 *
 * 学期口径（三种类型，供查看切换）：
 *   · 第一学期 —— 「第一学期」列 → term =「{学年}第一学期」
 *   · 第二学期 —— 「第二学期」列 → term =「{学年}第二学期」
 *   · 学年     —— 「平均值/全年综合」列（= 两个学期的综合）→ term =「{学年}」（特殊值，不带学期号）
 *
 * 学年年份不在这里写死：由调用方从「20XX级」入学年份 + 年级词（大一/大二…）推断，
 * 推断不出时把「第一学期 / 第二学期 / 学年」三选一交给用户确认（见 service.js）。
 *
 * 与 scoreWide.js（成绩宽表）对称：成绩宽表是「一门课一列」，这里是「一个学期一列」。
 */
import { matchImportHeader } from './importAliases'
import { DATA_SHEETS } from './dataSheets'

const text = (/** @type {any} */ v) => String(v ?? '').trim()

/** 学期列表头特征：「大二第一学期综合测评成绩」「第一学期」这类，含「第X学期」。 */
const SEMESTER_HEADER_RE = /第\s*([一二三四五六七八九十1-8])\s*学期/

/** 汇总列：「平均值」「学年总评」这类跨学期汇总 = 「学年」类型。
 *  注意：不能命中「排名」（全年综测排名是名次，不是学年成绩）。 */
const AVG_HEADER_RE = /平均值|平均分|学年总评|综合测评成绩平均值|学年综测/

/** 身份列：至少一列能认出是谁/哪班。 */
const IDENTITY_FIELDS = new Set(['studentNo', 'studentName', 'className', 'class'])

/**
 * 认这张表是不是「专业综测宽表」。
 * @param {{headers:string[], rows:any[][], lines:number[]}} table
 * @returns {{headers:string[], rows:any[][], lines:number[], idCols:number[],
 *   semesterCols:number[], avgCols:number[]}|null}
 */
export function asMajorZongceWide(table) {
  const headers = (table.headers || []).map(text)
  const rows = table.rows || []
  if (headers.length < 2 || !rows.length) return null

  const idCols = []
  const semesterCols = []
  const avgCols = []
  headers.forEach((h, idx) => {
    if (!h) return
    const field = matchImportHeader(DATA_SHEETS.majorZongce, {}, h)
    if (field && IDENTITY_FIELDS.has(field)) {
      idCols.push(idx)
      return
    }
    if (SEMESTER_HEADER_RE.test(h)) semesterCols.push(idx)
    else if (field === 'total' || AVG_HEADER_RE.test(h)) avgCols.push(idx)
  })

  if (!idCols.length || !(semesterCols.length || avgCols.length)) return null
  return { headers, rows, lines: table.lines || [], idCols, semesterCols, avgCols }
}

/**
 * 从列名识别「第X学期」→ 学期类型。
 * @param {string} header 列名（如「大二第一学期综合测评成绩」）
 * @returns {''|'第一学期'|'第二学期'|'学年'} 认不出返回 ''
 */
export function semesterTypeOf(header) {
  const h = text(header)
  if (AVG_HEADER_RE.test(h)) return '学年'
  const m = h.match(/第\s*([一二三四1-4])\s*学期/)
  if (!m) return ''
  const half = m[1]
  if (half === '二' || half === '2') return '第二学期'
  if (half === '一' || half === '1') return '第一学期'
  return ''
}

/**
 * 从「20XX级」入学年份 + 年级词（大一/大二/大三…）推断学年起始年份。
 * 形如「2024级…大二全年」→ 大二 = 入学后第 2 学年 → 2025-2026 学年 → startYear 2025。
 * @param {string} enrollYearText 含「20XX级」的文本（标题/文件名/备注）
 * @param {string} gradeWord 年级词（大一/大二/大三/大四）
 * @returns {string} 学年起始年（如 '2025'），推断不出返回 ''
 */
export function majorZongceStartYear(enrollYearText, gradeWord) {
  const enroll = String(enrollYearText || '').match(/20\d{2}/)
  if (!enroll) return ''
  const gradeMap = { '大一': 0, '大二': 1, '大三': 2, '大四': 3, '大五': 4 }
  const offset = gradeWord && gradeMap[gradeWord] != null ? gradeMap[gradeWord] : 0
  return String(Number(enroll[0]) + offset)
}

/**
 * 学期类型 + 学年起始年 → 完整 term 值。
 *   '第一学期' → '{y}-{y+1}学年第一学期'
 *   '第二学期' → '{y}-{y+1}学年第二学期'
 *   '学年'     → '{y}-{y+1}学年'
 * @param {string} type 第一学期/第二学期/学年
 * @param {string} startYear 学年起始年（如 '2025'）
 * @returns {string} 完整 term，学年缺失返回类型本身
 */
export function majorZongceTermOf(type, startYear) {
  const y = String(startYear || '').match(/^20\d{2}$/)
  const base = y ? `${y[0]}-${Number(y[0]) + 1}学年` : ''
  if (!base) return type || ''
  if (type === '第一学期') return `${base}第一学期`
  if (type === '第二学期') return `${base}第二学期`
  if (type === '学年') return base
  return type || ''
}

/**
 * 把专业综测宽表转置成长表。
 *
 * 每个学生 × 每个学期/学年列 → 一条 { className, studentNo, studentName, termType, term, total }。
 * termType = 第一学期/第二学期/学年；term = 完整值（学年由 ctx.startYear 提供）。
 * 无法唯一匹配学生（学号/姓名对不上名单）时，调用方需在落库前提示确认，这里不猜。
 *
 * @param {{headers:string[], rows:any[][], lines:number[], idCols:number[], semesterCols:number[], avgCols:number[]}} wide
 * @param {{startYear?:string}} [ctx]
 * @returns {{rows:Object[], lines:number[], errors:{line:number, reason:string}[]}}
 */
export function parseMajorZongceWide(wide, ctx = {}) {
  /** @type {{rows:any[], lines:any[], errors:any[]}} */
  const out = { rows: [], lines: [], errors: [] }
  const headers = wide.headers || []
  const startYear = String(ctx.startYear || '')

  const idFieldOf = (/** @type {number} */ idx) => matchImportHeader(DATA_SHEETS.majorZongce, {}, headers[idx]) || ''

  ;(wide.rows || []).forEach((values, i) => {
    const line = wide.lines?.[i] ?? i + 2
    const cells = (values || []).map(text)

    /** @type {Record<string, any>} */
    const base = {}
    for (const idx of wide.idCols) {
      const field = idFieldOf(idx)
      if (!field || !cells[idx]) continue
      base[field] = cells[idx]
    }
    if (!base.studentNo && !base.studentName) return

    const push = (/** @type {number} */ idx, /** @type {'第一学期'|'第二学期'|'学年'} */ type) => {
      const total = cells[idx]
      if (total === '' || total === '-' || total === '/') return
      const term = majorZongceTermOf(type, startYear)
      out.rows.push({ ...base, termType: type, term, total })
      out.lines.push(line)
    }

    for (const idx of wide.semesterCols) {
      const type = semesterTypeOf(headers[idx])
      if (!type) { out.errors.push({ line, reason: `第 ${idx + 1} 列「${headers[idx]}」不是第一/第二学期，已跳过` }); continue }
      push(idx, /** @type {'第一学期'|'第二学期'} */ (type))
    }
    for (const idx of wide.avgCols) {
      push(idx, '学年')
    }
  })

  return out
}

/**
 * 由两个学期的综合成绩自动计算学年综合成绩。
 *
 * 只上传「学期成绩」，学年成绩 = 第一学期 + 第二学期两个分值的平均（都非空才参与平均，
 * 只有一个学期有值则沿用该值，两个都空则不产学年记录）。学年 term 为「{学年}」（不带学期号，
 * 与 majorZongceTermOf('学年') 一致）。
 *
 * @param {any[]} semesterRows parseMajorZongceWide 输出中的学期记录
 *   （每条含 studentNo/studentName/className/termType/term/total）
 * @param {string} startYear 学年起始年（如 '2025'）
 * @returns {any[]} 学年记录（studentNo/studentName/className/term/termType='学年'/total）
 */
export function computeMajorZongceYear(semesterRows, startYear = '') {
  const yearTerm = majorZongceTermOf('学年', startYear)
  const byStudent = new Map()
  const order = []
  for (const r of (semesterRows || [])) {
    if (r.termType === '学年') continue
    const key = String(r.studentNo || r.studentName || '')
    if (!key) continue
    let b = byStudent.get(key)
    if (!b) {
      b = { studentNo: r.studentNo || '', studentName: r.studentName || '', className: r.className || '', sum: 0, n: 0 }
      byStudent.set(key, b)
      order.push(key)
    }
    if (!b.className && r.className) b.className = r.className
    const raw = text(r.total)
    if (raw === '' || raw === '-' || raw === '/') continue
    const v = Number(raw)
    if (Number.isFinite(v)) { b.sum += v; b.n += 1 }
  }
  const out = []
  for (const key of order) {
    const b = byStudent.get(key)
    if (!b || b.n === 0) continue
    const total = Math.round((b.sum / b.n) * 10) / 10
    out.push({ studentNo: b.studentNo, studentName: b.studentName, className: b.className, termType: '学年', term: yearTerm, total: String(total) })
  }
  return out
}

export { SEMESTER_HEADER_RE, AVG_HEADER_RE }
