import { describe, it, expect } from 'vitest'
import { buildMajorAcademicRanks, buildMajorZongceRanks } from '../src/renderer/src/utils/scoreBoard.js'

/**
 * 专业排名（跨班合并）：上传了整个专业（多个班）的成绩表，排名必须把两个班的学生
 * 合并成一张榜，而不是只显示一个班。这就是「上传了全专业数据、页面只显示一个班」
 * 的回归用例。
 */
describe('buildMajorAcademicRanks：专业成绩跨班合并排名', () => {
  it('两个班的学生合并进同一张榜，按加权平均分排序', () => {
    const records = [
      // 一班 张三：高数 90（学分4）、英语 80（学分2）→ 加权 (90*4+80*2)/6 = 86.7
      { studentName: '张三', className: '计算机1班', major: '计算机', term: 'T', subject: '高数', score: '90', credit: '4' },
      { studentName: '张三', className: '计算机1班', major: '计算机', term: 'T', subject: '英语', score: '80', credit: '2' },
      // 二班 李四：高数 95（学分4）→ 95
      { studentName: '李四', className: '计算机2班', major: '计算机', term: 'T', subject: '高数', score: '95', credit: '4' }
    ]
    const ranks = buildMajorAcademicRanks(records, { major: '计算机', term: 'T' })
    expect(ranks).toHaveLength(2)
    // 李四(95) 第 1，张三(86.7) 第 2
    expect(ranks[0].name).toBe('李四')
    expect(ranks[0].cls).toBe('计算机2班')
    expect(ranks[0].rank).toBe(1)
    expect(ranks[1].name).toBe('张三')
    expect(ranks[1].cls).toBe('计算机1班')
    expect(ranks[1].rank).toBe(2)
    expect(ranks[1].avg).toBe(86.7)
  })

  it('专业不对的记录不进入该专业的榜', () => {
    const records = [
      { studentName: '张三', className: '计算机1班', major: '计算机', term: 'T', subject: '高数', score: '90', credit: '4' },
      { studentName: '李四', className: '软件1班', major: '软件工程', term: 'T', subject: '高数', score: '95', credit: '4' }
    ]
    const ranks = buildMajorAcademicRanks(records, { major: '计算机', term: 'T' })
    expect(ranks).toHaveLength(1)
    expect(ranks[0].name).toBe('张三')
  })

  it('无学分时退化为简单平均（不被 0 学分拖成 0 分）', () => {
    const records = [
      { studentName: '张三', className: '计算机1班', major: '计算机', term: 'T', subject: '数学', score: '80', credit: '' },
      { studentName: '张三', className: '计算机1班', major: '计算机', term: 'T', subject: '英语', score: '90', credit: '' }
    ]
    const ranks = buildMajorAcademicRanks(records, { major: '计算机', term: 'T' })
    expect(ranks).toHaveLength(1)
    expect(ranks[0].avg).toBe(85)
  })

  it('分数读不出的记录不进榜（不是 0 分占位）', () => {
    const records = [
      { studentName: '张三', className: '计算机1班', major: '计算机', term: 'T', subject: '数学', score: '缺考' }
    ]
    const ranks = buildMajorAcademicRanks(records, { major: '计算机' })
    expect(ranks).toHaveLength(0)
  })
})

describe('resolveName：姓名/学号双身份回查真实姓名', () => {
  // 只有学号、没有姓名（或姓名列误填成学号）时，能用 resolveName 回查到档案里的真实姓名，
  // 避免排名表把学号当姓名显示、头像灰白。
  const archive = { 2024001: '张三', 2024002: '李四' }
  const resolver = (nm, no) => (nm && archive[nm]) || (no && archive[no]) || nm || no || ''

  it('只有学号时解析出姓名', () => {
    const ranks = buildMajorAcademicRanks(
      [{ studentNo: '2024001', className: '计算机1班', major: '计算机', term: 'T', subject: '高数', score: '90', credit: '4' }],
      { major: '计算机', term: 'T', resolveName: resolver }
    )
    expect(ranks[0].name).toBe('张三')
    expect(ranks[0].cls).toBe('计算机1班')
  })

  it('姓名列误填成学号时仍解析出真实姓名', () => {
    const ranks = buildMajorZongceRanks(
      [{ studentName: '2024002', studentNo: '2024002', className: '计算机2班', major: '计算机', term: 'T', total: '92' }],
      { major: '计算机', term: 'T', resolveName: resolver }
    )
    expect(ranks[0].name).toBe('李四')
  })
})

describe('buildMajorZongceRanks：专业综测跨班合并排名', () => {
  it('两个班按总分合并排名', () => {
    const records = [
      { studentName: '张三', className: '计算机1班', major: '计算机', term: 'T', total: '88' },
      { studentName: '李四', className: '计算机2班', major: '计算机', term: 'T', total: '92' }
    ]
    const ranks = buildMajorZongceRanks(records, { major: '计算机', term: 'T' })
    expect(ranks).toHaveLength(2)
    expect(ranks[0].name).toBe('李四')
    expect(ranks[0].cls).toBe('计算机2班')
    expect(ranks[1].name).toBe('张三')
    expect(ranks[1].cls).toBe('计算机1班')
  })

  it('专业不对的记录不进榜', () => {
    const records = [
      { studentName: '张三', className: '计算机1班', major: '计算机', term: 'T', total: '88' },
      { studentName: '李四', className: '软件1班', major: '软件工程', term: 'T', total: '92' }
    ]
    const ranks = buildMajorZongceRanks(records, { major: '计算机', term: 'T' })
    expect(ranks).toHaveLength(1)
    expect(ranks[0].name).toBe('张三')
  })
})
