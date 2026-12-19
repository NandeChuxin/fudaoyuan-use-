# 综测模块改造说明（综合素质测评）

> 依据：《石家庄铁道大学本科生综合素质测评办法》（学工函〔2024〕3 号，正文 + 附件 1 + 附件 2 样表）
>
> 状态：本地开发完成，待验证；**未执行任何远端仓库同步**（见 AGENTS.md 第 15 节）。

## 一、总览

保留并完善两条数据路径，共用同一套综测结果与权限体系：

1. **导入路径（原有）**：辅导员 / 班长 / 团支书批量导入「综测名单 / 综测成绩」，落在既有 `zongce` 集合，复用导入中心、字段字典与「未识别表头逐列确认」弹窗（`ImportDialog.vue` 已支持全部表的未知列确认，不另写第二套）。
2. **学生自主申报路径（新增）**：申报周期内普通学生上传本人材料，系统按附件 1 自动算**建议分**，经班长/团支书初审、辅导员复核后生成最终得分。

## 二、规则引擎（可配置、可版本化）

- `src/renderer/src/utils/zongce/rules.js` —— 附件 1 分值表（表 1~表 7）、扣分项、可配置参数（M/N、封顶、小数位、论文合著比例、并列排名口径）与其校验。
- `src/renderer/src/utils/zongce/compute.js` —— 打分公式与聚合（三维度、封顶、去重、归一化、排名、综合得分）。
- `src/renderer/src/utils/zongce/declaration.js` —— 学生申报状态机（草稿/已提交/初审通过/已退回/已复核/已确认/已公示/已归档）。
- `src/renderer/src/utils/zongce/store.js` —— 配置就近选择、申报周期判定、申报项归集、导入×申报差异。
- `src/renderer/src/utils/zongce/report.js` —— 附件 2 成绩单导出。

每条得分可追溯到条款号 / 表号（`clause` / `table` 字段）；M/N 未配置时**明确提示、不写死**。

### 规则映射表（条款 / 表号 → 实现位置）

| 条款 | 内容 | 实现 |
|---|---|---|
| 第五条 | 总分 = 基本素质×20% + 学业学术×M% + 实践能力×N%；M+N=80、M≥70、N≤10 | `computeZongce` / `validateMN` |
| 第六条 | 基本素质五项各 20 分；得分 =（小组打分 100 + 附加扣分）÷ 班级最高 ×100 | `computeZongce.basic` |
| 附件1·一(一) 表1 | 先进个人 综合/单项 各档 | `T1_PERSONAL` |
| 附件1·一(二) 表2 | 先进集体 负责人/其他成员（其他成员需核定） | `T2_GROUP` |
| 附件1·一(三) | 通报表扬 +2/+1 | `T3_COMMEND` |
| 附件1·一(四) | 文明宿舍 +2/+1 | `T4_DORM` |
| 附件1·一(五) 表3 | 文体竞赛；特等奖一等奖 90%、集体 50%、四~八名优秀奖、破纪录另加 | `T5_SPORTS_ARTS` |
| 附件1·一(六) | 基本素质扣分（缺席-1/迟到-0.5/通报批评/处分/干部失职 5~10 需核定） | `BASIC_DEDUCTIONS` |
| 附件1·一(七) | 基本素质附加分超 10 以 10 计 | `aggregateItems`（封顶 10） |
| 第七条 | 学业学术 = 加权均分÷最高×100×85% + 学术科研÷科研最高×100×15% | `computeZongce.academic` |
| 附件1·二(一) 表4 | 论文 SCI/EI 20、中文核心 10、普通 5；合著 8:3 / 7:3:2（歧义可配置） | `T4_PAPER` / `thesisRatioFor` |
| 附件1·二(二)1 | 专利 发明 10 / 实用新型 2，递减 20% 前三 | `PATENT` / `stepDown` |
| 附件1·二(二)2 | 课题 国家级 20 / 省市 10 / 厅局市校 6，递减 20% | `RESEARCH_PROJECT` |
| 附件1·二(二)3 | 证书 CET4/6、计算机、普通话；其他酌情 4~6 需核定 | `CERTIFICATES` |
| 附件1·二(二)4 表5 | 学科竞赛 40/35/30、25/20/15、12/8/6 × 目录系数 A1/A2/A3/B | `T5_COMPETITION` |
| 附件1·二(三) | 学术科研超 100 以 100 计 | `aggregateItems`（封顶 100） |
| 第九条 / 附件1·三 | 实践能力 = 班级打分(30)÷最高×100；超 30 以 30 计 | `computeZongce.practice` |
| 附件1·三(一) | 公益志愿每次 1~2（需核定），累计超 10 以 10 | `PRACTICE_PUBLIC` |
| 附件1·三(二) 表6 | 学生干部 组织 10/6、班级 8/5、干事 5 | `T6_CADRE` |
| 附件1·三(三) | 运动队/艺术团/社团/演出志愿服务（每次 1，累计超 10 以 10） | `PRACTICE_SOCIAL` |
| 附件1·三(四) 表7 | 征文/竞赛/报告 各档 | `T7_ESSAY` |
| 附件1·三(五) | 文章发表 8/4/3/2；无刊号 1/0.5 累计封顶 5 | `PRACTICE_PUBLISH` |
| 附件1·三(六)/(七) | 实践扣分；班级打分超 30 以 30 | `PRACTICE_DEDUCTIONS` / `computeZongce` |

### 需人工核定的项（**不得自动给分**）

- 先进集体「其他成员」（表 2）：范围 1~6
- 基本素质「干部不履职减 5~10」
- 论文合著「8:3 / 7:3:2」未配置口径时（标注「口径待院系确认」）
- 学术论文分类未识别、违反学术道德扣 10~20
- 证书「教师资格证及其他专业相关过级取证 4~6」酌情
- 公益志愿每次 1~2 分值
- 学生干部「各职务突出表现另加 1~4」
- 未区分等级的奖项酌情（表 7）

以上统一 `needsReview: true` + `range: [min,max]`，由有权限人员手动给分并填依据。

## 三、数据模型（新增集合，复用统一 mutation + 备份/快照）

| 集合 | 含义 |
|---|---|
| `zongcePeriods` | 申报周期（开始/截止、学期、班级、状态） |
| `zongceConfigs` | 规则配置版本（M/N、小数位、上限、论文比例、设置人/时间） |
| `zongceDeclarations` | 学生申报项（分类/级别/等级/材料/建议分/核定分/状态） |

注册点已同步：`stores/slices/records.js`、`stores/appStore.js`、`stores/snapshot.js`、`stores/lifecycle.js`、`utils/backup.js`（BACKUP_COLLECTIONS + COLLECTION_LABELS）、`utils/demoState.js`（清理清单）。

附件沿用现有 `attachments` 结构，新增 `ownerType: 'zongce.declaration'` 策略（`utils/attachments/policy.js`）。

## 四、权限（融入现有 ACCESS_MATRIX，未另写权限系统）

- `zongce-mine`：student 可见（本人）；`zongce-declare`：student + `cadre:班长` + `cadre:团支书` + counselor。
- `accessControl.js`：`COLLECTION_TO_MODULE` 登记三集合；`canWriteRecords` 放行学生本人 `zongceDeclarations`；`appStore.js` 写闸门按学号二次校验本人。
- 学习委员/其他班委无成绩/综测导入与审核权限（沿用现有矩阵口径）。

## 五、界面

- 辅导员端：`views/ZongceReview.vue`（`domains/zongce-review/domain.js`，`editions: ['counselor']`）——配置/周期/审核/对照/导出。
- 学生端：`views/MyZongce.vue` 扩展「我的综测申报」页签（分类添加、建议分、状态、撤回/草稿）。

## 六、兼容与回滚

- **兼容**：不改动既有 `zongce` 集合结构、`ZONGCE_DIMENSIONS`、`dataSheets.js` 综测表头定义与导入逻辑；三条新集合为新增，老数据原样可读。M/N 未配置时老综测记录照常显示（不参与 M/N 公式）。
- **回滚**：本改造为纯增量（新增文件 + 少量注册点列表追加）；回滚 = 删除 `utils/zongce/`、`views/ZongceReview.vue`、`domains/zongce-review/`，并移除 4 处集合注册行与 1 处注册 import。数据层三集合为独立集合，不影响既有备份/快照。

## 七、验证状态

- **规则引擎单测**（`tests/zongceRules.test.js`）：**34/34 通过**（M/N 校验与综合分公式、基本素质各表 + 扣分 + 10 封顶、学业学术 85%/15% + 100 封顶、论文/专利/课题/证书/竞赛各档 + 8:3/7:3:2 歧义口径、实践能力各表 + 10/30 封顶 + 扣分、归一化除零、并列排名、取整、需人工核定项不得自动给分、dim 归属）。
- **相关回归**：`zongceRank`(21) / `zongceImportDisplay`(3) / `demo`(41，验证 demoState 划分成立) / `componentReferenced`(127，验证新组件 ZongceReview.vue 被正确引用) 全部通过，共 **226/226**。
- **typecheck / typecheck:strict**：通过（新增 1 个干净文件已锁入 strict 棘轮清单）。
- **lint**：通过（顺带清理了上一批遗留的 `service.js` 死函数 `materialDraftForEntry` 与未用变量 `idx`、`Scores.vue` 未用导入 `ZONGCE_DIMENSIONS`）。
- **check:static-policy**：通过（30/30）。
- **build（counselor）**：成功（`✓ built in 1m 20s`；仅有既有的 rendererErrors 动态导入提示，非本次引入）。
- **全量 `npm run test:run`**：受本机环境限制未全绿 —— 失败均为 `[vitest-pool] Timeout waiting for worker / Failed to start forks worker`（`isolate:true` 下 554 个 fork 逐个启动，每 worker 约 8.5s，在同时运行 WorkBuddy vite + 刚重装 3GB node_modules 的负载下超时）。**非断言失败**：`responsiveNav`、`syncIncomingService` 等被标记失败的用例单跑均通过（如 8/8）。定向用例（zongce-*）全部通过。建议在更空闲环境下重跑 `npm run verify` 或 `test:run --no-isolate` 确认。

## 八、改动文件清单

- 新增：`src/renderer/src/utils/zongce/{rules,compute,declaration,store,report}.js`
- 新增：`src/renderer/src/views/ZongceReview.vue`、`src/renderer/src/domains/zongce-review/domain.js`
- 新增：`tests/zongceRules.test.js`
- 修改：`views/MyZongce.vue`（扩展「我的综测申报」页签 + AttachmentPanel 材料上传）、`stores/slices/records.js`、`stores/appStore.js`、`stores/snapshot.js`、`stores/lifecycle.js`、`utils/backup.js`、`utils/demoState.js`、`utils/attachments/policy.js`（新增 `zongce.declaration` 分类）、`features/accessControl.js`（`ACCESS_MATRIX` 增 `zongce-declare`、`COLLECTION_TO_MODULE` 登记三集合、`canWriteRecords` 放行学生 `zongceDeclarations`/`zongce.declaration`）、`registerDomains.js`

## 九、本地提交说明（待用户确认提交边界）

本仓库 `HEAD` 之后的工作区含**多个先前/并行会话的未提交改动**（云模型 provider、综测 AI 导入修复、专业成绩宽表、班干部账号等约 35+ 个已改动文件 + 若干未跟踪文件，且存在**并行会话正在同时修改同一仓库**——例如 `tests/zongceImportDisplay.test.js` 在本次执行期间由 3 个用例增长到 5 个）。本次综测改动与这些改动**交织在同一批文件里**（如 `accessControl.js`、`records.js`、`lifecycle.js`、`snapshot.js`、`backup.js`、`Scores.vue`、`MyZongce.vue` 等既被先前/并行会话改过、也含本次改动）。

按 AGENTS.md 第 15.3 条「授权范围精确，不得顺带推送无关改动」，**无法在不夹带其他会话无关改动的前提下单独提交本次综测改动**，故暂未执行 `git commit`。请用户明确提交边界（例如：把当前全部未提交改动一并提交、或按模块分批、或仅提交本次新增的 `utils/zongce/`、`ZongceReview.vue`、`zongce-review/`、`tests/zongceRules.test.js` 等纯净新增文件），我再据此执行本地提交（不推送）。本次未做任何远端同步。
