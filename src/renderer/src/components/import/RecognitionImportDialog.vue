/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */

<template>
  <el-dialog
    :model-value="modelValue"
    title="智能识别导入（本地）"
    width="860px"
    class="recognition-import-dialog"
    :close-on-click-modal="false"
    :close-on-press-escape="busy === false"
    :show-close="busy === false"
    @update:model-value="(v) => { if (!busy) emit('update:modelValue', v) }"
    @closed="reset"
  >
    <!-- 阶段 0：选文件 -->
    <div v-if="stage === 'pick'" class="ri-step">
      <p class="ri-lead">
        应用在<strong>本机</strong>完成解析、内容识别、字段映射建议与预览确认，全程不联网、不上传。
        识别只是建议，最终由你确认后才写入对应模块。
      </p>
      <div class="ri-drop" v-activate role="button" tabindex="0" @click="chooseFile" @keydown.enter.prevent="chooseFile" @keydown.space.prevent="chooseFile">
        <strong>选择表格 / 文件</strong>
        <span>支持 xlsx / xls / csv / tsv / txt / json</span>
      </div>
      <input ref="fileInput" class="ri-file" type="file" accept=".csv,.xlsx,.xls,.tsv,.txt,.json" @change="onFile" />
    </div>

    <!-- 阶段 1+2：识别中 / 待确认 -->
    <div v-else-if="stage === 'recognize' || stage === 'confirm'" class="ri-step">
      <p v-if="stage === 'recognize'" class="ri-hint">正在本机解析与识别内容…</p>
      <template v-else-if="report">
        <div class="ri-head">
          <strong>{{ report.file.fileName }}</strong>
          <el-tag size="small" :type="report.engine === 'rule' ? 'info' : 'success'" effect="plain">
            {{ report.engine === 'local-model+rule' ? '本地模型 + 规则' : '本地规则' }}
          </el-tag>
          <span v-if="report.modelReason" class="ri-modelnote">{{ report.modelReason }}</span>
        </div>

        <!-- 目标模块候选 -->
        <div class="ri-block">
          <div class="ri-block__title">目标模块</div>
          <div v-if="report.target.needsChoice" class="ri-choice">
            <p class="ri-hint">系统不能唯一确定要导入到哪个模块，请选择：</p>
            <el-radio-group v-model="chosenCollection">
              <el-radio v-for="c in report.target.candidates" :key="c.collection" :value="c.collection" border class="ri-radio">
                {{ c.label }}<span v-if="c.reasons.length" class="ri-radio__why"> · {{ c.reasons.join('；') }}</span>
              </el-radio>
            </el-radio-group>
          </div>
          <p v-else class="ri-hint">
            识别为「{{ recommendedLabel }}」{{ report.target.recommended ? '' : '（需进一步确认）' }}。
          </p>
        </div>

        <!-- 字段映射表 -->
        <div class="ri-block">
          <div class="ri-block__title">字段映射（可修改，确认后生效）</div>
          <el-table :data="report.mapping" size="small" max-height="240">
            <el-table-column label="原始表头" prop="header" min-width="120" show-overflow-tooltip />
            <el-table-column label="建议目标" min-width="140">
              <template #default="{ row }">
                <span v-if="row.recommended" class="ri-map">
                  {{ targetLabel(row.recommended.target) }}
                  <i class="ri-map__conf">{{ Math.round(row.recommended.confidence * 100) }}%</i>
                </span>
                <span v-else class="ri-map ri-map--unknown">待确认</span>
              </template>
            </el-table-column>
            <el-table-column label="依据" min-width="170">
              <template #default="{ row }">
                <span class="ri-evidence">{{ row.recommended ? row.recommended.evidence.join('、') : '未识别' }}</span>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <!-- 不确定点 -->
        <div v-if="report.uncertain.length" class="ri-uncertain">
          <span v-for="u in report.uncertain" :key="u.code">{{ u.message }}</span>
        </div>
        <div v-if="report.anomalies && report.anomalies.missingKeyColumns.length" class="ri-uncertain">
          <span>缺少关键字段：{{ report.anomalies.missingKeyColumns.join('、') }}</span>
        </div>
      </template>
    </div>

    <!-- 阶段 3：导入中 / 完成 / 失败 -->
    <div v-else-if="stage === 'importing'" class="ri-step"><p class="ri-hint">正在写入并记录…</p></div>
    <div v-else-if="stage === 'done'" class="ri-step">
      <p class="ri-hint">{{ doneText }}</p>
      <p v-if="doneSkipped" class="ri-uncertain">{{ doneSkipped }}</p>
    </div>
    <div v-else-if="stage === 'error'" class="ri-step"><p class="ri-warn">{{ error }}</p></div>

    <template #footer>
      <div class="ri-footer">
        <el-button @click="emit('update:modelValue', false)" :disabled="busy">取消</el-button>
        <el-button v-if="stage === 'confirm'" type="primary" :disabled="!canConfirm" :loading="busy" @click="confirm">确认导入</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed } from 'vue'
import { ElMessage } from 'element-plus'
import { buildRecognitionReport } from '../../ai/recognition'
import { createImportProposal, confirmImportProposal, cancelImportProposal } from '../../ai/import/service'
import { llmGenerate } from '../../utils/llmClient'

defineOptions({ name: 'RecognitionImportDialog' })
defineProps({ modelValue: { type: Boolean, default: false } })
const emit = defineEmits(['update:modelValue', 'done'])

const stage = ref('pick')
const report = ref(null)
const fileName = ref('')
const error = ref('')
const busy = ref(false)
const chosenCollection = ref('')
const doneText = ref('')
const doneSkipped = ref('')
const fileInput = ref(null)
const proposalId = ref('')

const recommendedLabel = computed(() => {
  const r = report.value
  if (!r || !r.target) return ''
  const hit = (r.target.candidates || []).find((c) => c.collection === r.target.recommended)
  return hit ? hit.label : (r.target.recommended || '')
})

const canConfirm = computed(() => {
  const r = report.value
  if (!r) return false
  if (r.target && r.target.needsChoice) return !!chosenCollection.value
  return !!r.target && !!r.target.recommended
})

function targetLabel(t) {
  if (!t) return ''
  if (t.type === 'extension') return '新字段：' + (t.label || '')
  if (t.type === 'ignore') return '忽略'
  return t.label || t.key
}

function chooseFile() { fileInput.value && fileInput.value.click() }

async function onFile(ev) {
  const file = ev.target.files && ev.target.files[0]
  ev.target.value = ''
  if (!file) return
  fileName.value = file.name
  stage.value = 'recognize'
  error.value = ''
  busy.value = true
  try {
    const r = await buildRecognitionReport(file, {
      runModel: async (prompt) => llmGenerate(prompt, { mode: 'structured', noThink: true })
    })
    if (!r || r.ok === false) {
      error.value = r && r.error ? r.error : '无法识别该文件'
      stage.value = 'error'
      report.value = null
    } else {
      report.value = r
      chosenCollection.value = r.target && r.target.recommended ? r.target.recommended : ''
      stage.value = 'confirm'
    }
  } catch (err) {
    error.value = (err && err.message) || '识别失败'
    stage.value = 'error'
  } finally {
    busy.value = false
  }
}

async function confirm() {
  const r = report.value
  if (!r) return
  const collection = r.target && r.target.needsChoice ? chosenCollection.value : (r.target && r.target.recommended)
  if (!collection) {
    ElMessage.warning('请先选择要导入的模块')
    return
  }
  // 复用现有导入链路：从画像矩阵重建表格 → 提案 → 确认写入（含备份/映射/去重/撤销）。
  busy.value = true
  stage.value = 'importing'
  try {
    const sheet = (r.sheets || []).find((s) => s && !s.empty) || (r.sheets && r.sheets[0])
    const table = sheet && Array.isArray(sheet.matrix)
      ? { headers: sheet.headers || [], rows: sheet.matrix, lines: sheet.lines || [] }
      : { headers: [], rows: [], lines: [] }
    const { id, draft } = createImportProposal({
      table,
      fileName: r.file && r.file.fileName ? r.file.fileName : fileName.value,
      collection,
      recognition: r
    })
    proposalId.value = id
    if (draft.kind !== 'ready') {
      // 有未决问题（缺列/需选范围等）：这里不展开深层问答，如实提示请用内置智能体完成逐列确认。
      cancelImportProposal(id)
      stage.value = 'error'
      error.value = draft.summary || '还需要补充关键信息，请改用内置智能体完成逐列映射'
      return
    }
    const res = await confirmImportProposal(id)
    if (res.ok) {
      const stats = res.stats || {}
      doneText.value = `已导入「${res.label || collection}」：新增 ${res.added || stats.added || 0} 条、更新 ${res.updated || stats.updated || 0} 条。`
      doneSkipped.value = (res.skippedRows && res.skippedRows.length) ? `跳过 ${res.skippedRows.length} 行。` : ''
      stage.value = 'done'
      emit('done', res)
    } else {
      stage.value = 'error'
      error.value = res.reason || '导入失败'
    }
  } catch (err) {
    stage.value = 'error'
    error.value = (err && err.message) || '导入失败'
  } finally {
    busy.value = false
  }
}

function reset() {
  stage.value = 'pick'
  report.value = null
  error.value = ''
  doneText.value = ''
  doneSkipped.value = ''
  chosenCollection.value = ''
  proposalId.value = ''
}
</script>

<style scoped>
.ri-step { display: flex; flex-direction: column; gap: 14px; }
.ri-lead { font-size: 13px; color: var(--text-2); line-height: 1.6; }
.ri-lead strong { color: var(--text-1); }
.ri-hint { font-size: 12.5px; color: var(--text-3); line-height: 1.55; }
.ri-warn { font-size: 12.5px; color: var(--danger); }
.ri-drop { display: flex; flex-direction: column; gap: 6px; padding: 20px; border: 1px dashed var(--accent-line); border-radius: var(--r-md); background: var(--accent-soft); cursor: pointer; text-align: center; }
.ri-drop strong { font-size: 14px; color: var(--text-1); }
.ri-drop span { font-size: 12px; color: var(--text-3); }
.ri-file { display: none; }
.ri-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ri-head strong { font-size: 14px; color: var(--text-1); }
.ri-modelnote { font-size: 11.5px; color: var(--text-3); }
.ri-block { display: flex; flex-direction: column; gap: 8px; }
.ri-block__title { font-size: 12.5px; font-weight: 600; color: var(--text-2); }
.ri-choice { display: flex; flex-direction: column; gap: 8px; }
.ri-radio { margin-right: 0; margin-bottom: 6px; }
.ri-radio__why { font-size: 11px; color: var(--text-3); }
.ri-map { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--text-1); }
.ri-map--unknown { color: var(--warn-ink); }
.ri-map__conf { font-size: 11px; color: var(--text-3); }
.ri-evidence { font-size: 12px; color: var(--text-3); }
.ri-uncertain { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border: 1px solid var(--warn-line); border-radius: var(--r-sm); background: var(--warn-soft); }
.ri-uncertain span { font-size: 12px; color: var(--warn-ink); }
.ri-footer { display: flex; justify-content: flex-end; gap: 8px; }
</style>
