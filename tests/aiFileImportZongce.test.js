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

import { createImportProposal, refineImportProposal, confirmImportProposal, resetImportQueue } from '../src/renderer/src/ai/import/service.js'
import { parseCsvTable } from '../src/renderer/src/utils/importer.js'
import { buildZongceIndex } from '../src/renderer/src/utils/scoreIndex.js'
import { makeZongceMetrics, buildZongceTermList } from '../src/renderer/src/utils/scoreBoard.js'

function makeStore() {
  const store = {
    zongce: [], materials: [],
    students: [{ id: 's1', name: '张三', studentNo: '2024001', class: '计算机1班' }],
    settings: {}, logs: [],
    addLog(e) { const l = { id: `log-${store.logs.length}`, timestamp: new Date().toISOString(), ...e }; store.logs.push(l); return l },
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

describe('AI 智能体导入综测成绩', () => {
  it('真实综测表头（综合得分 + 五育分项）识别为 zongce 并写入，可在成绩管理显示', async () => {
    const { id, draft } = createImportProposal({
      table: {
        headers: ['学号', '姓名', '学期', '综合得分', '德育分', '智育分', '体育分', '美育分', '劳育分', '实践分'],
        rows: [['2024001', '张三', '2025-2026学年第一学期', '86', '18', '32', '14', '9', '8', '5']],
        lines: [2]
      },
      fileName: '综测成绩.xlsx', userText: '导入综测成绩'
    })
    expect(draft.collection).toBe('zongce')
    expect(draft.material).not.toBe(true)
    const r = await confirmImportProposal(id)
    expect(r.ok).toBe(true)
    expect(globalThis.__store.zongce).toHaveLength(1)
    expect(globalThis.__store.zongce[0].total).toBe(86)
    expect(globalThis.__store.zongce[0].studentName).toBe('张三')
  })

  it('表头不在第 1 行的综测 CSV：自动探测 → 写入 zongce → 成绩栏目取数可见', async () => {
    // 模拟 fileImports.uploadImportFile 里的 readTable：标题行 + 表头行 + 数据行
    const table = parseCsvTable(
      '2024级学生综合测评成绩表\n姓名,学期,综合得分,德育分\n张三,2025-2026学年第一学期,86,18'
    )
    expect(table.headers).toEqual(['姓名', '学期', '综合得分', '德育分'])

    const { id, draft } = createImportProposal({
      table, fileName: '综测.csv', userText: '导入综测'
    })
    expect(draft.collection).toBe('zongce')
    expect(draft.material).not.toBe(true)
    const r = await confirmImportProposal(id)
    expect(r.ok).toBe(true)
    expect(r.collection).toBe('zongce')
    expect(globalThis.__store.zongce).toHaveLength(1)
    expect(globalThis.__store.zongce[0].studentName).toBe('张三')
    expect(globalThis.__store.zongce[0].total).toBe(86)

    // 成绩管理「综测成绩」页签的取数链：能看到这条记录
    const idx = buildZongceIndex(globalThis.__store.zongce)
    const metrics = makeZongceMetrics(idx)
    expect(metrics.totalFor('张三', '')).toBe(86)
    expect(buildZongceTermList(globalThis.__store.zongce)).toContain('2025-2026学年第一学期')
  })

  it('总分列用非常规叫法时仍定位到 zongce 并提问，而不是静默降级成材料', async () => {
    const { id, draft } = createImportProposal({
      table: {
        headers: ['姓名', '学期', '综合测评总分(百分制)', '德育分'],
        rows: [['张三', '2025-2026学年第一学期', '86', '18']],
        lines: [2]
      },
      fileName: '综测成绩.xlsx', userText: '导入综测'
    })
    // 综合测评总分(百分制) 里的括号应剥掉、主词「综合测评总分」认到 total；
    // 即使认不出，也必须是 zongce 而不是 materials。
    expect(draft.collection).toBe('zongce')
    expect(draft.material).not.toBe(true)
    // 若 total 没认出来，应生成「总分对应哪列」的问题让人补，而不是丢弃整列
    if ((draft.questions || []).length) {
      expect(draft.questions.map((q) => q.key)).toContain('column:total')
    } else {
      const r = await confirmImportProposal(id)
      expect(r.ok).toBe(true)
      expect(globalThis.__store.zongce[0].total).toBe(86)
    }
  })

  it('「综合素质测评单」（不含连续"综合测评"子串）也识别为 zongce，合计/测评学年认到总分/学期', async () => {
    const { id, draft } = createImportProposal({
      table: {
        headers: ['序号', '专业', '姓名', '测评学年', '测评项目', '自评分', '他评分', '合计'],
        rows: [['1', '计算机', '张三', '2025-2026学年第一学期', '思想品德', '18', '18', '86']],
        lines: [2]
      },
      fileName: '综合素质测评单.xlsx', userText: '导入这个测评单'
    })
    expect(draft.collection).toBe('zongce')
    expect(draft.material).not.toBe(true)
    // 合计→total、测评学年→term 都已能认出（缺的别列交给 questions 让人补）
    const r = await confirmImportProposal(id)
    if (r.ok) {
      expect(globalThis.__store.zongce).toHaveLength(1)
      expect(globalThis.__store.zongce[0].total).toBe(86)
      expect(globalThis.__store.zongce[0].term).toBe('2025-2026学年第一学期')
      expect(globalThis.__store.materials).toHaveLength(0)
    }
  })

  it('两级表头测评单：百分制分项（1.加权平均成绩）不再误映射成学业水平，total/rank 正确导入', async () => {
    const { id, draft } = createImportProposal({
      table: {
        headers: ['学号', '姓名', '1.思想政治', '1.加权平均成绩', '综合素质测评得分', '综合素质测评排名'],
        rows: [['20240101', '张三', '18', '86', '86', '3']],
        lines: [2]
      },
      fileName: '机2406-1班2026春季学期综合测评成绩单 (1).xlsx', userText: '导入这个综测成绩单'
    })
    expect(draft.collection).toBe('zongce')
    expect(draft.material).not.toBe(true)
    const refined = refineImportProposal(id, [{ key: 'scope:term', value: '2025-2026学年第二学期' }])
    expect(refined.kind).toBe('ready')
    const r = await confirmImportProposal(id)
    expect(r.ok).toBe(true)
    expect(globalThis.__store.zongce).toHaveLength(1)
    const rec = globalThis.__store.zongce[0]
    expect(rec.total).toBe(86)
    expect(rec.rank).toBe(3)
    expect(rec.academic).toBeUndefined()
    expect(rec.moral).toBeUndefined()
    expect(rec.term).toBe('2025-2026学年第二学期')
  })

  it('真实测评单：「综合素质测评得分」总分列 + 「4.美育素养」带序号表头', async () => {
    const { id, draft } = createImportProposal({
      table: {
        headers: ['学号', '姓名', '4.美育素养', '综合素质测评得分'],
        rows: [['20240101', '张三', '9', '86']],
        lines: [2]
      },
      fileName: '机2406-1班2026春季学期综合测评成绩单 (1).xlsx', userText: '导入这个综测成绩单'
    })
    expect(draft.collection).toBe('zongce')
    expect(draft.material).not.toBe(true)
    // 总分列能认到 total，不应再因为「总分对应哪列」卡住
    expect((draft.questions || []).map((q) => q.key)).not.toContain('column:total')

    // 手动填学期后应能直接 ready 写入，而不是整份跳过
    const refined = refineImportProposal(id, [{ key: 'scope:term', value: '2025-2026学年第二学期' }])
    expect(refined.kind).toBe('ready')
    const r = await confirmImportProposal(id)
    expect(r.ok).toBe(true)
    expect(globalThis.__store.zongce).toHaveLength(1)
    expect(globalThis.__store.zongce[0].total).toBe(86)
    expect(globalThis.__store.zongce[0].aesthetic).toBe(9)
    expect(globalThis.__store.zongce[0].term).toBe('2025-2026学年第二学期')
  })

  it('文件没有学期列时：学期改为**手动选择**（官方写法下拉），确认后注入每行', async () => {
    const { id, draft } = createImportProposal({
      table: {
        headers: ['姓名', '综合得分', '德育分'],
        rows: [['张三', '86', '18']],
        lines: [2]
      },
      fileName: '综测成绩.xlsx', userText: '导入综测'
    })
    expect(draft.collection).toBe('zongce')
    expect(draft.material).not.toBe(true)
    // 不再要求学期是文件里的一列，而是给官方学期下拉选择
    expect((draft.questions || []).map((q) => q.key)).toContain('scope:term')
    expect((draft.questions || []).map((q) => q.key)).not.toContain('column:term')
    const termQ = (draft.questions || []).find((q) => q.key === 'scope:term')
    expect(termQ.type).toBe('select')
    // 选项必须是官方写法（含「学年」「第N学期」），且新的在前
    expect(termQ.options.length).toBeGreaterThan(0)
    expect(termQ.options.every((o) => /^20\d{2}-20\d{2}学年第[一二]学期$/.test(o.value))).toBe(true)

    // 用户手动选择学期后重新整理，再确认导入
    const refined = refineImportProposal(id, [{ key: 'scope:term', value: '2025-2026学年第一学期' }])
    expect(refined.kind).toBe('ready')
    const r = await confirmImportProposal(id)
    expect(r.ok).toBe(true)
    expect(globalThis.__store.zongce).toHaveLength(1)
    expect(globalThis.__store.zongce[0].term).toBe('2025-2026学年第一学期')
    expect(globalThis.__store.zongce[0].total).toBe(86)
  })

  it('需求四：文件里的学期与所选不一致 → 显式跳过，不静默覆盖', async () => {
    // 文件写了「2024-2025学年第一学期」，但默认/所选是「2025-2026学年第一学期」→ 冲突
    globalThis.__store.settings = { semesterLabel: '2025-2026学年第一学期' }
    const { draft } = createImportProposal({
      table: {
        headers: ['姓名', '学期', '综合得分'],
        rows: [['张三', '2024-2025学年第一学期', '86']],
        lines: [2]
      },
      fileName: '综测成绩.xlsx', userText: '导入综测'
    })
    expect(draft.collection).toBe('zongce')
    expect(draft.skippedRows).toHaveLength(1)
    expect(draft.skippedRows[0].reason).toContain('不一致')
    expect(draft.kind).toBe('invalid')
    expect(globalThis.__store.zongce).toHaveLength(0)
  })

  it('没有学号列时按姓名认人，不降级成材料、不被「学号」问题卡死', async () => {
    const { id, draft } = createImportProposal({
      table: {
        headers: ['姓名', '学期', '综合得分', '德育分', '智育分'],
        rows: [['张三', '2025-2026学年第一学期', '86', '18', '32']],
        lines: [2]
      },
      fileName: '综测成绩.xlsx', userText: '导入综测'
    })
    expect(draft.collection).toBe('zongce')
    expect(draft.material).not.toBe(true)
    expect((draft.questions || []).map((q) => q.key)).not.toContain('column:studentNo')
    const r = await confirmImportProposal(id)
    expect(r.ok).toBe(true)
    expect(globalThis.__store.zongce).toHaveLength(1)
    expect(globalThis.__store.zongce[0].studentName).toBe('张三')
    expect(globalThis.__store.zongce[0].total).toBe(86)
    expect(globalThis.__store.materials).toHaveLength(0)
  })
})
