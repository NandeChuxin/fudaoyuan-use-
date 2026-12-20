import { describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { AUTHORIZATION_SIGNATURE_VERSION, signAuthorizationPayload } from '../src/renderer/src/utils/authorizationTrust.js'
import {
  ACCOUNT_STATUS,
  applyAuthorizationPackage,
  authenticateCadreAccount,
  authorizationPackageFileName,
  buildAuthorizationPackage,
  buildCadreAccount,
  changeCadrePassword,
  createInitialCredential,
  hashPassword,
  isAccountAuthorized,
  isTermExpired,
  parseAuthorizationPackage,
  passwordPolicyError,
  readCadreAccounts,
  verifyPassword
} from '../src/renderer/src/utils/cadreAccounts.js'
import {
  assignCadreAccount,
  assignCadreAccounts,
  batchRemoveCadreAccounts,
  batchResetCadreAccountPasswords,
  batchRevokeCadreAccounts,
  ensureLocalStudentAccount,
  exportCadreAuthorizationPackage,
  findCadreAccount,
  hasProvisionedCadreAccounts,
  importCadreAuthorizationPackage,
  listCadreAccountsOfClass,
  logCadreRecycleExport,
  removeCadreAccount,
  resetCadreAccountPassword,
  restoreCadreAccount,
  revokeCadreAccount,
  saveCadreCredential,
  setCadreAccountTermEnd,
  updateCadreAccounts
} from '../src/renderer/src/utils/cadreAccountStore.js'
import { buildRecycleCsv, recycleListFileName, recycleStatusLabel } from '../src/renderer/src/utils/cadreRecycle.js'
import { useCadreWorkspace } from '../src/renderer/src/apps/cadre/cadreWorkspace.js'

const STUDENT = { id: 's1', name: '张伟', studentNo: '2024001', class: '机械2401班', gender: '男' }

function makeStore() {
  return reactive({
    settings: {},
    students: [STUDENT],
    markDirty: vi.fn(),
    addLog: vi.fn()
  })
}

/** 测试里把迭代次数压到最低合法值，避免几十次派生把用例拖慢。 */
const FAST = { iterations: 10000 }

describe('班干部账号 · 初始密码与登录', () => {
  it('初始密码就是学号，只保存派生值', async () => {
    const credential = await createInitialCredential('2024001')
    expect(credential.algo).toBe('pbkdf2-sha256')
    expect(JSON.stringify(credential)).not.toContain('2024001')
    await expect(verifyPassword('2024001', credential)).resolves.toBe(true)
    await expect(verifyPassword('2024002', credential)).resolves.toBe(false)
  })

  it('未指定 / 已停用 / 密码错误都不能登录', async () => {
    const built = await buildCadreAccount(STUDENT, { position: '班长', className: '机械2401班', credential: await hashPassword('2024001', FAST) })
    const accounts = [built.account]

    await expect(authenticateCadreAccount(accounts, { account: '2024999', password: 'x' }))
      .resolves.toMatchObject({ ok: false, code: 'invalid' })
    await expect(authenticateCadreAccount(accounts, { account: '2024001', password: 'wrong-pass' }))
      .resolves.toMatchObject({ ok: false, code: 'invalid' })

    const revoked = [{ ...built.account, status: ACCOUNT_STATUS.REVOKED }]
    await expect(authenticateCadreAccount(revoked, { account: '2024001', password: '2024001' }))
      .resolves.toMatchObject({ ok: false, code: 'revoked' })
  })

  it('登录成功返回首登改密标记与账号身份', async () => {
    const built = await buildCadreAccount(STUDENT, { position: '团支书', className: '机械2401班', credential: await hashPassword('2024001', FAST) })
    const result = await authenticateCadreAccount([built.account], { account: '2024001', password: '2024001' })
    expect(result).toMatchObject({ ok: true, mustChangePassword: true })
    expect(result.account.position).toBe('团支书')
    expect(isAccountAuthorized(result.account)).toBe(true)
  })

  it('缺少学号的学生不能生成账号', async () => {
    const result = await buildCadreAccount({ id: 's2', name: '李四' }, { position: '班长', className: '机械2401班' })
    expect(result).toMatchObject({ ok: false })
    expect(result.reason).toContain('学号')
  })
})

describe('班干部账号 · 首登改密', () => {
  async function pendingAccount() {
    const built = await buildCadreAccount(STUDENT, {
      position: '班长',
      className: '机械2401班',
      credential: await hashPassword('2024001', FAST)
    })
    return built.account
  }

  it('新密码规则：长度 / 字母数字 / 不能等于学号', () => {
    expect(passwordPolicyError('', { studentNo: '2024001' })).toBeTruthy()
    expect(passwordPolicyError('short1', { studentNo: '2024001' })).toBeTruthy()
    expect(passwordPolicyError('2024001', { studentNo: '2024001' })).toBeTruthy()
    expect(passwordPolicyError('abcdefgh', { studentNo: '2024001' })).toBeTruthy()
    expect(passwordPolicyError('abc 12345', { studentNo: '2024001' })).toBeTruthy()
    expect(passwordPolicyError('abc12345', { studentNo: '2024001' })).toBe('')
  })

  it('旧密码错误 / 两次不一致 / 与学号相同都会被拒绝', async () => {
    const account = await pendingAccount()
    await expect(changeCadrePassword(account, {
      currentPassword: 'wrong', nextPassword: 'abc12345', confirmPassword: 'abc12345'
    })).resolves.toMatchObject({ ok: false })

    await expect(changeCadrePassword(account, {
      currentPassword: '2024001', nextPassword: 'abc12345', confirmPassword: 'abc54321'
    })).resolves.toMatchObject({ ok: false })

    await expect(changeCadrePassword(account, {
      currentPassword: '2024001', nextPassword: '2024001', confirmPassword: '2024001'
    })).resolves.toMatchObject({ ok: false })
  })

  it('改密成功后只认新密码，且不再要求首登改密', async () => {
    const account = await pendingAccount()
    const result = await changeCadrePassword(account, {
      currentPassword: '2024001',
      nextPassword: 'abc12345',
      confirmPassword: 'abc12345'
    })
    expect(result.ok).toBe(true)
    expect(result.account.mustChangePassword).toBe(false)
    expect(result.account.passwordUpdatedAt).toBeTruthy()

    await expect(verifyPassword('2024001', result.account.credential)).resolves.toBe(false)
    await expect(verifyPassword('abc12345', result.account.credential)).resolves.toBe(true)
    await expect(authenticateCadreAccount([result.account], { account: '2024001', password: 'abc12345' }))
      .resolves.toMatchObject({ ok: true, mustChangePassword: false })
  })
})

describe('班干部授权包', () => {
  it('导出包不含明文密码，且能原样校验初始密码', async () => {
    const credential = await hashPassword('2024001', FAST)
    const built = await buildCadreAccount(STUDENT, { position: '班长', className: '机械2401班', credential })
    const exported = await buildAuthorizationPackage({
      className: '机械2401班',
      accounts: [built.account],
      exportedBy: '王老师',
      now: Date.parse('2026-12-02T08:00:00.000Z')
    })
    expect(exported.ok).toBe(true)
    const text = JSON.stringify(exported.package)
    // 账号名是学号，明文出现是正常的；不该出现的是「密码」字段或可读的口令。
    expect(text).not.toMatch(/"password"\s*:/i)
    expect(text).not.toContain('"2024001-password"')
    expect(exported.package.accounts[0].credential).toMatchObject({ algo: 'pbkdf2-sha256' })

    await expect(verifyPassword('2024001', exported.package.accounts[0].credential)).resolves.toBe(true)
  })

  it('导出的授权包带签名：原样可解析，篡改与去签名都被拒绝', async () => {
    const credential = await hashPassword('2024001', FAST)
    const built = await buildCadreAccount(STUDENT, { position: '班长', className: '机械2401班', credential })
    const exported = await buildAuthorizationPackage({
      className: '机械2401班',
      accounts: [built.account],
      now: Date.parse('2026-12-02T08:00:00.000Z')
    })
    expect(exported.package.signatureVersion).toBe(AUTHORIZATION_SIGNATURE_VERSION)
    expect(exported.package.signature).toBeTruthy()
    await expect(parseAuthorizationPackage(JSON.stringify(exported.package)))
      .resolves.toMatchObject({ ok: true })

    // 篡改任意内容（哪怕一个名字）都会验签失败
    const tampered = JSON.parse(JSON.stringify(exported.package))
    tampered.accounts[0].name = '假张伟'
    await expect(parseAuthorizationPackage(tampered)).resolves.toMatchObject({ ok: false })

    // 去掉签名的旧版包不再支持
    const unsigned = JSON.parse(JSON.stringify(exported.package))
    delete unsigned.signature
    delete unsigned.signatureVersion
    await expect(parseAuthorizationPackage(unsigned)).resolves.toMatchObject({ ok: false })
  })

  it('拒绝错误类型 / 版本 / 重复学号 / 伪造凭据', async () => {
    await expect(parseAuthorizationPackage('not-json')).resolves.toMatchObject({ ok: false })
    await expect(parseAuthorizationPackage({ kind: 'other', schemaVersion: 1 })).resolves.toMatchObject({ ok: false })

    const credential = await hashPassword('2024001', FAST)
    const payload = (accounts) => ({
      kind: 'edu-workbench-cadre-authorization',
      schemaVersion: 1,
      className: '机械2401班',
      exportedBy: '王老师',
      accounts
    })
    // 未签名的包整体被拒（含旧版手工构造的包）
    await expect(parseAuthorizationPackage(payload([])))
      .resolves.toMatchObject({ ok: false })

    const signed = (accounts) => signAuthorizationPayload(payload(accounts)).then((signature) => ({
      ...payload(accounts), signatureVersion: AUTHORIZATION_SIGNATURE_VERSION, signature
    }))
    await expect(parseAuthorizationPackage({
      ...payload([]), signatureVersion: 99, signature: 'x'
    })).resolves.toMatchObject({ ok: false })

    const dupPackage = await signed([
      { studentNo: '2024001', name: '张伟', position: '班长', credential },
      { studentNo: '2024001', name: '张伟', position: '班长', credential }
    ])
    await expect(parseAuthorizationPackage(dupPackage)).resolves.toMatchObject({ ok: false })
    await expect(parseAuthorizationPackage(await signed([
      { studentNo: '2024001', name: '张伟', position: '班长', credential: { algo: 'plain', hash: 'x' } }
    ]))).resolves.toMatchObject({ ok: false })
  })

  it('导入时身份以辅导员为准，已改过的本机密码不会被同版本包打回学号', async () => {
    const initial = await hashPassword('2024001', FAST)
    const built = await buildCadreAccount(STUDENT, { position: '班长', className: '机械2401班', credential: initial })
    const changed = await changeCadrePassword(built.account, {
      currentPassword: '2024001', nextPassword: 'abc12345', confirmPassword: 'abc12345'
    })
    const local = { version: 1, accounts: [changed.account] }

    const exported = await buildAuthorizationPackage({
      className: '机械2401班',
      // 辅导员没有重置，只是把职务改成「团支书」后重新导出
      accounts: [{ ...built.account, position: '团支书' }]
    })
    const parsed = await parseAuthorizationPackage(exported.package)
    const merged = applyAuthorizationPackage(local, parsed.package, { classId: 'cls_1' })

    expect(merged.ok).toBe(true)
    expect(merged.accounts[0].position).toBe('团支书')
    expect(merged.accounts[0].mustChangePassword).toBe(false)
    await expect(verifyPassword('abc12345', merged.accounts[0].credential)).resolves.toBe(true)
  })

  it('辅导员重置密码后（credentialVersion 提升）会覆盖本机密码并要求重新改密', async () => {
    const initial = await hashPassword('2024001', FAST)
    const built = await buildCadreAccount(STUDENT, { position: '班长', className: '机械2401班', credential: initial })
    const changed = await changeCadrePassword(built.account, {
      currentPassword: '2024001', nextPassword: 'abc12345', confirmPassword: 'abc12345'
    })
    const local = { version: 1, accounts: [{ ...changed.account, credentialVersion: 1 }] }

    const reset = {
      ...built.account,
      credential: await hashPassword('2024001', FAST),
      credentialVersion: 2,
      mustChangePassword: true
    }
    const parsed = await parseAuthorizationPackage((await buildAuthorizationPackage({
      className: '机械2401班', accounts: [reset]
    })).package)
    const merged = applyAuthorizationPackage(local, parsed.package, { classId: 'cls_1' })

    expect(merged.summary.credentialAdopted).toBe(1)
    expect(merged.accounts[0].mustChangePassword).toBe(true)
    await expect(verifyPassword('2024001', merged.accounts[0].credential)).resolves.toBe(true)
    await expect(verifyPassword('abc12345', merged.accounts[0].credential)).resolves.toBe(false)
  })

  it('包里移除的账号会被停用；跨班导入直接拒绝', async () => {
    const credential = await hashPassword('2024001', FAST)
    const a = (await buildCadreAccount(STUDENT, { position: '班长', className: '机械2401班', credential })).account
    const b = (await buildCadreAccount(
      { ...STUDENT, id: 's2', name: '李四', studentNo: '2024002' },
      { position: '学习委员', className: '机械2401班', credential: await hashPassword('2024002', FAST) }
    )).account

    const local = { version: 1, accounts: [a, b] }
    const parsed = await parseAuthorizationPackage((await buildAuthorizationPackage({
      className: '机械2401班', accounts: [a]
    })).package)
    const merged = applyAuthorizationPackage(local, parsed.package, { classId: 'cls_1' })
    expect(merged.summary.revoked).toBe(1)
    expect(merged.accounts.find(x => x.studentNo === '2024002').status).toBe(ACCOUNT_STATUS.REVOKED)

    const cross = await parseAuthorizationPackage((await buildAuthorizationPackage({
      className: '机械2402班', accounts: [{ ...a, className: '机械2402班' }]
    })).package)
    expect(applyAuthorizationPackage({ version: 1, accounts: merged.accounts }, cross.package, { classId: 'cls_1' }))
      .toMatchObject({ ok: false })
  })

  it('授权包文件名带班级与日期，且不含路径非法字符', () => {
    const name = authorizationPackageFileName('机械/2401 班', Date.parse('2026-12-02T08:00:00.000Z'))
    expect(name).toBe('机械_2401_班_班干部授权_2026-12-02.ewcadre.json')
  })
})

describe('辅导员端班干部账号维护', () => {
  it('指定班干部写入 settings、记录审计，且不落明文密码', async () => {
    const store = makeStore()
    const result = await assignCadreAccount(store, {
      student: STUDENT, position: '班长', className: '机械2401班', assignedBy: '王老师'
    })
    expect(result).toMatchObject({ ok: true, created: true })
    expect(hasProvisionedCadreAccounts(store)).toBe(true)
    expect(store.markDirty).toHaveBeenCalledWith('settings')
    expect(store.addLog).toHaveBeenCalledWith(expect.objectContaining({
      module: '班干部管理',
      action: '指定班干部'
    }))
    expect(JSON.stringify(store.settings)).not.toMatch(/"password"\s*:/i)
    expect(listCadreAccountsOfClass(store, '机械2401班')).toHaveLength(1)
  })

  it('重复指定同一学生只更新职务，不重置密码', async () => {
    const store = makeStore()
    await assignCadreAccount(store, { student: STUDENT, position: '班长', className: '机械2401班' })
    const before = findCadreAccount(store, listCadreAccountsOfClass(store, '机械2401班')[0].id)
    const again = await assignCadreAccount(store, { student: STUDENT, position: '团支书', className: '机械2401班' })
    expect(again).toMatchObject({ ok: true, updated: true })
    const after = findCadreAccount(store, before.id)
    expect(after.position).toBe('团支书')
    expect(after.credential).toEqual(before.credential)
    expect(after.mustChangePassword).toBe(true)
  })

  it('停用 / 恢复 / 重置密码都会改变账号状态并留痕', async () => {
    const store = makeStore()
    await assignCadreAccount(store, { student: STUDENT, position: '班长', className: '机械2401班' })
    const account = listCadreAccountsOfClass(store, '机械2401班')[0]

    expect(revokeCadreAccount(store, account.id)).toMatchObject({ ok: true })
    expect(findCadreAccount(store, account.id).status).toBe(ACCOUNT_STATUS.REVOKED)
    expect(restoreCadreAccount(store, account.id)).toMatchObject({ ok: true })
    expect(findCadreAccount(store, account.id).status).toBe(ACCOUNT_STATUS.ACTIVE)

    const reset = await resetCadreAccountPassword(store, account.id)
    expect(reset.ok).toBe(true)
    expect(reset.account.credentialVersion).toBe(2)
    expect(reset.account.mustChangePassword).toBe(true)
    await expect(verifyPassword('2024001', reset.account.credential)).resolves.toBe(true)
  })

  it('导出授权包后能在另一台设备导入并登录', async () => {
    const counselor = makeStore()
    await assignCadreAccount(counselor, { student: STUDENT, position: '班长', className: '机械2401班' })
    const exported = await exportCadreAuthorizationPackage(counselor, { className: '机械2401班' })
    expect(exported.ok).toBe(true)

    const cadre = makeStore()
    const imported = await importCadreAuthorizationPackage(cadre, JSON.stringify(exported.package), {
      className: '机械2401班',
      classId: 'cls_abc'
    })
    expect(imported.ok).toBe(true)
    expect(imported.summary.added).toBe(1)

    const account = listCadreAccountsOfClass(cadre, '机械2401班')[0]
    expect(account.classId).toBe('cls_abc')
    const login = await authenticateCadreAccount([account], { account: '2024001', password: '2024001' })
    expect(login).toMatchObject({ ok: true, mustChangePassword: true })

    const changed = await changeCadrePassword(login.account, {
      currentPassword: '2024001', nextPassword: 'cadre2026', confirmPassword: 'cadre2026'
    })
    expect(saveCadreCredential(cadre, changed.account)).toMatchObject({ ok: true })
    const persisted = findCadreAccount(cadre, account.id)
    await expect(verifyPassword('cadre2026', persisted.credential)).resolves.toBe(true)
    expect(readCadreAccounts(cadre.settings).accounts[0].mustChangePassword).toBe(false)
  })

  it('班干部端不能导入别的班的授权包', async () => {
    const counselor = makeStore()
    await assignCadreAccount(counselor, { student: STUDENT, position: '班长', className: '机械2401班' })
    const exported = await exportCadreAuthorizationPackage(counselor, { className: '机械2401班' })

    const cadre = makeStore()
    const result = await importCadreAuthorizationPackage(cadre, exported.package, {
      className: '机械2402班',
      classId: 'cls_other'
    })
    expect(result.ok).toBe(false)
    expect(result.reason).toContain('不一致')
  })

  it('本机没有该账号时不允许写回密码', () => {
    const store = makeStore()
    expect(saveCadreCredential(store, { id: 'ca_unknown', name: '张伟', position: '班长' })).toMatchObject({ ok: false })
  })

  it('没有学号的学生在指定时被拦下，不会写入空账号', async () => {
    const store = makeStore()
    const result = await assignCadreAccount(store, {
      student: { id: 's9', name: '无学号', class: '机械2401班' },
      position: '班长',
      className: '机械2401班'
    })
    expect(result.ok).toBe(false)
    expect(hasProvisionedCadreAccounts(store)).toBe(false)
  })
})

describe('班干部身份只由辅导员维护', () => {
  it('已下发账号后，本机改身份被拒绝；登录流程写入不受影响', async () => {
    const store = makeStore()
    const workspace = useCadreWorkspace(store)
    workspace.createWorkspace({ name: '机械2401班', source: 'real' })

    // 还没有账号：本机可以自行完善身份（旧用户升级路径）
    expect(workspace.setProfile({ name: '张伟', studentNo: '2024001', position: '班长' }).ok).toBe(true)

    await assignCadreAccount(store, { student: STUDENT, position: '团支书', className: '机械2401班' })

    const denied = workspace.setProfile({ name: '张伟', studentNo: '2024001', position: '班长' })
    expect(denied.ok).toBe(false)
    expect(denied.reason).toContain('辅导员')
    expect(workspace.workspace.value.profile.position).toBe('班长')

    // 登录门禁同步身份时显式声明来源，允许写入
    const synced = workspace.setProfile(
      { name: '张伟', studentNo: '2024001', position: '团支书' },
      { fromAccount: true }
    )
    expect(synced.ok).toBe(true)
    expect(workspace.workspace.value.profile.position).toBe('团支书')
  })
})

describe('班干部组织、批量与名单维护', () => {
  const SECOND = { id: 's2', name: '李四', studentNo: '2024002', class: '机械2401班', gender: '女' }

  it('组织自动跟随班级，不再接受手动输入覆盖', async () => {
    const a = await buildCadreAccount(STUDENT, { position: '班长', className: '机械2401班' })
    expect(a.account.organization).toBe('机械2401班')

    // 老调用传了自定义组织也会被班级名覆盖，避免出现与班级不一致的数据
    const b = await buildCadreAccount(STUDENT, {
      position: '组长', organization: '创新创业小组', className: '机械2401班'
    })
    expect(b.account.organization).toBe('机械2401班')

    // 没有班级信息时才回落默认值，不会出现空组织
    const c = await buildCadreAccount({ ...STUDENT, class: '' }, { position: '组长' })
    expect(c.account.organization).toBe('班委会')
  })

  it('批量指定一次写入：新增与更新同时完成，组织/职务统一', async () => {
    const store = makeStore()
    store.students = [STUDENT, SECOND]
    await assignCadreAccount(store, { student: STUDENT, position: '班长', className: '机械2401班' })

    const result = await assignCadreAccounts(store, {
      students: store.students,
      position: '学习委员',
      organization: '班委会',
      className: '机械2401班'
    })
    expect(result).toMatchObject({ ok: true, created: 1, updated: 1 })
    const accounts = listCadreAccountsOfClass(store, '机械2401班')
    expect(accounts).toHaveLength(2)
    expect(accounts.every((a) => a.position === '学习委员')).toBe(true)
    expect(accounts.every((a) => a.organization === '机械2401班')).toBe(true)
    expect(store.addLog).toHaveBeenCalledWith(expect.objectContaining({ action: '批量指定班干部' }))
  })

  it('编辑组织与职务不动密码与账号', async () => {
    const store = makeStore()
    await assignCadreAccount(store, { student: STUDENT, position: '班长', className: '机械2401班' })
    const before = listCadreAccountsOfClass(store, '机械2401班')[0]

    const result = updateCadreAccounts(store, [before.id], { organization: '团支部', position: '团支书' })
    expect(result).toMatchObject({ ok: true, updated: 1 })
    const after = findCadreAccount(store, before.id)
    // 编辑只改职务；组织继续跟随班级，patch 里的组织不生效
    expect(after).toMatchObject({ organization: '机械2401班', position: '团支书', studentNo: '2024001' })
    expect(after.credential).toEqual(before.credential)
    expect(store.addLog).toHaveBeenCalledWith(expect.objectContaining({ action: '编辑班干部' }))
  })

  it('删除是软删除：账号保留、授权包排除、可恢复且密码不变', async () => {
    const store = makeStore()
    await assignCadreAccount(store, { student: STUDENT, position: '班长', className: '机械2401班' })
    const before = listCadreAccountsOfClass(store, '机械2401班')[0]

    expect(removeCadreAccount(store, before.id, { actor: '王老师' })).toMatchObject({ ok: true })
    const removed = findCadreAccount(store, before.id)
    expect(removed.status).toBe(ACCOUNT_STATUS.REMOVED)
    expect(removed.removedAt).toBeTruthy()
    expect(removed.removedBy).toBe('王老师')
    // 已删除的账号不能进入授权包
    expect((await exportCadreAuthorizationPackage(store, { className: '机械2401班' })).ok).toBe(false)

    // 已删除的账号不能编辑/重置
    expect(updateCadreAccounts(store, [before.id], { organization: '班委会', position: '班长' }).ok).toBe(false)

    expect(restoreCadreAccount(store, before.id)).toMatchObject({ ok: true })
    const restored = findCadreAccount(store, before.id)
    expect(restored.status).toBe(ACCOUNT_STATUS.ACTIVE)
    expect(restored.removedAt).toBe('')
    expect(restored.credential).toEqual(before.credential)
  })

  it('缺学号的学生被跳过，但仍能指定其余学生', async () => {
    const store = makeStore()
    store.students = [STUDENT, { id: 's3', name: '王五', class: '机械2401班' }]
    const result = await assignCadreAccounts(store, {
      students: store.students,
      position: '体育委员',
      organization: '班委会',
      className: '机械2401班'
    })
    expect(result).toMatchObject({ ok: true, created: 1 })
    expect(result.skipped).toContain('王五')
    expect(listCadreAccountsOfClass(store, '机械2401班')).toHaveLength(1)
  })
})

describe('B3-1 · 任期截止、批量回收与回收清单', () => {
  it('任期到期后拒绝登录；续任（改期）后恢复，可清空为长期有效', async () => {
    const store = makeStore()
    await assignCadreAccount(store, { student: STUDENT, position: '班长', className: '机械2401班' })
    const account = listCadreAccountsOfClass(store, '机械2401班')[0]

    expect(setCadreAccountTermEnd(store, account.id, '2026-01-01').ok).toBe(true)
    expect(findCadreAccount(store, account.id).termEnd).toBe('2026-01-01')
    expect(isTermExpired(findCadreAccount(store, account.id), Date.parse('2026-01-02T00:00:00+08:00'))).toBe(true)
    await expect(authenticateCadreAccount([findCadreAccount(store, account.id)], {
      account: '2024001', password: '2024001', now: Date.parse('2026-01-02T00:00:00+08:00')
    })).resolves.toMatchObject({ ok: false, code: 'term_expired' })
    expect(store.addLog).toHaveBeenCalledWith(expect.objectContaining({ action: '设置班干部任期' }))

    // 续任到未来后可以正常登录
    expect(setCadreAccountTermEnd(store, account.id, '2099-12-31').ok).toBe(true)
    await expect(authenticateCadreAccount([findCadreAccount(store, account.id)], {
      account: '2024001', password: '2024001', now: Date.parse('2026-01-02T00:00:00+08:00')
    })).resolves.toMatchObject({ ok: true })

    // 清空 = 长期有效
    expect(setCadreAccountTermEnd(store, account.id, '').ok).toBe(true)
    expect(findCadreAccount(store, account.id).termEnd).toBe('')
    expect(setCadreAccountTermEnd(store, account.id, 'not-a-date').ok).toBe(false)
  })

  it('授权包携带任期截止，重新下发后生效', async () => {
    const store = makeStore()
    await assignCadreAccount(store, { student: STUDENT, position: '班长', className: '机械2401班' })
    const account = listCadreAccountsOfClass(store, '机械2401班')[0]
    setCadreAccountTermEnd(store, account.id, '2026-06-30')

    const exported = await exportCadreAuthorizationPackage(store, { className: '机械2401班' })
    expect(exported.package.accounts[0].termEnd).toBe('2026-06-30')

    const other = makeStore()
    const imported = await importCadreAuthorizationPackage(other, exported.package, { className: '机械2401班' })
    expect(imported.ok).toBe(true)
    expect(listCadreAccountsOfClass(other, '机械2401班')[0].termEnd).toBe('2026-06-30')
  })

  it('批量停用 / 批量删除 / 批量重置密码各写一条汇总日志，且可恢复', async () => {
    const store = makeStore()
    store.students = [STUDENT, { id: 's2', name: '李四', studentNo: '2024002', class: '机械2401班' }]
    await assignCadreAccounts(store, { students: store.students, position: '班长', className: '机械2401班' })
    const list = listCadreAccountsOfClass(store, '机械2401班')
    const ids = list.map((a) => a.id)

    expect(batchRevokeCadreAccounts(store, ids)).toMatchObject({ ok: true, count: 2 })
    expect(listCadreAccountsOfClass(store, '机械2401班').every((a) => a.status === ACCOUNT_STATUS.REVOKED)).toBe(true)
    expect(store.addLog).toHaveBeenCalledWith(expect.objectContaining({ action: '批量停用班干部账号' }))

    expect(batchRemoveCadreAccounts(store, ids, { actor: '王老师' })).toMatchObject({ ok: true, count: 2 })
    const removed = findCadreAccount(store, ids[0])
    expect(removed.status).toBe(ACCOUNT_STATUS.REMOVED)
    expect(removed.removedBy).toBe('王老师')

    // 恢复后重置密码：初始密码回到学号且标记首登改密
    restoreCadreAccount(store, ids[0])
    const reset = await batchResetCadreAccountPasswords(store, [ids[0]])
    expect(reset).toMatchObject({ ok: true, count: 1 })
    const after = findCadreAccount(store, ids[0])
    expect(after.credentialVersion).toBe(2)
    await expect(verifyPassword('2024001', after.credential)).resolves.toBe(true)
    expect(store.addLog).toHaveBeenCalledWith(expect.objectContaining({ action: '批量重置班干部初始密码' }))
  })

  it('回收清单 CSV 只含身份与状态，不含凭据，导出留痕写日志', () => {
    const csv = buildRecycleCsv([
      { studentNo: '2024001', name: '张伟', className: '机械2401班', position: '班长', status: 'revoked', removedAt: '' },
      { studentNo: '2024002', name: '李四', className: '机械2401班', position: '学习委员', status: 'removed', termEnd: '2026-06-30' }
    ], { className: '机械2401班' })
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('学号,姓名,班级,职务,状态')
    expect(csv).toContain('已停用')
    expect(csv).toContain('已删除')
    expect(csv).toContain('任期截止 2026-06-30')
    expect(csv).not.toMatch(/credential|hash|password/i)
    expect(recycleStatusLabel({ status: 'removed' })).toBe('已删除')
    expect(recycleListFileName('机械2401班', '2026-12-17')).toBe('班干部回收清单-机械2401班-2026-12-17.csv')

    const store = makeStore()
    logCadreRecycleExport(store, { className: '机械2401班', count: 2, fileName: 'a.csv' })
    expect(store.addLog).toHaveBeenCalledWith(expect.objectContaining({ action: '导出回收清单' }))
  })
})

describe('学生登录校验与自动归班（名单匹配口径）', () => {
  function rosterStore(students) {
    return reactive({ settings: {}, students, markDirty: vi.fn(), addLog: vi.fn() })
  }

  it('名单唯一匹配 → 自动归入该班（工号与班级来自名单）', async () => {
    const store = rosterStore([
      { id: 's1', name: '张伟', studentNo: '2024001', class: '机械2401班' },
      { id: 's2', name: '李四', studentNo: '2024002', class: '机械2402班' }
    ])
    const out = await ensureLocalStudentAccount(store, { studentNo: '2024002', className: '不相关的工作区名' })
    expect(out.ok).toBe(true);
    expect(out.created).toBe(true);
    expect(out.account.className).toBe('机械2402班');
    expect(out.account.position).toBe('');
  })

  it('名单中没有该学号 → 明确报错，不自动分班/不建档', async () => {
    const store = rosterStore([{ id: 's1', name: '张伟', studentNo: '2024001', class: '机械2401班' }])
    const out = await ensureLocalStudentAccount(store, { studentNo: '2099999' })
    expect(out.ok).toBe(false);
    expect(out.code).toBe('ROSTER_NO_MATCH');
    expect(out.reason).toContain('名单');
    expect(listCadreAccountsOfClass(store, '机械2401班')).toHaveLength(0);
  })

  it('名单里同一学号重复 → 提示重复，不建档', async () => {
    const store = rosterStore([
      { id: 's1', name: '张伟', studentNo: '2024001', class: '机械2401班' },
      { id: 's3', name: '张伟', studentNo: '2024001', class: '机械2401班' }
    ])
    const out = await ensureLocalStudentAccount(store, { studentNo: '2024001' })
    expect(out.ok).toBe(false);
    expect(out.code).toBe('ROSTER_DUPLICATE');
    expect(out.reason).toContain('重复');
  })

  it('同一学号跨班重复（班级冲突）→ 提示冲突', async () => {
    const store = rosterStore([
      { id: 's1', name: '张伟', studentNo: '2024001', class: '机械2401班' },
      { id: 's3', name: '张伟', studentNo: '2024001', class: '机械2402班' }
    ])
    const out = await ensureLocalStudentAccount(store, { studentNo: '2024001' })
    expect(out.ok).toBe(false);
    expect(out.code).toBe('ROSTER_AMBIGUOUS');
    expect(out.reason).toContain('不一致');
  })

  it('名单命中但缺班级 → 提示无法归班', async () => {
    const store = rosterStore([{ id: 's1', name: '张伟', studentNo: '2024001', class: '' }])
    const out = await ensureLocalStudentAccount(store, { studentNo: '2024001' })
    expect(out.ok).toBe(false);
    expect(out.code).toBe('ROSTER_NO_CLASS');
    expect(out.reason).toContain('班级');
  })

  it('本机已有账号且与名单班级一致 → 复用原账号，不重复建档', async () => {
    const store = rosterStore([{ id: 's1', name: '张伟', studentNo: '2024001', class: '机械2401班' }])
    const first = await ensureLocalStudentAccount(store, { studentNo: '2024001' })
    const second = await ensureLocalStudentAccount(store, { studentNo: '2024001' })
    expect(second.ok).toBe(true);
    expect(second.created).toBe(false);
    expect(second.account.id).toBe(first.account.id);
  })

  it('本机已有账号但班级与名单不一致 → 班级冲突，不静默改班', async () => {
    const store = rosterStore([{ id: 's1', name: '张伟', studentNo: '2024001', class: '机械2401班' }])
    await ensureLocalStudentAccount(store, { studentNo: '2024001' })
    // 模拟后来名单改成另一班
    store.students = [{ id: 's1', name: '张伟', studentNo: '2024001', class: '机械2403班' }]
    const out = await ensureLocalStudentAccount(store, { studentNo: '2024001' })
    expect(out.ok).toBe(false);
    expect(out.code).toBe('CLASS_CONFLICT');
    expect(out.reason).toContain('冲突');
  })

  it('名单为空（未导入名单）→ 拒绝登录，不自动分班', async () => {
    const store = rosterStore([])
    const out = await ensureLocalStudentAccount(store, { studentNo: '2024999', className: '机械2401班' })
    expect(out.ok).toBe(false)
    expect(out.code).toBe('ROSTER_EMPTY')
    expect(out.reason).toContain('名单')
  })
})
