import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { getMenus, getDomains, getRoutes, domainAt } from '../src/renderer/src/domains/registry.js'

// 域注册是 side-effect import（与 main.js 里那一串同构）。测试里也要自己引一遍，
// 否则 registry 的 domains 是空的，getMenus() 返回 []，下面的断言全部"因为没数据"
// 而失败 —— 那种红是假红，看不出分组到底对不对。
import '../src/renderer/src/domains/home/domain'
import '../src/renderer/src/domains/class-profile/domain'
import '../src/renderer/src/domains/tasks/domain'
import '../src/renderer/src/domains/announcements/domain'
import '../src/renderer/src/domains/task-collect/domain'
import '../src/renderer/src/domains/applications/domain'
import '../src/renderer/src/domains/students/domain'
import '../src/renderer/src/domains/talks/domain'
import '../src/renderer/src/domains/attendance/domain'
import '../src/renderer/src/domains/dorm/domain'
import '../src/renderer/src/domains/leave/domain'
import '../src/renderer/src/domains/pcontact/domain'
import '../src/renderer/src/domains/stay/domain'
import '../src/renderer/src/domains/discipline/domain'
import '../src/renderer/src/domains/warnhelp/domain'
import '../src/renderer/src/domains/scores/domain'
import '../src/renderer/src/domains/timetable/domain'
import '../src/renderer/src/domains/finance/domain'
import '../src/renderer/src/domains/honor/domain'
import '../src/renderer/src/domains/comp/domain'
import '../src/renderer/src/domains/party/domain'
import '../src/renderer/src/domains/org/domain'
import '../src/renderer/src/domains/meeting/domain'
import '../src/renderer/src/domains/focus/domain'
import '../src/renderer/src/domains/psych/domain'
import '../src/renderer/src/domains/safety/domain'
import '../src/renderer/src/domains/graduate/domain'
import '../src/renderer/src/domains/alumni/domain'
import '../src/renderer/src/domains/policy/domain'
import '../src/renderer/src/domains/feeds/domain'
import '../src/renderer/src/domains/docs/domain'
import '../src/renderer/src/domains/settings/domain'
import '../src/renderer/src/domains/health/domain'
import '../src/renderer/src/domains/ai/domain'
import '../src/renderer/src/domains/logs/domain'
import '../src/renderer/src/domains/models/domain'
import '../src/renderer/src/domains/help/domain'
import '../src/renderer/src/domains/import-center/domain'
import '../src/renderer/src/domains/cadre-export/domain'
import '../src/renderer/src/domains/cadre-collab/domain'
import '../src/renderer/src/domains/cadre-appointments/domain'
import '../src/renderer/src/domains/system-admin/domain'
import '../src/renderer/src/domains/zongce-mine/domain'
import '../src/renderer/src/domains/zongce-review/domain'
import '../src/renderer/src/domains/reviews/domain'

/**
 * 侧边栏分组（审查 D4）。
 *
 * 改之前「政策与信息」这两个入口（政策智库、信息采集）挂在「就业与资料」下：
 * 一边是"查依据"、一边是"把外部信息取回来"，都跟就业、跟班务资料不是一回事 ——
 * 要找政策不会想到去"就业"那一栏里翻。
 *
 * 分组这件事有两处会**静默**出错，所以在这里钉住：
 *   ① 域里写的 `group` 与 registry 排序表里那个键必须一字不差 —— 差一个字不报错，
 *      只会在 `?? 99` 上掉到侧边栏最后；这一栏以前就不在表里；
 *   ② main.js 里 import 的域与真正注册上的域必须一致 —— 漏一个文件，
 *      菜单里就少一整项，而控制台一个字都没有。
 */

describe('D4 · 政策与信息 独立成组', () => {
  const menus = getMenus()
  const groupNamed = (name) => menus.find(g => g.name === name)

  it('政策智库与信息采集在「政策与信息」里，且相邻', () => {
    const group = groupNamed('政策与信息')
    expect(group, '没有「政策与信息」这一组').toBeTruthy()
    expect(group.items.map(i => i.label)).toEqual(['政策智库', '信息采集'])
  })

  it('它们不再挂在「就业与资料」下', () => {
    const group = groupNamed('就业与资料')
    expect(group).toBeTruthy()
    const labels = group.items.map(i => i.label)
    expect(labels).not.toContain('政策智库')
    expect(labels).not.toContain('信息采集')
    // 就业与资料这一栏还在，里面是就业与班务资料
    expect(labels).toContain('毕业生就业')
    expect(labels).toContain('资料库')
  })

  it('「就业与资料」的顺序是 毕业生就业 → 往届毕业生 → 资料库', () => {
    // 2026-10-06：往届毕业生从「学生事务」挪到这里，要求紧跟毕业生就业。
    // 顺序靠显式 order（graduate 默认 0 / alumni 1 / docs 2）——
    // 若谁把 order 去掉，就只剩 main.js 的注册顺序在兜底，那不是能靠读代码看出来的东西。
    const labels = groupNamed('就业与资料').items.map(i => i.label)
    expect(labels).toEqual(['毕业生就业', '往届毕业生', '资料库'])
  })

  it('撤掉的两个栏目不在任何一组里', () => {
    // 「工作素材」「学习助手」连同域、视图、数据集合一起删了（2026-10-06）。
    // 侧边栏是遍历域注册生成的，所以这里断言的是"注册表里真的没有了"。
    const all = getMenus().flatMap(g => g.items.map(i => i.label))
    expect(all).not.toContain('工作素材')
    expect(all).not.toContain('学习助手')
    expect(getDomains().map(d => d.id)).not.toContain('material')
    expect(getDomains().map(d => d.id)).not.toContain('learning')
  })

  it('往届毕业生离开了「学生事务」组', () => {
    expect(groupNamed('学生事务').items.map(i => i.label)).not.toContain('往届毕业生')
  })

  it('排序：政策与信息排在就业与资料之后、系统之前', () => {
    const names = menus.map(g => g.name)
    expect(names.indexOf('政策与信息')).toBeGreaterThan(names.indexOf('就业与资料'))
    expect(names.indexOf('政策与信息')).toBeLessThan(names.indexOf('系统'))
  })

  it('排序表没有漏掉任何一个分组（漏了会静默掉到末尾）', () => {
    // getGroupOrder 认不出来就给 99，而「系统」是最后一名。
    // 谁排在「系统」后面，就说明它的组名没写进那张表。
    const names = menus.map(g => g.name)
    const sysAt = names.indexOf('系统')
    const strays = names.filter((n, i) => i > sysAt)
    expect(strays, `这些分组不在排序表里：${strays.join('、')}`).toEqual([])
  })

  it('每个分组下至少有一个入口（空组会渲染出一个只有标题的栏）', () => {
    for (const g of menus) {
      expect(g.items.length, `「${g.name}」是空组`).toBeGreaterThan(0)
    }
  })

  it('共享域注册清单与注册上的域一一对应（漏一个 = 菜单少一项，且不报错）', () => {
    const registrySource = readFileSync(
      new URL('../src/renderer/src/registerDomains.js', import.meta.url),
      'utf8'
    )
    const declared = [...registrySource.matchAll(/import '\.\/domains\/([\w-]+)\/domain'/g)].map(m => m[1])
    expect(declared.length).toBeGreaterThan(20)
    const registered = new Set([
      ...getDomains({ edition: 'counselor' }).map(d => d.id),
      ...getDomains({ edition: 'cadre' }).map(d => d.id)
    ])
    expect([...registered].sort()).toEqual([...declared].sort())
  })
})

describe('双产品 edition 过滤', () => {
  it('班委端保持与辅导员端功能一致，只少谈心谈话/家长联系/往届毕业生、多班委协作域（Q-2）', () => {
    const counselor = getDomains({ edition: 'counselor' }).map(d => d.id)
    const cadre = getDomains({ edition: 'cadre' }).map(d => d.id)

    expect(counselor).toEqual(expect.arrayContaining(['policy', 'feeds', 'health', 'settings']))
    // Q-2：辅导员专属栏目从班委端移除（数据保留，仅不可见）。
    // 班级画像（P3-3）是跨班汇总看板，班委端是单班工作区，同样仅辅导员可见。
    // B（2026-11-02）：毕业生就业（毕业生去向）同样仅辅导员端可见。
    // 综测审核（zongce-review）仅辅导员端：班委端由 MyZongce 初审入口承载，
    // 学习委员不拥有成绩/综测导入与审核权限。
    const counselorOnly = ['talks', 'pcontact', 'alumni', 'class-profile', 'graduate', 'cadre-appointments', 'system-admin', 'zongce-review']
    expect(cadre).toEqual(expect.arrayContaining(counselor.filter(id => !counselorOnly.includes(id))))
    expect(counselor).toEqual(expect.arrayContaining(counselorOnly))
    // C-6：班委协作域收敛为「班内协作」；交接导出隐藏侧栏但域仍注册。
    expect(cadre).toEqual(expect.arrayContaining(['policy', 'feeds', 'health', 'settings', 'cadre-collab', 'cadre-export']))
    expect(cadre).toEqual(expect.arrayContaining(['students', 'attendance', 'ai', 'help', 'logs', 'import-center']))
    expect(counselor).not.toEqual(expect.arrayContaining(['cadre-collab', 'cadre-export']))
  })

  it('班委端设置保留共享能力，但班级管理锁定单班', () => {
    const settings = readFileSync(new URL('../src/renderer/src/views/Settings.vue', import.meta.url), 'utf8')
    const pane = readFileSync(new URL('../src/renderer/src/components/settings/SettingsProfilePane.vue', import.meta.url), 'utf8')
    expect(settings).toContain('isCadreEdition')
    expect(settings).toContain("s.actionName === 'add-class'")
    expect(pane).toContain('v-if="!isCadre"')
    expect(pane).toContain('c.registered && !isCadre')
    expect(pane).toContain('班委端只绑定当前班级')
  })

  it('班委端菜单与路由包含共享能力，并保留班内协作入口（C-6）', () => {
    // 与侧边栏同口径：sidebarHidden 的项不进菜单（navigationPrefs 的过滤）。
    const menuPaths = getMenus({ edition: 'cadre' }).flatMap(g => g.items.filter(i => !i.sidebarHidden).map(i => i.path))
    const routePaths = getRoutes({ edition: 'cadre' }).map(r => r.path)
    expect(menuPaths).toEqual(expect.arrayContaining(['/policy', '/feeds', '/students', '/cadre-collab']))
    // 交接导出侧栏隐藏但仍注册路由（协作页图标入口）。
    expect(menuPaths).not.toContain('/cadre-export')
    expect(routePaths).toEqual(expect.arrayContaining(['/policy', '/feeds', '/students', '/cadre-collab', '/cadre-export']))
    expect(domainAt('/policy', { edition: 'cadre' })?.id).toBe('policy')
    expect(domainAt('/students', { edition: 'cadre' })?.id).toBe('students')
  })
})

/**
 * 批次六 · 设置页重排：「本地模型」「数据体检」搬进设置页，侧边栏那一行撤掉。
 *
 * 撤的只是**菜单那一行**（registry 的 `hidden: true`），域本身照旧注册 ——
 * 那样 `/models`、`/health` 两条路由还在，Alt+9、通知中心的跳转、AI 问答里的
 * 体检意图都还能落到同一个页面上。
 *
 * 「撤掉但域还在」这种状态最容易出的错是两半都做了一半：
 *   · 只删菜单、顺手把域也删了 → 三条既有入口全 404，而这在界面上是"点了没反应"；
 *   · 或者只把视图挪走、域留着指向一个空文件 → 路由还在，页面白屏。
 * 所以这里两头都钉：菜单里没有，路由里有。
 */
describe('批次六 · 两个域隐去侧边栏入口（不是删域）', () => {
  const allPaths = getMenus().flatMap(g => g.items.map(i => i.path))
  const routePaths = getRoutes().map(r => r.path)

  it('「本地模型」「数据体检」不再占侧边栏的一行', () => {
    expect(allPaths).not.toContain('/models')
    expect(allPaths).not.toContain('/health')
  })

  it('域本身还在，两条路由照样注册（Alt+9 / 通知中心 / AI 意图都指着它们）', () => {
    const ids = getDomains().map(d => d.id)
    expect(ids).toContain('models')
    expect(ids).toContain('health')
    expect(routePaths).toContain('/models')
    expect(routePaths).toContain('/health')
  })

  it('批量导入不占侧栏，但路由仍在（引导/命令面板/业务页要用）', () => {
    expect(allPaths).not.toContain('/import-center')
    expect(getDomains().map(d => d.id)).toContain('import-center')
    expect(routePaths).toContain('/import-center')
  })

  it('「系统」这一组还有 操作日志 / 设置，没有因为撤两行变成空组', () => {
    const sys = getMenus().find(g => g.name === '系统')
    expect(sys, '没有「系统」这一组').toBeTruthy()
    const labels = sys.items.map(i => i.label)
    expect(labels).toContain('设置')
    expect(labels.length).toBeGreaterThanOrEqual(2)
  })
})

/**
 * K 批（2026-10-15）· AI 入口方向反转：原来是「系统组 + hidden」（侧边栏不挂入口），
 * 现在侧栏是**第一入口**——进「工作台」组第一位，点击进 /ai 整页（用户拍板）。
 * 另一头也钉住：路由必须还在（命令面板、快捷键、旧通知都指向 /ai）。
 */
describe('AI 助手进侧边栏（K1）', () => {
  it('/ai 出现在「工作台」组的第一位，标签为「AI 助手」', () => {
    const work = getMenus().find(g => g.name === '工作台')
    expect(work, '没有「工作台」这一组').toBeTruthy()
    expect(work.items[0].path).toBe('/ai')
    expect(work.items[0].label).toBe('AI 助手')
  })

  it('域不再 hidden：菜单与路由同时存在', () => {
    expect(getRoutes().map(r => r.path)).toContain('/ai')
    expect(getDomains().map(d => d.id)).toContain('ai')
  })

  it('AI 与模型页挂 ai.chat；基础版不显示，标准版显示', () => {
    const ai = getDomains().find(d => d.id === 'ai')
    const models = getDomains().find(d => d.id === 'models')
    expect(ai.featureFlag).toBe('ai.chat')
    expect(models.featureFlag).toBe('ai.chat')
    const basic = getMenus({ allow: () => false })
    const standard = getMenus({ allow: () => true })
    expect(basic.some(g => g.items.some(i => i.path === '/ai'))).toBe(false)
    expect(standard.some(g => g.items.some(i => i.path === '/ai'))).toBe(true)
  })
})
