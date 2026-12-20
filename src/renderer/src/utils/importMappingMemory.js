/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 按「表结构」的映射记忆（P1-c）。
 *
 * 与 importAliases（按字段记列名叫法）互补：这里按「整张表的归一化表头签名」记
 * 上一次用户确认过的「列 → 目标」决策。下次同结构/同来源的表格出现时，仅作为**建议**
 * 进候选（仍需用户确认），不自动套用；只在导入成功且用户勾选记住时才保存。
 *
 * 存储：settings.importMappingMemory（additive 数组，带 version，随用户偏好备份；
 * 不进诊断包 / 日志）。旧版本忽略该键即可，回滚无需迁移。
 */

import { normalizeHeader } from './importMapping'

/** 结构签名：只由归一化表头 + 列序 + 推断类型构成，不含样本值/学号/姓名等数据。
 * @param {string[]} headers
 * @param {string[]} columnTypes
 */
export function rawSignature(headers, columnTypes) {
  const hs = (Array.isArray(headers) ? headers : []).map((/** @type {any} */ h, /** @type {number} */ i) =>
    normalizeHeader(h) + (Array.isArray(columnTypes) && columnTypes[i] ? ':' + String(columnTypes[i]) : '')
  ).join('|')
  return hs
}

/** 从 settings 读取全部映射记忆（结构不对返回空数组）。
 * @param {Record<string, any>} settings
 */
export function mappingMemories(settings) {
  const all = settings && typeof settings === 'object' ? /** @type {Record<string, any>} */ (settings).importMappingMemory : null
  return (all && Array.isArray(all) ? all : []).filter((/** @type {any} */ m) => m && typeof m === 'object')
}

/**
 * 命中「同集合 + 同结构签名」的启用记忆（最近使用优先）。
 * @param {Record<string, any>} settings
 * @param {string} collection
 * @param {string} signature
 */
export function findMappingMemory(settings, collection, signature) {
  return mappingMemories(settings)
    .filter((/** @type {any} */ m) => m.collection === collection && m.enabled !== false && m.signature === signature)
    .sort((/** @type {any} */ a, /** @type {any} */ b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0))[0] || null
}

/**
 * 保存（或更新）一条映射记忆。只在用户勾选记住且导入成功时调用；返回新 settings。
 * @param {Record<string, any>} settings
 * @param {{ collection: string, signature: string, decisions: Array<any> }} input
 * @returns {Record<string, any>}
 */
export function saveMappingMemory(settings, input) {
  const list = mappingMemories(settings)
  const now = Date.now()
  const existing = list.find((/** @type {any} */ m) => m.collection === input.collection && m.signature === input.signature)
  if (existing) {
    existing.decisions = input.decisions || existing.decisions
    existing.updatedAt = now
    existing.lastUsedAt = now
    existing.useCount = (existing.useCount || 0) + 1
    existing.enabled = true
  } else {
    list.push({
      id: 'mm-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      collection: input.collection,
      signature: input.signature,
      decisions: input.decisions || [],
      enabled: true,
      createdAt: now,
      updatedAt: now,
      lastUsedAt: now,
      useCount: 1
    })
  }
  return { ...(settings || {}), importMappingMemory: list, importMappingMemoryVersion: 1 }
}

/**
 * 把记忆的 decisions 转成 fieldCandidates 可用的 `memory` 建议（按 headerNormalized 匹配）。
 * @param {any} memory findMappingMemory 的结果
 * @returns {Array<{headerNormalized: string, target: any}>}
 */
export function memoryAsSuggestions(memory) {
  if (!memory) return []
  return (memory.decisions || []).map((/** @type {any} */ d) => ({
    headerNormalized: d.headerNormalized || '',
    target: d.target || null
  })).filter((/** @type {any} */ s) => s.headerNormalized && s.target)
}

/** 清空某个集合（或全部）的映射记忆。只清建议，不影响已导入数据。
 * @param {Record<string, any>} settings
 * @param {string} collection
 */
export function clearMappingMemory(settings, collection) {
  let list = mappingMemories(settings)
  if (collection) list = list.filter((/** @type {any} */ m) => m.collection !== collection)
  else list = []
  return { ...(settings || {}), importMappingMemory: list, importMappingMemoryVersion: 1 }
}
