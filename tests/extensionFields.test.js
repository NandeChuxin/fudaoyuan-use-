import { describe, it, expect } from 'vitest'
import { getSheet } from '../src/renderer/src/utils/dataSheets.js'

describe('通用集合扩展字段：未预设列不静默丢（P2-b）', () => {
  it('EXTRA_SHEETS 记录里未预设的非空列收进 customFields', () => {
    const sheet = getSheet('dorm')
    expect(sheet, 'dorm 应走 normalizeBy').toBeTruthy()
    const rec = sheet.normalize({ building: '1号楼', room: '302', 附加字段X: '值X' })
    expect(rec.room).toBe('302')
    expect(rec.customFields).toBeTruthy()
    expect(rec.customFields['附加字段X']).toBe('值X')
  })
  it('没有未预设列时不产生空的 customFields', () => {
    const sheet = getSheet('dorm')
    const rec = sheet.normalize({ building: '1号楼', room: '302' })
    expect(rec.customFields).toBeUndefined()
  })
})
