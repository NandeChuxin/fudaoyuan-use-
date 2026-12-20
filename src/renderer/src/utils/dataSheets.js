/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


/**
 * 「一张表」的声明：哪些列、怎么认、模板长什么样、导出长什么样。
 *
 * 动因是导入这件事在项目里只做过一次（学生名单），而辅导员每学期要批量更新的
 * 至少还有成绩、课表、心理摸排三样 —— 它们此前**只能一条一条手输**。再写三套
 * 「解析 + 表头映射 + 模板生成 + 导出」等于把 studentImport.js 顶部注释里记着的
 * 那三类事故（表头对不上、覆盖没提供的列、静默产生空白记录）各复制三份。
 *
 * 所以这里是**唯一的一份声明**，其余全部由它推出来：
 *   · 下载模板的表头        buildTemplate(sheet)
 *   · 导出的表头            buildExport(sheet, records)
 *   · 导入时的列映射        sheetAliases(sheet) → importer.matchIn
 *   · 导入后怎么认同一条    sheet.key / keyAlt / keyAll（见 utils/importRows.js）
 *
 * ── 两条不变量（tests/dataSheets.test.js 钉住）──
 * ① **模板表头 ⊆ 导出表头 ⊆ 可识别的列**。前一半是"能导进来的东西一定拿得回去"，
 *    后一半是"导出的文件自己能导回来"—— 备注列当年就是坏在后一半上：导出一定会
 *    写它，导入侧却没有任何字段认它，于是"导出 → 导入"静默丢掉所有备注。
 * ② 字段（`fields`）**引用** RECORD_EDITOR_FIELDS，不复制。那个文件是全站字段
 *    的唯一来源，编辑抽屉 / AI schema / 操作日志都读它；这里再抄一份，就又回到
 *    "改一处忘一处"的老路上 —— 而这次的后果是"抽屉里能填、导入进来落到了别的键"。
 */
import { RECORD_EDITOR_FIELDS } from './recordEditorFields'
import { normalizeStudent, normalizeTalk } from './normalize'
import { uid, today } from './dates'
import { dayValue, periodValue } from './schedule'
import { buildScheduleGrid } from './scheduleGrid'
import { termOptions, termsInUse } from './term'
import {
  ZONGCE_GRADES, ZONGCE_DIMENSIONS, ZONGCE_TOTAL_MAX, ZONGCE_CATEGORY_FIELDS,
  COMP_LEVELS, COMP_GRADES, COMP_CLASSES, COMP_WORK_TYPES, AUTHOR_ORDERS, COMP_STATUS
} from './constants/status'
import {
  honorLevelOptions, SINGLE_SCHOLARSHIP_TYPES,
  FINANCE_TYPES, financeLevelOptions, POVERTY_BASIS, FINANCE_STATUS
} from './constants/school'
import { honorTypeOptions } from './honorTypes'
import {
  currentPeriod, periodKeys, periodKeyOf, periodLabel, periodStartDate,
  pendingStudentsOf, psychGranularity
} from './psychPeriod'
import { PSYCH_SOURCE_IMPORT, PSYCH_SOURCE_SELF } from './psych'
import { normalizeCourse, courseWeightErrors, ASSESSMENT_METHODS } from './courseModel'
import { prepareScoreCourseLinks } from './courseImport'
import { EXTRA_SHEETS } from './importExtraSheets'
import { classScopeOptions, cadreWorkspaceClassName } from './workspaceContext'

/**
 * 列名同义词映射（学生名单）。
 *
 * 原先住 importer.js，为了不出现 `importer ↔ dataSheets` 的循环依赖搬到这里：
 * 现在依赖只有一个方向 —— importer 引 dataSheets 拿声明，反向没有。
 */
export const SYNONYMS = {
  // 基本信息
  studentNo: ['学号', '编号', '学号编号', '学生编号', '学生学号', '学籍号', '学籍编号', '学生证号', 'no', 'id', 'student_no', 'student_number'],
  name: ['姓名', '学生姓名', '名字', '全名', 'name', 'full_name'],
  gender: ['性别', 'sex', 'gender'],
  birthday: ['出生日期', '生日', '出生年月', '出生年月日', 'birthday', 'birth_date'],
  nation: ['民族', '民族类别', 'ethnicity', 'nation'],
  idCard: ['身份证号', '身份证', '身份证号码', '公民身份号码', '证件号码', '证件号', 'id_card', 'idcard'],
  phone: ['手机号', '电话', '联系电话', '联系方式', '手机号码', '手机', '移动电话', 'phone', 'tel', 'mobile'],
  email: ['邮箱', '电子邮箱', '电子邮件', 'email'],
  qq: ['QQ', 'qq号', 'QQ号'],

  // 学籍信息
  class: ['班级', '班', '所在班级', '班级名称', 'class', 'class_name'],
  major: ['专业', '专业名称', '所在专业', 'major', 'major_name'],
  department: ['院系', '学院', '系', '所在学院', '学院名称', '二级学院', 'department', 'dept', 'college', 'college_name'],
  grade: ['年级', '入学年份', '入学年级', 'grade', 'enroll_year'],
  level: ['培养层次', '学生类别', '层次', 'level', 'student_type'],
  eduYears: ['学制', '修业年限', 'edu_years'],
  enrollDate: ['入学日期', '入学时间', '注册日期', 'enroll_date', 'enrollment_date'],
  graduationDate: ['毕业日期', '毕业时间', 'graduation_date'],
  graduateSchool: ['毕业学校', '毕业院校', '原毕业学校', '生源高中', '高中学校', '高中', '母校', 'graduate_school', 'high_school'],
  status: ['状态', '在籍状态', '学籍状态', 'status', 'enrollment_status'],
  counselorName: ['辅导员', '辅导员姓名', 'counselor', 'counselor_name'],

  // 地址信息
  // 「户籍」原先挂在 hometown 上。它字面上指户口所在地，而 normalizeStudent
  // 里恰好有 hukouLocation 这个位置 —— 同一个词挂在两个字段上会让 matchColumn
  // 靠长度打平的规则变得不确定，所以把它移过来，生源地保留另外三个同义词。
  hometown: ['生源地', '籍贯', '家乡', 'hometown', 'origin', 'birthplace'],
  homeAddr: ['家庭住址', '家庭地址', '通讯地址', '地址', 'home_addr', 'address'],

  // 户籍信息
  hukouLocation: ['户口所在地', '户籍所在地', '户籍地', '户籍地址', '户口地址', '户籍', 'hukou_location', 'household_location', 'hukou'],
  hukouType: ['户口性质', '户籍性质', '户口类型', '户籍类型', 'hukou_type', 'household_type'],

  // 宿舍信息
  dormBuilding: ['宿舍楼', '楼栋', '宿舍楼号', 'dorm_building'],
  dormRoom: ['宿舍号', '寝室', '寝室号', '宿舍', 'dorm', 'dorm_room'],

  // 家庭信息
  parentName: ['家长姓名', '父亲姓名', '母亲姓名', '家长', 'parent_name'],
  parentPhone: ['家长电话', '家长手机号', '家长联系电话', 'parent_phone'],
  emergencyContact: ['紧急联系人', '应急联系人', 'emergency_contact'],
  emergencyPhone: ['紧急联系电话', '紧急电话', 'emergency_phone'],

  // 政治面貌
  politicalStatus: ['政治面貌', '政治', 'politics', 'political_status'],
  joinDate: ['入党日期', '入团日期', 'join_date'],

  // 学业信息
  academicScore: ['学业成绩', '成绩', '绩点', 'GPA', 'gpa', 'academic_score'],
  credits: ['学分', '已修学分', 'credits'],
  classRank: ['班级排名', '排名', 'class_rank'],

  // 其他。
  // notes 是 exportStudentsCsv 一定会导出的那一列（表头就是"备注"），
  // 导入侧以前没有任何字段认它，于是"导出 → 导入"会静默丢掉所有备注。
  notes: ['备注', '备注说明', '说明', 'notes', 'remark']
}

/** 学生名单的下载模板（`includeSensitive: true` 时追加 sensitive 那三条） */
const STUDENT_TEMPLATE = [
  { key: 'studentNo', label: '学号', example: '2024001' },
  { key: 'name', label: '姓名', example: '张三' },
  { key: 'gender', label: '性别', example: '男' },
  { key: 'class', label: '班级', example: '计算机1班' },
  { key: 'major', label: '专业', example: '计算机科学与技术' },
  { key: 'department', label: '院系', example: '信息学院' },
  { key: 'phone', label: '手机号', example: '13800138000' },
  { key: 'status', label: '学籍状态', example: '在读' },
  { key: 'hukouLocation', label: '户口所在地', example: '河北省石家庄市长安区' },
  { key: 'hukouType', label: '户口性质', example: '居民户口' }
]
const STUDENT_TEMPLATE_SENSITIVE = [
  { key: 'idCard', label: '身份证号【敏感】', example: '130102200001010011' },
  { key: 'homeAddr', label: '家庭住址【敏感】', example: '河北省石家庄市' },
  { key: 'parentPhone', label: '家长电话【敏感】', example: '13900139000' }
]

/**
 * 学生名单的导出列。
 *
 * **与模板不是同一份**（只共享 key，不共享表头文案）：模板是"导入用的空表"，
 * 列越少越不容易填错；导出是"给人看的台账"，要多带邮箱、生源地、宿舍、备注。
 * 两者都必须落在可识别的列里 —— 否则导出的文件自己导不回来。
 */
const STUDENT_EXPORT = [
  { key: 'studentNo', label: '学号' },
  { key: 'name', label: '姓名' },
  { key: 'gender', label: '性别' },
  { key: 'class', label: '班级' },
  { key: 'major', label: '专业' },
  { key: 'department', label: '院系' },
  { key: 'phone', label: '手机号' },
  { key: 'email', label: '邮箱' },
  { key: 'status', label: '学籍状态' },
  { key: 'hometown', label: '生源地' },
  { key: 'hukouLocation', label: '户口所在地' },
  { key: 'hukouType', label: '户口性质' },
  { key: 'dormRoom', label: '宿舍' },
  { key: 'notes', label: '备注' }
]
const STUDENT_EXPORT_SENSITIVE = [
  { key: 'idCard', label: '身份证号' },
  { key: 'homeAddr', label: '家庭住址' },
  { key: 'parentName', label: '家长姓名' },
  { key: 'parentPhone', label: '家长电话' },
  { key: 'emergencyContact', label: '紧急联系人' },
  { key: 'emergencyPhone', label: '紧急联系电话' }
]

/** 成绩：科目 / 分数 / 满分 / 考试名称 / 日期都取自编辑抽屉的那份字段定义 */
const SCORE_ALIASES = {
  // 认人字段：成绩记录挂在学生身上，导入时必须先说清是"谁的成绩"
  studentNo: ['学号', '编号', '学生学号'],
  studentName: ['姓名', '学生姓名', '学生'],
  subject: ['科目', '课程', '课程名', '学科', 'subject', 'course'],
  score: ['分数', '成绩', '得分', 'score'],
  fullScore: ['满分', '总分', 'full_score', 'fullscore'],
  examName: ['考试名称', '考试', 'exam', 'exam_name'],
  major: ['专业', '专业名称', 'major'],
  className: ['班级', '班级名称', 'class_name'],
  // 学期：**可以留空**。留空的成绩按「考试名称里的学期 → 考试日期 → 空」推断
  // （见 utils/term.js），所以这张表里它不是必填列；但收集来的表格里常常有它，
  // 认不出来的话导入会把它当成多余的一列而丢掉。
  term: ['学期', '所属学期', 'term'],
  date: ['日期', '考试日期', '考试时间', 'date'],
  credit: ['学分', '学分数', 'credit'],
  courseCode: ['课程代码', '课程编号', '课程号', 'course_code', 'coursecode'],
  usualScore: ['平时成绩', '平时分', '过程成绩', 'usual_score'],
  finalScore: ['期末成绩', '期末分', 'final_score'],
  scoreMode: ['计算方式', '成绩方式', 'score_mode'],
  notes: ['备注', '说明', 'notes']
}

/**
 * 成绩记录的归一。
 *
 * 分数/满分/学分在表格里一律是**字符串**（CSV 里没有数字这种类型），而全站是按
 * 数字用的：`scoreToGpa(score)`、及格率、班级平均分都要做算术。不转的话，
 * 成绩页会显示得像导进去了，一算平均分就变成字符串相加（'86' + '90' = '8690'）。
 *
 * 转不动（'优秀'、'缺考'）就**原样留在字符串里**，再由 validate 把整行拦下来 ——
 * 静默转成 0 分是这类导入最伤人的一种"成功"。
 */
/** @param {any} raw */
function normalizeScore(raw) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const [k, v] of Object.entries(raw || {})) {
    out[k] = typeof v === 'string' ? v.trim() : v
  }
  for (const k of ['score', 'fullScore', 'credit', 'usualScore', 'finalScore']) {
    if (!(k in out)) continue
    const v = out[k]
    if (v === '' || v == null) { out[k] = ''; continue }
    out[k] = /^-?\d+(\.\d+)?$/.test(String(v)) ? Number(v) : v
  }
  out.id = out.id || uid('score')
  out.createdAt = out.createdAt || today()
  return out
}

/** 成绩这一行是不是能用：分数必须有且是数字（满分/学分可以不填） */
/** @param {any} rec */
function validateScore(rec) {
  const hasComponents = typeof rec.usualScore === 'number' && typeof rec.finalScore === 'number'
  if ((rec.score === '' || rec.score == null) && !hasComponents) return '没有分数，也没有完整的平时/期末成绩'
  if (rec.score !== '' && rec.score != null && typeof rec.score !== 'number') return `分数「${rec.score}」不是数字`
  for (const [k, label] of [['fullScore', '满分'], ['credit', '学分'], ['usualScore', '平时成绩'], ['finalScore', '期末成绩']]) {
    const v = rec[k]
    if (v === '' || v == null) continue
    if (typeof v !== 'number') return `${label}「${v}」不是数字`
  }
  return null
}

const COURSE_ALIASES = {
  code: ['课程代码', '课程编号', '课程号', 'code'],
  name: ['课程名称', '课程名', '课程', 'name'],
  term: ['学期', '所属学期', 'term'],
  classNames: ['覆盖班级', '班级', 'class_names', 'classes'],
  credit: ['学分', '学分数', 'credit'],
  assessmentMethod: ['考核方式', '考试形式', 'assessment_method'],
  usualWeight: ['平时占比', '平时成绩占比', 'usual_weight'],
  finalWeight: ['期末占比', '期末成绩占比', 'final_weight'],
  fullScore: ['满分', 'full_score'],
  notes: ['备注', '说明', 'notes']
}

/** @param {any} raw */
function normalizeCourseRow(raw) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const [k, v] of Object.entries(raw || {})) out[k] = typeof v === 'string' ? v.trim() : v
  out.classNames = Array.isArray(out.classNames)
    ? out.classNames
    : String(out.classNames || '').split(/[,，、;；]/).map(v => v.trim()).filter(Boolean)
  for (const k of ['credit', 'usualWeight', 'finalWeight', 'fullScore']) {
    if (!(k in out) || out[k] === '') continue
    const n = Number(out[k])
    out[k] = Number.isFinite(n) ? n : out[k]
  }
  if (out.usualWeight !== undefined || out.finalWeight !== undefined) out.gradeMode = 'components'
  const course = normalizeCourse(out)
  return {
    ...out,
    id: course.id,
    name: course.name,
    normalizedName: course.normalizedName,
    code: course.code,
    term: course.term,
    credit: course.credit,
    assessmentMethod: course.assessmentMethod,
    usualWeight: course.usualWeight,
    finalWeight: course.finalWeight,
    fullScore: course.fullScore,
    classNames: course.classNames,
    createdAt: out.createdAt || today()
  }
}

/** @param {any} rec */
function validateCourseImport(rec) {
  if (!rec.name) return '没有课程名称'
  if (!rec.term) return '没有学期'
  if (!(Number(rec.credit) > 0)) return '学分必须大于 0'
  const errors = courseWeightErrors(rec)
  if (errors.length) return errors[0]
  return null
}

/** 课表：长表那 10 列（网格那条路见下面的 `gridTemplate`） */
const LESSON_ALIASES = {
  className: ['班级', '所属班级', '班', '所在班级'],
  term: ['学期', '所属学期'],
  dayOfWeek: ['星期', '星期几', '周几', '上课星期'],
  period: ['节次', '第几节', '上课节次'],
  course: ['课程', '课程名称', '课程名', '科目'],
  teacher: ['任课教师', '授课教师', '教师', '教师姓名', '老师'],
  location: ['上课地点', '上课教室', '教室号', '地点', '教室'],
  weeks: ['周次', '上课周次', '起止周'],
  credit: ['学分', '学分数', '课程学分', 'credit'],
  notes: ['备注', '说明']
}

const LESSON_COLUMNS = [
  { key: 'className', label: '班级', example: '计算机1班', required: true },
  { key: 'term', label: '学期', example: '2025-2026学年第一学期', required: true },
  { key: 'dayOfWeek', label: '星期', example: '周一', required: true },
  { key: 'period', label: '节次', example: '第1节', required: true },
  { key: 'course', label: '课程名称', example: '高等数学', required: true },
  { key: 'teacher', label: '任课教师', example: '张老师' },
  { key: 'location', label: '上课地点', example: '数学楼A101' },
  { key: 'weeks', label: '周次', example: '每周' },
  { key: 'credit', label: '学分', example: '3.5' },
  { key: 'notes', label: '备注', example: '' }
]

/**
 * 课表记录的归一。
 *
 * 星期与节次在长表里是**文字**（「周一」「第3节」），在网格里已经是数字：
 * 两种都归一成值（`utils/schedule.js` 的 `dayValue` / `periodValue`），
 * 认不出的留着原样、由 validate 拦下来 —— 静默落到第 1 节是这类导入最伤人的一种。
 */
/** @param {any} raw */
function normalizeLesson(raw) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const [k, v] of Object.entries(raw || {})) {
    out[k] = typeof v === 'string' ? v.trim() : v
  }
  if ('dayOfWeek' in out) out.dayOfWeek = dayValue(out.dayOfWeek) || out.dayOfWeek
  if ('period' in out) out.period = periodValue(out.period) || out.period
  if ('credit' in out) {
    const rawCredit = String(out.credit ?? '').trim()
    const credit = Number(rawCredit)
    if (rawCredit && Number.isFinite(credit) && credit > 0) out.credit = credit
    else delete out.credit
  }
  // 新格子默认「每周」。**只对新记录生效**：mergeRows 的覆盖只看行里真正提供了的列，
  // 行里没写 weeks 的那一格不会把已有的「单周」抹掉。
  out.weeks = out.weeks || '每周'
  out.id = out.id || uid('tt')
  out.createdAt = out.createdAt || today()
  return out
}

/** 这一行能不能排进课表：课程名 + 说得清的星期与节次 */
/** @param {any} rec */
function validateLesson(rec) {
  if (!String(rec.course ?? '').trim()) return '没有课程名称'
  if (!dayValue(rec.dayOfWeek)) return `星期「${rec.dayOfWeek}」认不出来（写「周一」或 1~7）`
  if (!periodValue(rec.period)) return `节次「${rec.period}」认不出来（写「第3节」或 1~10）`
  return null
}

/** 课表的非致命提示：学分写坏了不阻断整节课，只丢掉这一格学分。 */
/**
 * @param {any} rec
 * @param {any} raw
 */
function warnLesson(rec, raw) {
  const rawCredit = String(raw?.credit ?? '').trim()
  if (!rawCredit) return ''
  if (Number.isFinite(rec.credit) && rec.credit > 0) return ''
  return `学分「${rawCredit}」不是有效数字，已按空学分导入`
}

/** 心理摸排：导入能认出来的列 */
const PSYCH_ALIASES = {
  studentNo: ['学号', '学生学号', '学籍号'],
  studentName: ['姓名', '学生姓名'],
  // 「班级」只出现在名单里给人看（同班的人挨着，发下去正好像一张班级花名册）：
  // 心理记录上**没有**班级这一栏 —— 班级永远从学生名单实时算，
  // 存一份副本就是存一份会过期的东西（学生转班之后，记录还说他在原来的班）。
  // 所以它只进同义词表，不进制式表头；normalizePsych 会把它丢掉。
  class: ['班级', '所属班级', '所在班级'],
  date: ['摸排日期', '日期'],
  mood: ['心情', '心情晴雨表'],
  scale: ['量表'],
  score: ['得分', '分数'],
  riskLevel: ['风险等级', '风险级别'],
  assessment: ['评估', '评估结果'],
  intervention: ['干预措施', '干预'],
  notes: ['备注', '说明'],
  source: ['来源', '录入方式']
}

/**
 * 心理摸排的列。模板、导出、待摸排名单三处共用这一份口径：
 * 「名单发下去 → 填好 → 导回来」是一条闭环，表头三处对不上就断在中间。
 *
 * **名单里不出的**那两列（干预措施、来源）：回收表是给班干部填的，不该让他们填
 * 「干预措施」（那是辅导员谈完话写的），也不该让他们看见「来源」（系统自己记的）。
 * 所以 roster.columns 是单独一份列清单，而不是"把模板列抄一遍"。
 */
const PSYCH_COLUMNS = [
  { key: 'studentNo', label: '学号', example: '2024001' },
  { key: 'studentName', label: '姓名', example: '张三' },
  { key: 'date', label: '摸排日期', example: '2026-10-20' },
  { key: 'mood', label: '心情', example: '晴' },
  { key: 'scale', label: '量表', example: '' },
  { key: 'score', label: '得分', example: '' },
  { key: 'riskLevel', label: '风险等级', example: '正常' },
  { key: 'assessment', label: '评估', example: '' },
  { key: 'intervention', label: '干预措施', example: '' },
  { key: 'notes', label: '备注', example: '' },
  { key: 'source', label: '来源', example: PSYCH_SOURCE_SELF }
]

/**
 * 待摸排名单 —— **不是空模板**，是一份按学生名单预填好的回收表。
 *
 * 心理摸排与别的表不一样的地方：数据是**班干部收上来的**。让辅导员（或班干部）
 * 对着一份空模板抄 300 个学号，既费力又必然抄错；预填好之后，
 * 要填的只剩"这一期谁怎么样"。
 *
 * `content` 那几列是**要人填的**：只有它们能说明"这一行到底摸排了没有"。
 * 预填的学号/姓名/班级/日期都不算 —— 否则一份 300 人的空名单会导成 300 条假摸排。
 * `tests/psychRoster.test.js` 钉住这一点，也钉住"名单里只出这几列"。
 */
const PSYCH_ROSTER = {
  name: '待摸排名单',
  columns: [
    { key: 'studentNo', label: '学号' },
    { key: 'studentName', label: '姓名' },
    { key: 'class', label: '班级' },
    { key: 'date', label: '摸排日期' },
    { key: 'mood', label: '心情' },
    { key: 'scale', label: '量表' },
    { key: 'score', label: '得分' },
    { key: 'riskLevel', label: '风险等级' },
    { key: 'assessment', label: '评估' },
    { key: 'notes', label: '备注' }
  ],
  /** 预填：这几列按学生名单填好（字段名 → 学生对象上的属性） */
  fromStudent: { studentNo: 'studentNo', studentName: 'name', class: 'class' },
  /** 日期那一列预填成这一期的第一天 */
  dateKey: 'date',
  /** 哪几列算"填了内容"（见上面那段注释） */
  content: ['mood', 'scale', 'score', 'riskLevel', 'assessment', 'notes'],
  /**
   * 这份名单里是谁、日期预填成哪天、文件名后缀是什么 —— 一处给全，都由**本次选的
   * 期次**决定。放在声明里而不是页面里，是因为页头那个按钮与导入对话框里那个按钮
   * 出的必须是同一份文件（两处各算一份，迟早"导出的名单"和"要导入的名单"不是一份）。
   */
  payload: (/** @type {any} */ store, /** @type {any} */ values) => {
    const g = psychGranularity(store?.settings)
    const key = String(values?.period ?? '').trim()
    return {
      students: pendingStudentsOf(store?.students, store?.psych, key, g),
      dateValue: periodStartDate(key),
      label: periodLabel(key, g)
    }
  }
}

/**
 * 心理记录的归一。
 *
 * 两处"看起来该留着、其实必须丢掉"的列，都在这里处理：
 *   · `class` —— 只在名单里给人看（见 PSYCH_ALIASES 那段）
 *   · `period` —— 是**导入范围**注进来的（见下面 scope），记录上没有这一栏。
 *     它唯一的用处是给"文件里没写日期"的行定一个日期：这一期的第一天。
 *     有自己日期的行以文件为准 —— 那是辅导员/班干部真写下来的信息。
 */
/** @param {any} raw */
function normalizePsych(raw) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const [k, v] of Object.entries(raw || {})) {
    out[k] = typeof v === 'string' ? v.trim() : v
  }
  delete out.class
  if (out.period) {
    out.date = out.date || periodStartDate(out.period)
    delete out.period
  }
  out.date = out.date || today()
  // 从导入这条线进来的都算「导入回收」（页面上手录的那条在表单里写「本人录入」）。
  // 合并到已有记录时这一栏**不会**被覆盖：mergeRows 只覆盖"文件里真正提供了的列"，
  // 而回收表里没有「来源」这一列。
  out.source = out.source || PSYCH_SOURCE_IMPORT
  out.id = out.id || uid('psych')
  out.createdAt = out.createdAt || today()
  return out
}

/** 这一行能不能落库。只挑一处：得分得是个数（回收表上写「85分」是常事） */
/** @param {any} rec */
function validatePsych(rec) {
  const s = String(rec.score ?? '').trim()
  if (s && Number.isNaN(Number(s))) return `得分「${s}」不是数字（写 85 就行）`
  return null
}

/* ── 谈话 / 考勤 / 处分：高频栏目导入（批次 C） ── */

const TALK_ALIASES = {
  studentNo: ['学号', '学生学号'],
  studentName: ['姓名', '学生姓名', '学生'],
  date: ['日期', '谈话日期'],
  way: ['方式', '谈话方式'],
  topic: ['主题', '谈话主题'],
  content: ['内容', '谈话内容'],
  assessment: ['研判', '研判分析'],
  measures: ['措施', '后续措施'],
  followUp: ['需回访', '是否回访'],
  followUpDate: ['回访日期', '回访时间']
}
const TALK_COLUMNS = [
  { key: 'studentNo', label: '学号', example: '2024001' },
  { key: 'studentName', label: '姓名', example: '张三', required: true },
  { key: 'date', label: '日期', example: '2026-10-08', required: true },
  { key: 'way', label: '方式', example: '面谈' },
  { key: 'topic', label: '主题', example: '开学适应', required: true },
  { key: 'content', label: '内容', example: '' },
  { key: 'assessment', label: '研判', example: '' },
  { key: 'measures', label: '措施', example: '' },
  { key: 'followUp', label: '需回访', example: '否' },
  { key: 'followUpDate', label: '回访日期', example: '' }
]

/**
 * 谈话的导入归一 = 全站那份 normalizeTalk + 保留「学号」这一列。
 *
 * normalizeTalk 是固定形状（手录 / AI 写工具共用），它不落 studentNo —— 那是**刻意的**：
 * 谈话记录里不存一份会过期的学号副本。但导入时学号要**先留着**用来认人
 * （与成绩一样：谁 + 哪一列），认完再由 importRows 的 prepareRow 删掉。
 * 所以这里包一层，只把学号接进来，不把它写进任何一条谈话记录。
 */
/** @param {any} raw */
function normalizeTalkImport(raw) {
  const rec = /** @type {any} */ (normalizeTalk(raw))
  rec.studentNo = String(raw?.studentNo ?? '').trim()
  return rec
}

const ATTENDANCE_ALIASES = {
  studentNo: ['学号', '学生学号'],
  studentName: ['姓名', '学生姓名', '学生'],
  type: ['类型', '考勤类型', '请假类型'],
  startDate: ['开始日期', '起始日期', '日期'],
  endDate: ['结束日期', '截止日期'],
  startPeriod: ['开始节次', '起始节次', '节次'],
  endPeriod: ['结束节次', '截止节次'],
  course: ['课程', '课程名称'],
  reason: ['理由', '原因', '说明', '请假理由']
}
const ATTENDANCE_COLUMNS = [
  { key: 'studentNo', label: '学号', example: '2024001' },
  { key: 'studentName', label: '姓名', example: '张三', required: true },
  { key: 'type', label: '类型', example: '请假' },
  { key: 'startDate', label: '开始日期', example: '2026-10-08', required: true },
  { key: 'endDate', label: '结束日期', example: '2026-10-08' },
  { key: 'startPeriod', label: '开始节次', example: '1' },
  { key: 'endPeriod', label: '结束节次', example: '2' },
  { key: 'course', label: '课程', example: '' },
  { key: 'reason', label: '理由', example: '' }
]

/** @param {any} raw */
function normalizeAttendance(raw) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const [k, v] of Object.entries(raw || {})) out[k] = typeof v === 'string' ? v.trim() : v
  out.endDate = out.endDate || out.startDate
  out.type = out.type || '请假'
  // 节次缺省按第 1 节（教务表常不写节次）：先定开始节次、再让结束节次退回它，
  // 这样主键（谁 + 哪天 + 第几节 + 类型）永远算得出来，一行也不至于「归档不了」。
  // 有值就转数字，转不动的（'上午'）**保留原文**交给 validate 报出来 ——
  // 转成 NaN 的话，用户会看到「NaN 不是数字」，想不起自己写的是「上午」。
  out.startPeriod = normalizePeriod(out.startPeriod, 1)
  out.endPeriod = normalizePeriod(out.endPeriod, out.startPeriod)
  out.id = out.id || uid('att')
  out.createdAt = out.createdAt || today()
  return out
}

/** 节次：空 → 缺省值；纯数字 → 转数字；其余原文保留（validate 报原话） */
/**
 * @param {any} value
 * @param {any} fallback
 */
function normalizePeriod(value, fallback) {
  const s = String(value ?? '').trim()
  if (!s) return fallback
  return /^\d+$/.test(s) ? Number(s) : s
}

/** @param {any} rec */
function validateAttendance(rec) {
  if (!rec.startDate) return '没有开始日期'
  for (const [k, label] of [['startPeriod', '开始节次'], ['endPeriod', '结束节次']]) {
    const v = rec[k]
    if (v === '' || v == null) return `${label}不能为空`
    if (!/^\d+$/.test(String(v).trim())) return `${label}「${v}」不是数字`
    if (Number(v) < 1 || Number(v) > 10) return `${label}要在 1~10 之间`
  }
  // 结束节次不能早于开始节次：区间反过来在页面上就是一张空矩形（记录看不见，列表却还显示着）
  if (Number(rec.endPeriod) < Number(rec.startPeriod)) return '结束节次不能早于开始节次'
  return null
}

/** 谈话这一行能不能用：主题列入身份，不能空（空主题的谈话在"导出→导入"时会认不出自己） */
/** @param {any} rec */
function validateTalk(rec) {
  if (!String(rec.topic || '').trim()) return '没有主题'
  return null
}

const DISCIPLINE_ALIASES = {
  studentNo: ['学号', '学生学号'],
  studentName: ['姓名', '学生姓名', '学生'],
  date: ['日期', '处分日期'],
  type: ['处分类型', '类型'],
  reason: ['原因', '处分原因'],
  description: ['描述', '事由', '情况说明'],
  measures: ['教育措施', '措施', '处理措施'],
  reportStatus: ['改过报告', '报告状态'],
  status: ['状态', '当前状态'],
  notes: ['备注', '说明']
}
const DISCIPLINE_COLUMNS = [
  { key: 'studentNo', label: '学号', example: '2024001' },
  { key: 'studentName', label: '姓名', example: '张三', required: true },
  { key: 'date', label: '日期', example: '2026-10-08', required: true },
  { key: 'type', label: '处分类型', example: '警告' },
  { key: 'reason', label: '原因', example: '' },
  { key: 'description', label: '描述', example: '' },
  { key: 'measures', label: '教育措施', example: '' },
  { key: 'reportStatus', label: '改过报告', example: '不要求' },
  { key: 'status', label: '状态', example: '生效中' },
  { key: 'notes', label: '备注', example: '' }
]

/** @param {any} raw */
function normalizeDiscipline(raw) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const [k, v] of Object.entries(raw || {})) out[k] = typeof v === 'string' ? v.trim() : v
  out.type = out.type || '警告'
  out.status = out.status || '生效中'
  out.reportStatus = out.reportStatus || '不要求'
  out.id = out.id || uid('disc')
  out.createdAt = out.createdAt || today()
  return out
}
/** @param {any} rec */
function validateDiscipline(rec) {
  if (!String(rec.date || '').trim()) return '没有日期'
  return null
}

const STUDENT_LINK_ALIASES = {
  studentNo: ['学号', '学生学号', '学籍号', '学生编号'],
  studentName: ['姓名', '学生姓名', '学生']
}

/** @param {any} raw */
function normalizeStringRecord(raw) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const [k, v] of Object.entries(raw || {})) {
    out[k] = typeof v === 'string' ? v.trim() : v
  }
  return out
}

/**
 * @param {any} out
 * @param {any} key
 */
function numericField(out, key) {
  if (!(key in out)) return
  const raw = String(out[key] ?? '').trim()
  if (!raw) { out[key] = ''; return }
  out[key] = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw
}

/** @param {any} value */
function validDateString(value) {
  const s = String(value || '').trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return false
  const d = new Date(`${s}T00:00:00`)
  return d.getFullYear() === Number(m[1]) && d.getMonth() + 1 === Number(m[2]) && d.getDate() === Number(m[3])
}

const ZONGCE_ALIASES = {
  ...STUDENT_LINK_ALIASES,
  // 班级列：综测表常带「班级」，保留下来让成绩页按班级呈现。
  // 单班综测（zongce）不把班级当主键，但记录里带上班级，
  // 「只上传了某班综测、还没建该班名单/学业成绩」时也能按班级显示。
  className: ['班级', '所在班级', '班', 'class', 'className'],
  class: ['班级', '所在班级', 'class'],
  term: ['学期', '综测学期', '测评学期', '学年学期', '学年', '所属学期', '测评学年', '测评年度', '学年学期名称'],
  total: ['总分', '综测总分', '综合得分', '综合素质分', '综合测评成绩', '测评总分', '综合成绩', '总成绩', '综测成绩', '合计', '综合分', '测评总得分', '综合测评总成绩', '综合素质测评得分', '综合素质测评成绩', '测评得分', '综合测评得分', '综合素质测评总分', '综合测评总分'],
  grade: ['等级', '综测等级', '测评等级', '综合等级', '评定等级', '档次'],
  rank: ['排名', '名次', '专业排名', '班级排名', '综合排名', '综合素质测评排名', '综合测评排名', '测评排名', '综合素质排名'],
  moral: ['思想品德', '德育', '德育分', '思想品德分', '思想素质', '品德'],
  academic: ['学业水平', '智育', '智育分', '学业成绩', '学习成绩', '学业', '智育成绩'],
  physical: ['体育健康', '体育', '体育分', '文体', '体质健康', '体育成绩'],
  aesthetic: ['美育素养', '美育', '美育分', '艺术', '艺术素养', '美育成绩'],
  labor: ['劳动实践', '劳育', '劳育分', '劳动', '劳动教育', '劳动成绩'],
  innovation: ['创新实践', '实践', '实践分', '创新能力', '科创', '创新创业', '实践成绩'],
  // 官方三大类口径字段（学工函〔2024〕3号）：真实成绩单的分项/中间值落点，
  // 只做原始记录、不做六维式上限校验（见 ZONGCE_CATEGORY_FIELDS）。
  basicScore: ['基本素质得分'],
  academicScore: ['学业学术得分'],
  practiceScore: ['实践能力得分'],
  weightedAvg: ['加权平均成绩', '加权平均分'],
  academicResearch: ['学术科研得分'],
  practiceRaw: ['实践能力班级打分'],
  notes: ['备注', '说明']
}

const ZONGCE_COLUMNS = [
  { key: 'studentNo', label: '学号', example: '2024001', required: true },
  { key: 'studentName', label: '姓名', example: '张三' },
  { key: 'className', label: '班级', example: '计算机1班' },
  { key: 'term', label: '学期', example: '2025-2026学年第一学期', required: false },
  { key: 'total', label: '总分', example: '86', required: true },
  { key: 'grade', label: '等级', example: '良好' },
  { key: 'rank', label: '排名', example: '3' },
  ...ZONGCE_CATEGORY_FIELDS.map(d => ({ key: d.key, label: d.label, example: '', required: false })),
  { key: 'notes', label: '备注', example: '' }
]

/** @param {any} raw */
function normalizeZongce(raw) {
  const out = normalizeStringRecord(raw)
  const numericKeys = [
    'total', 'rank',
    ...ZONGCE_DIMENSIONS.map(d => d.key),
    ...ZONGCE_CATEGORY_FIELDS.map(d => d.key)
  ]
  numericKeys.forEach(k => numericField(out, k))
  out.id = out.id || uid('zc')
  out.createdAt = out.createdAt || today()
  return out
}

/** @param {any} rec */
function validateZongce(rec) {
  if (!String(rec.term || '').trim()) return '没有学期'
  if (rec.total === '' || rec.total == null) return '没有总分'
  if (typeof rec.total !== 'number') return `总分「${rec.total}」不是数字`
  if (rec.total < 0 || rec.total > ZONGCE_TOTAL_MAX) return `总分要在 0~${ZONGCE_TOTAL_MAX} 之间`
  if (rec.grade && !ZONGCE_GRADES.includes(rec.grade)) return `等级「${rec.grade}」不认识`
  if (rec.rank !== '' && rec.rank != null && typeof rec.rank !== 'number') return `排名「${rec.rank}」不是数字`
  // 官方三大类字段：只要求「是数字」，不设六维式的上限 —— 真实成绩单里
  // 加权平均成绩（weightedAvg）是百分制、可超 100，学术科研/实践能力班级打分
  // 有各自封顶（见 utils/zongce/rules.js），不是这里硬编码的 35/20/15。
  for (const field of ZONGCE_CATEGORY_FIELDS) {
    const v = rec[field.key]
    if (v === '' || v == null) continue
    if (typeof v !== 'number') return `${field.label}「${v}」不是数字`
  }
  return null
}

const FINANCE_ALIASES = {
  ...STUDENT_LINK_ALIASES,
  type: ['资助类型', '类型', '奖助类型'],
  level: ['等级', '档次', '类别'],
  basis: ['认定依据', '依据'],
  amount: ['金额', '资助金额'],
  date: ['日期', '认定日期'],
  term: ['学期'],
  reason: ['原因', '困难原因'],
  status: ['状态', '认定状态'],
  notes: ['备注', '说明']
}

const FINANCE_COLUMNS = [
  { key: 'studentNo', label: '学号', example: '2024001', required: true },
  { key: 'studentName', label: '姓名', example: '张三' },
  { key: 'type', label: '资助类型', example: '困难补助', required: true },
  { key: 'level', label: '等级类别', example: '一般困难' },
  { key: 'basis', label: '认定依据', example: '低收入家庭' },
  { key: 'amount', label: '金额', example: '2000' },
  { key: 'date', label: '日期', example: '2026-10-08', required: true },
  { key: 'term', label: '学期', example: '2025-2026学年第一学期' },
  { key: 'reason', label: '原因', example: '' },
  { key: 'status', label: '状态', example: '已认定' },
  { key: 'notes', label: '备注', example: '' }
]

/** @param {any} raw */
function normalizeFinance(raw) {
  const out = normalizeStringRecord(raw)
  numericField(out, 'amount')
  out.status = out.status || '待认定'
  out.id = out.id || uid('fin')
  out.createdAt = out.createdAt || today()
  return out
}

/** @param {any} rec */
function validateFinance(rec) {
  if (!String(rec.date || '').trim()) return '没有日期'
  if (!validDateString(rec.date)) return `日期「${rec.date}」格式不正确`
  if (!FINANCE_TYPES.includes(rec.type)) return `资助类型「${rec.type || '空'}」不认识`
  if (rec.level && !financeLevelOptions(rec.type).includes(rec.level)) return `等级「${rec.level}」与资助类型不匹配`
  if (rec.basis && !POVERTY_BASIS.includes(rec.basis)) return `认定依据「${rec.basis}」不认识`
  if (rec.status && !FINANCE_STATUS.includes(rec.status)) return `状态「${rec.status}」不认识`
  if (rec.amount !== '' && rec.amount != null && typeof rec.amount !== 'number') return `金额「${rec.amount}」不是数字`
  return null
}

const HONOR_ALIASES = {
  ...STUDENT_LINK_ALIASES,
  type: ['荣誉类型', '类型'],
  subtype: ['单项类别', '奖学金类别'],
  level: ['级别', '荣誉级别'],
  title: ['荣誉名称', '奖项名称', '名称'],
  date: ['获奖日期', '日期'],
  term: ['学期'],
  issuer: ['颁发单位', '授予单位'],
  notes: ['备注', '说明']
}

const HONOR_COLUMNS = [
  { key: 'studentNo', label: '学号', example: '2024001', required: true },
  { key: 'studentName', label: '姓名', example: '张三' },
  { key: 'type', label: '荣誉类型', example: '三好学生', required: true },
  { key: 'subtype', label: '单项类别', example: '' },
  { key: 'level', label: '级别', example: '校级' },
  { key: 'title', label: '荣誉名称', example: '2025年度三好学生', required: true },
  { key: 'date', label: '获奖日期', example: '2026-10-08', required: true },
  { key: 'term', label: '学期', example: '2025-2026学年第一学期' },
  { key: 'issuer', label: '颁发单位', example: '学生工作处' },
  { key: 'notes', label: '备注', example: '' }
]

/** @param {any} raw */
function normalizeHonor(raw) {
  const out = normalizeStringRecord(raw)
  out.id = out.id || uid('hon')
  out.createdAt = out.createdAt || today()
  return out
}

/** @param {any} rec @param {{settings?:Record<string,any>}} [ctx] */
function validateHonor(rec, ctx = {}) {
  if (!String(rec.title || '').trim()) return '没有荣誉名称'
  if (!String(rec.date || '').trim()) return '没有获奖日期'
  if (!validDateString(rec.date)) return `日期「${rec.date}」格式不正确`
  if (!honorTypeOptions(ctx.settings).includes(rec.type)) return `荣誉类型「${rec.type || '空'}」不认识`
  if (rec.level && !honorLevelOptions(rec.type).includes(rec.level)) return `级别「${rec.level}」与荣誉类型不匹配`
  if (rec.type === '单项奖学金' && rec.subtype && !SINGLE_SCHOLARSHIP_TYPES.includes(rec.subtype)) {
    return `单项类别「${rec.subtype}」不认识`
  }
  return null
}

const COMP_ALIASES = {
  name: ['赛事名称', '竞赛名称', '名称'],
  compClass: ['竞赛类别', '类别'],
  level: ['级别'],
  organizer: ['主办方', '主办单位', '组织方'],
  date: ['日期', '赛事日期'],
  status: ['状态'],
  url: ['官网链接', '网址', '链接'],
  notes: ['备注', '说明']
}

const COMP_COLUMNS = [
  { key: 'name', label: '赛事名称', example: '全国大学生数学建模竞赛', required: true },
  { key: 'compClass', label: '竞赛类别', example: 'A1' },
  { key: 'level', label: '级别', example: '省级' },
  { key: 'organizer', label: '主办方', example: '中国工业与应用数学学会' },
  { key: 'date', label: '日期', example: '2026-09-10', required: true },
  { key: 'status', label: '状态', example: '已结束' },
  { key: 'url', label: '官网链接', example: '' },
  { key: 'notes', label: '备注', example: '' }
]

/** @param {any} raw */
function normalizeComp(raw) {
  const out = normalizeStringRecord(raw)
  out.level = out.level || '校级'
  out.status = out.status || '进行中'
  out.id = out.id || uid('comp')
  out.createdAt = out.createdAt || today()
  return out
}

/** @param {any} rec */
function validateComp(rec) {
  if (!String(rec.name || '').trim()) return '没有赛事名称'
  if (!String(rec.date || '').trim()) return '没有赛事日期'
  if (!validDateString(rec.date)) return `日期「${rec.date}」格式不正确`
  if (rec.compClass && !COMP_CLASSES.includes(rec.compClass)) return `竞赛类别「${rec.compClass}」不认识`
  if (rec.level && !COMP_LEVELS.includes(rec.level)) return `级别「${rec.level}」不认识`
  if (rec.status && !COMP_STATUS.includes(rec.status)) return `状态「${rec.status}」不认识`
  return null
}

const COMP_AWARD_ALIASES = {
  ...STUDENT_LINK_ALIASES,
  authorOrder: ['作者次序', '作者顺序'],
  compName: ['赛事名称', '竞赛名称'],
  awardLevel: ['获奖级别', '级别'],
  awardGrade: ['获奖等级', '等级'],
  date: ['获奖日期', '日期'],
  term: ['学期'],
  notes: ['备注', '说明']
}

const COMP_AWARD_COLUMNS = [
  { key: 'studentNo', label: '学号', example: '2024001', required: true },
  { key: 'studentName', label: '姓名', example: '张三' },
  { key: 'authorOrder', label: '作者次序', example: '第一作者' },
  { key: 'compName', label: '赛事名称', example: '全国大学生数学建模竞赛', required: true },
  { key: 'awardLevel', label: '获奖级别', example: '省级', required: true },
  { key: 'awardGrade', label: '获奖等级', example: '一等奖' },
  { key: 'date', label: '获奖日期', example: '2026-09-10', required: true },
  { key: 'term', label: '学期', example: '2025-2026学年第一学期' },
  { key: 'notes', label: '备注', example: '' }
]

/** @param {any} raw */
function normalizeCompAward(raw) {
  const out = normalizeStringRecord(raw)
  out.awardLevel = out.awardLevel || '校级'
  out.id = out.id || uid('caw')
  out.createdAt = out.createdAt || today()
  return out
}

/** @param {any} rec */
function validateCompAward(rec) {
  if (!String(rec.compName || '').trim()) return '没有赛事名称'
  if (!String(rec.date || '').trim()) return '没有获奖日期'
  if (!validDateString(rec.date)) return `日期「${rec.date}」格式不正确`
  if (!COMP_LEVELS.includes(rec.awardLevel)) return `获奖级别「${rec.awardLevel || '空'}」不认识`
  if (rec.awardGrade && !COMP_GRADES.includes(rec.awardGrade)) return `获奖等级「${rec.awardGrade}」不认识`
  if (rec.authorOrder && !AUTHOR_ORDERS.includes(rec.authorOrder)) return `作者次序「${rec.authorOrder}」不认识`
  return null
}

const COMP_WORK_ALIASES = {
  ...STUDENT_LINK_ALIASES,
  type: ['成果类型', '类型'],
  title: ['成果名称', '名称'],
  level: ['级别'],
  date: ['成果日期', '日期'],
  term: ['学期'],
  notes: ['备注', '说明']
}

const COMP_WORK_COLUMNS = [
  { key: 'studentNo', label: '学号', example: '2024001', required: true },
  { key: 'studentName', label: '姓名', example: '张三' },
  { key: 'type', label: '成果类型', example: '论文', required: true },
  { key: 'title', label: '成果名称', example: '某论文题目', required: true },
  { key: 'level', label: '级别', example: '校级' },
  { key: 'date', label: '成果日期', example: '2026-09-10', required: true },
  { key: 'term', label: '学期', example: '2025-2026学年第一学期' },
  { key: 'notes', label: '备注', example: '' }
]

/** @param {any} raw */
function normalizeCompWork(raw) {
  const out = normalizeStringRecord(raw)
  out.type = out.type || '论文'
  out.level = out.level || '校级'
  out.id = out.id || uid('cwk')
  out.createdAt = out.createdAt || today()
  return out
}

/** @param {any} rec */
function validateCompWork(rec) {
  if (!String(rec.title || '').trim()) return '没有成果名称'
  if (!String(rec.date || '').trim()) return '没有成果日期'
  if (!validDateString(rec.date)) return `日期「${rec.date}」格式不正确`
  if (!COMP_WORK_TYPES.includes(rec.type)) return `成果类型「${rec.type || '空'}」不认识`
  if (rec.level && !COMP_LEVELS.includes(rec.level)) return `级别「${rec.level}」不认识`
  return null
}

export const DATA_SHEETS = {
  students: {
    collection: 'students',
    label: '学生名单',
    /** 班委端把名单锁定到当前工作区；辅导员端返回空串，保持自由导入。 */
    classLockedTo: (/** @type {any} */ store) => cadreWorkspaceClassName(store.settings),
    /** 导入用的列 → 字段。学生的同义词表就是全站那一份（40+ 字段） */
    aliases: SYNONYMS,
    /**
     * 认同一条记录：
     *   · 主键 = 学号（有学号就按学号认，学号是唯一不会变的东西）
     *   · 学号为空时退回「姓名 + 班级」（见 importRows.js 顶部那段解释）
     * 判据是"**至少**有一个主键字段非空"（默认 keyAny 语义）。
     */
    key: ['studentNo'],
    keyAlt: ['name', 'class'],
    /** 学生对象的唯一构造口（启动读备份 / 导入 / 表单新增都走它），这里复用，不另写一套 */
    normalize: normalizeStudent,
    idPrefix: 'stu',
    /** 名单里认不出的列，允许当场批成自定义字段（批次 B，见 utils/studentCustomFields.js） */
    allowNewFields: true,
    template: STUDENT_TEMPLATE,
    templateSensitive: STUDENT_TEMPLATE_SENSITIVE,
    export: STUDENT_EXPORT,
    exportSensitive: STUDENT_EXPORT_SENSITIVE,
    /** 字段定义：学生不是 RECORD_EDITOR_FIELDS 的域（它不是"挂在学生上的记录"） */
    fields: null
  },

  talks: {
    collection: 'talks',
    label: '谈话记录',
    fields: RECORD_EDITOR_FIELDS.talks.fields,
    aliases: TALK_ALIASES,
    student: true,
    /** 一条谈话 = 谁 + 哪天 + 什么主题；三样都非空才算完整一条 */
    key: ['studentName', 'date', 'topic'],
    keyAll: true,
    normalize: normalizeTalkImport,
    validate: validateTalk,
    idPrefix: 'talk',
    template: TALK_COLUMNS,
    templateSensitive: [],
    export: TALK_COLUMNS,
    exportSensitive: []
  },

  attendance: {
    collection: 'attendance',
    label: '考勤记录',
    fields: RECORD_EDITOR_FIELDS.attendance.fields,
    aliases: ATTENDANCE_ALIASES,
    student: true,
    /** 一条考勤 = 谁 + 哪天开始 + 第几节开始 + 什么类型 */
    key: ['studentName', 'startDate', 'startPeriod', 'type'],
    keyAll: true,
    normalize: normalizeAttendance,
    validate: validateAttendance,
    idPrefix: 'att',
    template: ATTENDANCE_COLUMNS,
    templateSensitive: [],
    export: ATTENDANCE_COLUMNS,
    exportSensitive: []
  },

  discipline: {
    collection: 'discipline',
    label: '处分记录',
    fields: RECORD_EDITOR_FIELDS.discipline.fields,
    aliases: DISCIPLINE_ALIASES,
    student: true,
    /** 一条处分 = 谁 + 哪天 + 什么处分类型 */
    key: ['studentName', 'date', 'type'],
    keyAll: true,
    normalize: normalizeDiscipline,
    validate: validateDiscipline,
    idPrefix: 'disc',
    template: DISCIPLINE_COLUMNS,
    templateSensitive: [],
    export: DISCIPLINE_COLUMNS,
    exportSensitive: []
  },

  courses: {
    collection: 'courses',
    label: '课程',
    fields: null,
    aliases: COURSE_ALIASES,
    key: ['code', 'term'],
    keyAll: true,
    keyAlt: ['name', 'term'],
    normalize: normalizeCourseRow,
    validate: validateCourseImport,
    idPrefix: 'course',
    template: [
      { key: 'code', label: '课程代码', example: 'MATH101' },
      { key: 'name', label: '课程名称', example: '高等数学', required: true },
      { key: 'term', label: '学期', example: '2025-2026学年第一学期', required: true },
      { key: 'classNames', label: '覆盖班级', example: '计算机1班、计算机2班' },
      { key: 'credit', label: '学分', example: '4', required: true },
      { key: 'assessmentMethod', label: '考核方式', example: ASSESSMENT_METHODS[0] },
      { key: 'usualWeight', label: '平时占比', example: '40' },
      { key: 'finalWeight', label: '期末占比', example: '60' },
      { key: 'fullScore', label: '满分', example: '100' },
      { key: 'notes', label: '备注', example: '' }
    ],
    templateSensitive: [],
    export: [
      { key: 'code', label: '课程代码' },
      { key: 'name', label: '课程名称' },
      { key: 'term', label: '学期' },
      { key: 'classNames', label: '覆盖班级' },
      { key: 'credit', label: '学分' },
      { key: 'assessmentMethod', label: '考核方式' },
      { key: 'usualWeight', label: '平时占比' },
      { key: 'finalWeight', label: '期末占比' },
      { key: 'fullScore', label: '满分' },
      { key: 'notes', label: '备注' }
    ],
    exportSensitive: []
  },

  scores: {
    collection: 'scores',
    label: '成绩',
    // 引用，不复制：编辑抽屉、AI schema、操作日志读的都是这一份
    fields: RECORD_EDITOR_FIELDS.scores.fields,
    aliases: SCORE_ALIASES,
    /**
     * 成绩挂在学生身上：导入时 **学号 或 姓名** 至少要有一个，且必须能在学生
     * 名单里找到（找不到就跳过并说明原因，不留下一条没有主人的成绩）。
     */
    student: true,
    /**
     * 一条成绩的唯一身份 = 谁 + 哪一科 + 哪次考试。三个都要有：
     * 只按"姓名 + 科目"认，期中期末两次成绩会互相覆盖；
     * 只按"姓名 + 考试"认，一次考试里几科会互相覆盖。
     * keyAll: true → 三个字段**都**非空才算一行（缺一个就不是一条完整成绩）。
     */
    key: ['studentName', 'subject', 'examName'],
    keyAll: true,
    normalize: normalizeScore,
    validate: validateScore,
    // 学期手动下拉选择，不从文件里猜、也不问「学期对应哪一列」：成绩表的学期往往
    // 藏在文件名/考试名称里，或干脆不写。这里与综测一致——导入前在下拉里选好学期
    // 再注进每一行；文件里自己写了学期且与所选不一致的行会提示丢弃。
    scope: [
      {
        key: 'term',
        label: '学期',
        required: false,
        options: (/** @type {any} */ store) => termOptions({
          extra: [...termsInUse('scores', store.scores), store.settings?.semesterLabel]
        }),
        default: (/** @type {any} */ store) => store.settings?.semesterLabel || ''
      }
    ],
    prepare: (/** @type {any} */ rows, /** @type {any} */ { store }) => prepareScoreCourseLinks(rows, store),
    /**
     * 成绩也认「宽表」形状：教务导出的期末成绩汇总表一行一个学生、多门课各占一列
     * （表头「机械原理[2]」，值是分数）。识别与转置见 utils/scoreWide.js，
     * 导入对话框据此在选完文件后直接转成"谁 + 科 + 分"的长表，再走同一套
     * 认人 / 预演 / 落库 / 撤销。认不出宽表时照旧走长表列映射，两条路并存。
     */
    wideShape: true,
    idPrefix: 'score',
    template: [
      { key: 'studentNo', label: '学号', example: '2024001', required: true },
      { key: 'studentName', label: '姓名', example: '张三' },
      { key: 'examName', label: '考试名称', example: '2024-2025学年第一学期期末考试', required: true },
      { key: 'term', label: '学期', example: '2024-2025学年第一学期' },
      { key: 'subject', label: '科目', example: '高等数学（一）', required: true },
      { key: 'courseCode', label: '课程代码', example: 'MATH101' },
      { key: 'score', label: '总评分数', example: '86' },
      { key: 'usualScore', label: '平时成绩', example: '84' },
      { key: 'finalScore', label: '期末成绩', example: '87' },
      { key: 'scoreMode', label: '计算方式', example: '自动' },
      { key: 'fullScore', label: '满分', example: '100' },
      { key: 'credit', label: '学分', example: '4' },
      { key: 'date', label: '日期', example: '2025-01-10' }
    ],
    templateSensitive: [],
    export: [
      { key: 'studentNo', label: '学号' },
      { key: 'studentName', label: '姓名' },
      { key: 'examName', label: '考试名称' },
      { key: 'term', label: '学期' },
      { key: 'subject', label: '科目' },
      { key: 'courseCode', label: '课程代码' },
      { key: 'score', label: '总评分数' },
      { key: 'usualScore', label: '平时成绩' },
      { key: 'finalScore', label: '期末成绩' },
      { key: 'scoreMode', label: '计算方式' },
      { key: 'fullScore', label: '满分' },
      { key: 'credit', label: '学分' },
      { key: 'date', label: '日期' },
      { key: 'notes', label: '备注' }
    ],
    exportSensitive: []
  },

  // Q-5：专业成绩池——跨班成绩，仅专业视图使用（复用批量导入中心）。
  // 不是学生档案成绩：文件里允许出现本班之外的学生，落独立集合 majorScores。
  majorScores: {
    collection: 'majorScores',
    label: '专业成绩',
    fields: null,
    aliases: SCORE_ALIASES,
    // 一条专业成绩的唯一身份 = 哪个班 + 谁 + 哪一科 + 哪个学期。
    key: ['className', 'studentNo', 'term', 'subject'],
    keyAll: true,
    idPrefix: 'major',
    template: [
      { key: 'major', label: '专业', example: '计算机科学与技术' },
      { key: 'className', label: '班级', example: '计算机1班', required: true },
      { key: 'studentNo', label: '学号', example: '2024001', required: true },
      { key: 'studentName', label: '姓名', example: '张三' },
      { key: 'term', label: '学期', example: '2024-2025学年第一学期', required: true },
      { key: 'subject', label: '科目', example: '高等数学（一）', required: true },
      { key: 'score', label: '分数', example: '86' },
      { key: 'fullScore', label: '满分', example: '100' },
      { key: 'notes', label: '备注' }
    ],
    templateSensitive: [],
    export: [
      { key: 'major', label: '专业' },
      { key: 'className', label: '班级' },
      { key: 'studentNo', label: '学号' },
      { key: 'studentName', label: '姓名' },
      { key: 'term', label: '学期' },
      { key: 'subject', label: '科目' },
      { key: 'score', label: '分数' },
      { key: 'fullScore', label: '满分' },
      { key: 'notes', label: '备注' }
    ],
    exportSensitive: []
  },

  timetable: {
    collection: 'timetable',
    label: '课表',
    // 课表不是 RECORD_EDITOR_FIELDS 的域（它的表单在课表页自己手里，见 Timetable.vue）：
    // 字段的中文名由下面那 9 列给出，`sheetAliases` / `sheetFieldOptions` 都读它。
    fields: null,
    aliases: LESSON_ALIASES,
    /**
     * 一格课表的身份 = **哪个班的哪一节**。
     *
     * `term` **故意不在身份里**：批次 4 之前录的课表没有这个字段（老数据的学期
     * 靠 `utils/term.js` 读时回落，设置里填了什么就算什么）。身份里带上 term，
     * 同一格的老记录与新记录就会**认成两条** —— 导一次课表，班里凭空多出一倍课。
     * 那么"别学期的课不能被这次覆盖"由什么保证？由**范围**（`inScope`，见
     * utils/importScope.js）保证：参与认人的老记录只有"本班 + 本次选的那个学期"，
     * 别学期的课根本不在这场导入的视野里。
     */
    key: ['className', 'dayOfWeek', 'period'],
    keyAll: true,
    normalize: normalizeLesson,
    validate: validateLesson,
    warn: warnLesson,
    idPrefix: 'tt',
    /**
     * 下载模板 = **7 列 × 第 1~10 节的整块网格**（`utils/scheduleGrid.js`）。
     * 课表本来就是网格：教务系统导出的是网格、班干部抄的是网格，
     * 让人先手工拆成 50 行长表再导入，等于把最易错的一步留给用户。
     */
    gridTemplate: buildScheduleGrid,
    gridNote: '模板是一张 7 列（周一~周日）× 第 1~10 节的网格：把课一格一格填进去（每格「课程名」，'
      + '或「课程名|教师|地点|周次」）。空着的格子不会导入，也不会删掉已有的课。',
    emptyHint: '这份文件里没有一个格子填了课。照着「下载导入模板」的那张网格把课填进去，再导一次。',
    /**
     * 长表那 9 列（导出的也是这一份，见下面 export）。网格里没有班级与学期，
     * 它们由对话框**先选**好再注进每一行（`scope`）。
     */
    template: LESSON_COLUMNS,
    templateSensitive: [],
    export: LESSON_COLUMNS,
    exportSensitive: [],
    /**
     * 这次导入覆盖哪一块：哪个班 + 哪个学期。两个都必填 ——
     * 一格课表的"身份"里没有学期（见上面 `key` 那段），全靠它把范围圈住。
     */
    scope: [
      {
        key: 'className',
        label: '班级',
        required: true,
        // 班委端单班工作区：候选只有绑定班（与页面下拉同一份口径 utils/workspaceContext）
        options: (/** @type {any} */ store) => classScopeOptions(store),
        // 单班锁定：值由工作区上下文给，导入界面不提供班级选择。
        // 辅导员端没有 cadreWorkspace 设置，返回空串 —— 照旧手选。
        lockedTo: (/** @type {any} */ store) => cadreWorkspaceClassName(store.settings)
      },
      {
        key: 'term',
        label: '学期',
        required: true,
        options: (/** @type {any} */ store) => termOptions({
          extra: [...termsInUse('timetable', store.timetable), store.settings?.semesterLabel]
        }),
        // 打开对话框先填上设置里的当前学期：覆盖范围那句话就摆在旁边，选错了看得见；
        // 不预填的话，每导一次都要在下拉里翻一遍"本学期是哪一个"。
        default: (/** @type {any} */ store) => store.settings?.semesterLabel || '',
        // 老课表没有 term：设置里填了当前学期就跟着它，没填就跟着这次选的那学期走。
        // 口径与页面上显示的一致（utils/term.js 的 currentTermOf）——
        // 页面上算作哪一学期，这里就按哪一学期圈进范围。
        effective: (/** @type {any} */ record, /** @type {any} */ store, /** @type {any} */ values) => store.settings?.semesterLabel || values?.term || ''
      }
    ],
    /**
     * 范围那一步的两句话。**放在声明里而不是对话框里**：这两句原本写死在
     * ImportDialog 的模板里，句句都是"课表"的措辞（「空着的格子」），
     * 心理摸排一接进来就会看着不对。话是跟着表走的，就跟列一样。
     *
     * 都不写 Markdown 记号：模板原样输出（见 psych 那两行同样的提醒）。
     */
    scopeLead: '先定下这次导的是哪一块：课表的文件里没有「哪个班、哪一学期」，'
      + '它们由你在这里选 —— 这次导入只会动到这一块里的老记录。',
    scopeTail: '对得上的会被这次导入替换（导错了可以整体撤销），'
      + '空着的格子不会删掉已经录好的课。'
  },

  psych: {
    collection: 'psych',
    label: '心理摸排',
    // 引用，不复制：编辑抽屉 / AI schema / 操作日志读的都是这一份
    fields: RECORD_EDITOR_FIELDS.psych.fields,
    aliases: PSYCH_ALIASES,
    /**
     * 一条心理记录的身份 = **谁**（姓名）。
     *
     * 为什么不带期次：记录上根本没有这一栏（批次 4 的纪律 —— 加字段靠读时回落，
     * 不另造"批次"概念）。带上期次，同一批老记录（没有 period）与新记录就会
     * 认成两条，导一次名单，每个铺过底的学生都多出一条。
     * 那么"别期的记录不能被这次覆盖"由什么保证？由**范围**（`inScope`）保证：
     * 参与认人的老记录只有"本次选的那一期"，别的期的记录根本不在视野里。
     * 与课表的学期是同一个手法（见上面 timetable 的 key 那段）。
     */
    key: ['studentName'],
    /** 行里的"谁"必须在学生名单里对得上人；对不上整行跳过并说明原因 */
    student: true,
    normalize: normalizePsych,
    validate: validatePsych,
    idPrefix: 'psych',
    template: PSYCH_COLUMNS,
    templateSensitive: [],
    export: PSYCH_COLUMNS,
    exportSensitive: [],
    roster: PSYCH_ROSTER,
    /**
     * 名单类文件里"这一行什么都没填"是**常态**（发下去 300 行、收回 40 条），
     * 那不是错误 —— 数进"跳过 N 行"会让用户以为文件坏了（见 utils/importRows.js）。
     * 判据只看要人填的那几列：预填的学号/姓名/班级/日期不算内容。
     */
    isBlank: (/** @type {any} */ raw) => PSYCH_ROSTER.content.every((/** @type {any} */ k) => !String(raw?.[k] ?? '').trim()),
    emptyHint: '这份名单里一行摸排内容都没填（名单上预填的学号/姓名/班级/日期不算）。'
      + '一份都没收上来的话就不用导入了 —— 名单随时可以再导一份。',
    /**
     * 这次导入覆盖哪一期。**必填** —— 心理记录的身份里没有期次（见上面 key），
     * 全靠它把范围圈住，否则一份回收表会把上个月的摸排覆盖掉。
     */
    scope: [
      {
        key: 'period',
        label: '摸排期次',
        required: true,
        // 值是期次的**键**（'2026-10'），显示时转成名（「2026年10月」）：
        // 与课表的学期同一个路子（值机器用、显示转一道），
        // 转的那一下由 `format` 声明，三处（下拉、范围那句话、冲突提示）共用。
        options: (/** @type {any} */ store) => periodKeys(store.settings, (store.psych || []).map((/** @type {any} */ r) => r.date)),
        // 默认值必须是**键**（与 options 里的值同一套），显示才走 format：
        // 这里要是给显示名，「2026年10月」在下拉里根本不是一个选项，默认等于没选。
        default: (/** @type {any} */ store) => currentPeriod(store.settings),
        // 老记录没有期次这一栏：由**摸排日期**算出来，与页面上显示的逐字一致
        // （utils/psychPeriod.js 的 periodKeyOf）—— 返回的是键，不是显示名，
        // 否则 scopeMatcher 拿显示名去比键，一条老记录都圈不进来。
        effective: (/** @type {any} */ record, /** @type {any} */ store) => periodKeyOf(record, store?.settings),
        format: (/** @type {any} */ v, /** @type {any} */ store) => periodLabel(v, psychGranularity(store?.settings))
      }
    ],
    // 这两句是**给用户看的话**，会原样印在对话框里：不要写 Markdown 记号
    // （模板不做 Markdown 渲染，`**` 会原样显示出来）。
    scopeLead: '先定下这次收的是哪一期的表：回收上来的名单只会动到这一期里已有的记录 ——'
      + '别的期的摸排记录不受影响。',
    scopeTail: '名单里没填内容的行（发下去时的空行）不会导入，已经录好的记录也不会被删掉。',
    rosterNote: '这份名单里已经填好学号、姓名、班级和摸排日期，把表发下去，谁填了就在谁的后面'
      + '那几列里写；一行都没填的同学留空就行 —— 空行不会被当成摸排。'
  },

  zongce: {
    collection: 'zongce',
    label: '综测成绩',
    fields: RECORD_EDITOR_FIELDS.zongce.fields,
    aliases: ZONGCE_ALIASES,
    student: true,
    // 需求三：以已导入学生名单为准，不产生无主人记录。名单里对不上的人，逐行在
    // 导入预览里显示为跳过（学号/姓名查无此人、同名请改用学号），而不是静默落一条
    // 没有主人的综测记录（旧 allowOrphanWhenClassed 会留下"名单里查无此人"的孤儿）。
    // 「只上传了某班综测、还没建名单」的场景由导入侧"名单为空请先补名单"提示承接。
    key: ['studentName', 'term'],
    keyAll: true,
    normalize: normalizeZongce,
    validate: validateZongce,
    idPrefix: 'zc',
    template: ZONGCE_COLUMNS,
    templateSensitive: [],
    export: ZONGCE_COLUMNS,
    exportSensitive: [],
    /**
     * 学期**手动填写**，不从文件里猜：测评单的「学期」常叫成「测评学年/学年」或干脆
     * 不写，死认文件里的学期列会让整份表认不出。这里与课表的做法一致 —— 导入前
     * 先选好「学期」，再注进每一行；文件里自己写了学期且与所选不一致的行会提示丢弃。
     * 记录身份仍含 term（一个学生 × 一个学期 = 一条综测），由 scope 注入后照常归档。
     */
    scope: [
      {
        key: 'term',
        label: '学期',
        required: true,
        options: (/** @type {any} */ store) => termOptions({
          extra: [...termsInUse('zongce', store.zongce), store.settings?.semesterLabel]
        }),
        default: (/** @type {any} */ store) => store.settings?.semesterLabel || ''
      }
    ]
  },

  // 专业综测池——跨班综测成绩（第二批）：与 majorScores 对称，文件里可出现多个班的学生，
  // 落独立集合 majorZongce。字段复用 zongce（total + 三大类/六维），另加 className/major 用于
  // 按班级归档。身份 = 班级 + 学号 + 学期（一个学生一个学期一条专业综测）。
  majorZongce: {
    collection: 'majorZongce',
    label: '专业综测成绩',
    fields: null,
    // 专业综测跨班：加 className/class 别名识别「班级」列（zongce 单班不需要）。
    aliases: { ...ZONGCE_ALIASES, className: ['班级', '所在班级', '班', 'class', 'className'], class: ['班级', '所在班级'] },
    key: ['className', 'studentNo', 'term'],
    keyAll: true,
    // 复用 zongce 的归一/校验（total/term/维度数字 + 总分上限），身份由上面 key 保证。
    normalize: normalizeZongce,
    validate: validateZongce,
    idPrefix: 'mjz',
    // 注意：**不能**设 student:true —— 那会在认人后删掉 studentNo（"学号只用来认人"），
    // 而本表主键就含 studentNo，删了签名就落空（"缺少 班级/学号/学期，归档不了"）。
    // 与 majorScores 一致：跨班池自己按 key 归档；与名单的匹配在 AI 导入层先做（mjz.match）。
    template: [
      { key: 'major', label: '专业', example: '计算机科学与技术' },
      { key: 'className', label: '班级', example: '计算机1班', required: true },
      { key: 'studentNo', label: '学号', example: '2024001', required: true },
      { key: 'studentName', label: '姓名', example: '张三' },
      { key: 'term', label: '学期', example: '2025-2026学年第一学期', required: true },
      { key: 'total', label: '总分', example: '86', required: true },
      { key: 'grade', label: '等级', example: '良好' },
      { key: 'rank', label: '排名', example: '3' },
      ...ZONGCE_CATEGORY_FIELDS.map((/** @type {any} */ d) => ({ key: d.key, label: d.label, example: '', required: false })),
      ...ZONGCE_DIMENSIONS.map((/** @type {any} */ d) => ({ key: d.key, label: d.label, example: '', required: false })),
      { key: 'notes', label: '备注', example: '' }
    ],
    templateSensitive: [],
    export: [
      { key: 'major', label: '专业' },
      { key: 'className', label: '班级' },
      { key: 'studentNo', label: '学号' },
      { key: 'studentName', label: '姓名' },
      { key: 'term', label: '学期' },
      { key: 'total', label: '总分' },
      { key: 'grade', label: '等级' },
      { key: 'rank', label: '排名' },
      ...ZONGCE_CATEGORY_FIELDS.map((/** @type {any} */ d) => ({ key: d.key, label: d.label })),
      ...ZONGCE_DIMENSIONS.map((/** @type {any} */ d) => ({ key: d.key, label: d.label })),
      { key: 'notes', label: '备注' }
    ],
    exportSensitive: []
  },

  finance: {
    collection: 'finance',
    label: '家庭困难',
    fields: RECORD_EDITOR_FIELDS.finance.fields,
    aliases: FINANCE_ALIASES,
    student: true,
    key: ['studentName', 'date', 'type'],
    keyAll: true,
    normalize: normalizeFinance,
    validate: validateFinance,
    idPrefix: 'fin',
    template: FINANCE_COLUMNS,
    templateSensitive: [],
    export: FINANCE_COLUMNS,
    exportSensitive: []
  },

  honor: {
    collection: 'honor',
    label: '获奖荣誉',
    fields: RECORD_EDITOR_FIELDS.honor.fields,
    aliases: HONOR_ALIASES,
    student: true,
    key: ['studentName', 'date', 'title'],
    keyAll: true,
    normalize: normalizeHonor,
    validate: validateHonor,
    idPrefix: 'hon',
    template: HONOR_COLUMNS,
    templateSensitive: [],
    export: HONOR_COLUMNS,
    exportSensitive: []
  },

  comp: {
    collection: 'comp',
    label: '科创赛事',
    fields: null,
    aliases: COMP_ALIASES,
    key: ['name', 'date'],
    keyAll: true,
    normalize: normalizeComp,
    validate: validateComp,
    idPrefix: 'comp',
    template: COMP_COLUMNS,
    templateSensitive: [],
    export: COMP_COLUMNS,
    exportSensitive: []
  },

  comp_awards: {
    collection: 'comp_awards',
    label: '科创获奖',
    fields: RECORD_EDITOR_FIELDS.compAwards.fields,
    aliases: COMP_AWARD_ALIASES,
    student: true,
    key: ['studentName', 'compName', 'awardLevel', 'date'],
    keyAll: true,
    normalize: normalizeCompAward,
    validate: validateCompAward,
    idPrefix: 'caw',
    template: COMP_AWARD_COLUMNS,
    templateSensitive: [],
    export: COMP_AWARD_COLUMNS,
    exportSensitive: []
  },

  ...EXTRA_SHEETS,

  comp_works: {
    collection: 'comp_works',
    label: '科创成果',
    fields: RECORD_EDITOR_FIELDS.compWorks.fields,
    aliases: COMP_WORK_ALIASES,
    student: true,
    key: ['studentName', 'title', 'date'],
    keyAll: true,
    normalize: normalizeCompWork,
    validate: validateCompWork,
    idPrefix: 'cwk',
    template: COMP_WORK_COLUMNS,
    templateSensitive: [],
    export: COMP_WORK_COLUMNS,
    exportSensitive: []
  }
}

/** 按集合名取声明；没有声明返回 null（调用方据此说"这个栏目还不支持导入"） */
/** @param {any} collection */
export function getSheet(collection) {
  return Object.values(DATA_SHEETS).find(s => s.collection === collection) || null
}

/**
 * 一张表最终生效的列名映射。
 *
 * 两条来源，后者补充前者：
 *   ① 声明自己的 aliases（学生那张就是全站的 SYNONYMS）；
 *   ② 每个字段在 `fields` / `template` / `export` 里的 label（「科目」「满分」…）。
 *
 * ② 是"模板表头一定认得出来"的保证：模板是我们自己生成的，它的表头必须能被
 * 自己的导入认出来，否则用户"下载模板 → 填好 → 导入"会一行都认不出。
 * （学生名单当年就吃过这个亏 —— 导出一定会写「备注」，导入侧却没有任何字段认它。）
 *
 * **不把学生那 40 个同义词无差别灌给每张表**：成绩表认了「学分」，学生的
 * `credits` 同义词里也有「学分」；两张表混在一起时，一条成绩的学分列会同时
 * 命中 `credit` 与 `credits`，取哪个就取决于字典的书写顺序了 —— 那正是
 * matchIn 用"最长同义词"想避免的那类不确定。
 */
/** @param {any} sheet */
export function sheetAliases(sheet) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const [k, list] of Object.entries(sheet.aliases || {})) out[k] = [...list]

  const add = (/** @type {any} */ key, /** @type {any} */ label) => {
    if (!key || !label) return
    out[key] = [...new Set([...(out[key] || []), stripMark(label)])]
  }
  for (const f of sheet.fields || []) add(f.key, f.label)
  for (const f of [...(sheet.template || []), ...(sheet.export || [])]) add(f.key, f.label)
  return out
}

/**
 * 同义词表里没有模板/导出中文名的键 → 下拉里会直接显示英文 key
 * （qq、nation、birthday… 用户看不懂）。这里给它们统一补中文标签。
 * 只补「没有其它地方给中文名」的键；有 template/export label 的不需要。
 */
/** @type {Record<string, string>} */
const FIELD_LABELS = {
  birthday: '出生日期',
  nation: '民族',
  qq: 'QQ号',
  grade: '年级',
  level: '培养层次',
  eduYears: '学制',
  enrollDate: '入学日期',
  graduationDate: '毕业日期',
  graduateSchool: '毕业学校',
  counselorName: '辅导员',
  dormBuilding: '宿舍楼',
  politicalStatus: '政治面貌',
  joinDate: '入党/入团日期',
  academicScore: '学业成绩',
  credits: '学分',
  classRank: '班级排名'
}

/**
 * 这张表能落到哪些字段上（给导入对话框的"这一列其实是……"下拉用）。
 *
 * 带中文名的排前面 —— 用户认得的是「户口所在地」，不是 `hukouLocation`。
 * 同义词表里那些没在模板/导出里露过面的键（`qq`、`nation`…）也要留着：
 * 教务系统导出的名单里确实会带「民族」，认不出来的话只能整列丢掉。
 */
/** @param {any} sheet */
export function sheetFieldOptions(sheet) {
  /** @type {Record<string, string>} */
  const labels = {}
  const put = (/** @type {any} */ key, /** @type {any} */ label) => { if (key && !labels[key]) labels[key] = stripMark(label || key) }
  for (const f of sheet.fields || []) put(f.key, f.label)
  for (const f of sheet.template || []) put(f.key, f.label)
  for (const f of sheet.export || []) put(f.key, f.label)
  for (const key of Object.keys(sheet.aliases || {})) put(key, FIELD_LABELS[key] || key)

  return Object.entries(labels)
    .map(([key, label]) => ({ key, label, named: label !== key }))
    .sort((a, b) => (a.named === b.named ? 0 : a.named ? -1 : 1))
    .map(({ key, label }) => ({ key, label }))
}

/** 「身份证号【敏感】」→「身份证号」：表头里的方括号是给我们自己看的提示，不是列名的一部分 */
/** @param {any} label */
function stripMark(label) {
  return String(label).replace(/【[^】]*】/g, '').trim()
}

/**
 * 生成导入模板 CSV。
 *
 * 输出的字节必须与旧版 `importer.generateTemplate` 完全一致（表头顺序、示例值、
 * 开头的 BOM），因为它是用户手上已有的那份模板；tests/importer.test.js 里
 * 「模板能被自己解析」那条就是拿生成结果再导一遍。
 *
 * 课表那张是例外：它的模板是**整块网格**（`gridTemplate`，见 utils/scheduleGrid.js），
 * 由那个模块自己生成 —— 这里只认这个函数引用，不在两处各拼一遍表头。
 */
/**
 * @param {any} sheet
 * @param {any} includeSensitive
 */
export function buildTemplate(sheet, includeSensitive = false) {
  if (typeof sheet.gridTemplate === 'function') return sheet.gridTemplate()
  const extra = includeSensitive ? (sheet.templateSensitive || []) : []
  const fields = [...(sheet.template || []), ...extra]
  const header = fields.map(f => f.label).join(',')
  const example = fields.map(f => f.example ?? '').join(',')
  return '﻿' + header + '\n' + example
}

/** 导出为 CSV。引号规则与原 exportStudentsCsv 一致：含逗号/引号/换行才加引号 */
/**
 * @param {any} sheet
 * @param {any} records
 * @param {any} includeSensitive
 * @param {any[]} extraColumns
 */
export function buildExport(sheet, records, includeSensitive = false, extraColumns = []) {
  const extra = includeSensitive ? (sheet.exportSensitive || []) : []
  const fields = [...(sheet.export || []), ...(extraColumns || []), ...extra]
  const header = fields.map(f => f.label).join(',')
  const rows = (records || []).map((/** @type {any} */ r) => fields.map(f => csvCell(r[f.key])).join(','))
  return '﻿' + header + '\n' + rows.join('\n')
}

/**
 * 「待摸排名单」——**不是空模板**，是一份按学生名单预填好的回收表。
 *
 * 与 `buildTemplate` 的两点不同都是刻意的：
 *   · **没有示例行**（示例行在这份表上毫无意义：它是人手一份填回来的）
 *   · **预填**学号/姓名/班级（班干部不用抄 300 个学号，也就不会抄错），
 *     日期预填成这一期的第一天 —— 期次那一栏是导入时选的，表里不出现
 *
 * 隐私上的硬约束（`tests/psychRoster.test.js` 钉住）：这张表**只出 roster.columns
 * 那几列**，不带任何其它敏感列 —— 电话、身份证号、家庭情况一概不出现。
 * 一份会发到学生手上的表，多一列就是把学生的隐私多交出去一份。
 *
 * @param {any} sheet 声明（必须有 `roster`）
 * @param {any[]} students 预填的那批学生
 * @param {{dateValue?: string}} [options] 日期列预填的值（这一期的第一天）
 */
export function buildRoster(sheet, students, { dateValue = '' } = {}) {
  const roster = sheet?.roster
  if (!roster) return ''
  const header = roster.columns.map((/** @type {any} */ c) => csvCell(c.label)).join(',')
  const rows = (students || []).map((/** @type {any} */ s) => roster.columns.map((/** @type {any} */ c) => {
    const prop = roster.fromStudent?.[c.key]
    const value = prop ? s?.[prop] : (c.key === roster.dateKey ? dateValue : '')
    return csvCell(value)
  }).join(','))
  return '﻿' + header + '\n' + rows.join('\n')
}

/**
 * 一个单元格：含逗号/引号/换行才加引号。模板、导出、名单三处共用这一份。
 *
 * ⚠️ 以 `=` `+` `-` `@`（去空白之后）开头的值要**前置一个单引号**并加引号，
 * 否则 Excel / WPS 打开这份 CSV 时会把它当**公式执行**（审计 U8）。
 * 与 exportSheets.js 的 csvEscape 是同一条规矩 —— 那边是"导出表格"，
 * 这边是"下载模板 / 名单"，两条路都会产出被 Excel 打开的文件。
 */
/** @param {any} v */
function csvCell(v) {
  const raw = String(v ?? '')
  const dangerous = /^[=+\-@]/.test(raw.trimStart())
  const s = (dangerous ? "'" + raw : raw).replace(/"/g, '""')
  return s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r') || dangerous
    ? `"${s}"`
    : s
}
