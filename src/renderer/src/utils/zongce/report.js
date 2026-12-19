/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 附件 2《综合素质测评成绩单（样表）》导出。
 *
 * 表头口径与附 2 一致（序号 / 学号 / 姓名；基本素质五项得分 + 附加(扣)分 + 前6项总分；
 * 学业加权平均成绩 + 学术科研得分；实践能力班级打分；M/N 占比；综合素质测评得分；
 * 班级/专业排名）。M/N 来自配置（未配置则明示），名次走并列口径。
 */

import { exportXLS } from '../exportSheets'
import { roundTo } from './rules'

/** 附 2 样表的列名（单行表头）。 */
export const ZONGCE_REPORT_HEADERS = [
  '序号', '学号', '姓名',
  '思想政治', '行为规范', '身体素质', '美育素养', '劳动修养',
  '基本素质附加(扣)分', '前6项总分',
  '加权平均成绩', '学术科研得分',
  '实践能力班级打分',
  '学业学术占比M', '实践能力占比N',
  '综合素质测评得分', '班级/专业排名'
]

/**
 * 组一行。
 * @param {{index:number, studentNo:string, name:string,
 *   basicDims:Array<number|null>, basicAdjust:number|null, basicTotal:number|null,
 *   weightedAvg:number|null, academicScore:number|null,
 *   practiceScore:number|null, m:number, n:number,
 *   total:number|null, rank:number|null}} row
 * @returns {Array<string|number>}
 */
export function zongceReportRow(row) {
  const fmt = (v) => (v == null || v === '' ? '' : roundTo(v, 2))
  return [
    row.index,
    row.studentNo || '',
    row.name || '',
    ...(Array.isArray(row.basicDims) ? row.basicDims.map(fmt) : ['', '', '', '', '']),
    fmt(row.basicAdjust),
    fmt(row.basicTotal),
    fmt(row.weightedAvg),
    fmt(row.academicScore),
    fmt(row.practiceScore),
    `${Number(row.m) || 0}%`,
    `${Number(row.n) || 0}%`,
    fmt(row.total),
    row.rank == null ? '' : row.rank
  ]
}

/**
 * 导出附件 2 成绩单（.xls，Excel 可直接打开）。
 * @param {{rows:Array<any>, college?:string, className?:string, term?:string, m?:number, n?:number}} input
 */
export function exportZongceReport({ rows, college = '', className = '', term = '', m = 0, n = 0 }) {
  const body = (rows || []).map((r, i) => zongceReportRow({ ...r, index: i + 1, m, n }))
  const title = `石家庄铁道大学本科生 ${term || ''} 综合素质测评成绩单（${college || ''} ${className || ''}）`
  const footers = []
  if (!(Number(m) > 0 && Number(n) > 0)) {
    footers.push('说明：M/N 未配置或未按办法设值（M+N=80、M≥70、N≤10），综合得分占比未按院系口径核算。')
  }
  exportXLS(`综合素质测评成绩单-${term || '未分学期'}`, title, ZONGCE_REPORT_HEADERS, body, footers)
  return true
}
