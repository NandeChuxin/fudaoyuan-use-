/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 本地模型文件识别统一出口（阶段 1-4 产物）。
 *
 * ImportCenter 与内置智能体共用这一入口，识别结果喂给现有 ai/import/service.js 的提案流程，
 * 不另建第二套导入器 / 字段映射。
 */

export { buildRecognitionReport } from './report'
export { targetCandidates } from './targetCandidates'
export { fieldCandidates, CONFIDENCE } from './fieldSemantics'
export { suggestFieldSemantics, buildSemanticPrompt, validateSemanticOutput } from './localModelAdapter'
