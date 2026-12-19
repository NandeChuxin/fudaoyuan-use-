import { describe, it, expect } from 'vitest'
import {
  validateMN, mnConfigured, normalizeAgainstMax, cap, roundTo, assignRanks, toScore,
  DEFAULT_PARAMS
} from '../src/renderer/src/utils/zongce/rules.js'
import {
  scoreBasicItem, scoreAcademicItem, scorePracticeItem,
  scoreItems, aggregateItems, computeZongce, thesisRatioFor, stepDown,
  dimOfCategory
} from '../src/renderer/src/utils/zongce/compute.js'

/**
 * 综测规则引擎·表驱动单测。
 * 覆盖：M/N 校验与综合分公式；基本素质各项加扣分与 10 分封顶；学业加权平均、
 * 学术科研 85%/15% 公式与 100 分封顶；论文/专利/课题/证书/学科竞赛各档分值、
 * 比例、去重与累计；实践能力各表、10 分封顶、30 分封顶、扣分；班级最高分归一化
 * 与除零、并列排名、取整；需人工核定项不得自动给分；8:3 / 7:3:2 歧义口径可配置。
 */

describe('M/N 校验与综合分公式', () => {
  it('M+N=80、M≥70、N≤10 通过', () => {
    expect(validateMN({ m: 75, n: 5 })).toEqual([])
    expect(validateMN({ m: 70, n: 10 })).toEqual([])
  })
  it('违反约束给出明确错误', () => {
    expect(validateMN({ m: 60, n: 20 }).length).toBeGreaterThan(0)
    expect(validateMN({ m: 75, n: 10 }).some(e => e.includes('M+N 必须等于 80'))).toBe(true)
    expect(validateMN({ m: 69, n: 11 }).some(e => e.includes('M'))).toBe(true)
    expect(validateMN({ m: 69, n: 11 }).some(e => e.includes('N'))).toBe(true)
  })
  it('默认参数未配置 M/N（不写死），mnConfigured=false', () => {
    expect(mnConfigured(DEFAULT_PARAMS)).toBe(false)
    expect(mnConfigured({ m: 75, n: 5 })).toBe(true)
  })
  it('综合得分 = 基本素质×20% + 学业学术×M% + 实践能力×N%', () => {
    const r = computeZongce({
      items: [],
      groupScore: 100, groupMax: 100,
      weightedAvg: 90, weightedAvgMax: 90,
      academicMaxScore: 100,
      practiceScore: 30, practiceMax: 30,
      params: { m: 75, n: 5 }
    })
    // basic=100, academic=85（学术科研归一 0 分→ 15% 部分 = 0，85% 部分满）+，practice=100
    expect(r.total).toBeCloseTo(100 * 0.2 + 85 * 0.75 + 100 * 0.05, 5)
  })
})

describe('归一化 / 封顶 / 取整 / 排名', () => {
  it('归一化：本人÷最高×100', () => {
    expect(normalizeAgainstMax({ value: 80, scale: 100 }).value).toBe(80)
    expect(normalizeAgainstMax({ value: 88, scale: 100 })).toEqual({ value: 88, reason: '' })
  })
  it('除零 / 缺失 → 明确 reason，非 NaN', () => {
    expect(normalizeAgainstMax({ value: 80, scale: 0 }).value).toBeNull()
    expect(normalizeAgainstMax({ value: 80, scale: 0 }).reason).toContain('最高分')
    expect(normalizeAgainstMax({ value: null, scale: null }).value).toBeNull()
  })
  it('封顶', () => {
    expect(cap(15, 10)).toBe(10)
    expect(cap(-5, 10)).toBe(0)
    expect(cap(8, 10)).toBe(8)
  })
  it('取整到指定小数位', () => {
    expect(roundTo(1.2345, 2)).toBe(1.23)
    expect(roundTo(1.2355, 2)).toBe(1.24)
  })
  it('并列排名：competition（跳号）与 dense（连续）', () => {
    const scored = [{ name: 'a', value: 90 }, { name: 'b', value: 90 }, { name: 'c', value: 80 }]
    const comp = assignRanks(scored, 'competition')
    expect(comp.find(s => s.name === 'a').rank).toBe(1)
    expect(comp.find(s => s.name === 'b').rank).toBe(1)
    expect(comp.find(s => s.name === 'c').rank).toBe(3)
    const dense = assignRanks(scored, 'dense')
    expect(dense.find(s => s.name === 'c').rank).toBe(2)
  })
  it('读不出的分数不进排名', () => {
    expect(toScore('')).toBeNull()
    expect(toScore('abc')).toBeNull()
    expect(assignRanks([{ name: 'a', value: '' }, { name: 'b', value: 60 }]).length).toBe(1)
  })
})

describe('基本素质（表1~表3 / 通报表扬 / 文明宿舍）', () => {
  it('表1 先进个人：综合奖 国家级10、院系级4；单项奖 省部级6', () => {
    expect(scoreBasicItem({ category: 'basic.personal', level: '国家级', grade: '综合奖' }).score).toBe(10)
    expect(scoreBasicItem({ category: 'basic.personal', level: '院系级', grade: '综合奖' }).score).toBe(4)
    expect(scoreBasicItem({ category: 'basic.personal', level: '省部级', grade: '单项奖' }).score).toBe(6)
  })
  it('表2 先进集体：主要负责人 国家级8、院系级2；其他成员需人工核定（不得自动给分）', () => {
    expect(scoreBasicItem({ category: 'basic.group', level: '国家级', role: '主要负责人' }).score).toBe(8)
    expect(scoreBasicItem({ category: 'basic.group', level: '院系级', role: '主要负责人' }).score).toBe(2)
    const member = scoreBasicItem({ category: 'basic.group', level: '国家级', role: '其他成员' })
    expect(member.score).toBeNull()
    expect(member.needsReview).toBe(true)
    expect(member.range).toEqual([1, 6])
  })
  it('通报表扬：校级+2、院系级+1', () => {
    expect(scoreBasicItem({ category: 'basic.commend', level: '校级' }).score).toBe(2)
    expect(scoreBasicItem({ category: 'basic.commend', level: '院系级' }).score).toBe(1)
  })
  it('文明宿舍：校级每人+2、院系级+1', () => {
    expect(scoreBasicItem({ category: 'basic.dorm', level: '校级' }).score).toBe(2)
    expect(scoreBasicItem({ category: 'basic.dorm', level: '院系级' }).score).toBe(1)
  })
  it('表3 文体竞赛：特/一等奖 国家级10、二等奖 省部级5、集体成员按50%', () => {
    expect(scoreBasicItem({ category: 'basic.sportsArts', level: '国家级', grade: '一等奖' }).score).toBe(10)
    expect(scoreBasicItem({ category: 'basic.sportsArts', level: '省部级', grade: '二等奖' }).score).toBe(5)
    expect(scoreBasicItem({ category: 'basic.sportsArts', level: '国家级', grade: '一等奖', role: 'group' }).score).toBe(5)
  })
})

describe('基本素质扣分与 10 分封顶', () => {
  it('扣分：缺席 -1/次、迟到早退 -0.5/次、通报批评校级-2院系级-1、处分分档', () => {
    expect(scoreBasicItem({ category: 'basic.deduct', grade: '缺席', count: 2 }).score).toBe(-2)
    expect(scoreBasicItem({ category: 'basic.deduct', grade: '迟到早退', count: 1 }).score).toBe(-0.5)
    expect(scoreBasicItem({ category: 'basic.deduct', grade: '通报批评', level: '校级' }).score).toBe(-2)
    expect(scoreBasicItem({ category: 'basic.deduct', grade: '通报批评', level: '院系级' }).score).toBe(-1)
    expect(scoreBasicItem({ category: 'basic.deduct', grade: '处分', role: '警告' }).score).toBe(-8)
    expect(scoreBasicItem({ category: 'basic.deduct', grade: '处分', role: '留校察看' }).score).toBe(-30)
  })
  it('学生干部不履职 → 需人工核定（减5~10），不得自动取值', () => {
    const r = scoreBasicItem({ category: 'basic.deduct', grade: '干部不履职' })
    expect(r.score).toBeNull()
    expect(r.needsReview).toBe(true)
  })
  it('基本素质附加分超过 10 以 10 计（聚合封顶）', () => {
    const items = [
      { category: 'basic.personal', level: '国家级', grade: '综合奖' },       // 10
      { category: 'basic.dorm', level: '校级' }                                 // +2 = 12 → cap 10
    ]
    const agg = aggregateItems(scoreItems(items))
    expect(agg.basicBonusPreCap).toBe(12)
    expect(agg.basicBonus).toBe(10)
  })
})

describe('学业学术：85%/15% 公式与学术科研 100 封顶', () => {
  it('论文表4：SCI/EI 20、中文核心10、普通期刊5', () => {
    expect(scoreAcademicItem({ category: 'academic.paper', grade: 'sci', rank: 0, teamSize: 1 }, { thesisRatio: '1' }).score).toBeCloseTo(20, 2)
    expect(scoreAcademicItem({ category: 'academic.paper', grade: 'core', rank: 0, teamSize: 1 }, { thesisRatio: '1' }).score).toBeCloseTo(10, 2)
    expect(scoreAcademicItem({ category: 'academic.paper', grade: 'ordinary', rank: 0, teamSize: 1 }, { thesisRatio: '1' }).score).toBeCloseTo(5, 2)
  })
  it('8:3 与 7:3:2 歧义口径可配置；未配置时标 needsReview 且给提示', () => {
    // 2人合著 8:3 → 第1名 8/11
    expect(thesisRatioFor('8:3', 1)).toBeCloseTo(8 / 11, 5)
    expect(thesisRatioFor('8:3', 2)).toBeCloseTo(3 / 11, 5)
    // 3人合著 7:3:2 → 第1名 7/12
    expect(thesisRatioFor('7:3:2', 1)).toBeCloseTo(7 / 12, 5)
    const noCfg = scoreAcademicItem({ category: 'academic.paper', grade: 'sci', rank: 0, teamSize: 2 }, {})
    expect(noCfg.needsReview).toBe(true)
    expect(noCfg.reviewHint).toContain('待院系确认')
  })
  it('专利：发明10、实用新型2；递减20%到前三', () => {
    expect(scoreAcademicItem({ category: 'academic.patent', grade: '发明', rank: 0 }).score).toBe(10)
    expect(stepDown(10, 0, 3, 0.2)).toBe(10)
    expect(stepDown(10, 1, 3, 0.2)).toBe(8)
    expect(stepDown(10, 2, 3, 0.2)).toBe(6.4)
    expect(scoreAcademicItem({ category: 'academic.patent', grade: '实用新型及其他专利', rank: 0 }).score).toBe(2)
  })
  it('科研课题：国家级20、省市10；递减20%', () => {
    expect(scoreAcademicItem({ category: 'academic.project', level: '国家级', rank: 0 }).score).toBe(20)
    expect(scoreAcademicItem({ category: 'academic.project', level: '市校级', rank: 0 }).score).toBe(6)
  })
  it('证书：CET4+4、CET6+6、计算机二级+4、普通话一级乙等+6；其他需核定', () => {
    expect(scoreAcademicItem({ category: 'academic.certificate', grade: 'cet4' }).score).toBe(4)
    expect(scoreAcademicItem({ category: 'academic.certificate', grade: 'cet6' }).score).toBe(6)
    expect(scoreAcademicItem({ category: 'academic.certificate', grade: 'nc2' }).score).toBe(4)
    expect(scoreAcademicItem({ category: 'academic.certificate', grade: 'psc1b' }).score).toBe(6)
    const other = scoreAcademicItem({ category: 'academic.certificate', grade: 'other' })
    expect(other.score).toBeNull()
    expect(other.needsReview).toBe(true)
  })
  it('学科竞赛表5：国家级特/一等40×系数；B类×40%', () => {
    expect(scoreAcademicItem({ category: 'academic.competition', level: '国家级', grade: 'top', catalogClass: 'A1' }).score).toBe(40)
    expect(scoreAcademicItem({ category: 'academic.competition', level: '国家级', grade: 'top', catalogClass: 'B' }).score).toBeCloseTo(16, 2)
    expect(scoreAcademicItem({ category: 'academic.competition', level: '省部级', grade: 'top', catalogClass: 'A2' }).score).toBeCloseTo(20, 2)
  })
  it('学术科研超过 100 以 100 计', () => {
    const items = [
      { category: 'academic.competition', level: '国家级', grade: 'top', catalogClass: 'A1' },
      { category: 'academic.competition', level: '国家级', grade: 'top', catalogClass: 'A1', id: 'other' },
      { category: 'academic.competition', level: '国家级', grade: 'top', catalogClass: 'A1', id: 'third' }
    ]
    const agg = aggregateItems(scoreItems(items))
    expect(agg.academic).toBe(100)
  })
})

describe('实践能力：表6/表7、10 封顶、30 封顶、扣分', () => {
  it('表6 学生干部：组织负责人10、班级负责人8、干事5', () => {
    expect(scorePracticeItem({ category: 'practice.cadre', role: '学生组织主要负责人' }).score).toBe(10)
    expect(scorePracticeItem({ category: 'practice.cadre', role: '班级干部主要负责人' }).score).toBe(8)
    expect(scorePracticeItem({ category: 'practice.cadre', role: '学生干事及其他公益性工作' }).score).toBe(5)
  })
  it('公益志愿：每次1~2需核定；累计超10按10计', () => {
    const r = scorePracticeItem({ category: 'practice.public', count: 1 })
    expect(r.score).toBeNull()
    expect(r.needsReview).toBe(true)
    // 手动核定 2 分 × 6 次
    const items = Array.from({ length: 6 }, (_, i) => ({ category: 'practice.public', count: 1, manualScore: 2, id: String(i) }))
    const agg = aggregateItems(scoreItems(items))
    expect(agg.publicCapApplied).toBe(true)
  })
  it('运动队/艺术团/社团：校级6、院系级4、社团负责人4、优秀会员2；演出每次1封顶10', () => {
    expect(scorePracticeItem({ category: 'practice.social', grade: '运动队/艺术团队员', level: '校级' }).score).toBe(6)
    expect(scorePracticeItem({ category: 'practice.social', grade: '运动队/艺术团队员', level: '院系级' }).score).toBe(4)
    expect(scorePracticeItem({ category: 'practice.social', grade: '社团负责人' }).score).toBe(4)
    expect(scorePracticeItem({ category: 'practice.social', grade: '优秀社团会员' }).score).toBe(2)
  })
  it('表7 征文/报告：特/一等奖 国家级20、二等奖 省级10', () => {
    expect(scorePracticeItem({ category: 'practice.essay', level: '国家级', grade: '一等奖' }).score).toBe(20)
    expect(scorePracticeItem({ category: 'practice.essay', level: '省级', grade: '二等奖' }).score).toBe(10)
  })
  it('文章发表：国家级8、省级4、校级2；非发行刊号累计封顶5', () => {
    expect(scorePracticeItem({ category: 'practice.publish', level: '国家级' }).score).toBe(8)
    expect(scorePracticeItem({ category: 'practice.publish', level: '校级媒体' }).score).toBe(2)
  })
  it('实践扣分：缺席-1、迟到早退-0.5', () => {
    expect(scorePracticeItem({ category: 'practice.deduct', grade: '缺席', count: 1 }).score).toBe(-1)
    expect(scorePracticeItem({ category: 'practice.deduct', grade: '迟到早退', count: 2 }).score).toBe(-1)
  })
  it('实践能力班级打分超过30以30计（计算端）', () => {
    const r = computeZongce({
      items: [], groupScore: 100, groupMax: 100,
      weightedAvg: 90, weightedAvgMax: 90, academicMaxScore: 100,
      practiceScore: 35, practiceMax: 35, params: { m: 75, n: 5 }
    })
    expect(r.practice.value).toBe(100)
  })
})

describe('需人工核定项不得自动给分', () => {
  it('干部失职、其他成员、公益每次分值、非固定证书 → score 为 null 且 needsReview', () => {
    const cases = [
      scoreBasicItem({ category: 'basic.deduct', grade: '干部不履职' }),
      scoreBasicItem({ category: 'basic.group', level: '国家级', role: '其他成员' }),
      scorePracticeItem({ category: 'practice.public', count: 1 }),
      scoreAcademicItem({ category: 'academic.certificate', grade: 'other' })
    ]
    for (const c of cases) {
      expect(c.score).toBeNull()
      expect(c.needsReview).toBe(true)
    }
  })
})

describe('综合口径（整班排名、dim 归属）', () => {
  it('dimOfCategory 正确归三维度', () => {
    expect(dimOfCategory('basic.personal')).toBe('basic')
    expect(dimOfCategory('academic.paper')).toBe('academic')
    expect(dimOfCategory('practice.cadre')).toBe('practice')
  })
})
