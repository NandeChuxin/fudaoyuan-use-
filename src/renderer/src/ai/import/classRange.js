/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 专业成绩/综测等「跨班表格」的班级范围识别（P2-a）。
 *
 * 规则（用户 2026-12 明确）：先识别表格涉及的班级与数据范围；无法明确识别班级，
 * 或表里班级多于需要导入/管理的班级时，不自行假设、不直接整表处理，先问要处理哪几个班。
 * 收到确认范围后，只按这些班筛选，忽略其余班，且保持原始字段与内容准确。
 *
 * 可管理班级（口径与 classScope 同源，不另造一套判定）：
 *   · 班委端（单班工作区）= 绑定班 boundClass；
 *   · 辅导员端（多班）= 名单 store.students 里出现的班级去重集合。
 */

/** 班级列 / 姓名列 / 学号列的宽容匹配。 */
const CLASS_RE = /班级|class/i
const NAME_RE = /姓名|studentName|名字/i
const NO_RE = /学号|studentNo/i

/**
 * 从表格里识别涉及哪些班级。
 * 来源优先级：表内「班级」列 > 文件名/备注里的班级名 > 按学号/姓名反查名单的班级。
 * @param {{ table?: any, students?: any[], fileName?: string, userText?: string }} [input]
 * @returns {{ classes: string[], source: 'column'|'filename'|'roster'|'none', uncertain: boolean }}
 *   source='column' 时有班级列；'filename' 从文件名/备注解析；'roster' 靠名单反查；'none' 完全识别不出。
 *   uncertain=true 表示存在无法确定班级的行（无班级列 + 名单反查不出/同名跨班）。
 */
export function detectTableClasses(input = {}) {
  const { table, students = [], fileName = '', userText = '' } = input || {}
  const headers = (table && table.headers || []).map((/** @type {any} */ h) => String(h ?? '').trim())
  const rows = (table && table.rows) || []
  const classIdx = headers.findIndex((/** @type {any} */ h) => CLASS_RE.test(h))
  const nameIdx = headers.findIndex((/** @type {any} */ h) => NAME_RE.test(h))
  const noIdx = headers.findIndex((/** @type {any} */ h) => NO_RE.test(h))

  // ① 班级列：直接取去重非空值（这是最可靠、且能体现「表里覆盖了哪些班」的口径）。
  if (classIdx >= 0) {
    const set = new Set()
    for (const row of rows) {
      const v = String((row && row[classIdx]) ?? '').trim()
      if (v) set.add(v)
    }
    return { classes: [...set], source: 'column', uncertain: false }
  }

  // ② 无班级列：按学号 → 姓名反查名单，逐行确定班级；查不出/同名跨班即 uncertain。
  const byNo = new Map()
  const byName = new Map()
  const nameCount = new Map()
  for (const s of students || []) {
    const no = String((s && s.studentNo) || '').trim()
    const nm = String((s && s.name) || '').trim()
    if (no) byNo.set(no, s)
    if (nm) { nameCount.set(nm, (nameCount.get(nm) || 0) + 1); byName.set(nm, s) }
  }
  const classes = new Set()
  let uncertain = false
  let matchedAny = false
  for (const row of rows) {
    const no = noIdx >= 0 ? String((row && row[noIdx]) ?? '').trim() : ''
    const nm = nameIdx >= 0 ? String((row && row[nameIdx]) ?? '').trim() : ''
    let hit = no ? byNo.get(no) : null
    // 学号查不到，退姓名（同名唯一才认）
    if (!hit && nm && (nameCount.get(nm) || 0) === 1) hit = byName.get(nm)
    if (hit) {
      const cls = String((hit.class || '').trim())
      if (cls) { classes.add(cls); matchedAny = true }
      else uncertain = true
    } else if (no || nm) {
      uncertain = true
    }
  }
  if (!classes.size && !matchedAny) {
    // 靠名单反查一个都查不出：退回文件名/备注里的班级线索。
    const names = extractClassNames(fileName + ' ' + userText)
    if (names.length) return { classes: names, source: 'filename', uncertain: true }
    return { classes: [], source: 'none', uncertain: true }
  }
  return { classes: [...classes], source: 'roster', uncertain }
}

/** 从文本里粗提班级名（如 机2406-1 / 计算机2班），够用即可，不追求精确。
 * @param {string} text
 */
function extractClassNames(text) {
  const s = String(text || '')
  const out = new Set()
  // 「XX班」/「XXN-N」/「机械24-1」等常见形态
  const re = /([\u4e00-\u9fa5A-Za-z]{2,8}?(?:\d{2,4})(?:-\d)?(?=\s*班|[\u4e00-\u9fa5])?|[\u4e00-\u9fa5A-Za-z0-9-]{2,10}班)/g
  let m
  while ((m = re.exec(s)) !== null) { const v = m[0].trim(); if (v) out.add(v) }
  return [...out].slice(0, 50)
}

/**
 * 当前实例「可管理」的班级集合（与 classScope 同源）。
 * @param {any} store appStore 实例
 * @param {{boundClass?: string}|null} scope resolveClassScope 的结果（班委端非空）
 * @returns {{ classes: string[], single: boolean }}
 *   single=true 表示班委端单班（只能导 boundClass 一个）；false 为辅导员端多班（名单去重）。
 */
export function managedClasses(store, scope) {
  if (scope && scope.boundClass) {
    return { classes: [String(scope.boundClass)], single: true }
  }
  const set = new Set()
  for (const s of (store && store.students) || []) {
    const c = String((s && s.class) || '').trim()
    if (c) set.add(c)
  }
  return { classes: [...set], single: false }
}

/**
 * 判断是否需要让用户确认班级范围。
 * 返回 null 表示可安全采用 `intersection`；否则返回需要确认的原因与候选。
 * @param {string[]} detected 表里识别出的班级
 * @param {string[]} managed 可管理班级
 * @returns {{ need: boolean, reason?: string, intersection: string[], extra?: string[] }}
 */
export function classRangeDecision(detected, managed) {
  const det = new Set(detected || [])
  const man = new Set(managed || [])
  if (!det.size) return { need: true, reason: '未能识别出表格涉及的班级', intersection: [...man], extra: [] }
  const extra = [...det].filter((/** @type {any} */ c) => !man.has(c))
  const inter = [...det].filter((/** @type {any} */ c) => man.has(c))
  if (extra.length) {
    return { need: true, reason: `表格涉及 ${extra.length} 个不在可管理范围的班级：${extra.join('、')}`, intersection: inter, extra }
  }
  return { need: false, intersection: inter }
}
