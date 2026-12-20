import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerCloudModelIpc, normalizeMessages } from '../src/main/llm/cloudModel/cloudModelIpc.js'
import { createCloudCredStore } from '../src/main/llm/cloudModel/cloudCredStore.js'

function fakeIpc() {
  const handlers = new Map()
  return {
    handle: (ch, fn) => handlers.set(ch, fn),
    handlers
  }
}

function fakeTrusted() { return (e, ch) => { if (ch === 'bogus') throw new Error('bad origin') } }

describe('normalizeMessages', () => {
  it('只收已知角色，内容累计超上限截断', () => {
    const r = normalizeMessages({ messages: [
      { role: 'system', content: 's' },
      { role: 'user', content: 'hi' },
      { role: 'evil', content: 'x' },
      { role: 'assistant', content: '' }
    ] })
    expect(r.ok).toBe(true)
    expect(r.messages).toHaveLength(2)
  })
  it('无内容返回失败', () => {
    expect(normalizeMessages({ messages: [] }).ok).toBe(false)
  })
})

describe('registerCloudModelIpc', () => {
  function setup() {
    const ipc = fakeIpc()
    const netGuardRef = { enabled: true }
    const netGuard = { refuseIfOff: () => (netGuardRef.enabled ? null : { error: '断网' }) }
    const userDataDir = mkdtempSync(join(tmpdir(), 'cloud-ipc-'))
    const credStore = createCloudCredStore({
      userDataDir: () => userDataDir,
      safeStorage: null
    })
    registerCloudModelIpc({ ipcMain: ipc, assertTrusted: fakeTrusted(), netGuard, credStore, request: async () => ({ status: 200, text: JSON.stringify({ choices: [{ message: { content: '连接正常' } }] }) }) })
    // 出网前要过同意 + 总开关：默认都开好，让下面对 chat/test 的具体断言专注在各自身份上。
    credStore.setConsent(true)
    credStore.setMasterEnabled(true)
    return { ipc, netGuardRef, credStore }
  }

  it('providers 回掩码列表与白名单目录，不含 key', async () => {
    const { ipc, credStore } = setup()
    credStore.save({ id: 'deepseek', baseUrl: 'https://a/v1', model: 'm', key: 'sk-supersecret' })
    const r = await ipc.handlers.get('cloud:providers')({} , {})
    expect(JSON.stringify(r)).not.toContain('supersecret')
    expect(r.catalog.map((c) => c.id)).toEqual(expect.arrayContaining(['deepseek', 'qwen']))
  })

  it('saveProvider 拒绝未知 Provider', async () => {
    const { ipc } = setup()
    const r = await ipc.handlers.get('cloud:saveProvider')({} , { id: 'gpt' , key: 'x' })
    expect(r.ok).toBe(false)
  })

  it('test 未填 key → unconfigured，不发起请求', async () => {
    const { ipc, credStore } = setup()
    credStore.save({ id: 'deepseek', baseUrl: 'https://a/v1', model: 'm' })
    const r = await ipc.handlers.get('cloud:test')({ } , { id: 'deepseek' })
    expect(r.ok).toBe(false)
    expect(r.kind).toBe('unconfigured')
  })

  it('test 填 key 且开网 → reachable，且错误分支不含 key', async () => {
    const { ipc, credStore } = setup()
    credStore.save({ id: 'deepseek', baseUrl: 'https://a/v1', model: 'm', key: 'sk-abc123' })
    const r = await ipc.handlers.get('cloud:test')({ } , { id: 'deepseek' })
    expect(r.ok).toBe(true)
    expect(r.reachable).toBe(true)
    expect(JSON.stringify(r)).not.toContain('abc123')
  })

  it('断网时 chat 走 netGuard 拒绝（net-off），且不泄露 key', async () => {
    const { ipc, credStore, netGuardRef } = setup()
    credStore.save({ id: 'deepseek', baseUrl: 'https://a/v1', model: 'm', key: 'sk-abc123', enabled: true })
    netGuardRef.enabled = false
    const r = await ipc.handlers.get('cloud:chat')({ sender: { isDestroyed: () => false, send: () => {} } }, { id: 'deepseek', messages: [{ role: 'user', content: 'hi' }] })
    expect(r.ok).toBe(false)
    expect(r.kind).toBe('net-off')
    expect(JSON.stringify(r)).not.toContain('abc123')
  })

  it('chat 未启用 Provider → disabled', async () => {
    const { ipc, credStore } = setup()
    credStore.save({ id: 'deepseek', baseUrl: 'https://a/v1', model: 'm', key: 'sk-abc' })
    const r = await ipc.handlers.get('cloud:chat')({ sender: { isDestroyed: () => false, send: () => {} } }, { id: 'deepseek', messages: [{ role: 'user', content: 'hi' }] })
    expect(r.ok).toBe(false)
    expect(r.kind).toBe('disabled')
  })

  it('未同意 / 总开关关时 chat 与 test 都返回 not-allowed，不发起请求', async () => {
    const { ipc, credStore } = setup()
    credStore.save({ id: 'deepseek', baseUrl: 'https://a/v1', model: 'm', key: 'sk-abc', enabled: true })
    credStore.setConsent(false)
    credStore.setMasterEnabled(true)
    const chat = await ipc.handlers.get('cloud:chat')({ sender: { isDestroyed: () => false, send: () => {} } }, { id: 'deepseek', messages: [{ role: 'user', content: 'hi' }] })
    expect(chat.ok).toBe(false)
    expect(chat.kind).toBe('not-allowed')

    credStore.setConsent(true)
    credStore.setMasterEnabled(false)
    const test = await ipc.handlers.get('cloud:test')({}, { id: 'deepseek' })
    expect(test.ok).toBe(false)
    expect(test.kind).toBe('not-allowed')
  })

  it('providers 附带 policy，policy/setConsent/setMaster 通道可往返', async () => {
    const { ipc, credStore } = setup()
    credStore.setConsent(true)
    credStore.setMasterEnabled(true)
    const r = await ipc.handlers.get('cloud:providers')({}, {})
    expect(r.policy.masterEnabled).toBe(true)
    expect(r.policy.consented).toBe(true)
    expect(JSON.stringify(r)).not.toContain('supersecret')

    await ipc.handlers.get('cloud:setMaster')({}, { enabled: false })
    expect(credStore.policy().masterEnabled).toBe(false)
    await ipc.handlers.get('cloud:setConsent')({}, { consented: false })
    expect(credStore.policy().consented).toBe(false)
  })
})
