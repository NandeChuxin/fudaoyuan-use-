# 辅导员工作平台 v6.3.0 发布说明

- 版本：6.3.0
- 构建时间：2026/12/19 20:55:00

## 班内同步验收状态
- 预览（尚未真机签字；验收清单见 docs/operations/cadre-collab-two-machine-checklist.md）

## 安装包
- 不含模型：edu-workbench-6.3.0-setup.exe（约 209MB）
- 模型在「本地模型」页下载到用户目录；断网机器可把 .gguf 拷到
  `%APPDATA%\edu-workbench\models\<档位>\` 手动安装（目录名是 package.json 的 name）。

## 统一包（首次安装）
- 统一包：`release-unified/edu-workbench-6.3.0-setup.exe`（品牌「教育工作台」，安装时选角色）。
- 首次安装用统一包；统一包装的机器**继续用统一包更新**（latest-unified.yml → edu-workbench-unified-setup.exe，安装器保留已选角色），独立包装的机器走各自产品更新包。

## 本次变更
- 新增综合素质测评（综测）模块：辅导员端「综测复核」按学校测评办法计分与复核，学生端「我的综测申报」支持按期提交材料并查看进度
- 综测与成绩导入支持未知表头逐列确认、AI 映射建议与专业成绩宽表，专业排名统计更完整
- 班干部账号、登录与职务权限统一由辅导员下发，班干部端新增公告通知、任务收集、申请审批与学生「我的」首页
- 班内协作与班级交接包增加设备签名校验，同步设备被撤销或会话过期时给出明确状态并停止后台轮询
- 导入与批量写入统一经过写权限闸门，敏感信息默认打码展示，导出需二次确认并留痕
- 修复启动失败无提示、更新失败无记录与班内协同握手失效等问题

## 更新源（GitHub Releases）
把版本化安装包、blockmap、latest.yml、两个固定名安装包和 SHA256SUMS 六项资产一起上传到 KongDeShang/fudaoyuan-releases 的 Release：

```
gh release create v6.3.0 --repo KongDeShang/fudaoyuan-releases --notes-file RELEASE_NOTES.md \
  release/edu-workbench-6.3.0-setup.exe release/latest.yml release/edu-workbench-6.3.0-setup.exe.blockmap \
  release/edu-workbench-setup.exe release/edu-workbench-unified-setup.exe release/latest-unified.yml release/SHA256SUMS.txt
```

- 缺最新版本的 latest.yml → 客户端查不到更新（状态变成 no-source）；
- 缺 .blockmap → 差分下载静默退化成全量下载（约 209MB，用户白下）；
- 缺固定名安装包 → 落地页“始终下载最新”链接 404；
- 缺 SHA256SUMS.txt → 用户无法在下载前核对安装包；
- **不要删除旧版本的 Release** —— 旧 blockmap 是差分下载的另一半。

## 班委端更新源（独立，不合并）
把班委端安装包同样上传到 KongDeShang/fudaoyuan-cadre-releases 的 Release（存量班委端安装靠它更新）：

```
gh release create v6.3.0-cadre --repo KongDeShang/fudaoyuan-cadre-releases --title "班干部工作平台 v6.3.0" \
  release-cadre/class-cadre-workbench-6.3.0-setup.exe release-cadre/latest.yml \
  release-cadre/class-cadre-workbench-6.3.0-setup.exe.blockmap release-cadre/class-cadre-workbench-setup.exe release-cadre/SHA256SUMS.txt
```

## 网页下载链接
- 推广页「下载统一安装包」固定指向 `releases/latest/download/edu-workbench-unified-setup.exe`（本脚本生成的统一包固定名副本）—— 永远是最新版。
- 辅导员更新包固定名副本 `edu-workbench-setup.exe` 仍保留，供存量辅导员的下载入口使用。
- 自动更新仍走版本化安装包（`latest.yml` 指向），两者互不干扰。
