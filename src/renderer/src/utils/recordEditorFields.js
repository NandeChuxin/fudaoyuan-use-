/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


/**
 * 档案内编辑的字段配置。
 *
 * 学生全息档案抽屉里，每个记录域都允许直接「新增 / 编辑 / 删除」—— 这就是
 * "学生档案是唯一事实源" 的体现：不用切回各栏目页，翻开档案就能维护。
 *
 * 每个字段必须带 `key`（写入记录对象的存储键），与 `utils/studentProfile.js`
 * 里 RECORD_SECTIONS 的展示字段、以及各栏目 View 里 EditorModal 的 formFields
 * 保持同一套命名。**历史教训：字段缺 key 时，EditorModal 会把值绑到
 * `formData['undefined']`，表现为"谈话内容保存了却记不上"** —— key 是硬要求。
 *
 * 字段类型映射到 EditorModal 支持的类型：input / textarea / select / date /
 * number / switch。
 */

// 枚举值域一律从 constants/ 取，**不在这里另抄一份** —— 这曾经是本文件最大的
// 一类缺陷：抽屉里存进去的值，栏目页的选择框里根本没有，于是"打开一条记录、
// 什么都不改、点保存"就把值静默改掉了；反过来，演示数据里的值抽屉里也选不出来。
// 底下这十几份列表原先全是本文件私有，现在一律 import。
import {
  TALK_WAYS, PCONTACT_WAYS, PCONTACT_RESULTS, WARNHELP_STATUS, WARNHELP_TYPES,
  ATTENDANCE_TYPES, PSYCH_RISK_LEVELS, DISCIPLINE_TYPES, DISCIPLINE_REFLECTION,
  DISCIPLINE_STATUS, SAFETY_TYPES, SAFETY_LEVELS, SAFETY_STATUS, GRADUATE_STATUS,
  LEAVE_STATUS, ZONGCE_GRADES, ZONGCE_DIMENSIONS, ZONGCE_TOTAL_MAX, ZONGCE_CATEGORY_FIELDS,
  COMP_LEVELS, COMP_GRADES,
  COMP_WORK_TYPES, AUTHOR_ORDERS, PARTY_KINDS, PARTY_STAGES, LEAGUE_STAGES
} from './constants/status'
// 关注类别是通用字典（学生标签也用），政治面貌同理。
import { FOCUS_CATEGORIES } from './constants/dict'
// 学校荣誉 / 班干部 / 贫困帮扶 枚举：统一来自 constants/school.js
import {
  HONOR_TYPES, SINGLE_SCHOLARSHIP_TYPES, honorLevelOptions, ORG_POSITIONS, FINANCE_TYPES, POVERTY_BASIS, financeLevelOptions, financeStatusOptions
} from './constants/school'
import { honorTypeOptions } from './honorTypes'
import { FOCUS_LEVEL_OPTIONS } from './focusLevel'
import { TERM_OPTIONS } from './dates'
// 学期选项按「今年」现算，不读上面那张会过期的表（见 utils/term.js 顶部）
import { termOptions } from './term'

/** @param {any} key @param {any} label @param {any} options */
function sel(key, label, options, extra = {}) {
  return { key, label, type: 'select', options, ...extra }
}
/** @param {any} key @param {any} label */
function input(key, label, extra = {}) {
  return { key, label, type: 'input', ...extra }
}
/** @param {any} key @param {any} label */
function area(key, label, extra = {}) {
  return { key, label, type: 'textarea', rows: 2, ...extra }
}
/** @param {any} key @param {any} label */
function num(key, label, extra = {}) {
  return { key, label, type: 'number', ...extra }
}

/**
 * 每个域的编辑字段。key 即记录集合在 store 上的名字（与 RECORD_SECTIONS.key
 * 一致，成绩用独立键 'scores'，综测用 'zongce'）。`title` 是"新增一条"按钮的文案。
 */
export const RECORD_EDITOR_FIELDS = {
  talks: {
    title: '谈话记录',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      sel('way', '方式', TALK_WAYS),
      input('topic', '主题'),
      area('content', '内容'),
      area('assessment', '研判'),
      area('measures', '措施'),
      { key: 'followUp', label: '需回访', type: 'switch' },
      { key: 'followUpDate', label: '回访日期', type: 'date' }
    ]
  },
  attendance: {
    title: '考勤记录',
    fields: [
      sel('type', '类型', ATTENDANCE_TYPES),
      { key: 'startDate', label: '开始日期', type: 'date' },
      { key: 'endDate', label: '结束日期', type: 'date' },
      sel('startPeriod', '开始节次', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
      sel('endPeriod', '结束节次', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
      input('course', '课程', { placeholder: '按课请假时自动填入' }),
      area('reason', '请假理由 / 说明')
    ]
  },
  focus: {
    title: '重点关注',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      sel('category', '类别', FOCUS_CATEGORIES),
      sel('level', '等级', FOCUS_LEVEL_OPTIONS),
      area('reason', '原因'),
      area('measures', '措施'),
      // 这里原先有一个「标签」文本框（placeholder 写着"逗号分隔"）。删掉是刻意的：
      // `tags` 在整个项目里被当成**数组**用（档案页 Array.isArray(r.tags) 才显示、
      // 预警规则取 tags[0] 作为类别的兜底、演示数据写的是 [category]），
      // 而这个文本框存进去的是字符串 —— 在档案里填一次标签，档案上的"标签"一行
      // 反而是空白（不是数组），预警规则拿到的则是那个字符串的第一个字。
      // 类别字段已经表达了同一件事，不再留一个写坏数据类型的入口。
      area('notes', '备注')
    ]
  },
  psych: {
    title: '心理关注',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      input('scale', '量表'),
      num('score', '得分'),
      sel('riskLevel', '风险等级', PSYCH_RISK_LEVELS),
      area('assessment', '评估'),
      area('intervention', '干预措施'),
      { key: 'relieved', label: '已缓解', type: 'switch' }
    ]
  },
  warnhelp: {
    title: '学业预警',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      sel('warnType', '预警类型', WARNHELP_TYPES),
      input('course', '课程'),
      // 这里原先还有一个「等级（红/橙/黄）」下拉。等级是按不及格学分推导出来的
      // （见 constants/status.js 里 WARNHELP_LEVELS 的注释），不是人填的字段 ——
      // 存进去的值没有任何地方读，页面自己算出的是「红色预警/黄色预警」。
      area('reason', '原因'),
      area('measures', '帮扶措施'),
      sel('status', '状态', WARNHELP_STATUS)
    ]
  },
  pcontact: {
    title: '家长联系',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      sel('way', '方式', PCONTACT_WAYS),
      input('topic', '主题'),
      area('content', '内容'),
      area('feedback', '家长反馈'),
      sel('result', '结果', PCONTACT_RESULTS)
    ]
  },
  discipline: {
    title: '处分记录',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      // 原先这里是 `input('type','处分类型')` + `sel('level', 五个等级)`：
      // 用户手打的类型自由文本，而栏目页、档案标题、AI 全都按 `type` 读那六档
      // 标准处分 —— 抽屉里存进去的「警告」是自由文本，和下拉里的「警告」
      // 看着一样、比着不一样。等级那栏则是一个谁都不读的幽灵字段。
      sel('type', '处分类型', DISCIPLINE_TYPES),
      sel('reportStatus', '改过报告', DISCIPLINE_REFLECTION),
      area('reason', '原因'),
      area('description', '描述'),
      area('measures', '教育措施'),
      sel('status', '状态', DISCIPLINE_STATUS)
    ]
  },
  honor: {
    title: '荣誉奖励',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      sel('term', '学期', TERM_OPTIONS),
      input('title', '奖项名称'),
      sel('type', '类型', HONOR_TYPES),
      sel('subtype', '单项类别', (/** @type {any} */ form) => form.type === '单项奖学金' ? SINGLE_SCHOLARSHIP_TYPES : []),
      sel('level', '级别', (/** @type {any} */ form) => honorLevelOptions(form.type)),
      input('issuer', '颁发单位'),
      area('notes', '备注')
    ]
  },
  finance: {
    title: '资助帮扶',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      sel('term', '学期', TERM_OPTIONS),
      sel('type', '资助类型', FINANCE_TYPES),
      sel('level', '等级', (/** @type {any} */ form) => financeLevelOptions(form.type)),
      sel('basis', '认定依据', POVERTY_BASIS),
      num('amount', '金额'),
      area('reason', '原因'),
      // 状态不随类型变：financeStatusOptions() 本来就**不接参数**（所有资助类型共用
      // 待认定/已认定/未认定，见 constants/school.js 的说明）。原先这里传 form.type，
      // 那是会让人以为「状态与类型有关」的噪音。
      sel('status', '状态', () => financeStatusOptions()),
      area('notes', '备注')
    ]
  },
  compAwards: {
    title: '科创获奖',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      sel('term', '学期', TERM_OPTIONS),
      input('compName', '竞赛名称'),
      sel('authorOrder', '作者次序', AUTHOR_ORDERS),
      sel('awardLevel', '获奖级别', COMP_LEVELS),
      sel('awardGrade', '获奖等级', COMP_GRADES),
      area('notes', '备注')
    ]
  },
  compWorks: {
    title: '科创成果',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      sel('term', '学期', TERM_OPTIONS),
      sel('type', '成果类型', COMP_WORK_TYPES),
      input('title', '成果名称'),
      { key: 'level', label: '级别', type: 'select', options: COMP_LEVELS, hidden: (/** @type {any} */ form) => form.type === '论文' },
      { key: 'notes', label: '备注', type: 'textarea', rows: 2, placeholder: '论文可填写分区（如 SCI 一区、中文核心），其余填写备注' }
    ]
  },
  party: {
    title: '党团发展',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      sel('kind', '类别', PARTY_KINDS),
      sel('stage', '发展阶段', (/** @type {any} */ form) => (form.kind === '团员发展' ? LEAGUE_STAGES : PARTY_STAGES)),
      area('note', '说明'),
      area('notes', '备注')
    ]
  },
  org: {
    title: '任职情况',
    fields: [
      { key: 'startDate', label: '开始日期', type: 'date' },
      { key: 'endDate', label: '结束日期', type: 'date' },
      sel('position', '职务', ORG_POSITIONS),
      input('org', '组织'),
      // 同 graduate：页面（Org.vue 的"备注"）与档案都读 `notes`，这里原先是 `note`
      area('notes', '备注')
    ]
  },
  graduate: {
    title: '就业去向',
    fields: [
      { key: 'signDate', label: '签约日期', type: 'date' },
      input('company', '单位'),
      input('position', '岗位'),
      input('city', '城市'),
      num('salary', '月薪'),
      sel('status', '状态', GRADUATE_STATUS),
      // 键是 `notes`：栏目页（Graduate.vue 的"备注"）与档案抽屉读写的都是它，
      // 原先这里写 `note` —— 在档案里填的"说明"存进一个没人读的键，页面上永远空白。
      area('notes', '备注')
    ]
  },
  safety: {
    title: '安全事件',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      // 原先写的是 `input('title','事件类型')`：标签写着"事件类型"、存的却是
      // title 这个键（栏目页的 title 是**事件标题**）。于是抽屉里填的"类型"
      // 跑到标题上，类型栏永远空着。
      sel('type', '事件类型', SAFETY_TYPES),
      input('title', '事件标题'),
      sel('level', '级别', SAFETY_LEVELS),
      area('description', '描述'),
      area('handling', '处理情况'),
      sel('status', '状态', SAFETY_STATUS)
    ]
  },
  leave: {
    title: '离校返校',
    fields: [
      { key: 'leaveDate', label: '离校日期', type: 'date' },
      { key: 'returnDate', label: '返校日期', type: 'date' },
      sel('status', '状态', LEAVE_STATUS),
      input('destination', '去向'),
      area('reason', '原因'),
      { key: 'parentKnown', label: '家长知情', type: 'switch' }
    ]
  },
  stay: {
    title: '校外住宿',
    fields: [
      { key: 'startDate', label: '开始日期', type: 'date' },
      { key: 'endDate', label: '结束日期', type: 'date' },
      input('address', '住宿地址'),
      area('reason', '原因'),
      // 这里原先有一个「状态」下拉（在校住宿/校外住宿/已搬回）。删掉是**刻意的**：
      // 校外住宿是记录制，状态由 endDate 推导（Stay.vue 的 stayStatusLabel：有返回
      // 日期且已到 = 已返回，否则住宿中），页面、AI 写入工具（endDate 留空 = 住宿中）
      // 都照这条口径。留一个能手动填的状态，只会产生"抽屉里选了已搬回、页面上还写着
      // 住宿中"的记录 —— 与警告等级那个下拉同一类问题：看起来能填，其实没人按它显示。
      // 旧记录里的 status 值仍然照常筛选（见 answerFilters.js 的 stay.statusMatch）。
      input('emergencyContact', '紧急联系人'),
      input('emergencyPhone', '联系电话')
    ]
  },
  scores: {
    title: '成绩',
    fields: [
      { key: 'date', label: '日期', type: 'date' },
      input('subject', '科目'),
      num('score', '分数'),
      num('fullScore', '满分', { max: 100 }),
      input('examName', '考试名称'),
      // 学期：老成绩**没有**这个字段（学期藏在考试名称里，例如
      // 「2024-2025学年第一学期期末考试」），所以留空是常态 —— 读取一律走
      // utils/term.js 的 termOf（考试名称 → 日期 → 空），这里只在用户明确
      // 选了的时候把值固化下来。选项**不能用 dates.js 的 TERM_OPTIONS**：
      // 那张写死的表覆盖到 2027-08-29 就没了，之后老师选不到本学期。
      sel('term', '学期', () => termOptions(), { placeholder: '留空按考试名称 / 日期推断' })
    ]
  },
  zongce: {
    title: '综测成绩',
    fields: [
      // 学期取消自由输入：按官方「20XX-20XX学年第X学期」现算下拉（同 scores 的
      // term 口径），历史数据里的学期名经 matchTerm 归一后仍能对上（兼容）。
      sel('term', '学期', () => termOptions(), { placeholder: '选择学期' }),
      num('total', '总分', { max: ZONGCE_TOTAL_MAX }),
      sel('grade', '等级', ZONGCE_GRADES),
      num('rank', '排名'),
      ...ZONGCE_CATEGORY_FIELDS.map(d => num(d.key, d.label, d.max != null ? { max: d.max } : {})),
      ...ZONGCE_DIMENSIONS.map(d => num(d.key, d.label, { max: d.max })),
      area('notes', '备注')
    ]
  }
}

/** 取值：某域存在编辑配置才返回，否则 null（档案里不给编辑的域不渲染操作）。 */
/**
 * @param {any} key
 * @param {{settings?:Record<string, any>}} [options]
 */
export function getRecordEditor(key, options = {}) {
  const editor = (/** @type {any} */ (RECORD_EDITOR_FIELDS))[key]
  if (!editor) return null
  if (key !== 'honor' || !options.settings) return editor
  return {
    ...editor,
    fields: editor.fields.map((/** @type {any} */ field) => (
      field.key === 'type'
        ? { ...field, options: () => honorTypeOptions(options.settings) }
        : field
    ))
  }
}
