/* ==================================================
 * 辅导员工作平台 edu-workbench
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

/**
 * 公示/通知类文件的性质判断（需求五.3）。
 *
 * 纯函数：只根据文件名 + 文档文本判断性质（成绩公示/获奖公示/名单公示/普通通知），
 * 并给出「提取到哪个业务模块」的建议；不写库、不决定最终落点——是否提取由用户在确认卡选择。
 */

/** @typedef {{ kind:'成绩公示'|'获奖公示'|'名单公示'|'普通通知', module:string, label:string }|null} PublicityClass */

/**
 * 判断一份文档/通知是哪种公示/通知。
 * @param {{ fileName?: string, contentText?: string }} input
 * @returns {PublicityClass}
 */
export function classifyPublicity({ fileName = '', contentText = '' }) {
  const text = `${String(fileName || '')} ${String(contentText || '')}`
  if (!/公示|通知|公告/.test(text)) return null
  // 优先级：成绩 > 获奖 > 名单 > 泛公示 > 普通通知
  if (/成绩|测评|综测|绩点|得分/.test(text)) {
    return { kind: '成绩公示', module: 'scores', label: '学业成绩' }
  }
  if (/获奖|评优|奖学金|助学金|荣誉称号|表彰|优秀/.test(text)) {
    return { kind: '获奖公示', module: 'honor', label: '荣誉/获奖' }
  }
  if (/名单|人员|学生|拟录取|公示名单/.test(text)) {
    return { kind: '名单公示', module: 'students', label: '学生名单' }
  }
  if (/公示/.test(text)) {
    return { kind: '名单公示', module: 'students', label: '学生名单' }
  }
  return { kind: '普通通知', module: 'materials', label: '上传材料' }
}
