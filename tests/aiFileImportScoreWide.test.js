import { describe, it, expect } from 'vitest'
import { buildImportPlan, detectImportTarget } from '../src/renderer/src/ai/import/plan.js'
import { parseCsvTable } from '../src/renderer/src/utils/importer.js'

/**
 * 学业成绩宽表导入：一行一个学生、多门课各占一列。
 * 科目名是动态的，导入时**不应**追问「科目对应哪一列」「学期对应哪一列」；
 * 科目自动从表头取，学期从文件名自动认（认不出再由下拉补）。
 */
const HEAD = '姓名,学号,算术平均分,算术平均分排名,平均绩点,班级,机械原理[2],高等数学[1]'

function plan(csv, overrides = {}) {
  const table = parseCsvTable(csv)
  return buildImportPlan({
    table,
    fileName: '机2406-1班2025-2026春季学期期末.xlsx',
    collection: 'scores',
    overrides,
    students: [{ name: '张三', studentNo: '2024001', class: '机2406-1班' }],
    existingRecords: [],
    settings: {}
  })
}

describe('学业成绩宽表导入（AI）：不追问科目/学期对应哪一列', () => {
  it('宽表自动转长表，不产生「科目/学期对应哪一列」的问题', () => {
    const csv = HEAD + '\n张三,2024001,88,1,3.6,机2406-1,68,92'
    const p = plan(csv)
    // 没有问「科目对应哪一列」「学期对应哪一列」「考试对应哪一列」
    const keys = (p.questions || []).map((q) => q.key)
    expect(keys).not.toContain('column:subject')
    expect(keys).not.toContain('column:term')
    expect(keys).not.toContain('column:examName')
    // 学期从文件名自动认到（不再当成一个要问的列）
    if (p.kind === 'ready') {
      const ops = (p.plan && p.plan.operations) || []
      const creates = ops.filter((o) => o.type === 'create')
      expect(creates.length).toBe(2) // 机械原理 + 高等数学 两条
      expect(creates.map((o) => o.record.subject)).toEqual(['机械原理', '高等数学'])
      expect(creates.every((o) => o.record.term === '2025-2026学年第二学期')).toBe(true)
    }
  })

  it('宽表 + 文件名认不出学期时，学期用下拉（scope:term）让用户选，不问是哪一列', () => {
    const csv = HEAD + '\n张三,2024001,88,1,3.6,机2406-1,68,92'
    const p = plan(csv, { scopeValues: {} })
    const keys = (p.questions || []).map((q) => q.key)
    // 无论 ready 还是需要补学期，都不会问「term 对应哪一列」
    expect(keys).not.toContain('column:term')
    expect(keys).not.toContain('column:subject')
  })
})

describe('detectImportTarget：宽表成绩识别为成绩（不再落「选择导入模块」）', () => {
  it('宽表（身份列 + 科目列[序号]）径直指向 scores，不是 ambiguous', () => {
    const r = detectImportTarget({
      headers: ['姓名', '学号', '班级', '机械原理[2]', '高等数学[1]'],
      fileName: '机2406-1班2025-2026春季学期期末.xlsx',
      userText: '导入成绩'
    })
    expect(r.collection).toBe('scores')
    expect(r.ambiguous).toBe(false)
  })

  it('纯学生名单（无科目列）仍指向 students，不误判成宽表', () => {
    const r = detectImportTarget({
      headers: ['学号', '姓名', '性别', '班级'],
      fileName: '学生花名册.xlsx',
      userText: ''
    })
    expect(r.collection).toBe('students')
  })
})
