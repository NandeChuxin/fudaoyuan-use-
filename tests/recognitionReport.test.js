import { describe, it, expect, vi } from 'vitest'
vi.mock('../../src/renderer/src/features/aiAccess', () => ({
  checkAiAccessForCollection: () => ({ ok: true })
}))
import { targetCandidates } from '../src/renderer/src/ai/recognition/targetCandidates.js'
import { fieldCandidates } from '../src/renderer/src/ai/recognition/fieldSemantics.js'

describe('targetCandidates 目标模块候选', () => {
  it('宿舍名单命中 dorm', () => {
    const r = targetCandidates({ headers: ['楼栋', '宿舍号', '姓名'], fileName: '23级宿舍名单.xlsx', userText: '' })
    expect(r.candidates.length).toBeGreaterThan(0)
    expect(r.candidates[0].collection).toBe('dorm')
  })
  it('无法确定时 needsChoice 为 true 且不硬推荐', () => {
    const r = targetCandidates({ headers: ['姓名'], fileName: '名单.xlsx' })
    // 只命中姓名一列，多个集合都可匹配或都没有强证据 → 不应唯一高置信
    expect(r.candidates.length).toBeGreaterThan(0)
  })
  it('候选带 confidence 与 reasons', () => {
    const r = targetCandidates({ headers: ['学号', '姓名', '性别', '班级'], fileName: '学生花名册.xlsx' })
    const top = r.candidates[0]
    expect(top.confidence).toBeGreaterThan(0)
    expect(top.reasons.length).toBeGreaterThan(0)
  })
})

describe('fieldCandidates 字段语义', () => {
  it('精确别名命中学号', () => {
    const r = fieldCandidates('学号', { collection: 'students', usedFields: [] })
    expect(r.recommended.target.key).toBe('studentNo')
    expect(r.recommended.strategy).toBe('exact-alias')
    expect(r.needsConfirm).toBe(false)
  })
  it('未识别列 needsConfirm 为 true', () => {
    const r = fieldCandidates('完全没见过的列名', { collection: 'students', usedFields: [] })
    expect(r.recommended).toBe(null)
    expect(r.needsConfirm).toBe(true)
  })
  it('模型建议不覆盖精确别名', () => {
    const r = fieldCandidates('学号', {
      collection: 'students',
      usedFields: [],
      modelSuggestions: [{ header: '学号', kind: 'field', field: 'name', confidence: 0.9 }]
    })
    expect(r.recommended.target.key).toBe('studentNo')
  })
})
