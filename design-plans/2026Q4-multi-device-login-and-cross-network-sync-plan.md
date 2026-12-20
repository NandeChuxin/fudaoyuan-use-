# 多端登录与数据打通 · 跨网络互通方案设计（阶段 0）

> 状态：待评审（阶段 0 · 方案设计）
>
> 上级约束：AGENTS.md、DESIGN.md、docs/architecture/dual-product-boundaries.md、docs/architecture/cadre-accounts.md
>
> 目的：在已确认的排查结论基础上，先给出目标架构、数据流、服务端选型与决策清单；经负责人确认后再按阶段小步实施。
>
> 范围确认：本阶段只产出设计，不改业务代码。

## 0. 问题回顾（一句话）

班干部账号是辅导员端的本机账号表（settings.cadreAccounts）；「导出授权包」与「导入授权包」在生产 UI 零调用点，下发链路已断开；班干部端登录时 ensureLocalStudentAccount 会把学号静默自建档成 position 为空的普通学生，于是 role=student、只读公开档、看不到班级/导员/职务模块。局域网同步 cadre-sync 只在班干部设备之间，辅导员端不参与；且只传业务 operation，不含账号/导员/班级上下文；无云账号、无公网中继，跨网络不可行。

## 1. 目标架构与数据流

### 1.1 角色与权威源

- 辅导员端 = 身份的权威源 + 班级/职务/账号状态的事实源（沿用 cadre-accounts.md 第 1 节）。
- 班干部端/学生端 = 消费方：登录后按「账号 + 权限快照」解释角色，不自行决定身份。
- 账号中心（新增，阶段 2）= 分发签名快照、鉴权、颁发会话，不做业务数据仲裁。
- 同步中继（新增，阶段 3）= 转发增量 operation 与附件，按 classId 隔离，不落业务明文。

### 1.2 架构图

```text
               ┌────────────────────────────────────────────┐
               │          账号中心 · 快照下发（HTTPS）          │
               │ 账号表(学号/姓名/班级/classId/学院/职务/状态/  │
               │ credentialVersion/设备绑定) + ECDSA 签名      │
               └─────▲───────────────────────┬──────────────┘
                下发签名快照│(验签后落地本地缓存) │登记/更新/停用/重置
                           │                     │
   ┌──────────────┐        │                     ▼
   │ 辅导员端(权威源)│────────┴──────────┐   ┌──────────────────────┐
   │  counselor   │   upsert/revoke/   │   │ 账号中心对接客户端        │
   │  IndexedDB   │   resetCredential  │   │ (教师账号鉴权)          │
   └──────────────┘                    │   └──────────────────────┘
                                        │
   ┌──────────────────────┐             │
   │ 同步中继(HTTPS/WSS)  │ ←────────────┘  阶段3：跨网络 operation 转发
   │  - 按 classId 分片   │                   - 附件 _blobs 转发
   │  - 不落明文/日志脱敏 │                   - 局域网优先 + 中继兜底
   └──────────┬───────────┘
              │
              ▼
   ┌──────────────────────────────┐
   │        班干部端 / 学生端        │
   │ 登录: 学号+密码 → 账号中心鉴权  │
   │  → 签名快照(position/classId)  │
   │  → role=cadre/student         │
   │ 本机 IndexedDB + outbox       │
   └──────────────────────────────┘
```

### 1.3 数据流（关键流程）

1. 指定班干部（辅导员端）：assignCadreAccounts → 本机写账号表 → 同步登记到账号中心（upsert，带 credential 派生值 + credentialVersion 自增）。账号中心记录签名快照版本。
2. 班干部端登录：学号+密码 → 账号中心 verify（PBKDF2 派生值比对，不传明文）→ 颁发短期 session token + 返回「签名账号快照」（含 position/className/classId/学院/导员信息/权限清单）→ 本机应用快照（复用 applyAuthorizationPackage 语义）→ sessionFromAccount 判 role → 路由/权限就绪。
3. 业务数据同步（阶段 3）：本机 mutation → outbox（不可变 operation）→ 经局域网（优先）或中继 → 对端幂等应用 → operationId 去重 → 冲突人工处理。账号快照签名下发，不混入业务 operation 流水；导员/班级上下文随快照展示。
4. 离线降级：首次登录需在线（或导入合法签名快照文件）；之后缓存快照限时离线进入；过期提示联网刷新；断网仍可查看缓存 + 本地记录入 outbox。

## 2. 短期止血与长期方案的衔接

### 2.1 短期（阶段 1，同热点/同局域网打通）

- 复用已实现且已测试的签名授权包机制（exportCadreAuthorizationPackage / importCadreAuthorizationPackage，见 cadre-accounts.md 第 5 节）：
  - 恢复辅导员端「导出授权包/下发」UI 入口 + 班干部端「导入授权包」UI 入口。
  - 授权包含 position/className/classId/学号/凭据派生值 + ECDSA 验签 + 跨班拒绝。
- 修复登录门禁：班干部登录在本机无有效下发账号时明确提示「账号尚未下发/未绑定班级」，不再调 ensureLocalStudentAccount 自建档冒用；普通学生只读入口保持独立。
- classId 校验：班干部加入班级必须与辅导员指定班级一致；不一致给出明确「重新加入/绑定」流程。

> 标注：授权包下发是过渡方案（人工传文件）。它复用现有代码、零 schema 迁移、可立即止血；阶段 2 的账号中心是它的云端替代，二者共用同一份「账号/权限快照」数据结构与验签逻辑，因此不会被阶段 2 推倒重来——只是把「文件传输」换成「HTTPS 拉取」。

### 2.2 长期（阶段 2/3/4，跨网络）

- 阶段 2：账号中心接管快照下发，登录在线验证 + 本地缓存快照 + 离线降级。
- 阶段 3：同步中继接管跨网络 operation 转发，局域网路径保留为优先；.ewclass 保留为离线交接/兼容格式。
- 阶段 4：界面/权限/运维体验补齐（登录后显示班级+导员+职务；辅导员端看到各设备下发与同步状态）。

关键衔接点：短期授权的「账号对象结构」（id/studentNo/name/className/classId/position/organization/credential/credentialVersion/status/termEnd）与长期账号中心签发的快照同构，applyAuthorizationPackage 的合并/跨班拒绝/保留本机新密码逻辑可直接复用。

## 3. 服务端选型与部署前提

### 3.1 推荐选型

- 账号中心：轻量自建服务，推荐 Node.js（与现有同步协议同语言、可直接复用 syncAuth 的 token/撤销思路 + ECDSA 验签）。框架可选 Fastify/Express（项目已有 Express 依赖可复用）。
- 同步中继：同一服务内新增 /relay 端点即可，先单一服务承载；承载量上来再拆。
- 数据库：PostgreSQL/SQLite 均可。账号表规模极小（班干部账号，千级），先用 SQLite 单文件即可，切换 PG 成本低（迁移脚本即可）。
- 密钥管理：
  - 账号快照签名私钥（ECDSA P-256）：仅服务端环境变量/KMS 持有，绝不落客户端（沿用 authorizationTrust.js 的信任锚思路，换持久锚）。
  - session token / 中继密钥：服务端随机生成、短期有效；客户端仅在内存/sessionStorage 持有，不落盘、不进日志。
  - 口令派生值 PBKDF2-SHA256（沿用 cadreAccounts.js PASSWORD_ITERATIONS=120000）。
- 传输：全程 HTTPS + WSS。

### 3.2 先可本地/局域网验证、后可切生产的最小后端

- 先提供一个本机/局域网可运行的最小后端（单进程 Node 服务，账号表 SQLite + 快照签名 + 登录 + 下发 + 中继转发）。
- 通过环境变量配置：BASE_URL、SIGNING_PRIVATE_KEY_HEX、DB_PATH、HTTPS_CERT/KEY（本机可先用自签证书 + 客户端「信任此主机」）。
- 切换生产成本：改域名 + 换正式证书 + 私钥移到 KMS/环境变量 + 数据库 SQLite→PG；客户端只改一个 BASE_URL 配置。协议与数据结构不变。

### 3.3 所需资源（若上生产）

- 一个域名 + HTTPS 证书（或托管平台自带）。
- 一台可长期在线的服务器（或云函数/托管平台）。
- 一个数据库（账号表 + 中继游标/会话，不存业务明文）。

## 4. 需要你确认的决策清单

以下每一项都需要你拍板后，阶段 2/3 才能定实现细节。阶段 1（本地授权包止血）不依赖这些决策，可先行实施。

| # | 决策项 | 选项与影响 |
|---|---|---|
| D1 | 服务器托管方与费用 | 自建服务器 / 云服务器(阿里云/腾讯云/轻量等) / 云函数+托管数据库 / 现有可托管后端。决定 BASE_URL 与部署形态。 |
| D2 | 是否允许学生/班级数据上云 | ① 只上「账号+权限快照」，业务数据仅局域网(最保守，跨网络只能打通登录与身份)；② 业务数据经中继但端到端加密(服务端只见密文)；③ 允许明文上云(服务端做 classId 隔离+脱敏)。推荐 ②。 |
| D3 | 是否保留「局域网优先 + 云端兜底」 | 推荐保留：同网速度快、省流量、断网可用；不同网走中继。 |
| D4 | 敏感字段(心理/处分/家长联系等)存储形态 | 仅存密文 + 仅辅导员端可解(端侧密钥，沿用 cryptoVault)；还是服务端不存敏感字段、只做加密透传。推荐后者。 |
| D5 | 账号快照离线有效期 | 建议 24 小时（离线可进，过期提示联网刷新），可调。 |
| D6 | 普通学生是否也纳入账号中心 | ① 班干部只在账号中心，普通学生继续本机只读建档(改动小)；② 普通学生也上云(统一身份，但涉及学生规模与隐私)。推荐 ① 先行。 |
| D7 | 公网中继是否自建 | 自建（需 D1 服务器）vs 使用现成消息/中继云服务。 |
| D8 | 部署与运维责任 | 谁负责维护服务、证书续期、备份、监控告警。 |

> 在 D1/D2/D3 未确认前，阶段 2/3 的服务端不落实现，只按「本地可运行最小后端」做可切换设计；客户端接口预留开关（offline / lan / relay 三态）。

## 5. 阶段拆分与交付顺序

- 阶段 1（可立即开工，不依赖 D1-D8）：修 P0。
  1. 拆分登录入口：区分「普通学生只读」与「班干部账号登录」，班干部无有效下发账号时明确报错，不自建档。
  2. 恢复授权包导出/导入 UI（复用已测代码）。
  3. 登录后角色/班级/导员上下文在路由与权限判断前就绪，补齐加载态/失败态。
  4. classId 校验 + 重新绑定/加入流程。
- 阶段 2（依赖 D1/D2/D5/D6）：账号中心 + 签名快照下发 + 在线鉴权 + 离线降级。
- 阶段 3（依赖 D1/D2/D3/D4/D7）：跨网络中继 + 增量同步 + 辅导员端接入 + 冲突回滚。
- 阶段 4（依赖前序）：界面/权限/运维体验 + 安全回归。

## 6. 合规与边界自检（对照 AGENTS.md）

- 不复制 views/stores/domains/ai-core：账号中心与中继是主进程/独立服务，复用现有 syncAuth/syncProtocol/authorizationTrust。
- 不共用 userData：两端 userData 仍隔离；账号快照只是「读取 + 落地本机 settings.cadreAccounts」。
- 不另写权限矩阵：继续用 accessControl.js 的 ACCESS_MATRIX，只保证 position 正确到达。
- 不另写同步协议：沿用 immutable operation + operationId 幂等 + outbox/inbox + 冲突人工。
- 所有写入经 mutation：账号快照落地沿用 applyAuthorizationPackage；业务数据经 mutation。
- 敏感信息：口令派生值/授权码/同步密钥不进日志与诊断包（diag/redact 扩展覆盖新服务日志）。
- 旧数据兼容：账号表缺失/损坏按空处理（readCadreAccounts 已兜底）；.ewclass 保留。

## 8. 已确认决策（2026-12-19）

| # | 决策 | 结论 |
|---|---|---|
| D1 | 托管方式/费用 | 云服务器轻量款 + 托管数据库（不用纯云函数） |
| D2 | 是否上云 | 端到端加密上云（服务端只见密文） |
| D3 | 局域网优先 + 云端兜底 | 保留 |
| D4 | 敏感字段存储 | 服务端不存/只透传密文 |
| D5 | 离线快照 | 有效期 24h；启动时在线校验一次，失败再按本地快照离线放行并提示 |
| D6 | 普通学生上云 | 一期仅班干部上云；架构预留学生接入（同一身份中心，学生只给本人读写权限）。一期先打通「导员→班干部→班级数据」，范围可控；长期学生跨网提交综测材料时接入，无需改架构 |
| D7 | 公网中继 | 自建轻量中继（不买现成聊天/中继服务） |
| D8 | 部署与运维 | 云账号/域名/数据归本人或学院；开发者负责部署脚本、运维文档、监控告警 |

### D6 补充口径（学生接入预留）

- 身份中心账号表在 schema 层预留 `kind: 'cadre' | 'student'` 与「本人数据读写边界」字段，一期仅签发 cadre，student 端登录仍走本机只读建档（现有 ensureLocalStudentAccount）。
- 学生接入时：同一账号中心验证学号，按 `kind=student` 只发「本人身份 + 班级 context」，权限矩阵走现有 `role=student` + canWrite「本人限定」逻辑，不改矩阵、不改架构。

### D5 补充口径（启动在线校验）

- 启动/每次进入应用：先尝试在线拉取最新签名快照（成功则落地并刷新 `credentialVersion` 与快照时间）。
- 在线失败：若本机缓存快照未超 24h 到期，则按缓存放行并显示「离线模式，身份数据截至 X 时 Y 分」；超期则提示需联网刷新，可查看已缓存业务数据但禁止写（或按既有 canWrite 门外扩一层「快照过期只读」）。

## 9. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-19 | 阶段 0 设计初稿：目标架构、数据流、短期/长期衔接、服务端选型、决策清单 D1-D8 |
| 2026-12-19 | 决策 D1-D8 确认；补 D5 启动在线校验、D6 学生接入预留口径 |


## 10. 阶段 1 实施记录（2026-12-19）

已按「先设计、确认后实施」完成阶段 1（P0 根因修复），改动均为最小改造、复用已测代码，不推倒、不扩展 schema。

### 10.1 改动文件与要点

| 文件 | 改动 | 类型 |
|---|---|---|
| src/renderer/src/utils/cadreAccountStore.js | 新增 ensureCadreClassId(store, className)：以班级名稳定派生 classId 并持久化到 settings.cadreClassIds（辅导员端权威出口，阶段 2 由账号中心接管） | 辅导员端 · 账号 |
| src/renderer/src/views/CadreAppointments.vue | 恢复「下发授权包」按钮 + exportAuthorization()：打包签名授权包（含稳定 classId + 学号/姓名/职务/凭据派生值），复用 downloadFile | 辅导员端 · UI |
| src/renderer/src/apps/cadre/CadreAccessGate.vue | ① 登录入口拆两态 mode（cadre / student）② 班干部登录不再 ensureLocalStudentAccount 自建档，无账号明确报错引导导入 ③ 恢复「导入授权包」入口 ④ 普通学生浏览独立入口（只读 + 本人材料） | 班干部端 · 门禁 |
| src/renderer/src/apps/cadre/cadreWorkspace.js | createWorkspace 在自建工作区时优先采纳已下发账号的稳定 classId，避免两端随机班号分叉 | 班干部端 · 工作区 |

### 10.2 核心逻辑变化

- submitLogin 分流：cadre 模式下「本机无该学号账号」→ 明确提示「请先让辅导员下发授权包并导入」，不再静默建成普通学生；student 模式下保留 ensureLocalStudentAccount 自动建档 + 只读（本人材料能力不变）。
- 导入授权包复用 importCadreAuthorizationPackage（解析 + ECDSA 验签 + 跨班拒绝）；导入后 adoptClassId 把包内稳定 classId 对齐到本机工作区。
- 下发链路重新接通但标注为过渡：阶段 2 由账号中心在线下发替代，账号对象结构与 applyAuthorizationPackage 语义直接复用。

### 10.3 验证结果

- tests/cadreAccounts.test.js：31/31 通过。
- tests/components（含 cadreSingleClass 13 项）：244+13 通过。
- tests/static：studentHome 通过；themeTokens 2 处失败为**既存**问题（MyZongce.vue:525 使用未定义令牌 var(--pure-accent)，与本阶段改动无关，未处理）。
- npx tsc -p tsconfig.json：通过。
- eslint（改动 4 文件）：通过。
- npm run build:cadre：构建成功（exit 0，仅良性 chunk 体积提示）。

### 10.4 未完成/待后续

- 阶段 2（账号中心 + 在线签名快照下发 + 离线降级）依赖 D1/D2/D5/D6 决策，待服务端选型落地后实施。
- 阶段 3（跨网络中继 + 增量同步 + 辅导员端接入）。
- 阶段 4（班级/导员/职务展示、下发与同步状态、安全回归 UI）。
- 既存 themeTokens「幽灵令牌 --pure-accent」为独立缺陷，建议另开小修复（改 MyZongce.vue:525 为 --accent），不影响本阶段交付。

## 11. 约束修正：仅持有 GitHub 仓库、无独立后端（2026-12-19 二次确认）

用户明确：目前只有 GitHub 一个仓库，没有任何可长期在线的后端服务器。据此修正 D1/D7 落地前提，给出「不依赖自建服务器」的分层路线。阶段 1（本地授权包）不受影响，仍是当下唯一可直接运行的形态。

### 11.1 结论：先不建中心账号服务，分三层递进

| 层 | 形态 | 依赖 | 落地成本 | 达成目标 |
|---|---|---|---|---|
| 0（当前） | 本地授权包 .ewcadre.json + 局域网 cadre-sync | 无 | 已完成 | 同局域网/人工传文件互通 |
| 1 | 签名账号快照发布到 GitHub 仓库（私有受控） | GitHub 写权限 | 低 | 不同 WiFi 下异步互通账号与身份（非实时） |
| 2 | 借用免费 PaaS（Cloudflare Workers / Vercel / Deno Deploy）轻量中继 | 免费额度 + 域名 CNAME | 中，零运维 | 跨网络准实时账号校验 + 快照下发，可选数据中继 |
| 3 | 自有云服务器 + 托管数据库 | D1 原本方案 | 高 | 完整账号中心 + 数据中继 + 审计 |

### 11.2 层 1（推荐先做，不花钱，极简）：GitHub 作为签名快照分发源

- 思路：不把 GitHub 当实时 API 服务器，而是当只读分发源。辅导员端把签名账号快照发布到仓库；班干部端启动/登录时按需拉取最新快照，验 ECDSA 签名后落地。
- 快照本就是静态文件（与授权包同构、同一套 ECDSA 签名 JSON），GitHub raw/CDN（如 JSDelivr）天然可分发，无需服务器。
- 快照带 updatedAt + credentialVersion 单调递增，班干部端拉取后比对本机版本，只采纳更新的。
- 安全性不受「仓库公开」影响：快照可公开分发（凭据为 PBKDF2 派生值 + ECDSA 签名防篡改，泄露还原不出明文密码）；但建议私有仓库 + 细粒度 token，避免账号名单外泄。
- 隐私边界：快照不含学生成绩/心理等业务数据，仅账号 + 班级 + 职务 + 授权，符合 D4（服务端不存/只透传密文）与 D2（端到端加密）的最小面。
- 限制：CDN 缓存分钟级延迟、非实时；写入需 push（明确授权后）。适合「导员改职务 → 学生下次启动拉新快照」这类非实时身份同步。

### 11.3 层 2（跨网络实时，借用免费 PaaS）：零服务器运维的轻量中继

- 服务端可选：Cloudflare Workers（免费、全球边缘、KV/R2 存游标与加密 blob）或 Vercel Functions / Deno Deploy，无需管服务器、配一个 CNAME 域名即可。
- 边界：中继只做加密透传 + classId 分片 + 会话游标，业务数据端到端加密（沿用 syncCrypto envelope 思路），中继不见明文；账号校验复用 PBKDF2 + ECDSA 签名快照，中继只转发不仲裁。
- 切换成本：层 2 到层 3 只改 BASE_URL + 换证书 + 数据落点，协议与客户端开关（offline / lan / relay）不变。

### 11.4 需要你再确认的两点（影响层 1 落地形态）

1. GitHub 仓库能否用作快照分发：账号名单（学号/姓名/职务/班级）会进入仓库历史。是否接受？还是只把签名后的快照文件放进私有仓库或 releases/附件？
2. 是否接受 CDN 分钟级延迟：导员改职务后，学生下次启动（或手动点刷新）才生效，而非实时推送？

确认后，阶段 2 可降级为「阶段 2-lite」：辅导员端导出 → 发布到 GitHub 快照文件 → 班干部端启动在线拉取 + 验签 + 落地 + 本地 24h 离线兜底（D5 已定）。这正是 D5「启动时在线校验一次」的落地实现，且不需要任何服务器。

## 12. 最终定稿：离线人工分发（2026-12-19 第三次确认）

结合用户实际使用方式，方案收敛为纯离线人工分发，跨网络自动互通降级为未来可选。

### 12.1 定稿后的账号分发方式

| 身份 | 分发方式 | 登录方式 | 权限 |
|---|---|---|---|
| 班干部 | 辅导员导出授权包 → 微信发给本人 → 本机导入 | 学号 + 密码（初始密码=学号，可改） | 按职务矩阵放行 |
| 普通同学 | 不需要授权包 | 学号 + 密码（初始密码=学号，可改） | 只读（公开档 + 本人综测材料） |

### 12.2 登录口径（选 Y：账号决定身份）

- 无论从「班干部登录」还是「普通学生浏览」入口登录，只要本机账号表里该学号由辅导员下发且带职务，一律按班干部放行。
- 入口只影响「无下发账号时」的行为：班干部入口 → 明确报错引导导入授权包；普通学生入口 → 自动建档为无职务只读学生。
- 据此修正 CadreAccessGate 的 submitLogin：student 分支不再强制 position 清空，改为 sessionFromAccount(result.account) 按账号本身判角色。

### 12.3 跨网络自动互通：降级为可选、不做

- 无需 GitHub 快照分发、无需中继、无需服务器。原因：用户实际是「辅导员微信发授权包」，是点对点离线传递，不需要联网拉取。
- 长期若确有「多台设备自动同步身份」需求，再回到第 11 节的层 1/2 路线；但必须先解决 authorizationTrust.js 硬编码私钥的信任锚问题（见 12.4）。

### 12.4 已知安全边界（如实标注，暂不修）

- 授权包签名私钥当前硬编码于 src/renderer/src/utils/authorizationTrust.js（TRUST_PRIVATE_KEY_PKCS8_B64）。
- 该设计只防「随手伪造/篡改 JSON」，不防「解包提取私钥的攻击者」。
- 在「人工点对点传文件」形态下风险可控（文件只在辅导员与学生之间传递）；一旦改为联网公开拉取，必须先重构为「私钥服务端化、客户端只存公钥」。
- 本阶段不做跨网络拉取，故暂不动该信任锚，仅记录此边界。

### 12.5 阶段 1 最终交付状态

- 班干部：辅导员端「下发授权包」（含稳定 classId + 签名）→ 班干部端「导入授权包」→ 学号+密码登录 → 职务矩阵生效。
- 普通同学：无授权包，走「普通学生浏览」学号+密码登录，只读 + 本人综测材料。
- 无下发账号的班干部：班干部入口明确报错，不会被静默降为普通学生（P0 根因已消除）。

（是否进一步做「普通学生免导授权包也能首次登录建档」等体验优化，与是否要固化本次改动为正式提交，留待用户指示。）

## 13. 学生登录校验与自动归班完整流程（2026-12-19）

### 13.1 用户口径

- 导员导入所负责班级的学生名单（含学号）；学生登录时输入学号，系统校验该学号是否存在于导入名单。
- 匹配成功 → 自动归入对应班级；未匹配 / 重复 / 班级冲突 → 明确提示，不自动分班。

### 13.2 实现点（src/renderer/src/utils/cadreAccountStore.js · ensureLocalStudentAccount）

登录校验是唯一入口，按顺序判定：

1. ROSTER_EMPTY：名单为空（未导入名单）→ 拒绝登录并提示先导入名单，不自动分班（2026-12-19 收紧：必须先导入名单才能登录）。
2. ROSTER_NO_MATCH：名单非空但没有该学号 → 提示「名单里没有这个学号，请确认或联系辅导员导入名单」，不自动分班。
3. ROSTER_DUPLICATE：名单里同一学号重复出现（同班）→ 提示重复，不自动分班。
4. ROSTER_AMBIGUOUS：同一学号跨班重复（班级不一致）→ 提示冲突并列出班级，不自动分班。
5. ROSTER_NO_CLASS：名单命中该学号但未填写班级 → 提示无法归班。
6. CLASS_CONFLICT：本机已有该学号账号且账号班级 ≠ 名单班级 → 提示冲突，不静默改班。
7. 成功：名单唯一匹配且班级非空 → 自动归入该班（className=rosterStudent.class，position 空 = 只读）。

### 13.3 导员导入侧（既有能力，未改）

- .ewclass 交接包导入已有跨班同学号 classConflicts 检测（src/renderer/src/utils/cadre/classPackageImport.js:174-187），指向同一学号的班级冲突会留痕。
- 学生名单本身经导入中心/交接包落到 store.students，登录校验读的就是这份名单。

### 13.4 测试

- 新增 tests/cadreAccounts.test.js「学生登录校验与自动归班」：名单唯一匹配归班、未匹配、重复、跨班冲突、缺班级、已有账号复用、已有账号班级冲突、名单为空拒绝，共 8 条。
- 运行结果：cadreAccounts.test.js 39/39、cadreSingleClass 13/13 全部通过；eslint + tsc 通过。


### 13.5 收紧（2026-12-19）

- 用户确认：**必须先导入名单才能登录**。名单为空时不再放行，返回 ROSTER_EMPTY 提示「本机还没有导入学生名单，请先在班内协作/班长端导入辅导员下发的名单后再登录」。
- 影响范围：仅普通学生入口（CadreAccessGate student 分支）调用 ensureLocalStudentAccount 时触发；班干部登录走 authenticateCadreAccount，不经过此校验。

## 14. 导员 / 班级 / 学院信息随授权包下发与展示（2026-12-19 · 阶段4 体验补齐，无需服务器）

### 14.1 目标

- 修复最初诉求「班干部端看不到导员/辅导员信息」：授权包随账号一起下发导员姓名 + 学院，班干部端登录后可见「班级 · 导员 · 学院 · 职务」。

### 14.2 改动

| 文件 | 改动 |
|---|---|
| utils/cadreAccounts.js | buildAuthorizationPackage / parseAuthorizationPackage 的 payload 增加 counselorName、college 字段（稳定序列化自动兼容旧包） |
| utils/cadreAccountStore.js | exportCadreAuthorizationPackage 透传 counselorName、college |
| views/CadreAppointments.vue | exportAuthorization 从该班学生名单 department 取学院、settings.userName 取导员姓名并传入 |
| apps/cadre/cadreWorkspace.js | 新增 applyClassContext({college,counselorName})，把授权包里的学院/导员姓名写入工作区 |
| apps/cadre/CadreAccessGate.vue | 导入授权包时调 applyClassContext 落地；登录成功 notifyIdentity 弹身份确认 |
| apps/cadre/CadreIdentityChip.vue | 顶栏徽标增加「班级 · 导员 · 学院」上下文行 |

### 14.3 展示位置（B2/B3 两处）

- 顶栏 CadreIdentityChip：点开后 head 区显示「姓名 / 职务 · 班级 / 班级 · 导员 X · 学院」上下文行。
- 登录成功：ElMessage.success 弹出「已登录：姓名 · 班级 · 职务 · 导员 X · 学院」（普通学生职务显示「普通同学（只读）」）。

### 14.4 验证

- tests/cadreAccounts.test.js 39/39 通过；eslint、tsc、npm run build:cadre（exit 0）通过。
