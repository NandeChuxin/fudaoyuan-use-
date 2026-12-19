/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<template>
  <div class="students-view">
    <PageHeader title="学生档案" />
    <ListToolbar :summary="scopedStudents.length ? '共 ' + scopedStudents.length + ' 名学生' : ''">
      <template #search>
        <SearchBox
          v-model="searchQuery"
          :placeholder="showClassColumns ? '搜索姓名/拼音/学号/班级…' : '搜索姓名/拼音/学号'"
          style="width: 100%"
        />
      </template>
      <template #actions>
        <el-popover
          v-model:visible="filterOpen"
          trigger="click"
          placement="bottom-end"
          :width="320"
        >
          <template #reference>
            <el-badge :value="studentFilterCount" :hidden="!studentFilterCount">
              <el-button
                :circle="!showClassColumns"
                :aria-label="showClassColumns
                  ? `筛选${studentFilterCount ? ` ${studentFilterCount}` : ''}`
                  : `筛选学生${studentFilterCount ? `，已启用 ${studentFilterCount} 项` : ''}`"
                title="筛选学生"
              >
                <el-icon v-if="!showClassColumns"><Filter /></el-icon>
                <template v-else>
                  筛选
                  <span v-if="studentFilterCount" class="student-filter-count">{{ studentFilterCount }}</span>
                </template>
              </el-button>
            </el-badge>
          </template>
          <div class="student-filter-popover">
            <label class="student-filter-field">
              <span>学籍状态</span>
              <el-select v-model="filterStatus" placeholder="全部状态" clearable>
                <el-option v-for="s in ENROLL_STATUS" :key="s" :label="s" :value="s" />
              </el-select>
            </label>
            <label class="student-filter-field">
              <span>关注级别</span>
              <el-select v-model="filterFocus" placeholder="全部关注" clearable>
                <el-option label="重点关注" value="any" />
                <el-option label="心理危机" value="crisis" />
                <el-option label="无关注" value="none" />
              </el-select>
            </label>
            <label class="student-filter-field">
              <span>画像标签</span>
              <el-select v-model="filterTag" placeholder="全部标签" clearable>
                <el-option v-for="t in TAG_DEFS" :key="t.key" :label="t.label" :value="t.key" />
              </el-select>
            </label>
            <div class="student-filter-popover__footer">
              <el-button link :disabled="!studentFilterCount" @click="clearStudentFilters">清除全部</el-button>
              <el-button type="primary" size="small" @click="filterOpen = false">完成</el-button>
            </div>
          </div>
        </el-popover>
        <el-button type="primary" @click="openAdd">
          <el-icon><Plus /></el-icon> 添加学生
        </el-button>
        <ImportAction ref="importActionRef" collection="students" @done="onImported" />
        <el-dropdown trigger="click" @command="onHeaderMore">
          <el-button>
            更多
            <el-icon class="el-icon--right"><ArrowDown /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="compare">{{ compareMode ? '退出对比模式' : '对比学生' }}</el-dropdown-item>
              <el-dropdown-item divided command="json">导出 JSON（完整数据）</el-dropdown-item>
              <el-dropdown-item command="csv">导出 CSV（Excel 表格）</el-dropdown-item>
              <el-dropdown-item command="xls">导出 Excel（.xls 带样式）</el-dropdown-item>
              <el-dropdown-item command="html">打印模板（可存 PDF）</el-dropdown-item>
              <el-dropdown-item command="pdf">导出 PDF（一键）</el-dropdown-item>
              <el-dropdown-item divided command="class-archive">导出班级花名册包（含照片）</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </template>
    </ListToolbar>

    <!-- 统计条 -->
    <div v-if="scopedStudents.length" class="stat-bar">
      <div class="stat-item">
        <span class="stat-value">{{ scopedStudents.length }}</span>
        <span class="stat-label">全部学生</span>
      </div>
      <div class="stat-item">
        <span class="stat-value">{{ activeCount }}</span>
        <span class="stat-label">在读</span>
      </div>
      <div class="stat-item">
        <span class="stat-value text-warn">{{ focusStudents.length }}</span>
        <span class="stat-label">重点关注</span>
      </div>
      <div class="stat-item">
        <span class="stat-value text-danger">{{ crisisStudents.length }}</span>
        <span class="stat-label">心理危机</span>
      </div>
      <!-- 班委端单班工作区不展示「班级数」这类跨班统计 -->
      <div v-if="showClassSummary" class="stat-item">
        <span class="stat-value">{{ store.classList.length }}</span>
        <span class="stat-label">班级数</span>
      </div>
    </div>

    <div v-if="scopedStudents.length" class="students-layout" :class="{ 'is-single': !canPickClass }">
      <!-- 班委端只有一个班，没有可切换的班级导航 -->
      <aside v-if="canPickClass" class="students-class-rail" aria-label="班级导航">
        <div class="students-class-rail__head">
          <span>班级</span>
          <span>{{ classCards.length }}</span>
        </div>
        <button
          class="students-class-item"
          :class="{ 'is-active': !activeClass }"
          type="button"
          @click="backToClasses"
        >
          <span class="students-class-item__dot" />
          <span class="students-class-item__name">全部学生</span>
          <span class="students-class-item__count">{{ store.students.length }}</span>
        </button>
        <button
          v-for="g in classCards"
          :key="g.className"
          class="students-class-item"
          :class="{ 'is-active': activeClass === g.className }"
          type="button"
          @click="openClass(g.className)"
        >
          <span class="students-class-item__dot" />
          <span class="students-class-item__name">{{ g.className }}</span>
          <span class="students-class-item__count">{{ g.students.length }}</span>
        </button>
      </aside>

      <section class="students-main">
        <div v-if="!singleClass" class="class-view-bar">
          <div>
            <span class="class-view-title">{{ activeClass || (singleClass ? (workspaceClass || '本班学生') : '全部学生') }}</span>
            <span class="class-view-sub">{{ filteredStudents.length }} 人 · {{ activeCount }} 人在读</span>
          </div>
        </div>

        <FilterBar
          v-if="studentFilterChips.length"
          class="student-filter-bar"
          :chips="studentFilterChips"
          @remove="removeStudentFilter"
          @clear="clearStudentFilters"
        />

        <template v-if="filteredStudents.length">
          <div class="student-list-view">
            <el-table
              :data="pagedStudents"
              row-key="id"
              class="student-list-table"
              :row-class-name="() => 'student-list-row'"
              @row-click="onStudentRowClick"
            >
              <el-table-column v-if="compareMode" width="42">
                <template #default="{ row }">
                  <el-checkbox
                    :model-value="compareSel.includes(row.id)"
                    :aria-label="`对比勾选 ${row.name}`"
                    @click.stop
                    @change="toggleComparePick(row.id)"
                  />
                </template>
              </el-table-column>
              <el-table-column label="学生" min-width="180">
                <template #default="{ row }">
                  <div class="student-list-person">
                    <AvatarChip
                      :name="row.name"
                      :gender="row.gender"
                      :photo="getStudentPhoto(row)"
                      size="default"
                      :show-info="false"
                    />
                    <div>
                      <div class="student-list-person__name">{{ row.name }}</div>
                      <div class="student-list-person__meta">{{ row.studentNo || '未填学号' }}</div>
                    </div>
                  </div>
                </template>
              </el-table-column>
              <el-table-column v-if="showClassColumns" label="班级" min-width="140">
                <template #default="{ row }">{{ classKeyOf(row) }}</template>
              </el-table-column>
              <el-table-column label="状态 / 关注" min-width="150">
                <template #default="{ row }">
                  <div class="student-list-status">
                    <StatusBadge v-if="row.status" :label="row.status" :variant="statusVariant(row.status)" size="small" />
                    <StatusBadge
                      v-if="isCrisis(row)"
                      label="心理危机"
                      variant="danger"
                      size="small"
                    />
                    <StatusBadge
                      v-else-if="getFocusLevel(row)"
                      :label="focusLevelLabel(getFocusLevel(row))"
                      variant="warning"
                      size="small"
                    />
                  </div>
                </template>
              </el-table-column>
              <el-table-column label="最近动态" min-width="220">
                <template #default="{ row }">
                  <span class="student-list-recent">{{ recentText(row) }}</span>
                </template>
              </el-table-column>
              <el-table-column width="54" align="right">
                <template #default="{ row }">
                  <div @click.stop>
                    <RowMore label="更多学生操作" @command="(cmd) => onStudentMore(cmd, row)">
                      <el-dropdown-item command="edit">编辑学生</el-dropdown-item>
                      <el-dropdown-item command="delete">删除学生</el-dropdown-item>
                    </RowMore>
                  </div>
                </template>
              </el-table-column>
            </el-table>
            <div v-if="filteredStudents.length > LIST_PAGE_SIZE" class="student-list-pager">
              <el-pagination
                v-model:current-page="listPage"
                :page-size="LIST_PAGE_SIZE"
                :total="filteredStudents.length"
                layout="prev, pager, next"
                background
                small
              />
            </div>
          </div>

        </template>

        <div v-else class="student-list-empty">
          <EmptyState v-if="!scopedStudents.length" icon="User" title="暂无学生数据"
            :guide="singleClass
              ? ['从 Excel / CSV 导入本班学生名单', '导入完成后这里会自动出现本班全部学生']
              : ['先在个人资料里填好自己的身份信息', '点下面的按钮，从 Excel / CSV 导入学生名单', '导入完成后这里会自动出现全部学生']"
          >
            <template #action>
              <el-button type="primary" size="small" @click="emptyImportOpen = true">{{ singleClass ? '导入本班学生名单' : '导入学生名单' }}</el-button>
            </template>
          </EmptyState>
          <EmptyState v-else icon="User" :title="emptyGroupTitle" :guide="emptyGroupGuide">
            <template #action>
              <el-button size="small" @click="singleClass ? clearStudentFilters() : backToClasses()">
                {{ singleClass ? '清除筛选' : '查看全部学生' }}
              </el-button>
            </template>
          </EmptyState>
        </div>
      </section>
    </div>

    <div v-else class="students-empty">
      <EmptyState
        icon="User"
        :title="singleClass ? '本班还没有学生' : '学生档案还是空的'"
        :description="singleClass
          ? '导入本班学生名单，后续成绩、考勤、谈话和班级记录都会围绕这批学生自动组织。'
          : '先导入一份学生名单，后续成绩、考勤、谈话和班级记录都会围绕这批学生自动组织。'"
      >
        <template #action>
          <el-button type="primary" @click="emptyImportOpen = true">{{ singleClass ? '导入本班学生名单' : '导入学生名单' }}</el-button>
        </template>
      </EmptyState>
    </div>

    <div v-if="compareMode" class="student-bulk-bar">
      <span class="student-bulk-bar__text">
        {{ compareSel.length ? `已选 ${compareSel.length} 名学生` : '点学生卡片勾选要对比的人' }}
      </span>
      <span class="student-bulk-bar__spacer"></span>
      <el-button size="small" @click="toggleCompareMode">退出对比</el-button>
      <el-button type="primary" size="small" :disabled="!compareSel.length" @click="goCompare">
        对比所选
      </el-button>
    </div>

    <!-- 编辑弹窗 -->
    <EditorModal
      ref="editorRef"
      :title="editingId ? '编辑学生' : '添加学生'"
      :fields="formFields"
      :model-value="formData"
      :width="'720px'"
      @submit="onSubmit"
    />

    <!-- 全息档案 -->
    <ImportDialog v-model="emptyImportOpen" collection="students" @done="onImported" />

    <StudentProfileDrawer
      v-model="profileOpen"
      :student-id="profileStudentId"
      @edit="openEdit"
    />

    <!-- 导出班级花名册包（B-3 拆进 ClassArchiveDialog，落包逻辑仍在本页 startClassArchive） -->
    <ClassArchiveDialog
      v-model="archiveOpen"
      v-model:class-value="archiveClass"
      v-model:record-keys="archiveRecordKeys"
      v-model:include-sensitive="archiveIncludeSensitive"
      :class-options="archiveClassOptions"
      :busy="archiveBusy"
      :progress="archiveProgress"
      :stage="archiveStage"
      @start="startClassArchive"
    />
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from '../stores/appStore'
import { ElMessage } from 'element-plus'
import { Filter } from '@element-plus/icons-vue'
import { normalizeStudent, normalizeGrade, normalizeNation, optionsWith } from '../utils/normalize'
import { useCrud } from '../utils/useCrud'
import { pinyinMatch } from '../utils/pinyin'
import { studentTags, studentHasTag, TAG_DEFS } from '../utils/studentTags'
import { exportCSV, exportJSON, exportXLS, exportPrintHTML, exportPrintPDF } from '../utils/exportSheets'
import { confirmExport } from '../utils/exportGuard'
import { withBusy } from '../utils/busyFeedback'
import { demoModeOn, maskDeepForDemo, maskTableForDemo } from '../ai-core/demoMask'
import { getStudentPhoto, recentDynamicsForAll } from '../utils/studentProfile'
import { syncStudentRename, detachStudent } from '../utils/studentDataHealth'
import { isPsychCrisis } from '../utils/psych'
import { customFieldsOf } from '../utils/studentCustomFields'
import { buildFirstMatchIndex, buildFlagIndex } from '../utils/studentIndex'
import { focusLevelLabel } from '../utils/focusLevel'
import { GENDER, POLITICS, GRADES, ETHNICITIES } from '../utils/constants/dict'
import { ENROLL_STATUS, HUKOU_TYPES } from '../utils/constants/status'
import SearchBox from '../components/input/SearchBox.vue'
import AvatarChip from '../components/input/AvatarChip.vue'
import StatusBadge from '../components/data-display/StatusBadge.vue'
import EmptyState from '../components/feedback/EmptyState.vue'
import EditorModal from '../components/modal/EditorModal.vue'
import StudentProfileDrawer from '../components/student/StudentProfileDrawer.vue'
import PageHeader from '../components/common/PageHeader.vue'
import ListToolbar from '../components/common/ListToolbar.vue'
import FilterBar from '../components/common/FilterBar.vue'
import ImportAction from '../components/common/ImportAction.vue'
import ImportDialog from '../components/import/ImportDialog.vue'
import ClassArchiveDialog from '../components/student/ClassArchiveDialog.vue'
import RowMore from '../components/common/RowMore.vue'
import { naturalCompare, managedClasses } from '../utils/classList'
import { useWorkspaceContext } from '../utils/workspaceContext'
import { buildClassArchive } from '../utils/classArchive'
import {
  DEFAULT_ARCHIVE_RECORD_KEYS
} from '../utils/classArchiveSheets'
import { getAppVersion, saveClassArchive } from '../utils/ebridge'

// keep-alive 的 include 按组件名匹配。`<script setup>` 虽然能从文件名推断出
// "Students"，显式写死一份更稳 —— 改名或换目录时不会静默失效。
defineOptions({ name: 'Students' })

const store = useAppStore()
const route = useRoute()
const router = useRouter()

// 批次 B：学生自定义字段（settings.studentCustomFields 的定义表）
const customFieldDefs = computed(() => customFieldsOf(store.settings))

const searchQuery = ref('')
const filterClass = ref('')
const filterStatus = ref('')
const filterFocus = ref('')
const filterTag = ref('')
const LIST_PAGE_SIZE = 50
const listPage = ref(1)
const filterOpen = ref(false)
// 单班能力：班委端隐藏班级导航与「班级数」，列表天然就是当前班（R8）
const {
  className: workspaceClass,
  setClassName: setWorkspaceClass,
  singleClass,
  canPickClass,
  showClassSummary,
  showClassColumns,
  profilePresentation
} = useWorkspaceContext()

// 导入对话框（通用组件，批次 2）：学生这一份不再单独写解析/预演/撤销那一套 ——
// 成绩、课表、心理要的是同一套，写在页面里就得抄四遍。撤销入口在对话框的结果页，
// 以及「操作日志」里那条导入记录上（两个入口走的是同一个 store.restoreImport）。
const importActionRef = ref(null)
const emptyImportOpen = ref(false)
const archiveOpen = ref(false)
const archiveClass = ref('')
const archiveIncludeSensitive = ref(false)
const archiveRecordKeys = ref([...DEFAULT_ARCHIVE_RECORD_KEYS])
const archiveBusy = ref(false)
const archiveProgress = ref(0)
const archiveStage = ref('')

const activeClass = ref('')
/**
 * 分组键：**分组与过滤必须是同一个函数**（审计 M18）。
 *
 * 原先分组用 `s.class || '未分班'`、过滤用 `s.class === filterClass.value` ——
 * 于是点「未分班」那张卡片进来的是**空列表**（没填班级的学生，`class` 是空串，
 * 永远不等于 `'未分班'`），还配着"暂无学生数据 / 导入学生名单"的空态，
 * 把"这个分组没匹配上"说成了"整个库没有学生"。两个口径各写一遍就会这样分家，
 * 所以只留一个函数。
 */
const CLASS_UNASSIGNED = '未分班'
const classKeyOf = (s) => (s && s.class) || CLASS_UNASSIGNED
const classCards = computed(() => {
  const map = new Map()
  store.students.forEach(s => {
    const c = classKeyOf(s)
    if (!map.has(c)) map.set(c, { className: c, students: [], male: 0, female: 0, focus: 0 })
    const g = map.get(c)
    g.students.push(s)
    if (s.gender === '男') g.male++
    if (s.gender === '女') g.female++
    if (getFocusLevel(s) || isCrisis(s)) g.focus++
  })
  return [...map.values()]
    // sortClasses 而不是 localeCompare：字符串排序会把「计算机10班」排在
    // 「计算机2班」前面（'1' < '2'）。
    .sort((a, b) => naturalCompare(a.className, b.className))
})
function openClass(className) {
  activeClass.value = className
  filterClass.value = className
  if (className && className !== CLASS_UNASSIGNED) setWorkspaceClass(className)
}
/** 空态主动作：还没有班级/学生时，直接打开本页导入，不再绕去设置。 */

function onImported() {
  // 导入完成后 store 已响应式更新，但页面还停在旧的班级筛选 / 搜索条件上时，
  // 新导入的名单会被那些旧条件挡在视野外，看着像「导进去了但名单还是空的」。
  // 这里回到「全部学生」视图并清掉搜索，保证刚导入的名单立刻可见。
  // （重进页面仍空白的那条路，就是 workspaceClass 被持久化、切回来又被 watch 同步回旧班 ——
  //   一并在这里清掉。）
  searchQuery.value = ''
  backToClasses()
}
function backToClasses() {
  activeClass.value = ''
  filterClass.value = ''
  setWorkspaceClass('')
}

// 顶栏切班时，学生页跟着落到那个班；清空范围时回到班级总览。
watch(workspaceClass, (className) => {
  if (className) {
    if (activeClass.value !== className) openClass(className)
    return
  }
  activeClass.value = ''
  filterClass.value = ''
}, { immediate: true })

/**
 * 当前工作区内学生。班委端先按绑定班硬隔离，再做状态/关注/搜索筛选；
 * 辅导员端在未选择具体班级时仍使用全量学生。
 */
const scopedStudents = computed(() => {
  const className = singleClass ? workspaceClass.value : filterClass.value
  return className
    ? store.students.filter(s => classKeyOf(s) === className)
    : store.students
})

/**
 * 「有学生、但这个视图里一条都没匹配上」时的空态文案（审计 M18）。
 *
 * 这时说"暂无学生数据 / 导入学生名单"是**指错方向**：名单就在库里，
 * 用户照着这句话去重新导入一次，只会把同一批数据再导一遍。
 */
const emptyGroupTitle = computed(() => (singleClass
  ? '没有符合条件的学生'
  : filterClass.value
  ? `「${filterClass.value}」里没有符合条件的学生`
  : '没有符合条件的学生'))
const emptyGroupGuide = computed(() => {
  const base = singleClass
    ? ['清掉搜索词或筛选条件再试', '学生名单还在，只是这一屏没有匹配的人']
    : filterClass.value
    ? [
        '这个分组确实还没有人，或者都被上面的搜索 / 筛选条件挡住了',
        '清掉搜索词再试，或回班级总览看看别的班'
      ]
    : ['清掉搜索词或筛选条件再试', '学生名单还在，只是这一屏没有匹配的人']
  // 2026-11-19「最后一厘米」2.1：只给搜过的人看拼音口径，别占正常空态的位置。
  if (!searchQuery.value) return base
  return [...base, '支持拼音：姓名首字母（如 zw 找张伟）或姓氏全拼（如 zhang）']
})

// 首页「我的班级」那张卡片点进来的落点：直接打开那个班的学生列表。
//
// 为什么是 watch 而不是 onActivated：本页在 keep-alive 里，从首页 push 过来时
// 组件**可能已经挂载着**（只是被缓存），那时 onActivated 跑在信号到达之前；
// 也可能是第一次挂载，那时 watch 的 immediate 这一下就是唯一的机会。
// 两种时序都接得住，所以用 immediate: true 的 watch。
watch(() => store.classFocus, (v) => {
  if (!v) return
  openClass(v.className)
  store.classFocus = null   // 消费掉：不然从别的页切回来会被再弹一次
}, { immediate: true })

// 首页空库引导条那条「③ 导入名单」按下来，落点是 `/students?import=1`。
//
// 用 query 而不是再加一个 store 信号：这是一次性的页面参数（刷新、从历史前进
// 后退也都讲得通），而 store 信号得记得手动清空，忘了就会反复弹。打开后立刻把
// 它从地址里抹掉，同一件事只发生一次。
let pendingImport = false
onMounted(() => {
  if (pendingImport) importActionRef.value?.open()
})
watch(() => route.query.import, (v) => {
  if (v !== '1') return
  pendingImport = true
  importActionRef.value?.open()
  const q = { ...route.query }
  delete q.import
  router.replace({ path: route.path, query: q })
}, { immediate: true })

// 全息档案抽屉
const profileOpen = ref(false)
const profileStudentId = ref('')

// 2.5 学生对比：对比模式 + 勾选集合 + 跳转 /compare
const compareMode = ref(false)
const compareSel = ref([])
function toggleCompareMode() {
  compareMode.value = !compareMode.value
  if (!compareMode.value) compareSel.value = []
}
function toggleComparePick(id) {
  const i = compareSel.value.indexOf(id)
  if (i >= 0) compareSel.value.splice(i, 1)
  else compareSel.value.push(id)
}
function goCompare() {
  if (!compareSel.value.length) return
  router.push({ path: '/compare', query: { ids: compareSel.value.join(',') } })
}

function onHeaderMore(cmd) {
  if (cmd === 'compare') return toggleCompareMode()
  if (cmd === 'class-archive') return openClassArchive()
  onExport(cmd)
}

const archiveClassOptions = computed(() =>
  managedClasses(store)
    .filter(c => c.className && c.className !== CLASS_UNASSIGNED)
    .filter(c => !singleClass || c.className === workspaceClass.value)
    .map(c => ({
      ...c,
      photoCount: store.students
        .filter(s => s.class === c.className)
        .filter(s => !!getStudentPhoto(s)).length
    }))
)

function openClassArchive() {
  archiveIncludeSensitive.value = false
  archiveRecordKeys.value = [...DEFAULT_ARCHIVE_RECORD_KEYS]
  archiveProgress.value = 0
  archiveStage.value = ''
  const preferred = activeClass.value || workspaceClass.value || ''
  archiveClass.value = archiveClassOptions.value.some(c => c.className === preferred)
    ? preferred
    : (archiveClassOptions.value.length === 1 ? archiveClassOptions.value[0].className : '')
  archiveOpen.value = true
}

async function startClassArchive() {
  if (!archiveClass.value || archiveBusy.value) return
  archiveBusy.value = true
  archiveProgress.value = 0
  archiveStage.value = '读取学生与照片'
  try {
    const appVersion = await getAppVersion()
    const built = await buildClassArchive({
      store,
      className: archiveClass.value,
      includeSensitive: archiveIncludeSensitive.value,
      recordKeys: archiveRecordKeys.value,
      appVersion,
      onProgress: (percent, stage) => {
        archiveProgress.value = Math.max(archiveProgress.value, Math.min(90, Number(percent) || 0))
        if (stage) archiveStage.value = stage
      }
    })
    if (!built.ok) throw new Error(built.error || '生成班级档案包失败')
    archiveProgress.value = 92
    archiveStage.value = '等待保存位置'
    const saved = await saveClassArchive({ fileName: built.fileName, entries: built.entries })
    if (saved?.canceled) {
      archiveStage.value = '已取消保存'
      return
    }
    if (!saved?.ok) throw new Error(saved?.error || '保存班级档案包失败')
    archiveProgress.value = 100
    archiveStage.value = '已导出'
    ElMessage.success(`班级档案包已保存到 ${saved.path}`)
    archiveOpen.value = false
  } catch (error) {
    archiveStage.value = '导出失败'
    ElMessage.error((error && error.message) || '导出班级档案包失败')
  } finally {
    archiveBusy.value = false
  }
}

function onStudentMore(cmd, student) {
  if (cmd === 'edit') openEdit(student)
  if (cmd === 'delete') confirmDelete(student)
}

function openProfile(student) {
  if (profilePresentation === 'page') {
    router.push(`/students/${encodeURIComponent(student.id)}`)
    return
  }
  profileStudentId.value = student.id
  profileOpen.value = true
}

function openProfileById(id) {
  const target = String(id || '').trim()
  if (!target) return
  if (profilePresentation === 'page') {
    router.push(`/students/${encodeURIComponent(target)}`)
    return
  }
  profileStudentId.value = target
  profileOpen.value = true
}

// 其他模块（宿舍管理等）点击学生姓名 → requestProfile → 此处自动打开档案
// immediate：从其他页跳转过来时组件才挂载，挂载后立即消费已存在的请求
watch(() => store.profileRequest, (req) => {
  if (req && req.id) {
    openProfileById(req.id)
    store.profileRequest = null
  }
}, { immediate: true })

// 路由 query 携带 profile=学生id（宿舍管理等跨模块跳转的确定性入口）：
// 无论组件是新挂载还是 keep-alive 激活，query 变化都会触发本 watch → 打开对应档案抽屉
watch(
  () => route.query.profile,
  (id) => {
    if (id && id !== profileStudentId.value) {
      openProfileById(id)
    }
  },
  { immediate: true }
)

// 批次一 1D：AI 结论里的「看「X班」全班」跳到本页并带 ?class=X → 直接展开那个班。
// 与 profile 那条同理：新挂载与 keep-alive 激活都要能消费（本页在 keep-alive 白名单里）。
// 消费完 replace 掉 query，否则用户手动返回班级总览后再进本页，会被那条旧 query
// 又拽进同一个班 —— 界面上表现为"我明明退出来了，又自己跳进去"。
watch(
  () => route.query.class,
  (cls) => {
    if (!cls) return
    if (String(cls) !== activeClass.value) openClass(String(cls))
    router.replace({ query: { ...route.query, class: undefined } })
  },
  { immediate: true }
)

const { editorRef, editingId, formData, openAdd, openEdit, onSubmit, confirmDelete } = useCrud(store, {
  collection: 'students',
  idPrefix: 'stu',
  touch: true,
  messages: { added: '学生已添加', updated: '学生信息已更新' },
  subject: '学生',
  describe: (s) => s.name,
  // 影响说全三件：记录留着（不连坐删除）、但会和这个学生**脱钩**、
  // 宿舍床位会被摘掉。以前只写了第一句，用户以为删完一切照旧 ——
  // 而实际发生的是"记录变无主 + 床位空出来"，两件都不是"没影响"。
  //
  // 撤销这件事也得说清是**半个**：日志里存的是学生这条记录，放得回来的只有
  // 学生本人；被 detachStudent 摘掉的关联（记录上的 studentId、宿舍成员里
  // 那个名字）不在快照里，不会自己长回来。所以这里自己把话说全，
  // 而不是让 useCrud 补那句通用的"可以在操作日志里撤销"。
  confirmText: (s) => `确定删除学生「${s.name}」吗？他的谈话、考勤、成绩等记录会保留，`
    + '但会与该学生脱钩（不再出现在他的档案里）；如果住宿舍，床位也会空出来。'
    + '在「操作日志」里可以撤销这次删除，但只能把学生本人放回来，'
    + '已经脱钩的记录不会自动重新挂上。'
    + (singleClass ? '删除只影响本班；建议先导出 .ewclass 交给辅导员再删。' : ''),
  confirmOptions: { confirmButtonText: '删除', cancelButtonText: '取消' },
  mapCreate: (draft) => normalizeStudent(draft),
  // 改名级联：学生姓名变了，所有挂在他名下的记录 studentName 一起同步
  onAfterUpdate: (record, prev) => {
    if (prev.name && record.name && prev.name !== record.name) {
      const n = syncStudentRename(store, record, prev.name)
      if (n > 0) ElMessage.success(`已同步 ${n} 条关联记录中的姓名`)
    }
  },
  // 删除级联：保留关联记录、只清除指向（记录变无主，姓名仍留作线索）。
  // 宿舍成员的姓名会被摘掉（房间是"当下住着谁"，留着只会让床位算错），
  // 所以这里单独报一句，避免用户以为床位没动。
  //
  // 措辞只说实际发生的事：这里以前写"可在「设置-数据体检」中清理"，但应用里
  // 根本没有这个页面（utils/studentDataHealth.js 里的 audit/backfill 没有任何
  // 界面入口），等于把一个不存在的去处指给用户。
  onAfterDelete: (record) => {
    const { affected, rooms } = detachStudent(store, record, { cascade: false })
    const parts = []
    if (affected > 0) parts.push(`已保留 ${affected} 条关联记录，未随学生一起删除`)
    if (rooms.length) parts.push(`已从宿舍 ${rooms.join('、')} 的成员中移除`)
    if (parts.length) ElMessage({ type: 'info', message: parts.join('；') })
  },
  // 用函数形式：family 是嵌套对象，每次「新增」都要全新副本，防止上次编辑残留
  defaults: () => {
    const base = {
      studentNo: '', name: '', gender: '', birthday: '', nation: '', idCard: '',
      class: '', major: '', department: '', grade: '',
      // ⚠️ 字段表里声明了的键，这里**一个都不能少**（审计 M20）：
      // 漏一个的表现不是报错，而是"编辑时那一栏永远是空的" —— 用户会以为自己没填过。
      graduateSchool: '',
      phone: '', email: '', qq: '',
      hometown: '', homeAddr: '', hukouLocation: '', hukouType: '',
      dormBuilding: '', dormRoom: '',
      emergencyContact: '', emergencyPhone: '', emergencyRelation: '',
      family: { count: '', members: [] },
      politicalStatus: '', status: '在读', photo: '', notes: ''
    }
    // 批次 B：自定义字段的 key 也要进表单默认值，否则新增时那一栏没初始化
    for (const f of customFieldDefs.value) base[f.key] = ''
    return base
  },
  // 老数据是下划线命名，读的时候两者都认
  pick: (s) => {
    const out = {
      studentNo: s.studentNo || '',
      name: s.name || '',
      gender: s.gender || '',
      birthday: s.birthday || '',
      nation: s.nation || '',
      idCard: s.idCard || s.id_card || '',
      class: s.class || '',
      major: s.major || '',
      department: s.department || '',
      grade: s.grade || '',
      // 老数据是下划线命名，两者都认（与上面那一串同一条约定）
      graduateSchool: s.graduateSchool || s.graduate_school || '',
      phone: s.phone || '',
      email: s.email || '',
      qq: s.qq || '',
      hometown: s.hometown || '',
      homeAddr: s.homeAddr || s.home_addr || '',
      hukouLocation: s.hukouLocation || s.hukou_location || s.householdLocation || '',
      hukouType: s.hukouType || s.hukou_type || s.householdType || '',
      dormBuilding: s.dormBuilding || s.dorm_building || '',
      dormRoom: s.dormRoom || s.dorm_room || '',
      emergencyContact: s.emergencyContact || s.emergency_contact || '',
      emergencyPhone: s.emergencyPhone || s.emergency_phone || '',
      emergencyRelation: s.emergencyRelation || s.emergency_relation || '',
      family: s.family && (s.family.members || s.family.count)
        ? { count: s.family.count ?? '', members: s.family.members || [] }
        : { count: '', members: [] },
      politicalStatus: s.politicalStatus || s.political_status || '',
      status: s.status || '在读',
      photo: getStudentPhoto(s),
      notes: s.notes || ''
    }
    // 批次 B：自定义字段的值在 customFields 里，编辑时也要能带出来
    for (const f of customFieldDefs.value) out[f.key] = (s.customFields && s.customFields[f.key]) || ''
    return out
  },
  // 批次 B：编辑时把自定义字段的 key 归位到 customFields，标准字段仍走顶层。
  // 不传这个的话，编辑保存会把 cf_… 写进学生对象的**顶层**，customFields 里还是旧值。
  mapUpdate: (data, record) => {
    const patch = { ...data }
    const cf = { ...(record.customFields || {}) }
    for (const f of customFieldDefs.value) {
      const v = patch[f.key]
      delete patch[f.key]
      if (v === '' || v == null) delete cf[f.key]
      else cf[f.key] = v
    }
    patch.customFields = cf
    return patch
  }
})

// 全局档案抽屉「编辑资料」按钮 → /students?edit=id：自动打开该学生的编辑表单，
// 保存后走 useCrud.onAfterUpdate → 改名级联同步（syncStudentRename）。
// 放在 useCrud 解构之后：openEdit 此时已就绪，immediate 首次同步触发不会踩 TDZ。
//
// ⚠️ **必须同时处理"带着 query 挂载"的那条路**（审计 M24）。
//
// `openEdit` 内部是 `editorRef.value?.open()` —— 模态框靠**子组件 ref** 打开，
// 而 `{ immediate: true }` 的 watch 在 setup 阶段就跑完了，那时子组件还没挂载、
// `editorRef.value` 是 undefined，`?.` 让整件事**静默失败**；紧接着 query 又被
// 下面的 `router.replace` 消费掉，于是再也不会补开。
//
// 什么时候会走到这条路：学生页虽然在 keep-alive 白名单里，但**本次会话还没打开过**
// 时它是新挂载的（用户从首页/成绩页打开全局档案抽屉点「编辑资料」就正是这种情形）。
// 表现是"点了编辑资料，跳到学生档案，什么都没有" —— 而列表、筛选、一切正常。
// 所以拿不到 ref 时先把 id 记下来，挂载完成后再开（见 onMounted）。
const pendingEditId = ref('')
watch(
  () => route.query.edit,
  (id) => {
    if (id) {
      const st = store.students.find(s => s.id === id)
      if (st) {
        if (editorRef.value) openEdit(st)
        else pendingEditId.value = id
      }
      // 消费掉 query，避免 keep-alive 激活或重复跳转时再次触发
      router.replace({ query: { ...route.query, edit: undefined } })
    }
  },
  { immediate: true }
)

/**
 * 学号唯一性。
 *
 * 学号是跨模块认人的依据之一（studentDataHealth、成绩/考勤的按学号匹配都用它），
 * 两条同学号的记录会让 `.find()` 永远只命中排在前面那一个 ——
 * 另一个人的成绩、考勤会被算到别人头上，而且从界面上完全看不出来。
 * 编辑时排除自己（editingId），否则改别的字段会被自己挡住。
 */
function studentNoUnique(value) {
  const no = String(value ?? '').trim()
  if (!no) return true // 必填由 required 规则管，这里不重复报
  const clash = store.students.find(s => s.id !== editingId.value && String(s.studentNo ?? '').trim() === no)
  return !clash || `学号 ${no} 已被「${clash.name || '未命名学生'}」占用`
}

/**
 * 民族 / 年级的下拉选项 = 字典 ∪ 本机数据里已经出现的值。
 *
 * 为什么不能只用字典：字典一定会过期（明年就有新的年级），而**已经存在的值
 * 必须留在选项里** —— 否则打开一个用旧写法的学生，下拉显示成空、顺手一保存
 * 就把值抹了。为什么还要允许手输（allowCreate）：转专业、预科、教工子弟
 * 这类写法字典里没有，不能因为下拉而写不进去。
 *
 * `normalize` 是选中即归一：写下「汉」当场变成「汉族」（见 EditorModal.onSelect），
 * 与 normalizeStudent 走的是同一份规则（utils/normalize/dict.js）。
 */
const nationOptions = computed(() => optionsWith(ETHNICITIES, store.students.map(s => s.nation)))
const gradeOptions = computed(() => optionsWith(GRADES, store.students.map(s => s.grade)))

const formFields = computed(() => [
  { type: 'group', label: '基本信息' },
  { key: 'photo', label: '学生照片', type: 'photo' },
  { key: 'studentNo', label: '学号', type: 'input', placeholder: '请输入学号', maxlength: 20, required: true, validator: studentNoUnique },
  { key: 'name', label: '姓名', type: 'input', placeholder: '请输入姓名', maxlength: 20, required: true },
  { key: 'gender', label: '性别', type: 'select', options: GENDER },
  { key: 'birthday', label: '出生日期', type: 'input', placeholder: 'YYYY-MM-DD' },
  { key: 'nation', label: '民族', type: 'select', options: nationOptions.value, allowCreate: true, normalize: normalizeNation, placeholder: '选择或输入民族，如：汉族' },
  { key: 'idCard', label: '身份证号', type: 'input', placeholder: '18 位身份证号', maxlength: 18 },
  { key: 'politicalStatus', label: '政治面貌', type: 'select', options: POLITICS },
  { key: 'status', label: '学籍状态', type: 'select', options: ENROLL_STATUS },
  { type: 'group', label: '学籍信息' },
  { key: 'class', label: '班级', type: 'input', placeholder: '请输入班级' },
  { key: 'major', label: '专业', type: 'input', placeholder: '请输入专业' },
  { key: 'department', label: '院系', type: 'input', placeholder: '请输入院系' },
  { key: 'graduateSchool', label: '毕业学校', type: 'input', placeholder: '请输入原毕业学校（生源高中）' },
  { key: 'grade', label: '年级', type: 'select', options: gradeOptions.value, allowCreate: true, normalize: normalizeGrade, placeholder: '选择或输入年级，如：2024级' },
  { type: 'group', label: '联系方式' },
  { key: 'phone', label: '手机号', type: 'input', placeholder: '请输入手机号', maxlength: 11 },
  { key: 'email', label: '邮箱', type: 'input', placeholder: '请输入邮箱' },
  { key: 'qq', label: 'QQ', type: 'input', placeholder: '请输入QQ号' },
  { key: 'emergencyContact', label: '紧急联系人', type: 'input', placeholder: '请输入紧急联系人姓名' },
  { key: 'emergencyRelation', label: '与本人关系', type: 'input', placeholder: '如：父亲、母亲、哥哥等' },
  { key: 'emergencyPhone', label: '紧急联系电话', type: 'input', placeholder: '请输入紧急联系电话' },
  { type: 'group', label: '家庭情况' },
  { key: 'hukouLocation', label: '户口所在地', type: 'input', placeholder: '如：河北省石家庄市长安区' },
  { key: 'hukouType', label: '户口性质', type: 'select', options: HUKOU_TYPES },
  { key: 'hometown', label: '生源地', type: 'input', placeholder: '请输入生源地' },
  { key: 'homeAddr', label: '家庭住址', type: 'input', placeholder: '请输入家庭住址' },
  { key: 'family', label: '家庭成员', type: 'family' },
  { type: 'group', label: '住宿信息' },
  { key: 'dormBuilding', label: '宿舍楼', type: 'input', placeholder: '如：1号楼' },
  { key: 'dormRoom', label: '宿舍号', type: 'input', placeholder: '如：301' },
  { type: 'group', label: '备注' },
  { key: 'notes', label: '备注', type: 'textarea', rows: 2 },
  // 批次 B：导入时批过的自定义字段，动态多出同样多个输入框。
  // key 是机器 key（cf_…），值落在 student.customFields[key]（见 useCrud 的 pick/mapUpdate）
  ...(customFieldDefs.value.length
    ? [
        { type: 'group', label: '自定义字段' },
        ...customFieldDefs.value.map(f => ({ key: f.key, label: f.label, type: 'input' }))
      ]
    : [])
])

// ===== 计算属性 =====

const activeCount = computed(() => scopedStudents.value.filter(s => s.status === '在读').length)
// 重点关注 / 心理危机统计：与首页 useDashboard 同一口径——按**姓名去重**（一个人
// 多条记录只算 1 人），且该学生仍在校名册中（studentByName 查得到）。
const markedNames = (list, keep) => {
  const names = new Set()
  for (const r of list) {
    if (!keep(r)) continue
    const n = r.studentName || r.student_name
    if (n && store.studentByName(n)) names.add(n)
  }
  return [...names]
}
const scopedStudentNames = computed(() => new Set(scopedStudents.value.map(s => s.name)))
const focusStudents = computed(() => markedNames(store.focus, f => f.level && f.level !== 'L0')
  .filter(name => scopedStudentNames.value.has(name)))
// 心理危机走共用口径（utils/psych.js）：表单写的是 riskLevel，判 level 恒为假
const crisisStudents = computed(() => markedNames(store.psych, isPsychCrisis)
  .filter(name => scopedStudentNames.value.has(name)))

// 卡片下方展示的近期动态（与档案抽屉「近期动态」同口径：带日期的各域记录，
// 倒序取前 2 条）。用 map 按姓名缓存，避免每张卡片重复聚合。
// F4：单遍分桶取每生前 2 条动态（此前对每生各跑一遍 buildStudentProfile，
// 任一数据变动都触发"学生数 × 全部集合"的全量重建），见 studentProfile.js
// U-4：聚合范围收敛到当前页（翻页只算这一页的学生，不再按全库聚合）。
const recentDynamicsMap = computed(() => recentDynamicsForAll(pagedStudents.value, store, 2))

const filteredStudents = computed(() => {
  let list = scopedStudents.value
  // 与 classCards 同一个分组键：点「未分班」进来能真的看到那些人（审计 M18）
  if (filterClass.value) list = list.filter(s => classKeyOf(s) === filterClass.value)
  if (filterStatus.value) list = list.filter(s => s.status === filterStatus.value)
  if (filterFocus.value === 'any') {
    const focusNames = new Set(store.focus.filter(f => f.level && f.level !== 'L0').map(f => f.studentName || f.student_name))
    list = list.filter(s => focusNames.has(s.name))
  } else if (filterFocus.value === 'crisis') {
    const crisisNames = new Set(store.psych.filter(isPsychCrisis).map(p => p.studentName || p.student_name))
    list = list.filter(s => crisisNames.has(s.name))
  } else if (filterFocus.value === 'none') {
    const focusNames = new Set(store.focus.filter(f => f.level && f.level !== 'L0').map(f => f.studentName || f.student_name))
    list = list.filter(s => !focusNames.has(s.name))
  }
  if (filterTag.value) {
    list = list.filter(s => studentHasTag(store, s, filterTag.value))
  }
  if (searchQuery.value) {
    const q = searchQuery.value
    list = list.filter(s =>
      (s.name || '').includes(q) ||
      (s.studentNo || '').includes(q) ||
      (showClassColumns && (s.class || '').includes(q)) ||
      (s.major || '').includes(q) ||
      pinyinMatch(q, s.name || '')
    )
  }
  return list
})

const pagedStudents = computed(() => {
  const start = (listPage.value - 1) * LIST_PAGE_SIZE
  return filteredStudents.value.slice(start, start + LIST_PAGE_SIZE)
})

const studentFilterCount = computed(() =>
  [filterStatus.value, filterFocus.value, filterTag.value].filter(Boolean).length
)

const studentFilterChips = computed(() => {
  const out = []
  if (filterStatus.value) out.push({ key: 'status', label: `状态：${filterStatus.value}` })
  if (filterFocus.value) {
    const label = {
      any: '重点关注',
      crisis: '心理危机',
      none: '无关注'
    }[filterFocus.value] || filterFocus.value
    out.push({ key: 'focus', label: `关注：${label}` })
  }
  if (filterTag.value) {
    const tag = TAG_DEFS.find(t => t.key === filterTag.value)
    out.push({ key: 'tag', label: `标签：${tag?.label || filterTag.value}` })
  }
  return out
})

function removeStudentFilter (key) {
  if (key === 'status') filterStatus.value = ''
  if (key === 'focus') filterFocus.value = ''
  if (key === 'tag') filterTag.value = ''
}

function clearStudentFilters () {
  filterStatus.value = ''
  filterFocus.value = ''
  filterTag.value = ''
}

function recentText (student) {
  const d = recentDynamics(student)[0]
  return d ? `${d.date} · ${d.sectionLabel} · ${d.title}` : '暂无近期动态'
}

function onStudentRowClick (row) {
  if (compareMode.value) toggleComparePick(row.id)
  else openProfile(row)
}

// ===== 分页 =====
// B-9：档案卡片视图已移除，只保留名单分页；筛选条件变化回到第一页。
watch([filterClass, filterStatus, filterFocus, filterTag, searchQuery], () => {
  listPage.value = 1
})
watch(() => filteredStudents.value.length, (length) => {
  const pages = Math.max(1, Math.ceil(length / LIST_PAGE_SIZE))
  if (listPage.value > pages) listPage.value = pages
})

onMounted(() => {
  // 「带着 query 挂载」的那条路要在这里补一次（见上面 watch 的说明）
  if (pendingEditId.value) {
    const st = store.students.find(s => s.id === pendingEditId.value)
    pendingEditId.value = ''
    if (st) openEdit(st)
  }
})

// ===== 辅助函数 =====
function statusVariant(status) {
  if (status === '在读') return 'success'
  if (status === '休学') return 'warning'
  if (status === '毕业') return 'info'
  if (status === '退学') return 'danger'
  return 'default'
}

// 关注等级 / 心理危机：卡片逐张问、每帧重问。索引建一次（评审 2.3c），
// 语义与原来的 find / some **逐字等价** —— 见 utils/studentIndex.js 的文件头。
const focusIndex = computed(() => buildFirstMatchIndex(store.focus, {
  idOf: r => r.studentId, nameOf: r => r.studentName
}))
const crisisIndex = computed(() => buildFlagIndex(store.psych, {
  idOf: r => r.studentId, nameOf: r => r.studentName, where: isPsychCrisis
}))

function getFocusLevel(student) {
  const f = focusIndex.value.lookup(student)
  return f?.level || ''
}

function isCrisis(student) {
  return crisisIndex.value.has(student)
}

function recentDynamics(student) {
  return recentDynamicsMap.value.get(student.name) || []
}

// ===== 操作 =====
/**
 * 打开导入对话框。
 *
 * 解析、对列、预演、落库、撤销这一整套都在 components/import/ImportDialog.vue 里
 * （数据的可用范围由 utils/dataSheets.js 的一份声明定），本页只负责"打开它"。
 * 从前这段写在页面里（`split('\n')` 手写解析 → 空白学生、Object.assign 换掉 id、
 * 稀疏名单清空字段…… 三件事各栽过一次，详见 utils/importRows.js 的文件头），
 * 而成绩/课表/心理压根没有人替它们写第二遍 —— 于是那些表只能一条一条手输。
 */

// P15：导出多样化（JSON / CSV / Excel / 打印 HTML）
async function onExport (cmd) {
  // 演示模式脱敏：离开这台机器的导出物必须与界面/报告同一套打码（见 demoMask.js）。
  const demo = demoModeOn(store.settings)
  const exportStudents = scopedStudents.value
  const ok = await confirmExport({
    scope: `学生档案（${demo ? '演示模式' : '当前筛选结果'}）`,
    count: exportStudents.length,
    sensitiveFields: ['联系电话', '紧急联系人', '家庭住址'],
    masked: demo
  })
  if (!ok) return
  if (cmd === 'json') {
    exportJSON('学生档案', demo ? maskDeepForDemo(exportStudents) : exportStudents)
    ElMessage.success('JSON 已导出')
    return
  }
  const headers = ['学号', '姓名', '性别', ...(showClassColumns ? ['班级'] : []), '专业', '状态', '关注级别', '画像标签', '宿舍', '联系电话', '紧急联系人', '家庭住址',
    ...customFieldDefs.value.map(f => f.label)]
  const rows = exportStudents.map(s => [
    s.studentNo || '', s.name || '', s.gender || '', ...(showClassColumns ? [s.class || ''] : []), s.major || '', s.status || '',
    getFocusLevel(s) ? focusLevelLabel(getFocusLevel(s)) : '',
    studentTags(store, s).map(t => t.label).join('、'),
    // 宿舍 = 楼 + 房号（normalize 后没有单独的 dorm 字段，2.3.4 修正：此前两列恒为空）
    [s.dormBuilding, s.dormRoom].filter(Boolean).join(' ') || '',
    s.phone || '', s.emergencyContact || '', s.homeAddr || '',
    ...customFieldDefs.value.map(f => (s.customFields && s.customFields[f.key]) || '')
  ])
  const exportRows = demo ? maskTableForDemo(headers, rows) : rows
  if (cmd === 'csv') {
    exportCSV('学生档案', headers, exportRows)
  } else if (cmd === 'xls') {
    exportXLS('学生档案', `学生档案（${exportStudents.length} 人）`, headers, exportRows,
     [showClassColumns
       ? `共 ${exportStudents.length} 名学生 · ${store.classList.length} 个班级`
       : `共 ${exportStudents.length} 名学生`])
  } else if (cmd === 'html') {
    exportPrintHTML('学生档案打印模板', `学生档案（${exportStudents.length} 人）`, [
         { title: '学生名册', headers, rows: exportRows }
    ])
  } else if (cmd === 'pdf') {
    const result = await withBusy(
      () => exportPrintPDF('学生档案', `学生档案（${exportStudents.length} 人）`, [
         { title: '学生名册', headers, rows: exportRows }
      ]),
      { text: '正在生成 PDF…' }
    )
    if (result && result.ok) ElMessage.success('PDF 已导出')
    else if (result && result.canceled) ElMessage.info('已取消导出')
    else ElMessage.error('PDF 导出失败：' + ((result && result.error) || '未知错误'))
    return
  }
  ElMessage.success('导出成功')
}
</script>

<style scoped>
.students-view {
  max-width: var(--content-max-wide);
  margin: 0 auto;
}

/* 页头（.page-header / .page-title / .header-actions）由 styles/tokens.css 全局提供，
   这里不再重复声明 —— 抄多份必然漂移（本页此前与全局就不一致）。 */
/* 统计条 */
.stat-bar {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 0;
  padding: 0;
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  margin-bottom: 18px;
}

.stat-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 14px 18px;
  border-left: 1px solid var(--line-2);
}
.stat-item:first-child { border-left: 0; }

.stat-value {
  font-size: 22px;
  font-weight: 650;
  color: var(--text-1);
  font-variant-numeric: tabular-nums;
}

.stat-label {
  font-size: 12px;
  color: var(--text-3);
  margin-top: 2px;
}

.text-warn { color: var(--warn-ink, #8a5d0a); }
.text-danger { color: var(--danger-ink, #b33431); }

.students-layout {
  display: grid;
  grid-template-columns: 210px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}
.students-class-rail {
  position: sticky;
  top: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--card);
}
.students-class-rail__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 8px 8px;
  color: var(--text-3);
  font-size: 12px;
  font-weight: 600;
}
.students-class-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 38px;
  padding: 7px 9px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-2);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.students-class-item:hover { background: var(--card-2); }
.students-class-item.is-active {
  border-color: var(--accent-line);
  background: var(--accent-soft);
  color: var(--accent-ink);
  font-weight: 600;
}
.students-class-item__dot {
  width: 7px;
  height: 7px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--accent);
  opacity: .72;
}
.students-class-item__name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.students-class-item__count {
  color: var(--text-3);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}
.students-main { min-width: 0; }
/* Q-1：单班端隐藏班级导航后不再保留 210px 空列 */
.students-layout.is-single { grid-template-columns: minmax(0, 1fr); }
.students-empty {
  padding: 18px 0 40px;
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--card);
}

.student-filter-bar { margin-bottom: 14px; }
.student-filter-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  margin-left: 5px;
  padding: 0 4px;
  border-radius: var(--r-pill);
  background: var(--accent-soft);
  color: var(--accent-ink);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.student-filter-popover {
  display: grid;
  gap: 12px;
}
.student-filter-field {
  display: grid;
  gap: 5px;
  color: var(--text-2);
  font-size: 12.5px;
}
.student-filter-field :deep(.el-select) { width: 100%; }
.student-filter-popover__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 4px;
  border-top: 1px solid var(--line-2);
}

/* 班级卡片视图的栅格与卡片样式于 2026-10-06 删除 —— 换成共享的 ClassGrid +
   ClassCard（components/class/），本页此前那一份与另外三个页面逐字相同。 */

.class-view-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; padding: 2px 2px 0; }
.class-view-title { font-size: 18px; font-weight: 650; color: var(--text-1); }
.class-view-sub { display: block; margin-top: 3px; font-size: 12.5px; color: var(--text-3); }

/* 名单视图：300 人规模下的默认主视图 */
.student-list-view {
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  overflow: auto;
  background: var(--card);
}
.student-list-table { width: 100%; min-width: 720px; }
.student-list-table :deep(.student-list-row) { cursor: pointer; }
.student-list-person {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.student-list-person__name {
  color: var(--text-1);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
}
.student-list-person__meta {
  color: var(--text-3);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.student-list-status {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.student-list-recent {
  display: block;
  overflow: hidden;
  color: var(--text-2);
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.student-list-pager {
  display: flex;
  justify-content: flex-end;
  padding: 12px 14px;
  border-top: 1px solid var(--line-2);
}
.student-list-empty { padding: 32px 0; }

.student-bulk-bar {
  position: sticky;
  bottom: 12px;
  z-index: 12;
  display: flex;
  align-items: center;
  gap: 10px;
  width: min(720px, calc(100% - 24px));
  margin: 16px auto 0;
  padding: 10px 14px;
  border: 1px solid var(--accent-line);
  border-radius: 999px;
  background: color-mix(in srgb, var(--card) 94%, transparent);
  box-shadow: 0 8px 28px rgba(20, 28, 45, .12);
  backdrop-filter: blur(12px);
}
.student-bulk-bar__text { font-size: 13px; color: var(--text-2); }
.student-bulk-bar__spacer { flex: 1; }


@media (max-width: 768px) {
  .stat-bar {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0;
  }
  .stat-item { padding: 12px 14px; }

  .student-bulk-bar {
    width: 100%;
    border-radius: 14px;
    flex-wrap: wrap;
  }
  .student-bulk-bar__spacer { display: none; }
  .students-layout { grid-template-columns: 1fr; }
  .students-class-rail {
    position: static;
    flex-direction: row;
    overflow-x: auto;
  }
  .students-class-rail__head { display: none; }
  .students-class-item { flex: 0 0 auto; width: auto; }
  .class-view-bar {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
