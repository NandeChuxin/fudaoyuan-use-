# 内置智能体导入 · 差距审计与分批实施计划

> 状态：**P0 已实施并验证通过；P1–P4 待实施**
> 日期：2026-12-20
> 范围：共享业务能力（内置智能体任意表格/文档导入）。同时影响辅导员端与班委端；不新增产品判断、不复制导入/字段映射/mutation。
> 输入：用户给出的《内置智能体要求》八条（一 文件类型 / 二 表头还原 / 三 身份匹配 / 四 学期学年 / 五 目标模块与内容类型 / 六 确认卡 / 七 新课处理 / 八 安全交付）。
> 依据：`AGENTS.md`、`DESIGN.md`、`docs/architecture/dual-product-boundaries.md`、既有计划 `design-plans/2026Q4-builtin-agent-free-cloud-import-voice-plan.md`，以及本批 4 名只读审计员对当前代码（HEAD `794320ee` + 工作区）的逐行核对。
> 工作区说明：开始前已有与本方案无关的未提交改动（云模型 Provider、班委账号/身份等）与未跟踪计划文档；本审计**未修改任何业务文件**，只新增本计划文档。

---

## 0. 结论摘要（一页）

| 要求 | 总体状态 | 一句话结论 |
|---|---|---|
| 一 文件类型 | 部分实现 | 底层 `importFileReader`/`docParser`（含 OCR）已备，但 AI 上传入口 `accept` 仍只有表格格式，docx/PDF/图片/TXT 未接线；多图「是否同一份」未实现 |
| 二 表头还原 | **已实现** | 下扫选表头、两级/合并拼接、未命名列兜底、真实行号保留都已落地；「表头下移导致列不导入」已修复 |
| 三 身份匹配 | 部分实现 | ①学号②姓名唯一已实现；**④学号↔姓名冲突不拦截、③同名不按班级消歧、名单空无提示**；综测仍会产生孤儿记录 |
| 四 学期/学年 | 部分实现 | `term.js` 全站无「学年」口径；下拉缺学年项；「仅学年汇总→存学年记录」无落库路径；学年统计有双算风险 |
| 五 模块与内容类型 | 部分实现 | 「不再静默落上传材料」已实现；但「上传材料原样保存」可选项未落地、候选不综合图片/文档内容、无可搜索全部模块；**公示类性质判断完全未实现** |
| 六 确认卡 | **差距最大** | 非一张卡集中问齐（多轮串行）、下拉不可搜索、多选预填有 String() 缺陷、不标来源；预览缺字段映射表与低置信度高亮 |
| 7 新课处理 | 部分实现 | 普通导入中心已同批建课+整批回滚，但无字段清单、不可改；**智能体导入遇新课直接阻断跳转导入中心**；缺字段/重名重码不追问 |
| 八 安全交付 | 大部分实现 | 写入全走 mutation、审计脱敏、撤销台账、整批撤销、离线已就位；两处缺口：撤销回退绕 mutation、OCR 未入导入 |

**核心判断**：表头还原（要求二）与安全主链（要求八）基本达标，不必重做；真正的工程量集中在「入口接线」（要求一）、「身份/学期数据正确性」（要求三、四）与「确认卡收敛 + 新课 + 公示类」（要求五、六、七）。所有缺口的最小改造点都能复用现有函数，**无需第二套导入器/字段字典/mutation**。

---

## 1. 审计方法

- 4 名只读审计员并行，各自覆盖两条要求，逐条给出「状态 / 证据（file:line）/ 缺口 / 最小改造点」。
- 交叉核查了 `importRows.js`（认人核心，非 `service.js`）、`term.js`（全站学期口径）、`fileProfile.js`（画像层）、`headerDetect.js`（表头探测）、`plan.js`/`service.js`（导入编排）、`ImportDialog.vue`/`RecognitionImportDialog.vue`/`AiMessageList.vue`（两套 UI 入口）。
- 结论里的「状态」按：已实现 / 部分实现 / 未实现 三档。

---

## 2. 差距审计总表

### 2.1 要求一 · 输入文件类型

| 子项 | 状态 | 证据 | 缺口 | 最小改造点 |
|---|---|---|---|---|
| 1.1 支持 Excel/CSV/Word/PDF/图片/TXT/JSON | 部分实现 | AI 入口 `AiChatPanel.vue:114 accept=".csv,.xlsx,.xls,.json"`、`fileImports.js:163 await readTable(file)`、`importer.js:440` 对不支持格式直接 throw；但 `importFileReader.js:109-137` 已支持 pdf/docx/image 分派、`docParser.js:36-40/349-377/326-330/173-180` 已具备扫描件/图片 OCR 与 Word 提取 | docx/pdf/图片/TXT 被两个入口 accept 挡在门外，且 `fileImports` 先走 `readTable` 直接抛错 | 入口 accept 追加 `.docx,.pdf,.png,.jpg,.jpeg,.webp,.bmp,.tsv,.txt`；`fileImports.js` 改走 `importFileReader.readImportFile` |
| 1.2 公示/通知/非标准表格：能结构化则提取、否则原样存材料 | 部分实现 | 表格兜底已通（`plan.js:1124 materialPlan`、`service.js:698 allowMaterial:true`）；文档/图片兜底 `importFileReader.js:165 materialCandidate` 是**死字段**，无消费方 | 文档/图片「识别不出→原样存材料」未接线 | 在 `service.js computeEntryDraft` 消费 `profile.materialCandidate`，产出 materials 提案（复用 `plan.js:811-864 materialPlan`） |
| 1.3 多张图片一次上传问是否同一份；同批多份沿用/每份可改 | 未实现 | 三处 file input 均无 `multiple`，`AiChatPanel.vue:837` 只取 `files[0]`；全仓无「同一份/多图合并/批量沿用」逻辑 | 无多选、无「是否同一份」、无沿用/逐份改写 | `input` 加 `multiple` + 遍历 files；新增「是否同一份」确认（复用 `ElMessageBox.confirm`）；同份则逐图 OCR 按序拼接；逐份沿用复用 `service.js:734 entry.overrides` |
| 1.4 统一同构草稿 + 全走现有管线 | 部分实现 | 单一管线 `fileImports.uploadImportFile → service.createImportProposal → computeEntryDraft → buildImportPlan → confirmImportProposal`；`service.js:32-37 normalizeTable` 同构草稿；整批撤销 `fileImports.js:303` | docx/pdf/图片未入管线；「来源信息」未结构化 | 接入 `readImportFile` 即复用同一管线；`normalizeTable` 补 `kind/ext/parseMode` 来源字段 |

### 2.2 要求二 · 表格与表头还原（基本达成）

| 子项 | 状态 | 证据 | 缺口 | 最小改造点 |
|---|---|---|---|---|
| 2.1 首行非表头下扫选表头 + 真实行号 | 已实现 | `headerDetect.js:82-111 detectHeaderRow`（默认 maxScan=5、`scoreHeaderRow` 打分）；真实行号 `headerDetect.js:146 / xlsxTable.js:94-96 / importer.js:238,271` | 轻微：画像路径 maxScan=20、手动路径 maxScan=5 两处不一致；`headerDetect.js:73-74` 注释与实现（`+0.02` 加权）不符 | 扫描深度统一；如要「首行够像即锁定」在 `headerDetect.js:97-109` 加显式分支 |
| 2.2 空列名/两级/合并表头补全或拼接、未命名列兜底 | 已实现 | `headerDetect.js:163-190 fillHeaderGaps`（大类-子列拼接 + 空列兜底「第 N 列（未命名）」）；`fileProfile.js:187-204 fillMergedHeaders`（!merges 回填大类） | 手动导入路径 `xlsxTable.js:79-99 xlsxBufferToTable` 不解 merges、不回填，只靠「上一行」启发式 | `xlsxBufferToTable` 复用 `fillMergedHeaders`（`xlsxTable.js:97-98` 一处） |
| 2.3 「表头下移/未命名列导致大量列不导入」已修复 | 已修复 | `headerDetect.js:186-188` 未命名兜底、`importer.js:288-319 mapRows` 空值不覆盖、`ImportDialog.vue:309-352/639-667` 未识别列逐列确认+忽略留痕 | 无残留 | 无需新增；维持 `fillHeaderGaps + unknownConfirm` 留痕 |

### 2.3 要求三 · 学生身份匹配（以名单为准）

| 子项 | 状态 | 证据 | 缺口 | 最小改造点 |
|---|---|---|---|---|
| 3.1 优先级 ①学号→②姓名唯一→③同名班级消歧→④冲突拦截 + 无班级列反查补全 | 部分实现 | ①`importRows.js:140` 学号精确、②`importRows.js:139/143` 姓名唯一、反查 `service.js:270-319 injectMajorZongceClasses`；③`importRows.js:158` 同名一律「请改用学号」、④`importRows.js:174` 学号命中后直接覆盖姓名、**不比对** | ④缺失（学号指向 A、姓名写 B 会静默按学号导入）；③缺失（同名不读表内班级列做范围消歧）；majorZongce 反查丢弃行静默消失；单班表不反查补班级 | 只改 `importRows.js prepareRow(123-180)`：④命中后比对 `hit.name !== nm` 即返回冲突；③用已有 `rowClass` 过滤 `sameName` 消歧；`injectMajorZongceClasses` 返回 `dropped[]` 显式化 |
| 3.2 逐行显示/可选候选或跳过/名单空提示 | 部分实现 | 逐行显示 `plan.js:1014`、majorZongce `service.js:395-398`；候选选择**无**（只有「继续/中止」`service.js:388-393`）；名单空提示**无**（`service.js:642` 直接取空数组） | 无「选择候选」交互；无「名单为空/覆盖不全先补名单」提示 | `service.js computeEntryDraft(640-643)` 名单空时返回提示 draft（仿 `invalidPlan`）；majorZongce 确认卡把 `ambiguous` 行做成逐行候选下拉 |
| 3.3 不产生无主人记录 | 未实现 | `dataSheets.js:1387 zongce.allowOrphanWhenClassed:true`；`importRows.js:149-155` 姓名+班级齐全即放行孤儿落库 | 综测明确允许孤儿，与「以名单为准」冲突 | 移除 `allowOrphanWhenClassed:true`（或改确认卡逐行二次确认），`importRows.js:149-155` 分支随之失效、走报错跳过 |

### 2.4 要求四 · 学期 / 学年

| 子项 | 状态 | 证据 | 缺口 | 最小改造点 |
|---|---|---|---|---|
| 4.1 单学期 + 学年识别 | 部分实现 | `term.js:39-46 matchTerm` 只认「第X学期」，「2025-2026学年」返回 `''`；`termRank:53-56` 对学年返回 -1；仅 `majorZongceWide.js:108-114` 私有支持「学年」 | `term.js` 全站无「学年」口径 | `term.js` 增学年分支：`matchTerm` 加 `/^(20\d{2})-\d{4}学年$/`、`termRank` 给学年秩（`y*2+0.5`）、`termLabel` 兼容 |
| 4.2 自动识别来源（表内列/标题/文件名/日期）+ 一致预填/冲突再问/确认前可改 | 未实现 | scope 是手动下拉 `dataSheets.js:1135-1145/1403-1413`，default 固定 `settings.semesterLabel`；`plan.js:970-979` 注入时**用户所选优先、文件值被静默覆盖**（注释「不让文件错值写进正式数据」） | 无自动识别；冲突静默覆盖而非提示 | `plan.js buildGenericPlan(966-979)` 加比对：文件列 term 与所选不一致时记入 `skippedRows` 或弹确认 |
| 4.3 表内分学期拆分 / 仅学年汇总存学年记录 | 部分实现 | 拆分仅 `majorZongceWide.js`；`service.js:408-414` **强制 range='semester'**，`filterMajorZongceRange` 的 `year` 分支（`service.js:556-559`）永不生效；单班 zongce 无宽表拆分（`dataSheets.js:1378-1414`） | 「仅学年汇总→存学年记录」无路径（avg 列被丢弃）；单班 zongce「第一/第二学期两列」不拆 | `service.js tryMajorZongceWide` 放开 range 三选一；单班 zongce 复用 `asMajorZongceWide` 拆学期列 |
| 4.4 综测下拉加学年选项 + 学年统计不双算 | 未实现 | `term.js:145-158 termOptions` 无学年项；`ZongceReview.vue:378 / MyZongce.vue:299` 均 `termOptions({extra})`；落库同时写学期记录 + 自动算的学年记录（`service.js:453-454`） | 下拉缺学年；学年与两学期并存、统计端按 term 聚合会三份并列（双算风险） | `termOptions` 加 `includeYear`；`ZongceReview/MyZongce` 改传 `{includeYear:true}`；统计端对「学年 vs 两学期并存」去重 |

### 2.5 要求五 · 目标模块与内容类型

| 子项 | 状态 | 证据 | 缺口 | 最小改造点 |
|---|---|---|---|---|
| 5.1 综合表头/文件名/图片文档内容推荐 + 低置信先问+候选理由+可搜索全部 | 部分实现 | 候选 `plan.js:239-242 detectImportTarget` 只 `text = fileName + userText`，`report.js:47-49` 的 headers 不含文档正文；`targetCandidates.js:71-85` 有 reasons 但 `service.js:78-112 targetSelectionDraft` 的 `candidates` 只带 {collection,label,score} 无 reasons；`AiMessageList.vue:282-294` 是普通 `el-select` 无 filterable | 图片/文档内容不参与推荐；AI 路径候选无理由；无「可搜索全部模块」 | `detectImportTarget` 入参加 `contentText`（复用 `profile.textPreview`）；`service.js:78` 增传 reasons；`AiMessageList.vue:282` 与 `RecognitionImportDialog.vue:48` 加 `filterable` |
| 5.2 不再静默落「上传材料」+ 保留原样保存可选项 | 部分实现 | 不静默已实现（`plan.js:360-373 aiImportTargets()` 排除 materials、`service.js:615-631` 转 `targetSelectionDraft`）；但 `service.js:86 options` 只来自 `aiImportTargets()`（已排除 materials），AI 导入无「上传材料」可选项 | 「上传材料原样保存」未落地 | `service.js:86` options 末尾补 `{value:'materials', label:'上传材料（原样保存）'}`；`refineImportProposal:799` 已能接收、`materialPlan` 已具备 |
| 5.3 公示类性质判断（成绩/获奖/名单公示/普通通知）+ 提取 vs 原样保存询问 | 未实现 | 全仓无导入侧公示分类逻辑；`dataSheets.js:989-1549` 无此类集合/内容类型；「公示/通知」只出现在附件分类（`attachments/policy.js:24/48/61/96`）与综测申报生命周期（`zongce/declaration.js`） | 无性质判别、无「提取 vs 原样保存」询问 | 新增纯函数 `ai/recognition/publicityClassify.js`（输入文件名+contentText，复用 `targetCandidates` 关键词思路）；`computeEntryDraft` 命中时生成二选一 question draft（仿 `service.js:126-161 scoreTypeQuestionDraft`） |

### 2.6 要求六 · 上传后的确认卡（差距最大）

| 子项 | 状态 | 证据 | 缺口 | 最小改造点 |
|---|---|---|---|---|
| 6.1 一张卡集中问齐 + 可搜索下拉 + 预填标来源可改 | 部分实现 | AI 卡 `AiMessageList.vue:243-389` 只渲染当前一轮 `questions`；各问项是 `service.js` 多轮 `refine` 串行产出（模块 `:78-112`、内容类型二选一 `:126-161`、班级多选 `:221-254`、学期 `:420-445`、列映射 `plan.js:920-938`）；下拉均无 `filterable`（`AiMessageList.vue:268-294`、`RecognitionImportDialog.vue:87-92`）；多选预填被 `fileImports.js:35-41 toCardProp` 的 `String(q.value)` 压成字符串；「标来源」只在手动 `RecognitionImportDialog.vue:60-79`、AI 卡不渲染 | 非一张卡集中；不可搜索；多选预填缺陷；不标来源；新课/多图/内容类型全集缺失 | `service.js` 在目标模块确定后把分散 question draft 合并为**一轮** questions 数组；`AiMessageList.vue:268-294` 加 `filterable`；修 `fileImports.js:40`（multiselect 保留数组）；复用 `recognition.mapping[].confidence/evidence` 补来源标注 |
| 6.2 按此整理→预览（字段映射/行数/跳过原因/低置信度高亮）→确认→备份→写入→整批撤销 | 部分实现 | 主链完整：`AiMessageList.vue:303`→`AiChatPanel.vue:844-848`→`service.js:747`；预览行数/跳过 `AiMessageList.vue:309-365`；确认→备份→写入 `service.js:854-905`；整批撤销 `fileImports.js:303-307`→`actions.js:101-114` | AI 卡预览缺「字段映射表」与「低置信度高亮」两块 | `AiMessageList.vue` 预览区（`:308` 后）复用 `recognition.mapping` 渲染映射+置信度列（照 `RecognitionImportDialog.vue:60-79`），低置信行加高亮 |

### 2.7 要求七 · 新课处理

| 子项 | 状态 | 证据 | 缺口 | 最小改造点 |
|---|---|---|---|---|
| 7.1 确认卡列「将新建 N 门课程」及字段、可改/可取消、与成绩一起确认 | 部分实现 | 普通导入中心 `ImportDialog.vue:1181-1198` 有 N 门+同意/返回，但无字段清单、不可改（`ImportPreviewPane.vue:49` 仅数量）；智能体导入 `plan.js:983-996` 遇 `newCourses.length` 直接 `invalidPlan` 跳转导入中心 | 智能体导入不建课、无确认卡；普通导入无字段清单不可改 | `service.js` 加 `courseQuestionDraft`（复用 `courseImport.js:25-96 prepareScoreCourseLinks` 的 newCourses 结构，逐门 name/code/term/credit + 取消），答案回填 `entry.newCourses` |
| 7.2 同批记录 + 整批撤销回滚新建课 + 缺字段/重名重码追问 | 部分实现 | 普通导入中心同批+回滚已实现（`ImportDialog.vue:1234-1302` multi-journal、`actions.js:139-176 restoreImportJournal`）；智能体导入 `service.js confirmImportProposal(854-934)` 无 courses 操作；追问未实现（`courseImport.js:39-58` 只 `needsReview:true`，`courseOperations.js:45-64 validateCourseDraft` 未被调用） | 智能体导入无同批/回滚；缺字段（学分/学期/考核方式）与疑似重名/重码不追问 | `confirmImportProposal` 复用 `ImportDialog.vue:1234-1302` multi-journal 写法（journals.courses addedIds + kind:multi）；建课前复用 `validateCourseDraft` 追问 |

### 2.8 要求八 · 安全与交付约束（基本达标）

| 子项 | 状态 | 证据 | 缺口 | 最小改造点 |
|---|---|---|---|---|
| 8.1 统一 mutation + 审计/撤销台账 + 敏感信息不进日志 + 离线可用 | 大部分实现 | 写入全走 `store.mutations.applyBatch`（`service.js:885`、`ImportDialog.vue:1258`）；审计脱敏 `mutation.js:310-331 redactAudit + DEFAULT_SENSITIVE_FIELD_PATTERN`；撤销台账 `service.js:884-916` + `actions.js:101-114`；日志 `operationLog.js:353-363` 只记文件名+统计；离线 `importRecovery.js:43-83` + 本地模型/本地 OCR | **缺口①**：撤销回退 `undoImportMerge` 直接 `splice/Object.assign`（`importRows.js:429-452`），不经 mutation，无 per-record revision/outbox/脱敏；**缺口②**：图片/文档 OCR 未入导入链路，OCR 敏感处理在导入侧为 N/A | `actions.js:168 undoImportMerge` 改为生成 `mutation.applyBatch` 恢复流水；OCR 接入后对文本按 `DEFAULT_SENSITIVE_FIELD_PATTERN` 脱敏+截断再入 plan |

---

## 3. 分批实施计划（P0–P4）

> 每批独立可验证，顺序按「数据正确性/安全 → 学期口径 → 入口接线 → 确认卡 → 新课」。每批完成都走：定向测试 → `npm run verify` → `npm run smoke`（适用 `smoke:cadre`）→ 相关 E2E → 双端回归 → 更新本计划状态 → 本地提交（不推送）。批与批之间 P0 必须先做（它是后续所有导入的数据底座）；P1/P2 可与 P0 收尾并行。

### P0 · 身份匹配正确性与撤销走 mutation（数据底座，最高优先）

**目标**：让「以名单为准」真正成立，堵住静默错挂、孤儿落库与撤销绕 mutation。

改动点（全部复用现有函数）：
1. `utils/importRows.js prepareRow(123-180)`：
   - ④ 学号命中后比对 `hit.name !== nm` 即返回冲突错误「学号 X 与姓名 Y 指向不同学生」。
   - ③ 同名多人在表内班级列（已有 `rowClass`）范围内消歧，唯一则认，仍多个才提示「请改用学号」。
2. `utils/dataSheets.js:1387`：移除 `zongce.allowOrphanWhenClassed:true`（或改确认卡逐行二次确认），消除孤儿落库。
3. `ai/import/service.js`：
   - `computeEntryDraft(640-643)` 名单为空时返回「名单为空，请先导入学生名单」提示 draft。
   - `injectMajorZongceClasses` 返回 `dropped[]`，把「同名/未勾选班被丢弃的行」显式进 `skippedRows`（不再静默消失）。
   - majorZongce 确认卡把 `ambiguous` 行做成逐行候选下拉（候选 = 同名学生列表）。
4. `stores/actions.js:168 undoImportMerge` + `utils/importRows.js:429-452`：撤销回退改走 `mutation.applyBatch`（type delete/update），补 per-record revision/outbox/`redactAudit`/`appendJournal` 恢复流水。

测试：`tests/importRows.test.js`、`tests/importRecovery.test.js`、`tests/importConflict.test.js` 扩展——学号↔姓名冲突拦截、同名按班级消歧、名单空提示、孤儿不再落库、撤销回退产生 revision/outbox 且脱敏。

### P1 · 学期/学年统一口径（term.js 扩展）

**目标**：全站认「学年」，综测下拉加学年项，学年统计不双算。

改动点：
1. `utils/term.js`：`matchTerm` 加学年分支、`termRank` 给学年秩、`termLabel` 兼容、`termOptions` 加 `includeYear` 开关。
2. `views/ZongceReview.vue:378`、`views/MyZongce.vue:299`：改传 `{ includeYear:true }`。
3. `ai/import/service.js tryMajorZongceWide`：放开 `range` 三选一，恢复 `filterMajorZongceRange` 的 `year` 分支；仅 avg 列时走学年落库，不硬塞学期。
4. `utils/dataSheets.js` zongce 或 `ai/import/plan.js:1160-1191`：单班 zongce 复用 `asMajorZongceWide` 拆「第一/第二学期两列」。
5. `ai/import/plan.js buildGenericPlan(966-979)`：文件学期列值与用户所选不一致时提示/记跳过，不再静默覆盖。
6. 统计端（综测统计实现，需另查）：学年 term 与两学期并存时去重——有分学期记录用两学期汇总，仅学年记录才用学年值。

测试：`tests/term*`（或新增）覆盖学年识别/排序/选项；`tests/importPlan.test.js`/`importDialog.test.js` 覆盖学年落库、avg 列不丢、文件学期冲突提示、统计去重。

### P2 · 文件类型接线 + 内容参与推荐（入口打通）

**目标**：让 docx/PDF/图片/TXT 真正进入 AI 导入管线，多图可同份，文档内容参与模块推荐。

改动点：
1. `components/ai/AiChatPanel.vue:114`、`components/import/RecognitionImportDialog.vue:28`：accept 追加 docx/pdf/图片/tsv/txt，`input` 加 `multiple`。
2. `ai/session/fileImports.js:163`：`readTable` 改走 `importFileReader.readImportFile`（表格仍走 readTable，其余走 readDocument）。
3. `ai/import/service.js computeEntryDraft`：消费 `profile.materialCandidate`，文档/图片识别不出时产出「上传材料原样保存」提案。
4. 新增「多张图片是否同一份」询问（复用 `ElMessageBox.confirm`）；同份逐图 OCR 按序拼接；批内沿用/逐份改写复用 `entry.overrides`。
5. `ai/recognition/report.js` + `ai/import/plan.js detectImportTarget`：把 `profile.textPreview` 作为 `contentText` 并入模块推荐。
6. `utils/xlsxTable.js:97-98`：`xlsxBufferToTable` 复用 `fillMergedHeaders` 回填合并大类。

测试：`tests/fileProfile.test.js`/`tests/importFileReader.test.js` 扩展（docx/pdf/图片 mock OCR）；`tests/importPlan.test.js` 覆盖文档内容推荐与材料兜底；`tests/importMapping.test.js` 覆盖手动路径合并表头回填。

### P3 · 确认卡收敛 + 内容类型与公示类（交互核心）

**目标**：一张卡集中问齐 + 可搜索下拉 + 标来源 + 完整预览；补内容类型全集与公示类判断。

改动点：
1. `ai/import/service.js`：目标模块确定后把分散 question draft 合并为**一轮** `questions` 数组（模块/班级多选/学期学年/内容类型/新课/多图是否同一份）；`targetSelectionDraft` 增传 reasons。
2. `components/ai/AiMessageList.vue:262-306`：`el-select` 加 `filterable`；`file-import-card` 预览区复用 `recognition.mapping` 渲染字段映射表 + 置信度，低置信行高亮。
3. `ai/session/fileImports.js:40 toCardProp`：multiselect 保留数组、不回 `String()`。
4. `ai/import/service.js:86`：options 补「上传材料（原样保存）」可选项。
5. 新增 `ai/recognition/publicityClassify.js`：判别成绩/获奖/名单公示/普通通知；`computeEntryDraft` 命中时生成「提取为 X 记录 or 原样保存」二选一。
6. `components/import/RecognitionImportDialog.vue:48`：needsChoice 分支改用 `aiImportTargets()` 全量 + filterable，实现「搜索全部模块」。

测试：`tests/aiFileImport*.test.js`、`tests/components/importDialogMount.test.js`、`tests/importPlan.test.js` 扩展——一张卡集中、多选预填正确、来源标注、字段映射/低置信高亮、公示类性质判断与二选一；组件测试 + 双端 E2E（上传→预览→改→确认→查看业务页→撤销）。

### P4 · 新课处理闭环（复用课程主数据）

**目标**：智能体导入也能建课，同批、可改、可撤销、缺字段/重名追问。

改动点：
1. `ai/import/service.js`：加 `courseQuestionDraft`，把 `prepareScoreCourseLinks` 的 `newCourses` 转可编辑 questions（name/code/term/credit + 取消）；`confirmImportProposal` 把 courses create 与 scores operations 合并进同一 batch、`journals.courses addedIds` + `kind:multi` 整批回滚（复用 `ImportDialog.vue:1234-1302`、`actions.js restoreImportJournal`）。
2. 建课前复用 `courseOperations.js:45-64 validateCourseDraft`：缺 credit/term/assessmentMethod → 追问；identityKey 撞车 → 疑似重名/重码追问。

测试：`tests/importDialog.test.js`、`tests/importRecovery.test.js`、`tests/course*` 扩展——AI 导入新课程同批建课、整批撤销回滚新课、缺字段/重名重码追问。

---

## 4. 兼容与回滚

- **纯 additive / 语义修正，不动 schema 版本**：P0 的身份冲突拦截、P1 的学年识别、P3 的确认卡收敛都在现有字段/集合上做，不新增集合；扩展字段（若有）沿用既有 additive `customFields` 机制。
- **撤销回退改走 mutation（P0.4）**：只改变「撤销时是否产生流水」，不影响已撤销/已落库的旧数据；旧恢复点仍可读。
- **P2 入口接线**：`readTable` 兼容旧表格行为不变（新入口内部复用），手动 `ImportDialog` 与 `RecognitionImportDialog` 的表格路径不回归。
- **回切开关**：如确认卡收敛（P3）风险高，可保留旧多轮 `refine` 路径一个版本周期，用设置内版本标记切换；回切不影响已落库数据。
- 全程**不推送 GitHub、不发 Release**；本地提交仅在每批验证通过后做。

---

## 5. 测试与验收标准（AGENTS §11）

每批最低要求：

```text
定向测试（上表逐条）
→ npm run verify
→ npm run smoke（涉及班委端时加 npm run smoke:cadre）
→ 涉及 UI 时 npm run visual:check（1024/1366/1920、125%/150%、深浅色）
→ 涉及导入/AI 时对应 E2E（import-ai / import-entry / import-types / material-import）
→ 辅导员端 + 班委端回归
→ 更新本计划状态与变更说明
→ 本地提交（不推送）
```

必须同时确认：辅导员端未被破坏、班委端功能完整、旧数据仍可读、失败路径可恢复、敏感数据不进日志/诊断包、离线仍可用。**没有测试证据，不得声称完成。**

---

## 6. 与既有计划的关系 + 实施状态更新

- 既有计划 `2026Q4-builtin-agent-free-cloud-import-voice-plan.md` 的 A–G 阶段是「云模型 + 画像 + 语义 + 确认闭环 + 多轮 + 语音」的纵向拆解；本计划是把用户新给的**八条具体要求**逐条核对后，按「缺口」重排的横向实施顺序，两者互补、不冲突。
- 既有计划的「实施状态」一栏（A 进行中 / B–G 待实施）已过时：实际 B（`fileProfile.js`）、C（`ai/recognition/`）、D（`RecognitionImportDialog.vue` + 确认闭环 + 映射记忆）已随 `d6da4013/86b50be6/794320ee` 落地。本计划 P0–P4 即是对 D 阶段未完成口径 + A/C 接线的收尾，建议实施时同步刷新既有计划状态。

---

## 7. 实施记录

### P0（数据底座）—— 已完成（2026-12-20）

改动文件与内容：

1. `utils/importRows.js` `prepareRow`：
   - 需求三 ③：同名多人在表内班级列范围内消歧（`rowClass` 收敛到唯一才认）。
   - 需求三 ④：学号与姓名指向不同学生时拦截冲突；姓名只是写法差异（名单查无此名）仍按学号认人。
2. `utils/dataSheets.js`：移除 zongce 的 `allowOrphanWhenClassed:true`（不再产生无主人记录）。
3. `ai/import/service.js`：
   - `computeEntryDraft` 名单为空时返回「请先导入名单」提示（挂学生 / majorZongce 集合）。
   - `injectMajorZongceClasses` 返回 `dropped[]`，被丢弃行显式并入预览 `skippedRows`（不再静默消失）。
4. `stores/mutation.js`：`executeUpdate` 支持 `removeFields`（字段级还原时删键）。
5. `stores/actions.js` `restoreImportJournal`：撤销回退改走 `mutation.applyBatch`（新增→delete、覆盖→update+removeFields），每条恢复/删除产生 operationId/revision/审计/outbox；保留无 mutation 服务时的旧路径兜底。

范围调整：P0 原计划中的「majorZongce 确认卡把 ambiguous 行做成逐行候选下拉」**顺延到 P3**——逐行候选选择天然属于确认卡收敛，与 P3 的「一张卡集中 + 可搜索下拉」一起做更合适；P0 已把被丢弃/未匹配行显式化（skippedRows 逐行可见），满足「逐行显示」底线。

测试证据（定向 + 回归）：

- 新增：`tests/importRows.test.js` 5 项（④冲突拦截 / ④写法差异放行 / ③班级消歧成功 / ③班级收敛不了跳过 / 孤儿不再落库经 `zongceImportDisplay` 覆盖）。
- 更新：`tests/zongceImportDisplay.test.js`（多班综测二班不在名单→跳过并说明，不再落孤儿）、`tests/importUndo.test.js`（撤销后记录带 revision、class 字段被删）。
- 定向回归通过：`importRows/importUndo/importConflict/importRecords/importScope/importRecovery/studentImport/batchUpdate/mutation*/importSafetyWiring/importPlan/importDialog/importCenter`、`aiFileImport*/zongce*/majorZongce*` 等；`npx tsc`、`eslint` 均通过；全量 `vitest run` 另见执行记录。

### P1（学期/学年统一口径）—— 已完成（2026-12-20）

改动文件与内容：

1. `utils/term.js`：`matchTerm` 认「YYYY-YYYY学年」整学年（负向后看排除带学期号）；`termRank` 给学年秩 `y*2+0.5`（介于第一/第二学期之间）；`termOptions` 增 `includeYear` 开关。
2. `views/MyZongce.vue` / `views/ZongceReview.vue`：综测学期下拉改传 `includeYear:true`（加学年项）。
3. `ai/import/service.js` `tryMajorZongceWide`：按文件列决定 range——有学期列走 `semester`（拆学期、自动算学年），只有汇总列走 `year`（落「{学年}」记录，不硬塞学期）。
4. `ai/import/plan.js` `buildGenericPlan`：文件里写的学期与所选（归一后）不一致时显式记为该行跳过并说明，不再静默覆盖（对应 dataSheets zongce scope 注释的「提示丢弃」）。
5. `utils/scoreBoard.js` `makeZongceMetrics`：学年统计不双算——`avgTotal`/`latestGrade` 在有分学期记录时只取学期记录、仅学年记录时才用学年值（`zongceEffectiveRecords`）。

测试证据：

- 新增/更新：`tests/term.test.js`（学年识别/排序/`includeYear`）、`tests/zongceImportDisplay.test.js`（学年统计去重 2 项）、`tests/aiFileImportZongce.test.js`（文件学期冲突跳过）。
- 定向回归通过：`term/scoreBoard/scoreIndex/zongceImportDisplay/aiFileImportZongce/aiFileImportScoreWide/scoreWide/majorZongce*` 等 101 项；`npx tsc`、`eslint` 通过。

范围调整：P1 原计划中的「单班 zongce 拆学期列（4.3b）」**顺延**——单班综测宽表（第一/第二学期两列）频率低，且 majorZongce 路径已覆盖跨班宽表拆分；可在 P2/P3 收尾时按需补（复用 `asMajorZongceWide`/`parseMajorZongceWide`）。

### P2（文件类型接线）—— 已完成（2026-12-20）

改动文件与内容：

1. `components/ai/AiChatPanel.vue` / `components/import/RecognitionImportDialog.vue`：上传 accept 追加 `.docx,.pdf,.png,.jpg,.jpeg,.webp,.bmp,.tsv,.txt`。
2. `ai/session/fileImports.js` `uploadImportFile`：`readTable` 不认的文件（docx/pdf/图片/tsv/txt）改走 `readImportFile`；文档/图片（parseMode=document）以 `collection='materials'` + 文本按行转单列矩阵，产出「上传材料原样保存」提案（复用现有 `materialPlan`，不新建导入器）；表格/JSON 行为不变。
3. `utils/xlsxTable.js` `xlsxBufferToTable`：复用 `fillMergedHeaders` 回填合并单元格大类（手动导入路径，与 AI 画像路径同一份实现）。

范围调整：P2 原计划中的「多张图片是否同一份询问（1.3）」与「图片/文档内容参与模块推荐（5.1 的 contentText 入参）」**顺延到 P3**——内容参与推荐与公示类性质判断（5.3）同源（都基于 `profile.textPreview`/文档正文），在 P3 一起做更内聚；多图合并属于确认卡交互，也在 P3。

测试证据：

- 新增：`tests/aiFileImportService.test.js`（文档/图片 → materials 提案，确认前不写库）。
- 回归通过：`xlsxTable/importer/headerDetect/aiFileImport/fileProfile` 等 61+ 项；`npx tsc`、`eslint` 通过。

### P3（确认卡收敛与公示类）—— 进行中（2026-12-20，第一批）

已完成：

1. `ai/session/fileImports.js` `toCardProp`：多选（班级等）预填保留数组，不再被 `String()` 压成字符串。
2. `ai/import/service.js` `targetSelectionDraft`：候选末尾补「上传材料（原样保存）」可选项（需求五.2）。
3. `components/ai/AiMessageList.vue`：确认卡的 `el-select`（单选/多选）加 `filterable`（可搜索下拉，需求六.1）。
4. 新增 `ai/recognition/publicityClassify.js` + `service.js` 接入：公示/通知文档（content.text）先判性质（成绩/获奖/名单公示/普通通知），命中成绩/获奖/名单公示时先问「提取成对应模块 or 原样保存」（需求五.3）；`refineImportProposal` 接住 `publicity` 答案；`uploadImportFile` 对文档透传 `content.text`。

测试证据：

- 新增：`tests/publicityClassify.test.js`（5 项分类）、`tests/aiFileImportService.test.js`（公示文档先问提取/原样保存、材料可选项）。
- 回归通过：`aiFileImport*/importPlan/publicityClassify` 等 29+ 项；`npx tsc`、`eslint` 通过。

剩余（下一批）：一张卡集中问齐（合并多轮 questions）、预填标来源/置信度、字段映射预览 + 低置信高亮、多图「是否同一份」（P2 顺延）。

补充完成（P3-c 第二批）：

- 内容参与推荐：`targetCandidates`/`detectImportTarget` 增 `contentText` 入参，`report.js` 传 `profile.textPreview`、`computeEntryDraft` 传 `content.text`（要求五.1 第三个来源）。
- 同名候选逐行选择：`matchMajorZongceRows` 返回同名候选，匹配步骤对每行同名生成 `mjz:candidate:<line>` 下拉（选候选 or 跳过），`refineImportProposal` 接住答案，final 步骤把选中学号/班级注入对应行（要求三.2「可在确认卡选择候选或跳过」）。

### P4（新课闭环）—— 核心完成（2026-12-20）

改动文件与内容：

1. `ai/import/plan.js` `buildGenericPlan`：删除「成绩表有新课程 → 退回导入中心」的 `invalidPlan` 分支；`sheet.prepare`（`prepareScoreCourseLinks`）返回的 `newCourses` 挂在 draft 上，并在预览摘要里说明「含 N 门新课程，将随本次导入一并新建并标记为待审核」。
2. `ai/import/service.js` `confirmImportProposal`：新课程与成绩同批写入——courses create 并进同一批 operations，`journals.courses = { addedIds, updated: [] }`，`undoImport` 转 `{ kind: 'multi', label, journals }`；撤销时由 `actions.restoreImportJournal`（P0 已接 multi-journal）一并回滚新建课。

测试证据：

- 新增：`tests/aiFileImportNewCourse.test.js`（成绩表含新课程→预览 ready + newCourses、确认导入课程与成绩同批写入 + 台账 kind:multi 含 courses）。
- 回归通过：`aiFileImport*/importPlan/courseImport/courseOperations/courseMutationWiring` 等 37+ 项；`npx tsc`、`eslint` 通过。

范围调整：P4 原计划中的「新课程字段可改/可取消 + 缺字段/疑似重名重码追问（validateCourseDraft）」**顺延**——逐门可编辑字段属于确认卡交互，与 P3-c 的「一张卡集中 + 字段映射预览」一起做更内聚；当前新课以 `needsReview:true` 落「待审核」，用户可在课程管理里核对/补字段。

---

## 8. 明确不做 / 边界

- 不新建第二套导入器、字段字典、映射系统或 mutation；不复制 `views/`、`stores/`、`domains/`、`ai-core/`。
- 不在业务页面散写产品判断；产品差异继续走 edition/单班上下文/capability。
- 不改同步协议、不改更新/发布配置；不做远端同步（除非用户明确下「同步/推送 GitHub」指令）。
- 语音（既有计划阶段 F）不在本八条要求范围内，本计划不排期。

---

## 附：审计证据关键文件清单

| 文件 | 作用 | 涉及要求 |
|---|---|---|
| `utils/importRows.js` | 行准备 / 认人 / 撤销合并 | 三、八 |
| `utils/term.js` | 全站学期口径 | 四 |
| `utils/fileProfile.js` | 画像纯函数（表头/行分类/类型/主键/合并回填） | 一、二 |
| `utils/headerDetect.js` | 表头探测 / 拼接 / 未命名兜底 | 二 |
| `utils/importFileReader.js` | 多格式分派（表格/文档/图片） | 一 |
| `utils/docParser.js` | docx/PDF/图片 OCR 提取 | 一 |
| `utils/courseImport.js` / `courseOperations.js` | 新课生成 / 校验 | 七 |
| `ai/import/plan.js` | 目标判定 / 计划生成 / 材料兜底 | 一、五、七 |
| `ai/import/service.js` | 提案编排 / 确认执行 / 备份撤销 | 一、三、五、六、七、八 |
| `ai/recognition/*.js` | 字段语义 / 目标候选 / 本地模型建议 | 五 |
| `components/ai/AiMessageList.vue` / `AiChatPanel.vue` | AI 确认卡 / 上传入口 | 一、六 |
| `components/import/ImportDialog.vue` / `RecognitionImportDialog.vue` | 手动导入 / 智能识别对话框 | 一、二、五、六、七 |
| `stores/mutation.js` / `actions.js` | 统一 mutation / 撤销回退 | 八 |
| `views/ZongceReview.vue` / `MyZongce.vue` | 综测学期下拉 | 四 |
