import { describe, it, expect, beforeEach, vi } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { createPinia, setActivePinia } from 'pinia'

/**
 * D2 · 导入的"一键撤销"
 *
 * 导入学生名单本来只有半个安全网：导入前有 dry-run 确认框（"新增 12 条、
 * 更新 3 条，确定吗"），可一旦按下去就没退路了 —— 选错文件、表头串了列、
 * 拿了别的学期的名单，只能靠备份回退，而备份是"最近一次"，中间手动录的
 * 东西会跟着一起退。
 *
 * 三层护栏，与 B9 的删除撤销对齐：
 *   A. `mergeStudents({journal:true})` 真的留下台账（哪些是新加的 id、
 *      哪些记录被覆盖过、覆盖前是什么样），而且是**深拷贝**
 *   B. `undoImportMerge` 把一次导入整体回退干净 —— 字段级地还原，
 *      连"导入新填上的键"都删掉（留一个导入前不存在的空字段也算没撤干净）
 *   C. `store.restoreImport` 从日志上拿台账，回退 + 盖"已撤销"的戳
 *   D. 源码级：导入对话框落一条带 `undoImport` 的日志、结果页挂出撤销入口，
 *      日志页也接着同一个 store 入口
 *
 * 组件挂不了（仓库只有 node 环境，没有 jsdom），所以 D 是源码级的。
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
  ElMessageBox: { confirm: vi.fn() }
}))

const { mergeStudents, undoImportMerge } = await import('../src/renderer/src/utils/studentImport.js')
const { useAppStore } = await import('../src/renderer/src/stores/appStore.js')

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

// ─────────────────────── A · 导入时留下的台账 ───────────────────────

describe('A · mergeStudents({journal:true}) 留下可回退的台账', () => {
  it('新增的记 id、覆盖的记"导入前的样子"，跳过的两边都不记', () => {
    const students = [{ id: 's1', name: '张三', studentNo: '2024001', phone: '13800000000' }]
    const rows = [
      { studentNo: '2024001', name: '张三', phone: '13911111111' }, // 更新
      { studentNo: '2024002', name: '李四' },                        // 新增
      { name: '' }                                                   // 跳过（没姓名没学号）
    ]

    const stat = mergeStudents(students, rows, { journal: true })

    expect(stat).toMatchObject({ added: 1, updated: 1, skipped: 1 })
    expect(stat.undo.addedIds).toEqual([students[1].id])
    expect(stat.undo.updated).toHaveLength(1)
    expect(stat.undo.updated[0].id).toBe('s1')
    expect(stat.undo.updated[0].before).toEqual({
      id: 's1', name: '张三', studentNo: '2024001', phone: '13800000000'
    })
  })

  it('台账里是深拷贝：导入后再改那条记录，台账不受影响', () => {
    const students = [{ id: 's1', name: '张三', studentNo: '2024001', class: '计算机1班' }]
    const stat = mergeStudents(students, [{ studentNo: '2024001', name: '张三', class: '计算机2班' }], { journal: true })

    expect(stat.undo.updated[0].before.class).toBe('计算机1班')
    // 存引用的话，下面这一改会把台账一起改掉，撤销就回不到导入前
    students[0].class = '又改了一次'
    expect(stat.undo.updated[0].before.class).toBe('计算机1班')
  })

  it('不要台账时返回值里没有 undo 这个键（老形状不变）', () => {
    const stat = mergeStudents([], [{ studentNo: '1', name: '甲' }])
    expect(stat).toEqual({ added: 1, updated: 0, skipped: 0 })
    expect('undo' in stat).toBe(false)
  })

  it('dryRun 不发台账（试跑在副本上，记了也没有对应的落库）', () => {
    const students = [{ id: 's1', name: '张三', studentNo: '2024001' }]
    const stat = mergeStudents(students, [{ studentNo: '2024001', name: '张三' }], { dryRun: true, journal: true })
    expect(stat.undo).toBeUndefined()
  })
})

// ─────────────────────── B · 回退本身的正确性 ───────────────────────

describe('B · undoImportMerge：把一次导入整体抹掉', () => {
  it('新增的删掉、覆盖的还原（连导入新填上的字段也撤掉）', () => {
    // 导入前：张三没有班级、没有手机号
    const students = [{ id: 's1', name: '张三', studentNo: '2024001' }]
    const rows = [
      { studentNo: '2024001', name: '张三', class: '计算机1班', phone: '13911111111' },
      { studentNo: '2024002', name: '李四', class: '计算机1班' }
    ]
    const stat = mergeStudents(students, rows, { journal: true })
    expect(students).toHaveLength(2)
    expect(students[0].class).toBe('计算机1班')

    const r = undoImportMerge(students, stat.undo)

    expect(r).toEqual({ removed: 1, restored: 1, missing: 0 })
    expect(students).toHaveLength(1)
    expect(students[0]).toEqual({ id: 's1', name: '张三', studentNo: '2024001' })
    // 撤干净了：class / phone 这两个键在导入前根本不存在，不该留成 ''
    expect('class' in students[0]).toBe(false)
    expect('phone' in students[0]).toBe(false)
  })

  it('没被这次导入碰过的记录，一个字段都不动', () => {
    const students = [
      { id: 's1', name: '张三', studentNo: '2024001', class: '计算机1班' },
      { id: 's2', name: '老王', studentNo: '2023009', class: '计算机2班', phone: '13900000000' }
    ]
    const stat = mergeStudents(students, [{ studentNo: '2024001', name: '张三', phone: '13800000000' }], { journal: true })

    undoImportMerge(students, stat.undo)

    expect(students[1]).toEqual({ id: 's2', name: '老王', studentNo: '2023009', class: '计算机2班', phone: '13900000000' })
  })

  it('导入后又被人手动删掉的记录计入 missing，其余照常回退', () => {
    const students = []
    const stat = mergeStudents(students, [
      { studentNo: '2024001', name: '甲' },
      { studentNo: '2024002', name: '乙' }
    ], { journal: true })
    // 用户导入之后自己删掉了其中一个
    students.splice(students.findIndex(s => s.name === '乙'), 1)

    const r = undoImportMerge(students, stat.undo)

    expect(r.removed).toBe(1)
    expect(r.missing).toBe(1)
    expect(students).toHaveLength(0)
  })

  it('台账缺失/形状不对时安静返回零，不抛也不乱删', () => {
    const students = [{ id: 's1', name: '张三' }]
    for (const bad of [null, undefined, {}, { addedIds: null, updated: null }]) {
      expect(undoImportMerge(students, bad)).toEqual({ removed: 0, restored: 0, missing: 0 })
    }
    expect(undoImportMerge(null, { addedIds: ['s1'] })).toEqual({ removed: 0, restored: 0, missing: 0 })
    expect(students).toHaveLength(1)
  })

  it('两次导入各撤各的：后一次的台账不动前一次留下来的记录', () => {
    const students = []
    const first = mergeStudents(students, [{ studentNo: '2024001', name: '甲' }], { journal: true })
    const second = mergeStudents(students, [{ studentNo: '2024002', name: '乙' }], { journal: true })

    undoImportMerge(students, second.undo)

    expect(students.map(s => s.name)).toEqual(['甲'])
    undoImportMerge(students, first.undo)
    expect(students).toHaveLength(0)
  })
})

// ───────────────────── C · 从日志上撤销（store.restoreImport） ─────────────────────

describe('C · store.restoreImport：日志页那条路', () => {
  /** 造一条"导入日志"，形状与 Students.vue 现在写进去的一致 */
  function seedImportLog(store, journal, collection = 'students') {
    store.addLog({
      module: '学生档案',
      action: '导入',
      detail: '学生名单导入：新增 1 条，更新 1 条',
      source: 'import',
      undoImport: { collection, journal }
    })
    return store.logs[0].id
  }

  it('照台账回退，并在这条日志上盖"已撤销"的戳', () => {
    const store = useAppStore()
    store.students = [{ id: 's1', name: '张三', studentNo: '2024001' }]
    const stat = mergeStudents(store.students, [
      { studentNo: '2024001', name: '张三', class: '计算机1班' },
      { studentNo: '2024002', name: '李四' }
    ], { journal: true })
    const logId = seedImportLog(store, stat.undo)

    const r = store.restoreImport(logId)

    expect(r.ok).toBe(true)
    expect(r.removed).toBe(1)
    expect(r.restored).toBe(1)
    // 需求八：撤销也走 mutation，被还原的记录会带 revision（新一次写入的流水）；字段级
    // 还原 —— 导入新加的 class 被删掉，回到导入前。
    expect(store.students).toHaveLength(1)
    expect(store.students[0]).toMatchObject({ id: 's1', name: '张三', studentNo: '2024001' })
    expect('class' in store.students[0]).toBe(false)
    expect(store.logs.find(l => l.id === logId).restoredAt).toBeTruthy()
    // 回退本身也留下一笔"恢复"，不然"导了又撤"在日志里看不出发生过什么
    expect(store.logs[0].action).toBe('恢复')
    expect(store.logs[0].detail).toContain('撤销导入')
  })

  it('认不出的集合 / 没有台账的日志要说清原因，不当成成功', () => {
    const store = useAppStore()
    store.addLog({ module: 'X', action: '导入' })
    const noJournal = store.restoreImport(store.logs[0].id)
    expect(noJournal.ok).toBe(false)
    expect(noJournal.reason).toContain('台账')

    const logId = seedImportLog(store, { addedIds: [], updated: [] }, '不存在的集合')
    const unknown = store.restoreImport(logId)
    expect(unknown.ok).toBe(false)
    expect(unknown.reason).toContain('找不到数据集合')

    expect(store.restoreImport('没有这条日志').ok).toBe(false)
  })

  it('记录已经不在（用户先自己删了）→ 如实说"已经不在了"，不静默成功', () => {
    const store = useAppStore()
    const stat = mergeStudents(store.students, [{ studentNo: '2024001', name: '甲' }], { journal: true })
    const logId = seedImportLog(store, stat.undo)
    store.students = []   // 用户把导入进来的那条又删了

    const r = store.restoreImport(logId)

    expect(r.ok).toBe(false)
    expect(r.reason).toContain('已经不在了')
    expect(store.logs.find(l => l.id === logId).restoredAt).toBeFalsy()
  })

  it('跨集合台账能同时还原课程、成绩和课表', () => {
    const store = useAppStore()
    store.courses = [
      { id: 'c1', name: '高数', status: 'archived', mergedInto: 'c2' },
      { id: 'c2', name: '高等数学', classNames: ['计算机1班', '计算机2班'] }
    ]
    store.scores = [{ id: 's1', courseId: 'c2', studentName: '张三' }]
    store.timetable = [{ id: 't1', courseId: 'c2', className: '计算机1班' }]
    store.addLog({
      module: '课程',
      action: '合并课程',
      target: '高数',
      source: 'manual',
      undoImport: {
        kind: 'multi',
        label: '课程合并',
        journals: {
          courses: {
            addedIds: [],
            updated: [
              { id: 'c1', before: { id: 'c1', name: '高数', status: 'active' } },
              { id: 'c2', before: { id: 'c2', name: '高等数学', classNames: ['计算机2班'] } }
            ]
          },
          scores: { addedIds: [], updated: [{ id: 's1', before: { id: 's1', courseId: 'c1', studentName: '张三' } }] },
          timetable: { addedIds: [], updated: [{ id: 't1', before: { id: 't1', courseId: 'c1', className: '计算机1班' } }] }
        }
      }
    })
    const logId = store.logs[0].id
    const r = store.restoreImport(logId)
    expect(r.ok).toBe(true)
    expect(r.collections.sort()).toEqual(['courses', 'scores', 'timetable'])
    expect(store.courses.find(c => c.id === 'c1').status).toBe('active')
    expect(store.courses.find(c => c.id === 'c2').classNames).toEqual(['计算机2班'])
    expect(store.scores[0].courseId).toBe('c1')
    expect(store.timetable[0].courseId).toBe('c1')
  })

  it('撤销导入会回收本次新建且已无人使用的自定义字段', () => {
    const store = useAppStore()
    store.settings = { studentCustomFields: [{ key: 'cf_new', label: '特长' }] }
    store.students = [{ id: 's1', name: '甲', customFields: { cf_new: '篮球' } }]
    store.addLog({
      module: '学生档案',
      action: '导入',
      source: 'import',
      undoImport: {
        collection: 'students',
        journal: { addedIds: ['s1'], updated: [], customFieldsCreated: ['cf_new'] }
      }
    })
    const logId = store.logs[0].id

    const r = store.restoreImport(logId)

    expect(r.ok).toBe(true)
    expect(r.customFieldsRemoved).toBe(1)
    expect(store.settings.studentCustomFields).toEqual([])
  })

  it('用户日志被裁剪后，仍可按持久化 importBatchId 撤销', () => {
    const store = useAppStore()
    const stat = mergeStudents(store.students, [
      { studentNo: '2024001', name: '张三' }
    ], { journal: true })
    store.syncState.batches = [{
      schemaVersion: 1,
      batchId: 'import-durable-1',
      kind: 'import',
      label: '学生名单导入',
      operationIds: ['op-1'],
      journals: { students: stat.undo },
      actor: '王老师',
      timestamp: '2026-10-25T00:00:00.000Z'
    }]
    store.logs = []

    const r = store.restoreImportBatch('import-durable-1')

    expect(r.ok).toBe(true)
    expect(store.students).toEqual([])
    expect(store.syncState.batches[0].restoredAt).toBeTruthy()
    expect(store.restoreImportBatch('import-durable-1')).toMatchObject({
      ok: false,
      reason: expect.stringContaining('已经撤销过')
    })
  })

  it('撤销导入不会删掉已被其他学生手工填过值的新字段', () => {
    const store = useAppStore()
    store.settings = { studentCustomFields: [{ key: 'cf_new', label: '特长' }] }
    store.students = [
      { id: 's1', name: '甲', customFields: { cf_new: '篮球' } },
      { id: 's2', name: '乙', customFields: { cf_new: '书法' } }
    ]
    store.addLog({
      module: '学生档案',
      action: '导入',
      source: 'import',
      undoImport: {
        collection: 'students',
        journal: { addedIds: ['s1'], updated: [], customFieldsCreated: ['cf_new'] }
      }
    })
    const logId = store.logs[0].id

    const r = store.restoreImport(logId)

    expect(r.ok).toBe(true)
    expect(r.customFieldsKept).toBe(1)
    expect(store.settings.studentCustomFields).toEqual([{ key: 'cf_new', label: '特长' }])
  })
})

// ───────────────────── D · 界面接线（源码级） ─────────────────────
//
// 这一段原来钉的是 Students.vue —— 解析、预演、落库、撤销整条约 100 行都写在
// 那一个页面里。批次 2 把它搬进了共用的 components/import/ImportDialog.vue
// （成绩页要用同一套，不搬就得再抄一遍），所以下述断言**跟着代码走**，挪到
// 对话框上。守的是同一件事，一条都没少：
//   · 落库走 journal:true（真的留下台账）
//   · 台账挂在一条「导入」日志上（关掉页面之后还撤得动）
//   · 撤销只走 store.restoreImport（页面/对话框自己不许改数组）
//   · 两个入口页只是挂载这个对话框

describe('D · 页面接线', () => {
  const dialog = read('src/renderer/src/components/import/ImportDialog.vue')
  const logs = read('src/renderer/src/views/Logs.vue')

  it('导入在副本上生成 journal，并把台账挂到一条「导入」日志上', () => {
    expect(dialog).toMatch(/planRows\(target\(\), prepared\.rows\.map[\s\S]*?sheet: sheet\.value,[\s\S]*?students: store\.students,[\s\S]*?journal: true,[\s\S]*?detail: true,[\s\S]*?lines: resolvedRows\.lines,[\s\S]*?inScope: inScope\.value[\s\S]*?\}\)/)
    expect(dialog).toContain('mutation.applyBatch(batchOperations')
    expect(dialog).toContain('batchJournal:')
    expect(dialog).toMatch(/action: '导入'/)
    expect(dialog).toMatch(/source: 'import'/)
    expect(dialog).toContain('kind: \'multi\'')
    expect(dialog).toContain('label: \'成绩导入\'')
    expect(dialog).toContain('[props.collection]: stat.undo')
  })

  it('落库走原子批次，撤销走 store.restoreImport（不是在这里自己改数组）', () => {
    expect(dialog).toContain('mutation.applyBatch(batchOperations')
    expect(dialog).toContain('batchId,')
    expect(dialog).toMatch(/const r = store\.restoreImport\(logId\.value\)/)
    expect(dialog, '自己改数组 = 两条路两套逻辑').not.toMatch(/undoImportMerge/)
    // 撤销入口就在结果那一步上，用户不必先关对话框再去日志页翻
    expect(dialog).toMatch(/撤销这次导入/)
  })

  it('预演与真跑调的是同一个 mergeRows（否则确认框里的数字会骗人）', () => {
    expect(dialog).toMatch(/mergeRows\(target\(\), resolvedRows\.rows, \{[\s\S]*?sheet: sheet\.value,[\s\S]*?students: store\.students,[\s\S]*?dryRun: true,[\s\S]*?detail: true,[\s\S]*?lines: resolvedRows\.lines,[\s\S]*?inScope: inScope\.value[\s\S]*?\}\)/)
  })

  it('学生页与成绩页挂的是同一个对话框，页面自己不再做导入', () => {
    for (const [view, collection] of [['Students', 'students'], ['Scores', 'scores']]) {
      const src = read(`src/renderer/src/views/${view}.vue`)
      expect(src, `${view}.vue 应当挂载共用的导入入口`).toMatch(new RegExp(`<ImportAction[^>]*collection="${collection}"`))
      expect(src, `${view}.vue 不该自己解析/落库/撤销`).not.toMatch(/mergeStudents\(store\.students|undoImportMerge|importFromFile/)
    }
  })

  it('日志页两个撤销入口都在，且各接自己的 store 方法', () => {
    expect(logs).toMatch(/v-if="log\.undoDelete"/)
    expect(logs).toMatch(/v-else-if="log\.undoImport"/)
    expect(logs).toMatch(/@click\.stop="undoImport\(log\)"/)
    expect(logs).toMatch(/const r = store\.restoreImport\(log\.id\)/)
    // 行首那个"可撤销"小标签要认这些台账，否则导入/批量删除/批量登记那条看起来不能撤
    expect(logs).toMatch(/v-if="log\.undoDelete \|\| log\.undoImport \|\| log\.mergeUndo \|\| log\.undoBatchDelete \|\| log\.undoBatchEntry"/)
  })
})
