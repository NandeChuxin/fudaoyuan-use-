/**
 * 专业综测宽表识别与拆分（真实文件「专业学年综测.xlsx」的结构）。
 */
import { describe, it, expect } from 'vitest'
import {
  asMajorZongceWide, parseMajorZongceWide,
  majorZongceStartYear, majorZongceTermOf, semesterTypeOf, computeMajorZongceYear
} from '../src/renderer/src/utils/majorZongceWide'

// 模拟真实文件的表头（去掉标题行后，detectHeaderRow 已跳到表头行）
const HEADERS = [
  '全年综测排名', '班级', '学号', '姓名',
  '大二第一学期综合测评成绩', '大二第二学期综合测评成绩', '大二综合测评成绩平均值', '备注'
]

function table(headers, rows) {
  return { headers, rows, lines: rows.map((_, i) => i + 3) }
}

describe('majorZongceWide（专业综测宽表）', () => {
  it('识别宽表：身份列 + 学期列 + 学年（平均值）列', () => {
    const t = table(HEADERS, [['1', '机2406-2', '20241390', '乔菲儿', '95.5', '96.61', '96.055', '']])
    const wide = asMajorZongceWide(t)
    expect(wide).toBeTruthy()
    expect(wide.idCols).toEqual([1, 2, 3]) // 班级/学号/姓名
    expect(wide.semesterCols).toEqual([4, 5]) // 第一/第二学期
    expect(wide.avgCols).toEqual([6]) // 平均值 → 学年
  })

  it('非宽表（无学期/学年列）返回 null', () => {
    expect(asMajorZongceWide(table(['学号', '姓名', '总分'], []))).toBeNull()
  })

  it('学期类型识别：第一学期/第二学期/学年', () => {
    expect(semesterTypeOf('大二第一学期综合测评成绩')).toBe('第一学期')
    expect(semesterTypeOf('大二第二学期综合测评成绩')).toBe('第二学期')
    expect(semesterTypeOf('大二综合测评成绩平均值')).toBe('学年')
  })

  it('学年推断：2024级 + 大二 → 2025-2026 学年', () => {
    expect(majorZongceStartYear('2024级', '大二')).toBe('2025')
    // term 完整值
    expect(majorZongceTermOf('第一学期', '2025')).toBe('2025-2026学年第一学期')
    expect(majorZongceTermOf('第二学期', '2025')).toBe('2025-2026学年第二学期')
    expect(majorZongceTermOf('学年', '2025')).toBe('2025-2026学年')
  })

  it('拆分宽表：每个学生 × 每列 → 长行（含 className/termType/term/total）', () => {
    const t = table(HEADERS, [
      ['1', '机2406-2', '20241390', '乔菲儿', '95.5', '96.61', '96.055', ''],
      ['2', '机2406-1', '20241359', '余彦蓉', '93', '97.87', '95.44', '']
    ])
    const wide = asMajorZongceWide(t)
    const out = parseMajorZongceWide(wide, { startYear: '2025' })
    // 2 学生 × (第一学期 + 第二学期 + 学年) = 6 行
    expect(out.rows).toHaveLength(6)
    const first = out.rows[0]
    expect(first.studentName).toBe('乔菲儿')
    expect(first.className).toBe('机2406-2')
    expect(first.termType).toBe('第一学期')
    expect(first.term).toBe('2025-2026学年第一学期')
    expect(first.total).toBe('95.5')
    // 学年（平均值）那条 term 不带学期号
    const yearRow = out.rows.find(r => r.studentName === '乔菲儿' && r.termType === '学年')
    expect(yearRow.term).toBe('2025-2026学年')
    expect(yearRow.total).toBe('96.055')
  })
})

describe('computeMajorZongceYear：两个学期自动计算学年', () => {
  it('两个学期都非空 → 学年 = 平均（四舍五入到 1 位小数）', () => {
    const rows = [
      { studentNo: '2024001', studentName: '张三', className: '机2406-1', termType: '第一学期', term: '2025-2026学年第一学期', total: '90' },
      { studentNo: '2024001', studentName: '张三', className: '机2406-1', termType: '第二学期', term: '2025-2026学年第二学期', total: '92' }
    ]
    const year = computeMajorZongceYear(rows, '2025')
    expect(year).toHaveLength(1)
    expect(year[0].term).toBe('2025-2026学年')
    expect(year[0].termType).toBe('学年')
    expect(year[0].total).toBe('91')
  })

  it('只给一个学期时沿用该值；两个都空不产学年记录', () => {
    const rows = [
      { studentName: '张三', className: '机2406-1', termType: '第一学期', total: '88' }
    ]
    expect(computeMajorZongceYear(rows, '2025')[0].total).toBe('88')
    expect(computeMajorZongceYear([{ studentName: '李四', termType: '第一学期', total: '' }], '2025')).toHaveLength(0)
  })

  it('多个学生各自算各自的学年', () => {
    const rows = [
      { studentNo: '1', studentName: '甲', className: 'A', termType: '第一学期', total: '80' },
      { studentNo: '1', studentName: '甲', className: 'A', termType: '第二学期', total: '90' },
      { studentNo: '2', studentName: '乙', className: 'B', termType: '第一学期', total: '70' },
      { studentNo: '2', studentName: '乙', className: 'B', termType: '第二学期', total: '76' }
    ]
    const year = computeMajorZongceYear(rows, '2025')
    expect(year).toHaveLength(2)
    expect(year.find((y) => y.studentName === '甲').total).toBe('85')
    expect(year.find((y) => y.studentName === '乙').total).toBe('73')
  })
})
