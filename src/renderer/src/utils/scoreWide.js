/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


/**
 * 成绩的「宽表」形状：一行一个学生，多门课各占一列。
 *
 * 教务系统导出的**期末成绩汇总表**常是这个样子（见用户提供的
 * `机2406-1班2025-2026春季学期期末.xlsx`）：前几列是「姓名 / 学号 / 班级」，
 * 中间混着「算术平均分 / 平均绩点 / 学分加权平均分排名」这类**派生汇总列**，
 * 后面是一串**科目列**——每列一门课，表头形如「机械原理[2]」，值是分数。
 * 科目名是**动态的**（每学期的课程不同，数量与叫法都不一样），不能预置成同义词。
 *
 * 而 `dataSheets.js` 的 `scores` 是**长表**（一行 = 谁 + 一科 + 分数），
 * 整个导入 / 认人 / 预演 / 撤销 / 分数明细都按长表来。于是这份宽表按常规
 * "对列"去导，13 门课的列会被当成 13 列认不出的字段整列丢掉。
 *
 * 这里仿 `utils/scheduleGrid.js`（课表的"整块网格"）做**同构**的两件事：
 *   · `asScoreWide` —— 认这张表是不是"宽表"形状（认不出就返回 null，
 *     交回通用的长表列映射那条路）；
 *   · `parseScoreWide` —— 把宽表**转置**成长表：每一行 × 每个科目列，
 *     变成一条 `{ studentName, studentNo, subject, score, examName, term }`。
 *
 * 两条纪律：
 *   ① **科目列不写死**：靠"表头带 `[序号]` 尾缀"这样的**结构特征**识别，
 *      科目名取尾缀前面的原文。汇总列（算术平均分等）没有尾缀，自然不进科目列。
 *   ② **派生汇总列不导入**：算术平均分、排名、绩点、学分绩点和这些，系统在
 *      成绩页本就按原始分数重算（`utils/scoreBoard.js`），重复入库只会产生一份
 *      "文件里写的"和"系统算的"对不上的冗余数据（AGENTS.md §12「把新字段猜进
 *      schema」）。
 */
import { matchImportHeader } from './importAliases'
import { DATA_SHEETS } from './dataSheets'
import { matchTerm } from './term'

const text = (/** @type {any} */ v) => String(v ?? '').trim()

/** 科目列的表头特征：`科目名[N]`（方括号序号，N 是培养方案里的课程顺序） */
const SUBJECT_TAIL = /^(.+)\[\d+\]\s*$/

/** 身份列：这张表至少得有一列能认出是谁（学号或姓名），否则不当作宽表成绩 */
const IDENTITY_FIELDS = new Set(['studentNo', 'studentName', 'className'])

/** 一个分数格当"没填"的几种写法：空串、破折号、斜杠、单个「无」 */
function isBlank (/** @type {any} */ v) {
  const s = text(v)
  if (!s) return true
  return /^[-—－~/／]+$/.test(s) || s === '无' || s === '/'
}

/**
 * 认这张表是不是"宽表成绩"。
 *
 * 判据（都满足才返回非 null，否则交回长表列映射）：
 *   ① 至少有**一列**是身份列（学号 / 姓名 / 班级，用成绩自己的同义词认）；
 *   ② 至少有**两列**是科目列（表头 `科目名[序号]`）—— 宽表的本质是"多门课
 *      一列一门"，只有一列那还不如直接填长表。
 *
 * @param {{headers: string[], rows: any[][], lines: number[]}} table readTable 的产物
 * @returns {{headers: string[], rows: any[][], lines: number[], idCols: number[], subjectCols: number[]}|null}
 *   idCols/subjectCols 是列下标；subjectCols 里的每个元素就是"这一列是一门课"
 */
export function asScoreWide (table) {
  const headers = (table.headers || []).map(text)
  const rows = table.rows || []
  if (headers.length < 2 || !rows.length) return null

  const idCols = []
  const subjectCols = []
  headers.forEach((h, idx) => {
    if (!h) return
    const field = matchImportHeader(DATA_SHEETS.scores, {}, h)
    if (field && IDENTITY_FIELDS.has(field)) {
      idCols.push(idx)
      return
    }
    if (SUBJECT_TAIL.test(h)) subjectCols.push(idx)
  })

  // 不满足"至少一个身份列 + 至少两门课"就不当作宽表
  if (!idCols.length || subjectCols.length < 2) return null
  return { headers, rows, lines: table.lines || [], idCols, subjectCols }
}

/**
 * 把宽表转置成成绩长表的一行行。
 *
 * 每个学生 × 每个非空科目格 → 一条 `{ studentName, studentNo, subject, score }`，
 * `examName` / `term` 由调用方注入（来自文件名 / 手动补齐，见 ImportDialog）。
 * 科目名 = 表头去掉 `[序号]` 尾缀后的原文。
 *
 * 分数在表格里是**字符串**（'68'、'88.77'），保持字符串交给 `normalizeScore`
 * 去转数字并校验 —— 与长表导入同一套，不在这一层另写数字判读。
 *
 * @param {{headers: string[], rows: any[][], lines: number[], idCols: number[], subjectCols: number[]}} wide asScoreWide 的产物
 * @param {{examName?: string, term?: string}} [ctx] 注进每一条的考试名称与学期
 * @returns {{rows: Object[], lines: number[], errors: {line: number, reason: string}[]}}
 */
export function parseScoreWide (wide, ctx = {}) {
  /** @type {{rows:any[], lines:any[], errors:any[]}} */
  const out = { rows: [], lines: [], errors: [] }
  const { examName = '', term = '' } = ctx || {}
  const headers = wide.headers || []

  // 列下标 → 身份字段 / 科目名，建一次复用
  const idOf = (/** @type {number} */ idx) => matchImportHeader(DATA_SHEETS.scores, {}, headers[idx]) || ''
  const subjectOf = (/** @type {number} */ idx) => {
    const m = SUBJECT_TAIL.exec(headers[idx])
    return m ? m[1].trim() : ''
  }

  ;(wide.rows || []).forEach((values, i) => {
    const line = wide.lines?.[i] ?? i + 2
    const cells = (values || []).map(text)

    // 这一行是谁：优先学号，其次姓名（与 prepareRow 的认人顺序一致）
    /** @type {Record<string, any>} */
    const base = {}
    let identified = false
    for (const idx of wide.idCols) {
      const field = idOf(idx)
      if (!field || !cells[idx]) continue
      base[field] = cells[idx]
      if (field === 'studentNo' || field === 'studentName') identified = true
    }
    if (!identified) return

    for (const idx of wide.subjectCols) {
      const score = cells[idx]
      if (isBlank(score)) continue
      const subject = subjectOf(idx)
      if (!subject) continue
      /** @type {Record<string, any>} */
      const row = { ...base, subject, score }
      if (examName) row.examName = examName
      if (term) row.term = term
      out.rows.push(row)
      out.lines.push(line)
    }
  })

  return out
}

/** 文件名去掉扩展名与开头的「…班」前缀后的主体（当考试名称用） */
const TRAILING_EXT = /\.(xlsx|xls|csv|json)$/i
/** 开头的班级名：`机2406-1班`、`计算机1班` 这类，后面接成绩性质文字 */
const LEADING_CLASS = /^[\u4e00-\u9fa5A-Za-z0-9（）()\-—]*?班/

/**
 * 文件名里带**学年区间**的季节写法（「2025-2026春季学期」）→ 官方「学年第X学期」。
 *
 * 只认「YYYY-YYYY春季/秋季学期」这种**带了学年区间**的写法，且仅在这一个文件里用
 * （文件名解析专用）。**不进全局 `matchTerm`**：单年份的「2026 春季学期」是工作总结
 * 那套命名，全局一把归一会破坏那套语义（见 utils/term.js 文件头与 tests/term.test.js）。
 * 春季 = 学年下半段（第二学期）、秋季 = 学年上半段（第一学期）。
 */
const SEASON_TERM_RE = /(20\d{2})\s*[-–—~～至]\s*(20\d{2})\s*(春季|秋季)\s*学期/

/**
 * @param {string} text
 * @returns {string} 官方学期名，认不出返回 ''
 */
function seasonTerm (text) {
  const m = SEASON_TERM_RE.exec(String(text || ''))
  if (!m) return ''
  return `${m[1]}-${m[2]}学年第${m[3] === '春季' ? '二' : '一'}学期`
}

/**
 * 从文件名猜宽表成绩的考试名称与学期。
 *
 * 文件名形如「机2406-1班2025-2026春季学期期末.xlsx」：
 *   · `term` —— 先 `matchTerm` 认官方写法，再 `seasonTerm` 认「2025-2026春季学期」；
 *   · `examName` —— 去掉扩展名与开头「…班」后的主体（「2025-2026春季学期期末」）。
 * 认不出就返回空串，由对话框让用户补齐（见 ImportDialog）。
 *
 * @param {string} fileName
 * @returns {{examName: string, term: string}}
 */
export function examMetaFromFileName (fileName) {
  const name = String(fileName || '').replace(TRAILING_EXT, '').trim()
  const term = matchTerm(name) || seasonTerm(name)
  const examName = name.replace(LEADING_CLASS, '').trim() || name
  return { examName, term }
}
