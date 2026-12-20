/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<template>
  <div class="import-center-view">
    <div class="page-header">
      <div>
        <h2 class="page-title">批量导入中心</h2>
        <p class="page-sub">
          上传材料按文件原样保存；也可以把 CSV / Excel 录入现有业务栏目。导入前会先预演，可看提示并撤销。
        </p>
      </div>
      <div class="header-actions">
        <el-button type="primary" plain @click="recognitionOpen = true">智能识别导入</el-button>
        <el-button type="primary" plain @click="classPackageDialog?.open()">导入班级交接包</el-button>
        <el-button @click="router.push('/home')">返回工作台</el-button>
      </div>
    </div>

    <section class="import-raw" aria-label="上传材料原样导入">
      <div class="import-raw__copy">
        <strong>材料原样导入</strong>
        <span>上传文件里有什么就保存什么：不套用系统模板、不补默认字段、不把列改写成系统叫法。形象成绩、名单及其他材料都可直接上传。</span>
      </div>
      <el-button type="primary" @click="materialOpen = true">
        <el-icon><Upload /></el-icon> 选择材料文件
      </el-button>
    </section>

    <section class="import-start" aria-label="第一次使用">
      <div class="import-start__copy">
        <strong>第一次用，按这个顺序</strong>
        <span>先把人建起来，再补学业，最后补日常记录。模板、列映射与撤销都在本机完成。</span>
      </div>
      <div class="import-start__steps">
        <button type="button" class="import-start__step" @click="openImport('students')">
          <b>1</b> 学生名单
        </button>
        <button type="button" class="import-start__step" @click="openImport('scores')">
          <b>2</b> 成绩 / 课表
        </button>
        <button type="button" class="import-start__step" @click="openImport('talks')">
          <b>3</b> 谈话 / 考勤
        </button>
      </div>
    </section>

    <section v-if="recentImports.length || durableOnlyImports.length" class="import-history" aria-label="最近导入">
      <div class="import-history__head">
        <strong>最近导入</strong>
        <span>操作日志被裁剪后，本机导入批次仍保留在这里，可继续撤销。</span>
      </div>
      <div v-for="log in recentImports" :key="log.id" class="import-history__row">
        <span class="import-history__time">{{ shortTime(log.timestamp) }}</span>
        <span class="import-history__what">{{ log.module || '导入' }}<template v-if="log.count"> · {{ log.count }} 条</template></span>
        <el-button v-if="log.undoImport && !log.restoredAt" size="small" link type="primary" @click="undoImport(log)">撤销</el-button>
        <span v-else-if="log.restoredAt" class="import-history__done">已撤销</span>
      </div>
      <div v-for="batch in durableOnlyImports" :key="batch.batchId" class="import-history__row">
        <span class="import-history__time">{{ shortTime(batch.timestamp) }}</span>
        <span class="import-history__what">{{ batch.label || '数据导入' }} · {{ (batch.operationIds || []).length }} 项</span>
        <el-button v-if="!batch.restoredAt" size="small" link type="primary" @click="undoImportBatch(batch)">撤销</el-button>
        <span v-else class="import-history__done">已撤销</span>
      </div>
    </section>

    <section v-if="importedMaterials.length" class="import-materials" aria-label="已导入材料">
      <div class="import-materials__head">
        <strong>已导入材料</strong>
        <span>按上传文件原样保存，字段名、列顺序与内容均未改写；可查看、导出或删除本次快照。</span>
      </div>
      <div v-for="m in importedMaterials" :key="m.id" class="import-material-row">
        <div class="import-material-main">
          <strong>{{ m.title || m.fileName || '上传材料' }}</strong>
          <span>{{ m.rowCount || 0 }} 行 · {{ m.columnCount || 0 }} 列 · {{ shortTime(m.importedAt) }}</span>
        </div>
        <div class="import-material-actions">
          <el-button size="small" link type="primary" @click="viewMaterial(m)">查看</el-button>
          <el-button size="small" link type="danger" @click="deleteMaterial(m)">删除</el-button>
        </div>
      </div>
    </section>

    <div class="import-toolbar">
      <el-input
        v-model="query"
        clearable
        class="import-search"
        placeholder="搜索数据类型，如：成绩、奖助、课表"
        aria-label="搜索导入数据类型"
      >
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
      <div class="import-cats" role="group" aria-label="数据类型分类">
        <button
          v-for="c in categoryTabs"
          :key="c.id"
          type="button"
          class="import-cat"
          :class="{ 'is-active': category === c.id }"
          :aria-pressed="category === c.id"
          @click="category = c.id"
        >{{ c.label }}</button>
      </div>
    </div>

    <div v-if="visibleSheets.length" class="import-center-grid">
      <el-card v-for="s in visibleSheets" :key="s.collection" shadow="never" class="import-center-card">
        <div class="import-center-card__head">
          <div class="import-center-card__title">{{ s.label }}</div>
          <span class="import-center-card__count">{{ countOf(s.collection) }} 条</span>
        </div>
        <span class="import-center-card__cat">{{ categoryLabel(s.collection) }}</span>
        <p>{{ descriptionOf(s.collection) }}</p>
        <div class="import-center-card__actions">
          <el-button size="small" type="primary" @click="openImport(s.collection)">
            <el-icon><Upload /></el-icon> 导入
          </el-button>
          <el-button size="small" link type="primary" @click="downloadTemplate(s)">下载模板</el-button>
        </div>
      </el-card>
    </div>
    <div v-else class="import-empty">
      没有匹配的数据类型。清空搜索，或到对应栏目页直接新增记录。
    </div>

    <div v-if="!showAll && !query && category === 'all' && filteredSheets.length > visibleSheets.length" class="import-more">
      <el-button @click="showAll = true">查看全部 {{ sheets.length }} 类</el-button>
      <span>常用的先放在这里，不常用的按需展开。</span>
    </div>

    <p class="import-center-foot">
      以上 {{ sheets.length }} 类支持批量导入。
      如果还需要政策库、信息采集等非表格数据，它们有各自的导入入口。
    </p>

    <ImportDialog
      v-if="activeCollection"
      :key="activeCollection"
      v-model="importOpen"
      :collection="activeCollection"
    />
    <ClassPackageImportDialog ref="classPackageDialog" />
    <MaterialImportDialog v-model="materialOpen" @done="onMaterialImported" />
    <MaterialViewerDialog v-model="materialViewerOpen" :material="viewingMaterial" />
    <RecognitionImportDialog v-model="recognitionOpen" @done="onRecognitionImported" />
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { useAppStore } from '../stores/appStore'
import { confirmDanger } from '../utils/confirmDanger'
import { DATA_SHEETS } from '../utils/dataSheets'
import { downloadSheetTemplate } from '../utils/sheetDownload'
import ImportDialog from '../components/import/ImportDialog.vue'
import ClassPackageImportDialog from '../components/import/ClassPackageImportDialog.vue'
import MaterialImportDialog from '../components/import/MaterialImportDialog.vue'
import MaterialViewerDialog from '../components/import/MaterialViewerDialog.vue'
import RecognitionImportDialog from '../components/import/RecognitionImportDialog.vue'

defineOptions({ name: 'ImportCenter' })

const recentImports = computed(() =>
  (store.logs || []).filter(l => l && l.action === '导入').slice(0, 6)
)
const loggedBatchIds = computed(() => new Set(
  recentImports.value.map(log => log.importBatchId).filter(Boolean).map(String)
))
const durableOnlyImports = computed(() => {
  const batches = Array.isArray(store.syncState?.batches) ? store.syncState.batches : []
  return batches
    .filter(batch => batch
      && (batch.kind === 'import' || batch.kind === 'class-package')
      && !loggedBatchIds.value.has(String(batch.batchId)))
    .slice(0, 6)
})

function shortTime(value) {
  const d = value ? new Date(value) : null
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : ''
}

async function undoImport(log) {
  // U-2：撤销会删掉这次导入新增的记录——先确认再动，删除条数来自日志台账。
  const count = Array.isArray(log.operationIds) ? log.operationIds.length : 0
  const ok = await confirmDanger(
    `将撤销这次导入：删除本批新增记录、还原被修改的记录${count ? `（共 ${count} 条操作）` : ''}。可在操作日志中再次核对。`,
    '确认撤销导入',
    { confirmButtonText: '撤销导入' }
  )
  if (!ok) return
  const r = store.restoreImport(log.id)
  if (!r || !r.ok) ElMessage.warning((r && r.reason) || '撤销失败')
  else ElMessage.success('已撤销这次导入')
}

async function undoImportBatch(batch) {
  const ok = await confirmDanger(
    '将撤销整批导入：删除该批新增记录、还原被修改的记录。可在操作日志中再次核对。',
    '确认撤销整批导入',
    { confirmButtonText: '撤销整批' }
  )
  if (!ok) return
  const r = store.restoreImportBatch(batch.batchId)
  if (!r || !r.ok) ElMessage.warning((r && r.reason) || '撤销失败')
  else ElMessage.success('已按本机批次台账撤销这次导入')
}

const store = useAppStore()
const router = useRouter()
const importOpen = ref(false)
const activeCollection = ref('')
const materialOpen = ref(false)
const materialViewerOpen = ref(false)
const viewingMaterial = ref(null)
const recognitionOpen = ref(false)
const classPackageDialog = ref(null)
const query = ref('')
const category = ref('all')
const showAll = ref(false)
const importedMaterials = computed(() =>
  (store.materials || [])
    .filter(m => m && m.id)
    .slice()
    .sort((a, b) => String(b.importedAt || '').localeCompare(String(a.importedAt || '')))
)

const RECOMMENDED = ['students', 'scores', 'timetable']

const descriptions = {
  students: '新生名单、学号、班级、联系方式与家庭信息。',
  talks: '谈心谈话、回访与帮扶记录。',
  attendance: '缺勤、迟到、请假等考勤记录。',
  discipline: '处分、改过报告与教育措施。',
  courses: '课程代码、学期、学分、考核方式和平时/期末占比。',
  scores: '课程成绩、考试名称、学分与满分。',
  timetable: '按班级和学期导入课表；支持网格或长表。',
  psych: '心理摸排结果、风险等级与干预记录。',
  zongce: '按学期批量录入综测总分与六维分数。',
  finance: '困难认定、助学金、补助与金额。',
  honor: '奖学金、荣誉称号与获奖级别。',
  comp: '科创赛事基础信息，不挂学生。',
  comp_awards: '学生科创获奖、作者次序与获奖等级。',
  comp_works: '论文、专利、软著等科创成果。',
  tasks: '待办与备忘录：标题、截止日期、优先级、状态和备注。',
  node: '日程表：学校活动、节假日、会议等安排。',
  dorm: '宿舍楼栋、房间、成员、舍长与安全情况。',
  leave: '离校与返校日期、去向、原因和家长知情。',
  pcontact: '家长沟通记录：方式、主题、反馈与结果。',
  meeting: '主题班会：时间、班级、主持人、内容与参会情况。',
  party: '入党/入团申请、发展阶段与说明。',
  org: '班团任职：职务、组织、起止日期。',
  focus: '重点关注学生的类别、等级、原因与措施。',
  warnhelp: '学业预警：类型、课程、原因、帮扶措施与状态。',
  safety: '安全事件：类型、级别、描述、处理情况与状态。',
  stay: '校外住宿：地址、起止日期、原因与紧急联系人。',
  graduate: '就业去向：单位、岗位、城市、薪资与签约状态。',
  alumni: '往届毕业生：姓名、班级、届别与毕业时间。'
}

const CATEGORIES = [
  { id: 'base', label: '基础档案', items: ['students'] },
  { id: 'study', label: '学业', items: ['courses', 'scores', 'timetable', 'zongce', 'warnhelp'] },
  { id: 'daily', label: '日常记录', items: ['attendance', 'talks', 'discipline', 'psych', 'leave', 'pcontact', 'safety', 'stay', 'dorm'] },
  { id: 'party', label: '党团与关怀', items: ['party', 'org', 'focus', 'meeting'] },
  { id: 'growth', label: '奖助与科创', items: ['honor', 'finance', 'comp', 'comp_awards', 'comp_works', 'graduate', 'alumni'] },
  { id: 'work', label: '工作与日程', items: ['tasks', 'node'] }
]
const categoryTabs = [{ id: 'all', label: '全部' }, ...CATEGORIES.map(c => ({ id: c.id, label: c.label }))]

const sheets = computed(() => Object.values(DATA_SHEETS))
const categoryOrder = new Map(
  CATEGORIES.flatMap((c, ci) => c.items.map((key, ii) => [key, ci * 100 + ii]))
)
const filteredSheets = computed(() => {
  const q = query.value.trim().toLowerCase()
  return sheets.value
    .filter(s => {
      if (category.value !== 'all' && categoryOf(s.collection) !== category.value) return false
      if (!q) return true
      return `${s.label} ${descriptionOf(s.collection)}`.toLowerCase().includes(q)
    })
    .sort((a, b) => (categoryOrder.get(a.collection) ?? 999) - (categoryOrder.get(b.collection) ?? 999))
})
const visibleSheets = computed(() => {
  if (showAll.value || query.value || category.value !== 'all') return filteredSheets.value
  const byKey = new Map(filteredSheets.value.map(s => [s.collection, s]))
  return RECOMMENDED.map(k => byKey.get(k)).filter(Boolean)
})

function categoryOf(collection) {
  return CATEGORIES.find(c => c.items.includes(collection))?.id || 'base'
}

function categoryLabel(collection) {
  return CATEGORIES.find(c => c.id === categoryOf(collection))?.label || '其他'
}

function countOf(collection) {
  const list = store[collection]
  return Array.isArray(list) ? list.length : 0
}

function descriptionOf(collection) {
  return descriptions[collection] || '批量导入该栏目记录。'
}

function openImport(collection) {
  activeCollection.value = collection
  importOpen.value = true
}

function onMaterialImported() {
  ElMessage.success('材料已按上传内容原样保存')
}

function onRecognitionImported() {
  ElMessage.success('已完成本地识别导入')
}

function viewMaterial(material) {
  viewingMaterial.value = material
  materialViewerOpen.value = true
}

async function deleteMaterial(material) {
  const ok = await confirmDanger(
    `将删除材料快照「${material.title || material.fileName || '上传材料'}」。删除只影响本机这份导入快照，不会改动原文件；删除后会进入本机回收记录。`,
    '确认删除上传材料',
    { confirmButtonText: '删除材料' }
  )
  if (!ok) return
  const result = store.mutations.deleteRecord({
    collection: 'materials',
    id: material.id,
    expectedRevision: material.revision,
    reason: 'material:delete'
  })
  if (!result.ok) {
    ElMessage.error(result.conflict?.message || '删除材料失败')
    return
  }
  ElMessage.success('材料已删除')
}

function downloadTemplate(sheet) {
  if (downloadSheetTemplate(sheet)) ElMessage.success('模板已下载')
}
</script>

<style scoped>
.import-center-view { width: 100%; max-width: var(--content-max); margin: 0 auto; }
.import-start {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  margin: 0 0 20px;
  padding: 18px 20px;
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--card);
  box-shadow: var(--sh-xs);
}
.import-start__copy { display: flex; flex-direction: column; gap: 3px; min-width: 240px; }
.import-start__copy strong { font-size: 16px; color: var(--text-1); }
.import-start__copy span { font-size: 12.5px; color: var(--text-3); line-height: 1.55; }
.import-start__steps { display: flex; gap: 8px; flex-wrap: wrap; }
.import-start__step {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 13px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--card-2);
  color: var(--text-1);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.import-start__step b {
  display: inline-grid;
  width: 18px;
  height: 18px;
  place-items: center;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-contrast);
  font-size: 11px;
}
.import-start__step:hover { border-color: var(--accent-line); background: var(--accent-soft); color: var(--accent-ink); }
.import-raw {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  margin: 0 0 18px;
  padding: 18px 20px;
  border: 1px solid var(--accent-line);
  border-radius: var(--r-lg);
  background: var(--accent-soft);
}
.import-raw__copy { display: flex; flex-direction: column; gap: 4px; min-width: 260px; flex: 1; }
.import-raw__copy strong { font-size: 16px; color: var(--text-1); }
.import-raw__copy span { font-size: 12.5px; color: var(--text-2); line-height: 1.55; }
.import-materials {
  margin: 12px 0 16px;
  padding: 12px 16px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--card);
}
.import-materials__head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
.import-materials__head strong { font-size: 13px; color: var(--text-1); }
.import-materials__head span { font-size: 12px; color: var(--text-3); }
.import-material-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 0;
  border-top: 1px solid var(--line-2);
}
.import-material-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.import-material-main strong { font-size: 12.5px; color: var(--text-1); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.import-material-main span { font-size: 11px; color: var(--text-3); }
.import-material-actions { flex: none; display: flex; align-items: center; gap: 4px; }

.import-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 18px;
}
.import-search { max-width: 340px; }
.import-cats { display: flex; gap: 6px; flex-wrap: wrap; }
.import-cat {
  padding: 5px 11px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--card-2);
  color: var(--text-2);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.import-cat.is-active { border-color: var(--accent-line); background: var(--accent-soft); color: var(--accent-ink); font-weight: 650; }
.import-center-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 16px;
}
.import-center-card {
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  box-shadow: none;
  transition: border-color .16s ease, background .16s ease;
}
.import-center-card:hover { border-color: var(--accent-line); background: var(--card-2); }
.import-center-card :deep(.el-card__body) { padding: 18px 20px; }
.import-center-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.import-center-card__title { font-size: 16px; font-weight: 650; color: var(--text-1); }
.import-center-card__count {
  padding: 2px 8px;
  border-radius: 99px;
  background: var(--bg-sunken);
  color: var(--text-3);
  font-size: 11px;
  white-space: nowrap;
}
.import-center-card__cat {
  display: inline-block;
  margin-top: 6px;
  color: var(--accent-ink);
  font-size: 11px;
}
.import-center-card p {
  min-height: 40px;
  margin: 6px 0 14px;
  color: var(--text-3);
  font-size: 12.5px;
  line-height: 1.65;
}
.import-center-card__actions { display: flex; align-items: center; gap: 6px; }
.import-empty {
  padding: 28px 16px;
  border: 1px solid var(--line-2);
  border-radius: var(--r-md);
  background: var(--card);
  color: var(--text-3);
  text-align: center;
  font-size: 13px;
}
.import-more { display: flex; align-items: center; justify-content: center; gap: 10px; margin-top: 14px; flex-wrap: wrap; }
.import-more span { font-size: 12px; color: var(--text-3); }

.import-center-foot {
  margin: 18px 0 0;
  color: var(--text-3);
  font-size: 12px;
  line-height: 1.7;
}
@media (max-width: 760px) {
  .import-center-grid { grid-template-columns: 1fr; }
  .import-search { max-width: none; width: 100%; }
}
.import-history { margin: 12px 0 16px; padding: 12px 16px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--card); }
.import-history__head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
.import-history__head strong { font-size: 13px; color: var(--text-1); }
.import-history__head span { font-size: 12px; color: var(--text-3); }
.import-history__row { display: flex; align-items: center; gap: 12px; padding: 5px 0; font-size: 12px; border-top: 1px solid var(--line-2); }
.import-history__time { color: var(--text-3); white-space: nowrap; }
.import-history__what { flex: 1; min-width: 0; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.import-history__done { color: var(--text-3); }
</style>
