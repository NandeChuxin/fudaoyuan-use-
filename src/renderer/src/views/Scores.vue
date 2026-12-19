/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<template>
  <div class="scores-view">
    <PageHeader title="成绩管理" />
    <ListToolbar>
      <template #filters>
        <FilterBar :chips="scoreFilterChips" :summary="scoreFilterSummary" @remove="removeScoreFilter" @clear="clearScoreFilters">
        <el-select v-if="ui.activeTab === 'academic'" v-model="ui.filterSemester" placeholder="选择学期" aria-label="选择学期" size="small" style="width: 240px">
          <el-option label="总成绩（全部学期）" value="" />
          <el-option v-for="t in semesterList" :key="t" :label="t" :value="t" />
        </el-select>
        <el-select v-if="ui.activeTab === 'academic' && view === 'major'" v-model="academicMajor" placeholder="选择专业" aria-label="选择专业" size="small" style="width: 200px">
          <el-option v-for="m in majorList" :key="m" :label="m" :value="m" />
        </el-select>
        <el-select v-if="ui.activeTab === 'zongce'" v-model="zongceCardTerm" placeholder="选择学期" aria-label="选择学期" size="small" style="width: 220px">
          <el-option label="总成绩（全部学期）" value="" />
          <el-option v-for="t in zongceTermList" :key="t" :label="t" :value="t" />
        </el-select>
        <el-select v-if="ui.activeTab === 'zongce' && view === 'major'" v-model="zongceMajor" placeholder="选择专业" aria-label="选择专业" size="small" style="width: 200px">
          <el-option v-for="m in majorList" :key="m" :label="m" :value="m" />
        </el-select>
        <el-select v-if="ui.activeTab === 'gpa'" v-model="gpaSemester" placeholder="选择学期" aria-label="选择学期" size="small" style="width: 240px">
          <el-option label="总成绩（全部学期）" value="" />
          <el-option v-for="t in semesterList" :key="t" :label="t" :value="t" />
        </el-select>
        <el-select v-if="ui.activeTab === 'gpa' && view === 'major'" v-model="gpaMajor" placeholder="选择专业" aria-label="选择专业" size="small" style="width: 200px">
          <el-option v-for="m in majorList" :key="m" :label="m" :value="m" />
        </el-select>
          <template #presets>
            <FilterPresets scope="scores" :ui="ui" :keys="['activeTab', 'filterSemester', 'filterExam']" />
          </template>
        </FilterBar>
      </template>
      <template #actions>
        <el-button v-if="ui.activeTab === 'academic'" type="primary" @click="openAddScore">
          <el-icon><Plus /></el-icon> 录入成绩
        </el-button>
        <el-button v-else-if="ui.activeTab === 'zongce'" type="primary" @click="openAddZongce">
          <el-icon><Plus /></el-icon> 录入综测
        </el-button>
        <span v-if="ui.activeTab === 'academic'" v-show="false"><ImportAction ref="scoresImportRef" collection="scores" @done="onImported" /></span>
        <el-radio-group v-if="singleClass" v-model="ui.scope" size="small" style="margin-right: 8px">
          <el-radio-button value="class">本班</el-radio-button>
          <el-radio-button value="major">专业视图</el-radio-button>
        </el-radio-group>
        <span v-if="ui.activeTab === 'zongce'" v-show="false"><ImportAction ref="zongceImportRef" collection="zongce" @done="onImported" /></span>
        <el-dropdown v-if="ui.activeTab === 'academic'" trigger="click" @command="onHeaderMore">
          <el-button>更多 <el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="import">批量导入成绩</el-dropdown-item>
              <el-dropdown-item command="export"><el-icon><Download /></el-icon> 导出成绩</el-dropdown-item>
              <el-dropdown-item command="template">下载导入模板</el-dropdown-item>
              <el-dropdown-item divided command="exam">新建考试</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-dropdown v-else-if="ui.activeTab === 'zongce'" trigger="click" @command="onHeaderMore">
          <el-button>更多 <el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="zongce-import">批量导入综测</el-dropdown-item>
              <el-dropdown-item command="zongce-template">下载综测模板</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </template>
    </ListToolbar>

    <el-tabs v-model="ui.activeTab" class="score-tabs">
      <!-- 学业成绩 -->
      <el-tab-pane label="学业成绩" name="academic">
        <div class="score-master" :class="{ 'is-single': !canPickClass }">
          <ScoreClassNav
            v-if="canPickClass"
            :items="academicNavItems"
            :selected-class="classDrawerName"
            :major-active="view === 'major'"
            @select-class="selectScoreClass"
            @select-major="selectMajorRanking"
          />
          <section class="score-master__panel">
            <template v-if="view === 'class'">
              <div class="score-panel-head">
                <div>
                  <h3>{{ classDrawerName || '班级排名' }}</h3>
                      <p>
        {{ ui.filterSemester || '全部学期' }} · 按加权平均分排序
        <el-tooltip content="加权平均分 = 每门课最新成绩 × 学分之和 ÷ 学分之和" placement="top">
          <el-icon :size="12" class="score-tip-icon"><QuestionFilled /></el-icon>
        </el-tooltip>
      </p>
                </div>
              </div>
              <div v-if="classAcademicStats.count" class="score-stats">
                <div class="score-stat"><span class="score-stat__value score-stat__value--fail">{{ classAcademicStats.failTimes }}</span><span class="score-stat__label">人次不及格</span></div>
                <div class="score-stat"><span class="score-stat__value">{{ classAcademicStats.avgScore }}</span><span class="score-stat__label">加权平均分</span></div>
                <div class="score-stat"><span class="score-stat__value">{{ pct(classAcademicStats.passRate) }}</span><span class="score-stat__label">及格率</span></div>
              </div>
              <el-card shadow="never">
                <el-table v-if="classAcademicRanks.length" :data="classAcademicRanks" stripe style="width: 100%" :max-height="scoreRankMaxHeight" row-class-name="clickable-row" @row-click="openScoreDetail">
                  <el-table-column label="排名" width="70">
                    <template #default="{ row }"><span class="rank-badge" :class="{ 'rank-badge--top': row.rank <= 3 }">{{ row.rank }}</span></template>
                  </el-table-column>
                  <el-table-column label="学生" min-width="180">
                    <template #default="{ row }"><AvatarChip :name="row.name" :gender="store.genderOf(row.name)" size="small" /></template>
                  </el-table-column>
                  <el-table-column width="110" sortable prop="avg">
                    <!-- U-13：加权平均分的口径写在脸上，避免"这个分怎么算的"反复被问 -->
                    <template #header>
                      <el-tooltip content="按学分加权：每门课取最新一次成绩，权重为该课学分" placement="top">
                        <span class="th-with-tip">加权平均分 <el-icon :size="12"><QuestionFilled /></el-icon></span>
                      </el-tooltip>
                    </template>
                    <template #default="{ row }"><b>{{ row.avg }}</b></template>
                  </el-table-column>
                  <el-table-column label="不及格科目" width="110">
                    <template #default="{ row }">
                      <span v-if="row.failCount" class="fail-tag">{{ row.failCount }} 门</span>
                      <span v-else class="ok-text">无</span>
                    </template>
                  </el-table-column>
                  <el-table-column label="各科成绩" width="90" align="right">
                    <template #default><span class="detail-link">查看 →</span></template>
                  </el-table-column>
                </el-table>
                <EmptyState v-else icon="DataLine" title="该班暂无学业成绩">
                  <template #action>
                    <el-button size="small" type="primary" plain @click="goImportScores">导入学业成绩</el-button>
                  </template>
                </EmptyState>
              </el-card>
            </template>

            <template v-else>
              <!-- Q-5：班委端专业视图——跨班专业成绩池 + 本班成绩，同专业排名 -->
              <template v-if="singleClass">
                <div class="score-panel-head">
                  <div>
                    <h3>专业视图 · 同专业排名</h3>
                    <p>{{ currentMajorLabel || '专业未填（按全部池内数据）' }} · {{ ui.filterSemester || '全部学期' }}</p>
                  </div>
                </div>
                <el-alert
                  type="info"
                  :closable="false"
                  show-icon
                  title="专业成绩仅用于同专业对比，不进入班级统计、不参与班内同步"
                  class="score-major-note"
                />
                <el-card shadow="never">
                  <el-table v-if="cadMajorRows.length" :data="cadMajorRows" stripe style="width: 100%" :max-height="scoreRankMaxHeight">
                    <el-table-column label="排名" width="70">
                      <template #default="{ row }"><span class="rank-badge" :class="{ 'rank-badge--top': row.rank <= 3 }">{{ row.rank }}</span></template>
                    </el-table-column>
                    <el-table-column label="科目" prop="subject" min-width="160" />
                    <el-table-column label="学生" min-width="160">
                      <template #default="{ row }">{{ row.studentName }}</template>
                    </el-table-column>
                    <el-table-column prop="className" label="班级" width="150" />
                    <el-table-column label="来源" width="90">
                      <template #default="{ row }"><el-tag :type="row.local ? 'success' : 'info'" effect="plain" size="small">{{ row.local ? '本班' : '外班' }}</el-tag></template>
                    </el-table-column>
                    <el-table-column label="平均分" width="100" sortable prop="avg">
                      <template #default="{ row }"><b>{{ row.avg }}</b></template>
                    </el-table-column>
                  </el-table>
                  <EmptyState v-else icon="DataLine" title="专业视图还没有数据" description="在「批量导入中心」导入「专业成绩」表（含本班之外的同学），这里就会出现同专业排名" />
                </el-card>
              </template>

              <template v-else>
              <div class="score-panel-head">
                <div>
                  <h3>专业排名</h3>
                  <p>{{ academicMajor || '请选择专业' }} · {{ ui.filterSemester || '全部学期' }}</p>
                </div>
              </div>
              <el-card shadow="never">
                <MajorRankTable
                  v-if="academicMajorRows.length"
                  :rows="academicMajorRows"
                  value-key="avg"
                  value-label="加权平均分"
                  :height="scoreRankMaxHeight"
                  @open="openScoreDetail"
                />
                <EmptyState v-else icon="DataLine" title="请选择专业查看同专业学业排名" />
              </el-card>
              </template>
            </template>
          </section>
        </div>
      </el-tab-pane>

      <!-- 综测成绩 -->
      <el-tab-pane label="综测成绩" name="zongce" lazy>
        <div class="score-master" :class="{ 'is-single': !canPickClass }">
          <ScoreClassNav
            v-if="canPickClass"
            :items="zongceNavItems"
            :selected-class="classDrawerName"
            :major-active="view === 'major'"
            @select-class="selectScoreClass"
            @select-major="selectMajorRanking"
          />
          <section class="score-master__panel">
            <template v-if="view === 'class'">
              <div class="score-panel-head">
                <div>
                  <h3>{{ classDrawerName || '综测排名' }}</h3>
                  <p>{{ zongceCardTerm || '全部学期' }} · 按总分排序</p>
                </div>
              </div>
              <div v-if="classZongceStats.count" class="score-stats">
                <div class="score-stat"><span class="score-stat__value">{{ classZongceStats.avgTotal }}</span><span class="score-stat__label">平均分</span></div>
                <div class="score-stat"><span class="score-stat__value">{{ classZongceStats.maxTotal }}</span><span class="score-stat__label">最高分</span></div>
              </div>
              <el-card shadow="never">
                <el-table v-if="classZongceRanks.length" :data="classZongceRanks" stripe style="width: 100%" :max-height="scoreRankMaxHeight" row-class-name="clickable-row" @row-click="openZongceDetail">
                  <el-table-column label="排名" width="70">
                    <template #default="{ row }"><span class="rank-badge" :class="{ 'rank-badge--top': row.rank <= 3 }">{{ row.rank }}</span></template>
                  </el-table-column>
                  <el-table-column label="学生" min-width="180">
                    <template #default="{ row }"><AvatarChip :name="row.name" :gender="store.genderOf(row.name)" size="small" /></template>
                  </el-table-column>
                  <el-table-column label="学期" width="210" prop="term" />
                  <el-table-column label="总分" width="100" sortable prop="total">
                    <template #default="{ row }"><b>{{ row.total }}</b></template>
                  </el-table-column>
                  <el-table-column label="分项详情" width="90" align="right">
                    <template #default><span class="detail-link">查看 →</span></template>
                  </el-table-column>
                </el-table>
                <EmptyState v-else icon="DataLine" title="该班暂无综测成绩">
                  <template #action>
                    <el-button size="small" type="primary" plain @click="goImportScores">导入综测成绩</el-button>
                  </template>
                </EmptyState>
              </el-card>
            </template>

            <template v-else>
              <div class="score-panel-head">
                <div>
                  <h3>专业排名</h3>
                  <p>{{ zongceMajor || '请选择专业' }} · {{ zongceCardTerm || '全部学期' }}</p>
                </div>
              </div>
              <el-card shadow="never">
                <MajorRankTable
                  v-if="zongceMajorRows.length"
                  :rows="zongceMajorRows"
                  value-key="total"
                  value-label="总分"
                  :extra-column="{ key: 'term', title: '学期', width: 200 }"
                  :height="scoreRankMaxHeight"
                  @open="openZongceDetail"
                />
                <EmptyState v-else icon="DataLine" title="请选择专业查看同专业综测排名" />
              </el-card>
            </template>
          </section>
        </div>
      </el-tab-pane>

      <!-- 课程视图：按课程聚合，而不是按学生聚合。U-2：非首屏页签懒挂载。 -->
      <el-tab-pane label="课程视图" name="course" lazy>
        <CourseView />
      </el-tab-pane>

      <!-- 绩点 GPA（满绩点 4.0） -->
      <el-tab-pane label="绩点 GPA" name="gpa" lazy>
        <div class="score-master" :class="{ 'is-single': !canPickClass }">
          <ScoreClassNav
            v-if="canPickClass"
            :items="gpaNavItems"
            :selected-class="classDrawerName"
            :major-active="view === 'major'"
            @select-class="selectScoreClass"
            @select-major="selectMajorRanking"
          />
          <section class="score-master__panel">
            <template v-if="view === 'class'">
              <div class="score-panel-head">
                <div>
                  <h3>{{ classDrawerName || '绩点排名' }}</h3>
                  <p>
        {{ gpaSemester || '全部学期' }} · 满绩点 4.0
        <el-tooltip content="绩点 = 每门课最新成绩按百分制换算（90+ 为 4.0，60 为 1.0），再按学分加权平均" placement="top">
          <el-icon :size="12" class="score-tip-icon"><QuestionFilled /></el-icon>
        </el-tooltip>
      </p>
                </div>
              </div>
              <div v-if="classGpaStats.count" class="score-stats">
                <div class="score-stat"><span class="score-stat__value">{{ classGpaStats.avg }}</span><span class="score-stat__label">平均绩点</span></div>
                <div class="score-stat"><span class="score-stat__value">{{ classGpaStats.max }}</span><span class="score-stat__label">最高绩点</span></div>
              </div>
              <el-card shadow="never">
                <el-table v-if="classGpaRanks.length" :data="classGpaRanks" stripe style="width: 100%" :max-height="scoreRankMaxHeight" row-class-name="clickable-row" @row-click="openScoreDetail">
                  <el-table-column label="排名" width="70">
                    <template #default="{ row }"><span class="rank-badge" :class="{ 'rank-badge--top': row.rank <= 3 }">{{ row.rank }}</span></template>
                  </el-table-column>
                  <el-table-column label="学生" min-width="180">
                    <template #default="{ row }"><AvatarChip :name="row.name" :gender="store.genderOf(row.name)" size="small" /></template>
                  </el-table-column>
                  <el-table-column label="绩点" width="120" sortable prop="gpa">
                    <template #default="{ row }"><b :class="{ 'gpa-high': row.gpa >= 3.5 }">{{ row.gpa }}<span class="gpa-max">/4.0</span></b></template>
                  </el-table-column>
                  <el-table-column label="各科成绩" width="90" align="right">
                    <template #default><span class="detail-link">查看 →</span></template>
                  </el-table-column>
                </el-table>
                <EmptyState v-else icon="DataLine" title="该班暂无绩点数据">
                  <template #action>
                    <el-button size="small" type="primary" plain @click="goImportScores">导入学业成绩</el-button>
                  </template>
                </EmptyState>
              </el-card>
            </template>

            <template v-else>
              <div class="score-panel-head">
                <div>
                  <h3>专业排名</h3>
                  <p>{{ gpaMajor || '请选择专业' }} · {{ gpaSemester || '全部学期' }}</p>
                </div>
              </div>
              <el-card shadow="never">
                <MajorRankTable
                  v-if="gpaMajorRows.length"
                  :rows="gpaMajorRows"
                  value-key="gpa"
                  value-label="绩点"
                  :height="scoreRankMaxHeight"
                  @open="openScoreDetail"
                >
                  <template #value="{ row }">
                    <b :class="{ 'gpa-high': row.gpa >= 3.5 }">{{ row.gpa }}<span class="gpa-max">/4.0</span></b>
                  </template>
                </MajorRankTable>
                <EmptyState v-else icon="DataLine" title="请选择专业查看同专业绩点排名" />
              </el-card>
            </template>
          </section>
        </div>
      </el-tab-pane>
    </el-tabs>

    <!-- 学业成绩明细抽屉 -->
    <el-drawer v-model="scoreDetailOpen" size="620px">
      <template #header>
        <div class="detail-head">
          <AvatarChip :name="scoreDetailName" :gender="store.genderOf(scoreDetailName)" size="small" />
          <span class="detail-head__title">{{ scoreDetailSubject ? `${scoreDetailSubject} · 历次成绩` : '各科成绩明细' }}</span>
          <span v-if="!scoreDetailSubject && scoreDetailFailCount" class="detail-fail-badge">挂科 {{ scoreDetailFailCount }} 门</span>
          <el-button v-if="scoreDetailSubject" link class="detail-back" @click="scoreDetailSubject = ''">
            <el-icon><ArrowLeft /></el-icon> 返回科目列表
          </el-button>
        </div>
      </template>

      <!-- 科目列表 -->
      <template v-if="!scoreDetailSubject">
        <div v-if="scoreDetailGroups.length" class="course-list">
          <div v-for="g in scoreDetailGroups" :key="g.subject" class="course-item" v-activate @click="scoreDetailSubject = g.subject">
            <div class="course-item__main">
              <span class="course-item__subject">{{ g.subject }}</span>
              <el-tag :type="courseState(g.recs).type" size="small" effect="plain">{{ courseState(g.recs).label }}</el-tag>
            </div>
            <div class="course-item__meta">
              <span>{{ g.credit }} 学分</span>
              <span>绩点 {{ courseGpa(g.recs) }}</span>
              <span>{{ g.recs.length }} 次考试</span>
              <span class="detail-link">查看 →</span>
            </div>
          </div>
        </div>
        <EmptyState v-else icon="DataLine" title="暂无成绩" />
      </template>

      <!-- 科目历次成绩时间线 -->
      <template v-else>
        <div class="course-timeline">
          <div v-for="r in scoreDetailRowsForSubject(scoreDetailSubject)" :key="r.id" class="tl-item">
            <div class="tl-dot" :class="tlDotClass(r)"></div>
            <div class="tl-body">
              <div class="tl-head">
                <el-tag size="small" :type="scoreTypeTag(r.examType)" effect="plain">{{ r.examType }}</el-tag>
                <span class="tl-exam">{{ r.examName }}</span>
                <span class="tl-date">{{ r.date }}</span>
                <span v-if="r.type" class="tl-type">{{ r.type }}课 · {{ r.credit }} 学分</span>
                <!-- 这一条时间线是成绩**唯一**能看到单条记录的地方（表格都是聚合
                     后的排名/均分，没有行对应一条原始成绩）。所以录错一条成绩，
                     以前在这里只能干看着 —— 页面上没有任何入口能改或删它。 -->
                <div class="tl-actions">
                  <el-button link size="small" @click="openEditScore(r)">编辑</el-button>
                  <el-button link size="small" type="danger" @click="confirmDeleteScore(r)">删除</el-button>
                </div>
              </div>
              <div class="tl-score">
                <template v-if="r.score !== '' && r.score != null">
                  <span class="tl-score__num" :class="{ 'fail-text': isPassing(r) === false }">{{ r.score }}<span class="tl-full">/{{ r.fullScore }}</span></span>
                  <span class="tl-gpa">绩点 {{ scoreToGpa(r.score) }}</span>
                </template>
                <span v-else class="tl-score__num tl-score__num--none">未出成绩</span>
                <el-tag size="small" :type="scoreStatusTag(r.status)" effect="plain">{{ r.status }}</el-tag>
              </div>
            </div>
          </div>
        </div>
      </template>
    </el-drawer>

    <!-- 综测成绩明细抽屉 -->
    <el-drawer v-model="zongceDetailOpen" size="620px">
      <template #header>
        <div class="detail-head">
          <AvatarChip :name="zongceDetailName" :gender="store.genderOf(zongceDetailName)" size="small" />
          <span class="detail-head__title">综测成绩明细</span>
        </div>
      </template>
      <el-table :data="zongceDetailRows" stripe size="small" style="width: 100%" max-height="560">
        <el-table-column prop="term" label="学期" width="220" />
        <el-table-column label="总分" width="90" sortable prop="total">
          <template #default="{ row }"><b>{{ row.total }}</b></template>
        </el-table-column>
        <el-table-column label="分项" min-width="260">
          <template #default="{ row }">
            <span class="zongce-dims">{{ zongceDimsText(row) || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="110" align="right">
          <template #default="{ row }">
            <el-button link size="small" @click="openEditZongce(row)">编辑</el-button>
            <el-button link size="small" type="danger" @click="confirmDeleteZongce(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-drawer>

    <!-- 学业成绩录入弹窗 -->
    <EditorModal ref="scoreEditorRef" :title="editingScoreId ? '编辑成绩' : '录入成绩'" :fields="scoreFormFields" :model-value="scoreFormData" @submit="onScoreSubmit" />
    <!-- 考试创建弹窗 -->
    <EditorModal ref="examEditorRef" title="新建考试" :fields="examFormFields" :model-value="examFormData" @submit="onExamSubmit" />
    <!-- 综测成绩录入弹窗 -->
    <EditorModal ref="zongceEditorRef" :title="zongceEditingId ? '编辑综测成绩' : '录入综测成绩'" :fields="zongceFormFields" :model-value="zongceFormData" width="640px" @submit="onZongceSubmit" />
  </div>
</template>

<script setup>
defineOptions({ name: 'Scores' })
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from '../stores/appStore'
import { ElMessage } from 'element-plus'
import { today } from '../utils/dates'
import { useViewState } from '../utils/useViewState'
import { useWorkspaceContext } from '../utils/workspaceContext'
import { useCrud } from '../utils/useCrud'
import { scoreToGpa, isRecordPassed, isPassing } from '../utils/scoreStats'
import { exportCSV, exportXLS } from '../utils/exportSheets'
import { confirmExport } from '../utils/exportGuard'
import { buildScoreIndex, scoreRecsOf, buildZongceIndex } from '../utils/scoreIndex'
// 看板的取数（卡片 / 名次 / 明细分组）全部在 utils/scoreBoard.js，那里能被单测。
// 本文件只做接线与排版：哪些数据跟着哪个筛选走、按钮点了干什么。
import {
  buildSemesterList, buildZongceTermList,
  makeScoreMetrics, makeZongceMetrics,
  buildClassAcademicStats, buildClassZongceStats,
  buildRanks, buildCourseGroups, courseState, countFailedCourses, courseGpa, tlDotClass,
  buildMajorAcademicRanks, buildMajorZongceRanks
} from '../utils/scoreBoard'
import { ZONGCE_GRADES, ZONGCE_TOTAL_MAX, ZONGCE_CATEGORY_FIELDS } from '../utils/constants/status'
import EmptyState from '../components/feedback/EmptyState.vue'
import EditorModal from '../components/modal/EditorModal.vue'
import PageHeader from '../components/common/PageHeader.vue'
import ListToolbar from '../components/common/ListToolbar.vue'
import ImportAction from '../components/common/ImportAction.vue'
import FilterBar from '../components/common/FilterBar.vue'
import FilterPresets from '../components/common/FilterPresets.vue'
import AvatarChip from '../components/input/AvatarChip.vue'
import ScoreClassNav from '../components/scores/ScoreClassNav.vue'
import CourseView from '../components/scores/CourseView.vue'
import MajorRankTable from '../components/scores/MajorRankTable.vue'
import { DATA_SHEETS } from '../utils/dataSheets'
import { downloadSheetTemplate } from '../utils/sheetDownload'
import { buildCreditResolvers } from '../utils/creditResolver'
import { sortClasses } from '../utils/classList'

const store = useAppStore()
const route = useRoute()
const router = useRouter()

/** U-5：成绩空态的主路径——去导入中心。 */
function goImportScores() {
  router.push('/import-center')
}
// 班委端候选班只有当前班一个（utils/workspaceContext 的单班口径），
// 班级导航随之只剩当前班；导航本身由 canPickClass 隐藏（R8）。
const { semesterLabel: workspaceSemester, classOptions, canPickClass, singleClass } = useWorkspaceContext()

// 成绩页状态走共享存储（模块 E）：切页回来视角与学期筛选不丢。
const ui = useViewState('scores', { activeTab: 'academic', filterExam: '', filterSemester: '', scope: 'class' })

// 当前页签与学期筛选都在 ui（上面的 useViewState）里 —— 这一层**不能再有**同名的
// 本地 ref：页面切到综测/绩点页时，模板读的却是那份永不更新的本地 ref，
// 表现是"学业页才有的按钮一直在、录入综测永远不出现"，而切页器明明是 ui.activeTab。
// C-4：班委端单班级维度——视图锁定「班级排名」，专业排名入口不可达也强制回退。
const viewState = ref('class')       // class | major（班委端恒 class）
const view = computed({
  get: () => (singleClass ? (ui.scope === 'major' ? 'major' : 'class') : viewState.value),
  set: (v) => { viewState.value = v }
})
const classDrawerName = ref('')
const zongceCardTerm = ref('')
const academicMajor = ref('')
const zongceMajor = ref('')
const gpaMajor = ref('')
const gpaSemester = ref('')          // 绩点：'' = 全部学期（总绩点）

// 成绩页保留自己的学期比较筛选，但首次进入默认跟当前学期；用户明确选了别的学期后，
// 不再用全局学期覆盖它。这样“只选一次”与“按学期对比”可以同时成立。
const savedScoresView = store.settings?.viewState?.scores
const hasSavedSemester = !!(savedScoresView && Object.prototype.hasOwnProperty.call(savedScoresView, 'filterSemester'))
if (!hasSavedSemester && workspaceSemester.value) {
  ui.filterSemester = workspaceSemester.value
  gpaSemester.value = workspaceSemester.value
}
watch(workspaceSemester, (next, prev) => {
  const term = String(next || '')
  if (!prev || ui.filterSemester === prev || !ui.filterSemester) ui.filterSemester = term
  if (!prev || gpaSemester.value === prev || !gpaSemester.value) gpaSemester.value = term
})
watch(
  () => route.query.tab,
  tab => { if (tab === 'course') ui.activeTab = 'course' },
  { immediate: true }
)
watch(
  () => ui.activeTab,
  tab => { if (tab !== 'course') view.value = 'class' }
)
const examEditorRef = ref(null)

/**
 * 排名表高度跟随视口，而不是写死 560：
 * 900px 屏下 560 只露 8 行，下面留一大块空白；1024×768 更短。
 * 360 是下限（保证至少几行），760 是上限（避免超长表格吃掉整页）。
 */
const viewportHeight = ref(typeof window !== 'undefined' ? window.innerHeight : 900)
function syncViewportHeight() { viewportHeight.value = window.innerHeight }
onMounted(() => {
  syncViewportHeight()
  window.addEventListener('resize', syncViewportHeight)
})
onBeforeUnmount(() => window.removeEventListener('resize', syncViewportHeight))
const scoreRankMaxHeight = computed(() => Math.max(360, Math.min(760, viewportHeight.value - 280)))

// 专业清单：名册里的专业 ∪ 专业成绩池(majorScores) ∪ 专业综测池(majorZongce) 里出现的专业。
// 上传的专业成绩表会带「专业」列，单靠名册取专业时，只上传了专业成绩、还没建该专业学生
// 名册的情况下专业下拉就选不到，专业排名自然看不到 —— 这里把三处专业合并去重。
const majorList = computed(() => {
  const set = new Set()
  for (const s of store.students) if (s.major) set.add(String(s.major).trim())
  for (const r of (store.majorScores || [])) if (r.major) set.add(String(r.major).trim())
  for (const r of (store.majorZongce || [])) if (r.major) set.add(String(r.major).trim())
  return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh'))
})

// ===== 取数层：索引 + 单人指标（算法都在 utils/scoreBoard.js） =====
//
// 索引按姓名建：原来这里每次全表过滤 5000 条，而下面每个统计函数都要调它，
// 一个班级卡片就是"学生数 × 2"次全表扫描。索引只在成绩表本身变化时重建。
const scoreIndex = computed(() => buildScoreIndex(store.scores))
const creditOptions = computed(() => buildCreditResolvers({
  courses: store.courses,
  timetable: store.timetable,
  classOf: (name) => store.classOf(name),
  fallbackTerm: store.settings?.semesterLabel || ''
}))
const metrics = computed(() => makeScoreMetrics(scoreIndex.value, creditOptions.value))
// 综测成绩有两份落库来源：单班综测（zongce）与跨班专业综测（majorZongce）。
// 成绩页「综测成绩」要把两份都摆出来 —— 否则「专业综测」导入成功、却在成绩页
// 看不到（能导入、看不到），正是二班综测缺失的又一根因。二者字段同构（studentName
// + term + total + grade/rank），majorZongce 额外带 className，合并取数即可。
const allZongce = computed(() => [
  ...(store.zongce || []),
  ...(store.majorZongce || [])
])
const zongceIndex = computed(() => buildZongceIndex(allZongce.value))
const zongceMetrics = computed(() => makeZongceMetrics(zongceIndex.value))

const semesterList = computed(() => buildSemesterList(store.scores))
const zongceTermList = computed(() => buildZongceTermList(allZongce.value))

// 当前视角里的名单：班级排名与班级统计都从这两份来
const classNames = computed(() => store.students.filter(s => s.class === classDrawerName.value).map(s => s.name))
const namesOfMajor = (maj) => store.students.filter(s => s.major === maj).map(s => s.name)
function classNamesOf(cls) { return store.students.filter(s => s.class === cls).map(s => s.name) }

// 综测记录的班级：记录自带的 className/class 优先，其次按姓名回查名单，查不到归空。
// 综测表常带「班级」列，而且「只上传了某班综测、没上传该班名单/学业成绩」是常态 ——
// 不能因为名单里没有这个班的学生，就把一整班综测藏起来（这就是二班综测看不到的根因）。
function zongceClassOf(/** @type {any} */ z) {
  return String(z?.className || z?.class || store.classOf(z?.studentName) || '').trim()
}

// 综测页的班级候选 = 名册班级 ∪ 综测记录里出现的班级（含名单还没建的班）。
// 排序复用名册同一份自然序（utils/classList 的 sortClasses）。
const zongceClassOptions = computed(() => {
  const set = new Set(classOptions.value.map((/** @type {any} */ c) => String(c)))
  for (const z of allZongce.value) {
    const c = zongceClassOf(z)
    if (c) set.add(c)
  }
  return sortClasses([...set])
})

// 综测记录按班级分组：班名来自记录本身/名册，而不是只从名册名单里数人。
function zongceNamesOf(/** @type {any} */ cls) {
  const set = new Set()
  // 名册里这个班的学生照数不误（有名单时优先，保持历史行为）
  for (const s of store.students) if (s.class === cls && s.name) set.add(s.name)
  // 综测记录里落到这个班的姓名也带上（名单没建这个班时，记录自带班级）
  for (const z of allZongce.value) {
    if (zongceClassOf(z) === cls && z.studentName) set.add(z.studentName)
  }
  return [...set]
}

// 综测页签的班级选中值：名册可能没有这个班（只上传了综测、还没建名单），
// 此时 classDrawerName 还是名册里的旧值或空值，综测面板会按这个空班名取不到任何人，
// 结果整块空白。这里在切到综测页签、或综测班级清单变化时，若当前选中班不在
// 综测班级里，就自动落到综测清单的第一个班，保证「表里有哪些班就显示哪些班」。
watch(
  [() => ui.activeTab, () => zongceClassOptions.value.length],
  () => {
    if (ui.activeTab !== 'zongce') return
    const list = zongceClassOptions.value
    if (!list.length) return
    if (!list.includes(classDrawerName.value)) classDrawerName.value = list[0]
  },
  { immediate: true }
)

watch(
  classOptions,
  list => {
    if (!list.length) { classDrawerName.value = ''; return }
    if (!classDrawerName.value || !list.includes(classDrawerName.value)) classDrawerName.value = list[0]
  },
  { immediate: true }
)

const academicNavItems = computed(() => classOptions.value.map(cls => {
  const stats = buildClassAcademicStats(classNamesOf(cls), metrics.value, ui.filterSemester)
  return {
    name: cls,
    primary: stats.avgScore === '-' ? '—' : `${stats.avgScore} 分`,
    secondary: `及格率 ${pct(stats.passRate)} · 不及格 ${stats.failTimes} 人次`
  }
}))

const gpaNavItems = computed(() => classOptions.value.map(cls => {
  const names = classNamesOf(cls)
  const values = names.map(n => metrics.value.gpa(n, gpaSemester.value)).filter(v => v != null)
  const avg = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
  return {
    name: cls,
    primary: avg == null ? '—' : `${avg.toFixed(2)} GPA`,
    secondary: `${values.length} 人有成绩`
  }
}))

const zongceNavItems = computed(() => zongceClassOptions.value.map(cls => {
  const stats = buildClassZongceStats(zongceNamesOf(cls), zongceMetrics.value, zongceCardTerm.value || '')
  return {
    name: cls,
    primary: stats.avgTotal === '-' ? '—' : `${stats.avgTotal} 分`,
    secondary: `最高 ${stats.maxTotal === '-' ? '—' : stats.maxTotal} · ${stats.count} 人`
  }
}))

function selectScoreClass(name) {
  classDrawerName.value = name
  view.value = 'class'
}

function selectMajorRanking() {
  view.value = 'major'
  const first = majorList.value[0] || ''
  if (ui.activeTab === 'zongce' && !zongceMajor.value) zongceMajor.value = first
  else if (ui.activeTab === 'gpa' && !gpaMajor.value) gpaMajor.value = first
  else if (ui.activeTab === 'academic' && !academicMajor.value) academicMajor.value = first
}

// 学业班级统计（当前班：人次不及格 + 加权平均分 + 及格率）
const classAcademicStats = computed(() => buildClassAcademicStats(classNames.value, metrics.value, ui.filterSemester))

// 学业班级排名
const classAcademicRanks = computed(() => buildRanks(
  classNames.value,
  (n) => metrics.value.avg(n, ui.filterSemester),
  (n) => ({
    pct: metrics.value.pct(n, ui.filterSemester),
    avg: metrics.value.avg(n, ui.filterSemester),
    failCount: metrics.value.failCount(n, ui.filterSemester)
  })
))

// Q-5：班委端专业视图——跨班专业成绩池 + 本班成绩，按「专业 + 科目」聚合排名。
const currentMajorLabel = computed(() => String((store.students || []).map((/** @type {any} */ s) => s.major).find(Boolean) || ''))

const cadMajorRows = computed(() => {
  const term = String(ui.filterSemester || '')
  const major = currentMajorLabel.value
  const buckets = new Map()
  const addRow = (/** @type {any} */ r, local) => {
    const subject = String(r.subject || '未注明科目')
    const cls = String(r.className || store.classOf(r.studentName) || '')
    const no = String(r.studentNo || store.studentByName(r.studentName)?.studentNo || '')
    const key = [subject, cls, no, local ? '1' : '0'].join('|')
    const value = Number(r.score)
    if (!Number.isFinite(value)) return
    const bucket = buckets.get(key) || { subject, className: cls, studentNo: no, studentName: r.studentName || no, local, sum: 0, n: 0 }
    bucket.sum += value
    bucket.n += 1
    buckets.set(key, bucket)
  }
  for (const r of (store.majorScores || [])) {
    if (term && String(r.term || '') !== term) continue
    if (major && String(r.major || '') && String(r.major) !== major) continue
    addRow(r, false)
  }
  for (const r of (store.scores || [])) {
    if (term && String(r.term || '') !== term) continue
    addRow(r, true)
  }
  const rows = [...buckets.values()].map(b => ({ ...b, avg: Math.round((b.sum / b.n) * 10) / 10 }))
  const bySubject = new Map()
  for (const row of rows) {
    const list = bySubject.get(row.subject) || []
    list.push(row)
    bySubject.set(row.subject, list)
  }
  const out = []
  for (const list of bySubject.values()) {
    list.sort((a, b) => (b.avg - a.avg) || String(a.studentNo).localeCompare(String(b.studentNo), 'zh-Hans-CN', { numeric: true }))
    list.forEach((row, i) => out.push({ ...row, rank: i + 1 }))
  }
  return out
})

// 学业专业排名：以专业成绩池 majorScores 为准，把同一专业下所有班级的学生
// 合并后按学生加权平均分统一排名，而不是只取当前一个班（这正是上传了整个专业的
// 成绩表、页面却只显示一个班的根因）。名册里同专业学生的本班成绩一并并入。
const academicMajorRows = computed(() => {
  const maj = academicMajor.value
  if (!maj) return []
  const term = String(ui.filterSemester || '')
  // 专业成绩池（可跨班）+ 名册里同专业学生的本班成绩，合并后统一排名。
  const local = (store.scores || []).filter((r) => {
    if (term && !(r.examName || '').includes(term)) return false
    const s = store.studentByName(r.studentName)
    return s && s.major === maj
  })
  const records = [...(store.majorScores || []), ...local]
  return buildMajorAcademicRanks(records, {
    major: maj, term,
    classOf: (n) => store.classOf(n),
    resolveName: (nm, no) => (store.studentByIdentity(nm) || store.studentByNo(no) || store.studentByName(nm))?.name || ''
  })
})

// ===== 绩点 GPA（满绩点 4.0） =====
const classGpaRanks = computed(() => buildRanks(
  classNames.value,
  (n) => metrics.value.gpa(n, gpaSemester.value),
  (n) => ({ gpa: metrics.value.gpa(n, gpaSemester.value) })
))
const classGpaStats = computed(() => {
  const rows = classGpaRanks.value
  if (!rows.length) return { count: 0, avg: '—', max: '—' }
  const values = rows.map(r => Number(r.gpa) || 0)
  return {
    count: rows.length,
    avg: (values.reduce((a, b) => a + b, 0) / values.length).toFixed(2),
    max: Math.max(...values).toFixed(2)
  }
})

const gpaMajorRows = computed(() => {
  // 只认 gpaMajor：绩点页的专业下拉绑的是它。旧写法回退到 academicMajor，
  // 于是在学业页选过专业再切到绩点页，表格按学业专业算、下拉却显示空 —— 两处对不上。
  const maj = gpaMajor.value
  if (!maj) return []
  return buildRanks(
    namesOfMajor(maj),
    (n) => metrics.value.gpa(n, gpaSemester.value),
    (n) => ({ cls: store.classOf(n), gpa: metrics.value.gpa(n, gpaSemester.value) })
  )
})

// ===== 综测：总分排名 =====
//
// 综测索引 zongceIndex/zongceTermList 已经在上面的取数层建好：学业成绩那边
// 早就建了索引，综测这边一直是"每个学生 × 全表 filter"，下面的卡片/排名
// 一屏就是 240 个学生各扫一遍 500 多条。

// 综测班级统计（当前班：平均分 + 最高分，随班级内学期选择联动）
// 名单来源用 zongceNamesOf：综测记录自带的班级也算，名单没建该班时仍能按班级出数。
const classZongceStats = computed(() => buildClassZongceStats(zongceNamesOf(classDrawerName.value), zongceMetrics.value, zongceCardTerm.value || ''))

// 综测班级排名
const classZongceRanks = computed(() => {
  const term = zongceCardTerm.value || ''
  return buildRanks(
    zongceNamesOf(classDrawerName.value),
    (n) => zongceMetrics.value.totalFor(n, term),
    (n) => ({
      total: zongceMetrics.value.totalFor(n, term),
      grade: zongceMetrics.value.gradeOf(n, term),
      term: term || '总成绩（全部学期）'
    })
  )
})

// 综测专业排名：以专业综测池 majorZongce（可跨班）为准，合并单班综测里同专业学生，
// 统一按专业排名，而不是只显示一个班。
const zongceMajorRows = computed(() => {
  const maj = zongceMajor.value
  const term = zongceCardTerm.value || ''
  if (!maj) return []
  const local = (store.zongce || []).filter((r) => {
    if (term && String(r.term || '') !== term) return false
    const s = store.studentByName(r.studentName)
    return s && s.major === maj
  })
  const records = [...(store.majorZongce || []), ...local]
  return buildMajorZongceRanks(records, {
    major: maj, term,
    classOf: (n) => store.classOf(n),
    resolveName: (nm, no) => (store.studentByIdentity(nm) || store.studentByNo(no) || store.studentByName(nm))?.name || ''
  })
    .map((r) => ({ ...r, term: term || '总成绩（全部学期）' }))
})

function openClass(tab, className) {
  ui.activeTab = tab
  classDrawerName.value = className
  view.value = 'class'
}

// 批次一 1D：`?class=X` 直接展开这个班的排名（AI 结论里「看「X班」全班成绩」的落点）。
// 页签沿用当前那一个 —— 用户是在学业/综测/绩点哪一页点进来的，就该看哪一页的班级排名。
// 位置必须在 ui / openClass 之后：immediate 会当场调用，而 ui 在它下面才声明（TDZ）。
watch(
  () => route.query.class,
  (cls) => {
    if (!cls) return
    openClass(ui.activeTab || 'academic', String(cls))
    // 消费即清（同 Students.vue）：留着的话，用户手动返回班级总览后再进本页
    // 会被这条旧 query 又拽进同一个班
    router.replace({ query: { ...route.query, class: undefined } })
  },
  { immediate: true }
)

// ===== 成绩明细抽屉 =====
const scoreDetailOpen = ref(false)
const scoreDetailName = ref('')
const scoreDetailSubject = ref('')   // '' = 科目列表；非空 = 该科目历次成绩时间线

// 按科目分组（时间线顺序：先学期、再 首考→补考→重修）。分组与排序都在
// scoreBoard.js；取数走成绩索引，不再为一个人全表扫一遍。
const scoreDetailGroups = computed(() =>
  buildCourseGroups(scoreRecsOf(scoreIndex.value, scoreDetailName.value))
)

// 挂科门数（最新状态为不及格/补考不及格/重修中的科目数）
const scoreDetailFailCount = computed(() => countFailedCourses(scoreDetailGroups.value))

function scoreDetailRowsForSubject(subject) {
  return scoreDetailGroups.value.find(g => g.subject === subject)?.recs || []
}

// 科目状态判定（courseState）与当前绩点（courseGpa）都在 scoreBoard.js ——
// 「科目显示什么状态」与「挂科门数怎么数」用的是同一份判定，分在两处早晚会不同步。

function scoreTypeTag(examType) {
  return examType === '首考' ? 'info' : examType === '补考' ? 'warning' : 'danger'
}
function scoreStatusTag(status) {
  return status === '已通过' ? 'success' : status === '不及格' ? 'danger' : 'warning'
}
// 时间线圆点（tlDotClass）：及格绿 / 不及格红 / 未出成绩中性灰 —— 在 scoreBoard.js。

// 批量导入成绩（批次 2）。录一学期的成绩是"300 人 × 若干科"，手输不现实；
// 表头对列、预演、失败行明细、一键撤销都在共用对话框里。
function onImported() {
  // store 已响应式更新，列表和统计会自己刷新。
}

const scoreFilterChips = computed(() => {
  const out = []
  if (ui.activeTab === 'academic') {
    if (ui.filterSemester) out.push({ key: 'semester', label: `学期：${ui.filterSemester}` })
    if (view.value === 'major' && academicMajor.value) out.push({ key: 'major', label: `专业：${academicMajor.value}` })
  } else if (ui.activeTab === 'zongce') {
    if (zongceCardTerm.value) out.push({ key: 'semester', label: `学期：${zongceCardTerm.value}` })
    if (view.value === 'major' && zongceMajor.value) out.push({ key: 'major', label: `专业：${zongceMajor.value}` })
  } else if (ui.activeTab === 'gpa') {
    if (gpaSemester.value) out.push({ key: 'semester', label: `学期：${gpaSemester.value}` })
    if (view.value === 'major' && gpaMajor.value) out.push({ key: 'major', label: `专业：${gpaMajor.value}` })
  }
  return out
})

const scoreFilterSummary = computed(() => {
  if (!scoreFilterChips.value.length) return ''
  if (ui.activeTab === 'academic') return `当前 ${view.value === 'major' ? academicMajorRows.value.length : classAcademicRanks.value.length} 条排名`
  if (ui.activeTab === 'zongce') return `当前 ${view.value === 'major' ? zongceMajorRows.value.length : classZongceRanks.value.length} 条排名`
  if (ui.activeTab === 'gpa') return `当前 ${view.value === 'major' ? gpaMajorRows.value.length : classAcademicRanks.value.length} 条排名`
  return ''
})

function removeScoreFilter(key) {
  if (key === 'semester') {
    if (ui.activeTab === 'academic') ui.filterSemester = ''
    else if (ui.activeTab === 'zongce') zongceCardTerm.value = ''
    else if (ui.activeTab === 'gpa') gpaSemester.value = ''
  } else if (key === 'major') {
    if (ui.activeTab === 'academic') academicMajor.value = ''
    else if (ui.activeTab === 'zongce') zongceMajor.value = ''
    else if (ui.activeTab === 'gpa') gpaMajor.value = ''
  }
}

function clearScoreFilters() {
  removeScoreFilter('semester')
  removeScoreFilter('major')
}

function downloadScoreTemplate() {
  if (downloadSheetTemplate(DATA_SHEETS.scores)) ElMessage.success('模板已下载')
}

// P15：成绩导出（按当前学期筛选）
async function onExportScores () {
  const sem = ui.filterSemester
  const recs = store.scores.filter(r => !sem || (r.examName || '').includes(sem))
  const ok = await confirmExport({
    scope: `学业成绩（${sem ? `学期：${sem}` : '全部学期'}）`,
    count: recs.length,
    sensitiveFields: ['成绩', '绩点'],
    masked: false
  })
  if (!ok) return
  const headers = ['学号', '姓名', '班级', '考试', '科目', '成绩', '学分', '绩点', '是否及格', '状态']
  const rows = recs.map(r => {
    const s = store.studentByName(r.studentName)
    return [
      s?.studentNo || '', r.studentName || '', s?.class || '', r.examName || '',
      r.subject || r.course || '', r.score ?? '', r.credit ?? '',
      r.score != null ? scoreToGpa(r.score) : '',
      r.score != null ? (isRecordPassed(r) ? '及格' : '不及格') : '未出分',
      /补考/.test(r.examName || '') ? '补考' : /重修/.test(r.examName || '') ? '重修' : '正考'
    ]
  })
  const title = `学业成绩${sem ? '（' + sem + '）' : '（全部学期）'} · ${recs.length} 条`
  exportCSV('学业成绩', headers, rows)
  exportXLS('学业成绩', title, headers, rows, [title, '口径：绩点按满绩 4.0 十一档计算'])
  ElMessage.success('成绩已导出（CSV + Excel）')
}

// 百分数文案：算不出来（一个班一条有分数的记录都没有）时显示「—」，
// 不是 `-%`。aggregateRates 在这种情形返回 null 而不是 0，
// 就是为了不把"算不出来"说成"及格率 0%"。
function pct(v) {
  return typeof v === 'number' ? `${v}%` : '—'
}

function openScoreDetail(row) {
  scoreDetailName.value = row.name
  scoreDetailSubject.value = ''
  scoreDetailOpen.value = true
}

const zongceDetailOpen = ref(false)
const zongceDetailName = ref('')
const zongceDetailRows = computed(() => allZongce.value.filter(z => z.studentName === zongceDetailName.value))
function openZongceDetail(row) {
  zongceDetailName.value = row.name
  zongceDetailOpen.value = true
}
function zongceDimsText(row) {
  // 先看官方三大类口径（学工函〔2024〕3号）：基本素质/学业学术/实践能力得分。
  const category = [
    ['基本素质', row.basicScore], ['学业学术', row.academicScore], ['实践能力', row.practiceScore]
  ]
  const hasCategory = category.some(([, v]) => v !== undefined && v !== null && v !== '')
  if (hasCategory) {
    return category
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([label, value]) => `${label} ${value}`)
      .join(' · ')
  }
  // 回落到旧六维（老数据兼容）
  const dims = [
    ['思想品德', row.moral], ['学业水平', row.academic], ['体育健康', row.physical],
    ['美育素养', row.aesthetic], ['劳动实践', row.labor], ['创新实践', row.innovation]
  ]
  return dims
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([label, value]) => `${label} ${value}`)
    .join(' · ')
}
function onHeaderMore(cmd) {
  if (cmd === 'import') return scoresImportRef.value?.open()
  if (cmd === 'zongce-import') return zongceImportRef.value?.open()
  if (cmd === 'export') return onExportScores()
  if (cmd === 'template') return downloadScoreTemplate()
  if (cmd === 'exam') return openAddExam()
  if (cmd === 'zongce-template') return downloadZongceTemplate()
}

function downloadZongceTemplate() {
  if (downloadSheetTemplate(DATA_SHEETS.zongce)) ElMessage.success('模板已下载')
}

// ===== 录入（沿用原 CRUD） =====
const scoresImportRef = ref(null)
const zongceImportRef = ref(null)

const {
  editorRef: scoreEditorRef, editingId: editingScoreId, formData: scoreFormData,
  openAdd: openAddScore, openEdit: openEditScore, confirmDelete: confirmDeleteScore,
  onSubmit: onScoreSubmit
} = useCrud(store, {
  collection: 'scores',
  idPrefix: 'score',
  touch: true,
  messages: { added: '成绩已录入', updated: '成绩已更新' },
  subject: '成绩',
  describe: (r) => `${store.studentLabel(r.studentName)} ${r.subject || ''}`.trim(),
  // 批次 3 之前这句文案**没有调用点**：明细抽屉只展示、不给删，录错一条成绩
  // 没有任何入口能改掉它。现在时间线每行有「编辑 / 删除」，两个入口都在。
  confirmText: (record) => `确定删除 ${store.studentLabel(record.studentName)} 的 ${record.subject} 成绩吗？`,
  defaults: () => ({
    studentName: '', examName: ui.filterExam || '', subject: '', score: 0, fullScore: 100, notes: ''
  })
})

const {
  editorRef: zongceEditorRef, editingId: zongceEditingId, formData: zongceFormData,
  openAdd: openAddZongce, openEdit: openEditZongce, confirmDelete: confirmDeleteZongce,
  onSubmit: onZongceSubmit
} = useCrud(store, {
  collection: 'zongce',
  idPrefix: 'zc',
  touch: true,
  messages: { added: '综测成绩已录入', updated: '综测成绩已更新' },
  subject: '综测成绩',
  describe: (r) => `${store.studentLabel(r.studentName)} ${r.term || ''}`.trim(),
  // 同上面那条：综测明细表的「操作」列是批次 3 补的（理由见 scores 那段注释）。
  confirmText: (record) => `确定删除 ${store.studentLabel(record.studentName)} 的 ${record.term || ''} 综测成绩吗？`,
  defaults: () => ({
    studentName: '', term: '', total: 0, grade: '', rank: 0,
    moral: 0, academic: 0, physical: 0, aesthetic: 0, labor: 0, innovation: 0, notes: ''
  })
})

/**
 * 分数不能超过满分 —— 跨字段校验，所以挂在 score 上（它一定可见，
 * 而 validator 能读到本次表单里的 fullScore）。
 * 以前录「150/100」会算出 academicPct = 150%，直接污染 GPA 与排名统计。
 */
function scoreWithinFull(value, form) {
  const full = form.fullScore
  if (value == null || full == null || full === '') return true
  if (!(Number(full) > 0)) return true          // 满分的合法性由它自己的 min 规则管
  return Number(value) <= Number(full) || `分数不能超过满分（${full}）`
}

const scoreFormFields = [
  { key: 'studentName', label: '学生', type: 'student', idKey: 'studentId', required: true },
  { key: 'examName', label: '考试', type: 'input', placeholder: '考试名称' },
  // 科目必填：留空会全部落进 subject:'' 这一个分组，班级平均分被混在一起算
  { key: 'subject', label: '科目', type: 'input', placeholder: '科目名称', required: true },
  // min 0：以前录 -10 也照收，负分会把班级平均分往下拽
  { key: 'score', label: '分数', type: 'number', min: 0, max: 150, validator: scoreWithinFull },
  { key: 'fullScore', label: '满分', type: 'number', min: 1, max: 150 },
  { key: 'notes', label: '备注', type: 'textarea', rows: 2 }
]

// 综测各维度满分（含创新实践）合计恰为 100，上限与总分上限都来自
// constants/status.js —— 档案抽屉里的那份曾把六项写成 30/50/20/20/20/20、
// 总分写成 150，于是同一条记录在页面上录不进、在档案里能录进。
// 以前 total 与各维度都只设了 max 没设 min，录出负数综测照收，排名与等级跟着错。
const zongceFormFields = [
  { key: 'studentName', label: '学生', type: 'student', idKey: 'studentId', required: true },
  { key: 'term', label: '学期', type: 'input', placeholder: '如：2025-2026学年第一学期', required: true },
  { key: 'total', label: '总分', type: 'number', min: 0, max: ZONGCE_TOTAL_MAX },
  { key: 'grade', label: '等级', type: 'select', options: ZONGCE_GRADES },
  // 下界取 0 而不是 1：0 是现有数据里"还没排名"的哨兵值（defaults 就是 0），
  // 设成 1 的话每打开一条老记录 el-input-number 都会把 0 静默改成 1，
  // 一保存就凭空多出一个"第一名"。这里只负责挡住负数。
  { key: 'rank', label: '班级排名', type: 'number', min: 0 },
  // 官方三大类得分（学工函〔2024〕3号）：基础录入字段，上限参看 ZONGCE_CATEGORY_FIELDS。
  ...ZONGCE_CATEGORY_FIELDS.map(d => ({ key: d.key, label: d.label, type: 'number', min: 0, ...(d.max != null ? { max: d.max } : {}) })),
  { key: 'notes', label: '备注', type: 'textarea', rows: 2 }
]

const examFormData = ref({ name: '', date: today(), subjects: '', notes: '' })
const examFormFields = [
  // U-12：考试名称必填——空名提交以前静默 return，像"点了没反应"。
  { key: 'name', label: '考试名称', type: 'input', placeholder: '如：期中考试', required: true },
  { key: 'date', label: '考试日期', type: 'date' },
  { key: 'subjects', label: '科目', type: 'input', placeholder: '用逗号分隔，如：数学,英语,物理' },
  { key: 'notes', label: '备注', type: 'textarea', rows: 2 }
]

function openAddExam() {
  examFormData.value = { name: '', date: today(), subjects: '', notes: '' }
  examEditorRef.value?.open()
}

/**
 * 「新建考试」的落点。
 *
 * 本应用**没有**"考试"这个集合：一场考试是由若干条成绩记录上的 `examName`
 * 体现的（学期/场次从 examName 里解析，见 semesterOrder/examOrder）。所以这里
 * 能做的、且真的有用的只有一件事 —— 把这场考试设为"当前考试"，并**立刻打开
 * 录入成绩的表单**（examName 已预填），让用户接着把成绩填进去。
 *
 * 旧写法只弹一句"已创建"就结束了：既没落库、也没打开任何表单，用户回头在
 * 列表里找不到这场考试，会以为数据丢了。
 */
function onExamSubmit(data) {
  const name = (data?.name || '').trim()
  // U-12：required 由表单兜住；这里兜住"绕过表单直接调用"的路径，如实提示。
  if (!name) {
    ElMessage.warning('请先填写考试名称')
    return
  }
  ui.filterExam = name
  openAddScore()
  ElMessage.success(`已切换到「${name}」，下面录入的成绩都会记在这场考试下`)
}
</script>

<style scoped>
.scores-view { width: 100%; max-width: var(--content-max-wide); margin: 0 auto; }
/* 页头（.page-header / .page-title / .header-actions）由 styles/tokens.css 全局提供，
   这里不再重复声明 —— 抄多份必然漂移（本页此前与全局就不一致）。 */
.score-tabs { margin-bottom: 12px; }
.score-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-bottom: 16px; }
.score-stat { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--card); }
.score-stat__value { font-size: 22px; font-weight: 700; color: var(--text-1); font-variant-numeric: tabular-nums; }
.score-stat__value--fail { color: var(--danger-ink, #c0392b); }
.score-stat__label { font-size: 13px; color: var(--text-3); }
.filter-row { display: flex; gap: 12px; margin-bottom: 14px; flex-wrap: wrap; }

.score-master {
  display: grid;
  grid-template-columns: minmax(210px, 240px) minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}
.score-master.is-single { grid-template-columns: minmax(0, 1fr); }
.score-major-note { margin-bottom: 12px; }
.score-master__panel {
  min-width: 0;
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--card);
  box-shadow: var(--sh-xs);
}
.score-panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.score-panel-head h3 { margin: 0; font-size: 20px; font-weight: 650; color: var(--text-1); }
.score-panel-head p { margin: 4px 0 0; color: var(--text-3); font-size: 12px; }
@media (max-width: 980px) {
  .score-master { grid-template-columns: 1fr; }
}
.rank-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 26px; height: 26px; padding: 0 6px; border-radius: 999px; font-size: 12px; font-weight: 600; color: var(--text-2); background: var(--card-2, #f0efec); }
.rank-badge--top { color: var(--accent-contrast); background: var(--accent, #6B8AFF); }
.fail-tag { color: var(--danger-ink, #c0392b); background: rgba(217,48,48,.08); padding: 2px 8px; border-radius: 999px; font-size: 12px; }
.ok-text { color: var(--success-ink, #0b7a51); font-size: 12px; }
.fail-text { color: var(--danger-ink, #c0392b); }
.detail-link { color: var(--accent, #6B8AFF); font-size: 12px; cursor: pointer; }
.detail-fail-badge { font-size: 12px; color: var(--danger-ink, #c0392b); background: rgba(217,48,48,.08); padding: 3px 10px; border-radius: 999px; }
.detail-back { margin-left: auto; }
.course-list { display: flex; flex-direction: column; gap: 10px; }
.course-item { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; border: 1px solid var(--line-2); border-radius: var(--r-sm); cursor: pointer; transition: border-color .16s, background .16s; }
.course-item:hover { border-color: var(--accent-line); background: var(--accent-soft); }
.course-item__main { display: flex; align-items: center; gap: 10px; }
.course-item__subject { font-size: 14px; font-weight: 600; color: var(--text-1); }
.course-item__meta { display: flex; align-items: center; gap: 14px; font-size: 12px; color: var(--text-2); }
.course-timeline { position: relative; padding-left: 20px; display: flex; flex-direction: column; gap: 0; }
.tl-item { position: relative; padding-bottom: 20px; border-left: 2px solid var(--line); padding-left: 18px; margin-left: 4px; }
.tl-item:last-child { border-left-color: transparent; padding-bottom: 0; }
.tl-dot { position: absolute; left: -6px; top: 2px; width: 10px; height: 10px; border-radius: 999px; border: 2px solid var(--accent-contrast); }
.tl-dot--pass { background: var(--success-ink, #0b7a51); }
.tl-dot--fail { background: var(--danger-ink, #c0392b); }
.tl-dot--none { background: var(--text-3, #777); }
.tl-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tl-exam { font-size: 13px; font-weight: 600; color: var(--text-1); }
.tl-date { font-size: 12px; color: var(--text-2); }
.tl-type { font-size: 11px; color: var(--text-2); background: var(--card-2, #f6f5f2); padding: 1px 8px; border-radius: 999px; }
.tl-score { display: flex; align-items: center; gap: 10px; margin-top: 6px; }
.tl-score__num { font-size: 15px; font-weight: 700; color: var(--text-1); }
.tl-score__num--none { color: var(--text-2); font-weight: 400; }
.tl-full { font-size: 11px; font-weight: 400; color: var(--text-2); }
.tl-gpa { font-size: 12px; color: var(--text-2); }
/* 操作靠右：与 Party/Psych 时间线抽屉里的 .honor-tl-actions 同一手法 */
.tl-actions { margin-left: auto; display: flex; gap: 2px; }
.gpa-max-tip { font-size: 12px; color: var(--text-2); background: var(--card-2, #f6f5f2); padding: 4px 10px; border-radius: 999px; }
.gpa-high { color: var(--success-ink, #0b7a51); }
.gpa-max { font-size: 11px; color: var(--text-2); font-weight: 400; }
.detail-head { display: flex; align-items: center; gap: 12px; width: 100%; padding-right: 8px; }
.detail-head__title { font-size: 16px; font-weight: 700; color: var(--text-1); }
.detail-summary { display: flex; gap: 18px; margin-bottom: 12px; flex-wrap: wrap; }
.detail-summary__item { font-size: 13px; color: var(--text-2); background: var(--card-2, #f6f5f2); padding: 4px 12px; border-radius: 999px; }
.zongce-dims { font-size: 12px; color: var(--text-2); }
:deep(.clickable-row) { cursor: pointer; }

.th-with-tip { display: inline-flex; align-items: center; gap: 4px; }
.score-tip-icon { color: var(--text-3); cursor: help; vertical-align: -2px; }
</style>

