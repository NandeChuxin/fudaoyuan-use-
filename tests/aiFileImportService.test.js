import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../src/renderer/src/stores/appStore', () => ({
  useAppStore: () => globalThis.__importStore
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
vi.mock('../src/renderer/src/utils/importRecovery', () => ({
  createImportRecoveryPoint: vi.fn(async () => ({ ok: true, path: 'C:/backup/import-recovery.zip', dir: 'C:/backup' }))
}))

import {
  createImportProposal, refineImportProposal, confirmImportProposal,
  cancelImportProposal, isImportPending, resetImportQueue, tableFromObjects
} from '../src/renderer/src/ai/import/service'
import { createImportRecoveryPoint } from '../src/renderer/src/utils/importRecovery'

function makeFakeStore() {
  const store = {
    dorm: [],
    materials: [],
    students: [{ name: '张伟' }, { name: '李娜' }, { name: '赵六' }],
    settings: {},
    logs: [],
    lastBatch: null,
    addLog(entry) {
      const log = { id: `log-${store.logs.length + 1}`, timestamp: new Date().toISOString(), ...entry }
      store.logs.push(log)
      return log
    },
    markDirty() {},
    restoreImport(logId) {
      const log = store.logs.find((l) => l.id === logId)
      if (!log || !log.undoImport) return { ok: false, reason: '没有台账' }
      const journal = log.undoImport.journal
      const target = log.undoImport.collection === 'materials' ? store.materials : store.dorm
      for (const id of journal.addedIds || []) {
        const idx = target.findIndex((r) => r.id === id)
        if (idx >= 0) target.splice(idx, 1)
      }
      for (const u of journal.updated || []) {
        const rec = target.find((r) => r.id === u.id)
        if (rec) Object.assign(rec, u.before)
      }
      return { ok: true, removed: (journal.addedIds || []).length, restored: (journal.updated || []).length }
    },
    mutations: {
      applyBatch(operations, options) {
        store.lastBatch = { operations, options }
        for (const op of operations) {
          if (op.type === 'create') {
            const target = op.collection === 'materials' ? store.materials : store.dorm
            target.push({ ...op.record })
          }
          else if (op.type === 'update') {
            const rec = store.dorm.find((r) => r.id === op.id)
            if (rec) Object.assign(rec, op.patch)
          } else if (op.type === 'delete') {
            const idx = store.dorm.findIndex((r) => r.id === op.id)
            if (idx >= 0) store.dorm.splice(idx, 1)
          }
        }
        return { ok: true, operationIds: operations.map((o) => o.operationId) }
      }
    }
  }
  return store
}

function table(headers, rows) {
  return { headers, rows, lines: rows.map((_, i) => i + 2) }
}

beforeEach(() => {
  resetImportQueue()
  globalThis.__importStore = makeFakeStore()
  createImportRecoveryPoint.mockClear()
})

describe('AI 文件导入服务：确认前不写库，确认后走 mutation + 日志 + 可撤销', () => {
  it('上传整理只生成提案；确认后先备份、批量写入、记导入日志，可整体撤销', async () => {
    globalThis.__importStore.dorm.push({ id: 'd0', building: '9号楼', room: '101', members: '旧生', status: '正常' })
    const { id, draft } = createImportProposal({
      table: table(['楼栋', '宿舍号', '姓名'], [
        ['1号楼', '302室', '张伟'],
        ['1栋', '0302', '李娜'],
        ['1号楼', '', '赵六']
      ]),
      fileName: '宿舍名单.xlsx',
      userText: '这是宿舍名单'
    })

    expect(draft.kind).toBe('ready')
    expect(draft.stats.added).toBe(1)
    expect(draft.stats.students).toBe(2)
    expect(draft.stats.failed).toBe(1)
    expect(draft.skippedRows[0].reason).toContain('缺少宿舍号')
    expect(draft.summary).toContain('确认后才会写入')
    expect(globalThis.__importStore.dorm.length).toBe(1)
    expect(globalThis.__importStore.mutations.applyBatch).toBeTypeOf('function')
    expect(isImportPending(id)).toBe(true)

    const r = await confirmImportProposal(id)
    expect(r.ok).toBe(true)
    expect(createImportRecoveryPoint).toHaveBeenCalledTimes(1)
    const batch = globalThis.__importStore.lastBatch
    expect(batch.options.reason).toBe('ai-import:dorm')
    expect(batch.options.batchJournal.kind).toBe('import')
    expect(batch.operations.some((op) => op.type === 'create' && op.collection === 'dorm')).toBe(true)
    expect(batch.operations.every((op) => String(op.operationId).includes(batch.options.batchId))).toBe(true)

    const created = globalThis.__importStore.dorm.find((r2) => r2.room === '302')
    expect(created.building).toBe('1号楼')
    expect(created.members).toBe('张伟、李娜')
    expect(isImportPending(id)).toBe(false)

    expect(globalThis.__importStore.logs.length).toBe(1)
    const log = globalThis.__importStore.logs[0]
    expect(log.action).toBe('导入')
    expect(log.source).toBe('import')
    expect(log.module).toBe('宿舍管理')
    expect(log.detail).toContain('宿舍名单.xlsx')
    expect(log.detail).toContain('新增 1 条')
    expect(log.undoImport.collection).toBe('dorm')
    expect(r.logId).toBe(log.id)

    const undo = globalThis.__importStore.restoreImport(r.logId)
    expect(undo.ok).toBe(true)
    expect(undo.removed).toBe(1)
    expect(globalThis.__importStore.dorm.some((r2) => r2.room === '302')).toBe(false)
  })

  it('缺少楼栋/成员列时先返回关键问题；补充后重新整理出可导入预览', async () => {
    const { id, draft } = createImportProposal({
      table: table(['宿舍号', '姓名'], [['302', '张伟']]),
      fileName: '宿舍名单.xlsx'
    })
    expect(draft.kind).toBe('questions')
    expect(draft.questions.map((q) => q.key)).toEqual(['column:building', 'defaultBuilding'])
    expect(isImportPending(id)).toBe(true)

    const refined = refineImportProposal(id, [{ key: 'defaultBuilding', value: '1号楼' }])
    expect(refined.kind).toBe('ready')
    expect(refined.stats.added).toBe(1)
    expect(refined.preparedRows[0].building).toBe('1号楼')
    expect(globalThis.__importStore.dorm.length).toBe(0)

    const r = await confirmImportProposal(id)
    expect(r.ok).toBe(true)
    expect(globalThis.__importStore.dorm[0].building).toBe('1号楼')
    expect(globalThis.__importStore.dorm[0].room).toBe('302')
  })

  it('取消提案不入库，提案随即失效', () => {
    const { id } = createImportProposal({
      table: table(['楼栋', '宿舍号', '姓名'], [['1号楼', '302', '张伟']]),
      fileName: '宿舍名单.xlsx'
    })
    expect(cancelImportProposal(id).ok).toBe(true)
    expect(isImportPending(id)).toBe(false)
    expect(globalThis.__importStore.dorm.length).toBe(0)
    expect(globalThis.__importStore.lastBatch).toBeNull()
  })

  it('识别不出业务模块时，不再静默存材料，改为列候选模块让用户选择', () => {
    const store = globalThis.__importStore
    const first = createImportProposal({
      table: table(['形象分', '附加说明'], [['95', '原值']]),
      fileName: '形象成绩.xlsx',
      userText: ''
    })
    const draft = first.draft
    // A1：不再是 materials「原样保存」静默兜底，而是问用户导入到哪个业务模块
    expect(draft.kind).toBe('questions')
    expect(draft.questions[0].key).toBe('collection')
    expect(draft.questions[0].options.length).toBeGreaterThan(0)
    // 需求五.2：业务模块候选齐全，「上传材料（原样保存）」作为最后一个可选项，不再静默落材料
    const opts = draft.questions[0].options
    expect(opts[opts.length - 1].value).toBe('materials')
    expect(opts.slice(0, -1).every((o) => o.value !== 'materials')).toBe(true)
    expect(store.materials).toHaveLength(0)
  })

  it('用户选定业务模块后，走该模块的导入（不再是材料）', () => {
    const store = globalThis.__importStore
    const first = createImportProposal({
      table: table(['楼栋', '宿舍号', '姓名'], [['1号楼', '302', '张伟']]),
      fileName: '宿舍名单.xlsx',
      userText: ''
    })
    // 宿舍表能识别到 dorm，直接走 dorm 模块导入（不是材料）
    expect(first.draft.collection).toBe('dorm')
    expect(first.draft.material).toBeFalsy()
    expect(store.materials).toHaveLength(0)
  })

  it('文档/图片作为「上传材料原样保存」提案（collection=materials）', () => {
    const store = globalThis.__importStore
    const { draft } = createImportProposal({
      table: { headers: ['内容'], rows: [['获奖公示第一行'], ['第二行']], lines: [1, 2] },
      fileName: '获奖公示扫描件.pdf',
      userText: '',
      collection: 'materials',
      content: { fileType: 'pdf', sheetName: '获奖公示扫描件.pdf' }
    })
    expect(draft.collection).toBe('materials')
    expect(draft.material).toBe(true)
    expect(draft.kind).toBe('ready')
    // 确认前不写库
    expect(store.materials).toHaveLength(0)
  })

  it('公示类文档先问「提取 or 原样保存」，不静默存材料', () => {
    const { id, draft } = createImportProposal({
      table: { headers: ['内容'], rows: [['2024级综合测评成绩公示名单'], ['张三 90']], lines: [1, 2] },
      fileName: '成绩公示.pdf',
      userText: '',
      collection: 'materials',
      content: { fileType: 'pdf', sheetName: '成绩公示.pdf', text: '2024级综合测评成绩公示名单：张三 90 分' }
    })
    expect(draft.kind).toBe('questions')
    expect(draft.questions[0].key).toBe('publicity')
    const vals = draft.questions[0].options.map((o) => o.value)
    expect(vals).toContain('extract:scores')
    expect(vals).toContain('material')

    // 选「原样保存」→ 材料
    const materialDraft = refineImportProposal(id, [{ key: 'publicity', value: 'material' }])
    expect(materialDraft.collection).toBe('materials')
    expect(materialDraft.material).toBe(true)
  })

  it('JSON 记录数组可转成同构表格复用导入链路', () => {
    const t = tableFromObjects([{ 楼栋: '1号楼', 宿舍号: '302', 姓名: '张伟' }])
    expect(t.headers).toEqual(['楼栋', '宿舍号', '姓名'])
    expect(t.rows[0]).toEqual(['1号楼', '302', '张伟'])
    expect(t.lines[0]).toBe(2)
  })
})
