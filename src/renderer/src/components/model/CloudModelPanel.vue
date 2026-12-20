/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<template>
  <div class="cloud-model">
    <header class="cloud-model__head">
      <div class="cloud-model__title">
        <el-icon :size="18"><Cloudy /></el-icon>
        <span>云端模型（可选）</span>
        <el-tag v-if="!allowed" type="info" size="small" effect="plain">未启用</el-tag>
        <el-tag v-else type="success" size="small" effect="plain">{{ activeLabel }}</el-tag>
      </div>
      <div class="cloud-model__sub">
        用自己申请的大模型 Key 增强理解与表头识别；不内置、不共享任何 Key，不承诺云端永久免费。
        关掉总开关即回到纯本地 / 离线。
      </div>
    </header>

    <!-- 总开关 + 引擎偏好 -->
    <div class="cloud-model__row">
      <div class="cloud-model__field">
        <span class="cloud-model__label">云端总开关</span>
        <el-switch
          :model-value="masterEnabled"
          :loading="masterBusy"
          @update:model-value="onToggleMaster"
        />
        <span class="cloud-model__hint">{{ masterEnabled ? '开启' : '已关闭（离线）' }}</span>
      </div>
      <div class="cloud-model__field">
        <span class="cloud-model__label">引擎偏好</span>
        <el-select
          :model-value="preference"
          size="small"
          style="width: 180px"
          @update:model-value="onPreference"
        >
          <el-option label="本地优先（推荐）" value="local-first" />
          <el-option label="云端优先" value="cloud-first" />
          <el-option label="纯离线" value="offline" />
        </el-select>
      </div>
    </div>

    <!-- 联网知情同意 -->
    <div class="cloud-model__row cloud-model__row--consent">
      <el-checkbox :model-value="consented" @update:model-value="onConsent">
        我已阅读并同意：启用云端后，本机会向所选服务商发送表头、必要的脱敏样本与问题文本；API Key 仅存本机凭据仓。
      </el-checkbox>
      <el-button v-if="!consented" link type="primary" size="small" @click="showConsentDetail = !showConsentDetail">
        {{ showConsentDetail ? '收起说明' : '查看会发送什么' }}
      </el-button>
    </div>
    <div v-if="showConsentDetail && !consented" class="cloud-model__consent-detail">
      <p>只发送完成当前任务所需的最小内容：文件名、你的一句话说明、表头、每列至多 5 个样例（默认关闭）、当前页面与班级名称。</p>
      <p>不发送：整份表格、学生名册、历史会话全文、原始姓名/学号/电话/证件（先本地脱敏）。</p>
      <p>Key 只在主进程用系统凭据加密保存，界面与日志、诊断包永不显示明文。</p>
    </div>

    <!-- Provider 列表 -->
    <div class="cloud-model__providers">
      <div v-for="p in providers" :key="p.id" class="cloud-model__p">
        <div class="cloud-model__p-head">
          <span class="cloud-model__p-name">{{ p.name || p.id }}</span>
          <span class="cloud-model__p-model">{{ p.model || '（未填模型）' }}</span>
          <el-tag v-if="p.isDefault" type="success" size="small" effect="plain">默认</el-tag>
          <el-tag v-if="p.hasKey" type="info" size="small" effect="plain">已填 Key</el-tag>
          <el-tag v-else type="warning" size="small" effect="plain">未填 Key</el-tag>
        </div>
        <div class="cloud-model__p-url">{{ p.baseUrl }}</div>
        <div class="cloud-model__p-actions">
          <el-switch :model-value="p.enabled" size="small" @update:model-value="(v) => onEnable(p, v)" />
          <span class="cloud-model__hint">启用</span>
          <el-checkbox
            :model-value="p.allowSample"
            :disabled="!p.enabled"
            size="small"
            @update:model-value="(v) => onAllowSample(p, v)"
          >发送脱敏样本</el-checkbox>
          <el-button v-if="!p.isDefault" link type="primary" size="small" @click="onSetDefault(p)">设为默认</el-button>
          <el-button link type="primary" size="small" @click="openEdit(p)">{{ p.hasKey ? '编辑' : '配置' }}</el-button>
          <el-button link size="small" :loading="testingId === p.id" @click="onTest(p)">测试连接</el-button>
          <el-button link type="danger" size="small" @click="onRemove(p)">删除</el-button>
        </div>
      </div>

      <div v-if="!providers.length" class="cloud-model__empty">
        未配置任何云模型。点下方「添加」选择服务商（DeepSeek / 通义千问 / 自定义 OpenAI 兼容端点）。
      </div>

      <div class="cloud-model__add">
        <el-select v-model="addId" size="small" placeholder="选择服务商" style="width: 260px">
          <el-option v-for="c in catalog" :key="c.id" :label="c.name" :value="c.id" />
        </el-select>
        <el-button type="primary" size="small" :disabled="!addId" @click="openEdit({ id: addId })">添加</el-button>
      </div>
    </div>

    <!-- 编辑弹窗 -->
    <el-dialog
      :model-value="editOpen"
      :title="editing.id === 'custom' ? '配置自定义端点' : `配置 ${editing.name || ''}`"
      width="480px"
      :close-on-click-modal="false"
      @update:model-value="(v) => { if (!v) editOpen = false }"
    >
      <el-form label-position="top" class="cloud-model__form">
        <el-form-item label="API Base URL">
          <el-input v-model="editing.baseUrl" placeholder="https://api.deepseek.com/v1" />
        </el-form-item>
        <el-form-item :label="editing.id === 'custom' ? '模型名（服务商返回的模型标识）' : '模型名'">
          <el-input v-model="editing.model" :placeholder="editing.modelPlaceholder || 'deepseek-chat'" />
        </el-form-item>
        <el-form-item label="API Key（仅存本机，不起作用时留空即可不修改）">
          <el-input
            v-model="editing.key"
            :type="showKey ? 'text' : 'password'"
            :placeholder="editing.hasKey ? '留空 = 不修改现有 Key' : '粘贴你的 API Key'"
            autocomplete="off"
          >
            <template #append>
              <el-button text @click="showKey = !showKey">{{ showKey ? '隐藏' : '显示' }}</el-button>
            </template>
          </el-input>
        </el-form-item>
        <div v-if="editing.id === 'custom'" class="cloud-model__tip">
          适用于任何 OpenAI 兼容服务（含本机 Ollama / vLLM）。只认 <code>/chat/completions</code>。
        </div>
      </el-form>
      <template #footer>
        <el-button @click="editOpen = false">取消</el-button>
        <el-button type="primary" :loading="saveBusy" @click="onSave">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useAppStore } from '../../stores/appStore'
import {
  cloudProviders, cloudSaveProvider, cloudUpdateFlags, cloudRemoveProvider,
  cloudTest, cloudSetConsent, cloudSetMaster
} from '../../utils/cloudModelClient'
import { resolveCloudPreference } from '../../utils/ai/modelGateway'

const store = useAppStore()

const providers = ref([])
const catalog = ref([])
const masterEnabled = ref(false)
const masterBusy = ref(false)
const consented = ref(false)
const addId = ref('')
const testingId = ref('')
const showConsentDetail = ref(false)

const editOpen = ref(false)
const saveBusy = ref(false)
const showKey = ref(false)
const editing = reactive({ id: '', name: '', baseUrl: '', model: '', modelPlaceholder: '', key: '', hasKey: false })

const preference = computed(() => resolveCloudPreference(store.settings))
const allowed = computed(() => masterEnabled.value && consented.value && providers.value.some((p) => p.enabled && p.hasKey))
const activeLabel = computed(() => {
  const a = providers.value.find((p) => p.enabled && p.hasKey && p.isDefault)
    || providers.value.find((p) => p.enabled && p.hasKey)
  return a ? (a.name || a.id) + (a.model ? ' · ' + a.model : '') : '未配置可用 Provider'
})

async function refresh() {
  const r = await cloudProviders()
  if (r && r.ok) {
    providers.value = r.providers || []
    catalog.value = r.catalog || []
    const policy = r.policy || {}
    masterEnabled.value = !!policy.masterEnabled
    consented.value = !!policy.consented
  } else {
    providers.value = []
    catalog.value = []
  }
}

async function onToggleMaster(v) {
  masterBusy.value = true
  try {
    const r = await cloudSetMaster(!!v)
    if (r && r.ok) {
      masterEnabled.value = !!(r.policy && r.policy.masterEnabled)
    } else {
      ElMessage.warning((r && r.error) || '切换失败')
    }
  } finally {
    masterBusy.value = false
  }
}

async function onConsent(v) {
  const r = await cloudSetConsent(!!v)
  if (r && r.ok) consented.value = !!(r.policy && r.policy.consented)
  else ElMessage.warning((r && r.error) || '设置失败')
}

function onPreference(v) {
  store.settings = { ...store.settings, aiCloudPreference: v }
  store.markDirty('settings')
}

async function onEnable(p, v) {
  const r = await cloudUpdateFlags({ id: p.id, enabled: !!v })
  if (r && r.ok) refresh()
  else ElMessage.warning((r && r.error) || '设置失败')
}

async function onAllowSample(p, v) {
  const r = await cloudUpdateFlags({ id: p.id, allowSample: !!v })
  if (r && r.ok) refresh()
  else ElMessage.warning((r && r.error) || '设置失败')
}

async function onSetDefault(p) {
  const r = await cloudUpdateFlags({ id: p.id, isDefault: true })
  if (r && r.ok) refresh()
  else ElMessage.warning((r && r.error) || '设置失败')
}

function openEdit(p) {
  const cat = catalog.value.find((c) => c.id === p.id) || {}
  editing.id = p.id
  editing.name = p.name || cat.name || ''
  editing.baseUrl = p.baseUrl || cat.defaultBaseUrl || ''
  editing.model = p.model || ''
  editing.modelPlaceholder = cat.modelPlaceholder || ''
  editing.key = ''
  editing.hasKey = !!p.hasKey
  showKey.value = false
  editOpen.value = true
}

async function onSave() {
  saveBusy.value = true
  try {
    const r = await cloudSaveProvider({
      id: editing.id,
      baseUrl: editing.baseUrl,
      model: editing.model,
      key: editing.key
    })
    if (r && r.ok) {
      if (r.ephemeral) ElMessage.warning(r.note || 'Key 仅本次运行有效')
      else ElMessage.success('已保存')
      editOpen.value = false
      refresh()
    } else {
      ElMessage.warning((r && r.error) || '保存失败')
    }
  } finally {
    saveBusy.value = false
  }
}

async function onTest(p) {
  testingId.value = p.id
  try {
    const r = await cloudTest({ id: p.id })
    if (r && r.ok) ElMessage.success(`连接正常（${r.elapsedMs || '?'}ms）`)
    else ElMessage.warning((r && r.error) || '连接失败')
  } finally {
    testingId.value = ''
  }
}

async function onRemove(p) {
  try {
    await ElMessageBox.confirm(`删除「${p.name || p.id}」的配置与 Key？此操作不可撤销。`, '删除云模型', {
      type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消'
    })
  } catch (_) {
    return
  }
  const r = await cloudRemoveProvider(p.id)
  if (r && r.ok) refresh()
  else ElMessage.warning((r && r.error) || '删除失败')
}

onMounted(refresh)
</script>

<style scoped>
.cloud-model { display: flex; flex-direction: column; gap: 14px; }
.cloud-model__head { display: flex; flex-direction: column; gap: 4px; padding: 16px 18px; border: 1px solid var(--line-2); border-radius: var(--r-md); background: var(--card); }
.cloud-model__title { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 650; color: var(--text-1); }
.cloud-model__sub { font-size: 12px; color: var(--text-3); line-height: 1.7; }
.cloud-model__row { display: flex; align-items: center; gap: 24px; padding: 12px 18px; border: 1px solid var(--line-2); border-radius: var(--r-md); background: var(--card); flex-wrap: wrap; }
.cloud-model__row--consent { align-items: flex-start; flex-direction: column; gap: 6px; }
.cloud-model__field { display: flex; align-items: center; gap: 10px; }
.cloud-model__label { font-size: 13px; color: var(--text-2); }
.cloud-model__hint { font-size: 12px; color: var(--text-mute); }
.cloud-model__consent-detail { padding: 10px 14px; border-left: 3px solid var(--info-line, #2F6E9E); background: var(--card-2); font-size: 12px; color: var(--text-2); line-height: 1.7; }
.cloud-model__consent-detail p { margin: 4px 0; }
.cloud-model__providers { display: flex; flex-direction: column; gap: 10px; }
.cloud-model__p { padding: 12px 14px; border: 1px solid var(--line-2); border-radius: var(--r-md); background: var(--card); }
.cloud-model__p-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.cloud-model__p-name { font-size: 13px; font-weight: 600; color: var(--text-1); }
.cloud-model__p-model { font-size: 12px; color: var(--text-3); }
.cloud-model__p-url { font-size: 12px; color: var(--text-mute); margin: 4px 0 8px; word-break: break-all; }
.cloud-model__p-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.cloud-model__empty { padding: 16px; font-size: 12px; color: var(--text-3); text-align: center; border: 1px dashed var(--line-2); border-radius: var(--r-md); }
.cloud-model__add { display: flex; align-items: center; gap: 10px; }
.cloud-model__tip { font-size: 12px; color: var(--text-3); }
.cloud-model__form { max-height: 60vh; overflow: auto; }
</style>
