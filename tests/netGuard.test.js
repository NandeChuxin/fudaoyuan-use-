import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNetGuard, PREF_FILE, REFUSAL_TEXT, NET_KINDS } from '../src/main/netGuard.js'

/**
 * 「连接外部网络」开关的主进程实现。
 *
 * 这个文件里最要紧的不是"打开之后能出网"（那是默认预期），而是三件事：
 *
 *   ① **默认必须关**，且坏文件/缺文件/类型不对全都要落到"关"—— 这是
 *      唯一不能出错的方向：错了就是把全校的数据往外发，而界面上还写着"已关闭"。
 *   ② **一次性放行只够一次、只够那一个动作**：`只这一次` 不能变成一张
 *      通用的通行证（点一次「下载模型」，结果顺手放行了抓取）。
 *   ③ **关掉开关必须把还活着的一次性放行清掉**，否则界面上写着"已关闭"、
 *      六十秒内那一条却仍然走得出去。
 */

let dir
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'edu-netguard-'))
})
afterEach(() => {
  try { rmSync(dir, { recursive: true, force: true }) } catch (_) {}
})

const prefPath = () => join(dir, PREF_FILE)
const make = (o = {}) => createNetGuard({ userDataDir: dir, ...o })

describe('默认关闭 —— 这是唯一不能出错的方向', () => {
  it('没有偏好文件 → 关闭，而且读一下不会顺手把它建出来', () => {
    const g = make()
    expect(g.isEnabled()).toBe(false)
    expect(existsSync(prefPath())).toBe(false)
  })

  it('JSON 坏掉（截断的半个大括号）→ 关闭', () => {
    writeFileSync(prefPath(), '{', 'utf8')
    expect(make().isEnabled()).toBe(false)
  })

  it('形状不对（enabled 写了 "yes" / 1 / "true"）→ 一律关闭', () => {
    for (const bad of ['"yes"', '1', '"true"', 'null', '[]']) {
      writeFileSync(prefPath(), `{"enabled": ${bad}}`, 'utf8')
      expect(make().isEnabled(), bad).toBe(false)
    }
  })

  it('文件被删掉（用户手动清过一次数据）→ 回到关闭', () => {
    make().setEnabled(true)
    expect(make().isEnabled()).toBe(true)
    rmSync(prefPath())
    expect(make().isEnabled()).toBe(false)
  })
})

describe('开关的持久化', () => {
  it('打开会落盘，另一份 guard 在同一个目录上读得到', () => {
    const r = make().setEnabled(true)
    expect(r).toMatchObject({ ok: true, enabled: true, persisted: true })
    const written = JSON.parse(readFileSync(prefPath(), 'utf8'))
    expect(written.version).toBe(1)
    expect(written.enabled).toBe(true)
    expect(typeof written.updatedAt).toBe('string')
    expect(make().isEnabled()).toBe(true)
  })

  it('关掉也落盘', () => {
    make().setEnabled(true)
    make().setEnabled(false)
    expect(make().isEnabled()).toBe(false)
  })

  it('写不进去时内存里仍然生效，但不抛、不假装写成功', () => {
    const badFs = {
      readFileSync: () => { throw new Error('ENOENT') },
      writeFileSync: () => { throw new Error('EPERM') }
    }
    const g = make({ fs: badFs })
    const r = g.setEnabled(true)
    expect(r).toMatchObject({ ok: true, enabled: true, persisted: false })
    expect(g.isEnabled()).toBe(true)
  })

  it('没有 userDataDir（拿不到数据目录）也不崩，只是个不落盘的开关', () => {
    const g = createNetGuard({})
    expect(g.setEnabled(true)).toMatchObject({ ok: true, enabled: true, persisted: false })
    expect(g.isEnabled()).toBe(true)
  })
})

describe('一次性放行：单次、单动作、有寿命', () => {
  it('放过一次之后，同一个动作第二次就被拒（`只这一次` 不是通行证）', () => {
    const g = make()
    expect(g.grantOnce('model').ok).toBe(true)
    expect(g.refuseIfOff('model')).toBeNull()
    expect(g.refuseIfOff('model')).toMatchObject({ ok: false, reason: 'net-off', kind: 'model' })
  })

  it('给 model 的放行不能拿去抓资讯（kind 之间不通用）', () => {
    const g = make()
    g.grantOnce('model')
    expect(g.refuseIfOff('feed')).toMatchObject({ reason: 'net-off', kind: 'feed' })
    // 而且这次拒绝没有把 model 那份吃掉 —— 用户点的那一次仍然算数
    expect(g.refuseIfOff('model')).toBeNull()
  })

  it('七个动作都有自己的名字（少一个就等于那条路永远出不去）', () => {
    expect([...NET_KINDS].sort()).toEqual(['cloud', 'feed', 'feedback', 'link', 'mailto', 'model', 'update'])
    const g = make()
    for (const k of NET_KINDS) {
      expect(g.grantOnce(k).ok, k).toBe(true)
      expect(g.refuseIfOff(k), k).toBeNull()
    }
  })

  it('放行过期（用户点完弹窗愣了一分多钟）→ 拒绝', () => {
    let t = 1_000_000
    const g = make({ now: () => t, ttlMs: 60000 })
    g.grantOnce('model')
    t += 60001
    expect(g.refuseIfOff('model')).toMatchObject({ reason: 'net-off' })
    expect(g.getState().pending).toEqual([])
  })

  it('差一毫秒没过期仍然有效（寿命就是 TTL，到点即失效）', () => {
    let t = 1_000_000
    const g = make({ now: () => t, ttlMs: 60000 })
    g.grantOnce('model')
    t += 59999
    expect(g.refuseIfOff('model')).toBeNull()
  })

  it('关掉开关会清掉还活着的一次性放行（界面写"已关闭"时就不能再出网）', () => {
    const g = make()
    g.grantOnce('model')
    g.setEnabled(false)
    expect(g.refuseIfOff('model')).toMatchObject({ reason: 'net-off' })
    expect(g.getState().pending).toEqual([])
  })

  it('关掉再打开，之前那份放行不会复活', () => {
    const g = make()
    g.grantOnce('model')
    g.setEnabled(true)
    g.setEnabled(false)
    expect(g.refuseIfOff('model')).toMatchObject({ reason: 'net-off' })
  })

  it('不认识的动作名 → 拒绝（拒绝永远比放行安全）', () => {
    const g = make()
    expect(g.grantOnce('telemetry')).toMatchObject({ ok: false })
    expect(g.grantOnce('')).toMatchObject({ ok: false })
    expect(g.refuseIfOff('telemetry')).toMatchObject({ reason: 'net-off' })
  })

  it('开着的时候不消费放行（没必要烧掉一次）', () => {
    const g = make()
    g.setEnabled(true)
    g.grantOnce('model')
    expect(g.refuseIfOff('model')).toBeNull()
    expect(g.getState().pending).toContain('model')
  })
})

describe('拒绝载荷', () => {
  it('带 reason / kind / 一句人话，界面不必自己措辞', () => {
    const g = make()
    const r = g.refuseIfOff('update')
    expect(r.reason).toBe('net-off')
    expect(r.kind).toBe('update')
    expect(r.error).toBe(REFUSAL_TEXT)
    expect(r.error).toContain('连接外部网络')
  })

  it('拒绝载荷里没有阿拉伯数字（全仓的兜底话术都守着这条）', () => {
    expect(REFUSAL_TEXT).not.toMatch(/\d/)
  })
})
