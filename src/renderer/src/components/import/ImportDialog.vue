/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<template>
  <!-- 单根：整个对话框（含 el-dialog 自己）都在这个根 div 里。
       多一个顶层节点会让宿主视图变成多根组件，<transition mode="out-in"> 一亮
       就永久空白（见 tests/singleRootViews.test.js）。 -->
  <div
    class="import-host"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent="dragActive = true"
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
  >
    <el-dialog
      :model-value="modelValue"
      :title="title"
      width="620px"
      class="import-dialog"
      :close-on-click-modal="false"
      :close-on-press-escape="!importing"
      :show-close="!importing"
      @update:model-value="v => emit('update:modelValue', v)"
      @closed="reset"
    >
      <!-- ⓪ 先把范围选好：课表这类表的文件里没有「哪个班、哪一学期」，
           得由导入的人先定下来（见 utils/importScope.js）。
           这两句话由**声明**给（sheet.scopeLead / scopeTail）—— 原先写死在这里，
           每句都是"课表"的措辞，心理摸排接进来就看着不对。 -->
      <div v-if="step === 'scope'" class="imp-step">
        <p class="imp-lead">{{ scopeLeadText }}</p>
        <div class="imp-scope">
          <div v-for="f in scopeFields" :key="f.key" class="imp-scope__row">
            <span class="imp-scope__label">{{ f.label }}</span>
            <!-- 单班工作区锁定的范围（如班委端的课表班级）：只展示当前班，不提供选择 -->
            <span v-if="scopeLockedValue(f)" class="imp-scope__locked" :title="`固定为：${scopeLabelOf(f, scopeLockedValue(f))}`">
              {{ scopeLabelOf(f, scopeLockedValue(f)) }}
            </span>
            <el-select v-else v-model="scopeValues[f.key]" filterable size="small" class="imp-scope__sel" :placeholder="`选择${f.label}`">
              <!-- 值是机器用的（课表的学期、心理的期次键 '2026-10'），
                   印出来的名由声明的 format 转（与旁边那句话、冲突提示同一份转换） -->
              <el-option v-for="v in scopeOptionsOf(f)" :key="v" :label="scopeLabelOf(f, v)" :value="v" />
            </el-select>
          </div>
        </div>
        <p v-if="scopeReady" class="imp-hint">
          覆盖范围：{{ scopeSummaryText }}。这里现在有 {{ scopeCount }} 条 —— {{ scopeTailText }}
        </p>
        <p v-else class="imp-warn">把上面{{ scopeMissingText.join('、') }}选好才能继续。</p>

        <!-- 「待摸排名单」这类**预填好的回收表**：不是空模板，先从导入对话框里
             发出去，填完再从这儿导回来 —— 一条闭环的两个口子开在同一屏上 -->
        <template v-if="rosterReady">
          <p class="imp-hint">{{ sheet.rosterNote }}</p>
          <div class="imp-file-row">
            <el-button link type="primary" @click="downloadRoster">下载{{ sheet.roster.name }}</el-button>
          </div>
        </template>
      </div>

      <!-- ① 选文件 -->
      <div v-else-if="step === 'pick'" class="imp-step">
        <p class="imp-lead">
          选一份 CSV / Excel（.xlsx、.xls），也可以把文件直接拖进来。表头写「学号」「姓名」「科目」这类常见叫法就认得出来，
          认不准的下一步可以自己改。数据只在本机处理。
        </p>
        <p v-if="classLockedTo" class="imp-hint">
          单班工作区锁定为「{{ classLockedTo }}」：空班级会归入本班，明确写了其他班级的行会在预演中跳过。
        </p>
        <div
          class="imp-drop"
          :class="{ 'is-dragging': dragActive }"
          v-activate
          aria-label="拖入或选择 CSV、Excel 文件"
          @click="chooseFile"
        >
          <span class="imp-drop__glow" aria-hidden="true"></span>
          <span class="imp-drop__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 16V4" /><path d="m8 8 4-4 4 4" />
              <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            </svg>
          </span>
          <span class="imp-drop__copy">
            <strong>{{ dragActive ? '松手，马上读取这份表' : '把文件拖到这里，或选择文件' }}</strong>
            <span>CSV / Excel（.xlsx、.xls）· 单文件</span>
          </span>
          <span class="imp-drop__chips" aria-hidden="true">
            <i>只在本机读取</i><i>自动识别表头</i><i>可预演 · 可撤销</i>
          </span>
        </div>
        <div class="imp-file-row imp-file-row--tools">
          <el-button link type="primary" @click="downloadTemplate">下载导入模板</el-button>
          <input ref="fileInput" class="imp-file" type="file" :accept="accept" @change="onFile">
        </div>
        <p v-if="gridNote" class="imp-hint">{{ gridNote }}</p>
        <p v-else-if="sheet" class="imp-hint">
          模板里一共有这些列：{{ templateColumns }}。
        </p>
      </div>

      <!-- ② 对列 -->
      <div v-else-if="step === 'map'" class="imp-step">
        <p class="imp-lead">
          从 {{ fileName }} 读了 {{ rawCount }} 行数据、{{ columns.length }} 列。下面是我们按表头猜的对应关系，
          不对的可以改；选「不导入」就把这一列丢掉。
        </p>
        <!-- 「最后一厘米」6.2：把自动匹配的成果说清楚，剩余待确认的也给出数量 -->
        <p v-if="autoMatchCount" class="imp-hint">
          已按列名自动匹配 {{ autoMatchCount }} 项{{ pendingMatchCount ? `，还有 ${pendingMatchCount} 项请确认` : '，可直接预演' }}。
        </p>
        <p v-if="classLockedTo" class="imp-hint">
          本次只会写入「{{ classLockedTo }}」；其他班级的行不会静默改班。
        </p>
        <div class="imp-map">
          <div v-for="col in columns" :key="col.idx" class="imp-map__row">
            <div class="imp-map__src" :title="col.header">
              <span class="imp-map__header">{{ col.header || '（空列名）' }}</span>
              <span v-if="col.sample" class="imp-map__sample">例如：{{ col.sample }}</span>
            </div>
            <span class="imp-map__arrow">→</span>
            <el-select
              v-model="col.field"
              filterable
              clearable
              size="small"
              placeholder="不导入"
              class="imp-map__sel"
              @change="onColumnFieldChange(col)"
            >
              <el-option v-for="f in fieldOptions" :key="f.key" :label="f.label" :value="f.key" />
            </el-select>
            <div class="imp-map__actions">
              <el-button v-if="col.field" link size="small" class="imp-map__remember" @click="remember(col)">记住</el-button>
              <el-button
                v-else-if="suggestionFor(col)"
                link
                size="small"
                type="primary"
                @click="applySuggestion(col)"
              >用「{{ suggestionFor(col).label }}」</el-button>
            </div>
            <span class="imp-map__method" :class="`is-${col.mappedBy || 'unmatched'}`">{{ methodLabel(col) }}</span>
          </div>
        </div>
        <div v-if="missingRequired.length" class="imp-precheck">
          <strong>还缺必填列：</strong>{{ missingRequired.map(f => f.label).join('、') }}。
          请把对应的原始列指向这些字段；没有它们，预演会把这些行跳过。
        </div>
        <div v-if="newFieldCandidates.length" class="imp-newfield-banner">
          <div>
            <strong>有 {{ newFieldCandidates.length }} 列应用中还没有对应字段</strong>
            <span>批准后会作为学生的自定义字段导入；不批准就不导入，也不会保存字段。</span>
          </div>
          <el-button v-if="sheet?.allowNewFields" size="small" type="primary" plain @click="openNewFieldReview">
            统一确认新字段
          </el-button>
        </div>
        <div v-if="rememberedCount" class="imp-map__remembered">
          已记住 {{ rememberedCount }} 个叫法
          <el-button link size="small" @click="clearRemembered">清除</el-button>
        </div>
        <p class="imp-hint">
          导入成功后会记住这次对上的表头，下次同一份表（或同一种叫法）自动认。
        </p>
        <div v-if="unmatched.length" class="imp-newfield-banner imp-newfield-banner--unmatched">
          <div>
            <strong>有 {{ unmatched.length }} 列的表头没认出来</strong>
            <span>{{ unmatchedColumns.map(c => describeSuggestion(c)).join('、') }}</span>
          </div>
          <el-button size="small" type="primary" plain @click="openUnknownConfirm">
            逐列确认
          </el-button>
        </div>
      </div>

      <!-- ③ 预演：会发生什么，原样报给用户 -->
      <!-- ③ 预演（B-3 拆进 ImportPreviewPane：汇总/冲突处理/前 5 行预览/跳过行） -->
      <ImportPreviewPane
        v-else-if="step === 'preview'"
        :preview="preview"
        :conflicts="conflicts"
        :conflict-choices="conflictChoices"
        :impacted-classes="impactedClasses"
        :preview-columns="previewColumns"
        :preview-rows="previewRows"
        :staged-new-field-count="stagedNewFieldCount"
        :course-plan-preview="coursePlanPreview"
        :can-import="canImport"
        :empty-hint-text="emptyHintText"
        :coverage-text="coverageText"
        :total-rows="totalRows"
        :sensitive-used="sensitiveUsed"
        @set-all-conflicts="setAllConflicts"
        @conflict-choice="setConflictChoice"
      />

      <!-- ④ 结果 + 撤销 -->
      <div v-else class="imp-step">
        <p class="imp-done">
          导入完成：新增 {{ result.added }} 条、更新 {{ result.updated }} 条<template v-if="result.skipped">，跳过 {{ result.skipped }} 行</template>。
        </p>
        <!-- 「最后一厘米」6.1：跳过原因分布直接放第一屏（逐行原因仍可导出 CSV） -->
        <p v-if="skippedBreakdown.length" class="imp-hint">
          跳过原因：{{ skippedBreakdown.join('、') }}
        </p>
        <p v-if="importRecovery?.ok" class="imp-hint">
          导入前恢复点：{{ importRecovery.path || importRecovery.dir }}
        </p>
        <p v-else-if="importRecovery?.browser && importRecovery.accepted" class="imp-warn">
          浏览器预览模式没有自动恢复点。正式使用请在桌面版完成导入。
        </p>
        <p v-if="result.skipped && result.skippedRows" class="imp-warn">
          跳过的 {{ result.skipped }} 行没有入库。按「上一步」能看到每一行的原因，
          关掉对话框后也可以在操作日志里找到这次导入。
        </p>
        <el-button v-if="result.skippedRows && result.skippedRows.length" size="small" @click="exportSkippedRows">
          导出跳过行 CSV
        </el-button>
        <p v-if="result.blank" class="imp-hint">
          另 {{ result.blank }} 行空行没有导入（什么都没填）。
        </p>
        <p v-if="result.conflicts" class="imp-hint">
          其中 {{ result.conflicts }} 行存在冲突：跳过 {{ result.conflictSkipped }} 行，其余按你的选择更新。
        </p>
        <p v-if="unmatched.length" class="imp-hint">
          有 {{ unmatched.length }} 列没有导入：{{ unmatched.join('、') }}。可回到「对列」那一步把它们指认到对应字段。
        </p>
        <p v-if="unknownConfirm.applied.length" class="imp-hint">
          按你的选择忽略了这些列（留痕，本次导入不写入它们）：{{ unknownConfirm.applied.join('、') }}。
        </p>
        <p v-if="logId" class="imp-lead">
          选错文件、表头串了列？可以整体撤销 —— 新增的会被删掉，覆盖过的会还原成导入前的样子。
        </p>
        <p v-else class="imp-warn">这次的改动没能记进操作日志，因此不提供"一键撤销"。</p>
        <div v-if="sheet && sheet.collection === 'students' && (result.added || result.updated)" class="imp-next">
          <span>下一步</span>
          <router-link to="/students">看学生名单</router-link>
          <router-link to="/ai">去问 AI</router-link>
        </div>
      </div>

      <template #footer>
        <template v-if="step === 'scope'">
          <el-button @click="close">取消</el-button>
          <el-button type="primary" :disabled="!scopeReady" @click="step = 'pick'">下一步：选文件</el-button>
        </template>
        <template v-else-if="step === 'pick' || step === 'result'">
          <!-- 有范围那一步时，「选文件」不是第一步：退得回去才改得动选错的班级/学期 -->
          <el-button v-if="step === 'pick' && scopeFields.length" @click="back">上一步</el-button>
          <el-button @click="close">{{ step === 'result' ? '完成' : '取消' }}</el-button>
        </template>
        <template v-else>
          <el-button :disabled="importing" @click="back">上一步</el-button>
          <el-button v-if="step === 'map'" type="primary" :disabled="missingRequired.length > 0" @click="goPreview">下一步</el-button>
          <el-button v-else type="primary" :loading="importing" :disabled="!canImport" @click="doImport">
            确认导入 {{ preview.added + preview.updated }} 条
          </el-button>
        </template>
        <el-button v-if="step === 'result' && logId" type="primary" plain @click="undo">撤销这次导入</el-button>
      </template>
    </el-dialog>

    <!-- 批次 B：把所有未识别列一次摆出来，逐列批准/命名；取消不落库。 -->
    <el-dialog
      v-model="newFields.open"
      title="确认新字段"
      width="560px"
      append-to-body
      :close-on-click-modal="false"
    >
      <div class="imp-newfield">
        <p class="imp-lead">
          这些列应用中还没有对应字段。只有勾选并确认后，才会新增为学生的自定义字段。
          未勾选的列不会导入，也不会保存字段定义。
        </p>
        <div class="imp-newfield__list">
          <div v-for="row in newFields.rows" :key="row.idx" class="imp-newfield__row">
            <el-checkbox v-model="row.approved">新增</el-checkbox>
            <div class="imp-newfield__src">
              <strong>{{ row.header }}</strong>
              <span v-if="row.sample">例如：{{ row.sample }}</span>
            </div>
            <el-input
              v-model="row.label"
              :disabled="!row.approved"
              placeholder="字段中文名"
              maxlength="20"
              show-word-limit
            />
          </div>
        </div>
        <p v-if="newFieldsError" class="imp-warn">{{ newFieldsError }}</p>
        <p class="imp-hint">
          同名自定义字段会复用已有定义，不重复创建。导入后可在学生编辑表单里继续维护。
        </p>
      </div>
      <template #footer>
        <el-button @click="newFields.open = false">取消</el-button>
        <el-button type="primary" :disabled="!newFieldsReady" @click="confirmNewFields">
          确认新增 {{ approvedNewFieldCount }} 个字段
        </el-button>
      </template>
    </el-dialog>

    <!-- 未识别列确认：逐列指定含义 / 对应字段 / 忽略，覆盖所有表（不只是学生自定义字段）。
         忽略的列在结果页留痕，绝不无声丢弃整列。 -->
    <el-dialog
      v-model="unknownConfirm.open"
      title="确认未识别的列"
      width="680px"
      append-to-body
      :close-on-click-modal="false"
    >
      <div class="imp-unmatched">
        <p class="imp-lead">
          这些列的表头没能自动对上已有字段。请逐列指定它对应哪个字段，或勾选「忽略」跳过；
          未确认前不会把这一列的内容写入任何正式字段。
        </p>
        <div class="imp-unmatched__list">
          <div v-for="row in unknownConfirm.rows" :key="row.idx" class="imp-unmatched__row">
            <div class="imp-unmatched__src">
              <strong>{{ row.header }}</strong>
              <span>例如：{{ row.sample || '（空）' }}</span>
              <em>推断类型：{{ row.inferredType }}</em>
            </div>
            <el-select
              v-model="row.field"
              :disabled="row.ignored"
              filterable
              clearable
              size="small"
              placeholder="对应字段"
              class="imp-unmatched__sel"
            >
              <el-option v-for="f in fieldOptions" :key="f.key" :label="f.label" :value="f.key" />
            </el-select>
            <el-checkbox v-model="row.ignored" @change="v => { if (v) row.field = '' }">忽略</el-checkbox>
          </div>
        </div>
        <p v-if="unknownConfirmRemaining" class="imp-warn">
          还有 {{ unknownConfirmRemaining }} 列既没指定字段也没勾选忽略，确认后这些列仍不会被导入。
        </p>
      </div>
      <template #footer>
        <el-button @click="unknownConfirm.open = false">取消</el-button>
        <el-button type="primary" @click="applyUnknownConfirm">应用并继续</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
/**
 * 通用导入对话框：选文件 → 对列 → 预演 → 落入 + 可撤销。
 *
 * 为什么要有这么一个通用的：批次 2 之前，全仓只有学生名单能导入，其余
 * （成绩/课表/心理摸排）只能一条一条手输。而"导入"里真正难的从来不是读文件，
 * 是**读进来之后**那三件事 —— 认不认得出一条记录、会不会把没提供的列清空、
 * 认不出的行怎么办。那三件事已经在 utils/importRows.js 里写死成一份，
 * 这里就只做界面：把"会发生什么"在按下确认之前原样摆给用户看。
 *
 * 分四步而不是一个确认框，是因为这个场景里的错误几乎都发生在"表头对不上"上：
 * 一份教务系统导出的成绩表，列名可能叫「课程名称」「成绩」「学号」——猜错一列，
 * 300 条数据就会静静地落到错误的字段里。所以猜的结果必须**先亮出来给人看**。
 *
 * ── 两条批次 4 加进来的支路 ──
 * · **范围**（`sheet.scope`）：课表的文件里没有班级与学期，必须**先选**再导
 *   （见 utils/importScope.js）。有范围的表多一步，且这一步在最前面 ——
 *   范围一旦选错，后面每一步都白算。
 * · **网格**（`sheet.gridTemplate`）：课表的模板是 7 列 × 10 节的整块网格，
 *   没有列可对，读完直接进预演（utils/scheduleGrid.js）。
 *
 * 撤销走 `store.restoreImport(logId)`：与操作日志页那个入口是**同一条**回退逻辑
 * （台账挂在日志上，落了盘），这样关掉这个页面之后仍然撤得回来。
 */
import { computed, reactive, ref, watch } from 'vue'
import { exportCSV } from '../../utils/exportSheets'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useAppStore } from '../../stores/appStore'
import { getSheet, sheetFieldOptions } from '../../utils/dataSheets'
import { readTable, mapRows } from '../../utils/importer'
import { withBusy } from '../../utils/busyFeedback'
import { confirmDanger } from '../../utils/confirmDanger'
import ImportPreviewPane from './ImportPreviewPane.vue'
import { clearAliases, matchImportHeaderDetailed, rememberAlias, userAliasesOf } from '../../utils/importAliases'
import { inferCellType } from '../../utils/importMapping'
import { customFieldsOf, stageCustomFields } from '../../utils/studentCustomFields'
import { mergeRows, planRows } from '../../utils/importRows'
import { analyzeStudentImportConflicts, resolveConflictRows } from '../../utils/studentImport'
import { logChangeTo } from '../../utils/operationLog'
import { autoMatchStats, skipReasonBreakdown } from '../../utils/importSummary'
import { getMutationService } from '../../stores/mutation'
import { createImportRecoveryPoint } from '../../utils/importRecovery'
import { uid } from '../../utils/dates'
import { downloadSheetRoster, downloadSheetTemplate } from '../../utils/sheetDownload'
import { asScheduleGrid, parseScheduleGrid } from '../../utils/scheduleGrid'
import { asScoreWide, parseScoreWide, examMetaFromFileName } from '../../utils/scoreWide'
import { matchTerm } from '../../utils/term'
import {
  applyScope, countInScope, scopeLabel, scopeMatcher, scopeMissing, scopeOptions, scopeSummary
} from '../../utils/importScope'
import { lockRowsToClass } from '../../utils/importClassScope'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  /** 要导入哪张表（dataSheets 的 collection，如 'students' / 'scores'） */
  collection: { type: String, required: true }
})
const emit = defineEmits(['update:modelValue', 'done'])

const store = useAppStore()
const mutation = getMutationService(store)
const sheet = computed(() => getSheet(props.collection))
const title = computed(() => `导入${sheet.value ? sheet.value.label : ''}`)
const accept = '.csv,.xlsx,.xls,.json'
const newFields = reactive({
  open: false,
  rows: [],
  stagedSettings: null,
  createdKeys: [],
  error: ''
})
/**
 * 「未识别列确认」：导入前把**没被自动认出来**的列一次摆出来，逐列让用户
 * 指定「对应到哪个字段」或「忽略」。忽略的列会留痕（结果页明说被忽略、
 * 操作日志记下这次导入跳过了哪些列），绝不静默丢弃。
 * 与 newFields 那条分开：newFields 只服务学生自定义字段审批，这里覆盖**所有表**
 * 认不出的列 —— 复用同一套 fieldOptions，不另写第二份字段字典。
 */
const unknownConfirm = reactive({
  open: false,
  rows: [],   // [{ idx, header, sample, inferredType, field, ignored }]
  applied: [] // 本次确认后按「忽略」处理的表头（留痕用）
})
const fieldOptions = computed(() => {
  const base = sheet.value ? sheetFieldOptions(sheet.value) : []
  // 学生这张表：用户批过的自定义字段也要能选 —— 否则同一份自定义字段换个表头
  // 写法（「特长」→「才艺」）就再也对不上已有的字段了。
  if (!sheet.value?.allowNewFields) return base
  return [...base, ...customFieldsOf(newFields.stagedSettings || store.settings).map(f => ({ key: f.key, label: f.label }))]
})
const templateColumns = computed(() => {
  const s = sheet.value
  if (!s) return ''
  return [...(s.template || []), ...(s.templateSensitive || [])].map(f => f.label).join('、')
})
/** 这张表里"敏感"的那几列（声明里就是单独一份，不用另抄） */
const sensitiveKeys = computed(() => new Set((sheet.value?.exportSensitive || []).map(f => f.key)))
/** 网格模板那张表的填法说明（课表用；没有网格的表是空的） */
const gridNote = computed(() => sheet.value?.gridNote || '')

/** 这次导入覆盖哪一块（只有声明了 scope 的表才有，见 utils/importScope.js） */
const scopeFields = computed(() => sheet.value?.scope || [])
const classLockedTo = computed(() => {
  const fn = sheet.value?.classLockedTo
  return typeof fn === 'function' ? String(fn(store) || '').trim() : ''
})
const scopeValues = reactive({})
const optionsByKey = computed(() => scopeOptions(scopeFields.value, store))
const scopeMissingText = computed(() => scopeMissing(scopeFields.value, scopeValues))
const scopeReady = computed(() => scopeFields.value.length > 0 && !scopeMissingText.value.length)
const scopeSummaryText = computed(() => scopeSummary(scopeFields.value, scopeValues, store))
/** 范围那一步的两句话：跟着表走（课表与心理摸排的措辞不一样），见声明里的 scopeLead / scopeTail */
const scopeLeadText = computed(() => sheet.value?.scopeLead
  || `先定下这次导的是哪一块：${sheet.value ? sheet.value.label : ''}的文件里没有这几列，它们由你在这里选。`)
const scopeTailText = computed(() => sheet.value?.scopeTail
  || '对得上的会被这次导入替换（导错了可以整体撤销）。')
/** 下拉里印出来的名：值与显示分开（课表的学期同名，心理的 '2026-10' → 「2026年10月」） */
function scopeLabelOf(f, v) {
  return scopeLabel(f, v, store)
}
/** 「待摸排名单」那条支路：要有名单声明、且这一期已经选好了（名单按期算） */
const rosterReady = computed(() => !!sheet.value?.roster && scopeReady.value)
/** 允许动到的老记录：课表靠它把"别班、别学期"的课挡在本次导入之外 */
const inScope = computed(() => (scopeFields.value.length
  ? scopeMatcher(scopeFields.value, scopeValues, store)
  : null))
const scopeCount = computed(() => countInScope(target(), scopeFields.value, scopeValues, store))

const step = ref(scopeFields.value.length ? 'scope' : 'pick')
const fileName = ref('')
// O-4：拖放导入（拖过时高亮、放下即读表）。
const dragActive = ref(false)
let dragDepth = 0
const fileInput = ref(null)

function onDragEnter() {
  dragDepth += 1
  dragActive.value = true
}

function onDragLeave() {
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) dragActive.value = false
}
const table = ref({ headers: [], rows: [], lines: [] })
const objects = ref(null)          // JSON 那条路：本身就是记录数组，没有表头可对
const grid = ref(null)             // 网格那条路：7 列 × 10 节的整块课表（课表模板的形状）
const wide = ref(null)             // 宽表那条路：成绩汇总表（一行一学生、多门课各占一列）
// [{ idx, header, field, sample, mappedBy, autoField, suggestedField, suggestedLabel }]
const columns = reactive([])
const result = ref({ added: 0, updated: 0, skipped: 0, skippedRows: [] })

// 「最后一厘米」6.2：把自动匹配的成果摆在第一步，用户不用逐行看小标签数数。
const matchStats = computed(() => autoMatchStats(columns))
const autoMatchCount = computed(() => matchStats.value.auto)
const pendingMatchCount = computed(() => matchStats.value.pending)
// 「最后一厘米」6.1：结果页顶部直接给跳过原因分布（想逐行看仍可导出 CSV）。
const skippedBreakdown = computed(() => skipReasonBreakdown(result.value.skippedRows))
const logId = ref('')
const conflictChoices = reactive({})
const importing = ref(false)
const importRecovery = ref(null)
const pendingImportBatchId = ref('')

function scopeOptionsOf(f) {
  return optionsByKey.value[f.key] || []
}

/**
 * 范围栏被单班工作区锁定时的值（班委端课表班级 = 绑定班）。
 * 声明里 `lockedTo(store)` 返回空串 = 不锁定（辅导员端照旧手选）。
 */
function scopeLockedValue(f) {
  if (!f || typeof f.lockedTo !== 'function') return ''
  return String(f.lockedTo(store) || '')
}

/** 范围里那些"有默认值"的栏（学期的默认是设置里的当前学期）：没选过就填上 */
function fillScopeDefaults() {
  for (const f of scopeFields.value) {
    const locked = scopeLockedValue(f)
    if (locked) {
      scopeValues[f.key] = locked
      continue
    }
    if (String(scopeValues[f.key] ?? '').trim()) continue
    scopeValues[f.key] = typeof f.default === 'function' ? (f.default(store) || '') : ''
  }
}

const rawCount = computed(() => {
  if (objects.value) return objects.value.length
  if (grid.value) return (grid.value.rows || []).length
  if (wide.value) return (wide.value.rows || []).length
  return table.value.rows.length
})
const unmatchedColumns = computed(() =>
  columns.filter(c => !c.field && String(c.header || '').trim())
)
const unmatched = computed(() => unmatchedColumns.value.map(c => c.header))
const newFieldCandidates = computed(() =>
  sheet.value?.allowNewFields ? unmatchedColumns.value : []
)
const approvedNewFieldRows = computed(() => newFields.rows.filter(r => r.approved))
const approvedNewFieldCount = computed(() => approvedNewFieldRows.value.length)
const newFieldsError = computed(() => {
  const rows = approvedNewFieldRows.value
  if (!rows.length) return ''
  if (rows.some(r => !String(r.label || '').trim())) return '每个要新增的字段都要填写中文名'
  const labels = rows.map(r => String(r.label || '').trim())
  if (new Set(labels).size !== labels.length) return '两个待新增字段不能使用同一个中文名'
  return ''
})
const newFieldsReady = computed(() =>
  approvedNewFieldCount.value > 0 && !newFieldsError.value
)
const stagedNewFieldCount = computed(() => newFields.createdKeys.length)
/**
 * 这份文件实际会落到哪些班。只用于确认前的“影响摘要”，不进入合并逻辑。
 * 没有班级列的表（如纯成绩名单）就是空数组，界面不显示这一项。
 */
const impactedClasses = computed(() => {
  const set = new Set()
  for (const row of resolved.value.rows || []) {
    const name = String(row?.class || row?.className || '').trim()
    if (name) set.add(name)
  }
  return [...set]
})
const keyHint = computed(() => {
  const s = sheet.value
  if (!s) return '学号或姓名'
  return (s.key || []).map(k => {
    const hit = (s.template || []).find(f => f.key === k)
    return hit ? hit.label.replace(/【[^】]*】/g, '') : k
  }).join(' / ')
})
const sensitiveUsed = computed(() => {
  const used = new Set(columns.filter(c => c.field).map(c => c.field))
  return fieldOptions.value.filter(f => used.has(f.key) && sensitiveKeys.value.has(f.key)).map(f => f.label)
})
/** 本表已经记住多少个叫法（对列那一步的脚注用） */
const rememberedCount = computed(() => {
  const user = userAliasesOf(store.settings, props.collection)
  return Object.values(user).reduce((n, list) => n + list.length, 0)
})

/** 一列在前几行里的样例值。只做展示，不参与导入。 */
function sampleForColumn(t, idx) {
  for (const row of (t?.rows || []).slice(0, 8)) {
    const value = String(row?.[idx] ?? '').trim()
    if (value) return value.length > 28 ? value.slice(0, 28) + '…' : value
  }
  return ''
}

/** 这一列当前是怎么被认出来的（给映射行右侧的小标签）。 */
function methodLabel(col) {
  if (!col?.field) return col?.suggestedField ? '待确认建议' : '未识别'
  if (col.mappedBy === 'remembered') return '记住的叫法'
  if (col.mappedBy === 'exact') return '精确匹配'
  if (col.mappedBy === 'contains') return '常用叫法'
  if (col.mappedBy === 'suggested-accepted') return '已确认建议'
  if (col.mappedBy === 'custom-new') return '本次新字段'
  if (String(col.field).startsWith('cf_')) return '自定义字段'
  return '手动指定'
}

/** 未识别列的一个可点建议；被别的列占用后就不再提示。 */
function suggestionFor(col) {
  const field = String(col?.suggestedField || '')
  if (!field || col.field) return null
  const used = new Set(columns.map(c => c.field).filter(Boolean))
  if (used.has(field)) return null
  return { field, label: col.suggestedLabel || field }
}

function describeSuggestion(col) {
  const s = suggestionFor(col)
  return s ? `${col.header}（大概是「${s.label}」？）` : col.header
}

/** 打开「未识别列确认」：把当前还没对上字段的列快照进弹窗，逐列处理。 */
function openUnknownConfirm() {
  unknownConfirm.rows = unmatchedColumns.value.map(c => ({
    idx: Number(c.idx),
    header: String(c.header || '').trim(),
    sample: String(c.sample || ''),
    inferredType: inferCellType(c.sample),
    field: '',
    ignored: !c.suggestedField
  }))
  unknownConfirm.open = true
}

/** 应用用户对未识别列的逐列决定：指定字段的写回 columns，忽略的留痕。 */
function applyUnknownConfirm() {
  const byIdx = new Map(columns.map(c => [Number(c.idx), c]))
  for (const row of unknownConfirm.rows) {
    const col = byIdx.get(Number(row.idx))
    if (!col) continue
    if (row.ignored) {
      col.field = ''
      col.mappedBy = ''
      if (!unknownConfirm.applied.includes(row.header)) unknownConfirm.applied.push(row.header)
    } else if (row.field) {
      col.field = row.field
      col.mappedBy = col.suggestedField && col.suggestedField === row.field ? 'suggested-accepted' : 'manual'
    }
  }
  unknownConfirm.open = false
}

/** 本次确认后还剩多少列没对上（空 = 可以放心预演）。 */
const unknownConfirmRemaining = computed(() =>
  unknownConfirm.rows.filter(r => !r.ignored && !r.field).length
)

/** 用户手动改了下拉：记录来源，下一次渲染就能显示“手动指定/已确认建议”。 */
function onColumnFieldChange(col) {
  if (!col) return
  if (!col.field) {
    col.mappedBy = ''
    return
  }
  if (col.autoField && col.field === col.autoField) {
    col.mappedBy = col.autoMethod || 'exact'
    return
  }
  if (col.suggestedField && col.field === col.suggestedField) {
    col.mappedBy = 'suggested-accepted'
    return
  }
  col.mappedBy = String(col.field).startsWith('cf_') ? 'custom-new' : 'manual'
}

function applySuggestion(col) {
  const s = suggestionFor(col)
  if (!s) return
  col.field = s.field
  col.mappedBy = 'suggested-accepted'
}

/**
 * 一份文件切出来的行：四条路各切各的，出口是同一个形状 `{ rows, lines, errors }`。
 *   · JSON —— 本身就是记录数组（导出留底那种）
 *   · 网格 —— 课表模板的形状（utils/scheduleGrid.js），顺带把它报的错带出来
 *   · 宽表 —— 成绩汇总表（utils/scoreWide.js），一行转成多行"谁 + 科 + 分"
 *   · 长表 —— 按列映射切（对列那一步改一列，这里跟着变）
 */
const parsed = computed(() => {
  if (objects.value) return { rows: objects.value, lines: [], errors: [] }
  if (grid.value) return parseScheduleGrid(grid.value, scopeValues)
  if (wide.value) return parseScoreWide(wide.value, { examName: wide.value.examName, term: wide.value.term })
  return { ...mapRows(columns.map(c => c.field), table.value), errors: [] }
})

/**
 * 再把「本次导入的范围」注进每一行（课表靠它才有班级与学期）。
 * 文件里自己写了这两列、却与本次选的不一致的行，在这里被报出来并丢掉 —— 见
 * utils/importScope.js 里那段"为什么不让任何一方说了算"。
 */
const missingRequired = computed(() => {
  if (!sheet.value || !Array.isArray(sheet.value.fields)) return []
  const mappedKeys = new Set(columns.map(c => c.field).filter(f => f && !String(f).startsWith('cf_')))
  return sheet.value.fields.filter(f => f.required && !mappedKeys.has(f.key))
})

const mapped = computed(() => {
  const { rows, lines, errors } = parsed.value
  const scoped = applyScope(rows, lines, scopeFields.value, scopeValues, store)
  const locked = classLockedTo.value
    ? lockRowsToClass(scoped.rows, scoped.lines, classLockedTo.value)
    : { rows: scoped.rows, lines: scoped.lines, errors: [] }
  return {
    rows: locked.rows,
    lines: locked.lines,
    errors: [...(errors || []), ...scoped.errors, ...locked.errors]
  }
})

/**
 * 学生名单的冲突只在预演里出现；其他表沿用原来的"更新即覆盖"语义。
 * 默认选择「跳过」——用户没逐条确认的冲突行不该静默覆盖现有学生。
 */
const conflicts = computed(() => (props.collection === 'students'
  ? analyzeStudentImportConflicts(store.students, mapped.value.rows, { lines: mapped.value.lines })
  : []))
watch(conflicts, list => {
  const keys = new Set((list || []).map(c => c.key))
  for (const key of Object.keys(conflictChoices)) {
    if (!keys.has(key)) delete conflictChoices[key]
  }
  for (const c of list || []) {
    if (!(c.key in conflictChoices)) conflictChoices[c.key] = 'skip'
  }
}, { immediate: true })

const resolved = computed(() =>
  resolveConflictRows(mapped.value.rows, mapped.value.lines, conflicts.value, conflictChoices)
)

/**
 * 预演是**算出来的**，不是点"下一步"时缓存的一份快照：
 * 用户在冲突列表里改一条选择，上面的新增/更新/跳过数字要立刻跟着变。
 * 与真跑共用 mergeRows，只差 dryRun / journal 两个开关。
 */
const preview = computed(() => {
  const resolvedRows = resolved.value
  const stat = mergeRows(target(), resolvedRows.rows, {
    sheet: sheet.value,
    students: store.students,
    settings: store.settings,
    dryRun: true,
    detail: true,
    lines: resolvedRows.lines,
    inScope: inScope.value
  })
  addParseErrors(stat, mapped.value.errors)
  stat.conflicts = conflicts.value.length
  stat.conflictSkipped = resolvedRows.skipped.length
  if (resolvedRows.skipped.length) {
    stat.skipped += resolvedRows.skipped.length
    stat.skippedRows = [
      ...resolvedRows.skipped.map(c => ({ line: c.line, reason: c.reason })),
      ...(stat.skippedRows || [])
    ]
  }
  return stat
})

const coursePlanPreview = computed(() => {
  if (props.collection !== 'scores' || typeof sheet.value?.prepare !== 'function') return null
  return sheet.value.prepare(resolved.value.rows, { store })
})

/**
 * 预演里的“前 5 行”：
 *   · previewColumns —— 这次真正对上的列（字段 key + 中文名），按用户对列的顺序；
 *   · previewRows —— 映射后的前 5 行。只对长表有意义；网格/JSON 没有列可对。
 * 这一层只是展示，不参与 mergeRows 的任何判断。
 */
const previewColumns = computed(() => {
  if (!columns.length) return []
  const labels = new Map(fieldOptions.value.map(f => [f.key, f.label]))
  return columns
    .filter(c => c.field)
    .map(c => ({ idx: c.idx, field: c.field, label: labels.get(c.field) || c.field }))
})
const previewRows = computed(() => (resolved.value.rows || []).slice(0, 5))
const totalRows = computed(() => resolved.value.rows.length)
const canImport = computed(() => !!sheet.value && (preview.value.added > 0 || preview.value.updated > 0))

/** 一行都归档不了时说什么：网格那张表有自己的一句话（模板里本来就没有数据行） */
const emptyHintText = computed(() => sheet.value?.emptyHint
  || '这份文件里没有一行能归档。请对照「下载导入模板」的表头整理后再来 —— '
    + `至少要有${keyHint.value}。`)

/** 预演那句"会发生什么"：有范围的表要说清覆盖的是哪一块 */
const coverageText = computed(() => {
  const willWrite = preview.value.added + preview.value.updated
  const tail = '确认后会先自动备份当前数据，再记一条「导入」日志；导错了可以在操作日志里整体撤销。'
  const lockText = classLockedTo.value ? `本次锁定到「${classLockedTo.value}」。` : ''
  if (!scopeFields.value.length) return `${lockText}共 ${totalRows.value} 行。${tail}`
  // 末句不再写死「空着的格子不会导入，也不会删掉已有的课」—— 那是课表的说法。
  // 范围管的是"能覆盖谁"：范围外的记录根本不参与认人，对每张有范围的表都成立。
  return `${lockText}将导入${sheet.value.label}的 ${willWrite} 条：${scopeSummaryText.value} 现在有 `
    + `${scopeCount.value} 条，其中 ${preview.value.updated} 条会被替换、${preview.value.added} 条是新增，`
    + `其余的记录不受影响。${tail}`
})

/** 日志里那句「导的是哪一块」（只有有范围的表才有）：不写的话操作日志里
    只有"课表导入（课表.csv）"，一周后没人知道那一次动的是哪个班哪个学期 */
const scopeSuffix = computed(() => (scopeFields.value.length ? `（${scopeSummaryText.value}）` : ''))

function reset() {
  step.value = scopeFields.value.length ? 'scope' : 'pick'
  dragDepth = 0
  dragActive.value = false
  fileName.value = ''
  table.value = { headers: [], rows: [], lines: [] }
  objects.value = null
  grid.value = null
  wide.value = null
  columns.splice(0, columns.length)
  result.value = { added: 0, updated: 0, skipped: 0, skippedRows: [] }
  logId.value = ''
  importRecovery.value = null
  pendingImportBatchId.value = ''
  newFields.open = false
  newFields.rows = []
  newFields.stagedSettings = null
  newFields.createdKeys = []
  unknownConfirm.open = false
  unknownConfirm.rows = []
  unknownConfirm.applied = []
  for (const k of Object.keys(scopeValues)) delete scopeValues[k]
  fillScopeDefaults()
  if (fileInput.value) fileInput.value.value = ''
}

/** 关对话框时清干净：下一次打开不该看到上一次的文件名与统计 */
watch(() => props.modelValue, v => { if (v === false) reset() })

/**
 * 打开时也走一遍 reset —— 清干净之后"第一步"才有意义（有范围的表第一步是选范围），
 * 顺带把范围里能预填的栏填上（设置里填了当前学期，就不必再选一遍）。
 * 与上面那条拆开写：那条是"关闭时别把上一次的文件名留在屏幕上"，两件事各管各的。
 */
watch(() => props.modelValue, v => { if (v === true) reset() })

function close() {
  emit('update:modelValue', false)
}

function back() {
  if (step.value === 'preview') step.value = (objects.value || grid.value || wide.value) ? 'pick' : 'map'
  else if (step.value === 'map') step.value = 'pick'
  // 回到"选文件"再往前退一步，就是选范围那一步（只有声明了范围的表有）
  else if (step.value === 'pick' && scopeFields.value.length) step.value = 'scope'
}

function chooseFile() {
  fileInput.value?.click()
}

function downloadTemplate() {
  if (downloadSheetTemplate(sheet.value)) ElMessage.success('模板已下载')
}

/**
 * 下载「待摸排名单」：这一期**还没交**的学生，学号/姓名/班级/日期预填好。
 * 名单是现算的（声明的 roster.payload），所以要把这次选的期次一并交给它 ——
 * 不传的话算出来的是"键为空"的那一期，一个人都没有。
 */
/** 记住"这个表头 → 这个字段"，下次自动认 */
function remember(col) {
  const field = String(col?.field || '').trim()
  const header = String(col?.header || '').trim()
  if (!field || !header) return
  store.settings = rememberAlias(store.settings, props.collection, field, header)
  store.markDirty('settings')
  ElMessage.success(`已记住「${header}」这个叫法，下次自动认`)
}

/** 清掉本表所有已记住的叫法 */
function clearRemembered() {
  store.settings = clearAliases(store.settings, props.collection)
  store.markDirty('settings')
  ElMessage.success('已清除本表已记住的叫法')
}

/**
 * 把所有未识别列一次摆出来审批。
 *
 * 此时**不写 settings**：只建立一份暂存定义，让映射下拉能先选到这些 key。
 * 用户取消、关闭对话框或最终不导入，都不会留下字段定义。
 */
function openNewFieldReview() {
  newFields.rows = newFieldCandidates.value.map(c => ({
    idx: Number(c.idx),
    header: String(c.header || '').trim(),
    label: String(c.header || '').trim(),
    sample: String(c.sample || ''),
    approved: false
  }))
  newFields.open = true
}

/** 确认审批：只暂存，不落 store；真正保存发生在 doImport。 */
function confirmNewFields() {
  if (!newFieldsReady.value) return
  const labels = approvedNewFieldRows.value.map(r => String(r.label || '').trim())
  const staged = stageCustomFields(newFields.stagedSettings || store.settings, labels)
  newFields.stagedSettings = staged.settings
  newFields.createdKeys = [...new Set([...newFields.createdKeys, ...staged.createdKeys])]

  const byLabel = new Map(staged.fields.map(f => [f.label, f]))
  for (const row of approvedNewFieldRows.value) {
    const field = byLabel.get(String(row.label || '').trim())
    const col = columns.find(c => Number(c.idx) === Number(row.idx))
    if (field && col) {
      col.field = field.key
      col.mappedBy = 'custom-new'
    }
  }
  newFields.open = false
  ElMessage.success(`已暂存 ${approvedNewFieldCount.value} 个新字段，确认导入时才会保存`)
}

function downloadRoster() {
  if (downloadSheetRoster(sheet.value, store, { ...scopeValues })) {
    ElMessage.success(`${sheet.value.roster.name}已下载`)
  }
}

async function onFile(e) {
  const file = e.target.files?.[0]
  if (!file) return
  await processFile(file)
}

/** O-4：拖放导入——只收一个文件，类型交给 readTable 校验。 */
/** @param {any} e */
async function onDrop(e) {
  dragDepth = 0
  dragActive.value = false
  const file = (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) || null
  if (!file) return
  await processFile(file)
}

/** O-4：把文件读成表格并推进流程（选择框与拖放共用同一条路）。 */
/** @param {any} file */
async function processFile(file) {
  fileName.value = file.name
  let t
  try {
    t = await withBusy(() => readTable(file), { text: '正在读取表格…' })
  } catch (err) {
    ElMessage.error(err.message || '读文件失败')
    reset()
    return
  }

  // 网格只对声明了网格模板的表认（课表），认不出就照旧走列映射 —— 课表也有长表那种导法
  const shape = (t.objects || !sheet.value?.gridTemplate) ? null : asScheduleGrid(t)
  // 宽表只对声明了 wideShape 的表认（成绩），同样认不出就回落长表列映射
  const wideTable = (t.objects || shape || !sheet.value?.wideShape) ? null : asScoreWide(t)

  if (t.objects) {
    // JSON 是"已经是记录数组"（导出留底那种），没有表头可对，直接进预演
    objects.value = t.objects
    grid.value = null
    wide.value = null
    table.value = { headers: [], rows: [], lines: [] }
    columns.splice(0, columns.length)
  } else if (shape) {
    // 网格：7 列 × 10 节，没有列可对，直接进预演
    objects.value = null
    grid.value = shape
    wide.value = null
    table.value = { headers: [], rows: [], lines: [] }
    columns.splice(0, columns.length)
  } else if (wideTable) {
    // 宽表成绩：先把文件名里的考试名称 / 学期认出来，缺的让用户补，再直接进预演
    objects.value = null
    grid.value = null
    table.value = { headers: [], rows: [], lines: [] }
    columns.splice(0, columns.length)
    const completed = await completeWideMeta(fileName.value)
    if (!completed) {
      reset()
      return
    }
    wide.value = { ...wideTable, ...completed }
  } else {
    objects.value = null
    grid.value = null
    wide.value = null
    table.value = t
    columns.splice(0, columns.length)
    const used = new Set()
    ;(t.headers || []).forEach((h, idx) => {
      const match = matchImportHeaderDetailed(sheet.value, store.settings, h, { exclude: [...used] })
      if (match.field) used.add(match.field)
      columns.push({
        idx,
        header: String(h ?? ''),
        field: match.field || '',
        sample: sampleForColumn(t, idx),
        mappedBy: match.field ? match.method : '',
        autoField: match.field || '',
        autoMethod: match.field ? match.method : '',
        suggestedField: match.suggestion?.field || '',
        suggestedLabel: match.suggestion?.label || ''
      })
    })
    // 同一字段已经被前面的精确命中占用时，不再提示另一列“大概是它”。
    const occupied = new Set(columns.map(c => c.field).filter(Boolean))
    for (const col of columns) {
      if (!col.field && occupied.has(col.suggestedField)) {
        col.suggestedField = ''
        col.suggestedLabel = ''
      }
    }
  }

  if (!rawCount.value) {
    ElMessage.error('没有读出数据行，请确认文件里有表头和数据（或者换一份文件）')
    reset()
    return
  }
  if (objects.value || grid.value || wide.value) goPreview()
  else if (!columns.some(c => c.field)) {
    // 一列都没认出来：把"对列"这步交给用户自己选，而不是直接把他挡在门外
    step.value = 'map'
    ElMessage.warning('这份文件的表头一个也没认出来，请在下面手动指认每一列')
  } else step.value = 'map'
}

/**
 * 宽表成绩的考试名称 / 学期：先按文件名自动认，认不出考试名称才让用户补。
 *
 * 成绩记录的身份是「谁 + 科目 + **考试名称**」，考试名称必填；学期可从考试名称
 * 或文件名里再抠（`matchTerm`），所以只对**考试名称**这一个缺项弹窗，不重复问
 * 已经认得出的信息。
 *
 * @param {string} fileName
 * @returns {Promise<{examName: string, term: string}|null>} 用户取消返回 null
 */
async function completeWideMeta (fileName) {
  const meta = examMetaFromFileName(fileName)
  let examName = meta.examName
  let term = meta.term

  if (!examName) {
    // 文件名里认不出考试名称（比如就叫「成绩表.xlsx」）：让导入的人补一句。
    try {
      const r = await ElMessageBox.prompt(
        '这份成绩表的文件名里认不出考试名称。请填写这次考试的名称（例如「2025-2026学年第二学期期末考试」），它用于区分同一科目的不同次考试。',
        '补充考试名称',
        { confirmButtonText: '继续导入', cancelButtonText: '取消', inputValue: '' }
      )
      examName = String((r && r.value) || '').trim()
    } catch (_) {
      return null
    }
    if (!examName) {
      ElMessage.error('必须填写考试名称才能导入（成绩要区分期中 / 期末等不同次考试）')
      return null
    }
    // 学期优先从用户补填的考试名称里再抠一次（「…期末考试」常带着学期）
    term = term || matchTerm(examName)
  }

  return { examName, term }
}

/**
 * 切行阶段就废掉的那些行（网格里认不出节次的行、认不出星期的列、
 * 文件里的班级/学期与本次选的不一致的行）也要进"跳过"这个数。
 * 只算在别处、不报在这里，用户看到的数字就与真正入库的条数对不上。
 */
function exportSkippedRows() {
  const rows = (result.value.skippedRows || []).map(r => [r.line || '', r.reason || r.message || ''])
  if (!rows.length) return
  exportCSV('导入跳过行.csv', ['行号', '原因'], rows)
}

function addParseErrors(stat, errors) {
  if (!errors || !errors.length) return
  stat.skipped += errors.length
  stat.skippedRows = [...errors, ...(stat.skippedRows || [])]
}

/** 预演：真的跑一遍 dry-run，不是另算一套数字 */
function goPreview() {
  step.value = 'preview'
}

function setConflictChoice(key, value) {
  conflictChoices[key] = value === 'overwrite' ? 'overwrite' : 'skip'
}

function setAllConflicts(value) {
  const choice = value === 'overwrite' ? 'overwrite' : 'skip'
  for (const c of conflicts.value) {
    conflictChoices[c.key] = choice === 'overwrite' && c.resolvable === false ? 'skip' : choice
  }
}

function target() {
  return store[props.collection] || []
}

async function doImport() {
  if (importing.value) return
  importing.value = true
  try {
    return await runImport()
  } finally {
    importing.value = false
  }
}

/**
 * 写库前必须拿到桌面版的恢复点。浏览器预览没有这条能力，只能明确降级并让
 * 用户二次确认；桌面版失败则原地中止，现有数据一条都不动。
 */
async function ensureImportRecovery() {
  const recovery = await createImportRecoveryPoint(store)
  if (recovery.ok) {
    importRecovery.value = recovery
    return true
  }
  if (!recovery.browser) {
    await ElMessageBox.alert(
      `导入已中止，现有数据没有改变。自动备份失败：${recovery.error || '未知原因'}。`
      + '请先到「设置 → 安全与数据」检查备份目录和磁盘空间，再重新导入。',
      '未能创建导入前恢复点',
      { type: 'error', confirmButtonText: '知道了' }
    ).catch(() => {})
    return false
  }
  try {
    await ElMessageBox.confirm(
      '浏览器预览模式不能自动创建本机恢复点。正式使用时请用桌面版导入；'
      + '如果只是预览界面，可以继续，但这次导入无法从恢复点整体找回。',
      '没有自动恢复点',
      { type: 'warning', confirmButtonText: '仅在预览中继续', cancelButtonText: '取消导入' }
    )
  } catch (_) {
    return false
  }
  importRecovery.value = { ...recovery, accepted: true }
  return true
}

async function runImport() {
  const resolvedRows = resolved.value
  const rawRows = resolvedRows.rows.map((row, i) => ({ ...row, __line: resolvedRows.lines[i] }))
  const prepared = typeof sheet.value?.prepare === 'function'
    ? sheet.value.prepare(rawRows, { store })
    : { rows: rawRows, newCourses: [], errors: [] }
  if (prepared.newCourses?.length) {
    const duplicate = prepared.newCourses.find(course =>
      (store.courses || []).some(existing => existing && existing.id === course.id)
    )
    if (duplicate) {
      ElMessage.error(`课程「${duplicate.name || duplicate.id}」已存在，请刷新后重试`)
      return
    }
    try {
      await ElMessageBox.confirm(
        `这份成绩表里有 ${prepared.newCourses.length} 门课程还不在课程主数据中。确认后会先新建这些课程，并把它们标记为“待审核”。`,
        '新建课程',
        { type: 'warning', confirmButtonText: '同意并继续', cancelButtonText: '返回检查' }
      )
    } catch (_) {
      return
    }
  }
  if (!await ensureImportRecovery()) return
  // 先在纯数据副本上跑与预演同一套 mergeRows，再把差异统一交给 mutation。
  // 这一步不触碰正式集合；后面的成绩、课程等跨集合写入要么一起成功，要么一起回滚。
  const plan = planRows(target(), prepared.rows.map(({ __line, ...row }) => row), {
    collection: props.collection,
    sheet: sheet.value,
    students: store.students,
    settings: store.settings,
    journal: true,
    detail: true,
    lines: resolvedRows.lines,
    inScope: inScope.value
  })
  const stat = plan.stat
  addParseErrors(stat, mapped.value.errors)
  addParseErrors(stat, (prepared.errors || []).map(e => ({ line: e.line, message: e.message })))
  stat.conflicts = conflicts.value.length
  stat.conflictSkipped = resolvedRows.skipped.length
  if (resolvedRows.skipped.length) {
    stat.skipped += resolvedRows.skipped.length
    stat.skippedRows = [
      ...resolvedRows.skipped.map(c => ({ line: c.line, reason: c.reason })),
      ...(stat.skippedRows || [])
    ]
  }

  // 新字段定义只在真正导入时落库；只保存本次仍被列映射使用的定义。
  const usedCreatedKeys = newFields.createdKeys.filter(key =>
    columns.some(c => c.field === key)
  )
  if (stat.undo && usedCreatedKeys.length) stat.undo.customFieldsCreated = usedCreatedKeys

  const journals = {
    ...(stat.undo ? { [props.collection]: stat.undo } : {})
  }
  const operations = []
  if (prepared.newCourses?.length && stat.added + stat.updated > 0) {
    journals.courses = {
      addedIds: prepared.newCourses.map(course => course.id),
      updated: []
    }
    operations.push(...prepared.newCourses.map(record => ({
      type: 'create',
      collection: 'courses',
      record
    })))
  }
  operations.push(...plan.operations)

  const batchId = pendingImportBatchId.value || uid('import-batch')
  pendingImportBatchId.value = batchId
  const batchOperations = operations.map((operation, index) => ({
    ...operation,
    operationId: `${batchId}:${index + 1}`
  }))
  if (!batchOperations.length) {
    ElMessage.error('没有生成可执行的导入变更，现有数据没有改变')
    return
  }
  const applied = mutation.applyBatch(batchOperations, {
    batchId,
    reason: `import:${props.collection}`,
    notifyAudit: false,
    batchJournal: {
      kind: 'import',
      label: `${sheet.value.label}导入`,
      journals
    }
  })
  if (!applied.ok) {
    ElMessage.error(applied.conflict?.message || '导入失败，现有数据没有改变')
    return
  }

  // 数据批次确认成功后才保存字段定义；批次失败时设置页也不应出现新字段。
  if (newFields.stagedSettings) {
    const keptDefinitions = customFieldsOf(newFields.stagedSettings).filter(f =>
      !newFields.createdKeys.includes(f.key) || usedCreatedKeys.includes(f.key)
    )
    store.settings = {
      ...store.settings,
      studentCustomFields: keptDefinitions
    }
    store.markDirty('settings')
  }
  rememberMappedColumns()

  const summary = `新增 ${stat.added} 条，更新 ${stat.updated} 条`
    + (stat.skipped ? `，跳过 ${stat.skipped} 行` : '')
    + (stat.conflicts ? `（其中冲突 ${stat.conflicts} 行）` : '')
  // 台账挂在日志上而不是只放在这个对话框的内存里：导错了往往当场看不出来
  // （翻完名单才发觉），那时对话框早关了。落盘的日志让"操作日志"里也撤得动。
  const log = logChangeTo(store, {
    collection: props.collection,
    action: '导入',
    count: stat.added + stat.updated,
    source: 'import',
    detail: `${sheet.value.label}导入（${fileName.value}）${scopeSuffix.value}：${summary}`,
    extra: {
      importBatchId: batchId,
      batchOperationIds: applied.operationIds,
      undoImport: prepared.newCourses?.length
        ? { kind: 'multi', label: '成绩导入', journals }
        : { collection: props.collection, journal: stat.undo }
    }
  })

  result.value = stat
  logId.value = (log && log.id) || ''
  step.value = 'result'
  // 范围一并交给宿主页：课表页收到之后直接把视角切到刚导的那一块，
  // 否则"导入完成"关掉对话框，页面还在看别的班，看着像没导进去
  emit('done', { stat, logId: logId.value, fileName: fileName.value, scope: { ...scopeValues } })
}

/** 导入成功后把这次对上的表头记下来，下次同一份表（或同一种叫法）自动认。 */
function rememberMappedColumns() {
  let settings = store.settings
  for (const col of columns) {
    if (!col.field || !col.header) continue
    settings = rememberAlias(settings, props.collection, col.field, col.header)
  }
  if (settings !== store.settings) {
    store.settings = settings
    store.markDirty('settings')
  }
}

async function undo() {
  // U-2：撤销会删除本次导入新增的记录，先确认再动。
  const ok = await confirmDanger(
    '将撤销这次导入：删除本批新增记录、还原被修改的记录。此操作可撤销。',
    '确认撤销导入',
    { confirmButtonText: '撤销导入' }
  )
  if (!ok) return
  const r = store.restoreImport(logId.value)
  if (!r.ok) {
    ElMessage.warning(r.reason || '撤销失败')
    close()
    return
  }
  ElMessage.success(
    `已撤销这次导入：删掉新增 ${r.removed} 条、还原 ${r.restored} 条`
    + (r.customFieldsRemoved
      ? `，回收 ${r.customFieldsRemoved} 个本次新建且已无引用的字段`
      : '')
    + (r.customFieldsKept
      ? `，${r.customFieldsKept} 个字段仍有数据，已保留`
      : '')
  )
  close()
}
</script>

<style scoped>
/* 选文件：一块可拖放的入口，拖入时整块亮起 */
.imp-drop {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-6) var(--sp-5);
  text-align: center;
  border: 1px dashed var(--line-strong);
  border-radius: var(--r-lg);
  background: var(--card-2);
  cursor: pointer;
  overflow: hidden;
  transition: border-color .2s, background .2s, box-shadow .2s;
}
.imp-drop::after {
  content: "";
  position: absolute;
  inset: 0;
  background: radial-gradient(360px 120px at 88% -20%, var(--accent-soft), transparent 70%);
  opacity: .7;
  pointer-events: none;
}
.imp-drop:hover {
  border-color: var(--accent-line);
  background: var(--card);
  box-shadow: var(--sh-xs, 0 1px 2px rgba(20,32,51,.04));
}
.imp-drop.is-dragging {
  border-style: solid;
  border-color: var(--accent);
  background: var(--accent-soft);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.imp-drop:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.imp-drop__glow {
  position: absolute;
  top: -40px;
  right: 10%;
  width: 180px;
  height: 120px;
  border-radius: 50%;
  background: var(--accent-soft);
  filter: blur(28px);
  opacity: 0;
  transition: opacity .25s;
  pointer-events: none;
}
.imp-drop.is-dragging .imp-drop__glow { opacity: .9; }
.imp-drop__icon {
  position: relative;
  z-index: 1;
  flex: none;
  width: 48px;
  height: 48px;
  display: grid;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--card);
  color: var(--accent);
  box-shadow: var(--sh-xs, 0 1px 2px rgba(20,32,51,.04));
  transition: border-color .2s, transform .2s;
}
.imp-drop.is-dragging .imp-drop__icon,
.imp-drop:hover .imp-drop__icon {
  border-color: var(--accent-line);
  transform: translateY(-1px);
}
.imp-drop__copy {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  min-width: 0;
}
.imp-drop__copy strong {
  font-size: var(--fs-body);
  font-weight: var(--weight-sb);
  color: var(--text-1);
  line-height: var(--lh-tight);
}
.imp-drop__copy span {
  font-size: var(--fs-xs);
  color: var(--text-3);
  line-height: var(--lh-body);
}
.imp-drop__chips {
  position: relative;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  margin-top: var(--sp-1);
}
.imp-drop__chips i {
  font-style: normal;
  font-size: var(--fs-2xs);
  color: var(--text-3);
  padding: 3px 8px;
  border: 1px solid var(--line-2);
  border-radius: var(--r-pill);
  background: var(--card);
  white-space: nowrap;
}
.imp-file-row--tools { margin-top: calc(var(--sp-1) * -1); justify-content: center; }

/* 对话框自己不该被撑满，表格类的内容给它一点呼吸 */
.import-host :deep(.el-dialog__body) { padding-top: 8px; }
.import-host :deep(.el-dialog__footer) { padding-top: 6px; }

.imp-step { display: flex; flex-direction: column; gap: var(--sp-3); }

.imp-lead {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh-body);
  color: var(--text-2);
}
.imp-hint {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--text-mute);
  line-height: var(--lh-body);
  overflow-wrap: anywhere;
}
.imp-next {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line);
  font-size: 12px; color: var(--text-3);
}
.imp-next a { color: var(--accent); text-decoration: none; }
.imp-next a:hover { text-decoration: underline; }
.imp-warn {
  margin: 0;
  padding: var(--sp-2) var(--sp-3);
  border-radius: var(--r-sm);
  background: var(--warn-soft);
  color: var(--warn-ink);
  font-size: var(--fs-xs);
  line-height: var(--lh-body);
}
.imp-warnings {
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--warn-line);
  border-radius: var(--r-sm);
  background: var(--warn-soft);
  color: var(--warn-ink);
  font-size: var(--fs-xs);
}
.imp-warnings__title { font-weight: 600; margin-bottom: 4px; }
.imp-warnings ul { margin: 0; padding-left: 18px; line-height: var(--lh-body); }

.imp-file-row { display: flex; align-items: center; gap: var(--sp-2); }
.imp-file { display: none; }

/* 范围：先选班级与学期（课表这类文件里没有这两列的，全靠这一步） */
.imp-scope {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  padding: var(--sp-3);
  border-radius: var(--r-md);
  background: var(--bg-sunken);
}
.imp-scope__row {
  display: grid;
  grid-template-columns: 64px 1fr;
  align-items: center;
  gap: var(--sp-2);
}
.imp-scope__locked {
  min-width: 0;
  padding: 0 8px;
  font-size: var(--fs-sm);
  font-weight: 600;
  color: var(--text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.imp-scope__label {
  font-size: var(--fs-xs);
  font-weight: var(--weight-sb);
  color: var(--text-2);
}
.imp-scope__sel { width: 100%; }

/* 对列：左边原始表头、右边字段下拉 */
.imp-map {
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
  max-height: 320px;
  overflow-y: auto;
  padding-right: var(--sp-1);
}
.imp-map__row {
  display: grid;
  grid-template-columns: minmax(140px, 1fr) 18px 190px auto 86px;
  align-items: center;
  gap: var(--sp-2);
  padding: 3px 0;
}
.imp-map__src {
  display: flex;
  flex-direction: column;
  gap: 1px;
  font-size: var(--fs-xs);
  color: var(--text-1);
  font-weight: var(--weight-sb);
  overflow: hidden;
}
.imp-map__header,
.imp-map__sample { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.imp-map__sample { font-size: var(--fs-2xs); font-weight: 400; color: var(--text-mute); }
.imp-map__arrow { color: var(--text-mute); font-size: var(--fs-xs); text-align: center; }
.imp-map__sel { width: 100%; }
.imp-map__actions { display: flex; align-items: center; gap: var(--sp-1); flex-shrink: 0; }
.imp-map__remember { flex-shrink: 0; }
.imp-map__method {
  font-size: var(--fs-2xs);
  text-align: right;
  white-space: nowrap;
  color: var(--text-mute);
}
.imp-map__method.is-exact,
.imp-map__method.is-remembered,
.imp-map__method.is-contains,
.imp-map__method.is-suggested-accepted { color: var(--success-ink); }
.imp-map__method.is-suggested { color: var(--warn-ink); }
.imp-map__method.is-custom-new { color: var(--accent); }
.imp-map__remembered {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  margin-top: var(--sp-2);
  font-size: var(--fs-xs);
  color: var(--text-3);
}

/* 批次 B：新字段统一审批 */
.imp-newfield { display: flex; flex-direction: column; gap: var(--sp-3); }
.imp-precheck { margin: 10px 0; padding: 10px 12px; border-radius: var(--r-sm); background: var(--warn-soft); border: 1px solid var(--warn-line); font-size: 12px; line-height: 1.6; color: var(--text-2); }
.imp-newfield-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--accent-line);
  border-radius: var(--r-md);
  background: var(--accent-soft);
}
.imp-newfield-banner strong { display: block; font-size: var(--fs-xs); color: var(--text-1); }
.imp-newfield-banner span { display: block; margin-top: 2px; font-size: var(--fs-2xs); color: var(--text-3); }
.imp-newfield__list {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  max-height: 320px;
  overflow-y: auto;
}
.imp-newfield__row {
  display: grid;
  grid-template-columns: 66px minmax(120px, 1fr) 190px;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg-sunken);
}

/* 未识别列确认弹窗：逐列「表头 + 样例 + 推断类型 → 字段 / 忽略」 */
.imp-newfield-banner--unmatched { border-color: var(--warn-line); background: var(--warn-soft); }
.imp-newfield-banner--unmatched strong { color: var(--warn-ink); }
.imp-unmatched { display: flex; flex-direction: column; gap: var(--sp-3); }
.imp-unmatched__list {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  max-height: 320px;
  overflow-y: auto;
}
.imp-unmatched__row {
  display: grid;
  grid-template-columns: minmax(200px, 1fr) 190px 66px;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg-sunken);
}
.imp-unmatched__src { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.imp-unmatched__src strong { font-size: var(--fs-xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.imp-unmatched__src span { font-size: var(--fs-2xs); color: var(--text-mute); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.imp-unmatched__src em { font-style: normal; font-size: var(--fs-2xs); color: var(--text-3); }
.imp-unmatched__sel { width: 100%; }
.imp-newfield__src { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.imp-newfield__src strong { font-size: var(--fs-xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.imp-newfield__src span { font-size: var(--fs-2xs); color: var(--text-mute); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.imp-impact {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: calc(var(--sp-2) * -1);
  font-size: var(--fs-2xs);
  color: var(--text-3);
}

/* 预演：新增 / 更新 / 跳过 / 冲突 */
.imp-sum {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(88px, 1fr));
  gap: var(--sp-2);
}
.imp-sum__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: var(--sp-3) 0;
  border-radius: var(--r-md);
  background: var(--ok-soft);
}
.imp-sum__item.is-update { background: var(--accent-soft); }
.imp-sum__item.is-skip { background: var(--warn-soft); }
.imp-sum__item.is-conflict { background: var(--danger-soft, rgba(248, 113, 113, .12)); }
.imp-sum__n { font-size: var(--fs-h1); font-weight: var(--weight-bd); color: var(--text-1); }
.imp-sum__l { font-size: var(--fs-2xs); color: var(--text-3); }

/* 冲突：逐条决定，默认跳过 */
.imp-conflicts {
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-sunken);
}
.imp-conflicts__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-3);
  margin-bottom: var(--sp-2);
}
.imp-conflicts__title { font-size: var(--fs-sm); font-weight: var(--weight-sb); color: var(--text-1); }
.imp-conflicts__hint { margin-top: 2px; font-size: var(--fs-2xs); color: var(--text-mute); }
.imp-conflicts__bulk { display: flex; align-items: center; gap: var(--sp-1); flex-shrink: 0; }
.imp-conflicts__list { max-height: 220px; overflow-y: auto; }
.imp-conflict {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-2) 0;
  border-top: 1px dashed var(--line-2);
}
.imp-conflict__main { display: flex; align-items: baseline; gap: var(--sp-2); min-width: 0; }
.imp-conflict__line { flex: 0 0 auto; font-size: var(--fs-2xs); color: var(--danger-ink); }
.imp-conflict__reason { min-width: 0; font-size: var(--fs-xs); line-height: var(--lh-body); color: var(--text-2); }
.imp-conflict__select {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--card);
  color: var(--text-2);
  font: inherit;
  font-size: var(--fs-2xs);
}
.imp-conflict__select:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.imp-conflict__fixed { flex: 0 0 auto; font-size: var(--fs-2xs); color: var(--text-mute); }

/* 前 5 行预览：横向可滚，列宽不挤压；窄弹窗里也不撑破对话框 */
.imp-peek { display: flex; flex-direction: column; gap: var(--sp-1); }
.imp-peek__title { font-size: var(--fs-xs); color: var(--text-3); }
.imp-peek__scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: var(--r-sm); }
.imp-peek__table { width: 100%; border-collapse: collapse; font-size: var(--fs-2xs); }
.imp-peek__table th,
.imp-peek__table td {
  padding: 6px 8px; text-align: left; white-space: nowrap;
  border-bottom: 1px solid var(--line-2);
  max-width: 220px; overflow: hidden; text-overflow: ellipsis;
}
.imp-peek__table th { background: var(--card-2); color: var(--text-3); font-weight: var(--weight-sb); }
.imp-peek__table td { color: var(--text-2); }
.imp-peek__table tr:last-child td { border-bottom: none; }

/* 跳过明细 */
.imp-skip { border-top: none; }
.imp-skip :deep(.el-collapse-item__header) { font-size: var(--fs-xs); color: var(--text-2); }
.imp-skip__list {
  margin: 0;
  padding-left: 0;
  list-style: none;
  max-height: 220px;
  overflow-y: auto;
}
.imp-skip__list li {
  display: flex;
  gap: var(--sp-2);
  padding: 3px 0;
  font-size: var(--fs-xs);
  line-height: var(--lh-body);
}
.imp-skip__line { color: var(--danger-ink); flex: 0 0 auto; }
.imp-skip__why { color: var(--text-2); }
.imp-skip__more { margin: var(--sp-1) 0 0; font-size: var(--fs-2xs); color: var(--text-mute); }

.imp-done {
  margin: 0;
  font-size: var(--fs-body);
  font-weight: var(--weight-sb);
  color: var(--success-ink);
}
</style>
