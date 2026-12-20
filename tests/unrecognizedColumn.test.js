import { describe, it, expect } from 'vitest'
import { buildImportPlan } from '../src/renderer/src/ai/import/plan'

function table(headers, rows) { return { headers, rows, lines: rows.map((_, i) => i + 2) } }

describe('未识别列不再静默丢弃（P1-b）', () => {
  it('学生名单里的未识别列进入 warnings，而不是无声消失', () => {
    const draft = buildImportPlan({
      table: table(['学号', '姓名', '神秘字段'], [['2024001', '张三', 'X']]),
      fileName: '名单.xlsx',
      collection: 'students',
      overrides: {},
      students: [],
      existingRecords: [],
      settings: {},
      storeContext: {}
    })
    expect(draft.kind).toBe('ready')
    expect(draft.warnings.some((w) => w.message.includes('神秘字段'))).toBe(true)
    expect(draft.warnings.some((w) => w.message.includes('未识别'))).toBe(true)
  })
})
