/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

/**
 * AI 文件导入的纯计划层。
 *
 * 这里只做「读进来的表 → 目标模块可接收的行 → dry-run 计划」：
 *   · 目标模块识别复用 dataSheets 里的声明与 importAliases 的表头匹配，
 *     不另写第二套字段映射；
 *   · 宿舍名单额外做一次整理：长表（一行一名学生）按 楼栋+房间 合并，
 *     楼栋/房间号/姓名做格式归一、去重、与学生名册核对；
 *   · 真正落库仍交给 importRows.planRows + mutation（见 service.js）。
 */

import { DATA_SHEETS, getSheet, sheetFieldOptions } from '../../utils/dataSheets'
import { matchImportHeaderDetailed } from '../../utils/importAliases'
import { mapRows } from '../../utils/importer'
import { planRows } from '../../utils/importRows'
import { splitNames, joinNames } from '../../utils/nameList'
import { buildMaterialRecord, buildMaterialSheet, materialContentMatches } from '../../utils/materialImport'
import { asScoreWide, parseScoreWide, examMetaFromFileName } from '../../utils/scoreWide'
import { matchTerm } from '../../utils/term'
import { uid } from '../../utils/dates'

const TARGET_KEYWORDS = {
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
  // 专业综测：文件名/内容含「专业」且命中的是综测列（或明写「专业综测」）。
  majorZongce: ['专业综测', '专业综合测评', '综测全专业', '全专业综测'],
  graduate: ['毕业生'],
  alumni: ['校友', '往届']
}

const DORM_FIELD_LABELS = {
  building: '楼栋',
  room: '房间号',
  capacity: '可住人数',
  members: '成员',
  leader: '舍长',
  date: '最近检查日期',
  issues: '问题',
  status: '状态'
}

const EXTRA_MEMBER_HEADER = /^(姓名|学生姓名|学生|名字|成员|宿舍成员|室友)$/

/** 全角转半角（数字/符号/空格），清洗表格里的常见输入法差异。 */
function toHalfWidth(value) {
  return String(value ?? '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ')
}

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

/** 一 ~ 九十九的中文数字转阿拉伯数字；转不了返回 NaN。 */
function cnToNumber(raw) {
  const s = String(raw || '')
  if (/^\d+$/.test(s)) return Number(s)
  if (s === '十') return 10
  if (s.includes('十')) {
    const [a, b] = s.split('十')
    const tens = a ? CN_DIGITS[a] : 1
    const ones = b ? CN_DIGITS[b] : 0
    if (tens == null || ones == null) return NaN
    return tens * 10 + ones
  }
  if (s.length === 1 && s in CN_DIGITS) return CN_DIGITS[s]
  return NaN
}

/** 楼栋格式归一：1栋 / 1# / 一号楼 / 1号 / 1 → 1号楼（保留「北区」等前缀）。 */
export function normalizeBuilding(value) {
  let s = toHalfWidth(value).trim().replace(/\s+/g, '').replace(/＃/g, '#')
  if (!s) return ''
  s = s.replace(/[一二两三四五六七八九十〇零]+(?=号?(?:学生宿舍楼|宿舍楼|楼|栋|幢|#))/g, (match) => {
    const n = cnToNumber(match)
    return Number.isFinite(n) ? String(n) : match
  })
  s = s.replace(/(\d+)\s*(?:号)?\s*(?:学生宿舍楼|宿舍楼|楼|栋|幢|#)$/i, '$1号楼')
  s = s.replace(/^(.*?)(\d+)\s*号$/, (_, prefix, n) => `${prefix}${n}号楼`)
  if (/^\d+$/.test(s)) s = `${s}号楼`
  return s
}

/** 房间号归一：去掉「宿舍/寝室/室/房」前后缀，数字去前导零。 */
export function normalizeRoom(value) {
  let s = toHalfWidth(value).trim().replace(/\s+/g, '')
  if (!s) return ''
  s = s.replace(/^(?:学生)?(?:宿舍|寝室|房间)/, '')
  s = s.replace(/(?:宿舍|寝室|房间|室|房)$/, '')
  if (/^\d+$/.test(s)) s = s.replace(/^0+(?=\d)/, '')
  return s
}

/** 从房间号里拆出楼栋（支持「1号楼302」「1栋302」「1#302」「1-302」）。 */
export function resolveDormLocation(rawBuilding, rawRoom) {
  const explicitBuilding = normalizeBuilding(rawBuilding)
  let room = normalizeRoom(rawRoom)
  if (!room) return { building: explicitBuilding, room: '' }

  const embedded = room.match(/^(.+?)(学生宿舍楼|宿舍楼|号楼|楼|栋|幢|#)\s*(\d+[A-Za-z]?)$/i)
  if (embedded) {
    const derived = normalizeBuilding(embedded[1] + embedded[2])
    if (explicitBuilding && derived && explicitBuilding !== derived) {
      return {
        building: explicitBuilding,
        room: '',
        error: `房间号「${rawRoom}」里的楼栋（${derived}）与楼栋列（${explicitBuilding}）不一致`
      }
    }
    return {
      building: explicitBuilding || derived,
      room: normalizeRoom(embedded[3])
    }
  }

  if (!explicitBuilding) {
    const dashed = room.match(/^(\d{1,2})-(\d{3,4})$/)
    if (dashed) {
      return { building: normalizeBuilding(dashed[1]), room: normalizeRoom(dashed[2]) }
    }
  }
  return { building: explicitBuilding, room }
}

/** 姓名清洗：去全角空格、首尾标点与内部空白。 */
export function cleanName(value) {
  return toHalfWidth(value)
    .trim()
    .replace(/^[\s,，、;；/]+|[\s,，、;；/]+$/g, '')
    .replace(/\s+/g, '')
}

function isListSheet(sheet) {
  if (!sheet || !sheet.collection) return false
  // 网格（课表）与回收名单（心理摸排）不是一行一记录的列表：前者没有班级/学期列、
  // 后者带预填回收表，走它们自己的 shape。带 scope 但没有任何网格/名单声明的表
  // （综测的「学期」这类**手动注入值**）仍是列表 —— 每一行仍是一条记录。
  if (typeof sheet.gridTemplate === 'function') return false
  if (sheet.roster || typeof sheet.isBlank === 'function') return false
  if (sheet.collection === 'timetable') return false
  return true
}

function fieldLabelOf(sheet, key) {
  const hit = sheetFieldOptions(sheet).find((f) => f.key === key)
  return hit ? hit.label : key
}

function sampleAt(table, idx) {
  const rows = Array.isArray(table && table.rows) ? table.rows : []
  for (const row of rows) {
    const v = String((row && row[idx]) ?? '').trim()
    if (v) return v.length > 16 ? `${v.slice(0, 16)}…` : v
  }
  return ''
}

function columnOptionList(table, columns) {
  return columns.map((col) => {
    const header = String(col.header || '').trim() || `第 ${col.idx + 1} 列`
    const sample = sampleAt(table, col.idx)
    return {
      value: String(col.idx),
      label: sample ? `${header}（示例：${sample}）` : header
    }
  })
}

/**
 * 按 sheet 声明 + 用户记住的叫法匹配表头，再叠加用户确认过的列映射。
 * @returns {{ columns: Array<any>, fields: Array<string|null> }}
 */
function mapColumns(sheet, table, settings, overrides) {
  const headers = (table && table.headers) || []
  const columns = headers.map((header, idx) => ({
    idx,
    header: String(header ?? '').trim(),
    field: '',
    method: '',
    ignored: false
  }))

  const forcedByField = new Map()
  const forcedByIndex = new Map()
  const forced = overrides && overrides.columns && typeof overrides.columns === 'object' ? overrides.columns : {}
  for (const [field, rawIdx] of Object.entries(forced)) {
    const idx = Number(rawIdx)
    if (!Number.isInteger(idx) || idx < 0 || idx >= headers.length) continue
    forcedByField.set(field, idx)
    forcedByIndex.set(idx, field)
  }

  // 用户明确选「忽略」的列：标 ignored，不参与任何字段映射，也不进数据（结果里留痕）。
  const ignored = (overrides && overrides.ignoredColumns && typeof overrides.ignoredColumns === 'object')
    ? overrides.ignoredColumns
    : {}
  const ignoredIdx = new Set(Object.keys(ignored).map((/** @type {any} */ k) => Number(k)).filter((/** @type {any} */ n) => Number.isInteger(n) && n >= 0 && n < headers.length))

  const usedFields = new Set(forcedByField.keys())
  for (const col of columns) {
    if (ignoredIdx.has(col.idx)) {
      col.ignored = true
      continue
    }
    if (forcedByIndex.has(col.idx)) {
      col.field = forcedByIndex.get(col.idx)
      col.method = 'manual'
      continue
    }
    const match = matchImportHeaderDetailed(sheet, settings || {}, col.header)
    if (match.field && !usedFields.has(match.field)) {
      usedFields.add(match.field)
      col.field = match.field
      col.method = match.method
    }
  }
  return { columns, fields: columns.map((c) => c.field || null) }
}

/**
 * 从表头/文件名/用户附带说明里猜目标模块。
 * 返回 `ambiguous: true` 时由界面只问「导入到哪个模块」。
 */
export function detectImportTarget({ headers = [], fileName = '', userText = '', settings = {} } = {}) {
  const table = { headers, rows: [], lines: [] }
  const text = `${fileName} ${userText}`
  const candidates = []
  for (const sheet of Object.values(DATA_SHEETS)) {
    if (!isListSheet(sheet)) continue
    const { columns } = mapColumns(sheet, table, settings, {})
    const matched = new Set(columns.map((c) => c.field).filter(Boolean))
    const matchedCount = matched.size
    const keyMatched = (sheet.key || []).filter((k) => matched.has(k)).length
    const keywordHit = (TARGET_KEYWORDS[sheet.collection] || []).some((k) => text.includes(k))
    if (!matchedCount && !keywordHit) continue
    const score = matchedCount * 2 + keyMatched * 3 + (keywordHit ? 4 : 0)
    candidates.push({
      collection: sheet.collection,
      label: sheet.label,
      score,
      matchedCount,
      keyMatched,
      keywordHit,
      fields: [...matched]
    })
  }
  candidates.sort((a, b) => (b.score - a.score) || (b.keyMatched - a.keyMatched) || String(a.collection).localeCompare(String(b.collection)))
  if (!candidates.length) return { collection: '', label: '', ambiguous: false, candidates: [] }

  // 学业成绩「宽表」（一行一个学生、多门课各占一列，表头「科目名[序号]」）：
  // 科目列不命中任何字段，仅靠姓名/学号会让 scores 与 students 打成平手而判成
  // 「选择导入模块」。这里优先用宽表形状判定：命中宽表即径直指向 scores，
  // 不再让用户去「选择模块」或去对「科目/学期对应哪一列」。
  // detectImportTarget 只拿到表头（没有数据行），asScoreWide 要求至少一行才认；
  // 这里补一行占位，让它能按「身份列 + 若干科目列」的表头形状判定宽表。
  const wideScore = asScoreWide({ headers: table.headers, rows: [Array((table.headers || []).length).fill('')], lines: [1] })
  if (wideScore) {
    const scoreSheet = DATA_SHEETS.scores
    return {
      collection: 'scores',
      label: scoreSheet.label,
      ambiguous: false,
      majorZongce: false,
      needsScoreType: false,
      wideScore: true,
      candidates: candidates.slice(0, 4).map(({ collection, label, score }) => ({ collection, label, score }))
    }
  }

  let top = candidates[0]
  const second = candidates[1]
  let ambiguous = !!second && (second.score >= top.score || top.score - second.score < 2)

  // ── 综测 vs 学业成绩的分辨 ──
  // 病根：旧逻辑只要文件名/内容里带「专业」就把 top 强指成 majorZongce，导致
  // 一张「专业成绩表」（专业 + 班级 + 科目 + 分数，是学业成绩）也被导进专业综测。
  // 这里用**列本身**区分，不再信「专业」两个字：
  //   · 学业成绩独有列：科目 / 考试 / 学分 / 平时分 / 期末分；
  //   · 综测独有列：德育 / 智育 / 体育 / 美育 / 劳育 / 创新 / 等级 / 排名 / 三大类。
  // 「总分 / 分数 / 满分 / 学期 / 专业 / 班级 / 姓名 / 学号」两边都可能有，不算判别。
  const ACADEMIC_ONLY = ['subject', 'examName', 'credit', 'usualScore', 'finalScore', 'courseCode']
  const ZONGCE_ONLY = [
    'moral', 'physical', 'aesthetic', 'labor', 'innovation',
    'grade', 'rank', 'basicScore', 'academicScore', 'practiceScore',
    'weightedAvg', 'academicResearch', 'practiceRaw'
  ]
  const fieldsOf = (collections) => {
    const set = new Set()
    for (const c of candidates) if (collections.includes(c.collection)) for (const f of c.fields) set.add(f)
    return set
  }
  const academicFields = fieldsOf(['scores', 'majorScores'])
  const zongceFields = fieldsOf(['zongce', 'majorZongce'])
  const academicOnly = ACADEMIC_ONLY.some((f) => academicFields.has(f))
  const zongceOnly = ZONGCE_ONLY.some((f) => zongceFields.has(f))
  // 综测一族的关键词（不含会被「成绩」撞车的词）：测评/综测/德育/智育…
  // 「综合素质测评单」这类列里没有德育/智育、只靠「测评」字样也能认出是综测。
  const zongceKeyword = /综测|综合测评|素质测评|综合素质|测评|德育|智育/.test(text)
  // 「专业/班级」跨班形状：文件名/说明里写「专业」，或表里有「班级」列。
  // 注意：单独的「专业」列（学生档案里的 major 属性）不算跨班，
  // 否则「综合素质测评单」这种单人表格也会被误判成专业综测。
  const crossClass = text.includes('专业')
    || academicFields.has('className') || zongceFields.has('className')
  // 是否有「分数值」列（分数/总分/合计…）。没有分数值的表（如学生名单里只有
  // 学号/姓名/性别/班级）根本不是成绩表，不该触发「综测还是学业」的确认。
  const hasScoreValue = academicFields.has('score')
    || academicFields.has('fullScore')
    || zongceFields.has('total')

  // 「专业/班级成绩表」：**不自动判断成绩类型**，一律要求用户先明确选「综测成绩」还是
  // 「学业成绩」，选完再按所选类型导入。即使列名能分辨（德育=综测、科目=学业），也
  // 不替用户拍板 —— 这是「专业成绩表被误导入专业综测」事故的根治做法。
  const needsScoreType = crossClass && hasScoreValue
  if (needsScoreType) {
    return {
      collection: '',
      label: '',
      ambiguous: true,
      majorZongce: false,
      needsScoreType: true,
      candidates: candidates.slice(0, 4).map(({ collection, label, score }) => ({ collection, label, score }))
    }
  }

  // 非专业/班级成绩表（单班成绩、综测、学生名单…）仍走自动判断：
  // 综测独有列/关键词命中、没有学业独有列时指向综测。
  const isMajorZongce = (zongceOnly || zongceKeyword) && !academicOnly && crossClass
  if (isMajorZongce) {
    top = candidates.find((c) => c.collection === 'majorZongce')
      || candidates.find((c) => c.collection === 'zongce')
      || top
    ambiguous = false
  }

  return {
    collection: ambiguous ? '' : top.collection,
    label: ambiguous ? '' : top.label,
    ambiguous,
    majorZongce: !!isMajorZongce,
    needsScoreType: false,
    candidates: candidates.slice(0, 4).map(({ collection, label, score }) => ({ collection, label, score }))
  }
}

/**
 * 所有「可作为 AI 文件导入目标」的业务模块清单（一行一条记录的列表表）。
 *
 * 识别不出唯一模块时，AI 不再静默存进「上传材料」，而是把这个清单列给用户
 * 单选（见 service.js 的 targetSelectionQuestion）：表格必须进一个业务模块。
 * 这里排除 materials（材料是兜底、不是业务模块）与课表/心理摸排这类非列表表
 * （isListSheet 已把网格/回收名单挡住）。
 */
export function aiImportTargets() {
  return Object.values(DATA_SHEETS)
    .filter((s) => isListSheet(s) && s.collection !== 'materials')
    .map((s) => ({ collection: s.collection, label: s.label || s.collection }))
    .sort((a, b) => String(a.label).localeCompare(String(b.label), 'zh-Hans-CN'))
}

function emptyStats(totalRows = 0) {
  return {
    totalRows,
    validRows: 0,
    added: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
    duplicates: 0,
    unchanged: 0,
    warnings: 0,
    rooms: 0,
    students: 0
  }
}

function invalidPlan({ collection, sheet, fileName, totalRows, summary, skippedRows = [], warnings = [], questions = [] }) {
  const stats = emptyStats(totalRows)
  stats.skipped = skippedRows.length
  stats.failed = skippedRows.length
  stats.warnings = warnings.length
  return {
    kind: questions.length ? 'questions' : 'invalid',
    collection: collection || '',
    label: (sheet && sheet.label) || '',
    title: sheet ? `导入${sheet.label}` : '文件导入',
    fileName,
    summary,
    stats,
    questions,
    skippedRows,
    failures: skippedRows,
    warnings,
    changes: []
  }
}

function recognizedText(columns) {
  const names = columns
    .filter((c) => c.field)
    .map((c) => DORM_FIELD_LABELS[c.field] || c.header || c.field)
    .filter(Boolean)
  const uniq = [...new Set(names)]
  if (!uniq.length) return '未识别到已知列'
  return uniq.slice(0, 6).join('、') + (uniq.length > 6 ? ` 等 ${uniq.length} 列` : '')
}

function parsePositiveInt(value) {
  const s = toHalfWidth(value).trim().replace(/,/g, '')
  if (!s) return 0
  const n = Number(s)
  if (!Number.isFinite(n)) return 0
  const round = Math.floor(n)
  return round > 0 ? round : 0
}

function cleanMemberText(value) {
  return joinNames(splitNames(value).map(cleanName).filter(Boolean))
}

function sameDormValue(key, existingValue, rawValue) {
  if (key === 'members') return cleanMemberText(existingValue) === cleanMemberText(rawValue)
  if (key === 'leader') return cleanName(existingValue) === cleanName(rawValue)
  if (key === 'capacity') return (Number(existingValue) || 0) === (Number(rawValue) || 0)
  return String(existingValue ?? '').trim() === String(rawValue ?? '').trim()
}

function describeDormChange(raw, existing) {
  const oldParts = []
  const newParts = []
  for (const key of Object.keys(raw)) {
    if (key === 'building' || key === 'room') continue
    if (existing && sameDormValue(key, existing[key], raw[key])) continue
    const label = DORM_FIELD_LABELS[key] || key
    const oldText = key === 'members' ? (cleanMemberText(existing && existing.members) || '无') : String((existing && existing[key]) ?? '')
    const newText = key === 'members' ? (cleanMemberText(raw[key]) || '无') : String(raw[key] ?? '')
    oldParts.push(`${label}：${oldText}`)
    newParts.push(`${label}：${newText}`)
  }
  return { oldParts, newParts }
}

function buildDormPlan({ sheet, table, fileName, overrides, students, existingRecords, settings }) {
  const mappedColumns = mapColumns(sheet, table, settings, overrides).columns
  const columnOptions = columnOptionList(table, mappedColumns)
  const fieldIdx = (field) => {
    const hit = mappedColumns.find((c) => c.field === field)
    return hit ? hit.idx : null
  }
  const overridesColumns = (overrides && overrides.columns) || {}
  const memberNone = !!(overrides && overrides.memberNone)
  const questions = []

  const roomIdx = fieldIdx('room')
  if (roomIdx == null) {
    questions.push({
      key: 'column:room',
      label: '「宿舍号 / 房间号」对应文件里的哪一列？',
      type: 'select',
      options: columnOptions,
      value: ''
    })
  }

  const membersIdx = fieldIdx('members')
  const unmappedColumns = mappedColumns.filter((c) => !c.field)
  if (!memberNone && membersIdx == null && unmappedColumns.length) {
    questions.push({
      key: 'column:members',
      label: '哪个列是学生姓名 / 宿舍成员？',
      type: 'select',
      options: [
        { value: '__none__', label: '不导入成员（只录宿舍房间）' },
        ...columnOptionList(table, unmappedColumns)
      ],
      value: ''
    })
  }
  if (roomIdx == null || questions.length) {
    const totalRows = (table.rows || []).length
    const summary = `已读取《${fileName}》共 ${totalRows} 行，识别为「${sheet.label}」，识别到 ${recognizedText(mappedColumns)}。`
      + `还需要你确认 ${questions.length} 项关键信息（${questions.map((q) => q.label).join('；')}），确认后会重新整理并给出可导入预览。`
    return invalidPlan({ collection: sheet.collection, sheet, fileName, totalRows, summary, questions })
  }

  const activeColumns = mappedColumns.map((c) =>
    memberNone && c.field === 'members' ? { ...c, field: '', method: '' } : c
  )
  const fields = activeColumns.map((c) => c.field || null)
  const extraMemberIdx = memberNone
    ? []
    : activeColumns
      .filter((c) => !c.field && EXTRA_MEMBER_HEADER.test(toHalfWidth(c.header).trim()))
      .map((c) => c.idx)
  const extraFieldByIdx = new Map(extraMemberIdx.map((idx) => [idx, `__extraMember_${idx}`]))
  const fieldsWithExtras = fields.map((field, idx) => field || extraFieldByIdx.get(idx) || null)
  const mapped = mapRows(fieldsWithExtras, table)

  const skippedRows = []
  const warnings = []
  let warningCount = 0
  let failedCount = 0
  let duplicateCount = 0
  let unchangedCount = 0
  const items = []

  const addSkip = (line, reason, kind = 'failed') => {
    skippedRows.push({ line, reason })
    if (kind === 'duplicate') duplicateCount += 1
    else if (kind === 'unchanged') unchangedCount += 1
    else failedCount += 1
  }
  const addWarning = (line, message) => {
    warningCount += 1
    if (warnings.length < 30) warnings.push({ line, message })
  }

  for (let i = 0; i < mapped.rows.length; i += 1) {
    const row = mapped.rows[i] || {}
    const line = mapped.lines[i] ?? i + 2

    let memberSource = row.members ?? ''
    if (extraMemberIdx.length) {
      const extra = extraMemberIdx
        .map((idx) => String(row[`__extraMember_${idx}`] ?? '').trim())
        .filter(Boolean)
      if (extra.length) memberSource = [memberSource, ...extra].filter(Boolean).join('、')
    }
    let names = memberNone ? [] : splitNames(memberSource).map(cleanName).filter(Boolean)
    names = [...new Set(names)]

    const loc = resolveDormLocation(row.building, row.room)
    if (loc.error) {
      addSkip(line, loc.error)
      continue
    }
    if (!loc.room) {
      addSkip(line, '缺少宿舍号 / 房间号')
      continue
    }
    if (!memberNone && !names.length) {
      addSkip(line, '缺少学生姓名')
      continue
    }
    const building = loc.building || normalizeBuilding(overrides && overrides.defaultBuilding)
    const leader = cleanName(splitNames(row.leader)[0] || '')
    items.push({
      line,
      building,
      room: loc.room,
      names,
      leader,
      capacity: parsePositiveInt(row.capacity),
      date: String(row.date ?? '').trim(),
      issues: String(row.issues ?? '').trim(),
      status: String(row.status ?? '').trim()
    })
  }

  if (items.some((it) => !it.building)) {
    const totalRows = mapped.rows.length
    const autoBuildingIdx = fieldIdx('building')
    const currentBuilding = overridesColumns.building != null
      ? String(overridesColumns.building)
      : (autoBuildingIdx != null ? String(autoBuildingIdx) : '')
    const buildingQuestions = [
      {
        key: 'column:building',
        label: '「楼栋」对应文件里的哪一列？',
        type: 'select',
        options: [
          { value: '', label: '不指定列（使用下方统一楼栋）' },
          ...columnOptions
        ],
        value: currentBuilding
      },
      {
        key: 'defaultBuilding',
        label: '统一楼栋（文件里没有楼栋时填写，例如 1号楼）',
        type: 'text',
        placeholder: '例如：1号楼',
        value: String((overrides && overrides.defaultBuilding) || '')
      }
    ]
    const summary = `已读取《${fileName}》共 ${totalRows} 行，识别为「${sheet.label}」。`
      + `有部分行缺少楼栋信息：请确认楼栋所在列或填写统一楼栋，不需要逐行补录。`
      + `已跳过 ${skippedRows.length} 行（如缺少房间号或姓名）。`
    return invalidPlan({
      collection: sheet.collection,
      sheet,
      fileName,
      totalRows,
      summary,
      skippedRows,
      warnings,
      questions: buildingQuestions
    })
  }

  const studentByClean = new Map()
  for (const s of students || []) {
    const name = cleanName(s && s.name)
    if (name && !studentByClean.has(name)) studentByClean.set(name, String(s.name || name).trim())
  }

  const existingByKey = new Map()
  const existingOccupancy = new Map()
  for (const rec of existingRecords || []) {
    if (!rec || typeof rec !== 'object') continue
    const b = normalizeBuilding(rec.building)
    const r = normalizeRoom(rec.room)
    if (!b || !r) continue
    const key = `${b}|${r}`
    if (!existingByKey.has(key)) existingByKey.set(key, rec)
    for (const name of splitNames(rec.members).map(cleanName).filter(Boolean)) {
      if (!existingOccupancy.has(name)) {
        existingOccupancy.set(name, { key, label: `${String(rec.building || b).trim()}${String(rec.room || r).trim()}` })
      }
    }
  }

  const groups = new Map()
  const fileStudentRoom = new Map()
  for (const item of items) {
    const key = `${item.building}|${item.room}`
    const roomLabel = `${item.building}${item.room}`
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        building: item.building,
        room: item.room,
        line: item.line,
        names: [],
        nameSet: new Set(),
        leader: '',
        capacity: 0,
        date: '',
        issues: '',
        status: ''
      }
      groups.set(key, group)
    }

    for (const name of item.names) {
      const canonical = studentByClean.get(name) || name
      if (!studentByClean.has(name)) addWarning(item.line, `学生「${name}」不在学生名单，按原文保留`)
      const inFile = fileStudentRoom.get(canonical)
      if (inFile && inFile.key !== key) {
        addSkip(item.line, `重复分配：${canonical} 已在 ${inFile.label}（第 ${inFile.line} 行），本行未导入`, 'duplicate')
        continue
      }
      const inStore = existingOccupancy.get(canonical)
      if (inStore && inStore.key !== key) {
        addSkip(item.line, `重复分配：${canonical} 已在现有宿舍 ${inStore.label}，未重复导入`, 'duplicate')
        continue
      }
      if (group.nameSet.has(canonical)) {
        addSkip(item.line, `重复：${canonical} 在「${roomLabel}」名单中重复出现，已自动去重`, 'duplicate')
        continue
      }
      group.nameSet.add(canonical)
      group.names.push(canonical)
      if (!fileStudentRoom.has(canonical)) {
        fileStudentRoom.set(canonical, { key, label: roomLabel, line: item.line })
      }
    }

    if (item.leader) {
      const leader = studentByClean.get(item.leader) || item.leader
      if (!group.leader) group.leader = leader
      else if (group.leader !== leader) addWarning(item.line, `「${roomLabel}」舍长不一致，保留「${group.leader}」`)
    }
    if (item.capacity > group.capacity) group.capacity = item.capacity
    if (item.date && !group.date) group.date = item.date
    if (item.issues && !group.issues) group.issues = item.issues
    if (item.status && !group.status) group.status = item.status
  }

  const records = []
  const lines = []
  const changes = []
  let studentCount = 0

  for (const group of groups.values()) {
    if (!memberNone && !group.names.length) continue
    if (group.leader && group.names.length && !group.nameSet.has(group.leader)) {
      addWarning(group.line, `「${group.building}${group.room}」舍长「${group.leader}」不在本宿舍成员中`)
    }
    const existing = existingByKey.get(group.key)
    const building = existing && existing.building ? String(existing.building) : group.building
    const room = existing && existing.room ? String(existing.room) : group.room
    const roomLabel = `${building}${room}`
    const members = joinNames(group.names)
    /** @type {Record<string, any>} */
    const raw = { building, room }
    if (group.capacity > 0) raw.capacity = group.capacity
    else if (!existing) raw.capacity = Math.max(4, group.names.length)
    if (!memberNone) raw.members = members
    else if (!existing) raw.members = ''
    if (group.leader) raw.leader = group.leader
    else if (existing && existing.leader && group.names.length && !group.nameSet.has(cleanName(existing.leader))) raw.leader = ''
    if (group.date) raw.date = group.date
    if (group.issues) raw.issues = group.issues
    if (group.status) raw.status = group.status
    else if (!existing) raw.status = '正常'

    if (existing) {
      const changed = Object.keys(raw).some((key) =>
        key !== 'building' && key !== 'room' && !sameDormValue(key, existing[key], raw[key])
      )
      if (!changed) {
        addSkip(group.line, `重复：${roomLabel} 与现有宿舍记录一致，无需更新`, 'unchanged')
        continue
      }
      const { oldParts, newParts } = describeDormChange(raw, existing)
      if (changes.length < 60) {
        changes.push({ label: roomLabel, old: oldParts.join('；'), new: newParts.join('；') })
      }
    } else if (changes.length < 60) {
      const parts = []
      if (!memberNone) parts.push(`成员：${members || '无'}`)
      if (raw.capacity) parts.push(`可住人数：${raw.capacity}`)
      changes.push({ label: `新增 ${roomLabel}`, old: '', new: parts.join('；') || '新增宿舍' })
    }
    records.push(raw)
    lines.push(group.line)
    studentCount += group.names.length
  }

  const totalRows = mapped.rows.length
  const plan = planRows(existingRecords || [], records, {
    collection: 'dorm',
    sheet,
    students: students || [],
    settings: settings || {},
    journal: true,
    detail: true,
    lines
  })
  for (const sr of plan.stat.skippedRows || []) {
    addSkip(sr.line, sr.reason)
  }

  const validGroupCount = [...groups.values()].filter((g) => memberNone || g.names.length > 0).length
  const stats = emptyStats(totalRows)
  stats.added = plan.stat.added
  stats.updated = plan.stat.updated
  stats.validRows = stats.added + stats.updated
  stats.skipped = skippedRows.length
  stats.failed = failedCount
  stats.duplicates = duplicateCount
  stats.unchanged = unchangedCount
  stats.warnings = warningCount
  stats.rooms = validGroupCount
  stats.students = studentCount

  const recognized = recognizedText(mappedColumns)
  const summaryParts = [
    `已读取《${fileName}》共 ${totalRows} 行，识别为「${sheet.label}」，识别到 ${recognized}。`,
    `整理为 ${validGroupCount} 间宿舍、${studentCount} 名学生；可导入新增 ${stats.added} 间、更新 ${stats.updated} 间。`
  ]
  if (skippedRows.length) {
    const breakdown = []
    if (failedCount) breakdown.push(`失败 ${failedCount}`)
    if (duplicateCount) breakdown.push(`重复 ${duplicateCount}`)
    if (unchangedCount) breakdown.push(`无变化 ${unchangedCount}`)
    summaryParts.push(`跳过 ${skippedRows.length} 行${breakdown.length ? `（${breakdown.join('、')}）` : ''}，详见下方条目。`)
  }
  if (warningCount) summaryParts.push(`另有 ${warningCount} 条提示（如姓名不在学生名单）。`)
  if (!stats.validRows) {
    summaryParts.push('没有可写入的新增或变更，本次不会改动现有数据。')
  } else {
    summaryParts.push('确认后才会写入；导入前会自动备份，可在操作日志或此卡片中整体撤销。')
  }

  return {
    kind: stats.validRows > 0 ? 'ready' : 'invalid',
    collection: 'dorm',
    label: sheet.label,
    title: `导入${sheet.label}`,
    fileName,
    summary: summaryParts.join(''),
    stats,
    questions: [],
    skippedRows,
    failures: skippedRows,
    warnings,
    changes,
    preparedRows: records,
    lines,
    plan
  }
}

/**
 * 上传材料原样计划。
 *
 * 当表头/文件名都识别不出业务模块时，不走 DATA_SHEETS、不猜主键、不补默认字段；
 * 直接把上传文件的表头和行保存为材料快照。只有导入者明确说"要导入到某模块"时
 * 才继续走业务映射，避免自动改写原始字段。
 */
function materialPlan({ table, fileName, content = {}, overrides = {}, existingRecords = [] }) {
  const sheetView = buildMaterialSheet({
    matrix: [table.headers, ...table.rows],
    lines: [1, ...(table.lines.length ? table.lines : table.rows.map((_, i) => i + 2))],
    headerRow: 0
  })
  const candidate = buildMaterialRecord({
    fileName: String(fileName || '未命名文件'),
    fileType: String(content.fileType || ''),
    sheetName: String(content.sheetName || fileName || '未命名文件'),
    view: sheetView,
    id: uid('material')
  })
  const duplicate = (Array.isArray(existingRecords) ? existingRecords : []).some(existing =>
    materialContentMatches(existing, candidate)
  )
  const totalRows = sheetView.rows.length
  const stats = emptyStats(totalRows)
  stats.validRows = duplicate ? 0 : totalRows
  stats.added = duplicate ? 0 : totalRows
  stats.duplicates = duplicate ? totalRows : 0
  stats.skipped = duplicate ? totalRows : 0
  const columns = sheetView.columns
  const summary = duplicate
    ? `已读取《${fileName}》${totalRows} 行、${columns.length} 列；本机已有一模一样的材料，本次不会重复写入。字段名、列顺序与内容保持不变。`
    : `系统里没有完全对应的业务模板，按上传文件原样处理：将保存 ${totalRows} 行、${columns.length} 列。字段名、列顺序与内容保持不变，不新增默认字段，也不替换成系统叫法。确认后才会写入；导入前会自动备份，可整体撤销。`
  return {
    kind: duplicate ? 'invalid' : 'ready',
    collection: 'materials',
    label: '上传材料',
    title: '上传材料原样导入',
    fileName,
    material: true,
    summary,
    stats,
    questions: [],
    skippedRows: duplicate ? [{ line: 1, reason: '内容与已有材料完全相同' }] : [],
    failures: [],
    warnings: [],
    changes: duplicate ? [] : [{
      label: String(fileName || '未命名文件'),
      old: '',
      new: `${totalRows} 行、${columns.length} 列：${columns.slice(0, 6).join('、')}${columns.length > 6 ? ` 等${columns.length}列` : ''}`
    }],
    preparedRows: sheetView.rows,
    lines: sheetView.rows.map(row => row.line),
    plan: {
      operations: duplicate ? [] : [{ type: 'create', collection: 'materials', record: candidate }],
      stat: { added: duplicate ? 0 : 1, updated: 0, skipped: 0, undo: { addedIds: duplicate ? [] : [candidate.id || ''], updated: [] } },
      records: duplicate ? [] : [candidate]
    }
  }
}

function genericRecordLabel(record, sheet) {
  const keys = [...(sheet.key || []), ...(sheet.keyAlt || [])]
  const parts = keys
    .map((k) => String((record && record[k]) ?? '').trim())
    .filter(Boolean)
  if (parts.length) return parts.slice(0, 3).join(' / ')
  const fields = [...(sheet.template || []), ...(sheet.fields || [])]
  for (const f of fields) {
    if (f && f.key && f.key !== 'id' && String((record && record[f.key]) ?? '').trim()) {
      return `${f.label || f.key}：${String(record[f.key]).trim().slice(0, 20)}`
    }
  }
  return '新增记录'
}

function summarizeRecord(record, sheet, maxFields = 3) {
  const fields = [...(sheet.template || []), ...(sheet.fields || [])]
  const seen = new Set()
  const parts = []
  for (const f of fields) {
    if (!f || !f.key || seen.has(f.key)) continue
    seen.add(f.key)
    const value = String((record && record[f.key]) ?? '').trim()
    if (!value) continue
    const label = String(f.label || f.key).replace(/【[^】]*】/g, '').trim()
    parts.push(`${label}：${value.length > 18 ? `${value.slice(0, 18)}…` : value}`)
    if (parts.length >= maxFields) break
  }
  return parts.join('；')
}

function buildGenericPlan({ sheet, table, fileName, overrides, students, existingRecords, settings, storeContext }) {
  const mappedInfo = mapColumns(sheet, table, settings, overrides)
  const columnOptions = columnOptionList(table, mappedInfo.columns)
  const mappedFields = new Set(mappedInfo.columns.map((c) => c.field).filter(Boolean))
  // 需要用户在「对列」这一步补认的关键列 = 记录身份（sheet.key）+ 模板里真正
  // 必填的列。挂学生身上的表（成绩/综测…）里「学号」是模板下载提示、不是硬门槛：
  // prepareRow 能只靠姓名反查学生名单认人（唯一命中即认），所以没有学号列的文件
  // 不该被「学号对应哪一列」卡死 —— 否则只写了姓名+学期+总分的综测表永远导不进去，
  // 成绩页一个都看不到（正是「智能体导入的综测看不到」的病根）。
  const requiredFields = [...new Set([
    ...(sheet.key || []),
    ...((sheet.template || []).filter((f) => f && f.required).map((f) => f.key)
      .filter((key) => !(sheet.student && key === 'studentNo')))
  ])]
  // 声明里 scope 的字段（综测的「学期」）是**手动填写的值**，不是文件里的一列：
  // 有 scope 声明的字段从「要认哪一列」的 requiredFields 里拿掉，改成一项文本问题，
  // 稍后统一注进每一行。
  const scopeKeys = new Set((sheet.scope || []).map((f) => f.key))
  const questions = []
  for (const field of requiredFields) {
    if (scopeKeys.has(field)) {
      // 文件里恰好也写了这列就照用文件值（后面注入时仍会以用户填写优先）
      if (mappedFields.has(field)) continue
      continue
    }
    if (mappedFields.has(field)) continue
    if (!field) continue
    const already = (overrides && overrides.columns && overrides.columns[field] != null)
      ? String(overrides.columns[field]) : ''
    questions.push({
      key: `column:${field}`,
      label: `「${fieldLabelOf(sheet, field)}」对应文件里的哪一列？`,
      type: 'select',
      options: columnOptions,
      value: already
    })
  }
  // scope 字段（学期）作为手动**选择**项：选项来自声明里的 `options`（官方写法的学期），
  // 与导入对话框同一份来源；没选就问一句，选过就用 overrides.scopeValues 里的值，不再重复问。
  for (const scopeField of sheet.scope || []) {
    if (mappedFields.has(scopeField.key)) continue
    // 优先用户已选的值（overrides.scopeValues），否则回落到声明的默认值（设置里的当前学期）。
    const current = (overrides && overrides.scopeValues && overrides.scopeValues[scopeField.key])
      || (typeof scopeField.default === 'function' ? String(scopeField.default(storeContext || {}) || '') : '')
    if (current) continue
    const options = typeof scopeField.options === 'function'
      ? (scopeField.options(storeContext || {}) || []).map((/** @type {any} */ v) => ({ value: String(v), label: String(v) }))
      : []
    questions.push({
      key: `scope:${scopeField.key}`,
      label: scopeField.label ? `请选择本次导入的「${scopeField.label}」` : `请选择「${scopeField.key}」`,
      type: options.length ? 'select' : 'text',
      options: options.length ? options : undefined,
      placeholder: String((scopeField && scopeField.example) ?? ''),
      value: String(current)
    })
  }
  if (questions.length) {
    const totalRows = (table.rows || []).length
    const summary = `已读取《${fileName}》共 ${totalRows} 行，识别为「${sheet.label}」，识别到 ${recognizedText(mappedInfo.columns)}。`
      + `还需要你确认 ${questions.length} 项关键列（${questions.map((q) => q.label).join('；')}），确认后会重新整理。`
    return invalidPlan({ collection: sheet.collection, sheet, fileName, totalRows, summary, questions })
  }

  const mapped = mapRows(mappedInfo.fields, table)
  // 把手动填写的 scope 值注入每一行（综测的「学期」）：用户选的值优先，其次回落声明的
  // 默认值（设置里的当前学期），最后才看文件里自己写的列。需求四：文件里已写学期且与
  // 所选（归一后）不一致时，不再静默覆盖 —— 显式记为该行跳过并说明原因（对应 dataSheets
  // 里 zongce scope 注释的「文件里自己写了学期且与所选不一致的行会提示丢弃」）。
  const scopeValues = (overrides && overrides.scopeValues) || {}
  const scopeConflictReasons = []
  const injectedRows = []
  mapped.rows.forEach((row, ri) => {
    const next = { ...row, __line: mapped.lines[ri] }
    let conflict = false
    for (const scopeField of sheet.scope || []) {
      const v = scopeValues[scopeField.key]
        || (typeof scopeField.default === 'function' ? String(scopeField.default(storeContext || {}) || '') : '')
      if (!v) continue
      const fileVal = String(next[scopeField.key] ?? '').trim()
      if (fileVal) {
        const normFile = matchTerm(fileVal)
        const normSel = matchTerm(v)
        if (normFile && normSel && normFile !== normSel) {
          scopeConflictReasons.push({
            line: mapped.lines[ri],
            reason: `文件里写的「${scopeField.label || scopeField.key}」为「${fileVal}」，与所选「${v}」不一致，已跳过`
          })
          conflict = true
          break
        }
      }
      next[scopeField.key] = v
    }
    if (!conflict) injectedRows.push(next)
  })
  const skippedRows = [...scopeConflictReasons]
  const prepareErrors = []
  let preparedRows = injectedRows
  if (typeof sheet.prepare === 'function') {
    const prepared = sheet.prepare(preparedRows, { store: storeContext || {} })
    if (prepared && Array.isArray(prepared.newCourses) && prepared.newCourses.length) {
      const totalRows = mapped.rows.length
      return invalidPlan({
        collection: sheet.collection,
        sheet,
        fileName,
        totalRows,
        summary: `已读取《${fileName}》共 ${totalRows} 行，识别为「${sheet.label}」。其中包含 ${prepared.newCourses.length} 门课程主数据里还没有的课程，`
          + '请先到「导入中心 → 成绩」导入这份成绩表并确认建课，再使用 AI 导入。现有数据没有改变。',
        skippedRows
      })
    }
    for (const err of (prepared && prepared.errors) || []) {
      prepareErrors.push({ line: err.line, reason: err.message || '预处理失败' })
    }
    preparedRows = ((prepared && prepared.rows) || []).map(({ __line, ...row }) => row)
  } else {
    preparedRows = preparedRows.map(({ __line, ...row }) => row)
  }

  const plan = planRows(existingRecords || [], preparedRows, {
    collection: sheet.collection,
    sheet,
    students: students || [],
    settings: settings || {},
    journal: true,
    detail: true,
    lines: mapped.lines
  })
  for (const sr of plan.stat.skippedRows || []) skippedRows.push({ line: sr.line, reason: sr.reason })
  for (const err of prepareErrors) skippedRows.push(err)

  const changes = []
  const oldById = new Map((existingRecords || []).filter((r) => r && r.id).map((r) => [String(r.id), r]))
  for (const op of plan.operations || []) {
    if (changes.length >= 60) break
    if (op.type === 'create') {
      const label = genericRecordLabel(op.record, sheet)
      changes.push({ label, old: '', new: summarizeRecord(op.record, sheet) || '新增记录' })
    } else if (op.type === 'update') {
      const before = oldById.get(String(op.id)) || {}
      const after = { ...before, ...(op.patch || {}) }
      const diffParts = []
      const oldParts = []
      const newParts = []
      for (const key of Object.keys(op.patch || {})) {
        if (key === 'revision' || key === 'updatedAt') continue
        const label = fieldLabelOf(sheet, key)
        const a = String(before[key] ?? '').trim()
        const b = String(op.patch[key] ?? '').trim()
        oldParts.push(`${label}：${a || '空'}`)
        newParts.push(`${label}：${b || '空'}`)
        diffParts.push(key)
        if (diffParts.length >= 3) break
      }
      changes.push({
        label: genericRecordLabel(after, sheet),
        old: oldParts.join('；') || '—',
        new: newParts.join('；') || '已更新'
      })
    }
  }

  const totalRows = mapped.rows.length
  const stats = emptyStats(totalRows)
  stats.added = plan.stat.added
  stats.updated = plan.stat.updated
  stats.validRows = stats.added + stats.updated
  stats.skipped = skippedRows.length
  stats.failed = skippedRows.length
  stats.rooms = 0
  stats.students = 0

  const summaryParts = [
    `已读取《${fileName}》共 ${totalRows} 行，识别为「${sheet.label}」，识别到 ${recognizedText(mappedInfo.columns)}。`,
    `可导入新增 ${stats.added} 条、更新 ${stats.updated} 条。`
  ]
  if (skippedRows.length) summaryParts.push(`跳过 ${skippedRows.length} 行，详见下方条目。`)
  if (!stats.validRows) summaryParts.push('没有可写入的新增或变更，本次不会改动现有数据。')
  else summaryParts.push('确认后才会写入；导入前会自动备份，可在操作日志或此卡片中整体撤销。')

  // 忽略列留痕：用户明确选「忽略」的列，写进 warnings，导入报告里可见，不静默消失。
  const ignoredHeaders = Object.values((overrides && overrides.ignoredColumns) || {}).filter(Boolean)
  // 未识别列提示：表头非空、没认成任何字段、也未被忽略的列，如实列出，不再静默丢弃。
  const unrecognizedHeaders = mappedInfo.columns
    .filter((/** @type {any} */ c) => String(c.header || '').trim() && !c.field && !c.ignored)
    .map((/** @type {any} */ c) => String(c.header).trim())
  const warnings = []
  for (const h of ignoredHeaders) warnings.push({ line: 0, message: `已按你的选择忽略列「${h}」，本次未导入` })
  for (const h of unrecognizedHeaders) warnings.push({ line: 0, message: `列「${h}」未识别，本次未导入（可在识别报告里查看并重新映射）` })
  if (ignoredHeaders.length) summaryParts.push(`已忽略 ${ignoredHeaders.length} 列（${ignoredHeaders.join('、')}）。`)
  else if (unrecognizedHeaders.length) summaryParts.push(`有 ${unrecognizedHeaders.length} 列未识别（${unrecognizedHeaders.join('、')}），本次未导入。`)

  return {
    kind: stats.validRows > 0 ? 'ready' : 'invalid',
    collection: sheet.collection,
    label: sheet.label,
    title: `导入${sheet.label}`,
    fileName,
    summary: summaryParts.join(''),
    stats,
    questions: [],
    skippedRows,
    failures: skippedRows,
    warnings,
    changes,
    preparedRows,
    lines: mapped.lines,
    plan
  }
}

/**
 * 构造导入计划（纯计算：不碰 store、不写库）。
 * @param {{
 *   table: { headers?: any[], rows?: any[][], lines?: number[] },
 *   fileName?: string,
 *   userText?: string,
 *   collection: string,
 *   overrides?: { columns?: Record<string, any>, defaultBuilding?: string, memberNone?: boolean },
 *   students?: any[],
 *   existingRecords?: any[],
 *   settings?: Record<string, any>,
 *   storeContext?: Record<string, any>
 * }} input
 */
export function buildImportPlan(input) {
  const {
    table, fileName = '', collection, overrides = {},
    students = [], existingRecords = [], settings = {}, storeContext, content = {}, allowMaterial = false,
    targetExplicit = false
  } = input || {}
  const safeTable = {
    headers: Array.isArray(table && table.headers) ? table.headers : [],
    rows: Array.isArray(table && table.rows) ? table.rows : [],
    lines: Array.isArray(table && table.lines) ? table.lines : []
  }
  const sheet = getSheet(collection)
  if (!sheet || !isListSheet(sheet)) {
    if (allowMaterial || !targetExplicit) return materialPlan({ table: safeTable, fileName, content, overrides, existingRecords })
    return invalidPlan({
      collection: collection || '',
      sheet: sheet || null,
      fileName,
      totalRows: safeTable.rows.length,
      summary: collection
        ? `「${(sheet && sheet.label) || collection}」暂不支持文件列表导入，请到「导入中心」处理。`
        : '没有识别到要导入的模块，请先选择目标模块。'
    })
  }
  if (!safeTable.headers.length) {
    return invalidPlan({
      collection,
      sheet,
      fileName,
      totalRows: safeTable.rows.length,
      summary: `《${fileName}》里没有读到表头，无法识别字段。请保留第一行表头（如 楼栋、宿舍号、姓名）后再上传。`
    })
  }
  if (!safeTable.rows.length) {
    return invalidPlan({
      collection,
      sheet,
      fileName,
      totalRows: 0,
      summary: `《${fileName}》里没有读到数据行，请确认表头下方有名单数据后再上传。`
    })
  }
  if (sheet.collection === 'dorm') {
    return buildDormPlan({ sheet, table: safeTable, fileName, overrides, students, existingRecords, settings })
  }
  // 学业成绩的「宽表」形状（一行一个学生、多门课各占一列）：科目名是动态的、
  // 每学期不同，不能问「科目对应哪一列」。这里复用 ImportDialog 同一套宽表识别与
  // 转置（utils/scoreWide.js），把宽表转成长表后再走通用长表计划，科目自动从
  // 表头里取、学期从文件名/下拉里注入，不产生「科目/学期对应哪一列」的追问。
  if (sheet.wideShape) {
    const wide = asScoreWide(safeTable)
    if (wide) {
      const meta = examMetaFromFileName(fileName)
      // 考试名称必填（成绩身份 = 谁 + 科目 + 考试名称）：先从文件名取，取不到兜底「期末成绩」，
      // 不再追问「考试名称对应哪一列」。
      const examName = meta.examName || '期末成绩'
      // 学期走 scope 下拉（不写进表头、不追问「学期对应哪一列」）：文件名认得出来就作为默认值，
      // 认不出就让用户在下拉里选，选之前不注入。
      const termDefault = meta.term || (overrides && overrides.scopeValues && overrides.scopeValues.term || '')
      const { rows, lines, errors } = parseScoreWide(wide, { examName, term: '' })
      if (rows.length) {
        return buildGenericPlan({
          sheet,
          table: {
            headers: ['姓名', '学号', '科目', '分数', '考试'],
            rows: rows.map(r => [r.studentName, r.studentNo, r.subject, r.score, examName]),
            lines
          },
          fileName,
          overrides: { ...(overrides || {}), scopeValues: { ...((overrides && overrides.scopeValues) || {}), term: termDefault } },
          students, existingRecords, settings, storeContext
        })
      }
      // 转置后没有数据行：把空表/全空成绩的情况如实交代，不硬编一条计划。
      return invalidPlan({
        collection, sheet, fileName, totalRows: safeTable.rows.length,
        summary: `《${fileName}》识别为「${sheet.label}」宽表，但没有可导入的成绩数据（可能所有科目列都为空）。`,
        skippedRows: (errors || []).map((e) => ({ line: e.line, reason: e.reason }))
      })
    }
  }
  return buildGenericPlan({ sheet, table: safeTable, fileName, overrides, students, existingRecords, settings, storeContext })
}
