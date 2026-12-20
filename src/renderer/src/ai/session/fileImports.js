// @ts-check
import { reactive } from 'vue'
import { readTable } from '../../utils/importer'
import { readImportFile } from '../../utils/importFileReader'
import { buildRecognitionReport } from '../recognition/report'
import { llmGenerate } from '../../utils/llmClient'
import { useAppStore } from '../../stores/appStore'
import {
  createImportProposal, refineImportProposal, confirmImportProposal,
  cancelImportProposal, tableFromObjects
} from '../import/service'
import { isImportPending } from '../import/queue'
import { messages, busy, waitPhase, busySince, inputText } from './runtime'
import { counters } from './counter'
import { getTimeStr } from './helpers'
import { persistConversation } from './persistence'

/**
 * AI 会话里的「文件上传 → 自动整理 → 确认后批量导入」入口。
 *
 * 只负责会话编排：推用户/助手消息、调用 import/service、同步消息上的
 * fileImport 卡片状态并落盘；真正的解析、校验、备份与写库全在 ai/import/。
 */

function toCardProp(id, draft) {
  const status = draft.kind === 'ready' || draft.kind === 'questions' ? 'pending' : 'invalid'
  return {
    id,
    title: draft.title || '文件导入',
    fileName: draft.fileName || '',
    collection: draft.collection || '',
    label: draft.label || '',
    status,
    summary: draft.summary || '',
    stats: draft.stats ? { ...draft.stats } : null,
    questions: (draft.questions || []).map((q) => ({
      key: q.key,
      label: q.label,
      type: q.type || 'select',
      placeholder: q.placeholder || '',
      // 多选（班级等）的值是数组，不能被 String() 压成 "班1,班2" 字符串，否则 el-select multiple 回显不了。
      value: (q.type === 'multiselect' || q.multiple) && Array.isArray(q.value)
        ? q.value.map((/** @type {any} */ v) => String(v))
        : (q.value != null ? String(q.value) : ''),
      options: (q.options || []).map((o) => ({ value: String(o.value), label: String(o.label) }))
    })),
    changes: (draft.changes || []).slice(0, 60).map((c) => ({
      label: String(c.label || ''),
      old: String(c.old || ''),
      new: String(c.new || '')
    })),
    skippedRows: (draft.skippedRows || []).slice(0, 200).map((r) => ({
      line: Number(r.line) || 0,
      reason: String(r.reason || '')
    })),
    warnings: (draft.warnings || []).slice(0, 60).map((w) => ({
      line: Number(w.line) || 0,
      message: String(w.message || '')
    })),
    logId: '',
    result: null,
    engine: draft.recognition ? String(draft.recognition.engine || 'rule') : '',
    recognition: draft.recognition || null
  }
}

/** @param {{ text: string, fileImport?: any, question?: string }} input */
function pushAssistant({ text, fileImport = null, question = '' }) {
  counters.msg += 1
  const msg = reactive({
    id: counters.msg,
    role: 'assistant',
    turnId: counters.msg,
    route: '',
    routeIntent: '',
    routeReasons: [],
    authority: text,
    shown: text,
    content: '',
    time: getTimeStr(),
    refs: [],
    cards: [],
    sources: [],
    ids: [],
    trace: [],
    isHelp: false,
    isEmpty: false,
    clarify: false,
    tierGap: false,
    error: false,
    narration: 'none',
    narrationLabel: '',
    question,
    writeProposal: null,
    writeProposals: null,
    fileImport
  })
  messages.value.push(msg)
  return messages.value[messages.value.length - 1]
}

function pushUser(content) {
  counters.msg += 1
  messages.value.push({
    id: counters.msg,
    role: 'user',
    turnId: counters.msg,
    content,
    time: getTimeStr()
  })
}

function dormUnitLabel(prop) {
  return prop && prop.collection === 'dorm' ? '间宿舍' : '条记录'
}

function formatSkippedBrief(rows, limit = 4) {
  const list = Array.isArray(rows) ? rows : []
  if (!list.length) return ''
  const brief = list.slice(0, limit).map((r) => `第 ${r.line || '?'} 行：${r.reason || '原因未知'}`).join('；')
  return list.length > limit ? `${brief} 等共 ${list.length} 条` : brief
}

function buildDoneText(prop, r) {
  const stats = r.stats || prop.stats || {}
  const added = Number(r.added ?? stats.added ?? 0)
  const updated = Number(r.updated ?? stats.updated ?? 0)
  const skipped = Number(stats.skipped ?? (r.skippedRows || []).length)
  const unit = dormUnitLabel(prop)
  const parts = [
    `已完成「${prop.label || r.label || '文件'}」导入：《${prop.fileName || r.fileName || ''}》。`,
    `成功新增 ${added} ${unit}、更新 ${updated} ${unit}`
      + (prop.collection === 'dorm' && stats.students ? `（共 ${stats.students} 名学生）` : '')
      + '。'
  ]
  if (skipped) {
    parts.push(`有 ${skipped} 行未导入：${formatSkippedBrief(r.skippedRows || prop.skippedRows)}。完整失败条目和原因见下方卡片。`)
  }
  if (r.recovery && r.recovery.browser) {
    parts.push('当前为浏览器预览模式，未创建本机导入前恢复点。')
  } else if (r.recovery && r.recovery.path) {
    parts.push('导入前已自动创建恢复点，可在操作日志或此卡片整体撤销。')
  }
  return parts.join('')
}

/**
 * 上传一个名单/表格文件：解析 → 识别模块 → 给出预览或只询问关键信息。
 * @param {File|any} file
 * @param {{ note?: string, collection?: string, scrollToBottom?: Function }} [opts]
 */
export async function uploadImportFile(file, opts = {}) {
  if (!file) return { ok: false, reason: '没有选择文件' }
  if (busy.value) return { ok: false, reason: '上一条还在处理，请稍候再上传' }
  const note = String(opts.note != null ? opts.note : inputText.value || '').trim()
  const fileName = String(file.name || '未命名文件')
  const prompt = note ? `上传文件：${fileName}（${note}）` : `上传文件：${fileName}`

  busy.value = true
  waitPhase.value = 'local-data'
  busySince.value = Date.now()
  pushUser(prompt)
  if (note) inputText.value = ''
  try {
    let table
    let documentProfile = null
    try {
      const t = await readTable(file)
      const rawLines = /** @type {any} */ (t).lines
      table = t.objects ? tableFromObjects(t.objects) : {
        headers: t.headers || [],
        rows: t.rows || [],
        lines: Array.isArray(rawLines) ? rawLines : []
      }
    } catch (firstErr) {
      // readTable 不认（docx/pdf/图片/tsv/txt）：改走 readImportFile 的文档/文本分派。
      try {
        const profile = await readImportFile(file)
        if (profile && profile.error) throw new Error(profile.error, { cause: firstErr })
        if (profile && profile.parseMode === 'document') {
          // 文档/图片：识别不出结构化表格 → 作为「上传材料原样保存」提案，文本按行转单列矩阵。
          documentProfile = profile
          const text = String(profile.textPreview || '')
          const textRows = text
            ? text.split(/\r?\n/).map((/** @type {string} */ l) => [l])
            : [['（未提取到文本）']]
          table = { headers: ['内容'], rows: textRows, lines: textRows.map((_, i) => i + 1) }
        } else if (profile && profile.objects) {
          table = tableFromObjects(profile.objects)
        } else if (profile && Array.isArray(profile.sheets) && profile.sheets.length) {
          const s = profile.sheets.find((/** @type {any} */ sh) => sh && !sh.empty) || profile.sheets[0]
          table = s ? { headers: s.headers || [], rows: s.matrix || [], lines: s.lines || [] } : { headers: [], rows: [], lines: [] }
        } else {
          throw new Error('没有可读取的内容', { cause: firstErr })
        }
      } catch (secondErr) {
        const reason = (secondErr && secondErr.message) || (firstErr && firstErr.message) || '文件无法解析'
        const text = `读取《${fileName}》失败：${reason}。没有改动任何数据。`
        pushAssistant({ text, question: prompt })
        persistConversation()
        opts.scrollToBottom?.()
        return { ok: false, reason: text }
      }
    }

    // 本地识别报告：复用同一份文件做画像/目标/字段识别（含本地模型语义建议），
    // 失败或降级都返回可用的 rule 引擎报告；识别结果只预填，不写库。
    // 文档/图片走材料保存，不跑表格识别。
    let recognition = null
    if (!documentProfile) {
      try {
        recognition = await buildRecognitionReport(file, {
          userText: note,
          collection: String(opts.collection || ''),
          runModel: async (prompt) => llmGenerate(prompt, { mode: 'structured', noThink: true })
        })
        if (!recognition || recognition.ok === false) recognition = null
      } catch (_) {
        recognition = null
      }
    }

    const { id, draft } = createImportProposal({
      table,
      fileName,
      userText: note,
      collection: documentProfile ? 'materials' : String(opts.collection || ''),
      content: documentProfile ? { fileType: String(documentProfile.ext || ''), sheetName: fileName, text: String(documentProfile.textPreview || '') } : {},
      recognition
    })
    const prop = toCardProp(id, draft)
    const msg = pushAssistant({ text: draft.summary, fileImport: prop, question: prompt })
    persistConversation()
    opts.scrollToBottom?.()
    return { ok: true, id, draft, msg }
  } finally {
    busy.value = false
    waitPhase.value = 'idle'
    busySince.value = 0
  }
}

/** 用户在卡片上补充/修改关键信息（目标模块、列映射、统一楼栋）后重新整理。 */
export function refineFileImport(msg, wp) {
  const prop = wp || (msg && msg.fileImport)
  if (!prop || prop.status !== 'pending') return { ok: false, reason: '这条导入提案已结束' }
  const answers = (prop.questions || []).map((q) => ({ key: q.key, value: q.value }))
  const draft = refineImportProposal(prop.id, answers)
  if (!draft) {
    prop.status = 'expired'
    persistConversation()
    return { ok: false, reason: '这次导入提案已失效，请重新上传文件' }
  }
  const next = toCardProp(prop.id, draft)
  Object.assign(prop, next)
  if (msg) {
    msg.authority = draft.summary
    msg.shown = draft.summary
  }
  persistConversation()
  return { ok: draft.kind === 'ready', draft }
}

/** 用户确认导入：执行批量写入并汇总成功/失败结果。 */
export async function confirmFileImport(msg, wp) {
  const prop = wp || (msg && msg.fileImport)
  if (!prop || prop.status !== 'pending') return { ok: false, reason: '这条导入提案已结束' }
  if (!isImportPending(prop.id)) {
    prop.status = 'expired'
    persistConversation()
    return { ok: false, reason: '这次导入提案已失效，请重新上传文件' }
  }
  if (Array.isArray(prop.questions) && prop.questions.length) {
    return { ok: false, reason: '请先确认卡片里的关键信息并点击「按此整理」' }
  }
  const r = await confirmImportProposal(prop.id)
  if (r.ok) {
    prop.status = 'done'
    prop.logId = r.logId || ''
    prop.questions = []
    prop.stats = r.stats ? { ...r.stats } : prop.stats
    prop.skippedRows = (r.skippedRows || prop.skippedRows || []).map((x) => ({ ...x }))
    prop.warnings = (r.warnings || prop.warnings || []).map((x) => ({ ...x }))
    prop.changes = (r.changes || prop.changes || []).map((x) => ({ ...x }))
    prop.result = {
      added: r.added,
      updated: r.updated,
      skipped: (r.stats && r.stats.skipped) || 0,
      recovery: r.recovery || null
    }
    const text = buildDoneText(prop, r)
    if (msg) {
      msg.authority = text
      msg.shown = text
    }
    persistConversation()
    return r
  }

  if (r.notReady && r.draft) {
    const next = toCardProp(prop.id, r.draft)
    Object.assign(prop, next)
    if (msg) {
      msg.authority = r.draft.summary
      msg.shown = r.draft.summary
    }
    persistConversation()
    return r
  }

  prop.status = 'failed'
  prop.result = { error: r.reason || '导入失败' }
  const text = `导入失败：${r.reason || '未知原因'}。现有数据没有改变。`
  if (msg) {
    msg.authority = text
    msg.shown = text
  }
  persistConversation()
  return r
}

/** 用户取消这次导入：不入库，只记状态。 */
export function cancelFileImport(msg, wp) {
  const prop = wp || (msg && msg.fileImport)
  if (!prop || prop.status !== 'pending') return { ok: false, reason: '这条导入提案已结束' }
  const r = cancelImportProposal(prop.id)
  prop.status = r.ok ? 'cancelled' : 'expired'
  prop.questions = []
  persistConversation()
  return r
}

/** 撤销已经完成的整次导入（删除新增、还原被更新的记录）。 */
export function rollbackFileImport(msg, wp) {
  const prop = wp || (msg && msg.fileImport)
  if (!prop || !prop.logId) return { ok: false, reason: '这条导入记录没有可撤销的台账' }
  const store = useAppStore()
  const r = store.restoreImport(prop.logId)
  if (r && r.ok) {
    prop.status = 'rolledback'
    prop.result = {
      ...(prop.result || {}),
      rolledBack: true,
      removed: r.removed || 0,
      restored: r.restored || 0
    }
    const text = `已撤销这次「${prop.label || '文件'}」导入：删除新增 ${r.removed || 0} 条、还原 ${r.restored || 0} 条。`
    if (msg) {
      msg.authority = text
      msg.shown = text
    }
    persistConversation()
  }
  return r
}

export { isImportPending }
