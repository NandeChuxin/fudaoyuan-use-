// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { appGlobal, installCanvasStub, installElectronApi, makeStoreState } from './helpers/mountView.js'

/**
 * 问题 1（辅导员端）：导入名单后「学生名单」仍空白。
 *
 * 根因：导入成功时 store.students 已响应式更新，但页面还停在旧的班级视图
 * （filterClass / workspaceClass 持久化），`onImported` 只清了搜索词，没回到
 * 「全部学生」——于是新导入的、属于别班的名单被旧班级筛选挡在视野外，
 * 界面看着像「导进去了但名单还是空」，重进页面（keep-alive / workspaceClass 恢复旧班）
 * 依然空白。
 *
 * 这里真实挂载 Students.vue，先进到「计算机1班」，再触发导入完成事件，
 * 断言页面回到「全部学生」、能看见新导入的另一班学生。
 */

const storeState = makeStoreState({
  settings: { workspaceClass: '计算机1班' },
  students: [
    { id: 's1', name: '张三', class: '计算机1班', gender: '男', status: '在读' }
  ]
})

vi.mock('../../src/renderer/src/stores/appStore.js', () => ({ useAppStore: () => storeState }))
installElectronApi()
installCanvasStub()

const Students = (await import('../../src/renderer/src/views/Students.vue')).default

async function mountAndEnterClass () {
  const w = mount(Students, { global: appGlobal() })
  await w.vm.$nextTick()
  // 初始 workspaceClass=计算机1班 → immediate watch 会进到该班视图
  await w.vm.$nextTick()
  return w
}

describe('学生页：导入完成后回到全部学生（问题 1）', () => {
  it('停在旧班级视图时导入别班名单，onImported 会重置视图、新名单立即可见', async () => {
    const w = await mountAndEnterClass()
    // 当前停在该班视图：只有张三
    expect(w.text()).toContain('张三')

    // 模拟导入了一份「计算机2班」的名单进 store
    storeState.students = [
      { id: 's1', name: '张三', class: '计算机1班', gender: '男', status: '在读' },
      { id: 's2', name: '新导入同学', class: '计算机2班', gender: '女', status: '在读' }
    ]
    // 触发导入完成（ImportAction 的 @done → onImported）
    const importAction = w.findComponent({ name: 'ImportAction' })
    expect(importAction.exists(), '学生页应挂共用的 ImportAction 导入入口').toBe(true)
    importAction.vm.$emit('done', {})
    await w.vm.$nextTick()
    await w.vm.$nextTick()

    // 修复后：回到「全部学生」视图，两个班的学生都应可见
    const text = w.text()
    expect(text, '导入后新班名单应立即可见').toContain('新导入同学')
    expect(text, '旧班学生也不应消失').toContain('张三')
  })
})
