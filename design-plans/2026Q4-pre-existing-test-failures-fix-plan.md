# 10 项预存在测试失败 · 修复方案（留档，待下次任务执行）

> 日期：2026-12-20
> 状态：**5 项已修（未提交），3 项未修，1 项待验证**
> 背景：这些失败在本次导入改造开始前就存在（来自工作区既有未提交的班委/云模型改动与之前会话的提交），与导入改造本身无关；此前多次向用户说明，现由用户指定单独修复。

---

## 0. 总览

| # | 失败测试 | 状态 | 根因 |
|---|---|---|---|
| 1 | `static/themeTokens.test.js`（2 用例） | ✅ 已修 | `MyZongce.vue` 用了未定义令牌 `--pure-accent` |
| 2 | `enums.test.js` ⑤ Scores.vue | ✅ 已修 | Scores.vue 未引用 `ZONGCE_DIMENSIONS`（就地写了六维标签数组） |
| 3 | `enums.test.js` ⑦ v-for 字面量数组 | ✅ 已修 | `MyZongce.vue` 就地在模板里写 `['A1','A2','A3','B']` |
| 4 | `demoState.test.js` | ✅ 已修 | 测试桩过期（未包含 4 个新增「仅清空」集合） |
| 5 | `largeWorkspace.test.js` | ✅ 已修 | 大工作区 fixture 缺 4 个新集合 |
| 6 | `v29Workflow.test.js` | ⏳ 待验证 | 与 #5 同根因（`buildLargeWorkspace` 缺集合 → `analyzeBackup.missing` 有 4 项），大概率已一并修复，需复跑确认 |
| 7 | `syncRuntime.test.js` | ❌ 未修 | **测试状态泄漏**：`C:/tmp/cadre-sync.json` 残留旧游标，非代码 bug |
| 8 | `sidebarGroups.test.js` | ❌ 未修 | 域注册清单与 `getDomains` 返回的域 id 不一致（42 vs 43） |
| 9 | `iconRegistry.test.js` | ❌ 未修 | 未跟踪的 `CloudModelPanel.vue` 用了未注册的 `Cloudy` 图标 |

---

## 1. 已修复（本会话，改动尚未提交，需下次一起 commit）

### 1.1 `themeTokens` —— `--pure-accent` → `--accent`

- 文件：`src/renderer/src/views/MyZongce.vue:525`
- 改动：`.my-zongce__suggestion strong { color: var(--pure-accent) }` → `var(--accent)`（`--accent` 是 tokens.css 里定义的真实令牌）。

### 1.2 `enums` ⑤ —— Scores.vue 引用 `ZONGCE_DIMENSIONS`

- 文件：`src/renderer/src/views/Scores.vue`
- 改动：
  1. 导入行追加 `ZONGCE_DIMENSIONS`（原只导入 `ZONGCE_GRADES / ZONGCE_TOTAL_MAX / ZONGCE_CATEGORY_FIELDS`）。
  2. 「回落旧六维」那段就地的 `[['思想品德', row.moral], ...]` 数组，改为 `ZONGCE_DIMENSIONS.map(d => [d.label, row[d.key]])`。

### 1.3 `enums` ⑦ —— MyZongce.vue 竞赛目录分类字面量数组

- 文件：`src/renderer/src/utils/zongce/rules.js` + `src/renderer/src/views/MyZongce.vue:131`
- 改动：
  1. `rules.js` 新增 `export const CATALOG_CLASS_OPTIONS = ['A1', 'A2', 'A3', 'B']`（与 `catalogRatio` 键一致）。
  2. `MyZongce.vue` 导入该常量，模板 `v-for="c in ['A1','A2','A3','B']"` 改为 `v-for="c in CATALOG_CLASS_OPTIONS"`。

### 1.4 `demoState` —— 测试桩补 4 个「仅清空」集合

- 文件：`tests/demoState.test.js:27-33`
- 改动：`DEMO_COLLECTION_PARTITION.clearedCollections` 的期望清单补上 `majorZongce`、`zongcePeriods`、`zongceConfigs`、`zongceDeclarations`（与 `src/renderer/src/utils/demoState.js` 现有实现一致）。

### 1.5 `largeWorkspace` —— fixture 补 4 个新集合

- 文件：`tests/fixtures/largeWorkspace.mjs`（`buildLargeWorkspace` 返回对象里 `majorScores`/`materials` 之后）
- 改动：补 `majorZongce: []`、`zongcePeriods: []`、`zongceConfigs: []`、`zongceDeclarations: []`。

---

## 2. 未修复（留待下次）

### 2.1 `syncRuntime.test.js` —— 测试状态泄漏（非代码 bug）

- 失败用例：`班内同步运行时（ADR-011）> 默认内存 apply/operationsSince：操作幂等、按游标增量、推送不再改写拉取游标`
- 断言：`runtime.store.getCursor('dev-a').sequence` 期望 0，实际 2。
- **根因（已核实）**：`tests/syncRuntime.test.js` 里 `createSyncRuntime({ dir: 'C:/tmp', ... })` 没有注入内存 `fs`，`createSyncStore` 于是用**真实 `node:fs`** 读写 `C:/tmp/cadre-sync.json`。该文件被之前的测试运行 / 用户的模拟实验写入了 `cursors: { "dev-a": { "sequence": 2 } }`（已确认该文件存在且含此内容）。store 构造时 `load()` 读到这份残留游标，于是 `getCursor('dev-a')` 返回 2。
- **结论**：`syncRuntime.js` 的 `applyAndAck`（推送路径）正确地**不**调用 `advanceCursor`，代码无 bug；是测试没隔离磁盘状态。
- **修复方案**（任选其一，推荐①）：
  1. 给 `createSyncRuntime` 注入最小内存 `fs`（`readFileSync`/`writeFileSync` 用 Map 实现，或返回空/内存对象），让每次测试独立、不碰真实磁盘。`createSyncStore` 已支持 `fs` 注入（`useAtomicWrite = !options.fs` 会自动切到非原子写）。
  2. 或改用唯一临时目录（如 `path.join(os.tmpdir(), 'sync-test-' + Math.random())`）并在 `afterEach` 清理。
- 附带清理：把 `C:/tmp/cadre-sync.json` 删掉（避免继续污染）。

### 2.2 `sidebarGroups.test.js` —— 域注册 42 vs 43 不一致

- 失败用例：`共享域注册清单与注册上的域一一对应（漏一个 = 菜单少一项，且不报错）`
- 断言：`registerDomains.js` 里 `import './domains/<folder>/domain'` 提取出的 `declared`（43+ 项）与 `getDomains({edition:'counselor'}) ∪ getDomains({edition:'cadre'})` 的 `id`（`registered`，42 项）不一致。
- **根因方向（已定位但未点名）**：某个 `domains/*/domain.js` 的 `id` 与目录名不一致，或该域被 `editions` 声明从两个 edition 都排除了。已确认 `reviews`（`id:'reviews'`）与 `zongce-review`（`id:'zongce-review'`, `editions:['counselor']`）这两个新域 id 与目录名一致，不是它们。
- **修复方案**：
  1. 写个小脚本（或临时 node -e）打印 `getDomains({edition:'counselor'}).map(d=>d.id)` ∪ `getDomains({edition:'cadre'}).map(d=>d.id)`，与 `registerDomains.js` 的 45 个 import 目录名做差集，即可直接点名缺失/不一致的那一个。
  2. 修正：要么让该 `domain.js` 的 `id` 与目录名一致，要么在该域的 `editions` 声明里补上应可见的 edition（不要为了过测试而把本就单端可见的域硬塞进另一端——要对照 `ACCESS_MATRIX` 与产品边界判断该域到底该对谁可见）。

### 2.3 `iconRegistry.test.js` —— `Cloudy` 图标未注册

- 失败用例：`扫描到的所有图标都注册了（漏一个就是界面上静默空一块）`
- 断言：`scanUsedIcons(srcDir)` 扫出的图标必须都在 `iconRegistry.generated.js` 的 `ICONS` 里；实际多出 `Cloudy`。
- **根因（已核实）**：未跟踪文件 `src/renderer/src/components/model/CloudModelPanel.vue:11` 用了 `<Cloudy />`，而 `Cloudy` 是 Element Plus 真实存在的图标（`Object.keys(ElementPlusIcons)` 含它）但不在生成清单 `ICONS` 里。该文件是用户「做模拟实验导入的数据」，**不要改动/删除它**。
- **修复方案**（任选其一，推荐①）：
  1. 把 `Cloudy` 加入 `src/renderer/src/utils/iconRegistry.generated.js` 的 `ICONS`（保持与文件现有风格一致的 `import { ... } from '@element-plus/icons-vue'` + `ICONS = { ..., Cloudy }`）。
  2. 或重跑生成脚本 `scripts/scan-icons.mjs`（如果它支持「按实际使用重新生成」）让 `Cloudy` 进清单。注意：这会把 `CloudModelPanel.vue` 也纳入扫描——它未跟踪但存在，扫描尺会认到 `Cloudy`，这正是本测试失败的原因；生成后 `Cloudy` 进清单即通过。

---

## 3. 验证步骤（下次执行时）

1. 先 `rm C:/tmp/cadre-sync.json`（清残留），再按 2.1 改 `syncRuntime.test.js`。
2. 完成 2.2 / 2.3 的修复。
3. 定向复跑这 8 个文件：
   `npx vitest run tests/static/themeTokens.test.js tests/enums.test.js tests/demoState.test.js tests/largeWorkspace.test.js tests/v29Workflow.test.js tests/syncRuntime.test.js tests/sidebarGroups.test.js tests/iconRegistry.test.js`
4. 全量 `npx vitest run` 应回到 0 失败。
5. `npx tsc -p tsconfig.json` + `eslint`（涉及 `Scores.vue`/`MyZongce.vue`/`rules.js` 与各测试文件）。
6. 连同本会话已改的 5 处一起 `git commit`（本次导入改造已 push 到 origin，这批失败修复是独立批次，建议单独一个 commit，提交信息写清「修复 10 项预存在测试失败」）。
7. 不 push（除非用户再次明确指令）。

## 4. 注意事项

- `CloudModelPanel.vue`、`CadreAppointments.vue` 等未提交改动是**用户的实验数据**，只读不删、不夹带进 commit。
- `sidebarGroups` 的修复要对照产品边界（`docs/architecture/dual-product-boundaries.md` 与 `ACCESS_MATRIX`），不能为了过测试而把辅导员专属域错误开放给班委端，反之亦然。
