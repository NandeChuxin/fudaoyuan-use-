import { describe, it, expect } from 'vitest'
import { classifyPublicity } from '../src/renderer/src/ai/recognition/publicityClassify.js'

describe('classifyPublicity：公示/通知性质判断（需求五.3）', () => {
  it('成绩公示 → scores', () => {
    const r = classifyPublicity({ fileName: '2024级综合测评成绩公示.docx' })
    expect(r.kind).toBe('成绩公示')
    expect(r.module).toBe('scores')
  })

  it('获奖公示 → honor（奖学金/评优等）', () => {
    expect(classifyPublicity({ fileName: '奖学金获奖名单公示.docx' }).kind).toBe('获奖公示')
    expect(classifyPublicity({ fileName: '三好学生评优公示.pdf' }).module).toBe('honor')
  })

  it('名单公示 → students', () => {
    expect(classifyPublicity({ fileName: '班干部换届名单公示.pdf' }).kind).toBe('名单公示')
    expect(classifyPublicity({ fileName: '拟录取名单公示.docx' }).module).toBe('students')
  })

  it('普通通知 → materials', () => {
    expect(classifyPublicity({ fileName: '宿舍安全大检查通知.docx' }).kind).toBe('普通通知')
  })

  it('非公示/通知返回 null', () => {
    expect(classifyPublicity({ fileName: '宿舍名单.xlsx' })).toBeNull()
    expect(classifyPublicity({ fileName: '', contentText: '高等数学 86' })).toBeNull()
  })
})
