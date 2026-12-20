import { describe, it, expect, vi, beforeEach } from 'vitest'
vi.mock('../src/renderer/src/stores/appStore', () => ({ useAppStore: () => globalThis.__store }))
vi.mock('../src/renderer/src/features/accessControl', () => ({
  viewerRole: () => 'counselor', canAccessDomain: () => true, canWriteRecords: () => true,
  COLLECTION_TO_MODULE: {}, canReadCollection: () => true
}))
vi.mock('../src/renderer/src/features/aiAccess', () => ({ checkAiAccessForCollection: () => ({ ok: true }) }))
vi.mock('../src/renderer/src/ai-core/classScope', () => ({ resolveClassScope: () => ({}), scopedStoreForAi: (s) => s }))
vi.mock('../src/renderer/src/utils/ebridge', () => ({ isElectron: () => true }))
vi.mock('../src/renderer/src/utils/importRecovery', () => ({
  createImportRecoveryPoint: vi.fn(async () => ({ ok: true, path: 'x', dir: 'y' }))
}))

import { createImportProposal, confirmImportProposal, resetImportQueue } from '../src/renderer/src/ai/import/service.js'

function makeStore() {
  const store = {
    scores: [], courses: [], zongce: [], majorScores: [], materials: [],
    students: [{ id: 's1', name: '张三', studentNo: '2024001', class: '计算机1班' }],
    settings: {}, logs: [],
    addLog(e) { const l = { id: `log-${this.logs.length}`, timestamp: new Date().toISOString(), ...e }; this.logs.push(l); return l },
    markDirty() {}, flushNow() {},
    mutations: {
      applyBatch(ops) {
        for (const op of ops) {
          if (op.type === 'create') store[op.collection].push({ ...op.record })
          else if (op.type === 'update') { const rec = store[op.collection].find((r) => r.id === op.id); if (rec) Object.assign(rec, op.patch) }
        }
        return { ok: true, operationIds: ops.map((o) => o.operationId) }
      }
    }
  }
  return store
}

beforeEach(() => { resetImportQueue(); globalThis.__store = makeStore() })

describe('AI 智能体导入成绩：新课程不再退回导入中心（需求七）', () => {
  it('成绩表含新课程 → 预览 ready 并列出 newCourses，不再 invalidPlan', () => {
    const { draft } = createImportProposal({
      table: {
        headers: ['学号', '姓名', '学期', '考试名称', '科目', '分数'],
        rows: [['2024001', '张三', '2025-2026学年第一学期', '期末考试', '机器学习', '86']],
        lines: [2]
      },
      fileName: '成绩表.xlsx', userText: '导入成绩'
    })
    expect(draft.collection).toBe('scores')
    expect(draft.kind).toBe('ready')
    expect(draft.newCourses).toHaveLength(1)
    expect(draft.newCourses[0].name).toBe('机器学习')
    expect(draft.newCourses[0].needsReview).toBe(true)
    expect(draft.summary).toContain('新课程')
  })

  it('确认导入：课程与成绩同批写入，台账为 kind:multi 且含 courses', async () => {
    const { id } = createImportProposal({
      table: {
        headers: ['学号', '姓名', '学期', '考试名称', '科目', '分数'],
        rows: [['2024001', '张三', '2025-2026学年第一学期', '期末考试', '机器学习', '86']],
        lines: [2]
      },
      fileName: '成绩表.xlsx', userText: '导入成绩'
    })
    const r = await confirmImportProposal(id)
    expect(r.ok).toBe(true)
    // 课程与成绩都写入
    expect(globalThis.__store.courses).toHaveLength(1)
    expect(globalThis.__store.courses[0].name).toBe('机器学习')
    expect(globalThis.__store.scores).toHaveLength(1)
    expect(globalThis.__store.scores[0].subject).toBe('机器学习')
    // 台账为 multi，含 courses addedIds（撤销时一并回滚新建课）
    const log = globalThis.__store.logs[0]
    expect(log.undoImport.kind).toBe('multi')
    expect(log.undoImport.journals.courses.addedIds).toHaveLength(1)
  })
})
