import { describe, it, expect } from 'vitest'
import { getSheet, sheetAliases } from '../src/renderer/src/utils/dataSheets.js'
import { parseCsvTable, mapTable } from '../src/renderer/src/utils/importer.js'
import { mergeRows } from '../src/renderer/src/utils/importRows.js'
import { buildZongceIndex } from '../src/renderer/src/utils/scoreIndex.js'
import { makeZongceMetrics } from '../src/renderer/src/utils/scoreBoard.js'

const students = [
  { id: 's1', name: '张三', studentNo: '2024001', class: '计算机1班' },
  { id: 's2', name: '李四', studentNo: '2024002', class: '计算机1班' }
]

function runImport(csv) {
  const sheet = getSheet('zongce')
  const table = parseCsvTable(csv)
  const mapped = mapTable(sheetAliases(sheet), table)
  const target = []
  const stat = mergeRows(target, mapped.rows, {
    sheet, students, settings: {}, detail: true, lines: mapped.lines
  })
  return { sheet, table, mapped, target, stat }
}

describe('综测成绩导入与显示', () => {
  it('真实综合测评表头（综合得分/五育分项）能精确命中并落库', () => {
    const csv = [
      '学号,姓名,学期,综合得分,德育分,智育分,体育分,美育分,劳育分,创新实践分',
      '2024001,张三,2025-2026学年第一学期,86,18,32,14,9,8,5',
      '2024002,李四,2025-2026学年第一学期,92,20,34,15,10,8,5'
    ].join('\n')
    const { mapped, stat, target } = runImport(csv)
    expect(mapped.fields.filter(Boolean)).toContain('total')
    expect(mapped.fields.filter(Boolean)).toContain('term')
    expect(mapped.fields.filter(Boolean)).toContain('studentName')
    expect(mapped.fields.filter(Boolean)).toContain('moral')
    expect(mapped.fields.filter(Boolean)).toContain('academic')
    expect(stat.skipped).toBe(0)
    expect(stat.added).toBe(2)
    const metrics = makeZongceMetrics(buildZongceIndex(target))
    expect(metrics.totalFor('张三', '')).toBe(86)
    expect(metrics.totalFor('李四', '')).toBe(92)
  })

  it('综合排名列不误认成总分，两列分别落位', () => {
    const sheet = getSheet('zongce')
    const aliases = sheetAliases(sheet)
    const t = parseCsvTable('综合排名,综合得分\n3,86')
    const mapped = mapTable(aliases, t)
    expect(mapped.fields).toContain('rank')
    expect(mapped.fields).toContain('total')
    expect(mapped.fields[0]).not.toBe(mapped.fields[1])
  })

  it('缺少总分列时给出可理解的跳过原因', () => {
    const csv = [
      '学号,姓名,学期,德育分',
      '2024001,张三,2025-2026学年第一学期,18'
    ].join('\n')
    const { stat } = runImport(csv)
    expect(stat.skipped).toBe(1)
    expect(stat.skippedRows?.[0]?.reason).toContain('没有总分')
  })

  it('多班综测：二班学生不在名单里 → 不再落无主记录，逐行提示跳过', () => {
    const sheet = getSheet('zongce')
    // 名单里只有计算机1班的张三/李四；二班的王五不在名单里
    const csv = [
      '班级,姓名,学期,总分',
      '计算机1班,张三,2025-2026学年第一学期,86',
      '计算机2班,王五,2025-2026学年第一学期,92'
    ].join('\n')
    const table = parseCsvTable(csv)
    const mapped = mapTable(sheetAliases(sheet), table)
    // 班级列要能被认到（此前 zongce 没有班级别名，这一列会被静默丢掉）
    expect(mapped.fields.filter(Boolean)).toContain('className')
    const target = []
    const stat = mergeRows(target, mapped.rows, {
      sheet, students, settings: {}, detail: true, lines: mapped.lines
    })
    // 需求三：以名单为准。张三在名单里照常落库并保留班级；王五不在名单里 → 跳过并说明
    // 原因，不再静默落一条没有主人的综测记录（名单覆盖不全时由导入侧提示先补名单）。
    expect(stat.added).toBe(1)
    expect(stat.skipped).toBe(1)
    expect(stat.skippedRows?.[0]?.reason).toContain('王五')
    const zhangsan = target.find((/** @type {any} */ t) => t.studentName === '张三')
    expect(zhangsan).toBeTruthy()
    expect(zhangsan.className).toBe('计算机1班')
    // 取数链：张三的总分仍能读到；王五不再有对应记录（不产生无主人数据）
    const metrics = makeZongceMetrics(buildZongceIndex(target))
    expect(metrics.totalFor('张三', '')).toBe(86)
    expect(target.some((/** @type {any} */ t) => t.studentName === '王五')).toBe(false)
  })

  it('没有姓名也没有班级的行仍然拒收（不产生无主记录）', () => {
    const sheet = getSheet('zongce')
    const csv = [
      '姓名,学期,总分',
      '王五,2025-2026学年第一学期,88'
    ].join('\n')
    const table = parseCsvTable(csv)
    const mapped = mapTable(sheetAliases(sheet), table)
    const target = []
    const stat = mergeRows(target, mapped.rows, {
      sheet, students, settings: {}, detail: true, lines: mapped.lines
    })
    // 王五不在名单里、行里也没有班级 → 仍旧跳过，不能凭空造无主记录
    expect(stat.skipped).toBe(1)
    expect(stat.skippedRows?.[0]?.reason).toContain('找不到')
    expect(target).toHaveLength(0)
  })

  it('需求四：学年统计不双算——有分学期记录时用两学期平均，仅学年记录时才用学年值', () => {
    const zongce = [
      { id: 'a', studentName: '张三', term: '2025-2026学年第一学期', total: 86 },
      { id: 'b', studentName: '张三', term: '2025-2026学年第二学期', total: 90 },
      { id: 'c', studentName: '张三', term: '2025-2026学年', total: 80 }
    ]
    const metrics = makeZongceMetrics(buildZongceIndex(zongce))
    // 有学期记录时，学年记录（80）不参与平均：用 (86+90)/2=88，而不是 (86+90+80)/3≈85.3
    expect(metrics.avgTotal('张三')).toBe(88)
    // 显式指定「学年」仍能取到学年值（用户主动看学年口径）
    expect(metrics.totalFor('张三', '2025-2026学年')).toBe(80)
  })

  it('需求四：只有学年记录时才用学年值（没有学期记录可汇总）', () => {
    const zongce = [{ id: 'c', studentName: '李四', term: '2025-2026学年', total: 80 }]
    const metrics = makeZongceMetrics(buildZongceIndex(zongce))
    expect(metrics.avgTotal('李四')).toBe(80)
  })
})
