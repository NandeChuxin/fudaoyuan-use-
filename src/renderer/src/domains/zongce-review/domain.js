/* ==================================================
 * 辅导员工作平台 · 综测审核域
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check

import { registerDomain } from '../registry'

/**
 * 综测审核（辅导员端）：规则/M/N 配置、申报周期开关、申报汇总初审与复核、
 * 导入与申报对照（不重复计分）、公示与确认、附件2样表导出。
 * 班委端由 MyZongce 的初审入口承载；学习委员不拥有成绩/综测导入与审核权限。
 */
registerDomain({
  id: 'zongce-review',
  label: '综测审核',
  icon: 'TrendCharts',
  group: '学业与资助',
  order: 8,
  policyCategory: '教学管理',
  editions: ['counselor'],
  routes: [
    {
      path: '/zongce-review',
      name: 'ZongceReview',
      component: () => import('../../views/ZongceReview.vue')
    }
  ]
})
