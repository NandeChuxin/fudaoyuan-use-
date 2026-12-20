import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// 通过 vi.mock 把 cloudModelClient 钉住，仅验证 gateway 的选路/校验/降级语义。
vi.mock('../src/renderer/src/utils/cloudModelClient', () => ({
  cloudAvailable: vi.fn(() => true),
  cloudProviders: vi.fn(),
  cloudChat: vi.fn()
}))

import {
  CLOUD_PREFERENCE, DEFAULT_CLOUD_PREFERENCE, resolveCloudPreference,
  cloudStatus, cloudStructured, cloudNatural, extractJson,
  cloudDisabledText, cloudErrorText
} from '../src/renderer/src/utils/ai/modelGateway.js'
import { cloudProviders, cloudChat } from '../src/renderer/src/utils/cloudModelClient'

const providersOk = (policy = { masterEnabled: true, consented: true }) => ({
  ok: true,
  providers: [{ id: 'deepseek', model: 'deepseek-chat', enabled: true, hasKey: true }],
  policy
})

beforeEach(() => {
  cloudProviders.mockReset()
  cloudChat.mockReset()
  cloudProviders.mockResolvedValue(providersOk())
})

afterEach(() => vi.restoreAllMocks())

describe('resolveCloudPreference', () => {
  it('缺省 / 非法值回落 local-first', () => {
    expect(resolveCloudPreference(undefined)).toBe('local-first')
    expect(resolveCloudPreference({})).toBe('local-first')
    expect(resolveCloudPreference({ aiCloudPreference: 'bogus' })).toBe('local-first')
  })
  it('三个合法值原样返回', () => {
    expect(resolveCloudPreference({ aiCloudPreference: 'cloud-first' })).toBe('cloud-first')
    expect(resolveCloudPreference({ aiCloudPreference: 'offline' })).toBe('offline')
  })
  it('合法枚举与你所声明的常量一致', () => {
    expect(CLOUD_PREFERENCE).toEqual(['local-first', 'cloud-first', 'offline'])
    expect(DEFAULT_CLOUD_PREFERENCE).toBe('local-first')
  })
})

describe('cloudStatus', () => {
  it('总开关关 / 未同意 / 无 provider 各给 disabledReason', async () => {
    cloudProviders.mockResolvedValue(providersOk({ masterEnabled: false, consented: true }))
    expect((await cloudStatus()).disabledReason).toBe('master-off')

    cloudProviders.mockResolvedValue(providersOk({ masterEnabled: true, consented: false }))
    expect((await cloudStatus()).disabledReason).toBe('no-consent')

    cloudProviders.mockResolvedValue({ ok: true, providers: [], policy: { masterEnabled: true, consented: true } })
    expect((await cloudStatus()).disabledReason).toBe('no-provider')
  })
  it('可用时给出 providerId / model', async () => {
    const s = await cloudStatus()
    expect(s.ok).toBe(true)
    expect(s.providerId).toBe('deepseek')
    expect(s.model).toBe('deepseek-chat')
  })
})

describe('cloudStructured', () => {
  it('非法 JSON → invalid-json 降级，不执行', async () => {
    cloudChat.mockResolvedValue({ ok: true, text: '这不是 JSON' })
    const r = await cloudStructured({ messages: [{ role: 'user', content: 'x' }], validate: () => ({ ok: true }) })
    expect(r.ok).toBe(false)
    expect(r.fallback.kind).toBe('invalid-json')
  })
  it('通过 validate 才返回 data；不过则 invalid-schema', async () => {
    cloudChat.mockResolvedValue({ ok: true, text: JSON.stringify({ collection: 'scores' }) })
    const bad = await cloudStructured({ messages: [], validate: () => ({ ok: false, reason: '越权目标' }) })
    expect(bad.ok).toBe(false)
    expect(bad.fallback.kind).toBe('invalid-schema')

    const good = await cloudStructured({ messages: [], validate: () => ({ ok: true, value: { collection: 'scores' } }) })
    expect(good.ok).toBe(true)
    expect(good.data.collection).toBe('scores')
    expect(good.engine).toBe('cloud')
  })
  it('可用性不足时不发起 chat，直接降级', async () => {
    cloudProviders.mockResolvedValue(providersOk({ masterEnabled: false, consented: true }))
    const r = await cloudStructured({ messages: [], validate: () => ({ ok: true }) })
    expect(r.ok).toBe(false)
    expect(r.fallback.kind).toBe('master-off')
    expect(cloudChat).not.toHaveBeenCalled()
  })
})

describe('cloudNatural', () => {
  it('可用时回到文本与引擎', async () => {
    cloudChat.mockResolvedValue({ ok: true, text: '你好' })
    const r = await cloudNatural({ messages: [] })
    expect(r.ok).toBe(true)
    expect(r.text).toBe('你好')
    expect(r.engine).toBe('cloud')
  })
  it('可用性不足时 kind 原样带出', async () => {
    cloudProviders.mockResolvedValue(providersOk({ masterEnabled: true, consented: false }))
    const r = await cloudNatural({ messages: [] })
    expect(r.ok).toBe(false)
    expect(r.kind).toBe('no-consent')
  })
})

describe('extractJson / 文案', () => {
  it('抽围栏与裸对象', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(extractJson('前置废话 {"b":2} 后置废话')).toEqual({ b: 2 })
    expect(extractJson('nothing')).toBe(null)
  })
  it('降级文案不含 Key / 不拼接原始请求', () => {
    for (const kind of ['auth', 'rate-limit', 'model', 'timeout', 'net-off', 'not-allowed', 'network', 'aborted', 'invalid-json', 'invalid-schema']) {
      expect(cloudErrorText(kind)).not.toMatch(/sk-[A-Za-z0-9]/)
      expect(cloudErrorText(kind)).not.toContain('Authorization')
    }
    for (const r of ['master-off', 'no-consent', 'no-provider', 'unavailable']) {
      expect(cloudDisabledText(r)).not.toContain('Bearer')
    }
  })
})
