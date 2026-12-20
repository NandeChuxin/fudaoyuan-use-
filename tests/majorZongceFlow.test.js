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

describe('专业综测宽表：同名逐行候选选择（需求三.2）', () => {
  it('同名行出现逐行候选下拉，选候选后不再重复问', () => {
    globalThis.__importStore = {
      students: [
        { id: 's1', name: '张三', studentNo: 'A1001', class: '机2406-1', grade: '2024级' },
        { id: 's2', name: '张三', studentNo: 'A1002', class: '机2406-2', grade: '2024级' }
      ],
      majorZongce: [], materials: [], settings: {}, logs: [],
      addLog(entry) { this.logs.push(entry); return entry },
      markDirty() {},
      mutations: { applyBatch: () => ({ ok: true, operationIds: [], results: [] }) }
    }
    const wideTable = {
      headers: HEADERS,
      rows: [['', '机2406-1', '', '张三', '95', '96', '95.5', '']],
      lines: [3]
    }
    const { id, draft } = createImportProposal({
      table: wideTable, fileName: '专业学年综测.xlsx', userText: '', collection: 'majorZongce'
    })
    expect(draft.kind).toBe('questions')
    const q = draft.questions.find((x) => x.key === 'mjz:candidate:3')
    expect(q).toBeTruthy()
    expect(q.options.map((o) => o.value)).toEqual(expect.arrayContaining(['A1001', 'A1002', '__skip__']))

    // 选候选 A1001 → 推进后不再重复问 candidate（可能继续问学年，属正常）
    const d1 = refineImportProposal(id, [{ key: 'mjz:candidate:3', value: 'A1001' }])
    expect(d1).toBeTruthy()
    expect((d1.questions || []).some((x) => x.key === 'mjz:candidate:3')).toBe(false)
  })
})
describe('专业综测长表：班级范围识别（P2-a）', () => {
  function longTable(rows) {
    return { headers: ['班级', '学号', '姓名', '学期', '总分'], rows, lines: rows.map((_, i) => i + 2) }
  }
  it('表内班级都在名单范围内 → 自动采用，不再强制多选', () => {
    const { draft } = createImportProposal({
      table: longTable([['机2406-2', '20241390', '乔菲儿', '大二第一学期', '95']]),
      fileName: '专业综测.xlsx', userText: '', collection: 'majorZongce'
    })
    // 不应再弹「多选班级」，而是直接进入（可能仍问学期/学年，但不会有 classes 多选）
    expect(draft.questions.some((q) => q.key === 'classes')).toBe(false)
    expect(draft.collection).toBe('majorZongce')
  })
  it('表内出现名单范围外的班级 → 必须弹班级确认', () => {
    const { draft } = createImportProposal({
      table: longTable([['机2406-9', '20999999', '查无此人', '大二第一学期', '80']]),
      fileName: '专业综测.xlsx', userText: '', collection: 'majorZongce'
    })
    expect(draft.kind).toBe('questions')
    expect(draft.questions.some((q) => q.key === 'classes')).toBe(true)
    expect(draft.summary).toContain('机2406-9')
  })
  it('无班级列且名单反查不出 → 弹班级确认', () => {
    const { draft } = createImportProposal({
      table: { headers: ['学号', '姓名', '总分'], rows: [['20240001', '张三', '90'], ['20240002', '李四', '88']], lines: [2, 3] },
      fileName: '智能识别不出的文件.xlsx', userText: '', collection: 'majorZongce'
    })
    expect(draft.kind).toBe('questions')
    expect(draft.questions.some((q) => q.key === 'classes')).toBe(true)
  })
})

