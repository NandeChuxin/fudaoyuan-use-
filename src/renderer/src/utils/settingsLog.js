/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 设置变更日志的纯逻辑（UX 计划 · 批次 B 拆分）。
 *
 * 从 Settings.vue 抽出：字段白名单与去重判断不依赖组件实例，独立可测。
 * PIN、找回码、激活码、SMTP 授权码等敏感值永远不在白名单里。
 */

export const SETTINGS_LOG_FIELDS = [
  'school', 'department', 'userName', 'counselor', 'userGender', 'grade',
  'classes', 'classInfo', 'semesterLabel', 'semesterStart', 'psychPeriod',
  'demoMode', 'backupDir', 'logsRetentionDays', 'aiAgentPriority', 'aiCloudPreference',
  'narrationEnabled', 'networkEnabled', 'lockEnabled', 'lockChanged', 'lockPolicy', 'updateStrategy'
]

/**
 * 只取白名单字段；敏感值即使整份 settings 传进来也会被剥掉。
 * @param {any} source
 * @returns {Record<string, any>}
 */
export function pickSettingsForLog(source) {
  /** @type {Record<string, any>} */
  const out = {}
  for (const key of SETTINGS_LOG_FIELDS) {
    if (source && source[key] !== undefined) out[key] = source[key]
  }
  return out
}

/**
 * 是否要跳过这条「5 秒内同一 detail 的重复日志」。
 * @param {any} latest 最近一条日志（store.logs[0]）
 * @param {string} detail 本次变更说明
 * @param {number} [now]
 * @returns {boolean}
 */
export function shouldSkipDuplicateLog(latest, detail, now = Date.now()) {
  const latestAt = latest ? new Date(latest.timestamp).getTime() : 0
  return !!(latest &&
    latest.module === '设置' &&
    latest.detail === detail &&
    Number.isFinite(latestAt) &&
    now - latestAt < 5000)
}
