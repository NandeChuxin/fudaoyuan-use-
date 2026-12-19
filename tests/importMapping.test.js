import { describe, it, expect } from 'vitest'
import { SYNONYMS } from '../src/renderer/src/utils/dataSheets.js'
import {
  normalizeHeader, similarity, suggestFields, suggestForHeaders, describeSuggestions, MIN_SUGGEST_SCORE,
  inferCellType
} from '../src/renderer/src/utils/importMapping.js'

/**
 * 导入列名的「猜一猜」（第 6 期）。
 *
 * 用的是**真实的** SYNONYMS 表（从 dataSheets 里拿），不是自己抄一份 ——
 * 那样表改了、用例还绿，而用户看到的建议已经不对了。
 */

describe('normalizeHeader：与 matchIn 同一套归一化', () => {
  it('去掉括号补充、空白、标点，并转小写', () => {
    expect(normalizeHeader('学生姓名（必填）')).toBe('学生姓名')
    expect(normalizeHeader(' 学 号 ')).toBe('学号')
    expect(normalizeHeader('Student_No')).toBe('studentno')
    expect(normalizeHeader('班级：')).toBe('班级')
  })
  it('空值给空串，不抛', () => {
    expect(normalizeHeader(null)).toBe('')
    expect(normalizeHeader(undefined)).toBe('')
  })
})

describe('similarity：字符重合 + 首尾加成', () => {
  it('完全一样 → 1；互相包含 → 0.9', () => {
    expect(similarity('学号', '学号')).toBe(1)
    expect(similarity('学生姓名', '姓名')).toBe(0.9)
    expect(similarity('学籍号', '学号')).toBeGreaterThan(0)
  })
  it('八竿子打不着 → 很低', () => {
    expect(similarity('爱好', '身份证号')).toBeLessThan(MIN_SUGGEST_SCORE)
  })
})

describe('suggestFields：只提示，低于阈值就不说', () => {
  it('「学号编码」这种 matchIn 认不出的写法 → 猜得出 studentNo', () => {
    // 「学号编码」不含「学号」也不含「编号」，精确匹配够不着 —— 这正是这一层存在的意义
    const got = suggestFields('学号编码', { synonyms: SYNONYMS })
    expect(got[0].field).toBe('studentNo')
    expect(got[0].label).toBe('学号')
    expect(got[0].score).toBeGreaterThanOrEqual(MIN_SUGGEST_SCORE)
  })
  it('完全不相干的列名 → 一条建议都不给（给错的比不给更糟）', () => {
    expect(suggestFields('爱好', { synonyms: SYNONYMS })).toEqual([])
    expect(suggestFields('', { synonyms: SYNONYMS })).toEqual([])
  })
  it('exclude 里的字段不再建议（已经认掉的不重复提示）', () => {
    const got = suggestFields('学号编码', { synonyms: SYNONYMS, exclude: ['studentNo'] })
    expect(got.some(s => s.field === 'studentNo')).toBe(false)
  })
  it('limit 与 minScore 都生效；按分数降序', () => {
    const many = suggestFields('学号编码', { synonyms: SYNONYMS, limit: 5, minScore: 0 })
    expect(many.length).toBeLessThanOrEqual(5)
    for (let i = 1; i < many.length; i++) expect(many[i - 1].score).toBeGreaterThanOrEqual(many[i].score)
    expect(suggestFields('学号编码', { synonyms: SYNONYMS, minScore: 0.99 })).toEqual([])
  })
  it('**ASCII 不能按字符集算**：notes 不该拿到 studentNo 的建议', () => {
    // 字符集 Jaccard 下 notes 与 studentno 重合 5/6=0.83，会误报；ASCII 走 trigram 重合度
    const got = suggestFields('notes', { synonyms: SYNONYMS })
    expect(got.some(s => s.field === 'studentNo')).toBe(false)
  })
  it('ASCII 写得规整时照样认得出（别把这条路一起关了）', () => {
    const got = suggestFields('studentno', { synonyms: SYNONYMS })
    expect(got[0] && got[0].field).toBe('studentNo')
  })
})

describe('suggestForHeaders / describeSuggestions：对话框直接用的形状', () => {
  it('每个没认出来的列各带一份建议；没建议的也保留（要说清真的不认识）', () => {
    const out = suggestForHeaders(['学籍号', '爱好'], { synonyms: SYNONYMS })
    expect(out).toHaveLength(2)
    expect(out[0].header).toBe('学籍号')
    expect(out[0].suggestions[0].field).toBe('studentNo')
    expect(out[1].suggestions).toEqual([])
  })
  it('拼成人话：有建议的说「大概是 X」，没建议的原样返回', () => {
    const out = suggestForHeaders(['学籍号', '爱好'], { synonyms: SYNONYMS })
    expect(describeSuggestions(out[0])).toBe('学籍号（大概是「学号」？）')
    expect(describeSuggestions(out[1])).toBe('爱好')
  })
  it('非数组 / 空输入不抛', () => {
    expect(suggestForHeaders(null)).toEqual([])
    expect(suggestForHeaders([])).toEqual([])
  })
})

describe('inferCellType：未识别列弹窗里的「推断类型」', () => {
  it('按样例值推断，空值给「未知」', () => {
    expect(inferCellType('')).toBe('未知')
    expect(inferCellType(null)).toBe('未知')
    expect(inferCellType(undefined)).toBe('未知')
    expect(inferCellType('   ')).toBe('未知')
  })
  it('日期 / 数字 / 开关 / 文本', () => {
    expect(inferCellType('2026-10-08')).toBe('日期')
    expect(inferCellType('2026/10/08')).toBe('日期')
    expect(inferCellType('2026年10月08日')).toBe('日期')
    expect(inferCellType('86')).toBe('数字')
    expect(inferCellType('-3.5')).toBe('数字')
    expect(inferCellType('是')).toBe('开关')
    expect(inferCellType('false')).toBe('开关')
    expect(inferCellType('张三')).toBe('文本')
    expect(inferCellType('计算机1班')).toBe('文本')
  })
})
