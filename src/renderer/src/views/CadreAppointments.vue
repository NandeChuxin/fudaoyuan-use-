/* ==================================================
 * 辅导员工作平台 · 班干部管理
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<!--
  班干部管理的唯一维护入口（辅导员端）。

  能做四件事：
  1. 从**已导入的学生**里指定班干部（不在本页另建学生档案）；
  2. 组织、班级、人员、职务全部用下拉 / 多选 / 搜索选择，必要时才输入自定义名称；
  3. 新增 / 编辑 / 删除（软删除，可恢复）/ 停用 / 恢复 / 重置初始密码。

  2026-12-17 起取消「授权包」：普通同学与班干部在班干部端统一用 学号 + 密码 登录，
  初始密码为学号、首次登录强制改密；本页维护的职务决定该学号登录后看到的模块与写入权限。

  交互：名单里点学生 → 整页切换到该学生资料视图，指定/调整/删除都在首屏；
  「班干部名单」支持按班级、组织、状态筛选，勾选后批量调整或删除。

  班干部端没有任何修改身份或密码以外的写入口，职务一栏在那边是只读的。
-->
<template>
  <div class="cadre-accounts-view">
    <PageHeader
      title="班干部管理"
      subtitle="从已导入学生中指定班干部：学号即账号、初始密码为学号；未指定职务的同学登录后为只读浏览。"
    >
      <template #actions>
        <div class="cadre-accounts__actions">
          <el-button type="primary" size="small" :disabled="!students.length" @click="openCreate()">
            <el-icon><Plus /></el-icon>
            新增班干部
          </el-button>
          <el-button size="small" @click="goImportStudents">
            <el-icon><Upload /></el-icon>
            导入学生名单
          </el-button>
          <el-button size="small" :disabled="!classOptions.length" @click="openTermArchive">
            学期归档
          </el-button>
        </div>
      </template>
    </PageHeader>

    <!-- ── 学生资料视图：点名单即切换到这里，操作都在首屏 ── -->
    <template v-if="selectedStudent">
      <div class="cadre-detail__bar">
        <el-button link class="cadre-detail__back" @click="backToRoster">
          <el-icon><ArrowLeft /></el-icon>
          返回学生名单
        </el-button>
        <span class="cadre-detail__path" :title="`${className} / ${selectedStudent.name}`">
          {{ className }} / {{ selectedStudent.name }}
        </span>
      </div>

      <section class="cadre-profile" aria-labelledby="cadre-profile-title">
        <div class="cadre-profile__hero">
          <AvatarChip
            :name="selectedStudent.name"
            :gender="selectedStudent.gender || ''"
            size="xlarge"
            :show-info="false"
          />
          <div class="cadre-profile__hero-main">
            <div class="cadre-profile__name-row">
              <h2 id="cadre-profile-title">{{ selectedStudent.name }}</h2>
              <el-tag
                size="small"
                :type="selectedAccount ? statusTagType(selectedAccount) : 'info'"
                effect="plain"
              >
                {{ selectedAccount ? `${selectedAccount.organization} · ${selectedAccount.position}` : '普通学生' }}
              </el-tag>
              <span v-if="selectedAccount" class="cadre-profile__state">
                {{ statusText(selectedAccount) }}
              </span>
            </div>
            <p class="cadre-profile__meta">
              {{ heroMeta }}
            </p>
            <p v-if="!selectedStudent.studentNo" class="cadre-profile__warn">
              该学生还没有学号，补全学号后才能指定为班干部。
            </p>
          </div>
        </div>

        <dl v-if="profileFields.length" class="cadre-profile__grid">
          <div v-for="item in profileFields" :key="item.label" class="cadre-profile__field">
            <dt>{{ item.label }}</dt>
            <dd :title="item.value">{{ item.value }}</dd>
          </div>
        </dl>
      </section>

      <section class="cadre-panel cadre-role" aria-labelledby="cadre-role-title">
        <header class="cadre-panel__head">
          <div class="cadre-panel__heading">
            <h2 id="cadre-role-title">班干部身份</h2>
            <p>身份只在这里维护；班干部端登录后只读，不能自行修改姓名、学号、组织或职务。</p>
          </div>
          <el-tag v-if="selectedAccount" size="small" effect="plain" type="info">
            登录账号 {{ selectedAccount.studentNo }}
          </el-tag>
        </header>

        <div v-if="!selectedAccount" class="cadre-role__empty">
          <div class="cadre-role__copy">
            <strong>尚未指定为班干部</strong>
            <p>
              指定后，账号与初始密码都是学号 {{ selectedStudent.studentNo || '（缺学号）' }}；
              学生在班干部端首次登录时必须修改密码。
            </p>
          </div>
          <el-button
            type="primary"
            :disabled="!selectedStudent.studentNo"
            @click="openCreate([selectedStudent])"
          >
            指定为班干部
          </el-button>
        </div>

        <div v-else class="cadre-role__body">
          <dl class="cadre-role__meta">
            <div>
              <dt>所属组织</dt>
              <dd>{{ selectedAccount.organization }}</dd>
            </div>
            <div>
              <dt>职务</dt>
              <dd>{{ selectedAccount.position }}</dd>
            </div>
            <div>
              <dt>状态</dt>
              <dd>{{ statusText(selectedAccount) }}</dd>
            </div>
            <div>
              <dt>密码状态</dt>
              <dd>{{ selectedAccount.mustChangePassword ? '初始密码未修改（即学号）' : '已由本人修改' }}</dd>
            </div>
            <div>
              <dt>指定时间</dt>
              <dd>{{ shortTime(selectedAccount.assignedAt) }}</dd>
            </div>
            <div>
              <dt>任期截止</dt>
              <dd>{{ selectedAccount.termEnd || '未设置（长期有效）' }}</dd>
            </div>
          </dl>
          <div class="cadre-role__actions">
            <template v-if="selectedAccount.status !== 'removed'">
              <el-button type="primary" @click="openEditAccounts([selectedAccount])">编辑组织与职务</el-button>
              <el-button @click="openTermEnd(selectedAccount)">设置任期</el-button>
              <el-button @click="resetPassword(selectedAccount)">重置初始密码</el-button>
              <el-button
                v-if="selectedAccount.status === 'active'"
                type="warning"
                plain
                @click="revoke(selectedAccount)"
              >
                停用账号
              </el-button>
              <el-button v-else type="primary" plain @click="restore(selectedAccount)">恢复账号</el-button>
              <el-button type="danger" plain @click="removeOne(selectedAccount)">删除班干部</el-button>
            </template>
            <template v-else>
              <el-button type="primary" @click="restore(selectedAccount)">恢复班干部</el-button>
              <span class="cadre-role__removed-note">
                已于 {{ shortTime(selectedAccount.removedAt) }} 删除，账号已禁止登录；恢复后密码保持删除前的状态。
              </span>
            </template>
          </div>
        </div>

        <p class="cadre-panel__note">
          调整组织/职务、停用或删除后即时生效；学生在班干部端用 学号 + 密码 登录，首次登录需将初始密码（学号）改为新密码。
          重置密码会把密码恢复为学号，并强制下一次登录改密。
        </p>
      </section>
    </template>

    <!-- ── 名单视图 ── -->
    <template v-else>
      <el-alert
        v-if="!students.length"
        class="cadre-accounts__empty-alert"
        type="info"
        show-icon
        :closable="false"
        title="还没有导入学生"
        description="班干部只能从已导入的学生中指定。先点右上角「导入学生名单」导入本班名单（支持 CSV / Excel），再回到这里指定。"
      />

      <section class="cadre-accounts__stats" aria-label="班干部账号概览">
        <div class="cadre-stat">
          <span class="cadre-stat__label">已导入学生</span>
          <strong class="cadre-stat__value">{{ students.length }}</strong>
          <span class="cadre-stat__hint">来自学生档案</span>
        </div>
        <div class="cadre-stat">
          <span class="cadre-stat__label">在任班干部</span>
          <strong class="cadre-stat__value">{{ activeAccounts.length }}</strong>
          <span class="cadre-stat__hint">{{ className || '未选择班级' }}</span>
        </div>
        <div class="cadre-stat">
          <span class="cadre-stat__label">待首次登录改密</span>
          <strong class="cadre-stat__value">{{ pendingAccounts.length }}</strong>
          <span class="cadre-stat__hint">初始密码仍为学号</span>
        </div>
      </section>

      <!-- 班干部名单：查看、筛选、批量调整、删除 -->
      <section class="cadre-panel" aria-labelledby="cadre-roster-title">
        <header class="cadre-panel__head">
          <div class="cadre-panel__heading">
            <h2 id="cadre-roster-title">班干部名单</h2>
            <p>按班级、组织、状态筛选；勾选后可批量调整组织/职务或删除。</p>
          </div>
          <div class="cadre-panel__tools">
            <el-select v-model="className" placeholder="选择班级" size="small" filterable class="cadre-panel__class">
              <el-option v-for="c in classOptions" :key="c" :label="c" :value="c" />
            </el-select>
            <el-select v-model="statusFilter" placeholder="全部状态" size="small" class="cadre-panel__status">
              <el-option label="全部状态" value="all" />
              <el-option label="在任" value="active" />
              <el-option label="已停用" value="revoked" />
              <el-option label="已删除" value="removed" />
            </el-select>
            <el-input
              v-model="rosterKeyword"
              size="small"
              clearable
              placeholder="搜索姓名或学号"
              class="cadre-panel__search"
            />
            <el-button
              size="small"
              :disabled="!activeAccounts.length"
              :loading="exportBusy"
              @click="exportAuthorization"
            >
              <el-icon><Download /></el-icon>
              下发授权包
            </el-button>
          </div>
        </header>

        <div v-if="selectedAccountRows.length" class="cadre-batch-bar" role="status">
          <span class="cadre-batch-bar__count">已选 {{ selectedAccountRows.length }} 人</span>
          <div class="cadre-batch-bar__actions">
            <el-button size="small" @click="openEditAccounts(selectedAccountRows)">调整组织/职务</el-button>
            <el-button size="small" :disabled="!hasActiveSelection" @click="batchRevoke">停用</el-button>
            <el-button size="small" :disabled="!hasResettableSelection" @click="batchReset">重置密码</el-button>
            <el-button size="small" type="danger" plain :disabled="!hasRemovableSelection" @click="batchRemove">删除</el-button>
            <el-button size="small" @click="exportRecycleList">导出回收清单</el-button>
            <el-button size="small" link @click="clearAccountSelection">取消选择</el-button>
          </div>
        </div>

        <div v-if="isNarrow" class="cadre-roster-list">
          <div v-for="row in rosterRows" :key="row.id" class="cadre-roster-card">
            <el-checkbox
              class="cadre-roster-card__check"
              :model-value="isAccountSelected(row.id)"
              :aria-label="`选择 ${row.name}`"
              @change="checked => toggleAccountRow(row, checked)"
            />
            <button type="button" class="cadre-roster-card__main" @click="openStudentByNo(row.studentNo)">
              <span class="cadre-roster-card__name">
                <strong>{{ row.name }}</strong>
                <el-tag size="small" :type="statusTagType(row)" effect="plain">{{ statusText(row) }}</el-tag>
              </span>
              <small>{{ row.studentNo }} · {{ row.organization }} · {{ row.position }}</small>
            </button>
            <el-button v-if="row.status === 'removed'" link size="small" @click="restore(row)">恢复</el-button>
            <el-button v-else link size="small" @click="openEditAccounts([row])">编辑</el-button>
          </div>
          <p v-if="!rosterRows.length" class="cadre-student-list__empty">
            当前筛选下没有班干部。点右上角「新增班干部」或从下面的学生名单里指定。
          </p>
        </div>

        <el-table
          v-else
          ref="rosterTableRef"
          :data="rosterRows"
          row-key="id"
          size="small"
          class="cadre-table"
          empty-text="当前筛选下没有班干部"
          @selection-change="onAccountSelection"
        >
          <el-table-column type="selection" width="44" reserve-selection />
          <el-table-column label="姓名" width="120">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="openStudentByNo(row.studentNo)">
                {{ row.name }}
              </el-button>
            </template>
          </el-table-column>
          <el-table-column prop="studentNo" label="学号（账号）" width="140" />
          <el-table-column prop="organization" label="所属组织" min-width="130" />
          <el-table-column prop="position" label="职务" min-width="110" />
          <el-table-column label="状态" width="120">
            <template #default="{ row }">
              <el-tag size="small" :type="statusTagType(row)" effect="plain">{{ statusText(row) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="指定时间" width="150">
            <template #default="{ row }">
              <span class="cadre-table__muted">{{ shortTime(row.assignedAt) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="190" align="right" fixed="right">
            <template #default="{ row }">
              <el-button link size="small" @click="openStudentByNo(row.studentNo)">资料</el-button>
              <el-button
                link
                size="small"
                :disabled="row.status === 'removed'"
                @click="openEditAccounts([row])"
              >
                编辑
              </el-button>
              <el-dropdown trigger="click" @command="command => onRowCommand(command, row)">
                <el-button link size="small">
                  更多
                  <el-icon class="cadre-table__arrow"><ArrowDown /></el-icon>
                </el-button>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item command="reset" :disabled="row.status === 'removed'">重置密码</el-dropdown-item>
                    <el-dropdown-item v-if="row.status === 'active'" command="revoke">停用</el-dropdown-item>
                    <el-dropdown-item v-else command="restore">恢复</el-dropdown-item>
                    <el-dropdown-item command="remove" divided :disabled="row.status === 'removed'">删除</el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </template>
          </el-table-column>
        </el-table>

        <p class="cadre-panel__note">
          账号 = 学号，初始密码 = 学号。删除是软删除：记录留在「已删除」并可恢复，但账号立即禁止登录。
          账号里只保存密码的派生值，辅导员也无法查看学生改过的新密码。
        </p>
      </section>

      <!-- 学生名单：从这里挑选学生指定班干部 -->
      <section class="cadre-panel" aria-labelledby="cadre-students-title">
        <header class="cadre-panel__head">
          <div class="cadre-panel__heading">
            <h2 id="cadre-students-title">学生名单</h2>
            <p>点学生查看资料；勾选多名学生可一次指定为同一组织与职务。</p>
          </div>
          <div class="cadre-panel__tools">
            <el-input
              v-model="keyword"
              size="small"
              clearable
              placeholder="搜索姓名或学号"
              class="cadre-panel__search"
            />
          </div>
        </header>

        <div v-if="selectedStudentRows.length" class="cadre-batch-bar" role="status">
          <span class="cadre-batch-bar__count">已选 {{ selectedStudentRows.length }} 名学生</span>
          <div class="cadre-batch-bar__actions">
            <el-button size="small" type="primary" @click="openCreate(selectedStudentRows)">指定班干部</el-button>
            <el-button size="small" link @click="clearStudentSelection">取消选择</el-button>
          </div>
        </div>

        <div v-if="isNarrow" class="cadre-student-list">
          <div v-for="row in studentRows" :key="rowKey(row)" class="cadre-student-item">
            <el-checkbox
              class="cadre-student-item__check"
              :model-value="isStudentSelected(row)"
              :aria-label="`选择 ${row.name}`"
              @change="checked => toggleStudentRow(row, checked)"
            />
            <button
              type="button"
              class="cadre-student-card"
              :aria-label="`查看 ${row.name || '该学生'} 的资料并指定班干部`"
              @click="openStudent(row)"
            >
              <AvatarChip :name="row.name" :gender="row.gender || ''" size="default" :show-info="false" />
              <span class="cadre-student-card__main">
                <strong>{{ row.name }}</strong>
                <small :class="{ 'is-missing': !row.studentNo }">
                  {{ row.studentNo || '学号未填写' }}
                </small>
              </span>
              <span class="cadre-student-card__right">
                <el-tag v-if="accountOf(row)" size="small" :type="statusTagType(accountOf(row))" effect="plain">
                  {{ accountOf(row).organization }} · {{ accountOf(row).position }}
                </el-tag>
                <span v-else class="cadre-student-card__hint">去指定</span>
                <el-icon class="cadre-student-card__chevron" aria-hidden="true"><ArrowRight /></el-icon>
              </span>
            </button>
          </div>
          <p v-if="!studentRows.length" class="cadre-student-list__empty">
            这个班还没有学生。先导入名单，或在右上角切换班级。
          </p>
        </div>

        <el-table
          v-else
          ref="studentTableRef"
          :data="studentRows"
          row-key="id"
          size="small"
          class="cadre-table cadre-table--clickable"
          empty-text="这个班还没有学生。先导入名单，或在右上角切换班级。"
          @row-click="openStudent"
          @selection-change="onStudentSelection"
        >
          <el-table-column type="selection" width="44" reserve-selection />
          <el-table-column prop="studentNo" label="学号" width="150">
            <template #default="{ row }">
              <span :class="{ 'cadre-table__missing': !row.studentNo }">{{ row.studentNo || '未填写' }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="name" label="姓名" width="130" />
          <el-table-column prop="gender" label="性别" width="80" />
          <el-table-column label="班干部身份" min-width="220">
            <template #default="{ row }">
              <template v-if="accountOf(row)">
                <el-tag size="small" :type="statusTagType(accountOf(row))" effect="plain">
                  {{ accountOf(row).organization }} · {{ accountOf(row).position }}
                </el-tag>
                <span class="cadre-table__state">{{ statusText(accountOf(row)) }}</span>
              </template>
              <span v-else class="cadre-table__muted">普通学生</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="190" align="right" fixed="right">
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                size="small"
                :aria-label="`查看 ${row.name || '该学生'} 的资料并${accountOf(row) ? '管理班干部身份' : '指定班干部'}`"
                @click.stop="openStudent(row)"
              >
                {{ accountOf(row) ? '查看资料 · 管理' : '查看资料 · 指定' }}
                <el-icon class="cadre-table__arrow"><ArrowRight /></el-icon>
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </section>
    </template>

    <!-- ── 指定 / 批量指定 / 编辑 ── -->
    <el-dialog v-model="identityOpen" :title="identityTitle" width="560px" destroy-on-close>
      <div class="cadre-identity-dialog">
        <el-form label-position="top" @submit.prevent>
          <template v-if="identityMode === 'create'">
            <el-form-item label="班级" required>
              <el-select
                v-model="identityClass"
                placeholder="选择班级"
                filterable
                style="width: 100%"
                @change="onIdentityClassChange"
              >
                <el-option v-for="c in classOptions" :key="c" :label="c" :value="c" />
              </el-select>
            </el-form-item>
            <el-form-item label="学生（可多选，输入姓名或学号可搜索）" required>
              <el-select
                v-model="identityStudentKeys"
                multiple
                filterable
                collapse-tags
                collapse-tags-tooltip
                placeholder="搜索并选择学生"
                style="width: 100%"
              >
                <el-option
                  v-for="s in identityStudentOptions"
                  :key="rowKey(s)"
                  :label="`${s.name} · ${s.studentNo || '缺学号'}`"
                  :value="rowKey(s)"
                  :disabled="!s.studentNo"
                >
                  <span class="cadre-option__name">{{ s.name }}</span>
                  <span class="cadre-option__meta">{{ s.studentNo || '缺学号' }}</span>
                  <span v-if="accountOf(s)" class="cadre-option__state">
                    {{ accountOf(s).organization }} · {{ accountOf(s).position }}
                  </span>
                </el-option>
              </el-select>
              <p class="cadre-form-hint">
                已在名单里的学生会更新为当前组织与职务，登录密码保持不变。
              </p>
            </el-form-item>
          </template>

          <template v-else>
            <div class="cadre-identity-dialog__people">
              <span class="cadre-form-label">班干部</span>
              <div class="cadre-identity-dialog__names">
                <el-tag v-for="row in identityAccounts" :key="row.id" size="small" effect="plain">
                  {{ row.name }} · {{ row.studentNo }}
                </el-tag>
              </div>
            </div>
          </template>

          <div class="cadre-identity-dialog__grid">
            <el-form-item label="所属组织">
              <div class="cadre-identity-dialog__org-auto">
                <el-tag v-if="identityOrgDisplay" effect="plain" size="small">
                  {{ identityOrgDisplay }}
                </el-tag>
                <span v-else class="cadre-identity-dialog__org-empty">先选班级 / 学生</span>
                <span class="cadre-form-hint">跟班级一致，自动带出，无需输入</span>
              </div>
            </el-form-item>
            <el-form-item label="班干部职务" required>
              <el-select
                v-model="identityPosition"
                filterable
                allow-create
                default-first-option
                placeholder="选择或输入职务"
                style="width: 100%"
              >
                <el-option v-for="p in positions" :key="p" :label="p" :value="p" />
              </el-select>
            </el-form-item>
          </div>

          <el-alert
            v-if="identityError"
            type="error"
            show-icon
            :closable="false"
            :title="identityError"
          />
          <p class="cadre-form-hint">
            账号与初始密码都是学号；首次登录必须改密。所属组织自动等于所选班级（由选中的学生带出），全程无需输入；
            职务可下拉选择，也可以直接输入新名称，最长 20 个字。
          </p>
        </el-form>
      </div>
      <template #footer>
        <el-button @click="identityOpen = false">取消</el-button>
        <el-button type="primary" :loading="identityBusy" @click="submitIdentity">
          保存
        </el-button>
      </template>
    </el-dialog>

    <!-- ── 设置/取消任期截止（B3-1） ── -->
    <el-dialog v-model="termEndOpen" title="设置任期截止" width="460px" destroy-on-close>
      <p class="cadre-panel__note cadre-term__lead">
        设置后，该账号在截止日次日零点（北京时间）自动拒绝登录；如需继续任职，请在此续任改期或恢复为「长期有效」。
      </p>
      <el-form label-position="top" @submit.prevent>
        <el-form-item label="任期截止日期（留空表示长期有效）">
          <el-date-picker
            v-model="termEndValue"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择截止日期"
            clearable
            style="width: 100%"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="termEndOpen = false">取消</el-button>
        <el-button type="primary" :loading="termEndBusy" @click="submitTermEnd">保存</el-button>
      </template>
    </el-dialog>

    <!-- ── 学期归档：复用学生页同一份花名册档案包能力（B3-1） ── -->
    <ClassArchiveDialog
      v-model="archiveOpen"
      v-model:class-value="archiveClass"
      v-model:record-keys="archiveRecordKeys"
      v-model:include-sensitive="archiveIncludeSensitive"
      :class-options="archiveClassOptions"
      :busy="archiveBusy"
      :progress="archiveProgress"
      :stage="archiveStage"
      @start="startClassArchive"
    />
  </div>
</template>

<script setup>
/**
 * 页面本身不判断产品形态：它只登记在辅导员端（domain 的 editions 声明），
 * 班干部端没有路由入口，也没有任何「隐藏按钮」式的分叉。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Download,
  Plus,
  Upload
} from '@element-plus/icons-vue'
import PageHeader from '../components/common/PageHeader.vue'
import AvatarChip from '../components/input/AvatarChip.vue'
import ClassArchiveDialog from '../components/student/ClassArchiveDialog.vue'
import { useAppStore } from '../stores/appStore'
import { CADRE_POSITIONS } from '../utils/constants/status'
import { sortStudentsByNo } from '../utils/studentSort'
import { confirmDanger } from '../utils/confirmDanger'
import { confirmExport } from '../utils/exportGuard'
import { downloadFile } from '../utils/studentExport'
import { getStudentPhoto } from '../utils/studentProfile'
import { buildClassArchive } from '../utils/classArchive'
import { DEFAULT_ARCHIVE_RECORD_KEYS } from '../utils/classArchiveSheets'
import { getAppVersion, saveClassArchive } from '../utils/ebridge'
import { buildRecycleCsv, recycleListFileName } from '../utils/cadreRecycle'
import {
  assignCadreAccounts,
  batchRemoveCadreAccounts,
  batchResetCadreAccountPasswords,
  batchRevokeCadreAccounts,
  ensureCadreClassId,
  exportCadreAuthorizationPackage,
  listCadreAccounts,
  listCadreAccountsOfClass,
  logCadreRecycleExport,
  removeCadreAccount,
  resetCadreAccountPassword,
  restoreCadreAccount,
  revokeCadreAccount,
  setCadreAccountTermEnd,
  updateCadreAccounts
} from '../utils/cadreAccountStore'
import { accountStatusLabel, authorizationPackageFileName, isTermExpired } from '../utils/cadreAccounts'

const store = useAppStore()
const router = useRouter()

const positions = CADRE_POSITIONS
const keyword = ref('')
const className = ref('')
const statusFilter = ref('all')
const rosterKeyword = ref('')
const selectedStudentKey = ref('')

const rosterTableRef = ref(null)
const studentTableRef = ref(null)
const selectedAccountRows = ref([])
const selectedStudentRows = ref([])

const identityOpen = ref(false)
const identityMode = ref('create')
const identityClass = ref('')
const identityStudentKeys = ref([])
const identityAccounts = ref([])
const identityPosition = ref('')
const identityBusy = ref(false)
const identityError = ref('')

/** 窄屏（≤720px）改用卡片列表，避免表格横向溢出把行尾入口推出可视区。 */
const isNarrow = ref(false)
/** @type {MediaQueryList|null} */
let narrowQuery = null

function syncNarrow() {
  isNarrow.value = narrowQuery ? narrowQuery.matches : false
}

onMounted(() => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
  narrowQuery = window.matchMedia('(max-width: 720px)')
  syncNarrow()
  narrowQuery.addEventListener?.('change', syncNarrow)
})

onBeforeUnmount(() => {
  narrowQuery?.removeEventListener?.('change', syncNarrow)
})

const students = computed(() => Array.isArray(store.students) ? store.students : [])
const classOptions = computed(() => {
  const names = new Set(students.value.map((s) => String(s.class || '').trim()).filter(Boolean))
  // 学生毕业/转班后账号仍在，班级选项也要保留，否则那批账号再也管不到。
  for (const account of listCadreAccounts(store)) {
    if (account.className) names.add(account.className)
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
})

// 首次进入或班级被删空时，自动落到第一个班，避免页面一打开就是空表。
watch(classOptions, (list) => {
  if (!list.length) { className.value = ''; return }
  if (!className.value || !list.includes(className.value)) className.value = list[0]
}, { immediate: true })

const classAccounts = computed(() => {
  if (!className.value) return []
  return listCadreAccountsOfClass(store, className.value)
    .slice()
    .sort((a, b) => {
      const byOrg = String(a.organization).localeCompare(String(b.organization), 'zh-Hans-CN')
      if (byOrg) return byOrg
      const byPosition = String(a.position).localeCompare(String(b.position), 'zh-Hans-CN')
      return byPosition || String(a.studentNo).localeCompare(String(b.studentNo))
    })
})
const activeAccounts = computed(() => classAccounts.value.filter((a) => a.status === 'active'))
const pendingAccounts = computed(() => activeAccounts.value.filter((a) => a.mustChangePassword))

/**
 * 所属组织不再单独填写：自动等于所选班级。
 * 指定模式下是弹窗里选的班级（由选中学生的班级带出），编辑模式下就是名单所在班级。
 */
const identityOrgDisplay = computed(() => {
  if (identityMode.value === 'create') return String(identityClass.value || '').trim()
  return String(className.value || '').trim()
})

/** 列表里该字段值唯一时返回它，否则返回空串（用于「所选人的职务都一样」判断）。 */
function consistentValue(list, key) {
  const values = new Set(
    list.map((item) => String(item?.[key] || '').trim()).filter(Boolean)
  )
  return values.size === 1 ? [...values][0] : ''
}

// 指定模式下选中的人已有班干部身份时，自动带出其现有职务；
// 组织不需要带出 —— 它永远等于班级。
watch(identityStudentKeys, (keys) => {
  if (identityMode.value !== 'create' || !keys.length) return
  const accounts = keys
    .map((key) => students.value.find((s) => rowKey(s) === key))
    .filter(Boolean)
    .map((s) => accountOf(s))
    .filter(Boolean)
  const position = consistentValue(accounts, 'position')
  if (position) identityPosition.value = position
})

const accountIndex = computed(() => {
  const map = new Map()
  // 停用 / 已删除账号也在索引里：名单上要能看出「曾指定、现已停用/删除」，资料页也要能恢复。
  for (const account of classAccounts.value) map.set(account.studentNo, account)
  return map
})

const rosterRows = computed(() => {
  const term = rosterKeyword.value.trim().toLowerCase()
  return classAccounts.value.filter((row) => {
    if (statusFilter.value !== 'all' && row.status !== statusFilter.value) return false
    if (!term) return true
    return String(row.name || '').toLowerCase().includes(term) ||
      String(row.studentNo || '').includes(term)
  })
})

const studentRows = computed(() => {
  const term = keyword.value.trim().toLowerCase()
  const rows = students.value.filter((s) => String(s.class || '').trim() === className.value)
  const filtered = term
    ? rows.filter((s) => String(s.name || '').toLowerCase().includes(term) || String(s.studentNo || '').includes(term))
    : rows
  return sortStudentsByNo(filtered.slice())
})

const identityStudentOptions = computed(() => {
  const target = String(identityClass.value || className.value).trim()
  return sortStudentsByNo(students.value.filter((s) => String(s.class || '').trim() === target))
})

function rowKey(student) {
  return String(student?.id || student?.studentNo || student?.name || '')
}

function accountOf(student) {
  const no = String(student?.studentNo || '').trim()
  return no ? accountIndex.value.get(no) || null : null
}

/** 当前打开资料页的学生：按稳定 key 查找，学生数据被改动时不会串人。 */
const selectedStudent = computed(() => {
  if (!selectedStudentKey.value) return null
  return students.value.find((s) => rowKey(s) === selectedStudentKey.value) || null
})
const selectedAccount = computed(() => (selectedStudent.value ? accountOf(selectedStudent.value) : null))

const heroMeta = computed(() => {
  const s = selectedStudent.value || {}
  return [s.studentNo || '学号未填写', s.class, s.gender].filter(Boolean).join(' · ')
})

const profileFields = computed(() => {
  const s = selectedStudent.value || {}
  const dorm = [s.dormBuilding, s.dormRoom].filter(Boolean).join(' ')
  return [
    { label: '学号', value: String(s.studentNo || '') },
    { label: '姓名', value: String(s.name || '') },
    { label: '性别', value: String(s.gender || '') },
    { label: '班级', value: String(s.class || '') },
    { label: '民族', value: String(s.nation || '') },
    { label: '政治面貌', value: String(s.politicalStatus || '') },
    { label: '手机号', value: String(s.phone || '') },
    { label: '宿舍', value: dorm },
    { label: '生源地', value: String(s.hometown || '') },
    { label: '学籍状态', value: String(s.status || '') }
  ].filter((item) => item.value)
})

// 数据变更（删除/转班）导致打开的学生不存在时，安静回到名单，不留空白页。
watch(selectedStudent, (value) => {
  if (!value && selectedStudentKey.value) selectedStudentKey.value = ''
})

// 换班级/筛选条件时清掉选择，避免批量操作命中看不见的人。
watch([className, statusFilter, rosterKeyword], clearAccountSelection)
watch([className, keyword], clearStudentSelection)

const identityTitle = computed(() => {
  if (identityMode.value === 'create') {
    return identityStudentKeys.value.length > 1 ? '批量指定班干部' : '指定班干部'
  }
  return identityAccounts.value.length > 1 ? '批量编辑班干部' : '编辑班干部'
})

const hasActiveSelection = computed(() => selectedAccountRows.value.some((row) => row.status === 'active'))
const hasRemovableSelection = computed(() => selectedAccountRows.value.some((row) => row.status !== 'removed'))
const hasResettableSelection = computed(() => selectedAccountRows.value.some((row) => row.status !== 'removed'))

// ── 任期截止（B3-1） ──
const termEndOpen = ref(false)
const termEndAccountId = ref('')
const termEndValue = ref('')
const termEndBusy = ref(false)

// ── 下发授权包（阶段 1 过渡：复用签名授权包；阶段 2 由账号中心接管）──
const exportBusy = ref(false)

function openTermEnd(account) {
  if (!account) return
  termEndAccountId.value = account.id
  termEndValue.value = String(account.termEnd || '')
  termEndOpen.value = true
}

function submitTermEnd() {
  if (termEndBusy.value) return
  const account = classAccounts.value.find((item) => item.id === termEndAccountId.value)
  if (!account) { termEndOpen.value = false; return }
  const result = setCadreAccountTermEnd(store, account.id, termEndValue.value || '')
  if (!result.ok) { ElMessage.warning(result.reason || '设置任期失败'); return }
  termEndOpen.value = false
  ElMessage.success(termEndValue.value ? '任期截止已更新' : '已取消任期限制')
}

// ── 学期归档（B3-1）：复用班级花名册档案包 ──
const archiveOpen = ref(false)
const archiveClass = ref('')
const archiveIncludeSensitive = ref(false)
const archiveRecordKeys = ref([...DEFAULT_ARCHIVE_RECORD_KEYS])
const archiveBusy = ref(false)
const archiveProgress = ref(0)
const archiveStage = ref('')
const archiveClassOptions = computed(() => classOptions.value.map((name) => {
  const rows = students.value.filter((s) => String(s.class || '').trim() === name)
  return {
    className: name,
    total: rows.length,
    photoCount: rows.filter((s) => !!getStudentPhoto(s)).length
  }
}))

function openTermArchive() {
  archiveIncludeSensitive.value = false
  archiveRecordKeys.value = [...DEFAULT_ARCHIVE_RECORD_KEYS]
  archiveProgress.value = 0
  archiveStage.value = ''
  const preferred = String(className.value || '').trim()
  archiveClass.value = archiveClassOptions.value.some((c) => c.className === preferred)
    ? preferred
    : (archiveClassOptions.value.length === 1 ? archiveClassOptions.value[0].className : '')
  archiveOpen.value = true
}

async function startClassArchive() {
  if (!archiveClass.value || archiveBusy.value) return
  archiveBusy.value = true
  archiveProgress.value = 0
  archiveStage.value = '读取学生与照片'
  try {
    const appVersion = await getAppVersion()
    const built = await buildClassArchive({
      store,
      className: archiveClass.value,
      includeSensitive: archiveIncludeSensitive.value,
      recordKeys: archiveRecordKeys.value,
      appVersion,
      onProgress: (percent, stage) => {
        archiveProgress.value = Math.max(archiveProgress.value, Math.min(90, Number(percent) || 0))
        if (stage) archiveStage.value = stage
      }
    })
    if (!built.ok) throw new Error(built.error || '生成班级档案包失败')
    archiveProgress.value = 92
    archiveStage.value = '等待保存位置'
    const saved = await saveClassArchive({ fileName: built.fileName, entries: built.entries })
    if (saved?.canceled) {
      archiveStage.value = '已取消保存'
      return
    }
    if (!saved?.ok) throw new Error(saved?.error || '保存班级档案包失败')
    archiveProgress.value = 100
    archiveStage.value = '已导出'
    ElMessage.success(`班级档案包已保存到 ${saved.path}`)
    archiveOpen.value = false
  } catch (error) {
    archiveStage.value = '导出失败'
    ElMessage.error((error && error.message) || '导出班级档案包失败')
  } finally {
    archiveBusy.value = false
  }
}

/**
 * 下发授权包（阶段 1 过渡）：把当前班级在任班干部账号 + 稳定 classId 打包签名，
 * 生成 .ewcadre.json 交学生导入到班干部端。阶段 2 起改为账号中心在线下发，本入口退回为离线兜底。
 */
async function exportAuthorization() {
  if (exportBusy.value) return
  const targetClass = String(className.value || '').trim()
  const accounts = listCadreAccountsOfClass(store, targetClass).filter((a) => a.status === 'active')
  if (!targetClass || !accounts.length) { ElMessage.info('当前班级没有可下发的在任班干部'); return }
  const ok = await confirmExport({
    scope: `${targetClass} · 在任班干部 ${accounts.length} 人`,
    count: accounts.length,
    sensitiveFields: [],
    masked: false,
    title: '确认下发授权包'
  })
  if (!ok) return
  exportBusy.value = true
  try {
    const classId = ensureCadreClassId(store, targetClass)
    // 学院取自该班学生名单的 department（取第一个非空）；导员姓名取 settings.userName（兼容旧键 counselor）。
    const rosterOfClass = students.value.filter((s) => String(s.class || '').trim() === targetClass)
    const college = rosterOfClass.map((s) => String(s.department || '').trim()).find(Boolean) || ''
    const counselorName = String(store.settings?.userName || store.settings?.counselor || '').trim() || '辅导员'
    const result = await exportCadreAuthorizationPackage(store, {
      className: targetClass,
      classId,
      exportedBy: counselorName,
      counselorName,
      college
    })
    if (!result.ok || !result.package) {
      ElMessage.warning(result.reason || '导出授权包失败');
      return
    }
    const fileName = authorizationPackageFileName(targetClass)
    const content = JSON.stringify(result.package, null, 2)
    downloadFile(fileName, content, 'application/json')
    ElMessage.success(`授权包已下发（${result.package.accounts.length} 人）；请将 ${fileName} 交给班干部导入`)
  } finally {
    exportBusy.value = false
  }
}

/** 回收清单（B3-1）：停用/删除/任期到期的账号，导出前确认并留痕。 */
async function exportRecycleList() {
  const rows = classAccounts.value.filter((a) => a.status !== 'active' || isTermExpired(a))
  if (!rows.length) { ElMessage.info('当前班级没有停用、删除或任期到期的账号'); return }
  const fileName = recycleListFileName(className.value)
  const ok = await confirmExport({
    scope: `${className.value || '当前班级'} · 停用 / 删除 / 任期到期账号`,
    count: rows.length,
    sensitiveFields: [],
    masked: false,
    title: '确认导出回收清单'
  })
  if (!ok) return
  downloadFile(fileName, buildRecycleCsv(rows, { className: className.value }), 'text/csv;charset=utf-8')
  logCadreRecycleExport(store, { className: className.value, count: rows.length, fileName })
  ElMessage.success(`已导出 ${rows.length} 条回收清单`)
}

function statusText(account) {
  return accountStatusLabel(account)
}

function statusTagType(account) {
  if (!account) return 'info'
  if (account.status === 'removed') return 'info'
  if (account.status === 'revoked') return 'warning'
  return account.mustChangePassword ? 'warning' : 'success'
}

function shortTime(value) {
  const text = String(value || '')
  if (!text) return '—'
  return text.replace('T', ' ').slice(0, 16)
}

function goImportStudents() {
  router.push('/import-center')
}

function openStudent(student) {
  const key = rowKey(student)
  if (!key) return
  selectedStudentKey.value = key
}

function openStudentByNo(studentNo) {
  const target = students.value.find((s) => String(s.studentNo || '') === String(studentNo || ''))
  if (target) openStudent(target)
  else ElMessage.info('该学生已不在当前名单里，可在导入中心重新导入后再查看')
}

function backToRoster() {
  selectedStudentKey.value = ''
}

function isStudentSelected(student) {
  const key = rowKey(student)
  return selectedStudentRows.value.some((row) => rowKey(row) === key)
}

function isAccountSelected(accountId) {
  return selectedAccountRows.value.some((row) => row.id === accountId)
}

function onStudentSelection(rows) {
  selectedStudentRows.value = Array.isArray(rows) ? rows : []
}

function onAccountSelection(rows) {
  selectedAccountRows.value = Array.isArray(rows) ? rows : []
}

function toggleStudentRow(student, checked) {
  const key = rowKey(student)
  const list = selectedStudentRows.value.filter((row) => rowKey(row) !== key)
  if (checked) list.push(student)
  selectedStudentRows.value = list
}

function toggleAccountRow(account, checked) {
  const list = selectedAccountRows.value.filter((row) => row.id !== account.id)
  if (checked) list.push(account)
  selectedAccountRows.value = list
}

function clearStudentSelection() {
  selectedStudentRows.value = []
  studentTableRef.value?.clearSelection?.()
}

function clearAccountSelection() {
  selectedAccountRows.value = []
  rosterTableRef.value?.clearSelection?.()
}

function openCreate(presetStudents = []) {
  const list = Array.isArray(presetStudents) ? presetStudents.filter(Boolean) : []
  identityMode.value = 'create'
  // 班级由所选学生的班级自动带出（这正是「组织」的来源），也可在班级下拉里改。
  identityClass.value = String(list[0]?.class || className.value || classOptions.value[0] || '')
  identityStudentKeys.value = list.map(rowKey)
  identityAccounts.value = []
  // 所选人已有身份时带出其现有职务；组织永远跟班级走，不单独记。
  const presetAccounts = list.map((s) => accountOf(s)).filter(Boolean)
  identityPosition.value = consistentValue(presetAccounts, 'position')
  identityError.value = ''
  identityOpen.value = true
}

function openEditAccounts(rows) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : []
  if (!list.length) return
  identityMode.value = 'edit'
  identityAccounts.value = list.slice()
  identityStudentKeys.value = []
  const posts = new Set(list.map((row) => row.position))
  identityPosition.value = posts.size === 1 ? list[0].position : ''
  identityError.value = ''
  identityOpen.value = true
}

function onIdentityClassChange() {
  identityStudentKeys.value = []
}

/** 必填校验集中在提交前：组织自动等于班级无需校验，自定义职务仍要限长。 */
function validateIdentity() {
  const position = String(identityPosition.value || '').trim()
  if (!position) return '请选择或填写班干部职务'
  if (position.length > 20) return '班干部职务最多 20 个字'
  if (identityMode.value === 'create' && !identityStudentKeys.value.length) return '请至少选择一名学生'
  return ''
}

async function submitIdentity() {
  if (identityBusy.value) return
  identityError.value = validateIdentity()
  if (identityError.value) return
  identityBusy.value = true
  try {
    const position = String(identityPosition.value).trim()
    if (identityMode.value === 'create') {
      const targetClass = String(identityClass.value || className.value).trim()
      const picked = identityStudentKeys.value
        .map((key) => students.value.find((s) => rowKey(s) === key))
        .filter(Boolean)
      const result = await assignCadreAccounts(store, {
        students: picked,
        position,
        organization: targetClass,
        className: targetClass,
        assignedBy: store.settings?.userName || '辅导员'
      })
      if (!result.ok) { identityError.value = result.reason || '保存失败'; return }
      if (targetClass !== className.value) className.value = targetClass
      identityOpen.value = false
      clearStudentSelection()
      const parts = []
      if (result.created) parts.push(`新增 ${result.created} 人`)
      if (result.updated) parts.push(`更新 ${result.updated} 人`)
      if (result.skipped?.length) parts.push(`跳过 ${result.skipped.length} 人（缺学号）`)
      ElMessage.success(`${parts.join('，') || '已保存'}；学生登录后按职务生效`)
      return
    }

    const ids = identityAccounts.value.map((row) => row.id)
    // 编辑时组织也跟随班级：名单按班级过滤，直接写当前班级名。
    const result = updateCadreAccounts(store, ids, { position, organization: className.value })
    if (!result.ok) { identityError.value = result.reason || '保存失败'; return }
    identityOpen.value = false
    clearAccountSelection()
    ElMessage.success('组织与职务已更新')
  } finally {
    identityBusy.value = false
  }
}

function onRowCommand(command, row) {
  if (command === 'reset') { resetPassword(row); return }
  if (command === 'revoke') { revoke(row); return }
  if (command === 'restore') { restore(row); return }
  if (command === 'remove') { removeOne(row) }
}

async function revoke(account) {
  const ok = await confirmDanger(
    `停用后，${account.name}（${account.studentNo}）将无法登录班干部端。身份与账号记录会保留，可随时恢复。`,
    '停用班干部账号',
    { confirmButtonText: '停用', cancelButtonText: '取消' }
  )
  if (!ok) return
  const result = revokeCadreAccount(store, account.id)
  if (!result.ok) { ElMessage.warning(result.reason || '停用失败'); return }
  ElMessage.success('账号已停用')
}

function restore(account) {
  const result = restoreCadreAccount(store, account.id)
  if (!result.ok) { ElMessage.warning(result.reason || '恢复失败'); return }
  ElMessage.success('已恢复')
}

async function removeOne(account) {
  const ok = await confirmDanger(
    `删除 ${account.name}（${account.studentNo}）的班干部身份？\n` +
    '账号会立即禁止登录，并从名单移到「已删除」；记录保留，可随时恢复。',
    '删除班干部',
    { confirmButtonText: '删除', cancelButtonText: '取消' }
  )
  if (!ok) return
  const result = removeCadreAccount(store, account.id, { actor: store.settings?.userName || '辅导员' })
  if (!result.ok) { ElMessage.warning(result.reason || '删除失败'); return }
  ElMessage.success('已移到「已删除」，可随时恢复')
}

async function batchRevoke() {
  const targets = selectedAccountRows.value.filter((row) => row.status === 'active')
  if (!targets.length) return
  const ok = await confirmDanger(
    `停用选中的 ${targets.length} 位班干部？停用后他们无法登录班干部端，身份记录保留，可随时恢复。`,
    '批量停用班干部',
    { confirmButtonText: '停用', cancelButtonText: '取消' }
  )
  if (!ok) return
  const result = batchRevokeCadreAccounts(store, targets.map((row) => row.id))
  if (!result.ok) { ElMessage.warning(result.reason || '批量停用失败'); return }
  clearAccountSelection()
  ElMessage.success(`已停用 ${result.count} 人`)
}

async function batchReset() {
  const targets = selectedAccountRows.value.filter((row) => row.status !== 'removed')
  if (!targets.length) return
  const ok = await confirmDanger(
    `把选中的 ${targets.length} 位班干部的密码全部重置为本人学号？\n` +
    '重置后需要重新下发授权包，学生下次登录必须重新设置密码。',
    '批量重置初始密码',
    { confirmButtonText: '重置', cancelButtonText: '取消' }
  )
  if (!ok) return
  const result = await batchResetCadreAccountPasswords(store, targets.map((row) => row.id))
  if (!result.ok) { ElMessage.warning(result.reason || '批量重置失败'); return }
  clearAccountSelection()
  ElMessage.success(`已重置 ${result.count} 人的初始密码（均为本人学号）`)
}

async function batchRemove() {
  const targets = selectedAccountRows.value.filter((row) => row.status !== 'removed')
  if (!targets.length) return
  const ok = await confirmDanger(
    `删除选中的 ${targets.length} 位班干部？\n` +
    '账号会立即禁止登录，并从名单移到「已删除」；记录保留，可随时恢复。',
    '批量删除班干部',
    { confirmButtonText: '删除', cancelButtonText: '取消' }
  )
  if (!ok) return
  const result = batchRemoveCadreAccounts(store, targets.map((row) => row.id), {
    actor: store.settings?.userName || '辅导员'
  })
  if (!result.ok) { ElMessage.warning(result.reason || '批量删除失败'); return }
  clearAccountSelection()
  ElMessage.success(`已删除 ${result.count} 人，可在「已删除」里恢复`)
}

async function resetPassword(account) {
  const ok = await confirmDanger(
    `把 ${account.name} 的密码重置为学号 ${account.studentNo}？该学生下次登录必须重新设置密码。`,
    '重置初始密码',
    { confirmButtonText: '重置', cancelButtonText: '取消' }
  )
  if (!ok) return
  const result = await resetCadreAccountPassword(store, account.id)
  if (!result.ok) { ElMessage.warning(result.reason || '重置失败'); return }
  ElMessage.success('初始密码已重置为学号，该学生下次登录需重新设置密码')
}
</script>

<style scoped>
.cadre-accounts-view {
  max-width: var(--content-max-wide);
  margin: 0 auto;
  padding: var(--sp-4) var(--sp-5) var(--sp-8);
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}
.cadre-accounts__actions {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.cadre-accounts__empty-alert {
  border-radius: var(--r-sm);
}
.cadre-accounts__stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-3);
}
.cadre-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--sp-3) var(--sp-4);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--card);
}
.cadre-stat__label {
  font-size: var(--fs-xs);
  color: var(--text-2);
}
.cadre-stat__value {
  font-size: 26px;
  line-height: 1.15;
  color: var(--text-1);
}
.cadre-stat__hint {
  font-size: var(--fs-2xs);
  color: var(--text-mute);
}
.cadre-panel {
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--card);
  overflow: hidden;
}
.cadre-panel__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  border-bottom: 1px solid var(--line-2);
}
.cadre-panel__heading h2 {
  margin: 0;
  font-size: var(--fs-h3);
  color: var(--text-1);
}
.cadre-panel__heading p {
  margin: 4px 0 0;
  font-size: var(--fs-xs);
  color: var(--text-3);
}
.cadre-panel__tools {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex: none;
  flex-wrap: wrap;
}
.cadre-panel__class { width: 150px; }
.cadre-panel__status { width: 120px; }
.cadre-panel__search { width: 190px; }
.cadre-panel__note {
  margin: 0;
  padding: var(--sp-3) var(--sp-4);
  border-top: 1px solid var(--line-2);
  font-size: var(--fs-2xs);
  line-height: 1.6;
  color: var(--text-mute);
}
.cadre-table { width: 100%; }
.cadre-table--clickable :deep(.el-table__row) { cursor: pointer; }
.cadre-table--clickable :deep(.el-table__row:hover > td.el-table__cell) { background: var(--accent-soft); }
.cadre-table__state {
  margin-left: 8px;
  font-size: var(--fs-2xs);
  color: var(--text-mute);
}
.cadre-table__muted { color: var(--text-3); }
.cadre-table__missing { color: var(--danger, #C94D4D); }
.cadre-table__arrow { margin-left: 2px; font-size: 11px; }

.cadre-batch-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
  padding: 8px var(--sp-4);
  border-bottom: 1px solid var(--accent-line);
  background: var(--accent-soft);
}
.cadre-batch-bar__count {
  font-size: var(--fs-xs);
  font-weight: 600;
  color: var(--accent-ink);
}
.cadre-batch-bar__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

/* ── 学生资料视图 ── */
.cadre-detail__bar {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  min-width: 0;
}
.cadre-detail__back { flex: none; }
.cadre-detail__path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-xs);
  color: var(--text-mute);
}
.cadre-profile {
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--card);
  padding: var(--sp-4);
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}
.cadre-profile__hero {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-3);
}
.cadre-profile__hero-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cadre-profile__name-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.cadre-profile__name-row h2 {
  margin: 0;
  font-size: var(--fs-h2);
  color: var(--text-1);
}
.cadre-profile__state {
  font-size: var(--fs-2xs);
  color: var(--text-mute);
}
.cadre-profile__meta {
  margin: 0;
  font-size: var(--fs-sm);
  color: var(--text-2);
}
.cadre-profile__warn {
  margin: 2px 0 0;
  font-size: var(--fs-xs);
  color: var(--danger, #C94D4D);
}
.cadre-profile__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: var(--sp-3);
  margin: 0;
  padding-top: var(--sp-3);
  border-top: 1px solid var(--line-2);
}
.cadre-profile__field {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cadre-profile__field dt {
  font-size: var(--fs-2xs);
  color: var(--text-mute);
}
.cadre-profile__field dd {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-sm);
  color: var(--text-1);
}

/* ── 身份块 ── */
.cadre-role__empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-4);
  padding: var(--sp-4);
  flex-wrap: wrap;
}
.cadre-role__copy { min-width: 0; }
.cadre-role__copy strong {
  display: block;
  font-size: var(--fs-sm);
  color: var(--text-1);
}
.cadre-role__copy p {
  margin: 4px 0 0;
  font-size: var(--fs-xs);
  line-height: 1.6;
  color: var(--text-3);
}
.cadre-role__body { padding: var(--sp-4); }
.cadre-role__meta {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: var(--sp-3);
  margin: 0 0 var(--sp-4);
}
.cadre-role__meta dt {
  font-size: var(--fs-2xs);
  color: var(--text-mute);
}
.cadre-role__meta dd {
  margin: 2px 0 0;
  font-size: var(--fs-sm);
  color: var(--text-1);
}
.cadre-role__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
}
.cadre-role__removed-note {
  font-size: var(--fs-2xs);
  line-height: 1.6;
  color: var(--text-mute);
}

/* ── 窄屏卡片 ── */
.cadre-student-list,
.cadre-roster-list {
  display: flex;
  flex-direction: column;
  padding: var(--sp-2);
  gap: 6px;
}
.cadre-student-item {
  display: flex;
  align-items: center;
  gap: 4px;
}
.cadre-student-item__check { flex: none; padding-left: 2px; }
.cadre-student-card,
.cadre-roster-card__main {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  width: 100%;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--card);
  color: var(--text-1);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color .15s var(--ease), background .15s var(--ease);
}
.cadre-student-card:hover,
.cadre-roster-card__main:hover {
  border-color: var(--accent-line);
  background: var(--accent-soft);
}
.cadre-student-card:focus-visible,
.cadre-roster-card__main:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.cadre-roster-card {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px;
  border-radius: var(--r-sm);
}
.cadre-roster-card__check { flex: none; padding-left: 6px; }
.cadre-roster-card__main { flex: 1; flex-direction: column; align-items: flex-start; gap: 2px; }
.cadre-roster-card__name {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.cadre-roster-card__main small {
  font-size: var(--fs-2xs);
  color: var(--text-mute);
}
.cadre-student-card__main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.cadre-student-card__main strong {
  font-size: var(--fs-sm);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cadre-student-card__main small {
  font-size: var(--fs-2xs);
  color: var(--text-mute);
}
.cadre-student-card__main small.is-missing { color: var(--danger, #C94D4D); }
.cadre-student-card__right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.cadre-student-card__hint {
  font-size: var(--fs-2xs);
  color: var(--accent);
}
.cadre-student-card__chevron {
  font-size: 12px;
  color: var(--text-mute);
}
.cadre-student-list__empty {
  margin: 0;
  padding: var(--sp-4);
  text-align: center;
  font-size: var(--fs-xs);
  color: var(--text-mute);
}

/* ── 指定/编辑弹窗 ── */
.cadre-identity-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}
.cadre-identity-dialog__org {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--card-2);
}
.cadre-identity-dialog__org-value {
  margin-left: auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-sm);
  font-weight: 600;
  color: var(--text-1);
}
.cadre-identity-dialog__org-auto {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  width: 100%;
  min-height: 32px;
  padding: 0 12px;
  border: 1px dashed var(--line-2);
  border-radius: var(--r-sm);
  background: var(--card-2);
}
.cadre-identity-dialog__org-empty {
  font-size: var(--fs-xs);
  color: var(--text-mute);
}
.cadre-identity-dialog__people {
  padding: var(--sp-3);
  border-radius: var(--r-sm);
  background: var(--card-2);
  margin-bottom: var(--sp-3);
}
.cadre-form-label {
  display: block;
  margin-bottom: 6px;
  font-size: var(--fs-2xs);
  color: var(--text-2);
}
.cadre-identity-dialog__names {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.cadre-form-hint {
  margin: 6px 0 0;
  font-size: var(--fs-2xs);
  line-height: 1.6;
  color: var(--text-mute);
}
.cadre-option__name { color: var(--text-1); }
.cadre-option__meta {
  margin-left: 8px;
  font-size: var(--fs-2xs);
  color: var(--text-mute);
}
.cadre-option__state {
  margin-left: 8px;
  font-size: var(--fs-2xs);
  color: var(--accent);
}

@media (max-width: 900px) {
  .cadre-accounts__stats { grid-template-columns: 1fr; }
  .cadre-panel__head { flex-direction: column; }
  .cadre-panel__tools { width: 100%; }
  .cadre-panel__class,
  .cadre-panel__status,
  .cadre-panel__search { flex: 1 1 140px; width: auto; }
  .cadre-profile__grid { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); }
  .cadre-identity-dialog__grid { grid-template-columns: 1fr; }
}
@media (max-width: 720px) {
  .cadre-accounts-view { padding: var(--sp-3) var(--sp-3) var(--sp-6); }
  .cadre-role__empty { align-items: stretch; }
  .cadre-role__empty .el-button { width: 100%; }
  .cadre-role__actions .el-button { flex: 1 1 auto; margin-left: 0; }
  .cadre-profile { padding: var(--sp-3); }
  .cadre-batch-bar { align-items: flex-start; }
  .cadre-batch-bar__actions { width: 100%; }
  .cadre-batch-bar__actions .el-button { flex: 1 1 auto; margin-left: 0; }
}
</style>
