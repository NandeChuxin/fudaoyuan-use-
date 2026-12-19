// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, ElMessageBox: { confirm: vi.fn().mockResolvedValue('confirm') } }))
vi.mock('../src/renderer/src/features/accessControl', () => ({ viewerRole: () => 'counselor', canAccessDomain: () => true, canWriteRecords: () => true, COLLECTION_TO_MODULE: {}, canReadCollection: () => true }))
vi.mock('../src/renderer/src/features/aiAccess', () => ({ checkAiAccessForCollection: () => ({ ok: true }) }))
vi.mock('../src/renderer/src/utils/ebridge', () => ({ isElectron: () => true }))
vi.mock('../src/renderer/src/utils/importRecovery', () => ({ createImportRecoveryPoint: vi.fn(async () => ({ ok: true, path: 'x', dir: 'y' })) }))

import { useAppStore } from '../src/renderer/src/stores/appStore.js'
import { createImportProposal, confirmImportProposal, resetImportQueue } from '../src/renderer/src/ai/import/service.js'
import { parseCsvTable } from '../src/renderer/src/utils/importer.js'
import { buildZongceIndex } from '../src/renderer/src/utils/scoreIndex.js'
import { makeZongceMetrics, buildZongceTermList } from '../src/renderer/src/utils/scoreBoard.js'

describe('真实 store 端到端：智能体导入综测 → 成绩栏目可见', () => {
  let store
  beforeEach(() => {
    setActivePinia(createPinia())
    store = useAppStore()
    resetImportQueue()
    // 造一个真实的学生名册（含班级），保证 prepareRow 能按姓名/学号认人
    store.mutations.createRecord({ collection: 'students', record: { id: 's1', name: '张三', studentNo: '2024001', class: '计算机1班', major: '计算机', status: '在读' }, reason: 'setup' })
  })

  it('Ai 导入落库到 store.zongce，且成绩栏目取数链能读到', async () => {
    const table = parseCsvTable('2024级学生综合测评成绩表\n姓名,学期,综合得分,德育分\n张三,2025-2026学年第一学期,86,18')
    const { id, draft } = createImportProposal({ table, fileName: '综测.csv', userText: '导入综测' })
    console.log('DRAFT collection=', draft.collection, 'kind=', draft.kind)
    if (draft.kind !== 'ready') console.log('summary=', draft.summary, 'questions=', JSON.stringify((draft.questions||[]).map(q=>q.key)))
    const r = await confirmImportProposal(id)
    console.log('CONFIRM ok=', r.ok, 'collection=', r.collection)
    if (!r.ok) console.log('reason=', r.reason)
    console.log('store.zongce=', JSON.stringify(store.zongce))
    expect(store.zongce.length).toBeGreaterThan(0)

    // ===== 成绩管理「综测成绩」页签的取数链 ===== 
    const idx = buildZongceIndex(store.zongce)
    const metrics = makeZongceMetrics(idx)
    console.log('totalFor 张三 =', metrics.totalFor('张三', ''))
    console.log('termList =', JSON.stringify(buildZongceTermList(store.zongce)))
    console.log('classList =', JSON.stringify(store.classList))
    expect(metrics.totalFor('张三', '')).toBe(86)
  })
})
