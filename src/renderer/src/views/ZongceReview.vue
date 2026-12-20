/* ==================================================
 * 辅导员工作平台 · 综测审核
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

<template>
  <div class="zongce-review">
    <PageHeader
      title="综测审核"
      subtitle="规则与 M/N 配置、申报周期开关、学生申报初审与复核、导入对照、公示确认与附件 2 样表导出。"
    />

    <el-tabs v-model="activeTab" class="zr-tabs">
      <!-- ── 规则与参数配置 ─────────────────────────── -->
      <el-tab-pane label="规则与参数" name="config">
        <section class="zr-panel">
          <header class="zr-panel__head">
            <h3>M/N 占比与规则配置</h3>
            <el-button size="small" type="primary" @click="openConfigEditor()">新增配置版本</el-button>
          </header>
          <p class="zr-hint">
            综合素质测评得分 = 基本素质×20% + 学业学术×M% + 实践能力×N%。校验 M+N=80、M≥70、N≤10；
            每次修改生成一个配置版本并记录设置人与时间（可查看、可回滚）。
          </p>

          <el-table v-if="configRows.length" :data="configRows" size="small" class="zr-table">
            <el-table-column label="版本" width="140">
              <template #default="{ row }">{{ row.version }}</template>
            </el-table-column>
            <el-table-column label="适用范围" min-width="220">
              <template #default="{ row }">
                {{ scopeText(row) || '全局' }}
              </template>
            </el-table-column>
            <el-table-column prop="params.m" label="M%" width="70" />
            <el-table-column prop="params.n" label="N%" width="70" />
            <el-table-column label="校验" width="90">
              <template #default="{ row }">
                <StatusBadge :label="configErrors(row).length ? '校验失败' : '已配置'" :variant="configErrors(row).length ? 'danger' : 'success'" />
              </template>
            </el-table-column>
            <el-table-column label="设置人" width="120">
              <template #default="{ row }">{{ row.setBy || '—' }}</template>
            </el-table-column>
            <el-table-column label="操作" width="160" align="right">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="openConfigEditor(row)">编辑</el-button>
                <el-button link type="danger" size="small" @click="removeConfig(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
          <EmptyState v-else icon="Setting" title="还没有配置 M/N"
            description="未配置时不会按任何写死的占比计算综合得分；请先新增一条配置（M+N=80、M≥70、N≤10）。" />
        </section>
      </el-tab-pane>

      <!-- ── 申报周期 ──────────────────────────────── -->
      <el-tab-pane label="申报周期" name="period">
        <section class="zr-panel">
          <header class="zr-panel__head">
            <h3>申报周期管理</h3>
            <el-button size="small" type="primary" @click="openPeriodEditor()">开启申报周期</el-button>
          </header>
          <p class="zr-hint">辅导员的申报周期含开始/截止时间、适用学期、班级、规则版本；未开启或已截止时学生端明确提示且不能提交/修改材料。</p>

          <el-table v-if="periodRows.length" :data="periodRows" size="small" class="zr-table">
            <el-table-column prop="term" label="学期" min-width="180" />
            <el-table-column label="班级" min-width="120">
              <template #default="{ row }">{{ row.className || '全部' }}</template>
            </el-table-column>
            <el-table-column label="开始" min-width="150">
              <template #default="{ row }">{{ fmtTime(row.startAt) }}</template>
            </el-table-column>
            <el-table-column label="截止" min-width="150">
              <template #default="{ row }">{{ fmtTime(row.endAt) }}</template>
            </el-table-column>
            <el-table-column label="状态" width="110">
              <template #default="{ row }">
                <StatusBadge :label="periodStatusLabel(row)" :variant="periodStatusVariant(row)" />
              </template>
            </el-table-column>
            <el-table-column label="操作" width="160" align="right">
              <template #default="{ row }">
                <el-button v-if="periodPhase(row).phase !== 'open'" link type="primary" size="small" @click="openPeriod(row)">开启</el-button>
                <el-button v-else link type="warning" size="small" @click="closePeriod(row)">关闭</el-button>
                <el-button link type="danger" size="small" @click="removePeriod(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
          <EmptyState v-else icon="Clock" title="还没有申报周期" description="开启一个申报周期后，学生才能在「我的综测」提交材料。" />
        </section>
      </el-tab-pane>

      <!-- ── 申报审核 ──────────────────────────────── -->
      <el-tab-pane label="申报审核" name="review">
        <section class="zr-panel">
          <header class="zr-panel__head">
            <h3>学生申报汇总</h3>
            <div class="zr-head__tools">
              <el-select v-model="reviewTerm" placeholder="学期" clearable size="small" style="width: 200px">
                <el-option v-for="t in termList" :key="t" :label="t" :value="t" />
              </el-select>
              <el-input v-model="reviewKeyword" placeholder="搜索姓名/学号" clearable size="small" style="width: 200px" />
            </div>
          </header>

          <el-table v-if="reviewRows.length" :data="reviewRows" size="small" class="zr-table">
            <el-table-column prop="studentName" label="姓名" width="100" />
            <el-table-column prop="studentNo" label="学号" width="110" />
            <el-table-column label="类别" min-width="150">
              <template #default="{ row }">{{ categoryLabel(row.category) }}</template>
            </el-table-column>
            <el-table-column label="事项" min-width="180">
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
            <el-table-column label="操作" width="180" align="right">
              <template #default="{ row }">
                <el-button v-if="canReview(row)" link type="primary" size="small" @click="reviewItem(row, 'approve')">通过</el-button>
                <el-button v-if="canReview(row)" link type="warning" size="small" @click="reviewItem(row, 'adjust')">调整</el-button>
                <el-button v-if="canReview(row)" link type="danger" size="small" @click="reviewItem(row, 'reject')">退回</el-button>
              </template>
            </el-table-column>
          </el-table>
          <EmptyState v-else icon="Document" title="暂无待审核申报" description="学生在申报周期内提交的材料会出现在这里；按建议分采纳、调整（必填理由）或退回。" />
        </section>
      </el-tab-pane>

      <!-- ── 导入对照 ──────────────────────────────── -->
      <el-tab-pane label="导入对照" name="contrast">
        <section class="zr-panel">
          <header class="zr-panel__head">
            <h3>导入成绩 × 申报核定 对照</h3>
            <el-button size="small" type="primary" @click="computeContrast()">刷新对照</el-button>
          </header>
          <p class="zr-hint">
            同一学生同一学期同时存在导入成绩（成绩管理 → 综测成绩）与申报核定结果时，不静默覆盖、不重复计分；
            下面列出差异，由你选择「以导入为准 / 以申报为准 / 合并核定」，选择留痕、可撤销。
          </p>

          <el-table v-if="contrastRows.length" :data="contrastRows" size="small" class="zr-table">
            <el-table-column prop="name" label="姓名" width="100" />
            <el-table-column prop="term" label="学期" min-width="180" />
            <el-table-column label="导入分" width="90">
              <template #default="{ row }">{{ fmtScore(row.importScore) }}</template>
            </el-table-column>
            <el-table-column label="申报核定分" width="110">
              <template #default="{ row }">{{ fmtScore(row.declScore) }}</template>
            </el-table-column>
            <el-table-column label="差异" width="90">
              <template #default="{ row }">{{ row.state === 'conflict' ? fmtScore(row.diff) : '—' }}</template>
            </el-table-column>
            <el-table-column label="处理" width="260">
              <template #default="{ row }">
                <template v-if="row.state === 'conflict'">
                  <el-button link type="primary" size="small" @click="resolveContrast(row, 'import')">以导入为准</el-button>
                  <el-button link type="primary" size="small" @click="resolveContrast(row, 'decl')">以申报为准</el-button>
                  <el-button link type="primary" size="small" @click="resolveContrast(row, 'merge')">合并核定</el-button>
                </template>
                <span v-else class="zr-mute">{{ row.state === 'import-only' ? '仅导入' : row.state === 'decl-only' ? '仅申报' : '无差异' }}</span>
              </template>
            </el-table-column>
          </el-table>
          <EmptyState v-else icon="DataLine" title="暂无可对照的差异" description="导入成绩与申报核定之间没有同时存在同一学生同一学期的记录。" />
        </section>
      </el-tab-pane>

      <!-- ── 公示与导出 ────────────────────────────── -->
      <el-tab-pane label="公示与导出" name="export">
        <section class="zr-panel">
          <header class="zr-panel__head"><h3>附件 2 成绩单导出</h3></header>
          <p class="zr-hint">按附 2 样表导出：序号、学号、姓名；基本素质五项 + 附加(扣)分 + 前 6 项总分；加权平均成绩、学术科研得分；实践能力班级打分；M/N 占比；综合得分；班级/专业排名。公示期 3 个工作日后由辅导员确认归档。</p>
          <div class="zr-export__row">
            <el-select v-model="exportTerm" placeholder="学期" clearable size="small" style="width: 220px">
              <el-option v-for="t in termList" :key="t" :label="t" :value="t" />
            </el-select>
            <el-button type="primary" size="small" :disabled="!exportTerm" @click="doExport">导出附件 2 成绩单</el-button>
          </div>
        </section>
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="configEditor.open" title="M/N 与规则配置" width="540px" append-to-body>
      <div class="zr-form">
        <el-form label-width="90px">
          <el-form-item label="适用学期"><el-input v-model="configEditor.form.term" placeholder="留空 = 全局" /></el-form-item>
          <el-form-item label="学院"><el-input v-model="configEditor.form.college" placeholder="覆盖到整个学院" /></el-form-item>
          <el-form-item label="班级"><el-input v-model="configEditor.form.className" placeholder="覆盖到班级（优先）" /></el-form-item>
          <el-form-item label="M（学业学术）"><el-input-number v-model="configEditor.form.m" :min="70" :max="80" /></el-form-item>
          <el-form-item label="N（实践能力）"><el-input-number v-model="configEditor.form.n" :min="0" :max="10" /></el-form-item>
          <el-form-item label="小数位"><el-input-number v-model="configEditor.form.decimalPlaces" :min="0" :max="4" /></el-form-item>
          <el-form-item label="论文合著比例"><el-input v-model="configEditor.form.thesisRatio" placeholder="如 8:3 或 7:3:2；留空=待院系确认" /></el-form-item>
        </el-form>
        <p v-if="configEditor.errors.length" class="zr-warn">{{ configEditor.errors.join('；') }}</p>
        <p class="zr-hint">论文合著「8:3 / 7:3:2」口径存在歧义，作为可配置规则标注「口径待院系确认」，不得擅自改变语义。</p>
      </div>
      <template #footer>
        <el-button @click="configEditor.open = false">取消</el-button>
        <el-button type="primary" @click="saveConfig">保存配置版本</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="periodEditor.open" title="开启申报周期" width="520px" append-to-body>
      <div class="zr-form">
        <el-form label-width="90px">
          <el-form-item label="适用学期"><el-select v-model="periodEditor.form.term" style="width:100%"><el-option v-for="t in termList" :key="t" :label="t" :value="t" /></el-select></el-form-item>
          <el-form-item label="班级"><el-input v-model="periodEditor.form.className" placeholder="留空 = 全部班级" /></el-form-item>
          <el-form-item label="开始时间"><el-date-picker v-model="periodEditor.form.startAt" type="datetime" style="width:100%" /></el-form-item>
          <el-form-item label="截止时间"><el-date-picker v-model="periodEditor.form.endAt" type="datetime" style="width:100%" /></el-form-item>
        </el-form>
        <p v-if="periodEditor.errors.length" class="zr-warn">{{ periodEditor.errors.join('；') }}</p>
      </div>
      <template #footer>
        <el-button @click="periodEditor.open = false">取消</el-button>
        <el-button type="primary" @click="savePeriod">开启</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useAppStore } from '../stores/appStore'
import { getMutationService } from '../stores/mutation'
import { uid } from '../utils/dates'
import { termOptions, termsInUse } from '../utils/term'
import PageHeader from '../components/common/PageHeader.vue'
import StatusBadge from '../components/data-display/StatusBadge.vue'
import EmptyState from '../components/feedback/EmptyState.vue'
import { validateMN } from '../utils/zongce/rules'
import { scoreItems } from '../utils/zongce/compute'
import { selectZongceConfig, periodPhase, diffImportedVsDeclared } from '../utils/zongce/store'
import { DECLARATION_CATEGORIES } from '../utils/zongce/compute'
import {
  declarationStatusLabel, declarationStatusVariant,
  applyDeclarationTransition, canTransition, ZONGCE_DECLARATION_ACTIONS
} from '../utils/zongce/declaration'
import { exportZongceReport } from '../utils/zongce/report'

const store = useAppStore()
const mutation = getMutationService(store)

const activeTab = ref('config')

// ── 配置 ──
const configs = computed(() => (Array.isArray(store.zongceConfigs) ? store.zongceConfigs : []))
const configRows = computed(() => configs.value.filter(c => c && !c.deletedAt)
  .sort((a, b) => Number(b.version || 0) - Number(a.version || 0)))

function scopeText(c) {
  const parts = []
  if (c.className) parts.push(`班级：${c.className}`)
  if (c.college) parts.push(`学院：${c.college}`)
  if (c.term) parts.push(`学期：${c.term}`)
  return parts.join(' · ')
}
function configErrors(c) { return validateMN({ m: c?.params?.m, n: c?.params?.n }) }

const configEditor = reactive({ open: false, editingId: '', form: { term: '', college: '', className: '', m: 75, n: 5, decimalPlaces: 2, thesisRatio: '' }, errors: [] })
function openConfigEditor(row) {
  configEditor.errors = []
  configEditor.editingId = row?.id || ''
  configEditor.form = row
    ? { term: row.term || '', college: row.college || '', className: row.className || '', m: Number(row.params?.m) || 75, n: Number(row.params?.n) || 5, decimalPlaces: Number(row.params?.decimalPlaces ?? 2), thesisRatio: String(row.thesisRatio || '') }
    : { term: '', college: '', className: '', m: 75, n: 5, decimalPlaces: 2, thesisRatio: '' }
  configEditor.open = true
}
function saveConfig() {
  const errs = validateMN({ m: configEditor.form.m, n: configEditor.form.n })
  if (errs.length) { configEditor.errors = errs; return }
  const maxVersion = configRows.value.reduce((m, c) => Math.max(m, Number(c.version || 0)), 0)
  const now = new Date().toISOString()
  if (configEditor.editingId) {
    const r = mutation.updateRecord({
      collection: 'zongceConfigs', id: configEditor.editingId,
      patch: {
        params: { m: configEditor.form.m, n: configEditor.form.n, decimalPlaces: configEditor.form.decimalPlaces, basicMaxBonus: 10, academicMax: 100, practiceMaxScore: 30, practiceCategoryCap: 10, nonPeriodicalCap: 5, rankTie: 'competition' },
        thesisRatio: configEditor.form.thesisRatio,
        term: configEditor.form.term, college: configEditor.form.college, className: configEditor.form.className,
        setBy: store.settings?.userName || store.settings?.counselor || '本机用户', setAt: now
      },
      expectedRevision: configs.value.find(c => c.id === configEditor.editingId)?.revision,
      reason: 'zongce-review:config-edit'
    })
    if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '保存失败')
    ElMessage.success('配置已更新')
  } else {
    const r = mutation.createRecord({
      collection: 'zongceConfigs',
      record: {
        id: uid('zcfg'), version: maxVersion + 1,
        params: { m: configEditor.form.m, n: configEditor.form.n, decimalPlaces: configEditor.form.decimalPlaces, basicMaxBonus: 10, academicMax: 100, practiceMaxScore: 30, practiceCategoryCap: 10, nonPeriodicalCap: 5, rankTie: 'competition' },
        thesisRatio: configEditor.form.thesisRatio,
        term: configEditor.form.term, college: configEditor.form.college, className: configEditor.form.className,
        setBy: store.settings?.userName || store.settings?.counselor || '本机用户', setAt: now, createdAt: now
      },
      reason: 'zongce-review:config-create'
    })
    if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '保存失败')
    ElMessage.success(`已创建配置版本 v${maxVersion + 1}`)
  }
  configEditor.open = false
}
function removeConfig(row) {
  ElMessageBox.confirm('删除这条配置版本？已确认的综测结果不受影响，但此后该范围不再有 M/N 口径。', '删除配置', { type: 'warning' })
    .then(() => {
      const r = mutation.deleteRecord({ collection: 'zongceConfigs', id: row.id, expectedRevision: row.revision, reason: 'zongce-review:config-delete' })
      if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '删除失败')
      ElMessage.success('已删除')
    }).catch(() => {})
}

// ── 周期 ──
const periods = computed(() => (Array.isArray(store.zongcePeriods) ? store.zongcePeriods : []))
const periodRows = computed(() => periods.value.filter(p => p && !p.deletedAt)
  .sort((a, b) => String(b.startAt || '').localeCompare(String(a.startAt || ''))))
const periodStatusLabel = (p) => {
  if (!p) return '未开启'
  if (p.status === '已归档') return '已归档'
  if (p.status === 'ended') return '已关闭'
  const ph = periodPhase(p).phase
  if (ph === 'open') return '开启中'
  if (ph === 'ended') return '已截止'
  return '未开启'
}
const periodStatusVariant = (p) => {
  const ph = periodPhase(p).phase
  if (ph === 'open') return 'success'
  if (p?.status === '已归档') return 'info'
  return 'default'
}
function fmtTime(v) { if (!v) return '—'; const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('zh-CN', { hour12: false }) }
function openPeriod(row) { if (!row) return; const r = mutation.updateRecord({ collection: 'zongcePeriods', id: row.id, patch: { status: 'open' }, reason: 'zongce-review:period-open' }); r.ok ? ElMessage.success('已开启') : ElMessage.error(r.reason || '操作失败') }
function closePeriod(row) { const r = mutation.updateRecord({ collection: 'zongcePeriods', id: row.id, patch: { status: 'ended' }, reason: 'zongce-review:period-close' }); r.ok ? ElMessage.success('已关闭') : ElMessage.error(r.reason || '操作失败') }
function removePeriod(row) {
  ElMessageBox.confirm('删除这条申报周期？不会删除已提交的申报材料。', '删除周期', { type: 'warning' })
    .then(() => { const r = mutation.deleteRecord({ collection: 'zongcePeriods', id: row.id, reason: 'zongce-review:period-delete' }); r.ok ? ElMessage.success('已删除') : ElMessage.error(r.reason || '删除失败') }).catch(() => {})
}

const periodEditor = reactive({ open: false, form: { term: '', className: '', startAt: '', endAt: '' }, errors: [] })
function openPeriodEditor() {
  periodEditor.errors = []
  periodEditor.form = { term: store.settings?.semesterLabel || termList.value[0] || '', className: '', startAt: '', endAt: '' }
  periodEditor.open = true
}
function savePeriod() {
  const errs = []
  if (!periodEditor.form.term) errs.push('请选择适用学期')
  if (!periodEditor.form.startAt) errs.push('请选开始时间')
  if (!periodEditor.form.endAt) errs.push('请选截止时间')
  if (periodEditor.form.startAt && periodEditor.form.endAt && new Date(periodEditor.form.startAt).getTime() >= new Date(periodEditor.form.endAt).getTime()) errs.push('截止时间必须晚于开始时间')
  if (errs.length) { periodEditor.errors = errs; return }
  const now = new Date().toISOString()
  const r = mutation.createRecord({
    collection: 'zongcePeriods',
    record: { id: uid('zper'), term: periodEditor.form.term, className: periodEditor.form.className, startAt: new Date(periodEditor.form.startAt).toISOString(), endAt: new Date(periodEditor.form.endAt).toISOString(), status: 'open', setBy: store.settings?.userName || store.settings?.counselor || '本机用户', setAt: now, createdAt: now },
    reason: 'zongce-review:period-create'
  })
  if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '创建失败')
  ElMessage.success('申报周期已开启')
  periodEditor.open = false
}

// ── 审核 ──
const termList = computed(() => termOptions({ includeYear: true, extra: [...termsInUse('zongce', store.zongce || []), ...termsInUse('zongce', store.zongceDeclarations || [])] }))
const reviewTerm = ref('')
const reviewKeyword = ref('')
const declarations = computed(() => (Array.isArray(store.zongceDeclarations) ? store.zongceDeclarations : []))
function categoryLabel(cat) { return DECLARATION_CATEGORIES[cat]?.label || cat }
function fmtScore(v) { return v == null || v === '' ? '—' : Number(v).toFixed(2) }

const reviewRows = computed(() => {
  // 为每条已提交的申报项补算建议分（纯展示；核定分优先）
  const config = selectZongceConfig(configs.value, {})
  const list = declarations.value.filter(d => d && !d.deletedAt && d.status !== 'draft')
  if (reviewTerm.value) return list.filter(d => String(d.term || '') === reviewTerm.value)
  return list
    .map(d => {
      const scored = scoreItems([{ id: d.id, category: d.category, level: d.level, grade: d.grade, role: d.role, rank: d.rank, teamSize: d.teamSize, count: d.count, manualScore: d.manualScore, needsReview: d.needsReview, catalogClass: d.catalogClass }], { thesisRatio: config?.thesisRatio, decimalPlaces: config?.params?.decimalPlaces || 2 })
      return { ...d, suggestedScore: scored[0]?.score ?? null }
    })
    .filter(d => !reviewKeyword.value || `${d.studentName || ''} ${d.studentNo || ''}`.includes(reviewKeyword.value.trim()))
    .sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')))
})

function canReview(row) {
  return canTransition(row.status, ZONGCE_DECLARATION_ACTIONS.CADRE_APPROVE, 'counselor') || canTransition(row.status, ZONGCE_DECLARATION_ACTIONS.COUNSELOR_REVIEW, 'counselor')
}

function reviewItem(row, kind) {
  // 辅导员端：可直接代初审通过，也可复核通过
  const action = kind === 'approve'
    ? (row.status === 'cadre_approved' ? ZONGCE_DECLARATION_ACTIONS.COUNSELOR_REVIEW : ZONGCE_DECLARATION_ACTIONS.CADRE_APPROVE)
    : kind === 'reject'
      ? (row.status === 'cadre_approved' ? ZONGCE_DECLARATION_ACTIONS.COUNSELOR_REJECT : ZONGCE_DECLARATION_ACTIONS.CADRE_REJECT)
      : ZONGCE_DECLARATION_ACTIONS.CADRE_APPROVE

  if (kind === 'reject') {
    ElMessageBox.prompt('请填写退回原因（学生据此补充修改后再提交）', '退回申报', { inputType: 'textarea', inputPlaceholder: '退回原因' })
      .then(({ value }) => {
        const result = applyDeclarationTransition(row, action, { role: 'counselor', actor: store.settings?.userName || store.settings?.counselor || '辅导员', reason: value })
        if (!result.ok) return ElMessage.warning(result.reason)
        commitDeclTransition(row, result)
      }).catch(() => {})
    return
  }
  if (kind === 'adjust') {
    ElMessageBox.prompt('请填写核定分（必须填写理由，调整会留痕）', '调整建议分', { inputPattern: /^-?\d+(\.\d+)?$/, inputErrorMessage: '请输入数字', inputPlaceholder: '如 6 / 6.5 / -2' })
      .then(({ value }) => {
        const r = mutation.updateRecord({ collection: 'zongceDeclarations', id: row.id, patch: { manualScore: Number(value), reviewNote: '辅导员核定调整', adjustedAt: new Date().toISOString() }, expectedRevision: row.revision, reason: 'zongce-review:adjust' })
        if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '调整失败')
        ElMessage.success('已记录核定分（留痕）')
      }).catch(() => {})
    return
  }
  const result = applyDeclarationTransition(row, action, { role: 'counselor', actor: store.settings?.userName || store.settings?.counselor || '辅导员' })
  if (!result.ok) return ElMessage.warning(result.reason)
  commitDeclTransition(row, result)
}

function commitDeclTransition(row, result) {
  const r = mutation.updateRecord({ collection: 'zongceDeclarations', id: row.id, patch: result.patch, expectedRevision: row.revision, reason: `zongce-review:${result.step.action}` })
  if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '操作失败')
  ElMessage.success(result.message)
}

// ── 对照 ──
const contrastRows = ref([])
function computeContrast() {
  const out = []
  const imported = Array.isArray(store.zongce) ? store.zongce.filter(z => z && !z.deletedAt) : []
  const decls = declarations.value.filter(d => d && !d.deletedAt && (d.status === 'reviewed' || d.status === 'confirmed' || d.status === 'publicized' || d.status === 'archived'))
  const byStudentTerm = new Map()
  for (const z of imported) {
    const st = store.studentByName(z.studentName)
    const key = `${st?.studentNo || z.studentName}|${z.term}`
    if (!byStudentTerm.has(key)) byStudentTerm.set(key, { name: z.studentName, term: z.term, importScore: Number(z.total), declScore: null })
  }
  for (const d of decls) {
    const key = `${d.studentNo}|${d.term}`
    const existing = byStudentTerm.get(key)
    if (existing) existing.declScore = d.manualScore ?? d.finalScore ?? null
    else byStudentTerm.set(key, { name: d.studentName, term: d.term, importScore: null, declScore: d.manualScore ?? d.finalScore ?? null })
  }
  for (const v of byStudentTerm.values()) out.push({ ...v, ...diffImportedVsDeclared({ total: v.importScore }, { total: v.declScore }) })
  contrastRows.value = out
}

async function resolveContrast(row, choice) {
  const label = choice === 'import' ? '以导入为准' : choice === 'decl' ? '以申报为准' : '合并核定'
  try {
    await ElMessageBox.confirm(`对「${row.name} · ${row.term}」选择「${label}」？该选择会留痕并写入正式综测结果，可整批撤销。`, '处理差异', { type: 'warning' })
  } catch (_) { return }
  const now = new Date().toISOString()
  // 留痕：写入该生该学期的综测记录 resolution 字段（统一 mutation）
  const declaration = declarations.value.find(d => d && String(d.studentNo || '') === String(row.studentNo || row.name) && String(d.term || '') === String(row.term || ''))
  const targetId = declaration?.id || uid('zcres')
  const r = mutation.updateRecord({
    collection: declaration ? 'zongceDeclarations' : 'zongce',
    id: declaration ? declaration.id : targetId,
    patch: { resolution: choice, resolutionNote: `导入 ${row.importScore} vs 申报 ${row.declScore} → ${label}`, resolvedAt: now, resolvedBy: store.settings?.userName || store.settings?.counselor || '辅导员' },
    expectedRevision: declaration ? declaration.revision : undefined,
    reason: 'zongce-review:contrast-resolve'
  })
  if (!r.ok) return ElMessage.error(r.conflict?.message || r.reason || '处理失败')
  ElMessage.success(`已按「${label}」处理并留痕`)
  computeContrast()
}

// ── 导出 ──
const exportTerm = ref('')
function doExport() {
  if (!exportTerm.value) return
  const config = selectZongceConfig(configs.value, { term: exportTerm.value })
  const imported = (store.zongce || []).filter(z => z && !z.deletedAt && z.term === exportTerm.value)
  const byName = new Map()
  for (const z of imported) { const st = store.studentByName(z.studentName); const no = st?.studentNo || ''; byName.set(`${no}|${z.term}`, { name: z.studentName, studentNo: no, total: Number(z.total), rank: z.rank }) }
  const rows = [...byName.values()]
  exportZongceReport({ rows: rows.map(r => ({ studentNo: r.studentNo, name: r.name, total: r.total, rank: r.rank, basicDims: [], basicAdjust: null, basicTotal: null, weightedAvg: null, academicScore: null, practiceScore: null })), term: exportTerm.value, className: '', m: config?.params?.m || 0, n: config?.params?.n || 0 })
  ElMessage.success('已导出附件 2 成绩单')
}
</script>

<style scoped>
.zongce-review { width: 100%; max-width: var(--content-max-wide); margin: 0 auto; }
.zr-tabs { margin-top: 8px; }
.zr-panel { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--card); padding: var(--sp-4); margin-bottom: var(--sp-4); }
.zr-panel__head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); margin-bottom: var(--sp-3); }
.zr-panel__head h3 { margin: 0; font-size: var(--fs-h3); color: var(--text-1); }
.zr-head__tools { display: flex; gap: 8px; }
.zr-hint { margin: 0 0 var(--sp-3); font-size: var(--fs-2xs); line-height: 1.6; color: var(--text-mute); }
.zr-warn { margin: var(--sp-2) 0 0; font-size: var(--fs-2xs); color: var(--danger-ink); }
.zr-table { width: 100%; }
.zr-mute { color: var(--text-mute); font-size: var(--fs-2xs); }
.zr-form { padding: var(--sp-2) 0; }
.zr-export__row { display: flex; gap: 12px; align-items: center; }
</style>
