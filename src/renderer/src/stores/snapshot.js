import { toRaw } from 'vue'
import { normalizeStudent } from '../utils/normalize'
import { sortStudentsByNo } from '../utils/studentSort'
import { importPhotoBucket } from '../utils/photoStore'

/**
 * 快照与整库恢复（T2-B5 part 2）。
 * refs 的键必须与持久化集合名同源（comp_awards / comp_works 用下划线）。
 */
export function createSnapshot({ refs, flushNow, markRestored }) {
  function getSnapshot() {
    const out = {}
    for (const [key, r] of Object.entries(refs)) out[key] = toRaw(r.value)
    return out
  }

  function restoreFromSnapshot(snapshot) {
    const data = snapshot || {}
    if (data.photos) {
      const pr = importPhotoBucket(data.photos)
      if (pr && pr.ok === false) {
        throw new Error('导入失败：学生照片写入本机失败（' + (pr.error || '未知原因') + '）')
      }
    }
    const ensureArray = (v) => Array.isArray(v) ? v : []
    const ensureObj = (v) => (v && typeof v === 'object' && !Array.isArray(v)) ? v : {}
    refs.students.value = sortStudentsByNo(ensureArray(data.students).map(normalizeStudent))
    for (const key of ['attendance', 'dorm', 'leave', 'pcontact', 'stay', 'discipline', 'warnhelp',
      'courses', 'scores', 'zongce', 'timetable', 'finance', 'honor', 'comp', 'party', 'org',
      'focus', 'psych', 'meeting', 'safety', 'tasks', 'talks', 'node', 'graduate', 'policy',
      'feedSources', 'feedItems', 'logs', 'conversations', 'drafts', 'workSummaries', 'attachments',
      'reviewRounds', 'partyMeetings', 'majorScores', 'majorZongce', 'materials',
      'zongcePeriods', 'zongceConfigs', 'zongceDeclarations']) {
      if (refs[key]) refs[key].value = ensureArray(data[key])
    }
    if (refs.comp_awards) refs.comp_awards.value = ensureArray(data.comp_awards)
    if (refs.comp_works) refs.comp_works.value = ensureArray(data.comp_works)
    refs.alumni.value = sortStudentsByNo(ensureArray(data.alumni))
    refs.settings.value = ensureObj(data.settings)
    refs.custom.value = ensureObj(data.custom)
    refs.syncState.value = ensureObj(data.syncState)
    if (!Array.isArray(refs.syncState.value.changes)) refs.syncState.value.changes = []
    if (!Array.isArray(refs.syncState.value.outbox)) refs.syncState.value.outbox = []
    if (!Array.isArray(refs.syncState.value.batches)) refs.syncState.value.batches = []
    if (!Array.isArray(refs.syncState.value.recycleBin)) refs.syncState.value.recycleBin = []
    refs.syncState.value.schemaVersion = 1
    refs.seatPlan.value = (data.seatPlan && typeof data.seatPlan === 'object')
      ? data.seatPlan
      : { rows: 3, cols: 4, assignments: [] }
    markRestored(Object.keys(refs))
    return flushNow({ strict: true })
  }

  return { getSnapshot, restoreFromSnapshot }
}
