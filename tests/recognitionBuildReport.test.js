import { describe, it, expect, vi } from 'vitest'
vi.mock('../../src/renderer/src/features/aiAccess', () => ({
  checkAiAccessForCollection: () => ({ ok: true })
}))
import { buildRecognitionReport } from '../src/renderer/src/ai/recognition/report.js'

function fakeFile(name, text) {
  const bytes = new TextEncoder().encode(text)
  return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
}

describe('buildRecognitionReport 集成', () => {
  it('产出结构化识别报告，engine 标 rule（无模型）', async () => {
    const r = await buildRecognitionReport(fakeFile('学生名单.csv', '姓名,学号,班级\n张三,2024001,计算机1班\n李四,2024002,计算机1班'))
    expect(r.ok).toBe(true)
    expect(r.engine).toBe('rule')
    expect(r.mapping.length).toBe(3)
    expect(r.file.fileName).toBe('学生名单.csv')
    expect(r.target).toBeDefined()
    expect(r.anomalies).toBeDefined()
  })
  it('模型可用时标 local-model+rule，并正确识别字段', async () => {
    const r = await buildRecognitionReport(fakeFile('学生.csv', '姓名,学号\n张三,2024001'), {
      collection: 'students',
      runModel: async () => ({ ok: true, text: JSON.stringify({ columns: [{ header: '学号', kind: 'field', field: 'studentNo', confidence: 0.9 }] }) })
    })
    expect(r.engine).toBe('local-model+rule')
    expect(r.modelAvailable).toBe(true)
  })
  it('模型非法输出仍可用规则产出报告', async () => {
    const r = await buildRecognitionReport(fakeFile('名单.csv', '姓名,学号\n张三,2024001'), {
      runModel: async () => ({ ok: true, text: '这不是JSON' })
    })
    expect(r.ok).toBe(true)
    expect(r.engine).toBe('rule')
    expect(r.uncertain.some((u) => u.code === 'model-unavailable')).toBe(true)
  })
  it('不支持的文件返回 ok:false 与可读错误', async () => {
    const r = await buildRecognitionReport(fakeFile('x.xyz', 'data'))
    expect(r.ok).toBe(false)
    expect(r.error).toContain('不支持')
  })
})
