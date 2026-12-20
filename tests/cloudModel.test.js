import { describe, it, expect } from 'vitest'
import { PROVIDERS, getProvider, isKnownProvider } from '../src/main/llm/cloudModel/providers.js'
import { createCloudCredStore, normalizeProviderConfig, maskKey, CONFIG_FILE, KEY_FILE } from '../src/main/llm/cloudModel/cloudCredStore.js'
import { chatCompletion, classifyHttp, parseSseResponse, buildHeaders } from '../src/main/llm/cloudModel/cloudClient.js'
import { mkdtempSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('providers 白名单', () => {
  it('至少支持 deepseek 与 qwen，以及自定义 OpenAI 兼容端点', () => {
    const ids = PROVIDERS.map((p) => p.id)
    expect(ids).toContain('deepseek')
    expect(ids).toContain('qwen')
    expect(ids).toContain('custom')
  })
  it('默认 baseURL 都是 OpenAI 兼容的 /v1 网关，且不内置任何 API Key 字段', () => {
    for (const p of PROVIDERS) {
      expect(p.defaultBaseUrl).toMatch(/^https:\/\//)
      expect(JSON.stringify(p)).not.toMatch(/sk-[A-Za-z0-9]/)
      expect(p).not.toHaveProperty('apiKey')
      expect(p).not.toHaveProperty('key')
    }
  })
  it('getProvider/isKnownProvider 精确匹配 id', () => {
    expect(getProvider('deepseek').name).toContain('DeepSeek')
    expect(getProvider('qwen').name).toContain('通义千问')
    expect(isKnownProvider('foo')).toBe(false)
  })
})

describe('maskKey', () => {
  it('只留首尾，掩码不可逆、不暴露完整 key', () => {
    const m = maskKey('sk-abcdefghijklmnopqrstuvwxyz')
    expect(m).toContain('…')
    expect(m).not.toContain('abcdefghijklmnop')
    expect(m.startsWith('sk-a')).toBe(true)
  })
  it('极短 key 打成星号', () => {
    expect(maskKey('short')).toBe('*****')
  })
})

describe('normalizeProviderConfig', () => {
  it('合法配置归一：baseUrl 去尾部斜杠、model 必填、allowSample 缺省 false（安全默认）', () => {
    const n = normalizeProviderConfig('deepseek', { baseUrl: 'https://api.deepseek.com/v1/', model: 'deepseek-chat' })
    expect(n.ok).toBe(true)
    expect(n.cfg.baseUrl).toBe('https://api.deepseek.com/v1')
    expect(n.cfg.allowSample).toBe(false)
    expect(n.cfg.enabled).toBe(false)
  })
  it('显式 allowSample=true 才放行样本', () => {
    const n = normalizeProviderConfig('deepseek', { baseUrl: 'https://a/v1', model: 'm', allowSample: true })
    expect(n.cfg.allowSample).toBe(true)
  })
  it('空 baseUrl / 非法协议 / 空 model 各自拒下', () => {
    expect(normalizeProviderConfig('qwen', { model: 'qwen-plus' }).ok).toBe(false)
    expect(normalizeProviderConfig('qwen', { baseUrl: 'ftp://x', model: 'qwen-plus' }).ok).toBe(false)
    expect(normalizeProviderConfig('qwen', { baseUrl: 'https://x/v1' }).ok).toBe(false)
  })
})

describe('createCloudCredStore', () => {
  const newDir = () => mkdtempSync(join(tmpdir(), 'cloud-creds-'))
  // 测试用假 safeStorage：用可逆的 base64 模拟「加密」，断言看的是**不经假加密不泄露明文**
  // （真实 safeStorage 是 DPAPI/Keychain；这里只验证读写链路与掩码语义）。
  const fakeSafe = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from('encv1:' + Buffer.from(s).toString('base64')),
    decryptString: (b) => Buffer.from(b.toString('utf8').replace(/^encv1:/, ''), 'base64').toString('utf8')
  }

  function store(opts = {}) {
    const userDataDir = () => opts.d
    return createCloudCredStore({ userDataDir, safeStorage: opts.safe ?? fakeSafe })
  }

  it('保存后可 list（掩码，永不含明文 key）', () => {
    const s = store({ d: newDir() })
    s.save({ id: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', key: 'sk-very-secret-key' })
    const list = s.list()
    expect(list).toHaveLength(1)
    expect(list[0].hasKey).toBe(true)
    expect(JSON.stringify(list)).not.toContain('very-secret-key')
  })

  it('key 加密落盘，config 与 key 分文件，且磁盘上不含明文 key', () => {
    const d = newDir()
    const s = store({ d })
    s.save({ id: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', key: 'sk-plaintext-secret' })
    expect(existsSync(join(d, CONFIG_FILE))).toBe(true)
    expect(existsSync(join(d, KEY_FILE))).toBe(true)
    const disk = readFileSync(join(d, KEY_FILE), 'utf8') + readFileSync(join(d, CONFIG_FILE), 'utf8')
    expect(disk).not.toContain('plaintext-secret')
  })

  it('setDefault 只保留一个默认位', () => {
    const s = store({ d: newDir() })
    s.save({ id: 'deepseek', baseUrl: 'https://a/v1', model: 'm1', key: 'k1', isDefault: true })
    s.save({ id: 'qwen', baseUrl: 'https://b/v1', model: 'm2', key: 'k2', isDefault: true })
    const list = s.list()
    expect(list.filter((c) => c.isDefault)).toHaveLength(1)
    expect(list.find((c) => c.id === 'deepseek').isDefault).toBe(false)
  })

  it('active() 返回 enabled+hasKey 的默认项，且 key 为明文（仅主进程用）', () => {
    const s = store({ d: newDir() })
    s.save({ id: 'deepseek', baseUrl: 'https://a/v1', model: 'm1', key: 'k1', enabled: true, isDefault: true })
    s.save({ id: 'qwen', baseUrl: 'https://b/v1', model: 'm2', key: 'k2', enabled: true })
    const a = s.active()
    expect(a.id).toBe('deepseek')
    expect(a.key).toBe('k1')
  })

  it('未启用 / 无 key 的 Provider 不作为 active', () => {
    const s = store({ d: newDir() })
    s.save({ id: 'deepseek', baseUrl: 'https://a/v1', model: 'm1', key: 'k1', enabled: false })
    expect(s.active()).toBe(null)
  })

  it('remove 删除配置与 key', () => {
    const s = store({ d: newDir() })
    s.save({ id: 'deepseek', baseUrl: 'https://a/v1', model: 'm1', key: 'k1' })
    s.remove('deepseek')
    expect(s.list()).toHaveLength(0)
    expect(s.keyOf('deepseek')).toBe('')
  })

  it('safeStorage 不可用时 key 仅内存、不落盘（ephemeral）', () => {
    const d = newDir()
    const s = createCloudCredStore({ userDataDir: () => d, safeStorage: null })
    const r = s.save({ id: 'deepseek', baseUrl: 'https://a/v1', model: 'm1', key: 'k1', enabled: true })
    expect(r.ok).toBe(true)
    expect(existsSync(join(d, KEY_FILE))).toBe(false)
    expect(s.active().key).toBe('k1') // 运行期内仍可用（仅内存）
  })

  it('默认未同意、总开关关，isCloudAllowed 拒绝；逐个开启后才放行', () => {
    const s = store({ d: newDir() })
    expect(s.policy().masterEnabled).toBe(false)
    expect(s.policy().consented).toBe(false)
    expect(s.isCloudAllowed().ok).toBe(false)

    s.setMasterEnabled(true)
    expect(s.isCloudAllowed().ok).toBe(false) // 只有总开关不够
    s.setConsent(true)
    expect(s.isCloudAllowed().ok).toBe(true)

    s.setMasterEnabled(false)
    expect(s.isCloudAllowed().ok).toBe(false) // 关掉总开关即离线，与同意无关
  })
})

describe('cloudClient 分类与解析', () => {
  it('classifyHttp：401→auth、429→rate-limit、400+model_not_found→model、5xx→server', () => {
    expect(classifyHttp(401).kind).toBe('auth')
    expect(classifyHttp(403).kind).toBe('auth')
    expect(classifyHttp(429).kind).toBe('rate-limit')
    expect(classifyHttp(400, 'model_not_found').kind).toBe('model')
    expect(classifyHttp(500).kind).toBe('server')
  })
  it('buildHeaders 带 Bearer，错误信息不含 key', () => {
    expect(buildHeaders('sk-123')['Authorization']).toBe('Bearer sk-123')
    const r = classifyHttp(401)
    expect(JSON.stringify(r)).not.toContain('sk-123')
  })
  it('parseSseResponse 解析增量并聚合 full', () => {
    const dels = []
    const sse = [
      'data: {"choices":[{"delta":{"content":"你好"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"，世界"}}]}',
      '',
      'data: [DONE]',
      ''
    ].join('\n')
    const { full } = parseSseResponse(sse, (t) => dels.push(t))
    expect(full).toBe('你好，世界')
    expect(dels.join('')).toBe('你好，世界')
  })

  it('chatCompletion 非流式：从 choices[0].message.content 取正文', async () => {
    const request = async () => ({
      status: 200,
      text: JSON.stringify({ choices: [{ message: { content: '回答正文' } }] })
    })
    const r = await chatCompletion(
      { baseUrl: 'https://x/v1', model: 'm', apiKey: 'k' },
      [{ role: 'user', content: 'hi' }],
      { stream: false, request, maxRetries: 0 }
    )
    expect(r.ok).toBe(true)
    expect(r.text).toBe('回答正文')
  })

  it('chatCompletion 未配置（缺 key）→ unconfigured，不发起请求', async () => {
    const r = await chatCompletion(
      { baseUrl: 'https://x/v1', model: 'm', apiKey: '' },
      [{ role: 'user', content: 'hi' }],
      { request: async () => { throw new Error('不应调用') }, maxRetries: 0 }
    )
    expect(r.ok).toBe(false)
    expect(r.kind).toBe('unconfigured')
  })

  it('chatCompletion 401 → auth，不重试', async () => {
    let calls = 0
    const request = async () => { calls++; return { status: 401, text: '' } }
    const r = await chatCompletion(
      { baseUrl: 'https://x/v1', model: 'm', apiKey: 'k' },
      [{ role: 'user', content: 'hi' }],
      { request, maxRetries: 2 }
    )
    expect(r.ok).toBe(false)
    expect(r.kind).toBe('auth')
    expect(calls).toBe(1)
  })

  it('chatCompletion 5xx 有限重试不超过上限', async () => {
    let calls = 0
    const request = async () => { calls++; return { status: 500, text: '' } }
    const r = await chatCompletion(
      { baseUrl: 'https://x/v1', model: 'm', apiKey: 'k' },
      [{ role: 'user', content: 'hi' }],
      { request, maxRetries: 1 }
    )
    expect(r.ok).toBe(false)
    expect(calls).toBe(2) // 首查 + 1 次
  })

  it('chatCompletion 中止信号 → aborted 不重试', async () => {
    const controller = new AbortController()
    controller.abort()
    const r = await chatCompletion(
      { baseUrl: 'https://x/v1', model: 'm', apiKey: 'k' },
      [{ role: 'user', content: 'hi' }],
      { request: async () => { throw new Error('x') }, maxRetries: 3, signal: controller.signal }
    )
    expect(r.ok).toBe(false)
    expect(r.kind).toBe('aborted')
  })
})
