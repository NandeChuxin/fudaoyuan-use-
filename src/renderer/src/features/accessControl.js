/* ==================================================
 * 访问控制 · 角色与模块矩阵
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 三档角色（2026-12-03 与辅导员确认的口径）：
 *   counselor 辅导员      —— 导员端本机，全部功能
 *   cadre    指定班干部   —— 授权包指定的人，按职务放行业务模块，可写本班数据
 *   student  普通学生     —— 学号进入、免密码，只读，且仅限公开档 + 本人综测材料
 *   anonymous 未登录      —— 班干部端尚未登录：路由只放行公开页（界面由门禁挡住），
 *                            侧边栏不渲染任何菜单
 *
 * 矩阵只登记**非辅导员**的可见规则；未登记的模块默认辅导员 + 班干部可见、
 * 普通学生不可见 —— 新增业务页宁可先收紧，确认后再放行。
 */

import { PRODUCT_CAPABILITIES } from './productContext'
import { cadreSession } from '../apps/cadre/cadreSession'

/** @type {Record<string, string[]>} 模块 id → 允许的角色（'cadre:职务' 表示按职务放行） */
export const ACCESS_MATRIX = Object.freeze({
  // ── 公开档：普通学生只读可见 ──────────────────────────────
  home: ['counselor', 'cadre', 'student'],
  meeting: ['counselor', 'cadre', 'student'],
  timetable: ['counselor', 'cadre', 'student'],
  honor: ['counselor', 'cadre', 'student'],
  org: ['counselor', 'cadre', 'student'],
  policy: ['counselor', 'cadre', 'student'],
  feeds: ['counselor', 'cadre', 'student'],
  help: ['counselor', 'cadre', 'student'],
  // 综测：所有人可传本人材料（见 canWriteRecords 的本人限定）
  'zongce-mine': ['counselor', 'cadre', 'student'],
  // 综测申报（三：学生自主申报）：学生可申报本人；班长/团支书初审；辅导员复核/公示/归档。
  'zongce-declare': ['counselor', 'cadre:班长', 'cadre:团支书', 'student'],
  // 班级公告（B2-1）：学生只读「已发布 + 全班公开」的条目
  announcements: ['counselor', 'cadre', 'student'],
  // 任务收集（B2-2）：学生只提交/撤回本人任务；创建与汇总限班干部/辅导员
  'task-collect': ['counselor', 'cadre', 'student'],
  // 申请审批（B2-3）：学生只能提交/撤回/查看本人申请；初审班干部、终审辅导员
  applications: ['counselor', 'cadre', 'student'],

  // ── 按职务放行 ────────────────────────────────────────────
  // 成绩（全班成绩）：班长 / 团支书（2026-12 AI 权限模型确认；成绩一般由班长或团支书导入，
  // 学习委员不再默认拥有成绩查看/导入能力）。
  scores: ['counselor', 'cadre:班长', 'cadre:团支书'],
  // 心理摸排：只给心理委员和辅导员（2026-12-17 B0-D1 确认，班长不再可见）
  psych: ['counselor', 'cadre:心理委员'],
  // 宿舍管理 / 查寝评比：生活委员
  dorm: ['counselor', 'cadre:生活委员'],
  // 考勤与离校、假期动向、校外住宿：班长
  attendance: ['counselor', 'cadre:班长'],
  leave: ['counselor', 'cadre:班长'],
  stay: ['counselor', 'cadre:班长'],

  // ── 班干部（任意职务）可见可写 ────────────────────────────
  tasks: ['counselor', 'cadre'],
  comp: ['counselor', 'cadre'],
  docs: ['counselor', 'cadre'],
  ai: ['counselor', 'cadre'],
  settings: ['counselor', 'cadre'],
  'cadre-collab': ['cadre'],
  'cadre-export': ['cadre'],

  // ── 仅辅导员 ──────────────────────────────────────────────
  students: ['counselor'],
  talks: ['counselor'],
  pcontact: ['counselor'],
  discipline: ['counselor'],
  finance: ['counselor'],
  warnhelp: ['counselor'],
  focus: ['counselor'],
  safety: ['counselor'],
  graduate: ['counselor'],
  alumni: ['counselor'],
  'class-profile': ['counselor'],
  reviews: ['counselor'],
  'import-center': ['counselor'],
  logs: ['counselor'],
  models: ['counselor'],
  health: ['counselor'],
  'cadre-appointments': ['counselor'],
  // 系统管理（B3-3）：试点期由辅导员本机兼任；admin 为后续多账号方案的预留角色，
  // 本计划不实现 admin 账号体系，仅在此预留矩阵位置。
  'system-admin': ['counselor', 'admin']
})

/** 路由守卫口径：没有 domainId 的杂项路由（重定向、404）按此放行。 */
export const PUBLIC_PATHS = ['/', '/home']

/**
 * 当前角色。导员端恒为 counselor；班干部端按会话判定。
 * @returns {'counselor'|'cadre'|'student'|'anonymous'}
 */
export function viewerRole() {
  if (!PRODUCT_CAPABILITIES.isCadre) return 'counselor'
  const session = cadreSession.value
  if (!session) return 'anonymous'
  return session.role === 'student' ? 'student' : 'cadre'
}

/** 当前班干部职务（普通学生 / 未登录为空串）。 */
export function viewerPosition() {
  const session = cadreSession.value
  return session && session.role !== 'student' ? String(session.position || '') : ''
}

/** 当前登录人的学号（普通浏览与班干部会话都有；未登录为空串）。 */
export function viewerStudentNo() {
  const session = cadreSession.value
  if (!session || session.role === 'anonymous') return ''
  return String(session.studentNo || '')
}

/**
 * 侧边栏 / 命令面板口径：未登录一律不渲染菜单。
 * @param {string} moduleId
 */
export function canAccessDomain(moduleId) {
  return canVisitDomain(moduleId, { requireSession: true })
}

/**
 * 路由守卫口径：未登录放行公开页（主内容区还有登录门禁兜底）。
 * @param {string} moduleId
 * @param {{requireSession?:boolean}} [options]
 */
export function canVisitDomain(moduleId, options = {}) {
  if (!PRODUCT_CAPABILITIES.isCadre) return true
  const role = viewerRole()
  if (role === 'counselor') return true
  if (role === 'anonymous' && options.requireSession) return false
  if (role === 'anonymous') return isPublicModule(moduleId)
  if (role === 'student') return isPublicModule(moduleId)

  // cadre：按矩阵 + 职务判定
  const allowed = ACCESS_MATRIX[String(moduleId || '')]
  if (!allowed) return true
  const position = viewerPosition()
  return allowed.some((entry) => entry === 'cadre' || entry === `cadre:${position}`)
}

/** @param {string} moduleId */
function isPublicModule(moduleId) {
  const allowed = ACCESS_MATRIX[String(moduleId || '')]
  return !!allowed && allowed.includes('student')
}

/**
 * 是否允许写业务数据。普通学生只读；例外是「本人的」数据：
 *   · 综测「本人材料」（collection=zongce）；
 *   · 任务收集提交（collection=taskSubmissions）；
 *   · 申请审批（collection=applications / applicationSteps，B2-3）。
 * 这几项由调用方（appStore 写闸门）结合登录学号与记录归属做二次校验后放行。
 * @param {{collection?:string}} [input]
 */
export function canWriteRecords(input = {}) {
  const role = viewerRole()
  if (role === 'counselor' || role === 'cadre') return true
  if (role === 'student') {
    return ['zongce', 'zongceDeclarations', 'zongce.declaration', 'taskSubmissions', 'applications', 'applicationSteps'].includes(String(input?.collection || ''))
  }
  return false
}

/**
 * 是否允许把页面上的脱敏内容点开看原文（B1-1 · 2026-12-17，用户确认口径）。
 *
 * 敏感信息原文**只有辅导员能看**：
 *   counselor 可点开查看并留痕；cadre / student / anonymous 一律不可查看（只显示打码）。
 *   班干部端能看到模块也只是脱敏后的展示，没有"查看原文"入口。
 * @param {string} _moduleId
 */
export function canRevealSensitive(_moduleId) {
  return viewerRole() === 'counselor'
}

/** 只读提示语（mutation 与页面共用一句，避免两套说法）。 */
export const READ_ONLY_MESSAGE = '当前为浏览模式（学号进入），只能查看公开信息，不能修改数据'

/** 浏览模式下写操作的统一结果，供页面在保存前自查。 */
export function readOnlyResult() {
  return { ok: false, reason: READ_ONLY_MESSAGE }
}

/**
 * 业务集合 → 访问矩阵模块 id（2026-12-03 P0）。
 *
 * 写权限不能只靠「集合是否可写」判定：AI 写工具、导入、班级包都会往集合里写，
 * 而处分/资助/家长联系这些集合按 2026-12-03 矩阵仅辅导员可用。写入方在执行前
 * 用这张表把集合换算成模块 id，再走 canAccessDomain + canWriteRecords 双查。
 *
 * 维护约定：writeTools 新增写工具时必须在这里登记；集合名与模块 id **不保证**
 * 恒等（courses 就归属成绩管理域），禁止用"同名假设"代替显式登记。
 *
 * @type {Readonly<Record<string, string>>}
 */
export const COLLECTION_TO_MODULE = Object.freeze({
  talks: 'talks',
  tasks: 'tasks',
  taskCollections: 'task-collect',
  taskSubmissions: 'task-collect',
  announcements: 'announcements',
  applications: 'applications',
  applicationSteps: 'applications',
  attendance: 'attendance',
  students: 'students',
  // 课程主数据的编辑入口在成绩管理页（components/scores/CourseView.vue）
  courses: 'scores',
  honor: 'honor',
  discipline: 'discipline',
  finance: 'finance',
  leave: 'leave',
  stay: 'stay',
  pcontact: 'pcontact',
  focus: 'focus',
  // 命令面板内容检索（S1-1）：读侧也要按「集合 → 模块」换算，同一张表复用，
  // 不让检索入口绕过访问矩阵。补齐检索涉及的剩余集合，避免 fallback 到
  // `|| sourceKey` 时因同名巧合误判放行。
  node: 'tasks',
  scores: 'scores',
  dorm: 'dorm',
  warnhelp: 'warnhelp',
  comp: 'comp',
  comp_awards: 'comp',
  comp_works: 'comp',
  party: 'party',
  org: 'org',
  psych: 'psych',
  meeting: 'meeting',
  safety: 'safety',
  timetable: 'timetable',
  graduate: 'graduate',
  alumni: 'alumni',
  policy: 'policy',
  feedItems: 'feeds',
  logs: 'logs',
  reviewRounds: 'reviews',
  workSummaries: 'docs',
  attachments: 'docs',
  majorScores: 'scores',
  majorZongce: 'scores',
  // 综测申报三张集合：写权限归属「综测申报」域；学生仅能写本人（canWrite 二次校验）
  zongcePeriods: 'zongce-declare',
  zongceConfigs: 'zongce-declare',
  zongceDeclarations: 'zongce-declare'
})
