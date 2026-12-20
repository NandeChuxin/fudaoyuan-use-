/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<template>
      <template v-for="(msg, msgIndex) in messages" :key="msg.id">
      <div v-if="isTurnStart(msg, msgIndex)" class="chat-turn-time">{{ msg.time }}</div>
      <div class="chat-msg" :class="[`chat-msg--${msg.role}`, {
        'chat-msg--hit': isHit(msg),
        'chat-msg--muted': searching && searchQuery.trim() && !isHit(msg)
      }]" :data-mid="msg.id">
        <!-- 助手消息两块并列：**权威结论在上、润色在下**。
             上块是数字的唯一来源（本机算法算出，模型只负责"查什么/做什么"，
             见下面的 engine 徽标）；下块是本地模型把同一段结论改写成人话。

             顺序不能倒、更不能让润色覆盖原文：较小模型实测会把并列句的意思改反
             （"当前有 2 条待跟进，已结案 1 条" → "已结案的 1 条待跟进"），
             而数字全在、子集关系也对、形状正常，**任何校验都判 PASS**。
             既然拦不住，就只能让两块并排、让人自己对照 ——
             所以润色块的标签上写着"仅供参考"，而复制 / 报告页
             一律只取 authority（见 narrate.js 顶部那两条取舍）。 -->
        <div
          v-if="msg.role === 'assistant'"
          class="chat-msg__content"
          :class="{
            'chat-msg__content--reading': readingMessage(msg),
            'chat-msg__content--data': dataWideMessage(msg)
          }"
        >
          <div class="chat-msg__bubble">
          <!-- 回答上方只留一个小三角。证据和执行过程默认收起，需要核对时再展开。 -->
          <div
            v-if="!msg.failure && (msg.corrected || msg.isEmpty || (msg.isHelp && msg.tierGap) || hasEvidence(msg) || msg.dataAt || (syncSignal.bound && syncSignal.pending))"
            class="ans-bubble__meta"
            :class="{ 'ans-bubble__meta--toggle': hasEvidence(msg) }"
          >
            <button
              v-if="hasEvidence(msg)"
              type="button"
              class="ans-disclosure"
              :aria-expanded="isEvidenceOpen(msg)"
              :aria-label="isEvidenceOpen(msg) ? '收起证据与过程' : '展开证据与过程'"
              @click="toggleEvidence(msg)"
            >
              <span class="ans-disclosure__glyph" :class="{ 'is-open': isEvidenceOpen(msg) }">▾</span>
            </button>
            <span class="ans-bubble__meta-spacer"></span>
            <span v-if="msg.corrected" class="ans-badge ans-badge--fixed">
              已按档案纠正 {{ msg.corrected }} 处
            </span>
            <span v-else-if="msg.isEmpty" class="ans-badge ans-badge--gap">本机暂无这类记录</span>
            <span v-else-if="msg.isHelp && msg.tierGap" class="ans-badge ans-badge--unknown">这条暂时无法确认</span>
            <!-- A-1：数字的时效与同步状态可见：数据截至工具执行时刻；班委端另有待同步数。 -->
            <span v-if="msg.dataAt" class="ans-badge ans-badge--cutoff">数据截至 {{ shortClock(msg.dataAt) }}</span>
            <span v-if="syncSignal.bound && syncSignal.pending" class="ans-badge ans-badge--cutoff">待同步 {{ syncSignal.pending }} 条</span>
          </div>
          <!-- 证据与执行过程折叠面板（依据/执行过程/相关页面三节）已抽到
               AiEvidencePanel：只传 msg 与 ctx，helper 仍回到父组件的状态。 -->
          <AiEvidencePanel :msg="msg" :ctx="ctx" />
          <div v-if="msg.shown" class="ans-block ans-block--authority">
            <!-- 正文（批次八重排）。三层意思，都在这一小块里：
                 ① **逐行渲染**：`shownLines` 给的是 `msg.shown`（`answerLayout`
                    排版之后的那一份，卡片已经画过的重复行不在里面），第 0 行当提要
                    单独排版（15px/字重 500/最深的字色），其余行是明细（14px/次一档）。
                    以前是一个 `white-space: pre-wrap` 的大块，于是标题、数字、
                    说明全是同一个 14px —— 这正是用户说的"重点不突出"。
                 ② **数字强调**：`richSegments` 把行内**独立的**数字挑出来套
                    `<em class="ans-num">`。「独立」由 `answerLayout.splitNumbers` 判
                    （`90 分` 算、`计算机2班` 里那个 2 不算），判据写在那里。
                 ③ 批次一 1B：正文里的姓名**可点**，点了直接开那个学生的档案。
                    只给「权威结论」这一段加链接，润色段（下面 msg.content）不加 ——
                    润色是模型写的，模型会把名字写错、写串，拿它做链接等于把
                    "点开看看是谁"变成一次赌博。
                 用分段渲染而不是 v-html：结论里带的是学生姓名与备注这类用户数据，
                 拼进 HTML 再解析回来，等于给自己开一条注入口子；分段渲染下
                 每个字都是文本节点，怎么都注入不了（`tests/aiLayout.test.js`
                 里有一条"面板不许出现 v-html"的守卫钉着这件事）。 -->
            <div class="chat-msg__text">
              <div
                v-for="(line, li) in shownLines(msg)"
                :key="li"
                :class="li === 0 ? 'ans-lead' : 'ans-line'"
              >
                <template v-for="(seg, si) in richSegments(line)" :key="si">
                  <a
                    v-if="seg.studentId"
                    v-activate
                    class="name-link"
                    :title="`打开 ${seg.text} 的档案`"
                    @click="goStudent(seg.studentId, seg.text)"
                  >{{ seg.text }}</a>
                  <em v-else-if="seg.num" class="ans-num">{{ seg.text }}</em>
                  <template v-else>{{ seg.text }}</template>
                </template>
              </div>
            </div>

            <!-- 结构化卡片（3c-2）：**同一批数字的另一种摆法**，所以留在权威结论块**里**，
                 不另起一块 —— 它和上面那段文字是同一份计算结果的两个视图。
                 一行行读「1. 张伟 88.5 分 / 2. 李四 88.2 分…」能核对，但看不出形状：
                 「只有 9 月有一根柱子」「两个班差了不到 1 分」这类事，文字里要逐行比才看得见。
                 柱子上的数字直接打印后端给的 text，界面**不自己格式化** ——
                 图和字必须是同一个数（见 answerShape.js 的卡片约定 ①）。 -->
            <div v-if="msg.cards && msg.cards.length" class="ans-cards">
              <!-- 「明细」：给卡片这一组起个名字。以前卡片直接跟在正文后面，
                   没有任何标记说"这以下是同一批数字的图"。只在真有柱子或时间点
                   （`hasDetail`）时印 —— 纯 CSV 卡没有明细可叫，它自己写着行数。 -->
              <div v-if="hasDetail(displayCards(msg))" class="ans-sec">明细</div>
              <div v-for="(c, ci) in displayCards(msg)" :key="ci" class="ans-card">
                <div class="ans-card__head">
                  <!-- 标题与提要同一句话、且整段只有这一张卡时藏起来
                       （`cardTitleRedundant`）—— 那时它纯粹是把上一行又印一遍。
                       `metric`（「平均分」这类度量名）**不跟着藏**：正文里那几行
                       允许被抑制，前提就是卡片把它画出来了（见 answerLayout）。 -->
                  <div v-if="showCardTitle(msg)" class="ans-card__title">{{ c.title }}</div>
                  <span v-if="c.metric" class="ans-card__metric">{{ c.metric }}</span>
                </div>

                <AiAnswerChart v-if="c.kind === 'bars' || c.kind === 'trend'" :card="c" />
                <!-- 模块导出的完整 CSV：正文里只有 6 行预览，剩下的几百行在报告页。
                     气泡里**不画**那份 CSV（几十万字符会把消息区拖死），
                     但要说清"去哪看、有多少行"—— 只留一张空卡片等于没说。 -->
                <div v-else-if="c.kind === 'csv'" class="ans-card__csv">
                  <span class="ans-card__csv-rows">完整 CSV · {{ c.rows }} 行</span>
                  <span class="ans-card__csv-hint">完整内容保留在本次回答中，可用下方复制动作取出</span>
                </div>

                <div v-if="c.delta" class="ans-card__delta">{{ c.delta }}</div>
                <div v-if="c.note" class="ans-card__note">{{ c.note }}</div>
                <div v-if="bubbleNote(c)" class="ans-card__note">{{ bubbleNote(c) }}</div>
              </div>
            </div>

          </div>

          <!-- 叙述层（本地模型润色）。三态由 msg.narration 驱动：
                 running → 只画一个转圈；done → 润色正文；none → 只剩下面那条原因。
               **running 期间不显示半截文本**：生成完还要过数字/形状/复读三道校验，
               没过就得把已经显示出去的字收回来 —— 那是"假装成功"的另一种写法，
               所以这里等到整段通过才渲染（见 narrate.js 的 narrateConclusion 注释）。
               失败原因（narrationLabel）单独一行，用中性色而不是红色：
               这不是错误，是"这次没轮到它"，结论本身照常可用。 -->
          <!-- 人话占主位时（档位 ≥4B 且这段过了核对），原来的结论收进这里 ——
               想核对数字就点开，不点开也不碍事。复制/导出/报告页读的仍是那份原文。 -->
          <details v-if="msg.originalShown" class="ans-original">
            <summary>看具体数字</summary>
            <div class="chat-msg__text ans-original__body">{{ msg.originalShown }}</div>
          </details>

          <!-- AI 写提案确认卡（writeConfirm 链路）：
               模型/规则层**只提议、不落库** —— 用户点了「确认写入」才真的写。
               卡片上把"这次要写什么"列成 原值→新值，让用户在不离开聊天的前提下
               看清改动再决定。状态徽标随队列驱动（done/cancelled/invalid）。
               提案只在当下可确认；会话重启后读回来的历史提案一律只读展示。
               批量录入（任务 6）：一句话拆出多条写操作时挂 writeProposals 数组，
               逐条渲染确认卡，每张卡独立确认/取消。 -->
          <template v-if="msg.writeProposals && msg.writeProposals.length">
            <div
              v-for="wp in msg.writeProposals"
              :key="wp.id"
              class="write-card"
              :class="`write-card--${writeCardStatus(msg, wp)}`"
            >
              <div class="write-card__head">
                <el-icon><EditPen /></el-icon>
                <span>{{ wp.title }}</span>
                <span class="write-card__badge">{{ writeStatusText(writeCardStatus(msg, wp)) }}</span>
              </div>
            <div class="write-card__meta">
              <span>对象：{{ wp.targetLabel || '本机数据' }}</span>
              <span>影响：{{ wp.impact || 1 }} {{ wp.impactUnit || '条记录' }}</span>
              <span v-if="wp.riskText" class="write-card__risk">{{ wp.riskText }}</span>
            </div>
              <div class="write-card__rows">
                <div v-for="(d, di) in wp.diff" :key="di" class="write-card__row">
                  <span class="write-card__field">{{ d.label }}</span>
                  <span class="write-card__old">{{ d.old }}</span>
                  <span class="write-card__arrow">→</span>
                  <span class="write-card__new">{{ d.new }}</span>
                </div>
              </div>
              <div v-if="wp.status === 'pending'" class="write-card__actions">
                <el-button
                  type="primary"
                  size="small"
                  :disabled="busy || !writePending(wp.id)"
                  @click="confirmProposal(msg, wp)"
                >确认写入</el-button>
                <el-button
                  size="small"
                  :disabled="busy || !writePending(wp.id)"
                  @click="cancelProposal(msg, wp)"
                >取消</el-button>
              </div>
              <div v-else-if="wp.status === 'done'" class="write-card__actions">
                <el-button size="small" @click="rollbackProposal(msg, wp)">撤销这条</el-button>
              </div>
            </div>
          </template>
          <div v-else-if="msg.writeProposal" class="write-card" :class="`write-card--${writeCardStatus(msg)}`">
            <div class="write-card__head">
              <el-icon><EditPen /></el-icon>
              <span>{{ msg.writeProposal.title }}</span>
              <span class="write-card__badge">{{ writeStatusText(writeCardStatus(msg)) }}</span>
            </div>
            <div class="write-card__meta">
              <span>对象：{{ msg.writeProposal.targetLabel || '本机数据' }}</span>
              <span>影响：{{ msg.writeProposal.impact || 1 }} {{ msg.writeProposal.impactUnit || '条记录' }}</span>
              <span v-if="msg.writeProposal.riskText" class="write-card__risk">{{ msg.writeProposal.riskText }}</span>
            </div>
            <div class="write-card__rows">
              <div v-for="(d, di) in msg.writeProposal.diff" :key="di" class="write-card__row">
                <span class="write-card__field">{{ d.label }}</span>
                <span class="write-card__old">{{ d.old }}</span>
                <span class="write-card__arrow">→</span>
                <span class="write-card__new">{{ d.new }}</span>
              </div>
            </div>
            <div v-if="msg.writeProposal.status === 'pending'" class="write-card__actions">
              <el-button
                type="primary"
                size="small"
                :disabled="busy || !writePending(msg.writeProposal.id)"
                @click="confirmProposal(msg)"
              >确认写入</el-button>
              <el-button
                size="small"
                :disabled="busy || !writePending(msg.writeProposal.id)"
                @click="cancelProposal(msg)"
              >取消</el-button>
            </div>
            <div v-else-if="msg.writeProposal.status === 'done'" class="write-card__actions">
              <el-button size="small" @click="rollbackProposal(msg)">撤销这条</el-button>
            </div>
          </div>

          <!-- AI 文件上传 / 自动导入卡片：
               用户上传名单类文件后，智能体先解析、清洗、识别字段并给出预览；
               字段无法确定时只问关键项（目标模块/对应列/统一楼栋），确认后才批量写入。
               结果里同时列出成功数量与失败/跳过条目及原因；完成后可整体撤销。 -->
          <div
            v-if="msg.fileImport"
            class="write-card file-import-card"
            :class="`write-card--${importCardStatus(msg)}`"
          >
            <div class="write-card__head">
              <el-icon><UploadFilled /></el-icon>
              <span>{{ msg.fileImport.title || '文件导入' }}</span>
              <span class="write-card__badge">{{ importStatusText(importCardStatus(msg)) }}</span>
            </div>
            <div class="write-card__meta">
              <span>文件：{{ msg.fileImport.fileName || '—' }}</span>
              <span v-if="msg.fileImport.label">目标：{{ msg.fileImport.label }}</span>
              <span v-if="msg.fileImport.stats && (msg.fileImport.stats.added || msg.fileImport.stats.updated)">
                影响：新增 {{ msg.fileImport.stats.added || 0 }} · 更新 {{ msg.fileImport.stats.updated || 0 }}
              </span>
            </div>

            <!-- 只确认关键信息，不让用户逐行补录 -->
            <div
              v-if="importCardStatus(msg) === 'pending' && msg.fileImport.questions && msg.fileImport.questions.length"
              class="file-import__questions"
            >
              <div v-for="(q, qi) in msg.fileImport.questions" :key="q.key || qi" class="file-import__question">
                <label>{{ q.label }}</label>
                <el-select
                  v-if="q.type === 'multiselect'"
                  v-model="q.value"
                  multiple
                  filterable
                  size="small"
                  :placeholder="q.placeholder || '请选择'"
                >
                  <el-option
                    v-for="opt in q.options"
                    :key="opt.value"
                    :label="opt.label"
                    :value="opt.value"
                  />
                </el-select>
                <el-select
                  v-else-if="q.type === 'select'"
                  v-model="q.value"
                  filterable
                  size="small"
                  :placeholder="q.placeholder || '请选择'"
                >
                  <el-option
                    v-for="opt in q.options"
                    :key="opt.value"
                    :label="opt.label"
                    :value="opt.value"
                  />
                </el-select>
                <el-input
                  v-else
                  v-model="q.value"
                  size="small"
                  :placeholder="q.placeholder || ''"
                />
              </div>
              <div class="write-card__actions">
                <el-button type="primary" size="small" :disabled="busy" @click="refineImport(msg)">按此整理并预览</el-button>
                <el-button size="small" :disabled="busy" @click="cancelImport(msg)">取消</el-button>
              </div>
            </div>

            <template v-else>
              <div v-if="msg.fileImport.stats" class="file-import__stats">
                <span class="file-import__stat">读取 {{ msg.fileImport.stats.totalRows || 0 }} 行</span>
                <span class="file-import__stat file-import__stat--ok">新增 {{ msg.fileImport.stats.added || 0 }}</span>
                <span class="file-import__stat file-import__stat--ok">更新 {{ msg.fileImport.stats.updated || 0 }}</span>
                <span v-if="msg.fileImport.stats.skipped" class="file-import__stat file-import__stat--warn">
                  跳过 / 失败 {{ msg.fileImport.stats.skipped }} 行
                </span>
                <span v-if="msg.fileImport.stats.warnings" class="file-import__stat file-import__stat--warn">
                  提示 {{ msg.fileImport.stats.warnings }} 条
                </span>
              </div>

              <div v-if="msg.fileImport.changes && msg.fileImport.changes.length" class="write-card__rows file-import__changes">
                <div v-for="(d, di) in msg.fileImport.changes.slice(0, 8)" :key="di" class="write-card__row">
                  <span class="write-card__field">{{ d.label }}</span>
                  <span v-if="d.old" class="write-card__old">{{ d.old }}</span>
                  <span v-if="d.old" class="write-card__arrow">→</span>
                  <span class="write-card__new">{{ d.new }}</span>
                </div>
                <div v-if="msg.fileImport.changes.length > 8" class="file-import__more">
                  还有 {{ msg.fileImport.changes.length - 8 }} 条变更未展开
                </div>
              </div>

              <div v-if="msg.fileImport.skippedRows && msg.fileImport.skippedRows.length" class="file-import__failures">
                <div class="file-import__section-title">未导入条目（{{ msg.fileImport.skippedRows.length }}）</div>
                <ul>
                  <li v-for="(r, ri) in msg.fileImport.skippedRows.slice(0, 6)" :key="ri">
                    <span v-if="r.line">第 {{ r.line }} 行：</span>{{ r.reason }}
                  </li>
                </ul>
                <details v-if="msg.fileImport.skippedRows.length > 6" class="file-import__more-details">
                  <summary>展开其余 {{ msg.fileImport.skippedRows.length - 6 }} 条</summary>
                  <ul>
                    <li v-for="(r, ri) in msg.fileImport.skippedRows.slice(6)" :key="`more-${ri}`">
                      <span v-if="r.line">第 {{ r.line }} 行：</span>{{ r.reason }}
                    </li>
                  </ul>
                </details>
              </div>

              <div v-if="msg.fileImport.warnings && msg.fileImport.warnings.length" class="file-import__warnings">
                <div class="file-import__section-title">提示（{{ msg.fileImport.warnings.length }}）</div>
                <ul>
                  <li v-for="(w, wi) in msg.fileImport.warnings.slice(0, 4)" :key="wi">
                    <span v-if="w.line">第 {{ w.line }} 行：</span>{{ w.message }}
                  </li>
                </ul>
                <details v-if="msg.fileImport.warnings.length > 4" class="file-import__more-details">
                  <summary>展开其余 {{ msg.fileImport.warnings.length - 4 }} 条</summary>
                  <ul>
                    <li v-for="(w, wi) in msg.fileImport.warnings.slice(4)" :key="`more-w-${wi}`">
                      <span v-if="w.line">第 {{ w.line }} 行：</span>{{ w.message }}
                    </li>
                  </ul>
                </details>
              </div>

              <div
                v-if="importCardStatus(msg) === 'failed' && msg.fileImport.result && msg.fileImport.result.error"
                class="file-import__error"
              >失败原因：{{ msg.fileImport.result.error }}</div>

              <div v-if="importCardStatus(msg) === 'pending'" class="write-card__actions">
                <el-button
                  type="primary"
                  size="small"
                  :disabled="busy || !importPending(msg.fileImport.id)"
                  @click="confirmImport(msg)"
                >确认导入 {{ msg.fileImport.stats ? ((msg.fileImport.stats.added || 0) + (msg.fileImport.stats.updated || 0)) : '' }} {{ msg.fileImport.collection === 'dorm' ? '间宿舍' : '条记录' }}</el-button>
                <el-button
                  size="small"
                  :disabled="busy || !importPending(msg.fileImport.id)"
                  @click="cancelImport(msg)"
                >取消</el-button>
              </div>
              <div v-else-if="importCardStatus(msg) === 'done' && msg.fileImport.logId" class="write-card__actions">
                <el-button size="small" :disabled="busy" @click="rollbackImport(msg)">撤销这次导入</el-button>
              </div>
            </template>
          </div>

          <!-- 只留一个自然追问，不做推荐块。 -->
          <div
            v-if="nextStepsOf(msg).length && !msg.failure && !msg.partial && !msg.tierGap && !msg.isEmpty"
            class="ans-followup"
          >
            <button
              type="button"
              class="ans-followup__link"
              :disabled="busy"
              @click="runNextStep(msg, nextStepsOf(msg)[0])"
            >{{ followUpQuestion(msg) }}</button>
          </div>

          <!-- 答不上来时：只留淡字说明（tierGapNote，2026-10-20 起话术不含"升级/档位"），
               不再给"换更强的本地模型 / 看档位对比"出口。 -->
          <div v-if="msg.tierGapNote" class="ans-tier-hint">
            <span class="ans-tier-hint__note">{{ msg.tierGapNote }}</span>
          </div>

          <!-- 回退/停止的如实说明。空串表示不必提示（浏览器预览、没什么可润色）。 -->
          <div v-if="msg.note && !msg.failure" class="chat-msg__note">
            <el-icon><InfoFilled /></el-icon>{{ msg.note }}
          </div>
          <div
            v-if="msg.failure"
            class="ans-failure"
            :class="{ 'ans-failure--compact': msg.failure.code === 'TIMEOUT' }"
          >
            <template v-if="msg.failure.code === 'TIMEOUT'">
              <button
                type="button"
                class="ans-retry-icon"
                :aria-label="msg.failure.actionLabel || '重试'"
                :title="msg.failure.actionLabel || '重试'"
                :disabled="busy"
                @click="retryMessage(msg)"
              >
                <el-icon><RefreshRight /></el-icon>
              </button>
            </template>
            <template v-else>
              <el-icon><InfoFilled /></el-icon>
              <template v-if="msg.failure.draft">
                <!-- 空回答不原样重发：把原问题预填回输入框，用户改一句再发。 -->
                <span class="ans-failure__detail">{{ msg.failure.detail }}</span>
                <el-button
                  v-if="msg.failure.actionLabel"
                  link
                  size="small"
                  :disabled="busy"
                  @click="draftRetry(msg)"
                >{{ msg.failure.actionLabel }}</el-button>
              </template>
              <template v-else>
                <span class="ans-failure__title">{{ msg.failure.title }}</span>
                <span class="ans-failure__detail">{{ msg.failure.detail }}</span>
                <el-button
                  v-if="msg.failure.retryable"
                  link
                  size="small"
                  :disabled="busy"
                  @click="retryMessage(msg)"
                >{{ msg.failure.actionLabel || '重试' }}</el-button>
              </template>
            </template>
          </div>
          <!-- 回答周边只留一个“复制 + 更多”的动作簇。相关页面、报告、回滚、
               重试、继续写都进入“更多”，不再各占一个常驻图标。 -->
          <div v-if="!msg.failure && (msg.shown || msg.authority || hasAnswerMenu(msg))" class="ans-actions">
            <button
              v-if="msg.shown || msg.authority"
              type="button"
              class="ans-actions__btn"
              aria-label="复制"
              title="复制"
              @click="copyAnswer(msg)"
            >
              <el-icon><DocumentCopy /></el-icon>
            </button>
            <el-dropdown
              v-if="hasAnswerMenu(msg)"
              trigger="click"
              @command="(cmd) => onToolCommand(cmd, msg)"
            >
              <button
                type="button"
                class="ans-actions__btn"
                aria-label="更多回答操作"
                title="更多回答操作"
              >
                ⋯
              </button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item
                    v-for="r in panelRefs(msg)"
                    :key="refKey(r)"
                    :command="{ kind: 'ref', ref: r }"
                  >
                    {{ r.label }}
                  </el-dropdown-item>
                  <el-dropdown-item
                    v-if="rollbackable(msg)"
                    :divided="panelRefs(msg).length > 0"
                    command="rollback"
                  >
                    <el-icon><Back /></el-icon> 回滚到此
                  </el-dropdown-item>
                  <el-dropdown-item v-if="msg.error" :divided="true" command="retry">
                    <el-icon><RefreshRight /></el-icon> 重试
                  </el-dropdown-item>
                  <el-dropdown-item v-if="msg.truncated" :divided="true" command="continue">
                    <el-icon><ArrowRight /></el-icon> 继续写
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </div>
        </div>

        <!-- 用户消息：还是原来那个单气泡 -->
        <div v-else class="chat-msg__content">
          <div class="chat-msg__text">{{ displayText(msg.content) }}</div>
        </div>
      </div>
      </template>

      <div v-if="busy" class="chat-msg chat-msg--assistant">
        <div class="chat-msg__content">
          <!-- 批次 3b：回答正文边生成边显示。写清"完成后会核对"——
               这段是**生成中**的临时展示，最终答案仍会过护栏再定型。 -->
          <div v-if="liveAnswer" class="ans-live">
            <div class="ans-live__label">正在生成，完成后会核对</div>
            <div class="ans-live__text">{{ liveAnswer }}</div>
          </div>
          <div class="typing-indicator" role="status" aria-live="polite">
            <span class="typing-indicator__text">{{ waiting.text }}</span>
            <span class="typing-indicator__dots" aria-hidden="true">
              <span></span><span></span><span></span>
            </span>
          </div>
        </div>
      </div>

      <!-- 滚离底部时回到最新：对话永远"停在最新的位置"，但用户往上翻读历史时
           不被新消息拽走 —— 给一枚可点的「最新」浮标，想看最新点一下就到。 -->
      <button v-if="!atBottom && messages.length" class="chat-jump-latest" @click="scrollToBottom()">
        <el-icon><ArrowDown /></el-icon> 最新
      </button>
</template>

<script setup>
import AiEvidencePanel from './AiEvidencePanel.vue'
import AiAnswerChart from './AiAnswerChart.vue'
import { syncSignal } from '../../apps/cadre/syncStatusSignal'

/** A-1：ISO 时间 → HH:MM（数据截至的轻量展示，不引入完整格式化）。 */
function shortClock(iso) {
  const d = new Date(String(iso || ''))
  if (Number.isNaN(d.getTime())) return ''
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 消息列表（从 AiChatPanel 抽出的多轮渲染区，含忙态占位与「最新」浮标）。
 *
 * 只负责把消息画出来：
 *  · 纯数据走 props（messages / busy / liveAnswer / atBottom / searching /
 *    searchQuery / waiting），组件不持有、也不复制任何状态；
 *  · 模板用到的全部 helper/action 由父组件装进 ctx 传下来，这里摊开成本地
 *    名字 —— 模板与抽出来之前**逐字一致**，调用时仍回到父组件的状态
 *    （证据展开、滚动容器、路由/store、演示打码都还住在 AiChatPanel 里）。
 * 状态变化怎么传回来：这些函数读的是父组件的 ref/reactive，本组件的渲染
 * effect 会跟着它们建立依赖，所以父组件状态一变，这里照常重渲染。
 *
 * 其中「证据与执行过程」折叠面板（ans-evidence 块，依据/执行过程/相关页面
 * 三节）进一步抽到了 AiEvidencePanel（props 只有 msg/ctx，ctx 原样下传）；
 * 本组件只留小三角入口（ans-disclosure）与展开状态。
 */
const props = defineProps({
  messages: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
  liveAnswer: { type: String, default: '' },
  atBottom: { type: Boolean, default: true },
  searching: { type: Boolean, default: false },
  searchQuery: { type: String, default: '' },
  waiting: { type: Object, default: () => ({ text: '' }) },
  ctx: { type: Object, required: true }
})

// ctx 里的帮手摊开成本地名字（模板逐字不动）
const {
  isHit, isTurnStart, isEvidenceOpen, toggleEvidence, hasEvidence,
  panelRefs, refKey, goStudent,
  shownLines, richSegments, displayText, displayCards,
  hasDetail, showCardTitle, bubbleNote,
  writeCardStatus, writeStatusText, writePending,
  confirmProposal, cancelProposal, rollbackProposal,
  importCardStatus, importStatusText, importPending,
  refineImport, confirmImport, cancelImport, rollbackImport,
  nextStepsOf, followUpQuestion, runNextStep,
  hasAnswerMenu, rollbackable, copyAnswer, onToolCommand,
  retryMessage, draftRetry, scrollToBottom,
  readingMessage, dataWideMessage
} = props.ctx
</script>

<style scoped>
/* 搜索命中：气泡描边（accent 色）、未命中压暗 —— 一眼看出"结果在哪" */
.chat-msg--muted { opacity: 0.32; }
/* 滚离底部的「最新」浮标：sticky 在消息区底部，不跟着内容滚走 */
.chat-jump-latest {
  position: sticky; bottom: 12px; align-self: center; z-index: 5;
  display: inline-flex; align-items: center; gap: 4px;
  padding: 5px 12px; border-radius: 999px;
  border: 1px solid var(--line-2, #ddd);
  background: color-mix(in srgb, var(--card) 94%, transparent);
  color: var(--accent-ink, #2563eb); font-size: 12px;
  cursor: pointer; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
  transition: transform 0.2s var(--ease);
}
.chat-jump-latest:hover { transform: translateY(-1px); }
.chat-msg { display: flex; animation: chat-msg-in 0.3s var(--ease) both; }
@keyframes chat-msg-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
.chat-msg--user { justify-content: flex-end; }
.chat-msg--assistant { justify-content: flex-start; }
/* 抽屉窄，最大宽度放到 88% —— 80% 在 420px 的抽屉里会把每条结论折成七八行 */
.chat-msg__content { max-width: 88%; min-width: 0; }
.ai-panel--compact .chat-msg__content { max-width: 86%; }
.chat-msg__text { padding: 10px 14px; border-radius: 12px; font-size: 14px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: break-word; }
.ai-panel--compact .chat-msg__text { padding: 8px 12px; font-size: 14px; line-height: 1.7; }
.chat-msg--user .chat-msg__text {
  background: var(--chat-user-bg);
  color: var(--chat-user-text);
  border: 1px solid var(--chat-user-line);
  border-radius: 14px;
  border-bottom-right-radius: 6px;
}
.chat-msg--assistant .chat-msg__text { padding: 0; background: transparent; color: var(--text-1); }
/* 助手回答直接铺在会话背景上：不再套气泡。保留少量纵向留白，
   让正文、卡片和回答操作仍属于同一轮回答。 */
.chat-msg__bubble {
  position: relative;
  padding: 0 0 28px;
  background: transparent;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}
.ai-panel--compact .chat-msg__bubble {
  padding: 10px 12px 26px;
  border-radius: 0;
}
/* 搜索命中：气泡描边（accent 色）。**必须放在 .chat-msg__content 原规则之后** ——
   aiLayout.test.js 抓的是文件里第一条 `.chat-msg__content {` 规则块，插在它前面
   会把那条"正文限宽只有一处"的守卫带偏。 */
.chat-msg--hit .chat-msg__content {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
  border-radius: 12px;
}
/* —— 结论正文的三档（批次八）——
   改之前整段是一个 `white-space: pre-wrap` 的大块：标题、数字、说明、括注
   全是同一个 14px/同一个字色，用户说的"重点不突出、逻辑不清晰"就是这个。
   现在按行分档：
     · .ans-lead  第 0 行，这一段的标题 —— 16px / 字重 600 / 最深的字色
     · .ans-line  其余明细行 —— 14px / 次一档的字色
     · .ans-num   行内**独立**的数字 —— 600 重、强调色、等宽数位
   字号只用 15/14 两档（不再往上堆），层级靠**字重 + 字色 + 数字强调**拉出来：
   一屏里有五六个不同字号时，人只会觉得乱。
   紧凑模式（右下角抽屉）正文 14px，标题 16px，保持同一套层级。 */
/* —— 正文层级（本轮强化：结论 → 依据，视觉上分两档）——
   结论（第 0 行）：16px/600，配一条渐变强调边，一眼是"这句话是答案"。
   依据（其余行）：14px，左侧细竖线串成列表 —— 多行依据不再是一坨平铺文字，
   每一条都看得见边界。字号只用 16/14 两档，层级靠字重、字色、竖线与数字拉。 */
.ans-lead {
  font-size: 14px; font-weight: 400; color: var(--text-1);
  line-height: 1.7;
}
.ans-line {
  font-size: 14px; color: var(--text-2); line-height: 1.7;
}
.ans-lead + .ans-line { margin-top: 6px; }
.ans-line + .ans-line { margin-top: 6px; }
/* 依据行的"列表感"：左侧细竖线（只挂在权威结论块里 —— 润色块本身有虚线边线，
   再叠一根竖线就乱了）。 */
/* 强调数字而不是整句话变重：一句里变重的字一多，就等于没有重点 */
.ans-num {
  font-style: normal; font-weight: 700; color: var(--accent-ink);
  font-variant-numeric: tabular-nums;
}
.ai-panel--compact .ans-lead { font-size: 14px; font-weight: 400; line-height: 1.7; }
.ai-panel--compact .ans-line { font-size: 14px; line-height: 1.7; }
/* —— 分组小标题（批次八）——
   「明细」「相关页面」这类**分组名**。11px + 第三档字色 + 一点点字距：
   它要能一眼看出"以下是一组"，又不能比正文响 —— 它是路牌，不是内容。
   上下留白一律交给所在容器（.ans-cards 的 gap / .ans-refs 的 align-self），
   自己不写 margin —— 同一枚标签在纵向排与横向排里各写一遍 margin，
   就是两处迟早对不上的样式。 */
.ans-sec {
  font-size: 12px; font-weight: 500; color: var(--text-3);
  letter-spacing: 0.04em;
}
/* —— 回答块：整条回答已经有气泡底（批次 6），权威结论不再叠第二层底色 —— */
.ans-block {
  margin-bottom: 8px;
  animation: ans-reveal 220ms var(--ease) both;
}
.ans-block:nth-child(2) { animation-delay: 40ms; }
.ans-block:nth-child(3) { animation-delay: 80ms; }
@keyframes ans-reveal {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}
@media (prefers-reduced-motion: reduce) {
  .ans-block { animation: none; }
}
.ans-block--authority .chat-msg__text {
  border-radius: 0;
  background: transparent;
  padding: 0;
}
.ans-label {
  display: flex; align-items: center; gap: 4px; margin-bottom: 4px;
  font-size: 12px; font-weight: 600; color: var(--text-3);
}
.ans-block--authority .ans-label { color: var(--accent); }
.ans-label__hint { font-weight: 400; color: var(--text-mute); }
/* —— 润色块：降一档的字色 + 灰底，与上面权威结论的淡蓝底区分开。
     刻意做弱，是因为模型对并列句的改写校验拦不住（见模板顶部那段）——
     两块并排给人对照时，先看的必须是有数字那份。 —— */

/* AI 比对徽标（模块 A）：小号胶囊，放结论标签同一行，不另起一行占地方 */
.ans-badge {
  margin-left: 2px; padding: 0 7px; border-radius: 999px;
  font-size: 12px; font-weight: 500; line-height: 18px;
}
/* 四条来源徽标的样式（--plan/--query/--agent/--rule）随徽标一起删掉了：
   没有元素再用它们。留着只会让人以为"这一版还在标来源"。 */
.ans-badge--fixed { color: var(--warn-ink); background: var(--warn-soft); }
.ans-badge--gap { color: var(--accent-ink); background: var(--accent-soft); }
.ans-badge--unknown { color: var(--text-3); background: var(--card-2); }
.chat-msg__note {
  display: inline-flex; align-items: center; gap: 4px; margin-top: 6px;
  font-size: 12px; color: var(--text-3); line-height: 1.5;
}
/* 没润色的具名原因（"本次数字校验没过"之类）。它紧跟在一个 margin-bottom: 8px
   的块后面，默认那 6px 会撑出一段没来由的空白；中性色是对的 ——
   它说的是"这次没轮到润色"，不是这条答案有错。 */
.chat-msg__note.ans-narration-note { margin-top: 2px; }
/* 失败原因：一条安静的事实说明，不是第二张错误卡。 */
.ans-failure {
  display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px;
  margin-top: 8px; padding-top: 7px; border-top: 1px dashed var(--line);
  font-size: 12px; color: var(--text-3); line-height: 1.55;
}
.ans-failure--compact {
  justify-content: flex-end;
  margin-top: 4px;
  padding-top: 0;
  border-top: 0;
}
.ans-retry-icon {
  display: inline-grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--text-3);
  font-size: 15px;
  cursor: pointer;
  transition: color var(--dur-fast) var(--ease), background var(--dur-fast) var(--ease);
}
.ans-retry-icon:hover:not(:disabled) {
  color: var(--text-1);
  background: var(--card-2);
}
.ans-retry-icon:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.ans-retry-icon:disabled { cursor: default; opacity: .45; }
.ans-failure .el-icon { align-self: center; color: var(--warn-ink, var(--text-3)); }
.ans-failure__title { font-weight: 400; color: var(--text-2); }
.ans-failure__detail { color: var(--text-3); }
.ans-failure__action { color: var(--text-2); }
.chat-turn-time {
  align-self: center;
  padding: 2px 0 6px;
  font-size: 12px;
  color: var(--text-mute);
  font-variant-numeric: tabular-nums;
}
/* —— 结构化卡片（3c-2）：权威结论块里的"另一张摆法" ——
   配色沿用 --accent / --card-2 一套，不引入新色：卡片不是新的一层信息，
   是同一批数字的另一个视图，长得像"另一种数据源"反而是误导。 */
.ans-cards { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
/* 数据卡片：玻璃拟态 + 渐变描边（与工作台大屏同一套视觉语言） */
.ans-card {
  padding: 10px 0;
  border-radius: 0;
  border: 0;
  border-top: 1px solid var(--line);
  background: transparent;
  box-shadow: none;
}
/* 卡片头一行：标题 + 度量名。用 flex 而不是各自成行 —— 度量名是个短词
   （「加权平均分」），独占一行会让每张卡高出十几像素，一屏少看一条回答。 */
.ans-card__head {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px;
  margin-bottom: 6px;
}
.ans-card__title {
  font-size: 12px; font-weight: 600; color: var(--text-2);
  overflow-wrap: break-word;
}
/* 度量名（「加权平均分」「本月出勤率」）。**它不跟着标题一起藏** ——
   正文里那几行之所以允许被抑制，前提就是卡片把度量名也画出来了
   （见 answerLayout 的 coveredByRow），藏掉它就是让界面对不上自己的话。
   多意图时三张卡标题逐字相同，这一枚小字是唯一分得开它们的东西。 */
.ans-card__metric {
  padding: 0 6px; border-radius: 999px; font-size: 12px; line-height: 16px;
  color: var(--text-3); background: var(--bg-sunken, rgba(0,0,0,.03));
  border: 1px solid var(--line, #eee);
}
/* 榜 / 分组 / 两侧：名字 + 横条 + 数。
   用 grid 而不是"每行各自 flex"：三列的宽度由容器**一次算定**，于是每一行的
   轨道一样长。每行各自 flex 时名字列取自身宽度，轨道长度就跟着名字长短变 ——
   探针量到的实况是同一张卡里轨道从 220px 到 160px，
   于是"78.4 分"（220 的 98%）的柱子比"80.2 分"（172 的 100%）还长。
   数字全对，图在说谎。
   名次列（--rank）由 `barClass` 按卡片加上：只有排名卡片有这一列，
   它占的是最左边那个窄格，加上之后名字列相应收窄。 */
.ans-card__bars {
  display: grid; grid-template-columns: minmax(0, 34%) minmax(40px, 1fr) auto;
  gap: 4px 8px; align-items: center;
}
.ans-card__bars--rank {
  grid-template-columns: auto minmax(0, 28%) minmax(40px, 1fr) auto;
}
/* 行容器本身不产生盒子，几个 span 直接当 grid 的格子 */
.ans-card__row { display: contents; }
/* 名次列：「1」「2」这类序号。它**必须画出来** —— 正文里那个行首序号
   （`1. 张伟 88.5 分`）正是靠它才敢省掉（见 answerLayout 的 coveredByRow）。 */
.ans-card__rank {
  justify-self: end; font-size: 12px; color: var(--text-3);
  font-variant-numeric: tabular-nums;
}
/* 名字格：主行是姓名，底下可以再挂一行样本量。两行同属一格，
   于是 grid 里它仍只是一列 —— 轨道不会因为多了一行而变位置。 */
.ans-card__label { display: flex; flex-direction: column; min-width: 0; }
.ans-card__name {
  font-size: 12px; color: var(--text-2); min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
/* 样本量（「3 个班」「2 条」）。比名字再淡一档：它是"这个数是怎么算出来的"
   里的分母，读者第二眼才需要它。同样不许藏 —— 正文那一行的抑制依据里有它。 */
.ans-card__meta { font-size: 12px; color: var(--text-mute); white-space: nowrap; }
/* 轨道用 --line-strong：它要说明的是"满格到这里"，看不见就白画 ——
   第一版用的 --line-2 量出来是 #f0f0f0 铺在 #fafafa 的卡上（深色下
   0.05 铺在 0.06 上），两个主题里轨道和卡面几乎同色，
   于是"30 条 / 42 条"只剩两根悬空的线，看不出满格在哪。
   高度 8px → 6px（批次八）：柱子的**数**才是要看的，轨道只是刻度尺；
   8px 的实心条在 12px 的名字旁边太抢眼，卡里最响的应该是数字。 */
.ans-card__track {
  flex: 1 1 auto; height: 6px; min-width: 40px;
  background: var(--line-strong); border-radius: 3px; overflow: hidden;
}
.ans-card__fill {
  display: block; height: 100%; border-radius: 3px;
  background: var(--accent); transition: width 0.25s var(--ease, ease);
}
/* 数字列取最宽那串的宽度并右对齐：数字串长短不一也会让轨道差几个像素
   （tabular-nums 只保证数字等宽，"80 分"仍比"78.4 分"短两个字符）。
   **这是卡片里最重的一档**（14px / 700 / --text-1）：柱子画的正是它，
   之前它 12px 且用的是 --text-2，比旁边的姓名还淡 —— 用户说的
   "重点不突出"，在卡片里就是这一处。 */
.ans-card__num {
  justify-self: end; font-size: 14px; font-weight: 700; color: var(--text-1);
  font-variant-numeric: tabular-nums; white-space: nowrap;
}
/* 趋势：一排竖柱 + 底下的轴标签。柱子高度按各自的值算，空桶就是 0 高 */
.ans-card__cols {
  display: flex; align-items: flex-end; gap: 4px;
  height: 62px; padding-bottom: 14px; border-bottom: 1px solid var(--line, #eee);
}
.ans-card__col {
  flex: 1 1 0; min-width: 0; height: 100%;
  display: flex; flex-direction: column; justify-content: flex-end; align-items: center;
  gap: 3px; position: relative;
}
.ans-card__colbar {
  width: 100%; max-width: 22px; border-radius: 3px 3px 0 0;
  background: var(--accent); transition: height 0.25s var(--ease, ease);
}
.ans-card__collabel {
  position: absolute; bottom: -14px; font-size: 12px; color: var(--text-3);
  white-space: nowrap;
}
.ans-card__delta {
  margin-top: 8px; padding-top: 6px; border-top: 1px dashed var(--line, #eee);
  font-size: 12px; color: var(--text-2); overflow-wrap: break-word;
}
.ans-card__note { margin-top: 4px; font-size: 12px; color: var(--text-mute); }
/* 模块导出的完整 CSV 在气泡里只留一行说明（正文里那份 CSV 一行都不进 DOM） */
.ans-card__csv { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
.ans-card__csv-rows {
  font-size: 12px; font-weight: 600; color: var(--text-1);
  font-variant-numeric: tabular-nums;
}
.ans-card__csv-hint { font-size: 12px; color: var(--text-mute); }
/* 回答周边：复制与“更多”共用一个极轻的动作簇。
   相关页面、报告、回滚、重试、继续写都进入菜单，正文外侧不再另起一排工具栏。 */
.ans-actions {
  position: absolute; right: 8px; bottom: 2px;
  display: inline-flex; align-items: center; gap: 1px;
  opacity: 0; transition: opacity .15s ease;
}
.chat-msg__bubble:hover .ans-actions,
.ans-actions:focus-within { opacity: 1; }
.ans-actions__btn {
  width: 20px; height: 20px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: 0; border-radius: 6px; background: transparent;
  color: var(--text-mute); font-size: 14px; cursor: pointer;
  transition: background .15s ease, color .15s ease;
}
.ans-actions__btn:hover { background: var(--accent-soft); color: var(--accent); }
.ans-actions__btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
@media (hover: none) { .ans-actions { opacity: .58; } }
/* 批次一 1B：正文里的姓名。**下划线要一直有**，不能只在 hover 时出现 ——
   正文里混着"成绩""谈话"这些普通词，只在悬停时才显形的链接等于没有提示，
   用户不会一边读一边扫鼠标。颜色用 accent，和结论正文区分开但不抢眼。 */
.name-link {
  color: var(--accent);
  text-decoration: underline;
  text-decoration-style: dotted;
  text-underline-offset: 2px;
  cursor: pointer;
}
.name-link:hover { text-decoration-style: solid; }
/* AI 写提案确认卡：确认/取消只在这张卡上发生，样式突出"这一步还没落库"。
   底色用 accent-soft 而不是 card-2 —— 它是会话里唯一"等你点头"的东西，
   和普通气泡、兜底块要一眼分得开。状态变绿/变灰后整卡弱化，只剩记录作用。 */
.write-card {
  margin-top: 8px; padding: 10px 12px; border-radius: var(--r-sm);
  background: var(--accent-soft); border: 1px solid var(--accent-line);
  transition: opacity 0.2s var(--ease);
}
.write-card--done,
.write-card--cancelled,
.write-card--rolledback,
.write-card--invalid,
.write-card--failed,
.write-card--expired {
  background: var(--card-2, #fafafa); border-color: var(--line, #eee); opacity: 0.85;
}
.write-card__head {
  display: flex; align-items: center; gap: 6px;
  font-size: 12px; font-weight: 600; color: var(--text-1); margin-bottom: 6px;
}
.write-card__head .el-icon { color: var(--accent); }
.write-card__meta {
  display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px;
  margin: 6px 0 8px; font-size: 12px; color: var(--text-3);
}
.write-card__risk { color: var(--warn-ink); }
.write-card__badge {
  margin-left: auto; padding: 1px 8px; border-radius: 999px;
  font-size: 12px; font-weight: 500; color: var(--accent);
  background: var(--accent-line);
}
.write-card--done .write-card__badge { color: var(--success-ink); background: var(--ok-soft, #f6ffed); }
.write-card--cancelled .write-card__badge,
.write-card--expired .write-card__badge { color: var(--text-mute); background: var(--line, #eee); }
.write-card__rows { display: flex; flex-direction: column; gap: 3px; margin-bottom: 8px; }
.write-card__row { display: flex; align-items: center; gap: 8px; font-size: 12px; line-height: 1.5; }
.write-card__field { flex: 0 0 72px; color: var(--text-3); }
.write-card__old { color: var(--text-mute); text-decoration: line-through; word-break: break-all; }
.write-card__old:empty { display: none; }
.write-card__arrow { color: var(--text-mute); }
.write-card__new { color: var(--text-1); font-weight: 600; word-break: break-all; }
.write-card__actions { display: flex; gap: 8px; }
/* AI 文件导入卡：关键信息确认、预览统计、失败条目与原因 */
.file-import-card .write-card__field { flex: 0 0 84px; }
.file-import__stats {
  display: flex; flex-wrap: wrap; gap: 6px; margin: 2px 0 8px;
}
.file-import__stat {
  font-size: 12px; padding: 1px 7px; border-radius: 999px;
  background: var(--card-2, #fafafa); color: var(--text-3);
}
.file-import__stat--ok { color: var(--success-ink, #2f7d32); background: var(--ok-soft, #f6ffed); }
.file-import__stat--warn { color: var(--warn-ink, #ad6800); background: var(--warn-soft, #fff7e6); }
.file-import__questions { display: flex; flex-direction: column; gap: 8px; margin: 8px 0 4px; }
.file-import__question { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--text-2); }
.file-import__question label { font-weight: 500; }
.file-import__question .el-select,
.file-import__question .el-input { width: 100%; }
.file-import__section-title { font-size: 12px; font-weight: 600; color: var(--text-2); margin: 6px 0 4px; }
.file-import__failures ul,
.file-import__warnings ul {
  margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 2px;
  font-size: 12px; color: var(--text-3); line-height: 1.5;
}
.file-import__failures li,
.file-import__warnings li { word-break: break-all; }
.file-import__more { font-size: 12px; color: var(--text-mute); }
.file-import__more-details summary { font-size: 12px; color: var(--accent-ink); cursor: pointer; margin-top: 2px; }
.file-import__error { font-size: 12px; color: var(--danger, #c45656); margin: 6px 0; }
/* 自然追问：只留一行淡字，像人在问，不像系统在推荐。 */
.ans-followup { margin-top: 10px; padding-right: 52px; }
.ans-followup__link {
  padding: 0; border: 0; background: transparent; cursor: pointer;
  color: var(--accent-ink); font: inherit; font-size: 13px; text-align: left;
}
.ans-followup__link:hover { text-decoration: underline; }
.ans-followup__link:disabled { opacity: .55; cursor: default; text-decoration: none; }
/* 回答上方只留一个小三角；依据和执行过程默认收起，点开就在回答内展开。 */
.ans-bubble__meta {
  display: flex; align-items: center; justify-content: flex-end;
  gap: 6px; min-height: 18px; margin-bottom: 4px;
}
.ans-bubble__meta-spacer { flex: 1; }
.ans-disclosure {
  flex: none;
  width: 18px; height: 18px; padding: 0;
  display: inline-grid; place-items: center;
  border: 0; border-radius: 5px; background: transparent;
  color: var(--text-mute); cursor: pointer;
}
.ans-disclosure:hover { color: var(--accent); background: var(--accent-soft); }
.ans-disclosure:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.ans-disclosure__glyph {
  display: inline-block;
  font-size: 12px;
  line-height: 1;
  transform: rotate(0deg);
  transition: transform .15s ease;
}
.ans-disclosure__glyph.is-open { transform: rotate(180deg); }
/* 答不上来时的档位提示（批次 4）。原来是一个虚线主色底的"按钮块"，
   压迫感太强；现在压成气泡底部一行淡字 + 一个小链接，像"顺带提一句"。 */
.ans-tier-hint {
  display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px;
  margin-top: 8px;
}
.ans-tier-hint__note { font-size: 12px; color: var(--text-mute); line-height: 1.5; }
.ans-tier-hint__link { font-size: 12px; }
/* 纯 CSS keyframes 是不尊重 prefers-reduced-motion 的（typewriter.js 里那套尊重）。
   这一处只在"等第一层答案"的极短窗口内出现，保留动画，
   但补上媒体查询，让系统设了"减少动态效果"的用户看到的是一句静态文案。 */
/* 这个指示器原来靠 .chat-msg__text 拿到气泡底色，现在助手气泡改成了 .ans-block，
   底色得自己带 —— 否则等待第一层答案的那两秒里，屏幕上只有三个点悬在空中。 */
.typing-indicator {
  display: flex; align-items: center; gap: 10px; padding: 14px 18px;
  border-radius: 12px; border-bottom-left-radius: 4px;
  background: var(--card-2, #fafafa);
}
.typing-indicator__text { font-size: 14px; color: var(--text-2); }
.typing-indicator__dots { display: flex; gap: 4px; flex: 0 0 auto; }
.typing-indicator__dots span { width: 6px; height: 6px; border-radius: 50%; background: var(--text-mute); animation: typing 1.4s infinite; }
.typing-indicator__dots span:nth-child(2) { animation-delay: 0.2s; }
.typing-indicator__dots span:nth-child(3) { animation-delay: 0.4s; }
@keyframes typing { 0%, 60%, 100% { transform: translateY(0); } 30% { transform: translateY(-6px); } }
@media (prefers-reduced-motion: reduce) {
  .typing-indicator__dots span { animation: none; opacity: 0.6; }
  .chat-msg, .ans-spin { animation: none !important; }
  .ans-disclosure__glyph, .ans-actions, .ans-card__fill, .ans-card__colbar { transition: none !important; }
}
/* ② 助手消息：去卡片化 —— 无底、无框、无影，就是一段文字 */
.chat-msg--assistant .chat-msg__content {
  background: transparent;
  border: 0;
  box-shadow: none;
  padding: 0;
  border-radius: 0;
  line-height: var(--lh-body, 1.66);
}

.chat-msg--assistant .chat-msg__content { max-width: min(1040px, 92%); }

.chat-msg--assistant .chat-msg__content--data {
  max-width: 100%;
}

.chat-msg--user .chat-msg__content {
  max-width: 70%;
}
/* 短回答直接排在背景上，不套面板。 */
.chat-msg--assistant .chat-msg__content:not(.chat-msg__content--reading) .chat-msg__bubble {
  background: transparent;
  border: 0;
  box-shadow: none;
  padding: 14px 0 30px;
  border-radius: 0;
}
/* 长回答同样直接排在面板上：无背景、无边框、无阴影。 */
.chat-msg--assistant .chat-msg__content--reading .chat-msg__bubble {
  position: relative;
  background: transparent;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
  padding: 14px 0 30px;
}
.chat-msg--assistant .chat-msg__content--reading .ans-cards,
.chat-msg--assistant .chat-msg__content--data .ans-cards {
  margin-top: 10px;
}
/* 用户消息：低饱和品牌底 + 单层磨砂；不再使用主色实底。 */
.chat-msg--user .chat-msg__text {
  background: var(--chat-user-glass-bg);
  color: var(--chat-user-text);
  border: 1px solid var(--chat-user-glass-line);
  -webkit-backdrop-filter: var(--chat-glass-blur);
  backdrop-filter: var(--chat-glass-blur);
  box-shadow: none;
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .chat-msg--user .chat-msg__text {
    background: var(--card-2);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}
.ai-panel--compact .chat-msg--assistant .chat-msg__content,
.ai-panel--compact .chat-msg--assistant .chat-msg__content--data,
.ai-panel--compact .chat-msg--user .chat-msg__content {
  max-width: 100%;
}
/* ③ 助手正文：提要一行略大，明细松行高（中文 1.75 比 1.5 好读得多） */
.ans-block { border-radius: var(--r-md, 12px); }
.ans-block--authority {
  background: transparent;
  border: 0;
  box-shadow: none;
  padding: 0;
}
.ans-block--authority .chat-msg__text { max-width: 700px; font-size: 15px; line-height: 1.75; }
.ans-block--authority .ans-lead { font-size: 14px; font-weight: 400; line-height: 1.7; }
/* ⑦ 折叠的原结论：一条安静的细线，别做成第二张卡 */
.ans-original { margin-top: 10px; }
.ans-original > summary {
  cursor: pointer;
  font-size: 14px;
  color: var(--text-3, #888);
  padding: 2px 0;
  list-style: none;
}
.ans-original > summary::before { content: '▸ '; }
.ans-original[open] > summary::before { content: '▾ '; }
.ans-original__body { margin-top: 6px; color: var(--text-2, #555); }
/* 批次 3b：回答正文流式 —— 生成中的临时块，做完核对后由最终气泡接替。 */
.ans-live {
  margin: 0 0 8px;
  padding: 10px 12px;
  border-radius: var(--r-sm, 8px);
  background: var(--card-2, #fafafa);
  border: 1px dashed var(--line, #e5e5e5);
}
.ans-live__label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-mute);
  margin-bottom: 4px;
}
.ans-live__text {
  font-size: 14px;
  line-height: 1.65;
  color: var(--text-2);
  white-space: pre-wrap;
  overflow-wrap: break-word;
  max-height: 220px;
  overflow-y: auto;
}
</style>
