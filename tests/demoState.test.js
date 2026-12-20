import { describe, it, expect } from 'vitest'
import {
  DEMO_COLLECTION_PARTITION,
  isDemoRecord,
  hasDemoData
} from '../src/renderer/src/utils/demoState.js'

describe('演示数据轻量状态', () => {
  it('只认对象上的 source=demo 标记', () => {
    expect(isDemoRecord({ source: 'demo' })).toBe(true)
    expect(isDemoRecord({ source: 'manual' })).toBe(false)
    expect(isDemoRecord(null)).toBe(false)
    expect(isDemoRecord('demo')).toBe(false)
  })

  it('能在生成集合与仅清空集合中发现演示记录', () => {
    expect(hasDemoData({ students: [{ source: 'demo' }] })).toBe(true)
    expect(hasDemoData({ alumni: [{ source: 'demo' }] })).toBe(true)
    expect(hasDemoData({ students: [{ source: 'manual' }], alumni: [] })).toBe(false)
    expect(hasDemoData(null)).toBe(false)
  })

  it('对外暴露的仍是生成器与清理共用的完整划分', () => {
    expect(DEMO_COLLECTION_PARTITION.generatedCollections).toContain('students')
    // DM-4：alumni 等空壳模块已转由生成器赋值（不再只清空）。
    expect(DEMO_COLLECTION_PARTITION.generatedCollections).toContain('alumni')
    expect(DEMO_COLLECTION_PARTITION.clearedCollections).toEqual([
      'logs', 'conversations', 'drafts',
      // 班务公开、任务收集与申请审批是"用户自己往里写"的内容，演示时只清空、不造样例。
      'announcements', 'taskCollections', 'taskSubmissions', 'applications', 'applicationSteps',
      'majorScores', 'majorZongce',
      'materials',
      // 综测申报周期/配置/学生申报是用户自己写的业务数据，演示时只清空。
      'zongcePeriods', 'zongceConfigs', 'zongceDeclarations'
    ])
    expect(DEMO_COLLECTION_PARTITION.generatedObjects).toEqual(['settings', 'seatPlan'])
    expect(DEMO_COLLECTION_PARTITION.clearedObjects).toEqual(['custom', 'syncState', 'cryptoVault'])
  })
})
