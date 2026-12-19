// @ts-check
/**
 * 云模型渲染层门面（云模型 · 阶段 C）。
 *
 * 与 utils/llmClient 同款职责与降级语义：只做传输，不认识业务。
 *   · Electron：走 window.electronAPI.cloud（preload 桥 → 主进程 cloudModelIpc）；
 *   · 浏览器预览 / 无桥：统一降级 { ok:false, kind:'unavailable' }，
 *     由上层降级到本地模型 / 规则层，界面永不露怯。
 *
 * Key 不在渲染层：providers() 拿到的是掩码列表；saveProvider 把 key 传进主进程凭据仓。
 */

export function cloudAvailable() {
  return !!(typeof window !== 'undefined' && window.electronAPI && window.electronAPI.cloud)
}

/** 列 Provider（掩码列表 + 白名单目录）。 */
export async function cloudProviders() {
  if (!cloudAvailable()) return { ok: false, error: '浏览器模式无云模型桥', providers: [], catalog: [] }
  try { return await window.electronAPI.cloud.providers() }
  catch (e) { return { ok: false, error: (e && e.message) || String(e), providers: [], catalog: [] } }
}

/** 保存/新增 Provider（key 可空 = 不改变现有 key）。 */
export async function cloudSaveProvider(payload) {
  if (!cloudAvailable()) return { ok: false, error: '浏览器模式无云模型桥' }
  try { return await window.electronAPI.cloud.saveProvider(payload) }
  catch (e) { return { ok: false, error: (e && e.message) || String(e) } }
}

/** 更新启用/默认/允许样本开关。 */
export async function cloudUpdateFlags(payload) {
  if (!cloudAvailable()) return { ok: false, error: '浏览器模式无云模型桥' }
  try { return await window.electronAPI.cloud.updateFlags(payload) }
  catch (e) { return { ok: false, error: (e && e.message) || String(e) } }
}

/** 删除 Provider（同时清 key）。 */
export async function cloudRemoveProvider(id) {
  if (!cloudAvailable()) return { ok: false, error: '浏览器模式无云模型桥' }
  try { return await window.electronAPI.cloud.removeProvider({ id }) }
  catch (e) { return { ok: false, error: (e && e.message) || String(e) } }
}

/** 只清 key，保留配置。 */
export async function cloudClearKey(id) {
  if (!cloudAvailable()) return { ok: false, error: '浏览器模式无云模型桥' }
  try { return await window.electronAPI.cloud.clearKey({ id }) }
  catch (e) { return { ok: false, error: (e && e.message) || String(e) } }
}

/** 测试连接。 */
export async function cloudTest(payload) {
  if (!cloudAvailable()) return { ok: false, error: '浏览器模式无云模型桥' }
  try { return await window.electronAPI.cloud.test(payload) }
  catch (e) { return { ok: false, error: (e && e.message) || String(e) } }
}

let requestSeq = 0

/**
 * 流式对话。增量经 onChunk 回调（由主进程 cloud:progress 推送，requestId 归属）。
 * @param {{ messages?:Array<{role:string,content:string}>, providerId?:string, timeoutMs?:number, onChunk?:(t:string)=>void }} [opts]
 * @returns {Promise<{ok:boolean, text?:string, kind?:string, error?:string, aborted?:boolean}>}
 */
export async function cloudChat(opts = {}) {
  if (!cloudAvailable()) return { ok: false, kind: 'unavailable', error: '浏览器模式无云模型桥', aborted: false }
  const requestId = `c${++requestSeq}`
  const offs = []
  if (opts.onChunk && window.electronAPI.cloud.onProgress) {
    offs.push(window.electronAPI.cloud.onProgress((p) => {
      if (p && p.text && (!p.requestId || p.requestId === requestId)) opts.onChunk(p.text)
    }))
  }
  try {
    return await window.electronAPI.cloud.chat({
      id: opts.providerId || '',
      messages: opts.messages || [],
      requestId,
      stream: true,
      timeoutMs: opts.timeoutMs || 60000
    })
  } catch (e) {
    return { ok: false, kind: 'network', error: (e && e.message) || String(e), aborted: false }
  } finally {
    for (const off of offs) off()
  }
}
