/**
 * 专业综测宽表端到端：真实文件结构 → 识别 majorZongce → 拆分。
 */
import { describe, it, expect } from 'vitest'
import { asMajorZongceWide, parseMajorZongceWide } from '../src/renderer/src/utils/majorZongceWide'
import { detectImportTarget } from '../src/renderer/src/ai/import/plan'

const REAL_HEADERS = [
  '全年综测排名', '班级', '学号', '姓名',
  '大二第一学期综合测评成绩', '大二第二学期综合测评成绩', '大二综合测评成绩平均值', '备注'
]

describe('专业综测宽表端到端（真实文件结构）', () => {
  it('detectImportTarget 识别「专业学年综测.xlsx」：先要求选综测/学业类型', () => {
    const r = detectImportTarget({ headers: REAL_HEADERS, fileName: '专业学年综测.xlsx', userText: '', settings: {} })
    expect(r.needsScoreType).toBe(true)
    expect(r.collection).toBe('')
  })

  it('宽表拆分：跨两班、三类型（第一学期/第二学期/学年）', () => {
    const table = {
      headers: REAL_HEADERS,
      rows: [
        ['1', '机2406-2', '20241390', '乔菲儿', '95.5', '96.61', '96.055', ''],
        ['2', '机2406-1', '20241359', '余彦蓉', '93', '97.87', '95.44', ''],
        ['3', '机2406-2', '20241365', '高欣杨', '90.19', '87.96', '89.08', '']
      ],
      lines: [3, 4, 5]
    }
    const wide = asMajorZongceWide(table)
    expect(wide).toBeTruthy()
    const out = parseMajorZongceWide(wide, { startYear: '2025' })
    // 3 学生 × 3 类型 = 9 行
    expect(out.rows.length).toBe(9)
    // 班级正确归档
    const qiao = out.rows.filter(r => r.studentName === '乔菲儿')
    expect(qiao.every(r => r.className === '机2406-2')).toBe(true)
    // 三类 term 都出现
    const types = new Set(out.rows.map(r => r.termType))
    expect(types).toEqual(new Set(['第一学期', '第二学期', '学年']))
    // term 完整值正确
    expect(out.rows.some(r => r.term === '2025-2026学年第一学期')).toBe(true)
    expect(out.rows.some(r => r.term === '2025-2026学年第二学期')).toBe(true)
    expect(out.rows.some(r => r.term === '2025-2026学年')).toBe(true)
    // total 保留原值
    expect(out.rows.some(r => r.total === '95.5' && r.term === '2025-2026学年第一学期')).toBe(true)
  })
})
