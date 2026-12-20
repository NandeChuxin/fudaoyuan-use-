import { describe, it, expect } from 'vitest'
import { mergeRows, signature, undoImportMerge } from '../src/renderer/src/utils/importRows.js'
import { DATA_SHEETS, sheetAliases } from '../src/renderer/src/utils/dataSheets.js'
import { parseCsvTable, mapTable } from '../src/renderer/src/utils/importer.js'

/**
 * 通用导入层（批次 2）。
 *
 * `studentImport.test.js` 守的是"学生这张表没被改坏"，这里守的是**成绩这张表**——
 * 也就是这套通用层存在的理由：批次 2 之前，成绩只能一条一条手输。
 *
 * 成绩这条路比学生多两件麻烦事，两条都在下面钉住：
 *   ① 表里写的"谁"是**学号或姓名**，得先在学生名单里对上人 —— 对不上就不能落库
 *      （落一条没有主人的成绩，它在及格率、班级均分、预警里全都算不进去，
 *      用户只会看到"我导了 300 条，成绩页还是空的"）。
 *   ② 一条成绩的身份是"谁 + 哪一科 + 哪次考试"**三个一起**。少一个就不是一条完整
 *      成绩；只按两个认，期中期末会互相覆盖（这是静默的，覆盖完界面还报"更新 N 条"）。
 */

const SHEET = DATA_SHEETS.scores

/** 走真实路径：CSV 文本 → 解析 → 列名映射（和学生那条链完全同一套） */
function rowsOf(...lines) {
  return mapTable(sheetAliases(SHEET), parseCsvTable(lines.join('\n')))
}

const STUDENTS = [
  { id: 'stu_1', studentNo: '2024001', name: '张三', class: '计科1班' },
  { id: 'stu_2', studentNo: '2024002', name: '李四', class: '计科1班' },
  { id: 'stu_3', studentNo: '2024003', name: '王五', class: '计科2班' }
]

const HEAD = '学号,姓名,考试名称,科目,分数,满分,学分,日期'

describe('成绩导入：认人', () => {
  it('按学号认到学生，姓名以名单为准，并挂上 studentId', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf(HEAD, '2024001,张 三,期末考试,高等数学,86,100,4,2025-01-10').rows,
      { sheet: SHEET, students: STUDENTS })

    expect(stat).toMatchObject({ added: 1, updated: 0, skipped: 0 })
    expect(scores[0]).toMatchObject({
      studentName: '张三', studentId: 'stu_1', subject: '高等数学', examName: '期末考试', score: 86
    })
  })

  it('分数落库是数字，不是字符串（否则平均分变成字符串相加）', () => {
    const scores = []
    mergeRows(scores, rowsOf(HEAD, '2024001,张三,期末考试,高等数学,86.5,100,4,2025-01-10').rows,
      { sheet: SHEET, students: STUDENTS })
    expect(scores[0].score).toBe(86.5)
    expect(scores[0].fullScore).toBe(100)
    expect(typeof scores[0].score).toBe('number')
  })

  it('学号列不写进记录里（它只用来认人，存下来就多一处会过期的东西）', () => {
    const scores = []
    mergeRows(scores, rowsOf(HEAD, '2024001,张三,期末考试,高等数学,86,100,4,2025-01-10').rows,
      { sheet: SHEET, students: STUDENTS })
    expect('studentNo' in scores[0]).toBe(false)
  })

  it('只有姓名没有学号时按姓名认人', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf('姓名,考试名称,科目,分数', '李四,期末考试,高等数学,90').rows,
      { sheet: SHEET, students: STUDENTS })
    expect(stat.added).toBe(1)
    expect(scores[0].studentId).toBe('stu_2')
  })

  it('学号对不上但姓名在名单里唯一 → 认这个人（Excel 常把学号读成科学计数法）', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf(HEAD, '2.024E+06,王五,期末考试,高等数学,70').rows,
      { sheet: SHEET, students: STUDENTS })
    expect(stat.added).toBe(1)
    expect(scores[0].studentId).toBe('stu_3')
  })

  it('同名不止一个时绝不猜，跳过并说清为什么', () => {
    const dup = [...STUDENTS, { id: 'stu_9', studentNo: '', name: '张三', class: '计科2班' }]
    const scores = []
    const stat = mergeRows(scores, rowsOf('姓名,考试名称,科目,分数', '张三,期末考试,高等数学,86').rows,
      { sheet: SHEET, students: dup, detail: true })

    expect(stat.skipped).toBe(1)
    expect(scores).toHaveLength(0)
    expect(stat.skippedRows[0].reason).toContain('2 个「张三」')
  })

  it('需求三③：同名多人在表内班级列范围内消歧（班级收敛到唯一才认）', () => {
    const dup = [
      { id: 'stu_1', studentNo: '2024001', name: '张三', class: '计科1班' },
      { id: 'stu_9', studentNo: '2024010', name: '张三', class: '计科2班' }
    ]
    const scores = []
    const stat = mergeRows(scores, rowsOf('学号,姓名,班级,考试名称,科目,分数',
      ',张三,计科2班,期末考试,高等数学,86').rows,
      { sheet: SHEET, students: dup, detail: true })
    expect(stat).toMatchObject({ added: 1, skipped: 0 })
    expect(scores[0].studentId).toBe('stu_9')
    expect(scores[0].studentName).toBe('张三')
  })

  it('需求三③：同名且班级列也收敛不了时仍跳过，不猜第一个', () => {
    const dup = [
      { id: 'stu_1', studentNo: '2024001', name: '张三', class: '计科1班' },
      { id: 'stu_9', studentNo: '2024010', name: '张三', class: '计科2班' }
    ]
    const scores = []
    const stat = mergeRows(scores, rowsOf('学号,姓名,班级,考试名称,科目,分数',
      ',张三,计科3班,期末考试,高等数学,86').rows,
      { sheet: SHEET, students: dup, detail: true })
    expect(stat).toMatchObject({ added: 0, skipped: 1 })
    expect(stat.skippedRows[0].reason).toContain('2 个「张三」')
  })

  it('需求三④：学号与姓名指向不同学生 → 拦截冲突，不静默按学号导入', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf(HEAD, '2024001,李四,期末考试,高等数学,86').rows,
      { sheet: SHEET, students: STUDENTS, detail: true })
    expect(stat).toMatchObject({ added: 0, skipped: 1 })
    expect(scores).toHaveLength(0)
    expect(stat.skippedRows[0].reason).toContain('指向不同学生')
  })

  it('需求三④：姓名只是写法不同（名单里查无此名）仍按学号认人，不算冲突', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf(HEAD, '2024001,张 三,期末考试,高等数学,86').rows,
      { sheet: SHEET, students: STUDENTS, detail: true })
    expect(stat).toMatchObject({ added: 1, skipped: 0 })
    expect(scores[0].studentId).toBe('stu_1')
  })

  it('学生名单里查无此人 → 跳过，不留一条没有主人的成绩', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf(HEAD, '2024099,赵六,期末考试,高等数学,86').rows,
      { sheet: SHEET, students: STUDENTS, detail: true })
    expect(stat).toMatchObject({ added: 0, skipped: 1 })
    expect(stat.skippedRows[0].reason).toContain('2024099')
  })

  it('既没有学号也没有姓名 → 跳过', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf('考试名称,科目,分数', '期末考试,高等数学,86').rows,
      { sheet: SHEET, students: STUDENTS, detail: true })
    expect(stat.skipped).toBe(1)
    expect(stat.skippedRows[0].reason).toContain('认不出是谁')
  })

  it('B3-2：已毕业学生的记录被拦截并说明原因', () => {
    const graduates = STUDENTS.map(s => s.studentNo === '2024001' ? { ...s, status: '毕业' } : s)
    const scores = []
    const stat = mergeRows(scores, rowsOf(HEAD, '2024001,张三,期末考试,高等数学,86,100,4,2025-01-10').rows,
      { sheet: SHEET, students: graduates, detail: true })
    expect(stat).toMatchObject({ added: 0, skipped: 1 })
    expect(scores).toHaveLength(0)
    expect(stat.skippedRows[0].reason).toContain('毕业')
  })

  it('B3-2：文件里班级与名单不一致（错班）被拦截并说明原因', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf('学号,姓名,班级,考试名称,科目,分数',
      '2024001,张三,计科2班,期末考试,高等数学,86').rows,
      { sheet: SHEET, students: STUDENTS, detail: true })
    expect(stat).toMatchObject({ added: 0, skipped: 1 })
    expect(scores).toHaveLength(0)
    expect(stat.skippedRows[0].reason).toContain('错班')
    expect(stat.skippedRows[0].reason).toContain('计科2班')
  })
})

describe('导入警告通道', () => {
  it('课表非法学分不阻断导入，课程仍写入并产生一条提示', () => {
    const timetable = []
    const stat = mergeRows(timetable, [{
      className: '计科1班', term: '2025-2026学年第一学期',
      dayOfWeek: 1, period: 1, course: '高等数学', credit: '3学分'
    }], { sheet: DATA_SHEETS.timetable })
    expect(stat.added).toBe(1)
    expect(timetable[0].credit).toBeUndefined()
    expect(stat.warnings).toEqual([{
      line: 2,
      message: '学分「3学分」不是有效数字，已按空学分导入'
    }])
  })

  it('合法学分正常入库，不产生提示', () => {
    const timetable = []
    const stat = mergeRows(timetable, [{
      className: '计科1班', term: '2025-2026学年第一学期',
      dayOfWeek: 1, period: 1, course: '高等数学', credit: '3.5'
    }], { sheet: DATA_SHEETS.timetable })
    expect(timetable[0].credit).toBe(3.5)
    expect(stat.warnings).toEqual([])
  })
})

describe('成绩导入：三条规矩（与学生那张表同源）', () => {
  it('同一份导两遍：第二遍是更新，不堆两倍', () => {
    const scores = []
    const first = rowsOf(HEAD, '2024001,张三,期末考试,高等数学,86,100,4,2025-01-10').rows
    mergeRows(scores, first, { sheet: SHEET, students: STUDENTS })
    const idBefore = scores[0].id
    const second = mergeRows(scores, first, { sheet: SHEET, students: STUDENTS })

    expect(second).toMatchObject({ added: 0, updated: 1, skipped: 0 })
    expect(scores).toHaveLength(1)
    expect(scores[0].id, '更新时不该换 id').toBe(idBefore)
  })

  it('期中与期末是两条成绩，不会互相覆盖（身份里含考试名称）', () => {
    const scores = []
    const r = rowsOf(HEAD,
      '2024001,张三,期中考试,高等数学,70,100,4,2024-11-10',
      '2024001,张三,期末考试,高等数学,86,100,4,2025-01-10').rows
    mergeRows(scores, r, { sheet: SHEET, students: STUDENTS })
    expect(scores).toHaveLength(2)
    expect(scores.map(s => s.examName)).toEqual(['期中考试', '期末考试'])
  })

  it('同一场考试的几科是几条，不会互相覆盖（身份里含科目）', () => {
    const scores = []
    mergeRows(scores, rowsOf(HEAD,
      '2024001,张三,期末考试,高等数学,86',
      '2024001,张三,期末考试,大学英语,90').rows, { sheet: SHEET, students: STUDENTS })
    expect(scores).toHaveLength(2)
  })

  it('缺一个身份字段就不是一条完整成绩 → 跳过并点出缺什么', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf('学号,姓名,考试名称,分数', '2024001,张三,期末考试,86').rows,
      { sheet: SHEET, students: STUDENTS, detail: true })
    expect(stat.skipped).toBe(1)
    expect(stat.skippedRows[0].reason).toContain('科目')
  })

  it('表里没提供的列一个都不动（只带来分数那列时，学分照旧）', () => {
    const scores = [{
      id: 'sc_1', studentName: '张三', examName: '期末考试', subject: '高等数学',
      score: 70, credit: 4, notes: '缓考后补录', createdAt: '2025-01-11'
    }]
    mergeRows(scores, rowsOf('学号,姓名,考试名称,科目,分数', '2024001,张三,期末考试,高等数学,86').rows,
      { sheet: SHEET, students: STUDENTS })
    expect(scores[0].score).toBe(86)
    expect(scores[0].credit).toBe(4)
    expect(scores[0].notes).toBe('缓考后补录')
    expect(scores[0].createdAt).toBe('2025-01-11')
  })

  it('分数不是数字 → 整行跳过，不当成 0 分收下', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf(HEAD, '2024001,张三,期末考试,高等数学,优秀').rows,
      { sheet: SHEET, students: STUDENTS, detail: true })
    expect(stat.skipped).toBe(1)
    expect(scores).toHaveLength(0)
    expect(stat.skippedRows[0].reason).toContain('优秀')
  })

  it('dryRun 数出来的数字与真跑一致，且一个字段都不动', () => {
    const scores = [{ id: 'sc_1', studentName: '张三', examName: '期末考试', subject: '高等数学', score: 70 }]
    const before = JSON.parse(JSON.stringify(scores))
    const r = rowsOf(HEAD, '2024001,张三,期末考试,高等数学,86', '2024002,李四,期末考试,高等数学,90', '2024099,赵六,期末考试,高等数学,80').rows

    const preview = mergeRows(scores, r, { sheet: SHEET, students: STUDENTS, dryRun: true })
    expect(scores).toEqual(before)
    expect(preview).toMatchObject({ added: 1, updated: 1, skipped: 1 })
    expect(mergeRows(scores, r, { sheet: SHEET, students: STUDENTS })).toEqual(preview)
  })
})

describe('成绩导入：行号与撤销', () => {
  it('失败明细带文件里的行号（表头是第 1 行）', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf(HEAD,
      '2024001,张三,期末考试,高等数学,86',
      '2024099,赵六,期末考试,高等数学,80').rows, { sheet: SHEET, students: STUDENTS, detail: true })

    expect(stat.skippedRows).toHaveLength(1)
    expect(stat.skippedRows[0].line).toBe(3)
  })

  it('不要求 detail 时，返回值里没有 skippedRows 这个键（老形状不变）', () => {
    const scores = []
    const stat = mergeRows(scores, rowsOf(HEAD, '2024001,张三,期末考试,高等数学,86').rows,
      { sheet: SHEET, students: STUDENTS })
    expect(stat).toEqual({ added: 1, updated: 0, skipped: 0 })
  })

  it('台账撤销后回到导入前的样子（成绩和学生走同一套撤销）', () => {
    const scores = [{ id: 'sc_1', studentName: '张三', examName: '期末考试', subject: '高等数学', score: 70 }]
    const before = JSON.parse(JSON.stringify(scores))
    const stat = mergeRows(scores, rowsOf(HEAD,
      '2024001,张三,期末考试,高等数学,86',
      '2024002,李四,期末考试,高等数学,90').rows, { sheet: SHEET, students: STUDENTS, journal: true })

    expect(scores).toHaveLength(2)
    const r = undoImportMerge(scores, stat.undo)
    expect(r).toEqual({ removed: 1, restored: 1, missing: 0 })
    expect(scores).toEqual(before)
  })
})

describe('signature：认身份那一条规则', () => {
  it('keyAll：主键缺一个就认不出身份', () => {
    expect(signature({ studentName: '张三', subject: '高数', examName: '期末' }, SHEET)).toBeTruthy()
    expect(signature({ studentName: '张三', subject: '高数', examName: '' }, SHEET)).toBe(null)
    expect(signature({ studentName: '', subject: '高数', examName: '期末' }, SHEET)).toBe(null)
  })

  it('学生的规则：有学号按学号，没学号才按姓名+班级（两类永不相等）', () => {
    const S = DATA_SHEETS.students
    const withNo = signature({ studentNo: '1', name: '张三', class: '一班' }, S)
    const noNo = signature({ studentNo: '', name: '张三', class: '一班' }, S)
    expect(withNo).not.toBe(noNo)
    // 姓名有、班级空 —— 旧实现允许（照旧按"姓名 + 空班级"认人）
    expect(signature({ studentNo: '', name: '张三' }, S)).toBeTruthy()
    // 连姓名都没有 → 认不出，这类行不能落库
    expect(signature({ studentNo: '', name: '', class: '一班' }, S)).toBe(null)
  })

  it('不是对象、或没有声明时安静返回 null', () => {
    expect(signature(null, SHEET)).toBe(null)
    expect(signature('张三', SHEET)).toBe(null)
    expect(signature({}, {})).toBe(null)
  })
})
