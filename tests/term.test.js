import { describe, it, expect } from 'vitest'
import {
  matchTerm, termRank, termLabel, termForDate, termOf, termOptions, termsInUse
} from '../src/renderer/src/utils/term.js'
import { termOfDate, TERM_RULES } from '../src/renderer/src/utils/dates.js'
import { buildSemesterList, buildZongceTermList } from '../src/renderer/src/utils/scoreBoard.js'
import { buildScoreIndex, scoreRecsOf } from '../src/renderer/src/utils/scoreIndex.js'
import { examOrder } from '../src/renderer/src/utils/scoreStats.js'

/**
 * 学期口径的守门（批次 4a）。
 *
 * 这批改动的风险不在于"算错了" —— 而在于**同一个学生在不同页面上落进不同的
 * 学期**，或者某一年之后全站突然没有学期可用了。所以这里钉三件事：
 *   ① 回落优先级（记录自带 → 文本里认得出 → 日期推断 → fallback）不能变；
 *   ② 年份推进到学期表之外，选项**不会变空**（2027-08-30 那条断崖）；
 *   ③ 成绩这条路（下拉 / 筛选 / 排序）现在与综测走同一套学期名。
 */

const S1 = '2025-2026学年第一学期'
const S2 = '2024-2025学年第二学期'

describe('matchTerm：把各种写法归一到官方写法', () => {
  it('认得出常见几种写法（空格、连接符、学期号一二/12）', () => {
    expect(matchTerm('2025-2026学年第一学期期末考试')).toBe(S1)
    expect(matchTerm('2025-2026 学年第二学期')).toBe('2025-2026学年第二学期')
    expect(matchTerm('2025—2026学年第1学期')).toBe(S1)
    expect(matchTerm('2025~2026学年第2学期')).toBe('2025-2026学年第二学期')
    expect(matchTerm(S2)).toBe(S2)
  })

  it('认不出的一律返回空串，不编一个出来', () => {
    for (const bad of ['期末考试', '', null, undefined, '春季学期', 0]) {
      expect(matchTerm(bad), `「${bad}」不该被认成学期`).toBe('')
    }
  })

  it('需求四：认「YYYY-YYYY学年」整学年（不带第X学期）', () => {
    expect(matchTerm('2025-2026学年')).toBe('2025-2026学年')
    expect(matchTerm('2025—2026学年')).toBe('2025-2026学年')
    expect(matchTerm('2025-2026 学年')).toBe('2025-2026学年')
    // 带学期号的仍优先按学期归一，不落学年
    expect(matchTerm('2025-2026学年第一学期')).toBe(S1)
    expect(matchTerm('2025-2026学年第二学期')).toBe('2025-2026学年第二学期')
  })

  it('termLabel：认得出就给官方写法，认不出原样返回', () => {
    expect(termLabel('2025-2026学年第1学期')).toBe(S1)
    expect(termLabel('2026 春季学期')).toBe('2026 春季学期')
  })
})

describe('termRank：学期的先后次序', () => {
  it('同学年第二学期 > 第一学期；后面的学年 > 前面的学年', () => {
    expect(termRank('2025-2026学年第二学期')).toBeGreaterThan(termRank('2025-2026学年第一学期'))
    expect(termRank('2025-2026学年第一学期')).toBeGreaterThan(termRank('2024-2025学年第二学期'))
  })

  it('认不出返回 -1（倒序时排到最后，不会冒充"最新"）', () => {
    expect(termRank('春季学期')).toBe(-1)
    expect(termRank('')).toBe(-1)
  })

  it('需求四：学年排在同学年第一、第二学期之间', () => {
    expect(termRank('2025-2026学年')).toBeGreaterThan(termRank('2025-2026学年第一学期'))
    expect(termRank('2025-2026学年')).toBeLessThan(termRank('2025-2026学年第二学期'))
    expect(termRank('2025-2026学年')).toBeGreaterThan(termRank('2024-2025学年第二学期'))
  })
})

describe('termForDate：日期 → 学期', () => {
  it('学期表覆盖到的那几年，与 dates.js 的 termOfDate 逐条一致', () => {
    for (const r of TERM_RULES) {
      expect(termForDate(r.start)).toBe(r.term)
      expect(termForDate(r.end)).toBe(r.term)
    }
  })

  it('**表外也认得出** —— 2027-08-29 之后不能变成空（这是这批要修的断崖）', () => {
    // 学期表最后一条止于 2027-08-29，之后 termOfDate 返回 ''
    const after = '2027-09-15'
    expect(termOfDate(after), '前提变了：学期表已经覆盖到这一天才对').toBe('')
    expect(termForDate(after)).toBe('2027-2028学年第一学期')
    // 寒假与春季同样认得出
    expect(termForDate('2028-01-20')).toBe('2027-2028学年第一学期')
    expect(termForDate('2028-03-01')).toBe('2027-2028学年第二学期')
  })

  it('不是日期的原样给空串', () => {
    for (const bad of ['', null, undefined, '2026年3月', '2026/03/01']) {
      expect(termForDate(bad)).toBe('')
    }
  })
})

describe('termOf：四个集合的回落优先级', () => {
  it('① 记录自带 term 优先（认得出就归一化）', () => {
    expect(termOf('scores', { term: '2025-2026学年第2学期' })).toBe('2025-2026学年第二学期')
    expect(termOf('honor', { term: S1, date: '2024-09-01' })).toBe(S1)
  })

  it('② 成绩：term 没写时从考试名称里认', () => {
    expect(termOf('scores', { examName: `${S1}期末考试`, score: 86 })).toBe(S1)
    expect(termOf('scores', { examName: '期末考试', term: S2 })).toBe(S2)
  })

  it('③ 再不行按日期推断（成绩、荣誉、困难、科创、处分都支持）', () => {
    // 2025-10-15 落在 2025-2026 学年第一学期（跨年这件事最容易写错）
    expect(termOf('scores', { examName: '期末考试', date: '2025-10-15' })).toBe(S1)
    for (const c of ['honor', 'finance', 'compAwards', 'compWorks', 'discipline']) {
      expect(termOf(c, { date: '2025-10-15' }), `${c} 没有按日期回落`).toBe(S1)
    }
    expect(termOf('zongce', { total: 88 })).toBe('')
  })

  it('④ 都没有 → fallback（课表用：没有日期可回落，默认本学期）', () => {
    expect(termOf('timetable', { course: '高等数学' }, '本学期')).toBe('本学期')
    expect(termOf('timetable', { course: '高等数学' })).toBe('')
    expect(termOf('scores', {}, '兜底')).toBe('兜底')
  })

  it('四个集合都能用，且认不出的记录不抛', () => {
    for (const c of ['scores', 'zongce', 'timetable', 'honor']) {
      expect(() => termOf(c, null)).not.toThrow()
      expect(termOf(c, undefined)).toBe('')
    }
    // 没登记的集合也不抛（按通用规则回落）
    expect(termOf('不存在的集合', { term: S1 })).toBe(S1)
  })

  it('综测的 term 是用户填的自由文本，认不出也**原样保留**（不能悄悄丢）', () => {
    expect(termOf('zongce', { term: '2025-2026-1' })).toBe('2025-2026-1')
  })
})

describe('termOptions：选项不会因为年份推进而失效', () => {
  it('包含「现在」所属的那一学年（无论现在是哪一年）', () => {
    for (const y of [2026, 2028, 2031, 2040]) {
      for (const [m, half] of [[10, '一'], [3, '二']]) {
        const now = new Date(y, m - 1, 15)
        const list = termOptions({ now })
        const start = m >= 8 ? y : y - 1
        expect(list, `${y}-${m} 的选项里没有本学期`).toContain(`${start}-${start + 1}学年第${half}学期`)
      }
    }
  })

  it('新的在前，老的在后（下拉第一项就是本学期附近）', () => {
    const list = termOptions({ now: new Date(2026, 9, 15) })
    const ranks = list.map(termRank)
    expect(ranks.every(r => r > -1), '选项里出现了认不出的学期').toBe(true)
    expect([...ranks].sort((a, b) => b - a)).toEqual(ranks)
    expect(list).toContain('2026-2027学年第一学期')
  })

  it('并入 extra：数据里的老学期照样选得到，且仍然有序', () => {
    const list = termOptions({ extra: ['2024-2025学年第二学期'], now: new Date(2026, 9, 15) })
    expect(list).toContain('2024-2025学年第二学期')
    expect(list.indexOf('2024-2025学年第二学期')).toBeGreaterThan(list.indexOf('2026-2027学年第一学期'))
    expect(new Set(list).size).toBe(list.length)
  })

  it('extra 里认不出的值也保留（用户的旧数据不该在下拉里消失）', () => {
    expect(termOptions({ extra: ['2026 春季学期'] })).toContain('2026 春季学期')
    expect(termOptions({ extra: ['', null, undefined] }).every(t => t)).toBe(true)
  })

  it('需求四：includeYear 只在显式开启时补「学年」项，默认不含', () => {
    const now = new Date(2026, 9, 15)
    expect(termOptions({ now })).not.toContain('2026-2027学年')
    const withYear = termOptions({ now, includeYear: true })
    expect(withYear).toContain('2026-2027学年')
    expect(withYear).toContain('2026-2027学年第一学期')
    expect(withYear).toContain('2026-2027学年第二学期')
  })
})

describe('termsInUse：数据里已经出现过的学期', () => {
  it('新的在前、去重', () => {
    expect(termsInUse('scores', [
      { examName: `${S2}期末考试` },
      { examName: `${S1}期末考试` },
      { examName: `${S1}补考` },
      { examName: '认不出学期的考试' }
    ])).toEqual([S1, S2])
  })
})

describe('成绩这条路：下拉 / 筛选 / 排序 用同一套学期名', () => {
  const SCORES = [
    { studentName: '张伟', subject: '高数', examName: `${S1}期末考试`, score: '58' },
    { studentName: '张伟', subject: '英语', examName: `${S2}期末考试`, score: '64' },
    // 学期既没写在考试名称里、也没有 term 字段，只能靠日期推断
    { studentName: '张伟', subject: '体育', examName: '体测', date: '2026-01-10', score: '80' }
  ]

  it('学期下拉认得出「考试名称里没写学期」的那一批（旧实现会漏掉它们）', () => {
    // 这一条是旧实现的缺口：只从 examName 抠学期名，这种记录一条学期都抠不出来
    expect(buildSemesterList([{ studentName: '张伟', examName: '体测', date: '2026-01-10' }])).toEqual([S1])
    const list = buildSemesterList(SCORES)
    expect(list).toContain(S1)
    expect(list).toContain(S2)
  })

  it('下拉里有的学期，一定筛得出记录（下拉与筛选两套口径对不上就是静默变少）', () => {
    const idx = buildScoreIndex(SCORES)
    for (const term of buildSemesterList(SCORES)) {
      expect(scoreRecsOf(idx, '张伟', term).length, `选了「${term}」却筛不出任何记录`).toBeGreaterThan(0)
    }
  })

  it('老的子串口径保持不变（「第二学期」这种片段照样认）', () => {
    const idx = buildScoreIndex(SCORES)
    expect(scoreRecsOf(idx, '张伟', '第二学期')).toHaveLength(1)
    expect(scoreRecsOf(idx, '张伟', '')).toHaveLength(3)
  })

  it('综测下拉与成绩下拉是同一套写法（不再是"两页各认识一种学期名"）', () => {
    expect(buildZongceTermList([{ term: S1 }, { term: '2025-2026学年第2学期' }]))
      .toEqual(['2025-2026学年第二学期', S1])
  })

  it('排序仍认得出学期（考试次序那条正则副本已收进 term.js）', () => {
    expect(examOrder(`${S1}期末考试`)).toBeLessThan(examOrder(`${S1}补考`))
    // S2 是更早的学年，所以它这一学期里最晚的轮次也排在 S1 的首考之前
    expect(examOrder(`${S2}重修`)).toBeLessThan(examOrder(`${S1}期末考试`))
    // 认不出学期时排到所有真实学期之后（老口径，保持不变）
    expect(examOrder('期末考试')).toBeGreaterThan(examOrder('2049-2050学年第二学期重修'))
  })
})
