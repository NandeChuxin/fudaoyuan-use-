import { describe, it, expect } from 'vitest'
import { buildSemanticPrompt, validateSemanticOutput, suggestFieldSemantics, sanitizeSampleSummary } from '../src/renderer/src/ai/recognition/localModelAdapter.js'

const input = {
  headers: ['姓名', '学号', '备注'],
  columns: [
    { header: '姓名', inferredType: 'name', sampleSummary: '短词' },
    { header: '学号', inferredType: 'id', sampleSummary: '短文本' },
    { header: '备注', inferredType: 'text', sampleSummary: '长文本' }
  ],
  fieldOptions: [
    { key: 'name', label: '姓名' },
    { key: 'studentNo', label: '学号' },
    { key: 'notes', label: '备注' }
  ]
}

describe('sanitizeSampleSummary 脱敏', () => {
  it('不泄漏原文，只报形态', () => {
    expect(sanitizeSampleSummary(['张伟'], 'name')).toBe('短词')
    expect(sanitizeSampleSummary(['2024001'], 'id')).toBe('短文本')
    expect(sanitizeSampleSummary(['86.5'], 'number')).toBe('数值')
    expect(sanitizeSampleSummary(['2026-10-08'], 'date')).toBe('日期')
  })
})

describe('buildSemanticPrompt 不含敏感原文', () => {
  it('提示词不含真实样例值', () => {
    const p = buildSemanticPrompt({
      headers: ['学号'],
      columns: [{ header: '学号', inferredType: 'id', sampleSummary: '短文本' }],
      fieldOptions: [{ key: 'studentNo', label: '学号' }]
    })
    expect(p).not.toContain('2024001')
    expect(p).toContain('studentNo')
  })
})

describe('validateSemanticOutput', () => {
  it('合法 JSON 被规整', () => {
    const out = validateSemanticOutput('{"columns":[{"header":"学号","kind":"field","field":"studentNo","confidence":0.9}]}', ['学号'], ['studentNo'])
    expect(out.length).toBe(1)
    expect(out[0].field).toBe('studentNo')
  })
  it('编造字段被丢弃', () => {
    const out = validateSemanticOutput('{"columns":[{"header":"姓名","kind":"field","field":"hack","confidence":0.9}]}', ['姓名'], ['name','studentNo'])
    expect(out.length).toBe(0)
  })
  it('非法 JSON 返回 null', () => {
    expect(validateSemanticOutput('这不是 JSON', ['姓名'], ['name'])).toBe(null)
  })
  it('带代码围栏/前后缀也能摘出 JSON', () => {
    const out = validateSemanticOutput('好的，结果是 ```json\n{"columns":[]}\n```', ['姓名'], ['name'])
    expect(Array.isArray(out)).toBe(true)
  })
})

describe('suggestFieldSemantics 降级与成功', () => {
  it('无模型通道 → available:false', async () => {
    const r = await suggestFieldSemantics(input, {})
    expect(r.available).toBe(false)
    expect(r.engine).toBe('rule')
  })
  it('模型返回非法 JSON → 降级', async () => {
    const r = await suggestFieldSemantics(input, { runModel: async () => ({ ok: true, text: '乱写的' }) })
    expect(r.available).toBe(false)
  })
  it('模型返回合法且高置信 → 采纳', async () => {
    const r = await suggestFieldSemantics(input, {
      runModel: async () => ({ ok: true, text: JSON.stringify({ columns: [{ header: '学号', kind: 'field', field: 'studentNo', confidence: 0.9 }] }) })
    })
    expect(r.available).toBe(true)
    expect(r.engine).toBe('local-model')
    expect(r.suggestions[0].field).toBe('studentNo')
  })
  it('低置信 → 降级', async () => {
    const r = await suggestFieldSemantics(input, {
      runModel: async () => ({ ok: true, text: JSON.stringify({ columns: [{ header: '学号', kind: 'field', field: 'studentNo', confidence: 0.1 }] }) }),
      minConfidence: 0.55
    })
    expect(r.available).toBe(false)
  })
  it('超时 → 降级不抛出', async () => {
    const r = await suggestFieldSemantics(input, {
      runModel: async () => { await new Promise((r) => setTimeout(r, 50)); return { ok: true, text: '{}' } },
      timeoutMs: 5
    })
    expect(r.available).toBe(false)
  })
})
