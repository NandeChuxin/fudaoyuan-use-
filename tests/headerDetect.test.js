import { describe, it, expect } from 'vitest'
import { isTextLike, detectHeaderRow, fillHeaderGaps } from '../src/renderer/src/utils/headerDetect.js'
import { parseCsvTable } from '../src/renderer/src/utils/importer.js'
import * as XLSX from 'xlsx'
import { xlsxBufferToTable } from '../src/renderer/src/utils/xlsxTable.js'

describe('isTextLike', () => {
  it('列名 vs 数据值', () => {
    expect(isTextLike('姓名')).toBe(true)
    expect(isTextLike('综合得分')).toBe(true)
    expect(isTextLike('student_no')).toBe(true)
    expect(isTextLike('86')).toBe(false)
    expect(isTextLike('-3.5')).toBe(false)
    expect(isTextLike('2026-10-08')).toBe(false)
    expect(isTextLike('2026/10/08')).toBe(false)
    expect(isTextLike('')).toBe(false)
  })
})

describe('detectHeaderRow', () => {
  it('第 1 行已经是表头时仍选第 1 行', () => {
    const m = [['姓名', '学号'], ['张三', '2024001']]
    expect(detectHeaderRow(m).index).toBe(0)
  })

  it('第一行是标题、表头在下一行 → 下移', () => {
    const m = [['2024级学生综测成绩表'], ['姓名', '学期', '综合得分'], ['张三', '2025-2026学年第一学期', '86']]
    expect(detectHeaderRow(m).index).toBe(1)
  })

  it('第一行是说明/合并说明、真正的列名在再下面', () => {
    const m = [['说明：以下数据由学工处导出'], ['（单位：分）'], ['姓名', '学期', '总分'], ['张三', '一', '90']]
    expect(detectHeaderRow(m).index).toBe(2)
  })

  it('不把纯数字/日期数据行当表头', () => {
    const m = [['2024001', '2024002', '2024003'], ['姓名', '学号', '班级'], ['张三', '2024001', '计算机1班']]
    expect(detectHeaderRow(m).index).toBe(1)
  })
})

describe('fillHeaderGaps', () => {
  it('空列名补「第 N 列（未命名）」', () => {
    const m = [['姓名', '', '总分'], ['张三', 'xx', '90']]
    const out = fillHeaderGaps(m[0], m, 0, 3)
    expect(out).toEqual(['姓名', '第 2 列（未命名）', '总分'])
  })

  it('两级表头：大类与子列名拼成「大类-子列名」', () => {
    const m = [['学业成绩', '学业成绩', '综测'], ['语文', '数学', '']]
    const out = fillHeaderGaps(m[1], m, 1, 3)
    expect(out).toEqual(['学业成绩-语文', '学业成绩-数学', '综测'])
  })
})

describe('parseCsvTable 表头下移 + 行号', () => {
  it('标题行 + 表头行 + 数据行：表头下移、lines 指向原文件行号', () => {
    const csv = '2024级综测成绩\n姓名,学期,综合得分\n张三,2025-2026学年第一学期,86\n李四,2025-2026学年第一学期,92'
    const t = parseCsvTable(csv)
    expect(t.headers).toEqual(['姓名', '学期', '综合得分'])
    expect(t.rows).toHaveLength(2)
    expect(t.rows[0][0]).toBe('张三')
    expect(t.lines[0]).toBe(3)
    expect(t.lines[1]).toBe(4)
  })

  it('空列名补「第 N 列（未命名）」而不丢数据', () => {
    const csv = '姓名,,总分\n张三,备注内容,90'
    const t = parseCsvTable(csv)
    expect(t.headers).toEqual(['姓名', '第 2 列（未命名）', '总分'])
    expect(t.rows[0][1]).toBe('备注内容')
  })

  it('首行即表头的模板/普通 CSV 不受影响', () => {
    const t = parseCsvTable('学号,姓名\n2024001,张三')
    expect(t.headers).toEqual(['学号', '姓名'])
    expect(t.rows).toEqual([['2024001', '张三']])
  })
})

describe('xlsxBufferToTable 表头下移', () => {
  it('Excel 第一行是标题、第二行才是表头', () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['2024级学生成绩表'],
      ['姓名', '学期', '综合得分'],
      ['张三', '2025-2026学年第一学期', 86],
    ])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'S1')
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    const t = xlsxBufferToTable(XLSX, buf)
    expect(t.headers).toEqual(['姓名', '学期', '综合得分'])
    expect(t.rows).toHaveLength(1)
    expect(t.rows[0][0]).toBe('张三')
    expect(t.lines[0]).toBe(3)
  })
})
