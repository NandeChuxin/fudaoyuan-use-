# 基于本地模型的文件内容识别与导入 —— 设计与分阶段实施计划

> 状态：本次任务的执行基线。
> 范围：完全离线，不调用任何外部 API，不联网，不上传数据。
> 复用优先级：本地模型 / 会话 / 规则层 / 字段字典 / 导入中心 / 统一 mutation，禁止第二套引擎、导入器或字段映射体系。
> 未收到「同步 / 推送到 GitHub」指令前，不做任何远端推送或 Release。

## 0. 现状结论（以实际代码为准）

已有且必须复用：

- 本地模型：src/main/llm/llmEngine.js（状态机 + mode:'structured' 结构化通道）、ModelSession.js（Qwen3 双段、temperatureFor 结构化低温）、ModelRegistry.js（档位表）、modelManager.js（模型搜索根唯一）。渲染层 utils/llmClient.js（llmGenerate/llmStatus/llmLoad/llmCancel，浏览器模式降级 unavailable）。
- AI 文件导入：ai/import/service.js（create/refine/confirm/cancel 提案，确认后 createImportRecoveryPoint → store.mutations.applyBatch → logChangeTo）、ai/import/plan.js（detectImportTarget / buildImportPlan / buildGenericPlan / buildDormPlan / materialPlan）、ai/import/queue.js（待确认队列）。会话编排 ai/session/fileImports.js。
- 解析与字段：utils/importer.js（readTable/matchIn/parseCsvTable/decodeBytes GB18030）、headerDetect.js（表头探测/fillHeaderGaps/空表头保留「第 N 列」）、xlsxTable.js（xlsxBufferToTable/xlsxBufferToMatrices 全工作表）、xlsxWorker.js、docParser.js（DOCX/PDF/OCR 本地 tesseract 随包）。
- 字段与映射：dataSheets.js（DATA_SHEETS 唯一声明 + getSheet/sheetAliases/sheetFieldOptions/SYNONYMS）、importAliases.js（matchImportHeaderDetailed 精确/记住/包含/建议/未识别 + rememberAlias）、importMapping.js（similarity/suggestFields/inferCellType/normalizeHeader）、importRows.js（planRows/mergeRows/signature/undoImportMerge）、importExtraSheets.js（EXTRA_SHEETS 14 类）。
- 权限/备份/写入：features/aiAccess.js（checkAiAccessForCollection/canAi）、features/accessControl.js（ACCESS_MATRIX/COLLECTION_TO_MODULE/viewerRole/viewerPosition/canRevealSensitive）、stores/mutation.js（applyBatch 整批冲突回滚 + 写闸门）、utils/importRecovery.js、stores/appStore.js（settings.value 可写持久化、restoreImport/restoreImportBatch）。
- 手工导入 components/import/ImportDialog.vue：已实现「未识别列逐列确认」「学生自定义新字段审批」「列名记忆」「映射来源标签」——最接近目标的产品级映射 UI，抽取共享，不复制。

缺口（本次要补）：

1. 解析只有单工作表 + 前 5 行表头探测 + {headers,rows,lines}，无结构化画像、无魔数嗅探、无 TSV/TXT、无 !merges 回填、无合计/备注行分类、无类型/主键候选、无统一错误模型。
2. 本地模型无面向字段语义识别的专用结构化提示 + JSON 校验 + 超时/非法回退 + 引擎标记。
3. detectImportTarget 只有打分排序与候选，无结构化识别报告（置信度/依据/证据）。
4. AI 路径未知列不产出待确认项，无逐列确认/扩展字段/忽略闭环，无按表结构映射记忆。
5. 专业综测长表导入前强制多选班级，未做到班级优先表格字段/文件名识别。
6. ImportCenter 与智能体无共用识别入口。

## 1. 总体架构与数据流

上传文件（ImportCenter 或 内置智能体）→ 同一识别服务（importRecognition/ 纯函数 + 适配器注入）→ 文件画像 + 目标候选 + 字段语义 + 本地模型建议 → 结构化识别报告 → 现有 ai/import/service.js 提案队列（复用）→ 确认式导入（目标/映射/不确定点可改）→ 扩展字段/列名记忆/映射记忆 → confirm → importRecovery → applyBatch → logChangeTo → 导入报告 → 整批撤销。

关键原则：
- 只复用 ai/import/service.js 的提案/确认/写库链路；识别层作为纯函数前置层产出 RecognitionReport，再喂给 createImportProposal（扩展入参 recognition），不改写 plan.js/service.js 核心语义。
- 模型输出永不当事实：带 engine:'local-model' 标记与置信度上限，经 JSON 校验 + 本地证据合并后进候选，最终用户确认；低置信/冲突/关键字段无可靠候选 → 暂停追问。
- 引擎标记贯穿：每列 source 写明 rule/local-model/heuristic；模型不可用自动落规则/字典，报告 engine 如实标注。
- 敏感数据不落日志、不送模型原文：模型只收表头文本 + 脱敏类型/样例摘要；识别日志只记长度/耗时/错误分类。

## 2. 识别报告 Schema（RecognitionReport）

engine: 'rule'|'local-model'|'local-model+rule'；file{fileName,mime,ext,size,sha256,parseMode,warnings[]}；sheets[]{name,index,hidden,headerLine,headers[],headerMeta[],rowCount,dataRowCount,summaryRows[],columns[]{index,header,inferredType,nonEmpty,distinct,samples[],keyCandidate},truncated}；target{candidates[]{collection,label,score,confidence,reasons[]},recommended,needsChoice,needsScoreType}；mapping[]{columnIndex,header,candidates[]{target{field/extension/ignore},confidence,strategy,evidence[]},recommended,needsConfirm}；uncertain[]{code,message,options[],recommended}；anomalies{missingKeyColumns[],lowConfidenceColumns,abnormalRows}。

完整 TypeScript 形状写入实现文件 src/renderer/src/ai/recognition/schema.ts 的 JSDoc/类型注释。

## 3. 目标模块判定与字段映射规则

目标候选打分（在 detectImportTarget 证据基础上扩展，不替换）：确定性特征（文件名关键词/工作表结构/行列数/表头词条命中/主键形状/宽表网格形状）→ 本地模型语义建议（可选，失败降级，仅补候选理由，不覆盖精确别名、不抢已占用字段）→ 权限过滤（checkAiAccessForCollection('import')，被挡不推荐只解释）。

字段映射顺序：映射记忆（仅建议）→ 字典/别名精确 → 归一化/模糊（低于阈值不给）→ 类型/样本/上下文启发 → 本地模型语义建议（最后补候选）。

置信度初值（集中常量可调）：精确别名 0.95–1.0；归一化 0.85–0.95；模糊 <0.85；纯模型 <=0.8 且须带本地证据或明确标注；记忆命中加分不封顶确定。高置信也预览确认；低置信/多候选分差小/关键字段不可靠 → 暂停追问。

既有导入口径必须保持：成绩/综测不按班级筛选、不强制选班；专业综测导入对应人员及班级（班级优先表内字段/文件名，歧义才问）；学期用 termOptions 官方写法下拉；不询问科目映射，动态科目直接识别保留；每个表格实到业务模块；未预设字段/课程/表头不得跳过整列、丢行或拒导。

## 4. 降级与失败策略

本地模型不可用（无桥/未加载/超时/非法 JSON/低置信）→ 回退规则+字典+启发式，engine 标 rule，界面明示。解析失败分级（格式不支持/加密/损坏/空表/编码异常/超限）统一「原因+下一步+是否改动数据」。导入部分失败逐行可见；整批失败恢复点回滚。

## 5. 分阶段实施计划

阶段 1 文件画像与健壮解析（无模型）：新增 utils/importFileReader.js、utils/fileProfile.js；扩展 headerDetect/xlsxTable/importer（TSV、!merges、重复表头、行分类）。测试 fileProfile/importFileReader。

阶段 2 本地模型语义适配器：新增 ai/recognition/localModelAdapter.js（注入 runModel，结构化提示 + JSON 校验 + 超时/非法回退）。（注意：本会话工作区无 .gguf，真实模型效果验证待模型就位后补。）

阶段 3 识别报告与置信度：新增 ai/recognition/report.js、targetCandidates.js、fieldSemantics.js、schema.ts。测试 recognitionReport/targetCandidates。

阶段 4 接入 service/plan + 确认闭环：扩展 createImportProposal(fileImports) 接收 recognition 预填；AI 未知列逐列确认/扩展字段/忽略；按表结构映射记忆；专业综测班级优先表格/文件名。测试 aiFileImportService 扩展 + importMappingMemory。

阶段 5 ImportCenter 与智能体共用界面：ImportCenter 新增智能识别导入入口；分阶段展示；复用 ImportDialog 未知列确认 UI。组件测试 + E2E 扩展。

阶段 6 定向测试 + npm run verify + smoke/E2E + 双端回归；汇报改动文件、效果、测试结果、已知限制。

## 6. 待确认的关键点（非阻塞）

- D1 纯本地 vs 可选云模型旁路：本任务要求纯本地，默认不做云，现有云模型代码保持不动、不接入本识别链路。
- D2 映射记忆默认开关：默认关，导入成功且用户勾选才记。
- D3 首期范围：xlsx/xls/csv/tsv/txt/json 必达；PDF/图片 OCR 复用 docParser 作为后续扩展，不在首期承诺。
## 7. 实施状态（2026-12-20）

- **阶段 1 文件画像与健壮解析**：已完成。新增 utils/fileProfile.js、utils/importFileReader.js；扩展 utils/xlsxTable.js（xlsxBufferToSheetInputs，带 !merges 与隐藏标记）。测试 tests/fileProfile.test.js。
- **阶段 2 本地模型语义适配器**：已完成。新增 ai/recognition/localModelAdapter.js（注入 runModel，structured 提示 + 严格 JSON 校验 + 超时/非法/低置信回退；样例脱敏只报形态）。测试 tests/localModelAdapter.test.js。
- **阶段 3 识别报告与置信度**：已完成。新增 ai/recognition/targetCandidates.js、fieldSemantics.js、report.js、index.js。测试 tests/recognitionReport.test.js、tests/recognitionBuildReport.test.js。
- **阶段 4 接入 service/plan**：已完成。扩展 ai/import/service.js（接收可选 recognition，预填目标、随结果下发元数据）、ai/session/fileImports.js（上传后先跑识别报告，再走原提案流程）。测试 tests/recognitionIntegration.test.js。
- **阶段 5 ImportCenter 与智能体共用入口**：已完成。新增 components/import/RecognitionImportDialog.vue（识别报告/引擎徽标/目标候选/映射表/确认导入），接入 views/ImportCenter.vue「智能识别导入」。
- **阶段 6 验证**：定向测试全绿（识别 36 项 + 既有导入/AI 回归）。npm run lint、typecheck、typecheck:strict（棘轮已加入新文件）、check:static-policy、build、check:bundle、build:cadre、audit 均通过。

### 附带修复（原为工作区既有阻塞）
- utils/ai/modelGateway.js（云模型 WIP）：补全 cloudStructured/cloudNatural 的可选入参形状与 no-useless-assignment；其 12 项测试通过。
- tests/importCenter.test.js：原断言写死 29 与 DATA_SHEETS（30 个集合）漂移，改为断言关键集合存在（与标题「不写死数量」一致）。
- apps/cadre/cadreWorkspace.js：补 item 的 JSDoc 标注，解除 strict 棘轮回退。

### 已知限制
- 工作区无 .gguf 模型文件：模型适配器以注入假 runModel 完成单测；无模型时自动 engine=rule 降级（完整可用）。真实本地模型效果需本机装好模型后补验。
- RecognitionImportDialog 目前展示识别报告与映射建议；遇缺关键列/需选范围等深层问答时如实提示改用内置智能体的逐列确认，未在对话框内展开完整逐列编辑。
- 首期仅 xlsx/xls/csv/tsv/txt/json；PDF/图片 OCR 复用 docParser 属后续扩展。
## 8. P1 实施记录（2026-12-20）

- **P1-a 识别对话框 questions 循环**：RecognitionImportDialog 新增 draft/questions 可编辑区，按 select/multiselect/text 渲染 draft.questions，点「按此整理并预览」走 refineImportProposal 循环，到 kind==='ready' 出预览 + 确认导入；target.needsChoice 时选模块即重建提案。
- **P1-b 未知列非静默**：mapColumns 标 ignored；未识别列（表头非空、无字段、未忽略）进入结果 warnings（「列 X 未识别，本次未导入」），忽略列留痕为「已按你的选择忽略列 X」；不再静默丢列。新增 tests/unrecognizedColumn.test.js。
- **P1-c 映射记忆**：新增 utils/importMappingMemory.js（rawSignature 按归一化表头+类型、find/save/clear/memoryAsSuggestions），存 settings.importMappingMemory（additive、带 version、可关、仅建议不自动套用）；接入 recognition report（同集合+同签名查记忆 → fieldCandidates 的 memory 建议）。新增 tests/importMappingMemory.test.js。
- **质量**：新文件补齐 JSDoc，全部 strict 干净并入棘轮（443→450）；P1 相关 82 项测试全绿；lint/typecheck/strict/build/bundle 均通过。
## 9. P2 实施记录（2026-12-20）

- **P2-a 专业综测班级范围识别**：新增 ai/import/classRange.js（detectTableClasses 班级列>文件名>名单反查；managedClasses 与 classScope 同源；classRangeDecision 判断是否需确认）。service.js 的 majorZongce 分支改为「先识别班级，识别不出/超出可管理范围/uncertain 才问」，确认后只筛这些班（长表 + 宽表都过滤 className）。用户规则：覆盖班级 > 可管理班级时不自行处理，先问。新增 tests/classRange.test.js + majorZongceFlow 长表三例。
- **P2-b 扩展字段不静默丢**：importExtraSheets 的 normalizeBy 把未预设非空列收进 record.customFields（无未预设列则不产生空对象，向后兼容）。新增 tests/extensionFields.test.js。
- **P2-c 识别层评测脚本**：scripts/ai-recognition-eval.mjs + npm run ai:recognition:eval（字段语义命中率、模型适配器非法输出/降级率、班级范围识别召回；无 .gguf 时报规则基线）。
- **P2-d 文件大小上限 + 取消**：importFileReader 增 MAX_IMPORT_BYTES（50MB）上限、AbortSignal 取消、onProgress 进度；超限/取消给可读错误与标记。
- **P2-e PDF/DOCX/图片**：importFileReader 增 readDocument 分支，复用 docParser.parseDocumentFile（本地 pdfjs/OCR），产出文档画像 + materialCandidate 标记（明确按材料导入，不伪装成表格）。
- 验证：P2 相关 70 项测试全绿；lint/typecheck/strict（棘轮 450→451）/build/bundle 全过。



