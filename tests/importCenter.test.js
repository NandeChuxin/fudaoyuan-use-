import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { DATA_SHEETS } from '../src/renderer/src/utils/dataSheets.js'

const read = (p) => readFileSync(new URL(`../src/renderer/src/${p}`, import.meta.url), 'utf8')

describe('批量导入中心接线', () => {
  it('集合都由 DATA_SHEETS 生成，不写死数量', () => {
    // 关键集合必须在（防止被误删），但不锁死精确数量，新增集合不应让本测试失败。
    const ids = Object.values(DATA_SHEETS).map((s) => s.collection)
    expect(ids.length).toBeGreaterThanOrEqual(29)
    for (const key of ['students', 'scores', 'timetable', 'zongce', 'majorZongce', 'dorm', 'tasks', 'leave', 'psych']) {
      expect(ids).toContain(key)
    }
    const view = read('views/ImportCenter.vue')
    expect(view).toContain('Object.values(DATA_SHEETS)')
    expect(view).toContain('<ImportDialog')
    expect(view).toContain(':key="activeCollection"')
    expect(view).toContain('const CATEGORIES')
    expect(view).toContain('第一次用，按这个顺序')
    expect(view).toContain('import-search')
    expect(view).toContain('durableOnlyImports')
    expect(view).toContain('store.restoreImportBatch(batch.batchId)')
    expect(view).toContain('ClassPackageImportDialog')
    expect(view).toContain('导入班级交接包')
  })

  it('从 main 注册，路由保留但不占侧栏，设置数据栏提供统一入口', () => {
    const domain = read('domains/import-center/domain.js')
    expect(domain).toContain("id: 'import-center'")
    expect(domain).toContain("label: '批量导入'")
    expect(domain).toContain("group: '工作台'")
    expect(domain).toContain('hidden: true')
    expect(domain).toContain("path: '/import-center'")
    const registry = read('registerDomains.js')
    expect(registry).toContain("import './domains/import-center/domain'")
    const settings = read('components/settings/SettingsDataPane.vue')
    expect(settings).toContain('id="sec-import"')
    expect(settings).toContain("router.push('/import-center')")
  })

  it('各业务页接的是自己的 collection', () => {
    expect(read('views/Finance.vue')).toContain('collection="finance"')
    expect(read('views/Honor.vue')).toContain('collection="honor"')
    const comp = read('views/Comp.vue')
    expect(comp).toContain("'comp'")
    expect(comp).toContain("'comp_awards'")
    expect(comp).toContain("'comp_works'")
    expect(comp).toContain(':collection="importCollection"')
    expect(read('views/Scores.vue')).toContain('collection="zongce"')
  })
})
