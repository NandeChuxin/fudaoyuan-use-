// @ts-check
import { migrateLoadedData } from '../utils/dataMigration'
import { writeMigrationBackup, primeMigrationBackup } from '../utils/migrationBackup'
import { pruneLogs } from '../utils/operationLog'
import { sortStudentsByNo } from '../utils/studentSort'
import { createStaticVault, STATIC_SENSITIVE_COLLECTIONS } from '../utils/staticCrypto'
import { markCollectionDirty } from '../utils/alertContext'

/**
 * 写入合并、装载、迁移、恢复出厂（T2-B5 part 3）。
 * 通过 refs / persistence / getSnapshot / state 注入，不反向依赖 appStore。
 * @param {any} deps
 */
export function createLifecycle({ refs, persistence, getSnapshot, state }) {
  const pendingParts = new Set()
  /** @type {any} */
  let flushTimer = null
  /** @type {any} */
  let studentFlushTimer = null
  /** @type {any} */
  let _initPromise = null
  const SAVE_SYNC_PARTS = new Set(['settings'])
  /** @type {Record<string, string>} */
  const PART_ALIAS = { compAwards: 'comp_awards', compWorks: 'comp_works' }
  const canonicalPart = (/** @type {any} */ part) => PART_ALIAS[part] || part

  /** 整库恢复后：把全部集合标脏并触发一次通知重扫。 */
  /** @param {any[]} parts */
  function markRestored(parts) {
    parts.forEach(p => pendingParts.add(p))
    state.dataRevision.value++
  }

  /**
   * 标记某部分数据为脏
   * @param {any} part
   */
  function markDirty(part) {
    const key = canonicalPart(part)
    // 预警上下文的增量缓存（B2-3）：写入漏斗里顺手报一下「哪个集合变了」。
    markCollectionDirty(key)
    if (key === 'students' || key === 'alumni') {
      const target = key === 'students' ? refs.students : refs.alumni
      const sorted = sortStudentsByNo(target.value)
      if (sorted.some((student, i) => student !== target.value[i])) target.value = sorted
    }
    pendingParts.add(key)
    state.dataRevision.value++
    if (SAVE_SYNC_PARTS.has(key)) {
      flushNow()
    } else if (key === 'students') {
      // students 专用 300ms 防抖
      clearTimeout(studentFlushTimer)
      studentFlushTimer = setTimeout(flushNow, 300)
    } else if (!flushTimer) {
      flushTimer = setTimeout(flushNow, 0)
    }
  }

  /**
   * 立即冲刷所有脏数据到持久化层
   *
   * ⚠️ 选项**只写一条 `@param`**。原先这里写了两条（一条 `{Object} [options]`
   * 加一条 `{boolean} [options.strict]`，后来又补了一条内联形状），
   * 结果 TS 采用前一条、只认到 `strict`，`base` 就成了"不存在的属性"。
   * 这条规矩与其它文件里踩过的那几次是同一个：**一个参数只对应一条 `@param`**。
   *
   * @param {{strict?:boolean, base?:object|null, forceLs?:boolean}} [options]
   *   forceLs：绕过降级副本的 60s 节流，这次一定把副本也落一份（saveNow 用）。
   *   strict：写入失败时是否把错误抛给调用方。默认不抛 ——
   *   `markDirty` 的防抖回调、`beforeunload` 的 `saveNow` 都是"发射即忘"，
   *   没人接这个 Promise，抛出去只会变成 unhandledrejection；
   *   但导入备份 / 恢复出厂必须抛：它们要向用户报"成功"，而以前无论写没写进去
   *   都报成功（`saveToStorage` 内部吞掉错误、永不 reject），于是出现
   *   「导入成功，共恢复 N 名学生」→ 重启后数据全丢。
   *   base：合并底稿。默认由 saveToStorage 自己在主库与降级副本之间挑；
   *   只有「刚整体改写过这份数据」的场景才从外面传进来
   *   （见 persistMigratedData），那时调用方手里那份才是权威。
   *
   * @returns {Promise<void>}
   */
  function flushNow({ strict = false, base = null, forceLs = false } = {}) {
    clearTimeout(flushTimer)
    clearTimeout(studentFlushTimer)
    flushTimer = null
    studentFlushTimer = null
    if (pendingParts.size === 0) return Promise.resolve()

    const parts = [...pendingParts]
    pendingParts.clear()

    return persistence.save(parts, { base, forceLs }).then(
      () => {
        state.saveError.value = ''
      },
      (/** @type {any} */ error) => {
        console.error('[持久化] 写入失败：', error)
        // 重新标记失败的部分，下次 flush 会再试一遍。
        // （以前这段是死代码：saveToStorage 永不 reject，所以永远走不到这里，
        //   而失败的 part 已经从 pendingParts 里被摘掉，就再也不会重试了。）
        parts.forEach(p => pendingParts.add(p))
        state.saveError.value = error.message || String(error)
        if (strict) throw error
      }
    )
  }

  /**
   * 从持久化层加载所有数据
   *
   * 用**在途 Promise** 而不是 `dbReady` 做并发守卫：`dbReady` 要等整个加载
   * 结束才置位，而 `App.vue` 与 `Home.vue` 的 onMounted 都在这之前触发，
   * 于是两次 `initStore()` 会同时跑两遍读盘，各拿一份快照、谁后返回谁覆盖。
   * 期间发生的编辑会被后返回的那次整体抹掉。这里让第二次调用直接复用第一次的 Promise。
   */
  function initStore() {
    if (_initPromise) return _initPromise
    const pending = doInitStore().catch((/** @type {any} */ error) => {
      // 装载失败的信息走 dbError —— 界面上有提示条会显示它。
      // 这里**不向调用方抛**：调用点是 App.vue / Home.vue 的 onMounted，
      // 抛出去只会变成一个没人接的 unhandledrejection，用户什么也看不到。
      console.error('[启动] 数据装载失败：', error)
      // 清掉在途缓存，让后续调用能重试，而不是把一个失败的 Promise 永久钉住
      if (_initPromise === pending) _initPromise = null
    })
    _initPromise = pending
    return pending
  }

  /**
   * 迁移前的备份钩子（批次五 · 7c；落点在评审 0.4 换过）。
   *
   * 落点由 utils/migrationBackup.js 决定：**首选 IndexedDB**，写不进去才退回
   * localStorage。原先只写 localStorage 的一个键，而那个键的配额只有约 5MB ——
   * 留底是一整份库（几百名学生，照片还是 base64）根本装不下，于是
   * 「写留底失败 → 按契约③中止迁移」成了一条死路：用户永远升不了级。
   *
   * **写不成就抛**：没有退路就不动数据（契约③）。这份快照是原样的旧数据，
   * 出问题时可以取证、可以人工恢复。
   */
  /** @param {any} o */
  async function snapshotBeforeMigration({ data, from, to, steps }) {
    await writeMigrationBackup({ data, from, to, steps })
  }

  /**
   * 把一份已解密的完整数据对象装进 refs。与 doInitStore 共用，避免"启动装载"
   * 与"解锁后装载"两处各抄一份集合赋值（老毛病：两处漂移后某个集合丢一半）。
   * @param {any} data
   */
  function applyLoadedRefs(data) {
    if (!data) return
    refs.students.value = data.students || []
    refs.attendance.value = data.attendance || []
    refs.dorm.value = data.dorm || []
    refs.leave.value = data.leave || []
    refs.pcontact.value = data.pcontact || []
    refs.stay.value = data.stay || []
    refs.discipline.value = data.discipline || []
    refs.warnhelp.value = data.warnhelp || []
    refs.courses.value = data.courses || []
    refs.scores.value = data.scores || []
    refs.zongce.value = data.zongce || []
    refs.timetable.value = data.timetable || []
    refs.finance.value = data.finance || []
    refs.honor.value = data.honor || []
    refs.comp.value = data.comp || []
    refs.comp_awards.value = data.comp_awards || []
    refs.comp_works.value = data.comp_works || []
    refs.party.value = data.party || []
    refs.org.value = data.org || []
    refs.focus.value = data.focus || []
    refs.psych.value = data.psych || []
    refs.meeting.value = data.meeting || []
    refs.safety.value = data.safety || []
    refs.tasks.value = data.tasks || []
    refs.talks.value = data.talks || []
    refs.node.value = data.node || []
    refs.graduate.value = data.graduate || []
    refs.alumni.value = data.alumni || []
    refs.policy.value = data.policy || []
    refs.feedSources.value = data.feedSources || []
    refs.feedItems.value = data.feedItems || []
    refs.settings.value = data.settings || {}
    refs.custom.value = data.custom || {}
    refs.cryptoVault.value = (data.cryptoVault && typeof data.cryptoVault === 'object') ? data.cryptoVault : {}
    refs.syncState.value = data.syncState || { schemaVersion: 1, changes: [], outbox: [], batches: [], recycleBin: [] }
    refs.seatPlan.value = data.seatPlan || { rows: 3, cols: 4, assignments: [] }
    refs.logs.value = pruneLogs(data.logs || [], {
      retentionDays: (data.settings || {}).logsRetentionDays
    })
    refs.conversations.value = data.conversations || []
    refs.drafts.value = data.drafts || []
    refs.workSummaries.value = data.workSummaries || []
    refs.attachments.value = data.attachments || []
    refs.reviewRounds.value = data.reviewRounds || []
    refs.partyMeetings.value = data.partyMeetings || []
    refs.majorScores.value = data.majorScores || []
    refs.majorZongce.value = data.majorZongce || []
    refs.materials.value = data.materials || []
    refs.zongcePeriods.value = data.zongcePeriods || []
    refs.zongceConfigs.value = data.zongceConfigs || []
    refs.zongceDeclarations.value = data.zongceDeclarations || []
  }

  /**
   * 迁移成功后**整体回写**。
   *
   * 为什么不是"标脏改过的那几个集合"：迁移改的是**形状**，可能落在任何一个
   * 集合上，而调用方拿不到"改了哪些"的答案（升级函数是黑盒）。所以直接往
   * 唯一的写入漏斗里塞进全部键再冲刷一次 —— 走的仍是平时那条路
   * （合并 → 未知键会被点名 → 两级都写失败会抛）。
   *
   * 不逐键调 markDirty：它在 SAVE_SYNC_PARTS 上会**立刻**冲刷，
   * 那就把"一次整体写入"拆成了几十次单字段写入。
   *
   * @param {object} migratedRoot 迁移函数给出的**整份**数据（r.data）。
   *   必须把它当合并底稿，而不是让 saveToStorage 去读库里的旧 blob：
   *   升级函数**删掉**的根级键（v1 的 `compAwards`）不属于任何一个 part，
   *   只靠"把 parts 合并进旧 blob"永远删不掉 —— 结果是库里同时躺着
   *   `compAwards` 和 `comp_awards` 两份，一份是没迁完的残影。
   *   迁移给出的是完整数据，用它当底稿才是"迁移结果即库内容"。
   *   （探针先发现的：只改底稿挑选方式时，旧的驼峰键就留在库里了。）
   */
  function persistMigratedData(migratedRoot) {
    for (const key of Object.keys(getSnapshot())) pendingParts.add(canonicalPart(key))
    state.dataRevision.value++
    return flushNow({ base: migratedRoot })
  }

  async function doInitStore() {
    state.loading.value = true
    try {
      let data = await persistence.load()
      // 静态加密锁定态（ADR-013）：磁盘上是密文、会话没解锁。先只装非敏感数据，
      // 不跑迁移、不给 dbReady，等 unlockDataEncryption 补上敏感明文与迁移。
      if (data && data.locked) {
        applyLoadedRefs(data)
        refs.students.value = sortStudentsByNo(refs.students.value)
        refs.alumni.value = sortStudentsByNo(refs.alumni.value)
        state.cryptoLocked.value = true
        state.dbReady.value = false
        return
      }
      let migrated = false
      if (data) {
        // 数据结构迁移：**在读出来之后、赋给 store 之前**跑，这里是唯一一处
        // 同时拿得到"磁盘上那份原样数据"和"还没有被界面碰过的 store"的位置。
        // 失败时不抛（抛出去只是没人接的 unhandledrejection），把原因交给界面。
        const r = await migrateLoadedData(data, { backup: snapshotBeforeMigration })
        // `data` 只对迁移流程本身有用，不进响应式状态（见 migrationResult 的说明）
        const result = /** @type {any} */ ({ ...r })
        delete result.data
        state.migrationResult.value = { ...result, at: Date.now() }
        if (r.ok) {
          data = r.data
          migrated = r.changed
        }
        // 失败时 r.data 为 null，含义是"用你手里那份"，不是"数据没了"：
        // 迁移全程在副本上做，磁盘与内存里的原数据都完好 —— 所以 `data` 保持不动。
      } else {
        // 全新安装：没有数据就没有"旧结构"可言。清掉上一次的结果，
        // 免得"还没建库"时设置页显示的是上一次启动的结论。
        state.migrationResult.value = null
      }

      // 留底概况先读进模块缓存（**异步**，但设置页用同步 getter 取它）：
      // 不先读的话，设置页那张卡会因为「还不知道有没有留底」而晚一拍才出现。
      // 读失败不影响启动 —— 设置页自己还会再读一次。
      try { await primeMigrationBackup() } catch (_) { /* 缓存读不到就交给设置页 */ }
      applyLoadedRefs(data)
      refs.students.value = sortStudentsByNo(refs.students.value)
      refs.alumni.value = sortStudentsByNo(refs.alumni.value)
      state.dbReady.value = true
      // 迁移结果必须当场落盘：版本号跟着 settings 一起写下去，下次启动才不会再跑一遍。
      // 写失败由 saveError 那条通道如实报出来（"数据未能保存"），这里不吞也不重复报。
      if (migrated) await persistMigratedData(data).catch(() => {})
    } catch (error) {
      state.dbError.value = error.message || String(error)
      // 抛给 initStore 的 catch 去处理（清缓存、允许重试）
      throw error
    } finally {
      state.loading.value = false
    }
  }

  /**
   * 开启静态加密（ADR-013）：生成 vault + DEK，敏感集合随下一次落盘转为密文。
   * 一次 flushNow = 一次 save = 一个 IDB readwrite 事务，vault 与密文原子落盘。
 * @param {any} passphrase
   */
  async function enableDataEncryption(passphrase) {
    const { vault, key } = await createStaticVault(passphrase)
    persistence.setEncryptionSession(vault, key)
    refs.cryptoVault.value = vault
    for (const part of [...STATIC_SENSITIVE_COLLECTIONS, 'cryptoVault']) markDirty(part)
    try {
      await flushNow({ strict: true })
    } catch (err) {
      // 失败回滚：不留"有 vault 无密文 / 有密文无 vault"的半迁移状态。
      refs.cryptoVault.value = {}
      persistence.setEncryptionSession(null)
      throw err
    }
    return { ok: true }
  }

  /** 关闭静态加密：清除会话后，敏感集合随下一次落盘重新写回明文。 */
  async function disableDataEncryption() {
    persistence.setEncryptionSession(null)
    refs.cryptoVault.value = {}
    for (const part of [...STATIC_SENSITIVE_COLLECTIONS, 'cryptoVault']) markDirty(part)
    await flushNow({ strict: true })
    return { ok: true }
  }

  /**
   * 忘记口令时的「重置加密」（ADR-014 §2）：无法解开 DEK → 受保护集合的密文
   * 等同不可读，按明示后果**清空**；删 vault、回到未加密状态。
   * 调用方必须先做 danger 确认（清空范围必须让用户看见）。
   */
  async function resetDataEncryption() {
    persistence.setEncryptionSession(null)
    refs.cryptoVault.value = {}
    for (const part of STATIC_SENSITIVE_COLLECTIONS) {
      if (Array.isArray(refs[part]?.value)) refs[part].value = []
      else if (refs[part]?.value) refs[part].value = []
    }
    for (const part of [...STATIC_SENSITIVE_COLLECTIONS, 'cryptoVault']) markDirty(part)
    await flushNow({ strict: true })
    return { ok: true }
  }

  /**
   * 改口令：重包裹 DEK（不重加密数据），新 vault 落盘。
   * @param {string} newPassphrase
   */
  async function changeDataPassphrase(newPassphrase) {
    const next = await persistence.rewrapStaticEncryption(newPassphrase)
    refs.cryptoVault.value = next
    markDirty('cryptoVault')
    await flushNow({ strict: true })
    return { ok: true }
  }

  /** 只验证口令（关闭加密前的二次确认），不改会话状态。
   * @param {any} passphrase
   */
  async function verifyDataPassphrase(passphrase) {
    await persistence.verifyStaticPassphrase(passphrase)
    return { ok: true }
  }

  /**
   * 解锁本机加密数据：验口令 → 取回明文 → 补做迁移 → 装进 refs → 就绪。
   * @param {string} passphrase
   */
  async function unlockDataEncryption(passphrase) {
    let data = await persistence.unlockStaticEncryption(passphrase)
    let migrated = false
    if (data) {
      const r = await migrateLoadedData(data, { backup: snapshotBeforeMigration })
      const result = /** @type {any} */ ({ ...r })
      delete result.data
      state.migrationResult.value = { ...result, at: Date.now() }
      if (r.ok) {
        data = r.data
        migrated = r.changed
      }
    }
    applyLoadedRefs(data)
    refs.students.value = sortStudentsByNo(refs.students.value)
    refs.alumni.value = sortStudentsByNo(refs.alumni.value)
    state.cryptoLocked.value = false
    state.dbReady.value = true
    if (migrated) await persistMigratedData(data).catch(() => {})
    return { ok: true }
  }

  /**
   * 立即保存（用于 beforeunload / visibilitychange）
   * @returns {Promise<void>}
   */
  function saveNow() {
    // F1：关窗前这次强制把降级副本也落一份 —— 平时副本 60s 才同步一次，
    // 不强制的话"关掉再打开"窗口里改的东西在副本里可能还停在 59 秒前。
    return flushNow({ forceLs: true })
  }


  /**
   * 恢复出厂：作废在途写入、清挂起定时器、关连接、删库、清降级副本。
   * @param {{clearAll?:boolean}} [options]
   */
  async function destroyStorage({ clearAll = false } = {}) {
    persistence.invalidate()
    pendingParts.clear()
    clearTimeout(flushTimer)
    clearTimeout(studentFlushTimer)
    flushTimer = null
    studentFlushTimer = null
    await persistence.destroyStorage({ clearAll })
  }

  function retryMigration() {
    _initPromise = null
    return initStore()
  }

  return {
    markDirty, markRestored, flushNow, initStore, saveNow, destroyStorage, retryMigration, canonicalPart,
    enableDataEncryption, disableDataEncryption, changeDataPassphrase, verifyDataPassphrase, unlockDataEncryption, resetDataEncryption
  }
}
