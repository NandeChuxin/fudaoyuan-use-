/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<template>
  <div id="sec-models" class="settings-inline-section">
    <ModelPanel v-if="aiChatOk" />
    <section v-else class="ai-expression-setting">
      <div class="ai-expression-setting__copy">
        <div class="ai-expression-setting__title">基础版不包含 AI</div>
        <p>当前版本只提供学生工作管理功能。升级到标准版后，可以下载本地 4B / 8B 模型并离线问答。</p>
      </div>
    </section>
    <CloudModelPanel v-if="aiChatOk" class="settings-inline-section__cloud" />
  </div>
</template>

<script setup>
import ModelPanel from '../model/ModelPanel.vue'
import CloudModelPanel from '../model/CloudModelPanel.vue'
import { useFeature } from '../../features/useFeature'

const { ok: aiChatOk } = useFeature('ai.chat')
</script>

<style scoped>
.ai-expression-setting {
  padding: 16px 18px;
  border: 1px solid var(--line-2);
  border-radius: var(--r-md);
  background: var(--card);
}
.ai-expression-setting__title { font-size: 14px; font-weight: 650; color: var(--text-1); }
.ai-expression-setting__copy p { max-width: 640px; margin: 6px 0 0; font-size: 12px; color: var(--text-3); line-height: 1.7; }
.settings-inline-section__cloud { margin-top: 16px; }
</style>
