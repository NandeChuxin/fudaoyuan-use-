import { describe, it, expect } from 'vitest'
import { profileSheet, columnProfile, fillMergedHeaders } from '../src/renderer/src/utils/fileProfile.js'
import { sniffKind, readImportFile, resolveKind } from '../src/renderer/src/utils/importFileReader.js'

function sheet(matrix, extras = {}) {
  return { name: 'Sheet1', index: 0, matrix, lines: matrix.map((_, i) => i + 1), merges: [], ...extras }
}

describe('classifyNonDataRow', () => {
  it('合计行被标出且不进入数据', () => {
    const p = profileSheet(sheet([['姓名', '分数'], ['张三', '90'], ['合计', '90']]))
    expect(p.summaryRows.length).toBe(1)
    expect(p.summaryRows[0].kind).toBe('sum')
    expect(p.dataRowCount).toBe(1)
  })

  it('备注/说明行被标为 note', () => {
    const p = profileSheet(sheet([['姓名', '分数'], ['张三', '90'], ['备注：以上为示例', '']]))
    expect(p.summaryRows.some((r) => r.kind === 'note')).toBe(true)
  })

  it('重复表头行被标出', () => {
    const p = profileSheet(sheet([['姓名', '学号'], ['张三', '2024001'], ['姓名', '学号'], ['李四', '2024002']]))
    expect(p.summaryRows.some((r) => r.kind === 'repeat-header')).toBe(true)
    expect(p.dataRowCount).toBe(2)
  })
})

describe('columnProfile', () => {
  it('学号列识别为 studentNo 主键候选', () => {
    const p = columnProfile([['2024001', '张三'], ['2024002', '李四'], ['2024003', '王五']], 0)
    expect(p.keyCandidate?.kind).toBe('studentNo')
  })
  it('中文短词识别为 name 候选', () => {
    const p = columnProfile([['张三'], ['李四'], ['王五']], 0)
    expect(p.keyCandidate?.kind).toBe('name')
  })
})

describe('fillMergedHeaders', () => {
  it('合并单元格大类回填到空白区，不覆盖已有文字', () => {
    const m = [['基础信息', '', '', '成绩', ''], ['姓名', '学号', '班级', '总分', '排名']]
    const merges = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }, { s: { r: 0, c: 3 }, e: { r: 0, c: 4 } }]
    const out = fillMergedHeaders(m, merges)
    expect(out[0][1]).toBe('基础信息')
    expect(out[0][2]).toBe('基础信息')
    expect(out[0][4]).toBe('成绩')
    expect(out[1][0]).toBe('姓名')
  })
})

describe('profileSheet 表头容错', () => {
  it('表头不在第一行（标题行）仍正确下移', () => {
    const p = profileSheet(sheet([['2024级综测表'], ['姓名', '总分'], ['张三', '90']]))
    expect(p.headers[0]).toBe('姓名')
    expect(p.dataRowCount).toBe(1)
  })
  it('空表头保留为第 N 列（未命名）而非丢列', () => {
    const p = profileSheet(sheet([['姓名', '', '学号'], ['张三', 'x', '2024001']]))
    expect(p.headers.length).toBe(3)
    expect(p.headers[1]).toContain('未命名')
  })
  it('重复表头按位置区分但保留原名', () => {
    // 表头行两列同名，数据行是明显数字/学号形态，确保表头行被正确选中
    const p = profileSheet(sheet([['姓名', '姓名', '学号'], ['张三', '李四', '2024001']]))
    expect(p.headerMeta[1].duplicateOf).toBe(0)
    const idx = p.headers[1]
    expect(idx).toBe('姓名')
  })
})

describe('resolveKind 类型分派', () => {
  it('pdf/docx/图片/表格扩展名落到对应解析类型', () => {
    expect(resolveKind('pdf', 'pdf')).toBe('pdf')
    expect(resolveKind('docx', 'zip')).toBe('docx')
    expect(resolveKind('png', null)).toBe('image')
    expect(resolveKind('xlsx', 'zip')).toBe('xlsx')
    expect(resolveKind('tsv', null)).toBe('tsv')
  })
})

describe('sniffKind 魔数嗅探', () => {
  it('识别 ZIP 与 PDF 与 OLE2 头', () => {
    expect(sniffKind(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe('zip')
    expect(sniffKind(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBe('pdf')
    expect(sniffKind(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toBe('xls')
    expect(sniffKind(new Uint8Array([1, 2, 3]))).toBe(null)
  })
})

describe('readImportFile', () => {
  function fakeFile(name, text) {
    const bytes = new TextEncoder().encode(text)
    return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
  }
  it('TSV 按制表符切分', async () => {
    const p = await readImportFile(fakeFile('名单.tsv', '姓名\t学号\n张三\t2024001\n'))
    expect(p.sheets[0].headers[0]).toBe('姓名')
    expect(p.sheets[0].headers[1]).toBe('学号')
    expect(p.sheets[0].dataRowCount).toBe(1)
  })
  it('不支持的类型返回可读错误而非崩溃', async () => {
    const p = await readImportFile(fakeFile('x.xyz', 'whatever'))
    expect(p.error).toContain('不支持')
  })
  it('txt 自动探测分隔符', async () => {
    const p = await readImportFile(fakeFile('名单.txt', '姓名,学号\n张三,2024001'))
    expect(p.sheets[0].headers[0]).toBe('姓名')
  })
  it('超过大小上限返回可读错误 + tooLarge 标记', async () => {
    const p = await readImportFile(fakeFile('大.csv', '姓名,学号\n张三,2024001'), { maxBytes: 5 })
    expect(p.error).toContain('过大')
    expect(p.tooLarge).toBe(true)
  })
  it('取消信号返回 aborted', async () => {
    const ctrl = new AbortController()
    ctrl.abort()
    const p = await readImportFile(fakeFile('名单.csv', '姓名,学号\n张三,2024001'), { signal: ctrl.signal })
    expect(p.aborted).toBe(true)
  })
})
