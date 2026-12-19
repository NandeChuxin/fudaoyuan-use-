/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 综测学生申报的状态机（纯函数，与 utils/applications.js 同构）。
 *
 * 生命周期（按办法第十三条程序 + 任务要求的申报/初审/复核/公示/归档）：
 *   草稿 → 已提交 → 初审通过 → 已复核 → 已确认（公示中）→ 已归档
 *        ↘ 已退回（可补充后重新提交）
 *
 * 角色：
 *   student   本人材料：草稿/提交/撤回/退回后补充；只能看本人。
 *   cadre:班长 / cadre:团支书   初审本班（采纳/调整建议分/退回，调整必填理由）。
 *   counselor 复核、最终确认、批量调整（二次确认留痕）、公示、归档。
 *
 * 与导入路径的衔接：同一学生同一学期同时存在导入成绩（collection=zongce）
 * 与申报核定结果时，**不静默覆盖、不重复计分**，必须走「以导入为准/以申报为准/
 * 合并核定」的选择（留痕、可撤销）。
 */

/** 申报项整体状态 */
export const ZONGCE_DECLARATION_STATUS = Object.freeze({
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  CADRE_APPROVED: 'cadre_approved',
  REJECTED: 'rejected',
  REVIEWED: 'reviewed',
  CONFIRMED: 'confirmed',
  PUBLICIZED: 'publicized',
  ARCHIVED: 'archived'
})

export const ZONGCE_DECLARATION_STATUS_LABELS = Object.freeze({
  draft: '草稿',
  submitted: '待初审',
  cadre_approved: '待复核',
  rejected: '已退回',
  reviewed: '已复核',
  confirmed: '已确认',
  publicized: '已公示',
  archived: '已归档'
})

/** 状态机动作 */
export const ZONGCE_DECLARATION_ACTIONS = Object.freeze({
  SAVE_DRAFT: 'saveDraft',
  SUBMIT: 'submit',
  WITHDRAW: 'withdraw',
  RESUBMIT: 'resubmit',
  CADRE_APPROVE: 'cadreApprove',
  CADRE_REJECT: 'cadreReject',
  COUNSELOR_REVIEW: 'counselorReview',
  COUNSELOR_CONFIRM: 'counselorConfirm',
  COUNSELOR_PUBLICIZE: 'counselorPublicize',
  COUNSELOR_ARCHIVE: 'counselorArchive',
  COUNSELOR_REJECT: 'counselorReject'
})

export const ZONGCE_DECLARATION_ACTION_LABELS = Object.freeze({
  saveDraft: '保存草稿',
  submit: '提交',
  withdraw: '撤回',
  resubmit: '重新提交',
  cadreApprove: '初审通过',
  cadreReject: '初审退回',
  counselorReview: '复核通过',
  counselorConfirm: '确认',
  counselorPublicize: '发起公示',
  counselorArchive: '确认归档',
  counselorReject: '复核退回'
})

const TRANSITIONS = Object.freeze({
  saveDraft: { from: [ZONGCE_DECLARATION_STATUS.DRAFT, ZONGCE_DECLARATION_STATUS.REJECTED], to: ZONGCE_DECLARATION_STATUS.DRAFT, roles: ['student', 'cadre', 'counselor'] },
  submit: { from: [ZONGCE_DECLARATION_STATUS.DRAFT, ZONGCE_DECLARATION_STATUS.REJECTED], to: ZONGCE_DECLARATION_STATUS.SUBMITTED, roles: ['student', 'cadre', 'counselor'] },
  withdraw: { from: [ZONGCE_DECLARATION_STATUS.SUBMITTED, ZONGCE_DECLARATION_STATUS.CADRE_APPROVED], to: ZONGCE_DECLARATION_STATUS.DRAFT, roles: ['student', 'cadre', 'counselor'] },
  resubmit: { from: [ZONGCE_DECLARATION_STATUS.REJECTED], to: ZONGCE_DECLARATION_STATUS.SUBMITTED, roles: ['student', 'cadre', 'counselor'] },
  cadreApprove: { from: [ZONGCE_DECLARATION_STATUS.SUBMITTED], to: ZONGCE_DECLARATION_STATUS.CADRE_APPROVED, roles: ['cadre', 'counselor'] },
  cadreReject: { from: [ZONGCE_DECLARATION_STATUS.SUBMITTED], to: ZONGCE_DECLARATION_STATUS.REJECTED, roles: ['cadre', 'counselor'], reasonRequired: true },
  counselorReview: { from: [ZONGCE_DECLARATION_STATUS.CADRE_APPROVED], to: ZONGCE_DECLARATION_STATUS.REVIEWED, roles: ['counselor'] },
  counselorConfirm: { from: [ZONGCE_DECLARATION_STATUS.REVIEWED], to: ZONGCE_DECLARATION_STATUS.CONFIRMED, roles: ['counselor'] },
  counselorPublicize: { from: [ZONGCE_DECLARATION_STATUS.CONFIRMED], to: ZONGCE_DECLARATION_STATUS.PUBLICIZED, roles: ['counselor'] },
  counselorArchive: { from: [ZONGCE_DECLARATION_STATUS.PUBLICIZED], to: ZONGCE_DECLARATION_STATUS.ARCHIVED, roles: ['counselor'] },
  counselorReject: { from: [ZONGCE_DECLARATION_STATUS.CADRE_APPROVED, ZONGCE_DECLARATION_STATUS.REVIEWED], to: ZONGCE_DECLARATION_STATUS.REJECTED, roles: ['counselor'], reasonRequired: true }
})

/** @param {string} status @param {string} action @param {string} role */
export function canTransition(status, action, role) {
  const rule = TRANSITIONS[action]
  if (!rule) return false
  if (!rule.from.includes(String(status || ''))) return false
  return rule.roles.includes(String(role || ''))
}

/** @param {string} status */
export function declarationStatusLabel(status) {
  return ZONGCE_DECLARATION_STATUS_LABELS[status] || String(status || '')
}

/** @param {string} status */
export function declarationStatusVariant(status) {
  if (status === ZONGCE_DECLARATION_STATUS.ARCHIVED) return 'success'
  if (status === ZONGCE_DECLARATION_STATUS.REJECTED) return 'danger'
  if (status === ZONGCE_DECLARATION_STATUS.SUBMITTED) return 'warning'
  if (status === ZONGCE_DECLARATION_STATUS.CADRE_APPROVED) return 'info'
  if (status === ZONGCE_DECLARATION_STATUS.REVIEWED) return 'info'
  if (status === ZONGCE_DECLARATION_STATUS.PUBLICIZED) return 'success'
  if (status === ZONGCE_DECLARATION_STATUS.CONFIRMED) return 'success'
  return 'default'
}

/**
 * 执行一次状态转换，返回 patch 与 timeline 节点（不修改原记录）。
 * 驳回/退回必填原因；调整建议分必须填理由（由调用方逐项走 adjustItem）。
 * @param {any} record
 * @param {string} action
 * @param {{role?:string, actor?:string, reason?:string, at?:string}} [options]
 */
export function applyDeclarationTransition(record, action, options = {}) {
  const current = String(record?.status || ZONGCE_DECLARATION_STATUS.DRAFT)
  const role = String(options.role || '')
  const rule = TRANSITIONS[action]
  if (!rule) return { ok: false, reason: '未知操作' }
  if (!rule.from.includes(current)) {
    return { ok: false, reason: `「${declarationStatusLabel(current)}」不能${ZONGCE_DECLARATION_ACTION_LABELS[action] || action}` }
  }
  if (!rule.roles.includes(role)) {
    if (role === 'cadre' && (action === ZONGCE_DECLARATION_ACTIONS.COUNSELOR_REVIEW || action === ZONGCE_DECLARATION_ACTIONS.COUNSELOR_CONFIRM || action === ZONGCE_DECLARATION_ACTIONS.COUNSELOR_PUBLICIZE || action === ZONGCE_DECLARATION_ACTIONS.COUNSELOR_ARCHIVE)) {
      return { ok: false, reason: '复核、确认与公示需要辅导员处理（经交接批次上交后由辅导员完成）' }
    }
    return { ok: false, reason: '当前身份没有这个操作权限' }
  }
  const reason = String(options.reason || '').trim()
  if (rule.reasonRequired && !reason) return { ok: false, reason: '退回必须填写原因' }
  const at = String(options.at || new Date().toISOString())
  const actor = String(options.actor || '')
  const patch = { status: rule.to, updatedAt: at }

  if (action === ZONGCE_DECLARATION_ACTIONS.SUBMIT) { patch.submittedAt = at; patch.submittedBy = actor }
  if (action === ZONGCE_DECLARATION_ACTIONS.CADRE_APPROVE) { patch.cadreReviewedAt = at; patch.cadreReviewedBy = actor }
  if (action === ZONGCE_DECLARATION_ACTIONS.CADRE_REJECT) { patch.rejectedAt = at; patch.rejectedBy = actor; patch.rejectReason = reason; patch.rejectedStage = 'cadre' }
  if (action === ZONGCE_DECLARATION_ACTIONS.COUNSELOR_REVIEW) { patch.reviewedAt = at; patch.reviewedBy = actor }
  if (action === ZONGCE_DECLARATION_ACTIONS.COUNSELOR_CONFIRM) { patch.confirmedAt = at; patch.confirmedBy = actor }
  if (action === ZONGCE_DECLARATION_ACTIONS.COUNSELOR_PUBLICIZE) { patch.publicityStartedAt = at; patch.publicityEndsAt = publicityEnd(at) }
  if (action === ZONGCE_DECLARATION_ACTIONS.COUNSELOR_ARCHIVE) { patch.archivedAt = at; patch.archivedBy = actor }
  if (action === ZONGCE_DECLARATION_ACTIONS.COUNSELOR_REJECT) { patch.rejectedAt = at; patch.rejectedBy = actor; patch.rejectReason = reason; patch.rejectedStage = 'counselor' }
  if (action === ZONGCE_DECLARATION_ACTIONS.WITHDRAW || action === ZONGCE_DECLARATION_ACTIONS.RESUBMIT || action === ZONGCE_DECLARATION_ACTIONS.SUBMIT) {
    patch.studentNo = String(record?.studentNo || '')
  }

  const step = {
    id: '',
    declarationId: String(record?.id || ''),
    studentNo: String(record?.studentNo || ''),
    action: String(action || ''),
    from: current,
    to: String(rule.to),
    role,
    actor,
    reason: String(reason || ''),
    label: ZONGCE_DECLARATION_ACTION_LABELS[action] || action,
    at
  }
  return { ok: true, patch, step, message: `已${ZONGCE_DECLARATION_ACTION_LABELS[action] || action}：${declarationStatusLabel(current)} → ${declarationStatusLabel(rule.to)}` }
}

/** 公示 3 个工作日的结束时间（简化：按日历加 3 天；工作日口径可在界面说明）。 */
function publicityEnd(at) {
  const d = new Date(at)
  d.setDate(d.getDate() + 3)
  return d.toISOString()
}

/**
 * 审批权限。
 * @param {string} role
 * @param {string} position
 */
export function declarationPermissions(role, position = '') {
  const r = String(role || '')
  const canReviewCadre = (r === 'cadre' && (position === '班长' || position === '团支书')) || r === 'counselor'
  return {
    canCreate: ['counselor', 'cadre', 'student'].includes(r),
    canReviewCadre,
    canReviewFinal: r === 'counselor',
    canPublicize: r === 'counselor',
    canArchive: r === 'counselor'
  }
}

/**
 * 可见性：学生只见本人；班长/团支书/辅导员见本班。
 * @param {any} record
 * @param {string} role
 * @param {string} studentNo
 */
export function isDeclarationVisibleTo(record, role, studentNo) {
  if (!record) return false
  if (role === 'student' || role === 'anonymous') {
    return !!studentNo && String(record.studentNo || '') === String(studentNo)
  }
  return true
}

/**
 * 逐项调整：采纳 / 调整建议分（必填理由）/ 退回。
 * 返回 patch 应用到对应申报项（记录内部 items[i]）。
 * @param {{ok:boolean, reason?:string, manualScore?:number|null, note?:string}} input
 */
export function buildAdjustPatch({ ok, reason = '', manualScore = null, note = '' }) {
  if (!ok) return { ok: false, reason: reason || '调整失败' }
  return { ok: true, patch: { manualScore, reviewNote: String(note || '').trim() } }
}

/**
 * 申报项「需人工核定」判定（非学生自填，规则引擎给 needsReview）。
 * 自动化建议分只能作参考，AI 不得代学生确认、不得生成正式分数。
 */

/**
 * 构建一条申报项的字段形状。
 * @param {{id:string, form:any, student:any, actor?:string, now?:any}} input
 */
export function buildDeclarationRecord({ id, form, student, actor = '', now = new Date() }) {
  const at = new Date(now).toISOString()
  return {
    id: String(id || ''),
    term: String(form?.term || ''),
    studentNo: String(student?.studentNo || ''),
    studentName: String(student?.name || ''),
    className: String(student?.class || ''),
    category: String(form?.category || ''),
    subType: String(form?.subType || ''),
    title: String(form?.title || '').trim(),
    level: String(form?.level || ''),
    grade: String(form?.grade || ''),
    awardClass: String(form?.awardClass || ''),
    rank: Number(form?.rank) || 0,
    teamSize: Number(form?.teamSize) || 1,
    count: Number(form?.count) || 1,
    time: String(form?.time || ''),
    description: String(form?.description || '').trim(),
    manualScore: form?.manualScore != null ? Number(form.manualScore) : null,
    needsReview: !!form?.needsReview,
    catalogClass: String(form?.catalogClass || ''),
    status: ZONGCE_DECLARATION_STATUS.DRAFT,
    submittedAt: '',
    submittedBy: '',
    createdAt: at,
    updatedAt: at
  }
}
