import { computed } from 'vue'
import { sortClasses } from '../../utils/classList'

/**
 * 学生派生索引与跨页查询（T2-B5 第一刀）。
 * 只接收 students/alumni 两个 ref 与 markDirty，不反向依赖 appStore。
 */
export function createStudentSlice({ students, alumni, markDirty }) {
  const studentNameIndex = computed(() => {
    const map = new Map()
    for (const s of students.value) if (s?.name && !map.has(s.name)) map.set(s.name, s)
    for (const s of alumni.value) if (s?.name && !map.has(s.name)) map.set(s.name, s)
    return map
  })

  const enrolledNameIndex = computed(() => {
    const map = new Map()
    for (const s of students.value) if (s?.name && !map.has(s.name)) map.set(s.name, s)
    return map
  })

  const studentNames = computed(() =>
    [...studentNameIndex.value.keys()].filter(n => n.length >= 2).sort((a, b) => b.length - a.length)
  )

  // 按学号反查学生（很多挂学生记录表只有学号、没有姓名，展示与头像都要靠它回查档案）。
  const studentNoIndex = computed(() => {
    const map = new Map()
    for (const s of students.value) if (s?.studentNo && !map.has(String(s.studentNo))) map.set(String(s.studentNo), s)
    for (const s of alumni.value) if (s?.studentNo && !map.has(String(s.studentNo))) map.set(String(s.studentNo), s)
    return map
  })

  const classList = computed(() =>
    sortClasses([...new Set(students.value.map(s => s.class).filter(Boolean))])
  )

  function studentLabel(name) {
    if (!name) return ''
    const s = enrolledNameIndex.value.get(name)
    if (!s) return name
    return [s.name, s.class, s.gender].filter(Boolean).join(' · ')
  }

  function studentByName(name) {
    if (!name) return null
    return studentNameIndex.value.get(name) || null
  }

  function studentByNo(no) {
    if (!no) return null
    return studentNoIndex.value.get(String(no)) || null
  }

  /**
   * 同时读「姓名」和「学号」两种身份反查档案：给定一个可能是姓名、也可能是学号的值，
   * 先按姓名查，查不到再按学号查。用于展示与头像回查——规避「只有学号 / 姓名学号映射
   * 颠倒时把学号当姓名显示、头像灰白」的问题。
   */
  function studentByIdentity(identity) {
    if (!identity) return null
    return studentByName(identity) || studentByNo(identity)
  }

  function classOf(name) {
    if (!name) return ''
    return studentNameIndex.value.get(name)?.class || ''
  }

  function genderOf(name) {
    if (!name) return ''
    return studentNameIndex.value.get(name)?.gender || ''
  }

  function graduateStudents(classNames, batchLabel) {
    const set = new Set(classNames.filter(Boolean))
    if (!set.size) return 0
    const moving = students.value.filter(s => set.has(s.class))
    if (!moving.length) return 0
    const ids = new Set(moving.map(s => s.id))
    students.value = students.value.filter(s => !ids.has(s.id))
    const now = new Date().toISOString().slice(0, 10)
    moving.forEach(s => {
      alumni.value.push({ ...s, status: '毕业', graduateBatch: batchLabel || '往届', graduatedAt: now })
    })
    markDirty('students')
    markDirty('alumni')
    return moving.length
  }

  return {
    studentNameIndex, enrolledNameIndex, studentNames, studentNoIndex, classList,
    studentLabel, studentByName, studentByNo, studentByIdentity, classOf, genderOf, graduateStudents
  }
}
