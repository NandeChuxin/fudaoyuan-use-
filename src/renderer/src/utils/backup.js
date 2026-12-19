/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


/**
 * 备份与恢复 —— 单一数据源
 *
 * 收敛前存在两个独立实现（Settings.vue 的 exportData/importData 与
 * Backup.vue 的 buildPayload/applyImportData），造成两个真实缺陷：
 *
 *   1. 字段集不一致 —— 设置页缺 zongce / custom / seatPlan / logs / conversations，
 *      从设置页导出再导入会**静默丢字段**。
 *   2. 导入只改内存不落盘 —— 两条路径都是 `store[key] = data[key]`，从不触发
 *      markDirty，而 flushNow() 在 pendingParts 为空时直接返回，
 *      于是提示"导入成功"、重启后数据全丢。
 *
 * 现在导出/导入/校验/落盘全部走这里，两个页面只负责选文件与提示。
 */

import { exportPhotoBucket } from './photoStore'
import { bootstrapCourses } from './courseMigration'
import { collectLocalPreferences, applyLocalPreferences } from './localPreferences'

export const BACKUP_VERSION = '1.0.0'

/**
 * 备份**数据结构**版本，与 BACKUP_VERSION（应用版本号）是两回事。
 *
 * 应用版本每次发版都变，但备份结构可能几个月不动 —— 拿它做迁移判断会天天误报。
 * 这里只在集合增删、字段改名这类"旧文件读进来会错"的时候 +1，
 * 并在 SCHEMA_MIGRATIONS 里补一条升级函数。
 *
 * v1 → v2：补 timetable / comp_works / alumni 三个集合，
 *          并把两个驼峰键名搬回下划线（见 SCHEMA_MIGRATIONS[1]）。
 * v2 → v3：删掉已撤栏目的 material / learning 两个集合
 *          （见 SCHEMA_MIGRATIONS[2]）。
 * v3 → v4：新增 courses 课程主数据，并从旧成绩/课表生成课程、回填成绩关联。
 * v4 → v5：新增 syncState 独立变更流水与 outbox；旧库补空结构，不改业务数据。
 * v5 → v6：新增 attachments 记录材料元数据（文件二进制在 userData/attachments）。
 * v6 → v7：新增 reviewRounds 班级评议批次与 partyMeetings 党团会议事件。
 * v7 → v8：荣誉记录区分个人/班级，旧荣誉补 subjectType=personal。
 * v8 → v9：评议批次补 reviewType/participants/decision 相关字段，并按其
 *          roundId 从荣誉/资助记录回填参与学生快照（无 studentId 标 identityPending）。
 * v9 → v10：新增 materials 上传材料原样快照（字段名/列顺序/行内容不改，不走业务字段映射）。
 */
export const SCHEMA_VERSION = 10

/**
 * 集合的中文名 —— 只此一份。
 *
 * 导入前的"这份备份没有 X/Y/Z"报告要逐项点名，设置页的数据统计也要显示中文，
 * 两边各写一份就会漂移（正是本文件开头写的"两个独立实现"老毛病）。
 * 表里没有的键由 labelOf() 退回键名本身，不会显示成 undefined。
 */
export const COLLECTION_LABELS = {
  students: '学生档案', attendance: '考勤记录', dorm: '宿舍管理', leave: '假期动向',
  pcontact: '家长联系', stay: '校外住宿', discipline: '记过处分', warnhelp: '学业预警',
  courses: '课程', scores: '成绩记录', zongce: '综合测评', timetable: '课表', finance: '家庭困难',
  honor: '评优榜样', comp: '科创竞赛', comp_awards: '竞赛获奖', comp_works: '科创成果',
  party: '党团发展', org: '班团组织', focus: '重点学生', psych: '心理摸排',
  meeting: '主题班会', safety: '安全事件', alumni: '往届毕业生', tasks: '工作任务',
  announcements: '班级公告',
  applications: '学生申请', applicationSteps: '申请审批时间线',
  taskCollections: '任务收集', taskSubmissions: '任务提交',
  talks: '谈话记录', node: '日程表', graduate: '毕业生就业', policy: '政策文件',
  feedSources: '信息采集源', feedItems: '采集到的新条目', logs: '操作日志', conversations: 'AI 对话记录',
  drafts: 'AI 写入草稿', workSummaries: '工作总结',
  settings: '系统设置', custom: '自定义字段', seatPlan: '座位表',
  syncState: '本机变更流水', attachments: '记录材料',
  reviewRounds: '班级评议批次', partyMeetings: '党团会议记录', photos: '学生照片', majorScores: '专业成绩', majorZongce: '专业综测成绩', materials: '上传材料', cryptoVault: '数据加密信封',
  zongcePeriods: '综测申报周期', zongceConfigs: '综测规则配置', zongceDeclarations: '综测学生申报'
}

/** 取中文名，表里没有就退回键名
 * @param {any} key
 */
export function labelOf(key) {
  return (/** @type {Record<string, string>} */ (COLLECTION_LABELS))[key] || key
}

/** 数组型集合字段。顺序即导出顺序，也是导入时的还原顺序。 */
export const BACKUP_COLLECTIONS = [
  'students', 'attendance', 'dorm', 'leave', 'pcontact', 'stay', 'discipline',
  'warnhelp', 'courses', 'scores', 'zongce', 'timetable', 'finance', 'honor', 'comp', 'comp_awards',
  'party', 'org', 'focus', 'psych', 'meeting', 'safety', 'comp_works', 'alumni',
  'tasks', 'taskCollections', 'taskSubmissions', 'announcements', 'applications', 'applicationSteps',
  'talks', 'node',
  'graduate', 'policy', 'feedSources', 'feedItems',
  'logs', 'conversations', 'drafts', 'workSummaries', 'attachments', 'reviewRounds', 'partyMeetings', 'majorScores', 'majorZongce', 'materials',
  'zongcePeriods', 'zongceConfigs', 'zongceDeclarations'
]

/** 对象型字段 */
// ADR-014：cryptoVault（口令包裹的 DEK 信封）随完整备份走——无口令不可读，换机恢复才能回到加密态。
export const BACKUP_OBJECTS = ['settings', 'custom', 'seatPlan', 'syncState', 'cryptoVault']

/**
 * 「库里到底有没有用户录进去的东西」—— 判断时只看这些集合。
 *
 * 排除 logs / conversations / drafts：这三种是**使用痕迹**，不是数据。
 * 一个刚打开过的空应用也会有操作日志，跟 AI 聊过几句也可能一条学生档案都没有。
 *
 * 两处判断共用这一份清单，就不会出现"备份觉得有、检测觉得没有"这种自相矛盾：
 *   · 自动备份的**空库守卫**（backupFlow.autoBackupFlow，批次六 · 8b）；
 *   · 旧数据检测的**要不要出声**（recoveryFlow.scanForRecovery）。
 * 前者怕的是拿一份空 payload 覆盖掉唯一的真数据，后者怕的是在最该救人的时候不出声。
 */
export const DATA_COLLECTIONS = BACKUP_COLLECTIONS.filter(
  k => !['logs', 'conversations', 'drafts'].includes(k)
)

/**
 * 这份数据里有没有用户真正录进去的东西。
 *
 * 入参是一份**数据对象**（store.getSnapshot() 或 buildBackupPayload 的产物），
 * 不是 store 本身 —— 主进程将来的调用方、单元测试都能直接用它，不必造一个 store。
 */
/** @param {any} data */
export function hasAnyRows(data) {
  if (!data || typeof data !== 'object') return false
  return DATA_COLLECTIONS.some(k => Array.isArray(data[k]) && data[k].length > 0)
}

/* ─────────────────── 自动备份的状态（F5） ─────────────────── */

/**
 * 读 settings 得出"自动备份现在是什么状态"。
 *
 * 首页卡片、设置页状态行、单元测试共用这一份判定 —— 三处各写一遍比较逻辑，
 * 迟早会出现"首页说失败、设置页说正常"这种自相矛盾的界面，而用户只会更困惑。
 *
 * 关键在 `failing` 的定义**不是**"有过失败"，而是**失败晚于最后一次成功**：
 * 一年前失败过一次、后来修好了，不该永远挂着红字；
 * 反过来，用户手动导出了一个文件成功，也不代表自动备份写进得去那个目录 ——
 * 那种情况下 lastBackupAt 是手动导出写的，但 lastBackupFailedAt 更晚，依然算失败。
 *
 * @param {any} settings - store.settings
 * @returns {{ everSucceeded: boolean, lastBackupAt: string, failing: boolean, lastBackupFailedAt: string, error: string }}
 */
export function backupStateOf(settings) {
  const lastBackupAt = String(settings?.lastBackupAt || '')
  const lastBackupFailedAt = String(settings?.lastBackupFailedAt || '')
  const error = String(settings?.lastBackupError || '')

  const okMs = new Date(lastBackupAt).getTime()
  const failMs = new Date(lastBackupFailedAt).getTime()
  const everSucceeded = Number.isFinite(okMs)
  const failing = Number.isFinite(failMs) && (!everSucceeded || failMs > okMs)

  return { everSucceeded, lastBackupAt, failing, lastBackupFailedAt, error }
}

/**
 * 记一次自动备份失败，返回**新的** settings（不改原对象）。
 * 返回新对象而不是就地赋值，是为了在单测里可以直接比对，不用起一个 store。
 */
/**
 * @param {any} settings
 * @param {any} error
 */
export function withBackupFailure(settings, error) {
  return {
    ...settings,
    lastBackupError: String(error || '未知原因'),
    lastBackupFailedAt: new Date().toISOString()
  }
}

/**
 * 自动备份成功后清掉失败痕迹，返回新的 settings。
 * 只由**自动备份自己的成功**调用：手动导出成功不代表那个目录能写。
 */
/** @param {any} settings */
export function withoutBackupFailure(settings) {
  if (!settings || (!settings.lastBackupError && !settings.lastBackupFailedAt)) return settings
  const next = { ...settings }
  delete next.lastBackupError
  delete next.lastBackupFailedAt
  return next
}

/**
 * 构建完整备份包（字段集取并集，不再有"设置页会丢字段"的问题）
 *
 * **返回值必须是"纯数据"**，最后那一趟 JSON 往返不是多余的：
 * `store[key]` 拿到的是 Vue 的响应式代理（reactive Proxy），而 Electron 的
 * IPC 走结构化克隆，**代理对象克隆不了** —— 送过去直接抛
 * "An object could not be cloned."。
 *
 * 这个错误此前一直躲着：`backup:autoExport` 的调用方（App.vue）catch 是空的，
 * 于是"自动备份从第一天起就没成功过"在界面上零痕迹（A9 的病根）；
 * 而「导出全部数据」走的是同一条路，异常直接冒到 `exportData()` 的返回值上，
 * 连一句提示都没有 —— 桌面上点这个按钮，连保存对话框都不会弹。
 * （「导出加密备份」反而是好的：加密之后 payload 已经变成字符串了。）
 *
 * 用 JSON 往返而不是递归 toRaw：这个对象**本来就是一份 JSON 文档**
 * （写进 .json 文件、导入时再 parse 回来），JSON 往返不会损失任何会被保存的东西，
 * 而手写递归解包要处理 Map/Set/嵌套代理/循环引用，是给自己挖坑。
 *
 * @param {any} store - useAppStore() 实例
 */
export function buildBackupPayload(store) {
  const payload = /** @type {Record<string, any>} */ ({
    version: BACKUP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString()
  })
  for (const key of BACKUP_COLLECTIONS) {
    payload[key] = store[key] ?? []
  }
  for (const key of BACKUP_OBJECTS) {
    payload[key] = store[key] ?? {}
  }
  // 照片不在 store 里，而在独立桶 wb:photos（见 utils/photoStore.js）。
  // 不带上它，导出的备份换台机器就只剩一堆没有头像的档案，而导入报告也不会提
  // （评审 0.3）。代价是备份会变大（每张约 15~25KB），这是「不丢照片」的必要成本。
  payload.photos = exportPhotoBucket()
  // 主题、AI 回答长度、侧栏折叠、表格列宽、筛选预设、编辑器模板、草稿等
  // 纯 localStorage 偏好也属于“换机带走”的一部分。
  payload.localPreferences = collectLocalPreferences()
  return JSON.parse(JSON.stringify(payload))
}

/**
 * 各版本的数据结构升级函数。键是**来源版本**，函数把它升到 +1。
 *
 * 迁移只做"旧键名/旧结构搬新位置"这类**形状**调整，绝不替用户填数据。
 * 备份里没有的集合就是没有 —— 按 D9（整体替换 + 导入前明确报告）如实告诉用户
 * "导入后这一栏会被清空"，而不是偷偷补一个空数组装作无事发生。
 *
 * 导出是给 `utils/dataMigration.js` 用的（批次五 · 7c）：启动时迁移**库里**的
 * 数据，用的是这同一张表、同一个 `SCHEMA_VERSION`。两份形状、两套版本号是本项目
 * 反复踩过的坑，所以宁可把它 export 出去，也不在那边另写一张。
 * 每个 up 必须**幂等**（见 dataMigration.js 的契约②）。
 */
/** @type {Record<number, (data: any) => any>} */
export const SCHEMA_MIGRATIONS = {
  1: (data) => {
    const next = { ...data }
    // 早期导出代码直接把 store 上的属性名写进了文件，于是这两个集合是驼峰
    // （compAwards / compWorks），而库里、以及现在的导出都叫 comp_awards / comp_works。
    // 不搬的话，一份 v1 备份导入后会"看不见"这两个集合：
    // 报告里会平白多出两条"将被清空"，而用户明明导出过这些数据。
    for (const [from, to] of [['compAwards', 'comp_awards'], ['compWorks', 'comp_works']]) {
      if (next[to] === undefined && Array.isArray(next[from])) next[to] = next[from]
      delete next[from]
    }
    return next
  },
  2: (data) => {
    // 「工作素材」「学习助手」两个栏目撤了（2026-10-06），集合一并删除。
    // 这里**只删键、不搬数据**：栏目都没了，留着两份没人能打开的数据只会让
    // 老用户在"数据统计"里看到两个永远为空的栏目名。删除是幂等的 ——
    // 键不在时 delete 也不报错，重复跑迁移结果一致（dataMigration.js 契约②）。
    const next = { ...data }
    delete next.material
    delete next.learning
    return next
  },
  3: (data) => {
    // v4：课程主数据。只补结构与关联，旧分数、考试名称、日期和备注原样保留。
    return bootstrapCourses(data)
  },
  4: (data) => {
    // v5：同步流水与用户可见日志分开保存。旧库没有这份结构时只补空容器，
    // 不尝试从可能已被裁掉的 logs 反推历史操作。
    const next = { ...data }
    if (!next.syncState || typeof next.syncState !== 'object' || Array.isArray(next.syncState)) {
      next.syncState = { schemaVersion: 1, changes: [], outbox: [], batches: [] }
    }
    return next
  },
  5: (data) => {
    // v6：记录材料元数据。旧库没有这个集合；只补空数组，不替用户造数据。
    // 文件二进制在 userData/attachments，由完整备份 ZIP 负责；JSON 备份只带元数据。
    const next = { ...data }
    if (!Array.isArray(next.attachments)) next.attachments = []
    return next
  },
  6: (data) => {
    // v7：班级评议批次与党团会议事件。旧库只补空数组。
    const next = { ...data }
    if (!Array.isArray(next.reviewRounds)) next.reviewRounds = []
    if (!Array.isArray(next.partyMeetings)) next.partyMeetings = []
    return next
  },
  7: (data) => {
    // v8：旧荣誉没有 subjectType，按个人荣誉处理；班级荣誉由 v3 UI 写入。
    const next = { ...data }
    if (Array.isArray(next.honor)) {
      next.honor = next.honor.map((/** @type {any} */ r) => {
        if (!r || typeof r !== 'object' || r.subjectType) return r
        return { ...r, subjectType: 'personal' }
      })
    }
    return next
  },
  8: (data) => {
    // v9：评议批次的数据模型补全（§8.2）。participants 从已关联的荣誉/资助
    // 记录回填为「参加」快照；没有 studentId 的记录不按姓名静默合并，标
    // identityPending 进「待确认学生」。旧 module 字段保留，只映射出 reviewType。
    const next = { ...data }
    if (Array.isArray(next.reviewRounds)) {
      const honor = Array.isArray(next.honor) ? next.honor : []
      const finance = Array.isArray(next.finance) ? next.finance : []
      next.reviewRounds = next.reviewRounds.map((/** @type {any} */ round) => {
        if (!round || typeof round !== 'object') return round
        const reviewType = String(round.reviewType || (round.module === 'finance' ? '资助' : '评优'))
        const participants = Array.isArray(round.participants)
          ? round.participants
          : backfillParticipants(round.id, [...honor, ...finance])
        return {
          ...round,
          reviewType,
          participants,
          resultSummary: String(round.resultSummary || ''),
          publicityDate: String(round.publicityDate || ''),
          reviewedAt: round.reviewedAt || null,
          archivedAt: round.archivedAt || null,
          deletedAt: round.deletedAt || null,
          deletedReason: String(round.deletedReason || ''),
          copiedFromRoundId: round.copiedFromRoundId || null,
          updatedBy: round.updatedBy || null
        }
      })
    }
    return next
  },
  9: (data) => {
    // v10：上传材料原样快照。旧库只补空数组，不补模板/字段定义。
    const next = { ...data }
    if (!Array.isArray(next.materials)) next.materials = []
    return next
  }
}

/**
 * 评议批次参与学生回填（§8.2 存量迁移）。按 roundId 反查荣誉/资助记录：
 * 有 studentId 按学生去重；没有 studentId 时保留姓名快照并标 identityPending，
 * 绝不按姓名静默合并。幂等：同一批数据跑两次结果一致（重复 id 被去重）。
 *
 * @param {string} roundId
 * @param {Array<any>} records 已关联的荣誉/资助记录
 * @returns {Array<Record<string, any>>}
 */
export function backfillParticipants(roundId, records) {
  const seen = new Set()
  const out = []
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || r.roundId !== roundId) continue
    const studentId = String(r.studentId || '')
    const name = String(r.studentName || r.name || '').trim()
    const key = studentId || name
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push({
      studentId,
      studentNo: String(r.studentNo || ''),
      name,
      className: String(r.className || ''),
      status: '参加',
      decision: '',
      result: '',
      remark: '',
      ...(studentId ? {} : { identityPending: true })
    })
  }
  return out
}

/**
 * 把备份升到当前结构版本。
 *
 * schemaVersion 缺失按 1 处理（v1 之前没有这个字段）。
 * 比本机更新的版本（用户拿新版应用导出的文件，在本机旧版里导入）**不做降级**，
 * 只是照原样标记 —— 宁可让用户拿到数据，也不因为他换过更新的版本就拒之门外。
 *
 * @returns {{data: Object, fromVersion: number, steps: string[]}}
 */
/** @param {any} data */
export function migrateBackup(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { data, fromVersion: 0, steps: [] }
  }
  const fromVersion = Number(data.schemaVersion) || 1
  const steps = []
  let current = data
  let v = fromVersion
  while (v < SCHEMA_VERSION) {
    const up = SCHEMA_MIGRATIONS[v]
    if (!up) break
    current = up(current)
    steps.push(`v${v}→v${v + 1}`)
    v += 1
  }
  return {
    data: { ...current, schemaVersion: Math.max(v, fromVersion) },
    fromVersion,
    steps
  }
}

/**
 * 备份体检：**只读**，不修改任何数据。导入前的报告靠它出数。
 *
 * missingCollections / missingObjects 是这份备份里**根本没有**的集合。
 * 按 D9，导入是整体替换 —— 缺什么，用户导入后那一栏就空了，
 * 所以必须在动手前逐项点名，而不是等导完了他自己去发现。
 *
 * @returns {{stats: Object, total: number, missingCollections: string[],
 *            missingObjects: string[], missing: string[],
 *            photoCount?: number, fromVersion: number, futureVersion: boolean}}
 *   missing 是上面两份拼起来的完整名单（界面要的是「一份名单」，拼接只在这一处做）。
 */
/** @param {any} data */
export function analyzeBackup(data) {
  const d = (data && typeof data === 'object' && !Array.isArray(data)) ? data : {}
  /** @type {Record<string, number>} */
  const stats = {}
  let total = 0
  for (const key of BACKUP_COLLECTIONS) {
    const n = Array.isArray(d[key]) ? d[key].length : 0
    stats[key] = n
    total += n
  }
  const missingCollections = BACKUP_COLLECTIONS.filter(k => !Array.isArray(d[k]))
  const missingObjects = BACKUP_OBJECTS.filter(k => {
    const v = d[k]
    return !v || typeof v !== 'object' || Array.isArray(v)
  })
  const fromVersion = Number(d.schemaVersion) || 1
  return {
    stats,
    total,
    missingCollections,
    missingObjects,
    // 合并后的"导入后会空掉"清单。分开两份是为了能单独说清"集合缺了"和
    // "设置项缺了"，但报告要的是一份完整名单 —— 拼接放在这里做，
    // 免得散在界面层，哪天加了一类新字段就漏报。
    missing: [...missingCollections, ...missingObjects],
    // 照片是对象型字段，且不在 store 上（见 photoStore），所以单列一个计数：
    // 导入报告要据此说清「这份备份带没带照片」，而不是让用户导入完才发现头像没了。
    photoCount: Object.keys(
      (d.photos && typeof d.photos === 'object' && !Array.isArray(d.photos)) ? d.photos : {}
    ).length,
    fromVersion,
    futureVersion: fromVersion > SCHEMA_VERSION
  }
}

/**
 * 校验备份包形状。宽进严出：只要含至少一个可识别集合就接受，
 * 单个字段类型不对由 restoreFromSnapshot 逐个兜底成空数组/空对象。
 * @returns {{ok: boolean, error?: string}}
 */
/** @param {any} data */
export function validateBackup(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: '备份文件内容不是有效的对象' }
  }
  const recognized = BACKUP_COLLECTIONS.some(k => Array.isArray(data[k]))
    // v1 的两个旧驼峰键还没迁移时也要算可识别，否则一份合法旧备份会先被拒。
    || Array.isArray(data.compAwards)
    || Array.isArray(data.compWorks)
  if (!recognized) {
    return { ok: false, error: '备份文件中未找到任何可识别的数据集合' }
  }
  return { ok: true }
}

/**
 * 应用备份 —— 写入内存并**等待落盘完成**后才返回。
 * 调用方必须 await，否则重启后数据不会回来。
 *
 * 迁移放在校验之前：v1 文件的 camelCase 键要先搬成下划线，
 * 否则 validateBackup 可能认为"一个集合都没有"而误判为损坏文件。
 *
 * @returns {Promise<{ok: boolean, error?: string, stats: Object, migration: Object}>}
 */
/**
 * @param {any} store
 * @param {any} data
 */
export async function applyBackup(store, data) {
  // 先对原始文件做一次“是不是备份”的判断。迁移会补 courses=[]，如果只在
  // 迁移后判断，任何带 schemaVersion 的陌生对象都会被这门新课程“救活”。
  const original = validateBackup(data)
  if (!original.ok) {
    return { ok: false, error: original.error, stats: {}, migration: { data: null, fromVersion: 0, steps: [] } }
  }
  const migration = migrateBackup(data)
  const check = validateBackup(migration.data)
  if (!check.ok) {
    return { ok: false, error: check.error, stats: {}, migration }
  }

  const { stats } = analyzeBackup(migration.data)
  await store.restoreFromSnapshot(migration.data)
  // 界面偏好不在 store 里，必须单独写回；旧备份没有这一段就不动现有偏好。
  applyLocalPreferences((/** @type {any} */ (migration.data)).localPreferences)
  return { ok: true, stats, migration }
}
