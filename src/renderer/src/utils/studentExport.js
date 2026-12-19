/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


/**
 * 单学生档案导出。
 *
 * 档案是学生数据的唯一聚合出口，这里提供两种导出形态：
 *  - **Markdown**：人类可读的档案文本，可打印、可归档。
 *  - **JSON**：结构化全量数据，可再导入、可交接。
 *
 * 输入统一用 `buildStudentProfile` 的产物，保证导出的和抽屉里看到的是同一份。
 */

import { RECORD_SECTIONS } from './studentProfile'
// 演示模式脱敏（第 6 期）：导出物是**离开这台机器**的东西之一，演示模式下必须打码。
// 规则收在 demoMask 一处，打印与 AI 正文也调它 —— 一处漏掉就等于没做。
import { maskDeepForDemo, withDemoNote, maskNameForDemo } from './demoMask'

/**
 * 导出这一层读到的两个形状（只列它真正会读的字段）。
 * @typedef {{name?:string, studentNo?:string, class?:string, major?:string, gender?:string,
 *   status?:string, phone?:string, idCard?:string, homeAddr?:string, notes?:string}} ExportStudent
 * @typedef {{basics?:any[], household?:any[], contact?:any[],
 *   family?:{count?:string, members?:any[]},
 *   academics?:{summary?:{avg?:number|null, passRate?:number, gpa?:number|null, failingCount?:number},
 *     scores?:any[], zongce?:any[]},
 *   records?:any, counts?:any}} StudentProfileExport
 * @typedef {{demo?:boolean}} ExportOpts demo=true 时先整棵打码（演示模式）
 */

/** @type {Record<string, any>} */
const RECORD_LABELS = {}
for (const s of RECORD_SECTIONS) RECORD_LABELS[s.key] = s.label

/**
 * 文件名里不能出现的字符。
 *
 * Windows 禁止 `/ \ : * ? " < > |`，另外换行、制表会直接让下载失败或
 * 被浏览器静默截断成一个奇怪的名字。学生姓名是从花名册里来的自由文本，
 * 我们不能假设它一定干净 —— 学生档案抽屉里「导出档案」本该是个不会有
 * 意外的按钮。
 */
const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g

/** 把任意文本洗成一段能当文件名用的字符串。 */
/** @param {any} raw */
export function safeFilename(raw, fallback = 'student') {
  const cleaned = String(raw ?? '')
    .replace(ILLEGAL_FILENAME_CHARS, '_')
    .replace(/\s+/g, ' ')
    .trim()
    // Windows 里文件名不能以点或空格结尾（"张三." 会被系统悄悄改名）
    .replace(/[. ]+$/, '')
  // 全是非法字符时上面会洗成一片下划线，仍然可用；只有彻底空掉才兜底。
  return cleaned || fallback
}

/** 下载一个文件到本地。 */
/**
 * @param {any} filename
 * @param {any} content
 * @param {any} mime
 */
export function downloadFile(filename, content, mime = 'text/plain') {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * 把档案对象渲染成 Markdown 文本。
 *
 * ⚠️ 三个参数就写三条 `@param`：只写一条时 TS 会把它当成**第一个**参数的说明，
 * 于是 `opts` 报「没有这个参数」（报错看着像 opts 写错，其实是少了一行）。
 *
 * @param {ExportStudent} student
 * @param {StudentProfileExport} profile buildStudentProfile 的产物
 * @param {ExportOpts} [opts]
 */
export function buildStudentMarkdown(student, profile, { demo = false } = {}) {
  if (demo) {
    student = maskDeepForDemo(student)
    profile = maskDeepForDemo(profile)
  }
  const lines = []
  const section = (/** @type {any} */ title) => { lines.push('', `## ${title}`, '') }

  lines.push(`# 学生档案 · ${student.name || ''}`)
  lines.push('')
  lines.push(`> 生成时间：${new Date().toLocaleString('zh-CN')}`)
  lines.push('')

  const kv = (/** @type {any} */ pairs) => pairs.forEach((/** @type {any} */ p) => {
    if (p && p.value !== '') lines.push(`- **${p.label}**：${p.value}`)
  })

  section('学籍信息')
  kv(profile.basics)
  if (student.notes) { lines.push('- **备注**：' + student.notes) }

  section('户籍与住址')
  kv(profile.household)

  section('联系方式')
  kv(profile.contact)

  const fam = /** @type {any} */ (profile.family || { count: '', members: [] })
  if (fam.count || fam.members.length) {
    section('家庭情况')
    if (fam.count) lines.push(`- 家庭人数（含本人）：${fam.count}`)
    for (const m of fam.members) {
      const cells = []
      if (m.name) cells.push(m.name)
      if (m.phone) cells.push(`电话 ${m.phone}`)
      if (m.health) cells.push(`身体 ${m.health}`)
      if (m.job) cells.push(`工作 ${m.job}`)
      if (m.note && m.note !== '无') cells.push(`备注 ${m.note}`)
      lines.push(`- **${m.role || '成员'}**：${cells.length ? cells.join(' · ') : '（未登记）'}`)
    }
  }

  const ac = /** @type {any} */ (profile.academics)
  section('成绩分析')
  lines.push(`- 平均分：${ac.summary.avg == null ? '-' : ac.summary.avg.toFixed(1)}`)
  lines.push(`- 及格率：${ac.summary.passRate}%`)
  lines.push(`- GPA：${ac.summary.gpa == null ? '-' : ac.summary.gpa.toFixed(3)}（满绩点 4.0）`)
  lines.push(`- 不及格：${ac.summary.failingCount} 门`)
  if (ac.scores.length) {
    lines.push('', '| 科目 | 考试 | 日期 | 分数 |', '|---|---|---|---|')
    for (const s of ac.scores) {
      const full = parseFloat(s.fullScore ?? s.full_score) || 100
      lines.push(`| ${s.subject || s.course || '-'} | ${s.examName || '-'} | ${s.date || '-'} | ${s.score} / ${full} |`)
    }
    lines.push('')
  }

  // 综测成绩
  if (ac.zongce && ac.zongce.length) {
    lines.push('**综测成绩**', '')
    for (const z of ac.zongce) {
      const cat = [
        ['基本素质', z.basicScore], ['学业学术', z.academicScore], ['实践能力', z.practiceScore]
      ].filter((/** @type {any[]} */ [, v]) => v !== undefined && v !== null && v !== '')
      const dims = /** @type {any[]} */ ([
        ['思想品德', z.moral], ['学业水平', z.academic], ['体育健康', z.physical],
        ['美育素养', z.aesthetic], ['劳动实践', z.labor], ['创新实践', z.innovation]
      ].filter((/** @type {any[]} */ [, v]) => v !== undefined && v !== null && v !== ''))
      const scoreParts = cat.length ? cat : dims
      const dimText = scoreParts.length ? `（${scoreParts.map(([l, v]) => `${l} ${v}`).join('、')}）` : ''
      lines.push(`- **${z.term || '（未填学期）'}**：总分 ${z.total ?? '-'}${z.grade ? `，${z.grade}` : ''}${z.rank ? `，班级第 ${z.rank} 名` : ''}${dimText}`)
    }
    lines.push('')
  }

  // 各记录域
  const records = /** @type {any} */ (profile.records || {})
  for (const key of Object.keys(records)) {
    const list = records[key]
    const label = RECORD_LABELS[key] || key
    section(`${label}（${list.length} 条）`)
    if (!list.length) { lines.push('_无记录_'); continue }
    for (const rec of list) {
      const date = rec.date || rec.createdAt || rec.startDate || rec.signDate || ''
      const title = rec.topic || rec.type || rec.title || rec.status || rec.category || rec.subject || rec.position || rec.company || rec.address || ''
      lines.push(`- **${date || '无日期'}** ${title ? '· ' + title : ''}`)
    }
    lines.push('')
  }

  return demo ? withDemoNote(lines.join('\n')) : lines.join('\n')
}

/** 结构化全量 JSON（demo=true 时整棵打码）。
 * @param {any} student
 * @param {any} profile
 */
export function buildStudentJson(student, profile, { demo = false } = {}) {
  if (demo) {
    student = maskDeepForDemo(student)
    profile = maskDeepForDemo(profile)
  }
  return JSON.stringify({
    type: 'student-profile',
    exportedAt: new Date().toISOString(),
    student,
    basics: profile.basics,
    household: profile.household,
    contact: profile.contact,
    family: profile.family || { count: '', members: [] },
    academics: profile.academics,
    records: profile.records,
    counts: profile.counts
  }, null, 2)
}

/** 一次性导出该学生（Markdown + JSON 两个文件）。
 * @param {any} student
 * @param {any} profile
 */
export function exportStudentArchive(student, profile, { demo = false } = {}) {
  // 姓名可能含 / \ : * ? " < > | 或换行，洗一遍再拼文件名，否则下载失败或被
  // 静默替换成别的名字。学生编号兜底，再不行用 student。
  //
  // 演示模式下**文件名也要打码** —— 文件名本身就是一条姓名信息，
  // 而且它会留在下载记录与屏幕共享的标题栏里。
  const raw = demo ? maskNameForDemo(student.name) : (student.name || student.studentNo)
  const name = safeFilename(raw)
  downloadFile(`${name}-档案.md`, buildStudentMarkdown(student, profile, { demo }), 'text/markdown')
  downloadFile(`${name}-档案.json`, buildStudentJson(student, profile, { demo }), 'application/json')
}
