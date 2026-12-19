/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


import { defineStore } from 'pinia'
import { computed } from 'vue'
import { createPersistence } from './persistence/store'
import { createRecordSlices } from './slices/records'
import { createStudentSlice } from './slices/students'
import { createSystemSlice } from './slices/system'
import { createSnapshot } from './snapshot'
import { createLifecycle } from './lifecycle'
import { createActions } from './actions'
import { createMutationService } from './mutation'
import { PRODUCT_CAPABILITIES } from '../features/productContext'
import { useTierStore } from '../features/tierStore'
import { viewerRole } from '../features/accessControl'
import { cadreSession } from '../apps/cadre/cadreSession'
import { useCadreIdentity } from '../apps/cadre/cadreIdentity'

/** @type {any} */
let persistenceRef = null

/**
 * 全局应用状态
 * 参考辅导员平台 DB 容器 + 矿山智工 appStore
 */
export const useAppStore = defineStore('app', () => {
  const {
    students, attendance, dorm, leave, pcontact, stay, discipline,
    warnhelp, courses, scores, zongce, timetable, finance, honor, comp, compAwards, compWorks,
    party, org, focus, psych, meeting, safety, tasks, taskCollections, taskSubmissions,
    announcements, applications, applicationSteps, talks, node,
    graduate, alumni, policy, feedSources, feedItems, workSummaries, attachments,
    reviewRounds, partyMeetings, majorScores, majorZongce, materials,
    zongcePeriods, zongceConfigs, zongceDeclarations
  } = createRecordSlices()

  const {
    settings, custom, seatPlan, cryptoVault, logs, syncState, conversations, drafts,
    profileRequest, profileSection, globalProfileId, classFocus,
    dbReady, dbError, saveError, storageDegraded, cryptoLocked, migrationResult, loading, dataRevision
  } = createSystemSlice()

  const migrationError = computed(() => {
    const r = /** @type {any} */ (migrationResult.value)
    return r && r.ok === false ? r.error || '' : ''
  })

  const SNAPSHOT_REFS = {
    students, attendance, dorm, leave, pcontact, stay, discipline, warnhelp,
    courses, scores, zongce, timetable, finance, honor, comp,
    comp_awards: compAwards, comp_works: compWorks,
    party, org, focus, psych, meeting, safety, tasks, taskCollections, taskSubmissions,
    announcements, applications, applicationSteps, talks, node,
    graduate, alumni, policy, feedSources, feedItems,
    settings, custom, seatPlan, cryptoVault, logs, syncState, conversations, drafts, workSummaries, attachments,
    reviewRounds, partyMeetings, majorScores, majorZongce, materials,
    zongcePeriods, zongceConfigs, zongceDeclarations
  }

  /** @type {any} */
  let lifecycle = null
  const { getSnapshot, restoreFromSnapshot } = createSnapshot({
    refs: SNAPSHOT_REFS,
    flushNow: (/** @type {any[]} */ ...args) => lifecycle.flushNow(...args),
    markRestored: (/** @type {any} */ parts) => lifecycle.markRestored(parts)
  })

  const persistence = createPersistence({
    getSnapshot,
    setStorageDegraded: (/** @type {any} */ v) => { storageDegraded.value = v }
  })
  persistenceRef = persistence

  lifecycle = createLifecycle({
    refs: SNAPSHOT_REFS,
    persistence,
    getSnapshot,
    state: { dbReady, dbError, saveError, cryptoLocked, migrationResult, loading, dataRevision }
  })
  const {
    markDirty, flushNow, initStore, saveNow, destroyStorage, retryMigration, canonicalPart,
    enableDataEncryption, disableDataEncryption, changeDataPassphrase, verifyDataPassphrase, unlockDataEncryption, resetDataEncryption
  } = lifecycle

  const studentSlice = createStudentSlice({ students, alumni, markDirty })
  const { studentNames, classList } = studentSlice

  const DATA_REFS = /** @type {Record<string, any>} */ (SNAPSHOT_REFS)

  /** @type {any} */
  let mutations = null
  const {
    restoreDeleted, restoreImport, restoreImportBatch, restoreMerge, restoreBatchDelete, restoreBatchEntry, addLog
  } = createActions({
    logs,
    settings,
    students,
    dataRefs: DATA_REFS,
    canonicalPart,
    markDirty,
    getMutations: () => mutations,
    getSyncState: () => syncState.value
  })
  const tierStore = useTierStore()
  // L-7：设备可写判定——只对班委成员设备生效（cadreIdentity 的 devices/members）。
  // 单机 / 辅导员端没有这份台账，返回 true 不影响既有行为。
  const cadreIdentity = useCadreIdentity({ settings, markDirty: () => markDirty('settings') })
  mutations = createMutationService({
    getCollection(name) {
      const target = DATA_REFS[canonicalPart(name)]
      return target && Array.isArray(target.value) ? target.value : undefined
    },
    markDirty,
    actor: () => settings.value?.userName || settings.value?.counselor || '本机用户',
    role: () => PRODUCT_CAPABILITIES.edition,
    deviceId: () => tierStore.trialInfo?.deviceId || 'local-browser',
    onAudit: entry => addLog(entry),
    getSyncState: () => syncState.value,
    onSyncDirty: () => markDirty('syncState'),
    // L-7：被撤销/离任的设备写入时被拒；无 deviceId 的本地操作不受影响。
    canDeviceWrite: (deviceId) => {
      const devices = cadreIdentity.devices.value || []
      if (!devices.some((/** @type {any} */ d) => d && d.id === deviceId)) return true
      return cadreIdentity.canWrite(deviceId)
    },
    // 写权限闸门：普通浏览身份（学号进入）整站只读；这些例外都必须**归属本人**：
    //   · 综测「本人材料」—— 按 studentName 反查学生档案比对学号；
    //   · 任务收集提交（B2-2）—— 记录上的 studentNo 必须等于登录学号；
    //   · 申请审批（B2-3）—— 只能提交/撤回本人的申请；时间线节点只允许本人写「撤回」，
    //     否则学生就能伪造一条「初审通过」的记录。
    canWrite: (input) => {
      const role = viewerRole()
      if (role !== 'student') return true
      const collection = String(input?.collection || '')
      const selfNo = String(cadreSession.value?.studentNo || '')
      if (collection === 'taskSubmissions') {
        const no = String(input?.record?.studentNo || input?.patch?.studentNo || '')
        return !!no && no === selfNo
      }
      if (collection === 'applications' || collection === 'applicationSteps') {
        const no = String(input?.record?.studentNo || input?.patch?.studentNo || '')
        if (!no || no !== selfNo) return false
        if (collection === 'applicationSteps') {
          return String(input?.record?.action || '') === 'withdraw'
        }
        return true
      }
      if (collection !== 'zongce' && collection !== 'zongceDeclarations') return false
      const name = String(input?.record?.studentName || input?.patch?.studentName || '')
      const student = studentSlice.studentByName(name)
      return !!student &&
        String(student.studentNo || '') === selfNo
    }
  })

  return {
    // 数据
    students, attendance, dorm, leave, pcontact, stay, discipline,
    warnhelp, courses, scores, zongce, timetable, finance, honor, comp, compAwards, compWorks,
    party, org, focus, psych, meeting, safety,
    tasks, taskCollections, taskSubmissions, announcements, applications, applicationSteps, talks, node,
    graduate, alumni, policy, feedSources, feedItems,
    settings, custom, seatPlan, cryptoVault, logs, syncState, conversations, drafts, workSummaries,
    attachments, reviewRounds, partyMeetings, majorScores, majorZongce, materials,
    zongcePeriods, zongceConfigs, zongceDeclarations,
    // 别名
    comp_awards: compAwards,
    comp_works: compWorks,
    // 状态
    dbReady, dbError, saveError, storageDegraded, cryptoLocked, migrationError, migrationResult, loading,
    dataRevision,
    profileRequest,
    profileSection,
    globalProfileId,
    classFocus,
    // 派生
    classList,
    studentNames,
    // 方法
    markDirty, flushNow, saveNow, initStore, retryMigration,
    enableDataEncryption, disableDataEncryption, changeDataPassphrase, verifyDataPassphrase, unlockDataEncryption, resetDataEncryption,
    getSnapshot, restoreFromSnapshot, addLog, mutations, restoreDeleted, restoreImport, restoreImportBatch, restoreMerge, restoreBatchDelete, restoreBatchEntry, destroyStorage,

    studentLabel: studentSlice.studentLabel,
    studentByName: studentSlice.studentByName,
    studentByNo: studentSlice.studentByNo,
    studentByIdentity: studentSlice.studentByIdentity,
    classOf: studentSlice.classOf,
    genderOf: studentSlice.genderOf,
    /**
     * 跨页面打开学生档案：其他模块点击学生姓名时调用，
     * 学生档案页 watch 到 profileRequest 后自动打开对应档案抽屉。
     * @param {any} studentId
     */
    requestProfile(studentId) {
      profileRequest.value = /** @type {any} */ ({ id: studentId, at: Date.now() })
    },
    /**
     * 跨页请求「看这个班的学生」（首页「我的班级」卡片）。
     *
     * 发完信号自己 push('/students') 是调用方的事 —— store 不认识路由。
     * `at` 不是给消费方用的，是让**同一个班连点两次**也能触发 watch
     * （对象换了引用），否则第二次点等于没反应。
     * @param {any} className
     */
    requestClassFocus(className) {
      classFocus.value = /** @type {any} */ (className ? { className, at: Date.now() } : null)
    },
    /**
     * 全局档案请求：由 App.vue 顶层 watch 消费并打开全局全息档案抽屉。
     * 比 requestProfile 更稳——不依赖目标页组件是否已挂载/缓存的时序。
     *
     * @param {string} studentId
     * @param {string} [section] 打开后直接定位到哪个栏目（批次一 1C）。
     *   走的是既有的 `profileSection` 通路（"动态行点进去跳到那个页签"用的就是它），
     *   这里不另立一个字段 —— 抽屉里两套"跳到某页签"的机制必然有一套先过时。
     *   抽屉**已经开着**时同样有效：抽屉那边 watch 了 profileSection 本身，见其注释。
     */
    openGlobalProfile(studentId, section) {
      if (section) profileSection.value = section
      globalProfileId.value = studentId
    },

    graduateStudents: studentSlice.graduateStudents
  }
})

/**
 * 测试钩子：影子库是 persistence 闭包里的状态，用例之间需要重置。
 * 生产代码不调用。
 */
export function _testResetPersistenceState() {
  if (persistenceRef) persistenceRef.resetState()
}
