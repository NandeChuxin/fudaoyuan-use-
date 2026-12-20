/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


/**
 * 学期：全站**一处**口径。
 *
 * 为什么要有这个文件：学期名此前在九处各写一份，谁也不认识谁 ——
 *   · 成绩没有 `term` 字段，学期只藏在 `examName` 的前缀里，于是**三份正则副本**
 *     （`scoreBoard.js:31` 抠下拉、`scoreStats.js:187` 抠排序、成绩页筛选用第三份）；
 *   · 「荣誉 / 困难 / 科创」三页各抄一份 `record.term || termOfDate(record.date)`
 *     和自己的 `termOptions`（`Comp.vue:340`、`Finance.vue:135`、`Honor.vue:157`）；
 *   · 命名还有四套并存：官方的「2025-2026学年第一学期」（`dates.js` 的 TERM_RULES）、
 *     工作总结的「2026 春季学期」、AI 时间范围的「2026 年秋季学期」、
 *     以及学业预警里那个短格式 `2025-2026-1`（那一条在生产里没人调用，见
 *     `ai/policy.js:284` 传的是 `own`）。
 * 后果不是"不好看"，而是**同一个学生在不同页面上落进不同的学期**：成绩页按
 * examName 分组、综测页按自己的 `term` 字段分组，两者对不上时没有任何提示。
 *
 * ── 两条规矩 ──
 * ① **读时回落，不改写老数据**（`record.term` 优先，其次从文本/日期推断）。
 *    老记录一个字节都不动 ⇒ 不需要数据迁移，也就不需要 `SCHEMA_VERSION` +1；
 *    只有在用户**编辑或导入**时才把推断出来的值固化到 `term` 上。
 * ② 任何按学期筛选/统计的代码都必须走 `termOf()`。直接读 `record.term`
 *    会漏掉全部老成绩（它们根本没有这个字段）。
 *
 * ⚠️ **不要依赖 `TERM_RULES` 的覆盖范围**：那张表只写到 2027-08-29，之后
 * `termOfDate()` 返回 `''`。学期的**选项**因此改成按"今年"现算（`termOptions`），
 * 日期的推断也在表外用"8 月开学、次年 1 月底放寒假"的规则外推（`termForDate`）。
 * 表还在（`utils/dates.js`，demo 数据与既有测试都读它），但新代码不再被它锁死。
 */
import { termOfDate } from './dates'

/** 「2025-2026学年第一学期」——分隔符与空格宽容，学期号一/1 都认 */
const TERM_RE = /(20\d{2})\s*[-–—~～至]\s*(20\d{2})\s*学年\s*第\s*([一二12])\s*学期/
/** 「2025-2026学年」整学年（不带第X学期）——与学期同源的分隔符/空格宽容 */
const YEAR_RE = /(20\d{2})\s*[-–—~～至]\s*(20\d{2})\s*学年(?!\s*第\s*[一二12]\s*学期)/

/** 把各种写法归一到官方写法；认不出返回 '' */
export function matchTerm (/** @type {any} */ text) {
  const s = String(text || '')
  const m = TERM_RE.exec(s)
  if (m) return `${m[1]}-${m[2]}学年第${m[3] === '2' || m[3] === '二' ? '二' : '一'}学期`
  const y = YEAR_RE.exec(s)
  if (y) return `${y[1]}-${y[2]}学年`
  return ''
}

/**
 * 学期的次序（越新越大），排序用。认不出的返回 -1（倒序时自然排到最后，
 * 也就是"不知道是哪学期的"不会冒充最新的那一学期）。
 */
export function termRank (/** @type {any} */ label) {
  const s = String(label || '')
  const m = /^(20\d{2})-\d{4}学年第([一二])学期$/.exec(s)
  if (m) return Number(m[1]) * 2 + (m[2] === '二' ? 1 : 0)
  // 整学年排在「第一学期」与「第二学期」之间（秩加 0.5），与学期仍可比、可同列排序。
  const y = /^(20\d{2})-\d{4}学年$/.exec(s)
  if (y) return Number(y[1]) * 2 + 0.5
  return -1
}

/** 学期的显示名（认不出就原样返回，不编一个出来） */
export function termLabel (/** @type {any} */ label) {
  const t = matchTerm(label)
  return t || String(label || '')
}

/**
 * 日期 → 学期。
 *
 * 先查 `TERM_RULES`（表里那几学期是**真实校历**，边界按它给的准确日期），
 * 表外再按「8 月开学、2 月开学」推 —— 只差几天，但**永远不会返回空**。
 * （原先只有表内能算，2027-08-30 之后整站就没有学期了。）
 */
export function termForDate (/** @type {any} */ dateStr) {
  const d = String(dateStr || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return ''
  const exact = termOfDate(d)
  if (exact) return exact
  const y = Number(d.slice(0, 4))
  const m = Number(d.slice(5, 7))
  const start = m >= 8 ? y : y - 1
  const half = m >= 8 || m <= 1 ? '一' : '二'
  return `${start}-${start + 1}学年第${half}学期`
}

/**
 * 每个集合里"学期"从哪来。`own` 是记录自带的字段名，`text` 是可能藏着学期名的
 * 文本字段（成绩那种把学期写在考试名称里的历史数据），`date` 是可回落的日期字段。
 *
 * `date` 一律**排在最后**：日期只能推断到学期，而记录自带的字段是用户当时选定的。
 */
const TERM_SOURCES = {
  scores: { own: 'term', text: ['examName', 'name'], date: ['date'] },
  zongce: { own: 'term', text: [], date: [] },
  timetable: { own: 'term', text: [], date: [] },
  honor: { own: 'term', text: [], date: ['date'] },
  finance: { own: 'term', text: [], date: ['date'] },
  compAwards: { own: 'term', text: [], date: ['date'] },
  compWorks: { own: 'term', text: [], date: ['date'] },
  discipline: { own: 'term', text: [], date: ['date'] },
  psych: { own: 'term', text: [], date: ['date'] }
}

/**
 * 这条记录属于哪个学期。
 *
 * @param {string} collection 集合名（见 TERM_SOURCES）
 * @param {Object} record 记录
 * @param {string} [fallback] 前三条都落空时用什么。**只有课表用得上** ——
 *   课表没有日期可回落，而"一个班一份课表"的既有语义决定了它默认属于当前学期
 *   （调用方传 `store.settings.semesterLabel`）。其余集合留空 = 认不出就是空。
 * @returns {string} 学期名（官方写法），认不出返回 '' 或 fallback
 */
export function termOf (collection, record, fallback = '') {
  const r = /** @type {any} */ (record || {})
  const spec = /** @type {any} */ ((/** @type {any} */ (TERM_SOURCES))[collection] || { own: 'term', text: [], date: ['date'] })
  const own = matchTerm(r[spec.own]) || (typeof r[spec.own] === 'string' ? r[spec.own].trim() : '')
  if (own) return own
  for (const k of spec.text) {
    const hit = matchTerm(r[k])
    if (hit) return hit
  }
  for (const k of spec.date) {
    const hit = termForDate(r[k])
    if (hit) return hit
  }
  return fallback
}

/** 现在这个时刻所属学年的起始年份（8 月为界） */
/** @param {any} now */
function anchorYear (now) {
  const y = now.getFullYear()
  const m = now.getMonth() + 1
  return m >= 8 ? y : y - 1
}

/**
 * 学期的选项列表：按「今年」现算 —— 往前 `back` 个学年、往后 `ahead` 个，
 * 每个学年两个学期，**新的在前**。再并入 `extra`（调用方把数据里已经出现过的
 * 学期传进来，比如老数据里的「2024-2025学年第二学期」）。
 *
 * 为什么不照抄 `TERM_OPTIONS`：那张表是写死的六条，用完就没了 ——
 * 2027-08-30 之后它给的选项全部落在过去，用户**选不到本学期**，而且没有任何报错。
 * 现算的列表在任何一年都包含当年，不会过期。
 */
/** @param {{extra?:string[], now?:Date, back?:number, ahead?:number, includeYear?:boolean}} [o] */
export function termOptions ({ extra = [], now = new Date(), back = 2, ahead = 1, includeYear = false } = {}) {
  const base = anchorYear(now)
  const out = new Set()
  for (let k = -back; k <= ahead; k++) {
    const y = base + k
    out.add(`${y}-${y + 1}学年第一学期`)
    out.add(`${y}-${y + 1}学年第二学期`)
    // 需求四：学年选项（整学年，代表两个学期一起）。默认关，只在综测这类需要学年的
    // 页面显式开，避免把「学年」混进只认学期的下拉里。
    if (includeYear) out.add(`${y}-${y + 1}学年`)
  }
  for (const t of extra) {
    const label = matchTerm(t) || String(t || '').trim()
    if (label) out.add(label)
  }
  return [...out].sort((a, b) => termRank(b) - termRank(a))
}

/** 数据里已经出现过的学期（给 `termOptions` 的 `extra` 用），新的在前 */
export function termsInUse (/** @type {any} */ collection, /** @type {any} */ records) {
  const out = new Set()
  for (const r of records || []) {
    const t = termOf(collection, r)
    if (t) out.add(t)
  }
  return [...out].sort((a, b) => termRank(b) - termRank(a))
}

/**
 * "现在是哪个学期"——给「本班课表」这类只该显示一份的地方用。
 *
 * 为什么不能只读 `settings.semesterLabel`：课表按学期分开存之后，「设置里没填
 * 当前学期」的机器上档案抽屉与出勤页的课表会**整个空掉**（那些地方不提供学期
 * 下拉，'选不到'就等于'没有课表'）。所以设置没填时取**数据里最新的一学期**；
 * 数据里连学期都没有（全是老记录）时返回 '' —— 那正好是老记录回落的那个值，
 * 两边对得上，老课表照常显示。
 *
 * @param {string} collection 集合名
 * @param {Object[]} records 该集合的记录（**只管这一个班的也没关系**）
 * @param {string} [label] 设置里填的当前学期，优先
 */
export function currentTermOf (collection, records, label = '') {
  const own = String(label || '').trim()
  if (own) return own
  return termsInUse(collection, records)[0] || ''
}
