import { describe, it, expect } from 'vitest'
import { validateImportSuggestion, buildImportSuggestionSystemPrompt, SUGGESTABLE_COLLECTIONS, extractJsonBlock } from '../src/renderer/src/utils/ai/cloudSchema.js'

describe('cloudSchema import suggestion', () => {
  it('legal suggestion whitelist filter and confidence clamp', () => {
    const v = validateImportSuggestion({ collection: 'scores', confidence: 1.5, fieldMap: { studentNo: 'xuehao', evilField: 'x' } })
    expect(v.suggestion.collection).toBe('scores')
    expect(v.suggestion.confidence).toBe(1)
    expect(v.suggestion.fieldMap.studentNo).toBe('xuehao')
    expect(v.suggestion.fieldMap.evilField).toBeUndefined()
  })
  it('unknown collection cleared, invalid input null', () => {
    expect(validateImportSuggestion({ collection: 'hack' }).suggestion.collection).toBe('')
    expect(validateImportSuggestion(null)).toBe(null)
    expect(validateImportSuggestion('str')).toBe(null)
  })
  it('system prompt does not calculate numbers nor mention key', () => {
    const sys = buildImportSuggestionSystemPrompt()
    expect(sys).toContain('不算统计数字')
    expect(sys.toLowerCase()).not.toContain('api')
    expect(SUGGESTABLE_COLLECTIONS).not.toContain('stats')
  })
  it('extractJsonBlock returns braces content', () => {
    const json = JSON.stringify({ a: 1 })
    expect(extractJsonBlock(json)).toBe(json)
    expect(extractJsonBlock('nothing')).toBe(null)
  })
})