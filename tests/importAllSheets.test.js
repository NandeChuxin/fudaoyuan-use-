import { describe, it, expect } from 'vitest'
import { DATA_SHEETS, buildTemplate, sheetAliases } from '../src/renderer/src/utils/dataSheets.js'
import { parseCsvTable, mapTable } from '../src/renderer/src/utils/importer.js'
import { asScheduleGrid, parseScheduleGrid } from '../src/renderer/src/utils/scheduleGrid.js'

const SHEETS = Object.values(DATA_SHEETS)

describe('各类导入的模板往返契约', () => {
  it('各类都有可下发的模板，并且能被自己的解析器读回', () => {
    expect(SHEETS.length).toBeGreaterThanOrEqual(29)
    const seen = []
    for (const sheet of SHEETS) {
      const csv = buildTemplate(sheet)
      expect(csv, sheet.label).toBeTruthy()
      if (typeof sheet.gridTemplate === 'function') {
        const table = parseCsvTable(csv)
        const grid = asScheduleGrid(table)
        expect(grid, sheet.label).toBeTruthy()
        const parsed = parseScheduleGrid(grid, { className: '计算机1班', term: '2025-2026学年第一学期' })
        expect(parsed.errors, sheet.label).toEqual([])
      } else {
        const table = parseCsvTable(csv)
        expect(table.headers.length, sheet.label).toBeGreaterThan(0)
        const mapped = mapTable(sheetAliases(sheet), table)
        expect(mapped.unmatched, sheet.label).toEqual([])
        expect(mapped.rows.length, sheet.label).toBe(1)
      }
      seen.push(sheet.collection)
    }
    expect(new Set(seen).size).toBe(SHEETS.length)
  })
})
