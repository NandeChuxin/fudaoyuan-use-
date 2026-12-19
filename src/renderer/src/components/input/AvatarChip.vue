/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */

<template>
  <div class="avatar-chip" :class="[`avatar-chip--${size}`, genderClass]">
    <div class="avatar-chip__avatar" :style="showPhoto ? null : { background: avatarBg }">
      <img
        v-if="showPhoto"
        :src="resolvedPhoto"
        :alt="displayName"
        class="avatar-chip__photo"
        @error="photoBroken = true"
      />
      <template v-else>{{ initials }}</template>
    </div>
    <div v-if="showInfo" class="avatar-chip__info">
      <div class="avatar-chip__name">{{ displayName }}</div>
      <div v-if="subText" class="avatar-chip__sub">{{ subText }}</div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useAppStore } from '../../stores/appStore'
import { getStudentPhoto } from '../../utils/studentProfile'

const props = defineProps({
  name: { type: String, required: true },
  gender: { type: String, default: '' },
  sub: { type: String, default: '' },
  size: { type: String, default: 'default' }, // small, default, large, xlarge
  showInfo: { type: Boolean, default: true },
  // 显式传入时优先；不传时按姓名从学生档案自动读取照片。
  // 只有两种来源都没有，才回落到姓氏首字。
  photo: { type: String, default: '' }
})

const store = useAppStore()

// 同时读「姓名」和「学号」两种身份匹配学生档案：即使传入的是学号（或姓名/学号映射颠倒），
// 也能回查到真实学生，头像性别配色、照片与副标题（班级 · 性别）才正确，而不是灰白。
const student = computed(() => store.studentByIdentity?.(props.name) || store.studentByName(props.name))
// 展示名优先用档案里的真实姓名：传入学号时也能显示姓名，而不是一串数字。
const displayName = computed(() => student.value?.name || props.name)
const resolvedPhoto = computed(() => props.photo || getStudentPhoto(student.value))
const effGender = computed(() => props.gender || student.value?.gender || '')
const subText = computed(() => {
  if (props.sub) return props.sub
  const s = student.value
  if (!s) return ''
  return [s.class, s.gender].filter(Boolean).join(' · ')
})

const initials = computed(() => {
  const n = displayName.value || props.name
  if (!n) return '?'
  // 头像只取姓氏首字，避免两字名时与旁边的姓名文本重复
  return n.slice(0, 1)
})

/**
 * 照片加载失败时回落到姓名首字。
 *
 * 不加这个的话，坏掉的 data URL（截断的 base64、换成多图后失效的旧 id、
 * 手改过备份 JSON 的记录）会在头像位置留下浏览器的"碎图"图标 —— 一个
 * 比没有照片难看得多的占位。照片换了要重新判断，所以跟着 photo 复位。
 */
const photoBroken = ref(false)
watch(resolvedPhoto, () => { photoBroken.value = false })
const showPhoto = computed(() => !!resolvedPhoto.value && !photoBroken.value)

const genderClass = computed(() => {
  if (effGender.value === '男') return 'avatar-chip--male'
  if (effGender.value === '女') return 'avatar-chip--female'
  return ''
})

const avatarBg = computed(() => {
  if (effGender.value === '男') {
    return 'linear-gradient(135deg, var(--tag-male-ink), color-mix(in srgb, var(--tag-male-ink) 72%, var(--card)))'
  }
  if (effGender.value === '女') {
    return 'linear-gradient(135deg, var(--tag-female-ink), color-mix(in srgb, var(--tag-female-ink) 72%, var(--card)))'
  }
  return 'var(--accent-soft, rgba(107,138,255,0.15))'
})
</script>

<style scoped>
.avatar-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.avatar-chip__avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent-contrast);
  flex-shrink: 0;
  overflow: hidden;
  transition: transform var(--dur-fast);
}
.avatar-chip:hover .avatar-chip__avatar { transform: scale(1.08); }
.avatar-chip--small .avatar-chip__avatar { width: 24px; height: 24px; font-size: 10px; }
.avatar-chip--large .avatar-chip__avatar { width: 40px; height: 40px; font-size: 14px; }
.avatar-chip--xlarge .avatar-chip__avatar { width: 46px; height: 46px; font-size: 15px; }

.avatar-chip__photo {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.avatar-chip__name {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-1);
}
.avatar-chip__sub {
  font-size: 12px;
  color: var(--text-3);
}
</style>
