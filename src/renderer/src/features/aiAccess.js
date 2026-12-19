/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * AI 助手的能力权限表（2026-12 内置智能体权限模型）。
 *
 * 这是「AI 能查什么 / 能导什么 / 能写什么」的**唯一**判定入口，供
 * ai-core/writeOps.js（写）、ai/import/service.js（导入）在**工具执行层**
 * 强制校验；前端按钮也可以读它做显示/禁用，但真正的拦截在这里。
 *
 * ── 与 accessControl.js 的关系（同源，不是第二套）────────────────
 * 身份与模块可见性仍以 accessControl 为准：
 *   · viewerRole() / viewerPosition() —— 当前是谁、什么职务；
 *   · ACCESS_MATRIX —— 模块对「角色/职务」的可见性（cadre:职务 口径）；
 *   · COLLECTION_TO_MODULE —— 集合 → 模块 id。
 * 这里只补充 accessControl 里没有的「**AI 能否导入/写入**」这一维度：
 * 普通学生一律只读；班干部按职务放行对应模块；辅导员全开。
 *
 * ── 先收紧再放行 ────────────────────────────────────────────────
 * 矩阵未登记的模块一律**拒绝写入/导入**（查询仍按 ACCESS_MATRIX 判定）。
 * 同一人兼任多个职务时按「职务并集」判定（任一职务命中即放行）。
 */

import { COLLECTION_TO_MODULE, viewerRole, viewerPosition, canAccessDomain } from './accessControl'

/**
 * 班干部职务 → 允许通过 AI 导入文件的**模块 id 列表**（并集判定，兼任多职务取并集）。
 *
 * 口径（2026-12，与辅导员逐职务确认）：
 *   · 成绩表由**班长或团支书**导入 → scores 归班长、团支书，学习委员不拥有；
 *   · 学习委员负责学风条线（作业收发/学业互助/答疑分享/课堂出勤），这些没有独立
 *     业务集合，其文件以「上传材料（materials）」承载，**不**授予成绩/综测；
 *   · 宣传/体育/组织委员的条线文件（宣传素材/班费收集明细、体测名单/赛事报名/早操、
 *     活动策划/签到/班费记账）同样以 materials 承载；班费正式入账与财务变更仍由
 *     辅导员确认，不走 AI 写入正式财务数据（finance 仅导员，见 ACCESS_MATRIX）；
 *   · 生活委员除 dorm 外，早晨内务/晚间人员核对等非标准表格也落 materials；
 *   · 心理委员仅 psych，且敏感原文仍按 canRevealSensitive 打码（仅辅导员可见原文）。
 *   未登记职务一律拒绝导入（先收紧再放行）。
 */
const CADRE_IMPORT_BY_POSITION = {
  '班长': ['attendance', 'leave', 'stay', 'scores', 'meeting', 'announcements', 'task-collect'],
  '团支书': ['org', 'party', 'meeting', 'scores'],
  '组织委员': ['meeting', 'materials'],
  '宣传委员': ['materials'],
  '体育委员': ['materials'],
  '生活委员': ['dorm', 'materials'],
  '心理委员': ['psych'],
  '学习委员': ['materials']
}

/** 模块中文名（拒绝提示与日志用），没有登记的回退到模块 id 本身。 */
const MODULE_LABELS = {
  attendance: '考勤', leave: '请假/离校', stay: '校外住宿', scores: '成绩',
  meeting: '班会', announcements: '班级公告', 'task-collect': '任务收集',
  org: '班团组织', party: '党团发展', materials: '上传材料', dorm: '宿舍/查寝',
  psych: '心理摸排', talks: '谈心谈话', tasks: '待办', students: '学生档案',
  courses: '课程', honor: '荣誉', discipline: '处分', finance: '资助',
  pcontact: '家长联系', focus: '重点关注', zongce: '综测', 'zongce-mine': '本人综测'
}

/** @param {string} id */
function moduleLabel(id) {
  return MODULE_LABELS[id] || String(id || '')
}

/**
 * 当前登录身份。辅导员端恒为 counselor；班委端按会话判定。
 * 兼容无会话时的 anonymous。
 * @returns {'counselor'|'cadre'|'student'|'anonymous'}
 */
function role() {
  return viewerRole()
}

/**
 * 当前班干部职务（可能同时兼任多个时，这里仍按单值 position 判断；
 * 若会话提供 positions 数组则取并集）。普通学生 / 辅导员返回空数组。
 * @returns {string[]}
 */
function positions() {
  if (role() !== 'cadre') return []
  const p = viewerPosition()
  return p ? [String(p)] : []
}

/**
 * 集合名 → 模块 id（复用 accessControl 的同源映射，缺省回退集合名）。
 * @param {string} collection
 */
function moduleOf(collection) {
  return COLLECTION_TO_MODULE[String(collection)] || String(collection)
}

/**
 * 模块 id 对当前身份是否「可见」。
 * 直接复用 accessControl.canAccessDomain —— 与菜单/路由守卫/命令面板同一口径，
 * 不在这里重写矩阵判定（重写会导致「未登记模块默认 cadres 可见」这条口径分叉）。
 * @param {string} moduleId
 */
function canSeeModule(moduleId) {
  return canAccessDomain(String(moduleId))
}

/**
 * 班干部按职务能否对这个模块做 AI 导入/写入（并集）。
 * 非班干部由上层各自判定。
 * @param {string} moduleId
 */
function cadreCanOperate(moduleId) {
  const list = positions().flatMap((pos) => CADRE_IMPORT_BY_POSITION[String(pos)] || [])
  return list.includes(moduleId)
}

/**
 * 统一判定：当前身份能否对某个**模块 id** 做某种 AI 操作。
 * @param {string} moduleId
 * @param {'query'|'import'|'write'} action
 * @returns {{ok:boolean, reason?:string, role:string, module:string}}
 */
export function checkAiAccess(moduleId, action) {
  const r = role()
  const mod = String(moduleId || '')

  if (action === 'query') {
    if (r === 'counselor') return { ok: true, role: r, module: mod }
    if (r === 'student' || r === 'cadre') {
      if (canSeeModule(mod)) return { ok: true, role: r, module: mod }
      return { ok: false, role: r, module: mod, reason: `当前身份无权查看「${moduleLabel(mod)}」` }
    }
    return { ok: false, role: r, module: mod, reason: '未登录，无法查询班级数据' }
  }

  // import / write：普通学生一律拒绝
  if (r === 'student') {
    return {
      ok: false,
      role: r,
      module: mod,
      reason: `当前身份为浏览模式（学生），只能查看公开信息，不能通过 AI ${action === 'import' ? '导入文件' : '写入数据'}。如有需要请联系辅导员或对应班委。`
    }
  }
  if (r === 'anonymous') {
    return { ok: false, role: r, module: mod, reason: '未登录，不能导入或写入' }
  }
  if (r === 'counselor') return { ok: true, role: r, module: mod }

  // cadre：先查模块可见性（ACCESS_MATRIX 口径，含「任意班干部可用」的 tasks 等）。
  if (!canSeeModule(mod)) {
    return { ok: false, role: r, module: mod, reason: `当前身份无权${action === 'import' ? '导入' : '写入'}「${moduleLabel(mod)}」相关数据` }
  }
  // 仅「文件导入」再叠加职务限定：待办生成等自然语言写入不叠这层——
  // tasks 属任意班干部通用能力，attendance 属班长，ACCESS_MATRIX 已精确表达；
  // 而文件导入要额外收紧到「本人职务对应模块」，见 CADRE_IMPORT_BY_POSITION。
  if (action === 'import' && !cadreCanOperate(mod)) {
    return {
      ok: false,
      role: r,
      module: mod,
      reason: `你的职务不负责「${moduleLabel(mod)}」，不能通过 AI 导入该模块的文件。如有需要请联系辅导员或对应班委。`
    }
  }
  return { ok: true, role: r, module: mod }
}

/**
 * 按**集合名**判定（导入/写入入口的常用形状）。
 * @param {string} collection
 * @param {'query'|'import'|'write'} action
 */
export function checkAiAccessForCollection(collection, action) {
  return checkAiAccess(moduleOf(collection), action)
}

/**
 * 前端显示/禁用用的布尔门（不替代工具层校验）。
 * @param {string} moduleIdOrCollection
 * @param {'query'|'import'|'write'} action
 */
export function canAi(moduleIdOrCollection, action) {
  // 集合也可能是模块 id（导入走 collection，写走 collection；组件可能直接传模块）
  const viaModule = checkAiAccess(String(moduleIdOrCollection), action)
  if (viaModule.ok) return true
  // 若按集合名换算后不同，再试一次
  const mod = moduleOf(String(moduleIdOrCollection))
  if (mod !== String(moduleIdOrCollection)) return checkAiAccess(mod, action).ok
  return false
}

/** 当前身份的说明（供欢迎语/引导文案）。 */
export function aiAccessProfile() {
  const r = role()
  if (r === 'counselor') return { role: r, label: '辅导员', canImport: true, positions: [] }
  if (r === 'student') return { role: r, label: '普通学生', canImport: false, positions: [] }
  if (r === 'cadre') {
    const pos = positions()
    return { role: r, label: pos.join('、') || '班干部', canImport: pos.length > 0, positions: pos }
  }
  return { role: r, label: '未登录', canImport: false, positions: [] }
}

export { CADRE_IMPORT_BY_POSITION, MODULE_LABELS }
