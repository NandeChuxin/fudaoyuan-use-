/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 综测规则引擎 —— 可配置、可版本化的**判定数据**与**打分公式**。
 *
 * 依据：《石家庄铁道大学本科生综合素质测评办法》（学工函〔2024〕3 号）
 *   正文（Basic / Academic / Practice 三部分公式）、附件 1（表 1~表 7 加分/扣分标准）、
 *   附件 2（成绩单样表）。
 *
 * 本文件只放「办法里能唯一确定的分值表与公式」，凡原文写「酌情」「视情况」
 * 「由测评小组根据实际贡献」「经院系审定」「另加 1~4 分」「其他成员」等**无法唯一
 * 自动判定**的项，一律不在本文件里编造数值，而是标记为
 * `needsReview: true` + `range: [min, max]`，交由有权限人员手动给分并填依据。
 *
 * ── 规则的两层来源 ──
 * · `DEFAULT_SPEC`：随代码分发的「官方基准」版本（docVersion = 学工函〔2024〕3号），
 *   只发布、不覆盖已存在的配置版本。它是**只读**的默认值。
 * · `store.zongceConfigs`：院系/班级/学期维度的配置版本（M/N、上限、细则覆盖、
 *   歧义口径的选择），由辅导员创建、留痕、可回滚。计算时按
 *   「班级 → 学院 → 默认」顺序找最近的配置。
 *
 * 设计原则（与 AGENTS.md 一致）：
 *   · 每条得分都能追溯到条款号 / 表号（`clause` / `table` 字段）。
 *   · 歧义口径（如论文合著 "8:3、7:3:2"）作为**可配置规则**，标注「口径待院系确认」，
 *     绝不擅自改写语义。
 *   · 除零、归一化、小数保留、并列排名、取整等统一在一个地方实现。
 */

// ────────────────────────────────────────────────────────────
// 一、可配置参数的默认值与校验
// ────────────────────────────────────────────────────────────

/** @typedef {{
 *   m: number,          // 学业学术占比（百分比数值，如 75）
 *   n: number,          // 实践能力占比（百分比数值，如 5）
 *   decimalPlaces: number, // 得分保留小数位（建议 2，可配置）
 *   basicMaxBonus: number, // 基本素质附加分封顶（默认 10）
 *   academicMax: number,   // 学术科研得分封顶（默认 100）
 *   practiceMaxScore: number, // 实践能力班级打分封顶（默认 30，满分口径 100 归一化）
 *   practiceCategoryCap: number, // 实践「公益志愿/文体演出志愿服务」单项累计封顶（默认 10）
 *   nonPeriodicalCap: number,   // 无发行号/准印证号刊物累计封顶（默认 5）
 *   thesisRatio: string,       // 论文合著比例口径（歧义项，默认 '': 待院系确认）
 *   rankTie: 'competition'|'dense'  // 并列排名口径（competition=跳号，dense=连续）
 * }} ZongceParams */

/**
 * 默认参数。M/N 写不写死？—— 按办法第五条：M+N=80、M≥70、N≤10，取值由院系定。
 * 这里**不提供默认有效 M/N**（避免"未配置时静默用一套写死的值"），
 * 只提供兜底的占位（m=0/n=0 表示「未配置」，计算时给出明确提示）。
 */
export const DEFAULT_PARAMS = /** @type {ZongceParams} */ ({
  m: 0,
  n: 0,
  decimalPlaces: 2,
  basicMaxBonus: 10,
  academicMax: 100,
  practiceMaxScore: 30,
  practiceCategoryCap: 10,
  nonPeriodicalCap: 5,
  thesisRatio: '',
  rankTie: 'competition'
})

/**
 * 校验 M/N 参数。返回错误数组（空 = 通过）。
 * 规则：M+N=80、M≥70、N≤10（办法第五条）。
 * @param {{m:any, n:any}} params
 * @returns {string[]}
 */
export function validateMN(params) {
  const errors = []
  const m = Number(params && params.m)
  const n = Number(params && params.n)
  if (!Number.isFinite(m) || !Number.isFinite(n)) {
    return ['学业学术占比 M 与实践能力占比 N 都必须是数字']
  }
  if (m < 70) errors.push('学业学术占比 M 不得低于 70%')
  if (n > 10) errors.push('实践能力占比 N 不得超过 10%')
  if (m + n !== 80) errors.push(`M+N 必须等于 80（当前 ${m + n}）`)
  if (n < 0) errors.push('实践能力占比 N 不得为负')
  return errors
}

/** M/N 是否已按办法配好（未配置时计算端要明确提示，不得用写死的值）。 */
export function mnConfigured(params) {
  const p = params || DEFAULT_PARAMS
  return validateMN({ m: p.m, n: p.n }).length === 0 && Number(p.m) > 0
}

// ────────────────────────────────────────────────────────────
// 二、归一化 / 取整 / 排名 的统一实现
// ────────────────────────────────────────────────────────────

/** @param {any} v @returns {number|null} 可读的数字；读不出返回 null */
export function toScore(v) {
  if (v === '' || v == null) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * 归一化：`本人 ÷ 组内最高 × 100`。最高分为 0 或缺失时**不除**——
 * 返回 { value: null, reason }，由上层决定是否需要人工核定或落到 0。
 * @param {{value:any, scale:any, decimalPlaces?:number}} input
 * @returns {{value:number|null, reason:string}}
 */
export function normalizeAgainstMax(input) {
  const opts = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {}
  const v = toScore(opts.value)
  const s = toScore(opts.scale)
  const decimalPlaces = Number(opts.decimalPlaces ?? 2)
  if (v == null && s == null) return { value: null, reason: '本人与班级最高分都缺失' }
  if (s == null || s === 0 || s < 0) {
    return { value: null, reason: '班级（专业）最高分为 0 或缺失，无法归一化' }
  }
  if (v == null) return { value: null, reason: '本人得分缺失' }
  const raw = (v / s) * 100
  return { value: roundTo(raw, decimalPlaces), reason: '' }
}

/** 封顶：超过上限按上限计。 */
export function cap(value, max, decimalPlaces = 2) {
  if (value == null || !Number.isFinite(Number(value))) return null
  const v = Number(value)
  const capped = Math.max(0, Math.min(v, max))
  return roundTo(capped, decimalPlaces)
}

/** 统一四舍五入到指定小数位。 */
export function roundTo(value, decimalPlaces = 2) {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  const f = Math.pow(10, Math.max(0, Math.trunc(decimalPlaces) || 2))
  return Math.round(n * f) / f
}

/** @typedef {{name:string, value:number|null}[]} ScoredItem */

/** 并列排名（rankTie：competition = 同名次后续跳号；dense = 连续名次）。 */
export function assignRanks(scored, tie = 'competition') {
  const list = (scored || []).filter(s => s && toScore(s.value) != null)
  const sorted = [...list].sort((a, b) => (toScore(b.value) || 0) - (toScore(a.value) || 0))
  const out = []
  let i = 0
  while (i < sorted.length) {
    let j = i
    const v = toScore(sorted[i].value)
    while (j + 1 < sorted.length && toScore(sorted[j + 1].value) === v) j += 1
    const rank = tie === 'dense' ? (out.length ? out[out.length - 1].rank + 1 : 1) : i + 1
    for (let k = i; k <= j; k += 1) out.push({ name: sorted[k].name, value: v, rank })
    i = j + 1
  }
  return out
}

// ────────────────────────────────────────────────────────────
// 三、附件 1 分值表（表驱动）
// ────────────────────────────────────────────────────────────

/** 级别常量（跨表统一） */
export const LEVELS = /** @type {const} */ ({
  national: '国家级',
  province: '省部级',
  city: '市级及校级',
  school: '校级',
  campus: '院系级',
  citySchool: '市、校级'
})

/** 基本素质·表 1 先进个人（正文第六条 + 附件1 一(一)）。 */
export const T1_PERSONAL = {
  table: '表1',
  clause: '附件1·一（一）',
  title: '先进个人附加分值表',
  categories: {
    comprehensive: {
      label: '综合奖',
      scores: { nation: 10, province: 8, citySchool: 6, campus: 4 }
    },
    single: {
      label: '单项奖',
      scores: { nation: 8, province: 6, citySchool: 4, campus: 2 }
    }
  },
  note: '同一学期同一事迹多次获奖取最高级别计一次；党员培养/团员推优/青马工程等学习培训不计分'
}

/** 基本素质·表 2 先进集体（附件1 一(二)）。其他成员 = 需人工核定。 */
export const T2_GROUP = {
  table: '表2',
  clause: '附件1·一（二）',
  title: '先进集体附加分值表',
  roles: {
    leader: { label: '主要负责人', scores: { nation: 8, province: 6, citySchool: 4, campus: 2 } },
    member: { label: '其他成员', scores: null, needsReview: true, range: [1, 6], note: '其他成员由班级测评小组根据实际贡献计算' }
  },
  note: '同一单位同一学期相同事迹多次获奖取最高一次'
}

/** 基本素质·通报表扬（附件1 一(三)）。 */
export const T3_COMMEND = {
  table: null,
  clause: '附件1·一（三）',
  title: '通报表扬',
  scores: { school: 2, campus: 1 },
  note: '按最高级别计一次'
}

/** 基本素质·文明宿舍（附件1 一(四)）。 */
export const T4_DORM = {
  table: null,
  clause: '附件1·一（四）',
  title: '文明宿舍（含示范/特色宿舍）',
  scores: { school: 2, campus: 1 },
  note: '宿舍成员每人；校级/院系级同时表彰取最高一次'
}

/** 基本素质·表 3 文体竞赛（附件1 一(五)）。 */
export const T5_SPORTS_ARTS = {
  table: '表3',
  clause: '附件1·一（五）',
  title: '文体竞赛附加分值表',
  grades: {
    top: { label: '特、一等奖', scores: { nation: 10, province: 6, citySchool: 3, campus: 1 } },
    second: { label: '二等奖', scores: { nation: 8, province: 5, citySchool: 2, campus: 0.8 } },
    third: { label: '三等奖', scores: { nation: 6, province: 4, citySchool: 1, campus: 0.6 } },
    excellent: { label: '优秀奖', scores: { nation: 4, province: 3, citySchool: 0.8, campus: 0.5 } }
  },
  firstPrizeRatioWhenSpecial: 0.9, // 设特等奖时一等奖按 90%
  groupMemberRatio: 0.5,           // 集体类项目成员按 50%
  breakRecord: { nation: 8, province: 4, school: 2 }, // 破纪录另加
  note: '体育比赛四至八名按优秀奖计'
}

/** 基本素质·扣分（附件1 一(六)）。 */
export const BASIC_DEDUCTIONS = {
  clause: '附件1·一（六）',
  title: '基本素质测评扣分',
  absentPer: -1,      // 无故缺席每次
  latePer: -0.5,      // 迟到早退每次
  criticism: { school: -2, campus: -1 }, // 通报批评
  penalty: { warning: -8, serious: -15, demerit: -20, probation: -30 }, // 处分
  cadreNegligence: { needsReview: true, range: [-10, -5], note: '学生干部不履职、工作马虎，经测评小组审议、辅导员决定，视影响减 5~10 分' }
}

/** 学业学术·表 4 学术论文（附件1 二(一)）。合著比例 = 歧义项，可配置。 */
export const T4_PAPER = {
  table: '表4',
  clause: '附件1·二（一）',
  title: '发表专业学术论文计分表',
  scores: { sci: 20, core: 10, ordinary: 5 },
  topAuthorCount: 3,
  ratioNote: '原文"合著者分值以8:3、7:3:2进行计算"——折算口径存在歧义，作为可配置规则（口径待院系确认），不得擅自改变语义',
  ethicsDeduction: { needsReview: true, range: [-20, -10], note: '违反学术道德视影响扣 10~20 分（人工核定）' }
}

/** 学业学术·专利（附件1 二(二)1）。递减 20%。 */
export const PATENT = {
  clause: '附件1·二（二）1',
  title: '发明专利',
  base: { invention: 10, utility: 2 },
  topCount: 3,
  stepDownRatio: 0.2
}

/** 学业学术·科研课题（附件1 二(二)2）。 */
export const RESEARCH_PROJECT = {
  clause: '附件1·二（二）2',
  title: '科研课题',
  base: { nation: 20, province: 10, citySchool: 6 },
  topCount: 3,
  stepDownRatio: 0.2,
  note: '同一项目按最高分值计'
}

/** 学业学术·证书类（附件1 二(二)3）。酌情项需人工核定。 */
export const CERTIFICATES = {
  clause: '附件1·二（二）3',
  title: '证书奖励',
  fixed: {
    cet4: { label: 'CET-4（425分以上）', score: 4 },
    cet6: { label: 'CET-6（425分以上）', score: 6 },
    nc4: { label: '全国计算机四级', score: 8 },
    nc3: { label: '全国计算机三级', score: 6 },
    nc2: { label: '全国计算机二级', score: 4 },
    psc1b: { label: '普通话一级乙等', score: 6 },
    psc2a: { label: '普通话二级甲等', score: 4 }
  },
  other: { label: '教师资格证及其他专业相关过级取证', needsReview: true, range: [4, 6] }
}

/** 学业学术·表 5 学科竞赛（附件1 二(二)4）。按目录分类系数。 */
export const T5_COMPETITION = {
  table: '表5',
  clause: '附件1·二（二）4',
  title: '学科竞赛获奖得分',
  grades: {
    nation: { top: 40, second: 35, third: 30 },
    province: { top: 25, second: 20, third: 15 },
    citySchool: { top: 12, second: 8, third: 6 }
  },
  catalogRatio: { A1: 1.0, A2: 0.8, A3: 0.6, B: 0.4 }, // 《学科竞赛目录（A、B类）》
  firstPrizeRatioWhenSpecial: 0.9,
  note: '不同项目可累计；同一项目获不同等级取最高不累计'
}

/** 学科竞赛目录分类（A 类三级 + B 类），下拉选项与 catalogRatio 键一致。 */
export const CATALOG_CLASS_OPTIONS = ['A1', 'A2', 'A3', 'B']

/** 实践能力·公益志愿（附件1 三(一)）。每次 1~2 分（区间，需核定），累计超 10 按 10。 */
export const PRACTICE_PUBLIC = {
  clause: '附件1·三（一）',
  title: '公益志愿活动',
  perTime: { needsReview: true, range: [1, 2] },
  cap: 10,
  note: '捐书捐款捐物、义务劳动/服务、献血、拾金不昧、见义勇为、暑期社会实践、铁大使者家乡行等'
}

/** 实践能力·表 6 学生干部（附件1 三(二)）。 */
export const T6_CADRE = {
  table: '表6',
  clause: '附件1·三（二）',
  title: '学生干部附加分值表',
  scores: {
    orgLeader: { label: '学生组织主要负责人', score: 10 },
    orgSub: { label: '学生组织下一级负责人', score: 6 },
    classLeader: { label: '班级干部主要负责人', score: 8 },
    classSub: { label: '班级干部下一级负责人', score: 5 },
    staff: { label: '学生干事及其他公益性工作', score: 5 }
  },
  note: '身兼多职按最高分计一次；任职不满一学期不计分；任职期间违纪不加分',
  classLeaders: ['党支部书记', '团支部书记', '班长'],
  extraForOutstanding: { needsReview: true, range: [1, 4], note: '各职务均能履职且有突出表现，经院系审定另加 1~4 分' }
}

/** 实践能力·文体训练/社团（附件1 三(三)）。 */
export const PRACTICE_SOCIAL = {
  clause: '附件1·三（三）',
  title: '运动队、艺术团、社团、演出志愿服务',
  team: { school: 6, campus: 4 },
  clubLeader: 4,
  clubMember: 2,
  activityPer: { score: 1, cap: 10 }, // 每次 +1，累计超 10 按 10
  note: '艺术团、运动队、学生组织成员在干部职能范围内活动不重复计分'
}

/** 实践能力·表 7 征文/知识竞赛/报告（附件1 三(四)）。 */
export const T7_ESSAY = {
  table: '表7',
  clause: '附件1·三（四）',
  title: '征文比赛、知识竞赛、社会实践和调查报告获奖分值表',
  grades: {
    top: { label: '特、一等奖', scores: { nation: 20, province: 12, school: 8, campus: 6 } },
    second: { label: '二等奖', scores: { nation: 15, province: 10, school: 7, campus: 5 } },
    third: { label: '三等奖', scores: { nation: 12, province: 8, school: 6, campus: 4 } }
  },
  firstPrizeRatioWhenSpecial: 0.9,
  note: '未区分等级的奖项（如优秀奖）可酌情加分'
}

/** 实践能力·非学术性文章发表（附件1 三(五)）。 */
export const PRACTICE_PUBLISH = {
  clause: '附件1·三（五）',
  title: '非学术性文章/文学艺术新闻作品发表',
  media: { nation: 8, province: 4, city: 3 },
  schoolMedia: 2,
  nonPeriodical: { school: 1, campus: 0.5, cap: 5 }
}

/** 实践能力·扣分（附件1 三(六)）。 */
export const PRACTICE_DEDUCTIONS = {
  clause: '附件1·三（六）',
  title: '实践能力扣分',
  absentPer: -1,
  latePer: -0.5
}

/** 有发行号/准印证号的期刊媒体判断与"其他成员"等——这些由记录声明驱动，此处仅作常量集中。 */
export const ZONGC_CHALLENGE = '石家庄铁道大学本科生综合素质测评办法（学工函〔2024〕3号） 附件1/附件2'
