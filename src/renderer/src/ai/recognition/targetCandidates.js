/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 目标模块候选（基于本地模型文件识别 · 阶段 3）。
 *
 * 复用 dataSheets 的声明与 importAliases 的表头匹配，不另写第二套字段字典；
 * 在 detectImportTarget 的打分思路上，补出结构化的 confidence / reasons，
 * 并先按当前角色/职务的 aiAccess 过滤可操作候选。
 */

import { DATA_SHEETS } from '../../utils/dataSheets'
import { matchImportHeaderDetailed } from '../../utils/importAliases'
import { checkAiAccessForCollection } from '../../features/aiAccess'

/** 与 plan.js 的 isListSheet 同口径：网格/回收名单/课表不是「一行一条记录」的列表。
 * @param {any} sheet
 */
function isListSheet(sheet) {
  if (!sheet || !sheet.collection) return false
  if (typeof sheet.gridTemplate === 'function') return false
  if (sheet.roster || typeof sheet.isBlank === 'function') return false
  if (sheet.collection === 'timetable') return false
  return true
}

/** 文件名/说明里的目标关键词（沿用 plan.js 的 TARGET_KEYWORDS 语义，此处只读复用）。 */
const KEYWORDS = {
  dorm: ['宿舍', '寝室', '查寝', '楼栋', '床位', '舍长', '住宿'],
  students: ['学生名单', '花名册', '学籍名单', '新生名单', '学生信息', '学生表'],
  scores: ['成绩单', '成绩'],
  attendance: ['考勤', '签到'],
  leave: ['离校', '请假', '返校'],
  tasks: ['待办', '任务'],
  honor: ['获奖', '荣誉'],
  finance: ['资助', '家庭经济'],
  discipline: ['处分'],
  talks: ['谈话'],
  party: ['入党', '团员', '党团'],
  safety: ['安全检查'],
  zongce: ['综测', '综合测评', '素质测评', '综合素质', '测评', '德育', '智育'],
  majorZongce: ['专业综测', '专业综合测评', '全专业综测'],
  graduate: ['毕业生'],
  alumni: ['校友', '往届']
}

/**
 * 生成目标模块候选（按置信度降序，已过滤权限不可操作者）。
 * @param {{ headers?: string[], fileName?: string, userText?: string, contentText?: string, settings?: Record<string, any> }} input
 * @returns {{ candidates: Array<{collection:string,label:string,score:number,confidence:number,reasons:string[],operable:boolean}>, recommended?: string, needsChoice: boolean }}
 */
export function targetCandidates({ headers = [], fileName = '', userText = '', contentText = '', settings = {} } = {}) {
  const text = fileName + ' ' + userText + ' ' + contentText
  const headersNorm = headers.map((/** @type {any} */ h) => String(h ?? '').trim())
  const rows = []
  for (const sheet of Object.values(DATA_SHEETS)) {
    if (!isListSheet(sheet)) continue
    const matched = new Set()
    for (const h of headersNorm) {
      const hit = matchImportHeaderDetailed(sheet, settings || {}, h)
      if (hit && hit.field) matched.add(hit.field)
    }
    const matchedCount = matched.size
    const keyMatched = (sheet.key || []).filter((/** @type {any} */ k) => matched.has(k)).length
    const keywordHit = (/** @type {any} */ (KEYWORDS)[/** @type {any} */ (sheet.collection)] || []).some((/** @type {any} */ k) => text.includes(k))
    if (!matchedCount && !keywordHit) continue
    const score = matchedCount * 2 + keyMatched * 3 + (keywordHit ? 4 : 0)
    const reasons = []
    if (keywordHit) reasons.push('文件名/说明/文档内容命中关键词')
    if (keyMatched) reasons.push('命中 ' + keyMatched + ' 个主键字段')
    if (matchedCount) reasons.push('命中 ' + matchedCount + ' 个字段别名')
    const oper = checkAiAccessForCollection(sheet.collection, 'import')
    const operable = !!oper.ok
    if (!operable) reasons.push('当前身份无该模块导入权限')
    rows.push({
      collection: sheet.collection,
      label: sheet.label,
      score,
      confidence: confidenceOf(score, matchedCount, keyMatched, keywordHit, operable),
      reasons,
      operable
    })
  }
  rows.sort((/** @type {any} */ a, /** @type {any} */ b) => b.confidence - a.confidence || b.score - a.score || String(a.collection).localeCompare(String(b.collection)))
  const operable = rows.filter((/** @type {any} */ r) => r.operable)
  let recommended
  let needsChoice = true
  if (rows.length === 1 && rows[0].operable && rows[0].confidence >= 0.6) {
    recommended = rows[0].collection
    needsChoice = false
  } else if (operable.length) {
    const top = operable[0]
    const second = operable[1]
    if (top && top.confidence >= 0.7 && (!second || top.confidence - second.confidence >= 0.25)) {
      recommended = top.collection
      needsChoice = false
    }
  }
  return { candidates: rows, recommended, needsChoice }
}

/** 打分 → 置信度（单调映射，集中常量可调）。
 * @param {number} score
 * @param {number} matchedCount
 * @param {number} keyMatched
 * @param {boolean} keywordHit
 * @param {boolean} operable
 */
function confidenceOf(score, matchedCount, keyMatched, keywordHit, operable) {
  if (!operable) return 0
  let c = 0.2
  if (keywordHit) c += 0.2
  if (matchedCount >= 3) c += 0.25
  else if (matchedCount >= 1) c += 0.15
  if (keyMatched >= 1) c += 0.25
  return Math.max(0, Math.min(1, c))
}
