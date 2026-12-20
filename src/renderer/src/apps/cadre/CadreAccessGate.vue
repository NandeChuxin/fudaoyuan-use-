/* ==================================================
 * 班干部工作平台 · 登录门禁
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<!--
  班干部端进入应用前的两道门（2026-12-17 简化）：
  1. 未登录 / 会话失效 → 统一用 学号 + 密码 登录（不再导入授权包，
     普通同学与班干部同一套登录入口）；
  2. 首次登录（初始密码 = 学号）→ 强制改密，改完才放行。

  有职务的是班干部（按职务矩阵放行）；没有职务的是普通学生（只读浏览，
  除本人综测材料外没有新增/编辑/删除入口）。
-->
<template>
  <slot v-if="ready" />

  <section v-else class="cadre-access" aria-labelledby="cadre-access-title">
    <div class="cadre-access__ambient" aria-hidden="true">
      <span class="cadre-access__glow cadre-access__glow--a"></span>
      <span class="cadre-access__glow cadre-access__glow--b"></span>
    </div>

    <div class="cadre-access__shell">
      <header class="cadre-access__brand">
        <span class="cadre-access__brand-mark" aria-hidden="true">班</span>
        <span class="cadre-access__brand-text">
          <strong>班干部工作平台</strong>
          <small>{{ workspace?.name || '单班工作区' }}</small>
        </span>
      </header>

      <!-- ① 登录：班干部（学号 + 密码，必须已下发）+ 导入授权包 + 普通学生只读浏览 -->
      <div v-if="panel === 'login'" class="cadre-access__card">
        <p class="cadre-access__eyebrow">身份验证</p>
        <h1 id="cadre-access-title">{{ mode === 'cadre' ? '班干部登录' : '普通学生浏览' }}</h1>
        <p v-if="mode === 'cadre'" class="cadre-access__desc">
          班干部需先由辅导员<strong>下发授权包</strong>并导入本机，再用<strong>学号</strong>和<strong>密码</strong>登录。
          首次登录的初始密码为你的学号，登录后需修改密码。
          没有被下发账号的同学请使用下方「普通学生浏览」。
        </p>
        <p v-else class="cadre-access__desc">
          输入<strong>学号</strong>即可<strong>仅浏览</strong>本班公开信息与维护本人综测材料（初始密码为学号）。
          本模式<strong>只读</strong>，不提供任何班干部管理入口。
        </p>

        <el-form label-position="top" class="cadre-access__form" @submit.prevent>
          <el-form-item label="学号">
            <el-input
              v-model="loginForm.account"
              size="large"
              maxlength="32"
              autocomplete="username"
              placeholder="请输入学号"
              @keyup.enter="onLoginEnter"
            />
          </el-form-item>
          <el-form-item label="密码">
            <el-input
              v-model="loginForm.password"
              size="large"
              type="password"
              show-password
              maxlength="32"
              autocomplete="current-password"
              placeholder="初始密码为学号"
              @keyup.enter="onLoginEnter"
            />
          </el-form-item>
        </el-form>

        <el-alert
          v-if="error"
          class="cadre-access__alert"
          type="error"
          show-icon
          :closable="false"
          :title="error"
        />

        <el-alert
          v-if="importNotice"
          class="cadre-access__alert"
          type="success"
          show-icon
          :closable="false"
          :title="importNotice"
        />

        <el-button
          type="primary"
          size="large"
          class="cadre-access__submit"
          :loading="loginBusy"
          @click="submitLogin"
        >
          {{ mode === 'cadre' ? '登录' : '进入浏览' }}
        </el-button>

        <div class="cadre-access__links">
          <button
            v-if="mode === 'cadre'"
            type="button"
            class="cadre-access__link"
            :disabled="importBusy"
            @click="pickAuthorizationFile"
          >
            {{ importBusy ? '正在导入…' : '导入辅导员下发的授权包' }}
          </button>
          <button
            type="button"
            class="cadre-access__link"
            @click="switchMode(mode === 'cadre' ? 'student' : 'cadre')"
          >
            {{ mode === 'cadre' ? '普通学生浏览（只读）' : '返回班干部登录' }}
          </button>
        </div>

        <input
          ref="authorizationInput"
          type="file"
          accept=".json,.ewcadre.json,application/json"
          class="cadre-access__file"
          @change="onAuthorizationFile"
        />

        <div class="cadre-access__foot">
          <span>没有被辅导员下发的账号只能用「普通学生浏览」；班干部按职务放行业务模块。</span>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useAppStore } from '../../stores/appStore'
import { useCadreWorkspace } from './cadreWorkspace'
import {
  cadreSession,
  clearCadreSession,
  sessionFromAccount,
  setCadreSession
} from './cadreSession'
import { authenticateCadreAccount, isTermExpired } from '../../utils/cadreAccounts'
import {
  ensureLocalStudentAccount,
  importCadreAuthorizationPackage,
  listCadreAccounts,
  touchCadreLogin,
  updateLocalAccountProfile
} from '../../utils/cadreAccountStore'

const store = useAppStore()
const emit = defineEmits(['ready'])
const { workspace, hasWorkspace, setProfile, adoptClassId, applyClassContext } = useCadreWorkspace(store)

const loginBusy = ref(false)
const importBusy = ref(false)
const error = ref('')
const importNotice = ref('')
const loginForm = ref({ account: '', password: '' })
/** @type {import('vue').Ref<null|HTMLInputElement>} */
const authorizationInput = ref(null)
/** 入口模式：cadre = 班干部登录（必须有下发账号）；student = 普通学生只读浏览（可自动建档）。 */
const mode = ref('cadre')

const accounts = computed(() => listCadreAccounts(store))

const currentAccount = computed(() => {
  const session = cadreSession.value
  if (!session || !session.accountId) return null
  return accounts.value.find((item) => item.id === session.accountId) || null
})

const panel = computed(() => {
  const session = cadreSession.value
  if (!session) return 'login'
  // 老版本遗留的免密浏览会话（无 accountId）：保留兼容，只读放行
  if (!session.accountId) return session.role === 'student' ? 'ready' : 'login'
  const account = currentAccount.value
  if (!account || account.status !== 'active') return 'login'
  // 登录成功直接进入：有职务按班干部矩阵，无职务按普通学生只读
  return 'ready'
})

const ready = computed(() => panel.value === 'ready')

/** 登录后把账号身份同步到工作区（首次无工作区时交给工作区创建页收集班级信息）。 */
function syncWorkspaceIdentity(account) {
  if (!account || !hasWorkspace.value) return
  const profile = workspace.value?.profile || {}
  // 本机首次建档的账号在工作区里补全姓名/职务/班级时回写账号表：
  // 填了职务就按班干部职务矩阵放行，不填则保持普通学生只读。
  if (!account.position && profile.studentNo === account.studentNo) {
    const desiredName = String(profile.name || account.name || '').trim()
    const desiredPosition = String(profile.position || '').trim()
    const desiredClass = String(workspace.value?.name || account.className || '').trim()
    if (desiredPosition || desiredName !== account.name || desiredClass !== account.className) {
      const updated = updateLocalAccountProfile(store, account.id, {
        name: desiredName || account.name,
        position: desiredPosition,
        className: desiredClass || account.className
      })
      if (updated.ok && updated.account) {
        setCadreSession(sessionFromAccount(updated.account))
        return
      }
    }
  }
  if (profile.name === account.name &&
      profile.studentNo === account.studentNo &&
      profile.position === account.position) return
  setProfile({
    name: account.name,
    studentNo: account.studentNo,
    position: account.position
  }, { fromAccount: true })
}

/** 会话校验：账号被停用 / 被移除 / 身份变更，都要立即失效或同步。 */
function validateSession() {
  const session = cadreSession.value
  if (!session) return
  // 兼容老版本遗留的免密浏览会话（无 accountId）：只读放行
  if (!session.accountId) {
    if (session.role !== 'student') {
      clearCadreSession()
      return
    }
    const roster = Array.isArray(store.students) ? store.students : []
    if (roster.length) {
      const found = roster.find((item) => String(item.studentNo || '') === String(session.studentNo || ''))
      if (!found) {
        clearCadreSession()
        error.value = '本机班级名单里没有这个学号，浏览会话已退出'
      }
    }
    return
  }
  const account = accounts.value.find((item) => item.id === session.accountId)
  if (!account) {
    clearCadreSession()
    error.value = '账号已不存在，请重新登录'
    return
  }
  if (account.status !== 'active') {
    clearCadreSession()
    error.value = '该账号已被停用，请联系辅导员'
    return
  }
  if (isTermExpired(account)) {
    clearCadreSession()
    error.value = `该账号任期已于 ${account.termEnd} 到期，请联系辅导员续任或停用`
    return
  }
  const expectedRole = account.position ? 'cadre' : 'student'
  if (session.mustChangePassword !== account.mustChangePassword ||
      session.position !== account.position ||
      session.organization !== account.organization ||
      session.name !== account.name ||
      session.role !== expectedRole) {
    setCadreSession({
      ...session,
      role: expectedRole,
      name: account.name,
      organization: account.organization,
      position: account.position,
      mustChangePassword: account.mustChangePassword === true
    })
  }
  if (!account.mustChangePassword) syncWorkspaceIdentity(account)
}

watch(accounts, validateSession, { deep: true })
watch(() => workspace.value?.profile, () => {
  if (panel.value === 'ready' && currentAccount.value) syncWorkspaceIdentity(currentAccount.value)
}, { deep: true })
onMounted(validateSession)

// 交给外层决定何时启动协作服务：没登录之前不广播设备身份。
watch(ready, (value) => { if (value) emit('ready') }, { immediate: true })

function onLoginEnter() {
  return submitLogin()
}

function switchMode(next) {
  mode.value = next === 'student' ? 'student' : 'cadre'
  error.value = ''
  importNotice.value = ''
}

/** 登录成功后的身份确认：班级 / 职务 / 导员 / 学院。 */
function notifyIdentity(account) {
  if (!account) return
  const position = String(account.position || '').trim() || '普通同学（只读）'
  const ws = store.settings?.cadreWorkspace
  const college = String(ws?.college || '').trim()
  const counselor = String(ws?.counselorName || account.assignedBy || '').trim()
  const parts = [
    account.name || '',
    account.className ? `${account.className}` : '',
    position,
    counselor ? `导员 ${counselor}` : '',
    college
  ].filter(Boolean)
  ElMessage.success(`已登录：${parts.join(' · ')}`)
}

/**
 * 登录（按当前入口模式分流）：
 *  - cadre：只认「辅导员已下发」的账号，本机没有该学号账号时**明确报错**并引导导入授权包，绝不自动建档冒用。
 *  - student：普通学生只读浏览，本机无账号时自动建档（position 为空 = 只读），保持本人综测材料等只读/本人能力。
 */
async function submitLogin() {
  if (loginBusy.value) return
  error.value = ''
  importNotice.value = ''
  const studentNo = String(loginForm.value.account || '').replace(/\s+/g, '')
  if (!studentNo || !loginForm.value.password) {
    error.value = '请输入学号和密码'
    return
  }
  loginBusy.value = true
  try {
    if (mode.value === 'student') {
      // 普通学生浏览：本机无账号时才自动建档（无职务 = 只读）。
      // 口径 Y：账号是唯一权威源——若本机账号表里该学号已由辅导员下发（带职务），
      // 则无论从哪个入口登录都按班干部放行，不因「普通学生浏览」入口而降级为只读。
      const ensured = await ensureLocalStudentAccount(store, {
        studentNo,
        className: workspace.value?.name || ''
      })
      if (!ensured.ok) {
        error.value = ensured.reason || '无法建档'
        return
      }
      const result = await authenticateCadreAccount(listCadreAccounts(store), {
        account: studentNo,
        password: loginForm.value.password
      })
      if (!result.ok) {
        error.value = result.message || '登录失败'
        return
      }
      // 账号决定身份：有职务按班干部矩阵，无职务按普通学生只读。
      setCadreSession(sessionFromAccount(result.account))
      loginForm.value.password = ''
      error.value = ''
      syncWorkspaceIdentity(result.account)
      touchCadreLogin(store, result.account.id)
      notifyIdentity(result.account)
      return
    }

    // 班干部登录：不允许自动建档。本机没有该学号的账号 = 未下发。
    const existing = listCadreAccounts(store).find((item) => String(item.studentNo || '').replace(/\s+/g, '') === studentNo)
    if (!existing) {
      error.value = '本机没有这个学号的班干部账号。请先让辅导员「下发授权包」并在本机导入。'
      return
    }
    const result = await authenticateCadreAccount(listCadreAccounts(store), {
      account: studentNo,
      password: loginForm.value.password
    })
    if (!result.ok) {
      error.value = result.message || '登录失败'
      return
    }
    setCadreSession(sessionFromAccount(result.account))
    loginForm.value.password = ''
    error.value = ''
    syncWorkspaceIdentity(result.account)
    touchCadreLogin(store, result.account.id)
    notifyIdentity(result.account)
  } finally {
    loginBusy.value = false
  }
}

function pickAuthorizationFile() {
  if (importBusy.value) return
  error.value = ''
  importNotice.value = ''
  authorizationInput.value?.click()
}

/**
 * 导入辅导员下发的授权包（阶段 1 过渡）：解析 + 验签 + 落地本机账号表。
 * classId 优先从「本机工作区」取；工作区尚未绑定班级时用包内 classId，并在登录后由
 * syncWorkspaceIdentity 对齐。跨班（本机已绑别的班）会被 applyAuthorizationPackage 拒绝。
 */
async function onAuthorizationFile(event) {
  const file = event && event.target ? event.target.files && event.target.files[0] : null
  if (!file) return
  importBusy.value = true
  error.value = ''
  importNotice.value = ''
  try {
    const text = await file.text()
    const boundClassName = String(workspace.value?.name || '').trim()
    const boundClassId = String(workspace.value?.classId || '').trim()
    const result = await importCadreAuthorizationPackage(store, text, {
      className: boundClassName,
      classId: boundClassId
    })
    if (!result.ok) {
      error.value = result.reason || '导入失败'
      return
    }
    // 把授权包携带的稳定 classId 对齐到本机工作区（若尚未绑定或无编号）。
    const pkgClassId = String(result.package?.classId || '').trim()
    if (pkgClassId && hasWorkspace.value && String(workspace.value?.classId || '') !== pkgClassId) {
      const adopted = adoptClassId(pkgClassId, { force: false })
      if (adopted && adopted.requiresConfirm) {
        importNotice.value = importNotice.value || '授权包已导入，但本机班级编号与授权包不一致，请在「班内协同」确认加入班级'
      }
    }
    // 导员姓名 + 学院随授权包落地到工作区，供顶栏/身份确认展示。
    applyClassContext({
      college: result.package?.college,
      counselorName: result.package?.counselorName
    })
    const summary = result.summary || {}
    importNotice.value = [
      summary.added ? `新增 ${summary.added} 个账号` : '',
      summary.updated ? `更新 ${summary.updated} 个账号` : '',
      summary.revoked ? `停用 ${summary.revoked} 个账号` : ''
    ].filter(Boolean).join('，') + '；现在可用「班干部登录」进入'
  } catch (err) {
    error.value = (err && err.message) || '读取授权包失败'
  } finally {
    importBusy.value = false
    if (authorizationInput.value) authorizationInput.value.value = ''
  }
}


</script>

<style scoped>
.cadre-access {
  position: relative;
  min-height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--sp-8) var(--sp-4);
  overflow: hidden;
}
.cadre-access__ambient {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(600px 300px at 20% 0%, var(--accent-soft), transparent 70%),
    radial-gradient(520px 260px at 85% 100%, var(--accent-soft), transparent 70%);
  opacity: .55;
}
.cadre-access__glow {
  position: absolute;
  width: 280px;
  height: 280px;
  border-radius: 50%;
  filter: blur(60px);
  opacity: .2;
}
.cadre-access__glow--a { top: -80px; left: 10%; background: var(--accent); }
.cadre-access__glow--b { bottom: -100px; right: 8%; background: var(--tone-teal); }
.cadre-access__shell {
  position: relative;
  width: min(520px, 100%);
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}
.cadre-access__brand {
  display: flex;
  align-items: center;
  gap: 10px;
}
.cadre-access__brand-mark {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: var(--r-sm);
  background: linear-gradient(145deg, #1F4F7A, #2B7F78);
  color: #fff;
  font-weight: 700;
  font-size: 18px;
}
.cadre-access__brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.3;
}
.cadre-access__brand-text strong { font-size: 15px; color: var(--text-1); }
.cadre-access__brand-text small { font-size: var(--fs-2xs); color: var(--text-mute); }
.cadre-access__card {
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--card);
  box-shadow: var(--sh-lg);
  padding: var(--sp-6);
}
.cadre-access__eyebrow {
  margin: 0 0 6px;
  font-size: var(--fs-2xs);
  letter-spacing: .08em;
  color: var(--accent);
  text-transform: uppercase;
}
.cadre-access__card h1 {
  margin: 0 0 8px;
  font-size: 22px;
  color: var(--text-1);
}
.cadre-access__desc {
  margin: 0 0 var(--sp-4);
  font-size: var(--fs-sm);
  line-height: 1.65;
  color: var(--text-2);
}
.cadre-access__desc code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--card-2);
  font-family: var(--font-mono);
  font-size: .92em;
}
.cadre-access__drop {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-4);
  border: 1px dashed var(--line);
  border-radius: var(--r-md);
  background: var(--card-2);
}
.cadre-access__drop.is-busy { opacity: .75; }
.cadre-access__drop-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  flex: none;
  border-radius: var(--r-sm);
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 19px;
}
.cadre-access__drop-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.cadre-access__drop-text strong { font-size: var(--fs-sm); color: var(--text-1); }
.cadre-access__drop-text small { font-size: var(--fs-2xs); color: var(--text-mute); line-height: 1.5; }
.cadre-access__file {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
.cadre-access__alert { margin-top: var(--sp-3); }
.cadre-access__meta {
  margin: var(--sp-3) 0 0;
  font-size: var(--fs-2xs);
  color: var(--text-mute);
}
.cadre-access__back { margin-top: var(--sp-2); }
.cadre-access__form { margin-bottom: var(--sp-2); }
.cadre-access__submit {
  width: 100%;
  margin-top: var(--sp-3);
}
.cadre-access__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  margin-top: var(--sp-3);
  font-size: var(--fs-2xs);
  color: var(--text-mute);
}
.cadre-access__foot-links {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.cadre-access__links {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  margin-top: var(--sp-3);
}
.cadre-access__link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent-ink);
  font-size: var(--fs-2xs);
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.cadre-access__link:hover { color: var(--accent); }
.cadre-access__link:disabled { color: var(--text-mute); cursor: default; text-decoration: none; }
.cadre-access__confirm {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cadre-access__confirm-note {
  margin: 0;
  font-size: var(--fs-2xs);
  line-height: 1.55;
  color: var(--text-mute);
}
.cadre-access__rules {
  margin: var(--sp-2) 0 0;
  padding-left: 18px;
  font-size: var(--fs-2xs);
  line-height: 1.7;
  color: var(--text-3);
}
@media (max-width: 720px) {
  .cadre-access__card { padding: var(--sp-4); }
  .cadre-access__drop { flex-wrap: wrap; }
}
</style>
