/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 综测数据归集辅助 —— 纯函数，不读 Vue / mutation。
 *
 * 把散在 store 里的三张新集合（zongcePeriods / zongceConfigs / zongceDeclarations）
 * 与既有 `zongce`（导入成绩基准）串起来，回答三件事：
 *   1. 某个「学院 / 班级 / 学期」现在用哪一套 M/N 与规则配置（就近覆盖，记版本与人）；
 *   2. 某个学期有没有开启申报周期、现在能否申报（开始/截止）；
 *   3. 某生某学期的申报项按维度 / 状态归集，以及「导入分 vs 申报核定分」的差异。
 *
 * 所有写操作仍走统一 mutation（由调用方执行），这里只做**取值与判定**。
 */

import { validateMN, mnConfigured } from './rules'
import { computeZongce } from './compute'
import { toScore } from './rules'

// ────────────────────────────────────────────────────────────
// 配置选择（就地、就近覆盖）
// ────────────────────────────────────────────────────────────

/**
 * 配置优先级：班级 > 学院 > 全局。返回命中的配置项，未命中返回 null。
 * @param {any[]} configs
 * @param {{className?:string, college?:string, collegeName?:string, term?:string}} scope
 */
export function selectZongceConfig(configs, scope = {}) {
  const list = Array.isArray(configs) ? configs.filter(c => c && !c.deletedAt) : []
  const term = String(scope.term || '')
  const cls = String(scope.className || '')
  const college = String(scope.college || String(scope.collegeName || ''))

  const matches = (c) => ((String(c.term || '') === term || !c.term) && (String(c.className || '') === cls || !c.className) && (String(c.college || '') === college || !c.college))
  const ranked = list
    .filter(matches)
    .sort((a, b) => specificity(b, { cls, college, term }) - specificity(a, { cls, college, term }))
  return ranked[0] || null
}

function specificity(c, { cls, college, term }) {
  let s = 0
  if (c && c.className && cls) s += 4
  if (c && c.college && college) s += 2
  if (c && c.term && term) s += 1
  return s
}

/**
 * 校验一个配置对象的 M/N。返回错误数组（空 = 通过）。
 * @param {any} cfg
 */
export function configErrors(cfg) {
  const errs = validateMN({ m: cfg?.params?.m, n: cfg?.params?.n })
  return errs
}

/** 配置是否可用（有记录、M/N 合法）。 */
export function configReady(cfg) {
  return !!cfg && mnConfigured(cfg?.params || {})
}

// ────────────────────────────────────────────────────────────
// 申报周期
// ────────────────────────────────────────────────────────────

/** @typedef {'draft'|'open'|'closed'|'ended'} PeriodPhase */

/**
 * 找某学期的申报周期。返回 active 的那个（同一学期一般只有一个开启中的），
 * 未找到返回 null。
 * @param {any[]} periods
 * @param {{term?:string, className?:string}} scope
 */
export function activePeriod(periods, scope = {}) {
  const list = Array.isArray(periods) ? periods.filter(p => p && !p.deletedAt) : []
  const term = String(scope.term || '')
  const cls = String(scope.className || '')
  const hit = list.find(p => String(p.term || '') === term && (!p.className || !cls || String(p.className) === cls))
  return hit || null
}

/**
 * 申报周期的阶段判定。返回 { phase, reason }，phase ∈ draft/open/closed/ended。
 * @param {any} period
 * @param {Date|number|string} [now]
 */
export function periodPhase(period, now = Date.now()) {
  if (!period) return { phase: 'closed', reason: '当前学期未开启综测申报，请联系辅导员' }
  const t = toTs(now)
  const start = toTs(period.startAt)
  const end = toTs(period.endAt)
  if (period.status === 'draft' || period.status === '未开启') {
    return { phase: 'closed', reason: '综测申报尚未开启' }
  }
  if (period.status === 'ended' || period.status === '已归档') {
    return { phase: 'ended', reason: '综测申报已截止并归档' }
  }
  if (start && t < start) return { phase: 'closed', reason: `申报将于 ${formatAt(period.startAt)} 开始` }
  if (end && t > end) return { phase: 'ended', reason: `申报已于 ${formatAt(period.endAt)} 截止` }
  return { phase: 'open', reason: '' }
}

function toTs(v) {
  if (v == null || v === '') return null
  const t = new Date(v).getTime()
  return Number.isFinite(t) ? t : null
}

function formatAt(v) {
  if (v == null) return ''
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('zh-CN', { hour12: false })
}

// ────────────────────────────────────────────────────────────
// 申报项归集
// ────────────────────────────────────────────────────────────

/** 申报项状态（提交/初审/复核/确认/公示/退回）。 */
export const DECLARATION_STATUS = ['草稿', '已提交', '初审通过', '已退回', '已复核', '已确认', '已公示']

/**
 * 某生某学期的全部申报项（非草稿）。
 * @param {any[]} declarations
 * @param {{studentNo?:string, studentName?:string, term?:string}} scope
 */
export function declarationsOf(declarations, scope = {}) {
  const list = Array.isArray(declarations) ? declarations.filter(d => d && !d.deletedAt) : []
  const no = String(scope.studentNo || '')
  const name = String(scope.studentName || '')
  const term = String(scope.term || '')
  return list.filter(d => {
    if (term && String(d.term || '') !== term) return false
    if (no && String(d.studentNo || '') !== no) return false
    if (name && !no && String(d.studentName || '') !== name) return false
    return true
  })
}

/**
 * 把申报项（非草稿、已通过初审的）拿去算建议分与核定分。
 * 核定分优先（manualScore），未核定才用建议分（且需人工核定的项不计正式分）。
 * @param {any[]} items
 * @param {any} cfg  选中的配置（params + thesisRatio）
 */
export function bidForItems(items, cfg = {}) {
  const list = Array.isArray(items) ? items : []
  const computed = computeZongce({
    items: list.map(d => ({
      id: d.id,
      category: d.category,
      level: d.level,
      grade: d.grade,
      role: d.role,
      rank: d.rank,
      teamSize: d.teamSize,
      count: d.count,
      manualScore: d.manualScore,
      needsReview: d.needsReview,
      catalogClass: d.catalogClass
    })),
    params: cfg?.params,
    thesisRatio: cfg?.thesisRatio
  })
  // 把建议分 / 核定分映射回每条
  const perItem = computed.scored.map((s, i) => ({
    declaration: list[i],
    suggested: s.score,
    needsReview: s.needsReview,
    range: s.range,
    clause: s.clause,
    table: s.table,
    note: s.note,
    dim: s.dim
  }))
  return { computed, perItem }
}

/**
 * 导入基准分（collection=zongce）与申报核定分的差异。
 * 同一学生同一学期两者都存在时，返回差异明细，**不静默覆盖、不重复计分**。
 * @param {any} imported  导入的综测成绩记录（含 total）
 * @param {any} declared  申报侧的核定结果（含 total）
 */
export function diffImportedVsDeclared(imported, declared) {
  const a = toScore(imported && imported.total)
  const b = toScore(declared && declared.total)
  const hasImport = a != null
  const hasDecl = b != null
  if (!hasImport && !hasDecl) return { both: false, state: 'none', diff: null }
  if (hasImport && !hasDecl) return { both: false, state: 'import-only', importScore: a, declScore: null, diff: null }
  if (!hasImport && hasDecl) return { both: false, state: 'decl-only', importScore: null, declScore: b, diff: null }
  return {
    both: true,
    state: 'conflict',
    importScore: a,
    declScore: b,
    diff: round2(b - a)
  }
}

function round2(n) { return Math.round(Number(n) * 100) / 100 }
