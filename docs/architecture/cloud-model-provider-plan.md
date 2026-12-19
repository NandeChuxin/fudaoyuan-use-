# 云模型 Provider 接入设计（DeepSeek / 通义千问 OpenAI 兼容）

> 状态：设计 + 实施计划
> 上级约束：AGENTS.md（§8 AI 规则、§15 同步授权）、docs/architecture/dual-product-boundaries.md（§9 AI 边界）
> 改动类型：**共享业务能力**（AI 助手），辅导员端 / 班委端同时受益，不新增产品判断、不复制 AI 核心

## 0. 结论摘要

- 复用现有 AI 主干：渲染层 `llmGenerate`（utils/llmClient.js）→ preload `electronAPI.llm` → 主进程 `llmEngine` IPC，**不另写第二套 AI**。
- 新增「云模型 Provider」为**可插拔引擎**：主进程新增 `src/main/llm/cloudModel/`（Provider 白名单、凭据仓、OpenAI 兼容 Chat Completions 客户端、SSE 流式解析、降级策略），经 `assertTrusted` 守卫、经 `netGuard.refuseIfOff('cloud')` 闸门。
- API Key 只存主进程 userData 下加密/掩码文件（复用 `smtpStore` 同款原子写 + 掩码 status），渲染层永不持有长期密钥。
- 发送云端内容最小化 + 复用 `src/shared/sensitiveMask.mjs` 打码学号/姓名/身份证/电话；上传文件默认本地解析，仅送表头 + 少量脱敏样本。
- 云模型只做「理解与规划」（意图识别、导入模块/字段映射建议、操作指引、任务草稿）；**数字仍由结构化查询工具计算，AI 写入/导入仍先预览→确认→mutation**。
- 失败/超时/未配置/断网/额度用尽 → 自动降级到本地模型或规则层，并明确提示当前引擎与降级原因；云模型不可用绝不导致 AI 助手整体不可用。

## 1. Provider 与协议

| Provider | id | 默认 baseURL | 协议 |
|---|---|---|---|
| DeepSeek 开放平台 | `deepseek` | `https://api.deepseek.com/v1` | OpenAI Chat Completions（`/chat/completions`） |
| 通义千问（DashScope 兼容模式） | `qwen` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | OpenAI 兼容（`/chat/completions`） |

- 只认 OpenAI Chat Completions 协议，endpoint / 模型名 / API Key 均可配置，不内置任何 Key，不伪造免费模型名。
- 模型名形如 `deepseek-chat`、`qwen-plus`，由用户填写，配置项提供官方说明入口链接。
- 不抓取/抓包网页聊天，不访问 web 聊天界面。

## 2. 目录与文件改动落点

### 主进程（新增）
```text
src/main/llm/cloudModel/
  providers.js          # Provider 白名单：id/名称/默认 baseURL/官方说明链接/模型名占位
  cloudCredStore.js     # 凭据仓：{ providers: [{id, baseUrl, model, enabled, isDefault, allowSample, keyMask}] }
                        #   key 以掩码形式与配置分离存储；save/clear/status（status 永不回 key）
  cloudClient.js        # OpenAI 兼容 Chat Completions 客户端（POST JSON）+ SSE 流式解析，
                        #   超时/重试（有限次，不透传 key 到错误信息）/取消/限流/鉴权失败分类
  cloudModelIpc.js      # registerCloudModelIpc({ ipcMain, assertTrusted, netGuard, credStore })
                        #   通道：cloud:listProviders / cloud:saveProvider / cloud:removeProvider /
                        #        cloud:setDefault / cloud:setEnabled / cloud:test / cloud:chat /
                        #   推送：cloud:progress / cloud:done（流式增量，requestId 归属）
```

### 主进程（修改）
- `src/main/netGuard.js`：`NET_KINDS` 增加 `'cloud'`。
- `src/main/index.js`：注册 `registerCloudModelIpc({...})`，netGuard 传入。
- `src/preload/index.js`：新增 `cloudModel` 分组（listProviders/saveProvider/removeProvider/setDefault/setEnabled/test/chat/onProgress/onDone）。
- `src/types/electron-api.d.ts`：声明 `cloudModel` 桥方法形状。

### 渲染层（新增）
```text
src/renderer/src/utils/cloudModelClient.js   # 渲染层门面（对 preload），llmClient 同款降级语义
src/renderer/src/utils/ai/cloudPlanner.js    # 云模型「理解与规划」入口：
                                             #   suggestImportTarget(headers, sample, fileName, userText)
                                             #   → { ok, collection, mappings, summary, rawText, engine, fallbackReason }
                                             #   严格 JSON Schema 校验 + 白名单过滤 + 非法输出回退
src/renderer/src/utils/ai/cloudSchema.js     # 导出 JSON Schema + 校验/白名单过滤（纯函数，可单测）
src/renderer/src/utils/ai/cloudFallback.js   # 降级决策：读本地模型状态 → 决定云/本地/规则层
```

### 渲染层（修改）
- `src/renderer/src/utils/llmClient.js`：可选注入云通道，或新增 `cloudChat` 出口（不破坏现有 `llmGenerate`）。
- `src/renderer/src/ai/session/modelCalls.js` / `modelFallback.js`：在降级链最前端插入「云模型（若启用且可用）」一级，失败自动落到现有 Agent→Plan→Query→RAG→Casual 链。
- `src/renderer/src/ai/import/service.js`：`computeEntryDraft` 在 `detectImportTarget` 判不出唯一模块或字段对不齐时，尝试云模型导入建议（仅建议，最终仍走 buildImportPlan + 确认）。
- `src/renderer/src/ai/session/fileImports.js`：在卡片上展示云模型识别到的模块/字段映射建议，可展开查看，最终以用户确认为准。
- `src/renderer/src/components/model/ModelPanel.vue`：新增「云端模型」区块（Provider 列表 + 添加/编辑/删除/启用/设默认/测试连接/连接状态/限额错误说明）。
- 设置页：可选在 SettingsAiPane 增加「云端/离线模式」一键关闭与首次启用联网同意提示。

## 3. 降级优先级（可配置）

优先级在设置中由用户选择（云优先 / 本地优先）：
1. 用户选「云优先」：云模型（若已配置且 enabled 且网络开关允许）→ 失败/超时/未配置/断网/额度用尽 → 本地模型 → 规则层。
2. 用户选「本地优先」：本地模型 → 云模型 → 规则层。
默认「本地优先」（保持现有行为与离线承诺不变，云端为可选增强）。

每次降级都在这条消息上标出：当前引擎（云模型 / 本地模型 / 规则层）、模型名、为何降级（未配置 / 断网 / 超时 / 限流 / 余额不足 / 鉴权失败 / 模型不存在）。

## 4. 安全与隐私

- Key 存主进程 userData 凭据仓，写入走 atomicWrite；`status()/listProviders()` 只回掩码（`sk-…****`）与其它字段，永不回明文；渲染层不持有长期密钥；支持清除密钥（`removeProvider` 同时删 Key）。
- 日志 / 诊断包 / 错误提示 / 导出一律不含 Key 与敏感学生信息（复用 sensitiveMask.mjs 与现有 redact 链路）。
- 发送云端内容：默认只送（文件名 + 用户说明 + 表头数组 + 每列 ≤N 个脱敏样本），不送整表原始数据；学号/姓名/身份证/电话默认打码；「允许发送脱敏样本」为可配置开关，关闭时只送表头 + 文本。
- 首次启用云端时界面明确告知「会联网发送表头与脱敏样本」，经用户同意；提供「一键关闭云端、纯本地/离线模式」。
- 网络闸门：所有 cloud 出网走 `refuseIfOff('cloud')`；超时/取消/有限重试（避免重复扣费）；流式中断可降级。

## 5. 边界不变

- 统计数字一律结构化查询工具计算，云模型不心算、不编造。
- AI 写入/导入必须先预览 + 待确认变更 + 用户确认 → 现有导入流程 + 统一 mutation。
- 表头以用户为准、未知表头弹窗确认、班级/专业综测规则、学期官方选项、不含科目映射等已定规则不变。
- 权限按登录角色/职务判定（checkAiAccessForCollection），普通学生只查询/上传本人材料，不能借云模型越权。
- 云模型不能直接把表格当材料保存；无法确定模块/字段时按现有规则询问用户选择。

## 6. 实施阶段（测试门控）

1. **阶段 A（主进程基础，纯可测）**：providers.js + cloudCredStore.js + cloudClient.js + 单测（配置读写/密钥不泄漏/请求构造/流式解析/超时重试/错误分类）。
2. **阶段 B（IPC + 闸门 + 桥）**：cloudModelIpc.js + netGuard 增 kind + index.js 注册 + preload + 类型声明 + netCallSites/preload 双静态测试通过。
3. **阶段 C（渲染门面 + 规划）**：cloudModelClient.js + cloudSchema.js + cloudPlanner.js + cloudFallback.js + 单测（Schema 校验、白名单、非法输出回退、降级决策）。
4. **阶段 D（接入会话与导入）**：modelCalls/modelFallback 插入云端一级；service.js/fileImports 导入建议；权限校验复用。
5. **阶段 E（界面）**：ModelPanel 云端区块 + 设置离线开关 + 首次同意提示 + 引擎/降级徽标 + 导入映射建议展示。
6. **阶段 F（回归 + verify + smoke）**：定向测试 + npm run verify + smoke + 双端回归；更新计划/变更说明；本地提交（不推送）。

## 7. 交付与验收

- 汇报：改动文件清单、Provider/降级架构、安全措施、测试结果、已知限制。
- 已知限制：免费额度/模型政策会变化，只做配置与清晰错误提示，不假设永久免费、不伪造免费模型名；OpenAI 兼容差异（如通义 SSE 首包、max_tokens 字段兼容）在 cloudClient 内兜底。
- 未经明确「同步/推送到 GitHub」指令，不执行任何远端推送或 Release。

（本计划为实施基线；阶段推进时以测试通过为准，修正只改受影响约束。）
---

## 实施状态（2026-12-19）

已完成并验证（阶段 A/B/C）：

- **阶段 A（主进程基础）**：`src/main/llm/cloudModel/providers.js`（Provider 白名单）、
  `cloudCredStore.js`（凭据仓：safeStorage 系统凭据加密、配置与 Key 分文件、掩码 status、清除密钥）、
  `cloudClient.js`（OpenAI 兼容 Chat Completions + SSE 解析 + 错误分类 + 有限重试 + 超时/中断）。
- **阶段 B（IPC + 闸门 + 桥）**：`cloudModelIpc.js`（7 个通道，`assertTrusted` 守卫 + `netGuard.refuseIfOff('cloud')`）、
  `netGuard.js` 新增 `cloud` kind、`index.js` 注册（safeStorage 可用性探测）、`preload/index.js` 新增 `electronAPI.cloud` 桥。
  `tests/netCallSites.test.js` / `tests/static/preload.test.js` 两个静态守卫已同步更新并通过。
- **阶段 C（渲染门面 + 规划）**：`utils/cloudModelClient.js`（渲染门面，浏览器降级）、
  `utils/ai/cloudSchema.js`（严格 JSON Schema + 白名单过滤 + 非法输出回退）、`utils/ai/cloudPlanner.js`（导入建议入口）。

测试证据：
- 新增 4 个测试文件共 56 个用例：`tests/cloudModel.test.js`（22）、`tests/cloudModelIpc.test.js`（8）、
  `tests/cloudSchema.test.js`（4）、以及更新的 `tests/netCallSites.test.js`（5）与 `tests/static/preload.test.js`（17）。
- `tsc -p tsconfig.json --noEmit` 通过（exit 0），`eslint` 通过（exit 0）。

尚未完成（阶段 D/E，待继续）：
- **阶段 D**：把云模型插入 `modelFallback.js`/`send.js` 降级链最前端，并在 `ai/import/service.js` 导入链路接入云建议。
- **阶段 E**：`ModelPanel.vue` 云端模型区块（增删改/启用/设默认/测试连接/连接状态/限额错误）、
  AI 对话引擎徽标与降级原因展示、首次启用联网同意提示、一键关闭云端/离线模式。

已知限制：
- 免费额度/模型政策会变化，只做配置与清晰错误提示，不假设免费额度、不伪造免费模型名。
- 主进程出网仍在 `cloudModelIpc` 闸门后；真实网络调用（test/chat）依赖用户配置，未在无网环境做 E2E。
- `cloud:cancel` 当前仅回执（未跟踪在途请求对象），流式中断由渲染层超时/降级兜底。

