/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<template>
  <div class="ai-panel" :class="{ 'ai-panel--compact': compact }">
    <!-- 内容列：整个面板铺满内容区，但**正文**限到 820px 居中。
         包一层而不是给 .chat-messages / .chat-input 各写一遍 max-width：
         分两处写时，输入区那条 border-top 只跨 820，滚动条也会从面板右缘跳到 820 处。 -->
    <div class="chat-inner">
      <div class="chat-toolbar">
        <el-button
          link
          size="small"
          class="chat-search-toggle"
          :title="searching ? '关闭搜索' : '搜索本次对话'"
          aria-label="搜索本次对话"
          @click="toggleSearch"
        >
          <el-icon><Search /></el-icon>
        </el-button>
      </div>

      <!-- 对话内搜索（回滚/查询/导出里的「查询」）：不新建会话、不改任何数据，
           只在当前会话里按关键词找消息 —— 命中气泡描边、未命中的压暗，
           ↑↓ 或回车在命中之间跳转。清空关键词自动回到普通视图。 -->
      <div v-if="searching" class="chat-search">
        <el-input
          v-model="searchQuery"
          size="small"
          placeholder="搜索本次对话…"
          clearable
          aria-label="搜索本次对话关键词"
          @input="onSearchInput"
          @keyup.enter="nextHit"
          @keyup.esc="searching = false"
        >
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <span v-if="searchQuery.trim()" class="chat-search__count">
          {{ hits.length ? `${hitIndex + 1} / ${hits.length}` : '无结果' }}
        </span>
        <el-button
          v-if="searchQuery.trim()" link size="small" :disabled="!hits.length"
          aria-label="上一个匹配" title="上一个匹配" @click="prevHit"
        ><el-icon><ArrowUp /></el-icon></el-button>
        <el-button
          v-if="searchQuery.trim()" link size="small" :disabled="!hits.length"
          aria-label="下一个匹配" title="下一个匹配" @click="nextHit"
        ><el-icon><ArrowDown /></el-icon></el-button>
        <el-button link size="small" aria-label="关闭搜索" @click="searching = false">关闭</el-button>
      </div>

      <!-- 消息列表 -->
      <div class="chat-messages" ref="messagesRef" @scroll="onScroll">
      <!-- 这条会话丢过字（聊满 200 条后最早的被丢掉了）。**必须写在界面上**：
           不写的话，"我明明问过这句"只能靠用户自己怀疑记忆，而这是唯一能解释
           "为什么往上翻不到"的地方。放在列表**顶部**而不是底部 —— 丢的是上面那段。 -->
      <div v-if="activeTruncated" class="chat-truncated">
        <el-icon><InfoFilled /></el-icon>
        <span>这条会话较长，最早的消息已不再保留（对话上限 200 条）。</span>
      </div>

      <div v-if="!messages.length" class="chat-welcome">
        <AiChatWelcome
          :welcome-greeting="welcomeGreeting"
          :welcome-examples="welcomeExamples"
          :proactive-items="proactiveItems"
          :last-session="lastSession"
          :memory-hint="memoryHint"
          :no-model="noModel"
          :llm-tag="llmTag"
          @ask="ask"
          @dismiss="dismissProactive"
          @open-session="openLastSession"
          @use-memory="useMemoryHint"
          @clear-memory="clearMemoryHint"
        />
      </div>


      <!-- 多轮消息渲染区已抽到 AiMessageList（见该组件）：消息模板用的
           helper/action 全部经 ctx 交给子组件调用，状态仍在本面板，没有复制
           任何一份；滚动容器、截断提示、欢迎块与输入区留在本面板。 -->
      <AiMessageList
        :messages="messages"
        :busy="busy"
        :live-answer="liveAnswer"
        :at-bottom="atBottom"
        :searching="searching"
        :search-query="searchQuery"
        :waiting="waiting"
        :ctx="messageListCtx"
      />
    </div>

    <!-- 输入区 -->
    <div class="chat-input">
      <div class="chat-composer" :class="{ 'is-busy': busy }">
        <button
          type="button"
          class="chat-composer__upload"
          :title="canImportFiles ? (busy ? '当前正在处理，请稍候再上传' : '上传名单 / 表格文件，让 AI 整理并导入') : '当前身份为只读，不能通过 AI 导入文件'"
          :aria-label="canImportFiles ? '上传名单或表格文件' : '当前身份不能导入文件'"
          :disabled="busy || !canImportFiles"
          @click="chooseImportFile"
        ><el-icon><Paperclip /></el-icon></button>
        <input
          ref="importFileInput"
          class="chat-composer__file"
          type="file"
          accept=".csv,.xlsx,.xls,.json,.tsv,.txt,.docx,.pdf,.png,.jpg,.jpeg,.webp,.bmp"
          @change="onImportFileChange"
        />
        <el-input
          ref="inputRef"
          v-model="inputText"
          type="textarea"
          :rows="compact ? 1 : 2"
          placeholder="问点什么…（也可以点左下角上传名单文件，自动整理导入）"
          aria-label="给 AI 助手提问"
          @keydown="handleKeydown"
        />
        <div class="chat-composer__actions">
          <button
            v-if="generating"
            type="button"
            class="chat-composer__icon"
            title="停止生成"
            aria-label="停止生成"
            @click="onStop"
          ><el-icon><VideoPause /></el-icon></button>
          <!-- 批 3：busy 时不禁用（提交即排队，见 send 的 onQueued）。
               生成中想打断点左侧「停止」；排队的问题在当前轮结束后自动发出。 -->
          <button
            type="button"
            class="chat-composer__send"
            :title="busy ? '上一条还在分析，点击排队此问题' : '发送'"
            :aria-label="busy ? '排队此问题' : '发送'"
            :disabled="!inputText.trim()"
            @click="send()"
          ><el-icon><Promotion /></el-icon></button>
        </div>
      </div>
    </div>
    </div>
  </div>
</template>

<script setup>
/**
 * 聊天面板：**AI 助手页与全局抽屉共用同一份界面**。
 *
 * 状态与流程都在 utils/ai/chatSession.js（模块级单例），这里只做两件事：
 * 把它画出来、把"当前页面"这个信息喂给它。之所以能这样切，是因为会话数据
 * 本来就不属于某个视图 —— 用户不会认为"切到成绩页之后刚才的对话就是另一场"。
 */
import { ref, reactive, computed, watch, watchEffect, onMounted, onUnmounted, nextTick } from 'vue'

import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from '../../stores/appStore'
import AiChatWelcome from './AiChatWelcome.vue'
import AiMessageList from './AiMessageList.vue'
import { useFeature } from '../../features/useFeature'
import { buildNameIndexFromRosters, linkifyNames } from '../../utils/ai/studentRefs'
import { resolveClassScope, scopedStoreForAi } from '../../ai-core/classScope'
import {
  messages, inputText, busy, noModel, activeTruncated, generating, llmTag,
  waitPhase, busySince, llmState, liveThinking, liveAnswer, liveProgress,
  sendMessage, quickAsk, sendLens, copyAnswer, initSession, refreshModelPresence,
  confirmWriteProposal, cancelWriteProposal, rollbackWriteProposal, writePending,
  uploadImportFile, refineFileImport, confirmFileImport, cancelFileImport,
  rollbackFileImport, importPending,
  stopGenerating, rollbackTo, continueMessage, openSession,
  setAiContext
} from '../../utils/ai/chatSession'
import { waitingStatus } from '../../utils/ai/waitingStatus'
import { ElMessage, ElMessageBox } from 'element-plus'
import { quickAsksFor, DEFAULT_QUICK_ASKS, QUICK_ASK_LIMIT } from '../../utils/ai/pageContext'
import { buildProactiveSuggestions, dismissSuggestion } from '../../utils/ai/proactiveSuggest'
import { shapeLenses, bubbleNote } from '../../utils/ai/answerShape'
import { splitNumbers, cardTitleRedundant, hasDetail } from '../../utils/ai/answerLayout'
import { useTierStore } from '../../features/tierStore'
import { aiAccessProfile } from '../../features/aiAccess'
// 批次 8：开场「上次聊到」与常问记忆外显
import { loadSessions } from '../../utils/ai/conversation'
import { readMemory, forget, writeMemory } from '../../utils/ai/memory'

// 演示模式脱敏（第 6 期）：报告页是「离开界面」的出口之一
import { demoNamesOf, maskTextForDemo, maskStringsForDemo } from '../../utils/demoMask'
import { useWorkspaceContext } from '../../utils/workspaceContext'


defineProps({
  /** 抽屉里的窄面板：气泡更宽、欢迎块更小、输入框一行 */
  compact: { type: Boolean, default: false }
})

const route = useRoute()
const router = useRouter()
const store = useAppStore()
/**
 * AI 读侧的班级作用域（缺陷批 2 补漏，2026-11-18）。
 *
 * 问答链路已由 send.js 统一走作用域 store；但**面板自己的三处取数**漏在外面：
 * 「今天值得关注」的主动建议、智能推荐问法的数据可用性判断、正文里的姓名链接
 * 索引。班委端库里一旦有跨班存量数据（历史导入/同步/下发），建议卡会冒出外班
 * 学生，历史回答里的外班姓名也会被链成可点（点开即外班档案），问法推荐还会被
 * 外班记录撑出一条"点了必然查不到"的问法。这里把这三处也收进同一条口径。
 *
 * 辅导员端 `resolveClassScope` 恒为 null，代理原样返回原始 store，行为与改造前
 * 完全一致（学生 + 校友名册口径不变）。
 */
const aiStore = computed(() => scopedStoreForAi(store, resolveClassScope(store)))
const proactiveItems = computed(() => buildProactiveSuggestions(aiStore.value, {
  dismissed: store.settings?.proactiveDismissed || []
}))
function dismissProactive(id) {
  store.settings = {
    ...store.settings,
    proactiveDismissed: dismissSuggestion(store.settings?.proactiveDismissed, id)
  }
  store.markDirty('settings')
}
const workspace = useWorkspaceContext()
const workspaceClass = workspace.className
const workspaceSemester = workspace.semesterLabel
const messagesRef = ref(null)
const inputRef = ref(null)
let keepComposerFocus = false

function focusComposer() {
  nextTick(() => {
    const el = inputRef.value
    if (el && typeof el.focus === 'function') el.focus()
  })
}

function keepFocusWhile(pending) {
  keepComposerFocus = true
  return Promise.resolve(pending).finally(() => {
    if (!busy.value && keepComposerFocus) {
      keepComposerFocus = false
      focusComposer()
    }
  })
}
/** 每条回答的“证据与过程”默认收起，用消息对象本身作为展开键。 */
const evidenceOpen = reactive(new Set())
function isEvidenceOpen(msg) {
  return !!msg && evidenceOpen.has(msg)
}
function toggleEvidence(msg) {
  if (!msg) return
  if (evidenceOpen.has(msg)) evidenceOpen.delete(msg)
  else evidenceOpen.add(msg)
}
/**
 * 当前学生：优先读路由里的 profile（学生档案页），其次读 student 查询参数。
 * 抽屉里没有路由参数时就是空 —— 不猜"上一条聊到的学生"。
 */
const contextStudent = computed(() => {
  const id = String(route.query.profile || '')
  if (id) {
    return (store.students || []).find(s => String(s.id) === id) || null
  }
  const name = String(route.query.student || '')
  if (name) return store.studentByName?.(name) || (store.students || []).find(s => s.name === name) || null
  return null
})

watchEffect(() => {
  const patch = {
    className: workspaceClass.value,
    semesterLabel: workspaceSemester.value,
    page: route.path
  }
  // 没有当前学生时**不要写空串**：恢复会话时刚读回来的「上次那个学生」
  // 会被这一下抹掉，用户再说「他」就指代不到了。
  if (contextStudent.value) {
    patch.studentId = contextStudent.value.id
    patch.studentName = contextStudent.value.name
  }
  setAiContext(patch)
})
/**
 * 当前档位（基础版/标准版/…）。**只在这里读**，读出来随每次提问交给 chatSession ——
 * 那一层刻意不认识任何 store（它的文件头写着"不认识任何业务口径"），而且
 * tests/stopGeneration.test.js 只 mock 了 appStore、没 setActivePinia，
 * 一旦 chatSession 里调 useTierStore() 就会抛 "getActivePinia was called with no
 * active Pinia"，把一整片用例带红。界面这一层读 store 是安全的。
 */
const tier = useTierStore()

/* ── 批次一：精准跳转 ────────────────────────────────────────────
 * 结论里提到的学生和班级可以直接点开。开关是 `ai.precisionJump`（标准版+），
 * 关掉时的降级策略是 **hide** —— 但"藏起来"藏的是**这一批新加的东西**，
 * 不是那些本来就有的入口：批次一之前 refs 里那条笼统的「学生档案」必须还在，
 * 否则用户升不升级都少了一个入口，那是把旧功能拿来当人质。见 panelRefs。
 */
const preciseJump = useFeature('ai.precisionJump')

/* ── 批次二：智能推荐问法 ────────────────────────────────────────
 * 开关是 `ai.smartRecommend`（标准版+），降级策略是 **hide** ——
 * 关掉之后这一排按钮**原样还在**（它本来就是老功能），只是不再按数据和时间
 * 挑拣：该有的问法一条不少，只是可能点下去是"暂无记录"。这就是升级前那个样子。
 */
const smartRecommend = useFeature('ai.smartRecommend')

/**
 * 姓名 → 学生。走**单班作用域**里的「学生 + 校友」名册（学生在前、同名先到先得，
 * 与 store.studentNameIndex 同一口径）：班委端外班姓名不进索引，历史回答里的外班
 * 姓名因此不会被链成可点；辅导员端作用域为 null、名册与改造前一致。
 */
const nameIndex = computed(() => buildNameIndexFromRosters(aiStore.value.students, aiStore.value.alumni))

/**
 * 一段文字按"普通片段 / 某个学生"切段（1B）。拼起来逐字等于入参 ——
 * 这一点有 linkifyNames 的用例钉着。**取哪一段文字由调用方给**：
 * 以前这里写死读 `msg.authority`，现在正文是逐行渲染的（批次八），
 * 每一行各自过一遍。
 */
function linkSegments(text) {
  const s = String(text == null ? '' : text)
  if (!s) return []
  const idx = nameIndex.value
  if (!preciseJump.ok.value || !idx.names.length) return [{ text: s }]
  return linkifyNames(s, idx).map(seg =>
    seg.student && seg.student.id
      ? { text: seg.text, studentId: String(seg.student.id), studentName: seg.text }
      : { text: seg.text }
  )
}

/**
 * 一行文字切成三种片段：姓名（可点） / 强调的数字 / 普通文字。拼起来逐字等于入参。
 *
 * 两把尺子叠着用，**顺序有讲究**：先切姓名，再在"非姓名"的片段里切数字。
 * 反过来的话，名字里的数字会被拆开 —— `24机械1班` 会被切成 `24` + `机械1班`，
 * 一个链接变成两半（数字那半没有 studentId，点不动）。
 */
function richSegments(text) {
  const out = []
  for (const seg of linkSegments(text)) {
    if (seg.studentId) {
      out.push({ text: seg.text, num: false, studentId: seg.studentId })
      continue
    }
    for (const p of splitNumbers(seg.text)) out.push({ text: p.text, num: p.num, studentId: '' })
  }
  return out
}

/**
 * 结论块里**要打出来的**那几行。第 0 行是提要，其余是明细（排版规则见
 * `answerLayout.displayText` —— 卡片已经画过的重复行不在 `msg.shown` 里）。
 *
 * 读的是 `msg.shown` 而**不是** `msg.authority`：后者是全文，给复制/报告/转待办用。
 * 打字机打的也是 `shown`，所以不存在"打完字再塌一下"。
 */
/**
 * 演示模式的**显示投影**（第 6 期）。
 *
 * 刻意放在渲染这一层、而不是构造消息时：`msg.authority`（权威结论全文）
 * **一个字都不动** —— 它只被写一次，报告页与导出各自按需打码，这条不变式不能破。
 *
 * 为什么是一个投影，而不是「在渲染文字那里加一行」：气泡里的姓名不止在正文里 ——
 * 卡片标签、润色段、推理过程、复制按钮，五条路都会带出去。
 * **只堵一条比不堵更危险**：它看起来受保护了，实际还在漏。
 */
const demoNames = computed(() => demoNamesOf(store))
function displayText (s) { return demoNames.value.length ? maskTextForDemo(s, demoNames.value) : s }
function displayValue (v) { return demoNames.value.length ? maskStringsForDemo(v, demoNames.value) : v }
/** 卡片整棵打码：标题、度量名、标签、提要都在里面（柱子高度那些数字不受影响） */
function displayCards (msg) { return displayValue((msg && msg.cards) || []) }
function displayTrace (msg) { return displayValue((msg && msg.trace) || []) }

function shownLines(msg) {
  // 「筛选条件：班级 X · 性别 Y」是内部给测试/证据看的回显，不直接印在对话里。
  // 展示时改成一句人话；authority 原样保留，复制/报表仍可追溯。
  function naturalFilterLine(line) {
    const hit = /^筛选条件：(.+)$/.exec(line)
    if (!hit) return line
    return `下面按${hit[1].split(' · ').join('、')}来算。`
  }
  // 打码在切段之前：于是被打了码的姓名不会变成可点链接（点开会是真实学生）
  return String((msg && msg.shown) || '').split('\n').map(naturalFilterLine).map(displayText)
}

/**
 * 卡片标题该不该画。`cardTitleRedundant` 只在"整段只有一张卡片、且标题就是提要"
 * 时为真 —— 那是唯一一种"标题纯属把上一行又印一遍"的情形，此时才藏。
 * 所以这个判断与是哪一张卡片无关（多卡片时它恒为假），模板里直接传 `msg`。
 */
function showCardTitle(msg) {
  return !cardTitleRedundant(displayText((msg && msg.shown) || ''), displayCards(msg))
}

function goStudent(id) {
  if (!id) return
  store.openGlobalProfile(String(id))
}

/** 入口去重键：同一个 label 下可能挂着不同的学生/班级，按 route 去重会吃掉一个 */
function refKey(r) {
  return `${r.route}|${r.label}|${r.studentId || ''}|${r.className || ''}`
}

/**
 * 开关关掉时要把 refs **降级**回批次一之前的样子，而不是滤掉。
 * 学生入口 → 那条笼统的「学生档案」；班级入口 → 同一条（route 一样）去重后只剩一条。
 */
function readingMessage(msg) {
  if (!msg) return false
  const length = String(msg.authority || msg.shown || '').length
  const structured = (Array.isArray(msg.cards) && msg.cards.length > 0) ||
    (Array.isArray(msg.sources) && msg.sources.length > 0) ||
    (Array.isArray(msg.trace) && msg.trace.length > 2)
  // 短寒暄、单句失败引导不套面板；只要有多段、数字卡或证据，就进入轻阅读面板。
  return structured || length >= 120
}

function dataWideMessage(msg) {
  if (!msg) return false
  return (Array.isArray(msg.cards) && msg.cards.length > 0) ||
    (Array.isArray(msg.sources) && msg.sources.length > 0) ||
    String(msg.authority || msg.shown || '').length >= 300
}

function hasEvidence(msg) {
  if (!msg) return false
  return (Array.isArray(msg.sources) && msg.sources.length > 0) ||
    (Array.isArray(msg.trace) && msg.trace.length > 0) ||
    (Array.isArray(msg.refs) && msg.refs.length > 0)
}

function panelRefs(msg) {
  const list = Array.isArray(msg && msg.refs) ? msg.refs : []
  if (preciseJump.ok.value) return list
  const out = []
  for (const r of list) {
    if (!r.studentId && !r.className) { out.push(r); continue }
    if (!out.some(x => x.route === r.route && !x.studentId && !x.className)) {
      out.push({ label: '学生档案', route: r.route })
    }
  }
  return out
}

/** 点一个入口：带学生身份的就地开抽屉（不跳页），带班级的让目标页按 query 展开 */
function goRef(r) {
  if (!r) return
  if (r.studentId) { store.openGlobalProfile(String(r.studentId), r.section || ''); return }
  if (r.route) router.push(r.query ? { path: r.route, query: r.query } : r.route)
}

/**
 * 当前页面该给的问法。路由一变就换 —— 这就是"上下文感知"的全部实现。
 *
 * store 一并传进去（批次二 · 2A）：**没有数据的问法不摆出来**。问法本身答得出来，
 * 但答案只能是"暂无记录"时，用户看到的是"按了两下都是空的"，第三下他就不按了 ——
 * 那比没有这排按钮更伤。`has()` 读的是 store 上的集合，因此数据一变、
 * 路由一变，这个 computed 都会重算。
 *
 * now 传的是**每次重算时的当下**：有它才会加时间信号（周一/月初/期中…）。
 * 不传就永远不出现时间信号，所以这一条必须传 —— 但不能把它做成定时器，
 * 一个面板挂一整天也不值得为了一句按钮文案每秒重算一次。
 */
const asks = computed(() => quickAsksFor(
  route.path,
  QUICK_ASK_LIMIT,
  // 关掉开关 = 不传 ctx = 老行为（不筛数据、不加时间信号），一行的差别
  // 传 aiStore（不是 store）：班委端"有没有数据"只按本班算，外班记录撑不起
  // 一条点了必然查不到的问法（缺陷批 2 补漏，2026-11-18）
  smartRecommend.ok.value ? { store: aiStore.value, now: new Date() } : {}
))
const welcomeExamples = computed(() => {
  const list = asks.value.length ? asks.value : DEFAULT_QUICK_ASKS
  return list.slice(0, 6)
})

/* ── 批次 8：开场个性化 ───────────────────────────────────────
 * 欢迎块是用户打开助手看到的第一个东西。按时段问候、叫出名字、
 * 记得上次聊到哪 —— 这三件小事决定"它认不认识我"。 */
function greetingByHour(h) {
  if (h < 6) return '夜深了'
  if (h < 9) return '早上好'
  if (h < 12) return '上午好'
  if (h < 14) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
}
const welcomeGreeting = computed(() => {
  const name = String((store.settings && store.settings.userName) || '').trim()
  const g = greetingByHour(new Date().getHours())
  return name ? `${g}，${name}` : g
})
const lastSession = computed(() => {
  const { sessions } = loadSessions(store.conversations || [])
  const list = (sessions || [])
    .filter(s => s && s.id && Array.isArray(s.messages) && s.messages.length)
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
  return list[0] || null
})
function openLastSession() {
  if (lastSession.value) openSession(lastSession.value.id)
}

/* 常问记忆外显：只取用户自己说过的一类（班级优先、其次学生）。
   只放欢迎块 —— 每条回答下面都挂一句"我记得…"会变成新的噪音。 */
const memoryHint = computed(() => {
  const mem = readMemory(store.settings)
  const pick = (kind) => {
    const list = (mem.items || [])
      .filter(it => it && it.kind === kind)
      .sort((a, b) => (b.count - a.count) || (b.at - a.at))
    return list[0] || null
  }
  const hit = pick('class') || pick('student')
  if (!hit) return null
  const isClass = hit.kind === 'class'
  return {
    kind: isClass ? '班级' : '学生',
    value: String(hit.value || ''),
    text: isClass ? `${hit.value} 的情况怎么样` : `${hit.value} 最近有什么记录`
  }
})
function useMemoryHint() {
  if (memoryHint.value) ask(memoryHint.value.text)
}
function clearMemoryHint() {
  const hit = memoryHint.value
  if (!hit) return
  const kind = hit.kind === '班级' ? 'class' : 'student'
  store.settings = writeMemory(store.settings, forget(readMemory(store.settings), kind, hit.value))
  store.markDirty('settings')
  ElMessage.success('已忘掉这条记忆')
}

/**
 * 兜底气泡的建议按钮。
 * 老会话（第 2 刀之前存的）没有 suggest 字段，读回来是空 —— 这时退回当前页面的问法，
 * 而不是什么都不显示：一个"我答不了"且没有任何出口的气泡，正是这次要修的那个东西。
 */
function suggestOf(msg) {
  return (msg.suggest && msg.suggest.length) ? msg.suggest : (asks.value.length ? asks.value : DEFAULT_QUICK_ASKS)
}

function scrollToBottom() {
  nextTick(() => {
    if (messagesRef.value) {
      messagesRef.value.scrollTop = messagesRef.value.scrollHeight
    }
  })
}

// 挂载时滚到底：读回来的历史会话要停在最新一条，而不是开头
onMounted(async () => {
  await initSession()
  // 每次进 AI 助手都重算"有没有装模型"：在模型页下载/删除了档位，
  // 切回来这里要能及时识别到，而不是一直显示"没检测到本地模型"。
  await refreshModelPresence()
  scrollToBottom()
})

/* ── 等待文案与慢加载提示 ──────────────────────────────────────
 * busy 期间每秒跳一次"现在几点"，用它减去 busySince 算 elapsedMs ——
 * 超过 15 秒（首次加载）就换慢提示；文案本身由 waitingStatus 纯函数给，
 * 这里只负责把界面上的状态喂过去。aria-live 会让读屏软件按需播报。
 */
const nowMs = ref(Date.now())
let waitClock = null

watch(busy, (v) => {
  if (v) {
    nowMs.value = Date.now()
    waitClock = setInterval(() => { nowMs.value = Date.now() }, 1000)
  } else if (waitClock) {
    clearInterval(waitClock)
    waitClock = null
    if (keepComposerFocus) {
      keepComposerFocus = false
      focusComposer()
    }
  }
})

onUnmounted(() => {
  if (waitClock) clearInterval(waitClock)
})

const waiting = computed(() => waitingStatus({
  busy: busy.value,
  waitPhase: waitPhase.value,
  llmState: llmState.value,
  noModel: noModel.value,
  elapsedMs: nowMs.value - busySince.value,
  thinkingStarted: !!liveThinking.value,
  answerStarted: !!liveAnswer.value,
  progress: liveProgress.value?.text || ''
}))

/**
 * 提问 = 带上当前页面的问法（兜底时界面要用）+ 本面板的滚动容器 + 当前档位。
 * `tierId` 和 `tierLabel` 一起给：话术里"升级到**哪一档**"是按 id 在档位表里推的
 * （见 answerBuilders 的 modelUpgradeSentence），而正文里那句"当前档位（标准版）"
 * 用的是中文名 —— 两个都要，且都从界面这一层传，chatSession 不去碰 store。
 */
function ctx() {
  return {
    suggest: asks.value,
    scrollToBottom,
    tierId: tier.effectiveTier,
    tierLabel: tier.tierLabel,
    context: {
      className: workspaceClass.value,
      semesterLabel: workspaceSemester.value,
      studentId: contextStudent.value?.id || '',
      studentName: contextStudent.value?.name || '',
      page: route.path
    }
  }
}

function send() {
  return keepFocusWhile(sendMessage(inputText.value, {
    ...ctx(),
    // 批 3（2026-11-03）：busy 期间提交 = 排队（上一条还在分析，完成后自动回答）。
    // 提示放界面层：send.js 不认识 ElMessage（那是它的层次边界），测试也不必 mock。
    onQueued: (/** @type {boolean} */ replaced) => {
      ElMessage.info(replaced ? '已更新排队的问题，当前分析完成后回答它' : '上一条还在分析，这个问题完成后自动回答')
    }
  }))
}

/** 意外失败的那条回答，重试 = 用当时那句原问题再问一次，用户不必重新输入。 */
function retryMessage(msg) {
  if (!msg || !msg.question) return
  return keepFocusWhile(sendMessage(msg.question, ctx()))
}

/**
 * 空回答的“换个说法”：把原问题放回输入框并聚焦，用户改一句再发。
 * 不直接重发同一句 —— 同一句再发一次很可能还是空回答。
 */
function draftRetry(msg) {
  if (!msg || !msg.question) return
  inputText.value = String(msg.question)
  nextTick(() => {
    const el = inputRef.value
    if (el && typeof el.focus === 'function') el.focus()
  })
}

/**
 * 停止生成。
 *
 * 停到什么程度由 chatSession 决定（模型侧真中止、上屏侧整段显示），这里只做一件
 * 界面的事：**什么都没停到时说一句**。不说的话，用户点了停止看见一切照旧，
 * 只能理解成"这个按钮是坏的"——比没有按钮更伤信任。
 * 停到了就不提示：效果本身看得见（字整段出来、润色块换成"已停止本地改写"）。
 */
async function onStop() {
  const r = await stopGenerating()
  if (!r.typing && !r.cancelled) ElMessage.info('当前没有正在进行的生成')
}

function ask(text) {
  return keepFocusWhile(quickAsk(text, ctx()))
}

/* ── 换个视角（3c-3）───────────────────────────────────────────
 * 候选由 answerShape.shapeLenses 按**能力表**给（不在这里另写一份
 * "成绩能看排名、心理不能"的清单 —— 两份清单必然分叉）。
 * 只在答了单一栏目时给按钮：多意图时 shape 会套到每一个命中栏目上，
 * 「换个视角」不该把用户没问的那一段也一起改掉。
 * 老气泡没有 ids 字段（第 3 刀之前存的）→ 一个按钮都不给，不猜。 */
function lensesOf(msg) {
  const ids = msg.ids || []
  if (ids.length !== 1) return []
  return shapeLenses(ids[0], msg.shapeMode || null)
}
function lens(msg, l) {
  return sendLens(msg, l, ctx())
}

/**
 * 下一步建议（批次 7）：把「换个视角」和「可以再问我」合成一组候选。
 * 排序：换视角在前（同一批数据的另一种看法，最贴当前这一问），追问在后。
 * 每项 `{ key, label, kind: 'lens'|'ask', lens?, text? }`。
 * 批次 8 会在这里接"上一轮意图 + 当前页面 + 常问记忆"的更聪明候选，
 * 接口保持"候选数组"，展示层只取第 1 条。
 */
function nextStepsOf(msg) {
  const out = []
  const seen = new Set()
  for (const l of lensesOf(msg)) {
    const key = `lens:${l.mode}:${l.label}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ key, label: l.label, kind: 'lens', lens: l })
  }
  // 老会话（第 2 刀之前存的）没有 suggest 字段；只在**兜底气泡**上退回当前页问法，
  // 普通回答没有建议就保持干净（不再无脑塞一排通用问法）。
  const hasOwn = !!(msg && Array.isArray(msg.suggest) && msg.suggest.length)
  const asks = hasOwn ? msg.suggest : (msg && msg.isHelp ? suggestOf(msg) : [])
  for (const q of asks) {
    if (!q || !q.label || !q.text) continue
    const key = `ask:${q.text}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ key, label: q.label, kind: 'ask', text: q.text })
  }
  return out
}

/** 点下一步建议：换视角走 sendLens、追问走 ask（与原来两条路完全一致） */
function followUpQuestion(msg) {
  const step = nextStepsOf(msg)[0]
  if (!step) return ''
  const label = String(step.label || '').replace(/[。！？?]+$/, '').trim()
  if (!label) return ''
  if (/^(要不要|需要我|是否|可以)/.test(label)) return `${label}？`
  if (step.kind === 'lens') {
    if (/^(和|跟|与)/.test(label)) return `要不要${label}？`
    if (/^按/.test(label)) return `要不要${label}看看？`
    return `要不要看看${label}？`
  }
  return `需要我${label}吗？`
}

function runNextStep(msg, step) {
  if (!step) return
  if (step.kind === 'lens') return lens(msg, step.lens)
  if (step.kind === 'ask') return ask(step.text)
}

function handleKeydown(e) {
  // 中文输入法候选框里按回车是「选词」，不是「发送」：组合中一律不处理，
  // 否则用户打「张」的拼音挑字时会带着半确定的字把消息直接发出去。
  if (e.isComposing || e.keyCode === 229) return
  // 回车直接发送；Shift+Enter 换行
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    send()
  }
}

/* ── 写提案确认卡 ────────────────────────────────────────────
 * 确认/取消走 chatSession 的联动（内部调用 writeConfirm 队列 + 落盘），
 * 这里只做按钮绑定与状态文案 —— 不在这层直接碰队列，避免两处界面
 * （AI 页 + 全局抽屉）各写一份"确认逻辑"然后分叉。 */
const WRITE_STATUS_TEXT = {
  pending: '待确认',
  done: '已写入',
  cancelled: '已取消',
  // 「写进去过、又撤回来了」≠「从没写过」。两者都是数据没受影响，
  // 但一个是动过又还原，一个压根没动 —— 混成一句「已取消」就看不出来了
  rolledback: '已撤销',
  invalid: '未写入',
  failed: '写入失败',
  expired: '已失效'
}
function writeStatusText(status) {
  return WRITE_STATUS_TEXT[status] || '待确认'
}
// 徽标与队列联动：卡片还在但队列里已无该提案（如刷新/热更新），显示「已失效」
function writeCardStatus(msg, wp) {
  const p = wp || msg.writeProposal
  if (!p) return 'expired'
  if (p.status === 'pending' && !writePending(p.id)) return 'expired'
  return p.status
}
async function confirmProposal(msg, wp) {
  const p = wp || (msg && msg.writeProposal)
  if (!p || p.status !== 'pending') return
  if (p.riskLevel === 'sensitive') {
    try {
      await ElMessageBox.confirm(
        `将写入：${p.summary || p.title}。这是敏感操作，确认前请核对对象与字段。`,
        '确认敏感写入',
        { type: 'warning', confirmButtonText: '确认写入', cancelButtonText: '取消' }
      )
    } catch (_) {
      return
    }
  }
  return confirmWriteProposal(msg, wp)
}
function cancelProposal(msg, wp) {
  return cancelWriteProposal(msg, wp)
}
// 撤销这条写入：走 chatSession 的联动（精确回滚 + 记成 rolledback + 落盘），
// 这一层只管按钮绑定 —— 状态与落盘都留在 chatSession 一处，两处界面才不会分叉
function rollbackProposal(msg, wp) {
  return rollbackWriteProposal(msg, wp)
}

/* ── AI 文件上传与自动导入 ───────────────────────────────────── */
const IMPORT_STATUS_TEXT = {
  pending: '待确认',
  done: '已导入',
  cancelled: '已取消',
  rolledback: '已撤销',
  invalid: '未导入',
  failed: '导入失败',
  expired: '已失效'
}
function importStatusText(status) {
  return IMPORT_STATUS_TEXT[status] || '待确认'
}
function importCardStatus(msg, prop) {
  const p = prop || (msg && msg.fileImport)
  if (!p) return 'expired'
  if (p.status === 'pending' && !importPending(p.id)) return 'expired'
  return p.status
}
const importFileInput = ref(null)
// AI 导入能力（2026-12 权限模型）：普通学生/无导入职责的班干部禁用上传入口。
// 真实拦截仍在 ai/import/service 的工具执行层，这里只是前端显示层（任务四.2）。
const aiProfile = computed(() => aiAccessProfile())
const canImportFiles = computed(() => aiProfile.value.canImport)
function chooseImportFile() {
  if (!canImportFiles.value) {
    ElMessage.info('当前身份为只读，不能通过 AI 导入文件。如需导入请联系辅导员或对应班委。')
    return
  }
  if (busy.value) {
    ElMessage.info('上一条还在处理，请稍候再上传')
    return
  }
  importFileInput.value?.click()
}
async function onImportFileChange(e) {
  const file = e && e.target && e.target.files && e.target.files[0]
  if (e && e.target) e.target.value = ''
  if (!file) return
  const note = String(inputText.value || '').trim()
  const r = await uploadImportFile(file, { note, scrollToBottom })
  if (r && !r.ok && r.reason) ElMessage.warning(r.reason)
}
function refineImport(msg, prop) {
  const r = refineFileImport(msg, prop)
  if (r && r.ok) ElMessage.success('已按确认信息整理好，请核对预览后再确认导入')
  else if (r && r.reason) ElMessage.warning(r.reason)
}
async function confirmImport(msg, prop) {
  const p = prop || (msg && msg.fileImport)
  if (!p || p.status !== 'pending') return
  if (Array.isArray(p.questions) && p.questions.length) {
    ElMessage.warning('请先确认卡片里的关键信息并点击「按此整理」')
    return
  }
  const r = await confirmFileImport(msg, p)
  if (r && r.ok) {
    ElMessage.success(`导入完成：新增 ${r.added || 0}、更新 ${r.updated || 0}`)
    scrollToBottom()
  } else if (r && r.reason) {
    ElMessage.warning(r.reason)
  }
}
function cancelImport(msg, prop) {
  return cancelFileImport(msg, prop)
}
async function rollbackImport(msg, prop) {
  const p = prop || (msg && msg.fileImport)
  if (!p || !p.logId) return
  try {
    await ElMessageBox.confirm(
      `将撤销这次「${p.label || '文件'}」导入：删除本批新增记录、还原被修改的记录。此操作可撤销。`,
      '确认撤销导入',
      { type: 'warning', confirmButtonText: '撤销导入', cancelButtonText: '取消' }
    )
  } catch (_) {
    return
  }
  const r = rollbackFileImport(msg, p)
  if (r && r.ok) ElMessage.success('已撤销这次导入')
  else if (r && r.reason) ElMessage.warning(r.reason)
}

// 会话是单例，滚动容器是本面板的 —— 别的地方往会话里写了消息，这里也要跟上。
// 用 watch 而不是把容器交给 chatSession 去记：滚动只在"看得见的那一个面板"上有意义，
// 交给 session 会让两处界面互相把滚动位置抢来抢去。
// 只在两种情况下滚到底：本来就在底部（保持"始终最新"），或来的是**用户自己**的
// 新提问（他刚在输入框打的字，理应立刻看到）。正在往上翻读历史时来一条新回答，
// 不强行抽走 —— 那枚「最新」浮标会替他接住"我还没看最新"这件事。
watch(() => messages.value.length, () => {
  const last = messages.value[messages.value.length - 1]
  if (atBottom.value || (last && last.role === 'user')) scrollToBottom()
})

/* ── 对话内搜索（回滚/查询/导出里的「查询」）──────────────────────
 * 只找**当前这一个会话**的消息（user 的问句 + assistant 的结论正文），
 * 不新建状态、不改数据。命中气泡描边、未命中的压暗；↑↓/回车在命中之间跳转。
 * 关键词清空即回到普通视图 —— 界面由 hits 是否为空驱动，不额外开"退出搜索"。 */
const searching = ref(false)
const searchQuery = ref('')
const hitIndex = ref(0)

function toggleSearch() {
  searching.value = !searching.value
  if (!searching.value) {
    searchQuery.value = ''
    hitIndex.value = 0
    return
  }
  nextTick(() => { document.querySelector('.chat-search input')?.focus() })
}

/** 一条消息的全文（问句或结论，搜索在这些文本里找） */
function msgText(msg) {
  if (!msg) return ''
  return [msg.content, msg.shown, msg.authority].filter(Boolean).join('\n')
}

/** 命中的消息下标（按出现顺序） */
const hits = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return []
  const out = []
  messages.value.forEach((m, i) => {
    if (m && msgText(m).toLowerCase().includes(q)) out.push(i)
  })
  return out
})

/** 模板给单条气泡判"命中/压暗"用。搜索开着且有关键词时才生效 */
function isHit(msg) {
  const q = searchQuery.value.trim().toLowerCase()
  if (!searching.value || !q) return false
  return !!msg && msgText(msg).toLowerCase().includes(q)
}

/** 时间只在一轮对话的第一条消息上方出现一次。 */
function isTurnStart(msg, index) {
  if (!msg || !msg.time) return false
  if (index === 0) return true
  const prev = messages.value[index - 1]
  if (msg.turnId != null && prev && prev.turnId != null) return msg.turnId !== prev.turnId
  return msg.role === 'user' && prev && prev.role !== 'user'
}

function jumpTo(i) {
  const idx = hits.value[i]
  if (idx == null) return
  hitIndex.value = i
  nextTick(() => {
    const el = messagesRef.value?.querySelector(`.chat-msg[data-mid="${messages.value[idx].id}"]`)
    if (el && messagesRef.value) {
      messagesRef.value.scrollTop = Math.max(0, el.offsetTop - messagesRef.value.offsetTop - 12)
    }
  })
}
function nextHit() { if (hits.value.length) jumpTo((hitIndex.value + 1) % hits.value.length) }
function prevHit() { if (hits.value.length) jumpTo((hitIndex.value - 1 + hits.value.length) % hits.value.length) }
function onSearchInput() {
  hitIndex.value = 0
  if (hits.value.length) jumpTo(hits.value[0])
}

/* ── 回滚到此 ──────────────────────────────────────────────
 * 只在助手消息、且它不是最后一条时给入口。确认框与落盘都在 chatSession
 * （rollbackTo）—— 界面只管"哪条能滚、滚完回到底部"。 */
function rollbackable(msg) {
  if (busy.value || !msg || msg.role !== 'assistant') return false
  const last = messages.value[messages.value.length - 1]
  return !!last && Number(last.id) !== Number(msg.id)
}

/** 回答底部的低频动作是否值得给出「更多」入口。 */
function hasAnswerMenu(msg) {
  if (!msg) return false
  return panelRefs(msg).length > 0 ||
    rollbackable(msg) ||
    !!msg.error ||
    !!msg.truncated
}

async function rollback(msg) {
  const r = await rollbackTo(msg.id)
  if (r && r.ok) scrollToBottom()
}

/** 「⋯」下拉的命令分发（报告 / 回滚）——模板里只写 command 名，动作收在这一处 */
function onToolCommand(cmd, msg) {
  if (cmd && typeof cmd === 'object' && cmd.kind === 'ref') {
    goRef(cmd.ref)
    return
  }
  if (cmd === 'rollback') rollback(msg)
  else if (cmd === 'retry') retryMessage(msg)
  else if (cmd === 'continue') continueMessage(msg)
}

/* ── 滚动跟随：对话始终停在最新 ──────────────────────────────
 * 滚到顶/中段读历史时不强制拉走（那会把"我正在读的东西"抽走），
 * 而是显示一枚「最新」浮标；点击或新消息自然到达底部时浮标消失。 */
const atBottom = ref(true)
function onScroll() {
  const el = messagesRef.value
  if (!el) return
  atBottom.value = el.scrollTop + el.clientHeight >= el.scrollHeight - 48
}

/**
 * AiMessageList 的「动作/帮手」通道：消息模板用到的全部 helper/action 装进
 * 这一个对象传下去。函数体里的状态仍是本面板的（evidenceOpen、messagesRef、
 * searching/searchQuery、路由/store、演示打码…），子组件不复制状态，
 * 只负责把消息画出来。
 */
const messageListCtx = {
  isHit, isTurnStart, isEvidenceOpen, toggleEvidence, hasEvidence,
  displayTrace, panelRefs, refKey, goRef, goStudent,
  shownLines, richSegments, displayText, displayCards,
  hasDetail, showCardTitle, bubbleNote,
  writeCardStatus, writeStatusText, writePending,
  confirmProposal, cancelProposal, rollbackProposal,
  importCardStatus, importStatusText, importPending,
  refineImport, confirmImport, cancelImport, rollbackImport,
  nextStepsOf, followUpQuestion, runNextStep,
  hasAnswerMenu, rollbackable, copyAnswer, onToolCommand,
  retryMessage, draftRetry, scrollToBottom,
  readingMessage, dataWideMessage
}

</script>

<style scoped>
.ai-panel { flex: 1; display: flex; flex-direction: column; min-height: 0; }

/* 内容列：面板铺满整个内容区，**正文**限到 1080px 居中 ——
   宽屏上一行文字拉满会读串行，而聊天页本身没有别的宽度约束了（Ai.vue 那边已去掉 900px）。
   flex:1 + min-height:0 不能省：少了它们，里面那个 overflow-y:auto 的消息区
   会把整列顶出去，滚动条跑到面板外面。 */
/* 限宽（max-width）**只写在下面「参照豆包」那一层的 .chat-inner 里**：
   分三处写会出现断头线和跳动的滚动条，所以这一条由 `aiLayout.test.js` 的
   「正文限宽只有一处」盯着（那条用例与本块一起改过）。这里只留滚动布局。 */
.chat-inner {
  flex: 1; min-height: 0; width: 100%; margin-inline: auto;
  display: flex; flex-direction: column}

/* 顶部只留一个搜索入口，不再放整页能力说明或范围提示。 */
.chat-toolbar {
  display: flex; justify-content: flex-end;
  padding: 8px 16px 0;
}
.ai-panel--compact .chat-toolbar { padding: 6px 12px 0; }
.chat-search-toggle { font-size: 12px; height: auto; padding: 0; }

/* 对话内搜索条：一行输入 + 命中计数 + 跳转。宽度收窄到消息列同宽，
   不把整条面板撑满（compact 抽屉里尤其）。 */
.chat-search {
  display: flex; align-items: center; gap: 6px;
  padding: 8px 16px 0;
}
.ai-panel--compact .chat-search { padding: 6px 12px 0; }
.chat-search .el-input { flex: 1; min-width: 0; max-width: 320px; }
.chat-search__count {
  flex-shrink: 0; font-size: 12px; color: var(--text-mute);
  font-variant-numeric: tabular-nums;
}



.chat-messages { flex: 1; overflow-y: auto; padding: 16px 0 24px; display: flex; flex-direction: column; gap: 24px; }
.ai-panel--compact .chat-messages { padding: 12px; gap: 16px; }

/* 截断提示：一条贴在列表顶部的横条。用 warn 令牌而不是 accent ——
   这是一条"有东西不见了"的说明，不是一条普通提示，两者在配色上不能长一样。 */
.chat-truncated {
  display: flex; align-items: center; gap: 6px;
  padding: 7px 10px; border-radius: var(--r-sm);
  background: var(--warn-soft); border: 1px solid var(--warn-line);
  font-size: 12px; color: var(--warn-ink); line-height: 1.5;
}
.chat-truncated .el-icon { flex-shrink: 0; }

/* 欢迎块已迁入 AiChatWelcome；这里只保留紧凑模式与减少动效的外层调整。 */
.ai-panel--compact :deep(.chat-welcome) { padding: 20px 8px; }
.ai-panel--compact :deep(.chat-welcome__desc) { font-size: 14px; margin-bottom: 10px; }

@media (prefers-reduced-motion: reduce) {
  :deep(.chat-welcome) { animation: none !important; }
}

/* 快捷问法已撤掉；输入区自己带一条轻分隔线。 */

.ai-panel--compact .chat-input { padding: 10px 12px 12px; }
.chat-input :deep(.el-textarea__inner) { resize: none; }
.chat-input__actions { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; }
.chat-input__buttons { display: flex; align-items: center; gap: 8px; }

/* ============================================================
   视觉重做 · 参照豆包（第 2 步 / 只加不改）
   ------------------------------------------------------------
   写法说明：**追加覆盖**，不动上面任何一条规则。
   原因有二：① 上面是一年多攒下来的，删一条不知道会牵动哪个视图；
   ② CSS 同块内后写的同优先级规则会赢，所以这一层能稳定盖住旧值 ——
   等这一版你点头了，再回头把被盖住的旧规则清掉（那时有截图对照，敢删）。

   豆包那种"干净"，靠三件事：**留白大、卡片化少、边框轻**。
   所以这一层主要在做减法：把"每块都像一张卡"改成"一条一条的正文"。
   ============================================================ */

/* ① 会话框架铺满内容区；正文单独保留舒适阅读宽度。 */
.chat-inner {
  max-width: none;
  margin: 0;
  width: 100%;
  padding-inline: clamp(16px, 2.4vw, 44px);
}

.ai-panel--compact .chat-inner {
  max-width: 100%;
  padding-inline: 0;
}


.chat-messages {
  background: transparent;
}





/* 页面背景保持纯色；质感只放在输入框本体上。 */
.chat-input { background: transparent; }




/* ④ 输入条：贴底的圆角框，聚焦时只加深描边（不要发光） */
.chat-input {
  position: sticky;
  bottom: 0;
  background: transparent;
  border-top: 0;
  padding: 10px 0 14px;
}

.chat-composer {
  position: relative;
  border-radius: 20px;
  background: var(--card);
  border: 1px solid var(--line);
  box-shadow: 0 8px 28px rgba(24, 52, 110, .07), inset 0 1px 0 rgba(255, 255, 255, .65);
  transition: border-color .18s ease, box-shadow .18s ease;
}
.chat-composer:focus-within {
  border-color: var(--accent-line);
  box-shadow: 0 10px 32px rgba(24, 52, 110, .10), 0 0 0 3px var(--accent-soft);
}
.chat-composer.is-busy { opacity: .88; }
.chat-composer__file { display: none; }
.chat-composer__upload {
  position: absolute;
  left: 10px;
  bottom: 10px;
  z-index: 1;
  width: 30px;
  height: 30px;
  padding: 0;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
  transition: background .16s ease, color .16s ease, opacity .16s ease;
}
.chat-composer__upload:hover:not(:disabled) { background: var(--line-2); color: var(--accent); }
.chat-composer__upload:disabled { opacity: .4; cursor: default; }
.chat-composer__actions {
  position: absolute;
  right: 9px;
  bottom: 9px;
  display: flex;
  align-items: center;
  gap: 5px;
}
.chat-composer__icon,
.chat-composer__send {
  width: 30px;
  height: 30px;
  padding: 0;
  border-radius: 50%;
  display: grid;
  place-items: center;
  border: 0;
  cursor: pointer;
  transition: background .16s ease, opacity .16s ease;
}
.chat-composer__icon {
  color: var(--text-2);
  background: var(--card-2);
}
.chat-composer__send {
  color: var(--accent-contrast);
  background: var(--accent);
  box-shadow: 0 4px 12px color-mix(in srgb, var(--accent) 30%, transparent);
}
.chat-composer__send:hover:not(:disabled) { filter: brightness(1.04); }
.chat-composer__icon:hover { background: var(--line-2); }
.chat-composer__send:disabled {
  opacity: .36;
  cursor: default;
  box-shadow: none;
}
.chat-input :deep(.el-textarea__inner) {
  min-height: 54px;
  border-radius: 20px;
  padding: 13px 84px 13px 50px;
  background: transparent;
  box-shadow: none;
  border: 0;
  color: var(--text-1);
  line-height: 1.55;
}
.chat-input :deep(.el-textarea__inner:focus) {
  border: 0;
  box-shadow: none;
}

/* ⑤ 空态：招呼语大一点、居中 */
.chat-welcome { text-align: center; padding: 24px 8px; margin-block: auto; }



/* ⑧ 头像（2.3.4）：动画人物头像，助手不再弱化 —— 头像本来就该看得清 */
</style>
