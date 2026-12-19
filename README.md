# 辅导员工作平台 (Edu Workbench)

面向高校辅导员的离线学生工作平台。Vue 3 单页应用 + 可选 Electron 桌面端，
数据只存本机，不依赖任何后端服务。

## 双产品与长期开发规则

本项目采用“同一仓库、共享业务核心、两个产品形态”的路线：

- **辅导员工作平台**：现有主产品，面向多班管理、授权与辅导员日常工作。
- **班干部工作平台**：面向单班协作、局域网同步和向辅导员汇总数据的独立产品。

两个产品共享学生档案、业务记录、AI、导入导出和备份等核心能力，但必须分别构建、分别安装、分别更新、分别存储数据。禁止复制整套 `views/`、`stores/`、`domains/` 或 AI 核心另起项目。

开发前必须阅读：

- [项目长期开发规则](AGENTS.md)
- [双产品架构与长期维护边界](docs/architecture/dual-product-boundaries.md)
- [2026Q4 整体实施计划 v2](docs/plans/active/2026Q4-master-implementation-plan-v2.md)

其中 `AGENTS.md` 是强制规则；架构文档负责解释边界和改动落点；实施计划负责任务顺序、验收和批次门禁。

## 技术栈

- **前端框架**: Vue 3.5+ (Composition API + `<script setup>`)
- **UI 组件库**: Element Plus 2.14+
- **状态管理**: Pinia 4+
- **路由**: Vue Router 4 (Hash 模式)
- **图表**: ECharts 6 + vue-echarts
- **构建工具**: Vite 8
- **桌面框架**: Electron 44（可选）
- **数据存储**: IndexedDB（localStorage 兜底）
- **备份加密**: WebCrypto (AES-256-GCM + PBKDF2-SHA256)

## 快速开始

```bash
# 安装依赖
npm install

# 启动开发服务器（浏览器，http://localhost:5173）
npm run dev

# 启动 Electron 桌面端
npm run electron:dev

# 构建生产版本（仅前端产物到 dist/）
npm run build

# 打包 Windows 安装包到 release/（不含模型，约 200MB）
npm run electron:build:win

# 校验与测试
npm run lint
npm run test:run
npm run bench:ux          # 300 人 / 8 班 / 7400 条记录的性能基线对比
npm run visual:check      # 1366×960 与 1920×1080、深浅色视觉回归
npm run smoke             # 启动两次，验证渲染与重启后数据仍在

# 安装包内容自检（打完包后会自动跑一次）
npm run verify:package
```

### 打包：模型不随包

安装包**不含模型权重**。装完在「本地模型」页按需下载 4B / 8B / 30B 三档，
分别约 2.33GB / 4.68GB / 17.36GB。4B 是标准版的默认推荐，8B 适合复杂查询与长文本任务；
30B 智能档（MoE，体感速度接近 8B、能力对标 30B）面向 32GB 内存的高配机器，需手动选择、不自动推荐。

标准版包含完整 AI 对话与本地模型能力；基础版只提供管理与数据工具，不下载模型。
断网机器可以手动把 GGUF 放进 `resources/models/<plus|strong>/` 或用户数据目录的
`models/<plus|strong>/`。

### 隐私与数据说明

面向学校与家长的完整说明见 [docs/privacy.md](docs/privacy.md)：数据在本机、不上云；

能看数据的只有本机使用者与你主动同步的班级设备；自动更新会保留数据，主动卸载与恢复出厂默认清理本机应用数据。

### 安装提示「Windows 已保护你的电脑 / 未知发布者」怎么办

安装包目前使用开发者自签名证书，Windows SmartScreen 会提示「未知发布者」。
这是签名层级问题，不是安全问题——请点「更多信息」→「仍要运行」继续安装；
数据全程只在本机读写，不上传。等项目有收入后换购 OV/EV 正式证书，此提示即会消失。
（验证方法：下载的安装包 SHA-256 与 Release 页 SHA256SUMS.txt 一致。）

### 两个版本

- **基础版**：学生、班级、成绩、考勤、谈话、预警、待办与导入导出等完整管理工具；不包含 AI。
- **标准版**：基础版 + 完整 AI（对话、聚合查询、报告、自然语言写改、知识库）+ 4B/8B 模型 + 班内局域网协作同步。

首次安装提供 **30 天标准版试用**；到期后回到基础版，已有数据不迁移、不删除。

**断网机器怎么用**：把安装包与 `.gguf` 一起拷过去，模型放进
`%APPDATA%\edu-workbench\models\<档位>\`。注意目录名是 `package.json` 的 `name`
（`edu-workbench`），**不是**"辅导员工作平台" —— 这一点由 `tests/builderConfigs.test.js` 钉着。
也可以从能联网的机器上下好，再拷同一个路径过去。

期望值的唯一真相是 `src/main/llm/ModelRegistry.js` 的 `TIERS`（文件名、字节数）与
`modelManager.js` 内置清单的 `sha256`（用户下载那个档位时校验的正是这个值）。

### 打包之后：包里装的是新代码吗

打包**成功**不等于包里是新代码：一条 `files` glob 写歪、或者 `vite build` 的产物没刷进去，
产出的仍是旧包，而安装界面、启动、页面全都正常，只有对着某个刚改的功能才会发现它没变。
这不是假设 —— 这个项目已经因此补做过两次重新打包。

`npm run verify:package` 把安装目录下 `resources/app.asar` 整个解出来，与工作副本
**逐字节比对**渲染层 `dist/`、`src/main/`、`src/preload/`，并查两个方向
（包里有而本地没有、本地有而包里没有）。它还会核一件容易被忽略的事：
**这个包将来还能不能自动更新** —— `resources/app-update.yml` 在不在、指的仓库
是不是 `electron-builder.yml` 里那个。缺了它，包能装能跑，却永远收不到新版本，
而界面上只会说"没有内置更新地址"（没有报错）。Windows 打包脚本已经把它串在末尾：

```bash
npm run electron:build:win          # 结束前验 release/
```

## 项目结构

```
edu-workbench/
├── src/
│   ├── main/                    # Electron 主进程（IPC、CSP、窗口）
│   ├── preload/                 # contextBridge 白名单
│   └── renderer/
│       ├── index.html
│       ├── public/              # 首屏主题初始化等静态资源
│       └── src/
│           ├── main.js          # Vue 入口
│           ├── App.vue          # 主外壳（侧栏 / 顶栏 / 路由出口）
│           ├── router/          # 由域注册中心生成的哈希路由
│           ├── domains/         # 域注册中心：每个功能一个 domain.js
│           ├── views/           # 页面视图
│           ├── components/      # 复用组件
│           ├── stores/          # Pinia stores
│           ├── styles/          # 设计令牌与主题
│           └── utils/           # 工具模块
├── tests/                       # 单元测试（vitest）
├── scripts/                     # 发布与打包自检脚本（release / verify-package）
├── build/                       # 打包用图标与安装向导文字
├── electron-builder.yml         # 唯一的打包配置（不含模型）
└── vite.config.mjs              # Vite + vitest 配置
```

新增一个功能页面的方式：在 `src/renderer/src/domains/<id>/domain.js` 里
`registerDomain({ id, label, group, order, routes })`，并在 `main.js` 中
`import` 该文件即可。路由、侧栏菜单、分组排序都由注册中心推导。

## 功能模块

<!-- module-count: 40 -->
<!-- domain-count: 45 -->

39 个可见页面（44 个域，5 个隐藏入口：本地模型、数据体检、使用指南、批量导入、交接导出），按侧栏分组（与 `src/renderer/src/domains/` 下的域一一对应）；其中「设置」不占侧栏一行，从侧栏底部齿轮进入：

**工作台** — AI 助手、工作台、工作任务、学生档案、班级画像

**学生事务** — 谈心谈话、考勤管理、宿舍管理、假期动向、家长联系、校外住宿、记过处分、班干部管理

**学业与资助** — 学业预警、成绩管理、课表管理、家庭困难、评优榜样、科创竞赛、我的综测（班干部端）

**党团与关怀** — 党团发展、班团组织、主题班会、重点学生、心理摸排、安全事件

**就业与资料** — 毕业生就业、往届毕业生、资料库

**政策与信息** — 政策智库、信息采集

**系统** — 操作日志（设置从侧栏底部齿轮进入）

**班委协作**（仅班委端）— 班内协作（成员与设备、加入码、同步、交接导出入口）

> 「备份与迁移」与「工作节点」两个页面已撤销：备份与迁移整合进「设置」的
> 数据管理区，工作节点的能力并入「工作任务」的日程表页签。

## 数据与备份

数据全部保存在本机 IndexedDB，浏览器与桌面端行为一致。
备份导出有两种形式：

- **完整备份（明文 JSON）** — 便于查看和二次处理。
- **加密备份** — AES-256-GCM + PBKDF2-SHA256（600k 迭代，随机盐与 IV）。
  适合经 U 盘、网盘、聊天工具流转，因为备份里含学号、身份证号、
  心理摸排、处分记录等学生个人敏感信息。

> 加密口令丢失后备份**无法恢复**，没有后门。口令请单独保存。

## 主题

只有**一套配色（纯白底 + 深靛蓝品牌色）**，加上**浅色 / 深色 / 跟随系统**三态，顶栏右上角或设置页都能切。

配色实现集中在 `src/renderer/src/styles/tokens.css`：`:root` 是浅色方案，
`:root.dark` 是深色方案，两者由 `<html>` 上的 `.dark` 类切换。首屏用
`public/theme-init.js` 在 Vue 挂载前套用偏好，避免闪烁；运行时的读写统一走
`src/renderer/src/utils/theme.js`。

> 这里曾经有六套配色，用 `[data-theme="X"]` 切换，并与深浅偏好**正交**。
> 那两根轴能组合出「深色配色 + 浅色偏好」这种非法状态：配色令牌声称文字是白的，
> 而 Element Plus 的填充色变量只在 `.dark` 下才被接回项目令牌，于是卡片和输入框
> 停在纯白 —— 整个应用白底白字。收敛成一套配色后该状态无法再生。

## 桌面端说明

Electron 主进程只开 `contextIsolation` + `sandbox`，关闭 `nodeIntegration`，
渲染层能调用的原生能力由 `src/preload/index.js` 显式白名单暴露。
所有 IPC 处理器都会校验调用来源，并对涉及文件系统的参数做路径越界检查。

## 依赖来源说明

`xlsx`（SheetJS）在 `package.json` 里指的是官方 CDN 的 tarball
（`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`），不是 npm registry 上的同名包。
这是有意的：SheetJS 已停止在 npm 发版，npm 上的 `xlsx` 停留在 0.18.5 且带已知漏洞。
`package-lock.json` 里记录了 `sha512` 完整性校验值，`npm ci` 会校验，所以换包会被发现。
**不要**为了"统一走 registry"把它改成 `"xlsx": "^0.18.5"`。

## License

UNLICENSED
