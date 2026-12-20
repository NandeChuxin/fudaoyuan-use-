/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

/**
 * AI 文件导入的运行时服务：
 *   · 维护「待确认导入提案」队列（内存态，不落盘原始文件内容）；
 *   · 识别目标模块 → 生成预览计划（plan.js）；
 *   · 用户确认后：重新校验权限与计划 → 创建导入前恢复点 → 生成批量操作 →
 *     mutation.applyBatch 写入 → 记「导入」日志（含撤销台账）。
 *
 * 所有业务写入都走 store.mutations；AI 不会在确认前改任何数据。
 */

import { useAppStore } from '../../stores/appStore'
import { resolveClassScope, scopedStoreForAi } from '../../ai-core/classScope'
import { checkAiAccessForCollection } from '../../features/aiAccess'
import { getSheet } from '../../utils/dataSheets'
import { createImportRecoveryPoint } from '../../utils/importRecovery'
import { logChangeTo } from '../../utils/operationLog'
import { uid } from '../../utils/dates'
import { matchImportHeaderDetailed } from '../../utils/importAliases'
import { isElectron } from '../../utils/ebridge'
import { detectImportTarget, buildImportPlan, aiImportTargets } from './plan'
import { classifyPublicity } from '../recognition/publicityClassify'
import { asMajorZongceWide, parseMajorZongceWide, majorZongceStartYear, computeMajorZongceYear } from '../../utils/majorZongceWide'
import { detectTableClasses, managedClasses, classRangeDecision } from './classRange'
import { termOptions } from '../../utils/term'
import { importQueue as queue, nextImportId, isImportPending, expireOrphanImports, resetImportQueue } from './queue'

function normalizeTable(table) {
  const headers = Array.isArray(table && table.headers) ? table.headers.map((h) => String(h ?? '').trim()) : []
  const rows = Array.isArray(table && table.rows) ? table.rows : []
  const lines = Array.isArray(table && table.lines) ? table.lines : rows.map((_, i) => i + 2)
  return { headers, rows, lines }
}

/** JSON 文件是记录数组：转成和 CSV/Excel 一样的「表头 + 行」再走同一套映射。 */
export function tableFromObjects(objects) {
  const list = (Array.isArray(objects) ? objects : []).filter((o) => o && typeof o === 'object' && !Array.isArray(o))
  const headers = []
  const seen = new Set()
  for (const obj of list) {
    for (const key of Object.keys(obj)) {
      if (key === 'id' || key === 'createdAt' || key === 'revision') continue
      if (!seen.has(key)) {
        seen.add(key)
        headers.push(key)
      }
    }
  }
  const rows = list.map((obj) => headers.map((key) => {
    const v = obj[key]
    if (v == null) return ''
    if (Array.isArray(v)) return v.join('、')
    if (typeof v === 'object') {
      try { return JSON.stringify(v) } catch (_) { return '' }
    }
    return String(v)
  }))
  return { headers, rows, lines: rows.map((_, i) => i + 2) }
}

/**
 * 识别不出唯一业务模块时，让用户「选择导入模块」的确认问题（不再是静默存材料）。
 *
 * 候选顺序：识别到的高分局列前、其余可选业务模块补齐在后；至少给出全部可导入模块。
 * 用户选定后走 refineImportProposal 的 `collection` 答案重新整理，真正进入该模块导入。
 *
 * @param {string} fileName
 * @param {number} totalRows
 * @param {Array<{collection:string,label:string,score?:number}>} [hints] 识别到的高分候选
 * @returns {{kind:'questions', collection:'', label:string, title:string, fileName:string,
 *   summary:string, stats:object, questions:Array<object>, skippedRows:any[], failures:any[],
 *   warnings:any[], changes:any[]}}
 */
function targetSelectionDraft(fileName, totalRows, hints = []) {
  const ranked = (hints || []).map((h) => ({ collection: h.collection, label: h.label }))
  const seen = new Set(ranked.map((h) => h.collection))
  for (const t of aiImportTargets()) {
    if (seen.has(t.collection)) continue
    seen.add(t.collection)
    ranked.push(t)
  }
  const options = ranked.map((t) => ({ value: t.collection, label: t.label }))
  // 需求五.2：认不出业务模块时不再静默落材料，但保留「上传材料原样保存」作为可选项，
  // 让用户主动选「当材料存」也能走通（materials 不在 aiImportTargets 里，这里手动补一项）。
  options.push({ value: 'materials', label: '上传材料（原样保存）' })
  return {
    kind: 'questions',
    collection: '',
    label: '选择导入模块',
    title: '选择导入模块',
    fileName,
    summary: `已读取《${fileName}》共 ${totalRows} 行，但没能确定它属于哪个业务模块。请选择要导入到哪个模块（选定后才能生成预览并写库）；若只想保留原始内容，可选「上传材料（原样保存）」。`,
    stats: {
      totalRows, validRows: 0, added: 0, updated: 0, skipped: 0,
      failed: 0, duplicates: 0, unchanged: 0, warnings: 0, rooms: 0, students: 0
    },
    questions: [
      {
        key: 'collection',
        label: '导入到哪个模块？',
        type: 'select',
        options,
        value: ''
      }
    ],
    skippedRows: [],
    failures: [],
    warnings: [],
    changes: []
  }
}

/**
 * 专业/班级表格分不出「综测成绩」还是「学业成绩」时的二选一确认。
 *
 * 病根：旧逻辑只要文件名带「专业」就把整份表导进专业综测（majorZongce），
 * 于是「专业学业成绩表」也被导进综测。这里在真正执行前先问清楚，用户选了
 * 哪一类才落到对应的集合里（综测 → majorZongce/zongce，学业 → majorScores/scores），
 * 未选之前不生成任何落库计划（kind 是 questions，不是 ready）。
 *
 * @param {string} fileName
 * @param {number} totalRows
 * @param {Array<{collection:string,label?:string}>} candidates 检测出的候选（用于确定落哪个集合）
 */
function scoreTypeQuestionDraft(fileName, totalRows, candidates = []) {
  const names = new Set((candidates || []).map((c) => c.collection))
  // 综测一族与学业一族各自的落库集合：优先跨班（major*），没有才落单班（zongce/scores）。
  const zongceTarget = names.has('majorZongce') ? 'majorZongce' : 'zongce'
  const academicTarget = names.has('majorScores') ? 'majorScores' : 'scores'
  return {
    kind: 'questions',
    collection: '',
    label: '确认成绩类型',
    title: '这是一份综测成绩还是学业成绩？',
    fileName,
    summary: `已读取《${fileName}》共 ${totalRows} 行，但它既可能是综测成绩、也可能是学业成绩，仅凭列名分不出。请先确认本次导入的是哪一类，确认后才会按对应类型生成导入预览并写库 —— 未确认前不会导入任何数据。`,
    stats: {
      totalRows, validRows: 0, added: 0, updated: 0, skipped: 0,
      failed: 0, duplicates: 0, unchanged: 0, warnings: 0, rooms: 0, students: 0
    },
    questions: [
      {
        key: 'scoreType',
        label: '本次导入的是？',
        type: 'select',
        options: [
          { value: 'zongce', label: '综测成绩' },
          { value: 'academic', label: '学业成绩' }
        ],
        value: ''
      }
    ],
    skippedRows: [],
    failures: [],
    warnings: [],
    changes: [],
    // 供 refineImportProposal 回填到 entry.collection 的映射（两个候选集合）。
    scoreTypeMap: { zongce: zongceTarget, academic: academicTarget }
  }
}

/**
 * 公示/通知类文档命中「成绩/获奖/名单公示」时的二选一：提取成对应模块记录，还是原样存材料。
 * 不静默替用户决定——需求五.3 要求先问性质、再让用户选提取或原样保存。
 * @param {any} entry
 * @param {{kind:string, module:string, label:string}} pub classifyPublicity 的结果
 */
function publicityQuestionDraft(entry, pub) {
  const totalRows = (entry.table.rows || []).length
  return {
    kind: 'questions',
    collection: '',
    label: '确认公示类型',
    title: `这是「${pub.kind}」，要提取还是原样保存？`,
    fileName: entry.fileName,
    summary: `已读取《${entry.fileName}》，识别为「${pub.kind}」。请选择：提取成「${pub.label}」记录（可结构化导入），或作为「上传材料」原样保存。`,
    stats: emptyImportStats(totalRows),
    questions: [
      {
        key: 'publicity',
        label: '本次如何处理？',
        type: 'select',
        options: [
          { value: `extract:${pub.module}`, label: `提取成「${pub.label}」记录` },
          { value: 'material', label: '上传材料（原样保存）' }
        ],
        value: ''
      }
    ],
    skippedRows: [],
    failures: [],
    warnings: [],
    changes: []
  }
}

/**
 * 判断文件是否真的能对上某个业务模板：必填/主键列都要能在原始表头里指出来。
 * 这只是"是否明确匹配"的判断，不生成字段映射，也不改用户文件。
 */
function mapRowsToFieldKeys(sheet, table, settings) {
  const headers = Array.isArray(table?.headers) ? table.headers : []
  const fields = new Set()
  for (const header of headers) {
    const hit = matchImportHeaderDetailed(sheet, settings || {}, header)
    if (hit && hit.field) fields.add(hit.field)
  }
  const keyFields = [...(sheet.key || []), ...(sheet.keyAlt || [])]
  // 挂在学生身上的表（成绩/综测/考勤…）认人只靠「姓名」就够（prepareRow 会按
  // studentName 反查学生名单，唯一命中即认；学号是可选列）。template 里把「学号」
  // 标成 required 只是模板下载时的提示，不是这里判断「文件能不能导」的硬门槛 ——
  // 死认学号会让「只有姓名+学期+总分、没有学号列」的综测表被误判成不完整，
  // 然后静默降级成「上传材料」，成绩页自然一个字都看不到。
  const templateRequired = (sheet.template || [])
    .filter(f => f && f.required)
    .map(f => f.key)
    .filter(key => !(sheet.student && key === 'studentNo'))
  const requiredFields = (sheet.collection === 'dorm'
    ? ['room']
    : [
        ...keyFields,
        ...templateRequired
      ]).filter(Boolean)
  // 去重：studentName 可能同时出现在 key 与 template required 里。
  const uniqRequired = [...new Set(requiredFields)]
  const complete = uniqRequired.length ? uniqRequired.every(field => fields.has(field)) : fields.size > 0
  return { complete, fields }
}

function sheetLabelOf(collection) {
  if (collection === 'materials') return '上传材料'
  const sheet = getSheet(collection)
  return sheet ? sheet.label : collection
}

function permissionFor(collection) {
  // 统一能力权限表（2026-12 AI 权限模型）：集合 → 模块 → 角色/职务。
  // 与 accessControl 同源（ACCESS_MATRIX + COLLECTION_TO_MODULE + 角色/职务），
  // 增补「AI 能否导入」维度：普通学生只读、班干部按职务、辅导员全开。
  const gate = checkAiAccessForCollection(String(collection || ''), 'import')
  if (!gate.ok) {
    return { ok: false, reason: gate.reason || `当前身份没有「${sheetLabelOf(collection)}」的导入权限` }
  }
  return { ok: true }
}

/**
 * 专业综测（majorZongce）先要确定「本次导入哪些班」：弹出辅导员管理的所有班级
 * 做**多选**（专业综测可跨班，一份文件含多个班的学生）。选定后再按姓名匹配班级
 * 过滤导入。返回一个「多选」确认问题；选项来自 store 里所有班级名。
 * @param {any} store
 * @param {string} fileName
 * @param {number} totalRows
 */
function majorZongceClassQuestion(store, fileName, totalRows, opts = {}) {
  const classes = [...new Set((store.students || []).map((/** @type {any} */ s) => String(s.class || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
  const reason = String((opts && opts.reason) || '')
  const summary = '已识别为「专业综测成绩」（可跨班）。'
    + (reason ? `${reason}。` : '')
    + '请勾选本次要导入到哪些班级（文件中的学生按姓名匹配到对应班级，未勾选班级的学生不会被导入）。'
  return {
    kind: 'questions',
    collection: 'majorZongce',
    label: '专业综测成绩',
    title: '导入专业综测成绩',
    fileName,
    summary,
    stats: {
      totalRows, validRows: 0, added: 0, updated: 0, skipped: 0,
      failed: 0, duplicates: 0, unchanged: 0, warnings: 0, rooms: 0, students: 0
    },
    questions: [
      {
        key: 'classes',
        label: '本次导入的班级（可多选）',
        type: 'multiselect',
        multiple: true,
        options: classes.map((c) => ({ value: c, label: c })),
        value: (opts && Array.isArray(opts.preset) ? opts.preset : [])
      }
    ],
    skippedRows: [],
    failures: [],
    warnings: [],
    changes: []
  }
}

/**
 * 专业综测：按学生姓名/学号反查班级，为每行注入 className，并只保留勾选范围内的学生。
 *
 * 规则（对应需求三）：
 *   · 优先用学号查人，其次用姓名（同名唯一才认）；
 *   · 姓名在名单里同名多个（跨班同名）→ 无法确定班级，这行丢弃并说明（不猜）；
 *   · 未匹配到学生 / 匹配到的班级不在勾选范围 → 丢弃并说明；
 *   · 匹配到且班级在范围内 → 注入 className 保留。
 *
 * @param {any} table {headers, rows, lines}
 * @param {Set<string>} selected 勾选范围内的班级名
 * @param {any[]} students 学生名单
 * @returns {{headers:any[], rows:any[][], lines:number[]}}
 */
function injectMajorZongceClasses(table, selected, students) {
  const headers = (table.headers || []).map(String)
  const rows = table.rows || []
  const lines = table.lines || rows.map((_, i) => i + 2)
  // 找学号列 / 姓名列下标（宽容匹配常见叫法）
  const noIdx = headers.findIndex((h) => /学号|studentNo/i.test(h))
  const nameIdx = headers.findIndex((h) => /姓名|studentName|名字/i.test(h))
  const classIdx = headers.findIndex((h) => /班级|class/i.test(h))
  const hasClassColumn = classIdx >= 0

  const byNo = new Map()
  const byName = new Map()
  const nameCount = new Map()
  for (const s of students || []) {
    const no = String(s.studentNo || '').trim()
    const nm = String(s.name || '').trim()
    if (no) byNo.set(no, s)
    if (nm) { nameCount.set(nm, (nameCount.get(nm) || 0) + 1); byName.set(nm, s) }
  }

  const outHeaders = hasClassColumn ? [...headers] : [...headers, '班级']
  const outRows = []
  const outLines = []
  // 需求三：被丢弃的行（未匹配/同名跨班/班级不在范围）显式记录行号与原因，由调用方
  // 并入预览的 skippedRows —— 不再静默消失。
  const dropped = []
  ;(rows || []).forEach((row, i) => {
    const cells = (row || []).map((/** @type {any} */ v) => String(v ?? '').trim())
    const line = lines[i] ?? i + 2
    if (hasClassColumn) {
      const cls = cells[classIdx]
      if (selected.has(cls)) { outRows.push(cells); outLines.push(line) }
      else dropped.push({ line, reason: `班级「${cls || '—'}」不在本次勾选范围内` })
      return
    }
    // 无班级列：按学号 → 姓名反查
    const no = noIdx >= 0 ? cells[noIdx] : ''
    const nm = nameIdx >= 0 ? cells[nameIdx] : ''
    const hit = no ? byNo.get(no) : null
    if (!hit && nm && (nameCount.get(nm) || 0) === 1) {
      const s = byName.get(nm)
      const cls = String(s.class || '').trim()
      if (cls && selected.has(cls)) { outRows.push([...cells, cls]); outLines.push(line) }
      else dropped.push({ line, reason: `姓名「${nm}」所在班级不在本次勾选范围内` })
      return
    }
    if (hit) {
      const cls = String(hit.class || '').trim()
      if (cls && selected.has(cls)) { outRows.push([...cells, cls]); outLines.push(line) }
      else dropped.push({ line, reason: `学号 ${no || '—'}（${hit.name}）所在班级不在本次勾选范围内` })
      return
    }
    // 学号没找到、姓名也没有唯一命中：区分「同名跨班」与「查无此人」给出原因。
    if (nm && (nameCount.get(nm) || 0) > 1) {
      dropped.push({ line, reason: `姓名「${nm}」在名单里有多个同名，无法确定班级` })
    } else {
      dropped.push({ line, reason: `学号 ${no || '—'} / 姓名 ${nm || '—'} 在名单里没找到` })
    }
  })

  return { headers: outHeaders, rows: outRows, lines: outLines, dropped }
}

/**
 * 专业综测宽表的学年推断：
 *   ① 从文件名/用户备注里找「20XX级」入学年份；② 兜底学生名单 grade 字段众数。
 *   再结合列名里的年级词（大一/大二…）算出学年起始年。
 * @param {string} fileName
 * @param {string} userText
 * @param {any[]} students
 * @param {string[]} headers 表头（从中找年级词「大二」）
 * @returns {string} 学年起始年（如 '2025'），推断不出返回 ''
 */
function majorZongceYearHint(fileName, userText, students, headers) {
  const src = [String(fileName || ''), String(userText || ''), ...(headers || [])].join(' ')
  // 年级词：从表头/文本里找「大一/大二/大三/大四」
  const gradeWord = (src.match(/大[一二三四五]/) || [])[0] || ''
  const enroll = src.match(/(20\d{2})\s*级/)
  if (enroll) return majorZongceStartYear(enroll[0], gradeWord)
  // 兜底：学生名单 grade 众数
  const grades = (students || []).map((/** @type {any} */ s) => String(s.grade || '')).filter((g) => /^20\d{2}级$/.test(g))
  if (grades.length) {
    const count = new Map()
    for (const g of grades) count.set(g, (count.get(g) || 0) + 1)
    const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0]
    return majorZongceStartYear(top, gradeWord)
  }
  return ''
}

/**
 * 专业综测宽表的三步确认导入（状态存 entry.mjz）：
 *   step 'match' —— 逐条用学号+姓名匹配名单，列出未匹配/不唯一记录让用户确认；
 *   step 'term'  —— 询问本次导入的是学期成绩还是学年成绩（决定拆哪几列）；
 *   step 'final' —— 拆分 + 落 majorZongce。
 * 全程不猜测：匹配不唯一、学年写不出、列不确定，都停下来问。
 * @param {any} entry
 * @param {any} store
 * @param {any} table
 * @returns {any|null} 不是宽表时返回 null
 */
function tryMajorZongceWide(entry, store, table) {
  const wide = asMajorZongceWide(table)
  if (!wide) return null

  // 匹配状态：逐条用学号+姓名匹配名单，归类 matched / unmatched / ambiguous
  if (!entry.mjz) entry.mjz = { step: 'match', matchPassed: false, range: '', startYear: '' }
  const mjz = entry.mjz

  // Step match：列已由 asMajorZongceWide 识别（idCols 含学号/姓名），这里逐条匹配名单
  if (mjz.step === 'match' && !mjz.matchPassed) {
    const { matched, unmatched, ambiguous } = matchMajorZongceRows(wide, store.students || [])
    // 过滤已处理的同名行（用户已选候选或已跳过），避免重复问。
    const handled = new Set([
      ...Object.keys(mjz.resolved || {}),
      ...(Array.isArray(mjz.skipLines) ? mjz.skipLines : []).map((/** @type {any} */ l) => String(l))
    ])
    const pendingAmbiguous = ambiguous.filter((a) => !handled.has(String(a.line)))
    const total = matched.length + unmatched.length + ambiguous.length
    // 有未匹配或同名不唯一 → 列出来让用户确认；同名行可逐行选候选或跳过（需求三.2）。
    if (unmatched.length || pendingAmbiguous.length) {
      // 未匹配行始终跳过；同名行由下方逐行候选选择决定（resolve 或 skip）。
      mjz.pendingSkipLines = unmatched.map((r) => r.line)
      const questions = []
      if (unmatched.length) {
        questions.push({
          key: 'mjz:matchConfirm',
          label: '未匹配的记录如何处理？',
          type: 'select',
          options: [
            { value: 'continue', label: `继续导入（跳过未匹配 ${unmatched.length} 条）` },
            { value: 'abort', label: '先不导入，我去核对名单' }
          ],
          value: ''
        })
      }
      // 同名行：逐行选候选（同学号对应到人）或跳过。
      for (const a of pendingAmbiguous) {
        questions.push({
          key: `mjz:candidate:${a.line}`,
          label: `第 ${a.line} 行「${a.studentName}」同名，选择对应学生`,
          type: 'select',
          options: [
            ...(a.candidates || []).map((/** @type {any} */ c) => ({
              value: c.studentNo || c.name,
              label: c.studentNo ? `${c.name}（${c.studentNo}${c.className ? '·' + c.className : ''}）` : c.name
            })),
            { value: '__skip__', label: '跳过这一行' }
          ],
          value: ''
        })
      }
      return {
        kind: 'questions',
        collection: 'majorZongce',
        label: '专业综测成绩',
        title: '确认学生匹配',
        fileName: entry.fileName,
        summary: `已识别出学号/姓名并按名单逐条匹配：唯一匹配 ${matched.length} 条，未匹配 ${unmatched.length} 条，同名不唯一 ${ambiguous.length} 条。\n请逐行确认同名记录对应哪位学生（或跳过）；未匹配记录会跳过并汇总报告。`,
        stats: emptyImportStats(total),
        questions,
        skippedRows: [
          ...unmatched.map((r) => ({ line: r.line, reason: `学号 ${r.studentNo || '—'} / 姓名 ${r.studentName || '—'} 在名单里没找到，或班级不在名单里` })),
          ...pendingAmbiguous.map((r) => ({ line: r.line, reason: `姓名「${r.studentName}」在名单里有多个同名，请在下方选择对应学生或跳过` }))
        ],
        failures: [],
        warnings: [],
        changes: []
      }
    }
    mjz.matchPassed = true
    mjz.step = 'term'
  }

  // 需求四：按文件实际列决定 range——
  //   · 有学期列（第一/第二学期）→ 'semester'：拆到具体学期，学年综合由两学期自动平均
  //     （不把文件里的「平均值/全年综合」再导一遍，避免与自动算出的对不上）。
  //   · 只有汇总列（平均值/学年总评、无学期列）→ 'year'：这份只有学年汇总，落「{学年}」
  //     记录，不硬塞进某一学期。
  if (mjz.step === 'term' && !mjz.range) {
    mjz.range = wide.semesterCols.length ? 'semester' : 'year'
    mjz.step = 'final'
  }

  // Step final：确定学年 + 拆分 + 落库
  if (!mjz.startYear) {
    mjz.startYear = majorZongceYearHint(entry.fileName, entry.userText, store.students || [], table.headers || [])
  }
  if (!mjz.startYear) {
    return {
      kind: 'questions',
      collection: 'majorZongce',
      label: '专业综测成绩',
      title: '确认学年',
      fileName: entry.fileName,
      summary: '没能从文件名/名单里推断出具体学年。请选择本次综测所属的学年。',
      stats: emptyImportStats((table.rows || []).length),
      questions: [
        {
          key: 'mjz:startYear',
          label: '本次综测的学年',
          type: 'select',
          options: termOptions({ back: 3, ahead: 1 }).filter((t) => /第一学期$/.test(t)).map((t) => ({
            value: String(t.match(/^20\d{2}/)?.[0] || ''),
            label: t.replace(/第一学期$/, '') + '学年'
          })),
          value: ''
        }
      ],
      skippedRows: [],
      failures: [],
      warnings: [],
      changes: []
    }
  }

  // 按 range 过滤要拆的列：semester 只拆学期列（自动算学年），year 只保留汇总列（落学年记录）。
  const rangeWide = filterMajorZongceRange(wide, mjz.range)
  const parsedAll = parseMajorZongceWide(rangeWide, { startYear: mjz.startYear })
  // 需求三：同名待确认的逐行候选——把用户选中的学号/班级注入对应行（再算学年/拆表）。
  if (mjz.resolved && Object.keys(mjz.resolved).length) {
    parsedAll.rows = parsedAll.rows.map((/** @type {any} */ row, /** @type {number} */ i) => {
      const line = parsedAll.lines[i]
      const studentNo = mjz.resolved[String(line)]
      if (!studentNo) return row
      const student = (store.students || []).find((/** @type {any} */ s) => String(s.studentNo) === String(studentNo))
      return { ...row, studentNo, className: (student && student.class) || row.className }
    })
  }
  // 学年综合成绩：有学期列时由两个学期自动平均（semester 模式）；只有汇总列（year 模式）时
  // 上面已经直接产出了「{学年}」记录，这里不会再算一遍（termType==='学年' 的行被跳过）。
  const yearRows = computeMajorZongceYear(parsedAll.rows, mjz.startYear)
  parsedAll.rows = [...parsedAll.rows, ...yearRows]
  parsedAll.lines = [...parsedAll.lines, ...yearRows.map(() => -1)]
  // 用户确认「继续导入」后，未匹配/不唯一的行必须真正跳过（不错误导入）。
  const skipLines = new Set(Array.isArray(mjz.skipLines) ? mjz.skipLines : [])
  // 班级范围约束：若已确定 entry.classes，只保留落在这些班内的行（忽略其余班）。
  const selClasses = Array.isArray(entry.classes) ? new Set(entry.classes.map((/** @type {any} */ c) => String(c))) : null
  const skipHits = []
  const keepRows = []
  const keepLines = []
  parsedAll.rows.forEach((row, i) => {
    const line = parsedAll.lines[i]
    if (skipLines.has(line)) { skipHits.push(line); return }
    if (selClasses) {
      const cls = String((row && row.className) || '').trim()
      if (cls && !selClasses.has(cls)) return // 忽略未确认班级的行
    }
    keepRows.push(row)
    keepLines.push(line)
  })
  const parsed = { rows: keepRows, lines: keepLines, errors: parsedAll.errors }
  // 同一行可能拆出多条（多个学期列），去重后才是「跳过的行数」
  const skipRowCount = [...new Set(skipHits)].length
  if (!parsed.rows.length) {
    return {
      kind: 'invalid',
      collection: 'majorZongce',
      label: '专业综测成绩',
      title: '导入专业综测成绩',
      fileName: entry.fileName,
      summary: '按所选范围拆分后没有可导入的数据行。请检查所选成绩列是否有值。',
      stats: emptyImportStats((table.rows || []).length),
      questions: [],
      skippedRows: parsed.errors,
      failures: parsed.errors,
      warnings: [],
      changes: []
    }
  }

  // 表头用**中文列名**（能被别名字典认出来）：用英文字段名会匹配不上别名，
  // 导致 buildImportPlan 又弹一轮「这列对应哪个字段」。
  const headers = ['班级', '学号', '姓名', '学期', '总分']
  const longTable = {
    headers,
    rows: parsed.rows.map((/** @type {any} */ r) => [r.className ?? '', r.studentNo ?? '', r.studentName ?? '', r.term ?? '', r.total ?? '']),
    lines: parsed.lines
  }
  const draft = buildImportPlan({
    table: longTable,
    fileName: entry.fileName,
    userText: entry.userText,
    collection: 'majorZongce',
    overrides: entry.overrides,
    students: store.students || [],
    existingRecords: (store.majorZongce && Array.isArray(store.majorZongce)) ? store.majorZongce : [],
    settings: store.settings || {},
    storeContext: store,
    content: entry.content,
    allowMaterial: false
  })
  if (skipRowCount > 0) {
    const note = `已按你的确认跳过 ${skipRowCount} 行未匹配/不唯一的记录（学号或姓名在名单里对不上/同名不唯一），不会写入。`
    draft.summary = `${draft.summary || ''} ${note}`.trim()
  }
  return draft
}

/** 逐条用学号+姓名匹配名单，返回 matched / unmatched / ambiguous。 */
function matchMajorZongceRows(wide, students) {
  const byNo = new Map()
  const byName = new Map()
  const nameCount = new Map()
  for (const s of students || []) {
    const no = String(s.studentNo || '').trim()
    const nm = String(s.name || '').trim()
    if (no) byNo.set(no, s)
    if (nm) { nameCount.set(nm, (nameCount.get(nm) || 0) + 1); byName.set(nm, s) }
  }
  const matched = []
  const unmatched = []
  const ambiguous = []
  ;(wide.rows || []).forEach((cells, i) => {
    const line = wide.lines?.[i] ?? i + 2
    const vals = (cells || []).map((/** @type {any} */ v) => String(v ?? '').trim())
    // 收集这一行的学号与姓名
    let rowNo = ''
    let rowName = ''
    wide.idCols.forEach((idx) => {
      const v = vals[idx]
      if (!v) return
      if (byNo.has(v)) rowNo = rowNo || v
      else if (nameCount.has(v)) rowName = rowName || v
    })
    if (rowNo && byNo.has(rowNo)) { matched.push({ line, studentNo: rowNo, studentName: byNo.get(rowNo).name }); return }
    if (rowName && (nameCount.get(rowName) || 0) === 1) { matched.push({ line, studentNo: rowNo, studentName: rowName }); return }
    if (rowName && (nameCount.get(rowName) || 0) > 1) {
      // 同名多人：给出候选（同学号/同班/同姓名），让用户在确认卡逐行选或跳过。
      const candidates = (students || [])
        .filter((s) => String(s.name || '').trim() === rowName)
        .map((s) => ({ studentNo: String(s.studentNo || ''), name: String(s.name || ''), className: String(s.class || '') }))
      ambiguous.push({ line, studentNo: rowNo, studentName: rowName, candidates })
      return
    }
    unmatched.push({ line, studentNo: rowNo, studentName: rowName })
  })
  return { matched, unmatched, ambiguous }
}

/** 按 range（semester/year/all）过滤要拆的 semesterCols/avgCols。 */
function filterMajorZongceRange(wide, range) {
  if (range === 'year') return { ...wide, semesterCols: [], avgCols: wide.avgCols }
  if (range === 'semester') return { ...wide, semesterCols: wide.semesterCols, avgCols: [] }
  return wide // all / 未选：全部
}

function emptyImportStats(totalRows) {
  return { totalRows, validRows: 0, added: 0, updated: 0, skipped: 0, failed: 0, duplicates: 0, unchanged: 0, warnings: 0, rooms: 0, students: 0 }
}

function deniedDraft({ collection, fileName, totalRows, reason }) {
  const label = collection ? sheetLabelOf(collection) : ''
  return {
    kind: 'invalid',
    collection: collection || '',
    label,
    title: label ? `导入${label}` : '文件导入',
    fileName,
    summary: `《${fileName}》未导入：${reason}。现有数据没有改变。`,
    stats: {
      totalRows, validRows: 0, added: 0, updated: 0, skipped: 0,
      failed: 0, duplicates: 0, unchanged: 0, warnings: 0, rooms: 0, students: 0
    },
    questions: [],
    skippedRows: [],
    failures: [],
    warnings: [],
    changes: []
  }
}

function computeEntryDraft(entry) {
  const store = useAppStore()
  const table = entry.table
  const settings = store.settings || {}
  const totalRows = (table.rows || []).length

  let collection = entry.collection
  // 需求五.3：公示/通知类文档先判断性质。文档文本（content.text）命中成绩/获奖/名单公示时，
  // 先问「提取成对应模块记录 or 原样保存」，不静默决定；普通通知/无命中继续走后续流程。
  if (!entry.publicityResolved) {
    const docText = String((entry.content && entry.content.text) || '')
    if (docText) {
      const pub = classifyPublicity({ fileName: entry.fileName, contentText: docText })
      if (pub && pub.kind !== '普通通知') {
        entry.publicity = pub
        return publicityQuestionDraft(entry, pub)
      }
    }
    entry.publicityResolved = true
  }
  if (!collection && entry.recognition && entry.recognition.target) {
    // 本地识别报告已给出「唯一高置信」推荐：预填目标模块，后续仍走权限/映射校验。
    const rec = entry.recognition.target
    if (rec.recommended && !rec.needsChoice) {
      collection = String(rec.recommended)
      entry.collection = collection
    }
  }
  if (!collection) {
    const detected = detectImportTarget({
      headers: table.headers,
      fileName: entry.fileName,
      userText: entry.userText,
      contentText: String((entry.content && entry.content.text) || ''),
      settings
    })
    // 专业/班级表格，列信号分不出是综测还是学业 → 先问清楚再继续，绝不静默猜测。
    if (detected.needsScoreType) {
      const draft = scoreTypeQuestionDraft(entry.fileName, totalRows, detected.candidates)
      entry.scoreTypeMap = draft.scoreTypeMap || {}
      return draft
    }
    // A1：能唯一确定业务模块、且表头至少认出了它的一些字段时才定位到该栏目；
    // 缺的必填列交回 buildImportPlan 生成「X 对应哪一列」的问题让人补。
    // 否则（识别不出 / 多个候选 / 字段一个都对不上）**不再静默存成「上传材料」**：
    // 列出候选业务模块让用户单选，表格必须进入一个业务模块。
    if (detected.collection && !detected.ambiguous) {
      const candidateSheet = getSheet(detected.collection)
      const mapped = candidateSheet ? mapRowsToFieldKeys(candidateSheet, table, settings) : null
      if (mapped && (mapped.complete || mapped.fields.size > 0)) {
        collection = detected.collection
        entry.collection = collection
      } else {
        return targetSelectionDraft(entry.fileName, totalRows, detected.candidates)
      }
    } else {
      return targetSelectionDraft(entry.fileName, totalRows, detected.candidates)
    }
  }

  // materials（材料原样上传）同样按「角色/职务」受控：仅辅导员与有材料/活动/宣传/体育
  // 职责的班干部可导入；普通学生一律拒绝。
  const permission = permissionFor(collection)
  if (!permission.ok) {
    return deniedDraft({ collection, fileName: entry.fileName, totalRows, reason: permission.reason })
  }

  const scope = resolveClassScope(store)
  const scoped = scopedStoreForAi(store, scope)
  const students = (scoped && scoped.students) || store.students || []
  const existingRecords = (store[collection] && Array.isArray(store[collection])) ? store[collection] : []

  // 需求三：以已导入名单为准。挂学生 / 跨班综测的集合在名单为空时明确提示先补名单，
  // 而不是逐行报「查无此人」或静默产生无主人记录。
  const collectionSheet = getSheet(collection)
  const needsStudents = !!collectionSheet && (collectionSheet.student === true || collection === 'majorZongce')
  if (needsStudents && !students.length) {
    return deniedDraft({ collection, fileName: entry.fileName, totalRows, reason: '学生名单为空，请先在「学生」里导入名单，再导入本表' })
  }

  // 专业综测（majorZongce）：先按班级范围决定「本次处理哪些班」，再走宽表/长表识别。
  // 规则（用户 2026-12 明确）：先识别表格班级；识别不出、或覆盖班级多于可管理班级时，
  // 不自行假设、不整表处理，先问要导入哪几个班；确认后只筛这些班，忽略其余班。
  if (collection === 'majorZongce' && !Array.isArray(entry.classes)) {
    const detected = detectTableClasses({ table, students, fileName: entry.fileName, userText: entry.userText })
    const man = managedClasses(store, scope)
    const decision = classRangeDecision(detected.classes, man.classes)
    if (detected.uncertain || decision.need) {
      return majorZongceClassQuestion(store, entry.fileName, totalRows, {
        reason: decision.reason || (detected.source === 'none' ? '未能识别出表格涉及的班级' : ''),
        preset: detected.source === 'column' ? decision.intersection : []
      })
    }
    // 识别唯一、且都在可管理范围内：直接采用识别出的班级，不再强制多选。
    entry.classes = decision.intersection.length ? decision.intersection : detected.classes
  }

  // 专业综测（majorZongce）宽表：一行多学期的横排表自带「班级」列，直接拆分落库。
  if (collection === 'majorZongce') {
    const wideAttempt = tryMajorZongceWide(entry, store, table)
    if (wideAttempt) {
      if (wideAttempt.kind === 'ready' && !isElectron()) {
        wideAttempt.summary += ' 当前为浏览器预览模式，无法创建导入前恢复点；正式使用请用桌面版。'
        wideAttempt.browserNoRecovery = true
      }
      return wideAttempt
    }
  }

  // 专业综测（majorZongce）长表：已确定 entry.classes（识别或用户选择），按姓名/学号匹配班级过滤。
  if (collection === 'majorZongce' && !Array.isArray(entry.classes)) {
    return majorZongceClassQuestion(store, entry.fileName, totalRows)
  }

  // 专业综测选定班级后：按学生姓名反查其所学班级，为每行注入 className，并只保留
  // 落在勾选范围内的学生（未勾选班级 / 姓名匹配不到 / 同名跨班的行进 skippedRows 说明）。
  let importTable = table
  let mjzDropped = []
  if (collection === 'majorZongce' && Array.isArray(entry.classes)) {
    const selected = new Set(entry.classes.map((/** @type {any} */ c) => String(c)))
    const injected = injectMajorZongceClasses(table, selected, students)
    importTable = injected
    mjzDropped = injected.dropped || []
  }

  const draft = buildImportPlan({
    table: importTable,
    fileName: entry.fileName,
    userText: entry.userText,
    collection,
    overrides: entry.overrides,
    students,
    existingRecords,
    settings,
    storeContext: store,
    content: entry.content,
    allowMaterial: true
  })

  // 需求三：专业综测反查时被丢弃的行（未匹配/同名跨班/班级不在范围）显式并入预览的
  // skippedRows，用户能逐行看到「为什么没导入」，而不是静默消失。
  if (mjzDropped && mjzDropped.length) {
    draft.skippedRows = [...(draft.skippedRows || []), ...mjzDropped]
    if (draft.stats) draft.stats.skipped = Number(draft.stats.skipped || 0) + mjzDropped.length
  }

  if (draft.kind === 'ready' && !isElectron()) {
    draft.summary += ' 当前为浏览器预览模式，无法创建导入前恢复点；正式使用请用桌面版。'
    draft.browserNoRecovery = true
  }
  // 本地识别报告随结果下发（engine / 目标依据 / 逐列映射候选），仅供界面展示，不改变导入语义。
  if (entry.recognition) {
    draft.recognition = {
      engine: String(entry.recognition.engine || 'rule'),
      target: entry.recognition.target || null,
      mapping: entry.recognition.mapping || [],
      anomalies: entry.recognition.anomalies || null
    }
  }
  return draft
}

/**
 * 建一个待确认的导入提案（只解析与预演，不写库）。
 * @param {{ table: any, fileName: string, userText?: string, collection?: string, content?: any, recognition?: any }} input
 *   recognition：可选，为本地模型识别报告（ai/recognition/report.js 的产物）。
 *   传入时用于预填目标模块并给界面展示识别依据；不传时行为与之前完全一致。
 */
export function createImportProposal({ table, fileName = '未命名文件', userText = '', collection = '', content = {}, recognition = null }) {
  const id = nextImportId()
  const entry = {
    id,
    status: 'pending',
    collection: String(collection || ''),
    table: normalizeTable(table),
    content: content && typeof content === 'object' ? { ...content } : {},
    fileName: String(fileName || '未命名文件'),
    userText: String(userText || ''),
    recognition: recognition && typeof recognition === 'object' ? recognition : null,
    overrides: { columns: {}, ignoredColumns: {}, defaultBuilding: '', memberNone: false },
    createdAt: Date.now()
  }
  queue.set(id, entry)
  const draft = computeEntryDraft(entry)
  return { id, draft }
}

/**
 * 用户补充/修改了关键确认项（目标模块、列映射、统一楼栋）后重新整理。
 * @param {string} id
 * @param {Array<{ key: string, value: any }>} answers
 */
export function refineImportProposal(id, answers = []) {
  const entry = queue.get(String(id))
  if (!entry || entry.status !== 'pending') return null
  for (const answer of answers || []) {
    const key = String(answer && answer.key || '')
    // 专业综测的班级多选：value 是数组（multiselect），单独接收，不套 String。
    if (key === 'classes') {
      const list = Array.isArray(answer.value) ? answer.value : (answer.value ? [answer.value] : [])
      entry.classes = list.map((/** @type {any} */ c) => String(c)).filter(Boolean)
      continue
    }
    const value = answer && answer.value != null ? String(answer.value) : ''
    // 专业综测三步确认的答案：必须在这里接住，否则用户点了也推进不了状态
    // （卡片按钮看起来「没反应」的根因）。
    if (key === 'mjz:matchConfirm') {
      if (value === 'abort') {
        entry.status = 'cancelled'
        queue.delete(entry.id)
        return null
      }
      if (!entry.mjz) entry.mjz = { step: 'match', matchPassed: false, range: '', startYear: '' }
      entry.mjz.matchPassed = true
      entry.mjz.step = 'term'
      // 确认继续：把未匹配/不唯一的行号固化为「本次跳过」，落库时真正过滤掉。
      entry.mjz.skipLines = Array.isArray(entry.mjz.pendingSkipLines) ? entry.mjz.pendingSkipLines : []
      continue
    }
    if (key.startsWith('mjz:candidate:')) {
      // 同名行的逐行候选选择：选了候选 → 记学号（落库时注入班级）；跳过/未选 → 跳过。
      const line = key.slice('mjz:candidate:'.length)
      if (!entry.mjz) entry.mjz = { step: 'match', matchPassed: false, range: '', startYear: '' }
      entry.mjz.resolved = entry.mjz.resolved || {}
      entry.mjz.skipLines = Array.isArray(entry.mjz.skipLines) ? entry.mjz.skipLines : []
      if (value && value !== '__skip__') {
        entry.mjz.resolved[line] = value
        entry.mjz.skipLines = entry.mjz.skipLines.filter((/** @type {any} */ l) => String(l) !== line)
      } else {
        entry.mjz.skipLines = [...new Set([...entry.mjz.skipLines, line])]
        delete entry.mjz.resolved[line]
      }
      continue
    }
    if (key === 'mjz:range') {
      if (!entry.mjz) entry.mjz = { step: 'match', matchPassed: false, range: '', startYear: '' }
      entry.mjz.range = value === 'year' || value === 'semester' || value === 'all' ? value : ''
      continue
    }
    if (key === 'mjz:startYear') {
      if (!entry.mjz) entry.mjz = { step: 'match', matchPassed: false, range: '', startYear: '' }
      entry.mjz.startYear = String(value || '').match(/20\d{2}/)?.[0] || ''
      continue
    }
    // 专业综测的「学期/学年」：用户选了「2025-2026学年第一学期」这类，解析出学年起始年
    // 存 entry.startYear，再用它把宽表的三列拼成完整 term。
    if (key === 'term') {
      const y = value.match(/20\d{2}/)
      entry.startYear = y ? y[0] : ''
      continue
    }
    if (key === 'scoreType') {
      // 二选一：综测成绩 / 学业成绩。把答案映射回落库集合
      // （综测 → majorZongce/zongce，学业 → majorScores/scores），映射在出题时存到 entry。
      const map = entry.scoreTypeMap || {}
      const target = map[value] || (value === 'zongce' ? 'majorZongce' : 'majorScores')
      entry.collection = target
      continue
    }
    if (key === 'collection') {
      entry.collection = value
      continue
    }
    if (key === 'publicity') {
      // 公示类二选一：提取成对应模块记录（extract:collection）或原样存材料（material）。
      entry.publicityResolved = true
      if (String(value || '').startsWith('extract:')) {
        entry.collection = String(value).slice('extract:'.length)
      } else {
        entry.collection = 'materials'
      }
      continue
    }
    if (key === 'defaultBuilding') {
      entry.overrides.defaultBuilding = value.trim()
      continue
    }
    if (key.startsWith('scope:')) {
      const field = key.slice('scope:'.length)
      entry.overrides.scopeValues = entry.overrides.scopeValues || {}
      entry.overrides.scopeValues[field] = value.trim()
      continue
    }
    if (key.startsWith('column:')) {
      const field = key.slice('column:'.length)
      if (value === '__none__') {
        if (field === 'members') {
          entry.overrides.memberNone = true
          delete entry.overrides.columns[field]
        }
        continue
      }
      if (value === '') {
        if (field === 'building') delete entry.overrides.columns[field]
        continue
      }
      const idx = Number(value)
      if (Number.isInteger(idx) && idx >= 0) {
        entry.overrides.columns[field] = idx
        if (field === 'members') entry.overrides.memberNone = false
      }
      continue
    }
    if (key.startsWith('unknowncol:')) {
      const idx = Number(key.slice('unknowncol:'.length))
      if (!Number.isInteger(idx) || idx < 0) continue
      entry.overrides.ignoredColumns = entry.overrides.ignoredColumns || {}
      if (value === '__ignore__') {
        // 忽略：留痕（key 为列下标，值记为该列表头，来自 entry.table.headers），不参与导入。
        const headers = Array.isArray(entry.table && entry.table.headers) ? entry.table.headers : []
        entry.overrides.ignoredColumns[idx] = String((headers[idx] ?? '')).trim() || `第 ${idx + 1} 列`
        delete entry.overrides.columns[/** @type {string} */ (Object.keys(entry.overrides.columns).find((/** @type {string} */ f) => entry.overrides.columns[f] === idx) || '')]
      } else if (typeof value === 'string' && value.startsWith('field:')) {
        const field = value.slice('field:'.length)
        entry.overrides.columns[field] = idx
        delete entry.overrides.ignoredColumns[idx]
      }
      continue
    }
  }
  return computeEntryDraft(entry)
}

/** 用户确认导入：重新校验 → 恢复点 → 批量写库 → 记日志 → 出队。 */
export async function confirmImportProposal(id) {
  const entry = queue.get(String(id))
  if (!entry || entry.status !== 'pending') {
    return { ok: false, reason: '这次导入提案已失效，请重新上传文件' }
  }
  const draft = computeEntryDraft(entry)
  if (draft.kind !== 'ready') {
    return { ok: false, reason: draft.summary || '文件内容或字段还不完整，暂时不能导入', draft, notReady: true }
  }
  if (!draft.plan || !Array.isArray(draft.plan.operations) || !draft.plan.operations.length) {
    return { ok: false, reason: '没有生成可执行的导入变更，现有数据没有改变' }
  }

  const store = useAppStore()
  const recovery = await createImportRecoveryPoint(store)
  if (!recovery.ok && !recovery.browser) {
    return {
      ok: false,
      reason: `导入已中止，现有数据没有改变。自动备份失败：${recovery.error || '未知原因'}。请先检查备份目录和磁盘空间后再试`
    }
  }

  const collection = draft.collection === 'materials' ? 'materials' : entry.collection
  const sheet = getSheet(collection)
  const sheetLabel = collection === 'materials' ? '上传材料' : ((sheet && sheet.label) || collection)
  const batchId = uid('import-batch')
  // 需求七：新课程与成绩同批记录——courses create 并进同一批 operations，journals 补 courses，
  // 撤销导入时一并回滚新建课程（kind:multi 由 actions.restoreImportJournal 按 journals 处理）。
  const newCourses = (draft.newCourses && Array.isArray(draft.newCourses)) ? draft.newCourses : []
  const allOperations = [
    ...newCourses.map((record) => ({ type: 'create', collection: 'courses', record })),
    ...(draft.plan.operations || [])
  ]
  const operations = allOperations.map((operation, index) => ({
    ...operation,
    operationId: `${batchId}:${index + 1}`
  }))
  const journals = { [collection]: draft.plan.stat.undo }
  if (newCourses.length) journals.courses = { addedIds: newCourses.map((c) => c.id), updated: [] }
  const applied = store.mutations.applyBatch(operations, {
    batchId,
    reason: `ai-import:${collection}`,
    notifyAudit: false,
    batchJournal: {
      kind: 'import',
      label: `${sheetLabel}AI导入`,
      journals
    }
  })
  if (!applied || !applied.ok) {
    return {
      ok: false,
      reason: (applied && applied.conflict && applied.conflict.message) || '导入失败，现有数据没有改变'
    }
  }

  const stats = draft.stats
  const summaryText = `新增 ${stats.added} 条，更新 ${stats.updated} 条`
    + (stats.skipped ? `，跳过/失败 ${stats.skipped} 行` : '')
  const log = logChangeTo(store, {
    collection,
    action: '导入',
    count: stats.added + stats.updated,
    source: 'import',
    detail: `${sheetLabel}${collection === 'materials' ? '原样' : ''}导入（${entry.fileName}）：${summaryText}`,
    extra: {
      importBatchId: batchId,
      batchOperationIds: applied.operationIds || [],
      undoImport: newCourses.length
        ? { kind: 'multi', label: `${sheetLabel}AI导入`, journals }
        : { collection, journal: draft.plan.stat.undo }
    }
  })

  entry.status = 'done'
  queue.delete(entry.id)
  return {
    ok: true,
    logId: (log && log.id) || '',
    stats,
    added: stats.added,
    updated: stats.updated,
    skippedRows: draft.skippedRows || [],
    warnings: draft.warnings || [],
    changes: draft.changes || [],
    fileName: entry.fileName,
    collection,
    label: sheetLabel,
    recovery: recovery.browser ? { browser: true } : { path: recovery.path || '', dir: recovery.dir || '' }
  }
}

export function cancelImportProposal(id) {
  const entry = queue.get(String(id))
  if (!entry || entry.status !== 'pending') return { ok: false, reason: '这次导入提案已失效' }
  entry.status = 'cancelled'
  queue.delete(entry.id)
  return { ok: true }
}

export { isImportPending, expireOrphanImports, resetImportQueue }
