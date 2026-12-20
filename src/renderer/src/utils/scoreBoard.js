/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


/**
 * 成绩看板的取数（学业 / 绩点 / 综测 × 班级卡片 / 班级排名 / 专业排名）。
 *
 * 从 `views/Scores.vue` 拆出来：那个文件 1124 行里脚本占 650 行，几乎全是
 * 这一层；而它的历史正好是"同一件事写好几遍"的历史 —— 及格率曾在页面与 AI
 * 各有一套（绝对分 vs 得分率）、绩点换算手抄过一份、"每科最新成绩"的排法与
 * scoreStats 不同…… 收口到 `scoreStats.js` 之后，剩下这些"把记录汇总成卡片
 * 与名次"的算法也该有个能被单测的地方：卡片上的数字与名次错一位，页面上
 * 看不出任何异常。
 *
 * 全是纯函数：入参是 store 里的那几张表 + 已经建好的姓名索引 + 学期筛选，
 * 不读 store、不认识 Vue。调用方只做接线与排版。
 *
 * 口径一律来自 `scoreStats.js` / `scoreIndex.js`，这里不定义阈值、不自己
 * `filter().length`：
 *   · 及格/优秀按**得分率**（PASS_RATIO / EXCELLENT_RATIO），不看绝对分；
 *   · 没填分数的记录不进分母（`aggregateRates` / `computeScoreStats` 保证）；
 *   · 加权均分取"每科最新已出成绩"。
 */
import { computeScoreStats, examOrder, isPassing, isRecordPassed, aggregateRates, scoreToGpa } from './scoreStats'
import { scoreRecsOf, zongceRecsOf } from './scoreIndex'
import { termsInUse } from './term'

const round1 = (/** @type {any} */ n) => Math.round(n * 10) / 10
const round2 = (/** @type {any} */ n) => Math.round(n * 100) / 100

/* ─────────────────────── 下拉选项 ─────────────────────── */

/**
 * 学业学期下拉，新的在前。
 *
 * 原先这里从 `examName` 里正则抠学期名 —— 只认得"学期写在考试名称里"的成绩。
 * 而成绩的学期现在有 `term` 字段（老数据仍旧没有），也可能是按考试日期推断的，
 * 所以改走 `termOf`：**凡是能被筛出来的学期，都在下拉里**。反过来，只从
 * examName 抠的那一版会漏掉"考试名称没写学期"的那批，用户在页面上选不到它们
 * 所属的学期（那些成绩就永远只能混在「全部」里看）。
 */
/** @param {any} scores */
export function buildSemesterList(scores) {
  return termsInUse('scores', scores)
}

/** 综测学期下拉（综测的 term 就是学期本名，不用推断） */
/** @param {any} zongce */
export function buildZongceTermList(zongce) {
  return termsInUse('zongce', zongce)
}

/* ─────────────────────── 单人取数 ─────────────────────── */

/**
 * 学业成绩的单人取数。
 *
 * 排名分（`pct`）用**平均得分率**而不是平均分：满分 150 的考试和满分 100 的
 * 考试放进同一张榜，只有得分率是可比的。原来这里自己拼了一套
 * `parseFloat(score) || 0` + `parseFloat(fullScore) || 100` —— 看着和
 * scoreStats 的 fullScoreOf 一样，但**没填分数的记录算成 0 分**参与平均，
 * 一条「重修中」就能把一个学生的排名分拽下来。现在整段走 aggregateRates。
 */
/**
 * @param {any} index
 * @param {any} creditOptions
 */
export function makeScoreMetrics(index, creditOptions) {
  const recs = (/** @type {any} */ name, /** @type {any} */ sem) => scoreRecsOf(index, name, sem)
  // 兼容旧调用（单个 resolver）；新调用传
  // { courseCreditResolver, creditResolver }，让课程主数据优先。
  const options = typeof creditOptions === 'function'
    ? { creditResolver: creditOptions }
    : (creditOptions || {})

  /** @param {any} name @param {any} sem */
  function pct(name, sem) {
    const list = recs(name, sem)
    if (!list.length) return null
    const { avgRate } = aggregateRates(list)
    return avgRate === null ? null : round1(avgRate)
  }
  /** @param {any} name @param {any} sem */
  function avg(name, sem) {
    const list = recs(name, sem)
    if (!list.length) return null
    const v = computeScoreStats(list, options).avg
    return v === null ? null : round1(v)
  }
  /** @param {any} name @param {any} sem */
  function failCount(name, sem) {
    return recs(name, sem).filter((/** @type {any} */ r) => isPassing(r) === false).length
  }
  /** @param {any} name @param {any} sem */
  function gpa(name, sem) {
    const list = recs(name, sem)
    if (!list.length) return null
    return computeScoreStats(list, options).gpa
  }
  return { recs, pct, avg, failCount, gpa }
}

/** 综测的单人取数：历年平均总分 / 最新学期等级 / 指定学期总分与等级 */
/** @param {any} index */
/** 需求四：学年统计不双算——有分学期记录时用学期记录（学年记录是派生的、不叠加进平均），
 *  只有学年记录时才用学年值。 */
function zongceEffectiveRecords(/** @type {any[]} */ records) {
  const list = Array.isArray(records) ? records : []
  const semesters = list.filter((/** @type {any} */ z) => /学年第[一二]学期$/.test(String((z && z.term) || '')))
  return semesters.length ? semesters : list
}

export function makeZongceMetrics(index) {
  /** @type {(name: any, term?: any) => any[]} */
  const recs = (name, term) => zongceRecsOf(index, name, term)

  /** @param {any} name */
  function avgTotal(name) {
    const list = zongceEffectiveRecords(recs(name))
    if (!list.length) return null
    return round1(list.reduce((/** @type {any} */ a, /** @type {any} */ z) => a + (parseFloat(z.total) || 0), 0) / list.length)
  }
  /** @param {any} name */
  function latestGrade(name) {
    const list = zongceEffectiveRecords(recs(name))
    if (!list.length) return ''
    const sorted = [...list].sort((/** @type {any} */ a, /** @type {any} */ b) => (a.term || '').localeCompare(b.term || ''))
    return sorted[sorted.length - 1].grade || ''
  }
  /** @param {any} name @param {any} term */
  function totalFor(name, term) {
    if (term) {
      // 原来这里是 `store.zongce.find(...)`：一条 term 条件下的查询要把整张表
      // 从头扫一遍。走索引后先取这个人的几条，再在几条里找。
      const rec = recs(name, term)[0]
      return rec ? parseFloat(rec.total) : null
    }
    return avgTotal(name)
  }
  /** @param {any} name @param {any} term */
  function gradeOf(name, term) {
    if (term) return recs(name, term)[0]?.grade || ''
    return latestGrade(name)
  }
  return { recs, avgTotal, latestGrade, totalFor, gradeOf }
}

/* ─────────────────────── 分组与排名 ─────────────────────── */

/**
 * 按班级分组：`[{ className, names }]`。
 *
 * 三处班级卡片原来是各写一遍同样的 8 行 Map 累积。分组口径（同一份
 * `store.students`、保持表内顺序、按 className 成组）只该有一处。
 */
/** @param {any[]} students */
export function groupNamesByClass(students) {
  const map = new Map()
  for (const s of students || []) {
    if (!map.has(s.class)) map.set(s.class, { className: s.class, names: [] })
    map.get(s.class).names.push(s.name)
  }
  return [...map.values()]
}

/**
 * 排名表：按取值排序、从 1 编号。
 *
 * 六个榜（学业 / 绩点 / 综测 × 班级 / 专业）只有"取什么值、带哪些列"不同，
 * 排序与编号是同一件事 —— 写六遍的话，早晚有一处变成"同分并列"或者
 * "取值为空的也进榜"。
 *
 * @param {string[]} names 参榜名单（顺序即同分时的先后：稳定排序）
 * @param {(name:string) => number|null} valueOf 排名依据；null = 不进榜
 * @param {(name:string) => Object} [extraOf] 该行随带的列
 */
export function buildRanks(names, valueOf, extraOf) {
  const scored = (names || [])
    .map(name => ({ name, extra: extraOf ? extraOf(name) : {}, v: valueOf(name) }))
    .filter(r => r.v != null)
    .sort((/** @type {any} */ a, /** @type {any} */ b) => b.v - a.v)
  return scored.map((r, i) => ({ name: r.name, ...r.extra, rank: i + 1 }))
}

/* ─────────────────────── 学业 ─────────────────────── */

/** 学业总览：覆盖人数 / 加权均分 / 及格率 / 优秀率（按学期筛选） */
/**
 * @param {any} scores
 * @param {any} metrics
 * @param {any} sem
 */
export function buildAcademicStats(scores, metrics, sem) {
  const recs = (scores || []).filter((/** @type {any} */ r) => !sem || (r.examName || '').includes(sem))
  const names = new Set(recs.map((/** @type {any} */ r) => r.studentName))
  if (!recs.length || !names.size) return { count: 0, avgScore: '-', passRate: '-', excellentRate: '-' }
  const avgs = [...names].map(n => metrics.avg(n, sem)).filter(a => a != null)
  const avg = avgs.length ? avgs.reduce((a, b) => a + b, 0) / avgs.length : 0
  const rates = aggregateRates(recs)
  return {
    count: names.size,
    avgScore: round1(avg),
    passRate: rates.passRate === null ? '-' : rates.passRate,
    excellentRate: rates.excellentRate === null ? '-' : rates.excellentRate
  }
}

/** 学业班级卡片（不及格人次 + 班级加权均分 + 班级及格率） */
/**
 * @param {any} students
 * @param {any} metrics
 * @param {any} sem
 */
export function buildAcademicClassCards(students, metrics, sem) {
  return groupNamesByClass(students).map(g => {
    // 班级的及格率是**把全班记录汇总后**算的一个比例，不是"各班及格率再平均"。
    // 用 aggregateRates 汇总是同一个函数，但注意它的入参是记录数组而不是
    // 每人一个率 —— 按人次算，与卡片上「不及格 N 人次」的措辞一致。
    /** @type {any[]} */
    const all = []
    let hasScore = 0
    g.names.forEach((/** @type {any} */ name) => {
      const recs = metrics.recs(name, sem)
      if (!recs.length) return
      hasScore++
      all.push(...recs)
    })
    if (!hasScore) return null
    const rates = aggregateRates(all)
    const avgs = g.names.map((/** @type {any} */ n) => metrics.avg(n, sem)).filter((/** @type {any} */ a) => a != null)
    return {
      className: g.className,
      count: hasScore,
      totalCount: g.names.length,
      failTimes: rates.failed,
      avgScore: avgs.length ? round1(avgs.reduce((/** @type {any} */ a, /** @type {any} */ b) => a + b, 0) / avgs.length) : '-',
      passRate: rates.passRate === null ? '-' : rates.passRate,
      label: sem || '总成绩'
    }
  }).filter(Boolean).sort((/** @type {any} */ a, /** @type {any} */ b) => a.className.localeCompare(b.className, 'zh'))
}

/** 班级学业统计（当前班：人次不及格 + 加权平均分 + 及格率） */
/**
 * @param {any} names
 * @param {any} metrics
 * @param {any} sem
 */
export function buildClassAcademicStats(names, metrics, sem) {
  /** @type {any[]} */
  const all = []
  let hasScore = 0
  ;(names || []).forEach((/** @type {any} */ name) => {
    const recs = metrics.recs(name, sem)
    if (!recs.length) return
    hasScore++
    all.push(...recs)
  })
  if (!hasScore) return { count: 0, failTimes: 0, avgScore: '-', passRate: '-' }
  const rates = aggregateRates(all)
  const avgs = names.map((/** @type {any} */ n) => metrics.avg(n, sem)).filter((/** @type {any} */ a) => a != null)
  return {
    count: hasScore,
    failTimes: rates.failed,
    avgScore: avgs.length ? round1(avgs.reduce((/** @type {any} */ a, /** @type {any} */ b) => a + b, 0) / avgs.length) : '-',
    passRate: rates.passRate === null ? '-' : rates.passRate
  }
}

/* ─────────────────────── 绩点 ─────────────────────── */

/** 绩点班级卡片（满绩点 4.0） */
/**
 * @param {any} students
 * @param {any} metrics
 * @param {any} sem
 */
export function buildGpaClassCards(students, metrics, sem) {
  return groupNamesByClass(students).map(g => {
    const rows = g.names.map((/** @type {any} */ name) => ({ gpa: metrics.gpa(name, sem) })).filter((/** @type {any} */ r) => r.gpa != null)
    if (!rows.length) return null
    return {
      className: g.className,
      count: rows.length,
      totalCount: g.names.length,
      avgGpa: round2(rows.reduce((/** @type {any} */ a, /** @type {any} */ b) => a + b.gpa, 0) / rows.length),
      bestGpa: Math.max(...rows.map((/** @type {any} */ r) => r.gpa))
    }
  }).filter(Boolean).sort((/** @type {any} */ a, /** @type {any} */ b) => a.className.localeCompare(b.className, 'zh'))
}

/** 绩点总览：覆盖人数 / 平均绩点 / 最高绩点 */
/**
 * @param {any} scores
 * @param {any} metrics
 * @param {any} sem
 */
export function buildGpaStats(scores, metrics, sem) {
  const names = new Set((scores || []).filter((/** @type {any} */ r) => !sem || (r.examName || '').includes(sem)).map((/** @type {any} */ r) => r.studentName))
  const gpas = [...names].map(n => metrics.gpa(n, sem)).filter(g => g != null)
  if (!gpas.length) return { count: 0, avg: '-', max: '-' }
  const avg = gpas.reduce((a, b) => a + b, 0) / gpas.length
  return { count: names.size, avg: round2(avg), max: Math.max(...gpas) }
}

/* ─────────────────────── 综测 ─────────────────────── */

/** 综测总览（按选中学期，满分 100） */
/**
 * @param {any} zongce
 * @param {any} zMetrics
 * @param {any} term
 */
export function buildZongceCardStats(zongce, zMetrics, term) {
  const names = new Set((zongce || []).filter((/** @type {any} */ z) => !term || z.term === term).map((/** @type {any} */ z) => z.studentName))
  const totals = [...names].map(n => zMetrics.totalFor(n, term)).filter(t => t != null)
  if (!totals.length) return { count: 0, avgTotal: '-', maxTotal: '-' }
  return {
    count: names.size,
    avgTotal: round1(totals.reduce((a, b) => a + b, 0) / totals.length),
    maxTotal: Math.max(...totals)
  }
}

/** 综测班级卡片 */
/**
 * @param {any} students
 * @param {any} zMetrics
 * @param {any} term
 */
export function buildZongceClassCards(students, zMetrics, term) {
  return groupNamesByClass(students).map(g => {
    const rows = g.names.map((/** @type {any} */ name) => ({ total: zMetrics.totalFor(name, term) })).filter((/** @type {any} */ r) => r.total != null)
    if (!rows.length) return null
    return {
      className: g.className,
      count: rows.length,
      totalCount: g.names.length,
      avgTotal: round1(rows.reduce((/** @type {any} */ a, /** @type {any} */ b) => a + b.total, 0) / rows.length),
      bestTotal: Math.max(...rows.map((/** @type {any} */ r) => r.total))
    }
  }).filter(Boolean).sort((/** @type {any} */ a, /** @type {any} */ b) => a.className.localeCompare(b.className, 'zh'))
}

/** 综测班级统计（当前班：平均分 + 最高分） */
/**
 * @param {any} names
 * @param {any} zMetrics
 * @param {any} term
 */
export function buildClassZongceStats(names, zMetrics, term) {
  const totals = (names || []).map((/** @type {any} */ n) => zMetrics.totalFor(n, term)).filter((/** @type {any} */ t) => t != null)
  if (!totals.length) return { count: 0, avgTotal: '-', maxTotal: '-' }
  return {
    count: totals.length,
    avgTotal: round1(totals.reduce((/** @type {any} */ a, /** @type {any} */ b) => a + b, 0) / totals.length),
    maxTotal: Math.max(...totals)
  }
}

/* ─────────────────────── 专业排名（跨班） ─────────────────────── */

/**
 * 把「专业成绩池」记录按学生聚合成专业排名。
 *
 * 根因：专业排名以前只用名册里的学生名单（只覆盖当前一个班），而上传的专业成绩表
 * 里含整个专业的多个班；于是「上传了全专业数据、页面却只显示一个班」。这里把传入的
 * 记录（可跨班）按学生姓名聚合，加权平均分（有学分按分数学分加权，无学分退化为简单
 * 均值）排序后给名次。
 *
 * @param {any[]} records
 * @param {{major?: string, term?: string, classOf?: (name:string)=>string,
 *   resolveName?: (name?:string, no?:string)=>string}} [options]
 */
export function buildMajorAcademicRanks(records, options = {}) {
  const { major = '', term = '', classOf, resolveName } = options
  const byStudent = new Map()
  for (const r of (records || [])) {
    if (major && String(r.major || '') && String(r.major) !== major) continue
    if (term && String(r.term || '') && String(r.term) !== term) continue
    // 同时读学号与姓名：优先用档案解析出的真实姓名（resolveName 按学号/姓名回查），
    // 否则回落到记录里自带的姓名/学号，避免「只有学号时把学号当姓名显示」。
    const resolved = typeof resolveName === 'function' ? resolveName(r.studentName, r.studentNo) : ''
    const name = String(resolved || r.studentName || r.studentNo || '').trim()
    const v = Number(r.score)
    if (!name || !Number.isFinite(v)) continue
    let b = byStudent.get(name)
    if (!b) {
      const cls = String(r.className || (typeof classOf === 'function' ? classOf(name) : '') || '')
      b = { name, cls, sum: 0, creditSum: 0, n: 0 }
      byStudent.set(name, b)
    }
    if (!b.cls && r.className) b.cls = String(r.className)
    const c = Number(r.credit)
    if (Number.isFinite(c) && c > 0) { b.sum += v * c; b.creditSum += c; b.n += 1 }
    else { b.sum += v; b.n += 1 }
  }
  const rows = [...byStudent.values()].map((b) => ({
    name: b.name,
    cls: b.cls,
    avg: b.creditSum > 0 ? Math.round((b.sum / b.creditSum) * 10) / 10 : (b.n > 0 ? Math.round((b.sum / b.n) * 10) / 10 : 0)
  }))
  rows.sort((a, b) => (b.avg - a.avg) || String(a.name).localeCompare(String(b.name), 'zh-Hans-CN', { numeric: true }))
  return rows.map((r, i) => ({ ...r, rank: i + 1 }))
}

/**
 * 把「专业综测池」记录按学生聚合成专业综测排名（按总分的多学期均值）。
 * @param {any[]} records
 * @param {{major?: string, term?: string, classOf?: (name:string)=>string,
 *   resolveName?: (name?:string, no?:string)=>string}} [options]
 */
export function buildMajorZongceRanks(records, options = {}) {
  const { major = '', term = '', classOf, resolveName } = options
  const byStudent = new Map()
  for (const r of (records || [])) {
    if (major && String(r.major || '') && String(r.major) !== major) continue
    if (term && String(r.term || '') && String(r.term) !== term) continue
    const resolved = typeof resolveName === 'function' ? resolveName(r.studentName, r.studentNo) : ''
    const name = String(resolved || r.studentName || r.studentNo || '').trim()
    const v = Number(r.total)
    if (!name || !Number.isFinite(v)) continue
    let b = byStudent.get(name)
    if (!b) {
      const cls = String(r.className || (typeof classOf === 'function' ? classOf(name) : '') || '')
      b = { name, cls, sum: 0, n: 0 }
      byStudent.set(name, b)
    }
    if (!b.cls && r.className) b.cls = String(r.className)
    b.sum += v; b.n += 1
  }
  const rows = [...byStudent.values()].map((b) => ({
    name: b.name,
    cls: b.cls,
    total: b.n > 0 ? Math.round((b.sum / b.n) * 10) / 10 : 0
  }))
  rows.sort((a, b) => (b.total - a.total) || String(a.name).localeCompare(String(b.name), 'zh-Hans-CN', { numeric: true }))
  return rows.map((r, i) => ({ ...r, rank: i + 1 }))
}

/* ─────────────────────── 成绩明细（抽屉） ─────────────────────── */

/**
 * 按科目分组。
 *
 * 时间线顺序：先学期、再 首考→补考→重修。`examOrder` 已归
 * utils/scoreStats.js —— "取最新成绩"那边也要用它，抄两份的话排序与取最新
 * 迟早会分叉。
 */
/** @param {any[]} recs */
export function buildCourseGroups(recs) {
  /** @type {Record<string, any>} */
  const map = {}
  ;(recs || []).forEach(r => { (map[r.subject] ||= []).push(r) })
  return Object.values(map)
    .map(list => ({
      subject: list[0].subject,
      credit: list[0].credit,
      recs: [...list].sort((a, b) => examOrder(a.examName) - examOrder(b.examName))
    }))
    .sort((a, b) => a.subject.localeCompare(b.subject, 'zh'))
}

/**
 * 科目当前状态。
 *
 * 通过判定走 scoreStats 的 isRecordPassed（优先 status、缺失时按得分率回退，
 * PASS_RATIO ≥ 60%）。以前这里只认 `status === '已通过'`，而手录成绩
 * （录入表单只有 studentName/examName/subject/score/fullScore/notes）
 * 从来不写 status，于是自己录的每一科不论多少分一律显示「不及格」（95 分也一样），
 * 与旁边按分数算的平均分/及格率自相矛盾。判定收到 scoreStats 里，两边共用一套。
 */
/** @param {any[]} recs */
export function courseState(recs) {
  const list = recs || []
  const last = list[list.length - 1]
  const hasRetake = list.some(r => r.examType === '重修')
  const hasMakeup = list.some(r => r.examType === '补考')
  if (hasRetake) {
    const rt = list.filter(r => r.examType === '重修').pop()
    return isRecordPassed(rt)
      ? { key: 'retaken', label: '重修通过', type: 'success' }
      : { key: 'retaking', label: '重修中', type: 'warning' }
  }
  if (hasMakeup) {
    const mk = list.filter(r => r.examType === '补考').pop()
    return isRecordPassed(mk)
      ? { key: 'passed', label: '补考通过', type: 'success' }
      : { key: 'makeupFail', label: '补考不及格', type: 'danger' }
  }
  return isRecordPassed(last)
    ? { key: 'passed', label: '及格', type: 'success' }
    : { key: 'failed', label: '不及格', type: 'danger' }
}

/** 挂科门数（最新状态为不及格/补考不及格/重修中的科目数） */
/** @param {any[]} groups */
export function countFailedCourses(groups) {
  return (groups || []).filter(g => ['failed', 'makeupFail', 'retaking'].includes(courseState(g.recs).key)).length
}

/** 科目当前绩点（最新已出成绩换算；一条有分数的都没有时是 `-`） */
/** @param {any[]} recs */
export function courseGpa(recs) {
  const scored = [...(recs || [])].reverse().find(r => r.score !== '' && r.score != null && r.score !== undefined)
  if (!scored) return '-'
  return scoreToGpa(scored.score)
}

/** 时间线圆点：及格绿 / 不及格红 / 未出成绩中性灰 */
/** @param {any} r */
export function tlDotClass(r) {
  const pass = isPassing(r)
  if (pass === null) return 'tl-dot--none'
  return pass ? 'tl-dot--pass' : 'tl-dot--fail'
}
