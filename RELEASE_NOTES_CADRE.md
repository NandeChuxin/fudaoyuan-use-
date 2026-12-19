# 班干部工作平台 v6.3.0 发布说明

- 版本：6.3.0
- 构建时间：2026/12/19 20:55:00
- 安装包：class-cadre-workbench-6.3.0-setup.exe（约 209MB）

## 本次变更
- 新增综合素质测评（综测）模块：辅导员端「综测复核」按学校测评办法计分与复核，学生端「我的综测申报」支持按期提交材料并查看进度
- 综测与成绩导入支持未知表头逐列确认、AI 映射建议与专业成绩宽表，专业排名统计更完整
- 班干部账号、登录与职务权限统一由辅导员下发，班干部端新增公告通知、任务收集、申请审批与学生「我的」首页
- 班内协作与班级交接包增加设备签名校验，同步设备被撤销或会话过期时给出明确状态并停止后台轮询
- 导入与批量写入统一经过写权限闸门，敏感信息默认打码展示，导出需二次确认并留痕
- 修复启动失败无提示、更新失败无记录与班内协同握手失效等问题

## 更新方式
- 统一安装包选「班干部工作平台」安装的机器，继续通过 latest-unified.yml 更新，并保留已选角色。
- 独立班干部安装包通过 KongDeShang/fudaoyuan-cadre-releases 的 latest.yml 更新。
- 更新与覆盖安装保留本机班级、成员、业务数据、授权和本地模型。

## 上传命令
```
gh release create v6.3.0-cadre --repo KongDeShang/fudaoyuan-cadre-releases --title "班干部工作平台 v6.3.0" \
  release-cadre/class-cadre-workbench-6.3.0-setup.exe release-cadre/latest.yml \
  release-cadre/class-cadre-workbench-6.3.0-setup.exe.blockmap \
  release-cadre/class-cadre-workbench-setup.exe release-cadre/SHA256SUMS.txt
```
