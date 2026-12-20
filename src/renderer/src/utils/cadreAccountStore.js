/* ==================================================
 * 班干部账号 · 持久化与写入适配
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 把 cadreAccounts 的纯规则接到 store.settings 上。
 *
 * 为什么放在 settings 而不是新建一个业务集合：账号、组织、职务、绑定班级都属于
 * 「本机身份配置」，和 cadreWorkspace / cadreIdentity 同一层；不进 .ewclass 导出、
 * 不参与班内业务同步，也不会因为同步把 A 学生的凭据带到 B 的设备上。
 *
 * 每次写入都会落一条操作日志（不含任何密码/哈希），并标脏 settings 触发持久化。
 * 删除采用软删除（status = removed），记录留在「已删除」里可恢复 —— 与 AGENTS §6
 * 「删除要能恢复」一致，不做无痕物理删除。
 */

import {
  ACCOUNT_STATUS,
  CADRE_ACCOUNTS_KEY,
  INITIAL_CREDENTIAL_VERSION,
  applyAuthorizationPackage,
  buildAuthorizationPackage,
  buildCadreAccount,
  buildStudentAccount,
  cadreAccountId,
  createInitialCredential,
  emptyCadreAccounts,
  normalizePosition,
  normalizeTermEnd,
  resolveOrganization,
  normalizeStudentNo,
  parseAuthorizationPackage,
  readCadreAccounts
} from './cadreAccounts'

/** @param {any} store */
function accountsDoc(store) {
  return readCadreAccounts(store && store.settings)
}

/** @param {any} store @param {any[]} accounts */
function persist(store, accounts) {
  if (!store) return
  const next = {
    version: 1,
    accounts,
    updatedAt: new Date().toISOString()
  }
  store.settings = { ...(store.settings || {}), [CADRE_ACCOUNTS_KEY]: next }
  store.markDirty?.('settings')
}

/** @param {any} store @param {{action:string, target?:string, detail?:string}} entry */
function audit(store, entry) {
  store?.addLog?.({
    module: '班干部管理',
    action: entry.action,
    target: entry.target || '',
    detail: entry.detail || '',
    source: 'manual'
  })
}

/** @param {any} store */
export function listCadreAccounts(store) {
  return accountsDoc(store).accounts
}

/** @param {any} store @param {string} className */
export function listCadreAccountsOfClass(store, className) {
  const target = String(className || '').trim()
  return accountsDoc(store).accounts.filter((item) => !target || item.className === target)
}

/** @param {any} store @param {string} accountId */
export function findCadreAccount(store, accountId) {
  return accountsDoc(store).accounts.find((item) => item.id === accountId) || null
}

/** @param {any} store @param {string} studentNo */
export function findCadreAccountByStudentNo(store, studentNo) {
  const target = normalizeStudentNo(studentNo)
  return accountsDoc(store).accounts.find((item) => item.studentNo === target) || null
}

/** @param {any} store 是否为「已由辅导员下发过账号」的班干部端。 */
export function hasProvisionedCadreAccounts(store) {
  return accountsDoc(store).accounts.some((item) => item.status !== ACCOUNT_STATUS.REMOVED)
}

/**
 * 统一学号登录：本机还没有这个学号的账号时，按学生名单建档（普通学生，无职务）。
 *
 * 初始密码为学号，首次登录后强制改密 —— 与班干部账号同一套流程。
 * 必须先导入学生名单（store.students 非空），学号必须在名单内且能唯一定位班级；
 * 名单为空 / 未匹配 / 重复 / 班级冲突都拒绝登录并给出明确提示，不自动分班。
 *
 * @param {any} store
 * @param {{studentNo?:string, name?:string, className?:string, now?:number}} input
 */
export async function ensureLocalStudentAccount(store, input = {}) {
  const studentNo = normalizeStudentNo(input.studentNo)
  if (!studentNo) return { ok: false, reason: '请输入学号' }
  const accounts = accountsDoc(store).accounts
  const existing = accounts.find((item) => item.studentNo === studentNo)

  // ── 登录校验（唯一入口）：必须先导入名单，且学号必须能在名单里唯一定位班级 ──
  // 口径（2026-12-19）：名单为空 → 拒绝登录；匹配成功 → 自动归入对应班级；
  // 未匹配 / 重复 / 班级冲突 → 明确提示且不自动分班。
  const roster = Array.isArray(store?.students) ? store.students : []
  if (!roster.length) {
    return {
      ok: false,
      code: 'ROSTER_EMPTY',
      reason: '本机还没有导入学生名单，请先在班内协作/班长端导入辅导员下发的名单后再登录'
    }
  }
  const matches = roster.filter((item) => item && normalizeStudentNo(item.studentNo) === studentNo)
  if (!matches.length) {
    return {
      ok: false,
      code: 'ROSTER_NO_MATCH',
      reason: '本机班级名单里没有这个学号，请确认学号是否正确或联系辅导员导入名单'
    }
  }
  // 重复：名单里同一学号出现多条（无论是否同班）→ 无法唯一确定班级，拒绝自动分班。
  if (matches.length > 1) {
    const classes = [...new Set(
      matches.map((item) => String(item.class || '').trim()).filter(Boolean)
    )]
    return {
      ok: false,
      code: classes.length > 1 ? 'ROSTER_AMBIGUOUS' : 'ROSTER_DUPLICATE',
      reason: classes.length > 1
        ? `名单里学号 ${studentNo} 出现多次且班级不一致（${classes.join('、')}），无法确定归属班级，请联系辅导员修正名单`
        : `名单里学号 ${studentNo} 重复出现，无法确定归属，请联系辅导员修正名单`
    }
  }
  const rosterStudent = matches[0]

  // 名单里该学号没有班级 → 不自动分班，明确提示。
  const rosterClass = String(rosterStudent?.class || '').trim()
  if (!rosterClass) {
    return {
      ok: false,
      code: 'ROSTER_NO_CLASS',
      reason: `名单里学号 ${studentNo} 没有填写班级，无法自动归班，请联系辅导员补全后再登录`
    }
  }

  // 本机已有该学号账号：若账号的班级与名单班级不一致，视为冲突，不静默改班。
  if (existing) {
    const existingClass = String(existing.className || '').trim()
    if (rosterClass && existingClass && existingClass !== rosterClass) {
      return {
        ok: false,
        code: 'CLASS_CONFLICT',
        reason: `学号 ${studentNo} 本机账号归在「${existingClass}」，但名单里它在「${rosterClass}」，班级冲突，请联系辅导员确认后再登录`
      }
    }
    return { ok: true, created: false, account: existing }
  }

  // 归班优先级：名单里的真实班级（rosterStudent.class）> 调用方传入的班级 > 「本班」兜底。
  // 普通学生登录时，只要学号在辅导员导入名单内，就自动归入它所在的那班。
  const className = rosterClass || String(input.className || '').trim() || '本班'
  const built = await buildStudentAccount(rosterStudent || { studentNo, name: input.name }, {
    className,
    assignedBy: '本机登录',
    now: input.now
  })
  if (!built.ok) return built
  const next = accounts.concat(built.account)
  persist(store, next)
  audit(store, {
    action: '首次登录创建学生账号',
    target: `${built.account.name} · ${className}`,
    detail: `学号 ${studentNo} 首次用初始密码（学号）登录，需修改密码；普通学生仅可浏览公开信息与维护本人综测材料`
  })
  return { ok: true, created: true, account: built.account }
}

/**
 * 登录后把本机建档学生的班级/姓名/职务同步回账号表（首次创建工作区选职务时用）。
 * @param {any} store @param {string} accountId
 * @param {{name?:string, position?:string, className?:string}} patch
 */
export function updateLocalAccountProfile(store, accountId, patch = {}) {
  const accounts = accountsDoc(store).accounts
  const target = accounts.find((item) => item.id === accountId)
  if (!target) return { ok: false, reason: '账号不存在' }
  const name = patch.name !== undefined ? String(patch.name || '').trim() : target.name
  if (!name) return { ok: false, reason: '姓名不能为空' }
  const position = patch.position !== undefined ? normalizePosition(patch.position) : target.position
  const className = patch.className !== undefined ? String(patch.className || '').trim() : target.className
  const next = accounts.map((item) => item.id === accountId
    ? {
        ...item,
        name,
        position,
        className,
        organization: resolveOrganization(className || item.className, item.organization),
        updatedAt: new Date().toISOString()
      }
    : item)
  persist(store, next)
  audit(store, {
    action: '更新本机账号资料',
    target: name,
    detail: `姓名/职务随工作区同步：${position || '普通学生'}`
  })
  return { ok: true, account: next.find((item) => item.id === accountId) }
}

/**
 * 从一条学生记录里找出与他对应的账号（同班 + 同学号）。
 * @param {any[]} accounts
 * @param {string} className
 * @param {string} studentNo
 */
function findExisting(accounts, className, studentNo) {
  const id = cadreAccountId(className, studentNo)
  return accounts.find((item) => item.id === id ||
    (item.className === className && item.studentNo === studentNo)) || null
}

/**
 * 批量指定班干部（新增或调整）。
 *
 * 重复指定同一学生时只更新组织/职务并恢复启用，**不重置密码** ——
 * 重置密码必须是一次显式操作（单独按钮 + 二次确认）。
 *
 * @param {any} store
 * @param {{students?:any[], position?:string, organization?:string, className?:string,
 *   assignedBy?:string, now?:number}} input
 */
export async function assignCadreAccounts(store, input = {}) {
  const list = Array.isArray(input.students) ? input.students.filter(Boolean) : []
  if (!list.length) return { ok: false, reason: '请至少选择一名学生' }
  const position = normalizePosition(input.position)
  if (!position) return { ok: false, reason: '请选择班干部职务' }
  const nameOfClass = String(input.className || list[0]?.class || '').trim()
  // 组织不再由辅导员手动输入：永远跟随班级名称（input.organization 仅作老调用兼容）。
  const organization = resolveOrganization(nameOfClass, input.organization)
  const nowIso = new Date().toISOString()
  const accounts = accountsDoc(store).accounts.slice()
  const skipped = []
  let created = 0
  let updated = 0

  for (const student of list) {
    const studentNo = normalizeStudentNo(student.studentNo)
    if (!studentNo) { skipped.push(student.name || '未填写姓名的学生'); continue }
    const existing = findExisting(accounts, nameOfClass, studentNo)
    if (existing) {
      const index = accounts.indexOf(existing)
      accounts[index] = {
        ...existing,
        name: String(student.name || existing.name),
        studentId: String(student.id || existing.studentId || ''),
        position,
        organization,
        status: ACCOUNT_STATUS.ACTIVE,
        removedAt: '',
        removedBy: '',
        updatedAt: nowIso
      }
      updated += 1
      continue
    }
    const built = await buildCadreAccount(student, {
      position,
      organization,
      className: nameOfClass,
      assignedBy: input.assignedBy,
      now: input.now
    })
    if (!built.ok) { skipped.push(student.name || studentNo); continue }
    accounts.push(built.account)
    created += 1
  }

  if (!created && !updated) {
    return {
      ok: false,
      reason: skipped.length
        ? `没有可指定的学生：${skipped.join('、')}（缺学号）`
        : '没有可指定的学生'
    }
  }

  persist(store, accounts)
  const action = created && !updated ? '指定班干部' : (updated && !created ? '调整班干部' : '批量指定班干部')
  audit(store, {
    action,
    target: `${nameOfClass} · ${organization} · ${position}`,
    detail: [
      created ? `新增 ${created} 人` : '',
      updated ? `更新 ${updated} 人` : '',
      skipped.length ? `跳过 ${skipped.length} 人（缺学号）` : ''
    ].filter(Boolean).join('，') + `；账号与初始密码均为学号，首次登录须改密`
  })
  return {
    ok: true,
    created,
    updated,
    skipped,
    accounts: accounts.filter((item) => item.className === nameOfClass)
  }
}

/**
 * 指定单个班干部（保留旧调用形状）。
 * @param {any} store
 * @param {{student?:any, position?:string, organization?:string, className?:string,
 *   assignedBy?:string, now?:number}} input
 */
export async function assignCadreAccount(store, input = {}) {
  const student = input.student || {}
  const result = await assignCadreAccounts(store, {
    students: [student],
    position: input.position,
    organization: input.organization,
    className: input.className || student.class,
    assignedBy: input.assignedBy,
    now: input.now
  })
  if (!result.ok) return result
  const className = String(input.className || student.class || '').trim()
  const studentNo = normalizeStudentNo(student.studentNo)
  return {
    ok: true,
    created: result.created > 0,
    updated: result.updated > 0,
    account: result.accounts.find((item) => item.className === className && item.studentNo === studentNo) || null
  }
}

/**
 * 编辑一名或多名班干部的组织与职务（不改学号、不动密码）。
 * @param {any} store
 * @param {string[]} accountIds
 * @param {{position?:string, organization?:string}} patch
 */
export function updateCadreAccounts(store, accountIds, patch = {}) {
  const ids = Array.isArray(accountIds) ? accountIds.filter(Boolean) : []
  if (!ids.length) return { ok: false, reason: '请选择班干部' }
  const position = normalizePosition(patch.position)
  if (!position) return { ok: false, reason: '请选择班干部职务' }
  const accounts = accountsDoc(store).accounts
  const targets = accounts.filter((item) => ids.includes(item.id))
  if (!targets.length) return { ok: false, reason: '账号不存在' }
  if (targets.some((item) => item.status === ACCOUNT_STATUS.REMOVED)) {
    return { ok: false, reason: '已删除的账号不能编辑，请先恢复' }
  }
  const nowIso = new Date().toISOString()
  // 编辑只改职务；组织继续跟随各自班级，不接受手动覆盖。
  persist(store, accounts.map((item) => ids.includes(item.id)
    ? { ...item, position, organization: resolveOrganization(item.className, item.organization), updatedAt: nowIso }
    : item))
  const firstOrg = resolveOrganization(targets[0].className, targets[0].organization)
  audit(store, {
    action: targets.length > 1 ? '批量编辑班干部' : '编辑班干部',
    target: targets.map((item) => item.name).join('、'),
    detail: `职务调整为「${position}」，组织跟随班级（${firstOrg}）；登录密码与账号保持不变`
  })
  return { ok: true, updated: targets.length }
}

/**
 * 停用：身份保留、禁止登录，可随时恢复。
 * @param {any} store @param {string} accountId
 */
export function revokeCadreAccount(store, accountId) {
  const accounts = accountsDoc(store).accounts
  const target = accounts.find((item) => item.id === accountId)
  if (!target) return { ok: false, reason: '账号不存在' }
  if (target.status === ACCOUNT_STATUS.REMOVED) {
    return { ok: false, reason: '该班干部已删除，请先恢复再停用' }
  }
  if (target.status === ACCOUNT_STATUS.REVOKED) return { ok: true, unchanged: true }
  persist(store, accounts.map((item) => item.id === accountId
    ? { ...item, status: ACCOUNT_STATUS.REVOKED, updatedAt: new Date().toISOString() }
    : item))
  audit(store, {
    action: '停用班干部账号',
    target: `${target.name} · ${target.organization} · ${target.position}`,
    detail: '账号已停用；该学生无法再登录班干部端（重新指定后可恢复）'
  })
  return { ok: true }
}

/**
 * 删除：从名单移除并禁止登录，记录保留在「已删除」里可恢复。
 * @param {any} store @param {string} accountId @param {{actor?:string}} [options]
 */
export function removeCadreAccount(store, accountId, options = {}) {
  const accounts = accountsDoc(store).accounts
  const target = accounts.find((item) => item.id === accountId)
  if (!target) return { ok: false, reason: '账号不存在' }
  if (target.status === ACCOUNT_STATUS.REMOVED) return { ok: true, unchanged: true }
  const nowIso = new Date().toISOString()
  persist(store, accounts.map((item) => item.id === accountId
    ? {
        ...item,
        status: ACCOUNT_STATUS.REMOVED,
        removedAt: nowIso,
        removedBy: String(options.actor || '').trim() || '辅导员',
        updatedAt: nowIso
      }
    : item))
  audit(store, {
    action: '删除班干部',
    target: `${target.name} · ${target.organization} · ${target.position}`,
    detail: '已从名单移除并禁止登录；记录保留在「已删除」，可恢复'
  })
  return { ok: true }
}

/**
 * 恢复被停用或已删除的账号。密码沿用之前那一份，不重置。
 * @param {any} store @param {string} accountId
 */
export function restoreCadreAccount(store, accountId) {
  const accounts = accountsDoc(store).accounts
  const target = accounts.find((item) => item.id === accountId)
  if (!target) return { ok: false, reason: '账号不存在' }
  if (target.status === ACCOUNT_STATUS.ACTIVE) return { ok: true, unchanged: true }
  const wasRemoved = target.status === ACCOUNT_STATUS.REMOVED
  persist(store, accounts.map((item) => item.id === accountId
    ? {
        ...item,
        status: ACCOUNT_STATUS.ACTIVE,
        removedAt: '',
        removedBy: '',
        updatedAt: new Date().toISOString()
      }
    : item))
  audit(store, {
    action: wasRemoved ? '恢复已删除班干部' : '恢复班干部账号',
    target: `${target.name} · ${target.organization} · ${target.position}`,
    detail: wasRemoved ? '已恢复到班干部名单，密码保持删除前的状态' : '账号已恢复启用，密码保持停用前的状态'
  })
  return { ok: true }
}

/**
 * 重置初始密码：密码回到学号，并强制下一次登录改密。
 * 学生本人电脑上已修改过的新密码会被这份新凭据覆盖（重新导入授权包后生效）。
 * @param {any} store @param {string} accountId
 */
export async function resetCadreAccountPassword(store, accountId) {
  const accounts = accountsDoc(store).accounts
  const target = accounts.find((item) => item.id === accountId)
  if (!target) return { ok: false, reason: '账号不存在' }
  if (target.status === ACCOUNT_STATUS.REMOVED) {
    return { ok: false, reason: '已删除的账号不能重置密码，请先恢复' }
  }
  const credential = await createInitialCredential(target.studentNo)
  const next = accounts.map((item) => item.id === accountId
    ? {
        ...item,
        credential,
        credentialVersion: Math.max(1, Number(item.credentialVersion) || INITIAL_CREDENTIAL_VERSION) + 1,
        mustChangePassword: true,
        passwordUpdatedAt: '',
        updatedAt: new Date().toISOString()
      }
    : item)
  persist(store, next)
  audit(store, {
    action: '重置班干部初始密码',
    target: `${target.name} · ${target.organization} · ${target.position}`,
    detail: `初始密码已重置为学号 ${target.studentNo}，需重新下发授权包并重新登录改密`
  })
  return { ok: true, account: next.find((item) => item.id === accountId) }
}

/**
 * 设置或清空账号的任期截止日（B3-1）。
 * 到期后登录与会话都会被拒绝，直到辅导员续任（改期）或停用。
 * @param {any} store @param {string} accountId @param {any} termEnd YYYY-MM-DD，空串表示不限
 */
export function setCadreAccountTermEnd(store, accountId, termEnd) {
  const accounts = accountsDoc(store).accounts
  const target = accounts.find((item) => item.id === accountId)
  if (!target) return { ok: false, reason: '账号不存在' }
  if (target.status === ACCOUNT_STATUS.REMOVED) {
    return { ok: false, reason: '已删除的账号不能设置任期，请先恢复' }
  }
  const normalized = normalizeTermEnd(termEnd)
  const raw = String(termEnd == null ? '' : termEnd).trim()
  if (raw && !normalized) return { ok: false, reason: '任期截止日期格式应为 YYYY-MM-DD' }
  persist(store, accounts.map((item) => item.id === accountId
    ? { ...item, termEnd: normalized, updatedAt: new Date().toISOString() }
    : item))
  audit(store, {
    action: '设置班干部任期',
    target: `${target.name} · ${target.organization} · ${target.position}`,
    detail: normalized
      ? `任期截止 ${normalized}；到期后账号自动拒绝登录，需辅导员续任或停用`
      : '已取消任期限制（长期有效）'
  })
  return { ok: true, account: findCadreAccount(store, accountId) }
}

/**
 * 批量停用（B3-1）：一次写入并只记一条汇总日志。
 * @param {any} store @param {string[]} accountIds
 */
export function batchRevokeCadreAccounts(store, accountIds) {
  const ids = Array.isArray(accountIds) ? accountIds.filter(Boolean) : []
  const accounts = accountsDoc(store).accounts
  const targets = accounts.filter((item) => ids.includes(item.id) && item.status === ACCOUNT_STATUS.ACTIVE)
  if (!targets.length) return { ok: false, reason: '没有可停用的在任账号' }
  const nowIso = new Date().toISOString()
  const targetIds = new Set(targets.map((item) => item.id))
  persist(store, accounts.map((item) => targetIds.has(item.id)
    ? { ...item, status: ACCOUNT_STATUS.REVOKED, revokedAt: nowIso, updatedAt: nowIso }
    : item))
  audit(store, {
    action: '批量停用班干部账号',
    target: targets.map((item) => item.name).join('、'),
    detail: `停用 ${targets.length} 人；重新下发授权包后旧账号同样立即失效，可随时恢复`
  })
  return { ok: true, count: targets.length }
}

/**
 * 批量删除（软删除，B3-1）。
 * @param {any} store @param {string[]} accountIds @param {{actor?:string}} [options]
 */
export function batchRemoveCadreAccounts(store, accountIds, options = {}) {
  const ids = Array.isArray(accountIds) ? accountIds.filter(Boolean) : []
  const accounts = accountsDoc(store).accounts
  const targets = accounts.filter((item) => ids.includes(item.id) && item.status !== ACCOUNT_STATUS.REMOVED)
  if (!targets.length) return { ok: false, reason: '没有可删除的账号' }
  const nowIso = new Date().toISOString()
  const targetIds = new Set(targets.map((item) => item.id))
  const actor = String(options.actor || '').trim() || '辅导员'
  persist(store, accounts.map((item) => targetIds.has(item.id)
    ? {
        ...item,
        status: ACCOUNT_STATUS.REMOVED,
        removedAt: nowIso,
        removedBy: actor,
        updatedAt: nowIso
      }
    : item))
  audit(store, {
    action: '批量删除班干部',
    target: targets.map((item) => item.name).join('、'),
    detail: `删除 ${targets.length} 人；立即禁止登录，记录保留在「已删除」可恢复且密码不变`
  })
  return { ok: true, count: targets.length }
}

/**
 * 批量重置初始密码（B3-1）：逐个派生新凭据，一次写入并记一条汇总日志。
 * @param {any} store @param {string[]} accountIds
 */
export async function batchResetCadreAccountPasswords(store, accountIds) {
  const ids = Array.isArray(accountIds) ? accountIds.filter(Boolean) : []
  const accounts = accountsDoc(store).accounts
  const targets = accounts.filter((item) => ids.includes(item.id) && item.status !== ACCOUNT_STATUS.REMOVED)
  if (!targets.length) return { ok: false, reason: '没有可重置密码的账号' }
  const nowIso = new Date().toISOString()
  /** @type {Map<string, any>} */
  const credentials = new Map()
  for (const item of targets) {
    credentials.set(item.id, await createInitialCredential(item.studentNo))
  }
  persist(store, accounts.map((item) => {
    if (!credentials.has(item.id)) return item
    return {
      ...item,
      credential: credentials.get(item.id),
      credentialVersion: Math.max(1, Number(item.credentialVersion) || INITIAL_CREDENTIAL_VERSION) + 1,
      mustChangePassword: true,
      passwordUpdatedAt: '',
      updatedAt: nowIso
    }
  }))
  audit(store, {
    action: '批量重置班干部初始密码',
    target: targets.map((item) => item.name).join('、'),
    detail: `重置 ${targets.length} 人；初始密码统一恢复为本人学号，需重新下发授权包并重新登录改密`
  })
  return { ok: true, count: targets.length }
}

/**
 * 回收清单导出留痕（B3-1）：只记条数与文件名，不记清单内容。
 * @param {any} store @param {{className?:string, count?:number, fileName?:string}} input
 */
export function logCadreRecycleExport(store, input = {}) {
  audit(store, {
    action: '导出回收清单',
    target: String(input.className || '').trim() || '全部班级',
    detail: `导出 ${Number(input.count) || 0} 条回收记录（${String(input.fileName || '')}）；清单不含密码与凭据`
  })
  return { ok: true }
}

/**
 * 班干部端改密后写回本机账号表。辅导员端不会自动同步这份变更。
 * @param {any} store @param {any} account
 */
export function saveCadreCredential(store, account) {
  if (!account || !account.id) return { ok: false, reason: '账号信息不完整' }
  const accounts = accountsDoc(store).accounts
  if (!accounts.some((item) => item.id === account.id)) {
    return { ok: false, reason: '本机没有这个账号，请重新导入辅导员下发的授权包' }
  }
  persist(store, accounts.map((item) => item.id === account.id ? { ...item, ...account } : item))
  audit(store, {
    action: '班干部修改登录密码',
    target: `${account.name} · ${account.position}`,
    detail: '新密码已保存在本机，后续登录使用新密码'
  })
  return { ok: true }
}

/**
 * 记录最近一次成功登录（只写时间，不改身份）。
 * @param {any} store @param {string} accountId
 */
export function touchCadreLogin(store, accountId) {
  const accounts = accountsDoc(store).accounts
  if (!accounts.some((item) => item.id === accountId)) return
  const now = new Date().toISOString()
  persist(store, accounts.map((item) => item.id === accountId ? { ...item, lastLoginAt: now } : item))
}

/**
 * 班级稳定编号的**辅导员端**权威出口（阶段 1 过渡，阶段 2 由账号中心接管）。
 *
 * 为什么是辅导员端：班干部端工作区的 classId 是本地随机值（cadreWorkspace.newClassId），
 * 若放任两端各自生成，加入班级/授权包就会永久对不上号（见 syncDiscovery 的 classId 过滤）。
 * 这里以「班级名 → 稳定 classId」持久化在 settings.cadreClassIds，导出授权包时带出，
 * 班干部端导入后 adopt 到本机工作区，使两端 classId 一致。
 *
 * classId 形如 `cls_<stablehash>`，由班级名稳定派生（FNV-1a，与 cadreAccountId 同族），
 * 同名班级在两台机器上得到同一个编号；换班级名则视为不同班。
 *
 * @param {any} store
 * @param {string} className
 * @returns {string} 稳定 classId（首次生成并持久化）
 */
export function ensureCadreClassId(store, className) {
  const name = String(className || '').trim()
  if (!name) return ''
  const map = (store && store.settings && store.settings.cadreClassIds &&
    typeof store.settings.cadreClassIds === 'object')
    ? { ...store.settings.cadreClassIds }
    : {}
  if (map[name]) return String(map[name])
  // 与 cadreAccountId 一致的稳定派生，不引入新的哈希实现。
  const stable = cadreAccountId(name, 'classid')
  // cadreAccountId 返回 `ca_<hash>_<学号>`，这里取稳定哈希段做成 `cls_<hash>`。
  const hash = stable.replace(/^ca_/, '').replace(/_[^_]*$/, '')
  const classId = `cls_${hash}`
  map[name] = classId
  store.settings = { ...(store.settings || {}), cadreClassIds: map }
  if (typeof store.markDirty === 'function') store.markDirty('settings')
  return classId
}

/**
 * 导出当前班级的授权包（已删除的账号不会进入包内）。
 * 生成后由辅导员端私钥签名，班干部端导入时验签。
 * @param {any} store @param {{className?:string, classId?:string, exportedBy?:string, counselorName?:string, college?:string}} input
 */
export async function exportCadreAuthorizationPackage(store, input = {}) {
  const className = String(input.className || '').trim()
  const accounts = accountsDoc(store).accounts.filter((item) => item.className === className)
  const built = await buildAuthorizationPackage({
    className,
    classId: input.classId,
    accounts,
    exportedBy: input.exportedBy,
    counselorName: input.counselorName,
    college: input.college
  })
  if (!built.ok) return built
  audit(store, {
    action: '导出班干部授权包',
    target: className,
    detail: `包含 ${built.package.accounts.length} 个班干部账号；授权包不含明文密码、已加签名，但可直接用于登录校验，请只发给本人`
  })
  return built
}

/**
 * 把已通过验签与结构校验的授权包写入本机账号表。
 * 供登录门禁（CadreAccessGate）在 parseAuthorizationPackage 之后调用，
 * 避免对归一化后的包做二次解析（归一化会丢掉签名字段）。
 *
 * `className` 用于和本机已绑定班级比对；`classId` 由工作区提供，
 * 让账号与本机班级主键对齐。任何一项不匹配都拒绝，不做自动换班。
 *
 * @param {any} store
 * @param {any} pkg parseAuthorizationPackage 返回的 package
 * @param {{className?:string, classId?:string, now?:number}} [options]
 */
export function applyVerifiedAuthorizationPackage(store, pkg, options = {}) {
  const current = accountsDoc(store)
  const boundClassName = String(options.className || '').trim()
  if (boundClassName && pkg.className !== boundClassName) {
    return {
      ok: false,
      reason: `这份授权包属于「${pkg.className}」，与本机绑定的「${boundClassName}」不一致`
    }
  }
  const merged = applyAuthorizationPackage(current, pkg, {
    classId: options.classId,
    now: options.now
  })
  if (!merged.ok) return merged
  persist(store, merged.accounts)
  audit(store, {
    action: '导入班干部授权包',
    target: pkg.className,
    detail: `新增 ${merged.summary.added}、更新 ${merged.summary.updated}、停用 ${merged.summary.revoked} 个账号`
  })
  return { ...merged, package: pkg }
}

/**
 * 班干部端导入授权包（raw 文件内容入口：解析 + 验签 + 应用）。
 *
 * @param {any} store
 * @param {any} raw 文件内容（字符串或已解析对象）
 * @param {{className?:string, classId?:string, now?:number}} [options]
 */
export async function importCadreAuthorizationPackage(store, raw, options = {}) {
  const parsed = await parseAuthorizationPackage(raw)
  if (!parsed.ok) return parsed
  return applyVerifiedAuthorizationPackage(store, parsed.package, options)
}

/**
 * 从「班团组织」的任职记录联动班干部登录账号（仅辅导员端调用）。
 *
 * 口径（2026-12-03 与辅导员确认）：
 *  - 任职在任（endDate 为空）→ 指定 / 更新账号；组织自动取学生所在班级；
 *  - 任职结束（endDate 非空）或删除任职 → 停用对应账号（软性下线，记录保留）。
 *
 * 学生必须能在本机名单里对上学号；对不上就跳过 —— 任职台账先于名单导入时
 * 不该凭空造出一个没有学号的账号。
 *
 * @param {any} store
 * @param {any} record org 集合的任职记录
 * @param {'upsert'|'delete'} [action]
 */
export async function syncCadreAccountFromOrgRecord(store, record, action = 'upsert') {
  const row = record && typeof record === 'object' ? record : {}
  const position = normalizePosition(row.position)
  if (!position) return { ok: false, reason: '任职记录缺少职务，未同步班干部账号' }
  const roster = Array.isArray(store.students) ? store.students : []
  const student = (row.studentId
    ? roster.find((item) => String(item.id) === String(row.studentId))
    : null) ||
    roster.find((item) => String(item.name || '') === String(row.studentName || ''))
  if (!student || !normalizeStudentNo(student.studentNo)) {
    return { ok: false, reason: '名单里找不到该学生的学号，未同步班干部账号' }
  }

  const ended = action === 'delete' || normalizeStudentNo(row.endDate)
  if (ended) {
    const existing = findCadreAccountByStudentNo(store, student.studentNo)
    if (existing && existing.status === ACCOUNT_STATUS.ACTIVE) {
      return revokeCadreAccount(store, existing.id)
    }
    return { ok: true, unchanged: true }
  }

  return assignCadreAccount(store, {
    student: { id: student.id, name: student.name, studentNo: student.studentNo, class: student.class },
    position,
    className: student.class,
    assignedBy: '班团组织任职'
  })
}

/** 清空账号表（恢复出厂 / 换班时使用）。 */
/** @param {any} store */
export function clearCadreAccounts(store) {
  if (!store) return { ok: false }
  persist(store, emptyCadreAccounts().accounts)
  return { ok: true }
}
