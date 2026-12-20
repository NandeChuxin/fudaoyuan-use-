/* ==================================================
 * 辅导员工作平台 · 我的综测材料
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<!--
  综测模块的学生侧入口（公开档）。

  权限口径（2026-12-03 确认）：
  - 每个人**只能看到本人**的综测记录 —— 列表按登录学号过滤，别班/他人的数据不可见；
  - 只允许新增 / 编辑 / 删除**本人**材料，mutation 层另有闸门兜底（学号不一致直接拒绝）；
  - 成绩明细、排名、导入等管理功能仍在「成绩管理」页，按职务放行（班长 / 团支书）。
-->
<template>
  <div class="my-zongce-view">
    <PageHeader
      title="我的综测"
      subtitle="查看本人的综测成绩，并在申报周期内提交你本人的综测申报材料；其他人看不到你的材料，你也看不到别人的。"
    />

    <section class="my-zongce__self" aria-label="当前身份">
      <div class="my-zongce__self-card">
        <span class="my-zongce__self-label">当前身份</span>
        <strong>{{ selfName || '未识别' }}</strong>
        <span class="my-zongce__self-meta">学号 {{ viewerStudentNo || '—' }} · {{ className || '本班' }}</span>
      </div>
      <p class="my-zongce__hint">
        提交后由辅导员与班干部在「成绩管理 → 综测成绩」里复核；如需修改请联系辅导员。
      </p>
    </section>

    <el-tabs v-model="activeTab" class="my-zongce__tabs">
      <!-- 本人综测材料（导入基准） -->
      <el-tab-pane label="我的综测记录" name="records">
        <section class="my-zongce__panel" aria-label="本人综测记录">
          <header class="my-zongce__panel-head">
            <h2>我的综测记录</h2>
            <el-tag size="small" effect="plain" type="info">{{ myRows.length }} 条</el-tag>
          </header>

          <el-table v-if="myRows.length" :data="myRows" size="small" class="my-zongce__table">
            <el-table-column prop="term" label="学期" min-width="180" />
            <el-table-column prop="total" label="总分" width="90" />
            <el-table-column prop="grade" label="等级" width="90" />
            <el-table-column prop="rank" label="排名" width="90" />
            <el-table-column label="操作" width="160" align="right">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="openEdit(row)">编辑</el-button>
                <el-button link type="danger" size="small" @click="removeRow(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
          <EmptyState v-else icon="Document" title="还没有提交过综测记录"
            description="这部分是「成绩管理 → 综测成绩」里导入/录入的综测结果（基准/对照）；你本人的自主申报在右侧「我的综测申报」页签。"/>
        </section>
      </el-tab-pane>

      <!-- 学生自主申报 -->
      <el-tab-pane label="我的综测申报" name="declare">
        <section class="my-zongce__panel" aria-label="我的综测申报">
          <header class="my-zongce__panel-head">
            <h2>我的综测申报</h2>
            <div class="my-zongce__head-tools">
              <StatusBadge :label="periodBadge.label" :variant="periodBadge.variant" />
              <el-button type="primary" size="small" :disabled="!canDeclare" @click="openDeclare">
                <el-icon><Plus /></el-icon> 新增申报项
              </el-button>
            </div>
          </header>

          <p v-if="periodNote" class="my-zongce__hint">{{ periodNote }}</p>

          <el-table v-if="myDeclarations.length" :data="myDeclarations" size="small" class="my-zongce__table">
            <el-table-column prop="term" label="学期" min-width="160" />
            <el-table-column label="类别" min-width="150">
              <template #default="{ row }">{{ categoryLabel(row.category) }}</template>
            </el-table-column>
            <el-table-column label="事项" min-width="160">
              <template #default="{ row }">{{ row.title || '—' }}</template>
            </el-table-column>
            <el-table-column label="建议分" width="90">
              <template #default="{ row }">{{ fmtScore(row.suggestedScore) }}</template>
            </el-table-column>
            <el-table-column label="核定分" width="90">
              <template #default="{ row }">{{ fmtScore(row.manualScore) }}</template>
            </el-table-column>
            <el-table-column label="状态" width="110">
              <template #default="{ row }">
                <StatusBadge :label="declarationStatusLabel(row.status)" :variant="declarationStatusVariant(row.status)" />
              </template>
            </el-table-column>
            <el-table-column label="操作" width="220" align="right">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="openMaterials(row)">材料</el-button>
                <el-button v-if="row.status === 'draft'" link type="primary" size="small" @click="submitDeclare(row)">提交</el-button>
                <el-button v-if="canWithdraw(row)" link type="warning" size="small" @click="withdrawDeclare(row)">撤回</el-button>
                <el-button v-if="row.status === 'draft' || row.status === 'rejected'" link type="danger" size="small" @click="removeDeclare(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
          <EmptyState v-else icon="EditPen" title="本学期待申报"
            description="在申报周期内，逐条添加你的加分/扣分材料（基本素质、学业学术、实践能力），系统会按办法自动算建议分；核定分以测评小组/辅导员确认为准。"/>
        </section>
      </el-tab-pane>
    </el-tabs>

    <EditorModal
      ref="editorRef"
      :title="editingId ? '编辑本人综测材料' : '提交本人综测材料'"
      :fields="fields"
      :model-value="formData"
      @submit="onSubmit"
      @close="resetEdit"
    />

    <!-- 申报项编辑弹窗 -->
    <el-dialog v-model="declareOpen" title="新增申报项" width="620px" append-to-body>
      <div class="my-zongce__form">
        <el-form label-width="100px">
          <el-form-item label="学期"><el-select v-model="declareForm.term" style="width:100%"><el-option v-for="t in termList" :key="t" :label="t" :value="t" /></el-select></el-form-item>
          <el-form-item label="类别"><el-select v-model="declareForm.category" style="width:100%" @change="onCategoryChange">
            <el-option v-for="cat in categoryOptions" :key="cat.value" :label="cat.label" :value="cat.value" />
          </el-select></el-form-item>
          <el-form-item label="事项标题"><el-input v-model="declareForm.title" placeholder="如：2025-2026 学年三好学生" /></el-form-item>
          <el-form-item label="级别"><el-select v-model="declareForm.level" clearable style="width:100%"><el-option v-for="l in levelOptions" :key="l" :label="l" :value="l" /></el-select></el-form-item>
          <el-form-item label="获奖/等级"><el-select v-model="declareForm.grade" clearable style="width:100%"><el-option v-for="g in gradeOptionsFor(declareForm.category)" :key="g" :label="g" :value="g" /></el-select></el-form-item>
          <el-form-item label="本人角色/排名"><el-input-number v-model="declareForm.rank" :min="0" :max="20" style="width:100%" /></el-form-item>
          <el-form-item label="团队人数"><el-input-number v-model="declareForm.teamSize" :min="1" :max="50" style="width:100%" /></el-form-item>
          <el-form-item label="次数"><el-input-number v-model="declareForm.count" :min="1" :max="100" style="width:100%" /></el-form-item>
          <el-form-item label="竞赛目录分类"><el-select v-model="declareForm.catalogClass" clearable style="width:100%"><el-option v-for="c in CATALOG_CLASS_OPTIONS" :key="c" :label="c" :value="c" /></el-select></el-form-item>
          <el-form-item label="说明"><el-input v-model="declareForm.description" type="textarea" :rows="2" placeholder="补充说明、证明材料等" /></el-form-item>
        </el-form>
        <p v-if="declareSuggestion != null" class="my-zongce__suggestion">
          系统建议分：<strong>{{ fmtScore(declareSuggestion) }}</strong>
          <span v-if="declareSuggestionNote"> · {{ declareSuggestionNote }}</span>
          <span v-if="declareNeedsReview" class="my-zongce__review-tag">需测评小组核定</span>
        </p>
        <p class="my-zongce__hint">系统建议分仅为按《办法》附件 1 的自动测算参考，须本人确认后提交；正式分数以测评小组/辅导员核定为准，AI 不代确认、不生成正式分数。</p>
      </div>
      <template #footer>
        <el-button @click="declareOpen = false">取消</el-button>
        <el-button @click="saveDeclareDraft">存草稿</el-button>
        <el-button type="primary" @click="submitDeclareNew">提交申报</el-button>
      </template>
    </el-dialog>

    <!-- 申报项证明材料（复用统一附件存储） -->
    <el-dialog v-model="materialsOpen" :title="`申报材料 · ${materialsTitle}`" width="720px" append-to-body>
      <AttachmentPanel
        v-if="materialsOwnerId"
        owner-type="zongce.declaration"
        :owner-id="materialsOwnerId"
      />
      <p v-else class="my-zongce__hint">请先保存/提交这条申报，再上传证明材料。</p>
    </el-dialog>
  </div>
</template>

<script setup>
/**
 * 页面不判断产品形态：可见性由域的 editions（仅班干部端）与访问矩阵决定；
 * 数据归属由「登录学号」唯一确定，写操作另有 mutation 闸门兜底。
 */
import { computed, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus } from '@element-plus/icons-vue'
import PageHeader from '../components/common/PageHeader.vue'
import EditorModal from '../components/modal/EditorModal.vue'
import EmptyState from '../components/feedback/EmptyState.vue'
import StatusBadge from '../components/data-display/StatusBadge.vue'
import AttachmentPanel from '../components/attachments/AttachmentPanel.vue'
import { useAppStore } from '../stores/appStore'
import { RECORD_EDITOR_FIELDS } from '../utils/recordEditorFields'
import { uid, today } from '../utils/dates'
import { termOptions, termsInUse } from '../utils/term'
import { viewerStudentNo as currentStudentNo, viewerRole } from '../features/accessControl'
import { scoreItems } from '../utils/zongce/compute'
import { DECLARATION_CATEGORIES } from '../utils/zongce/compute'
import { CATALOG_CLASS_OPTIONS } from '../utils/zongce/rules'
import { selectZongceConfig, activePeriod, periodPhase } from '../utils/zongce/store'
import {
  declarationStatusLabel, declarationStatusVariant,
  applyDeclarationTransition, buildDeclarationRecord,
  ZONGCE_DECLARATION_ACTIONS
} from '../utils/zongce/declaration'

const store = useAppStore()
const fields = RECORD_EDITOR_FIELDS.zongce.fields

const activeTab = ref('declare')

const editorRef = ref(null)
const editingId = ref(null)
const formData = ref({ term: '', total: null, grade: '', rank: null, notes: '' })

const viewerStudentNo = computed(() => currentStudentNo())
const selfStudent = computed(() => {
  const no = viewerStudentNo.value
  if (!no) return null
  return (store.students || []).find((s) => String(s.studentNo || '') === no) || null
})
const selfName = computed(() => String(selfStudent.value?.name || ''))
const className = computed(() => String(selfStudent.value?.class || ''))

const selfReady = computed(() => !!selfStudent.value)

const myRows = computed(() => {
  const no = viewerStudentNo.value
  if (!no) return []
  return (store.zongce || []).filter((row) => {
    const stu = store.studentByName(row.studentName)
    return stu && String(stu.studentNo || '') === no
  })
})

function openEdit(row) {
  editingId.value = row.id
  formData.value = {
    term: row.term || '',
    total: row.total ?? null,
    grade: row.grade || '',
    rank: row.rank ?? null,
    notes: row.notes || ''
  }
  editorRef.value?.open()
}

function resetEdit() {
  editingId.value = null
}

/**
 * 提交：studentName 强制写成本人 —— 就算表单被篡改，闸门也会按学号拒绝。
 * @param {any} raw
 */
function onSubmit(raw) {
  const data = { ...(raw || {}) }
  data.studentName = selfName.value
  data.studentId = selfStudent.value?.id || ''
  const mutation = store.mutations
  if (editingId.value) {
    const row = (store.zongce || []).find((item) => item.id === editingId.value)
    if (!row) {
      ElMessage.error('这条记录已不存在，可能已被删除')
      return
    }
    const result = mutation.updateRecord({
      collection: 'zongce',
      id: row.id,
      patch: data,
      expectedRevision: row.revision,
      reason: 'my-zongce:edit'
    })
    if (!result.ok) {
      ElMessage.error(result.conflict?.message || result.reason || '更新失败')
      return
    }
    ElMessage.success('已更新')
  } else {
    const result = mutation.createRecord({
      collection: 'zongce',
      record: { ...data, id: uid('zc'), createdAt: today() },
      reason: 'my-zongce:create'
    })
    if (!result.ok) {
      ElMessage.error(result.conflict?.message || result.reason || '提交失败')
      return
    }
    ElMessage.success('已提交，等待复核')
  }
  editorRef.value?.close()
}

async function removeRow(row) {
  try {
    await ElMessageBox.confirm(
      `删除 ${row.term || '该学期'} 的综测材料？删除后需要重新提交。`,
      '删除本人综测材料',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    )
  } catch (_) {
    return
  }
  const result = store.mutations.deleteRecord({
    collection: 'zongce',
    id: row.id,
    expectedRevision: row.revision,
    reason: 'my-zongce:delete'
  })
  if (!result.ok) {
    ElMessage.error(result.conflict?.message || result.reason || '删除失败')
    return
  }
  ElMessage.success('已删除')
}

// ── 学生自主申报 ────────────────────────────────────────────

const termList = computed(() => termOptions({ includeYear: true, extra: [...termsInUse('zongce', store.zongce || []), ...termsInUse('zongce', store.zongceDeclarations || [])] }))

const categoryOptions = Object.entries(DECLARATION_CATEGORIES).map(([value, d]) => ({ value, label: d.label }))
const levelOptions = ['国家级', '省部级', '省级', '市级及校级', '市、校级', '地市级', '校级', '院系级']
function gradeOptionsFor(cat) {
  const map = {
    'basic.personal': ['综合奖', '单项奖'],
    'basic.group': ['主要负责人', '其他成员'],
    'basic.sportsArts': ['一等奖', '二等奖', '三等奖', '优秀奖'],
    'basic.deduct': ['缺席', '迟到早退', '通报批评', '处分', '干部不履职'],
    'academic.paper': ['sci', 'core', 'ordinary'],
    'academic.patent': ['发明', '实用新型及其他专利'],
    'academic.certificate': ['cet4', 'cet6', 'nc2', 'nc3', 'nc4', 'psc1b', 'psc2a', 'other'],
    'academic.competition': ['top', 'second', 'third'],
    'practice.public': [],
    'practice.cadre': ['学生组织主要负责人', '学生组织下一级负责人', '班级干部主要负责人', '班级干部下一级负责人', '学生干事及其他公益性工作'],
    'practice.social': ['运动队/艺术团队员', '社团负责人', '优秀社团会员', '演出/志愿服务'],
    'practice.essay': ['一等奖', '二等奖', '三等奖'],
    'practice.publish': [],
    'practice.deduct': ['缺席', '迟到早退']
  }
  return map[cat] || []
}

function categoryLabel(cat) { return DECLARATION_CATEGORIES[cat]?.label || cat }
function fmtScore(v) { return v == null || v === '' ? '—' : Number(v).toFixed(2) }

/** 当前学期（申报默认用「现在」的学期）。 */
function currentTerm() {
  return store.settings?.semesterLabel || termList.value[0] || ''
}

// 申报周期（本生本班）
const period = computed(() => activePeriod(store.zongcePeriods || [], { term: currentTerm(), className: className.value }))
const phase = computed(() => periodPhase(period.value))
const canDeclare = computed(() => phase.value.phase === 'open' && selfReady.value)
const periodBadge = computed(() => {
  if (phase.value.phase === 'open') return { label: '申报进行中', variant: 'success' }
  if (phase.value.phase === 'ended') return { label: '已截止', variant: 'info' }
  return { label: '未开启', variant: 'default' }
})
const periodNote = computed(() => (phase.value.phase === 'open' ? '' : phase.value.reason))

const myDeclarations = computed(() => {
  const no = viewerStudentNo.value
  if (!no) return []
  const config = selectZongceConfig(store.zongceConfigs || [], { className: className.value })
  return (store.zongceDeclarations || [])
    .filter(d => d && !d.deletedAt && String(d.studentNo || '') === no)
    .map(d => {
      const scored = scoreItems([{ id: d.id, category: d.category, level: d.level, grade: d.grade, role: d.role, rank: d.rank, teamSize: d.teamSize, count: d.count, manualScore: d.manualScore, needsReview: d.needsReview, catalogClass: d.catalogClass }], { thesisRatio: config?.thesisRatio, decimalPlaces: config?.params?.decimalPlaces || 2 })
      return { ...d, suggestedScore: d.manualScore != null ? null : scored[0]?.score ?? null }
    })
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
})

const declareOpen = ref(false)
const declareForm = ref({ term: '', category: 'basic.personal', title: '', level: '', grade: '', rank: 0, teamSize: 1, count: 1, description: '', catalogClass: '' })

const materialsOpen = ref(false)
const materialsOwnerId = ref('')
const materialsTitle = ref('')

function openMaterials(row) {
  if (!row) return
  materialsOwnerId.value = String(row.id || '')
  materialsTitle.value = `${row.studentName || ''} · ${categoryLabel(row.category)}${row.title ? ' · ' + row.title : ''}`
  materialsOpen.value = true
}

const declareSuggestion = ref(null)
const declareNeedsReview = ref(false)
const declareSuggestionNote = ref('')

function openDeclare() {
  if (!selfReady.value) { ElMessage.warning('未识别到你的学号，请退出后用本人学号重新进入'); return }
  if (!canDeclare.value) { ElMessage.warning(phase.value.reason || '当前不在申报周期内'); return }
  declareForm.value = { term: currentTerm(), category: 'basic.personal', title: '', level: '', grade: '', rank: 0, teamSize: 1, count: 1, description: '', catalogClass: '' }
  declareSuggestion.value = null
  declareNeedsReview.value = false
  declareSuggestionNote.value = ''
  declareOpen.value = true
}

function onCategoryChange() {
  declareForm.value.grade = ''
  declareForm.value.catalogClass = ''
  computeDeclareSuggestion()
}

function computeDeclareSuggestion() {
  const config = selectZongceConfig(store.zongceConfigs || [], { className: className.value })
  const item = { category: declareForm.value.category, level: declareForm.value.level, grade: declareForm.value.grade, role: gradeToRole(declareForm.value.category, declareForm.value.grade), rank: Number(declareForm.value.rank) || 0, teamSize: Number(declareForm.value.teamSize) || 1, count: Number(declareForm.value.count) || 1, catalogClass: declareForm.value.catalogClass }
  const scored = scoreItems([item], { thesisRatio: config?.thesisRatio, decimalPlaces: config?.params?.decimalPlaces || 2 })[0]
  if (!scored) return
  declareSuggestion.value = scored.score
  declareNeedsReview.value = scored.needsReview
  declareSuggestionNote.value = scored.needsReview ? (scored.note || '需测评小组核定') : scored.note || ''
}

function gradeToRole(cat, grade) {
  // 类别 → role 字段的约定（与 compute 的分派保持一致）
  if (cat === 'basic.group') return grade === '主要负责人' ? '主要负责人' : '其他成员'
  if (cat === 'basic.sportsArts') return 'solo'
  if (cat === 'basic.deduct') return grade === '处分' ? '警告' : ''
  if (cat === 'practice.cadre') return grade
  return ''
}

function saveDeclareDraft() {
  if (!selfReady.value) return ElMessage.warning('未识别到本人学号')
  const rec = buildDeclarationRecord({ id: uid('zdecl'), form: { ...declareForm.value, role: gradeToRole(declareForm.value.category, declareForm.value.grade), needsReview: declareNeedsReview.value }, student: { studentNo: viewerStudentNo.value, name: selfName.value, class: className.value } })
  rec.status = 'draft'
  const r = store.mutations.createRecord({ collection: 'zongceDeclarations', record: rec, reason: 'my-zongce:decl-draft' })
  if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '保存失败')
  ElMessage.success('已存草稿')
  declareOpen.value = false
}

function submitDeclareNew() {
  if (!selfReady.value) return ElMessage.warning('未识别到本人学号')
  if (!canDeclare.value) return ElMessage.warning(phase.value.reason || '当前不在申报周期内')
  const rec = buildDeclarationRecord({ id: uid('zdecl'), form: { ...declareForm.value, role: gradeToRole(declareForm.value.category, declareForm.value.grade), needsReview: declareNeedsReview.value }, student: { studentNo: viewerStudentNo.value, name: selfName.value, class: className.value } })
  rec.status = 'submitted'
  rec.submittedAt = new Date().toISOString()
  rec.submittedBy = selfName.value
  const r = store.mutations.createRecord({ collection: 'zongceDeclarations', record: rec, reason: 'my-zongce:decl-submit' })
  if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '提交失败')
  ElMessage.success('已提交，等待班干部/辅导员审核')
  declareOpen.value = false
}

function submitDeclare(row) {
  if (row.status !== 'draft') return
  const result = applyDeclarationTransition(row, ZONGCE_DECLARATION_ACTIONS.SUBMIT, { role: viewerRole(), actor: selfName.value, reason: '' })
  if (!result.ok) return ElMessage.warning(result.reason)
  const r = store.mutations.updateRecord({ collection: 'zongceDeclarations', id: row.id, patch: result.patch, expectedRevision: row.revision, reason: 'my-zongce:decl-submit' })
  if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '提交失败')
  ElMessage.success('已提交')
}

function canWithdraw(row) {
  return row.status === 'submitted' || row.status === 'cadre_approved'
}

function withdrawDeclare(row) {
  const result = applyDeclarationTransition(row, ZONGCE_DECLARATION_ACTIONS.WITHDRAW, { role: viewerRole(), actor: selfName.value, reason: '' })
  if (!result.ok) return ElMessage.warning(result.reason)
  const r = store.mutations.updateRecord({ collection: 'zongceDeclarations', id: row.id, patch: result.patch, expectedRevision: row.revision, reason: 'my-zongce:decl-withdraw' })
  if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '撤回失败')
  ElMessage.success('已撤回，可修改后重新提交')
}

async function removeDeclare(row) {
  if (row.status !== 'draft' && row.status !== 'rejected') return
  try {
    await ElMessageBox.confirm('删除这条申报项？', '删除申报', { type: 'warning' })
  } catch (_) { return }
  const r = store.mutations.deleteRecord({ collection: 'zongceDeclarations', id: row.id, expectedRevision: row.revision, reason: 'my-zongce:decl-delete' })
  if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '删除失败')
  ElMessage.success('已删除')
}
</script>

<style scoped>
.my-zongce-view {
  max-width: var(--content-max-wide);
  margin: 0 auto;
  padding: var(--sp-4) var(--sp-5) var(--sp-8);
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}
.my-zongce__self-card {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  padding: var(--sp-3) var(--sp-4);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--card);
}
.my-zongce__self-label {
  font-size: var(--fs-2xs);
  color: var(--text-mute);
}
.my-zongce__self-card strong {
  font-size: var(--fs-h3);
  color: var(--text-1);
}
.my-zongce__self-meta {
  margin-left: auto;
  font-size: var(--fs-2xs);
  color: var(--text-2);
}
.my-zongce__hint {
  margin: 6px 0 0;
  font-size: var(--fs-2xs);
  line-height: 1.6;
  color: var(--text-mute);
}
.my-zongce__panel {
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--card);
  overflow: hidden;
}
.my-zongce__panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  border-bottom: 1px solid var(--line-2);
}
.my-zongce__panel-head h2 {
  margin: 0;
  font-size: var(--fs-h3);
  color: var(--text-1);
}
.my-zongce__head-tools { display: flex; align-items: center; gap: 8px; }
.my-zongce__tabs { margin-top: var(--sp-1); }
.my-zongce__table { width: 100%; }
.my-zongce__form { padding: var(--sp-2) 0; }
.my-zongce__suggestion { margin: var(--sp-2) 0 0; font-size: var(--fs-2xs); color: var(--text-2); }
.my-zongce__suggestion strong { color: var(--accent); font-size: var(--fs-body); }
.my-zongce__review-tag { display: inline-block; margin-left: 8px; padding: 1px 8px; border-radius: var(--r-pill); background: var(--warn-soft); color: var(--warn-ink); }
</style>
