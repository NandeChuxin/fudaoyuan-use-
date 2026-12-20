import { describe, it, expect, vi, beforeEach } from 'vitest'
vi.mock('../src/renderer/src/stores/appStore', () => ({
  useAppStore: () => globalThis.__recStore
}))
vi.mock('../src/renderer/src/features/accessControl', () => ({
  viewerRole: () => 'counselor',
  canAccessDomain: () => true,
  canWriteRecords: () => true,
  COLLECTION_TO_MODULE: {}
}))
vi.mock('../src/renderer/src/utils/ebridge', () => ({
  isElectron: () => true
}))
import { createImportProposal, resetImportQueue } from '../src/renderer/src/ai/import/service'

function makeStore() {
  const store = {
    students: [], dorm: [], materials: [], settings: {}, logs: [], lastBatch: null,
    addLog(e) { const l = { id: 'l' + store.logs.length, timestamp: new Date().toISOString(), ...e }; store.logs.push(l); return l },
    markDirty() {},
    restoreImport() { return { ok: false } },
    mutations: { applyBatch(ops, o) { store.lastBatch = { ops, o }; return { ok: true, operationIds: [] } } }
  }
  return store
}

beforeEach(() => { resetImportQueue(); globalThis.__recStore = makeStore() })

function table(headers, rows) { return { headers, rows, lines: rows.map((_, i) => i + 2) } }

describe('recognition 预填目标模块', () => {
  it('识别报告给出唯一推荐时，预填 collection 走该模块', () => {
    const recognition = {
      ok: true, engine: 'rule',
      target: { candidates: [], recommended: 'dorm', needsChoice: false },
      mapping: [], anomalies: null
    }
    const { draft } = createImportProposal({
      table: table(['楼栋', '宿舍号', '姓名'], [['1号楼', '302', '张伟']]),
      fileName: '宿舍名单.xlsx',
      recognition
    })
    expect(draft.collection).toBe('dorm')
  })
  it('不传 recognition 时行为不变（仍走 detectImportTarget）', () => {
    const { draft } = createImportProposal({
      table: table(['楼栋', '宿舍号', '姓名'], [['1号楼', '302', '张伟']]),
      fileName: '宿舍名单.xlsx'
    })
    expect(draft.collection).toBe('dorm')
  })
})
