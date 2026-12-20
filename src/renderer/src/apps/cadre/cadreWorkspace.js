/* ==================================================
 * 班干部工作平台 class-cadre-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

import { computed } from 'vue'

const KEY = 'cadreWorkspace'

/** 生成永不复用的班级主键；旧工作区迁移也走这里。 */
export function newClassId() {
  const uuid = globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `cls_${uuid}`
}

/**
 * 局域网设备显示名：`姓名 · 职务`；都为空返回空串，由调用方回退「本机」。
 * 唯一性仍靠 deviceId，显示名只用于让对端认人。
 * @param {{name?:string, position?:string}|null|undefined} profile
 */
export function workspaceDeviceName(profile) {
  const name = String(profile && profile.name || '').trim()
  const position = String(profile && profile.position || '').trim()
  return [name, position].filter(Boolean).join(' · ')
}

/**
 * 单班工作区状态。一个安装实例只绑定一个班级，状态随 settings 持久化。
 *
 * @param {Record<string, any>} store
 */
export function useCadreWorkspace(store) {
  const workspace = computed(() => {
    const value = store.settings?.[KEY]
    return value && typeof value === 'object' ? value : null
  })

  const hasWorkspace = computed(() => !!workspace.value)
  const canExport = computed(() => workspace.value?.source === 'real')

  /** @param {any} next */
  function write(next) {
    store.settings = { ...store.settings, [KEY]: next }
    store.markDirty?.('settings')
    return next
  }

  /**
   * @param {{name?:string, source?:string, isMonitor?:boolean, nodeRole?:string, classId?:string,
   *   profile?:{name?:string, studentNo?:string, position?:string}}} [input]
   */
  function createWorkspace({ name, source = 'real', isMonitor = false, nodeRole = '', classId = '', profile = {} } = {}) {
    const className = String(name || '').trim()
    if (!className) return { ok: false, reason: '请填写班级名称' }
    if (hasWorkspace.value) return { ok: false, reason: '当前实例已经绑定班级，不能切换第二个班' }
    const profileValue = {
      name: String(profile && profile.name || '').trim(),
      studentNo: String(profile && profile.studentNo || '').trim(),
      position: String(profile && profile.position || '').trim()
    }
    // 阶段 1：若本机已导入辅导员下发的授权包，且该账号带稳定 classId，则工作区直接对齐这份
    // classId，避免班长/副班长各生成一个随机编号导致永远对不上号（AGENTS §5 单班绑定一致性）。
    let adoptedClassId = String(classId || '').trim()
    if (!adoptedClassId && profileValue.studentNo) {
      const accounts = Array.isArray(store.settings?.cadreAccounts?.accounts)
        ? store.settings.cadreAccounts.accounts
        : []
      const mine = accounts.find((/** @type {any} */ item) => String(item.studentNo || '') === profileValue.studentNo)
      adoptedClassId = String(mine?.classId || '').trim()
    }
    // nodeRole 是协同节点的唯一事实源；isMonitor 仅作旧同步报文兼容的派生值。
    const role = nodeRole === 'main' || nodeRole === 'secondary'
      ? nodeRole
      : (isMonitor === true ? 'main' : '')
    const workspaceValue = {
      // D-1：加入已有班级时采用中枢返回的 classId；否则优先已下发账号的稳定 classId，再才随机生成。
      classId: adoptedClassId || newClassId(),
      name: className,
      source: source === 'demo' ? 'demo' : 'real',
      isMonitor: role === 'main',
      nodeRole: role,
      profile: profileValue,
      createdAt: new Date().toISOString()
    }
    // 姓名同步到共享的 userName：侧栏/问候语直接显示，避免班干部端「未设置姓名」。
    const nextSettings = { ...store.settings, [KEY]: workspaceValue }
    if (profileValue.name) nextSettings.userName = profileValue.name
    store.settings = nextSettings
    store.markDirty?.('settings')
    return { ok: true, workspace: workspaceValue }
  }

  /** 旧版只有班名的工作区：一次性补上稳定 classId，之后不再改。 */
  function ensureClassId() {
    const current = workspace.value
    if (!current || current.classId) return current
    return write({ ...current, classId: newClassId() })
  }

  /**
   * S-1：加入已有班级时，把本机工作区的 classId 改成中枢的 classId。
   *
   * 为什么必须显式确认：本机已经录过数据时改编号，等于把「另一班的数据」并进
   * 这个班，事后无法区分。所以默认拒绝，只有调用方确认「本机没有正式数据」或
   * 用户看过提示仍然同意（force）才执行。
   *
   * @param {string} classId 中枢返回的班级编号
   * @param {{force?:boolean}} [options]
   */
  function adoptClassId(classId, options = {}) {
    const value = String(classId || '').trim()
    if (!value) return { ok: false, reason: '主节点没有返回班级编号' }
    const current = workspace.value
    if (!current) return { ok: false, reason: '尚未创建班级工作区' }
    if (String(current.classId || '') === value) {
      return { ok: true, changed: false, workspace: current }
    }
    if (options.force !== true) {
      return {
        ok: false,
        requiresConfirm: true,
        reason: '本机已有自己的班级编号，加入别的班需要确认',
        currentClassId: String(current.classId || ''),
        nextClassId: value
      }
    }
    const next = write({
      ...current,
      classId: value,
      joinedAt: new Date().toISOString()
    })
    return { ok: true, changed: true, workspace: next }
  }

  /** 旧工作区补 nodeRole：isMonitor=true → main，否则 secondary；只补一次。 */
  function ensureNodeRole() {
    const current = workspace.value
    if (!current || typeof current.nodeRole === 'string') return current
    const role = current.isMonitor === true ? 'main' : 'secondary'
    return write({ ...current, nodeRole: role, isMonitor: role === 'main' })
  }

  function clearWorkspace() {
    const next = { ...store.settings }
    delete next[KEY]
    store.settings = next
    store.markDirty?.('settings')
    return { ok: true }
  }

  /**
   * 首登确认的学院（班干部端本机信息，授权包里没有这项）。
   * @param {string} name
   */
  function setCollege(name) {
    const current = workspace.value
    if (!current) return { ok: false, reason: '尚未创建班级工作区' }
    const value = String(name || '').trim().slice(0, 40)
    if (!value) return { ok: false, reason: '请选择学院' }
    write({ ...current, college: value })
    return { ok: true }
  }

  /**
   * 从辅导员下发的授权包里把「学院 + 导员姓名」落到工作区（阶段 1，随授权包下发）。
   * 只写非空值；导入时调用，登录后顶栏/身份确认即可展示「班级 · 导员 · 学院 · 职务」。
   * @param {{college?:string, counselorName?:string}} ctx
   */
  function applyClassContext(ctx = {}) {
    const current = workspace.value
    if (!current) return { ok: false, reason: '尚未创建班级工作区' }
    const patch = {}
    const college = String(ctx.college || '').trim().slice(0, 40)
    const counselor = String(ctx.counselorName || '').trim().slice(0, 40)
    if (college) patch.college = college
    if (counselor) patch.counselorName = counselor
    if (!Object.keys(patch).length) return { ok: true, unchanged: true }
    write({ ...current, ...patch })
    return { ok: true, patch }
  }

  /** 设置班内协同节点：主节点 / 副节点 / 不填。 */
  /** @param {'main'|'secondary'|''} role */
  function setNodeRole(role) {
    const current = workspace.value
    if (!current) return { ok: false, reason: '尚未创建班级工作区' }
    const next = role === 'main' || role === 'secondary' ? role : ''
    write({ ...current, nodeRole: next, isMonitor: next === 'main' })
    return { ok: true }
  }

  /** 兼容旧调用：setMonitor(true)=主节点，false=副节点。 */
  /** @param {any} on */
  function setMonitor(on) {
    return setNodeRole(on === true ? 'main' : 'secondary')
  }

  /**
   * 完善/修改本机身份（姓名、学号、班级职务），与班内同步的来源留痕对齐。
   *
   * `fromAccount` 只允许登录流程写入：一旦本机导入了辅导员下发的班干部账号，
   * 姓名/学号/职务的唯一来源就是那份账号，本机界面不能再改 —— 否则「身份只能
   * 由导员端维护」就只剩一句提示语。
   * @param {any} profile
   * @param {{fromAccount?:boolean}} [options]
   */
  function setProfile(profile, options = {}) {
    const current = workspace.value
    if (!current) return { ok: false, reason: '尚未创建班级工作区' }
    const provisioned = Array.isArray(store.settings?.cadreAccounts?.accounts)
      && store.settings.cadreAccounts.accounts.length > 0
    if (provisioned && options.fromAccount !== true) {
      return { ok: false, reason: '班干部身份由辅导员在「班干部管理」中维护，本机不能修改' }
    }
    const profileValue = {
      name: String(profile && profile.name || '').trim(),
      studentNo: String(profile && profile.studentNo || '').trim(),
      position: String(profile && profile.position || '').trim()
    }
    write({
      ...current,
      profile: profileValue
    })
    if (profileValue.name) {
      store.settings = { ...store.settings, userName: profileValue.name }
      store.markDirty?.('settings')
    }
    return { ok: true }
  }

  return {
    workspace,
    hasWorkspace,
    canExport,
    createWorkspace,
    adoptClassId,
    ensureClassId,
    ensureNodeRole,
    clearWorkspace,
    setNodeRole,
    setMonitor,
    setProfile,
    setCollege,
    applyClassContext
  }
}
