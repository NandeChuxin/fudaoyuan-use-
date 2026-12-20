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

import { detectImportTarget } from '../src/renderer/src/ai/import/plan.js'
import { targetCandidates } from '../src/renderer/src/ai/recognition/targetCandidates.js'
import { createImportProposal, refineImportProposal, resetImportQueue } from '../src/renderer/src/ai/import/service.js'

function makeStore() {
  return {
    zongce: [], majorZongce: [], scores: [], majorScores: [], materials: [],
    students: [{ id: 's1', name: '张三', studentNo: '2024001', class: '计算机1班' }],
    settings: {}, logs: [],
    addLog(e) { const l = { id: `log-${this.logs.length}`, timestamp: new Date().toISOString(), ...e }; this.logs.push(l); return l },
    markDirty() {}, flushNow() {},
    mutations: {
      applyBatch(ops) {
        for (const op of ops) {
          if (op.type === 'create') this[op.collection].push({ ...op.record })
          else if (op.type === 'update') { const rec = this[op.collection].find((r) => r.id === op.id); if (rec) Object.assign(rec, op.patch) }
        }
        return { ok: true, operationIds: ops.map((o) => o.operationId) }
      }
    }
  }
}

beforeEach(() => { resetImportQueue(); globalThis.__store = makeStore() })

describe('专业/班级表格：综测 vs 学业成绩分辨', () => {
  it('专业学业成绩表（科目+分数）：不自动判断，要求用户先选类型', () => {
    const r = detectImportTarget({
      headers: ['专业', '班级', '学号', '姓名', '学期', '科目', '分数'],
      fileName: '专业成绩表.xlsx', userText: '导入专业成绩'
    })
    expect(r.needsScoreType).toBe(true)
    expect(r.collection).toBe('')
    expect(r.ambiguous).toBe(true)
  })

  it('专业综测表（德育+总分）：同样不自动判断，要求用户先选类型', () => {
    const r = detectImportTarget({
      headers: ['班级', '姓名', '学期', '德育', '智育', '总分'],
      fileName: '专业综测成绩.xlsx', userText: '导入专业综测'
    })
    expect(r.needsScoreType).toBe(true)
    expect(r.collection).toBe('')
    expect(r.ambiguous).toBe(true)
  })

  it('跨班表只有「班级+姓名+总分」分不出类型 → 要求用户确认，未确认不落库', () => {
    const r = detectImportTarget({
      headers: ['班级', '姓名', '学期', '总分'],
      fileName: '专业成绩表.xlsx', userText: '导入专业成绩'
    })
    expect(r.needsScoreType).toBe(true)
    expect(r.collection).toBe('')
    expect(r.ambiguous).toBe(true)
  })

  it('学生名单（学号/姓名/性别/班级，无分数列）不触发综测/学业确认', () => {
    const r = detectImportTarget({
      headers: ['学号', '姓名', '性别', '班级'],
      fileName: '学生花名册.xlsx', userText: ''
    })
    expect(r.needsScoreType).toBe(false)
    expect(r.collection).toBe('students')
  })

  it('内容参与推荐：文档内容命中关键词时进入候选（需求五.1）', () => {
    const r = targetCandidates({ headers: [], fileName: '', userText: '', contentText: '安全检查安排' })
    const safety = r.candidates.find((c) => c.collection === 'safety')
    expect(safety).toBeTruthy()
    expect(safety.reasons.some((x) => x.includes('内容'))).toBe(true)
  })
})

describe('专业/班级导入：先确认类型再导入', () => {
  it('模糊跨班表：提案先问「综测/学业」，选了学业后落到 majorScores，未选前不 ready', () => {
    const { id, draft } = createImportProposal({
      table: {
        headers: ['班级', '姓名', '学期', '总分'],
        rows: [['计算机1班', '张三', '2025-2026学年第一学期', '86']],
        lines: [2]
      },
      fileName: '专业成绩表.xlsx', userText: '导入专业成绩'
    })
    // 未确认前：kind 是 questions（不是 ready），不能执行导入
    expect(draft.kind).toBe('questions')
    expect((draft.questions || []).map((q) => q.key)).toContain('scoreType')

    // 用户选了「学业成绩」→ 正确落到 majorScores（因表格缺「科目」列仍会继续问，但集合已对）
    const refined = refineImportProposal(id, [{ key: 'scoreType', value: 'academic' }])
    expect(refined.collection).toBe('majorScores')
    expect(refined.collection).not.toBe('majorZongce')
  })

  it('模糊跨班表：选「综测成绩」落到 majorZongce', () => {
    const { id, draft } = createImportProposal({
      table: {
        headers: ['班级', '姓名', '学期', '总分'],
        rows: [['计算机1班', '张三', '2025-2026学年第一学期', '86']],
        lines: [2]
      },
      fileName: '专业综测成绩.xlsx', userText: '导入专业综测'
    })
    expect(draft.kind).toBe('questions')
    const refined = refineImportProposal(id, [{ key: 'scoreType', value: 'zongce' }])
    expect(refined.collection).toBe('majorZongce')
    expect(refined.collection).not.toBe('majorScores')
  })
})
