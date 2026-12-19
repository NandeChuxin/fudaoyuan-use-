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
  createImportRecoveryPoint: vi.fn(async () => ({ ok: true, path: 'C:/backup/rp.zip', dir: 'C:/backup' }))
}))

import { createImportProposal, refineImportProposal, resetImportQueue } from '../src/renderer/src/ai/import/service'

const HEADERS = [
  '全年综测排名', '班级', '学号', '姓名',
  '大二第一学期综合测评成绩', '大二第二学期综合测评成绩', '大二综合测评成绩平均值', '备注'
]

function makeFakeStore() {
  return {
    students: [
      { id: 's1', name: '乔菲儿', studentNo: '20241390', class: '机2406-2', grade: '2024级' },
      { id: 's2', name: '余彦蓉', studentNo: '20241359', class: '机2406-1', grade: '2024级' }
    ],
    majorZongce: [],
    materials: [],
    settings: {},
    logs: [],
    addLog(entry) { this.logs.push(entry); return entry },
    markDirty() {},
    mutations: { applyBatch: () => ({ ok: true, operationIds: [], results: [] }) }
  }
}

beforeEach(() => {
  resetImportQueue()
  globalThis.__importStore = makeFakeStore()
})

const table = {
  headers: HEADERS,
  // 第 3 行：学号/姓名都在名单里；第 4 行：名单里没有「查无此人」
  rows: [
    ['1', '机2406-2', '20241390', '乔菲儿', '95.5', '96.61', '96.055', ''],
    ['4', '机2406-1', '20249999', '查无此人', '80', '81', '80.5', '']
  ],
  lines: [3, 4]
}

describe('专业综测三步确认：点「继续导入」必须能推进（卡片按钮不能没反应）', () => {
  it('match → range → 落库，状态逐步推进', () => {
    const { id, draft: d0 } = createImportProposal({
      table, fileName: '专业学年综测.xlsx', userText: '', collection: 'majorZongce'
    })
    // 第 1 步：列出未匹配记录，等问题确认
    expect(d0.kind).toBe('questions')
    const q0 = d0.questions.find((q) => q.key === 'mjz:matchConfirm')
    expect(q0, '应出现「未匹配记录如何处理」的确认问题').toBeTruthy()
    expect(q0.options.some((o) => o.value === 'continue')).toBe(true)

    // 模拟用户点下拉选「继续导入」→ 卡片提交答案
    const d1 = refineImportProposal(id, [{ key: 'mjz:matchConfirm', value: 'continue' }])
    expect(d1, '点继续后必须拿到新的 draft，而不是 null').toBeTruthy()
    // 关键：不能再返回同一个 matchConfirm 问题（那就是"点了没反应"）
    expect(d1.questions.some((q) => q.key === 'mjz:matchConfirm')).toBe(false)
    // 不再问「导入范围」（学期/学年/全部）——只上传学期成绩，学年由两个学期自动算
    expect(d1.questions.some((q) => q.key === 'mjz:range')).toBe(false)

    // 推进后：要么继续问学年（文件名/名单推断不出学年时），要么直接得出预览
    expect(d1.kind === 'questions' || d1.kind === 'ready').toBe(true)
    if (d1.kind === 'ready') {
      expect(d1.plan.operations.length).toBeGreaterThan(0)
      // 未匹配的那一行被跳过（不错误导入）
      expect(d1.summary).toContain('跳过')
    }
  })

  it('选「先不导入」会作废这次提案', () => {
    const { id } = createImportProposal({
      table, fileName: '专业学年综测.xlsx', userText: '', collection: 'majorZongce'
    })
    const r = refineImportProposal(id, [{ key: 'mjz:matchConfirm', value: 'abort' }])
    expect(r).toBeNull()
  })
})
