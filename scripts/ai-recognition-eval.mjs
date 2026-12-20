#!/usr/bin/env node
/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */
/**
 * 本地识别层的离线评测（P2-c）：不联网、无模型也能跑出「规则层」基线。
 *
 * 覆盖三块（只用纯函数，不 import aiAccess/Vue/store，可在 vite-node 里直接跑）：
 *   1. fieldCandidates —— 字段语义命中率（精确/模糊/类型启发）；
 *   2. localModelAdapter.suggestFieldSemantics —— 非法输出拒绝率 + 降级率（注入假模型）；
 *   3. classRange —— 班级范围识别与「超出范围需确认」的召回。
 *
 * 用法：npm run ai:recognition:eval [-- --json]
 */
import { fieldCandidates } from '../src/renderer/src/ai/recognition/fieldSemantics.js'
import { suggestFieldSemantics, validateSemanticOutput } from '../src/renderer/src/ai/recognition/localModelAdapter.js'
import { detectTableClasses, classRangeDecision } from '../src/renderer/src/ai/import/classRange.js'

// ── 1) 字段语义命中率（规则层，无模型） ────────────────────────────
const FIELD_CASES = [
  { header: '学号', collection: 'students', expect: 'studentNo' },
  { header: '姓名', collection: 'students', expect: 'name' },
  { header: '班级', collection: 'students', expect: 'class' },
  { header: '性别', collection: 'students', expect: 'gender' },
  { header: '学籍号', collection: 'students', expect: null }, // 应给出模糊建议但不精确命中
  { header: '完全没见过列', collection: 'students', expect: null }
]

function fieldHitRate() {
  let hits = 0
  let total = 0
  const detail = []
  for (const c of FIELD_CASES) {
    total += 1
    const r = fieldCandidates(c.header, { collection: c.collection, usedFields: [] })
    const got = r.recommended && r.recommended.target && r.recommended.target.type === 'field' ? r.recommended.target.key : null
    const exact = got === c.expect
    if (exact) hits += 1
    detail.push({ header: c.header, expect: c.expect, got, strategy: r.recommended ? r.recommended.strategy : null, confidence: r.recommended ? r.recommended.confidence : null })
  }
  return { hits, total, rate: total ? Number((hits / total).toFixed(3)) : 0, detail }
}

// ── 2) 模型适配器：非法输出拒绝率 + 降级率 ───────────────────────────
const MODEL_INPUT = {
  headers: ['姓名', '学号'],
  columns: [
    { header: '姓名', inferredType: 'name', sampleSummary: '短词' },
    { header: '学号', inferredType: 'id', sampleSummary: '短文本' }
  ],
  fieldOptions: [{ key: 'name', label: '姓名' }, { key: 'studentNo', label: '学号' }]
}

async function adapterRates() {
  const cases = [
    { name: '合法高置信', run: async () => ({ ok: true, text: JSON.stringify({ columns: [{ header: '学号', kind: 'field', field: 'studentNo', confidence: 0.9 }] }) }), expectAvailable: true },
    { name: '非法JSON', run: async () => ({ ok: true, text: '这不是 JSON' }), expectAvailable: false },
    { name: '编造字段', run: async () => ({ ok: true, text: JSON.stringify({ columns: [{ header: '学号', kind: 'field', field: 'hack', confidence: 0.9 }] }) }), expectAvailable: false },
    { name: '低置信', run: async () => ({ ok: true, text: JSON.stringify({ columns: [{ header: '学号', kind: 'field', field: 'studentNo', confidence: 0.1 }] }) }), expectAvailable: false },
    { name: '模型报错', run: async () => ({ ok: false, error: 'load fail' }), expectAvailable: false },
    { name: '无 runModel（无通道）', run: null, expectAvailable: false }
  ]
  let correct = 0
  let rejectedIllegal = 0
  let illegalTotal = 0
  const detail = []
  for (const c of cases) {
    const r = await suggestFieldSemantics(MODEL_INPUT, c.run ? { runModel: c.run } : {})
    const ok = (r.available === c.expectAvailable)
    if (ok) correct += 1
    if (!c.expectAvailable) { illegalTotal += 1; if (!r.available) rejectedIllegal += 1 }
    detail.push({ name: c.name, available: r.available, engine: r.engine, reason: r.reason || '' })
  }
  return { correct, total: cases.length, rejectedIllegal, illegalTotal, fallbackRate: illegalTotal ? Number((rejectedIllegal / illegalTotal).toFixed(3)) : 1, detail }
}

// ── 3) 班级范围识别召回 ───────────────────────────────────────────
function classRangeRates() {
  const students = [
    { studentNo: '2024001', name: '张三', class: '机1' },
    { studentNo: '2024002', name: '李四', class: '机2' }
  ]
  const cases = [
    { table: { headers: ['班级', '姓名'], rows: [['机1', '张三'], ['机2', '李四']] }, managed: ['机1', '机2'], expectNeed: false },
    { table: { headers: ['班级', '姓名'], rows: [['机1', '张三'], ['机9', '某人']] }, managed: ['机1', '机2'], expectNeed: true },
    { table: { headers: ['姓名'], rows: [['查无此人']] }, managed: ['机1', '机2'], expectNeed: true }
  ]
  let correct = 0
  const detail = []
  for (const c of cases) {
    const det = detectTableClasses({ table: c.table, students, fileName: '', userText: '' })
    const d = classRangeDecision(det.classes, c.managed)
    const need = det.uncertain || d.need
    if (need === c.expectNeed) correct += 1
    detail.push({ detected: det.classes, source: det.source, uncertain: det.uncertain, need, expectNeed: c.expectNeed, reason: d.reason || '' })
  }
  return { correct, total: cases.length, rate: Number((correct / cases.length).toFixed(3)), detail }
}

function main() {
  const args = process.argv.slice(2)
  const json = args.includes('--json')
  const report = {
    fieldSemantics: fieldHitRate(),
    adapter: null, // 异步填充
    classRange: classRangeRates()
  }
  adapterRates().then((r) => {
    report.adapter = r
    if (json) { console.log(JSON.stringify(report, null, 2)); return }
    console.log('=== 识别层离线基线 ===')
    console.log(`字段语义命中率：${report.fieldSemantics.hits}/${report.fieldSemantics.total} = ${report.fieldSemantics.rate}`)
    console.log(`模型适配器：正确判定 ${report.adapter.correct}/${report.adapter.total}；非法/低置信/无通道降级率 ${report.adapter.fallbackRate}`)
    console.log(`班级范围识别：${report.classRange.correct}/${report.classRange.total} = ${report.classRange.rate}`)
    console.log('注：无本地 .gguf 时本脚本跑的是「规则层」基线与适配器降级路径；真实模型需本机装好模型后用 llmGenerate 注入。')
  })
}

main()
