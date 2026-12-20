/* ==================================================
 * 班干部工作平台 · 顶栏身份徽标
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<!--
  登录后的身份展示 + 唯一的自助改密入口。

  身份来自辅导员下发的账号（姓名 · 职务），这里只读，没有任何编辑入口；
  「退出登录」清除本次会话，回到学号登录页。
  辅导员端不渲染这个组件（没有会话）。
-->
<template>
  <el-popover
    v-if="account || studentSession"
    placement="bottom-end"
    :width="272"
    trigger="click"
    popper-class="cadre-identity__pop"
  >
    <template #reference>
      <button
        type="button"
        class="cadre-identity"
        :aria-label="studentSession
          ? `浏览模式：${studentSession.name || studentSession.studentNo}`
          : `当前身份：${account.name}，${account.organization}${positionLabel}`"
      >
        <span class="cadre-identity__avatar" aria-hidden="true">{{ initial }}</span>
        <span class="cadre-identity__text">
          <strong>{{ displayName }}</strong>
          <small>{{ subLabel }}</small>
        </span>
        <el-icon class="cadre-identity__chevron" aria-hidden="true"><ArrowDown /></el-icon>
      </button>
    </template>

    <div class="cadre-identity__panel">
      <div class="cadre-identity__head">
        <span class="cadre-identity__avatar cadre-identity__avatar--lg" aria-hidden="true">{{ initial }}</span>
        <div class="cadre-identity__head-text">
          <strong>{{ displayName }}</strong>
          <span>{{ detailLabel }}</span>
          <span v-if="classContextLabel" class="cadre-identity__context">{{ classContextLabel }}</span>
          <small>{{ studentSession ? `学号 ${studentSession.studentNo} · 浏览模式` : `账号 ${account.studentNo}` }}</small>
        </div>
      </div>
      <p class="cadre-identity__note">
        {{ studentSession
          ? '浏览模式全程只读：只能查看本班公开信息与本人综测材料，不能修改任何数据。'
          : (account && !String(account.position || '').trim()
            ? '普通学生账号：仅可浏览公开信息与维护本人综测材料；密码只保存在本机。'
            : '身份由辅导员在「班干部管理」中指定，本机不能修改。') }}
        <template v-if="account?.mustChangePassword"><br>初始密码为学号，建议点击「修改密码」尽快更换。</template>
      </p>
      <div class="cadre-identity__actions">
        <el-button v-if="account" size="small" @click="openChange">修改密码</el-button>
        <el-button size="small" type="danger" plain @click="logout">
          {{ studentSession ? '退出浏览' : '退出登录' }}
        </el-button>
      </div>
    </div>
  </el-popover>

  <el-dialog
    v-model="changeOpen"
    title="修改登录密码"
    width="420px"
    append-to-body
    destroy-on-close
  >
    <el-form label-position="top" @submit.prevent>
      <el-form-item label="当前密码">
        <el-input v-model="form.currentPassword" type="password" show-password maxlength="32" autocomplete="current-password" />
      </el-form-item>
      <el-form-item label="新密码">
        <el-input
          v-model="form.nextPassword"
          type="password"
          show-password
          maxlength="32"
          autocomplete="new-password"
          placeholder="至少 8 位，同时包含字母和数字"
        />
      </el-form-item>
      <el-form-item label="确认新密码">
        <el-input v-model="form.confirmPassword" type="password" show-password maxlength="32" autocomplete="new-password" />
      </el-form-item>
    </el-form>
    <el-alert v-if="error" type="error" show-icon :closable="false" :title="error" />
    <template #footer>
      <el-button @click="changeOpen = false">取消</el-button>
      <el-button type="primary" :loading="busy" @click="submitChange">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { ArrowDown } from '@element-plus/icons-vue'
import { useAppStore } from '../../stores/appStore'
import { cadreSession, clearCadreSession } from './cadreSession'
import { changeCadrePassword } from '../../utils/cadreAccounts'
import { listCadreAccounts, saveCadreCredential } from '../../utils/cadreAccountStore'

const store = useAppStore()
const changeOpen = ref(false)
const busy = ref(false)
const error = ref('')
const form = ref({ currentPassword: '', nextPassword: '', confirmPassword: '' })

const account = computed(() => {
  const session = cadreSession.value
  if (!session) return null
  const found = listCadreAccounts(store).find((item) => item.id === session.accountId)
  if (!found || found.status !== 'active') return null
  return found
})

/** 老版本遗留的免密浏览会话（无 accountId）：展示浏览模式徽标，只提供退出入口。 */
const studentSession = computed(() => {
  const session = cadreSession.value
  return session && session.role === 'student' && !session.accountId ? session : null
})

const positionLabel = computed(() => String(account.value?.position || '').trim() || '普通学生')
const displayName = computed(() =>
  String((studentSession.value?.name) || (account.value?.name) || '同学'))
const subLabel = computed(() => studentSession.value
  ? '浏览模式'
  : positionLabel.value)

// 工作区里随授权包下发的「学院 / 导员姓名」（阶段 1 · B1）。
const ws = computed(() => {
  const v = store.settings?.cadreWorkspace
  return v && typeof v === 'object' ? v : null
})
const collegeLabel = computed(() => String(ws.value?.college || '').trim())
const counselorLabel = computed(() => String(ws.value?.counselorName || account.value?.assignedBy || '').trim())

/** 班级 · 导员 · 学院 的上下文行（导员缺失时回退到账号 assignedBy）。 */
const classContextLabel = computed(() => [
  account.value?.className || studentSession.value?.className || ws.value?.name || '',
  counselorLabel.value ? `导员 ${counselorLabel.value}` : '',
  collegeLabel.value
].filter(Boolean).join(' · '))

const detailLabel = computed(() => studentSession.value
  ? `${studentSession.value.className || '本班'} · 只读`
  : `${account.value?.organization || ''} · ${positionLabel.value} · ${account.value?.className || '本班'}`.trim())
const initial = computed(() => String(displayName.value || '班').slice(0, 1))

function openChange() {
  error.value = ''
  form.value = { currentPassword: '', nextPassword: '', confirmPassword: '' }
  changeOpen.value = true
}

async function submitChange() {
  if (busy.value) return
  error.value = ''
  const target = account.value
  if (!target) { error.value = '登录状态已失效，请重新登录'; return }
  busy.value = true
  try {
    const result = await changeCadrePassword(target, form.value)
    if (!result.ok) { error.value = result.reason || '密码修改失败'; return }
    const saved = saveCadreCredential(store, result.account)
    if (!saved.ok) { error.value = saved.reason || '新密码保存失败'; return }
    changeOpen.value = false
    ElMessage.success('密码已更新，下次登录请使用新密码')
  } finally {
    busy.value = false
  }
}

function logout() {
  clearCadreSession()
  ElMessage.success('已退出登录')
}
</script>

<style scoped>
.cadre-identity {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  max-width: 200px;
  padding: 3px 8px 3px 4px;
  border: 1px solid var(--line);
  border-radius: var(--r-pill);
  background: var(--bg, transparent);
  color: var(--text-1);
  font: inherit;
  cursor: pointer;
  transition: border-color .15s var(--ease), background .15s var(--ease);
}
.cadre-identity:hover { border-color: var(--accent-line); background: var(--accent-soft); }
.cadre-identity:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.cadre-identity__avatar {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 50%;
  background: linear-gradient(145deg, #1F4F7A, #2B7F78);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
}
.cadre-identity__avatar--lg { width: 36px; height: 36px; font-size: 15px; }
.cadre-identity__text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
  line-height: 1.2;
}
.cadre-identity__text strong {
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
}
.cadre-identity__text small { font-size: 10.5px; color: var(--text-mute); }
.cadre-identity__chevron { font-size: 10px; color: var(--text-mute); }
.cadre-identity__head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.cadre-identity__head-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.cadre-identity__head-text strong { font-size: 14px; color: var(--text-1); }
.cadre-identity__head-text span { font-size: 12px; color: var(--text-2); }
.cadre-identity__head-text .cadre-identity__context { font-size: 11px; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 220px; }
.cadre-identity__head-text small { font-size: 11px; color: var(--text-mute); }
.cadre-identity__note {
  margin: 10px 0;
  padding: 8px 10px;
  border-radius: var(--r-sm);
  background: var(--card-2);
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--text-3);
}
.cadre-identity__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
@media (max-width: 900px) {
  .cadre-identity__text { display: none; }
  .cadre-identity { padding: 3px; }
}
</style>
