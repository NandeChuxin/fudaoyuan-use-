/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 综测得分计算器 —— 纯函数，无 Vue / store 依赖。
 *
 * 入参是「学生申报项」列表 + 班级/专业聚合后的基准值，出参是
 * 基本素质 / 学业学术 / 实践能力三项得分与综合得分、以及每条申报项的
 * 建议分（含封顶 / 去重 / 是否需人工核定的说明）。
 *
 * 分值表全部来自 `rules.js`（附件 1），公式来自 PDF 正文：
 *   · 基本素质得分 =（班级评定小组打分[100] + 基本素质附加(扣)分）÷ 班级(专业)最高分 × 100
 *       附加分超过 10 以 10 计（附件1 一(七)）。
 *   · 学业学术得分 = 本人加权均分 ÷ 班级(专业)最高加权均分 × 100 × 85%
 *       + 学术科研得分 ÷ 学术科研最高分 × 100 × 15%（学术科研满 100，超 100 以 100 计）。
 *   · 实践能力得分 = 实践能力班级打分（满 30）÷ 班级(专业)最高分 × 100（超 30 以 30 计）。
 *   · 综合得分 = 基本素质 ×20% + 学业学术 ×M% + 实践能力 ×N%。
 */

import {
  validateMN, mnConfigured, normalizeAgainstMax, cap, roundTo,
  toScore, assignRanks,
  T1_PERSONAL, T2_GROUP, T3_COMMEND, T4_DORM, T5_SPORTS_ARTS, BASIC_DEDUCTIONS,
  T4_PAPER, PATENT, RESEARCH_PROJECT, CERTIFICATES, T5_COMPETITION,
  PRACTICE_PUBLIC, T6_CADRE, PRACTICE_SOCIAL, T7_ESSAY, PRACTICE_PUBLISH, PRACTICE_DEDUCTIONS,
  DEFAULT_PARAMS
} from './rules'

// ────────────────────────────────────────────────────────────
// 申报项类别（与 student 端表单、导入、权限对齐）
// ────────────────────────────────────────────────────────────

export const DECLARATION_CATEGORIES = /** @type {const} */ ({
  // 基本素质
  'basic.personal': { dim: 'basic', label: '先进个人（表1）', table: '表1', clause: '附件1·一（一）' },
  'basic.group': { dim: 'basic', label: '先进集体（表2）', table: '表2', clause: '附件1·一（二）' },
  'basic.commend': { dim: 'basic', label: '通报表扬', clause: '附件1·一（三）' },
  'basic.dorm': { dim: 'basic', label: '文明宿舍', clause: '附件1·一（四）' },
  'basic.sportsArts': { dim: 'basic', label: '文体竞赛（表3）', table: '表3', clause: '附件1·一（五）' },
  'basic.deduct': { dim: 'basic', label: '基本素质扣分', clause: '附件1·一（六）', sign: -1 },
  // 学业学术
  'academic.paper': { dim: 'academic', label: '学术论文（表4）', table: '表4', clause: '附件1·二（一）', academicOnly: true },
  'academic.patent': { dim: 'academic', label: '专利', clause: '附件1·二（二）1', academicOnly: true },
  'academic.project': { dim: 'academic', label: '科研课题', clause: '附件1·二（二）2', academicOnly: true },
  'academic.certificate': { dim: 'academic', label: '证书类', clause: '附件1·二（二）3', academicOnly: true },
  'academic.competition': { dim: 'academic', label: '学科竞赛（表5）', table: '表5', clause: '附件1·二（二）4', academicOnly: true },
  // 实践能力
  'practice.public': { dim: 'practice', label: '公益志愿活动', clause: '附件1·三（一）' },
  'practice.cadre': { dim: 'practice', label: '学生干部（表6）', table: '表6', clause: '附件1·三（二）' },
  'practice.social': { dim: 'practice', label: '运动队/艺术团/社团/演出志愿服务', clause: '附件1·三（三）' },
  'practice.essay': { dim: 'practice', label: '征文/知识竞赛/报告（表7）', table: '表7', clause: '附件1·三（四）' },
  'practice.publish': { dim: 'practice', label: '文章/作品发表', clause: '附件1·三（五）' },
  'practice.deduct': { dim: 'practice', label: '实践能力扣分', clause: '附件1·三（六）', sign: -1 }
})

/** @type {Record<string,string>} levelValue → 归一化级别键 */
const LEVEL_KEY = {
  国家级: 'nation', 省部级: 'province', 省级: 'province',
  '市级及校级': 'citySchool', '市、校级': 'citySchool', 地市级: 'city',
  校级: 'school', 院系级: 'campus'
}

/** @param {any} v @returns {string} */
function levelKey(v) { return LEVEL_KEY[String(v || '')] || 'campus' }

/**
 * 一条申报项。字段来自 student 端表单 / 导入。
 * @typedef {{ id?:string, category:string, level?:string, grade?:string,
 *   role?:string, rank?:number, teamSize?:number, count?:number, time?:string,
 *   manualScore?:number|null, needsReview?:boolean, reviewNote?:string,
 *   catalogClass?:string }} DeclItem
 */

/**
 * 计算单条「基本素质」申报项的贡献。
 * @param {DeclItem} item
 * @param {{thesisRatio?:string}} [cfg]
 * @returns {{score:number, capped:boolean, cappedBy?:string, needsReview:boolean, note:string, clause:string, table:string|null, dedupKey:string, dedupGroup:string, sign:number}|{needsReview:true, range:[number,number], note:string, clause:string, table:string|null, score:null, dedupGroup:string, sign:number}}
 */
export function scoreBasicItem(item, cfg = {}) {
  const cat = DECLARATION_CATEGORIES[item.category] || { dim: 'basic', label: item.category, clause: '', table: null }
  const sign = cat.sign || 1
  const base = { clause: cat.clause || '', table: cat.table || null, sign, dedupGroup: 'basic', dedupKey: item.category }
  switch (item.category) {
    case 'basic.personal': {
      const kind = item.grade === '单项奖' ? 'single' : 'comprehensive'
      const scores = T1_PERSONAL.categories[kind].scores
      const v = scores[levelKey(item.level)]
      return { ...base, score: sign * (v || 0), capped: false, needsReview: false, note: T1_PERSONAL.note, dedupGroup: 'basic.personal', dedupKey: `personal:${item.time || 'term'}` }
    }
    case 'basic.group': {
      if (item.role !== '主要负责人') {
        return { needsReview: true, range: [1, 6], note: T2_GROUP.roles.member.note, clause: T2_GROUP.clause, table: '表2', score: null, dedupGroup: 'basic.group', sign }
      }
      const scores = T2_GROUP.roles.leader.scores
      const v = scores[levelKey(item.level)]
      return { ...base, score: sign * (v || 0), capped: false, needsReview: false, note: T2_GROUP.note, dedupGroup: 'basic.group', dedupKey: `group:${item.time || 'term'}` }
    }
    case 'basic.commend': {
      const v = T3_COMMEND.scores[levelKey(item.level)] || 0
      return { ...base, score: sign * v, capped: false, needsReview: false, note: T3_COMMEND.note, dedupGroup: 'basic.commend' }
    }
    case 'basic.dorm': {
      const v = T4_DORM.scores[levelKey(item.level)] || 0
      return { ...base, score: sign * v, capped: false, needsReview: false, note: T4_DORM.note, dedupGroup: 'basic.dorm' }
    }
    case 'basic.sportsArts': {
      const g = T5_SPORTS_ARTS.grades[item.grade === '优秀奖' ? 'excellent' : (item.grade ? (item.grade.includes('二') ? 'second' : (item.grade.includes('三') ? 'third' : 'top')) : 'excellent')]
      let v = (g && g.scores[levelKey(item.level)]) || 0
      // 特等奖设项：一等奖按 90%（由 grade 标记 '特等奖' 且本项按一等奖计的场景）。简化：role=group 标集体。
      if (item.role === 'group') v = v * T5_SPORTS_ARTS.groupMemberRatio
      const raw = sign * v
      return { ...base, score: raw, capped: false, needsReview: false, note: T5_SPORTS_ARTS.note, dedupGroup: 'basic.sportsArts', dedupKey: `sports:${item.time || 'term'}` }
    }
    case 'basic.deduct': {
      // 扣分三类：缺席/迟到早退/通报批评/处分/干部失职
      if (item.grade === '缺席') return { ...base, score: BASIC_DEDUCTIONS.absentPer * (item.count || 1), capped: false, needsReview: false, note: BASIC_DEDUCTIONS.title, dedupGroup: 'basic.deduct' }
      if (item.grade === '迟到早退') return { ...base, score: BASIC_DEDUCTIONS.latePer * (item.count || 1), capped: false, needsReview: false, note: BASIC_DEDUCTIONS.title, dedupGroup: 'basic.deduct' }
      if (item.grade === '通报批评') return { ...base, score: BASIC_DEDUCTIONS.criticism[levelKey(item.level)] || 0, capped: false, needsReview: false, note: BASIC_DEDUCTIONS.title, dedupGroup: 'basic.deduct' }
      if (item.grade === '处分') {
        const key = PENALTY_KEY[String(item.role || '')]
        return { ...base, score: key ? BASIC_DEDUCTIONS.penalty[key] : 0, capped: false, needsReview: false, note: BASIC_DEDUCTIONS.title, dedupGroup: 'basic.deduct' }
      }
      return { needsReview: true, range: [-10, -5], note: BASIC_DEDUCTIONS.cadreNegligence.note, clause: BASIC_DEDUCTIONS.clause, table: null, score: null, dedupGroup: 'basic.deduct', sign }
    }
    default:
      return { ...base, score: 0, capped: false, needsReview: false, note: '', dedupGroup: 'basic' }
  }
}

/**
 * 计算单条「学业学术」申报项贡献（科研部分原始分）。
 * @param {DeclItem} item
 * @param {{thesisRatio?:string}} [cfg]
 */
export function scoreAcademicItem(item, cfg = {}) {
  const dedupGroup = item.category
  switch (item.category) {
    case 'academic.paper': {
      const kind = item.grade // sci / core / ordinary
      const table = { sci: 20, core: 10, ordinary: 5 }[String(kind || '')]
      if (table == null) {
        return { needsReview: true, range: [5, 20], note: '论文分类未识别，需院系鉴定性质与级别', clause: T4_PAPER.clause, table: '表4', score: null, dedupGroup, rank: item.rank || null }
      }
      // 多人合作：取前三，按可配置比例（cfg.thesisRatio 为 "8:3" 或 "7:3:2" 形状）
      const ratio = thesisRatioFor(cfg.thesisRatio, (item.rank || 0) + 1)
      const score = table * ratio
      return { clause: T4_PAPER.clause, table: '表4', score, capped: false, needsReview: !cfg.thesisRatio, reviewHint: cfg.thesisRatio ? '' : '合著比例口径待院系确认', dedupGroup, rank: item.rank || 0, note: T4_PAPER.ratioNote }
    }
    case 'academic.patent': {
      const base = item.grade === '实用新型及其他专利' ? PATENT.base.utility : PATENT.base.invention
      const score = stepDown(base, item.rank || 0, PATENT.topCount, PATENT.stepDownRatio)
      return { clause: PATENT.clause, table: null, score, capped: false, needsReview: false, dedupGroup, rank: item.rank || 0 }
    }
    case 'academic.project': {
      const bases = { 国家级: 20, 省部级: 10, 市校级: 6, '市级及校级': 6 }
      const base = bases[String(item.level || '')] || 0
      const score = stepDown(base, item.rank || 0, RESEARCH_PROJECT.topCount, RESEARCH_PROJECT.stepDownRatio)
      return { clause: RESEARCH_PROJECT.clause, table: null, score, capped: false, needsReview: false, note: RESEARCH_PROJECT.note, dedupGroup, rank: item.rank || 0 }
    }
    case 'academic.certificate': {
      const fixed = CERTIFICATES.fixed[item.grade]
      if (fixed) return { clause: CERTIFICATES.clause, table: null, score: fixed.score, capped: false, needsReview: false, dedupGroup, rank: item.rank || 0 }
      return { needsReview: true, range: [4, 6], note: CERTIFICATES.other.label + '（酌情，需人工核定）', clause: CERTIFICATES.clause, table: null, score: null, dedupGroup, rank: item.rank || 0 }
    }
    case 'academic.competition': {
      const levelTables = T5_COMPETITION.grades[levelKey(item.level)] || {}
      let base = levelTables[item.grade] || 0
      if (item.grade === '一等奖' && item.catalogClass === '特等奖场') base = base * T5_COMPETITION.firstPrizeRatioWhenSpecial
      const ratio = T5_COMPETITION.catalogRatio[String(item.catalogClass || '')] ?? 0.4
      const score = base * ratio
      return { clause: T5_COMPETITION.clause, table: '表5', score, capped: false, needsReview: false, note: T5_COMPETITION.note, dedupGroup, rank: item.rank || 0 }
    }
    default:
      return { needsReview: true, range: [0, 40], note: '', clause: '', table: null, score: null, dedupGroup, rank: item.rank || 0 }
  }
}

/** 论文合著比例：8:3（2人）或 7:3:2（3人）按第 (rankIndex) 位取第几个数。 */
export function thesisRatioFor(spec, rankIndex) {
  const s = String(spec || '')
  const nums = s.split(/[:：]/).map(x => Number.parseFloat(x)).filter(Number.isFinite)
  if (!nums.length) return 1
  const total = nums.reduce((a, b) => a + b, 0) || 1
  const i = Math.min(Math.max(rankIndex - 1, 0), nums.length - 1)
  return nums[i] / total
}

/** 依次递减 ratio 到前三名；越靠后取越小。rowIndex 从 0 起。 */
export function stepDown(base, rowIndex, topCount, ratio) {
  const b = Number(base) || 0
  const i = Math.min(Math.max(rowIndex || 0, 0), topCount - 1)
  return roundTo(b * Math.pow(1 - ratio, i), 2)
}

/**
 * 计算单条「实践能力」申报项贡献（原始分，封顶在聚合层）。
 * @param {DeclItem} item
 */
export function scorePracticeItem(item) {
  const cat = DECLARATION_CATEGORIES[item.category] || { dim: 'practice', label: item.category, clause: '', table: null }
  const sign = cat.sign || 1
  switch (item.category) {
    case 'practice.public':
      // 每次 1~2 分（区间需核定）；count 为次数
      if (item.manualScore != null) return { clause: PRACTICE_PUBLIC.clause, table: null, score: sign * Number(item.manualScore) * (item.count || 1), capped: false, needsReview: false, note: PRACTICE_PUBLIC.note, dedupGroup: 'practice.public' }
      return { needsReview: true, range: [1, 2], note: '每次 1~2 分，需测评小组核定（可累计，封顶 10）', clause: PRACTICE_PUBLIC.clause, table: null, score: null, dedupGroup: 'practice.public' }
    case 'practice.cadre': {
      const catKey = String(item.role || '')
      const key = catKey === '学生组织主要负责人' ? 'orgLeader'
        : catKey === '学生组织下一级负责人' ? 'orgSub'
          : catKey === '班级干部主要负责人' ? 'classLeader'
            : catKey === '学生干事及其他公益性工作' ? 'staff' : 'classSub'
      const score = T6_CADRE.scores[key]?.score || 0
      return { clause: T6_CADRE.clause, table: '表6', score: sign * score, capped: false, needsReview: false, note: T6_CADRE.note, dedupGroup: 'practice.cadre' }
    }
    case 'practice.social': {
      if (item.grade === '运动队/艺术团队员') {
        const v = (item.level === '校级' ? PRACTICE_SOCIAL.team.school : PRACTICE_SOCIAL.team.campus) || 0
        return { clause: PRACTICE_SOCIAL.clause, table: null, score: sign * v, capped: false, needsReview: false, note: PRACTICE_SOCIAL.note, dedupGroup: 'practice.social' }
      }
      if (item.grade === '社团负责人') return { clause: PRACTICE_SOCIAL.clause, table: null, score: sign * PRACTICE_SOCIAL.clubLeader, capped: false, needsReview: false, note: PRACTICE_SOCIAL.note, dedupGroup: 'practice.social' }
      if (item.grade === '优秀社团会员') return { clause: PRACTICE_SOCIAL.clause, table: null, score: sign * PRACTICE_SOCIAL.clubMember, capped: false, needsReview: false, note: PRACTICE_SOCIAL.note, dedupGroup: 'practice.social' }
      // 演出/志愿服务每次 +1，封顶 10（聚合层封顶，此处算原始和）
      return { clause: PRACTICE_SOCIAL.clause, table: null, score: sign * PRACTICE_SOCIAL.activityPer.score * (item.count || 1), capped: false, needsReview: false, note: PRACTICE_SOCIAL.note, dedupGroup: 'practice.social.activity' }
    }
    case 'practice.essay': {
      const g = T7_ESSAY.grades[item.grade === '二等奖' ? 'second' : (item.grade === '三等奖' ? 'third' : 'top')]
      const v = (g && g.scores[levelKey(item.level)]) || 0
      return { clause: T7_ESSAY.clause, table: '表7', score: sign * v, capped: false, needsReview: false, note: T7_ESSAY.note, dedupGroup: 'practice.essay', dedupKey: `essay:${item.time || 'term'}` }
    }
    case 'practice.publish': {
      const media = { 国家级: 8, 省级: 4, 地市级: 3 }
      let v = media[String(item.level || '')]
      if (v == null) v = item.level === '校级媒体' ? PRACTICE_PUBLISH.schoolMedia : (item.level === '院系级' ? PRACTICE_PUBLISH.nonPeriodical.campus : PRACTICE_PUBLISH.nonPeriodical.school)
      return { clause: PRACTICE_PUBLISH.clause, table: null, score: sign * v, capped: false, needsReview: false, note: PRACTICE_PUBLISH.title, dedupGroup: 'practice.publish', mustCap: ['校级', '院系级'].includes(String(item.level)) }
    }
    case 'practice.deduct': {
      const v = item.grade === '迟到早退' ? PRACTICE_DEDUCTIONS.latePer * (item.count || 1) : PRACTICE_DEDUCTIONS.absentPer * (item.count || 1)
      return { clause: PRACTICE_DEDUCTIONS.clause, table: null, score: v, capped: false, needsReview: false, note: PRACTICE_DEDUCTIONS.title, dedupGroup: 'practice.deduct' }
    }
    default:
      return { needsReview: true, range: [0, 20], note: '', clause: '', table: null, score: null, dedupGroup: 'practice' }
  }
}

// ────────────────────────────────────────────────────────────
// 聚合：把申报项汇总成三个维度得分 + 综合得分
// ────────────────────────────────────────────────────────────

/**
 * 申报项计算结果（建议分与依据）。
 * @typedef {{ item:DeclItem, score:number|null, needsReview:boolean, range?:[number,number],
 *   clause:string, table:string|null, capped:boolean, note:string, dim:'basic'|'academic'|'practice',
 *   dedupGroup:string, dedupKey?:string }} ScoredDecl
 */

/** @param {string} cat @returns {'basic'|'academic'|'practice'} */
export function dimOfCategory(cat) {
  const c = DECLARATION_CATEGORIES[cat]
  return c ? c.dim : 'basic'
}

/**
 * 逐一打建议分（不分配汇总、不封顶聚合）。
 * @param {DeclItem[]} items
 * @param {{thesisRatio?:string, decimalPlaces?:number}} [cfg]
 * @returns {ScoredDecl[]}
 */
export function scoreItems(items, cfg = {}) {
  return (items || []).map(item => {
    const dim = dimOfCategory(item.category)
    let r
    if (dim === 'basic') r = scoreBasicItem(item, cfg)
    else if (dim === 'academic') r = scoreAcademicItem(item, cfg)
    else r = scorePracticeItem(item)
    const needsReview = !!(r.needsReview || item.needsReview)
    return {
      item,
      score: r.score != null ? roundTo(r.score, cfg.decimalPlaces || 2) : null,
      needsReview,
      range: r.range || (item.needsReview ? [null, null] : undefined),
      clause: r.clause || '',
      table: r.table || null,
      capped: !!r.capped,
      note: r.note || r.reviewHint || '',
      dedupGroup: r.dedupGroup || dim,
      dedupKey: r.dedupKey || `${item.category}:${item.id || ''}`,
      dim
    }
  })
}

/**
 * 去重：同一 dedupGroup 内取最高分一次（按办法「同一项取最高」。）
 * 「同一学期同一事迹多次获奖取最高级别计一次」——由 dedupKey 表达（不含 time 的组去重跨学期，含 time 的组按学期去重）。
 * 这里实现**跨全部申报项**的「取最高不累计」规则（非唯一去重语义见 note）。
 * @param {ScoredDecl[]} scored
 * @param {{basicMaxBonus?:number, academicMax?:number, practiceCategoryCap?:number, nonPeriodicalCap?:number, decimalPlaces?:number}} [params]
 * @returns {{basicBonus:number, basicBonusPreCap:number, academic:number, practice:number,
 *    basicItems:Array<ScoredDecl>, academicItems:Array<ScoredDecl>, practiceItems:Array<ScoredDecl>,
 *    publicCapApplied:boolean, publishCapApplied:boolean, needsReviewCount:number}}
 */
export function aggregateItems(scored, params = {}) {
  const p = { ...DEFAULT_PARAMS, ...(params || {}) }
  const basic = scored.filter(s => s.dim === 'basic')
  const academic = scored.filter(s => s.dim === 'academic')
  const practice = scored.filter(s => s.dim === 'practice')

  // 基本素质附加分：正项相加后封顶 10，扣分另计（正负分开，封顶只封正分，再与扣分相加）。
  const basicPos = basic.filter(s => s.score != null && s.score > 0)
  // 去重：同 dedupKey 只在同一学期取最高；保守做法：同 dedupGroup 内「同一事迹」默认取最高一次。
  const basicPosSum = dedupMaxSum(basicPos)
  const basicNegSum = basic.filter(s => s.score != null && s.score < 0).reduce((a, s) => a + s.score, 0)
  const basicBonusPreCap = basicPosSum
  const basicBonus = cap(basicPosSum, p.basicMaxBonus, p.decimalPlaces) ?? 0
  const basicBonusTotal = roundTo(basicBonus + basicNegSum, p.decimalPlaces)

  // 学术科研：求和（去重按「同一项目取最高」见 item 层；此处按 dedupKey 去重），封顶 100。
  const academicSum = dedupMaxSum(academic.filter(s => s.score != null))
  const academicCapped = cap(academicSum, p.academicMax, p.decimalPlaces) ?? 0

  // 实践能力：公益志愿与社会活动分别累计并各自封顶。
  const publicItems = practice.filter(s => s.dedupGroup === 'practice.public' && s.score != null)
  const publicSum = dedupMaxSum(publicItems)
  const publicCapped = cap(publicSum, p.practiceCategoryCap, p.decimalPlaces) ?? 0
  const activityItems = practice.filter(s => s.dedupGroup === 'practice.social.activity' && s.score != null)
  const activitySum = dedupMaxSum(activityItems)
  const activityCapped = cap(activitySum, p.practiceCategoryCap, p.decimalPlaces) ?? 0
  // 非发行刊号累计封顶 5
  const publishItems = practice.filter(s => s.item && MUST_CAP_PUBLISH.includes(String(s.item.level || '')) && s.score != null)
  const publishSum = dedupMaxSum(publishItems)
  const publishCapped = cap(publishSum, p.nonPeriodicalCap, p.decimalPlaces) ?? 0
  const otherPractice = practice.filter(s =>
    s.score != null &&
    s.dedupGroup !== 'practice.public' &&
    s.dedupGroup !== 'practice.social.activity' &&
    !MUST_CAP_PUBLISH.includes(String(s.item && s.item.level || '')))
  const otherSum = dedupMaxSum(otherPractice)
  const practiceTotal = roundTo(publicCapped + activityCapped + publishCapped + otherSum, p.decimalPlaces)

  return {
    basicBonus: roundTo(basicBonusTotal, p.decimalPlaces),
    basicBonusPreCap: roundTo(basicBonusPreCap, p.decimalPlaces),
    academic: academicCapped,
    practice: practiceTotal,
    basicItems: basic,
    academicItems: academic,
    practiceItems: practice,
    needsReviewCount: scored.filter(s => s.needsReview && s.range && s.range[0] != null && s.range[1] != null).length,
    publicCapApplied: publicSum > p.practiceCategoryCap,
    publishCapApplied: publishSum > p.nonPeriodicalCap
  }
}

const MUST_CAP_PUBLISH = ['校级', '院系级']

/** 处分中文 → 英文键。 */
const PENALTY_KEY = { 警告: 'warning', 严重警告: 'serious', 记过: 'demerit', 留校察看: 'probation' }

/** 去重取和：同 dedupKey 取最高一条计入（同一事迹/同一项目取最高、不累计）。 */
function dedupMaxSum(items) {
  const best = new Map()
  for (const s of items) {
    const k = s.dedupKey || `${s.dedupGroup}:${(s.item && s.item.id) || Math.random()}`
    if (!best.has(k) || (best.get(k).score || 0) < (s.score || 0)) best.set(k, s)
  }
  return [...best.values()].reduce((a, s) => a + (s.score || 0), 0)
}

/**
 * 综合得分计算入口。
 *
 * @param {{
 *   items?:DeclItem[],
 *   groupScore?:number|null,     // 班级评定小组打分（满分100，含五项明细）
 *   groupMax?:number|null,       // 基本素质·班级(专业)最高分（用于归一化）
 *   weightedAvg?:number|null,    // 本人学分加权平均成绩
 *   weightedAvgMax?:number|null, // 学业·班级(专业)最高加权平均成绩
 *   academicMaxScore?:number|null, // 学术科研最高分（用于归一化）
 *   practiceScore?:number|null,  // 实践能力班级打分（满分30）
 *   practiceMax?:number|null,    // 实践·班级(专业)最高分（用于归一化）
 *   params?:Partial<import('./rules').ZongceParams>,
 *   thesisRatio?:string
 * }} input
 */
export function computeZongce(input) {
  const params = { ...DEFAULT_PARAMS, ...(input.params || {}) }
  const cfg = { thesisRatio: input.thesisRatio || params.thesisRatio, decimalPlaces: params.decimalPlaces }
  const scored = scoreItems(input.items || [], cfg)
  const agg = aggregateItems(scored, params)

  const mnErr = validateMN({ m: params.m, n: params.n })

  // 基本素质得分 =（小组打分 + 附加(扣)分）÷ 班级最高分 × 100
  const groupScore = toScore(input.groupScore)
  const groupRaw = (groupScore ?? 0) + (agg.basicBonus ?? 0)
  const basic = normalizeAgainstMax({ value: groupRaw, scale: input.groupMax, decimalPlaces: params.decimalPlaces })

  // 学业学术得分 = 加权均分÷最高×100×85% + 学术科研÷学术科研最高×100×15%
  const weightedAvg = toScore(input.weightedAvg)
  const weightedAvgMax = toScore(input.weightedAvgMax)
  let academicPart1 = null
  if (weightedAvg != null && weightedAvgMax != null && weightedAvgMax > 0) {
    academicPart1 = roundTo((weightedAvg / weightedAvgMax) * 100 * 0.85, params.decimalPlaces)
  }
  const academicMaxScore = toScore(input.academicMaxScore)
  let academicPart2 = null
  if (agg.academic != null && academicMaxScore != null && academicMaxScore > 0) {
    academicPart2 = roundTo((agg.academic / academicMaxScore) * 100 * 0.15, params.decimalPlaces)
  }
  const academic = roundTo((academicPart1 ?? 0) + (academicPart2 ?? 0), params.decimalPlaces)

  // 实践能力得分 = 实践能力班级打分（满30）÷ 班级最高 × 100
  const practiceScore = toScore(input.practiceScore)
  const practice = normalizeAgainstMax({ value: practiceScore, scale: input.practiceMax, decimalPlaces: params.decimalPlaces })

  // 综合得分
  let total = null
  if (!mnErr.length) {
    total = roundTo(
      (basic.value != null ? basic.value : 0) * 0.20 +
      (academic ?? 0) * (params.m / 100) +
      (practice.value != null ? practice.value : 0) * (params.n / 100),
      params.decimalPlaces
    )
  }

  return {
    ok: mnErr.length === 0,
    mnConfigured: mnConfigured(params),
    mnErrors: mnErr,
    params,
    scored,
    aggregate: agg,
    basic,
    academic,
    academicPart1,
    academicPart2,
    practice,
    total,
    warnings: []
  }
}

/**
 * 生成附件 2 成绩单的整班/专业排名行（按综合得分）。
 * @param {Array<{name:string, total:number|null}>} rows
 * @param {string} tie
 */
export function rankByTotal(rows, tie = 'competition') {
  return assignRanks(rows.map(r => ({ name: r.name, value: r.total })), tie)
}
