/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 记录材料策略：模块只提供“有哪些分类、哪些必填、默认是否隐私”，
 * 组件和 IPC 不认识业务字段。新增模块只加一项，不复制上传逻辑。
 */

/** @typedef {{ value:string, label:string }} AttachmentCategory */
/** @typedef {{ label:string, categories:AttachmentCategory[], required:string[], sensitive:boolean }} AttachmentPolicy */

/** @type {Record<string, AttachmentPolicy>} */
export const ATTACHMENT_POLICIES = {
  'comp.award': {
    label: '竞赛获奖材料',
    categories: [
      { value: 'application', label: '报名表' },
      { value: 'work', label: '作品/项目' },
      { value: 'certificate', label: '获奖证书' },
      { value: 'notice', label: '通知文件' },
      { value: 'photo', label: '现场照片' },
      { value: 'other', label: '其他' }
    ],
    required: ['certificate'],
    sensitive: false
  },
  'comp.work': {
    label: '科创成果材料',
    categories: [
      { value: 'work', label: '成果/作品' },
      { value: 'certificate', label: '成果证明' },
      { value: 'application', label: '申报材料' },
      { value: 'photo', label: '现场照片' },
      { value: 'other', label: '其他' }
    ],
    required: ['work'],
    sensitive: false
  },
  honor: {
    label: '评优材料',
    categories: [
      { value: 'application', label: '申请表' },
      { value: 'certificate', label: '荣誉证书' },
      { value: 'approval', label: '审批/公示' },
      { value: 'photo', label: '活动照片' },
      { value: 'other', label: '其他' }
    ],
    required: ['certificate'],
    sensitive: false
  },
  finance: {
    label: '资助材料',
    categories: [
      { value: 'application', label: '个人申请表' },
      { value: 'proof', label: '家庭情况证明' },
      { value: 'approval', label: '审批材料' },
      { value: 'publicity', label: '公示材料' },
      { value: 'other', label: '其他' }
    ],
    required: ['application'],
    sensitive: true
  },
  party: {
    label: '党团材料',
    categories: [
      { value: 'applicationLetter', label: '入团/入党申请书' },
      { value: 'thoughtReport', label: '思想汇报' },
      { value: 'recommendation', label: '推荐表' },
      { value: 'stageForm', label: '阶段材料' },
      { value: 'other', label: '其他' }
    ],
    required: ['applicationLetter'],
    sensitive: true
  },
  meeting: {
    label: '班会材料',
    categories: [
      { value: 'meetingPhoto', label: '会议照片' },
      { value: 'meetingRecord', label: '会议记录' },
      { value: 'signIn', label: '签到表' },
      { value: 'other', label: '其他' }
    ],
    required: ['meetingPhoto', 'meetingRecord'],
    sensitive: false
  },
  reviewRound: {
    label: '班级评议材料',
    categories: [
      { value: 'reviewPhoto', label: '评议照片' },
      { value: 'committeeSheet', label: '小组签到/签名' },
      { value: 'reviewRecord', label: '评议记录' },
      { value: 'publicity', label: '公示材料' },
      { value: 'other', label: '其他' }
    ],
    required: ['reviewPhoto', 'committeeSheet', 'reviewRecord'],
    sensitive: true
  },
  partyMeeting: {
    label: '党团会议材料',
    categories: [
      { value: 'meetingPhoto', label: '会议照片' },
      { value: 'signIn', label: '签到表' },
      { value: 'meetingRecord', label: '会议记录' },
      { value: 'resolution', label: '决议/纪要' },
      { value: 'other', label: '其他' }
    ],
    required: ['meetingPhoto', 'meetingRecord'],
    sensitive: true
  },
  'zongce.declaration': {
    label: '综测申报证明材料',
    categories: [
      { value: 'certificate', label: '获奖证书' },
      { value: 'proof', label: '证明材料' },
      { value: 'publication', label: '刊物/录用/检索页' },
      { value: 'photo', label: '现场照片' },
      { value: 'other', label: '其他' }
    ],
    required: [],
    sensitive: false
  }
}

/** @param {string} ownerType @returns {AttachmentPolicy} */
export function policyFor(ownerType) {
  return ATTACHMENT_POLICIES[ownerType] || {
    label: '记录材料',
    categories: [{ value: 'other', label: '其他' }],
    required: [],
    sensitive: false
  }
}

/** @param {string} ownerType @param {string} value */
export function categoryLabel(ownerType, value) {
  const hit = policyFor(ownerType).categories.find(c => c.value === value)
  return hit ? hit.label : '其他'
}

/** @param {string} ext */
export function isImageExt(ext) {
  return ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'tif', 'tiff'].includes(String(ext || '').toLowerCase())
}

/** @param {string} ext */
export function extLabel(ext) {
  const e = String(ext || '').toUpperCase()
  if (!e) return '文件'
  return e === 'JPEG' ? 'JPG' : e
}

/** 缺失的必填分类（去重后返回分类定义） */
/** @param {string} ownerType @param {Array<any>} items */
export function missingCategories(ownerType, items) {
  const policy = policyFor(ownerType)
  const present = new Set((Array.isArray(items) ? items : []).map(i => i && i.category))
  return policy.required
    .filter(v => !present.has(v))
    .map(v => policy.categories.find(c => c.value === v) || { value: v, label: v })
}
