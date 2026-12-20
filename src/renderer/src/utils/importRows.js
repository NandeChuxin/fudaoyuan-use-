/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


/**
 * 通用导入：把解析好的行并进某个集合。
 *
 * 这一层是从 `studentImport.js` 的 `mergeStudents` 里长出来的：那三条已经想清楚
 * 的规矩与"学生"本身没关系，成绩/课表/心理导入要面对的是同一批坑，所以抽到这里：
 *
 *   ① **按主键认记录，保住原 id 与 createdAt**。学生的 id 被换掉，谈话/考勤/成绩/
 *      关注/处分全成孤儿（那是一次真实事故，见 studentImport.js 顶部的记录）；
 *      成绩记录被换 id，成绩单、综测折算同样断链。
 *   ② **只覆盖表里真正提供的列**。名单里没有的列一律不动 —— 否则"导出 → 只留学号
 *      姓名 → 再导入"会抹掉电话、班级、宿舍、户籍、家庭情况。
 *   ③ **认不出的行报出来，不静默产生空白记录**。数字上仍只给 skipped 一个计数，
 *      但 `detail: true` 时每一条都带**它在文件里的行号 + 说不清的原因**，
 *      好让用户回去改那一行 —— "跳过 12 行"本身不解决问题。
 *   ④ **范围**（`inScope`）：课表这类"一次只覆盖一个班的一个学期"的表，
 *      范围外的老记录不参与认人 —— 同一格的课每个学期都有，碰上就是互相覆盖。
 *      详见 utils/importScope.js。
 *   ⑤ **空行**（`sheet.isBlank`）：名单类回收表里"这一行什么都没填"是常态
 *      （发下去 300 行、收回 40 条），不是错误。它单独计进 `stat.blank`，
 *      既不进 skipped、也不进明细 —— 否则"跳过 260 行"会让人以为文件坏了。
 *
 * 归属规则（`sheet.key` / `keyAlt` / `keyAll`）在这个文件里只写一次：
 *   · `keyAll: true` —— 主键字段**全部**非空才算一条完整记录（成绩：谁 + 哪一科
 *     + 哪次考试，缺一不可；缺了就不是"一条成绩"，是半条）。
 *   · 否则 —— 主键**任一**非空即按主键认（学生：有学号就按学号）。
 *   · 主键认不了，再看 `keyAlt`：它的**第一个**字段必须有值，其余字段照常比较
 *     （学生：姓名必须有，班级可以空 —— 与旧实现逐字等价，见签名那段注释）。
 */
import { uid, today } from './dates'

/** 一律按字符串比较：表格里"2024001"与 2024001 是同一个人 */
const text = (/** @type {any} */ v) => String(v ?? '').trim()

/**
 * 一条记录的"身份"。
 *
 * 为什么要**对称**地取身份，而不是"拿新行去扫已有记录"（旧写法）：
 * 对称的形式可以给已有记录建一次索引，导入 300 行 × 已有 3000 条成绩时不用做
 * 90 万次比较；而且"两条记录算不算同一条"只有一个答案，不会出现 A 看 B 是一对、
 * B 看 A 不是的怪事。
 *
 * 学生的历史行为必须保持：**学号为空的行，只跟"同样没有学号"的记录比姓名+班级**。
 * 上面那两条规则正好等价 —— 有学号的记录身份是 `a:学号`，没有学号的记录身份是
 * `p:姓名|班级`，两类字符串永远不会相等。所以既不会"学号为空的行误并到有学号的
 * 人身上"，也不会"同一份没有学号的名单导两遍堆出两倍的人"。
 *
 * @param {any} record
 * @param {any} sheet
 * @returns {string|null} 认不出身份时返回 null（这类行不能归档）
 */
export function signature(record, sheet = {}) {
  if (!record || typeof record !== 'object') return null
  const key = (sheet.key || []).map((/** @type {any} */ k) => text(record[k]))
  const alt = (sheet.keyAlt || []).map((/** @type {any} */ k) => text(record[k]))

  if (sheet.keyAll) {
    if (key.length && key.every(Boolean)) return 'a:' + key.join('\u0001')
  } else if (key.some(Boolean)) {
    return 'a:' + key.join('\u0001')
  }

  // 备用键：第一个字段必须有值（学生是姓名），其余允许为空（学生允许不填班级）
  if (alt.length && alt[0]) return 'p:' + alt.join('\u0001')
  return null
}

/**
 * 认不出身份时给用户看的话：把这张表的主键列名念出来
 * @param {any} sheet
 */
function keyHint(sheet) {
  const names = (sheet.key || []).map((/** @type {any} */ k) => fieldLabel(sheet, k))
  return names.length ? names.join(' / ') : '主键'
}

/**
 * 字段的中文名：模板里的 label 优先，其次就是字段名本身
 * @param {any} sheet
 * @param {any} key
 */
function fieldLabel(sheet, key) {
  const all = [...(sheet.template || []), ...(sheet.export || []), ...(sheet.fields || [])]
  const hit = all.find(f => f.key === key)
  return hit?.label ? String(hit.label).replace(/【[^】]*】/g, '').trim() : key
}

/**
 * 默认的记录归一：去掉每个值的首尾空格，补 id 与 createdAt
 * @param {any} raw
 * @param {any} sheet
 */
function defaultNormalize(raw, sheet) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const [k, v] of Object.entries(raw || {})) {
    out[k] = typeof v === 'string' ? v.trim() : v
  }
  out.id = out.id || uid(sheet.idPrefix || 'row')
  out.createdAt = out.createdAt || today()
  return out
}

/**
 * 把"这张表里的一条行"变成"要落库的一条记录"。
 *
 * 挂在学生上的表（成绩、考勤…）多一步：行里写的"谁"必须先在学生名单里对上人。
 * 对不上就整行跳过并说明原因 —— 不留下一条没有主人的成绩（那样的记录在各个统计里
 * 都算不进去，用户只会看到"我导了 300 条，成绩页还是空的一半"）。
 * @param {any} raw
 * @param {any} sheet
 * @param {any} students
 * @param {Record<string, any>} [settings]
 * @returns {any}
 */
function prepareRow(raw, sheet, students, settings) {
  const record = sheet.normalize ? sheet.normalize(raw) : defaultNormalize(raw, sheet)

  // 这张表自己的规矩（分数必须是数字…）。放在认人之前：连"这一行本身是什么"
  // 都不成立的时候，报"学生名单里找不到张三"是把用户往错的方向引。
  const bad = sheet.validate ? sheet.validate(record, { settings }) : null
  if (bad) return { error: bad }

  if (!sheet.student) return { record }

  const no = text(record.studentNo)
  const nm = text(record.studentName)
  if (!no && !nm) return { error: '这一行既没有学号也没有姓名，认不出是谁' }

  /** @type {any[]} */
  const list = students || []
  const sameName = nm ? list.filter(s => s.name === nm) : []
  let hit = no ? list.find(s => text(s.studentNo) === no) : null
  // 需求三 ③：同名多人在名单里时，用行内班级列在名单中做范围消歧 —— 班级能把
  // 同名收敛到唯一一个人才认；收敛不了仍宁可跳过，不猜第一个。
  const rowClass = text(record.class || record.className || raw?.class || raw?.className)
  // 学号对不上、但姓名在名单里唯一 —— 认这个人（学号常被 Excel 读成科学计数法/掉了前导零，
  // 而死认学号会把整份表判成"全都查无此人"）。同名不止一个时绝不猜，宁可跳过。
  if (!hit && sameName.length === 1) hit = sameName[0]
  if (!hit && sameName.length > 1 && rowClass) {
    const inClass = sameName.filter(s => text(s.class) === rowClass)
    if (inClass.length === 1) hit = inClass[0]
  }
  if (!hit) {
    if (no) return { error: `学号 ${no} 不在学生名单里` }
    if (sameName.length > 1) return { error: `学生名单里有 ${sameName.length} 个「${nm}」，请改用学号` }
    return { error: `学生名单里找不到「${nm}」` }
  }

  // 需求三 ④：学号与姓名指向不同学生时拦截冲突，不静默按学号导入、也不覆盖姓名。
  // 只有「姓名在名单里确实对应另一个学号」才算冲突；姓名只是写法/空格/错别字时
  // （名单里查无此名）仍按学号认人，与「学号是主键」的既有口径一致。
  if (no && nm && nm !== hit.name) {
    const nameHit = list.find(s => s.name === nm && text(s.studentNo) !== no)
    if (nameHit) {
      return { error: `学号 ${no}（${hit.name}）与姓名「${nm}」（${nameHit.name}）指向不同学生，已拦截` }
    }
  }

  // B3-2 拦截规则 ①：已毕业学生不再导入新记录（历史记录仍可查看/导出）。
  if (text(hit.status) === '毕业') {
    return { error: `${hit.name}（${no || nm}）学籍状态为「毕业」，已拦截，不再导入新记录` }
  }
  // B3-2 拦截规则 ②：错班拦截 —— 文件里写了班级却与名单中该生所在班级不一致，
  // 宁可拦下让用户核对，也不把 A 班的记录挂到 B 班口径里。
  const hitClass = text(hit.class)
  if (rowClass && hitClass && rowClass !== hitClass) {
    return { error: `班级「${rowClass}」与名单中 ${hit.name} 所在班级「${hitClass}」不一致（错班），已拦截` }
  }

  record.studentName = hit.name
  if (hit.id) record.studentId = hit.id
  // 学号列只用来认人，不写进记录：成绩记录的"谁"是姓名 + studentId，
  // 多存一个学号就多一处会过期的东西（学生改了学号，历史记录还留着旧的）。
  delete record.studentNo
  return { record }
}

/**
 * 把行合并进集合。
 *
 * **入参 rows 必须是列名已映射过的行**（键是字段名，不是中文表头）——
 * 映射是 importer.mapTable 的职责，调用方一律先 `readTable` + `mapTable`。
 *
 * @param {any[]} target - store 上的集合（原地修改，dryRun 时不动）
 * @param {any[]} rows - 映射后的行
 * 选项写成**一条内联形状**（不写 `{Object} options` + `options.x` 那一串属性式）：
 * 属性式在签名是 `options = {}` 时会报「少 sheet」—— 而 sheet 本来就只该在真导入时才有。
 *
 * @param {{sheet?:any, students?:any[], settings?:Record<string,any>, dryRun?:boolean, journal?:boolean, detail?:boolean,
 *   lines?:number[], inScope?:(record: Object) => boolean}} [options]
 *   sheet 是 dataSheets.js 里的声明；students 是学生名单（`sheet.student` 时用来认人）；
 *   dryRun 只统计不落库（确认框里数出来的就是接下来会发生的事）；
 *   journal 额外返回 `undo` 台账，供"撤销这次导入"；detail 额外返回 `skippedRows`（每条带行号与原因）；
 *   lines 是与 rows 一一对应的文件行号；
 *   inScope 只让"落在本次范围内"的已有记录参与认人（课表按班级+学期整块覆盖，
 *   见 utils/importScope.js）。新增照旧进 target：范围管的是"能覆盖谁"，不是"能写去哪"。
 * @returns {{added:number, updated:number, skipped:number, blank?:number, undo?:Object, skippedRows?:Object[]}}
 *   `blank` 只有声明了 `sheet.isBlank` 的表才有
 *
 * dryRun 与真跑共用同一段逻辑，绝不写两份 —— 两份迟早会数得不一样，
 * 而确认框里那个数字用户是会当真的。
 */
export function mergeRows(target, rows, options = {}) {
  const {
    sheet, students = null, settings = {}, dryRun = false, journal = false,
    detail = false, lines = [], inScope = null
  } = options
  /** @type {{added:number, updated:number, skipped:number, warnings?:any[], blank?:number, undo?:any, skippedRows?:any[]}} */
  const stat = { added: 0, updated: 0, skipped: 0 }
  if (typeof sheet?.warn === 'function') stat.warnings = []
  // 只有声明了 isBlank 的表（名单类回收表）才有这个数：老的返回形状一个键都不多
  if (typeof sheet?.isBlank === 'function') stat.blank = 0
  /** @type {any[]} */
  const skippedRows = []
  // 只在真跑且要求台账时才记 —— dryRun 是"试跑在副本上"，记了也没有对应的落库
  /** @type {{addedIds: any[], updated: any[]} | null} */
  const undo = journal && !dryRun ? { addedIds: [], updated: [] } : null

  // dryRun 在副本上试跑，避开"统计一次、真跑一次"两套实现
  const work = dryRun ? target.map(r => ({ ...r })) : target

  // 已有记录的身份索引。同一条身份出现多次时**只留第一条**（与旧的 findIndex 一致）——
  // 库里已经有的重复记录不该因为导入而变得更乱。
  //
  // `inScope` 在**建索引**这一步过滤，而不是在"认到之后"再判断：范围外的记录
  // 与本次的行根本不该碰面（课表里"同一格的课"每个学期都有，碰上就是互相覆盖）。
  const index = new Map()
  for (const rec of work) {
    if (inScope && !inScope(rec)) continue
    const sig = signature(rec, sheet)
    if (sig && !index.has(sig)) index.set(sig, rec)
  }
  // work 里已有 id 的集合（惰性构建：只有走到"新增"分支才会用到，P1-1）
  /** @type {Set<string>|null} */
  let workIdSet = null

  rows.forEach((raw, i) => {
    const line = lines[i] ?? i + 2

    // 名单类文件（心理摸排的待摸排名单）里"这一行什么都没填"是**常态**：
    // 发下去 300 行、收回 40 条，剩下 260 行不是错误，是"这个人这期没摸排"。
    // 把它们数进"跳过 N 行"会让用户以为文件坏了（而且明细里躺着 260 条
    // 一模一样的理由）。声明的 `isBlank` 认这类行，单独计一个数 ——
    // 判据是"要人填的那几列一列都没填"，预填的学号/姓名/班级/日期不算。
    if (typeof sheet?.isBlank === 'function' && sheet.isBlank(raw)) {
      stat.blank = (stat.blank || 0) + 1
      return
    }

    const { record: incoming, error } = prepareRow(raw, sheet, students, settings)
    if (error) {
      stat.skipped++
      skippedRows.push({ line, reason: error })
      return
    }
    if (typeof sheet?.warn === 'function') {
      const message = sheet.warn(incoming, raw)
      if (message && stat.warnings) stat.warnings.push({ line, message: String(message) })
    }

    const sig = signature(incoming, sheet)
    if (!sig) {
      stat.skipped++
      skippedRows.push({ line, reason: `缺少「${keyHint(sheet)}」，归档不了` })
      return
    }

    const existing = index.get(sig)
    if (existing) {
      // 只覆盖**这份表真正提供了的列**（见文件头第 ② 条）
      /** @type {Record<string, any>} */
      const patch = {}
      // 学生这张表把认不出的列收进 `customFields`（normalizeStudent 的兜底）。
      // 那类字段在 incoming 里没有顶层键，按上面的 `key in incoming` 会漏掉 ——
      // 于是「再导一次更新自定义字段的值」会静默不生效。这里单独把落在
      // customFields 里的键接回来，仍然只动 raw 里真正出现的列。
      /** @type {Record<string, any>} */
      const cfPatch = {}
      for (const key of Object.keys(raw)) {
        if (key === 'id' || key === 'createdAt') continue
        if (key in incoming) patch[key] = incoming[key]
        else if (incoming.customFields && typeof incoming.customFields === 'object' && key in incoming.customFields) {
          cfPatch[key] = incoming.customFields[key]
        }
      }
      if (Object.keys(cfPatch).length) patch.customFields = { ...(existing.customFields || {}), ...cfPatch }
      // 台账要在覆盖**之前**记：这一份就是导入前的样子
      if (undo) undo.updated.push({ id: existing.id, before: snapshot(existing) })
      Object.assign(existing, patch, {
        // id 必须保住：关联记录都按 id 挂着
        id: existing.id,
        // 创建时间也不该被一次导入改写
        createdAt: existing.createdAt || incoming.createdAt
      })
      stat.updated++
    } else {
      // 新增前先确认 incoming.id 没被占用。典型来路是「导出 → 改了主键 → 再导入」：
      // 还是同一条记录，主键变了、认不出来，于是走到这一支 —— 两条记录共用一个 id。
      // 之后所有按 id 的编辑/删除都只命中第一条，第二条变成改不动也删不掉的幽灵。
      // id 索引（P1-1）：work.some 每行 O(n)，10 万行导入是 5×10⁹ 次比较。
      if (!workIdSet) {
        workIdSet = new Set()
        for (const s of work) {
          if (s && s.id != null) workIdSet.add(String(s.id))
        }
      }
      if (workIdSet.has(String(incoming.id))) incoming.id = uid(sheet.idPrefix || 'row')
      work.push(incoming)
      if (workIdSet) workIdSet.add(String(incoming.id))
      if (undo) undo.addedIds.push(incoming.id)
      stat.added++
      // 新加的这条本身也要能被同一份文件里的后一行认出来（文件内部重复的两行，
      // 第二行算更新 —— 旧行为，见 tests/studentImport.test.js）
      index.set(sig, incoming)
    }
  })

  if (undo) stat.undo = undo
  if (detail) stat.skippedRows = skippedRows
  return stat
}

/** @param {any} before @param {any} after @returns {boolean} */
function samePlannedValue(before, after) {
  if (before === after) return true
  if (before == null || after == null) return false
  if (typeof before !== 'object' || typeof after !== 'object') return false
  try {
    return JSON.stringify(before) === JSON.stringify(after)
  } catch (_) {
    return false
  }
}

/**
 * 在副本上生成导入计划。
 *
 * 真正的合并规则仍由 mergeRows 执行，这里只把合并前后两份纯数据比较成 mutation
 * operations。正式集合在调用 applyBatch 前一个字节都不动。
 *
 * @param {any[]} target
 * @param {any[]} rows
 * @param {any} [options] 与 mergeRows 相同
 * @returns {{operations:Object[], stat:Object, records:Object[]}}
 */
export function planRows(target, rows, options = {}) {
  /** @type {any[]} */
  let work
  // 顶层浅拷贝（P1-1）：此前 JSON.parse(JSON.stringify(...)) 对 10 万条是秒级的
  // 深拷贝。mergeRows 对已有记录只做**顶层** Object.assign（customFields 也是
  // 组新对象再赋值，见 :263 一带），从不嵌套突变，浅拷贝足以隔离 target ——
  // 正式集合在 applyBatch 前一个字节都不动的契约不变。
  work = (Array.isArray(target) ? target : []).map(record => ({ ...record }))
  const stat = mergeRows(work, rows, { ...options, dryRun: false, journal: true })
  const beforeById = new Map(
    (Array.isArray(target) ? target : [])
      .filter(record => record && record.id)
      .map(record => [String(record.id), record])
  )
  const afterById = new Map(
    work.filter(record => record && record.id).map(record => [String(record.id), record])
  )
  /** @type {Object[]} */
  const operations = []

  for (const record of (Array.isArray(target) ? target : [])) {
    if (!record || !record.id) continue
    const id = String(record.id)
    const after = afterById.get(id)
    if (!after) {
      operations.push({
        type: 'delete',
        collection: String(options.collection || ''),
        id,
        expectedRevision: record.revision
      })
      continue
    }
    /** @type {Record<string, any>} */
    const patch = {}
    const keys = new Set([...Object.keys(record), ...Object.keys(after)])
    for (const key of keys) {
      if (key === 'revision') continue
      if (!samePlannedValue(record[key], after[key])) patch[key] = after[key]
    }
    if (Object.keys(patch).length) {
      operations.push({
        type: 'update',
        collection: String(options.collection || ''),
        id,
        patch,
        expectedRevision: record.revision
      })
    }
  }

  for (const record of work) {
    if (!record || !record.id || beforeById.has(String(record.id))) continue
    operations.push({
      type: 'create',
      collection: String(options.collection || ''),
      record
    })
  }

  return { operations, stat, records: work }
}

/**
 * 撤销一次导入：把新增的删掉、把被覆盖的还原成导入前的样子。
 *
 * 与 `mergeRows` 拆开，是为了让"导入"和"撤销导入"各自都是纯函数 ——
 * 撤销这件事最怕的是"看起来回去了、其实留着一点痕迹"（半份的名单比不撤销更难查）。
 * 所以下面两位都要还原到**字段级**：导入新填上的键要删掉，不然会留下一个
 * 导入前不存在的空字段。
 *
 * 只认 `{ id }`，所以任何集合都能用 —— appStore.restoreImport 就是这么复用的。
 *
 * @param {any[]} records - store 上那个集合（原地修改）
 * @param {{addedIds: string[], updated: {id: string, before: Object}[]}} journal - mergeRows 的 stat.undo
 * @returns {{removed: number, restored: number, missing: number}}
 *   missing = 台账里有、现在却找不到的记录（用户导入后又自己删了/改了 id）；
 *   不因此整体失败 —— 能撤多少撤多少，把数量如实报给用户。
 */
export function undoImportMerge(records, journal) {
  const out = { removed: 0, restored: 0, missing: 0 }
  if (!Array.isArray(records) || !journal) return out

  for (const u of journal.updated || []) {
    const cur = records.find(s => s && s.id === u.id)
    if (!cur || !u.before || typeof u.before !== 'object') { out.missing++; continue }
    // 导入给这条记录新加的字段（before 里没有的键）要一并撤掉
    for (const key of Object.keys(cur)) {
      if (!(key in u.before)) delete cur[key]
    }
    Object.assign(cur, u.before)
    out.restored++
  }

  for (const id of journal.addedIds || []) {
    const idx = records.findIndex(s => s && s.id === id)
    if (idx < 0) { out.missing++; continue }
    records.splice(idx, 1)
    out.removed++
  }

  return out
}

/**
 * 台账里的快照：深拷贝（同 useCrud 的删除快照），序列化不了就退回浅拷贝
 * @param {any} record
 */
function snapshot(record) {
  try {
    return JSON.parse(JSON.stringify(record))
  } catch (_) {
    return { ...record }
  }
}
