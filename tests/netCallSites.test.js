import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 「别忘了加闸门」——按**源码**盯着（批次八 · 8B）。
 *
 * 这个测试看着笨，但它盯的是这个功能唯一会悄悄失效的方向：
 *
 *   加了一处新的出网调用、忘了加闸门 —— 功能**照常工作**，测试全绿，
 *   界面照常，只是那个开关对它无效。没有任何运行时可观测的痕迹。
 *
 * 所以判据必须落在源码文本上：**每一个出网点所在的那个函数体里，必须出现
 * 对应的 `refuseIfOff('<kind>')`**。这是"我知道这段代码里有个闸门"能做到的
 * 最接近形式化的表述。
 *
 * 它当然挡不住"闸门写在函数里但被注释掉"这类事，也不打算挡 —— 它要挡的是
 * 半年后有人新加一条 `feeds:fetchXXX` 通道时，连想都想不起来还有这个开关。
 */

const ROOT = join(import.meta.dirname, '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

/** 取出一个具名函数的**函数体**（不含形参表）的源码文本 */
function bodyOf(src, name) {
  const start = src.indexOf(name)
  expect(start, `找不到 ${name}`).toBeGreaterThan(-1)
  // 先跳过形参表：这几个函数的形参是**解构对象**（`{ ipcMain, ... }`），
  // 直接找第一个 `{` 会拿到形参而不是函数体。
  const paren = src.indexOf('(', start)
  expect(paren, `${name} 后面没有形参表`).toBeGreaterThan(-1)
  let depth = 0
  let i = paren
  for (; i < src.length; i++) {
    if (src[i] === '(') depth++
    else if (src[i] === ')') {
      depth--
      if (depth === 0) break
    }
  }
  // 再看函数体：从形参表收尾的 `)` 之后配平大括号 —— 比按行截取稳，
  // 因为这几个函数里都有嵌套的箭头函数与对象字面量。
  const open = src.indexOf('{', i)
  depth = 0
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++
    else if (src[j] === '}') {
      depth--
      if (depth === 0) return src.slice(open, j + 1)
    }
  }
  throw new Error(`${name} 的大括号没有配平`)
}

describe('每一个出网点都真的有闸门', () => {
  it('模型下载：models:download 里先看下载中、再问开关（顺序也是判据）', () => {
    const src = read('src/main/llm/modelManager.js')
    const region = src.slice(src.indexOf("ipcMain.handle('models:download'"))
    const handler = region.slice(0, region.indexOf("ipcMain.handle('models:delete'"))
    expect(handler).toContain("refuseIfOff('model')")
    // 顺序：`isDownloading()` 必须出现在闸门之前。反过来的话，下载进行中
    // 再点一次会先把「只这一次」烧掉、再报「已有模型正在下载」。
    const iBusy = handler.indexOf('isDownloading()')
    const iGate = handler.indexOf("refuseIfOff('model')")
    expect(iBusy).toBeGreaterThan(-1)
    expect(iBusy).toBeLessThan(iGate)
  })

  it('资讯抓取：两条通道各有一道（fetch 与 fetchBinary 是分开的两个 handler）', () => {
    const src = read('src/main/feeds/fetcher.js')
    const f = bodyOf(src, 'function registerFeedsIpc')
    expect(f).toContain("refuseIfOff('feed')")
    // 两个 handler 都要走到那个 refuse()——用"调用了几次 refuse()"数一遍
    const calls = f.match(/refuse\(\)/g) || []
    // 1 次是定义体里的 `function refuse()` 之后那次调用 + 2 个 handler 各一次
    expect(calls.length).toBeGreaterThanOrEqual(2)
    expect(f).toContain("'feeds:fetch'")
    expect(f).toContain("'feeds:fetchBinary'")
  })

  it('检查更新与下载更新：两道闸门都在 source.ok 之后', () => {
    const src = read('src/main/autoUpdater.js')
    for (const name of ['async function check', 'async function download']) {
      const body = bodyOf(src, name)
      expect(body, name).toContain("refuseIfOff('update')")
      // 位置判据：闸门必须晚于 source.ok 的判定 —— 一个没配更新地址的包
      // 该报 no-source，报 net-off 会让人以为"开了开关就有更新"。
      expect(body.indexOf('source.ok'), name).toBeLessThan(body.indexOf("refuseIfOff('update')"))
    }
  })

  it('外链：全仓只有 openExternalGuarded 里那两处 openExternal 是真的放行', () => {
    const src = read('src/main/index.js')
    const guarded = bodyOf(src, 'async function openExternalGuarded')
    expect(guarded).toContain('refuseIfOff')

    // 把 openExternalGuarded 整段抠掉，剩下的源码里不许再出现 shell.openExternal
    const rest = src.replace(guarded, '')
    expect(rest).not.toContain('shell.openExternal')
    // 而且外链的两个入口都必须走那个函数，不是直接调 shell
    expect(rest).toContain('openExternalGuarded(mainWindow, url)')
  })

  it('kind 名单与 netGuard 里那张表对得上（写错一个字母 = 那条路永远被拒）', () => {
    const src = read('src/main/netGuard.js')
    const m = src.match(/const NET_KINDS = \[([^\]]*)\]/)
    expect(m).toBeTruthy()
    const kinds = m[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
    expect(kinds.sort()).toEqual(['cloud', 'feed', 'feedback', 'link', 'mailto', 'model', 'update'])

    // 四个闸门用的 kind 必须都在名单里 —— 写错一个字母的表现是"这条请求
    // 永远出不去"，而 netGuard 会把那当成"不认识的动作"而拒绝。
    const gateKinds = [
      ['src/main/llm/modelManager.js', 'model'],
      ['src/main/autoUpdater.js', 'update'],
      ['src/main/feeds/fetcher.js', 'feed'],
      // 反馈 SMTP 直发：少了这道闸门，开关关着也能把信发出去（评审 0.1）
      ['src/main/feedbackIpc.js', 'feedback'],
      // 云模型出网（DeepSeek/通义 OpenAI 兼容）：少了这道闸门，开关关着也能调用付费接口
      ['src/main/llm/cloudModel/cloudModelIpc.js', 'cloud']
    ]
    for (const [file, k] of gateKinds) {
      const body = read(file)
      expect(body.includes(`refuseIfOff('${k}')`), `${file} 缺少 refuseIfOff('${k}')`).toBe(true)
      expect(kinds, k).toContain(k)
    }

    // 外链那一路的 kind 是**算出来的**（按协议在 link/mailto 之间选），
    // 所以不能查 `refuseIfOff('link')` 这样的字面量；改查两件事：
    // ① 闸门确实在 openExternalGuarded 里；② 那个算出 kind 的函数里
    // 两个字面量都在（少一个 = 那类链接永远被当成另一类）。
    const index = read('src/main/index.js')
    const guarded = bodyOf(index, 'async function openExternalGuarded')
    expect(guarded).toContain('refuseIfOff(')
    const kindFn = bodyOf(index, 'function externalKindOf')
    expect(kindFn).toContain("'mailto'")
    expect(kindFn).toContain("'link'")
    expect(kinds).toContain('link')
    expect(kinds).toContain('mailto')
  })
})
