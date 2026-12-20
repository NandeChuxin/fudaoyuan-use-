// @ts-check
import { pruneLogs } from '../utils/operationLog'
import { undoImportMerge } from '../utils/studentImport'
import { removeUnusedCustomFields } from '../utils/studentCustomFields'

/**
 * 撤销删除 / 撤销导入 / 操作日志（T2-B5 part 4）。
 * 注入 refs、DATA_REFS、markDirty、canonicalPart，不反向依赖 appStore。
 * @param {Record<string, any>} deps
 */
export function createActions({
  logs, settings, students, dataRefs, canonicalPart, markDirty, getMutations, getSyncState
}) {
  /**
   * 撤销一次删除（B9）：把日志里存着的那条记录原样放回去。
   *
   * 之前删就是真删：`confirmDelete` 从数组里 splice 掉就没了，日志里只留
   * 一句"删了张伟的处分"—— 没有任何地方能把它拿回来。误删一条录了一学期的
   * 记录，只能靠备份，而备份是"最近一次"，中间的手动改动跟着一起回退。
   *
   * 现在删除时会把记录快照随日志一起存下来（见 useCrud 的 undoDelete），
   * 这里负责放回去：**优先插回原来的位置**（列表顺序对用户是有意义的），
   * 位置越界（中间又删了别的）就追加到末尾。
   *
   * 恢复本身也记一条日志，动作词是「恢复」—— 不然"删了又撤销"在日志里
   * 看不出发生过什么。
   *
   * @param {string} logId 那条删除日志的 id
   * @returns {{ok:boolean, reason?:string}}
   */
  function restoreDeleted(logId) {
    const log = logs.value.find((/** @type {any} */ l) => l && l.id === logId)
    const u = log && log.undoDelete
    if (!u || !u.collection || !u.record) {
      return { ok: false, reason: '这条日志里没有可恢复的记录' }
    }
    const mutations = typeof getMutations === 'function' ? getMutations() : null
    if (mutations && u.versionId) {
      const result = mutations.restoreRecord({
        collection: u.collection,
        id: u.record.id,
        versionId: u.versionId,
        reason: '撤销删除'
      })
      if (result.ok) {
        log.restoredAt = new Date().toISOString()
        markDirty('logs')
        return { ok: true }
      }
      // S1-2 后回收站墓碑已持久化，restoreRecord 重启后仍能命中；
      // 触发到这里的只剩「旧日志无 versionId」的兼容恢复，走下方旧快照 splice
      // 路径（有 restoreDeleted.test.js 守护其行为）。
      if (!result.conflict || result.conflict.code !== 'recycle-record-not-found') {
        return { ok: false, reason: result.conflict?.message || '恢复失败' }
      }
    }
    const target = dataRefs[canonicalPart(u.collection)]
    if (!target || !Array.isArray(target.value)) {
      return { ok: false, reason: `找不到数据集合 ${u.collection}，无法恢复` }
    }
    // 同 id 已在列表里 → 多半已经恢复过一次，别放两份进去
    if (u.record.id && target.value.some((/** @type {any} */ r) => r && r.id === u.record.id)) {
      return { ok: false, reason: '这条记录已经在列表里了' }
    }
    const at = Number.isInteger(u.index)
      ? Math.min(Math.max(u.index, 0), target.value.length)
      : target.value.length
    const restored = u.record.revision
      ? { ...u.record, revision: Number(u.record.revision) + 1 }
      : u.record
    target.value.splice(at, 0, restored)
    markDirty(canonicalPart(u.collection))
    // 在这条删除日志上盖个戳：日志页据此把「撤销删除」换成「已撤销」。
    log.restoredAt = new Date().toISOString()
    markDirty('logs')
    addLog({
      module: log.module,
      action: '恢复',
      target: log.target,
      detail: `恢复 ${log.module || ''} · ${log.target || ''}`.trim(),
      source: 'manual'
    })
    return { ok: true }
  }

  /**
   * 撤销一次导入（D2）：把这次导入新增的删掉、被覆盖的还原成导入前的样子。
   *
   * 与 `restoreDeleted` 是两件事：那条是"放回一条被删的记录"，这条是"整体回退
   * 一次批量写入"。导错文件（表头串了列、选错学期的名单）以前无路可退 ——
   * 备份是"最近一次"，中间的手动改动会跟着一起退。现在导入时把台账
   * （`undoImport`，见 studentImport.js）随日志一起存下来，这里照它回退。
   *
   * 真正的回退逻辑在 `undoImportMerge`（纯函数、有单测）；这里只负责
   * 找到日志、拿到集合、落盘、记一笔「恢复」。导入页上那个"撤销这次导入"
   * 的按钮走的是**同一个** `undoImportMerge`，不是一个入口一套逻辑。
   *
   * @param {string} logId 那次「导入」日志的 id
   * @returns {{ok:boolean, reason?:string, removed?:number, restored?:number, customFieldsRemoved?:number, customFieldsKept?:number, collections?:string[]}}
   */
  function restoreImport(logId) {
    const log = logs.value.find((/** @type {any} */ l) => l && l.id === logId)
    if (!log) return { ok: false, reason: '找不到这条导入记录' }
    const batchId = String(log.importBatchId || '')
    const state = typeof getSyncState === 'function' ? getSyncState() : null
    const batch = batchId && Array.isArray(state?.batches)
      ? state.batches.find((/** @type {any} */ item) => item && item.batchId === batchId)
      : null
    const u = log.undoImport || (batch ? {
      kind: batch.kind,
      label: batch.label,
      journals: batch.journals
    } : null)
    return restoreImportJournal(u, { log, batch })
  }

  /**
   * 不依赖用户日志是否仍被保留，直接按本地批次台账回退。
   * @param {string} batchId
   */
  function restoreImportBatch(batchId) {
    const state = typeof getSyncState === 'function' ? getSyncState() : null
    const batch = Array.isArray(state?.batches)
      ? state.batches.find((/** @type {any} */ item) => item && item.batchId === batchId)
      : null
    if (!batch) return { ok: false, reason: '本机找不到这次导入的回退凭据' }
    if (batch.restoredAt) return { ok: false, reason: '这次导入已经撤销过' }
    return restoreImportJournal({
      kind: batch.kind,
      label: batch.label,
      journals: batch.journals
    }, { batch })
  }

  /**
   * @param {any} u
   * @param {{log?:any, batch?:any}} [refs]
   */
  function restoreImportJournal(u, refs = {}) {
    const { log = null, batch = null } = refs
    // 「批量修改」留的也是这个形状的台账（见 utils/batchUpdate.js），只是
    // 没有新增、只还原被覆盖的字段。文案要跟着它对上，别把一次批量改动
    // 说成"导入" —— 用户没导入过任何东西。
    const isBatch = !!(u && (u.kind === 'batch' || u.kind === 'multi'))
    const jobs = u && u.journals && typeof u.journals === 'object'
      ? Object.entries(u.journals).map(([collection, journal]) => ({ collection, journal }))
      : (u?.collection ? [{ collection: u.collection, journal: u.journal }] : [])
    if (!jobs.length) {
      return { ok: false, reason: '这条日志里没有可回退的导入台账' }
    }
    // 先确认所有集合都在，再开始回退。多集合操作不能出现“前两个退完了、
    // 第三个才发现集合不存在”的半截状态。
    const prepared = []
    for (const job of jobs) {
      const part = canonicalPart(job.collection)
      const target = dataRefs[part]
      if (!target || !Array.isArray(target.value)) {
        return { ok: false, reason: `找不到数据集合 ${job.collection}，无法回退` }
      }
      prepared.push({ ...job, part, target })
    }

    let removed = 0
    let restored = 0
    let missing = 0
    const collections = []
    const mutations = typeof getMutations === 'function' ? getMutations() : null

    if (mutations && typeof mutations.applyBatch === 'function') {
      // 需求八：撤销也走统一 mutation —— 新增的删掉、被覆盖的字段级还原（含删掉导入后
      // 多出来的键），每条恢复/删除都产生 operationId/revision/审计/outbox，不再直接改数组。
      const operations = []
      const touchedCollections = new Set()
      for (const job of prepared) {
        const targetList = job.target.value
        const journal = job.journal || {}
        const present = new Set(
          targetList.filter((/** @type {any} */ r) => r && r.id != null).map((/** @type {any} */ r) => String(r.id))
        )
        for (const id of journal.addedIds || []) {
          if (present.has(String(id))) {
            operations.push({ type: 'delete', collection: job.collection, id: String(id), reason: '撤销导入' })
            removed++
            touchedCollections.add(job.collection)
          } else {
            missing++
          }
        }
        for (const uu of journal.updated || []) {
          const cur = targetList.find((/** @type {any} */ r) => r && String(r.id) === String(uu && uu.id))
          if (!cur || !uu.before || typeof uu.before !== 'object') { missing++; continue }
          const patch = {}
          const removeFields = []
          for (const key of Object.keys(uu.before)) {
            if (key === 'id' || key === 'createdAt' || key === 'revision') continue
            patch[key] = uu.before[key]
          }
          for (const key of Object.keys(cur)) {
            if (key === 'id' || key === 'createdAt' || key === 'revision') continue
            if (!(key in uu.before)) removeFields.push(key)
          }
          operations.push({ type: 'update', collection: job.collection, id: String(uu.id), patch, removeFields, reason: '撤销导入' })
          restored++
          touchedCollections.add(job.collection)
        }
      }
      if (operations.length) {
        const applied = mutations.applyBatch(operations, { reason: '撤销导入', notifyAudit: false, continueOnError: true })
        if (!applied || !applied.ok) {
          return { ok: false, reason: (applied && applied.conflict && applied.conflict.message) || '撤销失败' }
        }
        if (Array.isArray(applied.skipped)) missing += applied.skipped.length
      }
      collections.push(...touchedCollections)
    } else {
      // 无 mutation 服务时退回旧路径（测试/降级环境仍能按台账直接回退）。
      for (const job of prepared) {
        const r = undoImportMerge(job.target.value, job.journal)
        removed += r.removed
        restored += r.restored
        missing += r.missing
        if (r.removed || r.restored) {
          collections.push(job.collection)
          markDirty(job.part)
        }
      }
    }

    if (!removed && !restored) {
      return {
        ok: false,
        reason: missing
          ? (isBatch ? '这批记录已经不在了（可能已被删除或改动过）' : '这次导入的记录已经不在了（可能已被删除或改动过）')
          : '没有可回退的内容'
      }
    }
    let customFieldsRemoved = 0
    let customFieldsKept = 0
    const studentJob = jobs.find(j => j.collection === 'students')
    if (studentJob && Array.isArray(studentJob.journal?.customFieldsCreated)) {
      const fields = removeUnusedCustomFields(settings.value, students.value, studentJob.journal.customFieldsCreated)
      customFieldsRemoved = fields.removed.length
      customFieldsKept = fields.kept.length
      if (customFieldsRemoved) {
        settings.value = fields.settings
        markDirty('settings')
      }
    }
    // 同 restoreDeleted：盖戳 → 日志页把按钮换成「已撤销」，不然再点一次只会
    // 得到一句"已经不在了"，明明成功了却看起来像没成功。
    const now = new Date().toISOString()
    if (log) {
      log.restoredAt = now
      markDirty('logs')
    }
    if (batch) {
      batch.restoredAt = now
      markDirty('syncState')
    }
    addLog({
      module: log?.module || '数据导入',
      action: '恢复',
      detail: u.kind === 'multi'
        ? `撤销${u.label || '跨集合操作'}：删掉新增 ${removed} 条、还原 ${restored} 条` +
          (missing ? `，另有 ${missing} 条已找不到` : '')
        : isBatch
          ? `撤销批量修改：${restored} 条已还原成改前的样子` +
            (missing ? `，另有 ${missing} 条已找不到` : '')
          : `撤销导入：删掉新增 ${removed} 条、还原 ${restored} 条` +
            (missing ? `，另有 ${missing} 条已找不到` : ''),
      source: 'manual'
    })
    return {
      ok: true,
      removed,
      restored,
      customFieldsRemoved,
      customFieldsKept,
      collections
    }
  }

  /**
   * 添加操作日志。
   *
   * 批次四 · 4A 起：`actor` 缺省时补上当前用户（设置页那个姓名），并按
   * 保留天数裁一边。裁剪放在**写入这一处**，是因为它是唯一保证会经过的地方 ——
   * 分散到"读的时候裁一次、导出的时候再裁一次"，迟早有一条路忘了裁。
   */
  /**
   * 撤销一次重复学生合并：把重复档案放回原位置，主档案与关联记录恢复原样。
   * @param {string} logId
   */
  /** @param {any} logId */
  function restoreMerge(logId) {
    const log = logs.value.find((/** @type {any} */ l) => l && l.id === logId)
    const u = log && log.mergeUndo
    if (!u || !u.primaryBefore) {
      return { ok: false, reason: '这条日志里没有可撤销的合并台账' }
    }
    const studentRef = dataRefs[canonicalPart('students')]
    if (!studentRef || !Array.isArray(studentRef.value)) {
      return { ok: false, reason: '找不到学生集合，无法撤销合并' }
    }
    const list = studentRef.value
    // 先恢复重复学生，再恢复主档案和关联记录
    let restoredStudents = 0
    for (const item of (u.duplicates || [])) {
      if (!item || !item.record || !item.record.id) continue
      if (list.some((/** @type {any} */ s) => s && s.id === item.record.id)) continue
      const at = Number.isInteger(item.index) ? Math.min(Math.max(item.index, 0), list.length) : list.length
      list.splice(at, 0, item.record)
      restoredStudents += 1
    }
    const primary = list.find((/** @type {any} */ s) => s && s.id === u.primaryId)
    if (primary) Object.assign(primary, u.primaryBefore)
    else if (u.primaryBefore) list.push(u.primaryBefore)
    let restoredRecords = 0
    for (const group of (u.related || [])) {
      const target = dataRefs[canonicalPart(group.collection)]
      if (!target || !Array.isArray(target.value)) continue
      for (const item of (group.records || [])) {
        const rec = target.value.find((/** @type {any} */ r) => r && r.id === item.id)
        if (!rec || !item.before) continue
        Object.assign(rec, item.before)
        restoredRecords += 1
      }
      markDirty(canonicalPart(group.collection))
    }
    markDirty(canonicalPart('students'))
    log.restoredAt = new Date().toISOString()
    markDirty('logs')
    addLog({
      module: log.module,
      action: '恢复',
      detail: `撤销合并：恢复 ${restoredStudents} 份重复档案、${restoredRecords} 条关联记录`,
      source: 'manual'
    })
    return { ok: true, restoredStudents, restoredRecords }
  }

  /** 撤销批量删除：把每条按原位置放回。 */
  /** @param {any} logId */
  function restoreBatchDelete(logId) {
    const log = logs.value.find((/** @type {any} */ l) => l && l.id === logId)
    const u = log && log.undoBatchDelete
    if (!u || !u.collection) return { ok: false, reason: '这条日志里没有可撤销的批量删除' }
    const target = dataRefs[canonicalPart(u.collection)]
    if (!target || !Array.isArray(target.value)) return { ok: false, reason: '找不到数据集合，无法撤销' }
    let restored = 0
    const list = target.value
    for (const item of (u.records || [])) {
      if (!item || !item.record || !item.record.id) continue
      if (list.some((/** @type {any} */ r) => r && r.id === item.record.id)) continue
      const at = Number.isInteger(item.index) ? Math.min(Math.max(item.index, 0), list.length) : list.length
      list.splice(at, 0, item.record)
      restored += 1
    }
    if (!restored) return { ok: false, reason: '这些记录已经恢复过了' }
    markDirty(canonicalPart(u.collection))
    log.restoredAt = new Date().toISOString()
    markDirty('logs')
    addLog({
      module: log.module,
      action: '恢复',
      detail: '撤销批量删除：恢复 ' + restored + ' 条记录',
      source: 'manual'
    })
    return { ok: true, restored }
  }

  /** U-1：撤销一次批量登记——日志里存了这批 recordIds，经 mutation 整批软删。 */
  /** @param {any} logId */
  function restoreBatchEntry(logId) {
    const log = logs.value.find((/** @type {any} */ l) => l && l.id === logId)
    const u = log && log.undoBatchEntry
    if (!u || !u.collection || !Array.isArray(u.recordIds) || !u.recordIds.length) {
      return { ok: false, reason: '这条日志里没有可撤销的批量登记' }
    }
    const target = dataRefs[canonicalPart(u.collection)]
    if (!target || !Array.isArray(target.value)) return { ok: false, reason: '找不到数据集合，无法撤销' }
    const mutations = typeof getMutations === 'function' ? getMutations() : null
    if (!mutations || typeof mutations.applyBatch !== 'function') {
      return { ok: false, reason: '撤销服务不可用' }
    }
    const present = u.recordIds.filter((/** @type {any} */ id) =>
      target.value.some((/** @type {any} */ r) => r && String(r.id) === String(id) && !r.deletedAt))
    if (!present.length) return { ok: false, reason: '这批记录已经撤销过了' }
    const applied = mutations.applyBatch(
      present.map((/** @type {any} */ id, /** @type {number} */ index) => ({
        type: 'delete',
        collection: u.collection,
        id: String(id),
        operationId: `undo-batch-entry:${logId}:${index}`,
        reason: '撤销批量登记'
      })),
      { notifyAudit: false, reason: 'undo-batch-entry' }
    )
    if (!applied.ok) return { ok: false, reason: (applied.conflict && applied.conflict.message) || '撤销失败' }
    log.restoredAt = new Date().toISOString()
    markDirty('logs')
    addLog({
      module: log.module,
      action: '恢复',
      detail: '撤销批量登记：移除 ' + present.length + ' 条记录',
      source: 'manual'
    })
    return { ok: true, restored: present.length }
  }

  /**
   * @param {any} entry
   * @param {any} options
   */
  function addLog(entry, options = {}) {
    const log = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      timestamp: new Date().toISOString(),
      actor: settings.value?.userName || settings.value?.counselor || '本机用户',
      ...entry
    }
    logs.value.unshift(log)
    logs.value = pruneLogs(logs.value, {
      retentionDays: settings.value?.logsRetentionDays
    })
    if (!options.silent) {
      markDirty('logs')
    }
    // 返回这条日志：调用方拿到 id 才能把"撤销这次导入"这类台账再挂回来
    return log
  }

  return { restoreDeleted, restoreImport, restoreImportBatch, restoreMerge, restoreBatchDelete, restoreBatchEntry, addLog }
}
