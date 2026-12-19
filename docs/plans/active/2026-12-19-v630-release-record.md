# v6.3.0 本地构建与提交记录（2026-12-19）

> 触发：用户要求从「提交之后的代码仓库」导出安装包。此前提交 `3e8c9d7f` 未升版本号，`package.json` 仍为 6.2.0，而 v6.2.0 已于 2026-11-20 发布（旧安装包同名同版本），导致新包无法区分、也无法被自动更新识别。
>
> 本次仅做**本地提交 + 本地构建**，未执行任何远端推送、tag 或 Release（见 AGENTS.md 第 15 节）。

## 一、改动范围

- 版本号：`package.json` / `package-lock.json` 6.2.0 → 6.3.0（与 6.2.0 已发布版本区分）。
- 发布文档同步：`CHANGELOG.md`（Unreleased 内容归入 6.3.0，并补充综测/导入/云模型底座）、
  `scripts/release-changes.js`（6.3.0 本次变更）、`RELEASE_NOTES.md`、`RELEASE_NOTES_CADRE.md`、
  `landing/index.html`（版本号与页面描述）。
- 不含业务代码改动；业务改动均在 `3e8c9d7f` 及其之前提交中。

## 二、兼容性

- 6.3.0 版本号高于 6.2.0，electron-updater 可识别为更新；统一包仍走 `latest-unified.yml`、
  独立包仍各自走原更新通道，产品身份、appId、userData、更新源均未改变。
- 数据层：综测模块为纯增量（新增 `zongcePeriods` / `zongceConfigs` / `zongceDeclarations`），
  既有 `zongce` 集合、旧备份与旧数据仍可读取；无数据迁移。
- 云模型 Provider 仅为底座（未接入界面与降级链），默认行为仍是本地优先/离线，不影响现有 AI 功能。
- 旧版本安装包与 Release 保留不变；本次未上传或删除任何远端资产。

## 三、回滚方案

- 代码：`git revert` 本次版本号提交（恢复到 `package.json` 6.2.0 与旧发布文档）；`3e8c9d7f`
  的业务代码不受影响，仍可单独回退。
- 安装包：回滚后旧 v6.2.0 安装包/Release 继续有效；本地 `release-unified/` 产物可按需删除重打。
- 数据：不涉及数据库结构变更，无需数据回滚；如已装 6.3.0，覆盖/卸载行为与既有版本一致
  （`deleteAppDataOnUninstall: false`）。

## 四、验证

- `npm run typecheck`、`npm run lint`、`npm run check:docs`、`npm run check:landing`、`npm run check:static-policy`
- `npm run typecheck:strict`：修正上一提交误锁的 21 个条目后通过（此前受限沙箱下
  `tsc` 子进程输出为空，`--update` 把 21 个仍有 strict 错误的文件写进了清单 442 → 463；
  现按实际错误移出，回到 442 个已零错误文件，错误留待后续专门批次修复）。
- 定向单测：`tests/releaseChanges.test.js`、`tests/zongceRules.test.js`、`tests/cloudModel.test.js` 等
- 安装包：`release-unified/edu-workbench-6.3.0-setup.exe`，包内 `resources/git-head.json`
  记录本次提交 SHA（构建时写入），`latest.yml` 版本 6.3.0。
