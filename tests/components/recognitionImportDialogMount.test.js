// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('../../src/renderer/src/ai/recognition', () => ({
  buildRecognitionReport: vi.fn(async () => ({ ok: false, error: 'unused' }))
}))
vi.mock('../../src/renderer/src/ai/import/service', () => ({
  createImportProposal: vi.fn(),
  confirmImportProposal: vi.fn(),
  refineImportProposal: vi.fn()
}))
vi.mock('../../src/renderer/src/utils/llmClient', () => ({
  llmGenerate: vi.fn(async () => ({ ok: false }))
}))

import RecognitionImportDialog from '../../src/renderer/src/components/import/RecognitionImportDialog.vue'

describe('RecognitionImportDialog 挂载行为', () => {
  it('首屏选文件，展示本地/离线圈语义，接受 xlsx/csv/tsv/txt/json', () => {
    const w = mount(RecognitionImportDialog, {
      props: { modelValue: true },
      global: {
        stubs: {
          teleport: true,
          'el-dialog': { inheritAttrs: false, template: '<div class="dialog-stub"><slot /><slot name="footer" /></div>' },
          'el-button': { inheritAttrs: false, props: ['disabled', 'type', 'size'], template: '<button :disabled="disabled"><slot /></button>' }
        }
      }
    })
    expect(w.text()).toContain('本机')
    expect(w.text()).toContain('不联网')
    expect(w.text()).toContain('选择表格 / 文件')
    const input = w.find('input[type="file"]')
    expect(input.exists()).toBe(true)
    expect(input.attributes('accept')).toContain('.xlsx')
    expect(input.attributes('accept')).toContain('.tsv')
    expect(input.attributes('accept')).toContain('.txt')
    expect(input.attributes('accept')).toContain('.json')
    w.unmount()
  })
})
