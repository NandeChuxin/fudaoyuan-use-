// @ts-check
/**
 * 云模型「理解与规划」的严格 JSON Schema + 校验/白名单过滤（云模型 · 阶段 C）。
 *
 * 云模型的产出只能是建议：模块识别 / 字段映射 / 参数建议。它不写库、不算数字。
 * 这里把模型返回的 JSON 用本地 Schema 校验 + 白名单过滤，非法输出一律回退（null），
 * 由上层回到现有 detectImportTarget + buildImportPlan + 用户确认链路。
 *
 * 纯函数，无副作用，可在 node 单测直接钉住。
 */

export function buildImportSuggestionSystemPrompt() {
  return [
    '你是内置智能体的文件理解助手。你的任务：根据用户上传文件的表头与少量脱敏样本，',
    '推断这份表最可能导入到哪个业务模块，并给出字段含义与参数建议。',
    '你只输出一个 JSON 对象，不要输出任何其它文字。你不写数据库，不算统计数字，',
    '不能保证结论正确，只做建议，最终由用户确认。'
  ].join('')
}

export function buildImportSuggestionPrompt({ fileName = '', userText = '', headers = [], samples = [] }) {
  const headerLine = (headers || []).map((h, i) => (i + 1) + '. ' + String(h)).join('；')
  const sampleLines = (samples || []).slice(0, 5).map((row, i) => '样例' + (i + 1) + ': ' + (row || []).map(String).join(' | ')).join('\n')
  return [
    '文件名：' + fileName,
    '用户说明：' + (userText || '（无）'),
    '表头（按列）：' + (headerLine || '（无）'),
    '脱敏样本（最多 5 行）：\n' + (sampleLines || '（无）'),
    '',
    '请输出 JSON，字段如下：',
    '{ "collection": "业务模块标识", "confidence": 0到1的数字, "fieldMap": { "业务字段键": "对应表头列名" }, "params": { "学期": "..." }, "reason": "一句话依据", "needsConfirm": true }',
    'collection 只能从白名单选；拿不准填空字符串。字段键也只能用白名单里业务模块对应的字段。'
  ].join('\n')
}

export const SUGGESTABLE_COLLECTIONS = [
  'scores', 'zongce', 'majorZongce', 'attendance', 'dorm', 'students',
  'talks', 'psych', 'honor', 'discipline', 'leave', 'stay', 'meeting',
  'materials', 'org', 'party', 'tasks', 'courses'
]

export const FIELD_WHITELIST = {
  scores: ['studentNo', 'studentName', 'className', 'courseName', 'term', 'score', 'total'],
  zongce: ['studentNo', 'studentName', 'className', 'term', 'total'],
  majorZongce: ['studentNo', 'studentName', 'className', 'term', 'total'],
  attendance: ['studentNo', 'studentName', 'date', 'status', 'remark'],
  dorm: ['building', 'room', 'members', 'leader'],
  students: ['studentNo', 'name', 'className', 'grade', 'phone'],
  talks: ['studentNo', 'studentName', 'date', 'topic', 'content'],
  psych: ['studentNo', 'studentName', 'level', 'content'],
  honor: ['studentNo', 'studentName', 'type', 'date'],
  discipline: ['studentNo', 'studentName', 'type', 'date', 'reason'],
  leave: ['studentNo', 'studentName', 'startDate', 'endDate', 'reason'],
  stay: ['studentNo', 'studentName', 'reason', 'address'],
  meeting: ['topic', 'date', 'content'],
  org: ['studentNo', 'studentName', 'position', 'date'],
  party: ['studentNo', 'studentName', 'stage', 'date'],
  tasks: ['title', 'content', 'dueDate', 'assignee'],
  courses: ['name', 'teacher', 'term'],
  materials: []
}

export function validateImportSuggestion(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const collection = String(raw.collection || '').trim()
  const safeCollection = SUGGESTABLE_COLLECTIONS.includes(collection) ? collection : ''
  const fieldMap = raw.fieldMap && typeof raw.fieldMap === 'object' && !Array.isArray(raw.fieldMap) ? raw.fieldMap : {}
  const whitelist = safeCollection ? (FIELD_WHITELIST[safeCollection] || []) : []
  const filteredMap = {}
  for (const k of Object.keys(fieldMap)) {
    if (whitelist.length && !whitelist.includes(k)) continue
    const v = fieldMap[k]
    if (v == null) continue
    filteredMap[k] = String(v).trim()
  }
  const params = raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params) ? raw.params : {}
  const confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)
    ? Math.max(0, Math.min(1, raw.confidence)) : 0
  return {
    ok: true,
    suggestion: {
      collection: safeCollection,
      confidence,
      fieldMap: filteredMap,
      params,
      reason: String(raw.reason || '').slice(0, 200),
      needsConfirm: raw.needsConfirm !== false
    }
  }
}

export function extractJsonBlock(text) {
  const s = String(text || '').trim()
  // 用 \u0060 表示反引号，避免 es-module-lexer 对反引号正则的误判。
  const fenced = s.match(new RegExp('\\u0060{3}(?:json)?\\s*([\\s\\S]*?)\\u0060{3}', 'i'))
  const candidate = fenced ? fenced[1] : s
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  return candidate.slice(start, end + 1)
}