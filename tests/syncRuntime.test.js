import { describe, expect, it } from 'vitest'
import { createSyncRuntime } from '../src/main/cadre/syncRuntime.js'

function makeFs() {
  const files = new Map()
  return {
    files,
    readFileSync(p) {
      if (!files.has(p)) throw new Error('ENOENT')
      return files.get(p)
    },
    writeFileSync(p, d) {
      files.set(p, d)
    }
  }
}

describe('班内同步运行时（ADR-011）', () => {
  it('init 绑定班级与身份；generatePairCodeNow 产生可消耗的 6 位码', () => {
    const runtime = createSyncRuntime({ dir: 'C:/tmp', fs: makeFs(), deviceId: 'hub' })
    runtime.init({ classId: 'cls_1', name: '班长机', isMonitor: true })
    const { code } = runtime.generatePairCodeNow()
    expect(code).toMatch(/^[23456789]{6}$/)
    expect(runtime.consumePairCode(code)).toBe(true)
    expect(runtime.consumePairCode('000000')).toBe(false)
  })

  it('pair：班级一致且配对码正确才签发 token；错误码/异班拒绝', () => {
    const runtime = createSyncRuntime({ dir: 'C:/tmp', fs: makeFs(), deviceId: 'hub', now: () => '2026-10-26T00:00:00.000Z' })
    runtime.init({ classId: 'cls_1', name: '班长机', isMonitor: true })
    const { code } = runtime.generatePairCodeNow()

    const ok = runtime.pair({ deviceId: 'dev-a', classId: 'cls_1', name: '班委A', pairCode: code })
    expect(ok).toMatchObject({ ok: true, hub: { deviceId: 'hub', isMonitor: true } })
    expect(ok.token).toMatch(/^[0-9a-f]{48}$/)

    expect(runtime.pair({ deviceId: 'dev-b', classId: 'cls_1', pairCode: '000000' }).ok).toBe(false)
    expect(runtime.pair({ deviceId: 'dev-c', classId: 'cls_2', pairCode: code }).ok).toBe(false)
  })

  it('auth：配对过的设备用正确 token 放行，撤销后拒绝', () => {
    const runtime = createSyncRuntime({ dir: 'C:/tmp', fs: makeFs(), deviceId: 'hub' })
    runtime.init({ classId: 'cls_1', name: '班长机', isMonitor: true })
    const { code } = runtime.generatePairCodeNow()
    const paired = runtime.pair({ deviceId: 'dev-a', classId: 'cls_1', pairCode: code })

    expect(runtime.auth({ deviceId: 'dev-a', classId: 'cls_1', token: paired.token })).toEqual({ ok: true })
    expect(runtime.auth({ deviceId: 'dev-a', classId: 'cls_1', token: 'wrong' }).ok).toBe(false)

    runtime.store.revokeSession('dev-a')
    expect(runtime.auth({ deviceId: 'dev-a', classId: 'cls_1', token: paired.token }).ok).toBe(false)
  })

  it('默认内存 apply/operationsSince：操作幂等、按游标增量、推送不再改写拉取游标', async () => {
    const runtime = createSyncRuntime({ dir: 'C:/tmp', fs: makeFs(), deviceId: 'hub' })
    runtime.init({ classId: 'cls_1', name: '班长机', isMonitor: true })

    const ops = [
      { operationId: 'op-1', deviceId: 'dev-a', sequence: 1, collection: 'students', recordId: 's1', action: 'create', record: { id: 's1', name: '张三' }, revision: 1 },
      { operationId: 'op-2', deviceId: 'dev-a', sequence: 2, collection: 'students', recordId: 's1', action: 'update', fields: { name: '张三丰' }, revision: 2 }
    ]
    const applied = await runtime.serverDeps().applyOperations(ops, 'dev-a')
    expect(applied).toMatchObject({ applied: 2, operationIds: ['op-1', 'op-2'] })
    // S-2：推送位点 ≠ 拉取位点。枢轴不能再拿「谁推给我」当「谁拉走了」。
    expect(runtime.store.getCursor('dev-a').sequence).toBe(0)
    expect(runtime.store.maxSeenSequence('dev-a')).toBe(2)

    const since = await runtime.serverDeps().operationsSince({ 'dev-a': 1 })
    expect(since).toHaveLength(1)
    expect(since[0].operationId).toBe('op-2')
  })

  it('D-3：status 返回真实地址与中枢信息，stop 后仍保留最后地址', async () => {
    const runtime = createSyncRuntime({ dir: 'C:/tmp', fs: makeFs(), deviceId: 'hub' })
    runtime.init({ classId: 'cls_1', name: '班长机', isMonitor: true })
    const started = await runtime.start(0)
    expect(started.ok).toBe(true)
    expect(runtime.status().running).toBe(true)
    expect(runtime.status().address).toMatchObject({ port: started.address.port })
    expect(runtime.status().hub).toBeNull()

    await runtime.stop()
    expect(runtime.status().running).toBe(false)
    // stop 后地址仍在（渲染层要展示本机端口给成员手工连接）。
    expect(runtime.status().address.port).toBe(started.address.port)
  })

  it('D-5：第二个自称班长的配对被拒；连续错码 5 次锁定一分钟', () => {
    const runtime = createSyncRuntime({ dir: 'C:/tmp', fs: makeFs(), deviceId: 'hub' })
    runtime.init({ classId: 'cls_1', name: '班长机', isMonitor: true })
    const { code } = runtime.generatePairCodeNow()

    expect(runtime.pair({ deviceId: 'dev-m', classId: 'cls_1', isMonitor: true, pairCode: code }).ok).toBe(false)

    for (let i = 0; i < 4; i += 1) {
      expect(runtime.pair({ deviceId: 'dev-a', classId: 'cls_1', pairCode: '000000' }).ok).toBe(false)
    }
    // 第 5 次错误后进入锁定，即使码对了也被拒。
    expect(runtime.pair({ deviceId: 'dev-a', classId: 'cls_1', pairCode: '000000' }).ok).toBe(false)
    expect(runtime.pair({ deviceId: 'dev-a', classId: 'cls_1', pairCode: code })).toMatchObject({
      ok: false, reason: expect.stringContaining('一分钟')
    })
  })

  it('A-3b-2：接管申请可确认，确认后申请方会话标为主节点', () => {
    const runtime = createSyncRuntime({ dir: 'C:/tmp', fs: makeFs(), deviceId: 'hub', now: () => '2026-10-30T00:00:00.000Z' })
    runtime.init({ classId: 'cls_1', name: '主节点机', isMonitor: true })
    const { code } = runtime.generatePairCodeNow()
    expect(runtime.pair({ deviceId: 'dev-a', classId: 'cls_1', name: '副节点A', pairCode: code }).ok).toBe(true)

    const requested = runtime.requestNodeRole({ fromDeviceId: 'dev-a', fromName: '副节点A' })
    expect(requested.ok).toBe(true)
    expect(runtime.listNodeRoleRequests()
      .filter(item => item.fromDeviceId === 'dev-a' && item.status === 'pending')).toHaveLength(1)
    expect(runtime.nodeRoleState('dev-a').status).toBe('pending')

    const granted = runtime.decideNodeRoleRequest(requested.request.id, 'granted')
    expect(granted.ok).toBe(true)
    expect(runtime.nodeRoleState('dev-a').status).toBe('granted')
    expect(runtime.store.getSession('dev-a').isMonitor).toBe(true)
    expect(runtime.status().nodeRoleRequests.some(item => item.fromDeviceId === 'dev-a')).toBe(true)
  })
})
