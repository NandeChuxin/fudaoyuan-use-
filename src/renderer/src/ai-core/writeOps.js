/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）


/**
 * 辅导员工作平台 - 写操作执行链（纯函数核心，全部可单测）
 *
 * 承接 writeTools 的提案，完成「校验 → 变更表 → 落库 → 日志」四步。
 * 这条链是 AI 写操作的**唯一执行出口**：确认卡点了确认之后，数据
 * 只能从这里进 store，不在这里另开旁路。
 *
 * ── 为什么是纯函数 ────────────────────────────────────────────
 * validateWrite / diffRecord 不碰 window、不碰 store 的响应式细节，
 * 给一组数据就能断言 —— 和 narrateValidators 一样，是整套「可审计 AI」
 * 里最容易测、最该测密的部分。applyWrite 只把计划的字段补丁或新记录交给
 * 统一 mutation 层，operationId、revision 和失败回滚都由那一层负责。
 *
 * ── 与 useCrud 的关系 ─────────────────────────────────────────
 * 页面手动增改走 useCrud（带弹窗表单）。AI 写操作**不走 useCrud**：
 * 它的数据来自自然语言提取，没有表单可弹，也没有「编辑中」状态 ——
 * 走的是「确认卡 → applyWrite」这条更短的链路，但落库仍经过同一个
 * mutation 服务；AI 只是另一个调用方，不拥有第二套写库方式。
 */

import { uid, today } from '../utils/dates'
import { normalizeTalk } from '../utils/normalize/talk'
import { normalizeTask } from '../utils/normalize/task'
import { WRITE_TOOLS, WRITE_FIELD_WHITELIST, collectionWritable } from './writeTools'
import { resolveStudent } from '../utils/studentRelation'
import { checkAiAccessForCollection } from '../features/aiAccess'

/* ────────────────────────── ① 校验 ────────────────────────── */

/**
 * 校验一份写入提案。
 * @param {any} store appStore
 * @param {any} plan  { tool, params } —— writeTools.detectWriteIntent 的产物
 * 返回写成**带可选字段的单一形状**（理由见 modelQuery.validateQuery：这一版 TS
 * 不对 JSDoc 声明的联合做收窄，调用方 `if (!c.ok) c.reason` 会报错）。
 * @returns {{ok:boolean, reason?:string, field?:string}}
 */
export function validateWrite(store, plan) {
  if (!plan || !plan.tool) return { ok: false, reason: '没有指定写操作' }
  const tool = (/** @type {Record<string, any>} */ (WRITE_TOOLS))[plan.tool]
  if (!tool) return { ok: false, reason: `不认识的写操作「${plan.tool}」` }
  if (!collectionWritable(tool.collection)) {
    return { ok: false, reason: `「${tool.title}」要写入的集合没有登记，已拒绝` }
  }
  // 角色/职务闸门（2026-12 AI 权限模型）：集合可写 ≠ 当前身份可写。
  // AI 是自然语言入口，必须在**工具执行层**按「集合 → 模块 → 角色/职务」查
  // 统一能力权限表，否则班干部可经 AI 越权写入非本职务模块、普通学生可经 AI 写入。
  // 判定同源 accessControl（ACCESS_MATRIX + COLLECTION_TO_MODULE + 角色/职务），
  // 增补「AI 是否能写」这一维度，见 features/aiAccess.js。
  const aiGate = checkAiAccessForCollection(String(tool.collection || ''), 'write')
  if (!aiGate.ok) {
    // 拒绝留痕：只记「谁 × 什么模块被拒」，不含参数里的敏感值（学生名/电话等）。
    try {
      if (store && typeof store.addLog === 'function') {
        store.addLog({
          action: 'AI写入',
          origin: 'ai-write-denied',
          title: `拒绝：${tool.title}`,
          detail: `${aiGate.reason || '当前身份无权写入该模块'}`,
          module: aiGate.module || '',
          undo: null
        })
      }
    } catch (_) { /* 日志失败不影响拒绝结论 */ }
    return { ok: false, reason: aiGate.reason || `当前身份不能通过 AI 写入「${tool.title}」` }
  }
  const params = plan.params || {}

  // ① 必填
  for (const key of tool.required || []) {
    const v = params[key]
    if (v === undefined || v === null || String(v).trim() === '') {
      return { ok: false, reason: `还差「${fieldLabelOf(tool, key)}」，请补全后再说`, field: key }
    }
  }

  if (plan.tool === 'updateCourseSetting') {
    const target = (store.courses || []).find((/** @type {any} */ c) => String(c.name) === String(params.courseName || ''))
    if (!target) return { ok: false, reason: `课程「${params.courseName}」不在课程主数据里`, field: 'courseName' }
    if (params.credit !== undefined && (!Number.isFinite(Number(params.credit)) || Number(params.credit) <= 0)) {
      return { ok: false, reason: '课程学分必须大于 0', field: 'credit' }
    }
    for (const key of ['usualWeight', 'finalWeight']) {
      if (params[key] === undefined) continue
      const n = Number(params[key])
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        return { ok: false, reason: `${fieldLabelOf(tool, key)}必须在 0–100 之间`, field: key }
      }
    }
  }

  // ② 关联学生必须存在（写了 studentName 的工具，名字必须能在档案里找到）
  //    任务 1 扩展后：honor/finance/leave/stay/pcontact/discipline/focus 同样按姓名关联
  if (['talks', 'attendance', 'students', 'honor', 'finance', 'leave', 'stay', 'pcontact', 'discipline', 'focus'].includes(tool.collection)) {
    const name = params.studentName
    if (name) {
      const r = resolveStudent(name, store.students || [])
      if (r.status === 'ambiguous') {
        return { ok: false, reason: `学生「${name}」有 ${r.count} 位同名，请先在学生档案中确认具体是谁`, field: 'studentName' }
      }
      if (r.status === 'missing') {
        return { ok: false, reason: `学生「${name}」不在档案里，无法关联记录`, field: 'studentName' }
      }
    }
  }

  // ③ 字段白名单 + 值域（select 只认选项，date 只认格式）
  const whitelist = WRITE_FIELD_WHITELIST[plan.tool] || new Set()
  for (const [key, value] of Object.entries(params)) {
    if (key === 'studentName' || key === 'field' || key === 'fieldLabel' || key === 'value' || key === 'dorm') continue
    if (!whitelist.has(key)) {
      return { ok: false, reason: `「${key}」不在「${tool.title}」的允许字段里，已拒绝`, field: key }
    }
    const fd = tool.fields.find((/** @type {any} */ f) => f.key === key)
    if (!fd) continue
    // 空字符串 = 没提取到，不算非法（build 有默认值兜底）；只拦**非空但不在选项里**的
    if (fd.type === 'select' && fd.options && value !== '' && value != null && !fd.options.includes(value)) {
      return { ok: false, reason: `「${fd.label}」只能填 ${fd.options.join('/')}，不能是「${value}」`, field: key }
    }
    if (fd.type === 'date' && value && !/^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
      return { ok: false, reason: `「${fd.label}」需要 YYYY-MM-DD 格式，现在是「${value}」`, field: key }
    }
  }

  // ④ updateStudentField 专用：field 必须在学生可写白名单里
  if (plan.tool === 'updateStudentField') {
    // dorm 模式（宿舍拆楼号/房号）不需要 field/value，两个都空时校验 dorm
    if (!params.dorm && (!params.field || params.value === undefined)) {
      return { ok: false, reason: '还差「要改的字段和新值」，请补全后再说' }
    }
    if (params.dorm) {
      if (!params.dorm.dormBuilding && !params.dorm.dormRoom) {
        return { ok: false, reason: '还差「新宿舍」，请补全后再说' }
      }
      const r = resolveStudent(params.studentName, store.students || [])
      if (r.status === 'ambiguous') return { ok: false, reason: `学生「${params.studentName}」有 ${r.count} 位同名，请先在学生档案中确认具体是谁`, field: 'studentName' }
      if (!r.student) return { ok: false, reason: `学生「${params.studentName}」不在档案里`, field: 'studentName' }
      return { ok: true }
    }
    const fieldKey = params.field
    const ok = WRITE_FIELD_WHITELIST.updateStudentField.has(fieldKey)
    if (!ok) {
      return { ok: false, reason: `学生档案暂不支持由 AI 修改「${fieldKey}」这个字段`, field: 'field' }
    }
    const r = resolveStudent(params.studentName, store.students || [])
    if (r.status === 'ambiguous') return { ok: false, reason: `学生「${params.studentName}」有 ${r.count} 位同名，请先在学生档案中确认具体是谁`, field: 'studentName' }
    if (!r.student) return { ok: false, reason: `学生「${params.studentName}」不在档案里`, field: 'studentName' }
  }

  return { ok: true }
}

/**
 * @param {any} tool
 * @param {any} key
 */
function fieldLabelOf(tool, key) {
  const fd = tool.fields.find((/** @type {any} */ f) => f.key === key)
  return fd ? fd.label : key
}

/* ────────────────────────── ② 变更表 ────────────────────────── */

/**
 * 算「这次写入会改什么」—— 确认卡上给用户看的原值→新值。
 * @param {any} store
 * @param {any} plan
 * @returns {Array<{ field: string, label: string, old: string, new: string }>}
 */
export function diffRecord(store, plan) {
  const tool = (/** @type {Record<string, any>} */ (WRITE_TOOLS))[plan.tool]
  if (!tool) return []
  const params = plan.params || {}

  if (tool.collection === 'courses') {
    const target = (store.courses || []).find((/** @type {any} */ c) => String(c.name) === String(params.courseName || ''))
    if (!target) return []
    const patch = tool.build(store, params)
    return Object.entries(patch).map(([k, v]) => ({
      field: k,
      label: (tool.fields.find((/** @type {any} */ f) => f.key === k) || {}).label || k,
      old: String(target[k] ?? ''),
      new: String(v)
    }))
  }

  // 新增类：没有旧值，给出「将新增」的字段预览
  if (tool.collection !== 'students') {
    const out = []
    for (const key of Object.keys(params)) {
      if (key === 'studentName' || key === 'field' || key === 'fieldLabel' || key === 'dorm') continue
      const v = params[key]
      if (v === undefined || v === null || String(v).trim() === '') continue
      const fd = tool.fields.find((/** @type {any} */ f) => f.key === key)
      out.push({ field: key, label: fd ? fd.label : key, old: '', new: String(v) })
    }
    // 学生名永远是第一条
    if (params.studentName) {
      out.unshift({ field: 'studentName', label: '学生', old: '', new: params.studentName })
    }
    return out
  }

  // 修改类：学生档案，逐个字段比对旧值。
  // 比对哪些字段**以 tool.build 为准** —— 「要改什么」只有一处定义。
  // 原先这里自己维护了一份字段列表（`if (params.dorm)` 分支），与 build 的
  // 返回集并不一致：build 无条件返回楼号+房号两个键（没提到的补空串 → 清空），
  // 而这里又跳过空值不显示 → 出现"卡上只写改房号、保存却把楼号也清了"。
  // 现在两边共用 build 的输出，字段集不可能再走偏。
  const resolved = resolveStudent(params.studentName, store.students || [])
  if (!resolved.student) return []
  const target = resolved.student
  const patch = tool.build(store, params)
  const out = []
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) continue
    const fd = tool.fields.find((/** @type {any} */ f) => f.key === k)
    const fallback = k === 'dormBuilding' ? '宿舍楼' : k === 'dormRoom' ? '宿舍房号' : (params.fieldLabel || k)
    out.push({
      field: k,
      label: fd ? fd.label : fallback,
      old: String(target[k] || ''),
      new: String(v)
    })
  }
  return out
}

/* ────────────────────────── ③ 落库 ────────────────────────── */

/**
 * 执行写入。确认后调用；返回 undo 信息供回滚。
 * 返回写成带可选字段的单一形状（理由同 validateWrite：这一版 TS 不做联合收窄），
 * undo 是回滚信息（修改类给旧值补丁、新增类给 recordId）。
 * @returns {{ok:boolean, recordId?:string, undo?:Object, summary?:string, reason?:string}}
 * @param {any} store
 * @param {any} plan
 */
export function applyWrite(store, plan) {
  const tool = (/** @type {Record<string, any>} */ (WRITE_TOOLS))[plan.tool]
  if (!tool) return { ok: false, reason: `不认识的写操作「${plan.tool}」` }
  const params = plan.params || {}

  try {
    const mutation = store.mutations
    if (!mutation) return { ok: false, reason: '写入服务尚未就绪' }
    if (tool.collection === 'courses') {
      const target = (store.courses || []).find((/** @type {any} */ c) => String(c.name) === String(params.courseName || ''))
      if (!target) return { ok: false, reason: `课程「${params.courseName}」不在课程主数据里` }
      const patch = tool.build(store, params)
      const undo = /** @type {{collection: string, recordId: any, patch: Record<string, any>}} */ ({ collection: 'courses', recordId: target.id, patch: {} })
      for (const k of Object.keys(patch)) {
        undo.patch[k] = target[k]
      }
      const applied = mutation.applyBatch([{
        type: 'update',
        collection: 'courses',
        id: target.id,
        patch: { ...patch, updatedAt: today() },
        expectedRevision: target.revision
      }], { notifyAudit: false, reason: 'ai-write:update-course' })
      if (!applied.ok) return { ok: false, reason: applied.conflict?.message || 'AI 写入失败' }
      return { ok: true, recordId: target.id, undo, summary: tool.summary(params) }
    }
    if (tool.collection === 'students') {
      const resolved = resolveStudent(params.studentName, store.students || [])
      if (!resolved.student) return { ok: false, reason: `学生「${params.studentName}」不在档案里，或存在同名需先确认` }
      const target = resolved.student
      const patch = tool.build(store, params)
      const undo = /** @type {{collection: string, recordId: any, patch: Record<string, any>}} */ ({ collection: 'students', recordId: target.id, patch: {} })
      for (const k of Object.keys(patch)) {
        undo.patch[k] = target[k]
      }
      const applied = mutation.applyBatch([{
        type: 'update',
        collection: 'students',
        id: target.id,
        patch: { ...patch, updatedAt: today() },
        expectedRevision: target.revision
      }], { notifyAudit: false, reason: 'ai-write:update-student' })
      if (!applied.ok) return { ok: false, reason: applied.conflict?.message || 'AI 写入失败' }
      return { ok: true, recordId: target.id, undo, summary: tool.summary(params) }
    }

    // 挂到学生名下的工具（谈话/考勤）：学生必须存在，否则拒绝
    if (tool.collection === 'talks' || tool.collection === 'attendance') {
      const r = resolveStudent(params.studentName, store.students || [])
      if (!r.student) return { ok: false, reason: `学生「${params.studentName}」不在档案里，或存在同名需先确认` }
    }

    const draft = tool.build(store, params)
    let record
    if (tool.collection === 'talks') {
      record = normalizeTalk({ ...draft, studentName: params.studentName, studentId: (resolveStudent(params.studentName, store.students || []).student || {}).id || '' })
    } else if (tool.collection === 'tasks') {
      record = normalizeTask({ ...draft, id: uid('task') })
    } else {
      record = { id: uid('rec'), createdAt: today(), ...draft, studentName: params.studentName, studentId: (resolveStudent(params.studentName, store.students || []).student || {}).id || '' }
    }
    const applied = mutation.applyBatch([{
      type: 'create',
      collection: tool.collection,
      record
    }], { notifyAudit: false, reason: 'ai-write:create' })
    if (!applied.ok) return { ok: false, reason: applied.conflict?.message || 'AI 写入失败' }
    const saved = applied.results[0].record
    return {
      ok: true,
      recordId: saved.id,
      undo: { collection: tool.collection, recordId: saved.id, patch: null },
      summary: tool.summary(params)
    }
  } catch (err) {
    return { ok: false, reason: (err && err.message) || String(err) }
  }
}

/* ────────────────────────── ④ 操作日志 ────────────────────────── */

/** 日志页那一列徽标与"操作类型"筛选器读的键。改这里要同步 views/Logs.vue 的选项表 */
export const AI_WRITE_ACTION = 'AI写入'

/**
 * 记一条 AI 写操作日志（供 Logs 页展示与回滚定位）。
 * 走 store.addLog —— 与系统其它操作日志同一条链，三层持久化直接生效。
 *
 * `action` 不能少：Logs 页拿它渲染那一列徽标、也是"操作类型"筛选的键。
 * 只写 origin 的话，这条日志在页面上是一个**空徽标**，按类型筛也必然被排除掉
 * —— 最该留痕的那一类写入，反而最难在日志里认出来。
 */
/**
 * @param {any} store
 * @param {any} entry
 */
export function recordAiWriteLog(store, entry) {
  store.addLog({
    action: AI_WRITE_ACTION,
    origin: 'ai-write',
    title: entry.title,
    detail: entry.summary,
    studentName: entry.studentName || '',
    undo: entry.undo || null,
    // 提案 id（w_…）——「撤销这条」按它精确回滚，而不是全局"最近 N 条"
    proposalId: entry.proposalId || null
  })
}
