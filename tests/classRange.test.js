import { describe, it, expect } from 'vitest'
import { detectTableClasses, managedClasses, classRangeDecision } from '../src/renderer/src/ai/import/classRange.js'

function table(headers, rows) { return { headers, rows, lines: rows.map((_, i) => i + 2) } }

describe('detectTableClasses 班级识别', () => {
  it('有班级列时取去重集合，不 uncertain', () => {
    const r = detectTableClasses({ table: table(['班级', '学号', '姓名', '总分'], [['机1', '2024001', '张三', '90'], ['机2', '2024002', '李四', '88'], ['机1', '2024003', '王五', '87']]) })
    expect(r.source).toBe('column')
    expect(r.uncertain).toBe(false)
    expect(r.classes.sort()).toEqual(['机1', '机2'])
  })
  it('无班级列时按学号反查名单，查不到则 uncertain', () => {
    const students = [{ studentNo: '2024001', name: '张三', class: '机1' }]
    const r = detectTableClasses({ table: table(['学号', '姓名', '总分'], [['2024001', '张三', '90'], ['20999999', '查无此人', '80']]), students })
    expect(r.source).toBe('roster')
    expect(r.uncertain).toBe(true)
    expect(r.classes).toContain('机1')
  })
  it('完全识别不出返回 none + uncertain', () => {
    const r = detectTableClasses({ table: table(['总分'], [['90']]), students: [], fileName: '未知文件.xlsx' })
    expect(r.source).toBe('none')
    expect(r.uncertain).toBe(true)
  })
})

describe('managedClasses / classRangeDecision', () => {
  it('表内班级都在可管理范围内 → 无需确认', () => {
    const d = classRangeDecision(['机1', '机2'], ['机1', '机2', '机3'])
    expect(d.need).toBe(false)
    expect(d.intersection.sort()).toEqual(['机1', '机2'])
  })
  it('表内出现范围外班级 → 需要确认且报出多出的班', () => {
    const d = classRangeDecision(['机1', '机9'], ['机1', '机2'])
    expect(d.need).toBe(true)
    expect(d.extra).toContain('机9')
    expect(d.intersection).toContain('机1')
  })
  it('识别不出 → 需要确认', () => {
    const d = classRangeDecision([], ['机1'])
    expect(d.need).toBe(true)
  })
  it('班委端单班：managedClasses 只返回绑定班', () => {
    const m = managedClasses({ students: [{ class: '机1' }, { class: '机2' }] }, { boundClass: '机1' })
    expect(m.single).toBe(true)
    expect(m.classes).toEqual(['机1'])
  })
})
