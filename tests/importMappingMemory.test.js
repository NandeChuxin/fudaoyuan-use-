import { describe, it, expect } from 'vitest'
import { rawSignature, findMappingMemory, saveMappingMemory, clearMappingMemory, memoryAsSuggestions, mappingMemories } from '../src/renderer/src/utils/importMappingMemory.js'

describe('映射记忆（按表结构）', () => {
  it('签名只由表头 + 类型构成，不含样本值', () => {
    const a = rawSignature(['姓名', '学号'], ['name', 'id'])
    const b = rawSignature(['姓名', '学号'], ['name', 'id'])
    expect(a).toBe(b)
    expect(a).not.toContain('张伟')
    expect(a).toContain('姓名')
  })
  it('save 后可按集合+签名命中，且只作建议（另有 enabled 开关）', () => {
    let s = saveMappingMemory({}, {
      collection: 'students',
      signature: 'sig-1',
      decisions: [{ headerNormalized: 'x', target: { type: 'field', key: 'name', label: '姓名' } }]
    })
    expect(mappingMemories(s).length).toBe(1)
    const hit = findMappingMemory(s, 'students', 'sig-1')
    expect(hit).toBeTruthy()
    expect(hit.decisions[0].target.key).toBe('name')
    expect(memoryAsSuggestions(hit).length).toBe(1)
  })
  it('同键重复 save 是更新而非堆叠', () => {
    let s = saveMappingMemory({}, { collection: 'dorm', signature: 's', decisions: [] })
    s = saveMappingMemory(s, { collection: 'dorm', signature: 's', decisions: [{ headerNormalized: 'y', target: { type: 'ignore' } }] })
    expect(mappingMemories(s).length).toBe(1)
    expect(mappingMemories(s)[0].useCount).toBe(2)
  })
  it('clear 只清建议，可按键集合或全部', () => {
    let s = saveMappingMemory({}, { collection: 'students', signature: 'a', decisions: [] })
    s = saveMappingMemory(s, { collection: 'dorm', signature: 'b', decisions: [] })
    s = clearMappingMemory(s, 'students')
    expect(mappingMemories(s).length).toBe(1)
    expect(findMappingMemory(s, 'students', 'a')).toBe(null)
    s = clearMappingMemory(s)
    expect(mappingMemories(s).length).toBe(0)
  })
})
