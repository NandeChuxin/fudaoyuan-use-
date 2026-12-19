<template>
  <div class="course-view">
    <div class="course-toolbar">
      <el-select v-model="term" size="small" aria-label="课程学期" style="width: 230px">
        <el-option label="全部学期" value="" />
        <el-option v-for="t in termOptions" :key="t" :label="t" :value="t" />
      </el-select>
      <!-- 班委端单班工作区：课程列表默认当前班，不提供「全部班级」切换 -->
      <el-select v-if="canPickClass" v-model="className" size="small" aria-label="课程班级" style="width: 160px">
        <el-option label="全部班级" value="" />
        <el-option v-for="c in courseClassOptions" :key="c" :label="c" :value="c" />
      </el-select>
      <el-input v-model="search" size="small" clearable placeholder="搜索课程或课程代码" style="width: 230px">
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
      <el-button type="primary" size="small" @click="openNewCourse">新增课程</el-button>
      <el-button size="small" @click="courseImportOpen = true">导入课程</el-button>
      <el-button size="small" @click="exportCourseList">导出课程</el-button>
    </div>

    <div class="course-summary">
      <span><b>{{ summary.courses }}</b> 门课程</span>
      <span><b>{{ summary.scored }}</b> 人已有成绩</span>
      <span v-if="summary.missing"><b class="is-muted">{{ summary.missing }}</b> 人待补分</span>
      <span v-if="summary.fail"><b class="is-danger">{{ summary.fail }}</b> 人不及格</span>
      <span v-if="summary.archived"><b>{{ summary.archived }}</b> 门已归档</span>
    </div>

    <div v-if="courseRows.length" class="course-layout">
      <aside class="course-layout__list">
        <CourseList :courses="courseRows" :selected-id="selectedId" @select="selectCourse" />
      </aside>
      <section class="course-layout__detail" aria-live="polite">
        <div class="course-detail__head">
          <div>
            <div class="course-detail__title-row">
              <h3>{{ selectedCourse.name }}</h3>
              <div class="course-detail__actions">
                <el-button link size="small" @click="openEditCourse">编辑</el-button>
                <el-dropdown trigger="click" @command="onCourseCommand">
                  <el-button link size="small">更多</el-button>
                  <template #dropdown>
                    <el-dropdown-menu>
                      <el-dropdown-item command="merge">合并重复课程</el-dropdown-item>
                      <el-dropdown-item command="archive">归档课程</el-dropdown-item>
                      <el-dropdown-item command="delete" divided>删除课程</el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
              </div>
            </div>
            <p>
              {{ selectedCourse.code ? `${selectedCourse.code} · ` : '' }}
              {{ selectedCourse.term || '学期待确认' }}
              <span>·</span> {{ selectedCourse.credit ? `${selectedCourse.credit} 学分` : '学分待确认' }}
              <span>·</span> {{ selectedCourse.assessmentMethod || '未设置考核方式' }}
            </p>
          </div>
          <div class="course-detail__stats">
            <span>均分 <b>{{ detail.stats.avg == null ? '—' : detail.stats.avg }}</b></span>
            <span>及格率 <b>{{ detail.stats.passRate == null ? '—' : `${detail.stats.passRate}%` }}</b></span>
            <span :class="{ 'is-danger': detail.stats.failCount }">不及格 <b>{{ detail.stats.failCount }}</b></span>
          </div>
        </div>

        <div class="course-detail__filters">
          <el-input v-model="studentSearch" size="small" clearable placeholder="搜索学生姓名或学号" style="width: 220px" />
          <el-checkbox v-model="onlyIssues" size="small">只看缺分或不及格</el-checkbox>
          <el-button size="small" @click="bulkOpen = true">批量录入</el-button>
          <el-button size="small" @click="exportCurrentCourse">导出成绩</el-button>
          <span class="course-detail__hint">{{ filteredRows.length }} 名学生</span>
        </div>

        <CourseStudentsTable :rows="filteredRows" @open-student="openStudent" @edit-grade="openGradeEditor" />
      </section>
    </div>

    <EmptyState
      v-else
      icon="DataLine"
      title="还没有课程数据"
      description="示例：每门课程显示课程名称、课程代码、学分与考核方式（如「高等数学 · 5 学分 · 考试」），录入成绩后按课程聚合均分、及格率与不及格人数，并按最新成绩折算绩点（满绩点 4.0）。以上为示例，不写入业务数据。"
      :guide="['点上方「新增课程」或「导入课程」建一门', '到「学业成绩」页导入或录入该课成绩', '回到这里查看该课程的均分、及格率与绩点']"
    >
      <template #action>
        <el-button size="small" type="primary" plain @click="openNewCourse">新增课程</el-button>
      </template>
    </EmptyState>

    <CourseEditorDialog
      v-model="editorOpen"
      :course="editingCourse"
      :class-options="courseClassOptions"
      :terms="termOptions"
      @save="saveCourseDraft"
    />
    <CourseImpactDialog
      v-model="impactOpen"
      :title="impactTitle"
      :lines="impactLines"
      :confirm-text="pendingChange?.type === 'merge' ? '确认合并' : '确认保存'"
      :recalc-available="recalcAvailable"
      :recalc-count="recalcCount"
      :recalc="recalcChecked"
      @update:recalc="recalcChecked = $event"
      @confirm="confirmImpact"
    />
    <CourseMergeDialog
      v-model="mergeOpen"
      :source="mergeSource"
      :courses="courseRows"
      @confirm="previewMergeCourse"
    />
    <CourseGradeEditor
      v-model="gradeOpen"
      :course="selectedCourse"
      :row="gradeRow"
      @save="saveSingleGrade"
    />
    <CourseBulkEntry
      v-model="bulkOpen"
      :course="selectedCourse"
      @apply="applyBulkRows"
    />
    <ImportDialog v-model="courseImportOpen" collection="courses" @done="onCourseImported" />
  </div>
</template>

<script setup>
defineOptions({ name: 'CourseView' })
import { computed, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRoute } from 'vue-router'
import { useAppStore } from '../../stores/appStore'
import { getMutationService } from '../../stores/mutation'
import { useWorkspaceClassSync, useWorkspaceContext } from '../../utils/workspaceContext'
import { buildCourseWorkspace, buildCourseRows, buildCourseDetail, buildCourseSummary } from '../../utils/courseIndex'
import { normalizeCourse, courseIdFor } from '../../utils/courseModel'
import { validateCourseDraft, courseChangeImpact, courseUsage, buildCourseMergePlan } from '../../utils/courseOperations'
import { gradePatchForCourse, recalcAutoRecord } from '../../utils/courseGradeCalc'
import { today } from '../../utils/dates'
import { exportCSV, exportXLS } from '../../utils/exportSheets'
import { confirmExport } from '../../utils/exportGuard'
import CourseList from './CourseList.vue'
import CourseStudentsTable from './CourseStudentsTable.vue'
import CourseEditorDialog from './CourseEditorDialog.vue'
import CourseImpactDialog from './CourseImpactDialog.vue'
import CourseMergeDialog from './CourseMergeDialog.vue'
import CourseGradeEditor from './CourseGradeEditor.vue'
import CourseBulkEntry from './CourseBulkEntry.vue'
import ImportDialog from '../import/ImportDialog.vue'
import EmptyState from '../feedback/EmptyState.vue'

const store = useAppStore()
const mutation = getMutationService(store)
const route = useRoute()
const { semesterLabel } = useWorkspaceContext()
const { classOptions } = useWorkspaceContext()
const term = ref(semesterLabel.value || '')
const className = ref('')
const search = ref('')
const studentSearch = ref('')
const onlyIssues = ref(false)
const selectedId = ref('')
const editorOpen = ref(false)
const editingCourse = ref(null)
const impactOpen = ref(false)
const impactTitle = ref('')
const impactLines = ref([])
const pendingChange = ref(null)
const mergeOpen = ref(false)
const mergeSource = ref(null)
const gradeOpen = ref(false)
const gradeRow = ref(null)
const bulkOpen = ref(false)
const courseImportOpen = ref(false)
const recalcAvailable = ref(false)
const recalcCount = ref(0)
const recalcChecked = ref(false)
const courseClassOptions = computed(() => Array.isArray(classOptions.value) ? classOptions.value : [])

const { canPickClass } = useWorkspaceClassSync(className)
watch(semesterLabel, next => { if (!term.value) term.value = next })

const workspace = computed(() => buildCourseWorkspace({
  courses: store.courses,
  scores: store.scores,
  students: store.students
}))

const courseRows = computed(() => buildCourseRows(workspace.value, {
  term: term.value,
  className: className.value,
  search: search.value
}))

const summary = computed(() => buildCourseSummary(courseRows.value))

const selectedCourse = computed(() => courseRows.value.find(c => c.id === selectedId.value) || courseRows.value[0] || {})

watch(courseRows, rows => {
  if (!rows.length) { selectedId.value = ''; return }
  if (!rows.some(c => c.id === selectedId.value)) selectedId.value = rows[0].id
}, { immediate: true })
watch(
  () => route.query.course,
  id => {
    if (!id) return
    term.value = ''
    className.value = ''
    selectedId.value = String(id)
  },
  { immediate: true }
)

const detail = computed(() => buildCourseDetail(workspace.value, selectedCourse.value, { className: className.value }))

const termOptions = computed(() => [...new Set(store.courses.map(c => c.term).filter(Boolean))]
  .sort((a, b) => b.localeCompare(a, 'zh')))

const filteredRows = computed(() => {
  const q = studentSearch.value.trim().toLowerCase()
  return detail.value.rows.filter(row => {
    if (onlyIssues.value && row.status === '正常') return false
    if (!q) return true
    return `${row.name} ${row.studentNo}`.toLowerCase().includes(q)
  })
})

function selectCourse(course) { selectedId.value = course.id }
function openStudent(row) {
  if (row.id) store.openGlobalProfile(String(row.id), 'scores')
}

async function exportCourseList() {
  const ok = await confirmExport({
    scope: '课程清单',
    count: courseRows.value.length,
    sensitiveFields: [],
    masked: false
  })
  if (!ok) return
  const headers = ['课程代码', '课程名称', '学期', '覆盖班级', '学分', '考核方式', '成绩构成', '学生数', '平均分', '及格率', '待补分']
  const rows = courseRows.value.map(c => [
    c.code || '', c.name, c.term || '', c.classNames.join('、'), c.credit || '',
    c.assessmentMethod || '', c.gradeMode === 'components' ? `平时${c.usualWeight}%+期末${c.finalWeight}%` : '总分制',
    c.students, c.avg ?? '', c.passRate == null ? '' : `${c.passRate}%`, c.missing
  ])
  exportCSV('课程清单', headers, rows)
  exportXLS('课程清单', `课程清单 · ${rows.length} 门`, headers, rows)
  ElMessage.success('课程清单已导出')
}

async function exportCurrentCourse() {
  const course = selectedCourse.value
  if (!course?.id) return
  const ok = await confirmExport({
    scope: `课程成绩：${course.name}${course.term ? `（${course.term}）` : ''}`,
    count: detail.value.rows.length,
    sensitiveFields: ['平时成绩', '期末成绩', '总评'],
    masked: false
  })
  if (!ok) return
  const headers = ['学号', '姓名', '班级', '平时成绩', '期末成绩', '总评', '满分', '状态', '考试次数']
  const rows = detail.value.rows.map(r => [
    r.studentNo, r.name, r.className, r.usualScore, r.finalScore,
    r.score, r.fullScore, r.status, r.attempts
  ])
  exportCSV(course.name, headers, rows)
  exportXLS(course.name, `${course.name} · ${course.term || ''}`, headers, rows)
  ElMessage.success('课程成绩已导出')
}

function onCourseImported() {
  ElMessage.success('课程已导入')
}

function openNewCourse() {
  editingCourse.value = {
    term: term.value || store.settings?.semesterLabel || '',
    classNames: className.value ? [className.value] : []
  }
  editorOpen.value = true
}
function openEditCourse() {
  if (!selectedCourse.value?.id) return
  editingCourse.value = { ...selectedCourse.value }
  editorOpen.value = true
}

function openGradeEditor(row) {
  gradeRow.value = row
  gradeOpen.value = true
}

function scoreRecordFromRow(course, row) {
  return {
    id: `score_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    studentId: row.id || '',
    studentName: row.name,
    className: row.className,
    courseId: course.id,
    subject: course.name,
    term: course.term,
    examName: `${course.term}课程总评`,
    examType: '首考',
    date: today(),
    createdAt: today()
  }
}

function planGradeChange(course, row, input) {
  const checked = gradePatchForCourse(course, input)
  if (!checked.ok) {
    showErrors(checked.errors)
    return null
  }
  const existing = row.record || null
  if (existing) {
    const before = { ...existing }
    return {
      existing: true,
      operation: {
        type: 'update',
        collection: 'scores',
        id: existing.id,
        patch: checked.patch,
        expectedRevision: existing.revision
      },
      journal: { id: existing.id, before }
    }
  }
  const record = { ...scoreRecordFromRow(course, row), ...checked.patch }
  return {
    existing: false,
    operation: { type: 'create', collection: 'scores', record },
    journal: { id: record.id, before: null }
  }
}

function saveSingleGrade(input) {
  const course = selectedCourse.value
  const row = gradeRow.value
  if (!course?.id || !row) return
  const existing = row.record
  const change = planGradeChange(course, row, input)
  if (!change) return
  const auditExtra = {
    action: existing ? '编辑' : '录入',
    detail: `${course.name} · ${row.name} 的课程成绩`,
    undoImport: {
      kind: 'batch',
      collection: 'scores',
      journal: {
        addedIds: existing ? [] : [change.journal.id],
        updated: existing ? [change.journal] : []
      }
    }
  }
  const result = existing
    ? mutation.updateRecord({ ...change.operation, auditExtra, reason: 'course:grade-edit' })
    : mutation.createRecord({ ...change.operation, auditExtra, reason: 'course:grade-create' })
  if (!result.ok) {
    ElMessage.error(result.conflict?.message || '成绩保存失败')
    return
  }
  gradeOpen.value = false
  ElMessage.success('成绩已保存')
}

function applyBulkRows(rows) {
  const course = selectedCourse.value
  if (!course?.id) return
  const byKey = new Map()
  for (const row of detail.value.rows) {
    if (row.studentNo) byKey.set(String(row.studentNo).trim(), row)
    if (row.name) byKey.set(String(row.name).trim(), row)
  }
  const journal = { addedIds: [], updated: [] }
  const operations = []
  let written = 0
  let unmatched = 0
  for (const item of rows) {
    const row = byKey.get(String(item.identifier || '').trim())
    if (!row) { unmatched++; continue }
    const input = course.gradeMode === 'components'
      ? { usualScore: item.usualScore, finalScore: item.finalScore, scoreMode: 'auto' }
      : { score: item.score, scoreMode: 'total' }
    const existing = row.record
    const change = planGradeChange(course, row, input)
    if (!change) continue
    operations.push(change.operation)
    if (existing) journal.updated.push(change.journal)
    else journal.addedIds.push(change.journal.id)
    written++
  }
  if (!written) {
    ElMessage.warning(unmatched ? '没有匹配到学生，请检查学号或姓名' : '没有可写入的成绩')
    return
  }
  const result = mutation.applyBatch(operations, { notifyAudit: false, reason: 'course:grade-bulk' })
  if (!result.ok) {
    ElMessage.error(result.conflict?.message || '批量成绩写入失败')
    return
  }
  store.addLog({
    module: '成绩',
    action: '批量录入',
    target: course.name,
    detail: `${course.name}批量录入 ${written} 条成绩${unmatched ? `，${unmatched} 行未匹配` : ''}`,
    source: 'manual',
    operationIds: result.operationIds,
    undoImport: { kind: 'batch', collection: 'scores', journal }
  })
  bulkOpen.value = false
  ElMessage.success(`已写入 ${written} 条${unmatched ? `，${unmatched} 行未匹配` : ''}`)
}

function showErrors(errors) {
  ElMessage.warning(errors[0] || '课程信息不完整')
}

function buildRecalcChanges(course) {
  const changes = []
  for (const record of store.scores) {
    if (!record || record.courseId !== course.id || record.scoreMode === 'manual') continue
    const after = recalcAutoRecord(course, record)
    if (!after) continue
    changes.push({ id: record.id, before: { ...record }, after })
  }
  return changes
}

function saveCourseDraft(draft) {
  const checked = validateCourseDraft(draft, store.courses, draft.id || '')
  if (!checked.ok) return showErrors(checked.errors)

  if (!draft.id) {
    const record = normalizeCourse({
      ...checked.course,
      id: courseIdFor(checked.course),
      source: 'manual',
      createdAt: today(),
      updatedAt: today()
    })
    const result = mutation.createRecord({
      collection: 'courses',
      record,
      reason: 'course:create',
      auditExtra: {
        action: '新增课程',
        detail: `新增课程「${record.name}」`
      }
    })
    if (!result.ok) return ElMessage.error(result.conflict?.message || '课程新增失败')
    selectedId.value = record.id
    editorOpen.value = false
    ElMessage.success('课程已新增')
    return
  }

  const before = store.courses.find(c => c.id === draft.id)
  if (!before) return ElMessage.warning('课程已不存在，请刷新后重试')
  const next = normalizeCourse({ ...checked.course, id: before.id, updatedAt: today() })
  const impact = courseChangeImpact(before, next, { scores: store.scores, timetable: store.timetable })
  const recalcChanges = impact.weightChanged ? buildRecalcChanges(next) : []
  pendingChange.value = { type: 'update', before: { ...before }, next, recalcChanges }
  recalcAvailable.value = recalcChanges.length > 0
  recalcCount.value = recalcChanges.length
  recalcChecked.value = false
  impactTitle.value = '确认修改课程'
  impactLines.value = [
    `涉及 ${impact.students} 名学生、${impact.records} 条成绩、${impact.classes} 个班级。`,
    ...(impact.creditChanged ? [`学分将从 ${before.credit || '未填'} 调整为 ${next.credit}，GPA、排名、预警和 AI 统计会同步使用新学分。`] : []),
    ...(impact.weightChanged ? [`平时/期末占比将更新；有 ${recalcChanges.length} 条自动总评可在本次一并重算，手工修正的记录不会被覆盖。`] : []),
    ...(impact.assessmentChanged ? [`考核方式将调整为「${next.assessmentMethod}」。`] : []),
    '不会直接修改任何一条已有成绩分数。'
  ]
  editorOpen.value = false
  impactOpen.value = true
}

function applyCourseUpdate(pending) {
  const recalcChanges = (recalcChecked.value && Array.isArray(pending.recalcChanges))
    ? pending.recalcChanges
    : []
  const operations = [
    {
      type: 'update',
      collection: 'courses',
      id: pending.before.id,
      patch: pending.next,
      expectedRevision: pending.before.revision
    },
    ...recalcChanges.map(item => ({
      type: 'update',
      collection: 'scores',
      id: item.id,
      patch: item.after,
      expectedRevision: item.before.revision
    }))
  ]
  const result = mutation.applyBatch(operations, { notifyAudit: false, reason: 'course:update' })
  if (!result.ok) return false
  store.addLog({
    module: '课程',
    action: '编辑课程',
    target: pending.next.name,
    detail: `修改课程「${pending.next.name}」的学分、考核方式或成绩构成` +
      (recalcChanges.length ? `，并重算 ${recalcChanges.length} 条自动总评` : ''),
    source: 'manual',
    operationIds: result.operationIds,
    undoImport: recalcChanges.length
      ? {
          kind: 'multi',
          label: '课程权重重算',
          journals: {
            courses: { addedIds: [], updated: [{ id: pending.before.id, before: pending.before }] },
            scores: { addedIds: [], updated: recalcChanges }
          }
        }
      : {
          kind: 'batch',
          collection: 'courses',
          journal: { addedIds: [], updated: [{ id: pending.before.id, before: pending.before }] }
        }
  })
  return true
}

async function archiveSelectedCourse() {
  const course = selectedCourse.value
  if (!course?.id || course.status === 'archived') return
  const usage = courseUsage(course.id, store.scores, store.timetable)
  await ElMessageBox.confirm(
    `归档「${course.name}」？该课程仍有 ${usage.records} 条成绩，归档后不会删除成绩，可在课程列表中查看。`,
    '归档课程',
    { type: 'warning', confirmButtonText: '归档', cancelButtonText: '取消' }
  )
  const result = mutation.updateRecord({
    collection: 'courses',
    id: course.id,
    patch: { status: 'archived', updatedAt: today() },
    expectedRevision: course.revision,
    reason: 'course:archive',
    auditExtra: {
      action: '归档课程',
      detail: `归档课程「${course.name}」`,
      undoImport: {
        kind: 'batch',
        collection: 'courses',
        journal: { addedIds: [], updated: [{ id: course.id, before: { ...course } }] }
      }
    }
  })
  if (!result.ok) return ElMessage.error(result.conflict?.message || '课程归档失败')
  ElMessage.success('课程已归档')
}

async function deleteSelectedCourse() {
  const course = selectedCourse.value
  if (!course?.id) return
  const usage = courseUsage(course.id, store.scores, store.timetable)
  if (usage.records || usage.lessonRows.length) {
    ElMessage.warning('该课程仍有关联成绩或课表，不能直接删除。请先归档或合并课程。')
    return
  }
  await ElMessageBox.confirm(
    `确定删除课程「${course.name}」？可从操作日志撤销。`,
    '删除课程',
    { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
  )
  const index = store.courses.findIndex(c => c.id === course.id)
  if (index < 0) return
  const result = mutation.deleteRecord({
    collection: 'courses',
    id: course.id,
    expectedRevision: course.revision,
    reason: 'course:delete',
    auditExtra: {
      action: '删除课程',
      detail: `删除课程「${course.name}」`,
      undoDelete: { collection: 'courses', record: { ...course }, index }
    }
  })
  if (!result.ok) return ElMessage.error(result.conflict?.message || '课程删除失败')
  selectedId.value = ''
  ElMessage.success('课程已删除')
}

function previewMergeCourse(targetId) {
  const plan = buildCourseMergePlan({
    courses: store.courses,
    scores: store.scores,
    timetable: store.timetable,
    sourceId: mergeSource.value?.id,
    targetId
  })
  if (!plan.ok) return ElMessage.warning(plan.reason)
  mergeOpen.value = false
  recalcAvailable.value = false
  recalcCount.value = 0
  recalcChecked.value = false
  pendingChange.value = { type: 'merge', plan }
  impactTitle.value = '确认合并课程'
  impactLines.value = [
    `将「${plan.sourceBefore.name}」合并到「${plan.targetBefore.name}」。`,
    `将迁移 ${plan.stats.students} 名学生的 ${plan.stats.records} 条成绩，并更新 ${plan.stats.timetableRows} 条课表关联。`,
    '原课程会归档，成绩不会删除；合并可从操作日志整体撤销。'
  ]
  impactOpen.value = true
}

function applyCourseMerge(plan) {
  const operations = [
    {
      type: 'update',
      collection: 'courses',
      id: plan.sourceBefore.id,
      patch: { ...plan.sourceAfter, updatedAt: today() },
      expectedRevision: plan.sourceBefore.revision
    },
    {
      type: 'update',
      collection: 'courses',
      id: plan.targetBefore.id,
      patch: { ...plan.targetAfter, updatedAt: today() },
      expectedRevision: plan.targetBefore.revision
    },
    ...plan.changedScores.map(item => ({
      type: 'update',
      collection: 'scores',
      id: item.id,
      patch: item.after,
      expectedRevision: item.before.revision
    })),
    ...plan.changedTimetable.map(item => ({
      type: 'update',
      collection: 'timetable',
      id: item.id,
      patch: item.after,
      expectedRevision: item.before.revision
    }))
  ]
  const result = mutation.applyBatch(operations, { notifyAudit: false, reason: 'course:merge' })
  if (!result.ok) return false
  store.addLog({
    module: '课程',
    action: '合并课程',
    target: plan.sourceBefore.name,
    detail: `课程「${plan.sourceBefore.name}」合并到「${plan.targetBefore.name}」`,
    source: 'manual',
    operationIds: result.operationIds,
    undoImport: {
      kind: 'multi',
      label: '课程合并',
      journals: {
        courses: {
          addedIds: [],
          updated: [
            { id: plan.sourceBefore.id, before: plan.sourceBefore },
            { id: plan.targetBefore.id, before: plan.targetBefore }
          ]
        },
        scores: { addedIds: [], updated: plan.changedScores },
        timetable: { addedIds: [], updated: plan.changedTimetable }
      }
    }
  })
  selectedId.value = plan.targetBefore.id
  return true
}

function confirmImpact() {
  const pending = pendingChange.value
  if (!pending) return
  const ok = pending.type === 'merge'
    ? applyCourseMerge(pending.plan)
    : applyCourseUpdate(pending)
  if (!ok) return ElMessage.warning('课程已经变化，请刷新后重试')
  impactOpen.value = false
  pendingChange.value = null
  recalcAvailable.value = false
  recalcCount.value = 0
  recalcChecked.value = false
  ElMessage.success(pending.type === 'merge' ? '课程已合并' : '课程已更新')
}

async function onCourseCommand(command) {
  if (command === 'merge') {
    mergeSource.value = selectedCourse.value
    mergeOpen.value = true
    return
  }
  try {
    if (command === 'archive') await archiveSelectedCourse()
    if (command === 'delete') await deleteSelectedCourse()
  } catch (err) {
    if (err !== 'cancel' && err !== 'close') throw err
  }
}
</script>

<style scoped>
.course-view { display: flex; flex-direction: column; gap: 12px; }
.course-toolbar { display: flex; gap: 10px; flex-wrap: wrap; }
.course-summary {
  display: flex; gap: 16px; flex-wrap: wrap; padding: 9px 12px;
  border-radius: 10px; background: var(--card-2); color: var(--text-3); font-size: 12px;
}
.course-summary b { color: var(--text-1); font-weight: 650; }
.course-layout {
  display: grid; grid-template-columns: minmax(250px, 310px) minmax(0, 1fr);
  gap: 16px; align-items: start;
}
.course-layout__list {
  border: 1px solid var(--line); border-radius: 16px; padding: 10px;
  background: color-mix(in srgb, var(--card) 86%, transparent);
}
.course-layout__detail {
  min-width: 0; border: 1px solid var(--line); border-radius: 16px; padding: 16px;
  background: var(--card);
}
.course-detail__head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
.course-detail__title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.course-detail__actions { display: flex; align-items: center; gap: 2px; }
.course-detail__head h3 { margin: 0; font-size: 19px; color: var(--text-1); }
.course-detail__head p { margin: 5px 0 0; color: var(--text-3); font-size: 12px; }
.course-detail__stats { display: flex; gap: 14px; flex-wrap: wrap; font-size: 11px; color: var(--text-3); white-space: nowrap; }
.course-detail__stats b { margin-left: 3px; color: var(--text-1); font-size: 14px; }
.course-detail__filters { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin: 16px 0 10px; }
.course-detail__hint { margin-left: auto; color: var(--text-3); font-size: 11px; }
.is-danger { color: var(--danger-ink) !important; }
.is-muted { color: var(--text-mute) !important; }
@media (max-width: 980px) {
  .course-layout { grid-template-columns: 1fr; }
  .course-layout__list { max-height: 280px; overflow: auto; }
  .course-detail__head { flex-direction: column; }
}
</style>
