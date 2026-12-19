/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 演示数据的轻量状态。
 *
 * `demo.js` 承载约 1500 行生成器、自检和学校/人员常量，首页却只需要回答一个问题：
 * “库里现在还有没有 source=demo 的记录？”。首页若静态导入生成器，即使用户不生成
 * 演示数据，也要先下载、解析这些代码。集合划分与标记判断放这里，生成/清理动作再
 * 由用户点击时动态加载 `demo.js`。
 */

/**
 * 「生成示例数据」会赋值 / 清空的集合清单。
 *
 * 首页那个按钮的确认框写的是**“将清空现有数据”**，而这里以前只覆盖了它会赋值的
 * 那 26 个集合 —— 其余原样留着。其中 `alumni` 最坑：旧往届生留在库里，
 * `store.studentByName` 先查在读再查往届，于是**跨模块的姓名解析会被这份残留命中**
 * （考勤、成绩、宿舍、档案抽屉都按姓名找人），生成完示例数据看到的是两批人的混合结果。
 * 另外几项（政策文件 / 信息采集 / 操作日志 / AI 对话 / 自定义字段 / 座位表 /
 * 毕业生就业）属于“列表看着是空壳、点进去还有旧内容”。
 *
 * 两张表是 `backup.js` 的全量集合定义（BACKUP_COLLECTIONS + BACKUP_OBJECTS）的一个**划分**，
 * tests/demo.test.js 直接断言这个划分成立 —— 以后新增集合时会立刻红，
 * 而不是又一次静默地漏掉一个。`settings` 不在划分里：示例数据是**合并**进去的，
 * 主题/隐私开关/备份目录这些是用户偏好，不该被“生成示例数据”重置掉。
 */
export const DEMO_GENERATED_COLLECTIONS = [
  'students', 'tasks', 'talks', 'attendance', 'dorm', 'leave', 'pcontact', 'stay',
  'discipline', 'node', 'focus', 'psych', 'warnhelp', 'courses', 'scores', 'zongce', 'timetable',
  'honor', 'finance', 'comp', 'comp_awards', 'comp_works', 'org', 'party', 'meeting', 'safety',
  // DM-4：辅导员端空壳模块补齐——这些集合由生成器赋值，不再只清空。
  'graduate', 'alumni', 'policy', 'feedSources', 'feedItems',
  'workSummaries', 'reviewRounds', 'partyMeetings', 'attachments'
]
export const DEMO_CLEARED_COLLECTIONS = [
  'logs', 'conversations', 'drafts',
  // 班务公开与任务收集属于“用户自己往里写”的内容，生成示例数据时只清空、不造样例。
  'announcements', 'taskCollections', 'taskSubmissions', 'applications', 'applicationSteps',
  // Q-5：专业成绩池是导入数据，生成演示时一并清掉（演示班只体验本班）。
  'majorScores',
  // 专业综测池同理：跨班综测成绩是导入数据，演示时不伪造。
  'majorZongce',
  // 上传材料是用户文件的原样快照，演示数据不伪造、也不保留旧材料。
  'materials',
  // 综测申报周期/配置/学生申报是用户自己写的业务数据，生成示例数据时只清空。
  'zongcePeriods', 'zongceConfigs', 'zongceDeclarations'
]
export const DEMO_GENERATED_OBJECTS = ['settings', 'seatPlan']
export const DEMO_CLEARED_OBJECTS = ['custom', 'syncState', 'cryptoVault'] // cryptoVault：演示工作区不带数据加密信封

// 只在测试与自检里用得到，导出是为了让“划分成立”这件事可被断言
export const DEMO_COLLECTION_PARTITION = {
  generatedCollections: DEMO_GENERATED_COLLECTIONS,
  clearedCollections: DEMO_CLEARED_COLLECTIONS,
  generatedObjects: DEMO_GENERATED_OBJECTS,
  clearedObjects: DEMO_CLEARED_OBJECTS
}

export const DEMO_ALL_COLLECTIONS = [
  ...DEMO_GENERATED_COLLECTIONS,
  ...DEMO_CLEARED_COLLECTIONS
]

/**
 * 记录是不是示例数据（「生成示例数据」给每条记录打的那个标记）。
 * @param {unknown} r 任意集合记录
 */
export function isDemoRecord(r) {
  return !!r && typeof r === 'object'
    && /** @type {Record<string, unknown>} */ (r).source === 'demo'
}

/**
 * 库里现在还有没有示例数据 —— 首页的那条常驻提示按它显示。
 * @param {Record<string, unknown> | null | undefined} store Pinia store 的最小结构
 */
export function hasDemoData(store) {
  if (!store || typeof store !== 'object') return false
  return DEMO_ALL_COLLECTIONS.some(key => {
    const arr = store[key]
    return Array.isArray(arr) && arr.some(isDemoRecord)
  })
}
