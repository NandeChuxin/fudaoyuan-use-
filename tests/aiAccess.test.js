/**
 * AI 能力权限表（2026-12 内置智能体权限模型）。
 *
 * __APP_EDITION__ 由 Vite 构建期注入：权限只在班干部端生效，所以这些用例
 * 只在 cadre 构建里执行（否则 skip）：
 *   EDU_APP_EDITION=cadre npx vitest run tests/aiAccess.test.js
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  checkAiAccess,
  checkAiAccessForCollection,
  aiAccessProfile,
  CADRE_IMPORT_BY_POSITION
} from '../src/renderer/src/features/aiAccess.js'
import { setCadreSession, clearCadreSession } from '../src/renderer/src/apps/cadre/cadreSession.js'

const cadreBuild = typeof __APP_EDITION__ === 'string' && __APP_EDITION__ === 'cadre'

/** @param {{role:string, position?:string, studentNo?:string}} session */
function beSession(session) {
  setCadreSession({ accountId: 'a1', className: '机械2401班', ...session })
}

beforeEach(() => {
  clearCadreSession()
})

describe.skipIf(!cadreBuild)('AI 能力权限表 · 角色/职务 → 查询/导入/写', () => {
  it('普通学生：只读公开档查询，导入/写入一律拒绝', () => {
    beSession({ role: 'student', studentNo: '2024099' })
    expect(aiAccessProfile().canImport).toBe(false)
    // 公开档可查询
    for (const mod of ['meeting', 'timetable', 'honor', 'org', 'policy', 'help']) {
      expect(checkAiAccess(mod, 'query').ok, mod).toBe(true)
    }
    // 业务模块不可查询
    for (const mod of ['scores', 'psych', 'attendance', 'dorm', 'talks']) {
      expect(checkAiAccess(mod, 'query').ok, mod).toBe(false)
    }
    // 导入一律拒绝
    const imp = checkAiAccessForCollection('scores', 'import')
    expect(imp.ok).toBe(false)
    expect(imp.reason).toContain('浏览模式')
    const wr = checkAiAccessForCollection('tasks', 'write')
    expect(wr.ok).toBe(false)
  })

  it('班长：可查询/导入考勤、离校、住宿、成绩，不可导入心理/查寝', () => {
    beSession({ role: 'cadre', position: '班长', studentNo: '2024001' })
    for (const c of ['attendance', 'leave', 'stay', 'scores', 'meeting']) {
      expect(checkAiAccessForCollection(c, 'import').ok, c).toBe(true)
    }
    for (const c of ['psych', 'dorm', 'discipline', 'finance']) {
      expect(checkAiAccessForCollection(c, 'import').ok, c).toBe(false)
    }
  })

  it('团支书：可导入团务/班会/成绩，不可导入心理/查寝', () => {
    beSession({ role: 'cadre', position: '团支书', studentNo: '2024002' })
    for (const c of ['org', 'party', 'meeting', 'scores']) {
      expect(checkAiAccessForCollection(c, 'import').ok, c).toBe(true)
    }
    expect(checkAiAccessForCollection('psych', 'import').ok).toBe(false)
    expect(checkAiAccessForCollection('dorm', 'import').ok).toBe(false)
  })

  it('学习委员：可导入学风条线材料（materials），但不拥有成绩/综测导入', () => {
    beSession({ role: 'cadre', position: '学习委员', studentNo: '2024005' })
    expect(CADRE_IMPORT_BY_POSITION['学习委员']).toEqual(['materials'])
    // 学风条线文件（作业收发/学业互助/答疑分享/课堂出勤）以材料承载
    expect(checkAiAccessForCollection('materials', 'import').ok).toBe(true)
    // 不拥有成绩/综测导入与查看
    expect(checkAiAccessForCollection('scores', 'import').ok).toBe(false)
    expect(checkAiAccessForCollection('zongce', 'import').ok).toBe(false)
    expect(checkAiAccess('scores', 'query').ok).toBe(false)
    // 不越权导入心理/查寝
    expect(checkAiAccessForCollection('psych', 'import').ok).toBe(false)
    expect(checkAiAccessForCollection('dorm', 'import').ok).toBe(false)
  })

  it('生活委员：可导入查寝/宿舍及内务材料，不可导入成绩/心理/考勤', () => {
    beSession({ role: 'cadre', position: '生活委员', studentNo: '2024004' })
    expect(checkAiAccessForCollection('dorm', 'import').ok).toBe(true)
    expect(checkAiAccessForCollection('materials', 'import').ok).toBe(true)
    for (const c of ['scores', 'psych', 'attendance']) {
      expect(checkAiAccessForCollection(c, 'import').ok, c).toBe(false)
    }
  })

  it('心理委员：可导入心理，不可导入成绩/查寝/考勤', () => {
    beSession({ role: 'cadre', position: '心理委员', studentNo: '2024003' })
    expect(checkAiAccessForCollection('psych', 'import').ok).toBe(true)
    for (const c of ['scores', 'dorm', 'attendance', 'org']) {
      expect(checkAiAccessForCollection(c, 'import').ok, c).toBe(false)
    }
  })

  it('宣传/组织/体育委员：只能导入材料（materials），不可导入业务数据表', () => {
    for (const pos of ['宣传委员', '组织委员', '体育委员']) {
      beSession({ role: 'cadre', position: pos, studentNo: '2024007' })
      expect(checkAiAccessForCollection('materials', 'import').ok, pos).toBe(true)
      expect(checkAiAccessForCollection('scores', 'import').ok, pos).toBe(false)
      expect(checkAiAccessForCollection('psych', 'import').ok, pos).toBe(false)
      expect(checkAiAccessForCollection('dorm', 'import').ok, pos).toBe(false)
    }
  })

  it('未登记职务/未登录：导入一律拒绝，收紧放行', () => {
    beSession({ role: 'cadre', position: '文艺委员', studentNo: '2024008' })
    expect(checkAiAccessForCollection('materials', 'import').ok).toBe(false)
    clearCadreSession()
    expect(checkAiAccessForCollection('dorm', 'import').ok).toBe(false)
  })
})

describe.skipIf(!cadreBuild)('AI 写工具权限闸门 · 拒绝留痕且不含敏感值', () => {
  it('班干部经 AI 写入非本职务模块被拒，且写拒绝日志（不含学生名等敏感值）', async () => {
    const { validateWrite } = await import('../src/renderer/src/ai-core/writeOps.js')
    const logs = []
    const store = {
      students: [{ id: 's1', name: '张三' }],
      courses: [],
      addLog(entry) { logs.push(entry) }
    }
    // 生活委员写处分：discipline 仅导员，生活委员无权
    beSession({ role: 'cadre', position: '生活委员', studentNo: '2024004' })
    const denied = validateWrite(store, { tool: 'createDiscipline', params: { studentName: '张三', type: '警告' } })
    expect(denied.ok).toBe(false)
    expect(logs.length).toBe(1)
    expect(logs[0].origin).toBe('ai-write-denied')
    // 拒绝日志不含学生名/处分理由等敏感值
    expect(JSON.stringify(logs[0])).not.toContain('张三')
    expect(JSON.stringify(logs[0])).not.toContain('警告')
  })

  it('班长写考勤（本人职务）放行，写处分（越权）拒绝', async () => {
    const { validateWrite } = await import('../src/renderer/src/ai-core/writeOps.js')
    const store = { students: [{ id: 's1', name: '张三' }], courses: [] }
    beSession({ role: 'cadre', position: '班长', studentNo: '2024001' })
    // attendance 是班长职务，放行到后续字段校验（此处缺字段会报必填，但不是权限拒绝）
    const att = validateWrite(store, { tool: 'createAttendance', params: {} })
    // 不是权限拒绝（权限ok），而是缺字段
    expect(att.reason).not.toContain('无权')
    const disc = validateWrite(store, { tool: 'createDiscipline', params: {} })
    expect(disc.ok).toBe(false)
  })

  it('任意班干部可写待办（tasks），写不叠文件导入的职务限定', () => {
    // tasks 属「任意班干部通用能力」，写入只按 ACCESS_MATRIX 可见性判定。
    for (const pos of ['学习委员', '宣传委员', '体育委员', '生活委员']) {
      beSession({ role: 'cadre', position: pos, studentNo: '2024009' })
      expect(checkAiAccessForCollection('tasks', 'write').ok, pos).toBe(true)
      // 但文件导入 tasks 不属于任何职务的导入范围，仍拒绝（先收紧）
      expect(checkAiAccessForCollection('tasks', 'import').ok, pos).toBe(false)
    }
  })
})
