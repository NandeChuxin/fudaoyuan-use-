/* ==================================================
 * 班干部账号 · 共享核心
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 班干部账号的唯一事实源在辅导员端：辅导员从已导入学生中指定班干部，
 * 账号与初始密码都是学号；班干部端只能「导入授权包 + 登录 + 首登改密」，
 * 不能修改自己的姓名、学号或职务。
 *
 * ── 为什么密码只用哈希、连初始密码也不落明文 ─────────────────────
 * 初始密码是学号，本来就写在学生档案里，没必要再存一份明文；改密之后
 * 只保留 PBKDF2 派生值。授权包传递的是同样的派生值 —— 班干部端能校验
 * 「输入 == 学号」，但任何人都无法从包里还原出明文密码。
 *
 * ── 跨设备边界 ──────────────────────────────────────────────────
 * 辅导员端与班干部端是两个独立数据目录：指定结果靠「授权包」（`.ewcadre.json`）
 * 传递，而不是共享数据库。授权包由辅导员端签名（见 authorizationTrust.js），
 * 班干部端导入验签，防伪造与篡改；辅导员改身份/停用账号后需要重新下发一次授权包。
 *
 * 本文件是纯函数 + WebCrypto，不读 store，也不判断产品形态（edition），
 * 因此两端与单测可以共用同一套规则。
 */

import {
  AUTHORIZATION_SIGNATURE_VERSION,
  signAuthorizationPayload,
  verifyAuthorizationPayloadSignature
} from './authorizationTrust'

/** 辅导员端 / 班干部端保存账号的 settings 键。 */
export const CADRE_ACCOUNTS_KEY = 'cadreAccounts'

/** 授权包的文件标识与版本。 */
export const AUTHORIZATION_PACKAGE_KIND = 'edu-workbench-cadre-authorization'
export const AUTHORIZATION_PACKAGE_VERSION = 1

export const PASSWORD_ALGO = 'pbkdf2-sha256'
/** 与静态加密同一量级的迭代次数；单次校验约 60–120ms，登录可接受。 */
export const PASSWORD_ITERATIONS = 120000
export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_LENGTH = 32

export const ACCOUNT_STATUS = Object.freeze({
  ACTIVE: 'active',
  /** 停用：身份保留、不能登录，可随时恢复。 */
  REVOKED: 'revoked',
  /** 删除：从名单移除并禁止登录，记录保留在「已删除」，可恢复。 */
  REMOVED: 'removed'
})

/** 未选择组织时的默认值：班级里绝大多数班干部属于班委会。 */
export const DEFAULT_ORGANIZATION = '班委会'
const ORGANIZATION_MAX = 20

/** 首次下发的凭据版本；辅导员每重置一次 +1。 */
export const INITIAL_CREDENTIAL_VERSION = 1

/** 账号集合最多容纳的人数（一个班 + 少量历史账号）。 */
const MAX_ACCOUNTS = 300
/** 授权包最多容纳的账号数，防止一个坏文件把界面撑死。 */
const MAX_PACKAGE_ACCOUNTS = 300
const MAX_TEXT = 40

/* ── 基础工具 ─────────────────────────────────────────────── */

/** @param {any} v */
export function normalizeStudentNo(v) {
  return String(v == null ? '' : v).replace(/\s+/g, '').trim()
}

/** @param {any} v */
export function normalizePosition(v) {
  // 与组织保持一致：自定义职务最长 20 字，避免列表一行被撑爆。
  return String(v == null ? '' : v).trim().slice(0, ORGANIZATION_MAX)
}

/**
 * 所属组织归一：最长 20 字。仅在完全没有班级可用时回落到默认值。
 * @param {any} v
 */
export function normalizeOrganization(v) {
  const value = String(v == null ? '' : v).trim().slice(0, ORGANIZATION_MAX)
  return value || DEFAULT_ORGANIZATION
}

/**
 * 组织的唯一事实源是**班级名称**：辅导员不再手动输入组织，
 * 组织永远跟随该学生所在班级（表单展示与提交数据同源）。
 * @param {any} className
 * @param {any} [fallback] 没有班级时才使用的兜底（老数据里可能存过自定义组织）
 */
export function resolveOrganization(className, fallback) {
  const cls = String(className == null ? '' : className).trim()
  if (cls) return cls.slice(0, ORGANIZATION_MAX)
  return normalizeOrganization(fallback)
}

/** @param {any} v */
function text(v) {
  return String(v == null ? '' : v).trim()
}

/**
 * 任期截止日（YYYY-MM-DD）。空串表示不设期限；非法值一律清空，避免脏数据把账号锁死。
 * 只认日期部分，按北京时间当天 23:59:59 到期。
 * @param {any} v
 */
export function normalizeTermEnd(v) {
  const raw = text(v)
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw)
  if (!m) return ''
  const date = `${m[1]}-${m[2]}-${m[3]}`
  const parsed = Date.parse(`${date}T00:00:00+08:00`)
  return Number.isFinite(parsed) ? date : ''
}

/**
 * 账号任期是否已到期（B3-1）。
 * 到期后登录被拒绝、会话失效，需辅导员续任（改期）或停用。
 * @param {any} account
 * @param {number} [now=Date.now()]
 */
export function isTermExpired(account, now = Date.now()) {
  const end = normalizeTermEnd(account?.termEnd)
  if (!end) return false
  const endOfDay = Date.parse(`${end}T23:59:59.999+08:00`)
  if (!Number.isFinite(endOfDay)) return false
  return Number(now) > endOfDay
}

/** @param {any} v */
function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** @param {number} n */
function clampIterations(n) {
  const value = Number(n)
  if (!Number.isFinite(value)) return PASSWORD_ITERATIONS
  return Math.min(Math.max(Math.round(value), 10000), 1000000)
}

/** @param {Uint8Array} bytes */
function bytesToBase64(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

/** @param {string} value */
function base64ToBytes(value) {
  const binary = atob(value)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

/** @returns {Uint8Array} */
function randomSalt() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return bytes
}

/** FNV-1a，用来给账号生成稳定且与中文无关的 id。 */
/** @param {string} input */
function stableHash(input) {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(36)
}

/** @param {number} ms */
function iso(ms) {
  return new Date(ms).toISOString()
}

/* ── 口令派生与校验 ────────────────────────────────────────── */

/**
 * 派生口令（PBKDF2-SHA256，16 字节盐）。
 * @param {string} password
 * @param {{salt?:string, iterations?:number}} [options]
 * @returns {Promise<{algo:string, iterations:number, salt:string, hash:string}>}
 */
export async function hashPassword(password, options = {}) {
  const value = String(password || '')
  if (!value) throw new Error('密码不能为空')
  if (!globalThis.crypto || !crypto.subtle) throw new Error('当前环境不支持密码派生（WebCrypto 不可用）')
  const iterations = clampIterations(options.iterations ?? PASSWORD_ITERATIONS)
  const saltBytes = options.salt ? base64ToBytes(options.salt) : randomSalt()
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(value),
    'PBKDF2',
    false,
    ['deriveBits']
  )
  const bits = await crypto.subtle.deriveBits(
    // TS 5.7 起 Uint8Array 的 buffer 泛型为 ArrayBufferLike，与 BufferSource 不完全兼容；
    // 运行时就是普通 ArrayBuffer，这里按 WebCrypto 的入参类型显式收口。
    { name: 'PBKDF2', salt: /** @type {any} */ (saltBytes), iterations, hash: 'SHA-256' },
    key,
    256
  )
  return {
    algo: PASSWORD_ALGO,
    iterations,
    salt: bytesToBase64(saltBytes),
    hash: bytesToBase64(new Uint8Array(bits))
  }
}

/** @param {any} credential */
export function isCredentialShape(credential) {
  if (!isPlainObject(credential)) return false
  if (text(credential.algo) !== PASSWORD_ALGO) return false
  const iterations = Number(credential.iterations)
  if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 1000000) return false
  const salt = text(credential.salt)
  const hash = text(credential.hash)
  if (!salt || !hash) return false
  try {
    if (base64ToBytes(salt).length < 8) return false
    if (base64ToBytes(hash).length !== 32) return false
  } catch (_) {
    return false
  }
  return true
}

/** 定长比较：不因长度/前缀相同而提前返回。 */
/** @param {string} a @param {string} b */
function safeEqual(a, b) {
  const left = String(a || '')
  const right = String(b || '')
  let diff = left.length ^ right.length
  const len = Math.max(left.length, right.length)
  for (let i = 0; i < len; i += 1) {
    diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0)
  }
  return diff === 0
}

/**
 * 校验口令。凭据形状不合法时一律失败（不抛异常，登录页只需一个布尔）。
 * @param {string} password
 * @param {any} credential
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(password, credential) {
  if (!isCredentialShape(credential)) return false
  try {
    const derived = await hashPassword(password, {
      salt: credential.salt,
      iterations: credential.iterations
    })
    return safeEqual(derived.hash, credential.hash)
  } catch (_) {
    return false
  }
}

/**
 * 初始凭据：账号与初始密码都是学号。只在辅导员指定时生成，明文不落库。
 * @param {string} studentNo
 * @returns {Promise<any>}
 */
export async function createInitialCredential(studentNo) {
  const account = normalizeStudentNo(studentNo)
  if (!account) throw new Error('学号为空，不能生成初始密码')
  return hashPassword(account)
}

/**
 * 新密码规则（首登改密与后续改密共用）。
 * @param {string} password
 * @param {{studentNo?:string, account?:any}} [options]
 * @returns {string} 空串表示通过
 */
export function passwordPolicyError(password, options = {}) {
  const value = String(password || '')
  const studentNo = normalizeStudentNo(options.studentNo || options.account?.studentNo || options.account?.account || '')
  if (!value) return '请填写新密码'
  if (value.length < PASSWORD_MIN_LENGTH) return `新密码至少 ${PASSWORD_MIN_LENGTH} 位`
  if (value.length > PASSWORD_MAX_LENGTH) return `新密码最多 ${PASSWORD_MAX_LENGTH} 位`
  if (/\s/.test(value)) return '新密码不能包含空格'
  if (/[^\x20-\x7E]/.test(value)) return '新密码请使用字母、数字和常见符号'
  if (studentNo && value === studentNo) return '新密码不能与学号相同'
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return '新密码需同时包含字母和数字'
  return ''
}

/* ── 账号模型 ─────────────────────────────────────────────── */

/** @returns {{version:number, accounts:any[], updatedAt:string}} */
export function emptyCadreAccounts() {
  return { version: 1, accounts: [], updatedAt: '' }
}

/**
 * 账号 id 由「班级 + 学号」稳定派生：同一学生在同一个班里重指定时复用同一条，
 * 不会因为重新指定而堆出多条历史账号。
 * @param {string} className
 * @param {string} studentNo
 */
export function cadreAccountId(className, studentNo) {
  return `ca_${stableHash(`${text(className)}|${normalizeStudentNo(studentNo)}`)}_${normalizeStudentNo(studentNo)}`
}

/**
 * 从学生档案生成一条待写入的班干部账号。
 * @param {any} student
 * @param {{position?:string, organization?:string, className?:string, assignedBy?:string, now?:number, credential?:any}} [options]
 */
export async function buildCadreAccount(student, options = {}) {
  const row = isPlainObject(student) ? student : {}
  const studentNo = normalizeStudentNo(row.studentNo || row['学号'])
  const name = text(row.name || row['姓名'])
  const className = text(options.className || row.class || '')
  if (!studentNo) return { ok: false, reason: `${name || '该学生'}还没有学号，无法生成账号` }
  if (!name) return { ok: false, reason: '学生姓名为空，无法生成账号' }
  const credential = options.credential || await createInitialCredential(studentNo)
  const now = options.now ?? Date.now()
  const account = {
    id: cadreAccountId(className, studentNo),
    studentId: text(row.id),
    studentNo,
    name,
    className,
    position: normalizePosition(options.position) || '班委',
    organization: resolveOrganization(className, options.organization),
    status: ACCOUNT_STATUS.ACTIVE,
    credential,
    credentialVersion: INITIAL_CREDENTIAL_VERSION,
    mustChangePassword: true,
    passwordUpdatedAt: '',
    assignedBy: text(options.assignedBy) || '辅导员',
    assignedAt: iso(now),
    termEnd: '',
    updatedAt: iso(now),
    lastLoginAt: ''
  }
  return { ok: true, account }
}

/**
 * 本机学生账号（无职务 = 普通学生）：与班干部同一套学号 + 密码、首登改密规则。
 * 只在班干部端已无该学号账号时用于首次登录自动建档。
 * @param {any} student
 * @param {{className?:string, organization?:string, assignedBy?:string, now?:number}} [options]
 */
export async function buildStudentAccount(student, options = {}) {
  const row = isPlainObject(student) ? student : {}
  const studentNo = normalizeStudentNo(row.studentNo || row['学号'])
  const name = text(row.name || row['姓名']) || `同学${studentNo.slice(-4)}`
  const className = text(options.className || row.class || '')
  if (!studentNo) return { ok: false, reason: '请输入学号' }
  const credential = await createInitialCredential(studentNo)
  const now = options.now ?? Date.now()
  return {
    ok: true,
    account: {
      id: cadreAccountId(className, studentNo),
      studentId: text(row.id),
      studentNo,
      name,
      className,
      position: '',
      organization: resolveOrganization(className, options.organization),
      status: ACCOUNT_STATUS.ACTIVE,
      credential,
      credentialVersion: INITIAL_CREDENTIAL_VERSION,
      mustChangePassword: true,
      passwordUpdatedAt: '',
      assignedBy: text(options.assignedBy) || '本机登录',
      assignedAt: iso(now),
      termEnd: '',
      updatedAt: iso(now),
      lastLoginAt: ''
    }
  }
}

/**
 * 读取并归一化 settings 里的账号集合。旧数据、坏数据都按「空集合」处理，
 * 避免一个字段缺失把登录门禁整个炸掉。
 * @param {any} settings
 * @returns {{version:number, accounts:any[], updatedAt:string}}
 */
export function readCadreAccounts(settings) {
  const raw = settings && settings[CADRE_ACCOUNTS_KEY]
  if (!isPlainObject(raw)) return emptyCadreAccounts()
  const accounts = Array.isArray(raw.accounts)
    ? raw.accounts.filter(isPlainObject).map(normalizeAccount).filter(Boolean)
    : []
  return {
    version: Number(raw.version) || 1,
    accounts: accounts.slice(0, MAX_ACCOUNTS),
    updatedAt: text(raw.updatedAt)
  }
}

/**
 * @param {any} value
 * @returns {any|null}
 */
export function normalizeAccount(value) {
  if (!isPlainObject(value)) return null
  const studentNo = normalizeStudentNo(value.studentNo)
  const name = text(value.name)
  if (!studentNo || !name) return null
  const status = value.status === ACCOUNT_STATUS.REMOVED
    ? ACCOUNT_STATUS.REMOVED
    : value.status === ACCOUNT_STATUS.REVOKED ? ACCOUNT_STATUS.REVOKED : ACCOUNT_STATUS.ACTIVE
  // 普通学生账号职务为空串；旧数据缺少 position 字段时才回落到历史默认「班委」。
  const rawPosition = value.position
  const position = rawPosition === undefined || rawPosition === null
    ? '班委'
    : normalizePosition(rawPosition)
  return {
    id: text(value.id) || cadreAccountId(value.className, studentNo),
    studentId: text(value.studentId),
    studentNo,
    name,
    className: text(value.className),
    classId: text(value.classId),
    position,
    organization: resolveOrganization(value.className, value.organization),
    status,
    removedAt: text(value.removedAt),
    removedBy: text(value.removedBy),
    credential: isCredentialShape(value.credential) ? value.credential : null,
    credentialVersion: Math.max(1, Number(value.credentialVersion) || INITIAL_CREDENTIAL_VERSION),
    mustChangePassword: value.mustChangePassword === true,
    passwordUpdatedAt: text(value.passwordUpdatedAt),
    assignedBy: text(value.assignedBy) || '辅导员',
    assignedAt: text(value.assignedAt),
    termEnd: normalizeTermEnd(value.termEnd),
    updatedAt: text(value.updatedAt),
    lastLoginAt: text(value.lastLoginAt)
  }
}

/**
 * 班干部端能否进入应用：只认辅导员下发的 active 账号，且必须有可校验的凭据。
 * @param {any} account
 */
export function isAccountAuthorized(account) {
  return !!account &&
    account.status === ACCOUNT_STATUS.ACTIVE &&
    !isTermExpired(account) &&
    !!normalizeStudentNo(account.studentNo) &&
    isCredentialShape(account.credential)
}

/**
 * 登录校验。
 * @param {any[]} accounts
 * @param {{account?:string, password?:string, now?:number}} input
 * @returns {Promise<{ok:boolean, code?:string, message?:string, account?:any, mustChangePassword?:boolean}>}
 */
export async function authenticateCadreAccount(accounts, input = {}) {
  const list = Array.isArray(accounts) ? accounts : []
  const studentNo = normalizeStudentNo(input.account)
  const password = String(input.password == null ? '' : input.password)
  if (!studentNo || !password) {
    return { ok: false, code: 'empty', message: '请输入学号和密码' }
  }
  const found = list.find((item) => normalizeStudentNo(item.studentNo) === studentNo)
  // 未注册与密码错误给同一个提示：避免把「这个学号是否存在」当作可枚举信息。
  if (!found || !isCredentialShape(found.credential)) {
    return { ok: false, code: 'invalid', message: '学号或密码不正确；首次登录的初始密码为学号' }
  }
  if (found.status !== ACCOUNT_STATUS.ACTIVE) {
    return { ok: false, code: 'revoked', message: '该账号已被停用，请联系辅导员' }
  }
  if (isTermExpired(found, input.now ?? Date.now())) {
    return {
      ok: false,
      code: 'term_expired',
      message: `该账号任期已于 ${found.termEnd} 到期，请联系辅导员续任或停用`
    }
  }
  const matched = await verifyPassword(password, found.credential)
  if (!matched) {
    return { ok: false, code: 'invalid', message: '学号或密码不正确；首次登录的初始密码为学号' }
  }
  return { ok: true, account: found, mustChangePassword: found.mustChangePassword === true }
}

/**
 * 首次登录 / 普通改密：校验旧密码 + 新密码规则，返回新的账号对象。
 * 调用方负责落库；明文密码不进入返回值。
 * @param {any} account
 * @param {{currentPassword?:string, nextPassword?:string, confirmPassword?:string, now?:number}} input
 * @returns {Promise<{ok:boolean, reason?:string, account?:any}>}
 */
export async function changeCadrePassword(account, input = {}) {
  if (!account) return { ok: false, reason: '账号不存在' }
  if (!isCredentialShape(account.credential)) return { ok: false, reason: '账号凭据缺失，请联系辅导员重置密码' }
  const current = String(input.currentPassword == null ? '' : input.currentPassword)
  const next = String(input.nextPassword == null ? '' : input.nextPassword)
  const confirm = String(input.confirmPassword == null ? '' : input.confirmPassword)
  if (input.confirmPassword !== undefined && next !== confirm) return { ok: false, reason: '两次输入的新密码不一致' }
  if (!current) return { ok: false, reason: '请输入当前密码' }
  const matched = await verifyPassword(current, account.credential)
  if (!matched) return { ok: false, reason: '当前密码不正确' }
  if (current === next) return { ok: false, reason: '新密码不能与当前密码相同' }
  const policy = passwordPolicyError(next, { account })
  if (policy) return { ok: false, reason: policy }
  const credential = await hashPassword(next)
  const now = input.now ?? Date.now()
  return {
    ok: true,
    account: {
      ...account,
      credential,
      mustChangePassword: false,
      passwordUpdatedAt: iso(now),
      updatedAt: iso(now)
    }
  }
}

/* ── 授权包 ───────────────────────────────────────────────── */

/**
 * 导出授权包。只带派生后的凭据，不带明文密码；辅导员端私钥签名后下发，
 * 班干部端导入时验签，伪造/篡改的包直接拒绝（见 authorizationTrust.js）。
 * @param {{className?:string, classId?:string, accounts?:any[], exportedBy?:string, counselorName?:string, college?:string, now?:number}} input
 * @returns {Promise<{ok:boolean, reason?:string, package?:any}>}
 */
export async function buildAuthorizationPackage(input = {}) {
  const className = text(input.className)
  const list = Array.isArray(input.accounts) ? input.accounts : []
  if (!className) return { ok: false, reason: '请选择要导出的班级' }
  if (!list.length) return { ok: false, reason: '这个班还没有指定班干部，无需导出' }
  const accounts = list
    .filter((item) => item && item.status !== ACCOUNT_STATUS.REMOVED &&
      normalizeStudentNo(item.studentNo) && isCredentialShape(item.credential))
    .map((item) => ({
      id: text(item.id) || cadreAccountId(className, item.studentNo),
      studentId: text(item.studentId),
      studentNo: normalizeStudentNo(item.studentNo),
      name: text(item.name),
      position: normalizePosition(item.position) || '班委',
      organization: resolveOrganization(className, item.organization),
      // 已删除的账号不再进入授权包：学生既不能登录，也不该收到新凭据。
      status: item.status === ACCOUNT_STATUS.REVOKED ? ACCOUNT_STATUS.REVOKED : ACCOUNT_STATUS.ACTIVE,
      credential: item.credential,
      credentialVersion: Math.max(1, Number(item.credentialVersion) || INITIAL_CREDENTIAL_VERSION),
      mustChangePassword: item.mustChangePassword === true,
      assignedAt: text(item.assignedAt),
      termEnd: normalizeTermEnd(item.termEnd),
      updatedAt: text(item.updatedAt)
    }))
  if (!accounts.length) return { ok: false, reason: '没有可导出的有效账号' }
  const now = input.now ?? Date.now()
  const payload = {
    kind: AUTHORIZATION_PACKAGE_KIND,
    schemaVersion: AUTHORIZATION_PACKAGE_VERSION,
    className,
    classId: text(input.classId),
    exportedBy: text(input.exportedBy) || '辅导员',
    counselorName: text(input.counselorName) || text(input.exportedBy) || '辅导员',
    college: text(input.college),
    exportedAt: iso(now),
    accounts
  }
  const signature = await signAuthorizationPayload(payload)
  return {
    ok: true,
    package: {
      ...payload,
      signatureVersion: AUTHORIZATION_SIGNATURE_VERSION,
      signature
    }
  }
}

/**
 * 解析并严格校验授权包。文件来自外部，任何字段都按不可信处理：
 * 先验签（伪造/篡改直接拒绝），再做结构与内容校验。
 * @param {any} raw
 * @returns {Promise<{ok:boolean, reason?:string, package?:any}>}
 */
export async function parseAuthorizationPackage(raw) {
  let data = raw
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw)
    } catch (_) {
      return { ok: false, reason: '文件不是有效的 JSON，可能已损坏或选错了文件' }
    }
  }
  if (!isPlainObject(data)) return { ok: false, reason: '授权包内容为空' }
  if (text(data.kind) !== AUTHORIZATION_PACKAGE_KIND) {
    return { ok: false, reason: '这不是班干部授权包，请向辅导员重新索取' }
  }
  if (Number(data.schemaVersion) !== AUTHORIZATION_PACKAGE_VERSION) {
    return { ok: false, reason: `授权包版本不支持（${text(data.schemaVersion) || '未知'}），请升级后再试` }
  }
  // 签名校验：旧版未签名的授权包不再支持，避免留下「伪造包也能进」的口子。
  const signature = text(data.signature)
  if (Number(data.signatureVersion) !== AUTHORIZATION_SIGNATURE_VERSION || !signature) {
    return {
      ok: false,
      reason: '授权包缺少有效签名（旧版未签名的授权包已不再支持），请让辅导员用新版本重新导出'
    }
  }
  const payload = { ...data }
  delete payload.signatureVersion
  delete payload.signature
  const verified = await verifyAuthorizationPayloadSignature(payload, signature)
  if (!verified) {
    return { ok: false, reason: '授权包签名校验失败，文件可能被改动，请向辅导员重新索取' }
  }
  const className = text(data.className)
  if (!className) return { ok: false, reason: '授权包缺少班级名称' }
  if (!Array.isArray(data.accounts) || !data.accounts.length) {
    return { ok: false, reason: '授权包里没有任何班干部账号' }
  }
  if (data.accounts.length > MAX_PACKAGE_ACCOUNTS) {
    return { ok: false, reason: '授权包账号数量异常' }
  }
  const seen = new Set()
  const accounts = []
  for (const item of data.accounts) {
    if (!isPlainObject(item)) return { ok: false, reason: '授权包里有格式错误的账号' }
    const studentNo = normalizeStudentNo(item.studentNo)
    const name = text(item.name)
    if (!studentNo || studentNo.length > MAX_TEXT) return { ok: false, reason: '授权包里存在不合法的学号' }
    if (!name || name.length > MAX_TEXT) return { ok: false, reason: '授权包里存在不合法的姓名' }
    if (seen.has(studentNo)) return { ok: false, reason: `授权包里学号 ${studentNo} 重复` }
    if (!isCredentialShape(item.credential)) return { ok: false, reason: `学号 ${studentNo} 的凭据格式不正确` }
    seen.add(studentNo)
    accounts.push({
      id: text(item.id) || cadreAccountId(className, studentNo),
      studentId: text(item.studentId),
      studentNo,
      name,
      className,
      classId: text(data.classId),
      position: normalizePosition(item.position) || '班委',
      organization: resolveOrganization(className, item.organization),
      // 已删除的账号不再进入授权包：学生既不能登录，也不该收到新凭据。
      status: item.status === ACCOUNT_STATUS.REVOKED ? ACCOUNT_STATUS.REVOKED : ACCOUNT_STATUS.ACTIVE,
      credential: item.credential,
      credentialVersion: Math.max(1, Number(item.credentialVersion) || INITIAL_CREDENTIAL_VERSION),
      mustChangePassword: item.mustChangePassword === true,
      passwordUpdatedAt: '',
      assignedBy: text(data.exportedBy) || '辅导员',
      assignedAt: text(item.assignedAt),
      termEnd: normalizeTermEnd(item.termEnd),
      updatedAt: text(item.updatedAt) || text(data.exportedAt),
      lastLoginAt: ''
    })
  }
  return {
    ok: true,
    package: {
      kind: AUTHORIZATION_PACKAGE_KIND,
      schemaVersion: AUTHORIZATION_PACKAGE_VERSION,
      className,
      classId: text(data.classId),
      exportedBy: text(data.exportedBy) || '辅导员',
      counselorName: text(data.counselorName) || text(data.exportedBy) || '辅导员',
      college: text(data.college),
      exportedAt: text(data.exportedAt),
      accounts
    }
  }
}

/**
 * 把授权包合并进本机账号表。
 *
 * 三条规则：
 * 1. 班级是硬边界：本机已有别的班级账号时直接拒绝，不做「悄悄换班」。
 * 2. 身份/职务/状态以辅导员下发的包为准 —— 班干部本机不能改身份。
 * 3. 密码只有两种情况会被覆盖：包里的 `credentialVersion` 更大（辅导员重置过），
 *    或者本机还没有凭据。否则保留本机已改过的新密码，避免重新下发一次授权包
 *    就把学生的密码打回学号。
 *
 * @param {{version?:number, accounts?:any[], updatedAt?:string}} current
 * @param {any} pkg parseAuthorizationPackage 的 package
 * @param {{classId?:string, now?:number}} [options]
 */
export function applyAuthorizationPackage(current, pkg, options = {}) {
  const base = readCadreAccounts({ [CADRE_ACCOUNTS_KEY]: current })
  if (!pkg || !Array.isArray(pkg.accounts) || !pkg.accounts.length) {
    return { ok: false, reason: '授权包内容为空' }
  }
  const className = text(pkg.className)
  const otherClass = base.accounts.find((item) => item.className && item.className !== className)
  if (otherClass) {
    return { ok: false, reason: `本机已绑定「${otherClass.className}」，不能再导入「${className}」的授权包` }
  }
  const classId = text(options.classId) || text(pkg.classId)
  const now = options.now ?? Date.now()
  const byNo = new Map(base.accounts.map((item) => [normalizeStudentNo(item.studentNo), item]))
  const incoming = new Set()
  let added = 0
  let updated = 0
  let credentialAdopted = 0

  for (const item of pkg.accounts) {
    const studentNo = normalizeStudentNo(item.studentNo)
    if (!studentNo) continue
    incoming.add(studentNo)
    const existing = byNo.get(studentNo)
    const nextCredentialVersion = Math.max(1, Number(item.credentialVersion) || INITIAL_CREDENTIAL_VERSION)
    if (!existing) {
      byNo.set(studentNo, normalizeAccount({
        ...item,
        classId,
        className,
        credentialVersion: nextCredentialVersion,
        // 首次导入：辅导员给的一定是初始密码，必须首登改密。
        mustChangePassword: true,
        assignedAt: text(item.assignedAt) || iso(now),
        updatedAt: iso(now)
      }))
      added += 1
      continue
    }

    const localVersion = Math.max(1, Number(existing.credentialVersion) || INITIAL_CREDENTIAL_VERSION)
    const adoptCredential = nextCredentialVersion > localVersion || !isCredentialShape(existing.credential)
    if (adoptCredential) credentialAdopted += 1

    byNo.set(studentNo, normalizeAccount({
      ...existing,
      name: text(item.name) || existing.name,
      studentId: text(item.studentId) || existing.studentId,
      position: normalizePosition(item.position) || existing.position,
      organization: resolveOrganization(className, item.organization || existing.organization),
      status: item.status === ACCOUNT_STATUS.REVOKED || item.status === ACCOUNT_STATUS.REMOVED
        ? ACCOUNT_STATUS.REVOKED
        : ACCOUNT_STATUS.ACTIVE,
      removedAt: '',
      removedBy: '',
      className,
      classId: classId || existing.classId,
      credential: adoptCredential ? item.credential : existing.credential,
      credentialVersion: adoptCredential ? nextCredentialVersion : localVersion,
      // 换成了新下发的初始密码时，必须重新走一次首登改密；否则沿用本机状态。
      mustChangePassword: adoptCredential ? item.mustChangePassword === true : existing.mustChangePassword,
      passwordUpdatedAt: adoptCredential ? '' : existing.passwordUpdatedAt,
      // 任期截止以辅导员下发的包为准（续任/缩短任期都会随包生效）。
      termEnd: item.termEnd !== undefined ? normalizeTermEnd(item.termEnd) : existing.termEnd,
      updatedAt: iso(now)
    }))
    updated += 1
  }

  // 包里有、但已经被辅导员移除的账号：停用而不是删除，保留历史与审计线索。
  let revoked = 0
  for (const [studentNo, account] of byNo.entries()) {
    if (incoming.has(studentNo)) continue
    if (account.status === ACCOUNT_STATUS.REVOKED) continue
    byNo.set(studentNo, { ...account, status: ACCOUNT_STATUS.REVOKED, updatedAt: iso(now) })
    revoked += 1
  }

  const accounts = [...byNo.values()].slice(0, MAX_ACCOUNTS)
  return {
    ok: true,
    accounts,
    className,
    summary: { added, updated, revoked, credentialAdopted, total: accounts.length }
  }
}

/* ── 展示辅助 ─────────────────────────────────────────────── */

/** 账号状态的中文说明。 */
/** @param {any} account */
export function accountStatusLabel(account) {
  if (!account) return '未指定'
  if (account.status === ACCOUNT_STATUS.REMOVED) return '已删除'
  if (account.status === ACCOUNT_STATUS.REVOKED) return '已停用'
  if (isTermExpired(account)) return '任期已到'
  if (account.mustChangePassword) return '待首登改密'
  return '已启用'
}

/** 是否仍处于「初始密码未修改」状态。 */
/** @param {any} account */
export function isInitialPasswordPending(account) {
  return !!account && account.status === ACCOUNT_STATUS.ACTIVE && account.mustChangePassword === true
}

/** 授权包文件名：班级 + 日期，方便学生认领。 */
/** @param {string} className @param {number} [now] */
export function authorizationPackageFileName(className, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10)
  const safeClass = text(className).replace(/[\\/:*?"<>|\s]+/g, '_') || '班级'
  return `${safeClass}_班干部授权_${day}.ewcadre.json`
}
