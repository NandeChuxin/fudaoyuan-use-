/**
 * 访问矩阵（2026-12-03 口径，与辅导员逐条确认）。
 *
 * __APP_EDITION__ 由 Vite 构建期注入：矩阵只在班干部端生效，所以这些用例
 * 只在 cadre 构建里执行（否则 skip）：
 *   EDU_APP_EDITION=cadre npx vitest run tests/accessControl.test.js
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  ACCESS_MATRIX,
  canAccessDomain,
  canVisitDomain,
  canWriteRecords,
  canRevealSensitive,
  viewerRole,
  viewerPosition,
  COLLECTION_TO_MODULE
} from '../src/renderer/src/features/accessControl.js'
import { setCadreSession, clearCadreSession } from '../src/renderer/src/apps/cadre/cadreSession.js'

const cadreBuild = typeof __APP_EDITION__ === 'string' && __APP_EDITION__ === 'cadre'

/** @param {{role:string, position?:string, studentNo?:string}} session */
function beSession(session) {
  setCadreSession({ accountId: 'a1', className: '机械2401班', ...session })
}

beforeEach(() => {
  clearCadreSession()
})

describe.skipIf(!cadreBuild)('访问矩阵 · 班干部按职务放行', () => {
  it('矩阵里登记了用户确认的全部口径（2026-12-17 B0-D1）', () => {
    expect(ACCESS_MATRIX.scores).toEqual(['counselor', 'cadre:班长', 'cadre:团支书'])
    expect(ACCESS_MATRIX.psych).toEqual(['counselor', 'cadre:心理委员'])
    expect(ACCESS_MATRIX.dorm).toEqual(['counselor', 'cadre:生活委员'])
    expect(ACCESS_MATRIX.attendance).toEqual(['counselor', 'cadre:班长'])
    expect(ACCESS_MATRIX.leave).toEqual(['counselor', 'cadre:班长'])
    expect(ACCESS_MATRIX.stay).toEqual(['counselor', 'cadre:班长'])
    // 仅导员可见
    for (const id of ['talks', 'pcontact', 'discipline', 'finance', 'warnhelp', 'focus', 'safety']) {
      expect(ACCESS_MATRIX[id]).toEqual(['counselor'])
    }
    // 班团组织回到公开档
    expect(ACCESS_MATRIX.org).toContain('student')
  })

  it('班长：可看考勤/假期/住宿/成绩，不可见心理、宿舍', () => {
    beSession({ role: 'cadre', position: '班长', studentNo: '2024001' })
    expect(viewerRole()).toBe('cadre')
    expect(viewerPosition()).toBe('班长')
    expect(canAccessDomain('attendance')).toBe(true)
    expect(canAccessDomain('scores')).toBe(true)
    expect(canAccessDomain('psych')).toBe(false)
    expect(canAccessDomain('dorm')).toBe(false)
    expect(canAccessDomain('tasks')).toBe(true)
    expect(canAccessDomain('talks')).toBe(false)
    expect(canVisitDomain('students')).toBe(false)
    expect(canAccessDomain('finance')).toBe(false)
  })

  it('团支书：可看成绩，不可见心理、考勤', () => {
    beSession({ role: 'cadre', position: '团支书', studentNo: '2024002' })
    expect(canAccessDomain('scores')).toBe(true)
    expect(canAccessDomain('psych')).toBe(false)
    expect(canAccessDomain('attendance')).toBe(false)
    expect(canVisitDomain('leave')).toBe(false)
  })

  it('学习委员：不再默认可见成绩，不可看心理/宿舍/考勤', () => {
    beSession({ role: 'cadre', position: '学习委员', studentNo: '2024005' })
    expect(canAccessDomain('scores')).toBe(false)
    expect(canAccessDomain('psych')).toBe(false)
    expect(canAccessDomain('dorm')).toBe(false)
    expect(canAccessDomain('attendance')).toBe(false)
  })

  it('心理委员：可看心理，不可看成绩/宿舍/考勤', () => {
    beSession({ role: 'cadre', position: '心理委员', studentNo: '2024003' })
    expect(canAccessDomain('psych')).toBe(true)
    expect(canAccessDomain('scores')).toBe(false)
    expect(canAccessDomain('dorm')).toBe(false)
    expect(canAccessDomain('attendance')).toBe(false)
  })

  it('生活委员：可看查寝评比（宿舍），不可看成绩/心理/考勤', () => {
    beSession({ role: 'cadre', position: '生活委员', studentNo: '2024004' })
    expect(canAccessDomain('dorm')).toBe(true)
    expect(canAccessDomain('tasks')).toBe(true)
    expect(canAccessDomain('scores')).toBe(false)
    expect(canAccessDomain('psych')).toBe(false)
    expect(canAccessDomain('attendance')).toBe(false)
  })

  it('其他班委：可见班干部通用模块，不可见职务限定模块', () => {
    beSession({ role: 'cadre', position: '体育委员', studentNo: '2024006' })
    expect(canAccessDomain('tasks')).toBe(true)
    expect(canAccessDomain('dorm')).toBe(false)
    expect(canAccessDomain('scores')).toBe(false)
    expect(canAccessDomain('psych')).toBe(false)
    expect(canAccessDomain('attendance')).toBe(false)
  })
})

describe.skipIf(!cadreBuild)('访问矩阵 · 普通浏览（学号进入）', () => {
  beforeEach(() => {
    beSession({ role: 'student', studentNo: '2024099' })
  })

  it('只放行公开档，业务与敏感模块全部拒绝', () => {
    expect(viewerRole()).toBe('student')
    for (const id of ['home', 'meeting', 'timetable', 'honor', 'org', 'policy', 'feeds', 'help', 'zongce-mine']) {
      expect(canAccessDomain(id), id).toBe(true)
      expect(canVisitDomain(id), id).toBe(true)
    }
    for (const id of ['scores', 'psych', 'attendance', 'dorm', 'tasks', 'students', 'talks', 'ai', 'settings', 'cadre-collab']) {
      expect(canAccessDomain(id), id).toBe(false)
      expect(canVisitDomain(id), id).toBe(false)
    }
  })

  it('浏览身份全程只读（综测本人材料的归属校验在 appStore 闸门里）', () => {
    expect(canWriteRecords({ collection: 'talks' })).toBe(false)
    expect(canWriteRecords({ collection: 'zongce' })).toBe(true)
    expect(canWriteRecords({ collection: 'scores' })).toBe(false)
  })

  it('浏览身份不可点开脱敏原文', () => {
    expect(canRevealSensitive('psych')).toBe(false)
    expect(canRevealSensitive('zongce-mine')).toBe(false)
  })
})

describe.skipIf(!cadreBuild)('脱敏原文查看能力（B1-1，仅辅导员可看原文）', () => {
  it('班干部端任何职务都不能点开敏感原文，心理委员也只能看打码后的内容', () => {
    beSession({ role: 'cadre', position: '心理委员', studentNo: '2024003' })
    expect(canAccessDomain('psych')).toBe(true)
    expect(canRevealSensitive('psych')).toBe(false)
    beSession({ role: 'cadre', position: '学习委员', studentNo: '2024005' })
    expect(canRevealSensitive('scores')).toBe(false)
    beSession({ role: 'cadre', position: '班长', studentNo: '2024001' })
    expect(canRevealSensitive('psych')).toBe(false)
    beSession({ role: 'cadre', position: '生活委员', studentNo: '2024004' })
    expect(canRevealSensitive('dorm')).toBe(false)
  })
})

describe.skipIf(!cadreBuild)('访问矩阵 · 未登录', () => {
  it('菜单不渲染，路由只放行公开页避免重定向循环', () => {
    expect(viewerRole()).toBe('anonymous')
    expect(canAccessDomain('home')).toBe(false)
    expect(canVisitDomain('home')).toBe(true)
    expect(canVisitDomain('dorm')).toBe(false)
    expect(canWriteRecords()).toBe(false)
  })
})

describe.skipIf(!cadreBuild)('AI 写工具的角色闸门（2026-12-03 P0）', () => {
  it('班长经 AI 写「处分」被拒，且集合→模块映射与矩阵口径一致', async () => {
    const { validateWrite } = await import('../src/renderer/src/ai-core/writeOps.js')
    const store = { students: [{ id: 's1', name: '张三' }], courses: [] }
    beSession({ role: 'cadre', position: '班长', studentNo: '2024001' })

    // 矩阵口径：仅导员集合对班长不可见；班长职务集合可见
    expect(canAccessDomain('discipline')).toBe(false)
    expect(canAccessDomain('finance')).toBe(false)
    expect(canAccessDomain('pcontact')).toBe(false)
    expect(canAccessDomain('focus')).toBe(false)
    expect(canAccessDomain('attendance')).toBe(true)
    expect(canAccessDomain('honor')).toBe(true)

    // AI 链路集成点：validateWrite 必须在字段校验之前先过角色闸门
    const denied = validateWrite(store, { tool: 'createDiscipline', params: {} })
    expect(denied.ok).toBe(false)
    expect(denied.reason).toContain('无权写入')
    expect(denied.reason).toContain('处分')
  })
})

describe.skipIf(!cadreBuild)('命令面板检索口径（S1-1，集合→模块换算与矩阵一致）', () => {
  it('命令面板涉及的集合都有「集合→模块」映射，检索按矩阵过滤不误放行', () => {
    // 这些是 CommandPalette CONTENT_SEARCH_SOURCES 里的集合 key，必须都能换算成模块 id，
    // 否则内容检索会 fallback 到 `|| sourceKey`，因同名巧合或缺失映射误判放行。
    const searchKeys = [
      'courses', 'talks', 'tasks', 'node', 'scores', 'attendance', 'dorm', 'leave',
      'pcontact', 'stay', 'discipline', 'warnhelp', 'finance', 'honor', 'comp',
      'comp_awards', 'comp_works', 'party', 'org', 'focus', 'psych', 'meeting',
      'safety', 'timetable', 'graduate', 'alumni', 'policy', 'feedItems', 'logs',
      'reviewRounds', 'workSummaries', 'attachments', 'majorScores'
    ]
    for (const key of searchKeys) {
      expect(COLLECTION_TO_MODULE[key], key).toBeTruthy()
    }
  })

  it('敏感/仅导员模块经换算后对 student 一致拦截，公开档放行', () => {
    beSession({ role: 'student', studentNo: '2024099' })
    for (const key of ['talks', 'scores', 'attendance', 'dorm', 'leave', 'finance', 'discipline', 'pcontact', 'focus', 'psych', 'warnhelp']) {
      expect(canAccessDomain(COLLECTION_TO_MODULE[key]), `${key} → ${COLLECTION_TO_MODULE[key]}`).toBe(false)
    }
    for (const key of ['meeting', 'timetable', 'honor', 'org', 'policy', 'feedItems']) {
      expect(canAccessDomain(COLLECTION_TO_MODULE[key]), `${key} → ${COLLECTION_TO_MODULE[key]}`).toBe(true)
    }
  })

  it('心理委员只搜得到心理，搜不到成绩/宿舍', () => {
    beSession({ role: 'cadre', position: '心理委员', studentNo: '2024003' })
    expect(canAccessDomain(COLLECTION_TO_MODULE.psych)).toBe(true)
    expect(canAccessDomain(COLLECTION_TO_MODULE.scores)).toBe(false)
    expect(canAccessDomain(COLLECTION_TO_MODULE.dorm)).toBe(false)
  })

  it('普通班委（无职务限定）搜不到心理/成绩，只搜得到班干部通用模块', () => {
    beSession({ role: 'cadre', position: '体育委员', studentNo: '2024006' })
    expect(canAccessDomain(COLLECTION_TO_MODULE.psych)).toBe(false)
    expect(canAccessDomain(COLLECTION_TO_MODULE.scores)).toBe(false)
    expect(canAccessDomain(COLLECTION_TO_MODULE.tasks)).toBe(true)
  })
})

describe.skipIf(!cadreBuild)('命令面板检索口径（S1-1，集合→模块换算与矩阵一致）', () => {
  it('命令面板涉及的集合都有「集合→模块」映射，检索按矩阵过滤不误放行', () => {
    // 这些是 CommandPalette CONTENT_SEARCH_SOURCES 里的集合 key，必须都能换算成模块 id，
    // 否则内容检索会 fallback 到 `|| sourceKey`，因同名巧合或缺失映射误判放行。
    const searchKeys = [
      'courses', 'talks', 'tasks', 'node', 'scores', 'attendance', 'dorm', 'leave',
      'pcontact', 'stay', 'discipline', 'warnhelp', 'finance', 'honor', 'comp',
      'comp_awards', 'comp_works', 'party', 'org', 'focus', 'psych', 'meeting',
      'safety', 'timetable', 'graduate', 'alumni', 'policy', 'feedItems', 'logs',
      'reviewRounds', 'workSummaries', 'attachments', 'majorScores'
    ]
    for (const key of searchKeys) {
      expect(COLLECTION_TO_MODULE[key], key).toBeTruthy()
    }
  })

  it('敏感/仅导员模块经换算后对 student 与学生职务矩阵一致拦截', () => {
    beSession({ role: 'student', studentNo: '2024099' })
    for (const key of ['talks', 'scores', 'attendance', 'dorm', 'leave', 'finance', 'discipline', 'pcontact', 'focus', 'psych', 'warnhelp']) {
      expect(canAccessDomain(COLLECTION_TO_MODULE[key]), `${key} → ${COLLECTION_TO_MODULE[key]}`).toBe(false)
    }
    // 公开档（学生可读）经换算后放行
    for (const key of ['meeting', 'timetable', 'honor', 'org', 'policy', 'feedItems']) {
      expect(canAccessDomain(COLLECTION_TO_MODULE[key]), `${key} → ${COLLECTION_TO_MODULE[key]}`).toBe(true)
    }
  })

  it('心理委员只搜得到心理，搜不到成绩/宿舍', () => {
    beSession({ role: 'cadre', position: '心理委员', studentNo: '2024003' })
    expect(canAccessDomain(COLLECTION_TO_MODULE.psych)).toBe(true)
    expect(canAccessDomain(COLLECTION_TO_MODULE.scores)).toBe(false)
    expect(canAccessDomain(COLLECTION_TO_MODULE.dorm)).toBe(false)
  })

  it('普通班委（无职务限定）搜不到心理/成绩，只搜得到班干部通用模块', () => {
    beSession({ role: 'cadre', position: '体育委员', studentNo: '2024006' })
    expect(canAccessDomain(COLLECTION_TO_MODULE.psych)).toBe(false)
    expect(canAccessDomain(COLLECTION_TO_MODULE.scores)).toBe(false)
    expect(canAccessDomain(COLLECTION_TO_MODULE.tasks)).toBe(true)
  })
})
