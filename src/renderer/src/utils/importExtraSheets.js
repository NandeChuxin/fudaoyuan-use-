// @ts-check

/**
 * 2026-10-22：批量导入补齐的 14 类记录。
 *
 * 这里只声明「一张表长什么样」；解析、认人、去重、预演与撤销仍走 importRows /
 * ImportDialog 的同一套。每类的主键都写明，缺主键的行会被跳过并提示，不会硬塞。
 */

import { normalizeTask } from './normalize/task'
import { normalizeSchedule } from './normalize/schedule'
import { uid, today } from './dates'

const STUDENT_COLUMNS = [
  { key: 'studentNo', label: '学号', example: '2024001', aliases: ['学生学号', '学籍号', '编号'] },
  { key: 'studentName', label: '姓名', example: '张伟', required: true, aliases: ['学生姓名', '学生', '名字'] }
]

/** @param {any} value */
function text(value) {
  return String(value ?? '').trim()
}

/** @param {any} value */
function dateText(value) {
  const s = text(value).replace(/[./]/g, '-')
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : text(value)
}

/** @param {any} value */
function boolValue(value) {
  return /^(是|有|true|1|yes|y)$/i.test(text(value))
}

/** 通用行归一：只保留表里声明过的列；数字/日期/开关按类型处理。
 * @param {any} columns
 * @param {any} idPrefix
 */
function normalizeBy(columns, idPrefix) {
  return (/** @type {any} */ raw) => {
    /** @type {Record<string, any>} */
    const out = {}
    // 声明列白名单（用于区分「已知列」与「表里冒出但没预设的列」）。
    const known = new Set((columns || []).map((/** @type {any} */ c) => c.key))
    // 未预设列不进正式字段，而是收进 customFields（不静默丢列）：值保留、可审计、可随批次撤销。
    /** @type {Record<string, any>} */
    const customFields = {}
    for (const [k, v] of Object.entries(raw || {})) {
      if (known.has(k)) continue
      const s = String(v == null ? '' : v).trim()
      if (s === '') continue
      customFields[k] = s
    }
    for (const col of columns) {
      const v = raw ? raw[col.key] : undefined
      if (v === undefined) continue
      if (col.type === 'number') {
        const n = Number(text(v).replace(/,/g, ''))
        out[col.key] = text(v) === '' || !Number.isFinite(n) ? '' : n
      } else if (col.type === 'switch') {
        out[col.key] = boolValue(v)
      } else if (col.type === 'date') {
        out[col.key] = dateText(v)
      } else {
        out[col.key] = text(v)
      }
    }
    if (Object.keys(customFields).length) out.customFields = customFields
    if (!out.id) out.id = uid(idPrefix)
    if (!out.createdAt) out.createdAt = today()
    return out
  }
}

/** @param {any} columns */
function aliasesOf(columns) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const col of columns) {
    out[col.key] = [col.label, ...(col.aliases || [])].filter(Boolean)
  }
  return out
}

/** @param {any} defs */
function defineSheet({ collection, label, columns, key, keyAll = true, student = false, normalize = null, idPrefix }) {
  return {
    collection,
    label,
    fields: columns,
    aliases: aliasesOf(columns),
    student,
    key,
    keyAll,
    normalize: normalize || normalizeBy(columns, idPrefix),
    idPrefix,
    template: columns,
    templateSensitive: [],
    export: columns,
    exportSensitive: []
  }
}

const TASK_COLUMNS = [
  { key: 'title', label: '标题', example: '交学期总结', required: true },
  { key: 'dueDate', label: '截止日期', example: '2026-10-30', type: 'date' },
  { key: 'priority', label: '优先级（P0/P1/P2）', example: 'P1', aliases: ['优先级'] },
  { key: 'status', label: '状态（待办/进行中/已完成）', example: '待办', aliases: ['状态'] },
  { key: 'classScope', label: '适用范围', example: '计算机1班' },
  { key: 'source', label: '来源', example: '学工处' },
  { key: 'notes', label: '备注', example: '' }
]
const NODE_COLUMNS = [
  { key: 'title', label: '日程名称', example: '新生班会', required: true },
  { key: 'startDate', label: '开始日期', example: '2026-10-30', type: 'date' },
  { key: 'endDate', label: '结束日期', example: '2026-10-30', type: 'date' },
  { key: 'category', label: '分类', example: '学校活动' },
  { key: 'notes', label: '备注', example: '' }
]
const DORM_COLUMNS = [
  { key: 'building', label: '楼栋', example: '1号楼', required: true, aliases: ['宿舍楼', '宿舍楼号', '楼号', '楼', '栋', 'building'] },
  { key: 'room', label: '房间号', example: '302', required: true, aliases: ['宿舍号', '宿舍', '寝室', '寝室号', '房间', '房号', 'room'] },
  { key: 'capacity', label: '可住人数', example: '4', type: 'number', aliases: ['容量', '床位数', '床位'] },
  { key: 'members', label: '成员', example: '张伟、李娜', aliases: ['宿舍成员', '成员名单', '学生姓名', '姓名', '学生', '室友', 'members'] },
  { key: 'leader', label: '舍长', example: '张伟', aliases: ['宿舍长', '寝室长', 'leader'] },
  { key: 'date', label: '最近检查日期', example: '2026-10-20', type: 'date', aliases: ['检查日期', '查寝日期'] },
  { key: 'issues', label: '问题', example: '' },
  { key: 'status', label: '状态', example: '正常' }
]
const LEAVE_COLUMNS = [
  ...STUDENT_COLUMNS,
  { key: 'leaveDate', label: '离校日期', example: '2026-10-01', type: 'date', required: true },
  { key: 'returnDate', label: '返校日期', example: '2026-10-07', type: 'date' },
  { key: 'status', label: '状态', example: '已离校' },
  { key: 'destination', label: '去向', example: '石家庄' },
  { key: 'reason', label: '原因', example: '回家' },
  { key: 'parentKnown', label: '家长知情', example: '是', type: 'switch' }
]
const PCONTACT_COLUMNS = [
  ...STUDENT_COLUMNS,
  { key: 'date', label: '日期', example: '2026-10-20', type: 'date', required: true },
  { key: 'way', label: '方式', example: '电话' },
  { key: 'topic', label: '主题', example: '近期学习状态' },
  { key: 'content', label: '内容', example: '' },
  { key: 'feedback', label: '家长反馈', example: '' },
  { key: 'result', label: '结果', example: '已沟通' }
]
const MEETING_COLUMNS = [
  { key: 'title', label: '主题', example: '安全教育班会', required: true },
  { key: 'date', label: '日期', example: '2026-10-20', type: 'date', required: true },
  { key: 'type', label: '类型', example: '主题教育' },
  { key: 'class', label: '班级', example: '计算机1班' },
  { key: 'host', label: '主持人', example: '孔老师', aliases: ['主持'] },
  { key: 'content', label: '内容', example: '' },
  { key: 'attend', label: '出勤', example: '应到45人，实到43人', aliases: ['参会'] },
  { key: 'notes', label: '备注', example: '' }
]
const PARTY_COLUMNS = [
  ...STUDENT_COLUMNS,
  { key: 'date', label: '日期', example: '2026-10-20', type: 'date', required: true },
  { key: 'kind', label: '类别', example: '入党申请' },
  { key: 'stage', label: '发展阶段', example: '积极分子' },
  { key: 'note', label: '说明', example: '' },
  { key: 'notes', label: '备注', example: '' }
]
const ORG_COLUMNS = [
  ...STUDENT_COLUMNS,
  { key: 'startDate', label: '开始日期', example: '2026-09-01', type: 'date', required: true },
  { key: 'endDate', label: '结束日期', example: '2027-01-15', type: 'date' },
  { key: 'position', label: '职务', example: '班长' },
  { key: 'org', label: '组织', example: '计算机1班' },
  { key: 'notes', label: '备注', example: '' }
]
const FOCUS_COLUMNS = [
  ...STUDENT_COLUMNS,
  { key: 'date', label: '日期', example: '2026-10-20', type: 'date', required: true },
  { key: 'category', label: '类别', example: '学业' },
  { key: 'level', label: '等级', example: '二级' },
  { key: 'reason', label: '原因', example: '' },
  { key: 'measures', label: '措施', example: '' },
  { key: 'notes', label: '备注', example: '' }
]
const WARNHELP_COLUMNS = [
  ...STUDENT_COLUMNS,
  { key: 'date', label: '日期', example: '2026-10-20', type: 'date', required: true },
  { key: 'warnType', label: '预警类型', example: '学分不足' },
  { key: 'course', label: '课程', example: '高等数学' },
  { key: 'reason', label: '原因', example: '' },
  { key: 'measures', label: '帮扶措施', example: '' },
  { key: 'status', label: '状态', example: '跟进中' }
]
const SAFETY_COLUMNS = [
  ...STUDENT_COLUMNS,
  { key: 'date', label: '日期', example: '2026-10-20', type: 'date', required: true },
  { key: 'type', label: '事件类型', example: '晚归' },
  { key: 'title', label: '事件标题', example: '晚归未报备' },
  { key: 'level', label: '级别', example: '一般' },
  { key: 'description', label: '描述', example: '' },
  { key: 'handling', label: '处理情况', example: '' },
  { key: 'status', label: '状态', example: '已处理' }
]
const STAY_COLUMNS = [
  ...STUDENT_COLUMNS,
  { key: 'startDate', label: '开始日期', example: '2026-09-01', type: 'date', required: true },
  { key: 'endDate', label: '结束日期', example: '2027-01-15', type: 'date' },
  { key: 'address', label: '住宿地址', example: '' },
  { key: 'reason', label: '原因', example: '' },
  { key: 'emergencyContact', label: '紧急联系人', example: '' },
  { key: 'emergencyPhone', label: '联系电话', example: '' }
]
const GRADUATE_COLUMNS = [
  ...STUDENT_COLUMNS,
  { key: 'signDate', label: '签约日期', example: '2026-10-20', type: 'date', required: true },
  { key: 'company', label: '单位', example: '中国铁路' },
  { key: 'position', label: '岗位', example: '技术员' },
  { key: 'city', label: '城市', example: '石家庄' },
  { key: 'salary', label: '月薪', example: '8000', type: 'number' },
  { key: 'status', label: '状态', example: '已签约' },
  { key: 'notes', label: '备注', example: '' }
]
const ALUMNI_COLUMNS = [
  { key: 'name', label: '姓名', example: '张伟', required: true },
  { key: 'class', label: '毕业班级', example: '计算机1班' },
  { key: 'graduateBatch', label: '届别', example: '2026届' },
  { key: 'graduatedAt', label: '毕业时间', example: '2026-06-30', type: 'date' }
]

const TASK_PRIORITY = { 高: 'P0', 紧急: 'P0', 中: 'P1', 普通: 'P1', 低: 'P2' }
const TASK_STATUS = { 未开始: 'todo', 待办: 'todo', 进行中: 'doing', 已完成: 'done', 完成: 'done' }

export const EXTRA_SHEETS = {
  tasks: defineSheet({
    collection: 'tasks',
    label: '待办',
    columns: TASK_COLUMNS,
    key: ['title', 'dueDate'],
    keyAll: false,
    idPrefix: 'task',
    normalize: (/** @type {any} */ raw) => {
      const priority = (/** @type {Record<string, string>} */ (TASK_PRIORITY))[text(raw.priority)] || raw.priority
      const status = (/** @type {Record<string, string>} */ (TASK_STATUS))[text(raw.status)] || raw.status
      return normalizeTask({ ...raw, priority, status })
    }
  }),
  node: defineSheet({
    collection: 'node',
    label: '日程',
    columns: NODE_COLUMNS,
    key: ['title', 'startDate'],
    keyAll: true,
    idPrefix: 'node',
    normalize: (/** @type {any} */ raw) => {
      const out = /** @type {any} */ (normalizeSchedule(raw))
      if (!out.id) out.id = uid('node')
      return out
    }
  }),
  dorm: defineSheet({
    collection: 'dorm',
    label: '宿舍',
    columns: DORM_COLUMNS,
    key: ['building', 'room'],
    keyAll: true,
    idPrefix: 'dorm'
  }),
  leave: defineSheet({
    collection: 'leave',
    label: '请假 / 离校',
    columns: LEAVE_COLUMNS,
    key: ['studentName', 'leaveDate'],
    keyAll: true,
    student: true,
    idPrefix: 'leave'
  }),
  pcontact: defineSheet({
    collection: 'pcontact',
    label: '家长联系',
    columns: PCONTACT_COLUMNS,
    key: ['studentName', 'date', 'topic'],
    keyAll: false,
    student: true,
    idPrefix: 'pc'
  }),
  meeting: defineSheet({
    collection: 'meeting',
    label: '主题班会',
    columns: MEETING_COLUMNS,
    key: ['title', 'date'],
    keyAll: true,
    idPrefix: 'meet'
  }),
  party: defineSheet({
    collection: 'party',
    label: '党团发展',
    columns: PARTY_COLUMNS,
    key: ['studentName', 'date', 'kind'],
    keyAll: true,
    student: true,
    idPrefix: 'party'
  }),
  org: defineSheet({
    collection: 'org',
    label: '班团任职',
    columns: ORG_COLUMNS,
    key: ['studentName', 'position', 'startDate'],
    keyAll: true,
    student: true,
    idPrefix: 'org'
  }),
  focus: defineSheet({
    collection: 'focus',
    label: '重点学生',
    columns: FOCUS_COLUMNS,
    key: ['studentName', 'date', 'category'],
    keyAll: true,
    student: true,
    idPrefix: 'focus'
  }),
  warnhelp: defineSheet({
    collection: 'warnhelp',
    label: '学业预警',
    columns: WARNHELP_COLUMNS,
    key: ['studentName', 'date', 'warnType'],
    keyAll: false,
    student: true,
    idPrefix: 'wh'
  }),
  safety: defineSheet({
    collection: 'safety',
    label: '安全事件',
    columns: SAFETY_COLUMNS,
    key: ['studentName', 'date', 'title'],
    keyAll: true,
    student: true,
    idPrefix: 'safe'
  }),
  stay: defineSheet({
    collection: 'stay',
    label: '校外住宿',
    columns: STAY_COLUMNS,
    key: ['studentName', 'startDate'],
    keyAll: true,
    student: true,
    idPrefix: 'stay'
  }),
  graduate: defineSheet({
    collection: 'graduate',
    label: '就业去向',
    columns: GRADUATE_COLUMNS,
    key: ['studentName', 'company', 'signDate'],
    keyAll: true,
    student: true,
    idPrefix: 'grad'
  }),
  alumni: defineSheet({
    collection: 'alumni',
    label: '往届毕业生',
    columns: ALUMNI_COLUMNS,
    key: ['name', 'graduatedAt'],
    keyAll: false,
    idPrefix: 'alum'
  })
}
