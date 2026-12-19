/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


/**
 * 导入列名的「猜一猜」（第 6 期 · 智能导入字段映射）。
 *
 * ## 它补的是哪一步
 *
 * 导入已经有很强的**精确**匹配（importer.js 的 matchIn：完全相等 → 归属 → 括号提取 →
 * 最长被包含同义词），认不出来的列会摆在对话框里说「它们不会被导入」。
 * 但那句话只说了**结果**：用户知道「学籍号」被丢了，却不知道它本该是「学号」——
 * 于是只能回 Excel 改表头、重导一遍。这一层就是补上「大概是哪个字段」。
 *
 * ## 三条纪律
 *
 * 1. **只提示，不改映射**。绝不自动替用户改 —— 这个项目在「家长姓名被当成学生姓名」
 *    上栽过一次（见 importer.js 的文件头），自动猜错比不猜更危险：它会静默地写错数据。
 *    建议要由用户确认才生效。
 * 2. **宁缺勿滥**：低于阈值就不给建议。给一个错的「大概是 X」，用户会照点。
 * 3. **不猜已经认出来的字段**：调用方把已占用的字段传进 exclude。
 */

/** 与 matchIn 同一条门槛：纯 ASCII 且太短的同义词不参与匹配 */
const MIN_ASCII = 3

/** 建议的最低分：低于它就不说（说错了比不说更糟） */
export const MIN_SUGGEST_SCORE = 0.45

/**
 * 归一化列名：去掉括号里的补充说明、去掉空白与常见标点、转小写。
 * 与 matchIn 的处理保持一致（它也是先归一化再比对）。
 */
export function normalizeHeader (/** @type {any} */ raw) {
  return String(raw == null ? '' : raw)
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[：:、，,。.\-_|*[\]【】]/g, '')
    .toLowerCase()
}

function isAscii (/** @type {any} */ s) { return /^[\x20-\x7e]+$/.test(s) }

/**
 * ASCII 专用的三元组重合度。
 *
 * **纯 ASCII 不能用字符集 Jaccard**：'notes' 与 'studentno' 的字符集重合 5/6 = 0.83，
 * 会被判成「大概是学号」—— 而它们是两回事（写用例时当场逮到的）。
 * 中文没有这个问题：'学籍号' 与 '学号' 的字符重合本身就是有意义的。
 *
 * 两端各加一个哨兵字符，短串也能切出三元组；哨兵用 # 而不是 ^/$，
 * 免得源码里出现容易被转义弄丢的字符。
 */
function trigrams (/** @type {any} */ s) {
  const p = '#' + String(s == null ? '' : s) + '#'
  const out = new Set()
  for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3))
  return out
}

function trigramDice (/** @type {any} */ a, /** @type {any} */ b) {
  const A = trigrams(a)
  const B = trigrams(b)
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const t of A) if (B.has(t)) inter++
  return (2 * inter) / (A.size + B.size)
}

function charSet (/** @type {any} */ s) {
  return new Set(String(s == null ? '' : s).split(''))
}

function sharedSuffix (/** @type {any} */ a, /** @type {any} */ b) {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}

function sharedPrefix (/** @type {any} */ a, /** @type {any} */ b) {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}

/**
 * 两个列名的相似度（0~1）。
 *
 * 完全包含给 0.9：那本该被 matchIn 认掉，能走到这里通常是因为同义词太短被跳过了，
 * 但既然包含关系摆在那儿，提示一下是稳的。
 */
export function similarity (/** @type {any} */ a, /** @type {any} */ b) {
  const x = normalizeHeader(a)
  const y = normalizeHeader(b)
  if (!x || !y) return 0
  if (x === y) return 1
  if (x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x))) return 0.9
  // 纯 ASCII 走 trigram；只要有一边是中文就走字符集那条
  if (isAscii(x) && isAscii(y)) return Number(trigramDice(x, y).toFixed(3))
  const A = charSet(x)
  const B = charSet(y)
  let inter = 0
  for (const ch of A) if (B.has(ch)) inter++
  const union = A.size + B.size - inter
  if (!union) return 0
  const jc = inter / union
  // 首尾各加一点：中文表头「学籍编号 / 学号」共享的正是那个「号」
  const bonus = (sharedSuffix(x, y) >= 1 ? 0.15 : 0) + (sharedPrefix(x, y) >= 1 ? 0.1 : 0)
  return Math.min(0.95, Number((jc + bonus).toFixed(3)))
}

/**
 * 给一个认不出来的列名猜几个字段。
 *
 * @param {string} header 原始列名
 * @param {object} [o]
 * @param {Object<string,string[]>} [o.synonyms] 字段 → 同义词（与 matchIn 用的是同一份）
 * @param {string[]} [o.exclude] 已经认掉的字段（不再建议）
 * @param {number} [o.limit=3]
 * @param {number} [o.minScore=MIN_SUGGEST_SCORE]
 * @returns {Array<{field:string,label:string,score:number}>} 按分数降序
 */
export function suggestFields (header, { synonyms, exclude = [], limit = 3, minScore = MIN_SUGGEST_SCORE } = {}) {
  const table = synonyms || {}
  const skip = new Set(exclude)
  const out = []
  for (const [field, list] of Object.entries(table)) {
    if (skip.has(field)) continue
    let best = 0
    for (const raw of list) {
      const s = String(raw == null ? '' : raw)
      if (!s) continue
      if (isAscii(s) && s.length < MIN_ASCII) continue
      const score = similarity(header, s)
      if (score > best) best = score
    }
    if (best < minScore) continue
    out.push({ field, label: String(list[0] || field), score: best })
  }
  return out.sort((/** @type {any} */ a, /** @type {any} */ b) => b.score - a.score).slice(0, Math.max(1, limit))
}

/**
 * 一批认不出来的列名 → 各自带上建议（对话框直接拿着渲染）。
 * 没建议的**也保留**：对话框要能说清「这个是真的不认识」。
 */
export function suggestForHeaders (/** @type {any} */ headers, opts = {}) {
  return (Array.isArray(headers) ? headers : []).map(header => ({
    header: String(header == null ? '' : header),
    suggestions: suggestFields(header, opts)
  }))
}

/** 把建议拼成一句人话（对话框那行警告用） */
export function describeSuggestions (/** @type {any} */ item) {
  const list = (item && item.suggestions) || []
  if (!list.length) return String((item && item.header) || '')
  return String(item.header || '') + '（大概是「' + list[0].label + '」？）'
}

/**
 * 根据一个样例值推断这列大概是哪类数据（「确认未识别列」弹窗里的「推断类型」一栏）。
 * 只做展示，不参与任何字段映射或校验 —— 猜错也只是弹窗里的一个提示文字。
 * @param {any} sample 该列前几行里取到的第一个非空值
 * @returns {'未知'|'日期'|'数字'|'开关'|'文本'}
 */
export function inferCellType (/** @type {any} */ sample) {
  const s = String(sample == null ? '' : sample).trim()
  if (!s) return '未知'
  if (/^\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}/.test(s)) return '日期'
  if (/^-?\d+(\.\d+)?$/.test(s)) return '数字'
  if (/^(是|否|有|无|true|false|yes|no)$/i.test(s)) return '开关'
  return '文本'
}
