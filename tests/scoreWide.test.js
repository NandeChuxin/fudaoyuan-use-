import { describe, it, expect } from 'vitest'
import { asScoreWide, parseScoreWide, examMetaFromFileName } from '../src/renderer/src/utils/scoreWide.js'
import { parseCsvTable } from '../src/renderer/src/utils/importer.js'

/**
 * 成绩「宽表」导入（期末成绩汇总表）：一行一个学生、多门课各占一列。
 *
 * 钉住四件事：
 *   ① 身份列（姓名 / 学号 / 班级）认出来，科目列**靠结构特征**（`科目名[序号]`）认，
 *      不写死任何科目名 —— 下一学期的课程不一样也能导；
 *   ② 转置：一行 × 每个非空科目格 → 一条"谁 + 科目 + 分数"的长表成绩，
 *      空科目格（缺考/缺分）跳过，不计成假成绩；
 *   ③ 派生汇总列（算术平均分 / 排名 / 绩点 / 学分绩点和）**不导入**；
 *   ④ 考试名称与学期从文件名自动认（「春季学期」归一到官方「学年第X学期」）。
 */

const HEAD = '姓名,学号,算术平均分,算术平均分排名,平均绩点,班级,机械原理[2],高等数学[1],形势与政策Ⅳ[17]'

describe('asScoreWide：识别宽表形状', () => {
  it('有身份列 + 多个科目列 → 认成宽表，且不写死科目名', () => {
    const t = parseCsvTable(`${HEAD}\n张三,2024001,88,1,3.6,机2406-1,68,92,96`)
    const wide = asScoreWide(t)
    expect(wide).toBeTruthy()
    expect(wide.idCols.map(i => t.headers[i])).toEqual(['姓名', '学号', '班级'])
    expect(wide.subjectCols.map(i => t.headers[i])).toEqual(['机械原理[2]', '高等数学[1]', '形势与政策Ⅳ[17]'])
    // 汇总列不混进科目列
    expect(wide.subjectCols.map(i => t.headers[i])).not.toContain('算术平均分')
  })

  it('只有身份列、没有科目列 → 不当作宽表（回落长表列映射）', () => {
    const t = parseCsvTable('姓名,学号,班级\n张三,2024001,机2406-1')
    expect(asScoreWide(t)).toBe(null)
  })

  it('科目列太少（< 2）→ 不当作宽表', () => {
    const t = parseCsvTable('姓名,学号,高等数学[1]\n张三,2024001,92')
    expect(asScoreWide(t)).toBe(null)
  })
})

describe('parseScoreWide：转置成长表成绩', () => {
  it('一行 × 每个非空科目格 = 一条成绩；空科目格跳过', () => {
    const t = parseCsvTable(
      `${HEAD}\n`
      + '张三,2024001,88,1,3.6,机2406-1,68,92,96\n'
      + '李四,2024002,80,2,3.2,机2406-1,75,,88'   // 高等数学缺分
    )
    const wide = asScoreWide(t)
    const out = parseScoreWide(wide, { examName: '2025-2026春季学期期末', term: '2025-2026学年第二学期' })

    // 张三 3 门全有 → 3 条；李四缺高等数学 → 2 条
    expect(out.rows).toHaveLength(5)
    expect(out.rows[0]).toEqual({
      studentName: '张三', studentNo: '2024001', className: '机2406-1',
      subject: '机械原理', score: '68',
      examName: '2025-2026春季学期期末', term: '2025-2026学年第二学期'
    })
    // 科目名去掉了 [序号] 尾缀
    expect(out.rows[2].subject).toBe('形势与政策Ⅳ')
    // 李四的「高等数学」没转出成绩（空分跳过）
    expect(out.rows.filter(r => r.studentName === '李四').map(r => r.subject)).toEqual(['机械原理', '形势与政策Ⅳ'])
    // 汇总列（算术平均分等）没有成为任何一条的 subject
    expect(out.rows.map(r => r.subject)).not.toContain('算术平均分')
  })

  it('不注入 examName / term 时，两条不落（留给调用方补）', () => {
    const t = parseCsvTable(`${HEAD}\n张三,2024001,88,1,3.6,机2406-1,68,92,96`)
    const out = parseScoreWide(asScoreWide(t), {})
    expect('examName' in out.rows[0]).toBe(false)
    expect('term' in out.rows[0]).toBe(false)
  })
})

describe('examMetaFromFileName：从文件名认考试名称与学期', () => {
  it('「机2406-1班2025-2026春季学期期末.xlsx」→ 考试名 + 学期', () => {
    expect(examMetaFromFileName('机2406-1班2025-2026春季学期期末.xlsx')).toEqual({
      examName: '2025-2026春季学期期末',
      term: '2025-2026学年第二学期'
    })
  })
  it('秋季学期归一到第一学期', () => {
    expect(examMetaFromFileName('机2406-1班2025-2026秋季学期期中.xlsx').term).toBe('2025-2026学年第一学期')
  })
  it('文件名里已是官方写法也认得', () => {
    expect(examMetaFromFileName('机2406-1班2025-2026学年第二学期期末.xlsx').term).toBe('2025-2026学年第二学期')
  })
  it('认不出学期时 term 为空（考试名称仍取主体，交给补全弹窗）', () => {
    expect(examMetaFromFileName('成绩表.xlsx')).toEqual({ examName: '成绩表', term: '' })
  })
})
